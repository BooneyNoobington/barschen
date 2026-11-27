import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  type GameState,
  GameError,
  createGame,
  addPlayer,
  startGame,
  roll,
  stop,
  leave,
  standings,
  setPreview,
  turnSum,
  canRoll,
  canStop,
} from '../shared/engine.ts';
import { type GameSettings, defaultSettings, sanitizeSettings, applyPreset, faceValues, minTurnScore, maxTurnScore } from '../shared/rules.ts';

function scripted(...faces: number[]) {
  const queue = [...faces];
  const rng = () => {
    const f = queue.shift();
    if (f === undefined) throw new Error('rng exhausted');
    return f;
  };
  return Object.assign(rng, { left: () => queue.length });
}

const noShuffle = <T>(x: T[]) => x;

function game(settings: Partial<GameSettings> = {}, players = 2): GameState {
  const s = sanitizeSettings({ ...defaultSettings(), shuffleSeats: false, ...settings });
  const g = createGame({ id: 'g1', name: 'Test', host: { userId: 1, name: 'Anna', avatar: 0 }, settings: s, now: 0 });
  for (let i = 2; i <= players; i++) addPlayer(g, { id: `u${i}`, userId: i, name: `P${i}`, avatar: 0, bot: false });
  startGame(g, noShuffle, 0);
  return g;
}

function expectCode(fn: () => unknown, code: string) {
  assert.throws(fn, (e: unknown) => e instanceof GameError && e.code === code);
}

test('face values follow multipliers', () => {
  assert.deepEqual(faceValues(defaultSettings()), [100, 2, 3, 4, 5, 60]);
  const custom = sanitizeSettings({ multipliers: [50, 1, 1, 1, 1, 20] });
  assert.deepEqual(faceValues(custom), [50, 2, 3, 4, 5, 120]);
});

test('sanitizeSettings clamps garbage', () => {
  const s = sanitizeSettings({ rounds: 999, dice: -3, rolls: '2', variant: 'weird', multipliers: [1, 2], tiebreak: 'x', oleBonus: 12.6 });
  assert.equal(s.rounds, 50);
  assert.equal(s.dice, 1);
  assert.equal(s.rolls, 2);
  assert.equal(s.variant, 'high');
  assert.deepEqual(s.multipliers, [100, 1, 1, 1, 1, 10]);
  assert.equal(s.tiebreak, 'rolloff');
  assert.equal(s.oleBonus, 13);
  const low = applyPreset(defaultSettings(), 'lowOne');
  assert.equal(low.variant, 'low');
  assert.equal(low.rolls, 1);
  assert.equal(low.conversionRest, 'remove');
});

test('turn bounds', () => {
  const s = defaultSettings();
  assert.equal(maxTurnScore(s), 300);
  assert.equal(minTurnScore(s), 6);
  assert.equal(maxTurnScore({ ...s, oleBonus: 100 }), 400);
  // low, one roll, conversion sets a die aside with 0: 1 (100) + 0 + 2 → bound stays 6
  assert.equal(minTurnScore(applyPreset(s, 'lowOne')), 6);
  // with ones worth 1 point: 6-6-1 → convert → 1 + 0 + 1
  assert.equal(minTurnScore({ ...applyPreset(s, 'lowOne'), multipliers: [1, 1, 1, 1, 1, 10] }), 2);
});

test('regular turn: roll, arrest, roll, final roll ends the turn', () => {
  const g = game({ rounds: 1 });
  const rng = scripted(2, 3, 4, 1, 6, 5, 1);
  roll(g, {}, rng, 1);
  const t = g.turn!;
  assert.equal(t.rollsUsed, 1);
  assert.equal(turnSum(g.settings, t), 9);
  roll(g, { arrest: [] }, rng, 2);
  assert.equal(turnSum(g.settings, g.turn!), 165);
  roll(g, { arrest: [0, 1] }, rng, 3);
  // three rolls used -> turn over, next player is up
  assert.equal(g.lastTurn!.score, 260);
  assert.equal(g.players[0]!.total, 260);
  assert.equal(g.turn!.seat, 1);
  assert.deepEqual(g.lastTurn!.rolls, [[2, 3, 4], [1, 6, 5], [1]]);
  assert.equal(rng.left(), 0);
});

test('arrested dice stay arrested and nothing-to-roll is rejected', () => {
  const g = game();
  const rng = scripted(1, 6, 2, 3);
  roll(g, {}, rng, 1);
  roll(g, { arrest: [0, 1] }, rng, 2);
  const t = g.turn!;
  assert.ok(t.dice[0]!.locked && t.dice[1]!.locked && !t.dice[2]!.locked);
  assert.equal(t.dice[2]!.face, 3);
  // arresting the remaining die means nothing is left to roll
  assert.equal(canRoll(g.settings, t, { arrest: [2] }), false);
  expectCode(() => roll(g, { arrest: [2] }, rng, 3), 'nothingToRoll');
  stop(g, {}, 4);
  assert.equal(g.lastTurn!.score, 163);
});

test('stopping early keeps the sum', () => {
  const g = game();
  roll(g, {}, scripted(1, 1, 6), 1);
  stop(g, {}, 2);
  assert.equal(g.players[0]!.scores[0], 260);
  expectCode(() => stop(g, {}, 3), 'mustRoll');
});

test('Olé: three ones on the first roll end the turn, bonus only when enabled', () => {
  const g = game();
  roll(g, {}, scripted(1, 1, 1), 1);
  assert.equal(g.lastTurn!.ole, true);
  assert.equal(g.lastTurn!.score, 300);
  assert.equal(g.players[0]!.oles, 1);

  const b = game({ oleBonus: 150 });
  roll(b, {}, scripted(1, 1, 1), 1);
  assert.equal(b.lastTurn!.score, 450);

  // three ones on a later roll are no Olé
  const c = game({ oleBonus: 150 });
  roll(c, {}, scripted(1, 1, 2), 1);
  roll(c, { arrest: [0, 1] }, scripted(1), 2);
  assert.equal(c.lastTurn!.ole, false);
  assert.equal(c.lastTurn!.score, 300);
});

test('two sixes (reroll mode): one becomes a one, the other goes back into the cup', () => {
  const g = game();
  roll(g, {}, scripted(6, 6, 3), 1);
  const t = g.turn!;
  assert.equal(t.convertible, 1);
  assert.equal(canStop(g.settings, t, { convert: 1 }), false);
  expectCode(() => stop(g, { convert: 1 }, 0), 'mustRollAfterConvert');
  roll(g, { convert: 1, arrest: [2] }, scripted(5), 2);
  const after = g.turn!;
  assert.equal(after.dice[0]!.face, 1);
  assert.ok(after.dice[0]!.converted && after.dice[0]!.locked);
  assert.equal(after.dice[1]!.face, 5);
  assert.equal(after.dice[1]!.n, 2);
  assert.ok(after.dice[2]!.locked);
  assert.equal(after.conversions, 1);
  assert.equal(after.convertible, 0, 'conversion only right after the first roll');
  assert.equal(turnSum(g.settings, after), 108);
});

test('three sixes: only one pair converts, the third six may be arrested', () => {
  const g = game();
  roll(g, {}, scripted(6, 6, 6), 1);
  assert.equal(g.turn!.convertible, 1);
  roll(g, { convert: 1, arrest: [0, 1, 2] }, scripted(1), 2);
  const t = g.turn!;
  // dice 0 converted, 1 rolled again (arrest of it ignored), 2 arrested
  assert.deepEqual(t.dice.map((d) => d.face), [1, 1, 6]);
  assert.deepEqual(t.lastRolled, [1]);
});

test('lowest wins, one roll: converting 6-6 sets the second die aside with 0', () => {
  const g = game({ ...applyPreset(defaultSettings(), 'lowOne'), shuffleSeats: false });
  roll(g, {}, scripted(6, 6, 3), 1);
  // not auto-finished because the conversion decision is pending
  assert.ok(g.turn && g.turn.seat === 0);
  assert.equal(g.turn.convertible, 1);
  stop(g, { convert: 1 }, 2);
  assert.equal(g.lastTurn!.score, 103);
  assert.ok(g.lastTurn!.dice[1]!.removed);
  // next player without conversion
  roll(g, {}, scripted(6, 6, 3), 3);
  stop(g, {}, 4);
  assert.equal(g.lastTurn!.score, 123);
  // without sixes the single roll ends the turn automatically
  roll(g, {}, scripted(2, 3, 4), 5);
  assert.equal(g.lastTurn!.score, 9);
});

test('turn order, rounds and end of game', () => {
  const g = game({ rounds: 2 }, 3);
  const rng = scripted(1, 1, 6, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5, 6, 6, 5);
  const seats: number[] = [];
  for (let i = 0; i < 6; i++) {
    seats.push(g.turn!.seat);
    roll(g, {}, rng, i);
    if (g.turn && g.turn.seat === seats[seats.length - 1] && !g.turn.done) stop(g, {}, i);
  }
  assert.deepEqual(seats, [0, 1, 2, 0, 1, 2]);
  assert.equal(g.status, 'finished');
  assert.deepEqual(g.players.map((p) => p.scores), [[260, 12], [6, 15], [9, 125]]);
  assert.deepEqual(g.winners, [0]);
});

test('standings: ranks and distance to the players ahead and behind', () => {
  const g = game({ rounds: 3 }, 3);
  roll(g, {}, scripted(1, 1, 6), 0);
  stop(g, {}, 0); // 260
  roll(g, {}, scripted(1, 6, 6), 0);
  stop(g, {}, 0); // 220 (no conversion chosen)
  roll(g, {}, scripted(1, 1, 6), 0);
  stop(g, {}, 0); // 260
  const st = standings(g);
  assert.deepEqual(st.map((x) => [x.seat, x.rank, x.total]), [[0, 1, 260], [2, 1, 260], [1, 3, 220]]);
  assert.deepEqual(st[0]!.behind, { seat: 2, gap: 0 });
  assert.deepEqual(st[2]!.ahead, { seat: 2, gap: 40 });
  assert.equal(st[0]!.ahead, null);
  assert.equal(st[2]!.behind, null);
});

test('standings in "lowest wins" put the smallest total first', () => {
  const g = game({ ...applyPreset(defaultSettings(), 'lowOne'), rounds: 2, shuffleSeats: false }, 2);
  roll(g, {}, scripted(2, 2, 2), 0); // 6
  roll(g, {}, scripted(1, 2, 2), 0); // 104
  const st = standings(g);
  assert.deepEqual(st.map((x) => x.seat), [0, 1]);
  assert.equal(st[1]!.ahead!.gap, 98);
});

test('clinched when the leader cannot be caught any more', () => {
  const g = game({ rounds: 2 }, 2);
  roll(g, {}, scripted(1, 1, 1), 0); // 300
  roll(g, {}, scripted(2, 2, 2), 0);
  stop(g, {}, 0); // 6
  // round 2: player 0 scores 300 again -> 600 vs. at most 6 + 300
  roll(g, {}, scripted(1, 1, 1), 0);
  const st = standings(g);
  assert.equal(st[0]!.seat, 0);
  assert.equal(st[0]!.clinched, true);
  assert.equal(g.status, 'playing', 'the game is still played to the end');
});

test('tie → roll-off with one die until one player remains', () => {
  const g = game({ rounds: 1, tiebreak: 'rolloff' }, 2);
  roll(g, {}, scripted(1, 1, 1), 0);
  roll(g, {}, scripted(1, 1, 1), 0);
  assert.equal(g.status, 'tiebreak');
  assert.equal(g.turn!.kind, 'rolloff');
  assert.equal(g.turn!.dice.length, 1);
  roll(g, {}, scripted(6), 0); // 60
  roll(g, {}, scripted(6), 0); // 60 -> tie again
  assert.equal(g.tiebreak!.rounds.length, 2);
  roll(g, {}, scripted(2), 0); // 2
  roll(g, {}, scripted(1), 0); // 100
  assert.equal(g.status, 'finished');
  assert.deepEqual(g.winners, [1]);
  const st = standings(g);
  assert.deepEqual(st.map((x) => [x.seat, x.rank]), [[1, 1], [0, 2]]);
});

test('tie → sudden death with full turns', () => {
  const g = game({ rounds: 1, tiebreak: 'suddenDeath' }, 3);
  roll(g, {}, scripted(1, 1, 1), 0);
  roll(g, {}, scripted(2, 2, 2), 0);
  stop(g, {}, 0);
  roll(g, {}, scripted(1, 1, 1), 0);
  assert.equal(g.status, 'tiebreak');
  assert.deepEqual(g.tiebreak!.rounds[0]!.contenders, [0, 2]);
  assert.equal(g.turn!.kind, 'suddenDeath');
  assert.equal(g.turn!.dice.length, 3);
  roll(g, {}, scripted(1, 6, 2), 0);
  stop(g, {}, 0); // 162
  roll(g, {}, scripted(5, 5, 5), 0);
  stop(g, {}, 0); // 15
  assert.equal(g.status, 'finished');
  assert.deepEqual(g.winners, [0]);
  // tie-break turns do not change the totals
  assert.equal(g.players[0]!.total, 300);
});

test('tie → coexistence: co-champions share the win', () => {
  const g = game({ rounds: 1, tiebreak: 'shared' }, 2);
  roll(g, {}, scripted(1, 1, 1), 0);
  roll(g, {}, scripted(1, 1, 1), 0);
  assert.equal(g.status, 'finished');
  assert.deepEqual(g.winners, [0, 1]);
  assert.deepEqual(standings(g).map((x) => x.rank), [1, 1]);
});

test('forfeit during own turn passes the cup; leaver cannot win', () => {
  const g = game({ rounds: 1 }, 3);
  roll(g, {}, scripted(1, 1, 1), 0);
  roll(g, {}, scripted(2, 3, 4), 0);
  leave(g, 'u2', 0);
  assert.equal(g.turn!.seat, 2);
  assert.equal(g.turn!.rollsUsed, 0);
  roll(g, {}, scripted(1, 1, 1), 0);
  // P2 left, P1 (Anna) and P3 tie → roll-off between seats 0 and 2 only
  assert.equal(g.status, 'tiebreak');
  assert.deepEqual(g.tiebreak!.rounds[0]!.contenders, [0, 2]);
  leave(g, 'u3', 0);
  assert.equal(g.status, 'finished');
  assert.deepEqual(g.winners, [0]);
});

test('everybody leaving abandons the game', () => {
  const g = game({}, 2);
  leave(g, 'u1', 0);
  leave(g, 'u2', 0);
  assert.equal(g.status, 'abandoned');
});

test('preview is validated and cleared after rolling', () => {
  const g = game();
  roll(g, {}, scripted(6, 6, 1), 0);
  setPreview(g, { arrest: [2, 2, 9, -1], convert: 5 });
  assert.deepEqual(g.turn!.preview, { arrest: [2], convert: 1 });
  roll(g, g.turn!.preview, scripted(4), 0);
  assert.deepEqual(g.turn!.preview, { arrest: [], convert: 0 });
});

test('lobby rules: full tables and double joins are rejected', () => {
  const s = sanitizeSettings({ maxPlayers: 2 });
  const g = createGame({ id: 'x', name: 'x', host: { userId: 1, name: 'A', avatar: 0 }, settings: s, now: 0 });
  addPlayer(g, { id: 'u2', userId: 2, name: 'B', avatar: 0, bot: false });
  expectCode(() => addPlayer(g, { id: 'u3', userId: 3, name: 'C', avatar: 0, bot: false }), 'gameFull');
  expectCode(() => addPlayer(g, { id: 'u2', userId: 2, name: 'B', avatar: 0, bot: false }), 'alreadyJoined');
});
