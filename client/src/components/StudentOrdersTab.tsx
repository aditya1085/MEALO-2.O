// Student order tracking tab: unpaid/active orders on top with Exact-Amount Direct UPI QR Scanner & UTR confirmation, past orders below.

import {
  AlertCircle,
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Clock,
  Flame,
  QrCode,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  UtensilsCrossed,
  XCircle,
  Zap,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { getPaymentMethodText, isPendingServerOrder } from '../lib/firestoreApi';
import {
  computeLiveRemainingFromIso,
  computeOrderPrepSummary,
  formatClockTime,
  formatOrderEstimatedPrep,
  formatPrepTimeBadge,
  inferMenuItemMeta,
} from '../lib/menuDefaults';
import type {
  OrderQueueInsight,
  OrderRecord,
  OrderRefundRecord,
  OrderStatus,
  PaymentConfig,
  QueueLoadSummary,
  TrayLeftoverLevel,
  TrayReturnRecord,
} from '../lib/types';
import { DigitalBillPanel } from './DigitalBillPanel';
import { FoodImage } from './FoodImage';
import { OrderProgressBar } from './OrderProgressBar';
import { PaymentQrDisplay } from './PaymentQrDisplay';

interface StudentOrdersTabProps {
  orders: OrderRecord[];
  paymentConfig: PaymentConfig | null;
  isLoading: boolean;
  errorMessage: string | null;
  cancellingId: string | null;
  confirmingOrderId: string | null;
  trackedOrderNumber?: string | null;
  trayReturnsByOrderId: Record<string, TrayReturnRecord>;
  returningTrayOrderId: string | null;
  insightsByOrderNumber?: Record<string, OrderQueueInsight>;
  refundsByOrderNumber?: Record<string, OrderRefundRecord>;
  queueLoad?: QueueLoadSummary | null;
  onReturnTray: (
    order: OrderRecord,
    payload: { leftoverLevel: TrayLeftoverLevel; notes: string }
  ) => Promise<boolean>;
  onRefresh: () => void;
  onConfirmUpiPayment: (order: OrderRecord, utr: string) => void;
  onCancelOrder: (orderId: string) => void;
  onGoToMenu: () => void;
}

const UTR_CLEAN_RE = /[^A-Za-z0-9_-]/g;

function getStatusTextClass(status: OrderStatus): string {
  switch (status) {
    case 'pending_payment':
      return 'text-[#B77911]';
    case 'received':
      return 'text-[#5A6275]';
    case 'preparing':
      return 'text-[#B77911]';
    case 'ready':
      return 'text-[#1B6B4A]';
    case 'collected':
      return 'text-[#17378C]';
    case 'cancelled':
      return 'text-[#C03B2B]';
  }
}

function getStatusLabelKey(status: OrderStatus) {
  switch (status) {
    case 'pending_payment':
      return 'statusPendingPayment' as const;
    case 'received':
      return 'statusReceived' as const;
    case 'preparing':
      return 'statusPreparing' as const;
    case 'ready':
      return 'statusReady' as const;
    case 'collected':
      return 'statusCollected' as const;
    case 'cancelled':
      return 'statusCancelled' as const;
  }
}

function formatTimestamp(sqliteTimestamp: string, locale: 'en' | 'hi'): string {
  const iso = sqliteTimestamp.includes('T')
    ? sqliteTimestamp
    : `${sqliteTimestamp.replace(' ', 'T')}Z`;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return sqliteTimestamp;
  }
  return date.toLocaleString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function StudentOrdersTab({
  orders,
  paymentConfig,
  isLoading,
  errorMessage,
  cancellingId,
  confirmingOrderId,
  trackedOrderNumber = null,
  trayReturnsByOrderId,
  returningTrayOrderId,
  insightsByOrderNumber,
  refundsByOrderNumber,
  onReturnTray,
  onRefresh,
  onConfirmUpiPayment,
  onCancelOrder,
  onGoToMenu,
}: StudentOrdersTabProps) {
  const { language, t } = useLanguage();
  const [confirmingCancelId, setConfirmingCancelId] = useState<string | null>(null);
  const [utrByOrderId, setUtrByOrderId] = useState<Record<string, string>>({});
  const [leftoverByOrderId, setLeftoverByOrderId] = useState<Record<string, TrayLeftoverLevel>>({});
  const [trayNotesByOrderId, setTrayNotesByOrderId] = useState<Record<string, string>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const cardRefs = useRef<Map<string, HTMLElement>>(new Map());
  const scrolledOrderRef = useRef<string | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 10000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!trackedOrderNumber) {
      scrolledOrderRef.current = null;
      return;
    }
    if (scrolledOrderRef.current === trackedOrderNumber) return;
    const targetEl = cardRefs.current.get(trackedOrderNumber);
    if (targetEl) {
      scrolledOrderRef.current = trackedOrderNumber;
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [trackedOrderNumber, orders]);

  const upiReady = Boolean(paymentConfig?.upiReady);
  const merchant = paymentConfig?.merchant ?? null;

  const currentOrders = orders.filter(
    (o) =>
      o.status === 'pending_payment' ||
      o.status === 'received' ||
      o.status === 'preparing' ||
      o.status === 'ready'
  );
  const pastOrders = orders.filter((o) => o.status === 'collected' || o.status === 'cancelled');

  function handleInlineUtrSubmit(event: FormEvent<HTMLFormElement>, order: OrderRecord) {
    event.preventDefault();
    const cleaned = (utrByOrderId[order.id] ?? '').trim().replace(UTR_CLEAN_RE, '');
    if (cleaned.length > 0 && cleaned.length < 6) return;
    onConfirmUpiPayment(order, cleaned);
  }

  function renderOrderCard(order: OrderRecord, isCurrent: boolean) {
    const isPendingPayment = order.status === 'pending_payment';
    const isTracked = Boolean(trackedOrderNumber && order.order_number === trackedOrderNumber);
    const canCancel =
      order.status === 'pending_payment' ||
      (order.status === 'received' && !isPendingServerOrder(order.id));
    const isConfirmingCancel = confirmingCancelId === order.id;
    const isCancelling = cancellingId === order.id;
    const isConfirmingThis = confirmingOrderId === order.id;
    const orderUtr = (utrByOrderId[order.id] ?? '').trim().replace(UTR_CLEAN_RE, '');

    return (
      <article
        key={order.id}
        ref={(el) => {
          if (el) {
            cardRefs.current.set(order.order_number, el);
          } else {
            cardRefs.current.delete(order.order_number);
          }
        }}
        className={`rounded-3xl border p-5 sm:p-6 space-y-4 transition-shadow ${
          isPendingPayment ? 'bg-[#FFFDF8] border-[#E5A11E]' : 'bg-white border-[#E4DDD0]'
        } ${isTracked ? 'ring-2 ring-[#17378C] shadow-[0_6px_24px_rgba(23,55,140,0.14)]' : ''}`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-bold text-base text-[#17378C] tabular-nums">
                #{order.order_number}
              </span>
              <span aria-hidden="true" className="text-[#5A6275]">
                ·
              </span>
              <span className={`font-semibold ${getStatusTextClass(order.status)}`}>
                {t(getStatusLabelKey(order.status))}
              </span>
              {isPendingPayment && (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-[#9A630A]">
                  <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t('orderNotConfirmedBadge')}</span>
                </span>
              )}
            </div>
            <p className="text-xs text-[#5A6275] mt-0.5 tabular-nums">
              {t('orderPlacedAt')}: {formatTimestamp(order.created_at, language)}
            </p>
          </div>
          <div className="text-right">
            <p className="text-lg font-bold text-[#17378C] tabular-nums">₹{order.total_amount}</p>
            <p
              className={`text-xs inline-flex items-center gap-1 justify-end font-medium ${
                order.payment_status === 'paid' ? 'text-[#1B6B4A]' : 'text-[#B77911]'
              }`}
            >
              {order.payment_method === 'cash_counter' ? (
                <Banknote className="w-3 h-3" aria-hidden="true" />
              ) : (
                <QrCode className="w-3 h-3" aria-hidden="true" />
              )}
              <span>
                {getPaymentMethodText(order.payment_method, language)} ·{' '}
                {order.payment_status === 'paid'
                  ? t('paymentStatusPaid')
                  : t('paymentStatusPending')}
              </span>
            </p>
          </div>
        </div>

        {isCurrent && <OrderProgressBar status={order.status} />}

        {isCurrent && (() => {
          const fallbackPrep = computeOrderPrepSummary(order.items);
          const hasMade = order.has_made_to_order ?? fallbackPrep.hasMadeToOrder;
          const estMins =
            typeof order.estimated_prep_minutes === 'number'
              ? order.estimated_prep_minutes
              : fallbackPrep.estimatedPrepMinutes;
          const insight = insightsByOrderNumber?.[order.order_number];
          const isReady = order.status === 'ready';
          const liveEta = computeLiveRemainingFromIso(
            insight?.estimatedReadyAt,
            insight?.etaMinutes ?? estMins,
            nowMs
          );
          const clockLabel = formatClockTime(liveEta.readyAtMs, language);

          return (
            <div
              className={`rounded-2xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs ${
                isReady
                  ? 'bg-[#DCF0E6] border-[#1B6B4A]/40 text-[#14583B]'
                  : hasMade
                    ? 'bg-[#FFF9ED] border-[#E5A11E]/45 text-[#8C5308]'
                    : 'bg-[#EEF6F2] border-[#1B6B4A]/25 text-[#14583B]'
              }`}
            >
              <span className="inline-flex flex-wrap items-center gap-1.5 font-bold">
                <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                {isReady ? (
                  <span>{t('tvReadyNowText')}</span>
                ) : insight?.estimatedReadyAt ? (
                  <span className="tabular-nums">
                    {t('etaReadyByPrefix')} ~{clockLabel} ·{' '}
                    {liveEta.remainingMinutes > 0
                      ? `${liveEta.remainingMinutes} ${t('etaMinLeftSuffix')}`
                      : t('etaFinishingSoon')}
                    {insight.fifoPosition > 0 ? ` · ${t('queuePositionLabel')} #${insight.fifoPosition}` : ''}
                  </span>
                ) : (
                  <span>
                    {t('estimatedOrderPrepLabel')}:{' '}
                    <span className="tabular-nums">
                      {formatOrderEstimatedPrep(estMins, hasMade, language)}
                    </span>
                  </span>
                )}
              </span>
              <span className="text-[11px] opacity-85">{t('prepTimeDisclaimer')}</span>
            </div>
          );
        })()}

        {/* Direct UPI QR Scanner & Instant Confirmation for Unpaid Orders */}
        {isPendingPayment && (
          <div className="bg-[#FFF9ED] border border-[#E5A11E]/50 rounded-2xl p-4 space-y-4">
            <p className="text-xs font-semibold text-[#9A630A] leading-relaxed">
              {order.payment_method === 'cash_counter'
                ? t('paymentCashCounterPendingHelper').replace('#', `#${order.order_number}`)
                : t('upiInstantConfirmHint')}
            </p>

            {merchant && (merchant.upi_id || merchant.qr_image_path) && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                <PaymentQrDisplay
                  merchant={merchant}
                  amount={order.total_amount}
                  orderNumber={order.order_number}
                  compact
                />

                {upiReady && (
                  <form
                    onSubmit={(e) => handleInlineUtrSubmit(e, order)}
                    className="bg-white border border-[#E4DDD0] rounded-2xl p-4 space-y-3"
                  >
                    <div>
                      <p className="text-xs font-bold text-[#17378C]">{t('upiConfirmStepTitle')}</p>
                      <p className="text-[11px] text-[#5A6275] mt-0.5 leading-relaxed">
                        {t('upiInstantConfirmHint')}
                      </p>
                    </div>
                    <div>
                      <label
                        htmlFor={`order-utr-${order.id}`}
                        className="block text-xs font-bold text-[#1B243B] mb-1"
                      >
                        {t('upiOptionalUtrLabel')}
                      </label>
                      <input
                        id={`order-utr-${order.id}`}
                        type="text"
                        maxLength={35}
                        value={utrByOrderId[order.id] ?? ''}
                        onChange={(e) =>
                          setUtrByOrderId((prev) => ({
                            ...prev,
                            [order.id]: e.target.value.replace(UTR_CLEAN_RE, ''),
                          }))
                        }
                        placeholder={t('upiOptionalUtrPlaceholder')}
                        className="w-full min-h-[40px] px-3 py-1.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] placeholder:text-[#5A6275]/60 focus:outline-none focus:bg-white focus:border-[#17378C] tabular-nums"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={Boolean(confirmingOrderId) || (orderUtr.length > 0 && orderUtr.length < 6)}
                      className="w-full min-h-[42px] px-4 py-2 rounded-full bg-[#1B6B4A] hover:bg-[#15563B] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                      <span>
                        {isConfirmingThis
                          ? t('confirmingUpiPayment')
                          : `${t('confirmUpiPaymentButton')}₹${order.total_amount}`}
                      </span>
                    </button>
                  </form>
                )}
              </div>
            )}
          </div>
        )}

        <div className="border-t border-[#E4DDD0] pt-3.5 space-y-2.5">
          {order.items.map((line) => {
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
                  <div className="w-12 sm:w-14 shrink-0">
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
                <span className="text-[#5A6275] font-medium tabular-nums shrink-0">
                  ₹{line.unit_price * line.quantity}
                </span>
              </div>
            );
          })}
        </div>

        <DigitalBillPanel order={order} merchant={merchant} compact />

        {order.status === 'cancelled' && (() => {
          const refund = refundsByOrderNumber?.[order.order_number];
          if (!refund || refund.refund_amount <= 0) return null;
          return (
            <div className="rounded-2xl border border-[#1B6B4A]/30 bg-[#EEF6F2] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#14583B]">
              <span className="inline-flex items-center gap-1.5 font-bold">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {t('refundProcessedLabel')} · ₹{refund.refund_amount} ·{' '}
                  {refund.refund_channel === 'upi_reversal'
                    ? t('refundChannelUpi')
                    : t('refundChannelCounter')}
                </span>
              </span>
              <span className="text-[11px] font-semibold tabular-nums opacity-85">
                {refund.refund_ref}
              </span>
            </div>
          );
        })()}

        {/* Step 4: Meal & Return — Student returns tray & leftovers after eating */}
        {order.status === 'collected' && (() => {
          const existingReturn = trayReturnsByOrderId[order.id];
          const selectedLevel = leftoverByOrderId[order.id] ?? 'none';
          const trayNotes = trayNotesByOrderId[order.id] ?? '';
          const isReturning = returningTrayOrderId === order.id;
          const levelLabel = (lvl: TrayLeftoverLevel) =>
            lvl === 'none'
              ? t('trayLeftoverNone')
              : lvl === 'light'
                ? t('trayLeftoverLight')
                : lvl === 'moderate'
                  ? t('trayLeftoverModerate')
                  : t('trayLeftoverHeavy');

          if (existingReturn) {
            return (
              <div className="rounded-2xl border border-[#1B6B4A]/30 bg-[#DCF0E6]/60 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-start gap-2 text-[#1B6B4A]">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="font-bold">{t('trayReturnedBadge')}</p>
                    <p className="text-[#14583B] mt-0.5">
                      {t('trayLeftoverLabel')}: <strong>{levelLabel(existingReturn.leftover_level)}</strong>
                      {existingReturn.notes ? ` · ${existingReturn.notes}` : ''}
                    </p>
                  </div>
                </div>
                <span className="text-[11px] text-[#14583B] tabular-nums">
                  {formatTimestamp(existingReturn.returned_at, language)}
                </span>
              </div>
            );
          }

          return (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void onReturnTray(order, {
                  leftoverLevel: selectedLevel,
                  notes: trayNotes.trim(),
                });
              }}
              className="rounded-2xl border border-[#E4DDD0] bg-[#FAF7F0] p-4 space-y-3"
            >
              <div className="flex items-start gap-2">
                <RotateCcw className="w-4 h-4 text-[#17378C] mt-0.5 shrink-0" aria-hidden="true" />
                <div>
                  <p className="text-xs font-bold text-[#17378C]">{t('trayReturnTitle')}</p>
                  <p className="text-[11px] text-[#5A6275] mt-0.5">{t('trayReturnHelper')}</p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {(['none', 'light', 'moderate', 'heavy'] as TrayLeftoverLevel[]).map((lvl) => {
                  const active = selectedLevel === lvl;
                  return (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() =>
                        setLeftoverByOrderId((prev) => ({
                          ...prev,
                          [order.id]: lvl,
                        }))
                      }
                      className={`min-h-[34px] px-3 py-1 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#17378C] text-white border-[#17378C]'
                          : 'bg-white text-[#1B243B] border-[#E4DDD0] hover:bg-[#E9EFFB]'
                      }`}
                    >
                      {levelLabel(lvl)}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  maxLength={200}
                  value={trayNotes}
                  onChange={(e) =>
                    setTrayNotesByOrderId((prev) => ({
                      ...prev,
                      [order.id]: e.target.value,
                    }))
                  }
                  placeholder={t('trayReturnNotesPlaceholder')}
                  className="flex-1 min-h-[40px] px-3 py-1.5 text-xs bg-white border border-[#E4DDD0] rounded-xl text-[#1B243B] placeholder:text-[#5A6275]/60 focus:outline-none focus:border-[#17378C]"
                />
                <button
                  type="submit"
                  disabled={Boolean(returningTrayOrderId)}
                  className="min-h-[40px] px-4 py-1.5 rounded-full bg-[#1B6B4A] hover:bg-[#15563B] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{isReturning ? t('trayReturningBtn') : t('trayReturnButton')}</span>
                </button>
              </div>
            </form>
          );
        })()}

        {canCancel && (
          <div className="border-t border-[#E4DDD0] pt-3.5 flex flex-wrap items-center gap-2">
            {isConfirmingCancel ? (
              <>
                <button
                  type="button"
                  disabled={isCancelling}
                  onClick={() => {
                    setConfirmingCancelId(null);
                    onCancelOrder(order.id);
                  }}
                  className="min-h-[44px] px-4 py-2 rounded-full bg-[#C03B2B] hover:bg-[#A33022] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <XCircle className="w-4 h-4" aria-hidden="true" />
                  <span>{isCancelling ? t('cancellingOrder') : t('confirmCancelButton')}</span>
                </button>
                <button
                  type="button"
                  disabled={isCancelling}
                  onClick={() => setConfirmingCancelId(null)}
                  className="min-h-[44px] px-4 py-2 rounded-full border border-[#E4DDD0] bg-[#FAF7F0] hover:bg-[#E9EFFB] text-[#1B243B] text-xs font-semibold transition-colors cursor-pointer"
                >
                  {t('keepOrderButton')}
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={isCancelling}
                onClick={() => setConfirmingCancelId(order.id)}
                className="min-h-[44px] px-4 py-2 rounded-full border border-[#C03B2B]/40 bg-white hover:bg-[#C03B2B]/5 text-[#C03B2B] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <XCircle className="w-4 h-4" aria-hidden="true" />
                <span>{isCancelling ? t('cancellingOrder') : t('cancelOrderButton')}</span>
              </button>
            )}
          </div>
        )}
      </article>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#17378C]">{t('ordersTitle')}</h1>
          <p className="text-sm text-[#5A6275] mt-1">{t('ordersHelper')}</p>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs text-[#5A6275]">{t('realtimeNote')}</span>
          <button
            type="button"
            onClick={onRefresh}
            className="min-h-[40px] px-4 py-1.5 rounded-full border border-[#E4DDD0] bg-white hover:bg-[#E9EFFB] text-xs font-semibold text-[#17378C] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t('refreshOrdersButton')}</span>
          </button>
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

      {isLoading && orders.length === 0 ? (
        <div className="space-y-3">
          <div className="h-36 bg-white border border-[#E4DDD0] rounded-3xl animate-pulse" />
          <div className="h-28 bg-white border border-[#E4DDD0] rounded-3xl animate-pulse" />
        </div>
      ) : orders.length === 0 ? (
        <div className="bg-white border border-[#E4DDD0] rounded-3xl p-6 sm:p-8 space-y-4">
          <p className="text-sm text-[#5A6275]">{t('ordersEmpty')}</p>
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
        <div className="space-y-8">
          {currentOrders.length > 0 && (
            <section aria-labelledby="current-orders-heading" className="space-y-3">
              <h2 id="current-orders-heading" className="text-base font-bold text-[#17378C]">
                {t('currentOrdersHeading')}
              </h2>
              <div className="space-y-4">
                {currentOrders.map((order) => renderOrderCard(order, true))}
              </div>
            </section>
          )}

          {pastOrders.length > 0 && (
            <section aria-labelledby="past-orders-heading" className="space-y-3">
              <h2 id="past-orders-heading" className="text-base font-bold text-[#5A6275]">
                {t('pastOrdersHeading')}
              </h2>
              <div className="space-y-3">
                {pastOrders.map((order) => renderOrderCard(order, false))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
