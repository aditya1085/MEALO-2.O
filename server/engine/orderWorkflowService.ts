// Atomic Order Workflow Service coordinating State Machine, FIFO (FCFS), Batch Scheduling, ETA, Cancel & Refund, Idempotency Keys, Events, and Audit Logs.

import { randomBytes, randomUUID } from 'node:crypto';
import { db } from '../../db/database.ts';
import type { OrderPaymentMethod, PendingOrderItem } from '../paymentStore.ts';
import { appendAuditLog } from './auditLogger.ts';
import {
  enqueueDomainEventInTx,
  scheduleEventBusDispatch,
  type DomainEventPayload,
} from './eventBus.ts';
import { runAtomicWithIdempotency } from './idempotency.ts';
import {
  allocateNextFifoSeqInTx,
  recomputeFifoBatchesAndEtaInTx,
  type KitchenBatchSummary,
  type OrderExecutionRow,
  type OrderQueueInsight,
  type QueueLoadSummary,
} from './scheduler.ts';
import { ensureEngineTables } from './schema.ts';
import {
  assertValidOrderTransition,
  getNextForwardOrderStatus,
  OrderStateMachineError,
  type EngineActorRole,
  type EngineOrderStatus,
} from './stateMachine.ts';

ensureEngineTables();

export interface OrderRefundRow {
  id: string;
  refund_ref: string;
  order_id: string;
  pending_order_id: string;
  order_number: string;
  user_id: string;
  customer_name: string;
  payment_method: string;
  payment_ref: string;
  original_amount: number;
  refund_amount: number;
  refund_percentage: number;
  refund_channel: 'upi_reversal' | 'counter_cash' | 'none';
  status: 'initiated' | 'processed' | 'not_required';
  reason: string;
  cancelled_from_status: string;
  initiated_by_uid: string;
  initiated_by_role: string;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
}

export class OrderWorkflowError extends Error {
  readonly code: string;
  readonly httpStatus: number;

  constructor(code: string, message: string, httpStatus = 400) {
    super(message);
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

function generateRefundRef(): string {
  const ts = String(Date.now()).slice(-4);
  const rand = randomBytes(2).toString('hex').toUpperCase();
  return `RFND-${ts}${rand}`;
}

function parseLines(itemsJson: string): PendingOrderItem[] {
  try {
    const parsed = JSON.parse(itemsJson);
    if (Array.isArray(parsed)) return parsed as PendingOrderItem[];
  } catch {
    // ignore
  }
  return [];
}

function findEngineOrderByIdOrNumber(idOrNumber: string): OrderExecutionRow | undefined {
  return db
    .prepare(
      `SELECT *
       FROM order_execution_state
       WHERE order_id = ?
          OR pending_order_id = ?
          OR order_number = ?
       LIMIT 1`
    )
    .get(idOrNumber, idOrNumber, idOrNumber.toUpperCase()) as OrderExecutionRow | undefined;
}

export interface UpsertEngineOrderInput {
  orderId: string;
  pendingOrderId?: string;
  orderNumber: string;
  userId: string;
  customerName: string;
  campusId?: string;
  notifyEmail?: string;
  orderType: 'online' | 'walk_in';
  status: EngineOrderStatus;
  paymentMethod: OrderPaymentMethod;
  paymentStatus: 'pending' | 'paid';
  paymentRef?: string;
  totalAmount: number;
  orderDate: string;
  estimatedPrepMinutes: number;
  hasMadeToOrder: boolean;
  items: PendingOrderItem[];
  createdAt?: string;
  actorUid: string;
  actorRole: EngineActorRole;
  actorEmail?: string;
  ipAddress?: string;
  language?: 'en' | 'hi';
  emitEvent?: boolean;
}

// Upserts an order inside an active SQLite transaction (used by pending order creation, UPI confirm, staff confirm, and Firestore order sync).
export function upsertOrderExecutionInTx(input: UpsertEngineOrderInput): {
  row: OrderExecutionRow;
  insight: OrderQueueInsight | null;
} {
  const nowIso = new Date().toISOString();
  const cleanOrderNumber = input.orderNumber.trim().toUpperCase();
  const existing =
    findEngineOrderByIdOrNumber(input.orderId) ?? findEngineOrderByIdOrNumber(cleanOrderNumber);

  const itemsJson = JSON.stringify(input.items);
  const hasMadeInt = input.hasMadeToOrder ? 1 : 0;
  const estPrep = Math.max(0, Math.round(Number(input.estimatedPrepMinutes) || 0));

  let fifoSeq = existing?.fifo_seq ?? 0;
  if (
    fifoSeq === 0 &&
    (input.status === 'received' || input.status === 'preparing' || input.status === 'ready')
  ) {
    fifoSeq = allocateNextFifoSeqInTx();
  }

  const confirmedAt =
    existing?.confirmed_at ||
    (input.paymentStatus === 'paid' && input.status !== 'pending_payment' ? nowIso : '');
  const preparingAt =
    existing?.preparing_started_at || (input.status === 'preparing' ? nowIso : '');
  const readyAt = existing?.ready_at || (input.status === 'ready' ? nowIso : '');
  const collectedAt = existing?.collected_at || (input.status === 'collected' ? nowIso : '');
  const cancelledAt = existing?.cancelled_at || (input.status === 'cancelled' ? nowIso : '');

  if (existing) {
    // Re-key primary order_id when a pending_orders ID transitions to its confirmed Firestore order ID.
    db.prepare(
      `UPDATE order_execution_state
       SET order_id = ?,
           pending_order_id = ?,
           user_id = ?,
           customer_name = ?,
           campus_id = ?,
           notify_email = ?,
           order_type = ?,
           status = ?,
           payment_method = ?,
           payment_status = ?,
           payment_ref = ?,
           total_amount = ?,
           order_date = ?,
           estimated_prep_minutes = ?,
           has_made_to_order = ?,
           items_json = ?,
           fifo_seq = ?,
           confirmed_at = ?,
           preparing_started_at = ?,
           ready_at = ?,
           collected_at = ?,
           cancelled_at = ?,
           updated_at = ?
       WHERE order_number = ?`
    ).run(
      input.orderId,
      input.pendingOrderId ?? (existing.pending_order_id || ''),
      input.userId,
      input.customerName,
      input.campusId || existing.campus_id || '',
      input.notifyEmail || existing.notify_email || '',
      input.orderType,
      input.status,
      input.paymentMethod,
      input.paymentStatus,
      input.paymentRef ?? existing.payment_ref,
      Math.round(Number(input.totalAmount) * 100) / 100,
      input.orderDate,
      estPrep,
      hasMadeInt,
      itemsJson,
      fifoSeq,
      confirmedAt,
      preparingAt,
      readyAt,
      collectedAt,
      cancelledAt,
      nowIso,
      cleanOrderNumber
    );

    if (input.orderId !== existing.order_id) {
      db.prepare(`UPDATE order_refunds SET order_id = ? WHERE order_id = ?`).run(
        input.orderId,
        existing.order_id
      );
    }
  } else {
    db.prepare(
      `INSERT INTO order_execution_state (
        order_id, pending_order_id, order_number, user_id, customer_name, campus_id, notify_email,
        order_type, status, payment_method, payment_status, payment_ref, total_amount, order_date,
        estimated_prep_minutes, has_made_to_order, items_json, fifo_seq,
        fifo_position, batch_id, eta_minutes, estimated_ready_at,
        confirmed_at, preparing_started_at, ready_at, collected_at, cancelled_at,
        cancelled_by_uid, cancelled_by_role, cancel_reason, refund_id, created_at, updated_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        0, '', 0, '',
        ?, ?, ?, ?, ?,
        '', '', '', '', ?, ?
      )`
    ).run(
      input.orderId,
      input.pendingOrderId ?? '',
      cleanOrderNumber,
      input.userId,
      input.customerName,
      input.campusId || '',
      input.notifyEmail || '',
      input.orderType,
      input.status,
      input.paymentMethod,
      input.paymentStatus,
      input.paymentRef || '',
      Math.round(Number(input.totalAmount) * 100) / 100,
      input.orderDate,
      estPrep,
      hasMadeInt,
      itemsJson,
      fifoSeq,
      confirmedAt,
      preparingAt,
      readyAt,
      collectedAt,
      cancelledAt,
      input.createdAt || nowIso,
      nowIso
    );
  }

  const { insights } = recomputeFifoBatchesAndEtaInTx();
  const updatedRow = db
    .prepare(`SELECT * FROM order_execution_state WHERE order_number = ?`)
    .get(cleanOrderNumber) as OrderExecutionRow;
  const insight = insights.find((i) => i.orderNumber === cleanOrderNumber) ?? null;

  if (!existing) {
    appendAuditLog({
      actorUid: input.actorUid,
      actorRole: input.actorRole,
      actorEmail: input.actorEmail,
      action: 'order.sync_registered',
      entityType: 'order',
      entityId: updatedRow.order_id,
      fromState: '',
      toState: updatedRow.status,
      ipAddress: input.ipAddress,
      metadata: {
        orderNumber: cleanOrderNumber,
        fifoSeq: updatedRow.fifo_seq,
        fifoPosition: updatedRow.fifo_position,
        etaMinutes: updatedRow.eta_minutes,
        batchId: updatedRow.batch_id,
      },
      createdAt: nowIso,
    });
  } else if (existing.status !== updatedRow.status) {
    appendAuditLog({
      actorUid: input.actorUid,
      actorRole: input.actorRole,
      actorEmail: input.actorEmail,
      action: 'order.state_synced',
      entityType: 'order',
      entityId: updatedRow.order_id,
      fromState: existing.status,
      toState: updatedRow.status,
      ipAddress: input.ipAddress,
      metadata: {
        orderNumber: cleanOrderNumber,
        fifoPosition: updatedRow.fifo_position,
        etaMinutes: updatedRow.eta_minutes,
      },
      createdAt: nowIso,
    });
  }

  if (input.emitEvent) {
    const eventPayload: DomainEventPayload = {
      orderId: updatedRow.order_id,
      orderNumber: updatedRow.order_number,
      orderType: updatedRow.order_type,
      customerName: updatedRow.customer_name,
      campusId: updatedRow.campus_id,
      notifyEmail: updatedRow.notify_email,
      paymentMethod: updatedRow.payment_method as OrderPaymentMethod,
      paymentStatus: updatedRow.payment_status,
      paymentRef: updatedRow.payment_ref,
      totalAmount: updatedRow.total_amount,
      orderDate: updatedRow.order_date,
      estimatedPrepMinutes: updatedRow.estimated_prep_minutes,
      hasMadeToOrder: updatedRow.has_made_to_order === 1,
      language: input.language ?? 'en',
      fromStatus: existing?.status || '',
      toStatus: updatedRow.status,
      items: input.items,
    };

    enqueueDomainEventInTx({
      eventType:
        updatedRow.payment_status === 'paid' && existing?.payment_status !== 'paid'
          ? 'order.payment_confirmed'
          : 'order.created',
      aggregateId: updatedRow.order_id,
      payload: eventPayload,
      createdAt: nowIso,
    });
  }

  return { row: updatedRow, insight };
}

export function syncOrderIdempotently(params: {
  rawKey: string | null;
  actorUid: string;
  actorRole: EngineActorRole;
  actorEmail?: string;
  ipAddress?: string;
  input: UpsertEngineOrderInput;
}) {
  const result = runAtomicWithIdempotency({
    rawKey: params.rawKey,
    scope: 'order_sync',
    actorUid: params.actorUid,
    payload: {
      orderId: params.input.orderId,
      orderNumber: params.input.orderNumber,
      status: params.input.status,
      paymentStatus: params.input.paymentStatus,
    },
    executeInTx: () => {
      const { row, insight } = upsertOrderExecutionInTx(params.input);
      return {
        status: 200,
        body: {
          ok: true,
          order: row,
          queueInsight: insight,
        },
      };
    },
  });

  if (params.input.emitEvent && !result.replayed) {
    scheduleEventBusDispatch();
  }
  return result;
}

export function transitionOrderViaEngine(params: {
  rawKey: string | null;
  orderIdOrNumber: string;
  targetStatus?: EngineOrderStatus;
  advance?: boolean;
  actorUid: string;
  actorRole: EngineActorRole;
  actorEmail?: string;
  ipAddress?: string;
  language?: 'en' | 'hi';
  // Optional snapshot fallback if an older Firestore order was placed before engine sync
  fallbackSnapshot?: Omit<UpsertEngineOrderInput, 'actorUid' | 'actorRole' | 'actorEmail' | 'ipAddress' | 'emitEvent'>;
}) {
  const result = runAtomicWithIdempotency({
    rawKey: params.rawKey,
    scope: `order_transition:${params.orderIdOrNumber}`,
    actorUid: params.actorUid,
    payload: {
      orderIdOrNumber: params.orderIdOrNumber,
      targetStatus: params.targetStatus ?? null,
      advance: Boolean(params.advance),
    },
    executeInTx: () => {
      let current = findEngineOrderByIdOrNumber(params.orderIdOrNumber);
      if (!current && params.fallbackSnapshot) {
        current = upsertOrderExecutionInTx({
          ...params.fallbackSnapshot,
          actorUid: params.actorUid,
          actorRole: params.actorRole,
          actorEmail: params.actorEmail,
          ipAddress: params.ipAddress,
          emitEvent: false,
        }).row;
      }

      if (!current) {
        throw new OrderWorkflowError('order_not_found', 'Order not found in execution engine.', 404);
      }

      const nextStatus = params.targetStatus ?? (params.advance ? getNextForwardOrderStatus(current.status) : null);
      if (!nextStatus) {
        throw new OrderStateMachineError(
          'invalid_state_transition',
          `Cannot advance order from '${current.status}'.`,
          409
        );
      }

      const isOwner = current.user_id === params.actorUid;
      assertValidOrderTransition({
        from: current.status,
        to: nextStatus,
        actorRole: params.actorRole,
        isOwner,
        paymentStatus: current.payment_status,
      });

      const nowIso = new Date().toISOString();
      const preparingAt =
        nextStatus === 'preparing' ? nowIso : current.preparing_started_at;
      const readyAt = nextStatus === 'ready' ? nowIso : current.ready_at;
      const collectedAt = nextStatus === 'collected' ? nowIso : current.collected_at;

      const updateRes = db
        .prepare(
          `UPDATE order_execution_state
           SET status = ?,
               preparing_started_at = ?,
               ready_at = ?,
               collected_at = ?,
               updated_at = ?
           WHERE order_id = ? AND status = ?`
        )
        .run(
          nextStatus,
          preparingAt,
          readyAt,
          collectedAt,
          nowIso,
          current.order_id,
          current.status
        );

      if (updateRes.changes !== 1) {
        throw new OrderStateMachineError(
          'invalid_state_transition',
          'Order state changed concurrently. Please refresh.',
          409
        );
      }

      const { insights } = recomputeFifoBatchesAndEtaInTx();
      const updated = db
        .prepare(`SELECT * FROM order_execution_state WHERE order_id = ?`)
        .get(current.order_id) as OrderExecutionRow;
      const insight = insights.find((i) => i.orderId === current.order_id) ?? null;

      appendAuditLog({
        actorUid: params.actorUid,
        actorRole: params.actorRole,
        actorEmail: params.actorEmail,
        action: `order.transition.${nextStatus}`,
        entityType: 'order',
        entityId: updated.order_id,
        fromState: current.status,
        toState: nextStatus,
        idempotencyKey: params.rawKey || '',
        ipAddress: params.ipAddress,
        metadata: {
          orderNumber: updated.order_number,
          fifoPosition: updated.fifo_position,
          etaMinutes: updated.eta_minutes,
          batchId: updated.batch_id,
        },
        createdAt: nowIso,
      });

      const lines = parseLines(updated.items_json);
      enqueueDomainEventInTx({
        eventType: 'order.status_changed',
        aggregateId: updated.order_id,
        payload: {
          orderId: updated.order_id,
          orderNumber: updated.order_number,
          orderType: updated.order_type,
          customerName: updated.customer_name,
          campusId: updated.campus_id,
          notifyEmail: updated.notify_email,
          paymentMethod: updated.payment_method as OrderPaymentMethod,
          paymentStatus: updated.payment_status,
          paymentRef: updated.payment_ref,
          totalAmount: updated.total_amount,
          orderDate: updated.order_date,
          estimatedPrepMinutes: updated.estimated_prep_minutes,
          hasMadeToOrder: updated.has_made_to_order === 1,
          language: params.language ?? 'en',
          fromStatus: current.status,
          toStatus: nextStatus,
          items: lines,
        },
        createdAt: nowIso,
      });

      return {
        status: 200,
        body: {
          ok: true,
          order: updated,
          queueInsight: insight,
        },
      };
    },
  });

  if (!result.replayed) {
    scheduleEventBusDispatch();
  }
  return result;
}

export function cancelAndRefundOrderViaEngine(params: {
  rawKey: string | null;
  orderIdOrNumber: string;
  reason?: string;
  actorUid: string;
  actorRole: EngineActorRole;
  actorEmail?: string;
  ipAddress?: string;
  language?: 'en' | 'hi';
  fallbackSnapshot?: Omit<UpsertEngineOrderInput, 'actorUid' | 'actorRole' | 'actorEmail' | 'ipAddress' | 'emitEvent'>;
}) {
  const result = runAtomicWithIdempotency({
    rawKey: params.rawKey,
    scope: `order_cancel_refund:${params.orderIdOrNumber}`,
    actorUid: params.actorUid,
    payload: {
      orderIdOrNumber: params.orderIdOrNumber,
      reason: params.reason ?? '',
    },
    executeInTx: () => {
      let current = findEngineOrderByIdOrNumber(params.orderIdOrNumber);
      if (!current && params.fallbackSnapshot) {
        current = upsertOrderExecutionInTx({
          ...params.fallbackSnapshot,
          actorUid: params.actorUid,
          actorRole: params.actorRole,
          actorEmail: params.actorEmail,
          ipAddress: params.ipAddress,
          emitEvent: false,
        }).row;
      }

      if (!current) {
        throw new OrderWorkflowError('order_not_found', 'Order not found.', 404);
      }

      const isOwner = current.user_id === params.actorUid;
      assertValidOrderTransition({
        from: current.status,
        to: 'cancelled',
        actorRole: params.actorRole,
        isOwner,
        paymentStatus: current.payment_status,
      });

      const nowIso = new Date().toISOString();
      const cleanReason =
        typeof params.reason === 'string' && params.reason.trim().length > 0
          ? params.reason.trim().slice(0, 240)
          : params.actorRole === 'student'
            ? 'Cancelled by customer'
            : 'Cancelled by canteen team';

      const existingRefund = db
        .prepare(`SELECT * FROM order_refunds WHERE order_number = ? LIMIT 1`)
        .get(current.order_number) as OrderRefundRow | undefined;

      if (existingRefund) {
        throw new OrderWorkflowError('already_refunded', 'Refund already recorded for this order.', 409);
      }

      const isPaid = current.payment_status === 'paid' && current.total_amount > 0;
      const refundPercentage = isPaid ? 100 : 0;
      const refundAmount = isPaid ? Math.round(current.total_amount * 100) / 100 : 0;
      const refundChannel: OrderRefundRow['refund_channel'] = !isPaid
        ? 'none'
        : current.payment_method === 'upi'
          ? 'upi_reversal'
          : 'counter_cash';
      const refundStatus: OrderRefundRow['status'] = isPaid ? 'processed' : 'not_required';
      const refundId = `ref_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
      const refundRef = generateRefundRef();

      const refundRow: OrderRefundRow = {
        id: refundId,
        refund_ref: refundRef,
        order_id: current.order_id,
        pending_order_id: current.pending_order_id,
        order_number: current.order_number,
        user_id: current.user_id,
        customer_name: current.customer_name,
        payment_method: current.payment_method,
        payment_ref: current.payment_ref,
        original_amount: current.total_amount,
        refund_amount: refundAmount,
        refund_percentage: refundPercentage,
        refund_channel: refundChannel,
        status: refundStatus,
        reason: cleanReason,
        cancelled_from_status: current.status,
        initiated_by_uid: params.actorUid,
        initiated_by_role: params.actorRole,
        idempotency_key: params.rawKey || '',
        created_at: nowIso,
        updated_at: nowIso,
      };

      const cancelUpdate = db
        .prepare(
          `UPDATE order_execution_state
           SET status = 'cancelled',
               cancelled_at = ?,
               cancelled_by_uid = ?,
               cancelled_by_role = ?,
               cancel_reason = ?,
               refund_id = ?,
               updated_at = ?
           WHERE order_id = ? AND status = ?`
        )
        .run(
          nowIso,
          params.actorUid,
          params.actorRole,
          cleanReason,
          refundId,
          nowIso,
          current.order_id,
          current.status
        );

      if (cancelUpdate.changes !== 1) {
        throw new OrderStateMachineError(
          'invalid_state_transition',
          'Order could not be cancelled because its status changed.',
          409
        );
      }

      // Sync cancellation to pending_orders if it originated from an unpaid pending order.
      if (current.pending_order_id || current.order_id.startsWith('pend_')) {
        db.prepare(
          `UPDATE pending_orders
           SET status = 'cancelled', updated_at = ?
           WHERE (id = ? OR confirmed_order_id = ?) AND status = 'pending_payment'`
        ).run(nowIso, current.pending_order_id || current.order_id, current.order_id);
      }

      db.prepare(
        `INSERT INTO order_refunds (
          id, refund_ref, order_id, pending_order_id, order_number, user_id, customer_name,
          payment_method, payment_ref, original_amount, refund_amount, refund_percentage,
          refund_channel, status, reason, cancelled_from_status, initiated_by_uid, initiated_by_role,
          idempotency_key, created_at, updated_at
        ) VALUES (
          @id, @refund_ref, @order_id, @pending_order_id, @order_number, @user_id, @customer_name,
          @payment_method, @payment_ref, @original_amount, @refund_amount, @refund_percentage,
          @refund_channel, @status, @reason, @cancelled_from_status, @initiated_by_uid, @initiated_by_role,
          @idempotency_key, @created_at, @updated_at
        )`
      ).run(refundRow);

      recomputeFifoBatchesAndEtaInTx();

      const updatedOrder = db
        .prepare(`SELECT * FROM order_execution_state WHERE order_id = ?`)
        .get(current.order_id) as OrderExecutionRow;

      appendAuditLog({
        actorUid: params.actorUid,
        actorRole: params.actorRole,
        actorEmail: params.actorEmail,
        action: isPaid ? 'order.cancelled_and_refunded' : 'order.cancelled',
        entityType: 'order',
        entityId: updatedOrder.order_id,
        fromState: current.status,
        toState: 'cancelled',
        idempotencyKey: params.rawKey || '',
        ipAddress: params.ipAddress,
        metadata: {
          orderNumber: updatedOrder.order_number,
          refundRef: refundRow.refund_ref,
          refundAmount: refundRow.refund_amount,
          refundChannel: refundRow.refund_channel,
          reason: cleanReason,
        },
        createdAt: nowIso,
      });

      const lines = parseLines(updatedOrder.items_json);
      enqueueDomainEventInTx({
        eventType: 'order.cancelled',
        aggregateId: updatedOrder.order_id,
        payload: {
          orderId: updatedOrder.order_id,
          orderNumber: updatedOrder.order_number,
          orderType: updatedOrder.order_type,
          customerName: updatedOrder.customer_name,
          campusId: updatedOrder.campus_id,
          notifyEmail: updatedOrder.notify_email,
          paymentMethod: updatedOrder.payment_method as OrderPaymentMethod,
          paymentStatus: updatedOrder.payment_status,
          paymentRef: updatedOrder.payment_ref,
          totalAmount: updatedOrder.total_amount,
          orderDate: updatedOrder.order_date,
          estimatedPrepMinutes: updatedOrder.estimated_prep_minutes,
          hasMadeToOrder: updatedOrder.has_made_to_order === 1,
          language: params.language ?? 'en',
          fromStatus: current.status,
          toStatus: 'cancelled',
          refundRef: refundRow.refund_ref,
          refundAmount: refundRow.refund_amount,
          items: lines,
        },
        createdAt: nowIso,
      });

      if (isPaid) {
        enqueueDomainEventInTx({
          eventType: 'refund.processed',
          aggregateType: 'refund',
          aggregateId: refundRow.id,
          payload: {
            orderId: updatedOrder.order_id,
            orderNumber: updatedOrder.order_number,
            orderType: updatedOrder.order_type,
            customerName: updatedOrder.customer_name,
            notifyEmail: updatedOrder.notify_email,
            paymentMethod: updatedOrder.payment_method as OrderPaymentMethod,
            paymentStatus: 'paid',
            paymentRef: updatedOrder.payment_ref,
            totalAmount: updatedOrder.total_amount,
            orderDate: updatedOrder.order_date,
            refundRef: refundRow.refund_ref,
            refundAmount: refundRow.refund_amount,
          },
          createdAt: nowIso,
        });
      }

      return {
        status: 200,
        body: {
          ok: true,
          order: updatedOrder,
          refund: refundRow,
        },
      };
    },
  });

  if (!result.replayed) {
    scheduleEventBusDispatch();
  }
  return result;
}

export interface CounterBoardOrder {
  orderNumber: string;
  orderType: 'online' | 'walk_in';
  status: 'received' | 'preparing' | 'ready';
  fifoPosition: number;
  etaMinutes: number;
  estimatedReadyAt: string;
  itemsSummary: string;
  itemCount: number;
  isMine: boolean;
  updatedAt: string;
}

export interface CounterBoardSnapshot {
  orders: CounterBoardOrder[];
  counts: {
    received: number;
    preparing: number;
    ready: number;
    totalActive: number;
  };
  queueLoad: QueueLoadSummary;
  serverTimeIso: string;
}

export function getCounterLedBoardSnapshot(params: {
  callerUid: string;
  language?: 'en' | 'hi';
}): CounterBoardSnapshot {
  const nowIso = new Date().toISOString();
  const recomputeTx = db.transaction(() => recomputeFifoBatchesAndEtaInTx());
  const { queueLoad } = recomputeTx.immediate();

  const rows = db
    .prepare(
      `SELECT order_number, user_id, order_type, status, fifo_position, eta_minutes,
              estimated_ready_at, items_json, updated_at, fifo_seq, created_at
       FROM order_execution_state
       WHERE status IN ('received', 'preparing', 'ready')
       ORDER BY
         CASE status
           WHEN 'ready' THEN 0
           WHEN 'preparing' THEN 1
           ELSE 2
         END ASC,
         CASE WHEN fifo_seq > 0 THEN 0 ELSE 1 END ASC,
         fifo_seq ASC,
         created_at ASC
       LIMIT 120`
    )
    .all() as Array<{
    order_number: string;
    user_id: string;
    order_type: 'online' | 'walk_in';
    status: 'received' | 'preparing' | 'ready';
    fifo_position: number;
    eta_minutes: number;
    estimated_ready_at: string;
    items_json: string;
    updated_at: string;
  }>;

  let receivedCount = 0;
  let preparingCount = 0;
  let readyCount = 0;

  const orders: CounterBoardOrder[] = rows.map((row) => {
    if (row.status === 'ready') readyCount += 1;
    else if (row.status === 'preparing') preparingCount += 1;
    else receivedCount += 1;

    const lines = parseLines(row.items_json);
    const itemCount = lines.reduce(
      (sum, line) => sum + Math.max(1, Math.floor(Number(line.quantity) || 1)),
      0
    );
    const itemsSummary = lines
      .map((line) => {
        const label = params.language === 'hi' ? line.name_hi || line.name_en : line.name_en;
        return `${label} × ${Math.max(1, Math.floor(Number(line.quantity) || 1))}`;
      })
      .join(', ');

    return {
      orderNumber: row.order_number,
      orderType: row.order_type === 'walk_in' ? 'walk_in' : 'online',
      status: row.status,
      fifoPosition: Number(row.fifo_position || 0),
      etaMinutes: Number(row.eta_minutes || 0),
      estimatedReadyAt: row.estimated_ready_at || '',
      itemsSummary: itemsSummary || '—',
      itemCount: Math.max(1, itemCount),
      isMine: Boolean(params.callerUid && row.user_id === params.callerUid),
      updatedAt: row.updated_at,
    };
  });

  return {
    orders,
    counts: {
      received: receivedCount,
      preparing: preparingCount,
      ready: readyCount,
      totalActive: orders.length,
    },
    queueLoad,
    serverTimeIso: nowIso,
  };
}

export function getQueueInsightsSnapshot(params: {
  callerUid: string;
  callerRole: EngineActorRole;
}): {
  insights: OrderQueueInsight[];
  batches: KitchenBatchSummary[];
  refunds: OrderRefundRow[];
  queueLoad: QueueLoadSummary;
} {
  const isStaffOrAdmin = params.callerRole === 'staff' || params.callerRole === 'admin';

  // Refresh dynamic ETA relative to current clock without forcing heavy writes unless needed.
  const recomputeTx = db.transaction(() => recomputeFifoBatchesAndEtaInTx());
  const { insights: allInsights, batches, queueLoad } = recomputeTx.immediate();

  if (isStaffOrAdmin) {
    const refunds = db
      .prepare(
        `SELECT * FROM order_refunds
         WHERE refund_amount > 0
         ORDER BY created_at DESC
         LIMIT 150`
      )
      .all() as OrderRefundRow[];
    return {
      insights: allInsights,
      batches,
      refunds,
      queueLoad,
    };
  }

  // Student sees queue/ETA for their own active orders + their own refunds only.
  const myOrderRows = db
    .prepare(
      `SELECT order_id, order_number
       FROM order_execution_state
       WHERE user_id = ?
         AND status IN ('received', 'preparing')`
    )
    .all(params.callerUid) as Array<{ order_id: string; order_number: string }>;

  const myOrderNums = new Set(myOrderRows.map((r) => r.order_number));
  const myInsights = allInsights.filter((i) => myOrderNums.has(i.orderNumber));
  const myRefunds = db
    .prepare(
      `SELECT * FROM order_refunds
       WHERE user_id = ? AND refund_amount > 0
       ORDER BY created_at DESC
       LIMIT 100`
    )
    .all(params.callerUid) as OrderRefundRow[];

  return {
    insights: myInsights,
    batches: [],
    refunds: myRefunds,
    queueLoad,
  };
}

export function listRefundsForActor(params: {
  callerUid: string;
  callerRole: EngineActorRole;
}): OrderRefundRow[] {
  if (params.callerRole === 'staff' || params.callerRole === 'admin') {
    return db
      .prepare(`SELECT * FROM order_refunds ORDER BY created_at DESC LIMIT 200`)
      .all() as OrderRefundRow[];
  }
  return db
    .prepare(`SELECT * FROM order_refunds WHERE user_id = ? ORDER BY created_at DESC LIMIT 100`)
    .all(params.callerUid) as OrderRefundRow[];
}

export function getRefundSummaryTotals(): {
  refundedTotal: number;
  refundedCount: number;
  refundByOrderNumber: Record<string, OrderRefundRow>;
} {
  const rows = db
    .prepare(
      `SELECT * FROM order_refunds
       WHERE status = 'processed' AND refund_amount > 0
       ORDER BY created_at DESC`
    )
    .all() as OrderRefundRow[];

  let refundedTotal = 0;
  const refundByOrderNumber: Record<string, OrderRefundRow> = {};
  for (const row of rows) {
    refundedTotal += Number(row.refund_amount) || 0;
    refundByOrderNumber[row.order_number] = row;
  }

  return {
    refundedTotal: Math.round(refundedTotal * 100) / 100,
    refundedCount: rows.length,
    refundByOrderNumber,
  };
}
