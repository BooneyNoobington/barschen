/**
 * Barschen – rule configuration.
 *
 * Everything that makes up a "variant" lives in GameSettings so new house rules
 * can be added without touching the engine. Points of a die = face × multiplier.
 */

export type Variant = 'high' | 'low';
export type TiebreakMode = 'rolloff' | 'suddenDeath' | 'shared';
/** What happens to the second six of a converted pair. */
export type ConversionRest = 'reroll' | 'remove';

export interface GameSettings {
  /** Number of rounds (turns per player). */
  rounds: number;
  /** 'high': highest cumulative sum wins. 'low': lowest sum wins. */
  variant: Variant;
  /** Dice per turn. */
  dice: number;
  /** Maximum rolls per turn. */
  rolls: number;
  /** Multiplier per face, index 0 = face 1 … index 5 = face 6. */
  multipliers: number[];
  /** Two sixes on the first roll may be converted into a one. */
  conversion: boolean;
  /** 'reroll': the second six goes back into the cup. 'remove': it is set aside with value 0. */
  conversionRest: ConversionRest;
  /** Bonus points for an Olé (all dice show a one on the first roll). 0 = off. Only in 'high'. */
  oleBonus: number;
  /** How a tie for first place is resolved. */
  tiebreak: TiebreakMode;
  /** Host allows the statistics helper ("pro features"). */
  proStats: boolean;
  maxPlayers: number;
  /** Shuffle the seating order when the game starts. */
  shuffleSeats: boolean;
}

export const FACES = [1, 2, 3, 4, 5, 6] as const;
/** Face that makes an Olé when every die shows it on the first roll. */
export const OLE_FACE = 1;
/** Two of these on the first roll can be converted … */
export const CONVERT_FROM = 6;
/** … into one of these. */
export const CONVERT_TO = 1;
/** Safety cap for endless tie-breaks. */
export const MAX_TIEBREAK_ROUNDS = 25;

export const DEFAULT_MULTIPLIERS: readonly number[] = [100, 1, 1, 1, 1, 10];

export const LIMITS = {
  rounds: [1, 50],
  dice: [1, 6],
  rolls: [1, 5],
  multiplier: [0, 1000],
  oleBonus: [0, 10000],
  maxPlayers: [1, 16],
} as const satisfies Record<string, readonly [number, number]>;

export const TIEBREAK_MODES: readonly TiebreakMode[] = ['rolloff', 'suddenDeath', 'shared'];

export function defaultSettings(): GameSettings {
  return {
    rounds: 5,
    variant: 'high',
    dice: 3,
    rolls: 3,
    multipliers: [...DEFAULT_MULTIPLIERS],
    conversion: true,
    conversionRest: 'reroll',
    oleBonus: 0,
    tiebreak: 'rolloff',
    proStats: false,
    maxPlayers: 10,
    shuffleSeats: true,
  };
}

export type PresetId = 'classic5' | 'classic10' | 'lowOne';

export const PRESETS: Record<PresetId, Partial<GameSettings>> = {
  classic5: { rounds: 5, variant: 'high', dice: 3, rolls: 3, conversion: true, conversionRest: 'reroll' },
  classic10: { rounds: 10, variant: 'high', dice: 3, rolls: 3, conversion: true, conversionRest: 'reroll' },
  lowOne: { rounds: 5, variant: 'low', dice: 3, rolls: 1, conversion: true, conversionRest: 'remove', oleBonus: 0 },
};

export function applyPreset(base: GameSettings, id: PresetId): GameSettings {
  return sanitizeSettings({ ...base, multipliers: [...DEFAULT_MULTIPLIERS], ...PRESETS[id] }, base);
}

function clampInt(v: unknown, range: readonly [number, number], fallback: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(range[1], Math.max(range[0], Math.round(n)));
}

/** Validate untrusted input; anything invalid falls back to `base`. */
export function sanitizeSettings(input: unknown, base: GameSettings = defaultSettings()): GameSettings {
  const o = (input !== null && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const pick = <T>(v: unknown, allowed: readonly T[], fallback: T): T =>
    allowed.includes(v as T) ? (v as T) : fallback;
  const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);

  const multipliers =
    Array.isArray(o.multipliers) && o.multipliers.length === 6
      ? o.multipliers.map((m, i) => clampInt(m, LIMITS.multiplier, base.multipliers[i] ?? 1))
      : [...base.multipliers];

  return {
    rounds: clampInt(o.rounds, LIMITS.rounds, base.rounds),
    variant: pick(o.variant, ['high', 'low'] as const, base.variant),
    dice: clampInt(o.dice, LIMITS.dice, base.dice),
    rolls: clampInt(o.rolls, LIMITS.rolls, base.rolls),
    multipliers,
    conversion: bool(o.conversion, base.conversion),
    conversionRest: pick(o.conversionRest, ['reroll', 'remove'] as const, base.conversionRest),
    oleBonus: clampInt(o.oleBonus, LIMITS.oleBonus, base.oleBonus),
    tiebreak: pick(o.tiebreak, TIEBREAK_MODES, base.tiebreak),
    proStats: bool(o.proStats, base.proStats),
    maxPlayers: clampInt(o.maxPlayers, LIMITS.maxPlayers, base.maxPlayers),
    shuffleSeats: bool(o.shuffleSeats, base.shuffleSeats),
  };
}

/** Points a single die showing `face` is worth. */
export function faceValue(s: GameSettings, face: number): number {
  return face * (s.multipliers[face - 1] ?? 0);
}

export function faceValues(s: GameSettings): number[] {
  return FACES.map((f) => faceValue(s, f));
}

export function isHigh(s: GameSettings): boolean {
  return s.variant === 'high';
}

/** True if score `a` is strictly better than `b` in this variant. */
export function isBetter(s: GameSettings, a: number, b: number): boolean {
  return isHigh(s) ? a > b : a < b;
}

/** Sort comparator: better scores first. */
export function compareScores(s: GameSettings, a: number, b: number): number {
  return isHigh(s) ? b - a : a - b;
}

export function bestScore(s: GameSettings, scores: number[]): number {
  return isHigh(s) ? Math.max(...scores) : Math.min(...scores);
}

/** Value of the most desirable face for this variant (300-dream face). */
export function bestFaceValue(s: GameSettings): number {
  return bestScore(s, faceValues(s));
}

export function oleBonusApplies(s: GameSettings): boolean {
  return s.variant === 'high' && s.oleBonus > 0;
}

/** Upper bound of a single turn's score. */
export function maxTurnScore(s: GameSettings): number {
  return s.dice * Math.max(...faceValues(s)) + (oleBonusApplies(s) ? s.oleBonus : 0);
}

/** Lower bound of a single turn's score (conversion may set a die aside with 0). */
export function minTurnScore(s: GameSettings): number {
  const values = faceValues(s);
  const minV = Math.min(...values);
  let best = s.dice * minV;
  const canRemove = s.conversion && (s.conversionRest === 'remove' || s.rolls === 1);
  if (canRemove) {
    for (let k = 1; 2 * k <= s.dice; k++) {
      best = Math.min(best, k * faceValue(s, CONVERT_TO) + (s.dice - 2 * k) * minV);
    }
  }
  return best;
}
