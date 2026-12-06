// Reusable digital Bill & Pickup Token panel showing proper IDs, Email/WhatsApp delivery status, and one-tap WhatsApp/Copy actions.

import { Check, CheckCircle2, Copy, Mail, MessageCircle, Receipt } from 'lucide-react';
import { useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { buildWhatsappBillUrl, formatOrderBillText } from '../lib/firestoreApi';
import type { OrderNotificationDelivery, OrderRecord } from '../lib/types';

interface DigitalBillPanelProps {
  order: OrderRecord;
  delivery?: OrderNotificationDelivery | null;
  compact?: boolean;
}

export function DigitalBillPanel({ order, delivery, compact = false }: DigitalBillPanelProps) {
  const { language, t } = useLanguage();
  const [copied, setCopied] = useState(false);

  const whatsappUrl = buildWhatsappBillUrl(order, language);
  const hasEmail = Boolean(order.notify_email);
  const hasWhatsapp = Boolean(order.notify_whatsapp);

  async function handleCopyBill() {
    try {
      await navigator.clipboard.writeText(formatOrderBillText(order, language));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard permission errors in restricted contexts.
    }
  }

  return (
    <div className={`bg-[#FAF7F0] border border-[#E4DDD0] rounded-2xl ${compact ? 'p-3.5 space-y-3' : 'p-4 space-y-3.5'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#17378C]">
          <Receipt className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('digitalBillTitle')}</span>
        </div>
        <span className="text-xs font-semibold text-[#5A6275] tabular-nums">
          {t('orderIdLabel')}: <strong className="text-[#1B243B]">{order.id}</strong>
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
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
        <div className="bg-white border border-[#E4DDD0] rounded-xl px-3 py-2">
          <p className="text-[#5A6275]">{t('whatsappLabel')}</p>
          <p className="font-semibold text-[#1B243B] tabular-nums truncate mt-0.5">
            {order.notify_whatsapp || '—'}
          </p>
        </div>
      </div>

      {order.status === 'collected' && (
        <div className="flex items-center gap-2 rounded-xl border border-[#1B6B4A]/30 bg-[#DCF0E6]/70 px-3 py-2 text-xs font-semibold text-[#1B6B4A]">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('orderCompletedNotice')}</span>
        </div>
      )}

      {delivery && (hasEmail || hasWhatsapp) && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {hasEmail && (
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-semibold ${
                delivery.emailSent
                  ? 'bg-[#DCF0E6] text-[#1B6B4A]'
                  : 'bg-[#E9EFFB] text-[#17378C]'
              }`}
            >
              <Mail className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {delivery.emailSent ? t('billSentEmailLabel') : t('billReadyEmailLabel')}
              </span>
            </span>
          )}
          {hasWhatsapp && (
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-semibold ${
                delivery.whatsappSent
                  ? 'bg-[#DCF0E6] text-[#1B6B4A]'
                  : 'bg-[#FFF3D6] text-[#B77911]'
              }`}
            >
              <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {delivery.whatsappSent ? t('billSentWhatsappLabel') : t('billReadyWhatsappLabel')}
              </span>
            </span>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <a
          href={whatsappUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="min-h-[38px] px-3.5 py-1.5 rounded-full bg-[#1B6B4A] hover:bg-[#15563B] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
        >
          <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{t('sendBillWhatsappButton')}</span>
        </a>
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
      </div>
    </div>
  );
}
