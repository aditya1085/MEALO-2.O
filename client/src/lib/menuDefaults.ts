// Shared menu section classification, default Made-to-Order preparation times, and order prep-time calculation helpers.

import type { Language } from '../i18n';
import type { MenuItemType } from './types';

export interface InferredMenuMeta {
  item_type: MenuItemType;
  prep_time_minutes: number;
  description: string;
}

// Ordered from most-specific to least-specific so "Masala Dosa" (12 min) matches before "Dosa" (10 min).
const MADE_TO_ORDER_RULES: Array<{
  keyword: string;
  prepMinutes: number;
  description: string;
}> = [
  {
    keyword: 'masala dosa',
    prepMinutes: 12,
    description: 'Crispy golden dosa stuffed with spiced potato masala, served fresh with sambar and coconut chutney.',
  },
  {
    keyword: 'sev tamatar',
    prepMinutes: 15,
    description: 'Tangy, freshly simmered tomato gravy topped with crispy Ratlami sev and coriander.',
  },
  {
    keyword: 'matar paneer',
    prepMinutes: 20,
    description: 'Soft cottage cheese cubes and green peas cooked to order in a rich spiced tomato-onion gravy.',
  },
  {
    keyword: 'chole bhature',
    prepMinutes: 15,
    description: 'Fluffy, freshly fried bhature paired with slow-spiced Amritsari chole and pickled onions.',
  },
  {
    keyword: 'pav bhaji',
    prepMinutes: 12,
    description: 'Buttery mashed vegetable bhaji cooked hot on the tawa with toasted pav and lemon.',
  },
  {
    keyword: 'paratha',
    prepMinutes: 10,
    description: 'Hot, tawa-roasted stuffed paratha served with curd and tangy pickle.',
  },
  {
    keyword: 'paneer roll',
    prepMinutes: 10,
    description: 'Warm flatbread wrapped around smoky spiced paneer, crunchy onions, and mint chutney.',
  },
  {
    keyword: 'maggi',
    prepMinutes: 7,
    description: 'Steaming hot masala Maggi noodles cooked fresh with campus canteen spices.',
  },
  {
    keyword: 'dosa',
    prepMinutes: 10,
    description: 'Freshly crisped South Indian dosa served hot with sambar and chutney.',
  },
];

const READY_TO_SERVE_DESCRIPTIONS: Array<{ keyword: string; description: string }> = [
  { keyword: 'samosa', description: 'Crispy golden pastry filled with spiced potato and peas, ready at the counter.' },
  { keyword: 'poha', description: 'Light flattened rice tempered with curry leaves, peanuts, sev, and lemon.' },
  { keyword: 'kachori', description: 'Flaky spiced dal kachori served warm with tangy tamarind and mint chutney.' },
  { keyword: 'lassi', description: 'Chilled, creamy sweet yogurt lassi served fresh from the counter.' },
  { keyword: 'thali', description: 'Complete canteen meal platter with seasonal sabzi, dal, rice, rotis, and salad.' },
  { keyword: 'chai', description: 'Hot ginger-cardamom cutting chai brewed fresh for quick pickup.' },
  { keyword: 'tea', description: 'Hot campus canteen masala tea served instantly.' },
  { keyword: 'cold coffee', description: 'Chilled blended coffee with frothy milk, ready to serve immediately.' },
  { keyword: 'coffee', description: 'Freshly brewed hot coffee served instantly at the counter.' },
  { keyword: 'sandwich', description: 'Freshly layered vegetable masala sandwich packed for quick break pickup.' },
  { keyword: 'cold drink', description: 'Chilled bottled soft drink served straight from the cooler.' },
  { keyword: 'nimbu pani', description: 'Refreshing chilled sweet-salted fresh lime cooler.' },
  { keyword: 'idli', description: 'Soft steamed rice idlis served immediately with warm sambar and chutney.' },
  { keyword: 'vada pav', description: 'Mumbai-style spiced potato vada tucked in soft pav with garlic chutney.' },
  { keyword: 'rajma chawal', description: 'Comforting homestyle red kidney bean curry served over steamed rice.' },
];

export const DEFAULT_MADE_TO_ORDER_PRESETS: Array<{ label: string; minutes: number }> = [
  { label: 'Maggi', minutes: 7 },
  { label: 'Dosa', minutes: 10 },
  { label: 'Paratha', minutes: 10 },
  { label: 'Masala Dosa', minutes: 12 },
  { label: 'Pav Bhaji', minutes: 12 },
  { label: 'Sev Tamatar', minutes: 15 },
  { label: 'Chole Bhature', minutes: 15 },
  { label: 'Matar Paneer', minutes: 20 },
];

export function inferMenuItemMeta(nameEn: string): InferredMenuMeta {
  const normalized = (nameEn || '').trim().toLowerCase();
  for (const rule of MADE_TO_ORDER_RULES) {
    if (normalized.includes(rule.keyword)) {
      return {
        item_type: 'made_to_order',
        prep_time_minutes: rule.prepMinutes,
        description: rule.description,
      };
    }
  }
  for (const ready of READY_TO_SERVE_DESCRIPTIONS) {
    if (normalized.includes(ready.keyword)) {
      return {
        item_type: 'ready_to_serve',
        prep_time_minutes: 0,
        description: ready.description,
      };
    }
  }
  return {
    item_type: 'ready_to_serve',
    prep_time_minutes: 0,
    description: 'Prepared fresh at the college canteen counter.',
  };
}

export interface OrderPrepSummary {
  hasMadeToOrder: boolean;
  estimatedPrepMinutes: number;
  readyCount: number;
  madeToOrderCount: number;
}

export function computeOrderPrepSummary(
  lines: Array<{
    item_type?: MenuItemType;
    prep_time_minutes?: number;
    name_en?: string;
    quantity?: number;
  }>
): OrderPrepSummary {
  let maxMadeToOrderMinutes = 0;
  let hasMadeToOrder = false;
  let readyCount = 0;
  let madeToOrderCount = 0;

  for (const line of lines) {
    const qty = Math.max(1, Math.floor(Number(line.quantity ?? 1)));
    const inferred = inferMenuItemMeta(line.name_en ?? '');
    const resolvedType: MenuItemType =
      line.item_type === 'made_to_order' || line.item_type === 'ready_to_serve'
        ? line.item_type
        : inferred.item_type;

    if (resolvedType === 'made_to_order') {
      hasMadeToOrder = true;
      madeToOrderCount += qty;
      const rawMins =
        typeof line.prep_time_minutes === 'number' && Number.isFinite(line.prep_time_minutes)
          ? Math.round(line.prep_time_minutes)
          : inferred.prep_time_minutes || 10;
      const clampedMins = Math.max(1, Math.min(180, rawMins));
      if (clampedMins > maxMadeToOrderMinutes) {
        maxMadeToOrderMinutes = clampedMins;
      }
    } else {
      readyCount += qty;
    }
  }

  return {
    hasMadeToOrder,
    estimatedPrepMinutes: hasMadeToOrder ? maxMadeToOrderMinutes : 0,
    readyCount,
    madeToOrderCount,
  };
}

export function formatPrepTimeBadge(
  itemType: MenuItemType,
  prepMinutes: number,
  language: Language
): string {
  if (itemType === 'ready_to_serve') {
    return language === 'hi' ? 'तुरंत उपलब्ध (0–2 मिनट)' : 'Available Instantly (0–2 min)';
  }
  const safeMins = Math.max(1, Math.round(prepMinutes || 10));
  return language === 'hi' ? `लगभग ${safeMins} मिनट` : `~${safeMins} min prep`;
}

export function formatOrderEstimatedPrep(
  estimatedPrepMinutes: number | undefined,
  hasMadeToOrder: boolean | undefined,
  language: Language
): string {
  if (hasMadeToOrder && typeof estimatedPrepMinutes === 'number' && estimatedPrepMinutes > 0) {
    const mins = Math.round(estimatedPrepMinutes);
    return language === 'hi' ? `लगभग ${mins} मिनट` : `Approx. ${mins} minutes`;
  }
  return language === 'hi' ? 'तुरंत उपलब्ध (0–2 मिनट)' : 'Available Instantly (0–2 Minutes)';
}

export function formatClockTime(timestampMs: number, language: Language): string {
  if (!Number.isFinite(timestampMs)) return '--:--';
  return new Date(timestampMs).toLocaleTimeString(language === 'hi' ? 'hi-IN' : 'en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export function computeCartLiveEta(
  basePrepMinutes: number,
  hasMadeToOrder: boolean,
  totalUnits: number,
  queueWaitMinutes: number,
  nowMs: number = Date.now()
): { totalMinutes: number; readyAtMs: number; clockLabel: string } {
  const baseMins = hasMadeToOrder ? Math.max(1, Math.round(basePrepMinutes)) : 2;
  const bulkBuffer = totalUnits > 3 ? Math.min(8, Math.floor((totalUnits - 2) / 2)) : 0;
  const queueBuffer = Math.max(0, Math.round(queueWaitMinutes || 0));
  const totalMinutes = Math.max(1, Math.min(180, baseMins + bulkBuffer + queueBuffer));
  const readyAtMs = nowMs + totalMinutes * 60_000;
  return {
    totalMinutes,
    readyAtMs,
    clockLabel: new Date(readyAtMs).toLocaleTimeString('en-IN', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }),
  };
}

export function computeLiveRemainingFromIso(
  estimatedReadyAtIso: string | null | undefined,
  fallbackMinutes: number,
  nowMs: number
): { remainingMinutes: number; remainingSecondsTotal: number; readyAtMs: number } {
  const parsed = estimatedReadyAtIso ? Date.parse(estimatedReadyAtIso) : Number.NaN;
  if (Number.isFinite(parsed)) {
    const diffMs = Math.max(0, parsed - nowMs);
    return {
      remainingMinutes: Math.max(0, Math.ceil(diffMs / 60_000)),
      remainingSecondsTotal: Math.max(0, Math.ceil(diffMs / 1000)),
      readyAtMs: parsed,
    };
  }
  const mins = Math.max(0, Math.round(fallbackMinutes || 0));
  return {
    remainingMinutes: mins,
    remainingSecondsTotal: mins * 60,
    readyAtMs: nowMs + mins * 60_000,
  };
}

