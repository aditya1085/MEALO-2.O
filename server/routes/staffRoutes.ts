// AI-assisted draft - reviewed by team
// Staff API endpoints: live order queue, forward-only status updates, sold-out toggles, and walk-in orders.

import { Router } from 'express';
import { db } from '../../db/database.ts';
import { createRequireAuth, requireRole, type AuthenticatedRequest } from '../auth.ts';
import { findPublicUserById } from './authRoutes.ts';

interface StaffOrderRow {
  id: number;
  user_id: number | null;
  customer_name: string | null;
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

const NEXT_STATUS: Record<string, 'preparing' | 'ready' | 'collected' | undefined> = {
  received: 'preparing',
  preparing: 'ready',
  ready: 'collected',
};

const requireAuth = createRequireAuth(findPublicUserById);
export const staffRouter = Router();

staffRouter.use(requireAuth, requireRole('staff'));

function fetchAllOrdersWithItems() {
  // Oldest orders come first so kitchen staff handle requests in arrival order.
  const orders = db
    .prepare(
      `SELECT o.id, o.user_id, u.name AS customer_name, o.order_type, o.status, o.total_amount, o.created_at, o.updated_at
       FROM orders o
       LEFT JOIN users u ON u.id = o.user_id
       ORDER BY datetime(o.created_at) ASC, o.id ASC`
    )
    .all() as StaffOrderRow[];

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

staffRouter.get('/orders', (_req: AuthenticatedRequest, res) => {
  const orders = fetchAllOrdersWithItems();
  res.json({ orders });
});

staffRouter.post('/orders/:id/advance', (req: AuthenticatedRequest, res) => {
  const orderId = Number(req.params.id);
  if (!Number.isInteger(orderId) || orderId <= 0) {
    res.status(400).json({ error: 'invalid_order_id' });
    return;
  }

  const existing = db
    .prepare('SELECT id, status FROM orders WHERE id = ?')
    .get(orderId) as { id: number; status: string } | undefined;

  if (!existing) {
    res.status(404).json({ error: 'order_not_found' });
    return;
  }

  const nextStatus = NEXT_STATUS[existing.status];
  if (!nextStatus) {
    res.status(409).json({ error: 'cannot_advance_order' });
    return;
  }

  // Enforce forward-only transition atomically in SQLite.
  const updateResult = db
    .prepare(
      `UPDATE orders
       SET status = ?, updated_at = datetime('now')
       WHERE id = ? AND status = ?`
    )
    .run(nextStatus, orderId, existing.status);

  if (updateResult.changes === 0) {
    res.status(409).json({ error: 'order_status_changed' });
    return;
  }

  const updated = db
    .prepare(
      `SELECT o.id, o.user_id, u.name AS customer_name, o.order_type, o.status, o.total_amount, o.created_at, o.updated_at
       FROM orders o
       LEFT JOIN users u ON u.id = o.user_id
       WHERE o.id = ?`
    )
    .get(orderId) as StaffOrderRow;

  res.json({ order: updated });
});

staffRouter.post('/orders/:id/cancel', (req: AuthenticatedRequest, res) => {
  const orderId = Number(req.params.id);
  if (!Number.isInteger(orderId) || orderId <= 0) {
    res.status(400).json({ error: 'invalid_order_id' });
    return;
  }

  const existing = db
    .prepare('SELECT id, status FROM orders WHERE id = ?')
    .get(orderId) as { id: number; status: string } | undefined;

  if (!existing) {
    res.status(404).json({ error: 'order_not_found' });
    return;
  }

  const updateResult = db
    .prepare(
      `UPDATE orders
       SET status = 'cancelled', updated_at = datetime('now')
       WHERE id = ? AND status IN ('received', 'preparing', 'ready')`
    )
    .run(orderId);

  if (updateResult.changes === 0) {
    res.status(409).json({ error: 'cannot_cancel_order' });
    return;
  }

  const updated = db
    .prepare(
      `SELECT o.id, o.user_id, u.name AS customer_name, o.order_type, o.status, o.total_amount, o.created_at, o.updated_at
       FROM orders o
       LEFT JOIN users u ON u.id = o.user_id
       WHERE o.id = ?`
    )
    .get(orderId) as StaffOrderRow;

  res.json({ order: updated });
});

staffRouter.get('/menu', (_req: AuthenticatedRequest, res) => {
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

staffRouter.patch('/menu/:id/availability', (req: AuthenticatedRequest, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isInteger(itemId) || itemId <= 0) {
    res.status(400).json({ error: 'invalid_item_id' });
    return;
  }

  const isAvailableInput = req.body?.isAvailable;
  if (typeof isAvailableInput !== 'boolean') {
    res.status(400).json({ error: 'invalid_availability' });
    return;
  }

  const nextValue = isAvailableInput ? 1 : 0;
  const result = db
    .prepare('UPDATE menu_items SET is_available = ? WHERE id = ? AND is_active = 1')
    .run(nextValue, itemId);

  if (result.changes === 0) {
    res.status(404).json({ error: 'item_not_found' });
    return;
  }

  const updatedItem = db
    .prepare(
      `SELECT id, name_en, name_hi, category_en, category_hi, price, image_path, is_available, is_active
       FROM menu_items WHERE id = ?`
    )
    .get(itemId) as MenuItemRow;

  res.json({ item: updatedItem });
});

staffRouter.post('/walkin-orders', (req: AuthenticatedRequest, res) => {
  const rawItems = req.body?.items;
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    res.status(400).json({ error: 'empty_cart' });
    return;
  }
  if (rawItems.length > 50) {
    res.status(400).json({ error: 'invalid_order_items' });
    return;
  }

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

  const normalizedItems = Array.from(mergedQuantities.entries()).map(([itemId, quantity]) => ({
    itemId,
    quantity,
  }));

  const createWalkInTx = db.transaction((items: Array<{ itemId: number; quantity: number }>) => {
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
       VALUES (NULL, 'walk_in', 'received', ?)`
    );
    const orderResult = insertOrder.run(totalAmount);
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
        `SELECT id, user_id, NULL AS customer_name, order_type, status, total_amount, created_at, updated_at
         FROM orders WHERE id = ?`
      )
      .get(orderId) as StaffOrderRow;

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

  const outcome = createWalkInTx(normalizedItems);
  if (!outcome.ok) {
    res.status(409).json({
      error: 'item_unavailable',
      unavailableItems: outcome.unavailableItems,
    });
    return;
  }

  res.status(201).json({ order: outcome.order });
});

const VALID_WASTE_REASONS = new Set(['overcooked', 'unsold', 'expired', 'spoiled', 'other']);

staffRouter.get('/waste', (_req: AuthenticatedRequest, res) => {
  const entries = db
    .prepare(
      `SELECT
         w.id,
         w.waste_date,
         w.item_id,
         w.quantity,
         w.reason,
         w.created_at,
         mi.name_en,
         mi.name_hi,
         u.name AS logged_by_name
       FROM waste_records w
       JOIN menu_items mi ON mi.id = w.item_id
       LEFT JOIN users u ON u.id = w.logged_by
       WHERE w.waste_date = date('now')
       ORDER BY w.id DESC`
    )
    .all();

  res.json({ entries });
});

staffRouter.post('/waste', (req: AuthenticatedRequest, res) => {
  const itemId = Number(req.body?.itemId);
  const quantity = Number(req.body?.quantity);
  const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';

  if (
    !Number.isInteger(itemId) ||
    itemId <= 0 ||
    !Number.isInteger(quantity) ||
    quantity <= 0 ||
    quantity > 500 ||
    !VALID_WASTE_REASONS.has(reason)
  ) {
    res.status(400).json({ error: 'invalid_waste_entry' });
    return;
  }

  const itemExists = db.prepare('SELECT id FROM menu_items WHERE id = ?').get(itemId);
  if (!itemExists) {
    res.status(404).json({ error: 'item_not_found' });
    return;
  }

  const insertResult = db
    .prepare(
      `INSERT INTO waste_records (waste_date, item_id, quantity, reason, logged_by)
       VALUES (date('now'), ?, ?, ?, ?)`
    )
    .run(itemId, quantity, reason, req.user!.id);

  const created = db
    .prepare(
      `SELECT
         w.id,
         w.waste_date,
         w.item_id,
         w.quantity,
         w.reason,
         w.created_at,
         mi.name_en,
         mi.name_hi,
         u.name AS logged_by_name
       FROM waste_records w
       JOIN menu_items mi ON mi.id = w.item_id
       LEFT JOIN users u ON u.id = w.logged_by
       WHERE w.id = ?`
    )
    .get(Number(insertResult.lastInsertRowid));

  res.status(201).json({ entry: created });
});

