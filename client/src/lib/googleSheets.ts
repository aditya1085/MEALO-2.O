// Client-side Google Sheets & Drive REST API helper using in-memory OAuth Bearer access tokens.

import { inferMenuItemMeta } from './menuDefaults';
import type { MenuItemType } from './types';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';

export interface DriveSpreadsheetItem {
  id: string;
  name: string;
  modifiedTime: string;
  webViewLink: string;
}

export interface SheetTabMeta {
  sheetId: number;
  title: string;
  rowCount: number;
  columnCount: number;
}

export interface SpreadsheetMetadata {
  spreadsheetId: string;
  title: string;
  spreadsheetUrl: string;
  sheets: SheetTabMeta[];
}

export interface ParsedMenuImportRow {
  name_en: string;
  name_hi: string;
  category_en: string;
  category_hi: string;
  price: number;
  is_available: boolean;
  out_of_stock: boolean;
  item_type: MenuItemType;
  prep_time_minutes: number;
  description: string;
}

function escapeA1SheetName(sheetTitle: string): string {
  const escaped = sheetTitle.replace(/'/g, "''");
  return `'${escaped}'`;
}

function neutralizeFormulaCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

async function googleFetchJson<T>(
  url: string,
  accessToken: string,
  init?: RequestInit
): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });

  if (response.status === 401) {
    throw new Error('google_token_expired');
  }
  if (response.status === 403) {
    throw new Error('google_permission_denied');
  }

  const payload = (await response.json().catch(() => null)) as
    | ({ error?: { message?: string; status?: string } } & T)
    | null;

  if (!response.ok || !payload) {
    throw new Error(payload?.error?.message || `google_api_error_${response.status}`);
  }

  return payload;
}

export function extractSpreadsheetId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (urlMatch?.[1]) {
    return urlMatch[1];
  }
  if (/^[a-zA-Z0-9-_]{20,100}$/.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export async function listUserSpreadsheets(
  accessToken: string,
  searchQuery?: string
): Promise<DriveSpreadsheetItem[]> {
  const parts = [
    "mimeType = 'application/vnd.google-apps.spreadsheet'",
    'trashed = false',
  ];
  const cleanedSearch = (searchQuery ?? '').trim().replace(/['\\]/g, '');
  if (cleanedSearch.length > 0) {
    parts.push(`name contains '${cleanedSearch}'`);
  }

  const params = new URLSearchParams({
    q: parts.join(' and '),
    orderBy: 'modifiedTime desc',
    pageSize: '50',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
    fields: 'files(id,name,modifiedTime,webViewLink)',
  });

  const data = await googleFetchJson<{ files?: DriveSpreadsheetItem[] }>(
    `${DRIVE_API_BASE}/files?${params.toString()}`,
    accessToken
  );

  return (data.files ?? []).map((file) => ({
    id: file.id,
    name: file.name,
    modifiedTime: file.modifiedTime,
    webViewLink: file.webViewLink || `https://docs.google.com/spreadsheets/d/${file.id}/edit`,
  }));
}

export async function getSpreadsheetMetadata(
  accessToken: string,
  spreadsheetId: string
): Promise<SpreadsheetMetadata> {
  const params = new URLSearchParams({
    fields:
      'spreadsheetId,spreadsheetUrl,properties.title,sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)))',
  });

  const data = await googleFetchJson<{
    spreadsheetId: string;
    spreadsheetUrl?: string;
    properties?: { title?: string };
    sheets?: Array<{
      properties?: {
        sheetId?: number;
        title?: string;
        gridProperties?: { rowCount?: number; columnCount?: number };
      };
    }>;
  }>(`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}?${params.toString()}`, accessToken);

  return {
    spreadsheetId: data.spreadsheetId,
    title: data.properties?.title || 'Untitled Spreadsheet',
    spreadsheetUrl:
      data.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${data.spreadsheetId}/edit`,
    sheets: (data.sheets ?? []).map((entry, idx) => ({
      sheetId: entry.properties?.sheetId ?? idx,
      title: entry.properties?.title || `Sheet${idx + 1}`,
      rowCount: entry.properties?.gridProperties?.rowCount ?? 1000,
      columnCount: entry.properties?.gridProperties?.columnCount ?? 26,
    })),
  };
}

export async function readSheetValues(
  accessToken: string,
  spreadsheetId: string,
  sheetTitle: string,
  maxRows = 300
): Promise<string[][]> {
  const safeRange = escapeA1SheetName(sheetTitle);
  const data = await googleFetchJson<{ values?: Array<Array<string | number | boolean>> }>(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(safeRange)}`,
    accessToken
  );

  const rawRows = (data.values ?? []).map((row) => row.map((cell) => String(cell ?? '')));
  const clampedMax = Math.max(1, Math.min(500, maxRows));
  if (rawRows.length <= clampedMax) {
    return rawRows;
  }
  const [header, ...rest] = rawRows;
  return [header, ...rest.slice(-(clampedMax - 1))];
}

export async function createMealoSpreadsheet(
  accessToken: string,
  title: string
): Promise<SpreadsheetMetadata> {
  const safeTitle = title.trim().slice(0, 120) || 'MEALO Canteen Operations';
  const data = await googleFetchJson<{
    spreadsheetId: string;
    spreadsheetUrl?: string;
    properties?: { title?: string };
    sheets?: Array<{
      properties?: {
        sheetId?: number;
        title?: string;
        gridProperties?: { rowCount?: number; columnCount?: number };
      };
    }>;
  }>(SHEETS_API_BASE, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      properties: { title: safeTitle },
      sheets: [
        { properties: { title: 'Orders', gridProperties: { frozenRowCount: 1 } } },
        { properties: { title: 'Menu Items', gridProperties: { frozenRowCount: 1 } } },
        { properties: { title: 'Waste Management', gridProperties: { frozenRowCount: 1 } } },
        { properties: { title: 'Payments', gridProperties: { frozenRowCount: 1 } } },
      ],
    }),
  });

  return {
    spreadsheetId: data.spreadsheetId,
    title: data.properties?.title || safeTitle,
    spreadsheetUrl:
      data.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${data.spreadsheetId}/edit`,
    sheets: (data.sheets ?? []).map((entry, idx) => ({
      sheetId: entry.properties?.sheetId ?? idx,
      title: entry.properties?.title || `Sheet${idx + 1}`,
      rowCount: entry.properties?.gridProperties?.rowCount ?? 1000,
      columnCount: entry.properties?.gridProperties?.columnCount ?? 26,
    })),
  };
}

function mergeSheetTableRows(
  existingValues: string[][],
  incomingRows: Array<Array<string | number | boolean | null | undefined>>
): { values: string[][]; changed: boolean } {
  const sanitizedIncoming = incomingRows.map((row) => row.map(neutralizeFormulaCell));
  if (sanitizedIncoming.length === 0) {
    return { values: existingValues, changed: false };
  }

  if (existingValues.length === 0) {
    return { values: sanitizedIncoming, changed: true };
  }

  const incomingHeader = sanitizedIncoming[0];
  const incomingData = sanitizedIncoming.slice(1);
  const existingHeader = existingValues[0].map((cell) => String(cell ?? '').trim());
  const existingData = existingValues.slice(1);

  const primaryHeaderKey = (incomingHeader[0] ?? '').trim().toLowerCase();
  const existingCol0Key = (existingHeader[0] ?? '').trim().toLowerCase();
  const headerOverlapCount = incomingHeader.filter((col) =>
    existingHeader.some((eh) => eh.toLowerCase() === col.trim().toLowerCase())
  ).length;

  // If the existing tab already has MEALO-compatible structure (or has only header), merge in place by Col 0 key and append new rows
  const isCompatibleExistingTab =
    existingHeader.length === 0 ||
    existingCol0Key === primaryHeaderKey ||
    headerOverlapCount >= 2;

  if (!isCompatibleExistingTab) {
    // Existing tab uses completely custom user columns; preserve existing rows intact and append new records at the bottom cleanly
    const existingKeys = new Set(
      existingValues.map((row) => String(row[0] ?? '').trim().toUpperCase()).filter(Boolean)
    );
    const brandNew = incomingData.filter((row) => {
      const key = String(row[0] ?? '').trim().toUpperCase();
      return !key || !existingKeys.has(key);
    });
    if (brandNew.length === 0) {
      return { values: existingValues, changed: false };
    }
    return { values: [...existingValues, ...brandNew], changed: true };
  }

  const extraHeaders = existingHeader.slice(incomingHeader.length);
  const finalHeader = [...incomingHeader, ...extraHeaders];

  const mergedRows: string[][] = existingData.map((row) => [...row]);
  const keyToRowIndex = new Map<string, number>();

  for (let i = 0; i < mergedRows.length; i += 1) {
    const key = String(mergedRows[i]?.[0] ?? '').trim().toUpperCase();
    if (key && !keyToRowIndex.has(key)) {
      keyToRowIndex.set(key, i);
    }
  }

  const rowsToAppend: string[][] = [];
  for (const incRow of incomingData) {
    const key = String(incRow[0] ?? '').trim().toUpperCase();
    if (key && keyToRowIndex.has(key)) {
      const idx = keyToRowIndex.get(key)!;
      const existingRow = mergedRows[idx] ?? [];
      const extraCells = existingRow.slice(incRow.length);
      mergedRows[idx] = [...incRow, ...extraCells];
    } else {
      rowsToAppend.push(incRow);
    }
  }

  const finalValues = [finalHeader, ...mergedRows, ...rowsToAppend];
  const normalize = (table: string[][]) =>
    JSON.stringify(table.map((row) => row.map((cell) => String(cell ?? ''))));
  const changed = normalize(existingValues) !== normalize(finalValues);

  return { values: finalValues, changed };
}

export async function syncRowsToSheetTab(params: {
  accessToken: string;
  spreadsheetId: string;
  tabTitle: string;
  rows: Array<Array<string | number | boolean | null | undefined>>;
  mergeExisting?: boolean;
}): Promise<{ updatedRows: number; metadata: SpreadsheetMetadata }> {
  const { accessToken, spreadsheetId, tabTitle, rows, mergeExisting = true } = params;

  let metadata = await getSpreadsheetMetadata(accessToken, spreadsheetId);
  const existingTab = metadata.sheets.find(
    (sheet) => sheet.title.toLowerCase() === tabTitle.toLowerCase()
  );
  const resolvedTabTitle = existingTab ? existingTab.title : tabTitle;

  if (!existingTab) {
    await googleFetchJson(
      `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          requests: [
            {
              addSheet: {
                properties: {
                  title: tabTitle,
                  gridProperties: { frozenRowCount: 1 },
                },
              },
            },
          ],
        }),
      }
    );
    metadata = await getSpreadsheetMetadata(accessToken, spreadsheetId);
  }

  let valuesToWrite: string[][];
  if (mergeExisting && existingTab) {
    const safeReadRange = escapeA1SheetName(resolvedTabTitle);
    const existingData = await googleFetchJson<{
      values?: Array<Array<string | number | boolean>>;
    }>(
      `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(safeReadRange)}`,
      accessToken
    ).catch(() => ({ values: [] as Array<Array<string | number | boolean>> }));

    const existingValues = (existingData.values ?? []).map((row) =>
      row.map((cell) => String(cell ?? ''))
    );

    const merged = mergeSheetTableRows(existingValues, rows);
    if (!merged.changed) {
      return {
        updatedRows: 0,
        metadata,
      };
    }
    valuesToWrite = merged.values;
  } else {
    const clearRange = escapeA1SheetName(resolvedTabTitle);
    await googleFetchJson(
      `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(clearRange)}:clear`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({}),
      }
    );
    valuesToWrite = rows.map((row) => row.map(neutralizeFormulaCell));
  }

  const writeRange = `${escapeA1SheetName(resolvedTabTitle)}!A1`;
  const result = await googleFetchJson<{ updatedRows?: number }>(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(writeRange)}?valueInputOption=RAW`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({
        range: writeRange,
        majorDimension: 'ROWS',
        values: valuesToWrite,
      }),
    }
  );

  return {
    updatedRows: result.updatedRows ?? valuesToWrite.length,
    metadata,
  };
}

export function parseMenuItemsFromSheetRows(rows: string[][]): ParsedMenuImportRow[] {
  if (rows.length < 2) return [];

  const headers = rows[0].map((col) => col.trim().toLowerCase());
  const findCol = (candidates: string[]): number =>
    headers.findIndex((h) => candidates.some((c) => h === c || h.includes(c)));

  const nameEnIdx = findCol(['name (en)', 'name_en', 'dish name', 'item name', 'name']);
  const nameHiIdx = findCol(['name (hi)', 'name_hi', 'hindi name']);
  const catEnIdx = findCol(['category (en)', 'category_en', 'category']);
  const catHiIdx = findCol(['category (hi)', 'category_hi', 'hindi category']);
  const priceIdx = findCol(['price', 'rate', 'inr', 'cost']);
  const availIdx = findCol(['available', 'is_available', 'status']);
  const outOfStockIdx = findCol(['out of stock', 'out_of_stock', 'sold out']);
  const itemTypeIdx = findCol(['item type', 'item_type', 'section', 'type']);
  const prepTimeIdx = findCol(['prep time', 'prep_time', 'preparation time', 'cook time']);
  const descIdx = findCol(['description', 'desc', 'notes']);

  if (nameEnIdx === -1 || priceIdx === -1) {
    return [];
  }

  const parsed: ParsedMenuImportRow[] = [];
  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    const nameEn = (row[nameEnIdx] ?? '').trim();
    const rawPrice = (row[priceIdx] ?? '').replace(/[₹,\s]/g, '');
    const price = Number(rawPrice);

    if (!nameEn || !Number.isFinite(price) || price < 0 || price > 10000) {
      continue;
    }

    const nameHi = nameHiIdx >= 0 && (row[nameHiIdx] ?? '').trim() ? row[nameHiIdx].trim() : nameEn;
    const categoryEn =
      catEnIdx >= 0 && (row[catEnIdx] ?? '').trim() ? row[catEnIdx].trim() : 'Snacks';
    const categoryHi =
      catHiIdx >= 0 && (row[catHiIdx] ?? '').trim() ? row[catHiIdx].trim() : categoryEn;

    let isAvailable = true;
    if (outOfStockIdx >= 0 && (row[outOfStockIdx] ?? '').trim() !== '') {
      const rawOut = (row[outOfStockIdx] ?? '').trim().toLowerCase();
      const markedOut =
        rawOut === 'yes' || rawOut === 'true' || rawOut === 'on' || rawOut === '1';
      isAvailable = !markedOut;
    } else if (availIdx >= 0) {
      const rawAvail = (row[availIdx] ?? '').trim().toLowerCase();
      isAvailable =
        rawAvail === '' ||
        rawAvail === 'yes' ||
        rawAvail === 'true' ||
        rawAvail === 'on' ||
        rawAvail === '1' ||
        rawAvail === 'available';
    }

    const inferred = inferMenuItemMeta(nameEn);
    const rawType = itemTypeIdx >= 0 ? (row[itemTypeIdx] ?? '').trim().toLowerCase() : '';
    const itemType: MenuItemType =
      rawType.includes('made') || rawType.includes('order') || rawType.includes('prep')
        ? 'made_to_order'
        : rawType.includes('ready') || rawType.includes('instant')
          ? 'ready_to_serve'
          : inferred.item_type;

    const rawPrep = prepTimeIdx >= 0 ? (row[prepTimeIdx] ?? '').replace(/[^\d.]/g, '') : '';
    const parsedPrep = rawPrep ? Math.round(Number(rawPrep)) : NaN;
    const prepTimeMinutes =
      itemType === 'ready_to_serve'
        ? 0
        : Number.isFinite(parsedPrep) && parsedPrep >= 1 && parsedPrep <= 180
          ? parsedPrep
          : inferred.prep_time_minutes || 10;

    const description =
      descIdx >= 0 && (row[descIdx] ?? '').trim()
        ? (row[descIdx] ?? '').trim().slice(0, 300)
        : inferred.description;

    parsed.push({
      name_en: nameEn.slice(0, 100),
      name_hi: nameHi.slice(0, 100),
      category_en: categoryEn.slice(0, 60),
      category_hi: categoryHi.slice(0, 60),
      price: Math.round(price * 100) / 100,
      is_available: isAvailable,
      out_of_stock: !isAvailable,
      item_type: itemType,
      prep_time_minutes: prepTimeMinutes,
      description,
    });
  }

  return parsed;
}
