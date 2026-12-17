// Student cart & checkout with live Exact-Amount Direct UPI QR Scanner, verified Canteen Bank Details, Pay at Counter option, and confirmed receipt.

import {
  AlertCircle,
  AlertTriangle,
  Banknote,
  Building2,
  CheckCircle2,
  ClipboardList,
  Clock,
  Flame,
  Minus,
  Plus,
  QrCode,
  ShieldCheck,
  Trash2,
  UtensilsCrossed,
  Zap,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { getPaymentMethodText } from '../lib/firestoreApi';
import {
  computeCartLiveEta,
  computeLiveRemainingFromIso,
  computeOrderPrepSummary,
  formatClockTime,
  formatOrderEstimatedPrep,
  formatPrepTimeBadge,
  inferMenuItemMeta,
} from '../lib/menuDefaults';
import type {
  CartLine,
  MerchantSettlementAccount,
  OrderNotificationDelivery,
  OrderQueueInsight,
  OrderRecord,
  PaymentConfig,
  QueueLoadSummary,
} from '../lib/types';
import { DigitalBillPanel } from './DigitalBillPanel';
import { FoodImage } from './FoodImage';
import { PaymentQrDisplay } from './PaymentQrDisplay';

interface StudentCartTabProps {
  cartLines: CartLine[];
  totalAmount: number;
  paymentConfig: PaymentConfig | null;
  queueLoad?: QueueLoadSummary | null;
  insightsByOrderNumber?: Record<string, OrderQueueInsight>;
  isPlacing: boolean;
  isConfirmingUpi: boolean;
  errorMessage: string | null;
  activeOrder: OrderRecord | null;
  activeDelivery?: OrderNotificationDelivery | null;
  onChangeQuantity: (itemId: string, delta: number) => void;
  onRemoveItem: (itemId: string) => void;
  onRemoveUnavailableItems?: () => void;
  onPlaceOrder: (params: { paymentMethod: 'upi' | 'cash_counter' }) => void;
  onConfirmUpiPayment: (order: OrderRecord, utr: string) => void;
  onGoToMenu: () => void;
  onTrackOrder: () => void;
}

const UTR_CLEAN_RE = /[^A-Za-z0-9_-]/g;

function SettlementAccountCard({
  merchant,
  upiReady,
  heading,
}: {
  merchant: MerchantSettlementAccount;
  upiReady: boolean;
  heading: string;
}) {
  const { t } = useLanguage();
  return (
    <div className="rounded-2xl border border-[#17378C]/20 bg-[#F4F7FD] p-3.5 space-y-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-bold text-[#17378C]">
          <Building2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{heading}</span>
        </span>
        {upiReady && (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1B6B4A]">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{t('directUpiActiveLabel')}</span>
          </span>
        )}
      </div>

      <div className="border-t border-[#17378C]/10 pt-2 space-y-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[#5A6275]">{t('accountHolderLabel')}</span>
          <strong className="text-[#1B243B] text-right">{merchant.account_holder_name}</strong>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[#5A6275]">{t('bankDetailsLabel')}</span>
          <span className="font-semibold text-[#1B243B] tabular-nums text-right">
            {merchant.bank_name}
            {merchant.branch_name ? ` (${merchant.branch_name})` : ''} · •••• {merchant.account_last4}
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[#5A6275]">{t('ifscLabel')}</span>
          <span className="font-semibold text-[#1B243B] tabular-nums">
            {merchant.ifsc_code} ·{' '}
            {merchant.account_type === 'savings' ? t('accountTypeSavings') : t('accountTypeCurrent')}
          </span>
        </div>
        {merchant.upi_id && (
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[#5A6275]">{t('counterUpiLabel')}</span>
            <span className="font-semibold text-[#17378C] tabular-nums select-all">
              {merchant.upi_id}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export function StudentCartTab({
  cartLines,
  totalAmount,
  paymentConfig,
  queueLoad = null,
  insightsByOrderNumber,
  isPlacing,
  isConfirmingUpi,
  errorMessage,
  activeOrder,
  activeDelivery,
  onChangeQuantity,
  onRemoveItem,
  onRemoveUnavailableItems,
  onPlaceOrder,
  onConfirmUpiPayment,
  onGoToMenu,
  onTrackOrder,
}: StudentCartTabProps) {
  const { language, t } = useLanguage();
  const [selectedMethod, setSelectedMethod] = useState<'upi' | 'cash_counter'>('upi');
  const [utrInput, setUtrInput] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 10000);
    return () => window.clearInterval(timer);
  }, []);

  const upiReady = Boolean(paymentConfig?.upiReady);
  const merchant = paymentConfig?.merchant ?? null;

  const unavailableCartLines = cartLines.filter(
    (line) => line.item.is_available === 0 || Boolean(line.item.out_of_stock)
  );
  const cartPrepSummary = computeOrderPrepSummary(
    cartLines.map((line) => ({
      item_type: line.item.item_type,
      prep_time_minutes: line.item.prep_time_minutes,
      name_en: line.item.name_en,
      quantity: line.quantity,
    }))
  );
  const totalCartUnits = cartLines.reduce((sum, line) => sum + line.quantity, 0);
  const cartLiveEta = computeCartLiveEta(
    cartPrepSummary.estimatedPrepMinutes,
    cartPrepSummary.hasMadeToOrder,
    totalCartUnits,
    queueLoad?.estimatedQueueWaitMinutes ?? 0,
    nowMs
  );

  function handleUtrSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeOrder) return;
    const cleaned = utrInput.trim().replace(UTR_CLEAN_RE, '');
    if (cleaned.length > 0 && cleaned.length < 6) return;
    onConfirmUpiPayment(activeOrder, cleaned);
  }

  // Step 2: Order reserved (NOT confirmed yet), waiting for Direct UPI confirmation or Counter Cash confirmation.
  if (activeOrder && activeOrder.status === 'pending_payment') {
    const isCounterOrder = activeOrder.payment_method === 'cash_counter';
    const cleanUtr = utrInput.trim().replace(UTR_CLEAN_RE, '');
    const utrInvalidPartial = cleanUtr.length > 0 && cleanUtr.length < 6;

    return (
      <div key="payment-pending" className="space-y-6 mealo-page-fade">
        <section className="bg-white border-2 border-[#E5A11E] rounded-3xl p-6 sm:p-8 shadow-[0_4px_18px_rgba(229,161,30,0.12)] space-y-6">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-full bg-[#FFF3D6] text-[#B77911] flex items-center justify-center shrink-0 mt-0.5">
              <AlertTriangle className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-[#1B243B]">{t('paymentPendingTitle')}</h1>
              <p className="text-sm text-[#5A6275] mt-1">
                {isCounterOrder ? t('paymentCashCounterPendingTitle') : t('upiInstantConfirmHint')}
              </p>
            </div>
          </div>

          {/* Token & Exact Payable Amount Header */}
          <div className="bg-[#17378C] text-white rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-white/75">{t('orderNumberLabel')}</p>
              <p className="text-3xl font-bold text-white tabular-nums">#{activeOrder.order_number}</p>
              <p className="text-xs font-bold text-[#E5A11E] mt-1">{t('orderNotConfirmedBadge')}</p>
            </div>
            <div className="text-right">
              <p className="text-xs font-medium text-white/75">{t('cartTotalLabel')}</p>
              <p className="text-2xl font-bold text-[#E5A11E] tabular-nums">
                ₹{activeOrder.total_amount}
              </p>
              <p className="text-xs text-white/80 mt-1">
                {getPaymentMethodText(activeOrder.payment_method, language)}
              </p>
            </div>
          </div>

          {/* Estimated Preparation Time banner with Live Clock Target */}
          {(() => {
            const fallbackPrep = computeOrderPrepSummary(activeOrder.items);
            const hasMade = activeOrder.has_made_to_order ?? fallbackPrep.hasMadeToOrder;
            const estMins =
              typeof activeOrder.estimated_prep_minutes === 'number'
                ? activeOrder.estimated_prep_minutes
                : fallbackPrep.estimatedPrepMinutes;
            const activeUnits = activeOrder.items.reduce((s, l) => s + l.quantity, 0);
            const projected = computeCartLiveEta(
              estMins,
              hasMade,
              activeUnits,
              queueLoad?.estimatedQueueWaitMinutes ?? 0,
              nowMs
            );
            return (
              <div
                className={`rounded-2xl border px-4 py-3 flex items-start gap-2.5 text-xs ${
                  hasMade
                    ? 'bg-[#FFF9ED] border-[#E5A11E]/50 text-[#8C5308]'
                    : 'bg-[#EEF6F2] border-[#1B6B4A]/25 text-[#14583B]'
                }`}
              >
                <Clock className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="font-bold text-sm tabular-nums">
                    {t('etaReadyByPrefix')} ~{formatClockTime(projected.readyAtMs, language)} ·{' '}
                    {formatOrderEstimatedPrep(projected.totalMinutes, true, language)}
                  </p>
                  <p className="opacity-85 mt-0.5">
                    {queueLoad && queueLoad.activeOrdersCount > 0
                      ? `${queueLoad.activeOrdersCount} ${t('etaQueueLoadSuffix')} (+${queueLoad.estimatedQueueWaitMinutes} min) · `
                      : ''}
                    {t('prepTimeDisclaimer')}
                  </p>
                </div>
              </div>
            );
          })()}

          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#C03B2B]/30 bg-[#C03B2B]/5 text-sm text-[#C03B2B]"
            >
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          {merchant && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-start">
              {/* Exact-Amount UPI QR Scanner */}
              <PaymentQrDisplay
                merchant={merchant}
                amount={activeOrder.total_amount}
                orderNumber={activeOrder.order_number}
              />

              {/* Right column: UPI UTR confirmation or Counter Cash instructions */}
              <div className="space-y-4">
                {isCounterOrder ? (
                  <div className="bg-[#FFF3D6] border border-[#E5A11E]/50 rounded-2xl p-4 space-y-2 text-sm text-[#9A630A]">
                    <p className="font-bold flex items-center gap-1.5">
                      <Banknote className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>{t('paymentCashCounterPendingTitle')}</span>
                    </p>
                    <p className="text-xs leading-relaxed">
                      {t('paymentCashCounterPendingHelper').replace(
                        '#',
                        `#${activeOrder.order_number}`
                      )}
                    </p>
                  </div>
                ) : null}

                {upiReady ? (
                  <form
                    onSubmit={handleUtrSubmit}
                    className="bg-[#FAF7F0] border border-[#E4DDD0] rounded-2xl p-4 space-y-3"
                  >
                    <div className="flex items-start gap-2">
                      <CheckCircle2
                        className="w-4 h-4 text-[#1B6B4A] mt-0.5 shrink-0"
                        aria-hidden="true"
                      />
                      <div>
                        <p className="text-sm font-bold text-[#17378C]">
                          {isCounterOrder ? t('upiSwitchPayNowHeading') : t('upiConfirmStepTitle')}
                        </p>
                        <p className="text-xs text-[#5A6275] mt-0.5 leading-relaxed">
                          {t('upiInstantConfirmHint')}
                        </p>
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="checkout-upi-utr"
                        className="block text-xs font-bold text-[#1B243B] mb-1"
                      >
                        {t('upiOptionalUtrLabel')}
                      </label>
                      <input
                        id="checkout-upi-utr"
                        type="text"
                        maxLength={35}
                        value={utrInput}
                        onChange={(e) => setUtrInput(e.target.value.replace(UTR_CLEAN_RE, ''))}
                        placeholder={t('upiOptionalUtrPlaceholder')}
                        className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-white border border-[#E4DDD0] rounded-xl text-[#1B243B] placeholder:text-[#5A6275]/60 focus:outline-none focus:border-[#17378C] tabular-nums"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={isConfirmingUpi || utrInvalidPartial}
                      className="w-full min-h-[48px] px-5 py-2.5 rounded-full bg-[#1B6B4A] hover:bg-[#15563B] disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                      <span>
                        {isConfirmingUpi
                          ? t('confirmingUpiPayment')
                          : `${t('confirmUpiPaymentButton')}₹${activeOrder.total_amount}`}
                      </span>
                    </button>
                  </form>
                ) : (
                  <div className="rounded-2xl border border-[#E5A11E]/50 bg-[#FFF9ED] px-4 py-3 text-xs text-[#9A630A]">
                    {t('upiNotConfiguredNotice')}
                  </div>
                )}

                <SettlementAccountCard
                  merchant={merchant}
                  upiReady={upiReady}
                  heading={t('payingToHeading')}
                />
              </div>
            </div>
          )}

          <DigitalBillPanel
            order={activeOrder}
            delivery={activeDelivery}
            merchant={merchant}
          />

          <div className="flex flex-col sm:flex-row gap-3 pt-1">
            <button
              type="button"
              onClick={onTrackOrder}
              className="flex-1 min-h-[46px] px-5 py-2.5 rounded-full bg-[#17378C] hover:bg-[#10286B] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <ClipboardList className="w-4 h-4" aria-hidden="true" />
              <span>{t('trackOrderButton')}</span>
            </button>
            <button
              type="button"
              onClick={onGoToMenu}
              className="min-h-[46px] px-5 py-2.5 rounded-full border border-[#E4DDD0] bg-[#FAF7F0] hover:bg-[#E9EFFB] text-[#17378C] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <UtensilsCrossed className="w-4 h-4" aria-hidden="true" />
              <span>{t('orderMoreButton')}</span>
            </button>
          </div>
        </section>
      </div>
    );
  }

  // Step 3: Payment Confirmed & Order Sent to Kitchen!
  if (activeOrder) {
    return (
      <div key="confirmed" className="space-y-6 mealo-page-fade">
        <section className="bg-white border border-[#E4DDD0] rounded-3xl p-6 sm:p-8 shadow-[0_2px_12px_rgba(23,55,140,0.06)] space-y-6">
          <div className="flex items-start gap-3.5">
            <CheckCircle2 className="w-7 h-7 text-[#1B6B4A] shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <h1 className="text-2xl font-bold text-[#17378C]">{t('orderConfirmedTitle')}</h1>
              <p className="text-sm text-[#5A6275] mt-1">{t('paymentConfirmedSuccessNotice')}</p>
            </div>
          </div>

          <div className="bg-[#17378C] text-white rounded-2xl p-5 flex items-center justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-white/75">{t('orderNumberLabel')}</p>
              <p className="text-3xl font-bold text-white tabular-nums">#{activeOrder.order_number}</p>
            </div>
            <div className="text-right">
              <p className="text-xs font-medium text-white/75">{t('cartTotalLabel')}</p>
              <p className="text-2xl font-bold text-[#E5A11E] tabular-nums">
                ₹{activeOrder.total_amount}
              </p>
            </div>
          </div>

          {/* Order Confirmation Preparation Time Banner (Clock-Anchored) */}
          {(() => {
            const fallbackPrep = computeOrderPrepSummary(activeOrder.items);
            const hasMade = activeOrder.has_made_to_order ?? fallbackPrep.hasMadeToOrder;
            const estMins =
              typeof activeOrder.estimated_prep_minutes === 'number'
                ? activeOrder.estimated_prep_minutes
                : fallbackPrep.estimatedPrepMinutes;
            const insight = insightsByOrderNumber?.[activeOrder.order_number];
            const liveRem = computeLiveRemainingFromIso(
              insight?.estimatedReadyAt,
              insight?.etaMinutes ?? estMins,
              nowMs
            );
            const readyClock = formatClockTime(liveRem.readyAtMs, language);

            return (
              <div
                className={`rounded-2xl border px-4 py-3.5 flex items-start gap-3 ${
                  hasMade
                    ? 'bg-[#FFF9ED] border-[#E5A11E]/50 text-[#8C5308]'
                    : 'bg-[#EEF6F2] border-[#1B6B4A]/30 text-[#14583B]'
                }`}
              >
                <Clock className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider opacity-80">
                    {t('liveEtaPrefix')}
                  </p>
                  <p className="text-base font-bold tabular-nums mt-0.5">
                    {t('etaReadyByPrefix')} ~{readyClock} ·{' '}
                    {liveRem.remainingMinutes > 0
                      ? `${liveRem.remainingMinutes} ${t('etaMinLeftSuffix')}`
                      : t('etaFinishingSoon')}
                  </p>
                  <p className="text-xs opacity-85 mt-1">
                    {insight && insight.fifoPosition > 0
                      ? `${t('queuePositionLabel')} #${insight.fifoPosition} · `
                      : ''}
                    {t('prepTimeDisclaimer')}
                  </p>
                </div>
              </div>
            );
          })()}

          <DigitalBillPanel
            order={activeOrder}
            delivery={activeDelivery}
            merchant={merchant}
          />

          <div className="space-y-3 border-t border-[#E4DDD0] pt-4">
            {activeOrder.items.map((line) => {
              const displayName = language === 'hi' ? line.name_hi : line.name_en;
              const inferred = inferMenuItemMeta(line.name_en);
              const itemType = line.item_type ?? inferred.item_type;
              const prepMins =
                typeof line.prep_time_minutes === 'number'
                  ? line.prep_time_minutes
                  : inferred.prep_time_minutes;
              const isMade = itemType === 'made_to_order';

              return (
                <div key={line.id} className="flex items-center justify-between gap-3 text-sm">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-12 shrink-0">
                      <FoodImage src={line.image_path} alt={displayName} compact />
                    </div>
                    <div className="min-w-0">
                      <span className="block text-[#1B243B] font-medium truncate">
                        {displayName} × {line.quantity}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-semibold mt-0.5 ${
                          isMade ? 'text-[#8C5308]' : 'text-[#14583B]'
                        }`}
                      >
                        {isMade ? (
                          <Flame className="w-3 h-3 shrink-0" aria-hidden="true" />
                        ) : (
                          <Zap className="w-3 h-3 shrink-0" aria-hidden="true" />
                        )}
                        <span>
                          {isMade ? t('badgeMadeToOrder') : t('badgeReadyToServe')} ·{' '}
                          {formatPrepTimeBadge(itemType, prepMins, language)}
                        </span>
                      </span>
                    </div>
                  </div>
                  <span className="font-semibold text-[#17378C] tabular-nums shrink-0">
                    ₹{line.unit_price * line.quantity}
                  </span>
                </div>
              );
            })}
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

  // Step 1: Cart Review, Live Exact-Amount UPI QR Scanner, and Pay via UPI vs Pay at Counter Selection
  const hasUnavailableItems = unavailableCartLines.length > 0;
  const primaryDisabled =
    isPlacing ||
    isConfirmingUpi ||
    hasUnavailableItems ||
    (selectedMethod === 'upi' && !upiReady);

  return (
    <div key="cart" className="space-y-6 mealo-page-fade">
      <div>
        <h1 className="text-2xl font-bold text-[#17378C]">{t('cartTitle')}</h1>
        <p className="text-sm text-[#5A6275] mt-1">{t('cartHelper')}</p>
      </div>

      {hasUnavailableItems && (
        <div
          role="alert"
          className="rounded-2xl border-2 border-[#C03B2B]/50 bg-[#FDECEC] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 text-[#A32A1C]">
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="text-sm font-bold">{t('cartUnavailableBannerTitle')}</p>
              <p className="text-xs mt-0.5 leading-relaxed">
                {t('cartUnavailableBannerBody')}{' '}
                <strong>
                  (
                  {unavailableCartLines
                    .map((line) => (language === 'hi' ? line.item.name_hi : line.item.name_en))
                    .join(', ')}
                  )
                </strong>
              </p>
            </div>
          </div>
          {onRemoveUnavailableItems && (
            <button
              type="button"
              onClick={onRemoveUnavailableItems}
              className="self-start sm:self-center min-h-[40px] px-4 py-2 rounded-full bg-[#C03B2B] hover:bg-[#A32A1C] text-white text-xs font-bold whitespace-nowrap cursor-pointer shrink-0"
            >
              {t('cartRemoveUnavailableButton')}
            </button>
          )}
        </div>
      )}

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
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Cart Items */}
          <div className="lg:col-span-7 bg-white border border-[#E4DDD0] rounded-3xl divide-y divide-[#E4DDD0] overflow-hidden">
            {cartLines.map(({ item, quantity }) => {
              const displayName = language === 'hi' ? item.name_hi : item.name_en;
              const isOutOfStock = Boolean(item.out_of_stock) || item.is_available === 0;
              const isMadeToOrder = item.item_type === 'made_to_order';

              return (
                <div
                  key={item.id}
                  className={`p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
                    isOutOfStock ? 'bg-[#FDF4F3]' : ''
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
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h2
                          className={`text-base font-semibold truncate ${
                            isOutOfStock ? 'text-[#5A6275] line-through' : 'text-[#1B243B]'
                          }`}
                        >
                          {displayName}
                        </h2>
                        {isOutOfStock && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#C03B2B] text-white">
                            {t('outOfStockBadge')}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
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
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#5A6275] tabular-nums">
                          <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                          <span>
                            {formatPrepTimeBadge(item.item_type, item.prep_time_minutes, language)}
                          </span>
                        </span>
                      </div>

                      {isOutOfStock ? (
                        <p className="text-xs font-semibold text-[#C03B2B]">
                          {t('itemCurrentlyUnavailableMsg')}
                        </p>
                      ) : (
                        <p className="text-xs text-[#5A6275] tabular-nums">
                          ₹{item.price} × {quantity} ={' '}
                          <strong className="text-[#17378C]">₹{item.price * quantity}</strong>
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 self-end sm:self-center">
                    <div
                      className={`inline-flex items-center rounded-full px-0.5 ${
                        isOutOfStock ? 'bg-[#D4CCC0] text-[#5A6275]' : 'bg-[#17378C] text-white'
                      }`}
                    >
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
                        disabled={isOutOfStock}
                        onClick={() => onChangeQuantity(item.id, 1)}
                        aria-label={`${displayName} +`}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center hover:bg-white/15 disabled:opacity-40 rounded-full transition-colors cursor-pointer disabled:cursor-not-allowed"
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

          {/* Checkout Summary, Live Direct UPI QR Scanner, and Payment Method */}
          <aside className="lg:col-span-5 bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-[#E4DDD0] pb-3.5">
              <span className="text-sm font-medium text-[#5A6275]">{t('cartTotalLabel')}</span>
              <span className="text-2xl font-bold text-[#17378C] tabular-nums">₹{totalAmount}</span>
            </div>

            {/* Real-Time Clock Estimated Order Preparation Time Card */}
            <div
              className={`rounded-2xl border p-3.5 space-y-1 ${
                cartPrepSummary.hasMadeToOrder || (queueLoad && queueLoad.estimatedQueueWaitMinutes > 0)
                  ? 'bg-[#FFF9ED] border-[#E5A11E]/50 text-[#8C5308]'
                  : 'bg-[#EEF6F2] border-[#1B6B4A]/25 text-[#14583B]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold">
                  <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{t('etaReadyByPrefix')}</span>
                </span>
                <span className="text-xs sm:text-sm font-bold tabular-nums text-right">
                  ~{formatClockTime(cartLiveEta.readyAtMs, language)} ({cartLiveEta.totalMinutes} min)
                </span>
              </div>
              {queueLoad && queueLoad.activeOrdersCount > 0 && (
                <p className="text-[11px] font-semibold tabular-nums">
                  {queueLoad.activeOrdersCount} {t('etaQueueLoadSuffix')} (+{queueLoad.estimatedQueueWaitMinutes} min)
                </p>
              )}
              <p className="text-[11px] opacity-85 leading-snug">{t('prepTimeDisclaimer')}</p>
            </div>

            {/* Payment Method Selector */}
            <div className="space-y-2">
              <p className="text-xs font-bold text-[#17378C]">{t('paymentMethodTitle')}</p>
              <div className="space-y-2" role="radiogroup" aria-label={t('paymentMethodTitle')}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={selectedMethod === 'upi'}
                  onClick={() => setSelectedMethod('upi')}
                  className={`w-full text-left rounded-2xl border p-3.5 flex items-start gap-2.5 transition-colors cursor-pointer ${
                    selectedMethod === 'upi'
                      ? 'bg-[#E9EFFB] border-[#17378C] text-[#17378C]'
                      : 'bg-[#FAF7F0] border-[#E4DDD0] text-[#1B243B] hover:bg-[#E9EFFB]/50'
                  }`}
                >
                  <QrCode className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block text-sm font-bold leading-tight">
                      {t('paymentMethodDirectUpi')}
                    </span>
                    <span className="block text-[11px] text-[#5A6275] mt-0.5">
                      {t('paymentMethodDirectUpiDesc')}
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={selectedMethod === 'cash_counter'}
                  onClick={() => setSelectedMethod('cash_counter')}
                  className={`w-full text-left rounded-2xl border p-3.5 flex items-start gap-2.5 transition-colors cursor-pointer ${
                    selectedMethod === 'cash_counter'
                      ? 'bg-[#E9EFFB] border-[#17378C] text-[#17378C]'
                      : 'bg-[#FAF7F0] border-[#E4DDD0] text-[#1B243B] hover:bg-[#E9EFFB]/50'
                  }`}
                >
                  <Banknote className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block text-sm font-bold leading-tight">
                      {t('paymentMethodCashCounter')}
                    </span>
                    <span className="block text-[11px] text-[#5A6275] mt-0.5">
                      {t('paymentMethodCashCounterDesc')}
                    </span>
                  </span>
                </button>
              </div>
            </div>

            {/* Live Exact-Amount UPI QR Code right on the Checkout page */}
            {selectedMethod === 'upi' && merchant && (
              <PaymentQrDisplay merchant={merchant} amount={totalAmount} compact />
            )}

            {selectedMethod === 'upi' && !upiReady && (
              <div className="bg-[#FFF9ED] border border-[#E5A11E]/50 rounded-2xl p-3 flex items-start gap-2 text-xs text-[#9A630A]">
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                <p className="leading-snug">{t('upiNotConfiguredNotice')}</p>
              </div>
            )}

            {merchant && (
              <SettlementAccountCard
                merchant={merchant}
                upiReady={upiReady}
                heading={t('payingToHeading')}
              />
            )}

            <div className="bg-[#FAF7F0] border border-[#E4DDD0] rounded-2xl p-3 flex items-start gap-2 text-xs text-[#5A6275]">
              <ShieldCheck className="w-4 h-4 mt-0.5 text-[#17378C] shrink-0" aria-hidden="true" />
              <p className="leading-snug">{t('upiInstantPayReadyNote')}</p>
            </div>

            <button
              type="button"
              disabled={primaryDisabled}
              onClick={() => {
                setUtrInput('');
                onPlaceOrder({ paymentMethod: selectedMethod });
              }}
              className={`w-full min-h-[50px] px-5 py-2.5 rounded-full disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:cursor-not-allowed ${
                selectedMethod === 'upi'
                  ? 'bg-[#1B6B4A] hover:bg-[#15563B]'
                  : 'bg-[#17378C] hover:bg-[#10286B]'
              }`}
            >
              {selectedMethod === 'upi' ? (
                <QrCode className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Banknote className="w-4 h-4" aria-hidden="true" />
              )}
              <span>
                {isPlacing
                  ? t('placingOrder')
                  : selectedMethod === 'upi'
                    ? `${t('proceedDirectUpiButton')}₹${totalAmount}`
                    : t('reservePayAtCounterButton')}
              </span>
            </button>
          </aside>
        </div>
      )}
    </div>
  );
}
