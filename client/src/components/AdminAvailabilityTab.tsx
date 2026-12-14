// Admin Item Availability Management: explicit Out of Stock ON/OFF toggles for every menu item with live sync to students.

import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Flame,
  Search,
  Zap,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { formatPrepTimeBadge } from '../lib/menuDefaults';
import type { MenuItem, MenuItemType } from '../lib/types';
import { FoodImage } from './FoodImage';

interface AdminAvailabilityTabProps {
  items: MenuItem[];
  isLoading: boolean;
  errorMessage: string | null;
  togglingItemId: string | null;
  onToggleOutOfStock: (item: MenuItem, nextOutOfStock: boolean) => Promise<boolean>;
}

type SectionFilter = 'ALL' | MenuItemType;
type StockFilter = 'ALL' | 'IN_STOCK' | 'OUT_OF_STOCK';

export function AdminAvailabilityTab({
  items,
  isLoading,
  errorMessage,
  togglingItemId,
  onToggleOutOfStock,
}: AdminAvailabilityTabProps) {
  const { language, t } = useLanguage();
  const [searchQuery, setSearchQuery] = useState('');
  const [sectionFilter, setSectionFilter] = useState<SectionFilter>('ALL');
  const [stockFilter, setStockFilter] = useState<StockFilter>('ALL');
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const activeItems = useMemo(() => items.filter((item) => item.is_active === 1), [items]);

  const counts = useMemo(() => {
    let outOfStock = 0;
    for (const item of activeItems) {
      if (item.out_of_stock || item.is_available === 0) {
        outOfStock += 1;
      }
    }
    return {
      total: activeItems.length,
      inStock: activeItems.length - outOfStock,
      outOfStock,
    };
  }, [activeItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeItems.filter((item) => {
      const isOutOfStock = Boolean(item.out_of_stock) || item.is_available === 0;
      if (sectionFilter !== 'ALL' && item.item_type !== sectionFilter) {
        return false;
      }
      if (stockFilter === 'IN_STOCK' && isOutOfStock) {
        return false;
      }
      if (stockFilter === 'OUT_OF_STOCK' && !isOutOfStock) {
        return false;
      }
      if (!q) return true;
      return (
        item.name_en.toLowerCase().includes(q) ||
        item.name_hi.toLowerCase().includes(q) ||
        item.category_en.toLowerCase().includes(q) ||
        item.category_hi.toLowerCase().includes(q)
      );
    });
  }, [activeItems, searchQuery, sectionFilter, stockFilter]);

  async function handleToggle(item: MenuItem) {
    const currentlyOut = Boolean(item.out_of_stock) || item.is_available === 0;
    const ok = await onToggleOutOfStock(item, !currentlyOut);
    if (ok) {
      setStatusNotice(t('availabilityUpdatedNotice'));
      window.setTimeout(() => {
        setStatusNotice((prev) => (prev === t('availabilityUpdatedNotice') ? null : prev));
      }, 2500);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[#17378C]">{t('adminAvailabilityTitle')}</h1>
        <p className="text-sm text-[#5A6275] mt-1">{t('adminAvailabilityHelper')}</p>
      </div>

      {/* Summary KPI cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-[#E4DDD0] rounded-2xl p-4">
          <p className="text-xs font-semibold text-[#5A6275]">{t('statsTotalItems')}</p>
          <p className="text-2xl font-bold text-[#17378C] tabular-nums mt-1">{counts.total}</p>
        </div>
        <div className="bg-[#EEF6F2] border border-[#1B6B4A]/25 rounded-2xl p-4">
          <p className="text-xs font-semibold text-[#14583B]">{t('statsInStock')}</p>
          <p className="text-2xl font-bold text-[#14583B] tabular-nums mt-1">{counts.inStock}</p>
        </div>
        <div className="bg-[#FDF4F3] border border-[#C03B2B]/25 rounded-2xl p-4">
          <p className="text-xs font-semibold text-[#A32A1C]">{t('statsOutOfStock')}</p>
          <p className="text-2xl font-bold text-[#C03B2B] tabular-nums mt-1">{counts.outOfStock}</p>
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#C03B2B]/30 bg-[#C03B2B]/5 text-sm text-[#C03B2B]"
        >
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}

      {statusNotice && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2 p-3.5 rounded-2xl border border-[#1B6B4A]/30 bg-[#EEF6F2] text-sm font-semibold text-[#14583B]"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{statusNotice}</span>
        </div>
      )}

      {/* Search & Filters */}
      <div className="bg-white border border-[#E4DDD0] rounded-3xl p-4 space-y-3">
        <div className="relative">
          <Search
            className="w-4 h-4 text-[#5A6275] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchPlaceholder')}
            className="w-full min-h-[42px] pl-10 pr-4 py-2 bg-[#FAF7F0] border border-[#E4DDD0] rounded-full text-sm text-[#1B243B] placeholder:text-[#5A6275]/70 focus:outline-none focus:bg-white focus:border-[#17378C]"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['ALL', 'ready_to_serve', 'made_to_order'] as SectionFilter[]).map((section) => (
              <button
                key={section}
                type="button"
                aria-pressed={sectionFilter === section}
                onClick={() => setSectionFilter(section)}
                className={`min-h-[36px] px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                  sectionFilter === section
                    ? 'bg-[#17378C] border-[#17378C] text-white'
                    : 'bg-[#FAF7F0] border-[#E4DDD0] text-[#1B243B] hover:bg-[#E9EFFB]'
                }`}
              >
                {section === 'ALL'
                  ? t('sectionFilterAll')
                  : section === 'ready_to_serve'
                    ? t('badgeReadyToServe')
                    : t('badgeMadeToOrder')}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(['ALL', 'IN_STOCK', 'OUT_OF_STOCK'] as StockFilter[]).map((filter) => (
              <button
                key={filter}
                type="button"
                aria-pressed={stockFilter === filter}
                onClick={() => setStockFilter(filter)}
                className={`min-h-[36px] px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                  stockFilter === filter
                    ? filter === 'OUT_OF_STOCK'
                      ? 'bg-[#C03B2B] border-[#C03B2B] text-white'
                      : filter === 'IN_STOCK'
                        ? 'bg-[#1B6B4A] border-[#1B6B4A] text-white'
                        : 'bg-[#17378C] border-[#17378C] text-white'
                    : 'bg-white border-[#E4DDD0] text-[#1B243B] hover:bg-[#FAF7F0]'
                }`}
              >
                {filter === 'ALL'
                  ? t('filterAllStock')
                  : filter === 'IN_STOCK'
                    ? t('filterInStock')
                    : t('filterOutOfStock')}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Item Availability List */}
      {isLoading && activeItems.length === 0 ? (
        <div className="space-y-3">
          {[1, 2, 3, 4].map((slot) => (
            <div key={slot} className="h-24 bg-white border border-[#E4DDD0] rounded-3xl animate-pulse" />
          ))}
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="bg-white border border-[#E4DDD0] rounded-3xl p-6 text-sm text-[#5A6275]">
          {activeItems.length === 0 ? t('menuEmpty') : t('menuEmptySearch')}
        </div>
      ) : (
        <div className="bg-white border border-[#E4DDD0] rounded-3xl divide-y divide-[#E4DDD0] overflow-hidden">
          {filteredItems.map((item) => {
            const isOutOfStock = Boolean(item.out_of_stock) || item.is_available === 0;
            const isAvailable = !isOutOfStock;
            const isMadeToOrder = item.item_type === 'made_to_order';
            const isBusy = togglingItemId === item.id;
            const displayName = language === 'hi' ? item.name_hi : item.name_en;
            const categoryLabel = language === 'hi' ? item.category_hi : item.category_en;

            return (
              <div
                key={item.id}
                className={`p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 transition-colors ${
                  isOutOfStock ? 'bg-[#FDF4F3]' : 'hover:bg-[#FAF7F0]/60'
                }`}
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-16 shrink-0">
                    <FoodImage
                      src={item.image_path}
                      alt={displayName}
                      compact
                      dimmed={isOutOfStock}
                    />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-bold text-[#1B243B] truncate">{displayName}</h2>
                      <span className="text-sm font-bold text-[#17378C] tabular-nums">
                        ₹{item.price}
                      </span>
                      {isOutOfStock && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#C03B2B] text-white">
                          {t('outOfStockBadge')}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-[#5A6275] font-medium">{categoryLabel}</span>
                      <span aria-hidden="true" className="text-[#D4CCC0]">·</span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                          isMadeToOrder
                            ? 'bg-[#FFF5DF] text-[#8C5308]'
                            : 'bg-[#EEF6F2] text-[#14583B]'
                        }`}
                      >
                        {isMadeToOrder ? (
                          <Flame className="w-3 h-3 shrink-0" aria-hidden="true" />
                        ) : (
                          <Zap className="w-3 h-3 shrink-0" aria-hidden="true" />
                        )}
                        <span>
                          {isMadeToOrder ? t('badgeMadeToOrder') : t('badgeReadyToServe')}
                        </span>
                      </span>
                      <span className="inline-flex items-center gap-1 text-[#5A6275] tabular-nums">
                        <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span>
                          {formatPrepTimeBadge(item.item_type, item.prep_time_minutes, language)}
                        </span>
                      </span>
                    </div>
                  </div>
                </div>

                {/* Availability status + Explicit Out of Stock ON/OFF Toggle */}
                <div className="flex flex-wrap items-center justify-between md:justify-end gap-3 shrink-0">
                  <div className="text-xs space-y-0.5 text-left md:text-right">
                    <p className="text-[#5A6275]">
                      {t('availabilityLabel')}:{' '}
                      <strong className={isAvailable ? 'text-[#1B6B4A]' : 'text-[#C03B2B]'}>
                        {isAvailable ? t('toggleOn') : t('toggleOff')}
                      </strong>
                    </p>
                    <p className="text-[#5A6275]">
                      {t('outOfStockLabel')}:{' '}
                      <strong className={isOutOfStock ? 'text-[#C03B2B]' : 'text-[#1B6B4A]'}>
                        {isOutOfStock ? t('toggleOn') : t('toggleOff')}
                      </strong>
                    </p>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={isOutOfStock}
                    aria-label={`${displayName} — ${t('outOfStockLabel')}: ${
                      isOutOfStock ? t('toggleOn') : t('toggleOff')
                    }`}
                    disabled={isBusy}
                    onClick={() => void handleToggle(item)}
                    className={`min-h-[46px] px-4 py-2 rounded-full border inline-flex items-center gap-3 cursor-pointer disabled:opacity-60 transition-colors ${
                      isOutOfStock
                        ? 'bg-[#C03B2B]/10 border-[#C03B2B]/40 text-[#A32A1C]'
                        : 'bg-[#FAF7F0] border-[#E4DDD0] text-[#1B243B] hover:bg-[#E9EFFB]'
                    }`}
                  >
                    <span className="text-xs font-bold whitespace-nowrap">
                      {t('outOfStockLabel')}: {isOutOfStock ? t('toggleOn') : t('toggleOff')}
                    </span>
                    <span
                      aria-hidden="true"
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-150 ease-out ${
                        isOutOfStock ? 'bg-[#C03B2B]' : 'bg-[#CBD2DF]'
                      }`}
                    >
                      <span
                        className={`inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-150 ease-out ${
                          isOutOfStock ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
