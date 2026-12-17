// Shared SQLite persistence for pending orders, Direct UPI & counter payment transactions, and canteen merchant settlement account details.

import fs from 'node:fs';
import path from 'node:path';
import { db } from '../db/database.ts';
import type { AuthenticatedRequest } from './firebaseAuth.ts';

const BOOTSTRAP_ADMIN_EMAILS = new Set([
  'adityatripathi8989@gmail.com',
  'adityatripathi240815@acropolis.in',
]);

export type OrderPaymentMethod = 'upi' | 'card' | 'campus_wallet' | 'cash_counter';

export interface MerchantSettlementAccount {
  business_name: string;
  account_holder_name: string;
  bank_name: string;
  branch_name: string;
  account_type: 'current' | 'savings';
  account_last4: string;
  ifsc_code: string;
  upi_id: string;
  qr_image_path: string;
  support_email: string;
  configured_by_admin: boolean;
  updated_at: string;
}

export interface PendingOrderItem {
  id: string;
  order_id: string;
  item_id: string;
  quantity: number;
  unit_price: number;
  name_en: string;
  name_hi: string;
  image_path: string | null;
  item_type?: 'ready_to_serve' | 'made_to_order';
  prep_time_minutes?: number;
}

export interface PendingOrderRow {
  id: string;
  order_number: string;
  user_id: string;
  customer_name: string;
  campus_id: string;
  notify_email: string;
  order_type: 'online' | 'walk_in';
  status: 'pending_payment' | 'received' | 'cancelled';
  payment_method: OrderPaymentMethod;
  payment_status: 'pending' | 'paid';
  payment_ref: string;
  confirmed_order_id: string;
  total_amount: number;
  order_date: string;
  items_summary: string;
  items_json: string;
  estimated_prep_minutes?: number;
  has_made_to_order?: number;
  created_at: string;
  updated_at: string;
}

export interface PaymentTransactionRow {
  id: string;
  pending_order_id: string;
  confirmed_order_id: string;
  order_number: string;
  user_id: string;
  customer_name: string;
  campus_id: string;
  amount: number;
  currency: string;
  payment_channel: 'upi' | 'counter';
  payment_method: OrderPaymentMethod;
  instrument_detail: string;
  payment_ref: string;
  status: 'verified' | 'failed';
  settled_to_name: string;
  settled_to_bank: string;
  settled_to_account_last4: string;
  settled_to_ifsc: string;
  settled_to_upi: string;
  created_at: string;
}

function cleanEnv(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    const inner = trimmed.slice(1, -1).trim();
    return inner || fallback;
  }
  return trimmed || fallback;
}

export function ensurePaymentTables(): void {
  // Ensure pending_orders exists without breaking existing rows.
  db.exec(`
    CREATE TABLE IF NOT EXISTS pending_orders (
      id TEXT PRIMARY KEY,
      order_number TEXT NOT NULL,
      user_id TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      campus_id TEXT NOT NULL DEFAULT '',
      notify_email TEXT NOT NULL DEFAULT '',
      order_type TEXT NOT NULL CHECK (order_type IN ('online', 'walk_in')),
      status TEXT NOT NULL CHECK (status IN ('pending_payment', 'received', 'cancelled')),
      payment_method TEXT NOT NULL CHECK (payment_method IN ('upi', 'card', 'campus_wallet', 'cash_counter')),
      payment_status TEXT NOT NULL CHECK (payment_status IN ('pending', 'paid')),
      payment_ref TEXT NOT NULL DEFAULT '',
      confirmed_order_id TEXT NOT NULL DEFAULT '',
      total_amount REAL NOT NULL,
      order_date TEXT NOT NULL,
      items_summary TEXT NOT NULL,
      items_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pending_orders_user ON pending_orders (user_id, status);
    CREATE INDEX IF NOT EXISTS idx_pending_orders_status ON pending_orders (status, created_at);

    CREATE TABLE IF NOT EXISTS merchant_settlement_config (
      id TEXT PRIMARY KEY,
      business_name TEXT NOT NULL,
      account_holder_name TEXT NOT NULL,
      bank_name TEXT NOT NULL,
      branch_name TEXT NOT NULL DEFAULT '',
      account_type TEXT NOT NULL DEFAULT 'current',
      account_last4 TEXT NOT NULL,
      ifsc_code TEXT NOT NULL,
      upi_id TEXT NOT NULL,
      qr_image_path TEXT NOT NULL DEFAULT '',
      support_email TEXT NOT NULL,
      configured_by_admin INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );
  `);

  // Safely migrate legacy payment_transactions table to direct UPI & Counter schema while preserving history.
  const existingTxTable = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'payment_transactions'`)
    .get() as { sql?: string } | undefined;

  if (existingTxTable?.sql && !existingTxTable.sql.includes('payment_channel')) {
    db.exec(`
      BEGIN TRANSACTION;
      ALTER TABLE payment_transactions RENAME TO payment_transactions_legacy;
      CREATE TABLE payment_transactions (
        id TEXT PRIMARY KEY,
        pending_order_id TEXT NOT NULL,
        confirmed_order_id TEXT NOT NULL DEFAULT '',
        order_number TEXT NOT NULL,
        user_id TEXT NOT NULL,
        customer_name TEXT NOT NULL,
        campus_id TEXT NOT NULL DEFAULT '',
        amount REAL NOT NULL,
        currency TEXT NOT NULL DEFAULT 'INR',
        payment_channel TEXT NOT NULL CHECK (payment_channel IN ('upi', 'counter')),
        payment_method TEXT NOT NULL,
        instrument_detail TEXT NOT NULL DEFAULT '',
        payment_ref TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL CHECK (status IN ('verified', 'failed')),
        settled_to_name TEXT NOT NULL,
        settled_to_bank TEXT NOT NULL,
        settled_to_account_last4 TEXT NOT NULL,
        settled_to_ifsc TEXT NOT NULL,
        settled_to_upi TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      INSERT INTO payment_transactions (
        id, pending_order_id, confirmed_order_id, order_number, user_id, customer_name, campus_id,
        amount, currency, payment_channel, payment_method, instrument_detail, payment_ref, status,
        settled_to_name, settled_to_bank, settled_to_account_last4, settled_to_ifsc, settled_to_upi,
        created_at
      )
      SELECT
        id, pending_order_id, confirmed_order_id, order_number, user_id, customer_name, campus_id,
        amount, currency,
        CASE WHEN payment_gateway = 'counter' THEN 'counter' ELSE 'upi' END,
        CASE WHEN payment_method = 'cash_counter' THEN 'cash_counter' ELSE 'upi' END,
        instrument_detail,
        COALESCE(NULLIF(razorpay_payment_id, ''), id),
        status,
        settled_to_name, settled_to_bank, settled_to_account_last4, settled_to_ifsc, settled_to_upi,
        created_at
      FROM payment_transactions_legacy;
      DROP TABLE payment_transactions_legacy;
      COMMIT;
    `);
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS payment_transactions (
      id TEXT PRIMARY KEY,
      pending_order_id TEXT NOT NULL,
      confirmed_order_id TEXT NOT NULL DEFAULT '',
      order_number TEXT NOT NULL,
      user_id TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      campus_id TEXT NOT NULL DEFAULT '',
      amount REAL NOT NULL,
      currency TEXT NOT NULL DEFAULT 'INR',
      payment_channel TEXT NOT NULL CHECK (payment_channel IN ('upi', 'counter')),
      payment_method TEXT NOT NULL,
      instrument_detail TEXT NOT NULL DEFAULT '',
      payment_ref TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL CHECK (status IN ('verified', 'failed')),
      settled_to_name TEXT NOT NULL,
      settled_to_bank TEXT NOT NULL,
      settled_to_account_last4 TEXT NOT NULL,
      settled_to_ifsc TEXT NOT NULL,
      settled_to_upi TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_payment_tx_created ON payment_transactions (created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_payment_tx_ref ON payment_transactions (payment_ref);
  `);

  // Safe incremental column migrations for existing merchant_settlement_config tables (preserves saved bank/UPI details).
  const merchantCols = (
    db.prepare(`PRAGMA table_info(merchant_settlement_config)`).all() as Array<{ name: string }>
  ).map((c) => c.name);
  if (!merchantCols.includes('branch_name')) {
    db.exec(`ALTER TABLE merchant_settlement_config ADD COLUMN branch_name TEXT NOT NULL DEFAULT ''`);
  }
  if (!merchantCols.includes('account_type')) {
    db.exec(
      `ALTER TABLE merchant_settlement_config ADD COLUMN account_type TEXT NOT NULL DEFAULT 'current'`
    );
  }
  if (!merchantCols.includes('qr_image_path')) {
    db.exec(
      `ALTER TABLE merchant_settlement_config ADD COLUMN qr_image_path TEXT NOT NULL DEFAULT ''`
    );
  }

  // Safe incremental column migrations for pending_orders preparation time metadata.
  const pendingCols = (
    db.prepare(`PRAGMA table_info(pending_orders)`).all() as Array<{ name: string }>
  ).map((c) => c.name);
  if (!pendingCols.includes('estimated_prep_minutes')) {
    db.exec(`ALTER TABLE pending_orders ADD COLUMN estimated_prep_minutes INTEGER NOT NULL DEFAULT 0`);
  }
  if (!pendingCols.includes('has_made_to_order')) {
    db.exec(`ALTER TABLE pending_orders ADD COLUMN has_made_to_order INTEGER NOT NULL DEFAULT 0`);
  }

  const existingMerchant = db
    .prepare(`SELECT id FROM merchant_settlement_config WHERE id = 'default'`)
    .get();

  if (!existingMerchant) {
    const hasEnvOverride = Boolean(
      process.env.CANTEEN_ACCOUNT_HOLDER?.trim() || process.env.CANTEEN_BANK_NAME?.trim()
    );
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO merchant_settlement_config (
        id, business_name, account_holder_name, bank_name, branch_name, account_type,
        account_last4, ifsc_code, upi_id, qr_image_path, support_email,
        configured_by_admin, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'default',
      cleanEnv(process.env.CANTEEN_MERCHANT_NAME, 'MEALO Campus Canteen'),
      cleanEnv(process.env.CANTEEN_ACCOUNT_HOLDER, 'Campus Canteen Settlement Account'),
      cleanEnv(process.env.CANTEEN_BANK_NAME, 'State Bank of India'),
      cleanEnv(process.env.CANTEEN_BANK_BRANCH, 'Campus Main Branch'),
      'current',
      cleanEnv(process.env.CANTEEN_ACCOUNT_LAST4, '0000').replace(/\D/g, '').slice(-4) || '0000',
      cleanEnv(process.env.CANTEEN_IFSC, 'SBIN0000000').toUpperCase(),
      cleanEnv(process.env.CANTEEN_UPI_ID, 'mealo.canteen@upi'),
      '',
      cleanEnv(process.env.CANTEEN_SUPPORT_EMAIL, 'canteen@campus.edu'),
      hasEnvOverride ? 1 : 0,
      nowIso
    );
  }
}

ensurePaymentTables();

export function getMerchantSettlementAccount(): MerchantSettlementAccount {
  const row = db
    .prepare(`SELECT * FROM merchant_settlement_config WHERE id = 'default'`)
    .get() as
    | {
        business_name: string;
        account_holder_name: string;
        bank_name: string;
        branch_name?: string;
        account_type?: string;
        account_last4: string;
        ifsc_code: string;
        upi_id: string;
        qr_image_path?: string;
        support_email: string;
        configured_by_admin: number;
        updated_at: string;
      }
    | undefined;

  if (!row) {
    ensurePaymentTables();
    return getMerchantSettlementAccount();
  }

  return {
    business_name: row.business_name,
    account_holder_name: row.account_holder_name,
    bank_name: row.bank_name,
    branch_name: row.branch_name || '',
    account_type: row.account_type === 'savings' ? 'savings' : 'current',
    account_last4: row.account_last4,
    ifsc_code: row.ifsc_code,
    upi_id: row.upi_id,
    qr_image_path: row.qr_image_path || '',
    support_email: row.support_email,
    configured_by_admin: row.configured_by_admin === 1,
    updated_at: row.updated_at,
  };
}

export function saveMerchantSettlementAccount(
  updates: Omit<MerchantSettlementAccount, 'configured_by_admin' | 'updated_at' | 'qr_image_path'>
): MerchantSettlementAccount {
  const nowIso = new Date().toISOString();
  db.prepare(
    `UPDATE merchant_settlement_config
     SET business_name = ?,
         account_holder_name = ?,
         bank_name = ?,
         branch_name = ?,
         account_type = ?,
         account_last4 = ?,
         ifsc_code = ?,
         upi_id = ?,
         support_email = ?,
         configured_by_admin = 1,
         updated_at = ?
     WHERE id = 'default'`
  ).run(
    updates.business_name,
    updates.account_holder_name,
    updates.bank_name,
    updates.branch_name,
    updates.account_type,
    updates.account_last4,
    updates.ifsc_code,
    updates.upi_id,
    updates.support_email,
    nowIso
  );

  return getMerchantSettlementAccount();
}

export function updateMerchantQrImagePath(qrImagePath: string): {
  previousPath: string;
  merchant: MerchantSettlementAccount;
} {
  const current = getMerchantSettlementAccount();
  const nowIso = new Date().toISOString();
  db.prepare(
    `UPDATE merchant_settlement_config
     SET qr_image_path = ?,
         configured_by_admin = 1,
         updated_at = ?
     WHERE id = 'default'`
  ).run(qrImagePath, nowIso);

  return {
    previousPath: current.qr_image_path,
    merchant: getMerchantSettlementAccount(),
  };
}

export function recordPaymentTransaction(tx: PaymentTransactionRow): void {
  db.prepare(
    `INSERT INTO payment_transactions (
      id, pending_order_id, confirmed_order_id, order_number, user_id, customer_name, campus_id,
      amount, currency, payment_channel, payment_method, instrument_detail, payment_ref, status,
      settled_to_name, settled_to_bank, settled_to_account_last4, settled_to_ifsc, settled_to_upi,
      created_at
    ) VALUES (
      @id, @pending_order_id, @confirmed_order_id, @order_number, @user_id, @customer_name, @campus_id,
      @amount, @currency, @payment_channel, @payment_method, @instrument_detail, @payment_ref, @status,
      @settled_to_name, @settled_to_bank, @settled_to_account_last4, @settled_to_ifsc, @settled_to_upi,
      @created_at
    )`
  ).run(tx);
}

export function linkTransactionConfirmedOrder(pendingOrderId: string, confirmedOrderId: string): void {
  db.prepare(
    `UPDATE payment_transactions
     SET confirmed_order_id = ?
     WHERE pending_order_id = ? AND confirmed_order_id = ''`
  ).run(confirmedOrderId, pendingOrderId);
}

function getFirebaseConfig(): { projectId: string; databaseId: string } {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  try {
    const raw = fs.readFileSync(configPath, 'utf-8');
    const parsed = JSON.parse(raw) as { projectId?: string; firestoreDatabaseId?: string };
    return {
      projectId: parsed.projectId || process.env.GOOGLE_CLOUD_PROJECT || '',
      databaseId: parsed.firestoreDatabaseId || '(default)',
    };
  } catch {
    return {
      projectId: process.env.GOOGLE_CLOUD_PROJECT || '',
      databaseId: '(default)',
    };
  }
}

export type AppUserRole = 'student' | 'staff' | 'staff_unverified' | 'admin' | 'waste_collector';

export async function fetchCallerFirestoreRole(
  req: AuthenticatedRequest
): Promise<AppUserRole> {
  const user = req.firebaseUser;
  if (!user) return 'student';

  if (user.email && BOOTSTRAP_ADMIN_EMAILS.has(user.email.toLowerCase())) {
    return 'admin';
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return 'student';
  }

  const { projectId, databaseId } = getFirebaseConfig();
  if (!projectId) return 'student';

  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/users/${encodeURIComponent(user.uid)}`;
  try {
    const response = await fetch(url, {
      headers: { Authorization: authHeader },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return 'student';
    const doc = (await response.json()) as {
      fields?: {
        role?: { stringValue?: string };
        staff_verified?: { booleanValue?: boolean };
      };
    };
    const role = doc.fields?.role?.stringValue;
    if (role === 'admin' || role === 'waste_collector') {
      return role;
    }
    if (role === 'staff') {
      return doc.fields?.staff_verified?.booleanValue === true ? 'staff' : 'staff_unverified';
    }
    return 'student';
  } catch {
    return 'student';
  }
}
