/**
 * memgate-cli sign-in. Two flows, both ending in an ordinary mg_sk_ token named "CLI · <device>"
 * that the CLI keeps in ~/.config/memgate/credentials.json:
 *
 *   Loopback (default), RFC 8252 style with PKCE S256:
 *     CLI listens on 127.0.0.1:<port> → browser opens /cli/authorize?port&state&code_challenge&device
 *     → user (signed in to the console) clicks 授权 (CSRF-protected POST) → 302 to
 *     http://127.0.0.1:<port>/callback?code&state → CLI POSTs code + code_verifier to /cli/token.
 *     Codes are single use, live 5 minutes and are stored only as SHA-256.
 *
 *   Device code (--device, SSH, headless), RFC 8628 style:
 *     POST /cli/device/code → user_code + /device URL → user approves on /device → CLI polls
 *     POST /cli/token with the device_code (authorization_pending / slow_down / access_denied /
 *     expired_token) until it gets the token.
 *
 * Plus GET /cli/whoami and POST /cli/revoke for a CLI holding a token (status / logout).
 */
import { Hono, type Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { loadSession, type AppEnv } from '../auth/session';
import { pickLang, renderConsentError, type Lang } from '../console/consent';
import { randomBase62, timingSafeEqual, TOKEN_RE } from '../lib/crypto';
import { LIMITS } from '../lib/limits';
import { ipKey, minuteLimit } from '../lib/ratelimit';
import { MemoryRepo, rateLimitHit, RepoError, resolveBearerToken, TokenRepo, UserRepo } from '../repo';
import { cliTokenName, renderCliAuthorize, renderCliDone, renderDeviceConfirm, renderDeviceEntry, type DoneStatus } from './pages';
import { CHALLENGE_RE, CliAuthRepo, cleanCliClient, cleanDeviceName, normalizeUserCode, pkceS256, STATE_RE, VERIFIER_RE } from './store';

export const cliRoutes = new Hono<AppEnv>();

const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';

function pageHeaders(nonce: string, formAction = "'self'") {
  const h = new Headers();
  h.set('Content-Type', 'text/html; charset=utf-8');
  h.set('Cache-Control', 'no-store');
  h.set(
    'Content-Security-Policy',
    `default-src 'none'; style-src 'nonce-${nonce}'; font-src 'self'; img-src 'self' https://avatars.githubusercontent.com; form-action ${formAction}; frame-ancestors 'none'; base-uri 'none'`,
  );
  h.set('X-Frame-Options', 'DENY');
  // same-origin (not no-referrer): form POSTs then carry a real Origin we can check, and nothing
  // leaks to the loopback callback.
  h.set('Referrer-Policy', 'same-origin');
  h.set('X-Content-Type-Options', 'nosniff');
  return h;
}

const html = (body: string, nonce: string, status = 200, formAction?: string) => new Response(body, { status, headers: pageHeaders(nonce, formAction) });

function langOf(c: Context<AppEnv>): { lang: Lang; url: URL; langHref: string } {
  const url = new URL(c.req.url);
  const lang = pickLang(url, getCookie(c, 'mg_lang'), c.req.header('Accept-Language'));
  const u = new URL(url);
  u.searchParams.set('ui_lang', lang === 'zh' ? 'en' : 'zh');
  return { lang, url, langHref: u.pathname + u.search };
}

const loginRedirect = (c: Context<AppEnv>, url: URL) => c.redirect(`/login?next=${encodeURIComponent(url.pathname + url.search)}`);

/** Same-origin check for form POSTs: a present Origin must be ours ("null" is refused). */
function originOk(c: Context<AppEnv>): boolean {
  const origin = c.req.header('Origin');
  if (!origin) return true;
  return origin === new URL(c.env.PUBLIC_URL).origin || origin === new URL(c.req.url).origin;
}

const errorText = {
  zh: {
    params: '登录请求不完整或已损坏。请在终端重新运行 memgate-cli login。',
    session: '登录已失效。请刷新页面，或在终端重新运行 memgate-cli login。',
    csrf: '请求校验失败（可能来自其他网站）。请回到终端重新运行 memgate-cli login。',
    limit: `每个账号最多 ${LIMITS.activeTokensPerUser} 个有效的令牌和授权。请先在「访问令牌」页面撤销不再使用的，再重新运行 memgate-cli login。`,
    rate: '操作太频繁，请稍后再试。',
  },
  en: {
    params: 'This sign-in request is incomplete or damaged. Run memgate-cli login again in your terminal.',
    session: 'Your session expired. Reload the page or run memgate-cli login again.',
    csrf: 'The request could not be verified (it may have come from another site). Run memgate-cli login again.',
    limit: `An account can have at most ${LIMITS.activeTokensPerUser} active tokens and authorizations. Revoke unused ones on the Tokens page, then run memgate-cli login again.`,
    rate: 'Too many attempts. Try again in a few minutes.',
  },
} as const;

function errorPage(c: Context<AppEnv>, key: keyof (typeof errorText)['zh'], status = 400) {
  const { lang, langHref } = langOf(c);
  const nonce = randomBase62(22);
  return html(renderConsentError(lang, errorText[lang][key], nonce, langHref), nonce, status);
}

interface LoopbackParams {
  port: number;
  state: string;
  challenge: string;
  device: string;
  client: string;
}

function parseLoopback(get: (k: string) => string | null | undefined): LoopbackParams | null {
  const portS = get('port') ?? '';
  const port = /^\d{4,5}$/.test(portS) ? Number(portS) : NaN;
  const state = get('state') ?? '';
  const challenge = get('code_challenge') ?? '';
  const method = get('code_challenge_method');
  if (!(port >= 1024 && port <= 65535) || !STATE_RE.test(state) || !CHALLENGE_RE.test(challenge)) return null;
  if (method != null && method !== 'S256') return null;
  return { port, state, challenge, device: cleanDeviceName(get('device')), client: cleanCliClient(get('client')) };
}

async function activeTokenRoom(env: AppEnv['Bindings'], userId: string) {
  return (await new TokenRepo(env.DB, userId).countActive()) < LIMITS.activeTokensPerUser;
}

// ---------------------------------------------------------------------------
// Loopback: consent page

cliRoutes.get('/cli/authorize', async (c) => {
  const { lang, url, langHref } = langOf(c);
  const p = parseLoopback((k) => url.searchParams.get(k));
  if (!p) return errorPage(c, 'params');
  const session = await loadSession(c);
  if (!session) return loginRedirect(c, url);
  const nonce = randomBase62(22);
  return html(renderCliAuthorize({ lang, user: session.user, ...p, csrf: session.csrfToken, nonce, langHref }), nonce, 200, "'self' http://127.0.0.1:*");
});

cliRoutes.post('/cli/authorize', async (c) => {
  const form = await c.req.formData().catch(() => null);
  const get = (k: string) => {
    const v = form?.get(k);
    return typeof v === 'string' ? v : null;
  };
  const p = parseLoopback(get);
  if (!p) return errorPage(c, 'params');
  const session = await loadSession(c);
  if (!session) return errorPage(c, 'session', 401);
  const csrf = get('csrf') ?? '';
  if (!originOk(c) || !csrf || !timingSafeEqual(csrf, session.csrfToken)) return errorPage(c, 'csrf', 403);
  const back = new URL(`http://127.0.0.1:${p.port}/callback`);
  back.searchParams.set('state', p.state);
  if (get('decision') !== 'approve') {
    back.searchParams.set('error', 'access_denied');
    return new Response(null, { status: 302, headers: { Location: back.toString(), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
  }
  if (!(await rateLimitHit(c.env.DB, `cliok:${session.user.id}`, LIMITS.cliApprovalsPer10Min, 600_000)).ok) return errorPage(c, 'rate', 429);
  if (!(await activeTokenRoom(c.env, session.user.id))) return errorPage(c, 'limit');
  const code = await new CliAuthRepo(c.env.DB).createLoopbackCode({ userId: session.user.id, challenge: p.challenge, device: p.device, client: p.client });
  back.searchParams.set('code', code);
  return new Response(null, { status: 302, headers: { Location: back.toString(), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
});

/** Where the CLI sends the browser after it has (or has not) received its token. */
cliRoutes.get('/cli/done', async (c) => {
  const { lang, url, langHref } = langOf(c);
  const s = url.searchParams.get('status');
  const status: DoneStatus = s === 'ok' || s === 'denied' || s === 'device_ok' ? s : 'error';
  const nonce = randomBase62(22);
  const session = await loadSession(c);
  return html(renderCliDone({ lang, status, nonce, langHref, signedIn: Boolean(session) }), nonce);
});

// ---------------------------------------------------------------------------
// Device code: user side

cliRoutes.get('/device', async (c) => {
  const { lang, url, langHref } = langOf(c);
  const session = await loadSession(c);
  if (!session) return loginRedirect(c, url);
  const nonce = randomBase62(22);
  const raw = url.searchParams.get('code');
  if (!raw) return html(renderDeviceEntry({ lang, user: session.user, nonce, langHref }), nonce);
  if (!(await rateLimitHit(c.env.DB, `devlookup:${session.user.id}`, LIMITS.deviceLookupsPer10Min, 600_000)).ok) {
    return html(renderDeviceEntry({ lang, user: session.user, nonce, langHref, error: 'limit', value: raw.slice(0, 12) }), nonce, 429);
  }
  const userCode = normalizeUserCode(raw);
  const row = userCode ? await new CliAuthRepo(c.env.DB).findPendingByUserCode(userCode) : null;
  if (!userCode || !row) return html(renderDeviceEntry({ lang, user: session.user, nonce, langHref, error: 'bad', value: raw.slice(0, 12) }), nonce, 400);
  return html(renderDeviceConfirm({ lang, user: session.user, userCode, device: row.device_name, client: row.client_name, csrf: session.csrfToken, nonce, langHref }), nonce);
});

cliRoutes.post('/device', async (c) => {
  const { lang, langHref } = langOf(c);
  const form = await c.req.formData().catch(() => null);
  const get = (k: string) => {
    const v = form?.get(k);
    return typeof v === 'string' ? v : '';
  };
  const session = await loadSession(c);
  if (!session) return errorPage(c, 'session', 401);
  const csrf = get('csrf');
  if (!originOk(c) || !csrf || !timingSafeEqual(csrf, session.csrfToken)) return errorPage(c, 'csrf', 403);
  const nonce = randomBase62(22);
  const userCode = normalizeUserCode(get('code'));
  const approve = get('decision') === 'approve';
  if (approve) {
    if (!(await rateLimitHit(c.env.DB, `cliok:${session.user.id}`, LIMITS.cliApprovalsPer10Min, 600_000)).ok) return errorPage(c, 'rate', 429);
    if (!(await activeTokenRoom(c.env, session.user.id))) return errorPage(c, 'limit');
  }
  const ok = userCode ? await new CliAuthRepo(c.env.DB).decideDevice(userCode, session.user.id, approve) : false;
  if (!ok) return html(renderDeviceEntry({ lang, user: session.user, nonce, langHref, error: 'bad' }), nonce, 400);
  return html(renderCliDone({ lang, status: approve ? 'device_ok' : 'denied', nonce, langHref, signedIn: true }), nonce);
});

// ---------------------------------------------------------------------------
// CLI side (JSON)

const oauthError = (error: string, description: string, status = 400, extra: Record<string, string> = {}) =>
  Response.json({ error, error_description: description }, { status, headers: { 'Cache-Control': 'no-store', ...extra } });

async function readJson(c: Context<AppEnv>): Promise<Record<string, unknown> | null> {
  if (!(c.req.header('Content-Type') ?? '').toLowerCase().startsWith('application/json')) return null;
  const text = await c.req.text().catch(() => '');
  if (text.length > 4096) return null;
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function ipAllowed(c: Context<AppEnv>, kind: string, limit: number, windowMs: number) {
  return rateLimitHit(c.env.DB, `${kind}:${ipKey(c.req.header('CF-Connecting-IP'))}`, limit, windowMs);
}

/** Mints the token for a redeemed record and answers the CLI. */
async function issue(c: Context<AppEnv>, row: { user_id: string | null; device_name: string; client_name: string; kind: 'loopback' | 'device' }) {
  if (!row.user_id) return oauthError('invalid_grant', 'Not approved');
  const user = await new UserRepo(c.env.DB).get(row.user_id);
  if (!user) return oauthError('invalid_grant', 'Account no longer exists');
  try {
    const { token, row: tok } = await new TokenRepo(c.env.DB, user.id).create(cliTokenName(row.device_name), Date.now(), {
      kind: row.kind === 'loopback' ? 'cli_loopback' : 'cli_device',
      device: row.device_name,
      client: row.client_name,
    });
    return Response.json(
      {
        access_token: token,
        token_type: 'Bearer',
        token_id: tok.id,
        token_name: tok.name,
        server_url: c.env.PUBLIC_URL,
        mcp_url: `${c.env.PUBLIC_URL}/mcp`,
        account: { login: user.github_login, name: user.display_name },
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (e) {
    if (e instanceof RepoError && e.code === 'limit') return oauthError('token_limit', e.message);
    throw e;
  }
}

cliRoutes.post('/cli/device/code', async (c) => {
  const body = await readJson(c);
  if (!body) return oauthError('invalid_request', 'Send a JSON body');
  const rl = await ipAllowed(c, 'devcode', LIMITS.deviceCodesPerHourPerIp, 3600_000);
  if (!rl.ok) return oauthError('slow_down', 'Too many sign-in requests from this address; try again later', 429, { 'Retry-After': String(rl.retryAfter) });
  const { deviceCode, userCode, expiresAt } = await new CliAuthRepo(c.env.DB).createDeviceCode({ device: cleanDeviceName(body.device), client: cleanCliClient(body.client) });
  const verification = `${c.env.PUBLIC_URL}/device`;
  return Response.json(
    {
      device_code: deviceCode,
      user_code: userCode,
      verification_uri: verification,
      verification_uri_complete: `${verification}?code=${userCode}`,
      expires_in: Math.round((expiresAt - Date.now()) / 1000),
      interval: LIMITS.devicePollIntervalS,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
});

cliRoutes.post('/cli/token', async (c) => {
  const body = await readJson(c);
  if (!body) return oauthError('invalid_request', 'Send a JSON body');
  const rl = await ipAllowed(c, 'cliex', LIMITS.cliExchangesPerMinutePerIp, 60_000);
  if (!rl.ok) return oauthError('slow_down', 'Too many requests; slow down', 429, { 'Retry-After': String(rl.retryAfter) });
  const repo = new CliAuthRepo(c.env.DB);
  const now = Date.now();

  if (body.grant_type === 'authorization_code') {
    const code = typeof body.code === 'string' ? body.code : '';
    const verifier = typeof body.code_verifier === 'string' ? body.code_verifier : '';
    if (!VERIFIER_RE.test(verifier)) return oauthError('invalid_request', 'code_verifier is missing or malformed');
    // Taken (deleted) before any other check: a code can be tried once, right or wrong.
    const row = await repo.takeLoopbackCode(code);
    if (!row) return oauthError('invalid_grant', 'Unknown, used or expired code');
    if (row.expires_at <= now) return oauthError('invalid_grant', 'Code expired');
    if (!row.code_challenge || !timingSafeEqual(await pkceS256(verifier), row.code_challenge)) return oauthError('invalid_grant', 'PKCE verification failed');
    return issue(c, row);
  }

  if (body.grant_type === DEVICE_GRANT) {
    const row = await repo.getDevice(typeof body.device_code === 'string' ? body.device_code : '');
    if (!row) return oauthError('expired_token', 'Unknown or used device code');
    if (row.expires_at <= now) {
      await repo.delete(row.id);
      return oauthError('expired_token', 'The device code expired');
    }
    if (row.status === 'denied') {
      await repo.delete(row.id);
      return oauthError('access_denied', 'The user cancelled the sign-in');
    }
    if (row.status === 'pending') {
      const tooSoon = row.last_poll_at !== null && now - row.last_poll_at < (LIMITS.devicePollIntervalS - 1) * 1000;
      await repo.touchPoll(row.id, now);
      return tooSoon ? oauthError('slow_down', `Poll at most every ${LIMITS.devicePollIntervalS} s`) : oauthError('authorization_pending', 'Waiting for the user to approve');
    }
    const taken = await repo.takeApprovedDevice(row.id);
    if (!taken) return oauthError('expired_token', 'Unknown or used device code');
    return issue(c, taken);
  }

  return oauthError('unsupported_grant_type', 'Use authorization_code or the device_code grant');
});

/** Bearer mg_sk_ → its active row, or a 401 response. */
async function bearer(c: Context<AppEnv>) {
  const m = /^Bearer\s+(\S+)$/i.exec(c.req.header('Authorization') ?? '');
  const token = m?.[1] ?? '';
  const row = TOKEN_RE.test(token) ? await resolveBearerToken(c.env.DB, token) : null;
  if (!row) return { error: oauthError('invalid_token', 'The token is unknown or revoked', 401, { 'WWW-Authenticate': 'Bearer error="invalid_token"' }) };
  const rl = await minuteLimit(c.env, 'token_read', row.id);
  if (!rl.ok) return { error: oauthError('rate_limited', 'Too many requests', 429, { 'Retry-After': String(rl.retryAfter) }) };
  return { row };
}

cliRoutes.get('/cli/whoami', async (c) => {
  const r = await bearer(c);
  if (r.error) return r.error;
  const user = await new UserRepo(c.env.DB).get(r.row.user_id);
  if (!user) return oauthError('invalid_token', 'Account no longer exists', 401);
  const stats = await new MemoryRepo(c.env.DB, user.id).stats();
  return Response.json(
    {
      account: { login: user.github_login, name: user.display_name },
      token: { id: r.row.id, name: r.row.name, prefix: r.row.token_prefix, createdAt: r.row.created_at, lastUsedAt: r.row.last_used_at },
      server_url: c.env.PUBLIC_URL,
      mcp_url: `${c.env.PUBLIC_URL}/mcp`,
      stats,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
});

cliRoutes.post('/cli/revoke', async (c) => {
  const r = await bearer(c);
  if (r.error) return r.error;
  await new TokenRepo(c.env.DB, r.row.user_id).revoke(r.row.id, Date.now(), { client: 'memgate-cli' });
  return Response.json({ ok: true, token_id: r.row.id }, { headers: { 'Cache-Control': 'no-store' } });
});
