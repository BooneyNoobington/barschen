/**
 * Barschen – statistics for the "pro features".
 *
 * Because points simply add up (no combos as in other dice games), every die can
 * be treated independently: the optimal strategy keeps a die when its value is at
 * least as good as the expected value of rolling it again (g[r]). Only the very
 * first roll couples dice (two-sixes conversion, Olé bonus); that roll is
 * enumerated exactly. All numbers assume optimal play from the current position.
 */
import {
  type GameSettings,
  CONVERT_FROM,
  CONVERT_TO,
  OLE_FACE,
  faceValue,
  faceValues,
  isHigh,
  oleBonusApplies,
} from './rules.ts';
import { type Choice, type Turn, applyChoice, oleBonusFor } from './engine.ts';

/** value → probability */
export type Dist = Map<number, number>;

export interface Model {
  settings: GameSettings;
  /** Points per face, index 0 = face 1. */
  values: number[];
  high: boolean;
  /** g[r]: expected final value of one free die with r rolls left (g[0] unused). */
  g: number[];
  /** die[r]: distribution of that final value. */
  die: Dist[];
  /** pow[r][m]: distribution of the sum of m such dice. */
  pow: Dist[][];
  turnDist?: Dist;
  turnExpected?: number;
  powersCache?: { scale: number; length: number; powers: Float64Array[] };
}

const EPS = 1e-9;
/** Upper bound for dense arrays used by the win-chance computation. */
const DENSE_LIMIT = 6000;

function addTo(d: Dist, v: number, p: number): void {
  if (p > 0) d.set(v, (d.get(v) ?? 0) + p);
}

export function point(v: number): Dist {
  return new Map([[v, 1]]);
}

export function convolve(a: Dist, b: Dist): Dist {
  const out: Dist = new Map();
  for (const [va, pa] of a) for (const [vb, pb] of b) addTo(out, va + vb, pa * pb);
  return out;
}

export function shift(d: Dist, by: number): Dist {
  if (by === 0) return d;
  const out: Dist = new Map();
  for (const [v, p] of d) out.set(v + by, p);
  return out;
}

export function expectation(d: Dist): number {
  let e = 0;
  for (const [v, p] of d) e += v * p;
  return e;
}

/** P(X > x) */
export function probAbove(d: Dist, x: number): number {
  let s = 0;
  for (const [v, p] of d) if (v > x + EPS) s += p;
  return Math.min(1, s);
}

/** P(X < x) */
export function probBelow(d: Dist, x: number): number {
  let s = 0;
  for (const [v, p] of d) if (v < x - EPS) s += p;
  return Math.min(1, s);
}

function keeps(high: boolean, v: number, threshold: number): boolean {
  return high ? v >= threshold - EPS : v <= threshold + EPS;
}

function isImprovement(high: boolean, a: number, b: number): boolean {
  return high ? a > b + EPS : a < b - EPS;
}

const modelCache = new Map<string, Model>();

export function buildModel(s: GameSettings): Model {
  const key = JSON.stringify([s.variant, s.dice, s.rolls, s.multipliers, s.conversion, s.conversionRest, s.oleBonus, s.rounds]);
  const cached = modelCache.get(key);
  if (cached) return cached;

  const values = faceValues(s);
  const high = isHigh(s);
  const g: number[] = [Number.NaN];
  const die: Dist[] = [point(0)];
  for (let r = 1; r <= s.rolls; r++) {
    const d: Dist = new Map();
    let e = 0;
    for (const v of values) {
      if (r > 1 && !keeps(high, v, g[r - 1]!)) {
        for (const [x, p] of die[r - 1]!) addTo(d, x, p / 6);
        e += g[r - 1]! / 6;
      } else {
        addTo(d, v, 1 / 6);
        e += v / 6;
      }
    }
    g.push(e);
    die.push(d);
  }
  const pow: Dist[][] = [];
  for (let r = 0; r <= s.rolls; r++) {
    const row: Dist[] = [point(0)];
    for (let m = 1; m <= s.dice; m++) row.push(r === 0 ? point(0) : convolve(row[m - 1]!, die[r]!));
    pow.push(row);
  }
  const model: Model = { settings: s, values, high, g, die, pow };
  if (modelCache.size > 20) modelCache.clear();
  modelCache.set(key, model);
  return model;
}

/** Iterate over all outcomes of rolling n dice as face counts with their probability. */
function forEachOutcome(n: number, fn: (counts: number[], prob: number) => void): void {
  const fact = [1];
  for (let i = 1; i <= n; i++) fact.push(fact[i - 1]! * i);
  const total = 6 ** n;
  const counts = [0, 0, 0, 0, 0, 0];
  const rec = (face: number, left: number): void => {
    if (face === 5) {
      counts[5] = left;
      let ways = fact[n]!;
      for (const c of counts) ways /= fact[c]!;
      fn(counts, ways / total);
      return;
    }
    for (let c = 0; c <= left; c++) {
      counts[face] = c;
      rec(face + 1, left - c);
    }
  };
  rec(0, n);
}

/** Distribution of a complete fresh turn under optimal play. */
export function turnDistribution(model: Model): Dist {
  if (model.turnDist) return model.turnDist;
  const s = model.settings;
  const n = s.dice;
  const rLeft = s.rolls - 1;
  const vOne = faceValue(s, CONVERT_TO);
  const rest = s.conversionRest === 'reroll' && rLeft > 0 ? 'reroll' : 'remove';
  const buckets = new Map<string, { kept: number; free: number; p: number }>();
  let expected = 0;
  forEachOutcome(n, (counts, prob) => {
    const ole = counts[OLE_FACE - 1] === n;
    const bonus = ole && oleBonusApplies(s) ? s.oleBonus : 0;
    const maxConv = s.conversion ? Math.floor(counts[CONVERT_FROM - 1]! / 2) : 0;
    let best: { kept: number; free: number; ex: number } | null = null;
    for (let c = 0; c <= maxConv; c++) {
      let kept = bonus + c * vOne;
      let free = rest === 'reroll' ? c : 0;
      for (let f = 1; f <= 6; f++) {
        const k = counts[f - 1]! - (f === CONVERT_FROM ? 2 * c : 0);
        if (k <= 0) continue;
        const v = model.values[f - 1]!;
        if (rLeft === 0 || keeps(model.high, v, model.g[rLeft]!)) kept += k * v;
        else free += k;
      }
      const ex = kept + (free > 0 ? free * model.g[rLeft]! : 0);
      if (!best || isImprovement(model.high, ex, best.ex)) best = { kept, free, ex };
    }
    expected += prob * best!.ex;
    const key = `${best!.kept}|${best!.free}`;
    const b = buckets.get(key);
    if (b) b.p += prob;
    else buckets.set(key, { kept: best!.kept, free: best!.free, p: prob });
  });
  const dist: Dist = new Map();
  for (const { kept, free, p } of buckets.values()) {
    const base = free > 0 ? model.pow[rLeft]![free]! : point(0);
    for (const [v, q] of base) addTo(dist, kept + v, p * q);
  }
  model.turnDist = dist;
  model.turnExpected = expected;
  return dist;
}

export function turnExpectation(model: Model): number {
  turnDistribution(model);
  return model.turnExpected!;
}

export interface Evaluation {
  /** Expected final score of this turn when the choice is confirmed. */
  expected: number;
  dist: Dist;
  /** Points that are already certain. */
  kept: number;
  /** Dice that would be rolled again. */
  free: number;
  rollsLeft: number;
  /** Confirming means rolling (false: the turn would end). */
  rolls: boolean;
}

type TurnLike = Pick<Turn, 'dice' | 'convertible' | 'rollsUsed' | 'maxRolls' | 'ole' | 'kind'>;

/** What does a given choice (arrests + conversion) lead to, assuming optimal play afterwards? */
export function evaluateChoice(model: Model, turn: TurnLike, choice: Partial<Choice>): Evaluation {
  const s = model.settings;
  const rollsLeft = turn.maxRolls - turn.rollsUsed;
  if (turn.rollsUsed === 0) {
    const dist = turn.kind === 'rolloff' ? model.die[1]! : turnDistribution(model);
    return { expected: expectation(dist), dist, kept: 0, free: turn.dice.length, rollsLeft, rolls: true };
  }
  const { dice } = applyChoice(s, turn, choice);
  let kept = oleBonusFor(s, turn);
  let free = 0;
  for (const d of dice) {
    if (d.removed) continue;
    if (d.locked || rollsLeft === 0) kept += d.face === null ? 0 : faceValue(s, d.face);
    else free++;
  }
  if (free === 0 || rollsLeft === 0) {
    return { expected: kept, dist: point(kept), kept, free: 0, rollsLeft, rolls: false };
  }
  return {
    expected: kept + free * model.g[rollsLeft]!,
    dist: shift(model.pow[rollsLeft]![free]!, kept),
    kept,
    free,
    rollsLeft,
    rolls: true,
  };
}

export interface Advice {
  choice: Choice;
  /** True if the best move is to end the turn now. */
  stop: boolean;
  expected: number;
}

/** Best arrests for a fixed number of converted six-pairs. */
export function bestChoiceWith(model: Model, turn: TurnLike, convert: number): Advice {
  const s = model.settings;
  const rollsLeft = turn.maxRolls - turn.rollsUsed;
  const { dice } = applyChoice(s, turn, { convert });
  const arrest: number[] = [];
  dice.forEach((d, i) => {
    if (d.locked || d.removed || d.face === null) return;
    if (rollsLeft === 0 || keeps(model.high, faceValue(s, d.face), model.g[rollsLeft]!)) arrest.push(i);
  });
  const choice = { arrest, convert };
  const ev = evaluateChoice(model, turn, choice);
  return { choice, stop: !ev.rolls, expected: ev.expected };
}

/** The move that maximises (or, in "lowest wins", minimises) the expected turn score. */
export function bestChoice(model: Model, turn: TurnLike): Advice {
  if (turn.rollsUsed === 0) {
    return { choice: { arrest: [], convert: 0 }, stop: false, expected: evaluateChoice(model, turn, {}).expected };
  }
  let best: Advice | null = null;
  for (let c = 0; c <= turn.convertible; c++) {
    const option = bestChoiceWith(model, turn, c);
    if (!best || isImprovement(model.high, option.expected, best.expected)) best = option;
  }
  return best!;
}

/** Re-roll value of a single die with the rolls that are left (the keep threshold). */
export function rerollValue(model: Model, rollsLeft: number): number | null {
  return rollsLeft >= 1 ? model.g[rollsLeft] ?? null : null;
}

// ---------------------------------------------------------------------------
// Win chances
// ---------------------------------------------------------------------------

export interface Contender {
  total: number;
  /** Full turns still to play (not counting an in-progress turn given as `partial`). */
  remaining: number;
  /** Distribution of the score of a turn in progress. */
  partial?: Dist | null;
  out?: boolean;
}

function densePowers(model: Model): { scale: number; length: number; powers: Float64Array[] } {
  if (model.powersCache) return model.powersCache;
  const s = model.settings;
  const turn = turnDistribution(model);
  const maxTurn = Math.max(0, ...turn.keys());
  const maxTotal = Math.max(1, s.rounds * maxTurn);
  const scale = Math.max(1, Math.ceil(maxTotal / DENSE_LIMIT));
  const length = Math.floor(maxTotal / scale) + 2;
  const sparse: Dist = new Map();
  for (const [v, p] of turn) addTo(sparse, Math.round(v / scale), p);
  const entries = [...sparse.entries()];
  const powers: Float64Array[] = [];
  let cur = new Float64Array(length);
  cur[0] = 1;
  powers.push(cur);
  for (let k = 1; k <= s.rounds; k++) {
    const next = new Float64Array(length);
    for (let x = 0; x < length; x++) {
      const px = cur[x]!;
      if (px < 1e-15) continue;
      for (const [v, p] of entries) {
        const y = x + v;
        if (y < length) next[y]! += px * p;
        else next[length - 1]! += px * p;
      }
    }
    powers.push(next);
    cur = next;
  }
  model.powersCache = { scale, length, powers };
  return model.powersCache;
}

/**
 * Probability for each contender to end up as (sole) champion; ties are split
 * evenly (tie-breaks are a coin flip as far as statistics are concerned).
 * `only` restricts the expensive part to a single contender.
 */
export function winChances(model: Model, players: Contender[], only?: number): number[] {
  const result = players.map(() => 0);
  const active = players.map((p, i) => (p.out ? -1 : i)).filter((i) => i >= 0);
  if (active.length === 0) return result;
  if (active.length === 1) {
    result[active[0]!] = 1;
    return result;
  }
  const { scale, length, powers } = densePowers(model);
  const finals = new Map<number, { f: Float64Array; cdf: Float64Array }>();
  for (const i of active) {
    const p = players[i]!;
    const base = powers[Math.max(0, Math.min(p.remaining, powers.length - 1))]!;
    const offset = Math.round(p.total / scale);
    let f = new Float64Array(length);
    for (let x = 0; x < length; x++) {
      const px = base[x]!;
      if (px === 0) continue;
      f[Math.min(length - 1, x + offset)]! += px;
    }
    if (p.partial) {
      const g = new Float64Array(length);
      const part: Array<[number, number]> = [];
      for (const [v, q] of p.partial) part.push([Math.round(v / scale), q]);
      for (let x = 0; x < length; x++) {
        const px = f[x]!;
        if (px < 1e-15) continue;
        for (const [v, q] of part) g[Math.min(length - 1, x + v)]! += px * q;
      }
      f = g;
    }
    const cdf = new Float64Array(length);
    let acc = 0;
    for (let x = 0; x < length; x++) {
      acc += f[x]!;
      cdf[x] = acc;
    }
    finals.set(i, { f, cdf });
  }
  const high = model.high;
  const poly = new Float64Array(active.length + 1);
  for (const i of active) {
    if (only !== undefined && i !== only) continue;
    const mine = finals.get(i)!;
    let chance = 0;
    for (let x = 0; x < length; x++) {
      const px = mine.f[x]!;
      if (px < 1e-13) continue;
      poly.fill(0);
      poly[0] = 1;
      let deg = 0;
      let zero = false;
      for (const j of active) {
        if (j === i) continue;
        const o = finals.get(j)!;
        // a: strictly worse than x, b: exactly x (tie)
        const a = high ? (x > 0 ? o.cdf[x - 1]! : 0) : 1 - o.cdf[x]!;
        const b = o.f[x]!;
        if (a + b < 1e-15) {
          zero = true;
          break;
        }
        for (let k = deg + 1; k >= 1; k--) poly[k] = poly[k]! * a + poly[k - 1]! * b;
        poly[0] = poly[0]! * a;
        deg++;
      }
      if (zero) continue;
      let integral = 0;
      for (let k = 0; k <= deg; k++) integral += poly[k]! / (k + 1);
      chance += px * integral;
    }
    result[i] = Math.max(0, Math.min(1, chance));
  }
  return result;
}
