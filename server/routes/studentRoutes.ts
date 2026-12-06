// AI-assisted draft - reviewed by team
// Student API endpoints: browse active menu, place pre-order with server availability re-check, track & cancel orders.

import { Router } from 'express';
import { db } from '../../db/database.ts';
import { createRequireAuth, requireRole, type AuthenticatedRequest } from '../auth.ts';
import { findPublicUserById } from './authRoutes.ts';

interface MenuItemRow {
  id: number;
  name_en: string;
  name_hi: string;
  category_en: string;
  category_hi: string;
  price: number;
  image_path: string | null;
  is_available: number;
  is_active: number;
}

interface OrderRow {
  id: number;
  user_id: number | null;
  order_type: 'online' | 'walk_in';
  status: 'received' | 'preparing' | 'ready' | 'collected' | 'cancelled';
  total_amount: number;
  created_at: string;
  updated_at: string;
}

interface OrderItemDetailRow {
  id: number;
  order_id: number;
  item_id: number;
  quantity: number;
  unit_price: number;
  name_en: string;
  name_hi: string;
  image_path: string | null;
}

interface RequestedOrderItem {
  itemId: number;
  quantity: number;
}

const requireAuth = createRequireAuth(findPublicUserById);
export const studentRouter = Router();

studentRouter.use(requireAuth, requireRole('student'));

function fetchStudentOrdersWithItems(userId: number) {
  const orders = db
    .prepare(
      `SELECT id, user_id, order_type, status, total_amount, created_at, updated_at
       FROM orders
       WHERE user_id = ?
       ORDER BY datetime(created_at) DESC, id DESC`
    )
    .all(userId) as OrderRow[];

  if (orders.length === 0) {
    return [];
  }

  const orderIds = orders.map((order) => order.id);
  const placeholders = orderIds.map(() => '?').join(', ');
  const itemRows = db
    .prepare(
      `SELECT oi.id, oi.order_id, oi.item_id, oi.quantity, oi.unit_price, mi.name_en, mi.name_hi, mi.image_path
       FROM order_items oi
       JOIN menu_items mi ON mi.id = oi.item_id
       WHERE oi.order_id IN (${placeholders})
       ORDER BY oi.id ASC`
    )
    .all(...orderIds) as OrderItemDetailRow[];

  const itemsByOrderId = new Map<number, OrderItemDetailRow[]>();
  for (const item of itemRows) {
    const existing = itemsByOrderId.get(item.order_id) ?? [];
    existing.push(item);
    itemsByOrderId.set(item.order_id, existing);
  }

  return orders.map((order) => ({
    ...order,
    items: itemsByOrderId.get(order.id) ?? [],
  }));
}

studentRouter.get('/menu', (_req: AuthenticatedRequest, res) => {
  const items = db
    .prepare(
      `SELECT id, name_en, name_hi, category_en, category_hi, price, image_path, is_available, is_active
       FROM menu_items
       WHERE is_active = 1
       ORDER BY category_en ASC, id ASC`
    )
    .all() as MenuItemRow[];

  res.json({ items });
});

studentRouter.get('/orders', (req: AuthenticatedRequest, res) => {
  const orders = fetchStudentOrdersWithItems(req.user!.id);
  res.json({ orders });
});

studentRouter.post('/orders', (req: AuthenticatedRequest, res) => {
  const rawItems = req.body?.items;
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    res.status(400).json({ error: 'empty_cart' });
    return;
  }
  if (rawItems.length > 50) {
    res.status(400).json({ error: 'invalid_order_items' });
    return;
  }

  // Merge duplicate item IDs and validate quantities before entering the transaction.
  const mergedQuantities = new Map<number, number>();
  for (const entry of rawItems) {
    const itemId = Number(entry?.itemId);
    const quantity = Number(entry?.quantity);
    if (!Number.isInteger(itemId) || itemId <= 0 || !Number.isInteger(quantity) || quantity <= 0 || quantity > 50) {
      res.status(400).json({ error: 'invalid_order_items' });
      return;
    }
    const nextQty = (mergedQuantities.get(itemId) ?? 0) + quantity;
    if (nextQty > 50) {
      res.status(400).json({ error: 'invalid_order_items' });
      return;
    }
    mergedQuantities.set(itemId, nextQty);
  }

  const normalizedItems: RequestedOrderItem[] = Array.from(mergedQuantities.entries()).map(
    ([itemId, quantity]) => ({ itemId, quantity })
  );

  const placeOrderTx = db.transaction((userId: number, items: RequestedOrderItem[]) => {
    const selectItem = db.prepare(
      'SELECT id, name_en, name_hi, price, is_available, is_active FROM menu_items WHERE id = ?'
    );

    const unavailableItems: Array<{ id: number; name_en: string; name_hi: string }> = [];
    const verifiedLines: Array<{ item: MenuItemRow; quantity: number }> = [];
    let totalAmount = 0;

    for (const line of items) {
      const menuItem = selectItem.get(line.itemId) as MenuItemRow | undefined;
      if (!menuItem || menuItem.is_active !== 1 || menuItem.is_available !== 1) {
        if (menuItem) {
          unavailableItems.push({ id: menuItem.id, name_en: menuItem.name_en, name_hi: menuItem.name_hi });
        } else {
          unavailableItems.push({ id: line.itemId, name_en: `#${line.itemId}`, name_hi: `#${line.itemId}` });
        }
        continue;
      }
      totalAmount += menuItem.price * line.quantity;
      verifiedLines.push({ item: menuItem, quantity: line.quantity });
    }

    if (unavailableItems.length > 0) {
      return { ok: false as const, unavailableItems };
    }

    const insertOrder = db.prepare(
      `INSERT INTO orders (user_id, order_type, status, total_amount)
       VALUES (?, 'online', 'received', ?)`
    );
    const orderResult = insertOrder.run(userId, totalAmount);
    const orderId = Number(orderResult.lastInsertRowid);

    const insertOrderItem = db.prepare(
      `INSERT INTO order_items (order_id, item_id, quantity, unit_price)
       VALUES (?, ?, ?, ?)`
    );
    for (const line of verifiedLines) {
      insertOrderItem.run(orderId, line.item.id, line.quantity, line.item.price);
    }

    const createdOrder = db
      .prepare(
        `SELECT id, user_id, order_type, status, total_amount, created_at, updated_at
         FROM orders WHERE id = ?`
      )
      .get(orderId) as OrderRow;

    const createdItems = db
      .prepare(
        `SELECT oi.id, oi.order_id, oi.item_id, oi.quantity, oi.unit_price, mi.name_en, mi.name_hi, mi.image_path
         FROM order_items oi
         JOIN menu_items mi ON mi.id = oi.item_id
         WHERE oi.order_id = ?
         ORDER BY oi.id ASC`
      )
      .all(orderId) as OrderItemDetailRow[];

    return {
      ok: true as const,
      order: {
        ...createdOrder,
        items: createdItems,
      },
    };
  });

  const outcome = placeOrderTx(req.user!.id, normalizedItems);
  if (!outcome.ok) {
    res.status(409).json({
      error: 'item_unavailable',
      unavailableItems: outcome.unavailableItems,
    });
    return;
  }

  res.status(201).json({ order: outcome.order });
});

studentRouter.post('/orders/:id/cancel', (req: AuthenticatedRequest, res) => {
  const orderId = Number(req.params.id);
  if (!Number.isInteger(orderId) || orderId <= 0) {
    res.status(400).json({ error: 'invalid_order_id' });
    return;
  }

  const existing = db
    .prepare('SELECT id, user_id, status FROM orders WHERE id = ? AND user_id = ?')
    .get(orderId, req.user!.id) as { id: number; user_id: number; status: string } | undefined;

  if (!existing) {
    res.status(404).json({ error: 'order_not_found' });
    return;
  }

  // Only orders still in 'received' status can be cancelled by the student.
  const updateResult = db
    .prepare(
      `UPDATE orders
       SET status = 'cancelled', updated_at = datetime('now')
       WHERE id = ? AND user_id = ? AND status = 'received'`
    )
    .run(orderId, req.user!.id);

  if (updateResult.changes === 0) {
    res.status(409).json({ error: 'cannot_cancel_order' });
    return;
  }

  const updatedOrder = db
    .prepare(
      `SELECT id, user_id, order_type, status, total_amount, created_at, updated_at
       FROM orders WHERE id = ?`
    )
    .get(orderId) as OrderRow;

  res.json({ order: updatedOrder });
});
