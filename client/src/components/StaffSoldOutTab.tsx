// AI-assisted draft - reviewed by team
// Staff sold-out management screen: large high-contrast on/off toggles for each canteen item.

import { AlertCircle, Clock, Flame, Zap } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { formatPrepTimeBadge } from '../lib/menuDefaults';
import type { MenuItem } from '../lib/types';

interface StaffSoldOutTabProps {
  items: MenuItem[];
  isLoading: boolean;
  errorMessage: string | null;
  togglingItemId: string | null;
  onToggleAvailability: (item: MenuItem) => void;
}

export function StaffSoldOutTab({
  items,
  isLoading,
  errorMessage,
  togglingItemId,
  onToggleAvailability,
}: StaffSoldOutTabProps) {
  const { language, t } = useLanguage();

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-[#17378C]">{t('staffSoldOutTitle')}</h1>
        <p className="text-sm text-[#5A6275] mt-1">{t('staffSoldOutHelper')}</p>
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

      {isLoading && items.length === 0 ? (
        <div className="space-y-3">
          {[1, 2, 3, 4].map((slot) => (
            <div key={slot} className="h-20 bg-white border border-[#E4DDD0] rounded-3xl animate-pulse" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="bg-white border border-[#E4DDD0] rounded-3xl p-6 text-sm text-[#5A6275]">
          {t('menuEmpty')}
        </div>
      ) : (
        <div className="bg-white border border-[#E4DDD0] rounded-3xl divide-y divide-[#E4DDD0] overflow-hidden">
          {items.map((item) => {
            const isOutOfStock = Boolean(item.out_of_stock) || item.is_available === 0;
            const isAvailable = !isOutOfStock;
            const isMadeToOrder = item.item_type === 'made_to_order';
            const isBusy = togglingItemId === item.id;
            const displayName = language === 'hi' ? item.name_hi : item.name_en;
            const displayCategory = language === 'hi' ? item.category_hi : item.category_en;

            return (
              <div
                key={item.id}
                className={`p-4 sm:p-5 flex items-center justify-between gap-4 transition-colors ${
                  isAvailable ? '' : 'bg-[#FDF4F3]'
                }`}
              >
                <div className="min-w-0 space-y-1">
                  <p className={`text-base font-semibold truncate ${isAvailable ? 'text-[#1B243B]' : 'text-[#5A6275]'}`}>
                    {displayName}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#5A6275] tabular-nums">
                    <span>{displayCategory}</span>
                    <span aria-hidden="true">·</span>
                    <span>₹{item.price}</span>
                    <span aria-hidden="true">·</span>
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
                      <span>{isMadeToOrder ? t('badgeMadeToOrder') : t('badgeReadyToServe')}</span>
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px]">
                      <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span>{formatPrepTimeBadge(item.item_type, item.prep_time_minutes, language)}</span>
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={isAvailable}
                  aria-label={`${displayName}: ${isAvailable ? t('staffStatusAvailable') : t('outOfStockBadge')}`}
                  disabled={isBusy}
                  onClick={() => onToggleAvailability(item)}
                  className="min-h-[48px] px-3.5 py-2 rounded-full border border-[#E4DDD0] bg-[#FAF7F0] hover:bg-[#E9EFFB] inline-flex items-center gap-3 shrink-0 cursor-pointer disabled:opacity-60 transition-colors"
                >
                  <span
                    className={`text-xs font-bold whitespace-nowrap ${
                      isAvailable ? 'text-[#17378C]' : 'text-[#C03B2B]'
                    }`}
                  >
                    {isAvailable ? t('staffStatusAvailable') : t('outOfStockBadge')}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-150 ease-out ${
                      isAvailable ? 'bg-[#17378C]' : 'bg-[#C03B2B]/30'
                    }`}
                  >
                    <span
                      className={`inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-150 ease-out ${
                        isAvailable ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
