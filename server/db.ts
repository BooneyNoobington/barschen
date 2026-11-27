import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import type { GameState } from '../shared/engine.ts';
import { standings } from '../shared/engine.ts';
import { isHigh } from '../shared/rules.ts';
import type { ChatMessage, FinishedGame, HallPlayer, PublicUser } from '../shared/protocol.ts';

const MIGRATIONS = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    nickname TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    avatar BLOB,
    avatar_type TEXT,
    avatar_version INTEGER NOT NULL DEFAULT 0,
    lang TEXT,
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX sessions_user ON sessions(user_id);
  CREATE TABLE games (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    host_id INTEGER NOT NULL,
    status TEXT NOT NULL,
    state TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    finished_at INTEGER
  );
  CREATE INDEX games_status ON games(status, finished_at);
  CREATE TABLE results (
    game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    seat INTEGER NOT NULL,
    total INTEGER NOT NULL,
    rank INTEGER NOT NULL,
    winner INTEGER NOT NULL,
    oles INTEGER NOT NULL,
    best_turn INTEGER,
    turns INTEGER NOT NULL,
    variant TEXT NOT NULL,
    rounds INTEGER NOT NULL,
    forfeited INTEGER NOT NULL,
    finished_at INTEGER NOT NULL,
    PRIMARY KEY (game_id, user_id)
  );
  CREATE INDEX results_user ON results(user_id);
  CREATE TABLE chat (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX chat_game ON chat(game_id, id);
  `,
];

export interface UserRow {
  id: number;
  email: string;
  nickname: string;
  password_hash: string;
  avatar_version: number;
  lang: string | null;
  created_at: number;
}

export function toPublicUser(row: UserRow, withEmail = false): PublicUser {
  return {
    id: row.id,
    nickname: row.nickname,
    avatar: row.avatar_version,
    lang: row.lang,
    createdAt: row.created_at,
    ...(withEmail ? { email: row.email } : {}),
  };
}

const USER_COLS = 'id, email, nickname, password_hash, avatar_version, lang, created_at';

export class Store {
  db: DatabaseSync;
  private stmts = new Map<string, StatementSync>();

  constructor(file: string) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL');
    this.db.exec('PRAGMA synchronous = NORMAL');
    this.db.exec('PRAGMA foreign_keys = ON');
    this.db.exec('PRAGMA busy_timeout = 5000');
    this.migrate();
  }

  private migrate(): void {
    const { user_version: version } = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    for (let v = version; v < MIGRATIONS.length; v++) {
      this.tx(() => {
        this.db.exec(MIGRATIONS[v]!);
        this.db.exec(`PRAGMA user_version = ${v + 1}`);
      });
    }
  }

  private q(sql: string): StatementSync {
    let s = this.stmts.get(sql);
    if (!s) {
      s = this.db.prepare(sql);
      this.stmts.set(sql, s);
    }
    return s;
  }

  tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const r = fn();
      this.db.exec('COMMIT');
      return r;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  close(): void {
    this.db.close();
  }

  // --- users ---------------------------------------------------------------

  createUser(u: { email: string; nickname: string; passwordHash: string; lang: string | null; now: number }): number {
    const r = this.q('INSERT INTO users (email, nickname, password_hash, lang, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      u.email,
      u.nickname,
      u.passwordHash,
      u.lang,
      u.now,
      u.now,
    );
    return Number(r.lastInsertRowid);
  }

  userById(id: number): UserRow | undefined {
    return this.q(`SELECT ${USER_COLS} FROM users WHERE id = ?`).get(id) as UserRow | undefined;
  }

  userByLogin(login: string): UserRow | undefined {
    return this.q(`SELECT ${USER_COLS} FROM users WHERE email = ? OR nickname = ?`).get(login, login) as UserRow | undefined;
  }

  nicknameTaken(nickname: string, exceptId = 0): boolean {
    return !!this.q('SELECT 1 FROM users WHERE nickname = ? AND id <> ?').get(nickname, exceptId);
  }

  emailTaken(email: string, exceptId = 0): boolean {
    return !!this.q('SELECT 1 FROM users WHERE email = ? AND id <> ?').get(email, exceptId);
  }

  listUsers(): UserRow[] {
    return this.q(`SELECT ${USER_COLS} FROM users ORDER BY id`).all() as unknown as UserRow[];
  }

  updateProfile(id: number, fields: { nickname?: string; email?: string; lang?: string | null }): void {
    if (fields.nickname !== undefined) this.q('UPDATE users SET nickname = ? WHERE id = ?').run(fields.nickname, id);
    if (fields.email !== undefined) this.q('UPDATE users SET email = ? WHERE id = ?').run(fields.email, id);
    if (fields.lang !== undefined) this.q('UPDATE users SET lang = ? WHERE id = ?').run(fields.lang, id);
  }

  setPassword(id: number, hash: string): void {
    this.q('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, id);
  }

  touchUser(id: number, now: number): void {
    this.q('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now, id);
  }

  setAvatar(id: number, data: Uint8Array | null, type: string | null): number {
    this.q('UPDATE users SET avatar = ?, avatar_type = ?, avatar_version = CASE WHEN ? IS NULL THEN 0 ELSE avatar_version + 1 + (abs(random()) % 1000) END WHERE id = ?').run(
      data,
      type,
      data,
      id,
    );
    return this.userById(id)?.avatar_version ?? 0;
  }

  avatar(id: number): { data: Uint8Array; type: string } | undefined {
    const row = this.q('SELECT avatar, avatar_type FROM users WHERE id = ? AND avatar IS NOT NULL').get(id) as
      | { avatar: Uint8Array; avatar_type: string }
      | undefined;
    return row ? { data: row.avatar, type: row.avatar_type } : undefined;
  }

  // --- sessions ------------------------------------------------------------

  createSession(tokenHash: string, userId: number, now: number, expires: number): void {
    this.q('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(tokenHash, userId, now, expires);
  }

  session(tokenHash: string): { user_id: number; expires_at: number } | undefined {
    return this.q('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?').get(tokenHash) as
      | { user_id: number; expires_at: number }
      | undefined;
  }

  extendSession(tokenHash: string, expires: number): void {
    this.q('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(expires, tokenHash);
  }

  deleteSession(tokenHash: string): void {
    this.q('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  }

  deleteUserSessions(userId: number, exceptHash = ''): void {
    this.q('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(userId, exceptHash);
  }

  purgeSessions(now: number): void {
    this.q('DELETE FROM sessions WHERE expires_at < ?').run(now);
  }

  // --- games ---------------------------------------------------------------

  saveGame(g: GameState, now: number): void {
    this.q(
      `INSERT INTO games (id, name, host_id, status, state, created_at, updated_at, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, host_id = excluded.host_id, status = excluded.status,
         state = excluded.state, updated_at = excluded.updated_at, finished_at = excluded.finished_at`,
    ).run(g.id, g.name, g.hostId, g.status, JSON.stringify(g), g.createdAt, now, g.finishedAt);
  }

  deleteGame(id: string): void {
    this.q('DELETE FROM games WHERE id = ?').run(id);
  }

  gameExists(id: string): boolean {
    return !!this.q('SELECT 1 FROM games WHERE id = ?').get(id);
  }

  loadGame(id: string): GameState | undefined {
    const row = this.q('SELECT state FROM games WHERE id = ?').get(id) as { state: string } | undefined;
    return row ? (JSON.parse(row.state) as GameState) : undefined;
  }

  loadActiveGames(): GameState[] {
    const rows = this.q("SELECT state FROM games WHERE status IN ('lobby', 'playing', 'tiebreak')").all() as Array<{ state: string }>;
    return rows.map((r) => JSON.parse(r.state) as GameState);
  }

  finishedGames(limit: number, before = Number.MAX_SAFE_INTEGER): FinishedGame[] {
    const rows = this.q(
      "SELECT state FROM games WHERE status = 'finished' AND finished_at < ? ORDER BY finished_at DESC LIMIT ?",
    ).all(before, limit) as Array<{ state: string }>;
    return rows.map((r) => {
      const g = JSON.parse(r.state) as GameState;
      return {
        id: g.id,
        name: g.name,
        finishedAt: g.finishedAt ?? 0,
        settings: g.settings,
        players: standings(g).map((st) => {
          const p = g.players[st.seat]!;
          return { name: p.name, userId: p.userId, avatar: p.avatar, bot: p.bot, total: p.total, winner: g.winners.includes(st.seat), left: p.left };
        }),
      };
    });
  }

  /** Store the outcome for the hall of fame (idempotent). */
  recordResults(g: GameState): void {
    const high = isHigh(g.settings);
    const ranks = new Map(standings(g).map((st) => [st.seat, st.rank]));
    const insert = this.q(
      `INSERT OR IGNORE INTO results (game_id, user_id, seat, total, rank, winner, oles, best_turn, turns, variant, rounds, forfeited, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.tx(() => {
      g.players.forEach((p, seat) => {
        if (p.userId === null || p.bot || !this.userById(p.userId)) return;
        const played = p.scores.filter((x): x is number => x !== null);
        const best = played.length ? (high ? Math.max(...played) : Math.min(...played)) : null;
        insert.run(
          g.id,
          p.userId,
          seat,
          p.total,
          ranks.get(seat) ?? 0,
          g.winners.includes(seat) ? 1 : 0,
          p.oles,
          best,
          played.length,
          g.settings.variant,
          g.settings.rounds,
          p.left ? 1 : 0,
          g.finishedAt ?? Date.now(),
        );
      });
    });
  }

  hallOfFame(): HallPlayer[] {
    const rows = this.q(
      `SELECT u.id, u.nickname, u.avatar_version AS avatar,
              COUNT(*) AS games, SUM(r.winner) AS wins, SUM(r.oles) AS oles,
              MAX(CASE WHEN r.variant = 'high' THEN r.best_turn END) AS best_turn,
              SUM(CASE WHEN r.variant = 'high' THEN r.total END) AS high_points,
              SUM(CASE WHEN r.variant = 'high' THEN r.turns END) AS high_turns
       FROM results r JOIN users u ON u.id = r.user_id
       GROUP BY u.id
       ORDER BY wins DESC, (SUM(r.winner) * 1.0 / COUNT(*)) DESC, high_points * 1.0 / MAX(high_turns, 1) DESC, u.nickname`,
    ).all() as Array<Record<string, number | string | null>>;
    return rows.map((r) => ({
      id: Number(r.id),
      nickname: String(r.nickname),
      avatar: Number(r.avatar),
      games: Number(r.games),
      wins: Number(r.wins ?? 0),
      oles: Number(r.oles ?? 0),
      bestTurn: r.best_turn === null ? null : Number(r.best_turn),
      avgTurn: r.high_turns ? Number(r.high_points) / Number(r.high_turns) : null,
    }));
  }

  // --- chat ----------------------------------------------------------------

  addChat(gameId: string, userId: number, name: string, text: string, now: number): number {
    return Number(this.q('INSERT INTO chat (game_id, user_id, name, text, created_at) VALUES (?, ?, ?, ?, ?)').run(gameId, userId, name, text, now).lastInsertRowid);
  }

  chat(gameId: string, limit: number): ChatMessage[] {
    const rows = this.q(
      `SELECT c.id, c.user_id, c.name, c.text, c.created_at, COALESCE(u.avatar_version, 0) AS avatar
       FROM chat c LEFT JOIN users u ON u.id = c.user_id
       WHERE c.game_id = ? ORDER BY c.id DESC LIMIT ?`,
    ).all(gameId, limit) as Array<{ id: number; user_id: number; name: string; text: string; created_at: number; avatar: number }>;
    return rows.reverse().map((r) => ({ id: r.id, userId: r.user_id, name: r.name, avatar: r.avatar, text: r.text, t: r.created_at }));
  }
}
