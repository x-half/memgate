import type { Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { Env } from '../env';
import { timingSafeEqual } from '../lib/crypto';
import { LIMITS } from '../lib/limits';
import { SessionRepo, type ConsoleSession } from '../repo';

export type AppEnv = { Bindings: Env; Variables: { session: ConsoleSession } };

export const isLocal = (env: Env) => {
  try {
    const u = new URL(env.PUBLIC_URL);
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  } catch {
    return false;
  }
};

/** __Host- prefix in production (Secure, Path=/, no Domain); plain name for http://localhost. */
export const sessionCookieName = (env: Env) => (isLocal(env) ? 'mg_session' : '__Host-mg_session');

export function setSessionCookie(c: Context<AppEnv>, value: string, expiresAt: number) {
  setCookie(c, sessionCookieName(c.env), value, {
    httpOnly: true,
    secure: !isLocal(c.env),
    sameSite: 'Lax',
    path: '/',
    expires: new Date(expiresAt),
  });
}

export function clearSessionCookie(c: Context<AppEnv>) {
  deleteCookie(c, sessionCookieName(c.env), { path: '/', secure: !isLocal(c.env), httpOnly: true, sameSite: 'Lax' });
}

export async function loadSession(c: Context<AppEnv>): Promise<ConsoleSession | null> {
  const value = getCookie(c, sessionCookieName(c.env));
  if (!value) return null;
  return new SessionRepo(c.env.DB).get(value);
}

/**
 * CSRF for mutating console requests: the per-session token must be echoed in X-CSRF-Token,
 * and a present Origin header must be our own origin. SameSite=Lax cookies add a third layer.
 * Returns a refusal message, or null when the request is acceptable.
 */
export function csrfRefusal(c: Context<AppEnv>): string | null {
  const origin = c.req.header('Origin');
  if (origin && origin !== new URL(c.env.PUBLIC_URL).origin && origin !== new URL(c.req.url).origin) return 'Cross-origin request refused';
  const sent = c.req.header('X-CSRF-Token') ?? '';
  const s = c.get('session');
  if (!s || !sent || !timingSafeEqual(sent, s.csrfToken)) return 'Missing or invalid CSRF token';
  return null;
}

/**
 * Only same-site relative paths may be used as post-login destinations. Rejects any control
 * character (browsers strip TAB/CR/LF while parsing, so "/\t/evil.com" would become
 * "//evil.com"), backslashes, scheme-relative "//" and anything that resolves off-origin.
 */
export function safeNext(next: string | undefined | null, fallback = '/dashboard'): string {
  if (!next || typeof next !== 'string') return fallback;
  if (next.length > 2048) return fallback;
  // eslint-disable-next-line no-control-regex
  if (!next.startsWith('/') || next.startsWith('//') || /[\u0000-\u001F\u007F-\u009F\\]/.test(next)) return fallback;
  try {
    const base = 'https://memgate.invalid';
    if (new URL(next, base).origin !== base) return fallback;
  } catch {
    return fallback;
  }
  return next;
}

export const SESSION_TTL_MS = LIMITS.sessionTtlMs;
