/** Input rules shared by the registration form and the server. Returns an error code or null. */

export const NICK_MIN = 2;
export const NICK_MAX = 24;
export const PASSWORD_MIN = 4;
export const GAME_NAME_MAX = 40;
export const CHAT_MAX = 300;

export function normalizeNickname(raw: unknown): string {
  return typeof raw === 'string' ? raw.normalize('NFC').trim().replace(/\s+/g, ' ') : '';
}

export function normalizeEmail(raw: unknown): string {
  return typeof raw === 'string' ? raw.normalize('NFC').trim().toLowerCase() : '';
}

export function nicknameError(nick: string): string | null {
  if (nick.length < NICK_MIN || nick.length > NICK_MAX) return 'nicknameLength';
  if (!/^[\p{L}\p{N} ._'!\-]+$/u.test(nick) || !/[\p{L}\p{N}]/u.test(nick)) return 'nicknameChars';
  return null;
}

/** Real or fictitious – it only has to look like an address. */
export function emailError(email: string): string | null {
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email)) return 'invalidEmail';
  return null;
}

export function passwordError(pw: unknown): string | null {
  if (typeof pw !== 'string' || pw.length < PASSWORD_MIN) return 'passwordTooShort';
  if (pw.length > 200) return 'passwordTooLong';
  return null;
}

export function normalizeGameName(raw: unknown): string {
  return typeof raw === 'string' ? raw.normalize('NFC').trim().replace(/\s+/g, ' ').slice(0, GAME_NAME_MAX) : '';
}
