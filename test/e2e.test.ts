/**
 * End-to-end: real HTTP + Socket.IO clients against an in-process server.
 * Two people and a robot play complete games, chat, react, ask for a rematch
 * and let the robot roll for somebody who dropped out.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io, type Socket } from 'socket.io-client';
import { startServer, type RunningServer } from '../server/app.ts';
import type { GameState } from '../shared/engine.ts';
import type { Ack, Snapshot } from '../shared/protocol.ts';
import { bestChoice, buildModel } from '../shared/stats.ts';

let server: RunningServer;
let base = '';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'barschen-e2e-'));
const sockets: Socket[] = [];

before(async () => {
  server = await startServer({ port: 0, host: '127.0.0.1', dataDir, staticDir: path.join(dataDir, 'no-client') });
  base = `http://127.0.0.1:${server.port}`;
});

after(async () => {
  for (const s of sockets) s.disconnect();
  await server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function http<T = Record<string, unknown>>(method: string, url: string, body?: unknown, cookie?: string): Promise<{ status: number; data: T; cookie: string }> {
  const res = await fetch(base + url, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie') ?? '';
  return { status: res.status, data: (await res.json().catch(() => ({}))) as T, cookie: setCookie.split(';')[0] ?? '' };
}

async function register(nickname: string) {
  const r = await http<{ user: { id: number } }>('POST', '/api/auth/register', { nickname, email: `${nickname.toLowerCase()}@familie.test`, password: 'geheim1' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return { id: r.data.user.id, cookie: r.cookie };
}

function connect(cookie: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = io(base, { transports: ['websocket'], extraHeaders: { cookie }, reconnection: false, forceNew: true });
    sockets.push(s);
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}

async function call<T = object>(s: Socket, event: string, payload: object = {}): Promise<Ack<T>> {
  return s.timeout(5000).emitWithAck(event, payload);
}

async function ok<T = object>(s: Socket, event: string, payload: object = {}): Promise<T> {
  const r = await call<T>(s, event, payload);
  assert.ok(r.ok, `${event} failed: ${!r.ok ? r.error : ''}`);
  return r as T;
}

/** Keeps the latest snapshot of a game as seen by one client. */
function tracker(s: Socket, id: string) {
  let latest: Snapshot | null = null;
  const waiters: Array<{ pred: (st: GameState) => boolean; resolve: (st: GameState) => void }> = [];
  s.on('game:state', (snap: Snapshot) => {
    if (snap.state.id !== id) return;
    latest = snap;
    for (const w of [...waiters]) {
      if (w.pred(snap.state)) {
        waiters.splice(waiters.indexOf(w), 1);
        w.resolve(snap.state);
      }
    }
  });
  return {
    get state() {
      return latest?.state ?? null;
    },
    get online() {
      return latest?.online ?? [];
    },
    until(pred: (st: GameState) => boolean, ms = 30_000): Promise<GameState> {
      if (latest && pred(latest.state)) return Promise.resolve(latest.state);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`timeout; last status ${latest?.state.status}`)), ms);
        waiters.push({ pred, resolve: (st) => (clearTimeout(timer), resolve(st)) });
      });
    },
  };
}

/** Play every turn that belongs to `userId` with the statistically best moves. */
function autoPlayer(s: Socket, id: string, userId: number, track: ReturnType<typeof tracker>) {
  let busy = false;
  const step = async () => {
    const st = track.state;
    if (busy || !s.connected || !st || !st.turn || (st.status !== 'playing' && st.status !== 'tiebreak')) return;
    if (st.players[st.turn.seat]!.userId !== userId || st.turn.auto) return;
    busy = true;
    try {
      const turn = st.turn;
      const advice = bestChoice(buildModel(st.settings), turn);
      const payload = { id, turnId: turn.id, rollsUsed: turn.rollsUsed, ...advice.choice };
      const r = await call(s, turn.rollsUsed > 0 && advice.stop ? 'game:stop' : 'game:roll', payload).catch(() => null);
      if (r && !r.ok && r.error !== 'stale' && s.connected) throw new Error(r.error);
    } finally {
      busy = false;
    }
    setImmediate(() => void step());
  };
  s.on('game:state', () => void step());
  return step;
}

test('register, lobby, a full game with a robot, chat, results and rematch', { timeout: 120_000 }, async () => {
  const anna = await register('Anna');
  const bob = await register('Bob');

  // duplicates are rejected, case-insensitively
  const dup = await http('POST', '/api/auth/register', { nickname: 'anna', email: 'x@y.z', password: 'geheim1' });
  assert.equal(dup.status, 409);
  assert.equal((dup.data as { error: string }).error, 'nicknameTaken');

  // sockets require a session
  await assert.rejects(connect('barschen_sid=nope'));

  const a = await connect(anna.cookie);
  const b = await connect(bob.cookie);

  const lobby0 = await ok<{ games: unknown[] }>(b, 'lobby:subscribe');
  assert.equal(lobby0.games.length, 0);
  const lobbyUpdate = new Promise<{ games: Array<{ id: string; name: string }> }>((resolve) => b.once('lobby:update', resolve));

  const { id } = await ok<{ id: string }>(a, 'game:create', {
    name: 'Silvester',
    settings: { rounds: 2, proStats: true, shuffleSeats: false, tiebreak: 'shared', oleBonus: 50 },
  });
  const update = await lobbyUpdate;
  assert.equal(update.games[0]?.id, id);
  assert.equal(update.games[0]?.name, 'Silvester');

  const ta = tracker(a, id);
  const tb = tracker(b, id);
  const watched = await ok<{ snapshot: Snapshot }>(a, 'game:watch', { id });
  assert.equal(watched.snapshot.state.status, 'lobby');
  await ok(b, 'game:watch', { id });
  await ok(b, 'game:join', { id });
  const joinedTwice = await call(b, 'game:join', { id });
  assert.deepEqual(joinedTwice, { ok: false, error: 'alreadyJoined' });

  // only the host may start or add robots
  assert.deepEqual(await call(b, 'game:start', { id }), { ok: false, error: 'notHost' });
  await ok(a, 'game:addBot', { id });
  await ok(a, 'game:settings', { id, settings: { ...watched.snapshot.state.settings, rounds: 2, oleBonus: 50, proStats: true, shuffleSeats: false, tiebreak: 'shared' } });

  // chat + reactions reach the others
  const chatSeen = new Promise<{ message: { text: string; name: string } }>((resolve) => b.once('game:chat', resolve));
  await ok(a, 'game:chat', { id, text: 'Prosit! 🥂' });
  assert.equal((await chatSeen).message.text, 'Prosit! 🥂');
  const reactSeen = new Promise<{ emoji: string }>((resolve) => a.once('game:react', resolve));
  await ok(b, 'game:react', { id, emoji: '🍀' });
  assert.equal((await reactSeen).emoji, '🍀');
  assert.deepEqual(await call(b, 'game:react', { id, emoji: '💩' }), { ok: false, error: 'invalid' });

  await ok(a, 'game:start', { id });
  const started = await ta.until((st) => st.status === 'playing');
  assert.deepEqual(
    started.players.map((p) => p.name),
    ['Anna', 'Bob', 'Robo-Rudi'],
  );

  // acting out of turn or on a stale turn is refused
  assert.deepEqual(await call(b, 'game:roll', { id, turnId: started.turn!.id, rollsUsed: 0 }), { ok: false, error: 'notYourTurn' });
  assert.deepEqual(await call(a, 'game:roll', { id, turnId: started.turn!.id + 99, rollsUsed: 0 }), { ok: false, error: 'stale' });

  const stepA = autoPlayer(a, id, anna.id, ta);
  autoPlayer(b, id, bob.id, tb);
  void stepA();

  const done = await ta.until((st) => st.status === 'finished', 90_000);
  for (const p of done.players) {
    assert.equal(p.scores.length, 2);
    assert.ok(p.scores.every((x) => typeof x === 'number'), `${p.name} played every round`);
    assert.equal(p.total, p.scores.reduce<number>((s, x) => s + (x ?? 0), 0));
  }
  const best = Math.max(...done.players.map((p) => p.total));
  assert.deepEqual(done.winners, done.players.map((p, i) => (p.total === best ? i : -1)).filter((i) => i >= 0));

  // hall of fame counts people, not robots
  const hall = await http<{ players: Array<{ nickname: string; games: number; wins: number }>; recent: Array<{ id: string }> }>('GET', '/api/hall', undefined, anna.cookie);
  assert.deepEqual(hall.data.players.map((p) => p.nickname).sort(), ['Anna', 'Bob']);
  assert.ok(hall.data.players.every((p) => p.games === 1));
  assert.equal(hall.data.recent[0]?.id, id);

  // rematch: first click opens a new table, second click joins it
  const r1 = await ok<{ id: string }>(b, 'game:rematch', { id });
  const r2 = await ok<{ id: string }>(a, 'game:rematch', { id });
  assert.equal(r1.id, r2.id);
  assert.notEqual(r1.id, id);
  const rematchState = await ok<{ snapshot: Snapshot }>(a, 'game:watch', { id: r1.id });
  assert.deepEqual(rematchState.snapshot.state.players.map((p) => p.name).sort(), ['Anna', 'Bob', 'Robo-Rudi']);
  assert.equal(rematchState.snapshot.state.hostId, bob.id);
});

test('an absent player gets a robot that hands control back on return', { timeout: 60_000 }, async () => {
  const carl = await register('Carl');
  const dora = await register('Dora');
  const c = await connect(carl.cookie);
  let d = await connect(dora.cookie);
  const { id } = await ok<{ id: string }>(c, 'game:create', { name: 'Kaffeetafel', settings: { rounds: 1, shuffleSeats: false } });
  const tc = tracker(c, id);
  await ok(c, 'game:watch', { id });
  await ok(d, 'game:watch', { id });
  await ok(d, 'game:join', { id });
  await ok(c, 'game:start', { id });
  const st = await tc.until((s) => s.status === 'playing');

  // Dora's turn will come second; she leaves the table (closes the tab)
  d.disconnect();
  await tc.until((s) => !tc.online.includes(dora.id) && s.v >= st.v);

  // Carl plays his turn
  const stepC = autoPlayer(c, id, carl.id, tc);
  void stepC();
  const doraUp = await tc.until((s) => s.turn?.seat === 1);
  assert.equal(doraUp.players[1]!.name, 'Dora');

  // cannot autoplay someone who is online; can for someone who is away
  await ok(c, 'game:autoplay', { id });
  const robot = await tc.until((s) => s.turn?.auto === true);
  assert.equal(robot.players[1]!.autopilot, true);
  // the robot really rolls for her (it waits a moment so people can follow)
  const rolled = await tc.until((s) => s.turn?.seat !== 1 || (s.turn?.auto === true && s.turn.rollsUsed > 0), 10_000);
  assert.ok(rolled.lastTurn?.seat === 1 || rolled.turn?.rollsUsed! > 0);

  // Dora comes back mid-turn or after: the autopilot switches off and
  // whatever is left of her turn she finishes herself (or the robot already did)
  d = await connect(dora.cookie);
  const td = tracker(d, id);
  autoPlayer(d, id, dora.id, td);
  await ok(d, 'game:watch', { id });
  const back = await tc.until((s) => s.players[1]!.autopilot === false);
  assert.equal(back.players[1]!.autopilot, false);
  const final = await tc.until((s) => s.status === 'finished', 40_000);
  assert.equal(final.players[1]!.scores[0] !== null, true);
});
