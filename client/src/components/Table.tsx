import { useEffect, useMemo, useRef, useState } from 'react';
import {
  type Choice,
  type GameState,
  type Turn,
  applyChoice,
  canRoll,
  canStop,
  conversionPlan,
  dieValue,
  effectiveRest,
  turnSum,
} from '../../../shared/engine.ts';
import { bestChoice, buildModel } from '../../../shared/stats.ts';
import { useI18n, errorKey } from '../lib/i18n.tsx';
import { usePrefs } from '../lib/prefs.tsx';
import { request, socket } from '../lib/socket.ts';
import { errorCode } from '../lib/api.ts';
import { sfx } from '../lib/sound.ts';
import { displayTurn, seatOfUser } from '../lib/view.ts';
import { Avatar } from './Avatar.tsx';
import { Die, type DieLook } from './Die.tsx';
import { burst } from './Festive.tsx';
import { IconChart, IconRobot, IconWifiOff, MiniDie } from './Icons.tsx';
import { ProPanel } from './ProPanel.tsx';
import { useToast } from './Toasts.tsx';
import { Confirm } from './Modal.tsx';

const EMPTY: Choice = { arrest: [], convert: 0 };

export interface FloatingReaction {
  id: number;
  emoji: string;
  name: string;
  x: number;
}

function diceView(state: GameState, turn: Turn, choice: Choice) {
  const s = state.settings;
  const applied = applyChoice(s, turn, choice).dice;
  return turn.dice.map((d, i) => {
    const a = applied[i]!;
    let look: DieLook = 'idle';
    let face = d.face;
    let points: number | null = d.face === null ? null : dieValue(s, d);
    if (d.face === null) look = 'cup';
    else if (d.removed) {
      look = 'removed';
      points = 0;
    } else if (d.converted) look = 'converted';
    else if (d.locked) look = 'locked';
    else if (!turn.done) {
      if (a.converted) {
        look = 'convertOne';
        face = a.face;
        points = dieValue(s, a);
      } else if (a.removed) {
        look = 'toRemove';
        points = 0;
      } else if (a.face === null) {
        look = 'toCup';
        points = null;
      } else if (a.locked) look = 'selected';
    }
    return { look, face, points, n: d.n };
  });
}

/** Who rolls after the current turn (null at the very end). */
function nextUp(state: GameState): string | null {
  const turn = state.turn;
  if (!turn) return null;
  const tb = state.tiebreak;
  if (state.status === 'tiebreak' && tb) {
    const r = tb.rounds[tb.rounds.length - 1]!;
    const seat = r.contenders.find((c, i) => c !== turn.seat && r.results[i] === null && !state.players[c]!.left);
    return seat === undefined ? null : state.players[seat]!.name;
  }
  const n = state.players.length;
  for (let k = 1; k < n; k++) {
    const seat = (turn.seat + k) % n;
    const p = state.players[seat]!;
    if (p.left) continue;
    // wrapping around means the next round – only if there is one
    if (seat <= turn.seat && state.round + 1 >= state.settings.rounds) return null;
    return p.name;
  }
  return null;
}

export function Table({ state, online, meId, reactions, chances }: { state: GameState; online: number[]; meId: number; reactions: FloatingReaction[]; chances: number[] | null }) {
  const { t, n } = useI18n();
  const toast = useToast();
  const { theme } = usePrefs();
  const s = state.settings;
  const turn = state.turn;
  const shown = displayTurn(state);
  const mySeat = seatOfUser(state, meId);
  const me = mySeat >= 0 ? state.players[mySeat]! : null;
  const isMyTurn = !!turn && turn.seat === mySeat && !!me && !me.left;
  const rollsLeft = turn ? turn.maxRolls - turn.rollsUsed : 0;
  const active = turn ? state.players[turn.seat]! : null;

  // --- what the active player is selecting (local for me, live preview for everyone else)
  const [sel, setSel] = useState<Choice>(EMPTY);
  const stepKey = turn ? `${turn.id}:${turn.rollsUsed}` : 'none';
  useEffect(() => setSel(EMPTY), [stepKey]);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  // --- dice animation and the big reveal
  const shownKey = shown ? `${shown.id}:${shown.rollsUsed}` : 'none';
  const initialKey = useRef(shownKey);
  const [revealing, setRevealing] = useState(false);
  const [banner, setBanner] = useState<{ text: string; kind: 'ole' | 'oops' } | null>(null);
  useEffect(() => {
    if (!shown || shownKey === initialKey.current || shown.rollsUsed === 0) return;
    setRevealing(true);
    sfx.roll();
    const id = setTimeout(() => {
      setRevealing(false);
      sfx.land();
      if (shown.ole && shown.rollsUsed === 1) {
        if (s.variant === 'high') {
          sfx.ole();
          burst('ole', theme);
          setBanner({ text: t('game.ole'), kind: 'ole' });
        } else {
          sfx.sad();
          setBanner({ text: t('game.oleLow'), kind: 'oops' });
        }
      }
    }, 1050);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownKey]);
  useEffect(() => {
    if (!banner) return;
    const id = setTimeout(() => setBanner(null), 2600);
    return () => clearTimeout(id);
  }, [banner]);

  // --- "your turn" chime
  const myTurnId = isMyTurn ? turn!.id : null;
  const firstTurnId = useRef(myTurnId);
  useEffect(() => {
    if (myTurnId === null || myTurnId === firstTurnId.current) return;
    sfx.turn();
    navigator.vibrate?.(120);
  }, [myTurnId]);

  // --- pro statistics toggle (remembered per browser)
  const [proOpen, setProOpenState] = useState(() => {
    try {
      return localStorage.getItem('barschen.pro') === '1';
    } catch {
      return false;
    }
  });
  const setProOpen = (v: boolean) => {
    setProOpenState(v);
    try {
      localStorage.setItem('barschen.pro', v ? '1' : '0');
    } catch {
      /* ignore */
    }
  };

  const [confirmKick, setConfirmKick] = useState(false);

  const canAct = isMyTurn && !busy && !revealing && !!turn && turn.rollsUsed > 0;
  const plan = turn && isMyTurn ? conversionPlan(turn, sel.convert).flat() : [];

  const send = (next: Choice) => {
    setSel(next);
    if (turn) socket.emit('game:select', { id: state.id, turnId: turn.id, rollsUsed: turn.rollsUsed, ...next });
  };
  const toggle = (i: number) => {
    if (!canAct || !turn || rollsLeft === 0) return;
    const d = turn.dice[i];
    if (!d || d.locked || d.removed || d.face === null || plan.includes(i)) return;
    const arrest = sel.arrest.includes(i) ? sel.arrest.filter((x) => x !== i) : [...sel.arrest, i].sort((a, b) => a - b);
    sfx.lock();
    send({ ...sel, arrest });
  };
  const toggleConvert = () => {
    if (!canAct || !turn || turn.convertible === 0) return;
    const convert = sel.convert >= turn.convertible ? 0 : sel.convert + 1;
    const used = conversionPlan(turn, convert).flat();
    sfx.tap();
    send({ arrest: sel.arrest.filter((i) => !used.includes(i)), convert });
  };
  const act = async (kind: 'roll' | 'stop') => {
    if (!turn || busyRef.current || revealing || !isMyTurn) return;
    if (kind === 'roll' && !canRoll(s, turn, sel)) return;
    if (kind === 'stop' && !canStop(s, turn, sel)) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const choice = kind === 'roll' ? sel : { arrest: [], convert: sel.convert };
      await request(`game:${kind}`, { id: state.id, turnId: turn.id, rollsUsed: turn.rollsUsed, ...choice });
    } catch (e) {
      toast(t(errorKey(errorCode(e))), 'error');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!isMyTurn) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === ' ' || e.key === 'Enter') {
        if (el?.tagName === 'BUTTON') return; // the focused button handles it
        e.preventDefault();
        void act(e.key === ' ' ? 'roll' : 'stop');
      } else if (/^[1-6]$/.test(e.key)) toggle(Number(e.key) - 1);
      else if (e.key.toLowerCase() === 'c') toggleConvert();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const liveTurn = shown && turn && shown.id === turn.id && !shown.done ? turn : null;
  const displayChoice = liveTurn ? (isMyTurn ? sel : turn!.preview) : EMPTY;
  const model = useMemo(() => buildModel(s), [s]);
  const hints = useMemo(() => {
    if (!s.proStats || !proOpen || !liveTurn || !isMyTurn || liveTurn.rollsUsed === 0 || liveTurn.maxRolls - liveTurn.rollsUsed === 0) return new Set<number>();
    return new Set(bestChoice(model, liveTurn).choice.arrest);
  }, [s.proStats, proOpen, liveTurn, isMyTurn, model]);

  const view = shown ? diceView(state, shown, displayChoice) : [];
  const animate = shownKey !== initialKey.current;
  const sum = shown ? turnSum(s, shown) : 0;
  const shownPlayer = shown ? state.players[shown.seat]! : null;
  const stopValue = turn && turn.rollsUsed > 0 ? turnSum(s, turn, applyChoice(s, turn, { convert: canStop(s, turn, sel) ? sel.convert : 0 }).dice) : 0;
  const offline = active && !active.bot && active.userId !== null && !online.includes(active.userId);
  const tb = state.tiebreak;
  const tbRound = tb ? tb.rounds[tb.rounds.length - 1]! : null;
  const isHost = state.hostId === meId;
  const amPlayer = !!me && !me.left;
  const next = nextUp(state);

  return (
    <section className="card table-card">
      <div className="table-head">
        {state.status === 'tiebreak' && tb ? (
          <div className="round-label tiebreak">
            ⚔️ {t('tb.title')} · {t('tb.round', { n: tb.rounds.length })}
          </div>
        ) : (
          <div className="round-label">
            {t('game.round', { r: Math.min(state.round + 1, s.rounds), n: s.rounds })}
            {state.round === s.rounds - 1 && <span className="final-round">{t('game.finalRound')}</span>}
          </div>
        )}
        {next && <span className="up-next">{t('game.upNext', { name: next })}</span>}
        {active && (
          <div className={`turn-chip${isMyTurn ? ' mine' : ''}`}>
            <Avatar userId={active.userId} version={active.avatar} name={active.name} bot={active.bot} size={30} />
            <span>{isMyTurn ? t('game.yourTurn') : t('game.theirTurn', { name: active.name })}</span>
            {turn?.auto && !active.bot && (
              <span className="tag-icon" title={t('game.robotRolls', { name: active.name })}>
                <IconRobot size={16} />
              </span>
            )}
            {offline && !turn?.auto && (
              <span className="tag-icon offline" title={t('game.offline')}>
                <IconWifiOff size={16} />
              </span>
            )}
          </div>
        )}
      </div>

      {state.status === 'tiebreak' && tb && tbRound && (
        <div className="tiebreak-box">
          <p>{tb.mode === 'rolloff' ? t('tb.rolloff') : t('tb.suddenDeath')}</p>
          <div className="tb-contenders">
            {tbRound.contenders.map((seat, i) => {
              const p = state.players[seat]!;
              const res = tbRound.results[i];
              return (
                <span key={seat} className={`tb-contender${turn?.seat === seat ? ' active' : ''}`}>
                  <Avatar userId={p.userId} version={p.avatar} name={p.name} bot={p.bot} size={22} />
                  {p.name}
                  <strong>{res === null || res === undefined ? '…' : n(res)}</strong>
                </span>
              );
            })}
          </div>
        </div>
      )}

      <div className={`felt${shown?.done ? ' done' : ''}${revealing ? ' revealing' : ''}`}>
        {shown && (
          <div className="roll-dots" aria-label={t('game.rollOf', { n: shown.rollsUsed, max: shown.maxRolls })}>
            {Array.from({ length: shown.maxRolls }, (_, i) => (
              <span key={i} className={`roll-dot${i < shown.rollsUsed ? ' used' : ''}`} />
            ))}
          </div>
        )}
        {shownPlayer && shown && shown.id !== turn?.id && (
          <div className="felt-owner">
            <Avatar userId={shownPlayer.userId} version={shownPlayer.avatar} name={shownPlayer.name} bot={shownPlayer.bot} size={22} />
            {shownPlayer.name}
          </div>
        )}
        <div className="dice-row">
          {shown &&
            view.map((d, i) => (
              <Die
                key={`${shown.id}-${i}`}
                face={d.face}
                rollKey={d.n}
                animate={animate}
                look={d.look}
                hint={hints.has(i)}
                points={revealing && shown.lastRolled.includes(i) ? null : d.points}
                delay={i * 70}
                size={shown.dice.length > 4 ? 60 : 76}
                label={`${d.face ?? '?'}${d.look === 'locked' ? ` – ${t('game.arrested')}` : d.look === 'selected' ? ` – ${t('game.toArrest')}` : ''}`}
                onClick={canAct && rollsLeft > 0 && (d.look === 'idle' || d.look === 'selected') ? () => toggle(i) : undefined}
              />
            ))}
        </div>
        <div className="felt-foot">
          {shown && shown.done && shownPlayer && !revealing ? (
            <div className="turn-result">
              {shown.kind === 'rolloff' ? '🎲' : '✓'} {t('game.scored', { name: shownPlayer.name, score: n(shown.score ?? 0) })}
            </div>
          ) : shown && shown.rollsUsed > 0 ? (
            <div className="turn-sum">
              <span className="turn-sum-label">{t('game.turnScore')}</span>
              <span className={`turn-sum-value${revealing ? ' hidden' : ''}`}>{n(sum)}</span>
            </div>
          ) : (
            <div className="turn-sum muted">{t('game.noRollYet')}</div>
          )}
        </div>
        {banner && <div className={`big-banner ${banner.kind}`}>{banner.text}</div>}
        <div className="reactions-layer" aria-hidden="true">
          {reactions.map((r) => (
            <span key={r.id} className="floating-reaction" style={{ left: `${r.x}%` }}>
              {r.emoji}
              <small>{r.name}</small>
            </span>
          ))}
        </div>
      </div>

      {isMyTurn && turn && (
        <div className="controls">
          {turn.rollsUsed === 0 ? (
            <button type="button" className="btn btn-primary btn-big btn-roll" onClick={() => void act('roll')} disabled={busy || revealing}>
              🎲 {t('game.roll')}
            </button>
          ) : (
            <>
              {rollsLeft > 0 && (
                <button type="button" className="btn btn-primary btn-big" onClick={() => void act('roll')} disabled={!canAct || !canRoll(s, turn, sel)}>
                  🎲 {t('game.rollAgain')} <span className="btn-sub">{t('game.rollsLeft', { n: rollsLeft })}</span>
                </button>
              )}
              <button type="button" className="btn btn-secondary btn-big" onClick={() => void act('stop')} disabled={!canAct || !canStop(s, turn, sel)}>
                ✋ {t('game.stop', { score: n(stopValue) })}
              </button>
              {turn.convertible > 0 && (
                <button type="button" className={`btn btn-convert${sel.convert > 0 ? ' on' : ''}`} onClick={toggleConvert} disabled={!canAct} aria-pressed={sel.convert > 0}>
                  <span className="inline-dice">
                    <MiniDie face={6} />
                    <MiniDie face={6} />→<MiniDie face={1} />
                  </span>
                  {sel.convert > 0 ? t('game.convertOn') : t('game.convert')}
                  {turn.convertible > 1 && <span className="btn-sub">{`${sel.convert}/${turn.convertible}`}</span>}
                </button>
              )}
            </>
          )}
        </div>
      )}

      {isMyTurn && turn && turn.rollsUsed > 0 && (
        <p className="hint-line">
          {sel.convert > 0
            ? effectiveRest(s, turn) === 'reroll'
              ? `${t('game.convertHintReroll')} ${t('game.mustRoll')}`
              : t('game.convertHintRemove')
            : rollsLeft > 0
              ? t('game.tapToArrest')
              : turn.convertible > 0
                ? effectiveRest(s, turn) === 'reroll'
                  ? t('game.convertHintReroll')
                  : t('game.convertHintRemove')
                : ''}
          <span className="keys-hint"> {t('game.keys')}</span>
        </p>
      )}

      {!isMyTurn && turn && active && (
        <div className="controls others">
          {offline && !turn.auto && (amPlayer || isHost) && (
            <button type="button" className="btn btn-ghost" onClick={() => request('game:autoplay', { id: state.id }).catch((e) => toast(t(errorKey(errorCode(e))), 'error'))}>
              <IconRobot size={18} /> {t('game.autoplay', { name: active.name })}
            </button>
          )}
          {offline && isHost && (
            <button type="button" className="btn btn-ghost" onClick={() => setConfirmKick(true)}>
              {t('game.kickOffline', { name: active.name })}
            </button>
          )}
          {!amPlayer && <span className="muted">{me?.left ? t('game.youLeft') : t('game.spectating')}</span>}
        </div>
      )}

      {s.proStats && turn && turn.kind !== 'rolloff' && (
        <div className="pro-wrap">
          {proOpen ? (
            <>
              <ProPanel state={state} turn={turn} choice={turn.rollsUsed > 0 ? (isMyTurn ? sel : turn.preview) : EMPTY} isMine={isMyTurn} onApply={(c) => send(c)} chances={chances} />
              <button type="button" className="btn btn-ghost btn-small" onClick={() => setProOpen(false)}>
                {t('pro.hide')}
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-ghost btn-small" onClick={() => setProOpen(true)}>
              <IconChart size={16} /> {t('pro.show')}
            </button>
          )}
        </div>
      )}

      <Confirm
        open={confirmKick}
        danger
        text={active ? t('game.kickConfirm', { name: active.name }) : ''}
        confirmLabel={active ? t('game.kickOffline', { name: active.name }) : ''}
        onCancel={() => setConfirmKick(false)}
        onConfirm={() => {
          setConfirmKick(false);
          if (active) request('game:kick', { id: state.id, playerId: active.id }).catch((e) => toast(t(errorKey(errorCode(e))), 'error'));
        }}
      />
    </section>
  );
}
