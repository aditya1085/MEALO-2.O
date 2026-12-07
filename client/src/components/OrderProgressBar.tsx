// 4-step order progress indicator (Received -> Preparing -> Ready -> Collected) with payment-pending and cancelled states.

import { AlertTriangle, Check, XCircle } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import type { OrderStatus } from '../lib/types';

const STEPS: Array<{
  key: 'received' | 'preparing' | 'ready' | 'collected';
  labelKey: 'statusReceived' | 'statusPreparing' | 'statusReady' | 'statusCollected';
}> = [
  { key: 'received', labelKey: 'statusReceived' },
  { key: 'preparing', labelKey: 'statusPreparing' },
  { key: 'ready', labelKey: 'statusReady' },
  { key: 'collected', labelKey: 'statusCollected' },
];

const STEP_INDEX: Record<'received' | 'preparing' | 'ready' | 'collected', number> = {
  received: 0,
  preparing: 1,
  ready: 2,
  collected: 3,
};

function getActiveStepColors(status: 'received' | 'preparing' | 'ready' | 'collected'): string {
  switch (status) {
    case 'received':
      return 'bg-[#5A6275] border-[#5A6275] text-white';
    case 'preparing':
      return 'bg-[#E5A11E] border-[#E5A11E] text-[#1B243B]';
    case 'ready':
      return 'bg-[#1B6B4A] border-[#1B6B4A] text-white';
    case 'collected':
      return 'bg-[#17378C] border-[#17378C] text-white';
  }
}

function getActiveFillColor(status: 'received' | 'preparing' | 'ready' | 'collected'): string {
  switch (status) {
    case 'received':
      return 'bg-[#5A6275]';
    case 'preparing':
      return 'bg-[#E5A11E]';
    case 'ready':
      return 'bg-[#1B6B4A]';
    case 'collected':
      return 'bg-[#17378C]';
  }
}

export function OrderProgressBar({ status }: { status: OrderStatus }) {
  const { t } = useLanguage();

  if (status === 'cancelled') {
    return (
      <div className="flex items-center gap-2 py-2.5 px-3.5 rounded-xl border border-[#C03B2B]/30 bg-[#C03B2B]/5 text-sm font-semibold text-[#C03B2B]">
        <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>{t('statusCancelled')}</span>
      </div>
    );
  }

  if (status === 'pending_payment') {
    return (
      <div className="flex items-center gap-2 py-2.5 px-3.5 rounded-xl border border-[#E5A11E]/60 bg-[#FFF3D6] text-sm font-semibold text-[#9A630A]">
        <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>{t('paymentPendingTitle')}</span>
      </div>
    );
  }

  const currentIndex = STEP_INDEX[status];

  return (
    <div className="w-full" aria-label={t(STEPS[currentIndex].labelKey)}>
      <div className="grid grid-cols-4 gap-1.5 sm:gap-2">
        {STEPS.map((step, index) => {
          const isCurrent = index === currentIndex;
          const isCompleted = index < currentIndex;

          let markerClasses = 'bg-[#FAF7F0] border-[#E4DDD0] text-[#5A6275]';
          if (isCurrent) {
            markerClasses = getActiveStepColors(status);
          } else if (isCompleted) {
            markerClasses = 'bg-[#E9EFFB] border-[#17378C]/40 text-[#17378C]';
          }

          return (
            <div key={step.key} className="flex flex-col items-center text-center min-w-0">
              <div
                className={`w-full h-2 rounded-full border bg-[#FAF7F0] overflow-hidden ${
                  isCurrent
                    ? 'border-[#17378C]/40'
                    : isCompleted
                      ? 'border-[#17378C]/25'
                      : 'border-[#E4DDD0]'
                }`}
              >
                <div
                  key={isCurrent ? `fill-${step.key}-${status}` : `bar-${step.key}`}
                  className={`h-full w-full origin-left transition-[transform,background-color] duration-300 ease-out ${
                    isCurrent
                      ? `${getActiveFillColor(status)} mealo-step-fill-enter scale-x-100`
                      : isCompleted
                        ? 'bg-[#17378C]/60 scale-x-100'
                        : 'bg-transparent scale-x-0'
                  }`}
                />
              </div>
              <div className="mt-2 flex items-center justify-center gap-1 min-w-0">
                <span
                  className={`inline-flex items-center justify-center w-5 h-5 rounded-full border text-[11px] font-bold shrink-0 transition-colors duration-300 ${markerClasses} ${
                    isCurrent ? 'mealo-gold-glow' : ''
                  }`}
                >
                  {isCompleted ? <Check className="w-3 h-3" aria-hidden="true" /> : index + 1}
                </span>
                <span
                  className={`text-[11px] sm:text-xs truncate ${
                    isCurrent ? 'font-bold text-[#1B243B]' : isCompleted ? 'font-semibold text-[#17378C]' : 'text-[#5A6275]'
                  }`}
                >
                  {t(step.labelKey)}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
