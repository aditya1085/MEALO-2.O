// AI-assisted draft - reviewed by team
// Student cart view with cobalt & warm paper receipt cards, Pay at pickup notice, and order confirmation screen.

import {
  AlertCircle,
  ClipboardList,
  Minus,
  Plus,
  ShoppingBag,
  Trash2,
  UtensilsCrossed,
  Wallet,
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import type { CartLine, OrderNotificationDelivery, OrderRecord } from '../lib/types';
import { DigitalBillPanel } from './DigitalBillPanel';
import { FoodImage } from './FoodImage';

interface StudentCartTabProps {
  cartLines: CartLine[];
  totalAmount: number;
  isPlacing: boolean;
  errorMessage: string | null;
  confirmedOrder: OrderRecord | null;
  confirmedDelivery?: OrderNotificationDelivery | null;
  onChangeQuantity: (itemId: string, delta: number) => void;
  onRemoveItem: (itemId: string) => void;
  onPlaceOrder: () => void;
  onGoToMenu: () => void;
  onTrackOrder: () => void;
}

export function StudentCartTab({
  cartLines,
  totalAmount,
  isPlacing,
  errorMessage,
  confirmedOrder,
  confirmedDelivery,
  onChangeQuantity,
  onRemoveItem,
  onPlaceOrder,
  onGoToMenu,
  onTrackOrder,
}: StudentCartTabProps) {
  const { language, t } = useLanguage();

  if (confirmedOrder) {
    return (
      <div key="confirmed" className="space-y-6 mealo-page-fade">
        <section className="bg-white border border-[#E4DDD0] rounded-3xl p-6 sm:p-8 shadow-[0_2px_10px_rgba(23,55,140,0.05)] space-y-6">
          <div className="flex items-start gap-3.5">
            <svg viewBox="0 0 32 32" className="w-9 h-9 shrink-0 mt-0.5" aria-hidden="true">
              <circle
                cx="16"
                cy="16"
                r="13"
                fill="none"
                stroke="#1B6B4A"
                strokeWidth="2.2"
                className="mealo-check-circle"
              />
              <path
                d="M9.5 16.5 L14 21 L22.5 11.5"
                fill="none"
                stroke="#1B6B4A"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="mealo-check-mark"
              />
            </svg>
            <div>
              <h1 className="text-2xl font-bold text-[#17378C]">{t('orderConfirmedTitle')}</h1>
              <p className="text-sm text-[#5A6275] mt-1">{t('orderConfirmedHelper')}</p>
            </div>
          </div>

          <div className="bg-[#17378C] text-white rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-white/75">{t('orderNumberLabel')}</p>
              <p className="text-3xl font-bold text-white tabular-nums">#{confirmedOrder.order_number}</p>
            </div>
            <div className="text-right">
              <p className="text-xs font-medium text-white/75">{t('cartTotalLabel')}</p>
              <p className="text-2xl font-bold text-[#E5A11E] tabular-nums">₹{confirmedOrder.total_amount}</p>
            </div>
          </div>

          <DigitalBillPanel order={confirmedOrder} delivery={confirmedDelivery} />

          <div className="space-y-3 border-t border-[#E4DDD0] pt-4">
            {confirmedOrder.items.map((line) => {
              const displayName = language === 'hi' ? line.name_hi : line.name_en;
              return (
                <div key={line.id} className="flex items-center justify-between gap-3 text-sm">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-12 shrink-0">
                      <FoodImage src={line.image_path} alt={displayName} compact />
                    </div>
                    <span className="text-[#1B243B] font-medium truncate">
                      {displayName} × {line.quantity}
                    </span>
                  </div>
                  <span className="font-semibold text-[#17378C] tabular-nums shrink-0">
                    ₹{line.unit_price * line.quantity}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="flex items-center gap-2 text-sm text-[#5A6275] border-t border-[#E4DDD0] pt-4">
            <Wallet className="w-4 h-4 text-[#17378C] shrink-0" aria-hidden="true" />
            <span>
              {t('paymentModeLabel')}: <strong className="text-[#1B243B]">{t('payAtPickup')}</strong>
            </span>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 pt-1">
            <button
              type="button"
              onClick={onTrackOrder}
              className="flex-1 min-h-[48px] px-5 py-2.5 rounded-full bg-[#17378C] hover:bg-[#10286B] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <ClipboardList className="w-4 h-4" aria-hidden="true" />
              <span>{t('trackOrderButton')}</span>
            </button>
            <button
              type="button"
              onClick={onGoToMenu}
              className="min-h-[48px] px-5 py-2.5 rounded-full border border-[#E4DDD0] bg-[#FAF7F0] hover:bg-[#E9EFFB] text-[#17378C] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <UtensilsCrossed className="w-4 h-4" aria-hidden="true" />
              <span>{t('orderMoreButton')}</span>
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div key="cart" className="space-y-6 mealo-page-fade">
      <div>
        <h1 className="text-2xl font-bold text-[#17378C]">{t('cartTitle')}</h1>
        <p className="text-sm text-[#5A6275] mt-1">{t('cartHelper')}</p>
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

      {cartLines.length === 0 ? (
        <div className="bg-white border border-[#E4DDD0] rounded-3xl p-6 sm:p-8 space-y-4">
          <p className="text-sm text-[#5A6275]">{t('cartEmpty')}</p>
          <button
            type="button"
            onClick={onGoToMenu}
            className="min-h-[46px] px-5 py-2.5 rounded-full bg-[#17378C] hover:bg-[#10286B] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
          >
            <UtensilsCrossed className="w-4 h-4" aria-hidden="true" />
            <span>{t('goToMenuButton')}</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          {/* Cart Items */}
          <div className="lg:col-span-2 bg-white border border-[#E4DDD0] rounded-3xl divide-y divide-[#E4DDD0]">
            {cartLines.map(({ item, quantity }) => {
              const displayName = language === 'hi' ? item.name_hi : item.name_en;
              return (
                <div key={item.id} className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-16 shrink-0">
                      <FoodImage src={item.image_path} alt={displayName} compact />
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-base font-semibold text-[#1B243B] truncate">{displayName}</h2>
                      <p className="text-xs text-[#5A6275] tabular-nums mt-0.5">
                        ₹{item.price} × {quantity} = <strong className="text-[#17378C]">₹{item.price * quantity}</strong>
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 self-end sm:self-center">
                    <div className="inline-flex items-center rounded-full bg-[#17378C] text-white px-0.5">
                      <button
                        type="button"
                        onClick={() => onChangeQuantity(item.id, -1)}
                        aria-label={`${displayName} -`}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center hover:bg-white/15 rounded-full transition-colors cursor-pointer"
                      >
                        <Minus className="w-4 h-4" aria-hidden="true" />
                      </button>
                      <span
                        key={quantity}
                        className="px-2 text-sm font-bold tabular-nums min-w-[26px] text-center mealo-qty-fade"
                      >
                        {quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => onChangeQuantity(item.id, 1)}
                        aria-label={`${displayName} +`}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center hover:bg-white/15 rounded-full transition-colors cursor-pointer"
                      >
                        <Plus className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => onRemoveItem(item.id)}
                      className="min-h-[44px] px-3.5 py-2 rounded-full border border-[#E4DDD0] bg-[#FAF7F0] hover:bg-[#C03B2B]/5 text-[#C03B2B] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('cartRemove')}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Summary & Checkout Card */}
          <aside className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-[#E4DDD0] pb-3.5">
              <span className="text-sm font-medium text-[#5A6275]">{t('cartTotalLabel')}</span>
              <span className="text-2xl font-bold text-[#17378C] tabular-nums">₹{totalAmount}</span>
            </div>

            <div className="bg-[#E9EFFB] border border-[#CFD9F2] rounded-2xl p-3.5 flex items-start gap-2.5">
              <Wallet className="w-4 h-4 text-[#17378C] mt-0.5 shrink-0" aria-hidden="true" />
              <div className="text-xs">
                <p className="text-[#5A6275]">{t('paymentModeLabel')}</p>
                <p className="font-semibold text-[#17378C] text-sm">{t('payAtPickup')}</p>
              </div>
            </div>

            <button
              type="button"
              disabled={isPlacing}
              onClick={onPlaceOrder}
              className="w-full min-h-[48px] px-5 py-2.5 rounded-full bg-[#17378C] hover:bg-[#10286B] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <ShoppingBag className="w-4 h-4" aria-hidden="true" />
              <span>{isPlacing ? t('placingOrder') : t('placeOrderButton')}</span>
            </button>
          </aside>
        </div>
      )}
    </div>
  );
}
