// Authenticated backend endpoints exposing MEALO workflow engine:
// Order Sync, State Machine Transitions, Cancel & Auto-Refund, Live FIFO/ETA/Batch Insights, Refunds, and Admin Audit Logs.

import { Router } from 'express';
import { asyncHandler } from '../asyncHandler.ts';
import { listAuditLogs } from '../engine/auditLogger.ts';
import { extractIdempotencyKey, IdempotencyError } from '../engine/idempotency.ts';
import {
  cancelAndRefundOrderViaEngine,
  getCounterLedBoardSnapshot,
  getQueueInsightsSnapshot,
  listRefundsForActor,
  OrderWorkflowError,
  syncOrderIdempotently,
  transitionOrderViaEngine,
  type UpsertEngineOrderInput,
} from '../engine/orderWorkflowService.ts';
import {
  OrderStateMachineError,
  type EngineOrderStatus,
} from '../engine/stateMachine.ts';
import { requireFirebaseVerifiedUser, type AuthenticatedRequest } from '../firebaseAuth.ts';
import { fetchCallerFirestoreRole, type OrderPaymentMethod, type PendingOrderItem } from '../paymentStore.ts';

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const ORDER_NUMBER_RE = /^[A-Z0-9-]{2,24}$/;
const VALID_STATUSES = new Set<EngineOrderStatus>([
  'pending_payment',
  'received',
  'preparing',
  'ready',
  'collected',
  'cancelled',
]);
const VALID_PAYMENT_METHODS = new Set<OrderPaymentMethod>([
  'upi',
  'card',
  'campus_wallet',
  'cash_counter',
]);

function parseSnapshotBody(
  body: Record<string, unknown>,
  fallbackOrderId?: string
): Omit<UpsertEngineOrderInput, 'actorUid' | 'actorRole' | 'actorEmail' | 'ipAddress' | 'emitEvent'> | null {
  const orderId =
    typeof body.orderId === 'string' && SAFE_ID_RE.test(body.orderId.trim())
      ? body.orderId.trim()
      : fallbackOrderId && SAFE_ID_RE.test(fallbackOrderId)
        ? fallbackOrderId
        : '';
  const orderNumber =
    typeof body.orderNumber === 'string' ? body.orderNumber.trim().toUpperCase() : '';

  if (!orderId || !ORDER_NUMBER_RE.test(orderNumber)) {
    return null;
  }

  const rawStatus = typeof body.status === 'string' ? body.status.trim() : 'received';
  const status: EngineOrderStatus = VALID_STATUSES.has(rawStatus as EngineOrderStatus)
    ? (rawStatus as EngineOrderStatus)
    : 'received';
  const rawMethod = typeof body.paymentMethod === 'string' ? body.paymentMethod.trim() : 'upi';
  const paymentMethod: OrderPaymentMethod = VALID_PAYMENT_METHODS.has(rawMethod as OrderPaymentMethod)
    ? (rawMethod as OrderPaymentMethod)
    : 'upi';
  const paymentStatus: 'pending' | 'paid' = body.paymentStatus === 'pending' ? 'pending' : 'paid';
  const orderType: 'online' | 'walk_in' = body.orderType === 'walk_in' ? 'walk_in' : 'online';

  const rawItems = Array.isArray(body.items) ? body.items.slice(0, 50) : [];
  const items: PendingOrderItem[] = [];
  for (let idx = 0; idx < rawItems.length; idx += 1) {
    const entry = rawItems[idx];
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const itemId = typeof obj.item_id === 'string' ? obj.item_id.trim() : '';
    const nameEn = typeof obj.name_en === 'string' ? obj.name_en.trim().slice(0, 100) : '';
    const nameHi = typeof obj.name_hi === 'string' ? obj.name_hi.trim().slice(0, 100) : nameEn;
    const quantity = Math.floor(Number(obj.quantity) || 0);
    const unitPrice = Number(obj.unit_price);
    if (!SAFE_ID_RE.test(itemId) || !nameEn || quantity < 1 || !Number.isFinite(unitPrice) || unitPrice < 0) {
      continue;
    }
    const itemType = obj.item_type === 'made_to_order' ? 'made_to_order' : 'ready_to_serve';
    const prepTime =
      itemType === 'made_to_order'
        ? Math.max(1, Math.min(180, Math.round(Number(obj.prep_time_minutes) || 10)))
        : 0;
    items.push({
      id: typeof obj.id === 'string' ? obj.id : `line_${idx}`,
      order_id: orderId,
      item_id: itemId,
      quantity,
      unit_price: Math.round(unitPrice * 100) / 100,
      name_en: nameEn,
      name_hi: nameHi || nameEn,
      image_path: typeof obj.image_path === 'string' ? obj.image_path : null,
      item_type: itemType,
      prep_time_minutes: prepTime,
    });
  }

  const totalAmount = Number(body.totalAmount);
  const estPrep = Math.max(0, Math.min(240, Math.round(Number(body.estimatedPrepMinutes) || 0)));

  return {
    orderId,
    pendingOrderId:
      typeof body.pendingOrderId === 'string' && SAFE_ID_RE.test(body.pendingOrderId.trim())
        ? body.pendingOrderId.trim()
        : '',
    orderNumber,
    userId:
      typeof body.userId === 'string' && body.userId.trim()
        ? body.userId.trim().slice(0, 128)
        : orderType === 'walk_in'
          ? 'walk_in'
          : '',
    customerName:
      typeof body.customerName === 'string' && body.customerName.trim()
        ? body.customerName.trim().slice(0, 80)
        : orderType === 'walk_in'
          ? 'Walk-in'
          : 'Student',
    campusId: typeof body.campusId === 'string' ? body.campusId.trim().toUpperCase().slice(0, 32) : '',
    notifyEmail:
      typeof body.notifyEmail === 'string' ? body.notifyEmail.trim().toLowerCase().slice(0, 254) : '',
    orderType,
    status,
    paymentMethod,
    paymentStatus,
    paymentRef: typeof body.paymentRef === 'string' ? body.paymentRef.trim().slice(0, 64) : '',
    totalAmount: Number.isFinite(totalAmount) && totalAmount >= 0 ? Math.round(totalAmount * 100) / 100 : 0,
    orderDate:
      typeof body.orderDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.orderDate.trim())
        ? body.orderDate.trim()
        : new Date().toISOString().slice(0, 10),
    estimatedPrepMinutes: estPrep,
    hasMadeToOrder:
      body.hasMadeToOrder === true ||
      items.some((line) => line.item_type === 'made_to_order') ||
      estPrep > 0,
    items,
    createdAt: typeof body.createdAt === 'string' ? body.createdAt : undefined,
    language: body.language === 'hi' ? 'hi' : 'en',
  };
}

function handleWorkflowError(err: unknown, res: import('express').Response): boolean {
  if (err instanceof IdempotencyError) {
    res.status(err.httpStatus).json({ error: err.code, message: err.message });
    return true;
  }
  if (err instanceof OrderStateMachineError) {
    res.status(err.httpStatus).json({ error: err.code, message: err.message });
    return true;
  }
  if (err instanceof OrderWorkflowError) {
    res.status(err.httpStatus).json({ error: err.code, message: err.message });
    return true;
  }
  return false;
}

export const orderEngineRouter = Router();

// Register or synchronize a confirmed Firestore order with the backend FIFO/ETA/Batch/Audit engine.
orderEngineRouter.post(
  '/sync',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const caller = req.firebaseUser!;
    const role = await fetchCallerFirestoreRole(req);
    if (role === 'waste_collector' || role === 'staff_unverified') {
      res.status(403).json({ error: 'forbidden' });
      return;
    }

    const body = (req.body as Record<string, unknown>) ?? {};
    const snapshot = parseSnapshotBody(body);
    if (!snapshot) {
      res.status(400).json({ error: 'invalid_order_snapshot' });
      return;
    }

    // Students may only sync their own orders; staff/admin may sync any order.
    const effectiveOwnerId = snapshot.userId || (snapshot.orderType === 'walk_in' ? 'walk_in' : caller.uid);
    if (role === 'student' && effectiveOwnerId !== caller.uid) {
      res.status(403).json({ error: 'forbidden' });
      return;
    }

    try {
      const idempotencyKey = extractIdempotencyKey(req);
      const outcome = syncOrderIdempotently({
        rawKey: idempotencyKey,
        actorUid: caller.uid,
        actorRole: role,
        actorEmail: caller.email || '',
        ipAddress: req.ip || '',
        input: {
          ...snapshot,
          userId: effectiveOwnerId,
          actorUid: caller.uid,
          actorRole: role,
          actorEmail: caller.email || '',
          ipAddress: req.ip || '',
          emitEvent: body.emitEvent === true,
        },
      });
      res.status(outcome.status).json(outcome.body);
    } catch (err) {
      if (handleWorkflowError(err, res)) return;
      throw err;
    }
  })
);

// Transition order state strictly through the State Machine with Atomic Transaction, Audit Log, FIFO/Batch/ETA recompute, and Event Bus.
orderEngineRouter.post(
  '/:id/transition',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const caller = req.firebaseUser!;
    const role = await fetchCallerFirestoreRole(req);
    if (role !== 'staff' && role !== 'admin') {
      res.status(403).json({
        error: role === 'staff_unverified' ? 'staff_verification_pending' : 'staff_or_admin_only',
      });
      return;
    }

    const orderId = req.params.id;
    if (!SAFE_ID_RE.test(orderId)) {
      res.status(400).json({ error: 'invalid_order_id' });
      return;
    }

    const body = (req.body as Record<string, unknown>) ?? {};
    const targetStatusRaw = typeof body.targetStatus === 'string' ? body.targetStatus.trim() : '';
    const targetStatus = VALID_STATUSES.has(targetStatusRaw as EngineOrderStatus)
      ? (targetStatusRaw as EngineOrderStatus)
      : undefined;
    const advance = body.advance === true || !targetStatus;
    const language = body.language === 'hi' ? 'hi' : 'en';

    const fallbackRaw =
      body.orderSnapshot && typeof body.orderSnapshot === 'object'
        ? parseSnapshotBody(body.orderSnapshot as Record<string, unknown>, orderId)
        : null;

    try {
      const idempotencyKey = extractIdempotencyKey(req);
      const outcome = transitionOrderViaEngine({
        rawKey: idempotencyKey,
        orderIdOrNumber: orderId,
        targetStatus,
        advance,
        actorUid: caller.uid,
        actorRole: role,
        actorEmail: caller.email || '',
        ipAddress: req.ip || '',
        language,
        fallbackSnapshot: fallbackRaw ?? undefined,
      });
      res.status(outcome.status).json(outcome.body);
    } catch (err) {
      if (handleWorkflowError(err, res)) return;
      throw err;
    }
  })
);

// Cancel an order via State Machine + automatic Refund processing + Idempotency Key + Atomic Transaction + Audit Log + Event Bus.
orderEngineRouter.post(
  '/:id/cancel-refund',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const caller = req.firebaseUser!;
    const role = await fetchCallerFirestoreRole(req);
    if (role === 'waste_collector' || role === 'staff_unverified') {
      res.status(403).json({
        error: role === 'staff_unverified' ? 'staff_verification_pending' : 'forbidden',
      });
      return;
    }

    const orderId = req.params.id;
    if (!SAFE_ID_RE.test(orderId)) {
      res.status(400).json({ error: 'invalid_order_id' });
      return;
    }

    const body = (req.body as Record<string, unknown>) ?? {};
    const reason = typeof body.reason === 'string' ? body.reason : '';
    const language = body.language === 'hi' ? 'hi' : 'en';
    const fallbackRaw =
      body.orderSnapshot && typeof body.orderSnapshot === 'object'
        ? parseSnapshotBody(body.orderSnapshot as Record<string, unknown>, orderId)
        : null;
    if (role === 'student' && fallbackRaw && fallbackRaw.userId && fallbackRaw.userId !== caller.uid) {
      res.status(403).json({ error: 'forbidden' });
      return;
    }

    try {
      const idempotencyKey = extractIdempotencyKey(req);
      const outcome = cancelAndRefundOrderViaEngine({
        rawKey: idempotencyKey,
        orderIdOrNumber: orderId,
        reason,
        actorUid: caller.uid,
        actorRole: role,
        actorEmail: caller.email || '',
        ipAddress: req.ip || '',
        language,
        fallbackSnapshot: fallbackRaw ?? undefined,
      });
      res.status(outcome.status).json(outcome.body);
    } catch (err) {
      if (handleWorkflowError(err, res)) return;
      throw err;
    }
  })
);

// Live FIFO (FCFS) positions, dynamic queue-aware ETAs, active kitchen batches, and order refund records.
orderEngineRouter.get(
  '/queue-insights',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const caller = req.firebaseUser!;
    const role = await fetchCallerFirestoreRole(req);
    if (role === 'waste_collector' || role === 'staff_unverified') {
      res.status(403).json({ error: 'forbidden' });
      return;
    }

    const snapshot = getQueueInsightsSnapshot({
      callerUid: caller.uid,
      callerRole: role,
    });
    res.json(snapshot);
  })
);

// Sanitized, zero-PII live Counter LED TV Display endpoint showing Order Accepted, Preparing, and Prepared tokens.
orderEngineRouter.get(
  '/counter-board',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const caller = req.firebaseUser!;
    const role = await fetchCallerFirestoreRole(req);
    if (role === 'waste_collector' || role === 'staff_unverified') {
      res.status(403).json({ error: 'forbidden' });
      return;
    }
    const language = req.query.language === 'hi' ? 'hi' : 'en';
    const board = getCounterLedBoardSnapshot({
      callerUid: caller.uid,
      language,
    });
    res.json(board);
  })
);

// Refund history scoped to the authenticated actor.
orderEngineRouter.get(
  '/refunds',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const caller = req.firebaseUser!;
    const role = await fetchCallerFirestoreRole(req);
    if (role === 'waste_collector' || role === 'staff_unverified') {
      res.status(403).json({ error: 'forbidden' });
      return;
    }

    const refunds = listRefundsForActor({
      callerUid: caller.uid,
      callerRole: role,
    });
    res.json({ refunds });
  })
);

// Admin-only immutable Audit Log viewer.
orderEngineRouter.get(
  '/audit-logs',
  requireFirebaseVerifiedUser,
  asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const role = await fetchCallerFirestoreRole(req);
    if (role !== 'admin') {
      res.status(403).json({ error: 'admin_only' });
      return;
    }

    const entityType =
      typeof req.query.entityType === 'string' ? req.query.entityType.trim().slice(0, 64) : undefined;
    const entityId =
      typeof req.query.entityId === 'string' ? req.query.entityId.trim().slice(0, 128) : undefined;
    const action =
      typeof req.query.action === 'string' ? req.query.action.trim().slice(0, 80) : undefined;
    const limitParam = Number(req.query.limit) || 150;

    const logs = listAuditLogs({
      entityType: entityType || undefined,
      entityId: entityId || undefined,
      action: action || undefined,
      limit: limitParam,
    });
    res.json({ logs });
  })
);
