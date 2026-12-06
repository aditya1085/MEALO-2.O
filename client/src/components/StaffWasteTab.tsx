// AI-assisted draft - reviewed by team
// Staff waste logging screen: short form (item, quantity, reason) and today's recorded entries.

import { AlertCircle, CheckCircle2, Minus, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useLanguage } from '../context/LanguageContext';
import type { MenuItem, WasteReason, WasteRecord } from '../lib/types';

interface StaffWasteTabProps {
  items: MenuItem[];
  entries: WasteRecord[];
  isLoading: boolean;
  isSaving: boolean;
  errorMessage: string | null;
  onLogWaste: (payload: { itemId: number; quantity: number; reason: WasteReason }) => Promise<boolean>;
}

const WASTE_REASONS: Array<{
  value: WasteReason;
  labelKey:
    | 'wasteReasonOvercooked'
    | 'wasteReasonUnsold'
    | 'wasteReasonExpired'
    | 'wasteReasonSpoiled'
    | 'wasteReasonOther';
}> = [
  { value: 'unsold', labelKey: 'wasteReasonUnsold' },
  { value: 'overcooked', labelKey: 'wasteReasonOvercooked' },
  { value: 'expired', labelKey: 'wasteReasonExpired' },
  { value: 'spoiled', labelKey: 'wasteReasonSpoiled' },
  { value: 'other', labelKey: 'wasteReasonOther' },
];

export function getWasteReasonLabelKey(reason: WasteReason) {
  switch (reason) {
    case 'overcooked':
      return 'wasteReasonOvercooked' as const;
    case 'unsold':
      return 'wasteReasonUnsold' as const;
    case 'expired':
      return 'wasteReasonExpired' as const;
    case 'spoiled':
      return 'wasteReasonSpoiled' as const;
    case 'other':
      return 'wasteReasonOther' as const;
  }
}

export function StaffWasteTab({
  items,
  entries,
  isLoading,
  isSaving,
  errorMessage,
  onLogWaste,
}: StaffWasteTabProps) {
  const { language, t } = useLanguage();
  const [itemId, setItemId] = useState<number>(items[0]?.id ?? 0);
  const [quantity, setQuantity] = useState<number>(1);
  const [reason, setReason] = useState<WasteReason>('unsold');
  const [savedNotice, setSavedNotice] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (itemId === 0 && items.length > 0) {
      setItemId(items[0].id);
    }
  }, [items, itemId]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setValidationError(null);
    if (!itemId || !Number.isInteger(quantity) || quantity <= 0 || quantity > 500) {
      setValidationError(t('wasteValidationError'));
      return;
    }

    const ok = await onLogWaste({ itemId, quantity, reason });
    if (ok) {
      setQuantity(1);
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 3000);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[#17378C]">{t('staffWasteTitle')}</h1>
        <p className="text-sm text-[#5A6275] mt-1">{t('staffWasteHelper')}</p>
      </div>

      {(errorMessage || validationError) && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#C03B2B]/30 bg-[#C03B2B]/5 text-sm text-[#C03B2B]"
        >
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          <span>{validationError ?? errorMessage}</span>
        </div>
      )}

      {savedNotice && (
        <div className="flex items-center gap-2 p-3.5 rounded-2xl border border-[#17378C]/25 bg-[#E9EFFB] text-sm font-semibold text-[#17378C]">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('wasteSavedNotice')}</span>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6 space-y-4"
      >
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="sm:col-span-2">
            <label htmlFor="waste-item" className="block text-sm font-semibold text-[#1B243B] mb-1.5">
              {t('wasteItemLabel')}
            </label>
            <select
              id="waste-item"
              value={itemId}
              onChange={(e) => setItemId(Number(e.target.value))}
              className="w-full min-h-[48px] px-3.5 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] focus:outline-none focus:bg-white focus:border-[#17378C]"
            >
              {items.map((item) => (
                <option key={item.id} value={item.id}>
                  {language === 'hi' ? item.name_hi : item.name_en}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="waste-quantity" className="block text-sm font-semibold text-[#1B243B] mb-1.5">
              {t('wasteQuantityLabel')}
            </label>
            <div className="inline-flex w-full items-center border border-[#E4DDD0] rounded-full bg-[#FAF7F0]">
              <button
                type="button"
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                aria-label={t('decreaseQty')}
                className="min-h-[48px] min-w-[48px] flex items-center justify-center text-[#17378C] hover:bg-[#E9EFFB] rounded-full cursor-pointer"
              >
                <Minus className="w-4 h-4" aria-hidden="true" />
              </button>
              <input
                id="waste-quantity"
                type="number"
                min={1}
                max={500}
                value={quantity}
                onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))}
                className="w-full min-h-[48px] bg-transparent text-center text-base font-bold tabular-nums text-[#1B243B] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setQuantity((q) => Math.min(500, q + 1))}
                aria-label={t('increaseQty')}
                className="min-h-[48px] min-w-[48px] flex items-center justify-center text-[#17378C] hover:bg-[#E9EFFB] rounded-full cursor-pointer"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
          <div>
            <label htmlFor="waste-reason" className="block text-sm font-semibold text-[#1B243B] mb-1.5">
              {t('wasteReasonLabel')}
            </label>
            <select
              id="waste-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value as WasteReason)}
              className="w-full min-h-[48px] px-3.5 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] focus:outline-none focus:bg-white focus:border-[#17378C]"
            >
              {WASTE_REASONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(option.labelKey)}
                </option>
              ))}
            </select>
          </div>

          <button
            type="submit"
            disabled={isSaving || items.length === 0}
            className="w-full min-h-[48px] px-5 py-2.5 rounded-full bg-[#17378C] hover:bg-[#10286B] disabled:opacity-60 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Trash2 className="w-4 h-4" aria-hidden="true" />
            <span>{isSaving ? t('wasteSaving') : t('wasteSaveButton')}</span>
          </button>
        </div>
      </form>

      <section aria-labelledby="today-waste-list" className="space-y-3">
        <h2 id="today-waste-list" className="text-base font-bold text-[#17378C]">
          {t('wasteListHeading')}
        </h2>

        {isLoading && entries.length === 0 ? (
          <div className="h-24 bg-white border border-[#E4DDD0] rounded-3xl animate-pulse" />
        ) : entries.length === 0 ? (
          <div className="bg-white border border-[#E4DDD0] rounded-3xl p-5 text-sm text-[#5A6275]">
            {t('wasteListEmpty')}
          </div>
        ) : (
          <div className="bg-white border border-[#E4DDD0] rounded-3xl divide-y divide-[#E4DDD0] overflow-hidden">
            {entries.map((entry) => (
              <div key={entry.id} className="p-4 sm:p-5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-base font-semibold text-[#1B243B] truncate">
                    {language === 'hi' ? entry.name_hi : entry.name_en}
                  </p>
                  <p className="text-xs text-[#5A6275] mt-0.5">
                    <span>{t(getWasteReasonLabelKey(entry.reason))}</span>
                    {entry.logged_by_name && (
                      <>
                        <span aria-hidden="true"> · </span>
                        <span>
                          {t('wasteLoggedBy')}: {entry.logged_by_name}
                        </span>
                      </>
                    )}
                  </p>
                </div>
                <span className="text-base font-bold text-[#C03B2B] tabular-nums shrink-0">
                  × {entry.quantity}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
