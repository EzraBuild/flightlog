import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** The cookie that carries the key. */
export const KEY_COOKIE = 'flightreel';

/** A key that fits in a cookie and in an address without escaping, and is long enough not to guess. */
export const isKey = (s: string): boolean => /^[A-Za-z0-9_-]{16,200}$/.test(s);

/** What a page without the key is told. */
export const LOCKED =
  'Open Flightreel with the link it printed in the terminal. The key in that link keeps other accounts on this computer out of your sessions.';

/**
 * The key a browser needs to read sessions from the local server. Without it,
 * any account on the same computer could open the address and read every log.
 * It is kept in Flightreel's own folder, readable only by this user, so a page
 * that is open keeps working after a restart.
 */
export async function accessKey(home: string): Promise<string> {
  const file = path.join(home, 'token');
  try {
    const known = (await readFile(file, 'utf8')).trim();
    if (isKey(known)) return known;
  } catch {
    // Not made yet.
  }
  const key = randomBytes(32).toString('base64url');
  try {
    await mkdir(home, { recursive: true, mode: 0o700 });
    await writeFile(file, key + '\n', { mode: 0o600 });
    await chmod(file, 0o600);
  } catch {
    // Not kept: this run still has a key, but an open page needs the new link after a restart.
  }
  return key;
}

/** Compare without telling, by the time it takes, how much of a guess was right. */
export function sameKey(given: string, key: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Whether a request's Cookie header carries the key. */
export function hasKey(cookies: string | undefined, key: string): boolean {
  for (const part of (cookies ?? '').split(';')) {
    const at = part.indexOf('=');
    if (
      at !== -1 &&
      part.slice(0, at).trim() === KEY_COOKIE &&
      sameKey(part.slice(at + 1).trim(), key)
    )
      return true;
  }
  return false;
}

/** The cookie that keeps the key: not readable by scripts, not sent along by other sites. */
export const keyCookie = (key: string): string =>
  `${KEY_COOKIE}=${key}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`;
