import { type ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import en, { type Key } from '../i18n/en.ts';
import de from '../i18n/de.ts';

export type Lang = 'de' | 'en';
export type { Key };
const dicts: Record<Lang, Record<Key, string>> = { en, de };
const STORAGE = 'barschen.lang';

export type Params = Record<string, string | number>;
export type T = (key: Key, params?: Params) => string;

interface I18n {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: T;
  /** Format an integer. */
  n: (v: number) => string;
  /** Format with one decimal. */
  n1: (v: number) => string;
  pct: (v: number) => string;
  date: (ms: number) => string;
}

function initialLang(): Lang {
  try {
    const stored = localStorage.getItem(STORAGE);
    if (stored === 'de' || stored === 'en') return stored;
  } catch {
    /* private mode */
  }
  return navigator.languages?.some((l) => l.toLowerCase().startsWith('de')) ? 'de' : 'en';
}

export function translate(lang: Lang, key: Key, params?: Params): string {
  let s: string = dicts[lang][key] ?? en[key] ?? key;
  if (s.includes('|') && params && typeof params.n === 'number') {
    const [one, other] = s.split('|');
    s = (params.n === 1 ? one : other) ?? s;
  }
  if (params) s = s.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m));
  return s;
}

/** Map a server/client error code to its translation key (unknown codes → generic). */
export function errorKey(code: string): Key {
  const k = `error.${code}`;
  return (k in en ? k : 'error.server') as Key;
}

const Ctx = createContext<I18n | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang);
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    try {
      localStorage.setItem(STORAGE, l);
    } catch {
      /* ignore */
    }
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const value = useMemo<I18n>(() => {
    const locale = lang === 'de' ? 'de-DE' : 'en-GB';
    const int = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
    const one = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const pct = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 });
    const pctFine = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 });
    const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
    return {
      lang,
      setLang,
      t: (key, params) => translate(lang, key, params),
      n: (v) => int.format(v),
      n1: (v) => one.format(v),
      pct: (v) => (v > 0 && v < 0.01) || (v < 1 && v > 0.99) ? pctFine.format(v) : pct.format(v),
      date: (ms) => date.format(new Date(ms)),
    };
  }, [lang, setLang]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18n {
  const v = useContext(Ctx);
  if (!v) throw new Error('I18nProvider missing');
  return v;
}
