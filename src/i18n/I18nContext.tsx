import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Locale } from '../domain/types';
import { TRANSLATIONS, type Dictionary } from './translations';

const STORAGE_KEY = 'rm_locale';

function isValidLocale(val: unknown): val is Locale {
  return val === 'sk' || val === 'cs' || val === 'en';
}

function readStoredLocale(): Locale | null {
  try {
    const val = window.localStorage.getItem(STORAGE_KEY);
    return isValidLocale(val) ? val : null;
  } catch {
    return null;
  }
}

function readUrlLocale(): Locale | null {
  const searchLang = new URLSearchParams(window.location.search).get('lang');
  if (isValidLocale(searchLang)) return searchLang;

  const hashQueryIdx = window.location.hash.indexOf('?');
  if (hashQueryIdx !== -1) {
    const hashParams = new URLSearchParams(window.location.hash.slice(hashQueryIdx + 1));
    const hashLang = hashParams.get('lang');
    if (isValidLocale(hashLang)) return hashLang;
  }
  return null;
}

export function detectInitialLocale(): Locale {
  if (typeof window !== 'undefined') {
    // 1. Explicit URL parameter (?lang=en or #/...?lang=en) takes highest priority
    const urlLocale = readUrlLocale();
    if (urlLocale) return urlLocale;

    // 2. Explicit user choice persisted in localStorage
    const stored = readStoredLocale();
    if (stored) return stored;

    // 3. Deployment path / build default (/financesplit defaults to English)
    if (window.location.pathname.includes('/financesplit')) {
      return 'en';
    }

    const envDefault = import.meta.env.VITE_DEFAULT_LOCALE;
    if (isValidLocale(envDefault)) return envDefault;

    // 4. Browser navigator preference
    const nav = (window.navigator.language || '').toLowerCase();
    if (nav.startsWith('cs')) return 'cs';
    if (nav.startsWith('en')) return 'en';
  }
  return 'sk';
}

interface I18nContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: Dictionary;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children, initialLocale }: { children: ReactNode; initialLocale?: Locale }) {
  const [locale, setLocaleState] = useState<Locale>(() => initialLocale ?? detectInitialLocale());

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage errors in strict privacy contexts
    }
  }, []);

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      setLocale,
      t: TRANSLATIONS[locale],
    }),
    [locale, setLocale],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used inside I18nProvider');
  return ctx;
}

export function useOptionalI18n(): I18nContextValue | null {
  return useContext(I18nContext);
}
