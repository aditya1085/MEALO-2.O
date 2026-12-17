// AI-assisted draft - reviewed by team
// Segmented English | हिन्दी switch visible on every screen and on the login page.

import { Languages } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';

export function LanguageSwitch() {
  const { language, t } = useLanguage();
  const { changeLanguage } = useAuth();

  return (
    <div
      role="group"
      aria-label={t('languageEnglish')}
      className="inline-flex items-center rounded-full border border-[#E4DDD0] bg-[#FAF7F0] p-0.5 shrink-0"
    >
      <span className="pl-2 pr-1 text-[#5A6275] hidden sm:inline-flex items-center" aria-hidden="true">
        <Languages className="w-3.5 h-3.5" />
      </span>
      <button
        type="button"
        onClick={() => void changeLanguage('en')}
        aria-pressed={language === 'en'}
        className={`px-2 sm:px-3 py-1.5 min-h-[34px] text-[11px] sm:text-xs font-semibold rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          language === 'en'
            ? 'bg-[#17378C] text-white'
            : 'text-[#1B243B] hover:bg-[#E9EFFB]'
        }`}
      >
        {t('languageEnglish')}
      </button>
      <button
        type="button"
        onClick={() => void changeLanguage('hi')}
        aria-pressed={language === 'hi'}
        className={`px-2 sm:px-3 py-1.5 min-h-[34px] text-[11px] sm:text-xs font-semibold rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          language === 'hi'
            ? 'bg-[#17378C] text-white'
            : 'text-[#1B243B] hover:bg-[#E9EFFB]'
        }`}
      >
        {t('languageHindi')}
      </button>
    </div>
  );
}
