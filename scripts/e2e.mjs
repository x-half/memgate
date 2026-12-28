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
 * OAuth 2.1 flow (DCR → authorize with PKCE → consent → token → /mcp → refresh → revoke).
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
const failed = results.filter((r) => !r.ok);
console.log(`\n${passed}/${results.length} e2e steps passed`);
if (process.env.E2E_JSON) console.log(JSON.stringify(results));
process.exit(failed.length ? 1 : 0);
