import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { usePrefs } from '../lib/prefs.tsx';
import { useI18n } from '../lib/i18n.tsx';

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

export function burst(kind: 'ole' | 'win' | 'firework', theme: string): void {
  if (reducedMotion()) return;
  const colors =
    theme === 'christmas'
      ? ['#e63946', '#2a9d8f', '#f4c430', '#ffffff']
      : theme === 'newyear'
        ? ['#f5c542', '#fff4c2', '#ffffff', '#c9a227', '#ff8fab']
        : ['#ff3d7f', '#ffd23f', '#2ed5a2', '#3fb8ff', '#8b5cf6'];
  if (kind === 'firework') {
    const x = 0.15 + Math.random() * 0.7;
    const y = 0.15 + Math.random() * 0.3;
    void confetti({ particleCount: 70, startVelocity: 28, spread: 360, ticks: 90, gravity: 0.7, scalar: 0.8, origin: { x, y }, colors, shapes: ['circle'], disableForReducedMotion: true, zIndex: 5 });
    return;
  }
  const count = kind === 'win' ? 160 : 110;
  void confetti({ particleCount: count, spread: 80, startVelocity: 45, origin: { x: 0.2, y: 0.7 }, angle: 60, colors, disableForReducedMotion: true, zIndex: 60 });
  void confetti({ particleCount: count, spread: 80, startVelocity: 45, origin: { x: 0.8, y: 0.7 }, angle: 120, colors, disableForReducedMotion: true, zIndex: 60 });
}

function Snow() {
  const flakes = useMemo(
    () =>
      Array.from({ length: 42 }, (_, i) => ({
        id: i,
        left: Math.random() * 100,
        size: 3 + Math.random() * 6,
        duration: 9 + Math.random() * 12,
        delay: -Math.random() * 20,
        drift: 10 + Math.random() * 30,
        opacity: 0.45 + Math.random() * 0.5,
      })),
    [],
  );
  return (
    <div className="snow" aria-hidden="true">
      {flakes.map((f) => (
        <span
          key={f.id}
          className="flake"
          style={
            {
              left: `${f.left}%`,
              width: f.size,
              height: f.size,
              opacity: f.opacity,
              animationDuration: `${f.duration}s, ${f.duration / 3}s`,
              animationDelay: `${f.delay}s, ${f.delay}s`,
              '--drift': `${f.drift}px`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

function Tree({ className }: { className: string }) {
  return (
    <svg className={`tree ${className}`} viewBox="0 0 120 170" aria-hidden="true">
      <polygon points="60,6 64,16 75,16 66,22 70,33 60,26 50,33 54,22 45,16 56,16" fill="#f4c430" />
      <polygon points="60,24 98,78 22,78" fill="#1f7a4d" />
      <polygon points="60,52 108,118 12,118" fill="#17663f" />
      <polygon points="60,84 116,156 4,156" fill="#11552f" />
      <rect x="52" y="154" width="16" height="14" rx="2" fill="#7a4a22" />
      {[
        [48, 66, '#e63946'],
        [72, 72, '#3fb8ff'],
        [38, 104, '#f4c430'],
        [80, 98, '#e63946'],
        [60, 112, '#ffffff'],
        [28, 142, '#3fb8ff'],
        [92, 140, '#f4c430'],
        [62, 146, '#e63946'],
        [44, 128, '#ffffff'],
      ].map(([x, y, c], i) => (
        <circle key={i} cx={x} cy={y} r="4.5" fill={String(c)} className="ornament" style={{ animationDelay: `${i * 0.37}s` }} />
      ))}
    </svg>
  );
}

function Stars() {
  const stars = useMemo(
    () => Array.from({ length: 60 }, (_, i) => ({ id: i, left: Math.random() * 100, top: Math.random() * 100, size: 1 + Math.random() * 2.5, delay: -Math.random() * 4 })),
    [],
  );
  return (
    <div className="stars" aria-hidden="true">
      {stars.map((s) => (
        <span key={s.id} className="star" style={{ left: `${s.left}%`, top: `${s.top}%`, width: s.size, height: s.size, animationDelay: `${s.delay}s` }} />
      ))}
    </div>
  );
}

function Fireworks() {
  useEffect(() => {
    if (reducedMotion()) return;
    let timer: ReturnType<typeof setTimeout>;
    const loop = () => {
      if (!document.hidden) burst('firework', 'newyear');
      timer = setTimeout(loop, 6000 + Math.random() * 7000);
    };
    timer = setTimeout(loop, 2500);
    return () => clearTimeout(timer);
  }, []);
  return null;
}

/** Background decoration for the current theme. */
export function FestiveLayer() {
  const { theme } = usePrefs();
  if (theme === 'christmas') {
    return (
      <div className="festive-layer" aria-hidden="true">
        <Snow />
        <Tree className="tree-left" />
        <Tree className="tree-right" />
      </div>
    );
  }
  if (theme === 'newyear') {
    return (
      <div className="festive-layer" aria-hidden="true">
        <Stars />
        <Fireworks />
      </div>
    );
  }
  return (
    <div className="festive-layer party" aria-hidden="true">
      <span className="blob blob-a" />
      <span className="blob blob-b" />
      <span className="blob blob-c" />
    </div>
  );
}

export function Garland() {
  const bulbs = 28;
  return (
    <div className="garland" aria-hidden="true">
      <svg viewBox="0 0 1000 40" preserveAspectRatio="none" className="garland-wire">
        <path d="M0,8 Q 35,30 71,8 T 143,8 T 214,8 T 286,8 T 357,8 T 429,8 T 500,8 T 571,8 T 643,8 T 714,8 T 786,8 T 857,8 T 929,8 T 1000,8" fill="none" stroke="rgba(20,40,20,.8)" strokeWidth="2" />
      </svg>
      <div className="bulbs">
        {Array.from({ length: bulbs }, (_, i) => (
          <span key={i} className={`bulb bulb-${i % 4}`} style={{ animationDelay: `${(i % 7) * 0.31}s`, top: `${i % 2 === 0 ? 12 : 4}px` }} />
        ))}
      </div>
    </div>
  );
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** Greeting in the header; on Dec 31 a live countdown to midnight. */
export function FestiveGreeting() {
  const { theme } = usePrefs();
  const { t } = useI18n();
  const [now, setNow] = useState(() => new Date());
  const celebrated = useRef(false);
  const nye = now.getMonth() === 11 && now.getDate() === 31;
  useEffect(() => {
    if (theme !== 'newyear') return;
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, [theme]);
  useEffect(() => {
    // Midnight! Big show for a minute.
    if (theme !== 'newyear' || nye || celebrated.current) return;
    if (now.getMonth() === 0 && now.getDate() === 1 && now.getHours() === 0 && now.getMinutes() < 1) {
      celebrated.current = true;
      let n = 0;
      const id = setInterval(() => {
        burst('firework', 'newyear');
        burst('firework', 'newyear');
        if (++n > 40) clearInterval(id);
      }, 700);
    }
  }, [now, nye, theme]);

  if (theme === 'classic') return null;
  if (theme === 'christmas') return <span className="greeting">🎄 {t('fest.christmas')}</span>;
  if (nye) {
    const midnight = new Date(now.getFullYear() + 1, 0, 1).getTime();
    const left = Math.max(0, Math.floor((midnight - now.getTime()) / 1000));
    const time = `${pad(Math.floor(left / 3600))}:${pad(Math.floor((left % 3600) / 60))}:${pad(left % 60)}`;
    return (
      <span className="greeting countdown" title={t('fest.nye')}>
        🥂 {t('fest.countdown', { time, year: now.getFullYear() + 1 })}
      </span>
    );
  }
  if (now.getMonth() === 0 && now.getDate() <= 1) return <span className="greeting">🎆 {t('fest.newYear', { year: now.getFullYear() })}</span>;
  return <span className="greeting">🎆 {t('fest.nye')}</span>;
}
