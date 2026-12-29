import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { randomBase62, timingSafeEqual } from '../lib/crypto';
import { ipKey } from '../lib/ratelimit';
import { LoginStateRepo, SessionRepo, UserRepo, rateLimitHit } from '../repo';
import { reviewRoutes } from './review';
import { clearSessionCookie, isLocal, loadSession, safeNext, setSessionCookie, type AppEnv } from './session';

const STATE_COOKIE = 'mg_gh_state';

export const authRoutes = new Hono<AppEnv>();
authRoutes.route('/', reviewRoutes);

export const githubConfigured = (env: AppEnv['Bindings']) => Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET);
/** Dev login needs DEV_LOGIN=1 AND a loopback PUBLIC_URL, so it is inert on any deployed host. */
export const devLoginEnabled = (env: AppEnv['Bindings']) => env.DEV_LOGIN === '1' && isLocal(env);

authRoutes.get('/github', async (c) => {
  const next = safeNext(c.req.query('next'));
  if (!githubConfigured(c.env)) return c.redirect(`/login?error=github_not_configured&next=${encodeURIComponent(next)}`);
  const rl = await rateLimitHit(c.env.DB, `login:${ipKey(c.req.header('CF-Connecting-IP'))}`, 30);
  if (!rl.ok) return c.redirect(`/login?error=rate_limited&next=${encodeURIComponent(next)}`);
  const state = randomBase62(32);
  // The destination (often a long /authorize?… URL full of dots and %-escapes) stays server
  // side, keyed by the state's hash; the cookie carries only the state.
  await new LoginStateRepo(c.env.DB).put(state, next);
  setCookie(c, STATE_COOKIE, state, {
    httpOnly: true,
    secure: !isLocal(c.env),
    sameSite: 'Lax',
    path: '/auth',
    maxAge: 600,
  });
  const u = new URL('https://github.com/login/oauth/authorize');
  u.searchParams.set('client_id', c.env.GITHUB_CLIENT_ID!);
  u.searchParams.set('redirect_uri', `${c.env.PUBLIC_URL}/auth/github/callback`);
  u.searchParams.set('scope', 'read:user user:email');
  u.searchParams.set('state', state);
  u.searchParams.set('allow_signup', 'true');
  return c.redirect(u.toString());
});

authRoutes.get('/github/callback', async (c) => {
  const expected = getCookie(c, STATE_COOKIE) ?? '';
  deleteCookie(c, STATE_COOKIE, { path: '/auth', secure: !isLocal(c.env) });
  const state = c.req.query('state') ?? '';
  const code = c.req.query('code');
  const stateOk = Boolean(expected && state && /^[0-9A-Za-z]{32}$/.test(state) && timingSafeEqual(expected, state));
  const next = safeNext(stateOk ? await new LoginStateRepo(c.env.DB).take(state) : null);
  if (c.req.query('error')) return c.redirect(`/login?error=github_denied&next=${encodeURIComponent(next)}`);
  if (!stateOk || !code || !githubConfigured(c.env)) {
    return c.redirect(`/login?error=state_mismatch&next=${encodeURIComponent(next)}`);
  }

  const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'memgate' },
    body: JSON.stringify({
      client_id: c.env.GITHUB_CLIENT_ID,
      client_secret: c.env.GITHUB_CLIENT_SECRET,
      code,
      redirect_uri: `${c.env.PUBLIC_URL}/auth/github/callback`,
    }),
  });
  const tokenJson = (await tokenRes.json().catch(() => ({}))) as { access_token?: string };
  if (!tokenRes.ok || !tokenJson.access_token) return c.redirect(`/login?error=github_failed&next=${encodeURIComponent(next)}`);

  const gh = (path: string) =>
    fetch(`https://api.github.com${path}`, {
      headers: { Authorization: `Bearer ${tokenJson.access_token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'memgate' },
    });
  const userRes = await gh('/user');
  if (!userRes.ok) return c.redirect(`/login?error=github_failed&next=${encodeURIComponent(next)}`);
  const ghUser = (await userRes.json()) as { id: number; login: string; name: string | null; email: string | null; avatar_url: string | null };
  let email = ghUser.email;
  if (!email) {
    const emailsRes = await gh('/user/emails');
    if (emailsRes.ok) {
      const emails = (await emailsRes.json()) as { email: string; primary: boolean; verified: boolean }[];
      email = emails.find((e) => e.primary && e.verified)?.email ?? null;
    }
  }

  const user = await new UserRepo(c.env.DB).upsertExternal({
    githubId: String(ghUser.id),
    login: ghUser.login,
    name: ghUser.name,
    email,
    avatarUrl: ghUser.avatar_url,
  });
  const s = await new SessionRepo(c.env.DB).create(user.id);
  setSessionCookie(c, s.cookieValue, s.expiresAt);
  return c.redirect(next);
});

/** DEV ONLY: sign in as a local test user without GitHub. Disabled unless devLoginEnabled(). */
authRoutes.get('/dev', async (c) => {
  if (!devLoginEnabled(c.env)) return c.notFound();
  const login = (c.req.query('login') ?? 'demo').replace(/[^a-z0-9-]/gi, '').slice(0, 32) || 'demo';
  const user = await new UserRepo(c.env.DB).upsertExternal({
    githubId: `dev:${login}`,
    login,
    name: login === 'demo' ? 'Demo User' : login,
    email: null,
    avatarUrl: null,
  });
  const s = await new SessionRepo(c.env.DB).create(user.id);
  setSessionCookie(c, s.cookieValue, s.expiresAt);
  return c.redirect(safeNext(c.req.query('next')));
});

authRoutes.post('/logout', async (c) => {
  const s = await loadSession(c);
  if (s) {
    const sent = c.req.header('X-CSRF-Token') ?? '';
    if (!timingSafeEqual(sent, s.csrfToken)) return c.json({ error: 'forbidden' }, 403);
    await new SessionRepo(c.env.DB).delete(s.idHash);
  }
  clearSessionCookie(c);
  return c.json({ ok: true });
});
