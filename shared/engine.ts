/**
 * Barschen – pure game engine (no I/O). Used by the server as the single source
 * of truth and by the client for previews. All mutating functions work in place
 * on a GameState and throw GameError with a translatable code on invalid moves.
 */
import {
  type ConversionRest,
  type GameSettings,
  CONVERT_FROM,
  CONVERT_TO,
  MAX_TIEBREAK_ROUNDS,
  OLE_FACE,
  bestFaceValue,
  bestScore,
  compareScores,
  faceValue,
  isHigh,
  maxTurnScore,
  minTurnScore,
  oleBonusApplies,
} from './rules.ts';

export interface Die {
  /** 1–6, or null while the die is in the cup. */
  face: number | null;
  /** Arrested: taken out for the rest of the turn. */
  locked: boolean;
  /** Result of a two-sixes conversion. */
  converted: boolean;
  /** Set aside with value 0 (conversion in 'remove' mode). */
  removed: boolean;
  /** How often this die was rolled (lets clients animate exactly once). */
  n: number;
}

export type TurnKind = 'regular' | 'suddenDeath' | 'rolloff';

export interface Choice {
  /** Indices of dice to arrest before the next roll. */
  arrest: number[];
  /** Number of six-pairs to convert (only right after the first roll). */
  convert: number;
}

export interface Turn {
  id: number;
  seat: number;
  kind: TurnKind;
  /** Game round (regular) or tie-break round (others), 0-based. */
  round: number;
  maxRolls: number;
  rollsUsed: number;
  dice: Die[];
  /** Faces of every roll (only the dice that were rolled). */
  rolls: number[][];
  /** Dice indices rolled in the latest roll. */
  lastRolled: number[];
  /** Pairs of sixes that may be converted right now. */
  convertible: number;
  conversions: number;
  ole: boolean;
  /** What the active player has currently marked (shown live to everybody). */
  preview: Choice;
  /** Played by the robot (bot seat or autoplay for an absent player). */
  auto: boolean;
  done: boolean;
  score: number | null;
  startedAt: number;
  lastActionAt: number;
}

export interface Player {
  /** 'u<userId>' for people, 'b<n>' for bots. */
  id: string;
  userId: number | null;
  name: string;
  /** Avatar version (0 = none). */
  avatar: number;
  bot: boolean;
  /** A robot rolls for this (absent) person until they are back. */
  autopilot: boolean;
  scores: (number | null)[];
  oles: number;
  total: number;
  left: boolean;
}

export type GameStatus = 'lobby' | 'playing' | 'tiebreak' | 'finished' | 'abandoned';

export interface TiebreakRound {
  contenders: number[];
  results: (number | null)[];
}

export interface Tiebreak {
  mode: 'rolloff' | 'suddenDeath';
  rounds: TiebreakRound[];
}

export type LogEntry =
  | { t: number; k: 'start' }
  | { t: number; k: 'round'; round: number }
  | { t: number; k: 'turn'; seat: number; score: number; rolls: number; ole: boolean; conv: number; auto: boolean }
  | { t: number; k: 'forfeit'; seat: number }
  | { t: number; k: 'tiebreak'; seats: number[]; mode: 'rolloff' | 'suddenDeath'; round: number }
  | { t: number; k: 'tbturn'; seat: number; score: number }
  | { t: number; k: 'end'; winners: number[] };

export interface GameState {
  id: string;
  name: string;
  hostId: number;
  status: GameStatus;
  settings: GameSettings;
  players: Player[];
  /** Current round, 0-based (equals settings.rounds once the regular game is over). */
  round: number;
  turn: Turn | null;
  /** The most recently finished turn (so everybody can still admire it). */
  lastTurn: Turn | null;
  tiebreak: Tiebreak | null;
  /** Seats of the champion(s). */
  winners: number[];
  log: LogEntry[];
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  /** Id of a follow-up game somebody opened from the result screen. */
  rematch: string | null;
  turnCounter: number;
  /** Increases with every change. */
  v: number;
}

export class GameError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

/** Returns a face 1–6. */
export type Rng = () => number;

const LOG_LIMIT = 80;

export function userPlayerId(userId: number): string {
  return `u${userId}`;
}

export function createGame(opts: {
  id: string;
  name: string;
  host: { userId: number; name: string; avatar: number };
  settings: GameSettings;
  now: number;
}): GameState {
  const state: GameState = {
    id: opts.id,
    name: opts.name,
    hostId: opts.host.userId,
    status: 'lobby',
    settings: opts.settings,
    players: [],
    round: 0,
    turn: null,
    lastTurn: null,
    tiebreak: null,
    winners: [],
    log: [],
    createdAt: opts.now,
    startedAt: null,
    finishedAt: null,
    rematch: null,
    turnCounter: 0,
    v: 1,
  };
  addPlayer(state, { id: userPlayerId(opts.host.userId), userId: opts.host.userId, name: opts.host.name, avatar: opts.host.avatar, bot: false });
  return state;
}

export function seatOf(state: GameState, playerId: string): number {
  return state.players.findIndex((p) => p.id === playerId);
}

export function addPlayer(state: GameState, p: Pick<Player, 'id' | 'userId' | 'name' | 'avatar' | 'bot'>): void {
  if (state.status !== 'lobby') throw new GameError('alreadyStarted');
  if (seatOf(state, p.id) >= 0) throw new GameError('alreadyJoined');
  if (state.players.length >= state.settings.maxPlayers) throw new GameError('gameFull');
  state.players.push({ ...p, autopilot: false, scores: [], oles: 0, total: 0, left: false });
}

/** Lobby only: remove a player (or bot) from the table. */
export function removePlayer(state: GameState, playerId: string): void {
  if (state.status !== 'lobby') throw new GameError('alreadyStarted');
  const seat = seatOf(state, playerId);
  if (seat < 0) throw new GameError('notInGame');
  state.players.splice(seat, 1);
}

export function activeSeats(state: GameState): number[] {
  const seats: number[] = [];
  state.players.forEach((p, i) => {
    if (!p.left) seats.push(i);
  });
  return seats;
}

function log(state: GameState, entry: LogEntry): void {
  state.log.push(entry);
  if (state.log.length > LOG_LIMIT) state.log.splice(0, state.log.length - LOG_LIMIT);
}

function newDice(n: number): Die[] {
  return Array.from({ length: n }, () => ({ face: null, locked: false, converted: false, removed: false, n: 0 }));
}

function newTurn(state: GameState, seat: number, kind: TurnKind, now: number): Turn {
  const s = state.settings;
  const rolloff = kind === 'rolloff';
  const round = kind === 'regular' ? state.round : Math.max(0, (state.tiebreak?.rounds.length ?? 1) - 1);
  return {
    id: ++state.turnCounter,
    seat,
    kind,
    round,
    maxRolls: rolloff ? 1 : s.rolls,
    rollsUsed: 0,
    dice: newDice(rolloff ? 1 : s.dice),
    rolls: [],
    lastRolled: [],
    convertible: 0,
    conversions: 0,
    ole: false,
    preview: { arrest: [], convert: 0 },
    auto: Boolean(state.players[seat]?.bot || state.players[seat]?.autopilot),
    done: false,
    score: null,
    startedAt: now,
    lastActionAt: now,
  };
}

/** Seat order is shuffled with this when settings.shuffleSeats is on. */
export type Shuffler = <T>(items: T[]) => T[];

export function startGame(state: GameState, shuffle: Shuffler, now: number): void {
  if (state.status !== 'lobby') throw new GameError('alreadyStarted');
  if (state.players.length === 0) throw new GameError('noPlayers');
  const s = state.settings;
  if (s.shuffleSeats) state.players = shuffle([...state.players]);
  for (const p of state.players) {
    p.scores = Array.from({ length: s.rounds }, () => null);
    p.total = 0;
    p.oles = 0;
    p.left = false;
    p.autopilot = false;
  }
  state.status = 'playing';
  state.round = 0;
  state.startedAt = now;
  log(state, { t: now, k: 'start' });
  state.turn = newTurn(state, 0, 'regular', now);
}

// ---------------------------------------------------------------------------
// Dice helpers
// ---------------------------------------------------------------------------

export function dieValue(s: GameSettings, d: Die): number {
  return d.removed || d.face === null ? 0 : faceValue(s, d.face);
}

export function oleBonusFor(s: GameSettings, turn: Pick<Turn, 'ole' | 'kind'>): number {
  return turn.ole && turn.kind !== 'rolloff' && oleBonusApplies(s) ? s.oleBonus : 0;
}

/** Current points of a turn (the score it ends with if the player stops now). */
export function turnSum(s: GameSettings, turn: Pick<Turn, 'dice' | 'ole' | 'kind'>, dice: Die[] = turn.dice): number {
  return dice.reduce((sum, d) => sum + dieValue(s, d), 0) + oleBonusFor(s, turn);
}

/** The conversion's second die returns to the cup only if there is a roll left. */
export function effectiveRest(s: GameSettings, turn: Pick<Turn, 'rollsUsed' | 'maxRolls'>): ConversionRest {
  return s.conversionRest === 'reroll' && turn.rollsUsed < turn.maxRolls ? 'reroll' : 'remove';
}

/** Which dice a conversion of `count` pairs uses: [becomes a one, goes back / is set aside]. */
export function conversionPlan(turn: Pick<Turn, 'dice' | 'convertible'>, count: number): Array<[number, number]> {
  const n = Math.max(0, Math.min(Math.floor(count) || 0, turn.convertible));
  const sixes: number[] = [];
  turn.dice.forEach((d, i) => {
    if (!d.locked && !d.removed && d.face === CONVERT_FROM) sixes.push(i);
  });
  const pairs: Array<[number, number]> = [];
  for (let k = 0; k < n && 2 * k + 1 < sixes.length; k++) pairs.push([sixes[2 * k]!, sixes[2 * k + 1]!]);
  return pairs;
}

/**
 * Apply a choice (conversion first, then arrests) to a copy of the dice.
 * Used for the real move and for live previews / statistics on the client.
 */
export function applyChoice(
  s: GameSettings,
  turn: Pick<Turn, 'dice' | 'convertible' | 'rollsUsed' | 'maxRolls'>,
  choice: Partial<Choice>,
): { dice: Die[]; conversions: number } {
  const dice = turn.dice.map((d) => ({ ...d }));
  const plan = conversionPlan(turn, choice.convert ?? 0);
  const rest = effectiveRest(s, turn);
  const inPlan = new Set<number>();
  for (const [one, other] of plan) {
    inPlan.add(one);
    inPlan.add(other);
    dice[one] = { ...dice[one]!, face: CONVERT_TO, locked: true, converted: true };
    dice[other] = rest === 'reroll' ? { ...dice[other]!, face: null, locked: false } : { ...dice[other]!, locked: true, removed: true };
  }
  for (const i of choice.arrest ?? []) {
    if (!Number.isInteger(i) || inPlan.has(i)) continue;
    const d = dice[i];
    if (!d || d.locked || d.removed || d.face === null) continue;
    d.locked = true;
  }
  return { dice, conversions: plan.length };
}

export function freeDice(dice: Die[]): number[] {
  const idx: number[] = [];
  dice.forEach((d, i) => {
    if (!d.locked && !d.removed) idx.push(i);
  });
  return idx;
}

function requireTurn(state: GameState): Turn {
  if (state.status !== 'playing' && state.status !== 'tiebreak') throw new GameError('notRunning');
  const turn = state.turn;
  if (!turn || turn.done) throw new GameError('noTurn');
  return turn;
}

function shouldAutoFinish(s: GameSettings, turn: Turn): boolean {
  if (turn.kind === 'rolloff') return true;
  if (turn.convertible > 0) return false; // the player has to decide about the sixes first
  if (turn.rollsUsed >= turn.maxRolls) return true;
  const live = turn.dice.filter((d) => !d.removed);
  if (live.every((d) => d.locked)) return true;
  // Nothing can be improved any more (e.g. three ones in "highest wins").
  const best = bestFaceValue(s);
  return live.every((d) => d.face !== null && faceValue(s, d.face) === best);
}

/** Validate that `choice` would be a legal roll (used by clients to enable buttons). */
export function canRoll(s: GameSettings, turn: Turn, choice: Partial<Choice>): boolean {
  if (turn.done || turn.rollsUsed >= turn.maxRolls) return false;
  if (turn.rollsUsed === 0) return true;
  return freeDice(applyChoice(s, turn, choice).dice).length > 0;
}

export function canStop(s: GameSettings, turn: Turn, choice: Partial<Choice>): boolean {
  if (turn.done || turn.rollsUsed === 0) return false;
  const convert = Math.min(choice.convert ?? 0, turn.convertible);
  return !(convert > 0 && effectiveRest(s, turn) === 'reroll');
}

/** Roll all dice that are not arrested (after applying conversion + arrests). */
export function roll(state: GameState, choice: Partial<Choice>, rng: Rng, now: number): Turn {
  const turn = requireTurn(state);
  const s = state.settings;
  if (turn.rollsUsed >= turn.maxRolls) throw new GameError('noRollsLeft');
  if (turn.rollsUsed > 0) {
    const applied = applyChoice(s, turn, choice);
    if (freeDice(applied.dice).length === 0) throw new GameError('nothingToRoll');
    turn.dice = applied.dice;
    turn.conversions += applied.conversions;
  }
  const toRoll = freeDice(turn.dice);
  const faces: number[] = [];
  for (const i of toRoll) {
    const die = turn.dice[i]!;
    const face = rng();
    if (!Number.isInteger(face) || face < 1 || face > 6) throw new Error(`rng returned ${face}`);
    die.face = face;
    die.n++;
    faces.push(face);
  }
  turn.rolls.push(faces);
  turn.lastRolled = toRoll;
  turn.rollsUsed++;
  turn.preview = { arrest: [], convert: 0 };
  turn.lastActionAt = now;
  if (turn.rollsUsed === 1 && turn.kind !== 'rolloff') {
    turn.ole = turn.dice.every((d) => d.face === OLE_FACE);
    turn.convertible = s.conversion ? Math.floor(turn.dice.filter((d) => d.face === CONVERT_FROM).length / 2) : 0;
  } else {
    turn.convertible = 0;
  }
  if (shouldAutoFinish(s, turn)) finishTurn(state, now);
  return turn;
}

/** End the turn with the current dice (optionally converting sixes first). */
export function stop(state: GameState, choice: Partial<Choice>, now: number): Turn {
  const turn = requireTurn(state);
  const s = state.settings;
  if (turn.rollsUsed === 0) throw new GameError('mustRoll');
  const convert = Math.max(0, Math.min(Math.floor(choice.convert ?? 0) || 0, turn.convertible));
  if (convert > 0) {
    if (effectiveRest(s, turn) === 'reroll') throw new GameError('mustRollAfterConvert');
    const applied = applyChoice(s, turn, { arrest: [], convert });
    turn.dice = applied.dice;
    turn.conversions += applied.conversions;
  }
  turn.lastActionAt = now;
  finishTurn(state, now);
  return turn;
}

/** Store what the active player is currently pondering (not persisted as a move). */
export function setPreview(state: GameState, choice: Partial<Choice>): void {
  const turn = requireTurn(state);
  const arrest = [...new Set((choice.arrest ?? []).filter((i) => Number.isInteger(i) && i >= 0 && i < turn.dice.length))];
  const convert = Math.max(0, Math.min(Math.floor(choice.convert ?? 0) || 0, turn.convertible));
  turn.preview = { arrest, convert };
}

function finishTurn(state: GameState, now: number): void {
  const turn = state.turn!;
  const s = state.settings;
  turn.done = true;
  turn.convertible = 0;
  turn.score = turnSum(s, turn);
  turn.preview = { arrest: [], convert: 0 };
  state.lastTurn = turn;
  state.turn = null;
  if (turn.kind === 'regular') {
    const p = state.players[turn.seat]!;
    p.scores[turn.round] = turn.score;
    p.total += turn.score;
    if (turn.ole) p.oles++;
    log(state, { t: now, k: 'turn', seat: turn.seat, score: turn.score, rolls: turn.rollsUsed, ole: turn.ole, conv: turn.conversions, auto: turn.auto });
    advanceRegular(state, turn.seat, now);
  } else {
    const tb = state.tiebreak!;
    const r = tb.rounds[tb.rounds.length - 1]!;
    const idx = r.contenders.indexOf(turn.seat);
    if (idx >= 0) r.results[idx] = turn.score;
    log(state, { t: now, k: 'tbturn', seat: turn.seat, score: turn.score });
    advanceTiebreak(state, now);
  }
}

function advanceRegular(state: GameState, fromSeat: number, now: number): void {
  for (let seat = fromSeat + 1; seat < state.players.length; seat++) {
    if (!state.players[seat]!.left) {
      state.turn = newTurn(state, seat, 'regular', now);
      return;
    }
  }
  state.round++;
  if (state.round >= state.settings.rounds) {
    endRegularGame(state, now);
    return;
  }
  const first = activeSeats(state)[0];
  if (first === undefined) {
    abandon(state, now);
    return;
  }
  log(state, { t: now, k: 'round', round: state.round });
  state.turn = newTurn(state, first, 'regular', now);
}

function endRegularGame(state: GameState, now: number): void {
  const s = state.settings;
  state.round = s.rounds;
  const seats = activeSeats(state);
  if (seats.length === 0) {
    abandon(state, now);
    return;
  }
  const best = bestScore(s, seats.map((i) => state.players[i]!.total));
  const leaders = seats.filter((i) => state.players[i]!.total === best);
  if (leaders.length === 1 || s.tiebreak === 'shared') {
    finishGame(state, leaders, now);
    return;
  }
  const mode = s.tiebreak === 'rolloff' ? 'rolloff' : 'suddenDeath';
  state.status = 'tiebreak';
  state.tiebreak = { mode, rounds: [{ contenders: leaders, results: leaders.map(() => null) }] };
  log(state, { t: now, k: 'tiebreak', seats: leaders, mode, round: 0 });
  state.turn = newTurn(state, leaders[0]!, mode, now);
}

function advanceTiebreak(state: GameState, now: number): void {
  const tb = state.tiebreak!;
  const s = state.settings;
  const r = tb.rounds[tb.rounds.length - 1]!;
  const pending = r.contenders.findIndex((seat, i) => r.results[i] === null && !state.players[seat]!.left);
  if (pending >= 0) {
    state.turn = newTurn(state, r.contenders[pending]!, tb.mode, now);
    return;
  }
  const done = r.contenders
    .map((seat, i) => ({ seat, res: r.results[i] }))
    .filter((x): x is { seat: number; res: number } => x.res !== null && x.res !== undefined && !state.players[x.seat]!.left);
  if (done.length === 0) {
    abandon(state, now);
    return;
  }
  const best = bestScore(s, done.map((x) => x.res));
  const survivors = done.filter((x) => x.res === best).map((x) => x.seat);
  if (survivors.length === 1 || tb.rounds.length >= MAX_TIEBREAK_ROUNDS) {
    finishGame(state, survivors, now);
    return;
  }
  tb.rounds.push({ contenders: survivors, results: survivors.map(() => null) });
  log(state, { t: now, k: 'tiebreak', seats: survivors, mode: tb.mode, round: tb.rounds.length - 1 });
  state.turn = newTurn(state, survivors[0]!, tb.mode, now);
}

function finishGame(state: GameState, winners: number[], now: number): void {
  state.status = 'finished';
  state.winners = winners;
  state.finishedAt = now;
  state.turn = null;
  log(state, { t: now, k: 'end', winners });
}

function abandon(state: GameState, now: number): void {
  state.status = 'abandoned';
  state.turn = null;
  state.finishedAt = now;
}

/**
 * A player leaves. In the lobby they simply stand up; in a running game they
 * forfeit: remaining turns are skipped and they cannot win any more.
 */
export function leave(state: GameState, playerId: string, now: number): void {
  const seat = seatOf(state, playerId);
  if (seat < 0) throw new GameError('notInGame');
  if (state.status === 'lobby') {
    removePlayer(state, playerId);
    return;
  }
  if (state.status !== 'playing' && state.status !== 'tiebreak') throw new GameError('notRunning');
  const p = state.players[seat]!;
  if (p.left) return;
  p.left = true;
  p.autopilot = false;
  log(state, { t: now, k: 'forfeit', seat });
  // Nobody (human) left at the table: no point in letting robots play on.
  if (activeSeats(state).every((i) => state.players[i]!.bot)) {
    abandon(state, now);
    return;
  }
  const isTheirTurn = state.turn?.seat === seat;
  if (state.status === 'playing') {
    if (isTheirTurn) {
      state.turn = null;
      advanceRegular(state, seat, now);
    }
    return;
  }
  // Tie-break: if only one contender is left, they win right away.
  const r = state.tiebreak!.rounds[state.tiebreak!.rounds.length - 1]!;
  const remaining = r.contenders.filter((c) => !state.players[c]!.left);
  if (remaining.length === 1) {
    finishGame(state, remaining, now);
    return;
  }
  if (isTheirTurn) {
    state.turn = null;
    advanceTiebreak(state, now);
  }
}

// ---------------------------------------------------------------------------
// Standings
// ---------------------------------------------------------------------------

export interface Standing {
  seat: number;
  rank: number;
  total: number;
  /** Player directly ahead / behind in the ranking and the distance in points. */
  ahead: { seat: number; gap: number } | null;
  behind: { seat: number; gap: number } | null;
  /** Mathematically can no longer be caught. */
  clinched: boolean;
  remaining: number;
  left: boolean;
}

export function remainingTurns(state: GameState, seat: number): number {
  const p = state.players[seat]!;
  if (p.left || state.status === 'lobby') return p.left ? 0 : state.settings.rounds;
  return p.scores.filter((x) => x === null).length;
}

/** Depth reached in the tie-break and the result of the last tie-break round played. */
function tiebreakKey(state: GameState, seat: number): [number, number | null] {
  let depth = 0;
  let last: number | null = null;
  for (const r of state.tiebreak?.rounds ?? []) {
    const i = r.contenders.indexOf(seat);
    if (i < 0) break;
    depth++;
    last = r.results[i] ?? null;
  }
  return [depth, last];
}

export function standings(state: GameState): Standing[] {
  const s = state.settings;
  const finished = state.status === 'finished';
  const keys = new Map<number, [number, number | null]>();
  for (let i = 0; i < state.players.length; i++) keys.set(i, tiebreakKey(state, i));

  const cmp = (a: number, b: number): number => {
    const pa = state.players[a]!;
    const pb = state.players[b]!;
    const byTotal = compareScores(s, pa.total, pb.total);
    if (byTotal !== 0) return byTotal;
    if (finished) {
      const [da, la] = keys.get(a)!;
      const [db, lb] = keys.get(b)!;
      if (da !== db) return db - da;
      if (la !== null && lb !== null && la !== lb) return compareScores(s, la, lb);
      const wa = state.winners.includes(a) ? 0 : 1;
      const wb = state.winners.includes(b) ? 0 : 1;
      if (wa !== wb) return wa - wb;
    }
    return 0;
  };

  const active = activeSeats(state).sort((a, b) => cmp(a, b) || a - b);
  const result: Standing[] = [];
  active.forEach((seat, idx) => {
    const p = state.players[seat]!;
    const prev = active[idx - 1];
    const rank = prev !== undefined && cmp(prev, seat) === 0 ? result[idx - 1]!.rank : idx + 1;
    result.push({ seat, rank, total: p.total, ahead: null, behind: null, clinched: false, remaining: remainingTurns(state, seat), left: false });
  });
  for (let i = 0; i < result.length; i++) {
    const cur = result[i]!;
    const a = result[i - 1];
    const b = result[i + 1];
    if (a) cur.ahead = { seat: a.seat, gap: Math.abs(a.total - cur.total) };
    if (b) cur.behind = { seat: b.seat, gap: Math.abs(cur.total - b.total) };
  }
  // Clinched: the leader's worst case still beats everybody's best case.
  if ((state.status === 'playing') && result.length > 1) {
    const lead = result[0]!;
    const maxT = maxTurnScore(s);
    const minT = minTurnScore(s);
    const high = isHigh(s);
    const leadWorst = high ? lead.total + lead.remaining * minT : lead.total + lead.remaining * maxT;
    lead.clinched =
      lead.rank === 1 &&
      result.slice(1).every((o) => {
        const otherBest = high ? o.total + o.remaining * maxT : o.total + o.remaining * minT;
        return high ? leadWorst > otherBest : leadWorst < otherBest;
      });
  }
  state.players.forEach((p, seat) => {
    if (p.left) result.push({ seat, rank: 0, total: p.total, ahead: null, behind: null, clinched: false, remaining: 0, left: true });
  });
  return result;
}
