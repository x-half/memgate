import { env, exports } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { cleanDeviceName, normalizeUserCode, pkceS256 } from '../src/cli/store';
import { cleanupExpired } from '../src/repo';

const BASE = 'http://localhost:8787';
const DB = (env as unknown as { DB: D1Database }).DB;
const fetchW = (path: string, init?: RequestInit) => (exports as unknown as { default: Fetcher }).default.fetch(`${BASE}${path}`, init);

interface Login {
  cookie: string;
  csrf: string;
}
async function login(name: string): Promise<Login> {
  const r = await fetchW(`/auth/dev?login=${name}`, { redirect: 'manual' });
  const cookie = r.headers.get('Set-Cookie')!.split(';')[0]!;
  const me = (await (await fetchW('/api/me', { headers: { Cookie: cookie } })).json()) as { csrfToken: string };
  return { cookie, csrf: me.csrfToken };
}

const VERIFIER = 'v'.repeat(20) + 'erifier-0123456789_abcdefghijkl';
let CHALLENGE: string;
const STATE = 'state_0123456789abcdef';

function authorizeQuery(over: Record<string, string> = {}) {
  const q = new URLSearchParams({ port: '53124', state: STATE, code_challenge: CHALLENGE, code_challenge_method: 'S256', device: 'half-mbp.local', client: 'memgate-cli 0.2.0', ...over });
  return q.toString();
}

async function approve(l: Login, over: Record<string, string> = {}, headers: Record<string, string> = {}) {
  const form = new URLSearchParams({ csrf: l.csrf, port: '53124', state: STATE, code_challenge: CHALLENGE, device: 'half-mbp.local', client: 'memgate-cli 0.2.0', decision: 'approve', ...over });
  return fetchW('/cli/authorize', {
    method: 'POST',
    redirect: 'manual',
    headers: { Cookie: l.cookie, 'Content-Type': 'application/x-www-form-urlencoded', Origin: BASE, ...headers },
    body: form.toString(),
  });
}

const tokenReq = (body: unknown, ip = '203.0.113.7') =>
  fetchW('/cli/token', { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip }, body: JSON.stringify(body) });

function codeFrom(r: Response) {
  const loc = new URL(r.headers.get('Location')!);
  return { loc, code: loc.searchParams.get('code'), state: loc.searchParams.get('state') };
}

async function mcpWorks(token: string) {
  const r = await fetchW('/mcp', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'memory_brief', arguments: {} } }),
  });
  return r.status;
}

let carol: Login;
beforeAll(async () => {
  CHALLENGE = await pkceS256(VERIFIER);
  carol = await login('carol-cli');
});

describe('CLI loopback sign-in', () => {
  it('sends a signed-out browser to the login page and back', async () => {
    const r = await fetchW(`/cli/authorize?${authorizeQuery()}`, { redirect: 'manual' });
    expect(r.status).toBe(302);
    const loc = r.headers.get('Location')!;
    expect(loc.startsWith('/login?next=')).toBe(true);
    expect(decodeURIComponent(loc.slice('/login?next='.length))).toBe(`/cli/authorize?${authorizeQuery()}`);
  });

  it('renders the consent page with the escaped device name, CSRF field and a loopback-only form-action', async () => {
    const r = await fetchW(`/cli/authorize?${authorizeQuery({ device: '<img src=x onerror=alert(1)>mbp' })}`, { headers: { Cookie: carol.cookie } });
    expect(r.status).toBe(200);
    const body = await r.text();
    expect(body).not.toContain('<img src=x');
    expect(body).toContain('img src=x onerror=alert(1)mbp'.replace('<', '').replace('>', ''));
    expect(body).toContain(`name="csrf" value="${carol.csrf}"`);
    expect(body).toContain('127.0.0.1:53124');
    const csp = r.headers.get('Content-Security-Policy')!;
    expect(csp).toContain("form-action 'self' http://127.0.0.1:*");
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it('rejects malformed requests (port, challenge, method, state)', async () => {
    const cases: Record<string, string>[] = [{ port: '80' }, { port: 'abc' }, { code_challenge: 'short' }, { code_challenge_method: 'plain' }, { state: 'x' }];
    for (const over of cases) {
      const r = await fetchW(`/cli/authorize?${authorizeQuery(over)}`, { headers: { Cookie: carol.cookie } });
      expect(r.status, JSON.stringify(over)).toBe(400);
    }
  });

  it('refuses POSTs without a session, without/with a wrong CSRF token, or from another origin', async () => {
    const noSession = await approve({ cookie: 'mg_session=nope', csrf: carol.csrf });
    expect(noSession.status).toBe(401);
    expect((await approve({ ...carol, csrf: '' })).status).toBe(403);
    expect((await approve({ ...carol, csrf: 'x'.repeat(32) })).status).toBe(403);
    expect((await approve(carol, {}, { Origin: 'https://evil.example' })).status).toBe(403);
    expect((await approve(carol, {}, { Origin: 'null' })).status).toBe(403);
  });

  it('deny redirects to the loopback with error=access_denied and no code', async () => {
    const r = await approve(carol, { decision: 'deny' });
    expect(r.status).toBe(302);
    const { loc, code, state } = codeFrom(r);
    expect(loc.origin).toBe('http://127.0.0.1:53124');
    expect(loc.searchParams.get('error')).toBe('access_denied');
    expect(code).toBeNull();
    expect(state).toBe(STATE);
  });

  it('approve → one-time code → exchange with the verifier → working mg_sk_ token, audited as cli_login', async () => {
    const r = await approve(carol);
    expect(r.status).toBe(302);
    const { loc, code, state } = codeFrom(r);
    expect(loc.origin + loc.pathname).toBe('http://127.0.0.1:53124/callback');
    expect(state).toBe(STATE);
    expect(code).toMatch(/^[0-9A-Za-z]{43}$/);
    // stored hashed only
    const raw = await DB.prepare(`SELECT COUNT(*) AS n FROM cli_auth WHERE secret_hash = ?`).bind(code).first<{ n: number }>();
    expect(raw!.n).toBe(0);

    const x = await tokenReq({ grant_type: 'authorization_code', code, code_verifier: VERIFIER });
    expect(x.status).toBe(200);
    const j = (await x.json()) as { access_token: string; token_name: string; mcp_url: string; account: { login: string } };
    expect(j.access_token).toMatch(/^mg_sk_[0-9A-Za-z]{43}$/);
    expect(j.token_name).toBe('CLI · half-mbp.local');
    expect(j.mcp_url).toBe(`${BASE}/mcp`);
    expect(j.account.login).toBe('carol-cli');
    expect(await mcpWorks(j.access_token)).toBe(200);

    const audit = (await (await fetchW('/api/audit', { headers: { Cookie: carol.cookie } })).json()) as { events: { action: string; clientName: string; detail: Record<string, unknown> }[] };
    const ev = audit.events.find((e) => e.action === 'cli_login');
    expect(ev?.clientName).toBe('memgate-cli 0.2.0');
    expect(ev?.detail).toMatchObject({ via: 'cli_loopback', device: 'half-mbp.local', name: 'CLI · half-mbp.local' });

    // reuse is refused
    const again = await tokenReq({ grant_type: 'authorization_code', code, code_verifier: VERIFIER });
    expect(again.status).toBe(400);
    expect(((await again.json()) as { error: string }).error).toBe('invalid_grant');
  });

  it('a wrong PKCE verifier burns the code (the right verifier afterwards fails too)', async () => {
    const { code } = codeFrom(await approve(carol));
    const bad = await tokenReq({ grant_type: 'authorization_code', code, code_verifier: 'w'.repeat(43) });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toBe('invalid_grant');
    const good = await tokenReq({ grant_type: 'authorization_code', code, code_verifier: VERIFIER });
    expect(((await good.json()) as { error: string }).error).toBe('invalid_grant');
  });

  it('an expired code is refused', async () => {
    const { code } = codeFrom(await approve(carol));
    await DB.prepare(`UPDATE cli_auth SET expires_at = ? WHERE kind = 'loopback'`).bind(Date.now() - 1).run();
    const r = await tokenReq({ grant_type: 'authorization_code', code, code_verifier: VERIFIER });
    expect(((await r.json()) as { error: string }).error).toBe('invalid_grant');
  });

  it('validates the token request body', async () => {
    expect((await fetchW('/cli/token', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' })).status).toBe(400);
    expect(((await (await tokenReq({ grant_type: 'password' })).json()) as { error: string }).error).toBe('unsupported_grant_type');
    expect(((await (await tokenReq({ grant_type: 'authorization_code', code: 'x', code_verifier: 'short' })).json()) as { error: string }).error).toBe('invalid_request');
  });
});

describe('CLI device sign-in', () => {
  const start = async (device = 'build-box') => {
    const r = await fetchW('/cli/device/code', { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.4' }, body: JSON.stringify({ device, client: 'memgate-cli 0.2.0' }) });
    expect(r.status).toBe(200);
    return (await r.json()) as { device_code: string; user_code: string; verification_uri: string; verification_uri_complete: string; interval: number; expires_in: number };
  };
  const poll = async (device_code: string) => {
    const r = await tokenReq({ grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code }, '198.51.100.9');
    return { status: r.status, body: (await r.json()) as { error?: string; access_token?: string } };
  };
  const decide = (l: Login, code: string, decision: string, headers: Record<string, string> = {}) =>
    fetchW('/device', {
      method: 'POST',
      headers: { Cookie: l.cookie, 'Content-Type': 'application/x-www-form-urlencoded', Origin: BASE, ...headers },
      body: new URLSearchParams({ csrf: l.csrf, code, decision }).toString(),
    });

  it('issues a short user code and the /device URL', async () => {
    const d = await start();
    expect(d.user_code).toMatch(/^[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4}$/);
    expect(d.verification_uri).toBe(`${BASE}/device`);
    expect(d.verification_uri_complete).toBe(`${BASE}/device?code=${d.user_code}`);
    expect(d.interval).toBe(5);
    expect(d.expires_in).toBeGreaterThan(590);
  });

  it('pending → slow_down when polled too fast → approve → token once', async () => {
    const d = await start();
    expect((await poll(d.device_code)).body.error).toBe('authorization_pending');
    expect((await poll(d.device_code)).body.error).toBe('slow_down');
    // signed out → login redirect
    const out = await fetchW(`/device?code=${d.user_code}`, { redirect: 'manual' });
    expect(out.status).toBe(302);
    // the confirm page shows the code and device
    const page = await fetchW(`/device?code=${d.user_code.toLowerCase().replace('-', '')}`, { headers: { Cookie: carol.cookie } });
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain(d.user_code);
    expect(html).toContain('build-box');
    // CSRF is required
    expect((await decide({ ...carol, csrf: 'bad' }, d.user_code, 'approve')).status).toBe(403);
    expect((await decide(carol, d.user_code, 'approve', { Origin: 'https://evil.example' })).status).toBe(403);
    const ok = await decide(carol, d.user_code, 'approve');
    expect(ok.status).toBe(200);
    await DB.prepare(`UPDATE cli_auth SET last_poll_at = NULL WHERE kind = 'device'`).run();
    const got = await poll(d.device_code);
    expect(got.status).toBe(200);
    expect(got.body.access_token).toMatch(/^mg_sk_/);
    expect(await mcpWorks(got.body.access_token!)).toBe(200);
    expect((await poll(d.device_code)).body.error).toBe('expired_token');
    // approving the same code again is impossible
    expect((await decide(carol, d.user_code, 'approve')).status).toBe(400);
  });

  it('deny → access_denied, then the code is gone', async () => {
    const d = await start();
    expect((await decide(carol, d.user_code, 'deny')).status).toBe(200);
    expect((await poll(d.device_code)).body.error).toBe('access_denied');
    expect((await poll(d.device_code)).body.error).toBe('expired_token');
  });

  it('expired device codes are refused and cleaned up', async () => {
    const d = await start();
    await DB.prepare(`UPDATE cli_auth SET expires_at = ? WHERE kind = 'device'`).bind(Date.now() - 1).run();
    const page = await fetchW(`/device?code=${d.user_code}`, { headers: { Cookie: carol.cookie } });
    expect(page.status).toBe(400);
    expect((await poll(d.device_code)).body.error).toBe('expired_token');
    await start();
    await DB.prepare(`UPDATE cli_auth SET expires_at = ? WHERE kind = 'device'`).bind(Date.now() - 1).run();
    await cleanupExpired(DB);
    expect((await DB.prepare(`SELECT COUNT(*) AS n FROM cli_auth`).first<{ n: number }>())!.n).toBe(0);
  });

  it('typed code lookups are rate limited per user', async () => {
    const dave = await login('dave-cli');
    let last = 0;
    for (let i = 0; i < 21; i++) last = (await fetchW('/device?code=BCDF-GHJK', { headers: { Cookie: dave.cookie } })).status;
    expect(last).toBe(429);
  });

  it('normalizes user codes and device names', () => {
    expect(normalizeUserCode('bcdf ghjk')).toBe('BCDF-GHJK');
    expect(normalizeUserCode('BCDFGHJK')).toBe('BCDF-GHJK');
    expect(normalizeUserCode('ABCD-EFGH')).toBeNull(); // vowels are never issued
    expect(normalizeUserCode('BCDF-GHJ')).toBeNull();
    expect(cleanDeviceName('a\u0000b<c>"d')).toBe('abcd');
    expect(cleanDeviceName('')).toBe('unknown device');
  });
});

describe('CLI whoami / logout', () => {
  it('whoami describes the token; revoke (logout) cuts access and is audited', async () => {
    const { code } = codeFrom(await approve(carol, { device: 'logout-box' }));
    const { access_token } = (await (await tokenReq({ grant_type: 'authorization_code', code, code_verifier: VERIFIER })).json()) as { access_token: string };
    const who = await fetchW('/cli/whoami', { headers: { Authorization: `Bearer ${access_token}` } });
    expect(who.status).toBe(200);
    const w = (await who.json()) as { account: { login: string }; token: { name: string } };
    expect(w.account.login).toBe('carol-cli');
    expect(w.token.name).toBe('CLI · logout-box');
    const rev = await fetchW('/cli/revoke', { method: 'POST', headers: { Authorization: `Bearer ${access_token}` } });
    expect(rev.status).toBe(200);
    expect(await mcpWorks(access_token)).toBe(401);
    expect((await fetchW('/cli/whoami', { headers: { Authorization: `Bearer ${access_token}` } })).status).toBe(401);
    const audit = (await (await fetchW('/api/audit', { headers: { Cookie: carol.cookie } })).json()) as { events: { action: string }[] };
    expect(audit.events.some((e) => e.action === 'cli_logout')).toBe(true);
  });

  it('unauthenticated whoami/revoke answer 401', async () => {
    expect((await fetchW('/cli/whoami')).status).toBe(401);
    expect((await fetchW('/cli/revoke', { method: 'POST', headers: { Authorization: 'Bearer mg_sk_' + 'Z'.repeat(43) } })).status).toBe(401);
  });

  it('done page renders each status', async () => {
    for (const s of ['ok', 'device_ok', 'denied', 'bogus']) {
      const r = await fetchW(`/cli/done?status=${s}&ui_lang=en`);
      expect(r.status).toBe(200);
      expect(await r.text()).toContain(s === 'bogus' ? 'did not complete' : s === 'denied' ? 'cancelled' : 'signed in');
    }
  });

  it('account deletion removes pending CLI approvals', async () => {
    const erin = await login('erin-cli');
    await approve(erin);
    const del = await fetchW('/api/account', {
      method: 'DELETE',
      headers: { Cookie: erin.cookie, 'X-CSRF-Token': erin.csrf, 'Content-Type': 'application/json', Origin: BASE },
      body: JSON.stringify({ confirm: 'erin-cli' }),
    });
    expect(del.status).toBe(200);
    const n = await DB.prepare(`SELECT COUNT(*) AS n FROM cli_auth WHERE user_id NOT IN (SELECT id FROM users)`).first<{ n: number }>();
    expect(n!.n).toBe(0);
  });
});
