/**
 * Per-minute limits. The Workers Rate Limiting binding costs no D1 writes, which matters on the
 * free D1 plan (100k writes/day for the whole platform), but it is approximate and counted per
 * Cloudflare location. Strict quotas that bound storage (daily writes, totals) stay in D1.
 */
import type { Env } from '../env';
import { rateLimitHit } from '../repo';
import { LIMITS } from './limits';

export type MinuteLimit = 'token_write' | 'token_read' | 'user_write' | 'init';

const CONFIG: Record<MinuteLimit, { binding: keyof Env; limit: number }> = {
  token_write: { binding: 'RL_TOKEN_WRITE', limit: LIMITS.writesPerMinute },
  token_read: { binding: 'RL_TOKEN_READ', limit: LIMITS.readsPerMinute },
  user_write: { binding: 'RL_USER_WRITE', limit: LIMITS.userWritesPerMinute },
  init: { binding: 'RL_INIT', limit: LIMITS.initializePerMinute },
};

export function minuteLimitOf(kind: MinuteLimit): number {
  return CONFIG[kind].limit;
}

/** true when the call is allowed. */
export async function minuteLimit(env: Env, kind: MinuteLimit, key: string, now = Date.now()): Promise<{ ok: boolean; retryAfter: number }> {
  const { binding, limit } = CONFIG[kind];
  const rl = env[binding] as RateLimit | undefined;
  if (rl && typeof rl.limit === 'function') {
    try {
      const { success } = await rl.limit({ key: `${kind}:${key}` });
      return { ok: success, retryAfter: 60 - (Math.floor(now / 1000) % 60) || 60 };
    } catch (e) {
      console.error('rate limit binding failed; falling back to D1', e);
    }
  }
  const r = await rateLimitHit(env.DB, `${kind}:${key}`, limit, 60_000, now);
  return { ok: r.ok, retryAfter: r.retryAfter };
}

/** Strict per-user daily write quota (D1). */
export async function dailyWriteQuota(env: Env, userId: string, now = Date.now()) {
  return rateLimitHit(env.DB, `day:${userId}:w`, LIMITS.userWritesPerDay, 86_400_000, now);
}

/** DCR / login limits key IPv6 clients by their /64 so rotating addresses inside one prefix does not help. */
export function ipKey(ip: string | null | undefined): string {
  if (!ip) return 'local';
  if (!ip.includes(':')) return ip;
  const parts = ip.split('::');
  const head = (parts[0] ?? '').split(':').filter(Boolean);
  const tail = parts.length > 1 ? (parts[1] ?? '').split(':').filter(Boolean) : [];
  const full = parts.length > 1 ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head;
  return full.slice(0, 4).map((h) => h.toLowerCase().replace(/^0+(?=.)/, '')).join(':') + '::/64';
}
