import express, { type NextFunction, type Request, type Response } from 'express';
import type { Store, UserRow } from './db.ts';
import { toPublicUser } from './db.ts';
import { type Sessions, clearCookie, hashPassword, hashToken, parseCookies, sessionCookie, verifyPassword } from './auth.ts';
import { SESSION_COOKIE, config } from './config.ts';
import type { GameManager } from './games.ts';
import { emailError, nicknameError, normalizeEmail, normalizeNickname, passwordError } from '../shared/validate.ts';

const MAX_AVATAR_BYTES = 400_000;
const LANGS = ['de', 'en'];

class HttpError extends Error {
  status: number;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
  }
}

/** Accepts a data URL produced by the browser (already cropped/resized there). */
export function decodeAvatar(dataUrl: unknown): { data: Buffer; type: string } {
  if (typeof dataUrl !== 'string') throw new HttpError(400, 'invalidImage');
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) throw new HttpError(400, 'invalidImage');
  const data = Buffer.from(m[2]!, 'base64');
  if (data.length > MAX_AVATAR_BYTES) throw new HttpError(413, 'imageTooLarge');
  const type = m[1]!;
  const ok =
    (type === 'image/png' && data.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) ||
    (type === 'image/jpeg' && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) ||
    (type === 'image/webp' && data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP');
  if (!ok) throw new HttpError(400, 'invalidImage');
  return { data, type };
}

/** Tiny in-memory limiter for login attempts. */
class Limiter {
  private hits = new Map<string, number[]>();
  max: number;
  windowMs: number;
  constructor(max: number, windowMs: number) {
    this.max = max;
    this.windowMs = windowMs;
  }
  allow(key: string): boolean {
    const now = Date.now();
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    list.push(now);
    this.hits.set(key, list);
    if (this.hits.size > 5000) this.hits.clear();
    return list.length <= this.max;
  }
}

type Handler = (req: Request, res: Response) => Promise<unknown> | unknown;
const wrap = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => {
  Promise.resolve(fn(req, res)).catch(next);
};

function me(res: Response): UserRow {
  const user = res.locals.user as UserRow | undefined;
  if (!user) throw new HttpError(401, 'notLoggedIn');
  return user;
}

function body(req: Request): Record<string, unknown> {
  return req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
}

export function createApi(deps: { store: Store; sessions: Sessions; games: GameManager; version: string }): express.Router {
  const { store, sessions, games } = deps;
  const r = express.Router();
  const loginLimiter = new Limiter(12, 10 * 60 * 1000);
  const registerLimiter = new Limiter(10, 60 * 60 * 1000);

  r.use(express.json({ limit: '1mb' }));
  r.use((req, res, next) => {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    res.locals.token = token;
    res.locals.user = sessions.user(token);
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  const secure = (req: Request) => config.cookieSecure || req.secure;
  const requireUser = (_req: Request, res: Response, next: NextFunction) => {
    if (!res.locals.user) {
      res.status(401).json({ error: 'notLoggedIn' });
      return;
    }
    next();
  };

  r.get('/config', (_req, res) => {
    res.json({ inviteRequired: Boolean(config.inviteCode), version: deps.version });
  });

  r.post(
    '/auth/register',
    wrap(async (req, res) => {
      const b = body(req);
      if (!registerLimiter.allow(req.ip ?? '')) throw new HttpError(429, 'rateLimited');
      if (config.inviteCode && String(b.invite ?? '').trim().toLowerCase() !== config.inviteCode.trim().toLowerCase()) {
        throw new HttpError(403, 'inviteWrong');
      }
      const nickname = normalizeNickname(b.nickname);
      const email = normalizeEmail(b.email);
      const err = nicknameError(nickname) ?? emailError(email) ?? passwordError(b.password);
      if (err) throw new HttpError(400, err);
      if (store.nicknameTaken(nickname)) throw new HttpError(409, 'nicknameTaken');
      if (store.emailTaken(email)) throw new HttpError(409, 'emailTaken');
      const avatar = b.avatar ? decodeAvatar(b.avatar) : null;
      const lang = LANGS.includes(String(b.lang)) ? String(b.lang) : null;
      const passwordHash = await hashPassword(String(b.password));
      let id: number;
      try {
        id = store.createUser({ email, nickname, passwordHash, lang, now: Date.now() });
      } catch (e) {
        // Lost a race against another registration with the same name.
        if ((e as { errcode?: number }).errcode === 2067) throw new HttpError(409, 'nicknameTaken');
        throw e;
      }
      if (avatar) store.setAvatar(id, avatar.data, avatar.type);
      const token = sessions.create(id);
      res.setHeader('Set-Cookie', sessionCookie(token, secure(req)));
      res.status(201).json({ user: toPublicUser(store.userById(id)!, true) });
    }),
  );

  r.post(
    '/auth/login',
    wrap(async (req, res) => {
      const b = body(req);
      const login = String(b.login ?? '').trim();
      if (!loginLimiter.allow(`${req.ip}|${login.toLowerCase()}`)) throw new HttpError(429, 'rateLimited');
      const user = login ? store.userByLogin(normalizeNickname(login)) ?? store.userByLogin(normalizeEmail(login)) : undefined;
      if (!user || !(await verifyPassword(String(b.password ?? ''), user.password_hash))) throw new HttpError(401, 'wrongCredentials');
      const token = sessions.create(user.id);
      res.setHeader('Set-Cookie', sessionCookie(token, secure(req)));
      res.json({ user: toPublicUser(user, true) });
    }),
  );

  r.post('/auth/logout', (req, res) => {
    sessions.destroy(res.locals.token as string | undefined);
    res.setHeader('Set-Cookie', clearCookie(secure(req)));
    res.json({ ok: true });
  });

  // Answers 200 either way, so the login screen does not produce console errors.
  r.get('/me', (_req, res) => {
    const user = res.locals.user as UserRow | undefined;
    res.json({ user: user ? toPublicUser(user, true) : null });
  });

  r.patch(
    '/me',
    requireUser,
    wrap((req, res) => {
      const user = me(res);
      const b = body(req);
      const fields: { nickname?: string; email?: string; lang?: string | null } = {};
      if (b.nickname !== undefined) {
        const nickname = normalizeNickname(b.nickname);
        const err = nicknameError(nickname);
        if (err) throw new HttpError(400, err);
        if (store.nicknameTaken(nickname, user.id)) throw new HttpError(409, 'nicknameTaken');
        fields.nickname = nickname;
      }
      if (b.email !== undefined) {
        const email = normalizeEmail(b.email);
        const err = emailError(email);
        if (err) throw new HttpError(400, err);
        if (store.emailTaken(email, user.id)) throw new HttpError(409, 'emailTaken');
        fields.email = email;
      }
      if (b.lang !== undefined) fields.lang = LANGS.includes(String(b.lang)) ? String(b.lang) : null;
      store.updateProfile(user.id, fields);
      const updated = store.userById(user.id)!;
      games.userUpdated(updated);
      res.json({ user: toPublicUser(updated, true) });
    }),
  );

  r.post(
    '/me/password',
    requireUser,
    wrap(async (req, res) => {
      const user = me(res);
      const b = body(req);
      if (!(await verifyPassword(String(b.current ?? ''), user.password_hash))) throw new HttpError(403, 'wrongPassword');
      const err = passwordError(b.next);
      if (err) throw new HttpError(400, err);
      store.setPassword(user.id, await hashPassword(String(b.next)));
      // log out everywhere else
      store.deleteUserSessions(user.id, hashToken(res.locals.token as string));
      res.json({ ok: true });
    }),
  );

  r.put(
    '/me/avatar',
    requireUser,
    wrap((req, res) => {
      const user = me(res);
      const { data, type } = decodeAvatar(body(req).dataUrl);
      store.setAvatar(user.id, data, type);
      const updated = store.userById(user.id)!;
      games.userUpdated(updated);
      res.json({ user: toPublicUser(updated, true) });
    }),
  );

  r.delete('/me/avatar', requireUser, (_req, res) => {
    const user = me(res);
    store.setAvatar(user.id, null, null);
    const updated = store.userById(user.id)!;
    games.userUpdated(updated);
    res.json({ user: toPublicUser(updated, true) });
  });

  r.get('/avatar/:id', requireUser, (req, res) => {
    const avatar = store.avatar(Number(req.params.id));
    if (!avatar) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', avatar.type);
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.end(Buffer.from(avatar.data));
  });

  r.get('/hall', requireUser, (_req, res) => {
    res.json({ players: store.hallOfFame(), recent: store.finishedGames(15) });
  });

  r.get('/history', requireUser, (req, res) => {
    const before = Number(req.query.before) || undefined;
    res.json({ games: store.finishedGames(20, before) });
  });

  r.use((_req, res) => {
    res.status(404).json({ error: 'notFound' });
  });

  r.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    if ((err as { type?: string }).type === 'entity.too.large') {
      res.status(413).json({ error: 'imageTooLarge' });
      return;
    }
    console.error('[api]', err);
    res.status(500).json({ error: 'server' });
  });

  return r;
}
