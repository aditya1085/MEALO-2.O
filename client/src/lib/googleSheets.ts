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
    pageSize: '25',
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
  maxRows = 200
): Promise<string[][]> {
  const safeRange = escapeA1SheetName(sheetTitle);
  const data = await googleFetchJson<{ values?: Array<Array<string | number | boolean>> }>(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(safeRange)}`,
    accessToken
  );

  const clampedMax = Math.max(1, Math.min(500, maxRows));
  return (data.values ?? [])
    .slice(0, clampedMax)
    .map((row) => row.map((cell) => String(cell ?? '')));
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

export async function syncRowsToSheetTab(params: {
  accessToken: string;
  spreadsheetId: string;
  tabTitle: string;
  rows: Array<Array<string | number | boolean | null | undefined>>;
}): Promise<{ updatedRows: number; metadata: SpreadsheetMetadata }> {
  const { accessToken, spreadsheetId, tabTitle, rows } = params;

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

  const clearRange = escapeA1SheetName(resolvedTabTitle);
  await googleFetchJson(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(clearRange)}:clear`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({}),
    }
  );

  const sanitizedValues = rows.map((row) => row.map(neutralizeFormulaCell));
  const writeRange = `${escapeA1SheetName(resolvedTabTitle)}!A1`;
  const result = await googleFetchJson<{ updatedRows?: number }>(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(writeRange)}?valueInputOption=RAW`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({
        range: writeRange,
        majorDimension: 'ROWS',
        values: sanitizedValues,
      }),
    }
  );

  return {
    updatedRows: result.updatedRows ?? sanitizedValues.length,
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
