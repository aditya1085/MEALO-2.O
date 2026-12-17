// SQLite schema and safe migrations for MEALO backend workflow engine:
// order execution twin (FIFO/ETA/batch), refunds, kitchen batches, idempotency keys, domain event outbox, and audit logs.

import { db } from '../../db/database.ts';

let initialized = false;

export function ensureEngineTables(): void {
  if (initialized) return;

  db.exec(`
    CREATE TABLE IF NOT EXISTS engine_counters (
      name TEXT PRIMARY KEY,
      val INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS order_execution_state (
      order_id TEXT PRIMARY KEY,
      pending_order_id TEXT NOT NULL DEFAULT '',
      order_number TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL,
      customer_name TEXT NOT NULL DEFAULT '',
      campus_id TEXT NOT NULL DEFAULT '',
      notify_email TEXT NOT NULL DEFAULT '',
      order_type TEXT NOT NULL CHECK (order_type IN ('online', 'walk_in')),
      status TEXT NOT NULL CHECK (status IN ('pending_payment', 'received', 'preparing', 'ready', 'collected', 'cancelled')),
      payment_method TEXT NOT NULL,
      payment_status TEXT NOT NULL CHECK (payment_status IN ('pending', 'paid')),
      payment_ref TEXT NOT NULL DEFAULT '',
      total_amount REAL NOT NULL DEFAULT 0,
      order_date TEXT NOT NULL,
      estimated_prep_minutes INTEGER NOT NULL DEFAULT 0,
      has_made_to_order INTEGER NOT NULL DEFAULT 0,
      items_json TEXT NOT NULL DEFAULT '[]',
      fifo_seq INTEGER NOT NULL DEFAULT 0,
      fifo_position INTEGER NOT NULL DEFAULT 0,
      batch_id TEXT NOT NULL DEFAULT '',
      eta_minutes INTEGER NOT NULL DEFAULT 0,
      estimated_ready_at TEXT NOT NULL DEFAULT '',
      confirmed_at TEXT NOT NULL DEFAULT '',
      preparing_started_at TEXT NOT NULL DEFAULT '',
      ready_at TEXT NOT NULL DEFAULT '',
      collected_at TEXT NOT NULL DEFAULT '',
      cancelled_at TEXT NOT NULL DEFAULT '',
      cancelled_by_uid TEXT NOT NULL DEFAULT '',
      cancelled_by_role TEXT NOT NULL DEFAULT '',
      cancel_reason TEXT NOT NULL DEFAULT '',
      refund_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_order_exec_status_fifo ON order_execution_state (status, fifo_seq ASC, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_order_exec_user ON order_execution_state (user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_order_exec_pending ON order_execution_state (pending_order_id);

    CREATE TABLE IF NOT EXISTS order_refunds (
      id TEXT PRIMARY KEY,
      refund_ref TEXT NOT NULL UNIQUE,
      order_id TEXT NOT NULL,
      pending_order_id TEXT NOT NULL DEFAULT '',
      order_number TEXT NOT NULL,
      user_id TEXT NOT NULL,
      customer_name TEXT NOT NULL DEFAULT '',
      payment_method TEXT NOT NULL,
      payment_ref TEXT NOT NULL DEFAULT '',
      original_amount REAL NOT NULL,
      refund_amount REAL NOT NULL,
      refund_percentage INTEGER NOT NULL,
      refund_channel TEXT NOT NULL CHECK (refund_channel IN ('upi_reversal', 'counter_cash', 'none')),
      status TEXT NOT NULL CHECK (status IN ('initiated', 'processed', 'not_required')),
      reason TEXT NOT NULL DEFAULT '',
      cancelled_from_status TEXT NOT NULL,
      initiated_by_uid TEXT NOT NULL,
      initiated_by_role TEXT NOT NULL,
      idempotency_key TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_order_refunds_order ON order_refunds (order_id, order_number);
    CREATE INDEX IF NOT EXISTS idx_order_refunds_user ON order_refunds (user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS kitchen_batches (
      batch_id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL,
      item_name_en TEXT NOT NULL,
      item_name_hi TEXT NOT NULL,
      item_type TEXT NOT NULL,
      total_quantity INTEGER NOT NULL,
      order_numbers_json TEXT NOT NULL,
      estimated_batch_minutes INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('queued', 'cooking', 'ready')),
      fifo_start_seq INTEGER NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS idempotency_keys (
      cache_key TEXT PRIMARY KEY,
      raw_key TEXT NOT NULL,
      scope TEXT NOT NULL,
      actor_uid TEXT NOT NULL,
      request_hash TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('processing', 'completed')),
      response_status INTEGER NOT NULL DEFAULT 200,
      response_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_idempotency_expires ON idempotency_keys (expires_at);

    CREATE TABLE IF NOT EXISTS domain_events (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      aggregate_type TEXT NOT NULL,
      aggregate_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'processing', 'processed', 'failed')),
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      processed_at TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_domain_events_status ON domain_events (status, created_at ASC);

    CREATE TABLE IF NOT EXISTS audit_logs (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      actor_uid TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      actor_email TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      from_state TEXT NOT NULL DEFAULT '',
      to_state TEXT NOT NULL DEFAULT '',
      idempotency_key TEXT NOT NULL DEFAULT '',
      ip_address TEXT NOT NULL DEFAULT '',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs (entity_type, entity_id, seq DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs (seq DESC);
  `);

  db.prepare(`INSERT OR IGNORE INTO engine_counters (name, val) VALUES ('order_fifo_seq', 0)`).run();
  db.prepare(`INSERT OR IGNORE INTO engine_counters (name, val) VALUES ('kitchen_batch_seq', 0)`).run();

  initialized = true;
}

ensureEngineTables();
