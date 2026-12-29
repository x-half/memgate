/**
 * App-review sign-in: one shared demo account for directory reviewers (OpenAI, …), who cannot use
 * GitHub sign-in with MFA. Email + password, no codes.
 *
 * Inert unless the operator configured a password: the Worker secret REVIEW_PASSWORD, or the
 * SHA-256 hex of it in KV under cfg:review_password_sha256. Only REVIEW_EMAIL can sign in, and
 * only into the dedicated demo user (external id "review:demo"), never into a real account.
 * Every successful sign-in resets that account to the sample memories below, so each review
 * session starts from the same data the submitted test cases describe.
 */
import { Hono } from 'hono';
import { sha256Hex, timingSafeEqual } from '../lib/crypto';
import { ipKey } from '../lib/ratelimit';
import { upsertInput } from '../lib/validation';
import { MemoryRepo, rateLimitHit, SessionRepo, TokenRepo, UserRepo } from '../repo';
import { safeNext, setSessionCookie, type AppEnv } from './session';

export const REVIEW_EMAIL = 'reviewer@mem.halfxai.com';
export const REVIEW_GITHUB_ID = 'review:demo';
export const REVIEW_LOGIN = 'memgate-reviewer';
const KV_HASH_KEY = 'cfg:review_password_sha256';
/** Sign-in attempts per client IP per hour, and for all clients together. */
const ATTEMPTS_PER_IP_HOUR = 10;
const ATTEMPTS_GLOBAL_HOUR = 100;
/** Keep the shared account below the 25 active authorizations cap: older grants are revoked. */
const KEEP_ACTIVE_GRANTS = 15;

export const SAMPLE_MEMORIES: { topic: string; title: string; content: string; tags: string[] }[] = [
  {
    topic: 'work-prefs',
    title: 'Code style',
    content: 'Prefers TypeScript in strict mode, pnpm (not npm) and 2-space indentation. Wants small pull requests with a one-line summary at the top.',
    tags: ['typescript', 'pnpm'],
  },
  {
    topic: 'work-prefs',
    title: 'Meeting hours',
    content: 'No meetings before 10:00. Keeps 14:00–17:00 (Asia/Shanghai) as a deep-work block; async updates preferred over calls.',
    tags: ['schedule'],
  },
  {
    topic: 'project-atlas',
    title: 'Project Atlas overview',
    content: 'Atlas is a travel-planning web app built with Next.js and Postgres. Public launch is planned for March 2027. The user is the tech lead.',
    tags: ['atlas', 'nextjs'],
  },
  {
    topic: 'project-atlas',
    title: 'Deploy convention',
    content: 'Always deploy to staging first with `pnpm deploy:staging`. Production deploys happen only on Tuesdays and Thursdays, after QA sign-off from Lin Zhou.',
    tags: ['atlas', 'deploy'],
  },
  {
    topic: 'project-atlas',
    title: 'Decision: Postgres over MongoDB',
    content: 'In November 2026 the team chose Postgres over MongoDB for Atlas, because itineraries need relational joins and multi-row transactions.',
    tags: ['atlas', 'database'],
  },
  {
    topic: 'people',
    title: 'Lin Zhou (QA lead)',
    content: 'Lin Zhou is the QA lead on Project Atlas. Prefers written async updates in the team chat and signs off on every production deploy.',
    tags: ['atlas', 'team'],
  },
  {
    topic: 'food',
    title: 'Coffee order',
    content: 'Usual coffee is an oat-milk flat white with no sugar. Avoids coffee after 15:00.',
    tags: ['coffee'],
  },
  {
    topic: 'travel',
    title: 'Flight preferences',
    content: 'Prefers aisle seats and carry-on only for trips shorter than five days. Likes morning departures.',
    tags: ['flights'],
  },
];

async function configuredHash(env: AppEnv['Bindings']): Promise<string | null> {
  if (env.REVIEW_PASSWORD && env.REVIEW_PASSWORD.length >= 16) return sha256Hex(env.REVIEW_PASSWORD);
  const h = (await env.OAUTH_KV.get(KV_HASH_KEY))?.trim().toLowerCase();
  return h && /^[0-9a-f]{64}$/.test(h) ? h : null;
}

export async function reviewLoginEnabled(env: AppEnv['Bindings']): Promise<boolean> {
  return (await configuredHash(env)) !== null;
}

/** Puts the demo account back to exactly SAMPLE_MEMORIES. */
export async function resetReviewAccount(env: AppEnv['Bindings'], userId: string, now = Date.now()) {
  const repo = new MemoryRepo(env.DB, userId);
  for (const m of await repo.exportAll()) await repo.deleteByUser(m.id, now);
  const actor = { tokenId: 'console', clientName: 'MemGate sample data' };
  // Oldest first, so "recent" in memory_brief lists the last ones.
  let t = now - SAMPLE_MEMORIES.length * 60_000;
  for (const m of SAMPLE_MEMORIES) await repo.upsert(upsertInput.parse(m), actor, (t += 60_000));
}

export const reviewRoutes = new Hono<AppEnv>();

reviewRoutes.post('/review', async (c) => {
  const form = await c.req.formData().catch(() => null);
  const next = safeNext(String(form?.get('next') ?? ''));
  const back = (error: string) => c.redirect(`/login?review=1&error=${error}&next=${encodeURIComponent(next)}`, 303);
  const hash = await configuredHash(c.env);
  if (!hash) return c.notFound();
  // Login CSRF: a browser form POST always carries Origin; it must be ours.
  const origin = c.req.header('Origin');
  if (!origin || (origin !== new URL(c.env.PUBLIC_URL).origin && origin !== new URL(c.req.url).origin)) return c.json({ error: 'forbidden' }, 403);
  const ip = ipKey(c.req.header('CF-Connecting-IP'));
  const perIp = await rateLimitHit(c.env.DB, `review:${ip}`, ATTEMPTS_PER_IP_HOUR, 3600_000);
  const all = perIp.ok ? await rateLimitHit(c.env.DB, 'review:all', ATTEMPTS_GLOBAL_HOUR, 3600_000) : perIp;
  if (!perIp.ok || !all.ok) return back('rate_limited');
  const email = String(form?.get('email') ?? '').trim().toLowerCase();
  const password = String(form?.get('password') ?? '');
  const given = await sha256Hex(password);
  // Compare both fields every time (no early exit on the email) so timing says nothing.
  const okEmail = timingSafeEqual(await sha256Hex(email), await sha256Hex(REVIEW_EMAIL));
  const okPassword = timingSafeEqual(given, hash);
  if (!(okEmail && okPassword) || password.length > 256) return back('review_failed');

  const user = await new UserRepo(c.env.DB).upsertExternal({
    githubId: REVIEW_GITHUB_ID,
    login: REVIEW_LOGIN,
    name: 'MemGate Reviewer',
    email: REVIEW_EMAIL,
    avatarUrl: null,
  });
  await resetReviewAccount(c.env, user.id);
  const tokens = new TokenRepo(c.env.DB, user.id);
  const active = (await tokens.list()).filter((t) => !t.revoked_at).sort((a, b) => b.created_at - a.created_at);
  for (const t of active.slice(KEEP_ACTIVE_GRANTS)) await tokens.revoke(t.id);
  const s = await new SessionRepo(c.env.DB).create(user.id);
  setSessionCookie(c, s.cookieValue, s.expiresAt);
  // Server-rendered pages (OAuth consent) need a full navigation, which a redirect is.
  return c.redirect(next, 303);
});
