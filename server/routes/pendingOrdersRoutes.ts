// Authenticated SQLite-backed pending-payment order store ensuring unpaid orders never enter the confirmed kitchen queue until paid via Direct UPI or confirmed by Canteen Staff.

import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { db } from '../../db/database.ts';
import { asyncHandler } from '../asyncHandler.ts';
import { appendAuditLog } from '../engine/auditLogger.ts';
import { enqueueDomainEventInTx, scheduleEventBusDispatch } from '../engine/eventBus.ts';
import { extractIdempotencyKey, IdempotencyError, runAtomicWithIdempotency } from '../engine/idempotency.ts';
import {
  cancelAndRefundOrderViaEngine,
  OrderWorkflowError,
  upsertOrderExecutionInTx,
} from '../engine/orderWorkflowService.ts';
import { OrderStateMachineError } from '../engine/stateMachine.ts';
import { requireFirebaseVerifiedUser, type AuthenticatedRequest } from '../firebaseAuth.ts';
import { buildTrackOrderUrl, isMailerConfigured, sendOrderNotificationEmail } from '../mailer.ts';
import {
  validateOrderItemsServerAvailability,
  type ServerMenuItemType,
} from '../menuAvailabilityStore.ts';
import {
  fetchCallerFirestoreRole,
  getMerchantSettlementAccount,
  linkTransactionConfirmedOrder,
  recordPaymentTransaction,
  type OrderPaymentMethod,
  type PendingOrderItem,
  type PendingOrderRow,
} from '../paymentStore.ts';
import { claimOrderEmailDispatch, releaseOrderEmailDispatch } from '../wasteStore.ts';

const VALID_PAYMENT_METHODS = new Set<OrderPaymentMethod>([
  'upi',
  'card',
  'campus_wallet',
  'cash_counter',
]);
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const CAMPUS_ID_RE = /^(|[A-Z0-9_-]{4,32})$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PAYMENT_REF_RE = /^[A-Za-z0-9_\- ]{4,64}$/;
const SAFE_IMAGE_PATH_RE = /^\/images\/menu\/[a-zA-Z0-9._-]+\.webp$/;

function getTodayIsoDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function generateOrderNumber(): string {
  const timePart = String(Date.now()).slice(-4);
  const randPart = String(Math.floor(10 + Math.random() * 90));
  return `M${timePart}${randPart}`;
}

function mapRowToApiOrder(row: PendingOrderRow) {
  let items: PendingOrderItem[] = [];
  try {
    const parsed = JSON.parse(row.items_json);
    if (Array.isArray(parsed)) {
      items = parsed as PendingOrderItem[];
    }
  } catch {
    items = [];
  }

  return {
    id: row.id,
    order_number: row.order_number,
    user_id: row.user_id === 'walk_in' ? null : row.user_id,
    customer_name: row.customer_name,
    campus_id: row.campus_id || null,
    notify_email: row.notify_email || null,
    order_type: row.order_type,
    status: row.status,
    payment_method: row.payment_method,
    payment_status: row.payment_status,
    payment_ref: row.payment_ref,
    confirmed_order_id: row.confirmed_order_id || undefined,
    total_amount: row.total_amount,
    order_date: row.order_date,
    items_summary: row.items_summary,
    estimated_prep_minutes: Number(row.estimated_prep_minutes ?? 0),
    has_made_to_order: Number(row.has_made_to_order ?? 0) === 1,
    created_at: row.created_at,
    updated_at: row.updated_at,
    items,
  };
}

async function dispatchEmailAlert(params: {
  row: PendingOrderRow;
  items: PendingOrderItem[];
  event: 'payment_pending' | 'received' | 'cancelled';
  language: 'en' | 'hi';
}) {
  const { row, items, event, language } = params;
  const emailConfigured = isMailerConfigured();
  if (!row.notify_email || !emailConfigured) {
    return { ok: true, emailSent: false, emailConfigured };
  }

  const claimed = claimOrderEmailDispatch(row.order_number, event, row.notify_email);
  if (!claimed) {
    return { ok: true, emailSent: true, emailConfigured };
  }

  const merchant = getMerchantSettlementAccount();
  const emailRes = await sendOrderNotificationEmail({
    to: row.notify_email,
    event,
    orderId: row.confirmed_order_id || row.id,
    orderNumber: row.order_number,
    orderType: row.order_type,
    customerName: row.customer_name,
    campusId: row.campus_id,
    paymentMethod: row.payment_method,
    paymentStatus: row.payment_status,
    paymentRef: row.payment_ref,
    settledToLabel: `${merchant.account_holder_name} (${merchant.bank_name} •••• ${merchant.account_last4})`,
    totalAmount: row.total_amount,
    orderDate: row.order_date,
    estimatedPrepMinutes: Number(row.estimated_prep_minutes ?? 0),
    hasMadeToOrder: Number(row.has_made_to_order ?? 0) === 1,
    language,
    trackOrderUrl: buildTrackOrderUrl(row.order_number),
    items: items.map((line) => ({
      name: language === 'hi' ? line.name_hi : line.name_en,
      quantity: line.quantity,
      unitPrice: line.unit_price,
      itemType: line.item_type,
      prepTimeMinutes: line.prep_time_minutes,
    })),
  }).catch(() => ({ sent: false }));

  if (!emailRes.sent) {
    releaseOrderEmailDispatch(row.order_number, event);
  }

  return {
    ok: true,
    emailSent: emailRes.sent,
    emailConfigured,
  };
}

export const pendingOrdersRouter = Router();

// Create a new unpaid (pending_payment) order awaiting Direct UPI confirmation or counter cash payment.
pendingOrdersRouter.post(
  '/',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const caller = req.firebaseUser!;
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'invalid_payload' });
      return;
    }

    const callerRole = await fetchCallerFirestoreRole(req);
    if (callerRole === 'waste_collector' || callerRole === 'staff_unverified') {
      res.status(403).json({
        error:
          callerRole === 'staff_unverified'
            ? 'staff_verification_pending'
            : 'forbidden_for_collector',
      });
      return;
    }

    const orderType = body.orderType === 'walk_in' ? 'walk_in' : 'online';
    if (orderType === 'walk_in') {
      if (callerRole !== 'staff') {
        res.status(403).json({ error: 'staff_only' });
        return;
      }
    }

    const customerName =
      typeof body.customerName === 'string' && body.customerName.trim().length > 0
        ? body.customerName.trim().slice(0, 80)
        : orderType === 'walk_in'
          ? 'Walk-in'
          : 'Student';
    const campusId = typeof body.campusId === 'string' ? body.campusId.trim().toUpperCase() : '';
    const requestedEmail =
      typeof body.notifyEmail === 'string' ? body.notifyEmail.trim().toLowerCase().slice(0, 254) : '';
    const verifiedCallerEmail = (caller.email || '').trim().toLowerCase().slice(0, 254);
    const notifyEmail = orderType === 'online' ? verifiedCallerEmail || requestedEmail : requestedEmail;
    const rawMethod = typeof body.paymentMethod === 'string' ? body.paymentMethod.trim() : 'upi';
    const paymentMethod: OrderPaymentMethod = VALID_PAYMENT_METHODS.has(rawMethod as OrderPaymentMethod)
      ? (rawMethod as OrderPaymentMethod)
      : 'upi';
    const language = body.language === 'hi' ? 'hi' : 'en';

    if (!CAMPUS_ID_RE.test(campusId)) {
      res.status(400).json({ error: 'invalid_campus_id' });
      return;
    }
    if (notifyEmail && !EMAIL_RE.test(notifyEmail)) {
      res.status(400).json({ error: 'invalid_email' });
      return;
    }

    const rawItems = Array.isArray(body.items) ? body.items.slice(0, 50) : [];
    const orderId = `pend_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const items: PendingOrderItem[] = [];
    let totalAmount = 0;

    for (let idx = 0; idx < rawItems.length; idx += 1) {
      const entry = rawItems[idx];
      if (!entry || typeof entry !== 'object') continue;
      const itemObj = entry as Record<string, unknown>;
      const itemId = typeof itemObj.item_id === 'string' ? itemObj.item_id.trim() : '';
      const nameEn = typeof itemObj.name_en === 'string' ? itemObj.name_en.trim().slice(0, 100) : '';
      const nameHi = typeof itemObj.name_hi === 'string' ? itemObj.name_hi.trim().slice(0, 100) : nameEn;
      const rawImg = typeof itemObj.image_path === 'string' ? itemObj.image_path.trim() : '';
      const imagePath = SAFE_IMAGE_PATH_RE.test(rawImg) ? rawImg : null;
      const quantity = Math.floor(Number(itemObj.quantity));
      const unitPrice = Number(itemObj.unit_price);

      if (
        !SAFE_ID_RE.test(itemId) ||
        !nameEn ||
        !Number.isFinite(quantity) ||
        quantity < 1 ||
        quantity > 50 ||
        !Number.isFinite(unitPrice) ||
        unitPrice < 0 ||
        unitPrice > 10000
      ) {
        continue;
      }

      const rawItemType: ServerMenuItemType =
        itemObj.item_type === 'made_to_order' ? 'made_to_order' : 'ready_to_serve';
      const rawPrepMins =
        rawItemType === 'made_to_order'
          ? Math.max(1, Math.min(180, Math.round(Number(itemObj.prep_time_minutes) || 10)))
          : 0;

      totalAmount += unitPrice * quantity;
      items.push({
        id: `line_${idx}`,
        order_id: orderId,
        item_id: itemId,
        quantity,
        unit_price: Math.round(unitPrice * 100) / 100,
        name_en: nameEn,
        name_hi: nameHi || nameEn,
        image_path: imagePath,
        item_type: rawItemType,
        prep_time_minutes: rawPrepMins,
      });
    }

    if (items.length === 0) {
      res.status(400).json({ error: 'missing_items' });
      return;
    }

    // Server-side availability validation & authoritative prep-time calculation.
    const serverCheck = validateOrderItemsServerAvailability(items);
    if (!serverCheck.ok) {
      res.status(409).json({
        error: 'items_unavailable',
        unavailableItems: serverCheck.unavailableItems,
      });
      return;
    }

    const enrichedItems: PendingOrderItem[] = items.map((line) => {
      const meta = serverCheck.resolvedMeta.get(line.item_id);
      return {
        ...line,
        item_type: meta?.item_type ?? line.item_type ?? 'ready_to_serve',
        prep_time_minutes: meta?.prep_time_minutes ?? line.prep_time_minutes ?? 0,
      };
    });

    let idempotencyKey: string | null = null;
    try {
      idempotencyKey = extractIdempotencyKey(req);
    } catch (err) {
      if (err instanceof IdempotencyError) {
        res.status(err.httpStatus).json({ error: err.code, message: err.message });
        return;
      }
      throw err;
    }

    const rawBodyOrderNumber =
      typeof body.orderNumber === 'string' && /^[A-Z0-9-]{4,24}$/.test(body.orderNumber.trim().toUpperCase())
        ? body.orderNumber.trim().toUpperCase()
        : '';
    const orderNumber = rawBodyOrderNumber || generateOrderNumber();
    const orderDate = getTodayIsoDate();
    const nowIso = new Date().toISOString();
    const roundedTotal = Math.round(totalAmount * 100) / 100;
    const itemsSummary = enrichedItems
      .map((line) => `${line.name_en} x${line.quantity}`)
      .join('; ')
      .slice(0, 420);

    const row: PendingOrderRow = {
      id: orderId,
      order_number: orderNumber,
      user_id: orderType === 'walk_in' ? 'walk_in' : caller.uid,
      customer_name: customerName,
      campus_id: campusId,
      notify_email: notifyEmail,
      order_type: orderType,
      status: 'pending_payment',
      payment_method: paymentMethod,
      payment_status: 'pending',
      payment_ref: '',
      confirmed_order_id: '',
      total_amount: roundedTotal,
      order_date: orderDate,
      items_summary: itemsSummary,
      items_json: JSON.stringify(enrichedItems),
      estimated_prep_minutes: serverCheck.estimatedPrepMinutes,
      has_made_to_order: serverCheck.hasMadeToOrder ? 1 : 0,
      created_at: nowIso,
      updated_at: nowIso,
    };

    let outcome;
    try {
      outcome = runAtomicWithIdempotency({
        rawKey: idempotencyKey,
        scope: 'create_pending_order',
        actorUid: caller.uid,
        payload: {
          orderType,
          customerName,
          campusId,
          paymentMethod,
          items: enrichedItems.map((l) => ({ item_id: l.item_id, quantity: l.quantity })),
        },
        executeInTx: () => {
          db.prepare(
            `INSERT INTO pending_orders (
              id, order_number, user_id, customer_name, campus_id, notify_email,
              order_type, status, payment_method, payment_status, payment_ref,
              confirmed_order_id, total_amount, order_date, items_summary, items_json,
              estimated_prep_minutes, has_made_to_order, created_at, updated_at
            ) VALUES (
              @id, @order_number, @user_id, @customer_name, @campus_id, @notify_email,
              @order_type, @status, @payment_method, @payment_status, @payment_ref,
              @confirmed_order_id, @total_amount, @order_date, @items_summary, @items_json,
              @estimated_prep_minutes, @has_made_to_order, @created_at, @updated_at
            )`
          ).run(row);

          upsertOrderExecutionInTx({
            orderId: row.id,
            pendingOrderId: row.id,
            orderNumber: row.order_number,
            userId: row.user_id,
            customerName: row.customer_name,
            campusId: row.campus_id,
            notifyEmail: row.notify_email,
            orderType: row.order_type,
            status: 'pending_payment',
            paymentMethod: row.payment_method,
            paymentStatus: 'pending',
            paymentRef: '',
            totalAmount: row.total_amount,
            orderDate: row.order_date,
            estimatedPrepMinutes: Number(row.estimated_prep_minutes ?? 0),
            hasMadeToOrder: Number(row.has_made_to_order ?? 0) === 1,
            items: enrichedItems,
            createdAt: nowIso,
            actorUid: caller.uid,
            actorRole: callerRole,
            actorEmail: caller.email || '',
            ipAddress: req.ip || '',
            language,
            emitEvent: false,
          });

          appendAuditLog({
            actorUid: caller.uid,
            actorRole: callerRole,
            actorEmail: caller.email || '',
            action: 'order.pending_created',
            entityType: 'order',
            entityId: row.id,
            fromState: '',
            toState: 'pending_payment',
            idempotencyKey: idempotencyKey || '',
            ipAddress: req.ip || '',
            metadata: {
              orderNumber: row.order_number,
              orderType: row.order_type,
              paymentMethod: row.payment_method,
              totalAmount: row.total_amount,
            },
            createdAt: nowIso,
          });

          enqueueDomainEventInTx({
            eventType: 'order.created',
            aggregateId: row.id,
            payload: {
              orderId: row.id,
              orderNumber: row.order_number,
              orderType: row.order_type,
              customerName: row.customer_name,
              campusId: row.campus_id,
              notifyEmail: row.notify_email,
              paymentMethod: row.payment_method,
              paymentStatus: 'pending',
              totalAmount: row.total_amount,
              orderDate: row.order_date,
              estimatedPrepMinutes: Number(row.estimated_prep_minutes ?? 0),
              hasMadeToOrder: Number(row.has_made_to_order ?? 0) === 1,
              language,
              items: enrichedItems,
            },
            createdAt: nowIso,
          });

          return {
            status: 201,
            body: {
              ok: true,
              order: mapRowToApiOrder(row),
            },
          };
        },
      });
    } catch (err) {
      if (err instanceof IdempotencyError) {
        res.status(err.httpStatus).json({ error: err.code, message: err.message });
        return;
      }
      throw err;
    }

    if (outcome.replayed) {
      res.status(outcome.status).json(outcome.body);
      return;
    }

    const delivery = await dispatchEmailAlert({
      row,
      items: enrichedItems,
      event: 'payment_pending',
      language,
    });
    scheduleEventBusDispatch();

    res.status(201).json({
      ok: true,
      order: outcome.body.order,
      delivery,
    });
  })
);

// List authenticated student's active pending_payment orders (and paid orders not yet synced to Firestore).
pendingOrdersRouter.get(
  '/mine',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const role = await fetchCallerFirestoreRole(req);
    if (role === 'waste_collector' || role === 'staff_unverified') {
      res.status(403).json({
        error: role === 'staff_unverified' ? 'staff_verification_pending' : 'forbidden_for_collector',
      });
      return;
    }
    const caller = req.firebaseUser!;
    const rows = db
      .prepare(
        `SELECT * FROM pending_orders
         WHERE user_id = ?
           AND (
             status = 'pending_payment'
             OR (status = 'received' AND confirmed_order_id = '')
           )
         ORDER BY created_at DESC
         LIMIT 50`
      )
      .all(caller.uid) as PendingOrderRow[];

    res.json({
      orders: rows.map(mapRowToApiOrder),
    });
  })
);

// List all unpaid orders for Staff / Admin live queue.
pendingOrdersRouter.get(
  '/staff',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const role = await fetchCallerFirestoreRole(req);
    if (role !== 'staff') {
      res.status(403).json({
        error: role === 'staff_unverified' ? 'staff_verification_pending' : 'staff_only',
      });
      return;
    }

    const rows = db
      .prepare(
        `SELECT * FROM pending_orders
         WHERE status = 'pending_payment'
         ORDER BY created_at ASC
         LIMIT 100`
      )
      .all() as PendingOrderRow[];

    res.json({
      orders: rows.map(mapRowToApiOrder),
    });
  })
);

// List all pending/counter/cancelled server orders for Admin order history exports (CSV / Google Sheets).
pendingOrdersRouter.get(
  '/admin/all',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const role = await fetchCallerFirestoreRole(req);
    if (role !== 'admin') {
      res.status(403).json({ error: 'admin_only' });
      return;
    }

    const rows = db
      .prepare(
        `SELECT * FROM pending_orders
         ORDER BY created_at DESC
         LIMIT 500`
      )
      .all() as PendingOrderRow[];

    res.json({
      orders: rows.map(mapRowToApiOrder),
    });
  })
);

// Link a verified paid pending order to its committed Firestore order ID.
pendingOrdersRouter.post(
  '/:id/link-confirmed',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const caller = req.firebaseUser!;
    const id = req.params.id;
    const body = (req.body as Record<string, unknown>) ?? {};
    const confirmedOrderId =
      typeof body.confirmedOrderId === 'string' ? body.confirmedOrderId.trim() : '';

    if (!SAFE_ID_RE.test(id) || !SAFE_ID_RE.test(confirmedOrderId)) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }

    const row = db
      .prepare('SELECT * FROM pending_orders WHERE id = ?')
      .get(id) as PendingOrderRow | undefined;
    if (!row) {
      res.status(404).json({ error: 'order_not_found' });
      return;
    }
    if (row.user_id !== caller.uid) {
      const role = await fetchCallerFirestoreRole(req);
      if (role !== 'staff') {
        res.status(403).json({ error: 'forbidden' });
        return;
      }
    }
    if (row.payment_status !== 'paid') {
      res.status(409).json({ error: 'payment_not_verified' });
      return;
    }

    const linkRole = row.user_id === caller.uid ? 'student' : 'staff';
    const parsedItems = mapRowToApiOrder(row).items;
    const nowIso = new Date().toISOString();

    const linkTx = db.transaction(() => {
      db.prepare(
        `UPDATE pending_orders
         SET confirmed_order_id = ?, updated_at = ?
         WHERE id = ?`
      ).run(confirmedOrderId, nowIso, id);

      linkTransactionConfirmedOrder(id, confirmedOrderId);

      const { insight } = upsertOrderExecutionInTx({
        orderId: confirmedOrderId,
        pendingOrderId: row.id,
        orderNumber: row.order_number,
        userId: row.user_id,
        customerName: row.customer_name,
        campusId: row.campus_id,
        notifyEmail: row.notify_email,
        orderType: row.order_type,
        status: 'received',
        paymentMethod: row.payment_method,
        paymentStatus: 'paid',
        paymentRef: row.payment_ref,
        totalAmount: row.total_amount,
        orderDate: row.order_date,
        estimatedPrepMinutes: Number(row.estimated_prep_minutes ?? 0),
        hasMadeToOrder: Number(row.has_made_to_order ?? 0) === 1,
        items: parsedItems,
        createdAt: row.created_at,
        actorUid: caller.uid,
        actorRole: linkRole,
        actorEmail: caller.email || '',
        ipAddress: req.ip || '',
        emitEvent: false,
      });

      appendAuditLog({
        actorUid: caller.uid,
        actorRole: linkRole,
        actorEmail: caller.email || '',
        action: 'order.linked_confirmed_id',
        entityType: 'order',
        entityId: confirmedOrderId,
        fromState: row.status,
        toState: 'received',
        ipAddress: req.ip || '',
        metadata: {
          pendingOrderId: row.id,
          orderNumber: row.order_number,
          fifoPosition: insight?.fifoPosition ?? 0,
          etaMinutes: insight?.etaMinutes ?? 0,
        },
        createdAt: nowIso,
      });

      return insight;
    });

    const insight = linkTx.immediate();
    res.json({ ok: true, queueInsight: insight });
  })
);

// Staff or Admin confirms payment received at the counter after committing confirmed order to Firestore.
pendingOrdersRouter.post(
  '/:id/staff-confirm',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const role = await fetchCallerFirestoreRole(req);
    if (role !== 'staff') {
      res.status(403).json({
        error: role === 'staff_unverified' ? 'staff_verification_pending' : 'staff_only',
      });
      return;
    }

    const id = req.params.id;
    if (!SAFE_ID_RE.test(id)) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }

    const row = db
      .prepare('SELECT * FROM pending_orders WHERE id = ?')
      .get(id) as PendingOrderRow | undefined;
    if (!row) {
      res.status(404).json({ error: 'order_not_found' });
      return;
    }
    if (row.status !== 'pending_payment') {
      res.status(409).json({ error: 'already_processed' });
      return;
    }

    const body = (req.body as Record<string, unknown>) ?? {};
    const rawMethod = typeof body.paymentMethod === 'string' ? body.paymentMethod.trim() : row.payment_method;
    const paymentMethod: OrderPaymentMethod = VALID_PAYMENT_METHODS.has(rawMethod as OrderPaymentMethod)
      ? (rawMethod as OrderPaymentMethod)
      : row.payment_method;
    const paymentRef = typeof body.paymentRef === 'string' ? body.paymentRef.trim() : '';
    const confirmedOrderId =
      typeof body.confirmedOrderId === 'string' ? body.confirmedOrderId.trim() : '';
    const language = body.language === 'hi' ? 'hi' : 'en';

    if (!PAYMENT_REF_RE.test(paymentRef) || !SAFE_ID_RE.test(confirmedOrderId)) {
      res.status(400).json({ error: 'invalid_payment_confirmation' });
      return;
    }

    const caller = req.firebaseUser!;
    let idempotencyKey: string | null = null;
    try {
      idempotencyKey = extractIdempotencyKey(req);
    } catch (err) {
      if (err instanceof IdempotencyError) {
        res.status(err.httpStatus).json({ error: err.code, message: err.message });
        return;
      }
      throw err;
    }

    const nowIso = new Date().toISOString();
    const merchant = getMerchantSettlementAccount();
    const parsedItems = mapRowToApiOrder(row).items;

    let outcome;
    try {
      outcome = runAtomicWithIdempotency<Record<string, unknown>>({
        rawKey: idempotencyKey,
        scope: `staff_confirm:${id}`,
        actorUid: caller.uid,
        payload: { id, paymentMethod, paymentRef, confirmedOrderId },
        executeInTx: () => {
          const updateRes = db
            .prepare(
              `UPDATE pending_orders
               SET status = 'received',
                   payment_status = 'paid',
                   payment_method = ?,
                   payment_ref = ?,
                   confirmed_order_id = ?,
                   updated_at = ?
               WHERE id = ? AND status = 'pending_payment'`
            )
            .run(paymentMethod, paymentRef, confirmedOrderId, nowIso, id);

          if (updateRes.changes !== 1) {
            return { status: 409, body: { error: 'already_processed' } };
          }

          recordPaymentTransaction({
            id: `tx_${randomUUID().replace(/-/g, '').slice(0, 20)}`,
            pending_order_id: row.id,
            confirmed_order_id: confirmedOrderId,
            order_number: row.order_number,
            user_id: row.user_id,
            customer_name: row.customer_name,
            campus_id: row.campus_id,
            amount: row.total_amount,
            currency: 'INR',
            payment_channel: paymentMethod === 'upi' ? 'upi' : 'counter',
            payment_method: paymentMethod,
            instrument_detail:
              paymentMethod === 'cash_counter'
                ? 'Cash at Counter'
                : paymentMethod === 'upi'
                  ? 'Direct UPI (Staff Verified)'
                  : `Counter (${paymentMethod.toUpperCase()})`,
            payment_ref: paymentRef,
            status: 'verified',
            settled_to_name: merchant.account_holder_name,
            settled_to_bank: merchant.bank_name,
            settled_to_account_last4: merchant.account_last4,
            settled_to_ifsc: merchant.ifsc_code,
            settled_to_upi: merchant.upi_id,
            created_at: nowIso,
          });

          const { insight } = upsertOrderExecutionInTx({
            orderId: confirmedOrderId,
            pendingOrderId: row.id,
            orderNumber: row.order_number,
            userId: row.user_id,
            customerName: row.customer_name,
            campusId: row.campus_id,
            notifyEmail: row.notify_email,
            orderType: row.order_type,
            status: 'received',
            paymentMethod,
            paymentStatus: 'paid',
            paymentRef,
            totalAmount: row.total_amount,
            orderDate: row.order_date,
            estimatedPrepMinutes: Number(row.estimated_prep_minutes ?? 0),
            hasMadeToOrder: Number(row.has_made_to_order ?? 0) === 1,
            items: parsedItems,
            createdAt: row.created_at,
            actorUid: caller.uid,
            actorRole: role,
            actorEmail: caller.email || '',
            ipAddress: req.ip || '',
            language,
            emitEvent: false,
          });

          appendAuditLog({
            actorUid: caller.uid,
            actorRole: role,
            actorEmail: caller.email || '',
            action: 'payment.staff_confirmed',
            entityType: 'order',
            entityId: confirmedOrderId,
            fromState: 'pending_payment',
            toState: 'received',
            idempotencyKey: idempotencyKey || '',
            ipAddress: req.ip || '',
            metadata: {
              pendingOrderId: row.id,
              orderNumber: row.order_number,
              paymentMethod,
              paymentRef,
              fifoPosition: insight?.fifoPosition ?? 0,
              etaMinutes: insight?.etaMinutes ?? 0,
            },
            createdAt: nowIso,
          });

          enqueueDomainEventInTx({
            eventType: 'order.payment_confirmed',
            aggregateId: confirmedOrderId,
            payload: {
              orderId: confirmedOrderId,
              orderNumber: row.order_number,
              orderType: row.order_type,
              customerName: row.customer_name,
              campusId: row.campus_id,
              notifyEmail: row.notify_email,
              paymentMethod,
              paymentStatus: 'paid',
              paymentRef,
              totalAmount: row.total_amount,
              orderDate: row.order_date,
              estimatedPrepMinutes: Number(row.estimated_prep_minutes ?? 0),
              hasMadeToOrder: Number(row.has_made_to_order ?? 0) === 1,
              language,
              items: parsedItems,
            },
            createdAt: nowIso,
          });

          return {
            status: 200,
            body: {
              ok: true,
              queueInsight: insight,
            },
          };
        },
      });
    } catch (err) {
      if (err instanceof IdempotencyError) {
        res.status(err.httpStatus).json({ error: err.code, message: err.message });
        return;
      }
      throw err;
    }

    if (outcome.status !== 200) {
      res.status(outcome.status).json(outcome.body);
      return;
    }
    if (outcome.replayed) {
      res.status(outcome.status).json(outcome.body);
      return;
    }

    const updatedRow: PendingOrderRow = {
      ...row,
      status: 'received',
      payment_status: 'paid',
      payment_method: paymentMethod,
      payment_ref: paymentRef,
      confirmed_order_id: confirmedOrderId,
      updated_at: nowIso,
    };

    const mapped = mapRowToApiOrder(updatedRow);
    const delivery = await dispatchEmailAlert({
      row: updatedRow,
      items: mapped.items,
      event: 'received',
      language,
    });
    scheduleEventBusDispatch();

    res.json({
      ok: true,
      order: mapped,
      queueInsight: outcome.body.queueInsight ?? null,
      delivery,
    });
  })
);

// Cancel an unpaid order (allowed for order owner or Staff/Admin).
pendingOrdersRouter.post(
  '/:id/cancel',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const caller = req.firebaseUser!;
    const id = req.params.id;
    if (!SAFE_ID_RE.test(id)) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }

    const row = db
      .prepare('SELECT * FROM pending_orders WHERE id = ?')
      .get(id) as PendingOrderRow | undefined;
    if (!row) {
      res.status(404).json({ error: 'order_not_found' });
      return;
    }

    const role = await fetchCallerFirestoreRole(req);
    if (row.user_id !== caller.uid && role !== 'staff' && role !== 'admin') {
      res.status(403).json({ error: 'forbidden' });
      return;
    }

    if (row.status !== 'pending_payment') {
      res.status(409).json({ error: 'cannot_cancel' });
      return;
    }

    const body = (req.body as Record<string, unknown>) ?? {};
    const language = body.language === 'hi' ? 'hi' : 'en';
    const reason = typeof body.reason === 'string' ? body.reason : '';
    const mappedBefore = mapRowToApiOrder(row);

    let idempotencyKey: string | null = null;
    try {
      idempotencyKey = extractIdempotencyKey(req);
      const outcome = cancelAndRefundOrderViaEngine({
        rawKey: idempotencyKey,
        orderIdOrNumber: row.id,
        reason,
        actorUid: caller.uid,
        actorRole: row.user_id === caller.uid ? 'student' : role,
        actorEmail: caller.email || '',
        ipAddress: req.ip || '',
        language,
        fallbackSnapshot: {
          orderId: row.id,
          pendingOrderId: row.id,
          orderNumber: row.order_number,
          userId: row.user_id,
          customerName: row.customer_name,
          campusId: row.campus_id,
          notifyEmail: row.notify_email,
          orderType: row.order_type,
          status: row.status,
          paymentMethod: row.payment_method,
          paymentStatus: row.payment_status,
          paymentRef: row.payment_ref,
          totalAmount: row.total_amount,
          orderDate: row.order_date,
          estimatedPrepMinutes: Number(row.estimated_prep_minutes ?? 0),
          hasMadeToOrder: Number(row.has_made_to_order ?? 0) === 1,
          items: mappedBefore.items,
          createdAt: row.created_at,
          language,
        },
      });

      if (outcome.replayed) {
        res.status(outcome.status).json(outcome.body);
        return;
      }

      const updatedRow: PendingOrderRow = {
        ...row,
        status: 'cancelled',
        updated_at: new Date().toISOString(),
      };
      const mapped = mapRowToApiOrder(updatedRow);
      const delivery = await dispatchEmailAlert({
        row: updatedRow,
        items: mapped.items,
        event: 'cancelled',
        language,
      });

      res.json({
        ok: true,
        order: mapped,
        refund: outcome.body.refund ?? null,
        delivery,
      });
    } catch (err) {
      if (err instanceof IdempotencyError) {
        res.status(err.httpStatus).json({ error: err.code, message: err.message });
        return;
      }
      if (err instanceof OrderStateMachineError || err instanceof OrderWorkflowError) {
        res.status(err.httpStatus).json({ error: err.code, message: err.message });
        return;
      }
      throw err;
    }
  })
);
