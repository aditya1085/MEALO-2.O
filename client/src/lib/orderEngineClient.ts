// Frontend API client for MEALO backend workflow engine:
// Idempotency keys, order sync, state machine transitions, cancel & refund, and live FIFO/ETA/batch queue insights.

import type { Language } from '../i18n';
import type {
  CounterBoardSnapshot,
  KitchenBatchSummary,
  OrderQueueInsight,
  OrderRecord,
  OrderRefundRecord,
  OrderStatus,
  QueueLoadSummary,
} from './types';

export function makeIdempotencyKey(prefix: string): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'req';
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  return `${cleanPrefix}_${rand}`;
}

function buildOrderSnapshotPayload(order: OrderRecord, language: Language) {
  return {
    orderId: order.id,
    pendingOrderId: '',
    orderNumber: order.order_number,
    userId: order.user_id ?? (order.order_type === 'walk_in' ? 'walk_in' : ''),
    customerName: order.customer_name || (order.order_type === 'walk_in' ? 'Walk-in' : 'Student'),
    campusId: order.campus_id || '',
    notifyEmail: order.notify_email || '',
    orderType: order.order_type,
    status: order.status,
    paymentMethod: order.payment_method,
    paymentStatus: order.payment_status,
    paymentRef: order.payment_ref || '',
    totalAmount: order.total_amount,
    orderDate: order.order_date || new Date().toISOString().slice(0, 10),
    estimatedPrepMinutes: order.estimated_prep_minutes ?? 0,
    hasMadeToOrder: Boolean(order.has_made_to_order),
    createdAt: order.created_at,
    language,
    items: order.items.map((line) => ({
      id: line.id,
      item_id: line.item_id,
      name_en: line.name_en,
      name_hi: line.name_hi,
      quantity: line.quantity,
      unit_price: line.unit_price,
      image_path: line.image_path,
      item_type: line.item_type ?? 'ready_to_serve',
      prep_time_minutes: line.prep_time_minutes ?? 0,
    })),
  };
}

export async function syncOrderToEngine(params: {
  idToken: string | null;
  order: OrderRecord;
  language: Language;
  emitEvent?: boolean;
  idempotencyKey?: string;
}): Promise<OrderQueueInsight | null> {
  if (!params.idToken) return null;
  try {
    const response = await fetch('/api/orders/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.idToken}`,
        'Idempotency-Key': params.idempotencyKey || makeIdempotencyKey(`sync_${params.order.order_number}`),
      },
      body: JSON.stringify({
        ...buildOrderSnapshotPayload(params.order, params.language),
        emitEvent: params.emitEvent === true,
      }),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { queueInsight?: OrderQueueInsight | null };
    return data.queueInsight ?? null;
  } catch {
    return null;
  }
}

export async function transitionOrderOnEngine(params: {
  idToken: string | null;
  order: OrderRecord;
  targetStatus?: OrderStatus;
  advance?: boolean;
  language: Language;
  idempotencyKey?: string;
}): Promise<{ ok: true; queueInsight: OrderQueueInsight | null } | { ok: false; error: string }> {
  if (!params.idToken) {
    return { ok: true, queueInsight: null };
  }
  try {
    const response = await fetch(
      `/api/orders/${encodeURIComponent(params.order.id)}/transition`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.idToken}`,
          'Idempotency-Key':
            params.idempotencyKey ||
            makeIdempotencyKey(`tr_${params.order.order_number}_${params.order.status}`),
        },
        body: JSON.stringify({
          targetStatus: params.targetStatus,
          advance: params.advance ?? true,
          language: params.language,
          orderSnapshot: buildOrderSnapshotPayload(params.order, params.language),
        }),
      }
    );
    const data = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      queueInsight?: OrderQueueInsight | null;
    };
    if (!response.ok) {
      return { ok: false, error: data.error || 'transition_failed' };
    }
    return { ok: true, queueInsight: data.queueInsight ?? null };
  } catch {
    // Allow graceful fallback if transient network glitch occurs; Firestore listener reconciles.
    return { ok: true, queueInsight: null };
  }
}

export async function cancelAndRefundOrderOnEngine(params: {
  idToken: string | null;
  order: OrderRecord;
  reason?: string;
  language: Language;
  idempotencyKey?: string;
}): Promise<{ ok: true; refund: OrderRefundRecord | null } | { ok: false; error: string }> {
  if (!params.idToken) {
    return { ok: true, refund: null };
  }
  try {
    const response = await fetch(
      `/api/orders/${encodeURIComponent(params.order.id)}/cancel-refund`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.idToken}`,
          'Idempotency-Key':
            params.idempotencyKey || makeIdempotencyKey(`cancel_${params.order.order_number}`),
        },
        body: JSON.stringify({
          reason: params.reason || '',
          language: params.language,
          orderSnapshot: buildOrderSnapshotPayload(params.order, params.language),
        }),
      }
    );
    const data = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      refund?: OrderRefundRecord | null;
    };
    if (!response.ok) {
      return { ok: false, error: data.error || 'cancel_failed' };
    }
    return { ok: true, refund: data.refund ?? null };
  } catch {
    return { ok: true, refund: null };
  }
}

export async function fetchQueueInsights(idToken: string | null): Promise<{
  insights: OrderQueueInsight[];
  batches: KitchenBatchSummary[];
  refunds: OrderRefundRecord[];
  queueLoad?: QueueLoadSummary;
} | null> {
  if (!idToken) return null;
  try {
    const response = await fetch('/api/orders/queue-insights', {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!response.ok) return null;
    return (await response.json()) as {
      insights: OrderQueueInsight[];
      batches: KitchenBatchSummary[];
      refunds: OrderRefundRecord[];
      queueLoad?: QueueLoadSummary;
    };
  } catch {
    return null;
  }
}

export async function fetchCounterBoard(
  idToken: string | null,
  language: Language
): Promise<CounterBoardSnapshot | null> {
  if (!idToken) return null;
  try {
    const response = await fetch(`/api/orders/counter-board?language=${encodeURIComponent(language)}`, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!response.ok) return null;
    return (await response.json()) as CounterBoardSnapshot;
  } catch {
    return null;
  }
}
