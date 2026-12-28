#!/usr/bin/env node
/**
 * End-to-end test against a running MemGate (local wrangler dev or a deployment).
 *
 *   node scripts/e2e.mjs [baseUrl]
 *
 * Auth: with DEV_LOGIN on localhost the script signs in by itself. Against a deployment pass
 * MG_TOKEN (an mg_sk_ token) and, for the OAuth part, MG_COOKIE ("<cookie-name>=<value>" of a
 * console session).
 *
 * MG_E2E_RECONCILE=1 adds a slow step (up to 12 min) checking that a replayed grant's console row
 * is reconciled to revoked.
 *
 * Covers: official MCP SDK client over Streamable HTTP; the memgate-cli stdio bridge; the
 * OAuth 2.1 flow (DCR → authorize with PKCE → consent → token → /mcp → refresh → revoke);
 * memgate-cli login (loopback + device), whoami, stored-credential bridge, logout, setup;
 * the MCP SDK's own OAuth client (auth()) end to end.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = (process.argv[2] ?? 'http://localhost:8787').replace(/\/$/, '');
const MCP = `${BASE}/mcp`;
const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(here, '..', 'packages', 'cli', 'dist', 'index.js');
const RUN = crypto.randomBytes(3).toString('hex');

let passed = 0;
const results = [];
async function step(name, fn) {
  const t = Date.now();
  try {
    await fn();
    passed++;
    results.push({ name, ok: true, ms: Date.now() - t });
    console.log(`  ✓ ${name}`);
  } catch (e) {
    results.push({ name, ok: false, error: String(e?.message ?? e) });
    console.log(`  ✗ ${name}\n      ${String(e?.stack ?? e).split('\n').slice(0, 4).join('\n      ')}`);
  }
}
const text = (r) => r.content.map((c) => c.text ?? '').join('\n');

// ---------------------------------------------------------------------------
// Console session (dev login locally, or MG_COOKIE)

let cookie = process.env.MG_COOKIE ?? null;
let csrf = null;
async function consoleSession() {
  if (!cookie) {
    const r = await fetch(`${BASE}/auth/dev?login=e2e-${RUN}`, { redirect: 'manual' });
    if (r.status !== 302) return null;
    cookie = r.headers.getSetCookie()[0].split(';')[0];
  }
  const me = await (await fetch(`${BASE}/api/me`, { headers: { cookie } })).json();
  csrf = me.csrfToken;
  return me;
}
const consoleApi = (p, init = {}) =>
  fetch(`${BASE}/api${p}`, { ...init, headers: { cookie, 'x-csrf-token': csrf, 'content-type': 'application/json', ...(init.headers ?? {}) } });

console.log(`MemGate e2e against ${BASE} (run ${RUN})`);
const me = await consoleSession();
let token = process.env.MG_TOKEN;
if (!token) {
  assert.ok(me, 'need DEV_LOGIN locally or MG_TOKEN');
  const r = await consoleApi('/tokens', { method: 'POST', body: JSON.stringify({ name: `e2e ${RUN}` }) });
  token = (await r.json()).token;
}

// ---------------------------------------------------------------------------
console.log('\n[1] Official MCP SDK client · Streamable HTTP · Bearer mg_sk_');
const sdk = new Client({ name: 'memgate-e2e', version: '1.0.0' });
let createdId;
const topic = `e2e-${RUN}`;
await step('initialize (protocol negotiation) + tools/list', async () => {
  await sdk.connect(new StreamableHTTPClientTransport(new URL(MCP), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  assert.equal(sdk.getServerVersion()?.name, 'memgate');
  assert.ok(sdk.getInstructions()?.includes('memory_brief'));
  const { tools } = await sdk.listTools();
  assert.deepEqual(tools.map((t) => t.name), ['memory_brief', 'memory_search', 'memory_read_topic', 'memory_upsert', 'memory_archive']);
});
await step('initialize instructions carry the usage rules', async () => {
  const ins = sdk.getInstructions() ?? '';
  for (const k of ['memory_search', 'memory_upsert', 'memory_archive', 'agent:', '/agent.md']) assert.ok(ins.includes(k), `instructions lack ${k}`);
});
await step('SDK client with clientInfo: memory_upsert accepted (Chinese content)', async () => {
  const r = await sdk.callTool({ name: 'memory_upsert', arguments: { topic, title: '咖啡偏好', content: '用户早上喝手冲咖啡，下午只喝燕麦拿铁，不加糖。', tags: ['咖啡'] } });
  assert.ok(!r.isError, text(r));
  createdId = r.structuredContent.id;
  assert.match(createdId, /^mem_/);
});
await step('memory_search Chinese 2-char (LIKE path)', async () => {
  const r = await sdk.callTool({ name: 'memory_search', arguments: { query: '咖啡', topic } });
  assert.ok(text(r).includes('咖啡偏好'), text(r));
});
await step('memory_search Chinese ≥3-char (FTS trigram path)', async () => {
  const r = await sdk.callTool({ name: 'memory_search', arguments: { query: '燕麦拿铁', topic } });
  assert.ok(text(r).includes('咖啡偏好'), text(r));
});
await step('memory_search natural-language Chinese question', async () => {
  const r = await sdk.callTool({ name: 'memory_search', arguments: { query: '用户下午喝什么', topic } });
  assert.ok(text(r).includes('咖啡偏好'), text(r));
});
await step('memory_read_topic records the client name from initialize', async () => {
  const r = await sdk.callTool({ name: 'memory_read_topic', arguments: { topic } });
  assert.ok(text(r).includes('via memgate-e2e'), text(r));
});
await step('memory_brief stays compact (≤ 520 chars)', async () => {
  const r = await sdk.callTool({ name: 'memory_brief', arguments: {} });
  assert.ok(text(r).length <= 520, `brief is ${text(r).length} chars`);
});
await step('secret is rejected with a redaction hint', async () => {
  const r = await sdk.callTool({ name: 'memory_upsert', arguments: { topic, title: 'key', content: 'OPENAI key sk-proj-abcdefghijklmnopqrstuvwxyz123456' } });
  assert.equal(r.isError, true);
  assert.match(text(r), /redact/i);
});
await step('invalid input returns isError with a field message', async () => {
  const r = await sdk.callTool({ name: 'memory_upsert', arguments: { topic: 'Bad Topic', title: 'x', content: 'y' } });
  assert.equal(r.isError, true);
  assert.match(text(r), /topic/);
});
await step('memory_archive hides it from search', async () => {
  const r = await sdk.callTool({ name: 'memory_archive', arguments: { id: createdId, reason: 'e2e cleanup' } });
  assert.ok(!r.isError, text(r));
  const s = await sdk.callTool({ name: 'memory_search', arguments: { query: '燕麦拿铁', topic } });
  assert.match(text(s), /No memories/);
});
await sdk.close();

// ---------------------------------------------------------------------------
console.log('\n[1b] Identity: one shared token, every write attributed to an AI');
const raw = async (name, args, id = 1) => {
  const r = await fetch(MCP, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }),
  });
  assert.equal(r.status, 200);
  return (await r.json()).result;
};
await step('write without any identity (no session, no clientInfo, no agent) is refused with a fix-it message', async () => {
  const r = await raw('memory_upsert', { topic, title: '无身份', content: '这条不应该被保存。' });
  assert.equal(r.isError, true);
  assert.match(text(r), /agent: "<你的产品名/);
  assert.match(text(r), /Retry this call with the argument agent/);
  const s = await raw('memory_search', { query: '无身份', topic });
  assert.ok(!s.isError, 'reads work without identity');
  assert.match(text(s), /No memories/);
});
await step('write with the agent argument is accepted and recorded as its source', async () => {
  const r = await raw('memory_upsert', { topic, title: 'agent 参数', content: '通过 agent 参数标明来源的记忆。', agent: 'E2E Pickle' });
  assert.ok(!r.isError, text(r));
  const t = await raw('memory_read_topic', { topic });
  assert.ok(text(t).includes('via E2E Pickle'), text(t));
  const a = await raw('memory_archive', { id: r.structuredContent.id, reason: 'e2e cleanup', agent: 'E2E Pickle' });
  assert.ok(!a.isError, text(a));
});
await step('/agent.md serves the public setup guide (no token)', async () => {
  const r = await fetch(`${BASE}/agent.md`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type') ?? '', /text\/markdown/);
  const md = await r.text();
  assert.ok(md.includes(`${BASE}/mcp`) || md.includes('/mcp'), 'guide names the MCP URL');
  assert.ok(md.includes('memory_upsert') && md.includes('agent:'));
  assert.ok(!/mg_sk_[0-9A-Za-z]{43}/.test(md));
});
if (me?.user) {
  await step('console lists the AIs that used the shared token', async () => {
    const r = await (await consoleApi('/tokens')).json();
    const all = r.tokens.flatMap((t) => (t.clients ?? []).map((c) => c.name));
    assert.ok(all.includes('memgate-e2e') && all.includes('E2E Pickle'), JSON.stringify(all));
  });
}

// ---------------------------------------------------------------------------
console.log('\n[2] memgate-cli stdio bridge (spawned) via the SDK stdio client');
const viaCli = new Client({ name: 'e2e-stdio-client', version: '9.9.9' });
await step('spawn memgate-cli, list tools through the bridge', async () => {
  await viaCli.connect(new StdioClientTransport({ command: process.execPath, args: [CLI], env: { ...process.env, MEMGATE_TOKEN: token, MEMGATE_URL: BASE }, stderr: 'pipe' }));
  const { tools } = await viaCli.listTools();
  assert.equal(tools.length, 5);
});
await step('upsert + search through the bridge, forwarding the local clientInfo', async () => {
  const u = await viaCli.callTool({ name: 'memory_upsert', arguments: { topic, title: 'CLI 测试', content: '通过 stdio 桥接写入的记忆：使用 pnpm。' } });
  assert.ok(!u.isError, text(u));
  const r = await viaCli.callTool({ name: 'memory_read_topic', arguments: { topic } });
  assert.ok(text(r).includes('via e2e-stdio-client'), text(r));
  const s = await viaCli.callTool({ name: 'memory_search', arguments: { query: 'stdio 桥接' } });
  assert.ok(text(s).includes('CLI 测试'), text(s));
  await viaCli.callTool({ name: 'memory_archive', arguments: { id: u.structuredContent.id } });
});
await viaCli.close().catch(() => {});

// ---------------------------------------------------------------------------
console.log('\n[3] OAuth 2.1: discovery → DCR → authorize (PKCE) → consent → token → /mcp → refresh → revoke');
if (!cookie) {
  console.log('  (skipped: no console session; set MG_COOKIE)');
} else {
  const redirect = 'https://claude.ai/api/mcp/auth_callback';
  let client, tokens, verifier;
  await step('401 challenge → protected resource metadata → AS metadata', async () => {
    const r = await fetch(MCP, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(r.status, 401);
    const m = /resource_metadata="([^"]+)"/.exec(r.headers.get('www-authenticate'));
    const prm = await (await fetch(m[1])).json();
    assert.equal(prm.resource, MCP);
    const as = await (await fetch(`${prm.authorization_servers[0]}/.well-known/oauth-authorization-server`)).json();
    assert.ok(as.registration_endpoint && as.code_challenge_methods_supported.includes('S256'));
  });
  await step('dynamic client registration', async () => {
    const r = await fetch(`${BASE}/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: `E2E Claude ${RUN}`, redirect_uris: [redirect], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }),
    });
    assert.equal(r.status, 201);
    client = await r.json();
  });
  async function authorizeCode(pkceVerifier) {
    const challenge = crypto.createHash('sha256').update(pkceVerifier).digest('base64url');
    const q = new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: redirect, scope: 'memory', state: `st-${RUN}`, code_challenge: challenge, code_challenge_method: 'S256', resource: MCP });
    // Signed out → redirected to /login with next.
    const anon = await fetch(`${BASE}/authorize?${q}`, { redirect: 'manual' });
    assert.equal(anon.status, 302);
    assert.match(anon.headers.get('location'), /^\/login\?next=/);
    // Signed in → consent page.
    const page = await fetch(`${BASE}/authorize?${q}`, { headers: { cookie }, redirect: 'manual' });
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.ok(html.includes(`E2E Claude ${RUN}`) && html.includes('claude.ai'));
    assert.ok(page.headers.get('content-security-policy')?.includes("frame-ancestors 'none'"));
    const handle = /name="handle" value="([^"]+)"/.exec(html)[1];
    const consentCookies = page.headers.getSetCookie().map((c) => c.split(';')[0]);
    // The handle is bound to the browser that opened the page: without its cookie it is refused.
    const forged = await fetch(`${BASE}/authorize`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ handle, decision: 'approve' }),
      redirect: 'manual',
    });
    assert.equal(forged.status, 400, 'consent handle must be browser-bound');
    const post = await fetch(`${BASE}/authorize`, {
      method: 'POST',
      headers: { cookie: [cookie, ...consentCookies].join('; '), 'content-type': 'application/x-www-form-urlencoded', origin: BASE },
      body: new URLSearchParams({ handle, decision: 'approve' }),
      redirect: 'manual',
    });
    assert.equal(post.status, 302, await post.text());
    const loc = new URL(post.headers.get('location'));
    assert.equal(loc.origin + loc.pathname, redirect);
    assert.equal(loc.searchParams.get('state'), `st-${RUN}`);
    return loc.searchParams.get('code');
  }
  const exchange = (code, codeVerifier) =>
    fetch(`${BASE}/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirect, client_id: client.client_id, code_verifier: codeVerifier, resource: MCP }),
    });
  await step('wrong PKCE verifier is refused (separate authorization; re-authorizing replaces the client’s earlier grant)', async () => {
    const v = crypto.randomBytes(32).toString('base64url');
    const code = await authorizeCode(v);
    const tr = await exchange(code, crypto.randomBytes(32).toString('base64url'));
    assert.equal(tr.status, 400);
  });
  await step('authorize: login redirect → consent page → approve → code → token', async () => {
    verifier = crypto.randomBytes(32).toString('base64url');
    const code = await authorizeCode(verifier);
    const tr = await exchange(code, verifier);
    assert.equal(tr.status, 200, await tr.clone().text());
    tokens = await tr.json();
    assert.ok(tokens.access_token && tokens.refresh_token);
  });
  let oauthSdk;
  await step('SDK client calls /mcp with the OAuth access token', async () => {
    oauthSdk = new Client({ name: 'Claude', version: 'web' });
    await oauthSdk.connect(new StreamableHTTPClientTransport(new URL(MCP), { requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } } }));
    const r = await oauthSdk.callTool({ name: 'memory_upsert', arguments: { topic, title: 'OAuth 写入', content: '经由 OAuth 授权写入。' } });
    assert.ok(!r.isError, text(r));
    await oauthSdk.callTool({ name: 'memory_archive', arguments: { id: r.structuredContent.id } });
  });
  await step('refresh token rotation works', async () => {
    const tr = await fetch(`${BASE}/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: client.client_id }),
    });
    assert.equal(tr.status, 200);
    const t2 = await tr.json();
    assert.ok(t2.access_token && t2.access_token !== tokens.access_token);
    tokens = t2;
  });
  await step('grant appears in /api/tokens as kind=oauth and revoking it cuts access', async () => {
    const list = await (await consoleApi('/tokens')).json();
    const row = list.tokens.find((t) => t.kind === 'oauth' && t.name === `E2E Claude ${RUN}`);
    assert.ok(row, 'oauth row missing');
    const rv = await consoleApi(`/tokens/${row.id}`, { method: 'DELETE' });
    assert.equal(rv.status, 200);
    const r = await fetch(MCP, {
      method: 'POST',
      headers: { authorization: `Bearer ${tokens.access_token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    });
    assert.equal(r.status, 401);
    const rr = await fetch(`${BASE}/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: client.client_id }),
    });
    assert.equal(rr.status, 400);
  });
  await step('replaying an authorization code is refused and revokes that grant', async () => {
    const v = crypto.randomBytes(32).toString('base64url');
    const code = await authorizeCode(v);
    const first = await exchange(code, v);
    assert.equal(first.status, 200);
    const t = await first.json();
    const replay = await exchange(code, v);
    assert.equal(replay.status, 400);
    const r = await fetch(MCP, {
      method: 'POST',
      headers: { authorization: `Bearer ${t.access_token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    });
    assert.equal(r.status, 401);
  });
  if (process.env.MG_E2E_RECONCILE === '1') {
    await step('the replayed grant’s console row is reconciled to revoked after the grace window', async () => {
      // Opt-in (slow): the row is reconciled once no grant names it. The grace window is 120 s, and an
      // unexchanged authorization (the wrong-PKCE step) keeps the row live until its code expires (10 min).
      const deadline = Date.now() + 12 * 60_000;
      let row;
      while (Date.now() < deadline) {
        const list = await (await consoleApi('/tokens')).json();
        row = list.tokens.find((t) => t.kind === 'oauth' && t.name === `E2E Claude ${RUN}`);
        if (row?.revokedAt) break;
        await new Promise((res) => setTimeout(res, 10_000));
      }
      assert.ok(row?.revokedAt, 'stale oauth row was not reconciled');
      const audit = await (await consoleApi('/audit?limit=20')).json();
      assert.ok(audit.events.some((e) => e.action === 'oauth_ended' && e.clientName === `E2E Claude ${RUN}`));
    });
  }
  await oauthSdk?.close().catch(() => {});
}

// ---------------------------------------------------------------------------
console.log('\n[4] memgate-cli login / whoami / bridge with stored credentials / logout');
if (!cookie) {
  console.log('  (skipped: no console session; set MG_COOKIE)');
} else {
  const { spawn } = await import('node:child_process');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-e2e-cfg-'));
  const credFile = path.join(cfgDir, 'credentials.json');
  const cliEnv = { ...process.env, MEMGATE_CONFIG_DIR: cfgDir, MEMGATE_LANG: 'en', MEMGATE_TOKEN: '', MEMGATE_URL: '' };
  delete cliEnv.MEMGATE_TOKEN;
  delete cliEnv.MEMGATE_URL;
  delete cliEnv.SSH_CONNECTION;
  delete cliEnv.SSH_CLIENT;
  delete cliEnv.SSH_TTY;
  delete cliEnv.CI;
  cliEnv.DISPLAY = cliEnv.DISPLAY || ':0';
  /** Runs the CLI; resolves {code, out} on exit, and calls onLine for every stdout line as it arrives. */
  const runCli = (args, onLine = () => {}) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, ...args, '--url', BASE], { env: cliEnv, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      let buf = '';
      child.stdout.on('data', (d) => {
        out += d;
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          onLine(buf.slice(0, i));
          buf = buf.slice(i + 1);
        }
      });
      child.stderr.on('data', (d) => (out += d));
      const timer = setTimeout(() => child.kill(), 90_000);
      child.on('exit', (code) => {
        clearTimeout(timer);
        resolve({ code, out });
      });
    });
  const csrfOf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1];
  const mcpStatus = async (tok) =>
    (
      await fetch(MCP, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'memory_brief', arguments: {} } }),
      })
    ).status;
  /** Plays the browser: opens /cli/authorize with the session, clicks 授权, follows the loopback redirect. */
  async function browserApprove(authorizeUrl, decision = 'approve') {
    const u = new URL(authorizeUrl);
    assert.equal(u.origin, BASE);
    const anon = await fetch(u, { redirect: 'manual' });
    assert.equal(anon.status, 302, 'signed-out browser goes to login');
    assert.match(anon.headers.get('location'), /^\/login\?next=%2Fcli%2Fauthorize/);
    const page = await fetch(u, { headers: { cookie }, redirect: 'manual' });
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.ok(html.includes('memgate-cli') && html.includes(u.searchParams.get('device')), 'consent shows the device');
    const form = new URLSearchParams({ csrf: csrfOf(html), port: u.searchParams.get('port'), state: u.searchParams.get('state'), code_challenge: u.searchParams.get('code_challenge'), device: u.searchParams.get('device'), client: u.searchParams.get('client'), decision });
    const noCsrf = await fetch(`${BASE}/cli/authorize`, { method: 'POST', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded', origin: BASE }, body: new URLSearchParams({ ...Object.fromEntries(form), csrf: 'x' }), redirect: 'manual' });
    assert.equal(noCsrf.status, 403, 'CSRF enforced');
    const post = await fetch(`${BASE}/cli/authorize`, { method: 'POST', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded', origin: BASE }, body: form, redirect: 'manual' });
    assert.equal(post.status, 302);
    const loc = new URL(post.headers.get('location'));
    assert.equal(loc.hostname, '127.0.0.1');
    const cb = await fetch(loc, { redirect: 'manual' });
    return { loc, cb: cb.status, done: cb.headers.get('location') };
  }

  let cliToken;
  await step('login (loopback): browser approve → CLI exchanges code+verifier → credentials 0600', async () => {
    let seen;
    const run = runCli(['login', '--no-browser'], (line) => {
      const m = /(https?:\/\/\S+\/cli\/authorize\?\S+)/.exec(line);
      if (m && !seen) seen = browserApprove(m[1]);
    });
    const r = await run;
    assert.equal(r.code, 0, r.out);
    const b = await seen;
    assert.equal(b.cb, 302);
    assert.equal(b.done, `${BASE}/cli/done?status=ok`);
    assert.match(r.out, /Signed in as @/);
    assert.ok(!r.out.includes('mg_sk_'), 'token never printed');
    const st = fs.statSync(credFile);
    if (process.platform !== 'win32') assert.equal(st.mode & 0o777, 0o600);
    const creds = JSON.parse(fs.readFileSync(credFile, 'utf8'));
    cliToken = creds.servers[BASE].token;
    assert.match(cliToken, /^mg_sk_[0-9A-Za-z]{43}$/);
    assert.equal(await mcpStatus(cliToken), 200);
  });
  await step('console lists the CLI token and the audit log has cli_login', async () => {
    const list = await (await consoleApi('/tokens')).json();
    assert.ok(list.tokens.some((t) => t.name.startsWith('CLI · ') && !t.revokedAt));
    const audit = await (await consoleApi('/audit?limit=20')).json();
    assert.ok(audit.events.some((e) => e.action === 'cli_login' && e.detail?.via === 'cli_loopback'));
  });
  await step('whoami uses the stored credentials', async () => {
    const r = await runCli(['whoami']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /Signed in as @/);
    assert.match(r.out, /CLI · /);
  });
  await step('bridge with no MEMGATE_TOKEN uses the stored sign-in and keeps the client identity', async () => {
    const c = new Client({ name: 'e2e-stored-creds', version: '1.0.0' });
    const env = { ...cliEnv };
    await c.connect(new StdioClientTransport({ command: process.execPath, args: [CLI], env, stderr: 'pipe' }));
    const u = await c.callTool({ name: 'memory_upsert', arguments: { topic, title: 'CLI 登录写入', content: '通过 memgate-cli login 保存的凭据写入。' } });
    assert.ok(!u.isError, text(u));
    const r = await c.callTool({ name: 'memory_read_topic', arguments: { topic } });
    assert.ok(text(r).includes('via e2e-stored-creds'), text(r));
    await c.callTool({ name: 'memory_archive', arguments: { id: u.structuredContent.id, reason: 'e2e cleanup' } });
    await c.close();
  });
  await step('a loopback code is single use and bound to the PKCE verifier', async () => {
    const v = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(v).digest('base64url');
    const q = new URLSearchParams({ port: '49999', state: `st_${RUN}_0123456789`, code_challenge: challenge, code_challenge_method: 'S256', device: `e2e-${RUN}`, client: 'memgate-cli e2e' });
    const page = await (await fetch(`${BASE}/cli/authorize?${q}`, { headers: { cookie } })).text();
    const post = await fetch(`${BASE}/cli/authorize`, { method: 'POST', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded', origin: BASE }, body: new URLSearchParams({ ...Object.fromEntries(q), csrf: csrfOf(page), decision: 'approve' }), redirect: 'manual' });
    const code = new URL(post.headers.get('location')).searchParams.get('code');
    const ex = (verifier) => fetch(`${BASE}/cli/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ grant_type: 'authorization_code', code, code_verifier: verifier }) });
    const bad = await ex(crypto.randomBytes(32).toString('base64url'));
    assert.equal((await bad.json()).error, 'invalid_grant');
    const late = await ex(v);
    assert.equal((await late.json()).error, 'invalid_grant', 'burned by the failed attempt');
  });
  await step('logout revokes the token server-side and deletes the file', async () => {
    const r = await runCli(['logout']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /Signed out/);
    assert.equal(await mcpStatus(cliToken), 401);
    assert.ok(!fs.existsSync(credFile));
    const audit = await (await consoleApi('/audit?limit=20')).json();
    assert.ok(audit.events.some((e) => e.action === 'cli_logout'));
  });
  await step('bridge without any sign-in answers with a clear MCP error', async () => {
    const c = new Client({ name: 'e2e-signed-out', version: '1.0.0' });
    await c.connect(new StdioClientTransport({ command: process.execPath, args: [CLI], env: { ...cliEnv }, stderr: 'pipe' }));
    await assert.rejects(c.listTools(), /memgate-cli login/);
    await c.close();
  });
  await step('login --device: code shown → approved on /device → CLI receives the token', async () => {
    let approving;
    const r = await runCli(['login', '--device'], (line) => {
      const m = /Enter the code:\s+([A-Z]{4}-[A-Z]{4})/.exec(line);
      if (m && !approving) {
        approving = (async () => {
          const page = await fetch(`${BASE}/device?code=${m[1]}`, { headers: { cookie } });
          assert.equal(page.status, 200);
          const html = await page.text();
          assert.ok(html.includes(m[1]));
          const post = await fetch(`${BASE}/device`, { method: 'POST', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded', origin: BASE }, body: new URLSearchParams({ csrf: csrfOf(html), code: m[1], decision: 'approve' }) });
          assert.equal(post.status, 200);
        })();
      }
    });
    await approving;
    assert.equal(r.code, 0, r.out);
    const creds = JSON.parse(fs.readFileSync(credFile, 'utf8'));
    const tok = creds.servers[BASE].token;
    assert.equal(await mcpStatus(tok), 200);
    const out = await runCli(['logout']);
    assert.equal(out.code, 0, out.out);
    assert.equal(await mcpStatus(tok), 401);
  });
  await step('setup --yes in a fake home: signs in, writes Cursor + Codex configs without the token', async () => {
    const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-e2e-home-'));
    fs.mkdirSync(path.join(fakeHome, '.cursor'));
    fs.mkdirSync(path.join(fakeHome, '.codex'));
    fs.writeFileSync(path.join(fakeHome, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: { other: { command: 'x' } } }));
    const saved = { HOME: cliEnv.HOME, PATH: cliEnv.PATH };
    cliEnv.HOME = fakeHome;
    cliEnv.USERPROFILE = fakeHome;
    cliEnv.PATH = path.dirname(process.execPath); // no `claude` / `codex` binaries
    let seen;
    const r = await runCli(['setup', '--yes', '--no-browser'], (line) => {
      const m = /(https?:\/\/\S+\/cli\/authorize\?\S+)/.exec(line);
      if (m && !seen) seen = browserApprove(m[1]);
    });
    await seen;
    Object.assign(cliEnv, saved);
    assert.equal(r.code, 0, r.out);
    const cursor = JSON.parse(fs.readFileSync(path.join(fakeHome, '.cursor', 'mcp.json'), 'utf8'));
    assert.deepEqual(cursor.mcpServers.other, { command: 'x' });
    assert.equal(cursor.mcpServers.memgate.command, 'npx');
    // The hosted default needs no MEMGATE_URL; any other server is passed through the env.
    assert.deepEqual(cursor.mcpServers.memgate.env, MCP === 'https://mem.halfxai.com/mcp' ? undefined : { MEMGATE_URL: MCP });
    const codex = fs.readFileSync(path.join(fakeHome, '.codex', 'config.toml'), 'utf8');
    assert.match(codex, /\[mcp_servers\.memgate\]/);
    assert.ok(!JSON.stringify(cursor).includes('mg_sk_') && !codex.includes('mg_sk_') && !r.out.includes('mg_sk_'));
    assert.match(r.out, /Connection works/);
    const out = await runCli(['logout']);
    assert.equal(out.code, 0, out.out);
  });
}

// ---------------------------------------------------------------------------
console.log('\n[5] MCP SDK OAuth client (discovery + DCR + PKCE) as Claude Code / Cursor / Codex do it');
if (!cookie) {
  console.log('  (skipped: no console session; set MG_COOKIE)');
} else {
  const { auth } = await import('@modelcontextprotocol/sdk/client/auth.js');
  const store = {};
  let authorizeUrl;
  const provider = {
    get redirectUrl() {
      return 'http://127.0.0.1:33418/callback';
    },
    get clientMetadata() {
      return { client_name: `E2E SDK ${RUN}`, redirect_uris: ['http://127.0.0.1:33418/callback'], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' };
    },
    state: () => `sdk-${RUN}`,
    clientInformation: () => store.client,
    saveClientInformation: (c) => (store.client = c),
    tokens: () => store.tokens,
    saveTokens: (t) => (store.tokens = t),
    redirectToAuthorization: (u) => (authorizeUrl = u),
    saveCodeVerifier: (v) => (store.verifier = v),
    codeVerifier: () => store.verifier,
  };
  await step('SDK auth(): discovery → DCR → authorize URL with PKCE S256 + resource', async () => {
    const r = await auth(provider, { serverUrl: MCP });
    assert.equal(r, 'REDIRECT');
    assert.ok(store.client?.client_id, 'registered');
    assert.equal(authorizeUrl.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(authorizeUrl.searchParams.get('resource'), MCP);
  });
  await step('consent approve → SDK exchanges the code → SDK client calls /mcp with OAuth', async () => {
    const page = await fetch(authorizeUrl, { headers: { cookie }, redirect: 'manual' });
    assert.equal(page.status, 200);
    const html = await page.text();
    const handle = /name="handle" value="([^"]+)"/.exec(html)[1];
    const consentCookies = page.headers.getSetCookie().map((c) => c.split(';')[0]);
    const post = await fetch(`${BASE}/authorize`, {
      method: 'POST',
      headers: { cookie: [cookie, ...consentCookies].join('; '), 'content-type': 'application/x-www-form-urlencoded', origin: BASE },
      body: new URLSearchParams({ handle, decision: 'approve' }),
      redirect: 'manual',
    });
    assert.equal(post.status, 302);
    const code = new URL(post.headers.get('location')).searchParams.get('code');
    assert.equal(await auth(provider, { serverUrl: MCP, authorizationCode: code }), 'AUTHORIZED');
    const c = new Client({ name: 'e2e-sdk-oauth', version: '1.0.0' });
    await c.connect(new StreamableHTTPClientTransport(new URL(MCP), { authProvider: provider }));
    const { tools } = await c.listTools();
    assert.equal(tools.length, 5);
    const w = await c.callTool({ name: 'memory_upsert', arguments: { topic, title: 'SDK OAuth 写入', content: '经由 SDK OAuth 客户端写入。' } });
    assert.ok(!w.isError, text(w));
    await c.callTool({ name: 'memory_archive', arguments: { id: w.structuredContent.id, reason: 'e2e cleanup' } });
    await c.close();
    const list = await (await consoleApi('/tokens')).json();
    const row = list.tokens.find((t) => t.kind === 'oauth' && t.name === `E2E SDK ${RUN}`);
    assert.ok(row, 'oauth row');
    await consoleApi(`/tokens/${row.id}`, { method: 'DELETE' });
  });
}

// ---------------------------------------------------------------------------
const failed = results.filter((r) => !r.ok);
console.log(`\n${passed}/${results.length} e2e steps passed`);
if (process.env.E2E_JSON) console.log(JSON.stringify(results));
process.exit(failed.length ? 1 : 0);
