import crypto from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import {
  type Choice,
  type GameState,
  GameError,
  addPlayer,
  createGame,
  leave,
  removePlayer,
  roll,
  setPreview,
  startGame,
  stop,
  userPlayerId,
} from '../shared/engine.ts';
import { defaultSettings, sanitizeSettings } from '../shared/rules.ts';
import { bestChoice, buildModel } from '../shared/stats.ts';
import { type Ack, BOT_NAMES, type FinishedGame, type LobbyGame, REACTIONS, type Snapshot } from '../shared/protocol.ts';
import { CHAT_MAX, normalizeGameName } from '../shared/validate.ts';
import type { Store, UserRow } from './db.ts';

export interface SocketUser {
  id: number;
}

const rollDie = () => crypto.randomInt(1, 7);

function shuffle<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [items[i], items[j]] = [items[j]!, items[i]!];
  }
  return items;
}

const ID_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
function newGameId(): string {
  let id = '';
  for (let i = 0; i < 6; i++) id += ID_ALPHABET[crypto.randomInt(ID_ALPHABET.length)];
  return id;
}

const room = (id: string) => `game:${id}`;
const RUNNING = new Set(['playing', 'tiebreak']);
const OPEN = new Set(['lobby', 'playing', 'tiebreak']);
const MAX_OPEN_TABLES_PER_HOST = 3;

type Payload = Record<string, unknown>;

function asChoice(p: Payload): Choice {
  const arrest = Array.isArray(p.arrest) ? p.arrest.filter((i): i is number => Number.isInteger(i)).slice(0, 12) : [];
  const convert = Number.isInteger(p.convert) ? (p.convert as number) : 0;
  return { arrest, convert };
}

export class GameManager {
  store: Store;
  io: Server;
  private games = new Map<string, GameState>();
  /** gameId → userId → number of sockets looking at the table */
  private presence = new Map<string, Map<number, number>>();
  private lastActivity = new Map<string, number>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private botPreviewed = new Map<string, string>();
  private recorded = new Set<string>();
  private finishedCache: FinishedGame[] | null = null;
  private lobbyTimer: ReturnType<typeof setTimeout> | null = null;
  private chatHits = new Map<number, number[]>();
  private reactHits = new Map<number, number>();
  private cleanupTimer: ReturnType<typeof setInterval>;
  private closed = false;

  constructor(store: Store, io: Server) {
    this.store = store;
    this.io = io;
    const now = Date.now();
    for (const g of store.loadActiveGames()) {
      this.games.set(g.id, g);
      this.lastActivity.set(g.id, now);
      this.schedule(g);
    }
    this.cleanupTimer = setInterval(() => this.cleanup(), 5 * 60 * 1000);
    this.cleanupTimer.unref();
  }

  shutdown(): void {
    this.closed = true;
    clearInterval(this.cleanupTimer);
    if (this.lobbyTimer) clearTimeout(this.lobbyTimer);
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    const now = Date.now();
    for (const g of this.games.values()) if (OPEN.has(g.status)) this.store.saveGame(g, now);
  }

  // ---------------------------------------------------------------------------
  // Socket wiring
  // ---------------------------------------------------------------------------

  attach(socket: Socket): void {
    const user = socket.data.user as SocketUser;
    const watching = new Set<string>();
    const on = <T extends object>(event: string, fn: (p: Payload) => T | void) => {
      socket.on(event, (payload: unknown, ack?: unknown) => {
        const p = (payload && typeof payload === 'object' ? payload : {}) as Payload;
        this.respond(ack, () => fn(p));
      });
    };

    on('lobby:subscribe', () => {
      socket.join('lobby');
      return this.lobbyList();
    });
    on('lobby:unsubscribe', () => {
      socket.leave('lobby');
    });

    on('game:create', (p) => {
      const me = this.userRow(user.id);
      const open = [...this.games.values()].filter((g) => g.status === 'lobby' && g.hostId === me.id).length;
      if (open >= MAX_OPEN_TABLES_PER_HOST) throw new GameError('tooManyTables');
      const settings = sanitizeSettings(p.settings, defaultSettings());
      let id = newGameId();
      while (this.games.has(id) || this.store.gameExists(id)) id = newGameId();
      const game = createGame({
        id,
        name: normalizeGameName(p.name) || `${me.nickname}`,
        host: { userId: me.id, name: me.nickname, avatar: me.avatar_version },
        settings,
        now: Date.now(),
      });
      this.games.set(id, game);
      this.commit(game);
      return { id };
    });

    on('game:watch', (p) => {
      const game = this.requireGame(p.id);
      if (!watching.has(game.id)) {
        watching.add(game.id);
        socket.join(room(game.id));
        this.presenceChange(game, user.id, +1);
      }
      return { snapshot: this.snapshot(game), chat: this.store.chat(game.id, 120) };
    });

    on('game:unwatch', (p) => {
      const id = String(p.id);
      if (!watching.delete(id)) return;
      socket.leave(room(id));
      const game = this.games.get(id);
      if (game) this.presenceChange(game, user.id, -1);
    });

    on('game:join', (p) => {
      const game = this.requireGame(p.id);
      const me = this.userRow(user.id);
      addPlayer(game, { id: userPlayerId(me.id), userId: me.id, name: me.nickname, avatar: me.avatar_version, bot: false });
      this.commit(game);
    });

    on('game:leave', (p) => {
      const game = this.requireGame(p.id);
      this.leaveGame(game, userPlayerId(user.id), user.id);
    });

    on('game:settings', (p) => {
      const game = this.requireHost(p.id, user.id);
      if (game.status !== 'lobby') throw new GameError('alreadyStarted');
      const settings = sanitizeSettings(p.settings, game.settings);
      settings.maxPlayers = Math.max(settings.maxPlayers, game.players.length);
      game.settings = settings;
      if (p.name !== undefined) game.name = normalizeGameName(p.name) || game.name;
      this.commit(game);
    });

    on('game:addBot', (p) => {
      const game = this.requireHost(p.id, user.id);
      const used = new Set(game.players.map((x) => x.name));
      const name = BOT_NAMES.find((n) => !used.has(n)) ?? `Robo ${game.players.length + 1}`;
      addPlayer(game, { id: `b${crypto.randomInt(1, 1e9)}`, userId: null, name, avatar: 0, bot: true });
      this.commit(game);
    });

    on('game:kick', (p) => {
      const game = this.requireHost(p.id, user.id);
      const target = game.players.find((x) => x.id === p.playerId);
      if (!target) throw new GameError('notInGame');
      if (target.userId === user.id) throw new GameError('invalid');
      if (game.status === 'lobby') {
        removePlayer(game, target.id);
        this.commit(game);
        return;
      }
      if (!target.bot && target.userId !== null && this.isOnline(game.id, target.userId)) throw new GameError('playerOnline');
      this.leaveGame(game, target.id, target.userId);
    });

    on('game:start', (p) => {
      const game = this.requireHost(p.id, user.id);
      startGame(game, shuffle, Date.now());
      this.commit(game);
    });

    on('game:select', (p) => {
      const { game } = this.requireMyTurn(p, user.id);
      setPreview(game, asChoice(p));
      this.commit(game, false);
    });

    on('game:roll', (p) => {
      const { game } = this.requireMyTurn(p, user.id);
      roll(game, asChoice(p), rollDie, Date.now());
      this.commit(game);
    });

    on('game:stop', (p) => {
      const { game } = this.requireMyTurn(p, user.id);
      stop(game, asChoice(p), Date.now());
      this.commit(game);
    });

    on('game:autoplay', (p) => {
      const game = this.requireGame(p.id);
      const turn = game.turn;
      if (!RUNNING.has(game.status) || !turn) throw new GameError('notRunning');
      const me = game.players.find((x) => x.userId === user.id && !x.left);
      if (!me && game.hostId !== user.id) throw new GameError('notInGame');
      const target = game.players[turn.seat]!;
      if (target.bot || turn.auto) return;
      if (target.userId !== null && this.isOnline(game.id, target.userId)) throw new GameError('playerOnline');
      target.autopilot = true;
      turn.auto = true;
      this.commit(game);
    });

    on('game:chat', (p) => {
      const game = this.requireGame(p.id);
      const text = typeof p.text === 'string' ? p.text.normalize('NFC').trim().slice(0, CHAT_MAX) : '';
      if (!text) throw new GameError('invalid');
      if (!this.rateOk(this.chatHits, user.id, 8, 10_000)) throw new GameError('rateLimited');
      const me = this.userRow(user.id);
      const now = Date.now();
      const id = this.store.addChat(game.id, me.id, me.nickname, text, now);
      this.io.to(room(game.id)).emit('game:chat', { gameId: game.id, message: { id, userId: me.id, name: me.nickname, avatar: me.avatar_version, text, t: now } });
    });

    on('game:react', (p) => {
      const game = this.requireGame(p.id);
      const emoji = String(p.emoji);
      if (!(REACTIONS as readonly string[]).includes(emoji)) throw new GameError('invalid');
      const now = Date.now();
      if (now - (this.reactHits.get(user.id) ?? 0) < 600) throw new GameError('rateLimited');
      this.reactHits.set(user.id, now);
      const me = this.userRow(user.id);
      this.io.to(room(game.id)).emit('game:react', { gameId: game.id, userId: me.id, name: me.nickname, emoji });
    });

    on('game:rematch', (p) => {
      const old = this.requireGame(p.id);
      if (old.status !== 'finished' && old.status !== 'abandoned') throw new GameError('notFinished');
      const me = this.userRow(user.id);
      const existing = old.rematch ? this.games.get(old.rematch) : undefined;
      if (existing && existing.status === 'lobby') {
        if (!existing.players.some((x) => x.userId === me.id)) {
          addPlayer(existing, { id: userPlayerId(me.id), userId: me.id, name: me.nickname, avatar: me.avatar_version, bot: false });
          this.commit(existing);
        }
        return { id: existing.id };
      }
      if (existing) return { id: existing.id };
      let id = newGameId();
      while (this.games.has(id) || this.store.gameExists(id)) id = newGameId();
      const next = createGame({
        id,
        name: old.name,
        host: { userId: me.id, name: me.nickname, avatar: me.avatar_version },
        settings: { ...old.settings, multipliers: [...old.settings.multipliers] },
        now: Date.now(),
      });
      for (const bot of old.players.filter((x) => x.bot)) {
        if (next.players.length < next.settings.maxPlayers) addPlayer(next, { id: bot.id, userId: null, name: bot.name, avatar: 0, bot: true });
      }
      this.games.set(id, next);
      old.rematch = id;
      this.commit(next);
      this.commit(old);
      return { id };
    });

    socket.on('disconnect', () => {
      for (const id of watching) {
        const game = this.games.get(id);
        if (game) this.presenceChange(game, user.id, -1);
      }
      watching.clear();
    });
  }

  private respond(ack: unknown, fn: () => object | void): void {
    const reply = typeof ack === 'function' ? (ack as (r: Ack) => void) : () => {};
    try {
      const result = fn() ?? {};
      reply({ ok: true, ...result });
    } catch (e) {
      if (e instanceof GameError) reply({ ok: false, error: e.code });
      else {
        console.error('[game]', e);
        reply({ ok: false, error: 'server' });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private userRow(id: number): UserRow {
    const u = this.store.userById(id);
    if (!u) throw new GameError('notLoggedIn');
    return u;
  }

  private requireGame(id: unknown): GameState {
    const key = String(id ?? '');
    let game = this.games.get(key);
    if (!game && /^[a-z0-9]{4,12}$/.test(key)) {
      game = this.store.loadGame(key);
      if (game) {
        this.games.set(key, game);
        this.lastActivity.set(key, Date.now());
      }
    }
    if (!game) throw new GameError('notFound');
    return game;
  }

  private requireHost(id: unknown, userId: number): GameState {
    const game = this.requireGame(id);
    if (game.hostId !== userId) throw new GameError('notHost');
    return game;
  }

  private requireMyTurn(p: Payload, userId: number): { game: GameState } {
    const game = this.requireGame(p.id);
    const turn = game.turn;
    if (!RUNNING.has(game.status) || !turn) throw new GameError('notRunning');
    const player = game.players[turn.seat]!;
    if (player.userId !== userId) throw new GameError('notYourTurn');
    if (p.turnId !== turn.id || p.rollsUsed !== turn.rollsUsed) throw new GameError('stale');
    if (turn.auto) {
      // The person is back and takes over from the robot.
      turn.auto = false;
      player.autopilot = false;
    }
    return { game };
  }

  private isOnline(gameId: string, userId: number): boolean {
    return (this.presence.get(gameId)?.get(userId) ?? 0) > 0;
  }

  private rateOk(map: Map<number, number[]>, key: number, max: number, windowMs: number): boolean {
    const now = Date.now();
    const list = (map.get(key) ?? []).filter((t) => now - t < windowMs);
    if (list.length >= max) return false;
    list.push(now);
    map.set(key, list);
    return true;
  }

  private presenceChange(game: GameState, userId: number, delta: number): void {
    if (this.closed) return;
    let users = this.presence.get(game.id);
    if (!users) this.presence.set(game.id, (users = new Map()));
    const before = users.get(userId) ?? 0;
    const after = Math.max(0, before + delta);
    if (after === 0) users.delete(userId);
    else users.set(userId, after);
    if ((before === 0) === (after === 0)) return;
    if (after > 0) {
      // Welcome back: switch off the robot that was rolling for this person.
      const p = game.players.find((x) => x.userId === userId);
      if (p?.autopilot) {
        p.autopilot = false;
        if (game.turn && game.players[game.turn.seat] === p && game.turn.auto) game.turn.auto = false;
        this.commit(game);
        return;
      }
    }
    this.emitState(game);
    this.scheduleLobby();
  }

  private snapshot(game: GameState): Snapshot {
    return { state: game, online: [...(this.presence.get(game.id)?.keys() ?? [])] };
  }

  private emitState(game: GameState): void {
    this.io.to(room(game.id)).emit('game:state', this.snapshot(game));
  }

  private commit(game: GameState, persist = true): void {
    if (this.closed) return;
    game.v++;
    const now = Date.now();
    this.lastActivity.set(game.id, now);
    if (persist) this.store.saveGame(game, now);
    this.emitState(game);
    if (game.status === 'finished' && !this.recorded.has(game.id)) {
      this.recorded.add(game.id);
      try {
        this.store.recordResults(game);
      } catch (e) {
        console.error('[results]', e);
      }
      this.finishedCache = null;
    }
    this.schedule(game);
    this.scheduleLobby();
  }

  private leaveGame(game: GameState, playerId: string, userId: number | null): void {
    if (game.status === 'lobby') {
      removePlayer(game, playerId);
      if (userId !== null && game.hostId === userId) {
        const heir = game.players.find((x) => !x.bot && x.userId !== null);
        if (!heir) {
          this.deleteGame(game);
          return;
        }
        game.hostId = heir.userId!;
      }
      this.commit(game);
      return;
    }
    leave(game, playerId, Date.now());
    if (userId !== null && game.hostId === userId) {
      const heir = game.players.find((x) => !x.bot && !x.left && x.userId !== null);
      if (heir) game.hostId = heir.userId!;
    }
    this.commit(game);
  }

  private deleteGame(game: GameState): void {
    const t = this.timers.get(game.id);
    if (t) clearTimeout(t);
    this.timers.delete(game.id);
    this.games.delete(game.id);
    this.presence.delete(game.id);
    this.store.deleteGame(game.id);
    this.io.to(room(game.id)).emit('game:deleted', { id: game.id });
    this.scheduleLobby();
  }

  /** Keep names and pictures in open games in sync with the profile. */
  userUpdated(user: UserRow): void {
    for (const game of this.games.values()) {
      if (!OPEN.has(game.status)) continue;
      const p = game.players.find((x) => x.userId === user.id);
      if (!p) continue;
      p.name = user.nickname;
      p.avatar = user.avatar_version;
      this.commit(game);
    }
  }

  // ---------------------------------------------------------------------------
  // Robots (bot seats and autopilot for absent people)
  // ---------------------------------------------------------------------------

  private schedule(game: GameState): void {
    if (this.closed) return;
    const existing = this.timers.get(game.id);
    if (existing) clearTimeout(existing);
    this.timers.delete(game.id);
    const turn = game.turn;
    if (!turn || !turn.auto || !RUNNING.has(game.status)) return;
    // Before its first roll the robot waits a little longer, so everybody can
    // still enjoy the previous result (an Olé deserves its moment).
    const delay = turn.rollsUsed === 0 ? 2600 + crypto.randomInt(800) : 1500 + crypto.randomInt(900);
    const turnId = turn.id;
    this.timers.set(
      game.id,
      setTimeout(() => {
        this.timers.delete(game.id);
        this.botStep(game.id, turnId);
      }, delay),
    );
  }

  private botStep(id: string, turnId: number): void {
    const game = this.games.get(id);
    const turn = game?.turn;
    if (!game || !turn || turn.id !== turnId || !turn.auto) return;
    try {
      const now = Date.now();
      if (turn.rollsUsed === 0) {
        roll(game, {}, rollDie, now);
        this.commit(game);
        return;
      }
      const advice = bestChoice(buildModel(game.settings), turn);
      const step = `${turn.id}:${turn.rollsUsed}`;
      const worthShowing = advice.choice.arrest.length > 0 || advice.choice.convert > 0;
      if (worthShowing && this.botPreviewed.get(id) !== step) {
        // Show the selection first, so everybody can see what the robot is up to.
        this.botPreviewed.set(id, step);
        setPreview(game, advice.choice);
        this.commit(game, false);
        return;
      }
      if (advice.stop) stop(game, advice.choice, now);
      else roll(game, advice.choice, rollDie, now);
      this.commit(game);
    } catch (e) {
      console.error('[bot]', e);
    }
  }

  // ---------------------------------------------------------------------------
  // Lobby
  // ---------------------------------------------------------------------------

  private summary(g: GameState): LobbyGame {
    const host = g.players.find((p) => p.userId === g.hostId);
    return {
      id: g.id,
      name: g.name,
      status: g.status,
      hostId: g.hostId,
      hostName: host?.name ?? '',
      players: g.players.map((p) => ({ id: p.id, userId: p.userId, name: p.name, avatar: p.avatar, bot: p.bot, left: p.left })),
      settings: g.settings,
      round: g.round,
      createdAt: g.createdAt,
      finishedAt: g.finishedAt,
      winners: g.winners.map((s) => g.players[s]?.name ?? ''),
      online: this.presence.get(g.id)?.size ?? 0,
    };
  }

  lobbyList(): { games: LobbyGame[]; finished: FinishedGame[] } {
    const games = [...this.games.values()]
      .filter((g) => OPEN.has(g.status))
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((g) => this.summary(g));
    if (!this.finishedCache) this.finishedCache = this.store.finishedGames(6);
    return { games, finished: this.finishedCache };
  }

  private scheduleLobby(): void {
    if (this.lobbyTimer || this.closed) return;
    this.lobbyTimer = setTimeout(() => {
      this.lobbyTimer = null;
      this.io.to('lobby').emit('lobby:update', this.lobbyList());
    }, 250);
  }

  private cleanup(): void {
    const now = Date.now();
    const HOUR = 60 * 60 * 1000;
    for (const game of [...this.games.values()]) {
      const idle = now - (this.lastActivity.get(game.id) ?? now);
      const watched = (this.presence.get(game.id)?.size ?? 0) > 0;
      if (watched) continue;
      if (game.status === 'finished' || game.status === 'abandoned') {
        if (idle > 2 * HOUR) {
          this.games.delete(game.id);
          this.presence.delete(game.id);
          this.lastActivity.delete(game.id);
          this.botPreviewed.delete(game.id);
        }
      } else if (game.status === 'lobby' && idle > 24 * HOUR) {
        this.deleteGame(game);
      } else if (RUNNING.has(game.status) && idle > 14 * 24 * HOUR) {
        game.status = 'abandoned';
        game.turn = null;
        game.finishedAt = now;
        this.commit(game);
      }
    }
    this.store.purgeSessions(now);
  }
}
