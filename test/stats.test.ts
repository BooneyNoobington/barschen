import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildModel, turnExpectation, turnDistribution, evaluateChoice, bestChoice, winChances, expectation, point, probAbove } from '../shared/stats.ts';
import { applyPreset, defaultSettings, sanitizeSettings } from '../shared/rules.ts';
import { type Turn, applyChoice, turnSum } from '../shared/engine.ts';

const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

function turnWith(faces: (number | null)[], rollsUsed: number, extra: Partial<Turn> = {}): Turn {
  return {
    id: 1,
    seat: 0,
    kind: 'regular',
    round: 0,
    maxRolls: 3,
    rollsUsed,
    dice: faces.map((f) => ({ face: f, locked: false, converted: false, removed: false, n: f === null ? 0 : 1 })),
    rolls: [],
    lastRolled: [],
    convertible: 0,
    conversions: 0,
    ole: false,
    preview: { arrest: [], convert: 0 },
    auto: false,
    done: false,
    score: null,
    startedAt: 0,
    lastActionAt: 0,
    ...extra,
  };
}

test('single-die expectations (highest wins, 3 rolls)', () => {
  const m = buildModel(defaultSettings());
  close(m.g[1]!, 29);
  close(m.g[2]!, 46);
  close(m.g[3]!, 344 / 6);
});

test('fresh turn expectation: 172 plus the two-sixes conversion bonus', () => {
  const s = defaultSettings();
  close(turnExpectation(buildModel({ ...s, conversion: false })), 172);
  // P(≥ two sixes) = 16/216, conversion gains 100 + 46 − 120 = 26
  close(turnExpectation(buildModel(s)), 172 + (16 / 216) * 26);
  const d = turnDistribution(buildModel(s));
  close([...d.values()].reduce((a, b) => a + b, 0), 1);
  close(expectation(d), turnExpectation(buildModel(s)));
});

test('Olé bonus raises the expectation by bonus / 216', () => {
  const s = defaultSettings();
  close(turnExpectation(buildModel({ ...s, oleBonus: 216 })) - turnExpectation(buildModel(s)), 1);
});

test('lowest wins', () => {
  const low3 = { ...defaultSettings(), variant: 'low' as const, conversionRest: 'remove' as const };
  const m = buildModel(low3);
  close(m.g[2]!, 12);
  close(m.g[3]!, 38 / 6);
  close(turnExpectation(m), 19);
  // one roll per turn: 87 minus the 20 points saved by converting 6-6 into 1 + 0
  close(turnExpectation(buildModel(applyPreset(defaultSettings(), 'lowOne'))), 87 - (16 / 216) * 20);
});

test('evaluateChoice and bestChoice mid-turn', () => {
  const s = defaultSettings();
  const m = buildModel(s);
  const t = turnWith([1, 6, 3], 1);
  const keepOne = evaluateChoice(m, t, { arrest: [0] });
  close(keepOne.expected, 100 + 2 * 46);
  const keepBoth = evaluateChoice(m, t, { arrest: [0, 1] });
  close(keepBoth.expected, 160 + 46);
  const best = bestChoice(m, t);
  assert.deepEqual(best.choice, { arrest: [0, 1], convert: 0 });
  assert.equal(best.stop, false);
  // with nothing worth rolling, stopping is best
  const done = bestChoice(m, turnWith([1, 1, 6], 2));
  assert.equal(done.stop, true);
  close(done.expected, 260);
});

test('conversion is recommended in highest wins, and evaluated with the die back in the cup', () => {
  const s = defaultSettings();
  const m = buildModel(s);
  const t = turnWith([6, 6, 2], 1, { convertible: 1 });
  const conv = evaluateChoice(m, t, { convert: 1 });
  close(conv.expected, 100 + 46 + 46);
  const best = bestChoice(m, t);
  assert.equal(best.choice.convert, 1);
  assert.deepEqual(best.choice.arrest, []);
  // what the engine would do with that choice
  const applied = applyChoice(s, t, best.choice);
  assert.equal(applied.dice[1]!.face, null);
  assert.equal(turnSum(s, t, applied.dice), 102);
});

test('one-roll low variant: converting is the better final choice', () => {
  const s = applyPreset(defaultSettings(), 'lowOne');
  const m = buildModel(s);
  const t = turnWith([6, 6, 3], 1, { convertible: 1, maxRolls: 1 });
  const best = bestChoice(m, t);
  assert.equal(best.choice.convert, 1);
  assert.equal(best.stop, true);
  close(best.expected, 103);
});

test('win chances: symmetric players split evenly, sure things are certain', () => {
  const s = sanitizeSettings({ rounds: 3 });
  const m = buildModel(s);
  const even = winChances(m, [{ total: 0, remaining: 3 }, { total: 0, remaining: 3 }]);
  close(even[0]!, 0.5, 1e-9);
  close(even[1]!, 0.5, 1e-9);
  const sure = winChances(m, [{ total: 900, remaining: 0 }, { total: 0, remaining: 2 }]);
  close(sure[0]!, 1, 1e-12);
  close(sure[1]!, 0, 1e-12);
  const three = winChances(m, [{ total: 100, remaining: 1 }, { total: 0, remaining: 1 }, { total: 0, remaining: 1, out: true }]);
  close(three[0]! + three[1]!, 1, 1e-9);
  assert.equal(three[2], 0);
  assert.ok(three[0]! > three[1]!);
  // a partial turn replaces one remaining turn
  const part = winChances(m, [{ total: 0, remaining: 0, partial: point(300) }, { total: 0, remaining: 1 }], 0);
  assert.ok(part[0]! > 0.9 && part[0]! < 1);
});

test('win chances in lowest wins favour the smaller total', () => {
  const m = buildModel({ ...applyPreset(defaultSettings(), 'lowOne'), rounds: 2 });
  const w = winChances(m, [{ total: 10, remaining: 1 }, { total: 200, remaining: 1 }]);
  assert.ok(w[0]! > 0.8, String(w[0]));
  close(w[0]! + w[1]!, 1, 1e-9);
});

test('probability helpers', () => {
  const m = buildModel(defaultSettings());
  const ev = evaluateChoice(m, turnWith([1, 6, 3], 2), { arrest: [0, 1] });
  // one die, one roll: 100 or 60 beat 3 → P(final > 163) = 2/6
  close(probAbove(ev.dist, 165), 2 / 6);
});

test('Monte Carlo: the real engine played with bestChoice matches the analytic expectation', async () => {
  const { createGame, startGame, roll, stop } = await import('../shared/engine.ts');
  // deterministic PRNG (mulberry32)
  let seed = 42;
  const rng = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * 6) + 1;
  };
  const variants = [
    defaultSettings(),
    { ...defaultSettings(), oleBonus: 500 },
    applyPreset(defaultSettings(), 'lowOne'),
    { ...defaultSettings(), variant: 'low' as const, conversionRest: 'remove' as const },
    sanitizeSettings({ dice: 5, rolls: 4, multipliers: [100, 1, 1, 1, 1, 10] }),
  ];
  for (const base of variants) {
    const s = { ...base, rounds: 50, shuffleSeats: false };
    const m = buildModel(s);
    const N = 30000;
    let sum = 0;
    let sumSq = 0;
    let g = createGame({ id: 'mc', name: 'mc', host: { userId: 1, name: 'A', avatar: 0 }, settings: s, now: 0 });
    startGame(g, (x) => x, 0);
    for (let i = 0; i < N; i++) {
      if (g.status !== 'playing') {
        g = createGame({ id: 'mc', name: 'mc', host: { userId: 1, name: 'A', avatar: 0 }, settings: s, now: 0 });
        startGame(g, (x) => x, 0);
      }
      const id = g.turn!.id;
      while (g.turn && g.turn.id === id) {
        const advice = bestChoice(m, g.turn);
        if (g.turn.rollsUsed > 0 && advice.stop) stop(g, advice.choice, 0);
        else roll(g, advice.choice, rng, 0);
      }
      const score = g.lastTurn!.score!;
      sum += score;
      sumSq += score * score;
    }
    const mean = sum / N;
    const sd = Math.sqrt(sumSq / N - mean * mean);
    const expected = turnExpectation(m);
    assert.ok(Math.abs(mean - expected) < 4.5 * (sd / Math.sqrt(N)) + 1e-9, `${s.variant}/${s.rolls}: simulated ${mean.toFixed(2)} vs analytic ${expected.toFixed(2)} (sd ${sd.toFixed(1)})`);
  }
});
