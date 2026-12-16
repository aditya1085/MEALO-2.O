// SQLite persistence, schema migrations, concurrency-safe self-acceptance, analytics, notifications, and CSV export for MEALO Waste Management.

import { randomBytes, randomUUID } from 'node:crypto';
import { db } from '../db/database.ts';

export type WasteCategory = 'solid' | 'liquid' | 'compostable' | 'recyclable';
export type WasteUnit = 'kg' | 'liters';
export type WasteRequestStatus =
  | 'available'
  | 'accepted'
  | 'on_the_way'
  | 'collected'
  | 'completed'
  | 'cancelled';

export type WasteNotificationEvent =
  | 'request_published'
  | 'request_submitted'
  | 'request_accepted'
  | 'request_collected'
  | 'request_completed'
  | 'request_cancelled';

export interface CanteenRow {
  id: string;
  name: string;
  location: string;
  is_active: number;
  created_at: string;
}

export interface StaffCanteenAssignmentRow {
  staff_uid: string;
  staff_name: string;
  staff_email: string;
  canteen_id: string;
  canteen_name: string;
  assigned_by: string;
  updated_at: string;
}

export interface WasteCollectorRow {
  id: string;
  user_id: string;
  name: string;
  email: string;
  phone: string;
  zone: string;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface WasteRecordRow {
  id: string;
  request_code: string;
  canteen_id: string;
  canteen_name: string;
  staff_uid: string;
  staff_name: string;
  staff_email: string;
  published_by_role: 'admin' | 'staff';
  waste_type: WasteCategory;
  quantity: number;
  unit: WasteUnit;
  description: string;
  collection_instructions: string;
  pickup_location: string;
  staff_photo_path: string;
  status: WasteRequestStatus;
  collector_id: string;
  collector_uid: string;
  collector_name: string;
  collector_email: string;
  collector_phone: string;
  collector_zone: string;
  pickup_date: string;
  scheduled_time: string;
  collected_quantity: number | null;
  collector_remarks: string;
  completion_photo_path: string;
  record_date: string;
  assigned_at: string;
  accepted_at: string;
  collected_at: string;
  verified_at: string;
  verified_by: string;
  cancelled_at: string;
  cancelled_by: string;
  created_at: string;
  updated_at: string;
}

export interface WasteNotificationRow {
  id: string;
  recipient_role: 'admin' | 'staff' | 'waste_collector';
  recipient_uid: string;
  recipient_email: string;
  waste_record_id: string;
  event_type: WasteNotificationEvent;
  title: string;
  message: string;
  is_read: number;
  email_sent: number;
  created_at: string;
}

export interface WasteUnitTotals {
  kg: number;
  liters: number;
  count: number;
}

export interface WasteAdminAnalytics {
  todayDate: string;
  statusCounts: {
    total: number;
    available: number;
    unaccepted: number;
    accepted: number;
    onTheWay: number;
    collected: number;
    completed: number;
    cancelled: number;
  };
  cards: {
    generatedToday: WasteUnitTotals;
    pendingCollection: WasteUnitTotals;
    collectedTotal: WasteUnitTotals;
    compostableTotal: WasteUnitTotals;
    liquidTotal: WasteUnitTotals;
    solidTotal: WasteUnitTotals;
    recyclableTotal: WasteUnitTotals;
    activeCollectors: number;
    pendingPickupRequests: number;
  };
  periodTotals: {
    daily: WasteUnitTotals;
    weekly: WasteUnitTotals;
    monthly: WasteUnitTotals;
  };
  byType: Record<WasteCategory, WasteUnitTotals>;
  dailyTrend: Array<{
    date: string;
    kg: number;
    liters: number;
    solidKg: number;
    compostableKg: number;
    recyclableKg: number;
    liquidLiters: number;
    count: number;
  }>;
  monthlyTrend: Array<{
    month: string;
    kg: number;
    liters: number;
    count: number;
  }>;
}

const DEFAULT_CANTEENS: Array<{ id: string; name: string; location: string }> = [
  { id: 'canteen_main', name: 'Main Campus Canteen', location: 'Central Academic Block Ground Floor' },
  { id: 'canteen_eng', name: 'Engineering Block Canteen', location: 'Engineering Wing Courtyard' },
  { id: 'canteen_hostel', name: 'Hostel Mess & Canteen', location: 'South Hostel Complex' },
  { id: 'canteen_foodcourt', name: 'Central Food Court', location: 'Student Activity Plaza' },
];

export function getTodayIsoDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getOffsetIsoDate(daysOffset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function getTableCreateSql(tableName: string): string {
  const row = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(tableName) as { sql?: string } | undefined;
  return row?.sql ?? '';
}

function createWasteRecordsTableSql(tableName: string): string {
  return `
    CREATE TABLE IF NOT EXISTS ${tableName} (
      id TEXT PRIMARY KEY,
      request_code TEXT NOT NULL UNIQUE,
      canteen_id TEXT NOT NULL REFERENCES canteens(id),
      canteen_name TEXT NOT NULL,
      staff_uid TEXT NOT NULL,
      staff_name TEXT NOT NULL,
      staff_email TEXT NOT NULL DEFAULT '',
      published_by_role TEXT NOT NULL DEFAULT 'staff' CHECK (published_by_role IN ('admin', 'staff')),
      waste_type TEXT NOT NULL CHECK (waste_type IN ('solid', 'liquid', 'compostable', 'recyclable')),
      quantity REAL NOT NULL,
      unit TEXT NOT NULL CHECK (unit IN ('kg', 'liters')),
      description TEXT NOT NULL DEFAULT '',
      collection_instructions TEXT NOT NULL DEFAULT '',
      pickup_location TEXT NOT NULL,
      staff_photo_path TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL CHECK (status IN ('available', 'accepted', 'on_the_way', 'collected', 'completed', 'cancelled')),
      collector_id TEXT NOT NULL DEFAULT '',
      collector_uid TEXT NOT NULL DEFAULT '',
      collector_name TEXT NOT NULL DEFAULT '',
      collector_email TEXT NOT NULL DEFAULT '',
      collector_phone TEXT NOT NULL DEFAULT '',
      collector_zone TEXT NOT NULL DEFAULT '',
      pickup_date TEXT NOT NULL DEFAULT '',
      scheduled_time TEXT NOT NULL DEFAULT '',
      collected_quantity REAL,
      collector_remarks TEXT NOT NULL DEFAULT '',
      completion_photo_path TEXT NOT NULL DEFAULT '',
      record_date TEXT NOT NULL,
      assigned_at TEXT NOT NULL DEFAULT '',
      accepted_at TEXT NOT NULL DEFAULT '',
      collected_at TEXT NOT NULL DEFAULT '',
      verified_at TEXT NOT NULL DEFAULT '',
      verified_by TEXT NOT NULL DEFAULT '',
      cancelled_at TEXT NOT NULL DEFAULT '',
      cancelled_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `;
}

function createWasteNotificationsTableSql(tableName: string): string {
  return `
    CREATE TABLE IF NOT EXISTS ${tableName} (
      id TEXT PRIMARY KEY,
      recipient_role TEXT NOT NULL CHECK (recipient_role IN ('admin', 'staff', 'waste_collector')),
      recipient_uid TEXT NOT NULL DEFAULT '',
      recipient_email TEXT NOT NULL DEFAULT '',
      waste_record_id TEXT NOT NULL DEFAULT '',
      event_type TEXT NOT NULL CHECK (event_type IN ('request_published', 'request_submitted', 'request_accepted', 'request_collected', 'request_completed', 'request_cancelled')),
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      email_sent INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
  `;
}

function migrateWasteTablesIfNeeded(): void {
  const recordsSql = getTableCreateSql('waste_collection_records');
  if (
    recordsSql &&
    (!recordsSql.includes("'available'") ||
      !recordsSql.includes('collection_instructions') ||
      !recordsSql.includes('collector_phone'))
  ) {
    const columns = db
      .prepare(`PRAGMA table_info(waste_collection_records)`)
      .all() as Array<{ name: string }>;
    const colSet = new Set(columns.map((c) => c.name));

    const selectPublishedByRole = colSet.has('published_by_role')
      ? `published_by_role`
      : `CASE WHEN staff_name LIKE '%(Admin)%' THEN 'admin' ELSE 'staff' END`;
    const selectInstructions = colSet.has('collection_instructions')
      ? `collection_instructions`
      : `''`;
    const selectCollectorPhone = colSet.has('collector_phone') ? `collector_phone` : `''`;
    const selectCollectorZone = colSet.has('collector_zone') ? `collector_zone` : `''`;
    const selectCancelledAt = colSet.has('cancelled_at') ? `cancelled_at` : `''`;
    const selectCancelledBy = colSet.has('cancelled_by') ? `cancelled_by` : `''`;

    db.pragma('foreign_keys = OFF');
    try {
      const migrateTx = db.transaction(() => {
        db.exec(`DROP TABLE IF EXISTS waste_collection_records_v2;`);
        db.exec(createWasteRecordsTableSql('waste_collection_records_v2'));
        db.exec(`
          INSERT INTO waste_collection_records_v2 (
            id, request_code, canteen_id, canteen_name, staff_uid, staff_name, staff_email,
            published_by_role, waste_type, quantity, unit, description, collection_instructions,
            pickup_location, staff_photo_path, status, collector_id, collector_uid, collector_name,
            collector_email, collector_phone, collector_zone, pickup_date, scheduled_time,
            collected_quantity, collector_remarks, completion_photo_path, record_date,
            assigned_at, accepted_at, collected_at, verified_at, verified_by,
            cancelled_at, cancelled_by, created_at, updated_at
          )
          SELECT
            r.id, r.request_code, r.canteen_id, r.canteen_name, r.staff_uid, r.staff_name, r.staff_email,
            ${selectPublishedByRole},
            r.waste_type, r.quantity, r.unit, r.description, ${selectInstructions},
            r.pickup_location, r.staff_photo_path,
            CASE r.status
              WHEN 'pending' THEN 'available'
              WHEN 'assigned' THEN 'accepted'
              WHEN 'verified' THEN 'completed'
              ELSE r.status
            END,
            r.collector_id, r.collector_uid, r.collector_name, r.collector_email,
            COALESCE(NULLIF(${selectCollectorPhone}, ''), wc.phone, ''),
            COALESCE(NULLIF(${selectCollectorZone}, ''), wc.zone, ''),
            r.pickup_date, r.scheduled_time, r.collected_quantity, r.collector_remarks,
            r.completion_photo_path, r.record_date, r.assigned_at,
            CASE WHEN r.accepted_at != '' THEN r.accepted_at ELSE r.assigned_at END,
            r.collected_at, r.verified_at, r.verified_by,
            ${selectCancelledAt}, ${selectCancelledBy},
            r.created_at, r.updated_at
          FROM waste_collection_records r
          LEFT JOIN waste_collectors wc ON wc.user_id = r.collector_uid;
        `);
        db.exec(`DROP TABLE waste_collection_records;`);
        db.exec(`ALTER TABLE waste_collection_records_v2 RENAME TO waste_collection_records;`);
      });
      migrateTx();
    } finally {
      db.pragma('foreign_keys = ON');
    }
  }

  const notifSql = getTableCreateSql('waste_notifications');
  if (notifSql && !notifSql.includes("'request_published'")) {
    const migrateNotifTx = db.transaction(() => {
      db.exec(`DROP TABLE IF EXISTS waste_notifications_v2;`);
      db.exec(createWasteNotificationsTableSql('waste_notifications_v2'));
      db.exec(`
        INSERT INTO waste_notifications_v2 (
          id, recipient_role, recipient_uid, recipient_email, waste_record_id,
          event_type, title, message, is_read, email_sent, created_at
        )
        SELECT
          id, recipient_role, recipient_uid, recipient_email, waste_record_id,
          CASE event_type
            WHEN 'task_assigned' THEN 'request_accepted'
            WHEN 'pickup_completed' THEN 'request_collected'
            WHEN 'pickup_verified' THEN 'request_completed'
            ELSE event_type
          END,
          title, message, is_read, email_sent, created_at
        FROM waste_notifications;
      `);
      db.exec(`DROP TABLE waste_notifications;`);
      db.exec(`ALTER TABLE waste_notifications_v2 RENAME TO waste_notifications;`);
    });
    migrateNotifTx();
  }
}

export function ensureWasteAndEmailTables(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS canteens (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      location TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS staff_canteen_assignments (
      staff_uid TEXT PRIMARY KEY,
      staff_name TEXT NOT NULL DEFAULT '',
      staff_email TEXT NOT NULL DEFAULT '',
      canteen_id TEXT NOT NULL REFERENCES canteens(id),
      canteen_name TEXT NOT NULL,
      assigned_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_staff_canteen_id ON staff_canteen_assignments (canteen_id);

    CREATE TABLE IF NOT EXISTS waste_collectors (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      zone TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_waste_collectors_active ON waste_collectors (is_active, name);
  `);

  db.exec(createWasteRecordsTableSql('waste_collection_records'));
  db.exec(createWasteNotificationsTableSql('waste_notifications'));

  migrateWasteTablesIfNeeded();

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_waste_collection_records_canteen ON waste_collection_records (canteen_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_waste_collection_records_collector ON waste_collection_records (collector_uid, status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_waste_collection_records_status_date ON waste_collection_records (status, record_date DESC);
    CREATE INDEX IF NOT EXISTS idx_waste_collection_records_type_date ON waste_collection_records (waste_type, record_date DESC);
    CREATE INDEX IF NOT EXISTS idx_waste_notif_recipient ON waste_notifications (recipient_role, recipient_uid, is_read, created_at DESC);

    CREATE TABLE IF NOT EXISTS order_email_dispatches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_number TEXT NOT NULL,
      event TEXT NOT NULL,
      recipient_email TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'smtp',
      sent_at TEXT NOT NULL,
      UNIQUE(order_number, event)
    );
    CREATE INDEX IF NOT EXISTS idx_order_email_order_event ON order_email_dispatches (order_number, event);

    CREATE TABLE IF NOT EXISTS workspace_settings (
      id TEXT PRIMARY KEY,
      spreadsheet_id TEXT NOT NULL DEFAULT '',
      spreadsheet_title TEXT NOT NULL DEFAULT '',
      spreadsheet_url TEXT NOT NULL DEFAULT '',
      sheets_auto_sync INTEGER NOT NULL DEFAULT 0,
      gmail_auto_order_email INTEGER NOT NULL DEFAULT 0,
      gmail_auto_enabled_at TEXT NOT NULL DEFAULT '',
      last_sheets_sync_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
  `);

  const emailCols = (
    db.prepare(`PRAGMA table_info(order_email_dispatches)`).all() as Array<{ name: string }>
  ).map((c) => c.name);
  if (!emailCols.includes('channel')) {
    db.exec(`ALTER TABLE order_email_dispatches ADD COLUMN channel TEXT NOT NULL DEFAULT 'smtp'`);
  }

  const existingWorkspace = db
    .prepare(`SELECT id FROM workspace_settings WHERE id = 'default'`)
    .get();
  if (!existingWorkspace) {
    db.prepare(
      `INSERT INTO workspace_settings (
        id, spreadsheet_id, spreadsheet_title, spreadsheet_url,
        sheets_auto_sync, gmail_auto_order_email, gmail_auto_enabled_at,
        last_sheets_sync_at, updated_at
      ) VALUES ('default', '', '', '', 0, 0, '', '', ?)`
    ).run(new Date().toISOString());
  }

  const canteenCount = db.prepare(`SELECT COUNT(*) AS cnt FROM canteens`).get() as { cnt: number };
  if (canteenCount.cnt === 0) {
    const nowIso = new Date().toISOString();
    const insert = db.prepare(
      `INSERT OR IGNORE INTO canteens (id, name, location, is_active, created_at) VALUES (?, ?, ?, 1, ?)`
    );
    for (const item of DEFAULT_CANTEENS) {
      insert.run(item.id, item.name, item.location, nowIso);
    }
  }
}

ensureWasteAndEmailTables();

// --- Atomic Order Email Deduplication ---

export interface OrderEmailDispatchRow {
  order_number: string;
  event: string;
  recipient_email: string;
  channel: string;
  sent_at: string;
}

export function claimOrderEmailDispatch(
  orderNumber: string,
  event: string,
  recipientEmail: string,
  channel: 'smtp' | 'gmail' = 'smtp'
): boolean {
  const cleanOrder = orderNumber.trim().toUpperCase();
  const cleanEvent = event.trim().toLowerCase();
  const cleanEmail = recipientEmail.trim().toLowerCase();
  if (!cleanOrder || !cleanEvent || !cleanEmail) return false;

  const result = db
    .prepare(
      `INSERT OR IGNORE INTO order_email_dispatches (order_number, event, recipient_email, channel, sent_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(cleanOrder, cleanEvent, cleanEmail, channel, new Date().toISOString());
  return result.changes === 1;
}

export function releaseOrderEmailDispatch(orderNumber: string, event: string): void {
  const cleanOrder = orderNumber.trim().toUpperCase();
  const cleanEvent = event.trim().toLowerCase();
  if (!cleanOrder || !cleanEvent) return;
  db.prepare(`DELETE FROM order_email_dispatches WHERE order_number = ? AND event = ?`).run(
    cleanOrder,
    cleanEvent
  );
}

export function listOrderEmailDispatches(limitCount = 400): OrderEmailDispatchRow[] {
  return db
    .prepare(
      `SELECT order_number, event, recipient_email, channel, sent_at
       FROM order_email_dispatches
       ORDER BY id DESC
       LIMIT ?`
    )
    .all(limitCount) as OrderEmailDispatchRow[];
}

export interface WorkspaceSettingsRecord {
  spreadsheetId: string;
  spreadsheetTitle: string;
  spreadsheetUrl: string;
  sheetsAutoSync: boolean;
  gmailAutoOrderEmail: boolean;
  gmailAutoEnabledAt: string;
  lastSheetsSyncAt: string;
  updatedAt: string;
}

export function getWorkspaceSettings(): WorkspaceSettingsRecord {
  const row = db
    .prepare(`SELECT * FROM workspace_settings WHERE id = 'default'`)
    .get() as
    | {
        spreadsheet_id: string;
        spreadsheet_title: string;
        spreadsheet_url: string;
        sheets_auto_sync: number;
        gmail_auto_order_email: number;
        gmail_auto_enabled_at: string;
        last_sheets_sync_at: string;
        updated_at: string;
      }
    | undefined;

  if (!row) {
    ensureWasteAndEmailTables();
    return getWorkspaceSettings();
  }

  return {
    spreadsheetId: row.spreadsheet_id || '',
    spreadsheetTitle: row.spreadsheet_title || '',
    spreadsheetUrl: row.spreadsheet_url || '',
    sheetsAutoSync: row.sheets_auto_sync === 1,
    gmailAutoOrderEmail: row.gmail_auto_order_email === 1,
    gmailAutoEnabledAt: row.gmail_auto_enabled_at || '',
    lastSheetsSyncAt: row.last_sheets_sync_at || '',
    updatedAt: row.updated_at || '',
  };
}

export function saveWorkspaceSettings(updates: {
  spreadsheetId?: string;
  spreadsheetTitle?: string;
  spreadsheetUrl?: string;
  sheetsAutoSync?: boolean;
  gmailAutoOrderEmail?: boolean;
  lastSheetsSyncAt?: string;
}): WorkspaceSettingsRecord {
  const current = getWorkspaceSettings();
  const nowIso = new Date().toISOString();

  const nextSpreadsheetId =
    updates.spreadsheetId !== undefined ? updates.spreadsheetId : current.spreadsheetId;
  const nextSpreadsheetTitle =
    updates.spreadsheetTitle !== undefined ? updates.spreadsheetTitle : current.spreadsheetTitle;
  const nextSpreadsheetUrl =
    updates.spreadsheetUrl !== undefined ? updates.spreadsheetUrl : current.spreadsheetUrl;
  const nextSheetsAutoSync =
    updates.sheetsAutoSync !== undefined ? updates.sheetsAutoSync : current.sheetsAutoSync;
  const nextGmailAuto =
    updates.gmailAutoOrderEmail !== undefined
      ? updates.gmailAutoOrderEmail
      : current.gmailAutoOrderEmail;
  const nextGmailEnabledAt =
    updates.gmailAutoOrderEmail === true && !current.gmailAutoOrderEmail
      ? nowIso
      : updates.gmailAutoOrderEmail === false
        ? ''
        : current.gmailAutoEnabledAt;
  const nextLastSyncAt =
    updates.lastSheetsSyncAt !== undefined ? updates.lastSheetsSyncAt : current.lastSheetsSyncAt;

  db.prepare(
    `UPDATE workspace_settings
     SET spreadsheet_id = ?,
         spreadsheet_title = ?,
         spreadsheet_url = ?,
         sheets_auto_sync = ?,
         gmail_auto_order_email = ?,
         gmail_auto_enabled_at = ?,
         last_sheets_sync_at = ?,
         updated_at = ?
     WHERE id = 'default'`
  ).run(
    nextSpreadsheetId,
    nextSpreadsheetTitle,
    nextSpreadsheetUrl,
    nextSheetsAutoSync ? 1 : 0,
    nextGmailAuto ? 1 : 0,
    nextGmailEnabledAt,
    nextLastSyncAt,
    nowIso
  );

  return getWorkspaceSettings();
}

// --- Canteen Master & Staff Scoping ---

export function listCanteens(includeInactive = false): CanteenRow[] {
  if (includeInactive) {
    return db.prepare(`SELECT * FROM canteens ORDER BY name ASC`).all() as CanteenRow[];
  }
  return db
    .prepare(`SELECT * FROM canteens WHERE is_active = 1 ORDER BY name ASC`)
    .all() as CanteenRow[];
}

export function getCanteenById(id: string): CanteenRow | undefined {
  return db.prepare(`SELECT * FROM canteens WHERE id = ?`).get(id) as CanteenRow | undefined;
}

export function createCanteen(name: string, location: string): CanteenRow {
  const id = `canteen_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO canteens (id, name, location, is_active, created_at) VALUES (?, ?, ?, 1, ?)`
  ).run(id, name, location, nowIso);
  return { id, name, location, is_active: 1, created_at: nowIso };
}

export function getStaffCanteenAssignment(staffUid: string): StaffCanteenAssignmentRow | undefined {
  return db
    .prepare(`SELECT * FROM staff_canteen_assignments WHERE staff_uid = ?`)
    .get(staffUid) as StaffCanteenAssignmentRow | undefined;
}

export function listStaffByCanteen(canteenId: string): StaffCanteenAssignmentRow[] {
  return db
    .prepare(`SELECT * FROM staff_canteen_assignments WHERE canteen_id = ?`)
    .all(canteenId) as StaffCanteenAssignmentRow[];
}

export function setStaffCanteenAssignment(params: {
  staffUid: string;
  staffName: string;
  staffEmail: string;
  canteen: CanteenRow;
  assignedBy: string;
}): StaffCanteenAssignmentRow {
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO staff_canteen_assignments (
      staff_uid, staff_name, staff_email, canteen_id, canteen_name, assigned_by, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(staff_uid) DO UPDATE SET
      staff_name = excluded.staff_name,
      staff_email = excluded.staff_email,
      canteen_id = excluded.canteen_id,
      canteen_name = excluded.canteen_name,
      assigned_by = excluded.assigned_by,
      updated_at = excluded.updated_at`
  ).run(
    params.staffUid,
    params.staffName,
    params.staffEmail,
    params.canteen.id,
    params.canteen.name,
    params.assignedBy,
    nowIso
  );

  return {
    staff_uid: params.staffUid,
    staff_name: params.staffName,
    staff_email: params.staffEmail,
    canteen_id: params.canteen.id,
    canteen_name: params.canteen.name,
    assigned_by: params.assignedBy,
    updated_at: nowIso,
  };
}

// --- Waste Collectors ---

export function listWasteCollectors(activeOnly = false): WasteCollectorRow[] {
  if (activeOnly) {
    return db
      .prepare(`SELECT * FROM waste_collectors WHERE is_active = 1 ORDER BY name ASC`)
      .all() as WasteCollectorRow[];
  }
  return db
    .prepare(`SELECT * FROM waste_collectors ORDER BY is_active DESC, name ASC`)
    .all() as WasteCollectorRow[];
}

export function getWasteCollectorById(id: string): WasteCollectorRow | undefined {
  return db
    .prepare(`SELECT * FROM waste_collectors WHERE id = ?`)
    .get(id) as WasteCollectorRow | undefined;
}

export function getWasteCollectorByUid(uid: string): WasteCollectorRow | undefined {
  return db
    .prepare(`SELECT * FROM waste_collectors WHERE user_id = ?`)
    .get(uid) as WasteCollectorRow | undefined;
}

export function upsertWasteCollector(params: {
  userId: string;
  name: string;
  email: string;
  phone: string;
  zone: string;
  isActive?: boolean;
}): WasteCollectorRow {
  const existing = getWasteCollectorByUid(params.userId);
  const nowIso = new Date().toISOString();
  const isActiveInt = params.isActive === false ? 0 : 1;

  if (existing) {
    db.prepare(
      `UPDATE waste_collectors
       SET name = ?, email = ?, phone = ?, zone = ?, is_active = ?, updated_at = ?
       WHERE id = ?`
    ).run(params.name, params.email, params.phone, params.zone, isActiveInt, nowIso, existing.id);
    return {
      ...existing,
      name: params.name,
      email: params.email,
      phone: params.phone,
      zone: params.zone,
      is_active: isActiveInt,
      updated_at: nowIso,
    };
  }

  const id = `wc_${randomUUID().replace(/-/g, '').slice(0, 14)}`;
  db.prepare(
    `INSERT INTO waste_collectors (
      id, user_id, name, email, phone, zone, is_active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, params.userId, params.name, params.email, params.phone, params.zone, isActiveInt, nowIso, nowIso);

  return {
    id,
    user_id: params.userId,
    name: params.name,
    email: params.email,
    phone: params.phone,
    zone: params.zone,
    is_active: isActiveInt,
    created_at: nowIso,
    updated_at: nowIso,
  };
}

export function updateWasteCollectorById(
  id: string,
  updates: { name?: string; phone?: string; zone?: string; is_active?: boolean }
): WasteCollectorRow | undefined {
  const existing = getWasteCollectorById(id);
  if (!existing) return undefined;
  const nowIso = new Date().toISOString();
  const nextName = updates.name !== undefined ? updates.name : existing.name;
  const nextPhone = updates.phone !== undefined ? updates.phone : existing.phone;
  const nextZone = updates.zone !== undefined ? updates.zone : existing.zone;
  const nextActive = updates.is_active !== undefined ? (updates.is_active ? 1 : 0) : existing.is_active;

  db.prepare(
    `UPDATE waste_collectors
     SET name = ?, phone = ?, zone = ?, is_active = ?, updated_at = ?
     WHERE id = ?`
  ).run(nextName, nextPhone, nextZone, nextActive, nowIso, id);

  return {
    ...existing,
    name: nextName,
    phone: nextPhone,
    zone: nextZone,
    is_active: nextActive,
    updated_at: nowIso,
  };
}

// --- Waste Collection Requests (Open Marketplace Self-Acceptance Workflow) ---

function generateRequestCode(): string {
  const ts = String(Date.now()).slice(-4);
  const rand = randomBytes(2).toString('hex').toUpperCase();
  return `WR-${ts}${rand}`;
}

export function createWasteCollectionRequest(params: {
  canteen: CanteenRow;
  staffUid: string;
  staffName: string;
  staffEmail: string;
  publishedByRole: 'admin' | 'staff';
  wasteType: WasteCategory;
  quantity: number;
  unit: WasteUnit;
  description: string;
  collectionInstructions?: string;
  pickupLocation: string;
  pickupDate?: string;
  scheduledTime?: string;
  staffPhotoPath: string;
}): WasteRecordRow {
  const id = `waste_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const requestCode = generateRequestCode();
  const nowIso = new Date().toISOString();
  const recordDate = getTodayIsoDate();

  const row: WasteRecordRow = {
    id,
    request_code: requestCode,
    canteen_id: params.canteen.id,
    canteen_name: params.canteen.name,
    staff_uid: params.staffUid,
    staff_name: params.staffName,
    staff_email: params.staffEmail,
    published_by_role: params.publishedByRole,
    waste_type: params.wasteType,
    quantity: round2(params.quantity),
    unit: params.unit,
    description: params.description,
    collection_instructions: (params.collectionInstructions || '').trim().slice(0, 500),
    pickup_location: params.pickupLocation,
    staff_photo_path: params.staffPhotoPath,
    status: 'available',
    collector_id: '',
    collector_uid: '',
    collector_name: '',
    collector_email: '',
    collector_phone: '',
    collector_zone: '',
    pickup_date: params.pickupDate || recordDate,
    scheduled_time: params.scheduledTime || '',
    collected_quantity: null,
    collector_remarks: '',
    completion_photo_path: '',
    record_date: recordDate,
    assigned_at: '',
    accepted_at: '',
    collected_at: '',
    verified_at: '',
    verified_by: '',
    cancelled_at: '',
    cancelled_by: '',
    created_at: nowIso,
    updated_at: nowIso,
  };

  const insertStmt = db.prepare(
    `INSERT INTO waste_collection_records (
      id, request_code, canteen_id, canteen_name, staff_uid, staff_name, staff_email,
      published_by_role, waste_type, quantity, unit, description, collection_instructions,
      pickup_location, staff_photo_path, status, collector_id, collector_uid, collector_name,
      collector_email, collector_phone, collector_zone, pickup_date, scheduled_time,
      collected_quantity, collector_remarks, completion_photo_path, record_date,
      assigned_at, accepted_at, collected_at, verified_at, verified_by,
      cancelled_at, cancelled_by, created_at, updated_at
    ) VALUES (
      @id, @request_code, @canteen_id, @canteen_name, @staff_uid, @staff_name, @staff_email,
      @published_by_role, @waste_type, @quantity, @unit, @description, @collection_instructions,
      @pickup_location, @staff_photo_path, @status, @collector_id, @collector_uid, @collector_name,
      @collector_email, @collector_phone, @collector_zone, @pickup_date, @scheduled_time,
      @collected_quantity, @collector_remarks, @completion_photo_path, @record_date,
      @assigned_at, @accepted_at, @collected_at, @verified_at, @verified_by,
      @cancelled_at, @cancelled_by, @created_at, @updated_at
    )`
  );

  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      insertStmt.run(row);
      return row;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('UNIQUE') && msg.includes('request_code') && attempt < 4) {
        row.request_code = generateRequestCode();
        continue;
      }
      throw err;
    }
  }

  return row;
}

export function getWasteRecordById(id: string): WasteRecordRow | undefined {
  return db.prepare(`SELECT * FROM waste_collection_records WHERE id = ?`).get(id) as
    | WasteRecordRow
    | undefined;
}

export function updateAvailableWasteRequest(
  recordId: string,
  updates: {
    canteen: CanteenRow;
    wasteType: WasteCategory;
    quantity: number;
    unit: WasteUnit;
    pickupLocation: string;
    pickupDate: string;
    scheduledTime: string;
    description: string;
    collectionInstructions: string;
    staffPhotoPath: string;
  }
): { ok: true; record: WasteRecordRow } | { ok: false; reason: 'not_found' | 'not_available' } {
  const tx = db.transaction(() => {
    const existing = getWasteRecordById(recordId);
    if (!existing) {
      return { ok: false as const, reason: 'not_found' as const };
    }
    if (existing.status !== 'available' || existing.collector_uid !== '') {
      return { ok: false as const, reason: 'not_available' as const };
    }
    const nowIso = new Date().toISOString();
    const res = db
      .prepare(
        `UPDATE waste_collection_records
         SET canteen_id = ?,
             canteen_name = ?,
             waste_type = ?,
             quantity = ?,
             unit = ?,
             pickup_location = ?,
             pickup_date = ?,
             scheduled_time = ?,
             description = ?,
             collection_instructions = ?,
             staff_photo_path = ?,
             updated_at = ?
         WHERE id = ?
           AND status = 'available'
           AND collector_uid = ''`
      )
      .run(
        updates.canteen.id,
        updates.canteen.name,
        updates.wasteType,
        round2(updates.quantity),
        updates.unit,
        updates.pickupLocation,
        updates.pickupDate,
        updates.scheduledTime,
        updates.description,
        updates.collectionInstructions,
        updates.staffPhotoPath,
        nowIso,
        recordId
      );
    if (res.changes !== 1) {
      return { ok: false as const, reason: 'not_available' as const };
    }
    const updated = getWasteRecordById(recordId)!;
    return { ok: true as const, record: updated };
  });

  return tx.immediate();
}

export function cancelAvailableWasteRequest(
  recordId: string,
  cancelledBy: string
): { ok: true; record: WasteRecordRow } | { ok: false; reason: 'not_found' | 'not_available' } {
  const tx = db.transaction(() => {
    const existing = getWasteRecordById(recordId);
    if (!existing) {
      return { ok: false as const, reason: 'not_found' as const };
    }
    if (existing.status !== 'available' || existing.collector_uid !== '') {
      return { ok: false as const, reason: 'not_available' as const };
    }
    const nowIso = new Date().toISOString();
    const res = db
      .prepare(
        `UPDATE waste_collection_records
         SET status = 'cancelled',
             cancelled_at = ?,
             cancelled_by = ?,
             updated_at = ?
         WHERE id = ?
           AND status = 'available'
           AND collector_uid = ''`
      )
      .run(nowIso, cancelledBy, nowIso, recordId);

    if (res.changes !== 1) {
      return { ok: false as const, reason: 'not_available' as const };
    }
    return { ok: true as const, record: getWasteRecordById(recordId)! };
  });

  return tx.immediate();
}

// Concurrency-safe atomic claim: only ONE collector can ever accept an Available request.
export function claimAvailableWasteRequest(
  recordId: string,
  collector: WasteCollectorRow
):
  | { ok: true; record: WasteRecordRow }
  | { ok: false; reason: 'not_found' | 'already_accepted' | 'not_available' } {
  const tx = db.transaction(() => {
    const nowIso = new Date().toISOString();
    const res = db
      .prepare(
        `UPDATE waste_collection_records
         SET status = 'accepted',
             collector_id = ?,
             collector_uid = ?,
             collector_name = ?,
             collector_email = ?,
             collector_phone = ?,
             collector_zone = ?,
             assigned_at = ?,
             accepted_at = ?,
             updated_at = ?
         WHERE id = ?
           AND status = 'available'
           AND collector_uid = ''`
      )
      .run(
        collector.id,
        collector.user_id,
        collector.name,
        collector.email,
        collector.phone,
        collector.zone,
        nowIso,
        nowIso,
        nowIso,
        recordId
      );

    if (res.changes === 1) {
      return { ok: true as const, record: getWasteRecordById(recordId)! };
    }

    const existing = getWasteRecordById(recordId);
    if (!existing) {
      return { ok: false as const, reason: 'not_found' as const };
    }
    if (existing.collector_uid !== '' || existing.status === 'accepted' || existing.status === 'on_the_way' || existing.status === 'collected' || existing.status === 'completed') {
      return { ok: false as const, reason: 'already_accepted' as const };
    }
    return { ok: false as const, reason: 'not_available' as const };
  });

  return tx.immediate();
}

export function listStaffWasteRecords(canteenId: string, limitCount = 150): WasteRecordRow[] {
  return db
    .prepare(
      `SELECT * FROM waste_collection_records
       WHERE canteen_id = ?
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(canteenId, limitCount) as WasteRecordRow[];
}

export function listAvailableWasteRequests(limitCount = 150): WasteRecordRow[] {
  return db
    .prepare(
      `SELECT * FROM waste_collection_records
       WHERE status = 'available' AND collector_uid = ''
       ORDER BY pickup_date ASC, scheduled_time ASC, created_at DESC
       LIMIT ?`
    )
    .all(limitCount) as WasteRecordRow[];
}

export function listCollectorAcceptedRequests(collectorUid: string, limitCount = 150): WasteRecordRow[] {
  return db
    .prepare(
      `SELECT * FROM waste_collection_records
       WHERE collector_uid = ? AND status IN ('accepted', 'on_the_way', 'collected')
       ORDER BY
         CASE status
           WHEN 'accepted' THEN 1
           WHEN 'on_the_way' THEN 2
           WHEN 'collected' THEN 3
           ELSE 4
         END ASC,
         pickup_date ASC,
         created_at DESC
       LIMIT ?`
    )
    .all(collectorUid, limitCount) as WasteRecordRow[];
}

export function listCollectorCompletedRequests(collectorUid: string, limitCount = 150): WasteRecordRow[] {
  return db
    .prepare(
      `SELECT * FROM waste_collection_records
       WHERE collector_uid = ? AND status = 'completed'
       ORDER BY verified_at DESC, collected_at DESC, created_at DESC
       LIMIT ?`
    )
    .all(collectorUid, limitCount) as WasteRecordRow[];
}

export interface WasteFilterParams {
  canteenId?: string;
  wasteType?: WasteCategory | '';
  collectorId?: string;
  status?: WasteRequestStatus | '';
  period?: 'daily' | 'weekly' | 'monthly' | 'all';
  date?: string;
  search?: string;
}

export function queryAdminWasteRecords(filters: WasteFilterParams, limitCount = 400): WasteRecordRow[] {
  const whereClauses: string[] = [];
  const params: Array<string | number> = [];

  if (filters.canteenId) {
    whereClauses.push('canteen_id = ?');
    params.push(filters.canteenId);
  }
  if (filters.wasteType) {
    whereClauses.push('waste_type = ?');
    params.push(filters.wasteType);
  }
  if (filters.collectorId) {
    whereClauses.push('collector_id = ?');
    params.push(filters.collectorId);
  }
  if (filters.status) {
    whereClauses.push('status = ?');
    params.push(filters.status);
  }
  if (filters.date && /^\d{4}-\d{2}-\d{2}$/.test(filters.date)) {
    whereClauses.push('record_date = ?');
    params.push(filters.date);
  } else if (filters.period && filters.period !== 'all') {
    const today = getTodayIsoDate();
    if (filters.period === 'daily') {
      whereClauses.push('record_date = ?');
      params.push(today);
    } else if (filters.period === 'weekly') {
      whereClauses.push('record_date >= ?');
      params.push(getOffsetIsoDate(-6));
    } else if (filters.period === 'monthly') {
      whereClauses.push('record_date >= ?');
      params.push(getOffsetIsoDate(-29));
    }
  }
  if (filters.search && filters.search.trim().length > 0) {
    const pattern = `%${filters.search.trim().toLowerCase()}%`;
    whereClauses.push(
      `(LOWER(request_code) LIKE ? OR LOWER(canteen_name) LIKE ? OR LOWER(pickup_location) LIKE ? OR LOWER(collector_name) LIKE ? OR LOWER(staff_name) LIKE ? OR LOWER(description) LIKE ? OR LOWER(collection_instructions) LIKE ?)`
    );
    params.push(pattern, pattern, pattern, pattern, pattern, pattern, pattern);
  }

  const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
  const sql = `SELECT * FROM waste_collection_records ${whereSql} ORDER BY created_at DESC LIMIT ?`;
  params.push(limitCount);
  return db.prepare(sql).all(...params) as WasteRecordRow[];
}

export function updateCollectorTaskStatus(params: {
  recordId: string;
  collectorUid: string;
  status: 'accepted' | 'on_the_way' | 'collected';
  collectedQuantity?: number | null;
  remarks?: string;
  completionPhotoPath?: string;
}): WasteRecordRow | undefined {
  const existing = getWasteRecordById(params.recordId);
  if (!existing || existing.collector_uid !== params.collectorUid) return undefined;
  if (existing.status === 'completed' || existing.status === 'cancelled' || existing.status === 'available') {
    return undefined;
  }

  const nowIso = new Date().toISOString();
  const nextAccepted = existing.accepted_at || nowIso;
  const nextCollectedAt = params.status === 'collected' ? nowIso : existing.collected_at;
  const nextCollectedQty =
    params.collectedQuantity !== undefined && params.collectedQuantity !== null
      ? round2(params.collectedQuantity)
      : existing.collected_quantity;
  const nextRemarks = params.remarks !== undefined ? params.remarks : existing.collector_remarks;
  const nextPhoto =
    params.completionPhotoPath !== undefined && params.completionPhotoPath.length > 0
      ? params.completionPhotoPath
      : existing.completion_photo_path;

  const res = db
    .prepare(
      `UPDATE waste_collection_records
       SET status = ?,
           accepted_at = ?,
           collected_at = ?,
           collected_quantity = ?,
           collector_remarks = ?,
           completion_photo_path = ?,
           updated_at = ?
       WHERE id = ?
         AND collector_uid = ?
         AND status IN ('accepted', 'on_the_way', 'collected')`
    )
    .run(
      params.status,
      nextAccepted,
      nextCollectedAt,
      nextCollectedQty,
      nextRemarks,
      nextPhoto,
      nowIso,
      params.recordId,
      params.collectorUid
    );

  if (res.changes !== 1) return undefined;
  return getWasteRecordById(params.recordId);
}

export function completeCollectedWasteRecord(
  recordId: string,
  verifiedBy: string
): WasteRecordRow | undefined {
  const nowIso = new Date().toISOString();
  const res = db
    .prepare(
      `UPDATE waste_collection_records
       SET status = 'completed',
           verified_at = ?,
           verified_by = ?,
           updated_at = ?
       WHERE id = ? AND status = 'collected'`
    )
    .run(nowIso, verifiedBy, nowIso, recordId);

  if (res.changes !== 1) return undefined;
  return getWasteRecordById(recordId);
}

// --- Analytics & Admin Monitoring ---

function emptyTotals(): WasteUnitTotals {
  return { kg: 0, liters: 0, count: 0 };
}

function addToTotals(target: WasteUnitTotals, quantity: number, unit: WasteUnit): void {
  if (unit === 'liters') {
    target.liters = round2(target.liters + quantity);
  } else {
    target.kg = round2(target.kg + quantity);
  }
  target.count += 1;
}

export function computeAdminWasteAnalytics(): WasteAdminAnalytics {
  const today = getTodayIsoDate();
  const weekStart = getOffsetIsoDate(-6);
  const monthStart = getOffsetIsoDate(-29);

  const allRecords = db
    .prepare(`SELECT * FROM waste_collection_records ORDER BY record_date DESC`)
    .all() as WasteRecordRow[];

  const activeCollectorsRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM waste_collectors WHERE is_active = 1`)
    .get() as { cnt: number };

  const statusCounts = {
    total: allRecords.length,
    available: 0,
    unaccepted: 0,
    accepted: 0,
    onTheWay: 0,
    collected: 0,
    completed: 0,
    cancelled: 0,
  };

  const generatedToday = emptyTotals();
  const pendingCollection = emptyTotals();
  const collectedTotal = emptyTotals();
  const daily = emptyTotals();
  const weekly = emptyTotals();
  const monthly = emptyTotals();

  const byType: Record<WasteCategory, WasteUnitTotals> = {
    solid: emptyTotals(),
    liquid: emptyTotals(),
    compostable: emptyTotals(),
    recyclable: emptyTotals(),
  };

  // Build 14-day daily trend map
  const dailyMap = new Map<
    string,
    {
      date: string;
      kg: number;
      liters: number;
      solidKg: number;
      compostableKg: number;
      recyclableKg: number;
      liquidLiters: number;
      count: number;
    }
  >();
  for (let i = 13; i >= 0; i -= 1) {
    const d = getOffsetIsoDate(-i);
    dailyMap.set(d, {
      date: d,
      kg: 0,
      liters: 0,
      solidKg: 0,
      compostableKg: 0,
      recyclableKg: 0,
      liquidLiters: 0,
      count: 0,
    });
  }

  // Build 6-month monthly trend map
  const monthlyMap = new Map<string, { month: string; kg: number; liters: number; count: number }>();
  const now = new Date();
  for (let i = 5; i >= 0; i -= 1) {
    const mDate = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${mDate.getFullYear()}-${String(mDate.getMonth() + 1).padStart(2, '0')}`;
    monthlyMap.set(key, { month: key, kg: 0, liters: 0, count: 0 });
  }

  for (const rec of allRecords) {
    if (rec.status === 'available') {
      statusCounts.available += 1;
      if (!rec.collector_uid) {
        statusCounts.unaccepted += 1;
      }
    } else if (rec.status === 'accepted') {
      statusCounts.accepted += 1;
    } else if (rec.status === 'on_the_way') {
      statusCounts.onTheWay += 1;
    } else if (rec.status === 'collected') {
      statusCounts.collected += 1;
    } else if (rec.status === 'completed') {
      statusCounts.completed += 1;
    } else if (rec.status === 'cancelled') {
      statusCounts.cancelled += 1;
      continue; // Exclude cancelled requests from volume analytics
    }

    const qty = Number(rec.quantity) || 0;
    const effectiveCollectedQty =
      rec.collected_quantity !== null && Number.isFinite(rec.collected_quantity)
        ? Number(rec.collected_quantity)
        : qty;

    if (rec.waste_type in byType) {
      addToTotals(byType[rec.waste_type], qty, rec.unit);
    }

    if (rec.record_date === today) {
      addToTotals(generatedToday, qty, rec.unit);
      addToTotals(daily, qty, rec.unit);
    }
    if (rec.record_date >= weekStart) {
      addToTotals(weekly, qty, rec.unit);
    }
    if (rec.record_date >= monthStart) {
      addToTotals(monthly, qty, rec.unit);
    }

    if (rec.status === 'available' || rec.status === 'accepted' || rec.status === 'on_the_way') {
      addToTotals(pendingCollection, qty, rec.unit);
    }
    if (rec.status === 'collected' || rec.status === 'completed') {
      addToTotals(collectedTotal, effectiveCollectedQty, rec.unit);
    }

    const dayBucket = dailyMap.get(rec.record_date);
    if (dayBucket) {
      dayBucket.count += 1;
      if (rec.unit === 'liters') {
        dayBucket.liters = round2(dayBucket.liters + qty);
        if (rec.waste_type === 'liquid') {
          dayBucket.liquidLiters = round2(dayBucket.liquidLiters + qty);
        }
      } else {
        dayBucket.kg = round2(dayBucket.kg + qty);
        if (rec.waste_type === 'solid') dayBucket.solidKg = round2(dayBucket.solidKg + qty);
        if (rec.waste_type === 'compostable') dayBucket.compostableKg = round2(dayBucket.compostableKg + qty);
        if (rec.waste_type === 'recyclable') dayBucket.recyclableKg = round2(dayBucket.recyclableKg + qty);
      }
    }

    const monthKey = rec.record_date.slice(0, 7);
    const monthBucket = monthlyMap.get(monthKey);
    if (monthBucket) {
      monthBucket.count += 1;
      if (rec.unit === 'liters') {
        monthBucket.liters = round2(monthBucket.liters + qty);
      } else {
        monthBucket.kg = round2(monthBucket.kg + qty);
      }
    }
  }

  return {
    todayDate: today,
    statusCounts,
    cards: {
      generatedToday,
      pendingCollection,
      collectedTotal,
      compostableTotal: byType.compostable,
      liquidTotal: byType.liquid,
      solidTotal: byType.solid,
      recyclableTotal: byType.recyclable,
      activeCollectors: Number(activeCollectorsRow?.cnt ?? 0),
      pendingPickupRequests: statusCounts.available,
    },
    periodTotals: {
      daily,
      weekly,
      monthly,
    },
    byType,
    dailyTrend: Array.from(dailyMap.values()),
    monthlyTrend: Array.from(monthlyMap.values()),
  };
}

// --- Notifications ---

export function createWasteNotification(params: {
  recipientRole: 'admin' | 'staff' | 'waste_collector';
  recipientUid?: string;
  recipientEmail?: string;
  wasteRecordId: string;
  eventType: WasteNotificationEvent;
  title: string;
  message: string;
  emailSent: boolean;
}): WasteNotificationRow {
  const id = `wn_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const nowIso = new Date().toISOString();
  const row: WasteNotificationRow = {
    id,
    recipient_role: params.recipientRole,
    recipient_uid: params.recipientUid || '',
    recipient_email: params.recipientEmail || '',
    waste_record_id: params.wasteRecordId,
    event_type: params.eventType,
    title: params.title,
    message: params.message,
    is_read: 0,
    email_sent: params.emailSent ? 1 : 0,
    created_at: nowIso,
  };

  db.prepare(
    `INSERT INTO waste_notifications (
      id, recipient_role, recipient_uid, recipient_email, waste_record_id,
      event_type, title, message, is_read, email_sent, created_at
    ) VALUES (
      @id, @recipient_role, @recipient_uid, @recipient_email, @waste_record_id,
      @event_type, @title, @message, @is_read, @email_sent, @created_at
    )`
  ).run(row);

  return row;
}

export function listWasteNotifications(
  role: 'admin' | 'staff' | 'waste_collector',
  uid: string,
  limitCount = 40
): WasteNotificationRow[] {
  if (role === 'admin') {
    return db
      .prepare(
        `SELECT * FROM waste_notifications
         WHERE recipient_role = 'admin' AND (recipient_uid = '' OR recipient_uid = ?)
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(uid, limitCount) as WasteNotificationRow[];
  }
  return db
    .prepare(
      `SELECT * FROM waste_notifications
       WHERE recipient_role = ? AND recipient_uid = ?
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(role, uid, limitCount) as WasteNotificationRow[];
}

export function markWasteNotificationRead(
  notificationId: string,
  role: 'admin' | 'staff' | 'waste_collector',
  uid: string
): boolean {
  const res =
    role === 'admin'
      ? db
          .prepare(
            `UPDATE waste_notifications
             SET is_read = 1
             WHERE id = ? AND recipient_role = 'admin' AND (recipient_uid = '' OR recipient_uid = ?)`
          )
          .run(notificationId, uid)
      : db
          .prepare(
            `UPDATE waste_notifications
             SET is_read = 1
             WHERE id = ? AND recipient_role = ? AND recipient_uid = ?`
          )
          .run(notificationId, role, uid);
  return res.changes > 0;
}

export function markAllWasteNotificationsRead(
  role: 'admin' | 'staff' | 'waste_collector',
  uid: string
): void {
  if (role === 'admin') {
    db.prepare(
      `UPDATE waste_notifications
       SET is_read = 1
       WHERE recipient_role = 'admin' AND (recipient_uid = '' OR recipient_uid = ?)`
    ).run(uid);
  } else {
    db.prepare(
      `UPDATE waste_notifications
       SET is_read = 1
       WHERE recipient_role = ? AND recipient_uid = ?`
    ).run(role, uid);
  }
}

// --- CSV Export with Formula Injection Escaping ---

function escapeCsvCell(value: string | number | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  const formulaSafe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(formulaSafe)) {
    return `"${formulaSafe.replace(/"/g, '""')}"`;
  }
  return formulaSafe;
}

export function buildWasteRecordsCsv(records: WasteRecordRow[]): string {
  const header = [
    'Request Code',
    'Record Date',
    'Canteen',
    'Pickup Location',
    'Waste Type',
    'Reported Quantity',
    'Unit',
    'Collected Quantity',
    'Status',
    'Published By',
    'Collector Name',
    'Collector Phone',
    'Collector Email',
    'Pickup Date',
    'Pickup Time',
    'Description',
    'Collection Instructions',
    'Collector Remarks',
    'Accepted At',
    'Collected At',
    'Completed By',
    'Completed At',
    'Cancelled At',
    'Created At',
  ];

  const rows = records.map((r) => [
    r.request_code,
    r.record_date,
    r.canteen_name,
    r.pickup_location,
    r.waste_type,
    r.quantity,
    r.unit,
    r.collected_quantity ?? '',
    r.status,
    r.staff_name,
    r.collector_name,
    r.collector_phone,
    r.collector_email,
    r.pickup_date,
    r.scheduled_time,
    r.description,
    r.collection_instructions,
    r.collector_remarks,
    r.accepted_at,
    r.collected_at,
    r.verified_by,
    r.verified_at,
    r.cancelled_at,
    r.created_at,
  ]);

  return `\uFEFF${[header, ...rows].map((line) => line.map(escapeCsvCell).join(',')).join('\r\n')}`;
}
