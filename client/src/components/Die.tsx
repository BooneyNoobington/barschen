import { type CSSProperties, useLayoutEffect, useRef } from 'react';
import { IconBulb, IconCup, IconLock, IconSparkle } from './Icons.tsx';

/** Cube rotation (rotateX, rotateY) that brings a face to the front. */
const ROT: Record<number, [number, number]> = { 1: [0, 0], 2: [0, -90], 3: [-90, 0], 4: [90, 0], 5: [0, 90], 6: [0, 180] };
const PIPS: Record<number, number[]> = { 1: [5], 2: [3, 7], 3: [3, 5, 7], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };

/** Smallest angle ≥ cur + minTurns·360 that is equivalent to target. */
function nextAngle(cur: number, target: number, minTurns: number): number {
  const base = cur + minTurns * 360;
  return base + ((((target - base) % 360) + 360) % 360);
}

export type DieLook = 'idle' | 'selected' | 'locked' | 'converted' | 'convertOne' | 'toCup' | 'removed' | 'toRemove' | 'cup';

interface Props {
  face: number | null;
  /** Changes every time this die is rolled. */
  rollKey: number;
  /** Tumble when rollKey changes (false right after loading the page). */
  animate: boolean;
  look: DieLook;
  hint?: boolean;
  points?: number | null;
  onClick?: () => void;
  label: string;
  size?: number;
  delay?: number;
}

export function Die({ face, rollKey, animate, look, hint = false, points, onClick, label, size = 76, delay = 0 }: Props) {
  const cube = useRef<HTMLDivElement>(null);
  const hopper = useRef<HTMLDivElement>(null);
  const last = useRef<{ x: number; y: number; key: number; face: number } | null>(null);
  const tilt = useRef(Math.round(Math.random() * 14 - 7));

  useLayoutEffect(() => {
    const el = cube.current;
    if (!el || face === null) return;
    const [tx, ty] = ROT[face]!;
    const prev = last.current;
    const place = (x: number, y: number, instant: boolean) => {
      if (instant) el.style.transition = 'none';
      el.style.transform = `rotateX(${x}deg) rotateY(${y}deg)`;
      if (instant) {
        void el.offsetWidth;
        el.style.transition = '';
      }
      last.current = { x, y, key: rollKey, face };
    };
    const hop = () => {
      const h = hopper.current;
      if (!h) return;
      h.classList.remove('hopping');
      void h.offsetWidth;
      h.classList.add('hopping');
    };
    if (!prev) {
      if (animate) {
        const sx = Math.random() * 360;
        const sy = Math.random() * 360;
        place(sx, sy, true);
        place(nextAngle(sx, tx, 2), nextAngle(sy, ty, 1), false);
        hop();
      } else {
        place(tx, ty, true);
      }
      return;
    }
    if (rollKey !== prev.key) {
      if (animate) {
        place(nextAngle(prev.x, tx, 2 + Math.round(Math.random())), nextAngle(prev.y, ty, 1 + Math.round(Math.random())), false);
        hop();
      } else {
        place(tx, ty, true);
      }
      return;
    }
    if (face !== prev.face) place(nextAngle(prev.x, tx, 0), nextAngle(prev.y, ty, 0), false);
  }, [face, rollKey, animate]);

  const vars = { '--die-size': `${size}px`, '--delay': `${delay}ms` } as CSSProperties;
  const badge =
    look === 'locked' || look === 'selected' ? (
      <IconLock size={16} />
    ) : look === 'converted' || look === 'convertOne' ? (
      <IconSparkle size={16} />
    ) : look === 'toCup' ? (
      <IconCup size={16} />
    ) : null;

  return (
    <div className={`die-slot look-${look}${hint ? ' hint' : ''}${onClick ? ' clickable' : ''}`} style={vars}>
      <button type="button" className="die-btn" onClick={onClick} disabled={!onClick} aria-label={label} aria-pressed={onClick ? look === 'selected' : undefined}>
        <div className="die-hop" ref={hopper}>
          <div className="die-tilt" style={{ transform: `rotate(${tilt.current}deg)` }}>
            <div className="die">
              {face === null || look === 'cup' ? (
                <div className="die-placeholder">?</div>
              ) : (
                <div className="die-cube" ref={cube}>
                  {[1, 2, 3, 4, 5, 6].map((f) => (
                    <div key={f} className={`die-face f${f}`}>
                      {PIPS[f]!.map((p) => (
                        <span key={p} className={`pip p${p}`} />
                      ))}
                    </div>
                  ))}
                </div>
              )}
              {look === 'locked' && <span className="die-bars" />}
            </div>
          </div>
        </div>
        <span className="die-shadow" />
        {badge && <span className="die-badge">{badge}</span>}
        {hint && (
          <span className="die-hint">
            <IconBulb size={14} />
          </span>
        )}
      </button>
      <span className="die-points">{look === 'removed' || look === 'toRemove' ? '0' : points ?? '–'}</span>
    </div>
  );
}
