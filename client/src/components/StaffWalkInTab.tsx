// Staff walk-in counter order page: pick items, optionally attach Campus ID / Email for digital bill, and save walk-in order.

import { AlertCircle, CheckCircle2, ClipboardCheck, Minus, Plus, PlusSquare } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import type {
  MenuItem,
  MerchantSettlementAccount,
  OrderNotificationDelivery,
  OrderRecord,
  PaymentMethod,
} from '../lib/types';
import { DigitalBillPanel } from './DigitalBillPanel';

export interface WalkInCustomerDetails {
  customerName?: string;
  campusId?: string;
  notifyEmail?: string;
  paymentMethod: PaymentMethod;
  markPaidImmediately: boolean;
}

interface StaffWalkInTabProps {
  items: MenuItem[];
  merchant?: MerchantSettlementAccount | null;
  isSaving: boolean;
  errorMessage: string | null;
  savedOrder: OrderRecord | null;
  savedDelivery?: OrderNotificationDelivery | null;
  onSaveWalkInOrder: (
    quantities: Record<string, number>,
    customer: WalkInCustomerDetails
  ) => Promise<boolean>;
  onResetSaved: () => void;
  onViewQueue: () => void;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CAMPUS_ID_RE = /^[A-Z0-9_-]{4,32}$/;

const WALKIN_PAYMENT_METHODS: Array<{
  id: PaymentMethod;
  labelKey:
    | 'paymentMethodCashCounter'
    | 'paymentMethodUpi'
    | 'paymentMethodCard'
    | 'paymentMethodWallet';
}> = [
  { id: 'cash_counter', labelKey: 'paymentMethodCashCounter' },
  { id: 'upi', labelKey: 'paymentMethodUpi' },
  { id: 'card', labelKey: 'paymentMethodCard' },
  { id: 'campus_wallet', labelKey: 'paymentMethodWallet' },
];

export function StaffWalkInTab({
  items,
  merchant,
  isSaving,
  errorMessage,
  savedOrder,
  savedDelivery,
  onSaveWalkInOrder,
  onResetSaved,
  onViewQueue,
}: StaffWalkInTabProps) {
  const { language, t } = useLanguage();
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [customerName, setCustomerName] = useState('');
  const [campusId, setCampusId] = useState('');
  const [notifyEmail, setNotifyEmail] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash_counter');
  const [markPaidImmediately, setMarkPaidImmediately] = useState(true);
  const [validationError, setValidationError] = useState<string | null>(null);

  function changeQty(itemId: string, delta: number) {
    setValidationError(null);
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
    setValidationError(null);
    const trimmedCampus = campusId.trim().toUpperCase();
    const trimmedEmail = notifyEmail.trim().toLowerCase();

    if (trimmedCampus && !CAMPUS_ID_RE.test(trimmedCampus)) {
      setValidationError(t('errorInvalidCampusId'));
      return;
    }
    if (trimmedEmail && !EMAIL_RE.test(trimmedEmail)) {
      setValidationError(t('errorInvalidEmail'));
      return;
    }

    const ok = await onSaveWalkInOrder(quantities, {
      customerName: customerName.trim() || 'Walk-in',
      campusId: trimmedCampus,
      notifyEmail: trimmedEmail,
      paymentMethod,
      markPaidImmediately,
    });
    if (ok) {
      setQuantities({});
      setCustomerName('');
      setCampusId('');
      setNotifyEmail('');
      setPaymentMethod('cash_counter');
      setMarkPaidImmediately(true);
    }
  }

  if (savedOrder) {
    const isUnpaid = savedOrder.status === 'pending_payment' || savedOrder.payment_status === 'pending';
    return (
      <div className="space-y-5">
        <section className="bg-white border border-[#E4DDD0] rounded-3xl p-6 sm:p-8 space-y-5">
          <div className="flex items-start gap-3">
            {isUnpaid ? (
              <AlertCircle className="w-7 h-7 text-[#B77911] shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="w-7 h-7 text-[#17378C] shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <div>
              <h1 className={`text-2xl font-bold ${isUnpaid ? 'text-[#8C5808]' : 'text-[#17378C]'}`}>
                {isUnpaid ? t('paymentPendingTitle') : t('staffWalkInSavedTitle')}
              </h1>
              <p className="text-sm text-[#5A6275] mt-1">
                {t('orderTypeWalkIn')} · #{savedOrder.order_number}
              </p>
            </div>
          </div>

          <div className="bg-[#17378C] text-white rounded-2xl p-5 flex items-center justify-between">
            <div>
              <p className="text-xs text-white/75">{t('orderNumberLabel')}</p>
              <p className="text-3xl font-bold text-white tabular-nums">#{savedOrder.order_number}</p>
            </div>
            <div className="text-right">
              <p className="text-xs text-white/75">{t('cartTotalLabel')}</p>
              <p className="text-2xl font-bold text-[#E5A11E] tabular-nums">₹{savedOrder.total_amount}</p>
            </div>
          </div>

          <DigitalBillPanel
            order={savedOrder}
            delivery={savedDelivery}
            merchant={merchant}
          />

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

  const combinedError = validationError || errorMessage;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-[#17378C]">{t('staffWalkInTitle')}</h1>
        <p className="text-sm text-[#5A6275] mt-1">{t('staffWalkInHelper')}</p>
      </div>

      {combinedError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#C03B2B]/30 bg-[#C03B2B]/5 text-sm text-[#C03B2B]"
        >
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          <span>{combinedError}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        <div className="lg:col-span-2 bg-white border border-[#E4DDD0] rounded-3xl divide-y divide-[#E4DDD0] overflow-hidden">
          {items.map((item) => {
            const isSoldOut = Boolean(item.out_of_stock) || item.is_available === 0;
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

          <div className="space-y-2.5 border-b border-[#E4DDD0] pb-4">
            <p className="text-xs font-bold text-[#17378C]">{t('walkInBillOptionalHeading')}</p>
            <input
              type="text"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder={t('fullNamePlaceholder')}
              aria-label={t('fullNameLabel')}
              className="w-full min-h-[40px] px-3 py-1.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] placeholder:text-[#5A6275]/60 focus:outline-none focus:bg-white focus:border-[#17378C]"
            />
            <input
              type="text"
              value={campusId}
              onChange={(e) => setCampusId(e.target.value.toUpperCase())}
              placeholder={t('campusIdPlaceholder')}
              aria-label={t('campusIdLabel')}
              className="w-full min-h-[40px] px-3 py-1.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] placeholder:text-[#5A6275]/60 focus:outline-none focus:bg-white focus:border-[#17378C] uppercase tabular-nums"
            />
            <input
              type="email"
              value={notifyEmail}
              onChange={(e) => setNotifyEmail(e.target.value)}
              placeholder={t('emailPlaceholder')}
              aria-label={t('emailLabel')}
              className="w-full min-h-[40px] px-3 py-1.5 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] placeholder:text-[#5A6275]/60 focus:outline-none focus:bg-white focus:border-[#17378C]"
            />
          </div>

          <div className="space-y-2.5 border-b border-[#E4DDD0] pb-4">
            <p className="text-xs font-bold text-[#17378C]">{t('walkInPaymentHeading')}</p>
            <div className="grid grid-cols-2 gap-2">
              {WALKIN_PAYMENT_METHODS.map((option) => {
                const selected = paymentMethod === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setPaymentMethod(option.id)}
                    aria-pressed={selected}
                    className={`min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                      selected
                        ? 'border-[#17378C] bg-[#E9EFFB] text-[#17378C]'
                        : 'border-[#E4DDD0] bg-[#FAF7F0] text-[#5A6275] hover:border-[#17378C]/40'
                    }`}
                  >
                    {t(option.labelKey)}
                  </button>
                );
              })}
            </div>

            <div className="space-y-1.5 pt-1">
              <button
                type="button"
                onClick={() => setMarkPaidImmediately(true)}
                aria-pressed={markPaidImmediately}
                className={`w-full text-left px-3 py-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                  markPaidImmediately
                    ? 'border-[#1B6B4A] bg-[#DCF0E6]/60 text-[#1B6B4A]'
                    : 'border-[#E4DDD0] bg-[#FAF7F0] text-[#5A6275]'
                }`}
              >
                {t('walkInMarkPaidNow')}
              </button>
              <button
                type="button"
                onClick={() => setMarkPaidImmediately(false)}
                aria-pressed={!markPaidImmediately}
                className={`w-full text-left px-3 py-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                  !markPaidImmediately
                    ? 'border-[#B77911] bg-[#E5A11E]/15 text-[#8C5808]'
                    : 'border-[#E4DDD0] bg-[#FAF7F0] text-[#5A6275]'
                }`}
              >
                {t('walkInKeepPending')}
              </button>
            </div>
          </div>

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

