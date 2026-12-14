// Server-side SQLite menu availability & preparation-time mirror for authoritative checkout validation.

import { db } from '../db/database.ts';

export type ServerMenuItemType = 'ready_to_serve' | 'made_to_order';

export interface ServerMenuAvailabilityRow {
  item_id: string;
  name_en: string;
  name_hi: string;
  item_type: ServerMenuItemType;
  prep_time_minutes: number;
  out_of_stock: number;
  is_active: number;
  updated_at: string;
  updated_by: string;
}

export function ensureMenuAvailabilityTable(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS menu_availability_state (
      item_id TEXT PRIMARY KEY,
      name_en TEXT NOT NULL DEFAULT '',
      name_hi TEXT NOT NULL DEFAULT '',
      item_type TEXT NOT NULL DEFAULT 'ready_to_serve' CHECK (item_type IN ('ready_to_serve', 'made_to_order')),
      prep_time_minutes INTEGER NOT NULL DEFAULT 0,
      out_of_stock INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT ''
    );
  `);
}

ensureMenuAvailabilityTable();

export function clampServerPrepMinutes(itemType: ServerMenuItemType, rawMinutes: unknown): number {
  if (itemType === 'ready_to_serve') return 0;
  const parsed = Math.round(Number(rawMinutes));
  if (!Number.isFinite(parsed) || parsed < 1) return 10;
  return Math.min(180, parsed);
}

export function setServerMenuItemAvailability(params: {
  itemId: string;
  outOfStock: boolean;
  isActive?: boolean;
  nameEn?: string;
  nameHi?: string;
  itemType?: ServerMenuItemType;
  prepTimeMinutes?: number;
  updatedBy: string;
}): ServerMenuAvailabilityRow {
  const existing = db
    .prepare('SELECT * FROM menu_availability_state WHERE item_id = ?')
    .get(params.itemId) as ServerMenuAvailabilityRow | undefined;

  const itemType: ServerMenuItemType =
    params.itemType === 'made_to_order' || params.itemType === 'ready_to_serve'
      ? params.itemType
      : existing?.item_type === 'made_to_order'
        ? 'made_to_order'
        : 'ready_to_serve';

  const prepTimeMinutes = clampServerPrepMinutes(
    itemType,
    params.prepTimeMinutes !== undefined ? params.prepTimeMinutes : existing?.prep_time_minutes ?? 0
  );
  const nameEn = (params.nameEn ?? existing?.name_en ?? '').trim().slice(0, 100);
  const nameHi = (params.nameHi ?? existing?.name_hi ?? nameEn).trim().slice(0, 100);
  const isActive =
    params.isActive !== undefined ? (params.isActive ? 1 : 0) : existing?.is_active ?? 1;
  const nowIso = new Date().toISOString();

  db.prepare(
    `INSERT INTO menu_availability_state (
      item_id, name_en, name_hi, item_type, prep_time_minutes, out_of_stock, is_active, updated_at, updated_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(item_id) DO UPDATE SET
      name_en = CASE WHEN excluded.name_en != '' THEN excluded.name_en ELSE menu_availability_state.name_en END,
      name_hi = CASE WHEN excluded.name_hi != '' THEN excluded.name_hi ELSE menu_availability_state.name_hi END,
      item_type = excluded.item_type,
      prep_time_minutes = excluded.prep_time_minutes,
      out_of_stock = excluded.out_of_stock,
      is_active = excluded.is_active,
      updated_at = excluded.updated_at,
      updated_by = excluded.updated_by`
  ).run(
    params.itemId,
    nameEn,
    nameHi,
    itemType,
    prepTimeMinutes,
    params.outOfStock ? 1 : 0,
    isActive,
    nowIso,
    params.updatedBy.slice(0, 128)
  );

  return db
    .prepare('SELECT * FROM menu_availability_state WHERE item_id = ?')
    .get(params.itemId) as ServerMenuAvailabilityRow;
}

export function bulkSyncServerMenuAvailability(
  items: Array<{
    itemId: string;
    nameEn: string;
    nameHi: string;
    itemType: ServerMenuItemType;
    prepTimeMinutes: number;
    outOfStock: boolean;
    isActive: boolean;
  }>,
  updatedBy: string
): number {
  const nowIso = new Date().toISOString();
  const stmt = db.prepare(
    `INSERT INTO menu_availability_state (
      item_id, name_en, name_hi, item_type, prep_time_minutes, out_of_stock, is_active, updated_at, updated_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(item_id) DO UPDATE SET
      name_en = excluded.name_en,
      name_hi = excluded.name_hi,
      item_type = excluded.item_type,
      prep_time_minutes = excluded.prep_time_minutes,
      out_of_stock = excluded.out_of_stock,
      is_active = excluded.is_active,
      updated_at = excluded.updated_at,
      updated_by = excluded.updated_by`
  );

  const tx = db.transaction(() => {
    for (const entry of items) {
      const safeType: ServerMenuItemType =
        entry.itemType === 'made_to_order' ? 'made_to_order' : 'ready_to_serve';
      const safePrep = clampServerPrepMinutes(safeType, entry.prepTimeMinutes);
      stmt.run(
        entry.itemId,
        entry.nameEn.trim().slice(0, 100),
        (entry.nameHi || entry.nameEn).trim().slice(0, 100),
        safeType,
        safePrep,
        entry.outOfStock ? 1 : 0,
        entry.isActive ? 1 : 0,
        nowIso,
        updatedBy.slice(0, 128)
      );
    }
  });

  tx();
  return items.length;
}

export function getServerMenuStatesMap(itemIds: string[]): Map<string, ServerMenuAvailabilityRow> {
  const map = new Map<string, ServerMenuAvailabilityRow>();
  if (itemIds.length === 0) return map;
  const uniqueIds = Array.from(new Set(itemIds)).slice(0, 50);
  const placeholders = uniqueIds.map(() => '?').join(', ');
  const rows = db
    .prepare(`SELECT * FROM menu_availability_state WHERE item_id IN (${placeholders})`)
    .all(...uniqueIds) as ServerMenuAvailabilityRow[];
  for (const row of rows) {
    map.set(row.item_id, row);
  }
  return map;
}

export function validateOrderItemsServerAvailability(
  items: Array<{
    item_id: string;
    name_en: string;
    name_hi: string;
    item_type?: ServerMenuItemType;
    prep_time_minutes?: number;
  }>
): {
  ok: boolean;
  unavailableItems: Array<{ id: string; name_en: string; name_hi: string }>;
  estimatedPrepMinutes: number;
  hasMadeToOrder: boolean;
  resolvedMeta: Map<string, { item_type: ServerMenuItemType; prep_time_minutes: number }>;
} {
  const states = getServerMenuStatesMap(items.map((item) => item.item_id));
  const unavailableItems: Array<{ id: string; name_en: string; name_hi: string }> = [];
  const resolvedMeta = new Map<string, { item_type: ServerMenuItemType; prep_time_minutes: number }>();

  let hasMadeToOrder = false;
  let maxPrepMinutes = 0;

  for (const item of items) {
    const serverRow = states.get(item.item_id);
    if (serverRow && (serverRow.out_of_stock === 1 || serverRow.is_active === 0)) {
      unavailableItems.push({
        id: item.item_id,
        name_en: serverRow.name_en || item.name_en,
        name_hi: serverRow.name_hi || item.name_hi || item.name_en,
      });
      continue;
    }

    const effectiveType: ServerMenuItemType =
      serverRow?.item_type === 'made_to_order' || serverRow?.item_type === 'ready_to_serve'
        ? serverRow.item_type
        : item.item_type === 'made_to_order'
          ? 'made_to_order'
          : 'ready_to_serve';

    const effectivePrep = clampServerPrepMinutes(
      effectiveType,
      serverRow ? serverRow.prep_time_minutes : item.prep_time_minutes
    );

    resolvedMeta.set(item.item_id, {
      item_type: effectiveType,
      prep_time_minutes: effectivePrep,
    });

    if (effectiveType === 'made_to_order') {
      hasMadeToOrder = true;
      if (effectivePrep > maxPrepMinutes) {
        maxPrepMinutes = effectivePrep;
      }
    }
  }

  return {
    ok: unavailableItems.length === 0,
    unavailableItems,
    estimatedPrepMinutes: hasMadeToOrder ? maxPrepMinutes : 0,
    hasMadeToOrder,
    resolvedMeta,
  };
}
