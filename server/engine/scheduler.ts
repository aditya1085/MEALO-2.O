// FIFO (FCFS) Queue Ordering, Kitchen Batch Scheduling, and Dynamic Queue-Aware ETA computation engine.

import { db } from '../../db/database.ts';
import { ensureEngineTables } from './schema.ts';

ensureEngineTables();

const KITCHEN_CONCURRENCY = 2; // Two parallel kitchen prep stations
const MAX_BATCH_QTY = 6; // Maximum portions cooked together per batch slot
const READY_TO_SERVE_PACK_MINUTES = 2;

export interface EngineOrderLine {
  id?: string;
  item_id: string;
  name_en: string;
  name_hi: string;
  quantity: number;
  unit_price: number;
  item_type?: 'ready_to_serve' | 'made_to_order';
  prep_time_minutes?: number;
}

export interface OrderExecutionRow {
  order_id: string;
  pending_order_id: string;
  order_number: string;
  user_id: string;
  customer_name: string;
  campus_id: string;
  notify_email: string;
  order_type: 'online' | 'walk_in';
  status: 'pending_payment' | 'received' | 'preparing' | 'ready' | 'collected' | 'cancelled';
  payment_method: string;
  payment_status: 'pending' | 'paid';
  payment_ref: string;
  total_amount: number;
  order_date: string;
  estimated_prep_minutes: number;
  has_made_to_order: number;
  items_json: string;
  fifo_seq: number;
  fifo_position: number;
  batch_id: string;
  eta_minutes: number;
  estimated_ready_at: string;
  confirmed_at: string;
  preparing_started_at: string;
  ready_at: string;
  collected_at: string;
  cancelled_at: string;
  cancelled_by_uid: string;
  cancelled_by_role: string;
  cancel_reason: string;
  refund_id: string;
  created_at: string;
  updated_at: string;
}

export interface KitchenBatchSummary {
  batchId: string;
  itemId: string;
  itemNameEn: string;
  itemNameHi: string;
  itemType: 'ready_to_serve' | 'made_to_order';
  totalQuantity: number;
  orderNumbers: string[];
  estimatedBatchMinutes: number;
  status: 'queued' | 'cooking' | 'ready';
  fifoStartSeq: number;
}

export interface OrderQueueInsight {
  orderId: string;
  pendingOrderId: string;
  orderNumber: string;
  status: OrderExecutionRow['status'];
  fifoSeq: number;
  fifoPosition: number;
  aheadCount: number;
  batchId: string;
  etaMinutes: number;
  estimatedReadyAt: string;
  estimatedPrepMinutes: number;
}

export interface QueueLoadSummary {
  activeOrdersCount: number;
  preparingCount: number;
  queuedCount: number;
  estimatedQueueWaitMinutes: number;
}

function parseTimeMs(raw: string | undefined | null): number {
  if (!raw) return Number.NaN;
  const iso = raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`;
  return Date.parse(iso);
}

function parseOrderLines(itemsJson: string): EngineOrderLine[] {
  try {
    const parsed = JSON.parse(itemsJson);
    if (Array.isArray(parsed)) {
      return parsed as EngineOrderLine[];
    }
  } catch {
    // ignore parse failures
  }
  return [];
}

function slugItemKey(raw: string): string {
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return cleaned.slice(-6) || 'DISH';
}

export function allocateNextFifoSeqInTx(): number {
  db.prepare(`UPDATE engine_counters SET val = val + 1 WHERE name = 'order_fifo_seq'`).run();
  const row = db
    .prepare(`SELECT val FROM engine_counters WHERE name = 'order_fifo_seq'`)
    .get() as { val: number } | undefined;
  return Number(row?.val ?? 1);
}

// Recompute FIFO (FCFS) queue positions, kitchen prep batches, and dynamic queue-aware ETAs inside an active transaction.
export function recomputeFifoBatchesAndEtaInTx(nowMs = Date.now()): {
  insights: OrderQueueInsight[];
  batches: KitchenBatchSummary[];
  queueLoad: QueueLoadSummary;
} {
  const nowIso = new Date(nowMs).toISOString();

  // Clear queue/batch assignments on orders that are no longer waiting to be cooked.
  db.prepare(
    `UPDATE order_execution_state
     SET fifo_position = 0,
         eta_minutes = 0,
         estimated_ready_at = CASE WHEN status IN ('ready', 'collected', 'cancelled') THEN '' ELSE estimated_ready_at END,
         batch_id = CASE WHEN status IN ('collected', 'cancelled') THEN '' ELSE batch_id END
     WHERE status IN ('pending_payment', 'ready', 'collected', 'cancelled')
       AND (fifo_position != 0 OR eta_minutes != 0)`
  ).run();

  // 1. Strict FIFO (FCFS) ordering across active kitchen orders ('received' and 'preparing').
  const activeOrders = db
    .prepare(
      `SELECT *
       FROM order_execution_state
       WHERE status IN ('received', 'preparing')
       ORDER BY
         CASE WHEN fifo_seq > 0 THEN 0 ELSE 1 END ASC,
         fifo_seq ASC,
         created_at ASC`
    )
    .all() as OrderExecutionRow[];

  // Assign a FIFO sequence if any row entered without one.
  for (const row of activeOrders) {
    if (row.fifo_seq <= 0) {
      const nextSeq = allocateNextFifoSeqInTx();
      row.fifo_seq = nextSeq;
      db.prepare(`UPDATE order_execution_state SET fifo_seq = ? WHERE order_id = ?`).run(
        nextSeq,
        row.order_id
      );
    }
  }

  // Re-sort after ensuring all fifo_seq are populated.
  activeOrders.sort((a, b) => {
    if (a.fifo_seq !== b.fifo_seq) return a.fifo_seq - b.fifo_seq;
    return a.created_at.localeCompare(b.created_at);
  });

  // 2. Batch Scheduling: group made-to-order and multi-order items into capped batches preserving FIFO order.
  interface MutableBatch {
    batchId: string;
    itemId: string;
    itemNameEn: string;
    itemNameHi: string;
    itemType: 'ready_to_serve' | 'made_to_order';
    totalQuantity: number;
    orderNumbers: string[];
    basePrepMinutes: number;
    hasCookingOrder: boolean;
    fifoStartSeq: number;
  }

  const openBatchByItem = new Map<string, MutableBatch>();
  const batchIndexByItem = new Map<string, number>();
  const allBatches: MutableBatch[] = [];
  const primaryBatchByOrderId = new Map<string, string>();
  const seenBatchWorkload = new Set<string>();

  for (const order of activeOrders) {
    const lines = parseOrderLines(order.items_json);
    const orderBatchIds: string[] = [];

    for (const line of lines) {
      const qty = Math.max(1, Math.floor(Number(line.quantity) || 1));
      const itemType: 'ready_to_serve' | 'made_to_order' =
        line.item_type === 'made_to_order' ? 'made_to_order' : 'ready_to_serve';
      const prepMinutes =
        itemType === 'made_to_order'
          ? Math.max(2, Math.min(120, Math.round(Number(line.prep_time_minutes) || 10)))
          : READY_TO_SERVE_PACK_MINUTES;

      // Batch all made-to-order items and ready-to-serve counter items by item_id.
      let batch = openBatchByItem.get(line.item_id);
      if (!batch || batch.totalQuantity + qty > MAX_BATCH_QTY) {
        const nextIdx = (batchIndexByItem.get(line.item_id) ?? 0) + 1;
        batchIndexByItem.set(line.item_id, nextIdx);
        const batchId = `B-${slugItemKey(line.item_id)}-${nextIdx}`;
        batch = {
          batchId,
          itemId: line.item_id,
          itemNameEn: line.name_en,
          itemNameHi: line.name_hi || line.name_en,
          itemType,
          totalQuantity: 0,
          orderNumbers: [],
          basePrepMinutes: prepMinutes,
          hasCookingOrder: false,
          fifoStartSeq: order.fifo_seq,
        };
        openBatchByItem.set(line.item_id, batch);
        allBatches.push(batch);
      }

      batch.totalQuantity += qty;
      batch.basePrepMinutes = Math.max(batch.basePrepMinutes, prepMinutes);
      if (!batch.orderNumbers.includes(order.order_number)) {
        batch.orderNumbers.push(order.order_number);
      }
      if (order.status === 'preparing') {
        batch.hasCookingOrder = true;
      }
      orderBatchIds.push(batch.batchId);
    }

    // Primary kitchen batch displayed for this order prefers made_to_order batch if present.
    const madeLine = lines.find((l) => l.item_type === 'made_to_order');
    if (madeLine) {
      const matched = [...allBatches]
        .reverse()
        .find((b) => b.itemId === madeLine.item_id && b.orderNumbers.includes(order.order_number));
      if (matched) {
        primaryBatchByOrderId.set(order.order_id, matched.batchId);
      }
    } else if (orderBatchIds[0]) {
      primaryBatchByOrderId.set(order.order_id, orderBatchIds[0]);
    }
  }

  const batchSummaryMap = new Map<string, KitchenBatchSummary>();
  const batchSummaries: KitchenBatchSummary[] = allBatches.map((b) => {
    const extraUnits = Math.max(0, b.totalQuantity - 1);
    const estBatchMins =
      b.itemType === 'made_to_order'
        ? b.basePrepMinutes + Math.min(6, Math.floor(extraUnits / 2))
        : READY_TO_SERVE_PACK_MINUTES;
    const summary: KitchenBatchSummary = {
      batchId: b.batchId,
      itemId: b.itemId,
      itemNameEn: b.itemNameEn,
      itemNameHi: b.itemNameHi,
      itemType: b.itemType,
      totalQuantity: b.totalQuantity,
      orderNumbers: b.orderNumbers,
      estimatedBatchMinutes: estBatchMins,
      status: b.hasCookingOrder ? 'cooking' : 'queued',
      fifoStartSeq: b.fifoStartSeq,
    };
    batchSummaryMap.set(b.batchId, summary);
    return summary;
  });

  // Persist current kitchen batch schedule.
  db.prepare(`DELETE FROM kitchen_batches`).run();
  const insertBatchStmt = db.prepare(
    `INSERT INTO kitchen_batches (
      batch_id, item_id, item_name_en, item_name_hi, item_type,
      total_quantity, order_numbers_json, estimated_batch_minutes, status, fifo_start_seq, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const b of batchSummaries) {
    insertBatchStmt.run(
      b.batchId,
      b.itemId,
      b.itemNameEn,
      b.itemNameHi,
      b.itemType,
      b.totalQuantity,
      JSON.stringify(b.orderNumbers),
      b.estimatedBatchMinutes,
      b.status,
      b.fifoStartSeq,
      nowIso
    );
  }

  // 3. Dynamic Queue-Aware, Clock-Anchored ETA computation in FIFO order.
  let cumulativeAheadWorkloadMins = 0;
  let preparingCount = 0;
  let queuedCount = 0;
  const insights: OrderQueueInsight[] = [];
  const updateOrderStmt = db.prepare(
    `UPDATE order_execution_state
     SET fifo_position = ?,
         batch_id = ?,
         eta_minutes = ?,
         estimated_ready_at = ?,
         updated_at = ?
     WHERE order_id = ?`
  );

  for (let idx = 0; idx < activeOrders.length; idx += 1) {
    const order = activeOrders[idx];
    if (order.status === 'preparing') {
      preparingCount += 1;
    } else {
      queuedCount += 1;
    }

    const fifoPosition = idx + 1;
    const aheadCount = idx;
    const primaryBatchId = primaryBatchByOrderId.get(order.order_id) ?? '';
    const batchMeta = primaryBatchId ? batchSummaryMap.get(primaryBatchId) : undefined;
    const lines = parseOrderLines(order.items_json);
    const totalQty = lines.reduce((sum, l) => sum + Math.max(1, Math.floor(Number(l.quantity) || 1)), 0);
    const madeQty = lines
      .filter((l) => l.item_type === 'made_to_order')
      .reduce((sum, l) => sum + Math.max(1, Math.floor(Number(l.quantity) || 1)), 0);

    const bulkQtyExtra =
      order.has_made_to_order === 1 && madeQty > 2
        ? Math.min(8, Math.floor((madeQty - 1) / 2))
        : totalQty > 4
          ? 1
          : 0;

    const ownBasePrep =
      order.has_made_to_order === 1 && order.estimated_prep_minutes > 0
        ? order.estimated_prep_minutes + bulkQtyExtra
        : READY_TO_SERVE_PACK_MINUTES + bulkQtyExtra;

    // Shared batch discount: if this order's batch was already started by an earlier FIFO order, it avoids full duplicate prep wait.
    let batchIncrementalWorkload = ownBasePrep;
    if (primaryBatchId) {
      if (seenBatchWorkload.has(primaryBatchId)) {
        batchIncrementalWorkload = 1;
      } else {
        seenBatchWorkload.add(primaryBatchId);
        batchIncrementalWorkload = batchMeta
          ? Math.max(batchMeta.estimatedBatchMinutes, ownBasePrep)
          : ownBasePrep;
      }
    }

    // Queue congestion increases ETA cleanly when many orders are ahead, and drops immediately as ahead orders finish.
    const queueDelayMinutes =
      Math.round(cumulativeAheadWorkloadMins / KITCHEN_CONCURRENCY) + Math.floor(aheadCount / 2);
    const totalPlannedMins = ownBasePrep + queueDelayMinutes;

    // Anchor elapsed clock:
    // - If actively 'preparing', elapsed since preparing_started_at counts 1:1 against prep time.
    // - If 'received' at front of queue (or only 1 ahead), elapsed since confirmed_at/created_at anchors the target clock (e.g. 10:00 + 12m -> 10:12).
    let activeElapsedMs = 0;
    if (order.status === 'preparing') {
      const startMs = parseTimeMs(order.preparing_started_at || order.confirmed_at || order.created_at);
      if (!Number.isNaN(startMs)) {
        activeElapsedMs = Math.max(0, nowMs - startMs);
      }
    } else if (aheadCount === 0) {
      const confirmMs = parseTimeMs(order.confirmed_at || order.created_at);
      if (!Number.isNaN(confirmMs)) {
        activeElapsedMs = Math.max(0, nowMs - confirmMs);
      }
    }

    const minRemainingMs = 60000;
    const maxRemainingMs = 180 * 60000;
    const exactRemainingMs = Math.min(
      maxRemainingMs,
      Math.max(minRemainingMs, totalPlannedMins * 60000 - activeElapsedMs)
    );
    const etaMinutes = Math.max(1, Math.min(180, Math.ceil(exactRemainingMs / 60000)));
    const estimatedReadyAt = new Date(nowMs + exactRemainingMs).toISOString();

    updateOrderStmt.run(
      fifoPosition,
      primaryBatchId,
      etaMinutes,
      estimatedReadyAt,
      nowIso,
      order.order_id
    );

    insights.push({
      orderId: order.order_id,
      pendingOrderId: order.pending_order_id,
      orderNumber: order.order_number,
      status: order.status,
      fifoSeq: order.fifo_seq,
      fifoPosition,
      aheadCount,
      batchId: primaryBatchId,
      etaMinutes,
      estimatedReadyAt,
      estimatedPrepMinutes: order.estimated_prep_minutes,
    });

    const effectiveRemainingOrderWork =
      order.status === 'preparing'
        ? Math.max(1, Math.min(batchIncrementalWorkload, Math.ceil(exactRemainingMs / 60000)))
        : batchIncrementalWorkload;
    cumulativeAheadWorkloadMins += effectiveRemainingOrderWork;
  }

  const estimatedQueueWaitMinutes =
    activeOrders.length === 0
      ? 0
      : Math.max(
          1,
          Math.round(cumulativeAheadWorkloadMins / KITCHEN_CONCURRENCY) +
            Math.floor(activeOrders.length / 2)
        );

  return {
    insights,
    batches: batchSummaries,
    queueLoad: {
      activeOrdersCount: activeOrders.length,
      preparingCount,
      queuedCount,
      estimatedQueueWaitMinutes,
    },
  };
}

export function getStoredKitchenBatches(): KitchenBatchSummary[] {
  const rows = db
    .prepare(
      `SELECT batch_id, item_id, item_name_en, item_name_hi, item_type,
              total_quantity, order_numbers_json, estimated_batch_minutes, status, fifo_start_seq
       FROM kitchen_batches
       ORDER BY fifo_start_seq ASC, batch_id ASC`
    )
    .all() as Array<{
    batch_id: string;
    item_id: string;
    item_name_en: string;
    item_name_hi: string;
    item_type: 'ready_to_serve' | 'made_to_order';
    total_quantity: number;
    order_numbers_json: string;
    estimated_batch_minutes: number;
    status: 'queued' | 'cooking' | 'ready';
    fifo_start_seq: number;
  }>;

  return rows.map((row) => {
    let orderNumbers: string[] = [];
    try {
      const parsed = JSON.parse(row.order_numbers_json);
      if (Array.isArray(parsed)) orderNumbers = parsed.map(String);
    } catch {
      orderNumbers = [];
    }
    return {
      batchId: row.batch_id,
      itemId: row.item_id,
      itemNameEn: row.item_name_en,
      itemNameHi: row.item_name_hi,
      itemType: row.item_type,
      totalQuantity: row.total_quantity,
      orderNumbers,
      estimatedBatchMinutes: row.estimated_batch_minutes,
      status: row.status,
      fifoStartSeq: row.fifo_start_seq,
    };
  });
}
