// Staff live order queue: Unpaid verification tab, Confirmed New -> Preparing -> Ready -> Done tabs, forward-only actions, and payment confirmation gate.

import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  RefreshCw,
  ShieldCheck,
  Wallet,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { getPaymentMethodText } from '../lib/firestoreApi';
import type {
  KitchenBatchSummary,
  OrderQueueInsight,
  OrderRecord,
  OrderRefundRecord,
  OrderStatus,
} from '../lib/types';
import { FoodImage } from './FoodImage';

type QueueTab = 'unpaid' | 'new' | 'preparing' | 'ready' | 'done';

interface StaffOrdersTabProps {
  orders: OrderRecord[];
  isLoading: boolean;
  errorMessage: string | null;
  successMessage?: string | null;
  highlightedIds: Set<string>;
  pulsingNewIds: Set<string>;
  busyOrderId: string | null;
  title?: string;
  helper?: string;
  portalMode?: 'staff' | 'admin';
  insightsByOrderNumber?: Record<string, OrderQueueInsight>;
  kitchenBatches?: KitchenBatchSummary[];
  refundsByOrderNumber?: Record<string, OrderRefundRecord>;
  onRefresh: () => void;
  onConfirmPayment: (order: OrderRecord) => void;
  onAdvanceOrder: (orderId: string, currentStatus: OrderStatus) => void;
  onCancelOrder: (orderId: string) => void;
}

function parseSqliteUtcMs(timestamp: string): number {
  const iso = timestamp.includes('T') ? timestamp : `${timestamp.replace(' ', 'T')}Z`;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? Date.now() : ms;
}

function formatTime(timestamp: string, locale: 'en' | 'hi'): string {
  const ms = parseSqliteUtcMs(timestamp);
  return new Date(ms).toLocaleTimeString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getStatusColorClass(status: OrderStatus): string {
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

export function StaffOrdersTab({
  orders,
  isLoading,
  errorMessage,
  successMessage = null,
  highlightedIds,
  pulsingNewIds,
  busyOrderId,
  title,
  helper,
  portalMode = 'staff',
  insightsByOrderNumber,
  kitchenBatches,
  refundsByOrderNumber,
  onRefresh,
  onConfirmPayment,
  onAdvanceOrder,
  onCancelOrder,
}: StaffOrdersTabProps) {
  const { language, t } = useLanguage();
  const [activeQueueTab, setActiveQueueTab] = useState<QueueTab>('new');
  const [hasPickedTab, setHasPickedTab] = useState(false);
  const [confirmingCancelId, setConfirmingCancelId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const buckets = useMemo(() => {
    const unpaidOrders: OrderRecord[] = [];
    const newOrders: OrderRecord[] = [];
    const preparingOrders: OrderRecord[] = [];
    const readyOrders: OrderRecord[] = [];
    const doneOrders: OrderRecord[] = [];

    for (const order of orders) {
      if (order.status === 'pending_payment') {
        unpaidOrders.push(order);
      } else if (order.status === 'received') {
        newOrders.push(order);
      } else if (order.status === 'preparing') {
        preparingOrders.push(order);
      } else if (order.status === 'ready') {
        readyOrders.push(order);
      } else {
        doneOrders.push(order);
      }
    }

    const compareFifo = (a: OrderRecord, b: OrderRecord): number => {
      const seqA = insightsByOrderNumber?.[a.order_number]?.fifoSeq;
      const seqB = insightsByOrderNumber?.[b.order_number]?.fifoSeq;
      if (typeof seqA === 'number' && typeof seqB === 'number' && seqA !== seqB) {
        return seqA - seqB;
      }
      return parseSqliteUtcMs(a.created_at) - parseSqliteUtcMs(b.created_at);
    };

    newOrders.sort(compareFifo);
    preparingOrders.sort(compareFifo);
    doneOrders.reverse();
    return { unpaidOrders, newOrders, preparingOrders, readyOrders, doneOrders };
  }, [orders, insightsByOrderNumber]);

  useEffect(() => {
    if (hasPickedTab) return;
    if (buckets.newOrders.length === 0 && buckets.unpaidOrders.length > 0) {
      setActiveQueueTab('unpaid');
    } else if (buckets.newOrders.length > 0 && activeQueueTab === 'unpaid') {
      setActiveQueueTab('new');
    }
  }, [hasPickedTab, buckets.newOrders.length, buckets.unpaidOrders.length, activeQueueTab]);

  const queueTabs: Array<{ id: QueueTab; label: string; count: number; warn?: boolean }> = [
    {
      id: 'unpaid',
      label: t('staffTabUnpaid'),
      count: buckets.unpaidOrders.length,
      warn: buckets.unpaidOrders.length > 0,
    },
    { id: 'new', label: t('staffTabNew'), count: buckets.newOrders.length },
    { id: 'preparing', label: t('staffTabPreparing'), count: buckets.preparingOrders.length },
    { id: 'ready', label: t('staffTabReady'), count: buckets.readyOrders.length },
    { id: 'done', label: t('staffTabDone'), count: buckets.doneOrders.length },
  ];

  const visibleOrders =
    activeQueueTab === 'unpaid'
      ? buckets.unpaidOrders
      : activeQueueTab === 'new'
        ? buckets.newOrders
        : activeQueueTab === 'preparing'
          ? buckets.preparingOrders
          : activeQueueTab === 'ready'
            ? buckets.readyOrders
            : buckets.doneOrders;

  const emptyMessage =
    activeQueueTab === 'unpaid'
      ? t('staffEmptyUnpaid')
      : activeQueueTab === 'new'
        ? t('staffEmptyNew')
        : activeQueueTab === 'preparing'
          ? t('staffEmptyPreparing')
          : activeQueueTab === 'ready'
            ? t('staffEmptyReady')
            : t('staffEmptyDone');

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#17378C]">{title ?? t('staffTitle')}</h1>
          <p className="text-sm text-[#5A6275] mt-1">{helper ?? t('staffHelper')}</p>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs text-[#5A6275]">{t('realtimeNote')}</span>
          <button
            type="button"
            onClick={onRefresh}
            className="min-h-[42px] px-4 py-2 rounded-full border border-[#E4DDD0] bg-white hover:bg-[#E9EFFB] text-xs font-semibold text-[#17378C] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            <span>{t('refreshOrdersButton')}</span>
          </button>
        </div>
      </div>

      {/* Status Filter Tabs */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2" role="tablist">
        {queueTabs.map((tab) => {
          const active = tab.id === activeQueueTab;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setHasPickedTab(true);
                setConfirmingCancelId(null);
                setActiveQueueTab(tab.id);
              }}
              className={`min-h-[46px] px-3 py-2 rounded-2xl border text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'bg-[#17378C] border-[#17378C] text-white'
                  : tab.warn
                    ? 'bg-[#FFF9ED] border-[#E5A11E] text-[#9A630A] hover:bg-[#FFF3D6]'
                    : 'bg-white border-[#E4DDD0] text-[#1B243B] hover:bg-[#E9EFFB]'
              }`}
            >
              <span>{tab.label}</span>
              <span className={`tabular-nums ${active ? 'text-white/80' : 'opacity-80'}`}>
                ({tab.count})
              </span>
            </button>
          );
        })}
      </div>

      {successMessage && (
        <div
          role="status"
          className="flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#1B6B4A]/30 bg-[#E8F5EE] text-sm font-semibold text-[#1B6B4A]"
        >
          <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          <span>{successMessage}</span>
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

      {(() => {
        const activeBatches = (kitchenBatches ?? []).filter((b) => b.orderNumbers.length > 0);
        if (
          (activeQueueTab !== 'new' && activeQueueTab !== 'preparing') ||
          activeBatches.length === 0
        ) {
          return null;
        }
        const multiOrderBatches = activeBatches.filter((b) => b.orderNumbers.length >= 2);
        const batchesToShow = (multiOrderBatches.length > 0 ? multiOrderBatches : activeBatches).slice(
          0,
          4
        );
        return (
          <div className="rounded-2xl border border-[#E4DDD0] bg-[#FAF7F0] px-4 py-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#1B243B]">
            <span className="font-bold text-[#17378C] shrink-0">{t('batchGroupTitle')}:</span>
            {batchesToShow.map((batch) => (
              <span key={batch.batchId} className="inline-flex items-center gap-1 tabular-nums">
                <span className="font-semibold">
                  {language === 'hi' ? batch.itemNameHi : batch.itemNameEn} × {batch.totalQuantity}
                </span>
                <span className="text-[#5A6275]">
                  ({batch.orderNumbers.length}) · ~{batch.estimatedBatchMinutes}m
                </span>
              </span>
            ))}
          </div>
        );
      })()}

      {isLoading && orders.length === 0 ? (
        <div className="space-y-3">
          <div className="h-40 bg-white border border-[#E4DDD0] rounded-3xl animate-pulse" />
          <div className="h-40 bg-white border border-[#E4DDD0] rounded-3xl animate-pulse" />
        </div>
      ) : visibleOrders.length === 0 ? (
        <div className="bg-white border border-[#E4DDD0] rounded-3xl p-6 text-sm text-[#5A6275]">
          {emptyMessage}
        </div>
      ) : (
        <div className="space-y-4">
          {visibleOrders.map((order) => {
            const elapsedMin = Math.max(0, Math.floor((nowMs - parseSqliteUtcMs(order.created_at)) / 60000));
            const insight = insightsByOrderNumber?.[order.order_number];
            const refund = refundsByOrderNumber?.[order.order_number];
            const isPendingPayment = order.status === 'pending_payment';
            const isActiveOrder =
              isPendingPayment ||
              order.status === 'received' ||
              order.status === 'preparing' ||
              order.status === 'ready';
            const isWaitingLong = isActiveOrder && !isPendingPayment && elapsedMin > 10;
            const isNewHighlight = order.status === 'received' && highlightedIds.has(order.id);
            const isPulsingNew = isNewHighlight && pulsingNewIds.has(order.id);
            const isBusy = busyOrderId === order.id;
            const isConfirmingCancel = confirmingCancelId === order.id;

            const forwardAction =
              order.status === 'received'
                ? {
                    label:
                      portalMode === 'admin'
                        ? t('adminAcceptOrderButton')
                        : t('staffStartPreparing'),
                    buttonClass:
                      portalMode === 'admin'
                        ? 'bg-[#1B6B4A] hover:bg-[#15563B] active:bg-[#10422D] text-white'
                        : 'bg-[#E5A11E] hover:bg-[#D18F14] active:bg-[#BC7E0E] text-[#1B243B]',
                  }
                : order.status === 'preparing'
                  ? {
                      label: t('staffMarkReady'),
                      buttonClass: 'bg-[#17378C] hover:bg-[#10286B] active:bg-[#0B1E52] text-white',
                    }
                  : order.status === 'ready'
                    ? {
                        label: t('staffMarkCollected'),
                        buttonClass: 'bg-[#1B6B4A] hover:bg-[#15563B] active:bg-[#10422D] text-white',
                      }
                    : null;

            return (
              <article
                key={order.id}
                className={`rounded-3xl border p-4 sm:p-6 space-y-4 ${
                  isPendingPayment
                    ? 'bg-[#FFFDF7] border-[#E5A11E]'
                    : isNewHighlight
                      ? 'mealo-order-slide bg-[#FFF9ED] border-[#E5A11E]'
                      : 'bg-white border-[#E4DDD0]'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="text-xl font-bold text-[#17378C] tabular-nums">
                        #{order.order_number}
                      </span>
                      <span aria-hidden="true" className="text-[#5A6275]">·</span>
                      <span className="font-medium text-[#5A6275]">
                        {order.order_type === 'walk_in' ? t('orderTypeWalkIn') : t('orderTypeOnline')}
                        {order.customer_name ? ` (${order.customer_name})` : ''}
                      </span>
                      <span aria-hidden="true" className="text-[#5A6275]">·</span>
                      <span className={`font-bold ${getStatusColorClass(order.status)}`}>
                        {t(getStatusLabelKey(order.status))}
                      </span>
                      {isNewHighlight && (
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#E5A11E] text-[#1B243B] text-xs font-bold whitespace-nowrap ${
                            isPulsingNew ? 'mealo-new-pulse' : ''
                          }`}
                        >
                          {t('newOrderBadge')}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs text-[#5A6275] tabular-nums">
                      <span>
                        {t('orderPlacedAt')}: {formatTime(order.created_at, language)} (
                        {elapsedMin === 0 ? t('justNowLabel') : `${elapsedMin} ${t('minutesAgoSuffix')}`})
                      </span>
                      {order.campus_id && (
                        <span>
                          · {t('campusIdLabel')}: <strong className="text-[#17378C]">{order.campus_id}</strong>
                        </span>
                      )}
                      {isActiveOrder && insight && insight.fifoPosition > 0 && (
                        <span className="font-semibold text-[#17378C]">
                          · {t('fifoLabel')} #{insight.fifoPosition}
                          {insight.etaMinutes > 0 ? ` · ETA ~${insight.etaMinutes}m` : ''}
                          {insight.batchId ? ` · ${insight.batchId}` : ''}
                        </span>
                      )}
                    </div>

                    <div
                      className={`inline-flex items-center gap-1.5 text-xs font-semibold pt-0.5 ${
                        order.payment_status === 'paid' ? 'text-[#1B6B4A]' : 'text-[#9A630A]'
                      }`}
                    >
                      <Wallet className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        {getPaymentMethodText(order.payment_method, language)} ·{' '}
                        {order.payment_status === 'paid'
                          ? t('paymentStatusPaid')
                          : t('paymentStatusPending')}
                        {order.payment_ref ? ` (Ref: ${order.payment_ref})` : ''}
                      </span>
                    </div>
                  </div>

                  <div className="text-right space-y-1">
                    <p className="text-lg font-bold text-[#17378C] tabular-nums">₹{order.total_amount}</p>
                    {isWaitingLong && (
                      <div className="inline-flex items-center gap-1 text-xs font-bold text-[#B77911]">
                        <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{t('waitingLongWarning')}</span>
                      </div>
                    )}
                  </div>
                </div>

                {isPendingPayment && (
                  <div className="rounded-2xl bg-[#FFF3D6] border border-[#E5A11E]/50 px-3.5 py-2.5 flex items-start gap-2 text-xs font-semibold text-[#9A630A]">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{t('staffUnpaidWarning')}</span>
                  </div>
                )}

                {order.status === 'cancelled' && refund && refund.refund_amount > 0 && (
                  <div className="rounded-2xl bg-[#EEF6F2] border border-[#1B6B4A]/30 px-3.5 py-2 text-xs font-semibold text-[#14583B] flex flex-wrap items-center justify-between gap-2 tabular-nums">
                    <span>
                      {t('refundProcessedLabel')}: ₹{refund.refund_amount} ·{' '}
                      {refund.refund_channel === 'upi_reversal'
                        ? t('refundChannelUpi')
                        : t('refundChannelCounter')}
                    </span>
                    <span className="opacity-85">{refund.refund_ref}</span>
                  </div>
                )}

                <ul className="border-t border-[#E4DDD0] pt-3.5 space-y-2.5">
                  {order.items.map((line) => {
                    const displayName = language === 'hi' ? line.name_hi : line.name_en;
                    return (
                      <li key={line.id} className="flex items-center justify-between gap-3 text-base">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-12 shrink-0">
                            <FoodImage src={line.image_path} alt={displayName} compact />
                          </div>
                          <span className="font-semibold text-[#1B243B] truncate">{displayName}</span>
                        </div>
                        <span className="font-bold text-[#17378C] tabular-nums shrink-0">× {line.quantity}</span>
                      </li>
                    );
                  })}
                </ul>

                {isActiveOrder && (
                  <div className="border-t border-[#E4DDD0] pt-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                    {isPendingPayment ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setConfirmingCancelId(null);
                          onConfirmPayment(order);
                        }}
                        className="flex-1 min-h-[52px] px-5 py-3 rounded-full bg-[#1B6B4A] hover:bg-[#15563B] active:bg-[#10422D] text-white text-base font-bold inline-flex items-center justify-center gap-2 transition-none cursor-pointer disabled:opacity-60"
                      >
                        <ShieldCheck className="w-5 h-5" aria-hidden="true" />
                        <span>
                          {isBusy
                            ? t('staffConfirmingPayment')
                            : portalMode === 'admin'
                              ? t('adminAcceptPaymentButton')
                              : t('staffConfirmPaymentButton')}
                        </span>
                      </button>
                    ) : (
                      forwardAction && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setConfirmingCancelId(null);
                            onAdvanceOrder(order.id, order.status);
                          }}
                          className={`flex-1 min-h-[52px] px-5 py-3 rounded-full text-base font-bold inline-flex items-center justify-center gap-2 transition-none cursor-pointer disabled:opacity-60 ${forwardAction.buttonClass}`}
                        >
                          {order.status === 'ready' ||
                          (portalMode === 'admin' && order.status === 'received') ? (
                            <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
                          ) : (
                            <ArrowRight className="w-5 h-5" aria-hidden="true" />
                          )}
                          <span>{isBusy ? t('staffUpdating') : forwardAction.label}</span>
                        </button>
                      )
                    )}

                    {isConfirmingCancel ? (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setConfirmingCancelId(null);
                            onCancelOrder(order.id);
                          }}
                          className="min-h-[48px] px-4 py-2 rounded-full bg-[#C03B2B] hover:bg-[#A33022] active:bg-[#8E281C] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center gap-1.5 transition-none cursor-pointer"
                        >
                          <XCircle className="w-4 h-4" aria-hidden="true" />
                          <span>{t('confirmCancelButton')}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmingCancelId(null)}
                          className="min-h-[48px] px-4 py-2 rounded-full border border-[#E4DDD0] bg-[#FAF7F0] hover:bg-[#E9EFFB] active:bg-[#DCE6F8] text-[#1B243B] text-sm font-semibold transition-none cursor-pointer"
                        >
                          {t('keepOrderButton')}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setConfirmingCancelId(order.id)}
                        className="min-h-[48px] px-4 py-2 rounded-full border border-[#C03B2B]/40 bg-white hover:bg-[#C03B2B]/5 active:bg-[#C03B2B]/15 text-[#C03B2B] text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-none cursor-pointer"
                      >
                        <XCircle className="w-4 h-4" aria-hidden="true" />
                        <span>{t('cancelOrderButton')}</span>
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
