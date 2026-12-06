// AI-assisted draft - reviewed by team
// Staff walk-in counter order page: pick items, adjust quantities, and save as walk_in with no user.

import { AlertCircle, CheckCircle2, ClipboardCheck, Minus, Plus, PlusSquare } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import type { MenuItem, OrderRecord } from '../lib/types';

interface StaffWalkInTabProps {
  items: MenuItem[];
  isSaving: boolean;
  errorMessage: string | null;
  savedOrder: OrderRecord | null;
  onSaveWalkInOrder: (quantities: Record<number, number>) => Promise<boolean>;
  onResetSaved: () => void;
  onViewQueue: () => void;
}

export function StaffWalkInTab({
  items,
  isSaving,
  errorMessage,
  savedOrder,
  onSaveWalkInOrder,
  onResetSaved,
  onViewQueue,
}: StaffWalkInTabProps) {
  const { language, t } = useLanguage();
  const [quantities, setQuantities] = useState<Record<number, number>>({});

  function changeQty(itemId: number, delta: number) {
    setQuantities((prev) => {
      const next = (prev[itemId] ?? 0) + delta;
      if (next <= 0) {
        const updated = { ...prev };
        delete updated[itemId];
        return updated;
      }
      return { ...prev, [itemId]: Math.min(next, 50) };
    });
  }

  const selectedLines = useMemo(() => {
    return items
      .filter((item) => (quantities[item.id] ?? 0) > 0)
      .map((item) => ({ item, quantity: quantities[item.id] }));
  }, [items, quantities]);

  const totalAmount = useMemo(
    () => selectedLines.reduce((sum, line) => sum + line.item.price * line.quantity, 0),
    [selectedLines]
  );

  async function handleSave() {
    const ok = await onSaveWalkInOrder(quantities);
    if (ok) {
      setQuantities({});
    }
  }

  if (savedOrder) {
    return (
      <div className="space-y-5">
        <section className="bg-white border border-[#E4DDD0] rounded-3xl p-6 sm:p-8 space-y-5">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-7 h-7 text-[#17378C] shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <h1 className="text-2xl font-bold text-[#17378C]">{t('staffWalkInSavedTitle')}</h1>
              <p className="text-sm text-[#5A6275] mt-1">
                {t('orderTypeWalkIn')} · #{savedOrder.id}
              </p>
            </div>
          </div>

          <div className="bg-[#17378C] text-white rounded-2xl p-5 flex items-center justify-between">
            <div>
              <p className="text-xs text-white/75">{t('orderNumberLabel')}</p>
              <p className="text-3xl font-bold text-white tabular-nums">#{savedOrder.id}</p>
            </div>
            <div className="text-right">
              <p className="text-xs text-white/75">{t('cartTotalLabel')}</p>
              <p className="text-2xl font-bold text-[#E5A11E] tabular-nums">₹{savedOrder.total_amount}</p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              onClick={onViewQueue}
              className="flex-1 min-h-[48px] px-5 py-2.5 rounded-full bg-[#17378C] hover:bg-[#10286B] text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <ClipboardCheck className="w-5 h-5" aria-hidden="true" />
              <span>{t('staffWalkInViewQueue')}</span>
            </button>
            <button
              type="button"
              onClick={onResetSaved}
              className="min-h-[48px] px-5 py-2.5 rounded-full border border-[#E4DDD0] bg-[#FAF7F0] hover:bg-[#E9EFFB] text-[#17378C] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <PlusSquare className="w-5 h-5" aria-hidden="true" />
              <span>{t('staffWalkInNewOrder')}</span>
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-[#17378C]">{t('staffWalkInTitle')}</h1>
        <p className="text-sm text-[#5A6275] mt-1">{t('staffWalkInHelper')}</p>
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

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        <div className="lg:col-span-2 bg-white border border-[#E4DDD0] rounded-3xl divide-y divide-[#E4DDD0] overflow-hidden">
          {items.map((item) => {
            const isSoldOut = item.is_available === 0;
            const qty = quantities[item.id] ?? 0;
            const displayName = language === 'hi' ? item.name_hi : item.name_en;

            return (
              <div
                key={item.id}
                className={`p-4 sm:p-5 flex items-center justify-between gap-3 ${isSoldOut ? 'bg-[#F3EFE6] opacity-70' : ''}`}
              >
                <div className="min-w-0">
                  <p className="text-base font-semibold text-[#1B243B] truncate">{displayName}</p>
                  <p className="text-sm text-[#17378C] font-semibold tabular-nums">
                    ₹{item.price}
                    {isSoldOut && <span className="text-[#C03B2B] ml-2">· {t('soldOut')}</span>}
                  </p>
                </div>

                {isSoldOut ? (
                  <button
                    type="button"
                    disabled
                    className="min-h-[48px] px-4 py-2 rounded-full border border-[#D4CCC0] bg-[#E6E0D4] text-[#5A6275] text-xs font-semibold cursor-not-allowed"
                  >
                    {t('soldOut')}
                  </button>
                ) : qty > 0 ? (
                  <div className="inline-flex items-center rounded-full bg-[#17378C] text-white px-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => changeQty(item.id, -1)}
                      aria-label={`${displayName} -`}
                      className="min-h-[48px] min-w-[48px] flex items-center justify-center hover:bg-white/15 rounded-full cursor-pointer"
                    >
                      <Minus className="w-5 h-5" aria-hidden="true" />
                    </button>
                    <span className="px-3 text-base font-bold tabular-nums min-w-[32px] text-center">{qty}</span>
                    <button
                      type="button"
                      onClick={() => changeQty(item.id, 1)}
                      aria-label={`${displayName} +`}
                      className="min-h-[48px] min-w-[48px] flex items-center justify-center hover:bg-white/15 rounded-full cursor-pointer"
                    >
                      <Plus className="w-5 h-5" aria-hidden="true" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => changeQty(item.id, 1)}
                    className="min-h-[48px] px-5 py-2 rounded-full bg-[#17378C] hover:bg-[#10286B] text-white text-sm font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" aria-hidden="true" />
                    <span>{t('addButton')}</span>
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <aside className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6 space-y-4">
          {selectedLines.length === 0 ? (
            <p className="text-sm text-[#5A6275]">{t('staffWalkInSelectHint')}</p>
          ) : (
            <div className="space-y-2 border-b border-[#E4DDD0] pb-3.5">
              {selectedLines.map(({ item, quantity }) => (
                <div key={item.id} className="flex items-center justify-between text-sm">
                  <span className="text-[#1B243B]">
                    {language === 'hi' ? item.name_hi : item.name_en} × {quantity}
                  </span>
                  <span className="font-semibold text-[#17378C] tabular-nums">₹{item.price * quantity}</span>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-[#5A6275]">{t('cartTotalLabel')}</span>
            <span className="text-2xl font-bold text-[#17378C] tabular-nums">₹{totalAmount}</span>
          </div>

          <button
            type="button"
            disabled={isSaving || selectedLines.length === 0}
            onClick={() => void handleSave()}
            className="w-full min-h-[52px] px-5 py-3 rounded-full bg-[#E5A11E] hover:bg-[#D18F14] disabled:opacity-50 text-[#1B243B] text-base font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <PlusSquare className="w-5 h-5" aria-hidden="true" />
            <span>{isSaving ? t('staffWalkInSaving') : t('staffWalkInSaveButton')}</span>
          </button>
        </aside>
      </div>
    </div>
  );
}
