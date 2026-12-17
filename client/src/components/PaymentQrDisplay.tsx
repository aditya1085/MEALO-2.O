// Reusable Direct UPI Payment QR Scanner display: auto-generates an exact-amount UPI QR code (GPay/PhonePe/Paytm/BHIM) using saved merchant bank & UPI details.

import { Check, Copy, ExternalLink, QrCode, ShieldCheck } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import type { MerchantSettlementAccount } from '../lib/types';

interface PaymentQrDisplayProps {
  merchant: MerchantSettlementAccount;
  amount?: number;
  orderNumber?: string;
  compact?: boolean;
}

const SAFE_QR_PATH_RE = /^\/images\/payment\/[a-zA-Z0-9._-]+$/;
const SAFE_UPI_RE = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z]{2,32}$/;

function buildUpiPayUri(
  merchant: MerchantSettlementAccount,
  amount?: number,
  orderNumber?: string
): string | null {
  const upiId = merchant.upi_id.trim();
  if (!SAFE_UPI_RE.test(upiId)) return null;

  const params = new URLSearchParams();
  params.set('pa', upiId);
  params.set('pn', merchant.account_holder_name || merchant.business_name || 'MEALO Canteen');
  params.set('cu', 'INR');
  if (typeof amount === 'number' && Number.isFinite(amount) && amount > 0) {
    params.set('am', amount.toFixed(2));
  }
  params.set('tn', orderNumber ? `MEALO Token #${orderNumber}` : 'MEALO Canteen Order');
  return `upi://pay?${params.toString()}`;
}

function formatRupees(amount: number): string {
  return Number.isInteger(amount) ? String(amount) : amount.toFixed(2);
}

export function PaymentQrDisplay({
  merchant,
  amount,
  orderNumber,
  compact = false,
}: PaymentQrDisplayProps) {
  const { t } = useLanguage();
  const hasUploadedQr = SAFE_QR_PATH_RE.test(merchant.qr_image_path || '');
  const hasOrderAmount = typeof amount === 'number' && Number.isFinite(amount) && amount > 0;
  const upiUri = buildUpiPayUri(merchant, hasOrderAmount ? amount : undefined, orderNumber);

  // Always prioritize the exact-amount UPI QR whenever an order amount is present.
  const [mode, setMode] = useState<'uploaded' | 'upi'>(() =>
    hasOrderAmount && upiUri ? 'upi' : hasUploadedQr ? 'uploaded' : 'upi'
  );
  const [generatedDataUrl, setGeneratedDataUrl] = useState<string | null>(null);
  const [uploadedImgFailed, setUploadedImgFailed] = useState(false);
  const [copiedUpi, setCopiedUpi] = useState(false);

  useEffect(() => {
    setUploadedImgFailed(false);
    if (hasOrderAmount && upiUri) {
      setMode('upi');
    } else if (hasUploadedQr) {
      setMode('uploaded');
    } else {
      setMode('upi');
    }
  }, [hasOrderAmount, hasUploadedQr, merchant.qr_image_path, upiUri]);

  useEffect(() => {
    let active = true;
    if (!upiUri) {
      setGeneratedDataUrl(null);
      return;
    }

    QRCode.toDataURL(upiUri, {
      width: compact ? 220 : 256,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#10286B',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (active) setGeneratedDataUrl(url);
      })
      .catch(() => {
        if (active) setGeneratedDataUrl(null);
      });

    return () => {
      active = false;
    };
  }, [upiUri, compact]);

  async function handleCopyUpiId() {
    if (!merchant.upi_id) return;
    try {
      await navigator.clipboard.writeText(merchant.upi_id.trim());
      setCopiedUpi(true);
      window.setTimeout(() => setCopiedUpi(false), 2000);
    } catch {
      // Ignore clipboard permission errors in restricted contexts.
    }
  }

  const showUploaded = mode === 'uploaded' && hasUploadedQr && !uploadedImgFailed;
  const canToggle = hasUploadedQr && !uploadedImgFailed && Boolean(generatedDataUrl);
  const isSafeUpiLink = Boolean(upiUri && upiUri.startsWith('upi://pay?'));

  return (
    <div className="bg-white border border-[#E4DDD0] rounded-2xl p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#17378C]">
          <QrCode className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('verifiedQrTitle')}</span>
        </div>

        {canToggle && (
          <div className="inline-flex rounded-lg bg-[#FAF7F0] border border-[#E4DDD0] p-0.5 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setMode('upi')}
              className={`px-2.5 py-1 rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'upi'
                  ? 'bg-[#17378C] text-white'
                  : 'text-[#5A6275] hover:text-[#1B243B]'
              }`}
            >
              {hasOrderAmount
                ? `${t('qrModeExactUpi')} ₹${formatRupees(amount)}`
                : t('qrModeAutoUpi')}
            </button>
            <button
              type="button"
              onClick={() => setMode('uploaded')}
              className={`px-2.5 py-1 rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'uploaded'
                  ? 'bg-[#17378C] text-white'
                  : 'text-[#5A6275] hover:text-[#1B243B]'
              }`}
            >
              {t('qrModeOfficial')}
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-col items-center justify-center rounded-xl bg-[#FAF7F0] border border-[#E4DDD0] p-4">
        {hasOrderAmount && (
          <div className="mb-3 text-center">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#5A6275]">
              {t('upiScanExactAmountLabel')}
            </p>
            <p className="text-2xl font-bold text-[#17378C] tabular-nums leading-tight mt-0.5">
              ₹{formatRupees(amount)}
              {orderNumber ? (
                <span className="text-sm font-semibold text-[#5A6275] ml-1.5">#{orderNumber}</span>
              ) : null}
            </p>
          </div>
        )}

        {showUploaded ? (
          <img
            src={merchant.qr_image_path}
            alt={`${merchant.business_name} UPI QR Code`}
            referrerPolicy="no-referrer"
            onError={() => setUploadedImgFailed(true)}
            className={`${compact ? 'w-48 h-48' : 'w-56 h-56'} object-contain bg-white rounded-xl p-2 border border-[#E4DDD0] shadow-xs`}
          />
        ) : generatedDataUrl ? (
          <img
            src={generatedDataUrl}
            alt={`${merchant.business_name} Exact-Amount UPI QR Code`}
            referrerPolicy="no-referrer"
            className={`${compact ? 'w-48 h-48' : 'w-56 h-56'} object-contain bg-white rounded-xl p-2 border border-[#E4DDD0] shadow-xs`}
          />
        ) : (
          <div className="w-48 h-48 rounded-xl bg-white border border-dashed border-[#D4CCC0] flex flex-col items-center justify-center text-center p-4 gap-2 text-xs text-[#5A6275]">
            <QrCode className="w-8 h-8 text-[#17378C]/40" aria-hidden="true" />
            <span>{t('qrNotAvailableYet')}</span>
          </div>
        )}

        <p className="mt-2.5 text-[11px] font-semibold text-[#17378C] text-center">
          {t('upiSupportedAppsLine')}
        </p>

        <div className="mt-2 text-center space-y-0.5">
          <p className="text-xs font-bold text-[#1B243B]">{merchant.account_holder_name}</p>
          <p className="text-[11px] text-[#5A6275] tabular-nums">
            {merchant.bank_name} · A/C •••• {merchant.account_last4}
          </p>
          {merchant.upi_id && (
            <p className="text-xs font-semibold text-[#17378C] tabular-nums select-all pt-0.5">
              {merchant.upi_id}
            </p>
          )}
        </div>

        {(merchant.upi_id || isSafeUpiLink) && (
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            {merchant.upi_id && (
              <button
                type="button"
                onClick={() => void handleCopyUpiId()}
                className="min-h-[34px] px-3 py-1.5 rounded-full border border-[#E4DDD0] bg-white hover:bg-[#E9EFFB] text-[#17378C] text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                {copiedUpi ? (
                  <Check className="w-3.5 h-3.5 text-[#1B6B4A]" aria-hidden="true" />
                ) : (
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>{copiedUpi ? t('upiIdCopiedLabel') : t('copyUpiIdButton')}</span>
              </button>
            )}

            {isSafeUpiLink && upiUri && (
              <a
                href={upiUri}
                className="min-h-[36px] px-3.5 py-1.5 rounded-full bg-[#1B6B4A] hover:bg-[#15563B] text-white text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors shadow-xs"
              >
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {t('openUpiAppButton')}
                  {hasOrderAmount ? ` · ₹${formatRupees(amount)}` : ''}
                </span>
              </a>
            )}
          </div>
        )}
      </div>

      <p className="text-[11px] text-[#5A6275] leading-relaxed flex items-start gap-1.5">
        <ShieldCheck className="w-3.5 h-3.5 text-[#1B6B4A] shrink-0 mt-0.5" aria-hidden="true" />
        <span>{t('qrSafePaymentHelper')}</span>
      </p>
    </div>
  );
}
