// AI-assisted draft - reviewed by team
// Lightweight bilingual dictionary helper (English + Hindi) with localStorage persistence.

import en from './en.json';
import hi from './hi.json';

export type Language = 'en' | 'hi';
export type TranslationKey = keyof typeof en;

const STORAGE_KEY = 'mealo_language';
const dictionaries: Record<Language, Record<TranslationKey, string>> = { en, hi };

export function getSavedLanguage(): Language {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === 'en' || stored === 'hi') {
      return stored;
    }
  } catch {
    // Ignore storage access errors in restricted iframes.
  }
  return 'en';
}

export function saveLanguage(lang: Language): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // Ignore storage access errors in restricted iframes.
  }
}

export function translate(lang: Language, key: TranslationKey): string {
  return dictionaries[lang][key] ?? dictionaries.en[key] ?? key;
}
