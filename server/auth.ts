import crypto from 'node:crypto';
import { promisify } from 'node:util';
import type { Store, UserRow } from './db.ts';
import { SESSION_COOKIE, config } from './config.ts';

const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, keylen: number, opts: crypto.ScryptOptions) => Promise<Buffer>;
const SCRYPT = { N: 16384, r: 8, p: 1 };
const KEYLEN = 32;

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, KEYLEN, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [kind, n, r, p, salt, hash] = stored.split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = await scrypt(password, Buffer.from(salt, 'base64'), expected.length, { N: Number(n), r: Number(r), p: Number(p) });
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (!key || key in out) continue;
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  }
  return out;
}

const DAY = 24 * 60 * 60 * 1000;

export function sessionCookie(token: string, secure: boolean): string {
  const maxAge = Math.round((config.sessionDays * DAY) / 1000);
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

export function clearCookie(secure: boolean): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
}

export class Sessions {
  store: Store;
  constructor(store: Store) {
    this.store = store;
  }

  create(userId: number): string {
    const token = crypto.randomBytes(32).toString('base64url');
    const now = Date.now();
    this.store.createSession(hashToken(token), userId, now, now + config.sessionDays * DAY);
    return token;
  }

  /** Resolve a session token to its user, sliding the expiry forward. */
  user(token: string | undefined): UserRow | undefined {
    if (!token || token.length > 200) return undefined;
    const hash = hashToken(token);
    const s = this.store.session(hash);
    const now = Date.now();
    if (!s) return undefined;
    if (s.expires_at < now) {
      this.store.deleteSession(hash);
      return undefined;
    }
    if (s.expires_at - now < (config.sessionDays - 1) * DAY) {
      this.store.extendSession(hash, now + config.sessionDays * DAY);
      this.store.touchUser(s.user_id, now);
    }
    return this.store.userById(s.user_id);
  }

  fromCookieHeader(header: string | undefined): UserRow | undefined {
    return this.user(parseCookies(header)[SESSION_COOKIE]);
  }

  destroy(token: string | undefined): void {
    if (token) this.store.deleteSession(hashToken(token));
  }
}
