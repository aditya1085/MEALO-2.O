// Admin Payments & Settlement Account portal: Direct UPI status, Canteen receiving bank details, official QR code upload/preview, KPI summary, and Verified Payment Ledger.

import {
  AlertCircle,
  AlertTriangle,
  Building2,
  CheckCircle2,
  Landmark,
  QrCode,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { getPaymentMethodText } from '../lib/firestoreApi';
import type {
  AdminPaymentLedgerResponse,
  MerchantSettlementAccount,
  PaymentConfig,
} from '../lib/types';
import { PaymentQrDisplay } from './PaymentQrDisplay';

interface AdminPaymentsTabProps {
  paymentConfig: PaymentConfig | null;
  ledger: AdminPaymentLedgerResponse | null;
  isLoading: boolean;
  errorMessage: string | null;
  onRefresh: () => void;
  onSaveMerchantAccount: (
    account: Omit<MerchantSettlementAccount, 'configured_by_admin' | 'updated_at' | 'qr_image_path'>
  ) => Promise<boolean>;
  onUploadQrImage: (file: File) => Promise<boolean>;
  onDeleteQrImage: () => Promise<boolean>;
}

const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const LAST4_RE = /^\d{4}$/;
const UPI_ID_RE = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z]{2,32}$/;
const ALLOWED_QR_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_QR_BYTES = 2 * 1024 * 1024;

function formatDateTime(ts: string, locale: 'en' | 'hi'): string {
  const iso = ts.includes('T') ? ts : `${ts.replace(' ', 'T')}Z`;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return ts;
  return date.toLocaleString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AdminPaymentsTab({
  paymentConfig,
  ledger,
  isLoading,
  errorMessage,
  onRefresh,
  onSaveMerchantAccount,
  onUploadQrImage,
  onDeleteQrImage,
}: AdminPaymentsTabProps) {
  const { language, t } = useLanguage();
  const merchant = ledger?.merchant ?? paymentConfig?.merchant ?? null;
  const qrFileInputRef = useRef<HTMLInputElement | null>(null);

  const [businessName, setBusinessName] = useState('');
  const [accountHolderName, setAccountHolderName] = useState('');
  const [bankName, setBankName] = useState('');
  const [branchName, setBranchName] = useState('');
  const [accountType, setAccountType] = useState<'current' | 'savings'>('current');
  const [accountLast4, setAccountLast4] = useState('');
  const [ifscCode, setIfscCode] = useState('');
  const [upiId, setUpiId] = useState('');
  const [supportEmail, setSupportEmail] = useState('');

  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  const [isUploadingQr, setIsUploadingQr] = useState(false);
  const [isDeletingQr, setIsDeletingQr] = useState(false);
  const [qrStatusNotice, setQrStatusNotice] = useState<{ ok: boolean; message: string } | null>(
    null
  );

  useEffect(() => {
    if (!merchant) return;
    setBusinessName(merchant.business_name);
    setAccountHolderName(merchant.account_holder_name);
    setBankName(merchant.bank_name);
    setBranchName(merchant.branch_name || '');
    setAccountType(merchant.account_type === 'savings' ? 'savings' : 'current');
    setAccountLast4(merchant.account_last4);
    setIfscCode(merchant.ifsc_code);
    setUpiId(merchant.upi_id || '');
    setSupportEmail(merchant.support_email || '');
  }, [
    merchant?.business_name,
    merchant?.account_holder_name,
    merchant?.bank_name,
    merchant?.branch_name,
    merchant?.account_type,
    merchant?.account_last4,
    merchant?.ifsc_code,
    merchant?.upi_id,
    merchant?.support_email,
  ]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setSavedNotice(false);

    const cleanBusiness = businessName.trim();
    const cleanHolder = accountHolderName.trim();
    const cleanBank = bankName.trim();
    const cleanBranch = branchName.trim();
    const cleanLast4 = accountLast4.replace(/\D/g, '').slice(-4);
    const cleanIfsc = ifscCode.trim().toUpperCase();
    const cleanUpi = upiId.trim();
    const cleanSupport = supportEmail.trim().toLowerCase();

    if (
      cleanBusiness.length < 2 ||
      cleanHolder.length < 2 ||
      cleanBank.length < 2 ||
      !LAST4_RE.test(cleanLast4) ||
      !IFSC_RE.test(cleanIfsc) ||
      !UPI_ID_RE.test(cleanUpi)
    ) {
      setFormError(t('adminAccountValidationError'));
      return;
    }

    setIsSaving(true);
    try {
      const ok = await onSaveMerchantAccount({
        business_name: cleanBusiness,
        account_holder_name: cleanHolder,
        bank_name: cleanBank,
        branch_name: cleanBranch,
        account_type: accountType,
        account_last4: cleanLast4,
        ifsc_code: cleanIfsc,
        upi_id: cleanUpi,
        support_email: cleanSupport,
      });
      if (ok) {
        setSavedNotice(true);
        window.setTimeout(() => setSavedNotice(false), 4500);
      }
    } finally {
      setIsSaving(false);
    }
  }

  async function handleQrFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setQrStatusNotice(null);
    if (!ALLOWED_QR_TYPES.has(file.type)) {
      setQrStatusNotice({ ok: false, message: t('imageTypeError') });
      return;
    }
    if (file.size > MAX_QR_BYTES) {
      setQrStatusNotice({ ok: false, message: t('imageTooLargeError') });
      return;
    }

    setIsUploadingQr(true);
    try {
      const ok = await onUploadQrImage(file);
      if (ok) {
        setQrStatusNotice({ ok: true, message: t('adminQrUploadedNotice') });
      } else {
        setQrStatusNotice({ ok: false, message: t('errorGeneric') });
      }
    } finally {
      setIsUploadingQr(false);
    }
  }

  async function handleRemoveQr() {
    setQrStatusNotice(null);
    setIsDeletingQr(true);
    try {
      const ok = await onDeleteQrImage();
      if (ok) {
        setQrStatusNotice({ ok: true, message: t('adminQrRemovedNotice') });
      } else {
        setQrStatusNotice({ ok: false, message: t('errorGeneric') });
      }
    } finally {
      setIsDeletingQr(false);
    }
  }

  const summary = ledger?.summary ?? {
    totalVerifiedAmount: 0,
    upiTotal: 0,
    upiCount: 0,
    counterTotal: 0,
    counterCount: 0,
    pendingCount: 0,
    pendingAmount: 0,
  };
  const transactions = ledger?.transactions ?? [];
  const upiReady = Boolean(paymentConfig?.upiReady || (merchant?.upi_id && UPI_ID_RE.test(merchant.upi_id)));

  const previewMerchant: MerchantSettlementAccount | null = merchant
    ? {
        ...merchant,
        business_name: businessName.trim() || merchant.business_name,
        account_holder_name: accountHolderName.trim() || merchant.account_holder_name,
        bank_name: bankName.trim() || merchant.bank_name,
        branch_name: branchName.trim(),
        account_type: accountType,
        account_last4: accountLast4.replace(/\D/g, '').slice(-4) || merchant.account_last4,
        ifsc_code: ifscCode.trim().toUpperCase() || merchant.ifsc_code,
        upi_id: upiId.trim(),
      }
    : null;

  const inputClass =
    'w-full min-h-[42px] px-3.5 py-2 text-sm bg-[#FAF7F0] border border-[#E4DDD0] rounded-xl text-[#1B243B] placeholder:text-[#5A6275]/60 focus:outline-none focus:bg-white focus:border-[#17378C]';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#17378C]">{t('adminPaymentsTitle')}</h1>
          <p className="text-sm text-[#5A6275] mt-1">{t('adminPaymentsHelper')}</p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          className="min-h-[40px] px-4 py-1.5 rounded-full border border-[#E4DDD0] bg-white hover:bg-[#E9EFFB] text-xs font-semibold text-[#17378C] inline-flex items-center gap-1.5 transition-colors self-start sm:self-auto whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{t('refreshOrdersButton')}</span>
        </button>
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

      {/* 4 KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#E4DDD0] rounded-2xl p-4 space-y-1">
          <p className="text-xs font-semibold text-[#5A6275]">{t('adminKpiTotalVerified')}</p>
          <p className="text-2xl font-bold text-[#17378C] tabular-nums">
            ₹{summary.totalVerifiedAmount}
          </p>
          {Boolean(summary.refundedCount && summary.refundedCount > 0) && (
            <p className="text-xs text-[#5A6275] tabular-nums">
              {t('adminNetRevenueLabel')}: ₹{summary.netVerifiedAmount ?? summary.totalVerifiedAmount}{' '}
              ({summary.refundedCount} {t('adminRefundsCountLabel')} · ₹{summary.refundedTotal ?? 0})
            </p>
          )}
        </div>

        <div className="bg-white border border-[#E4DDD0] rounded-2xl p-4 space-y-1">
          <p className="text-xs font-semibold text-[#5A6275]">{t('adminKpiUpiCollected')}</p>
          <p className="text-2xl font-bold text-[#1B6B4A] tabular-nums">₹{summary.upiTotal}</p>
          <p className="text-xs text-[#5A6275] tabular-nums">{summary.upiCount} txns</p>
        </div>

        <div className="bg-white border border-[#E4DDD0] rounded-2xl p-4 space-y-1">
          <p className="text-xs font-semibold text-[#5A6275]">{t('adminKpiCounterCollected')}</p>
          <p className="text-2xl font-bold text-[#1B243B] tabular-nums">
            ₹{summary.counterTotal}
          </p>
          <p className="text-xs text-[#5A6275] tabular-nums">{summary.counterCount} txns</p>
        </div>

        <div className="bg-white border border-[#E4DDD0] rounded-2xl p-4 space-y-1">
          <p className="text-xs font-semibold text-[#5A6275]">{t('adminKpiUnpaidPending')}</p>
          <p className="text-2xl font-bold text-[#B77911] tabular-nums">{summary.pendingCount}</p>
          {summary.pendingAmount > 0 && (
            <p className="text-xs text-[#5A6275] tabular-nums">₹{summary.pendingAmount}</p>
          )}
        </div>
      </div>

      {/* Direct UPI Active Status Strip */}
      <section className="bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
              upiReady ? 'bg-[#DCF0E6] text-[#1B6B4A]' : 'bg-[#FFF3D6] text-[#9A630A]'
            }`}
          >
            <QrCode className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-base font-bold text-[#17378C]">
              {t('adminDirectUpiStatusHeading')}
            </h2>
            <p className="text-xs text-[#5A6275] mt-0.5 leading-relaxed">
              {upiReady && merchant
                ? `${t('adminDirectUpiActiveDesc')} · ${merchant.upi_id} (${merchant.bank_name} •••• ${merchant.account_last4})`
                : t('upiNotConfiguredNotice')}
            </p>
          </div>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 text-xs font-bold ${
            upiReady ? 'text-[#1B6B4A]' : 'text-[#9A630A]'
          }`}
        >
          {upiReady ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
          <span>{upiReady ? t('directUpiActiveLabel') : t('upiNeedsSetupLabel')}</span>
        </span>
      </section>

      {/* Bank Settlement Details & Exact-Amount Direct UPI QR Preview */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Bank Account & UPI Form */}
        <section className="xl:col-span-7 bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-2.5">
            <Landmark className="w-5 h-5 text-[#17378C] mt-0.5 shrink-0" aria-hidden="true" />
            <div>
              <h2 className="text-base font-bold text-[#17378C]">
                {t('adminMerchantFormHeading')}
              </h2>
              <p className="text-xs text-[#5A6275] mt-0.5">{t('adminMerchantFormHelper')}</p>
            </div>
          </div>

          {merchant && !merchant.configured_by_admin && (
            <div className="rounded-2xl border border-[#E5A11E]/50 bg-[#FFF9ED] px-4 py-3 flex items-start gap-2 text-xs text-[#9A630A]">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              <span>{t('adminDefaultAccountBanner')}</span>
            </div>
          )}

          {formError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3.5 rounded-2xl border border-[#C03B2B]/30 bg-[#C03B2B]/5 text-xs text-[#C03B2B]"
            >
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              <span>{formError}</span>
            </div>
          )}

          {savedNotice && (
            <div className="flex items-center gap-2 p-3.5 rounded-2xl border border-[#1B6B4A]/30 bg-[#DCF0E6]/70 text-xs font-semibold text-[#1B6B4A]">
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t('adminAccountSavedNotice')}</span>
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="merchant-business-name"
                  className="block text-xs font-bold text-[#1B243B] mb-1.5"
                >
                  {t('adminBusinessNameLabel')}
                </label>
                <input
                  id="merchant-business-name"
                  type="text"
                  required
                  maxLength={80}
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  className={inputClass}
                />
              </div>

              <div>
                <label
                  htmlFor="merchant-holder-name"
                  className="block text-xs font-bold text-[#1B243B] mb-1.5"
                >
                  {t('adminAccountHolderLabel')}
                </label>
                <input
                  id="merchant-holder-name"
                  type="text"
                  required
                  maxLength={80}
                  value={accountHolderName}
                  onChange={(e) => setAccountHolderName(e.target.value)}
                  className={inputClass}
                />
              </div>

              <div>
                <label
                  htmlFor="merchant-bank-name"
                  className="block text-xs font-bold text-[#1B243B] mb-1.5"
                >
                  {t('adminBankNameLabel')}
                </label>
                <input
                  id="merchant-bank-name"
                  type="text"
                  required
                  maxLength={80}
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  className={inputClass}
                />
              </div>

              <div>
                <label
                  htmlFor="merchant-branch-name"
                  className="block text-xs font-bold text-[#1B243B] mb-1.5"
                >
                  {t('adminBranchNameLabel')}
                </label>
                <input
                  id="merchant-branch-name"
                  type="text"
                  maxLength={80}
                  value={branchName}
                  onChange={(e) => setBranchName(e.target.value)}
                  placeholder={t('adminBranchNamePlaceholder')}
                  className={inputClass}
                />
              </div>

              <div>
                <label
                  htmlFor="merchant-account-type"
                  className="block text-xs font-bold text-[#1B243B] mb-1.5"
                >
                  {t('adminAccountTypeLabel')}
                </label>
                <select
                  id="merchant-account-type"
                  value={accountType}
                  onChange={(e) =>
                    setAccountType(e.target.value === 'savings' ? 'savings' : 'current')
                  }
                  className={inputClass}
                >
                  <option value="current">{t('accountTypeCurrent')}</option>
                  <option value="savings">{t('accountTypeSavings')}</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="merchant-last4"
                    className="block text-xs font-bold text-[#1B243B] mb-1.5"
                  >
                    {t('adminAccountLast4Label')}
                  </label>
                  <input
                    id="merchant-last4"
                    type="text"
                    inputMode="numeric"
                    required
                    maxLength={4}
                    value={accountLast4}
                    onChange={(e) => setAccountLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="4821"
                    className={`${inputClass} tabular-nums`}
                  />
                </div>

                <div>
                  <label
                    htmlFor="merchant-ifsc"
                    className="block text-xs font-bold text-[#1B243B] mb-1.5"
                  >
                    {t('adminIfscLabel')}
                  </label>
                  <input
                    id="merchant-ifsc"
                    type="text"
                    required
                    maxLength={11}
                    value={ifscCode}
                    onChange={(e) =>
                      setIfscCode(
                        e.target.value
                          .toUpperCase()
                          .replace(/[^A-Z0-9]/g, '')
                          .slice(0, 11)
                      )
                    }
                    placeholder="SBIN0004821"
                    className={`${inputClass} uppercase tabular-nums`}
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="merchant-upi-id"
                  className="block text-xs font-bold text-[#1B243B] mb-1.5"
                >
                  {t('adminUpiIdLabel')}
                </label>
                <input
                  id="merchant-upi-id"
                  type="text"
                  required
                  maxLength={96}
                  value={upiId}
                  onChange={(e) => setUpiId(e.target.value)}
                  placeholder="canteen@okicici"
                  className={`${inputClass} tabular-nums`}
                />
              </div>

              <div>
                <label
                  htmlFor="merchant-support-email"
                  className="block text-xs font-bold text-[#1B243B] mb-1.5"
                >
                  {t('adminSupportEmailLabel')}
                </label>
                <input
                  id="merchant-support-email"
                  type="email"
                  maxLength={120}
                  value={supportEmail}
                  onChange={(e) => setSupportEmail(e.target.value)}
                  placeholder="canteen@campus.edu"
                  className={inputClass}
                />
              </div>
            </div>

            <div className="pt-1">
              <button
                type="submit"
                disabled={isSaving}
                className="min-h-[44px] px-5 py-2 rounded-full bg-[#17378C] hover:bg-[#10286B] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Save className="w-4 h-4" aria-hidden="true" />
                <span>{isSaving ? t('adminSavingAccount') : t('adminSaveAccountButton')}</span>
              </button>
            </div>
          </form>
        </section>

        {/* Right: Direct UPI QR Code Live Preview & Optional Official QR Upload */}
        <section className="xl:col-span-5 bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-2.5">
            <QrCode className="w-5 h-5 text-[#17378C] mt-0.5 shrink-0" aria-hidden="true" />
            <div>
              <h2 className="text-base font-bold text-[#17378C]">{t('adminQrSectionHeading')}</h2>
              <p className="text-xs text-[#5A6275] mt-0.5">{t('adminQrSectionHelper')}</p>
            </div>
          </div>

          {qrStatusNotice && (
            <div
              role="status"
              className={`flex items-start gap-2 rounded-2xl border px-3.5 py-2.5 text-xs font-semibold ${
                qrStatusNotice.ok
                  ? 'border-[#1B6B4A]/30 bg-[#DCF0E6]/70 text-[#1B6B4A]'
                  : 'border-[#C03B2B]/30 bg-[#C03B2B]/5 text-[#C03B2B]'
              }`}
            >
              {qrStatusNotice.ok ? (
                <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              ) : (
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              )}
              <span>{qrStatusNotice.message}</span>
            </div>
          )}

          {previewMerchant && <PaymentQrDisplay merchant={previewMerchant} compact />}

          <div className="flex flex-wrap items-center gap-2.5">
            <input
              ref={qrFileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => void handleQrFileChange(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={isUploadingQr}
              onClick={() => qrFileInputRef.current?.click()}
              className="flex-1 min-h-[42px] px-4 py-2 rounded-full bg-[#17378C] hover:bg-[#10286B] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isUploadingQr ? t('adminQrUploading') : t('adminQrUploadButton')}</span>
            </button>

            {merchant?.qr_image_path && (
              <button
                type="button"
                disabled={isDeletingQr}
                onClick={() => void handleRemoveQr()}
                className="min-h-[42px] px-4 py-2 rounded-full border border-[#C03B2B]/40 bg-white hover:bg-[#C03B2B]/5 disabled:opacity-60 text-[#C03B2B] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('adminQrRemoveButton')}</span>
              </button>
            )}
          </div>
        </section>
      </div>

      {/* Verified Payment Ledger Table */}
      <section className="bg-white border border-[#E4DDD0] rounded-3xl overflow-hidden">
        <div className="p-5 sm:p-6 border-b border-[#E4DDD0] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#1B6B4A]" aria-hidden="true" />
            <h2 className="text-base font-bold text-[#17378C]">{t('adminLedgerHeading')}</h2>
          </div>
          <span className="text-xs font-semibold text-[#5A6275] tabular-nums">
            {transactions.length}
          </span>
        </div>

        {isLoading && !ledger ? (
          <div className="p-6 text-sm text-[#5A6275]">{t('loading')}</div>
        ) : transactions.length === 0 ? (
          <div className="p-6 text-sm text-[#5A6275]">{t('adminLedgerEmpty')}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#E4DDD0] bg-[#FAF7F0] text-xs font-bold text-[#5A6275]">
                  <th className="py-3 px-4">{t('ledgerColTime')}</th>
                  <th className="py-3 px-4">{t('ledgerColToken')}</th>
                  <th className="py-3 px-4">{t('ledgerColStudent')}</th>
                  <th className="py-3 px-4">{t('ledgerColMethod')}</th>
                  <th className="py-3 px-4">{t('ledgerColSettledTo')}</th>
                  <th className="py-3 px-4 text-right">{t('ledgerColAmount')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4DDD0]">
                {transactions.map((tx) => (
                  <tr key={tx.id} className="hover:bg-[#FAF7F0]/70">
                    <td className="py-3 px-4 text-xs text-[#5A6275] tabular-nums whitespace-nowrap">
                      {formatDateTime(tx.created_at, language)}
                    </td>
                    <td className="py-3 px-4 font-bold text-[#17378C] tabular-nums whitespace-nowrap">
                      #{tx.order_number}
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-semibold text-[#1B243B]">{tx.customer_name}</p>
                      {tx.campus_id && (
                        <p className="text-xs text-[#5A6275] tabular-nums">{tx.campus_id}</p>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-semibold text-[#1B243B] text-xs">
                        {getPaymentMethodText(tx.payment_method, language)}
                      </p>
                      <p className="text-xs text-[#5A6275] tabular-nums">
                        {tx.payment_ref || tx.instrument_detail || tx.id}
                      </p>
                    </td>
                    <td className="py-3 px-4">
                      <div className="inline-flex items-start gap-1.5 text-xs">
                        <Building2
                          className="w-3.5 h-3.5 text-[#17378C] mt-0.5 shrink-0"
                          aria-hidden="true"
                        />
                        <div>
                          <p className="font-semibold text-[#1B243B]">{tx.settled_to_name}</p>
                          <p className="text-[#5A6275] tabular-nums">
                            {tx.settled_to_bank} · •••• {tx.settled_to_account_last4} ·{' '}
                            {tx.settled_to_ifsc}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-bold text-[#1B6B4A] tabular-nums whitespace-nowrap">
                      <div>₹{tx.amount}</div>
                      {tx.refund_status === 'processed' && (tx.refund_amount ?? 0) > 0 && (
                        <div className="text-[11px] font-medium text-[#C03B2B]">
                          {t('refundProcessedLabel')} ({tx.refund_ref})
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
