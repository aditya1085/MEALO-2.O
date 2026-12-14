// Reusable digital bill & token panel showing payment verification status, canteen bank settlement details, copy-bill action, and email delivery badge.

import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Mail,
  Receipt,
  ShieldCheck,
} from 'lucide-react';
import { useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { formatOrderBillText, getPaymentMethodText } from '../lib/firestoreApi';
import { computeOrderPrepSummary, formatOrderEstimatedPrep } from '../lib/menuDefaults';
import type {
  MerchantSettlementAccount,
  OrderNotificationDelivery,
  OrderRecord,
} from '../lib/types';

interface DigitalBillPanelProps {
  order: OrderRecord;
  delivery?: OrderNotificationDelivery | null;
  merchant?: MerchantSettlementAccount | null;
  compact?: boolean;
}

export function formatSettlementSummary(merchant?: MerchantSettlementAccount | null): string {
  if (!merchant) return '';
  return `${merchant.account_holder_name} (${merchant.bank_name} · A/C •••• ${merchant.account_last4} · IFSC ${merchant.ifsc_code})`;
}

export function DigitalBillPanel({
  order,
  delivery,
  merchant,
  compact = false,
}: DigitalBillPanelProps) {
  const { language, t } = useLanguage();
  const [copied, setCopied] = useState(false);

  const hasEmail = Boolean(order.notify_email);
  const isPendingPayment = order.status === 'pending_payment' || order.payment_status === 'pending';

  const methodLabel = getPaymentMethodText(order.payment_method, language);
  const settledToLabel = formatSettlementSummary(merchant);
  const fallbackPrep = computeOrderPrepSummary(order.items);
  const hasMadeToOrder = order.has_made_to_order ?? fallbackPrep.hasMadeToOrder;
  const estimatedPrepMinutes =
    typeof order.estimated_prep_minutes === 'number'
      ? order.estimated_prep_minutes
      : fallbackPrep.estimatedPrepMinutes;

  async function handleCopyBill() {
    try {
      await navigator.clipboard.writeText(formatOrderBillText(order, language, settledToLabel));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard permission errors in restricted contexts.
    }
  }

  return (
    <div
      className={`border rounded-2xl ${
        isPendingPayment
          ? 'bg-[#FFF9ED] border-[#E5A11E]/60'
          : 'bg-[#FAF7F0] border-[#E4DDD0]'
      } ${compact ? 'p-3.5 space-y-3' : 'p-4 space-y-3.5'}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#17378C]">
          <Receipt className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('digitalBillTitle')}</span>
        </div>
        <span className="text-xs font-semibold text-[#5A6275] tabular-nums">
          {t('orderIdLabel')}: <strong className="text-[#1B243B]">{order.id}</strong>
        </span>
      </div>

      {/* Payment verification status row */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
          isPendingPayment
            ? 'bg-[#FFF3D6] border-[#E5A11E]/50 text-[#9A630A]'
            : 'bg-[#DCF0E6]/70 border-[#1B6B4A]/30 text-[#1B6B4A]'
        }`}
      >
        <div className="inline-flex items-center gap-1.5 font-semibold">
          {isPendingPayment ? (
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>
            {t('paymentStatusLabel')}:{' '}
            <strong>{isPendingPayment ? t('paymentStatusPending') : t('paymentStatusPaid')}</strong>
          </span>
        </div>
        <span className="font-medium tabular-nums">
          {methodLabel}
          {order.payment_ref ? ` · Ref: ${order.payment_ref}` : ''}
        </span>
      </div>

      {/* Estimated Preparation Time row */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
          hasMadeToOrder
            ? 'bg-[#FFF9ED] border-[#E5A11E]/40 text-[#8C5308]'
            : 'bg-[#EEF6F2] border-[#1B6B4A]/25 text-[#14583B]'
        }`}
      >
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{t('estimatedOrderPrepLabel')}</span>
        </span>
        <strong className="tabular-nums">
          {formatOrderEstimatedPrep(estimatedPrepMinutes, hasMadeToOrder, language)}
        </strong>
      </div>

      {/* Transparent receiving canteen bank account block */}
      {merchant && (
        <div className="bg-white border border-[#E4DDD0] rounded-xl px-3.5 py-2.5 text-xs space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-bold text-[#17378C]">
              <Building2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{isPendingPayment ? t('payableToLabel') : t('paidToLabel')}</span>
            </span>
            <span className="text-[11px] font-semibold text-[#5A6275] truncate">
              {merchant.business_name}
            </span>
          </div>
          <p className="font-semibold text-[#1B243B]">{merchant.account_holder_name}</p>
          <p className="text-[#5A6275] tabular-nums">
            {merchant.bank_name}
            {merchant.branch_name ? ` (${merchant.branch_name})` : ''} · A/C ••••{' '}
            {merchant.account_last4} · {t('ifscLabel')} {merchant.ifsc_code}
          </p>
          {merchant.upi_id && (
            <p className="text-[#5A6275] tabular-nums">
              {t('counterUpiLabel')}:{' '}
              <strong className="text-[#17378C] select-all">{merchant.upi_id}</strong>
            </p>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
        <div className="bg-white border border-[#E4DDD0] rounded-xl px-3 py-2">
          <p className="text-[#5A6275]">{t('campusIdLabel')}</p>
          <p className="font-bold text-[#17378C] tabular-nums truncate mt-0.5">
            {order.campus_id || '—'}
          </p>
        </div>
        <div className="bg-white border border-[#E4DDD0] rounded-xl px-3 py-2">
          <p className="text-[#5A6275]">{t('emailLabel')}</p>
          <p className="font-semibold text-[#1B243B] truncate mt-0.5">
            {order.notify_email || '—'}
          </p>
        </div>
      </div>

      {order.status === 'collected' && (
        <div className="flex items-center gap-2 rounded-xl border border-[#1B6B4A]/30 bg-[#DCF0E6]/70 px-3 py-2 text-xs font-semibold text-[#1B6B4A]">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('orderCompletedNotice')}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <button
          type="button"
          onClick={() => void handleCopyBill()}
          className="min-h-[38px] px-3.5 py-1.5 rounded-full border border-[#E4DDD0] bg-white hover:bg-[#E9EFFB] text-[#17378C] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          {copied ? (
            <Check className="w-3.5 h-3.5 text-[#1B6B4A]" aria-hidden="true" />
          ) : (
            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          <span>{copied ? t('billCopiedLabel') : t('copyBillButton')}</span>
        </button>

        {hasEmail && delivery?.emailSent && (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1B6B4A]">
            <Mail className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{t('billSentEmailLabel')}</span>
          </span>
        )}
      </div>
    </div>
  );
}
