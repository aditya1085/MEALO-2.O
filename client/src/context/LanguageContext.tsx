// AI-assisted draft - reviewed by team
// Provides active language state, translation lookup, and persistence to localStorage.

import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { getSavedLanguage, saveLanguage, translate, type Language, type TranslationKey } from '../i18n';

interface LanguageContextValue {
  language: Language;
  setLanguage: (lang: Language, fromUserAction?: boolean) => void;
  hasExplicitChoice: boolean;
  t: (key: TranslationKey) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<Language>(() => getSavedLanguage());
  const [hasExplicitChoice, setHasExplicitChoice] = useState<boolean>(false);

  const setLanguage = useCallback((nextLang: Language, fromUserAction = false) => {
    setLanguageState(nextLang);
    saveLanguage(nextLang);
    if (fromUserAction) {
      setHasExplicitChoice(true);
    }
  }, []);

  const t = useCallback((key: TranslationKey) => translate(language, key), [language]);

  return (
    <LanguageContext.Provider value={{ language, setLanguage, hasExplicitChoice, t }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error('useLanguage must be used inside LanguageProvider');
  }
  return ctx;
}
