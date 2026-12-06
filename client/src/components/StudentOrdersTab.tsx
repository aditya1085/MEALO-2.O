// AI-assisted draft - reviewed by team
// Student order tracking tab: active orders on top with 4-step bar, past orders below, 10s polling, Received-only cancel.

import { AlertCircle, RefreshCw, UtensilsCrossed, Wallet, XCircle } from 'lucide-react';
import { useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import type { OrderRecord, OrderStatus } from '../lib/types';
import { DigitalBillPanel } from './DigitalBillPanel';
import { FoodImage } from './FoodImage';
import { OrderProgressBar } from './OrderProgressBar';

interface StudentOrdersTabProps {
  orders: OrderRecord[];
  isLoading: boolean;
  errorMessage: string | null;
  cancellingId: string | null;
  onRefresh: () => void;
  onCancelOrder: (orderId: string) => void;
  onGoToMenu: () => void;
}

function getStatusTextClass(status: OrderStatus): string {
  switch (status) {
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
  const iso = sqliteTimestamp.includes('T') ? sqliteTimestamp : `${sqliteTimestamp.replace(' ', 'T')}Z`;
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
  isLoading,
  errorMessage,
  cancellingId,
  onRefresh,
  onCancelOrder,
  onGoToMenu,
}: StudentOrdersTabProps) {
  const { language, t } = useLanguage();
  const [confirmingCancelId, setConfirmingCancelId] = useState<string | null>(null);

  const currentOrders = orders.filter(
    (o) => o.status === 'received' || o.status === 'preparing' || o.status === 'ready'
  );
  const pastOrders = orders.filter((o) => o.status === 'collected' || o.status === 'cancelled');

  function renderOrderCard(order: OrderRecord, isCurrent: boolean) {
    const canCancel = order.status === 'received';
    const isConfirming = confirmingCancelId === order.id;
    const isCancelling = cancellingId === order.id;

    return (
      <article
        key={order.id}
        className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-sm">
              <span className="font-bold text-base text-[#17378C] tabular-nums">#{order.order_number}</span>
              <span aria-hidden="true" className="text-[#5A6275]">·</span>
              <span className={`font-semibold ${getStatusTextClass(order.status)}`}>
                {t(getStatusLabelKey(order.status))}
              </span>
            </div>
            <p className="text-xs text-[#5A6275] mt-0.5 tabular-nums">
              {t('orderPlacedAt')}: {formatTimestamp(order.created_at, language)}
            </p>
          </div>
          <div className="text-right">
            <p className="text-lg font-bold text-[#17378C] tabular-nums">₹{order.total_amount}</p>
            <p className="text-xs text-[#5A6275] inline-flex items-center gap-1 justify-end">
              <Wallet className="w-3 h-3" aria-hidden="true" />
              <span>{t('payAtPickup')}</span>
            </p>
          </div>
        </div>

        {isCurrent && <OrderProgressBar status={order.status} />}

        <div className="border-t border-[#E4DDD0] pt-3.5 space-y-2.5">
          {order.items.map((line) => {
            const displayName = language === 'hi' ? line.name_hi : line.name_en;
            return (
              <div key={line.id} className="flex items-center justify-between gap-3 text-sm">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-12 sm:w-14 shrink-0">
                    <FoodImage src={line.image_path} alt={displayName} compact />
                  </div>
                  <span className="text-[#1B243B] font-medium truncate">
                    {displayName} × {line.quantity}
                  </span>
                </div>
                <span className="text-[#5A6275] font-medium tabular-nums shrink-0">
                  ₹{line.unit_price * line.quantity}
                </span>
              </div>
            );
          })}
        </div>

        <DigitalBillPanel order={order} compact />

        {canCancel && (
          <div className="border-t border-[#E4DDD0] pt-3.5 flex flex-wrap items-center gap-2">
            {isConfirming ? (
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
