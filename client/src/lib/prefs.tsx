import { type ReactNode, createContext, useCallback, useContext, useEffect, useState } from 'react';
import { setSoundEnabled } from './sound.ts';

export type Theme = 'classic' | 'christmas' | 'newyear';
export type ThemePref = 'auto' | Theme;

/** Festive season: Dec 25 – Dec 30 Christmas, Dec 31 – Jan 1 New Year's Eve. */
export function autoTheme(d: Date): Theme {
  const m = d.getMonth();
  const day = d.getDate();
  if (m === 11 && day >= 25 && day <= 30) return 'christmas';
  if ((m === 11 && day === 31) || (m === 0 && day === 1)) return 'newyear';
  return 'classic';
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, v: string): void {
  try {
    localStorage.setItem(key, v);
  } catch {
    /* ignore */
  }
}

const THEMES: ThemePref[] = ['auto', 'classic', 'christmas', 'newyear'];

interface Prefs {
  themePref: ThemePref;
  setThemePref: (t: ThemePref) => void;
  theme: Theme;
  sound: boolean;
  setSound: (v: boolean) => void;
  now: Date;
}

const Ctx = createContext<Prefs | null>(null);

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [themePref, setThemePrefState] = useState<ThemePref>(() => {
    // ?theme=christmas lets you preview the festive look any time.
    const fromUrl = new URLSearchParams(location.search).get('theme') as ThemePref | null;
    if (fromUrl && THEMES.includes(fromUrl)) return fromUrl;
    const stored = read('barschen.theme') as ThemePref | null;
    return stored && THEMES.includes(stored) ? stored : 'auto';
  });
  const [sound, setSoundState] = useState(() => read('barschen.sound') !== 'off');
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => setSoundEnabled(sound), [sound]);

  const theme: Theme = themePref === 'auto' ? autoTheme(now) : themePref;
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const color = theme === 'christmas' ? '#0c3b2e' : theme === 'newyear' ? '#070b24' : '#4c1d95';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
  }, [theme]);

  const setThemePref = useCallback((t: ThemePref) => {
    setThemePrefState(t);
    write('barschen.theme', t);
  }, []);
  const setSound = useCallback((v: boolean) => {
    setSoundState(v);
    write('barschen.sound', v ? 'on' : 'off');
  }, []);

  return <Ctx.Provider value={{ themePref, setThemePref, theme, sound, setSound, now }}>{children}</Ctx.Provider>;
}

export function usePrefs(): Prefs {
  const v = useContext(Ctx);
  if (!v) throw new Error('PrefsProvider missing');
  return v;
}
