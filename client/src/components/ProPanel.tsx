import { type ReactNode, useMemo } from 'react';
import { type Choice, type GameState, type Turn, applyChoice, canStop, standings, turnSum } from '../../../shared/engine.ts';
import { bestChoice, bestChoiceWith, buildModel, evaluateChoice, probAbove, probBelow, rerollValue, turnExpectation, winChances } from '../../../shared/stats.ts';
import { useI18n } from '../lib/i18n.tsx';
import { contenders } from '../lib/view.ts';
import { IconChart, MiniDie } from './Icons.tsx';

function Stat({ label, value, sub, strong = false }: { label: string; value: string; sub?: string; strong?: boolean }) {
  return (
    <div className={`stat${strong ? ' stat-strong' : ''}`}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {sub && <span className="stat-sub">{sub}</span>}
    </div>
  );
}

/**
 * Decision support for the active turn. Everything is computed in the browser,
 * so the numbers update instantly while dice are selected.
 */
export function ProPanel({
  state,
  turn,
  choice,
  isMine,
  onApply,
  chances,
}: {
  state: GameState;
  turn: Turn;
  choice: Choice;
  isMine: boolean;
  onApply: (c: Choice) => void;
  chances: number[] | null;
}) {
  const { t, n, n1, pct } = useI18n();
  const s = state.settings;
  const model = useMemo(() => buildModel(s), [s]);
  const player = state.players[turn.seat]!;
  const regular = turn.kind === 'regular' && state.status === 'playing';

  const data = useMemo(() => {
    if (turn.kind === 'rolloff') return null;
    if (turn.rollsUsed === 0) return { kind: 'fresh', fresh: turnExpectation(model) } as const;
    const rollsLeft = turn.maxRolls - turn.rollsUsed;
    const ev = evaluateChoice(model, turn, choice);
    const best = bestChoice(model, turn);
    const stopChoice = { arrest: [], convert: canStop(s, turn, { convert: choice.convert }) ? choice.convert : 0 };
    const stopNow = turnSum(s, turn, applyChoice(s, turn, stopChoice).dice);
    const conv = turn.convertible > 0 ? { yes: bestChoiceWith(model, turn, turn.convertible).expected, no: bestChoiceWith(model, turn, 0).expected } : null;
    let winMine: number | null = null;
    let winBest: number | null = null;
    let race: { kind: 'overtake' | 'stay'; name: string; p: number } | null = null;
    if (regular) {
      winMine = winChances(model, contenders(state, { seat: turn.seat, dist: ev.dist }), turn.seat)[turn.seat] ?? null;
      winBest = winChances(model, contenders(state, { seat: turn.seat, dist: evaluateChoice(model, turn, best.choice).dist }), turn.seat)[turn.seat] ?? null;
      const row = standings(state).find((r) => r.seat === turn.seat);
      // Only meaningful when there is an actual gap (ties make it trivially 0 % or 100 %).
      if (row && s.variant === 'high' && row.ahead && row.ahead.gap > 0) {
        race = { kind: 'overtake', name: state.players[row.ahead.seat]!.name, p: probAbove(ev.dist, row.ahead.gap) };
      } else if (row && s.variant === 'low' && row.behind && row.behind.gap > 0) {
        race = { kind: 'stay', name: state.players[row.behind.seat]!.name, p: probBelow(ev.dist, row.behind.gap) };
      }
    }
    return { kind: 'turn', ev, best, stopNow, conv, winMine, winBest, race, threshold: rerollValue(model, rollsLeft), rollsLeft } as const;
  }, [model, turn, choice, state, s, regular]);

  if (!data) return null;

  if (data.kind === 'fresh') {
    return (
      <section className="card pro-panel">
        <h3 className="pro-title">
          <IconChart size={18} /> {t('pro.title')}
          {!isMine && <span className="pro-for">{t('pro.options', { name: player.name })}</span>}
        </h3>
        <div className="stat-grid">
          <Stat strong label={t('pro.freshTurn')} value={`Ø ${n1(data.fresh)}`} />
          {chances && regular && <Stat label={t('pro.winChance')} value={pct(chances[turn.seat] ?? 0)} />}
        </div>
        <p className="pro-note">{t('pro.assumes')}</p>
      </section>
    );
  }

  const { ev, best, stopNow, conv, winMine, winBest, race, threshold } = data;
  const bestDice = best.choice.arrest.map((i) => turn.dice[i]!.face!).sort((a, b) => a - b);
  const same = JSON.stringify([...best.choice.arrest].sort()) === JSON.stringify([...choice.arrest].sort()) && best.choice.convert === choice.convert;
  const [keepBefore, keepAfter] = t('pro.bestKeep', { dice: '\u0000' }).split('\u0000');
  const parts: ReactNode[] = [];
  if (best.choice.convert > 0) parts.push(t('pro.bestConvert'));
  if (best.stop) parts.push(t('pro.bestStop'));
  else if (bestDice.length > 0)
    parts.push(
      <>
        {keepBefore}
        <span className="inline-dice">
          {bestDice.map((f, i) => (
            <MiniDie key={i} face={f} />
          ))}
        </span>
        {keepAfter}
      </>,
    );
  else if (best.choice.convert === 0) parts.push(t('pro.bestRollAll'));

  return (
    <section className="card pro-panel">
      <h3 className="pro-title">
        <IconChart size={18} /> {t('pro.title')}
        {!isMine && <span className="pro-for">{t('pro.options', { name: player.name })}</span>}
      </h3>
      <div className="stat-grid">
        <Stat strong label={t('pro.withChoice')} value={ev.rolls ? `Ø ${n1(ev.expected)}` : n(ev.expected)} sub={ev.rolls ? t('pro.ifRoll') : t('pro.final')} />
        <Stat label={t('pro.stopNow')} value={n(stopNow)} />
        {winMine !== null && <Stat label={t('pro.winChance')} value={pct(winMine)} sub={t('pro.winNow')} />}
        {race && <Stat label={race.kind === 'overtake' ? t('pro.overtake', { name: race.name }) : t('pro.stayAhead', { name: race.name })} value={pct(race.p)} />}
      </div>

      <div className={`best-move${same ? ' matches' : ''}`}>
        <span className="best-label">💡 {t('pro.best')}:</span>
        <span className="best-what">
          {parts.map((part, i) => (
            <span key={i} className="best-part">
              {i > 0 && <span className="best-sep">+</span>}
              {part}
            </span>
          ))}
          <span className="best-ev">→ {best.stop ? n(best.expected) : `Ø ${n1(best.expected)}`}</span>
          {winBest !== null && <span className="best-ev">· {pct(winBest)}</span>}
        </span>
        {isMine && !same && (
          <button type="button" className="btn btn-small btn-accent" onClick={() => onApply(best.choice)}>
            {t('pro.apply')}
          </button>
        )}
      </div>

      {conv && (
        <div className="conv-compare">
          <div className={conv.yes >= conv.no === (s.variant === 'high') ? 'better' : ''}>
            <span className="inline-dice">
              <MiniDie face={6} />
              <MiniDie face={6} />→<MiniDie face={1} />
            </span>{' '}
            {t('pro.convertYes')}: <strong>Ø {n1(conv.yes)}</strong>
          </div>
          <div className={conv.no > conv.yes === (s.variant === 'high') ? 'better' : ''}>
            {t('pro.convertNo')}: <strong>Ø {n1(conv.no)}</strong>
          </div>
        </div>
      )}

      {threshold !== null && (
        <p className="pro-note">
          {s.variant === 'high' ? t('pro.threshold', { value: n1(threshold) }) : t('pro.thresholdLow', { value: n1(threshold) })} {t('pro.assumes')}
        </p>
      )}
    </section>
  );
}
