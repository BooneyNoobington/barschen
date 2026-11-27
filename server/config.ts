import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function int(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

export const config = {
  port: int('PORT', 3112),
  host: process.env.HOST || '0.0.0.0',
  dataDir: path.resolve(process.env.DATA_DIR || path.join(root, 'data')),
  staticDir: path.resolve(process.env.STATIC_DIR || path.join(root, 'client', 'dist')),
  /** Set to "true" when the app is served via HTTPS. */
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  /** Express "trust proxy" value, e.g. "1" or "loopback" when behind a reverse proxy. */
  trustProxy: process.env.TRUST_PROXY || '',
  /** Optional: registering requires this code (handy if the server is reachable from the internet). */
  inviteCode: process.env.INVITE_CODE || '',
  sessionDays: int('SESSION_DAYS', 180),
};

export const SESSION_COOKIE = 'barschen_sid';
