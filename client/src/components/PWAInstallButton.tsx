// Reusable "Get App / Install App" button, 1-tap banner, & portal modal supporting Chromium native prompt, iOS Safari Add to Home Screen, and embedded iframe handoff.

import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Laptop,
  Share,
  Smartphone,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLanguage } from '../context/LanguageContext';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header' | 'card' | 'pill' | 'banner';
  showInstalledBadge?: boolean;
}

export function PWAInstallButton({
  variant = 'header',
  showInstalledBadge = false,
}: PWAInstallButtonProps) {
  const { t } = useLanguage();
  const {
    canNativeInstall,
    isInstalled,
    isIOS,
    isInIframe,
    bannerDismissed,
    dismissBanner,
    promptNativeInstall,
  } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    if (!showGuideModal) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowGuideModal(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [showGuideModal]);

  async function handleClick() {
    if (canNativeInstall) {
      const outcome = await promptNativeInstall();
      if (outcome === 'accepted') {
        setShowGuideModal(false);
        return;
      }
    }
    setShowGuideModal(true);
  }

  async function handleCopyLink(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2200);
    } catch {
      // Clipboard API unavailable in restricted contexts.
    }
  }

  if (isInstalled) {
    if (!showInstalledBadge || variant === 'banner') return null;
    return (
      <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#DCF0E6] border border-[#1B6B4A]/30 text-xs font-bold text-[#1B6B4A]">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{t('pwaInstalledBadge')}</span>
      </div>
    );
  }

  if (variant === 'banner') {
    if (!canNativeInstall || bannerDismissed) return null;
    return (
      <div className="bg-[#17378C] text-white border-b border-white/15 px-3 sm:px-6 py-2">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/pwa-192x192.png"
              alt="MEALO"
              className="w-7 h-7 rounded-lg border border-white/25 shrink-0"
            />
            <p className="text-xs font-semibold text-white/95 truncate">
              {t('pwaReadyBannerDesc')}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleClick()}
              className="min-h-[32px] px-3.5 py-1 rounded-full bg-[#E5A11E] hover:bg-[#D19014] text-[#1B243B] text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{t('pwaInstallAppBtn')}</span>
            </button>
            <button
              type="button"
              onClick={dismissBanner}
              aria-label={t('closeModal')}
              className="w-7 h-7 rounded-full hover:bg-white/15 text-white/80 flex items-center justify-center cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  const triggerButton =
    variant === 'card' ? (
      <button
        type="button"
        onClick={() => void handleClick()}
        className="w-full sm:w-auto min-h-[44px] px-5 py-2.5 rounded-full bg-[#17378C] hover:bg-[#10286B] text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
      >
        <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>{canNativeInstall ? t('pwaInstallAppBtn') : t('pwaGetAppBtn')}</span>
      </button>
    ) : variant === 'pill' ? (
      <button
        type="button"
        onClick={() => void handleClick()}
        className="min-h-[38px] px-4 py-1.5 rounded-full bg-[#17378C] hover:bg-[#10286B] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
      >
        <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{canNativeInstall ? t('pwaInstallAppBtn') : t('pwaGetAppBtn')}</span>
      </button>
    ) : (
      <button
        type="button"
        onClick={() => void handleClick()}
        aria-label={canNativeInstall ? t('pwaInstallAppBtn') : t('pwaGetAppBtn')}
        title={canNativeInstall ? t('pwaInstallAppBtn') : t('pwaGetAppBtn')}
        className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 min-h-[34px] sm:min-h-[36px] text-[11px] sm:text-xs font-bold rounded-full bg-[#17378C] hover:bg-[#10286B] text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{canNativeInstall ? t('pwaInstallAppBtn') : t('pwaGetAppBtn')}</span>
      </button>
    );

  const appOriginUrl =
    typeof window !== 'undefined' ? window.location.origin + '/' : '/';

  const modalNode =
    showGuideModal && typeof document !== 'undefined'
      ? createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="mealo-pwa-modal-title"
            className="fixed inset-0 z-[110] bg-black/55 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
            onClick={() => setShowGuideModal(false)}
          >
            <div
              className="w-full max-w-md bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4 my-auto max-h-[90vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <img
                    src="/pwa-192x192.png"
                    alt="MEALO"
                    className="w-11 h-11 rounded-2xl border border-[#E4DDD0] shrink-0"
                  />
                  <div className="min-w-0">
                    <h2 id="mealo-pwa-modal-title" className="text-lg font-bold text-[#17378C]">
                      {t('pwaModalTitle')}
                    </h2>
                    <p className="text-xs text-[#5A6275] leading-snug">{t('pwaModalSubtitle')}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowGuideModal(false)}
                  aria-label={t('closeModal')}
                  className="w-8 h-8 rounded-full bg-[#FAF7F0] text-[#5A6275] flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              {canNativeInstall && (
                <button
                  type="button"
                  onClick={() => void handleClick()}
                  className="w-full min-h-[46px] px-4 py-2.5 rounded-full bg-[#1B6B4A] hover:bg-[#14553A] text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{t('pwaTapInstallNowBtn')}</span>
                </button>
              )}

              {isInIframe && (
                <div className="rounded-2xl border border-[#C6D5F7] bg-[#EEF3FF] p-3.5 space-y-2.5">
                  <p className="text-xs text-[#17378C] font-medium leading-relaxed">
                    {t('pwaIframeHint')}
                  </p>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <a
                      href={appOriginUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 min-h-[42px] px-4 py-2 rounded-full bg-[#17378C] hover:bg-[#10286B] text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{t('pwaOpenNewTabBtn')}</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => void handleCopyLink(appOriginUrl)}
                      className="min-h-[42px] px-4 py-2 rounded-full border border-[#17378C]/25 bg-white hover:bg-[#FAF7F0] text-[#17378C] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
                    >
                      {copiedLink ? (
                        <Check className="w-3.5 h-3.5 text-[#1B6B4A]" aria-hidden="true" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>{copiedLink ? t('pwaLinkCopiedBtn') : t('pwaCopyLinkBtn')}</span>
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-2.5 text-xs text-[#1B243B]">
                {isIOS ? (
                  <div className="rounded-2xl border border-[#E4DDD0] bg-[#FAF7F0] p-3.5 space-y-2">
                    <p className="font-bold text-[#17378C] inline-flex items-center gap-1.5">
                      <Share className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>{t('pwaIosTitle')}</span>
                    </p>
                    <ol className="list-decimal list-inside space-y-1 text-[#5A6275] leading-relaxed">
                      <li>{t('pwaIosStep1')}</li>
                      <li>{t('pwaIosStep2')}</li>
                      <li>{t('pwaIosStep3')}</li>
                    </ol>
                  </div>
                ) : (
                  <>
                    <div className="rounded-2xl border border-[#E4DDD0] bg-[#FAF7F0] p-3.5 space-y-1">
                      <p className="font-bold text-[#17378C] inline-flex items-center gap-1.5">
                        <Smartphone className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>{t('pwaAndroidTitle')}</span>
                      </p>
                      <p className="text-[#5A6275] leading-relaxed">{t('pwaAndroidSteps')}</p>
                    </div>
                    <div className="rounded-2xl border border-[#E4DDD0] bg-[#FAF7F0] p-3.5 space-y-1">
                      <p className="font-bold text-[#1B6B4A] inline-flex items-center gap-1.5">
                        <Laptop className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>{t('pwaDesktopTitle')}</span>
                      </p>
                      <p className="text-[#5A6275] leading-relaxed">{t('pwaDesktopSteps')}</p>
                    </div>
                  </>
                )}
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => setShowGuideModal(false)}
                  className="min-h-[40px] px-5 py-2 rounded-full border border-[#E4DDD0] bg-white hover:bg-[#FAF7F0] text-xs font-bold text-[#1B243B] cursor-pointer"
                >
                  {t('closeModal')}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      {triggerButton}
      {modalNode}
    </>
  );
}
