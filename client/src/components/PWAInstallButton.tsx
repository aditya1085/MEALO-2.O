// "Get App / Install App" button with native Chromium install dialog and guided Phone/Laptop/iOS Safari install modal.

import {
  CheckCircle2,
  Download,
  ExternalLink,
  Laptop,
  Share,
  Smartphone,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header' | 'card' | 'pill';
  showInstalledBadge?: boolean;
}

export function PWAInstallButton({
  variant = 'header',
  showInstalledBadge = false,
}: PWAInstallButtonProps) {
  const { t } = useLanguage();
  const { canNativeInstall, isInstalled, isIOS, isInIframe, promptNativeInstall } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);

  useEffect(() => {
    if (!showGuideModal) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setShowGuideModal(false);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showGuideModal]);

  async function handleClick() {
    if (canNativeInstall) {
      const outcome = await promptNativeInstall();
      if (outcome !== 'unavailable') return;
    }
    setShowGuideModal(true);
  }

  if (isInstalled) {
    if (!showInstalledBadge) return null;
    return (
      <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#DCF0E6] border border-[#1B6B4A]/30 text-xs font-bold text-[#1B6B4A]">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{t('pwaInstalledBadge')}</span>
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
        className="min-h-[38px] px-3.5 py-1.5 rounded-full bg-[#17378C] hover:bg-[#10286B] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
      >
        <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{t('pwaGetAppBtn')}</span>
      </button>
    ) : (
      <button
        type="button"
        onClick={() => void handleClick()}
        aria-label={t('pwaGetAppBtn')}
        title={t('pwaGetAppBtn')}
        className="inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3.5 py-1.5 min-h-[38px] text-[11px] sm:text-xs font-bold rounded-full bg-[#17378C] hover:bg-[#10286B] text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{t('pwaGetAppBtn')}</span>
      </button>
    );

  return (
    <>
      {triggerButton}

      {showGuideModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="mealo-pwa-modal-title"
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setShowGuideModal(false)}
        >
          <div
            className="w-full max-w-md bg-white border border-[#E4DDD0] rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4 my-auto"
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
                  <p className="text-xs text-[#5A6275]">{t('pwaModalSubtitle')}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                aria-label={t('closeModal')}
                className="w-8 h-8 rounded-full bg-[#FAF7F0] text-[#5A6275] hover:text-[#1B243B] flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {isInIframe && (
              <div className="rounded-2xl border border-[#C6D5F7] bg-[#EEF3FF] p-3.5 space-y-2.5">
                <p className="text-xs text-[#17378C] font-semibold leading-relaxed">
                  {t('pwaIframeHint')}
                </p>
                <a
                  href={typeof window !== 'undefined' ? window.location.href : '/'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[40px] px-4 py-2 rounded-full bg-[#17378C] hover:bg-[#10286B] text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{t('pwaOpenNewTabBtn')}</span>
                </a>
              </div>
            )}

            <div className="space-y-3 text-xs text-[#1B243B]">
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
                  <div className="rounded-2xl border border-[#E4DDD0] bg-[#FAF7F0] p-3.5 space-y-1.5">
                    <p className="font-bold text-[#17378C] inline-flex items-center gap-1.5">
                      <Smartphone className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>{t('pwaAndroidTitle')}</span>
                    </p>
                    <p className="text-[#5A6275] leading-relaxed">{t('pwaAndroidSteps')}</p>
                  </div>
                  <div className="rounded-2xl border border-[#E4DDD0] bg-[#FAF7F0] p-3.5 space-y-1.5">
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
        </div>
      )}
    </>
  );
}
