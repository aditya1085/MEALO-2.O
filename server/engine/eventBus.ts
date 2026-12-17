// Event-Driven Notification System backed by SQLite transactional outbox + internal EventEmitter bus.

import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { db } from '../../db/database.ts';
import {
  buildTrackOrderUrl,
  isMailerConfigured,
  sendOrderNotificationEmail,
  type OrderEmailEvent,
} from '../mailer.ts';
import { getMerchantSettlementAccount, type OrderPaymentMethod } from '../paymentStore.ts';
import { claimOrderEmailDispatch, releaseOrderEmailDispatch } from '../wasteStore.ts';
import { ensureEngineTables } from './schema.ts';

ensureEngineTables();

export type DomainEventType =
  | 'order.created'
  | 'order.payment_confirmed'
  | 'order.status_changed'
  | 'order.cancelled'
  | 'refund.processed';

export interface DomainEventPayload {
  orderId: string;
  orderNumber: string;
  orderType: 'online' | 'walk_in';
  customerName: string;
  campusId?: string;
  notifyEmail?: string;
  paymentMethod: OrderPaymentMethod;
  paymentStatus: 'pending' | 'paid';
  paymentRef?: string;
  totalAmount: number;
  orderDate: string;
  estimatedPrepMinutes?: number;
  hasMadeToOrder?: boolean;
  language?: 'en' | 'hi';
  fromStatus?: string;
  toStatus?: string;
  refundRef?: string;
  refundAmount?: number;
  items?: Array<{
    name_en: string;
    name_hi: string;
    quantity: number;
    unit_price: number;
    item_type?: 'ready_to_serve' | 'made_to_order';
    prep_time_minutes?: number;
  }>;
}

interface OutboxRow {
  id: string;
  event_type: DomainEventType;
  aggregate_type: string;
  aggregate_id: string;
  payload_json: string;
  status: 'pending' | 'processing' | 'processed' | 'failed';
  attempts: number;
}

const VALID_EMAIL_EVENTS = new Set<OrderEmailEvent>([
  'payment_pending',
  'received',
  'preparing',
  'ready',
  'collected',
  'cancelled',
]);

class DomainEventBus extends EventEmitter {}
export const domainEventBus = new DomainEventBus();

let isDrainingOutbox = false;

export function enqueueDomainEventInTx(params: {
  eventType: DomainEventType;
  aggregateType?: string;
  aggregateId: string;
  payload: DomainEventPayload;
  createdAt?: string;
}): string {
  const id = `evt_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
  const nowIso = params.createdAt || new Date().toISOString();
  db.prepare(
    `INSERT INTO domain_events (
      id, event_type, aggregate_type, aggregate_id, payload_json, status, attempts, last_error, created_at, processed_at
    ) VALUES (?, ?, ?, ?, ?, 'pending', 0, '', ?, '')`
  ).run(
    id,
    params.eventType,
    params.aggregateType || 'order',
    params.aggregateId,
    JSON.stringify(params.payload),
    nowIso
  );
  return id;
}

function mapDomainEventToEmailEvent(
  eventType: DomainEventType,
  payload: DomainEventPayload
): OrderEmailEvent | null {
  switch (eventType) {
    case 'order.created':
      return payload.paymentStatus === 'pending' ? 'payment_pending' : 'received';
    case 'order.payment_confirmed':
      return 'received';
    case 'order.cancelled':
      return 'cancelled';
    case 'order.status_changed': {
      const target = payload.toStatus as OrderEmailEvent | undefined;
      return target && VALID_EMAIL_EVENTS.has(target) ? target : null;
    }
    case 'refund.processed':
      return null; // Cancellation email already notifies customer cleanly; refund is also visible in portal.
  }
}

async function handleDomainEvent(row: OutboxRow): Promise<void> {
  const payload = JSON.parse(row.payload_json) as DomainEventPayload;
  domainEventBus.emit(row.event_type, { id: row.id, ...payload });
  domainEventBus.emit('*', { id: row.id, eventType: row.event_type, ...payload });

  const emailEvent = mapDomainEventToEmailEvent(row.event_type, payload);
  const recipient = (payload.notifyEmail || '').trim().toLowerCase();
  if (!emailEvent || !recipient || !isMailerConfigured()) {
    return;
  }

  const language: 'en' | 'hi' = payload.language === 'hi' ? 'hi' : 'en';
  const claimed = claimOrderEmailDispatch(payload.orderNumber, emailEvent, recipient, 'smtp');
  if (!claimed) {
    return;
  }

  const items = Array.isArray(payload.items) ? payload.items : [];
  if (items.length === 0) {
    releaseOrderEmailDispatch(payload.orderNumber, emailEvent);
    return;
  }

  const merchant = getMerchantSettlementAccount();
  const result = await sendOrderNotificationEmail({
    to: recipient,
    event: emailEvent,
    orderId: payload.orderId,
    orderNumber: payload.orderNumber,
    orderType: payload.orderType === 'walk_in' ? 'walk_in' : 'online',
    customerName: payload.customerName || 'Student',
    campusId: payload.campusId || '',
    paymentMethod: payload.paymentMethod || 'upi',
    paymentStatus: payload.paymentStatus === 'paid' ? 'paid' : 'pending',
    paymentRef: payload.paymentRef || '',
    settledToLabel: `${merchant.account_holder_name} (${merchant.bank_name} •••• ${merchant.account_last4})`,
    totalAmount: Number(payload.totalAmount) || 0,
    orderDate: payload.orderDate || new Date().toISOString().slice(0, 10),
    estimatedPrepMinutes: Number(payload.estimatedPrepMinutes ?? 0),
    hasMadeToOrder: Boolean(payload.hasMadeToOrder),
    language,
    trackOrderUrl: buildTrackOrderUrl(payload.orderNumber),
    items: items.map((line) => ({
      name: language === 'hi' ? line.name_hi || line.name_en : line.name_en,
      quantity: line.quantity,
      unitPrice: line.unit_price,
      itemType: line.item_type,
      prepTimeMinutes: line.prep_time_minutes,
    })),
  }).catch(() => ({ sent: false, reason: 'smtp_error' }));

  if (!result.sent) {
    releaseOrderEmailDispatch(payload.orderNumber, emailEvent);
  }
}

export async function processPendingDomainEvents(): Promise<number> {
  if (isDrainingOutbox) return 0;
  isDrainingOutbox = true;
  let processedCount = 0;

  try {
    const batch = db
      .prepare(
        `SELECT id, event_type, aggregate_type, aggregate_id, payload_json, status, attempts
         FROM domain_events
         WHERE status = 'pending' OR (status = 'failed' AND attempts < 3)
         ORDER BY created_at ASC
         LIMIT 20`
      )
      .all() as OutboxRow[];

    for (const row of batch) {
      const claim = db
        .prepare(
          `UPDATE domain_events
           SET status = 'processing',
               attempts = attempts + 1
           WHERE id = ? AND status IN ('pending', 'failed')`
        )
        .run(row.id);

      if (claim.changes !== 1) continue;

      try {
        await handleDomainEvent(row);
        db.prepare(
          `UPDATE domain_events
           SET status = 'processed',
               processed_at = ?,
               last_error = ''
           WHERE id = ?`
        ).run(new Date().toISOString(), row.id);
        processedCount += 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message.slice(0, 240) : 'event_dispatch_failed';
        db.prepare(
          `UPDATE domain_events
           SET status = 'failed',
               last_error = ?
           WHERE id = ?`
        ).run(msg, row.id);
      }
    }
  } finally {
    isDrainingOutbox = false;
  }

  return processedCount;
}

export function scheduleEventBusDispatch(): void {
  setImmediate(() => {
    void processPendingDomainEvents().catch(() => {});
  });
}

// Background outbox sweeper keeps event-driven delivery resilient without blocking API handlers.
let sweeperStarted = false;
export function startEventOutboxSweeper(): void {
  if (sweeperStarted) return;
  sweeperStarted = true;
  const timer = setInterval(() => {
    void processPendingDomainEvents().catch(() => {});
  }, 30000);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
}
