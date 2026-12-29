import { env, exports } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';

const BASE = 'http://localhost:8787';
const fetchW = (path: string, init?: RequestInit) => (exports as unknown as { default: Fetcher }).default.fetch(`${BASE}${path}`, init);

interface Login {
  cookie: string;
  csrf: string;
}
async function login(name: string): Promise<Login> {
  const r = await fetchW(`/auth/dev?login=${name}`, { redirect: 'manual' });
  expect(r.status).toBe(302);
  const cookie = r.headers.get('Set-Cookie')!.split(';')[0]!;
  const me = (await (await fetchW('/api/me', { headers: { Cookie: cookie } })).json()) as { csrfToken: string };
  return { cookie, csrf: me.csrfToken };
}
async function createToken(l: Login, name = 'test'): Promise<string> {
  const r = await fetchW('/api/tokens', {
    method: 'POST',
    headers: { Cookie: l.cookie, 'X-CSRF-Token': l.csrf, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  expect(r.status).toBe(201);
  return ((await r.json()) as { token: string }).token;
}

function rpc(token: string, body: unknown, headers: Record<string, string> = {}) {
  return fetchW('/mcp', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}
const call = (id: number, name: string, args: unknown) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });

let alice: Login;
let bob: Login;
let tokA: string;
let tokB: string;

beforeAll(async () => {
  alice = await login('alice');
  bob = await login('bob');
  tokA = await createToken(alice, 'alice-cli');
  tokB = await createToken(bob, 'bob-cli');
});

describe('MCP protocol (legacy era)', () => {
  it('requires authentication with a discoverable challenge', async () => {
    const r = await fetchW('/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect(r.status).toBe(401);
    expect(r.headers.get('WWW-Authenticate')).toContain('resource_metadata=');
    const bad = await rpc('mg_sk_' + 'A'.repeat(43), { jsonrpc: '2.0', id: 1, method: 'ping' });
    expect(bad.status).toBe(401);
  });

  it('runs initialize → initialized → list → call with session-tracked client name', async () => {
    const init = await rpc(tokA, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Claude Code', version: '2.1.0' } },
    });
    expect(init.status).toBe(200);
    const sid = init.headers.get('Mcp-Session-Id');
    expect(sid).toMatch(/^[0-9A-Za-z]{32}$/);
    const ir = (await init.json()) as { result: { protocolVersion: string; capabilities: { tools: object }; serverInfo: { name: string } } };
    expect(ir.result.protocolVersion).toBe('2025-06-18');
    expect(ir.result.capabilities.tools).toBeDefined();
    expect(ir.result.serverInfo.name).toBe('memgate');

    const h = { 'Mcp-Session-Id': sid!, 'MCP-Protocol-Version': '2025-06-18' };
    const note = await rpc(tokA, { jsonrpc: '2.0', method: 'notifications/initialized' }, h);
    expect(note.status).toBe(202);
    expect(await note.text()).toBe('');

    const list = (await (await rpc(tokA, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, h)).json()) as { result: { tools: { name: string }[] } };
    expect(list.result.tools.map((t) => t.name)).toEqual(['memory_brief', 'memory_search', 'memory_read_topic', 'memory_upsert', 'memory_archive']);

    const up = (await (await rpc(tokA, call(3, 'memory_upsert', { topic: 'food', title: '咖啡', content: '只喝美式' }), h)).json()) as {
      result: { isError?: boolean; structuredContent: { id: string } };
    };
    expect(up.result.isError).toBeFalsy();
    const id = up.result.structuredContent.id;

    const read = (await (await rpc(tokA, call(4, 'memory_read_topic', { topic: 'food' }), h)).json()) as { result: { content: { text: string }[] } };
    expect(read.result.content[0]!.text).toContain('via Claude Code');

    // Without a session, a shared bearer token does not borrow its last client's name (L5):
    // the write is refused until the caller names itself, and the agent argument is recorded.
    const refused = (await (await rpc(tokA, call(5, 'memory_upsert', { topic: 'food', title: '茶', content: '喜欢乌龙茶' }))).json()) as {
      result: { isError: boolean; content: { text: string }[] };
    };
    expect(refused.result.isError).toBe(true);
    expect(refused.result.content[0]!.text).toContain('agent:');
    const up2 = (await (await rpc(tokA, call(5, 'memory_upsert', { topic: 'food', title: '茶', content: '喜欢乌龙茶', agent: 'Pickle' }))).json()) as {
      result: { structuredContent: { id: string } };
    };
    const read2 = (await (await rpc(tokA, call(6, 'memory_search', { query: '乌龙茶' }))).json()) as { result: { content: { text: string }[] } };
    expect(read2.result.content[0]!.text).toContain('via Pickle');
    expect(up2.result.structuredContent.id).not.toBe(id);

    const ping = (await (await rpc(tokA, { jsonrpc: '2.0', id: 7, method: 'ping' }, h)).json()) as { result: object };
    expect(ping.result).toEqual({});

    const del = await fetchW('/mcp', { method: 'DELETE', headers: { Authorization: `Bearer ${tokA}`, 'Mcp-Session-Id': sid! } });
    expect(del.status).toBe(204);
  });

  it('negotiates an unknown protocol version down to the latest supported legacy version', async () => {
    const r = (await (
      await rpc(tokA, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2099-01-01', capabilities: {}, clientInfo: { name: 'x', version: '1' } } })
    ).json()) as { result: { protocolVersion: string } };
    expect(r.result.protocolVersion).toBe('2025-11-25');
  });

  it('returns proper JSON-RPC errors', async () => {
    const parse = await rpc(tokA, '{not json');
    expect(parse.status).toBe(400);
    expect(((await parse.json()) as { error: { code: number } }).error.code).toBe(-32700);

    const unknown = (await (await rpc(tokA, { jsonrpc: '2.0', id: 1, method: 'nope/nothing' })).json()) as { error: { code: number } };
    expect(unknown.error.code).toBe(-32601);

    const badTool = (await (await rpc(tokA, call(2, 'memory_delete_everything', {}))).json()) as { error: { code: number } };
    expect(badTool.error.code).toBe(-32602);

    const invalid = await rpc(tokA, { jsonrpc: '1.0', id: 3, method: 'ping' });
    expect(invalid.status).toBe(400);
    expect(((await invalid.json()) as { error: { code: number } }).error.code).toBe(-32600);

    const badArgs = (await (await rpc(tokA, call(4, 'memory_upsert', { topic: 'Not A Slug', title: 'x', content: 'y', agent: 'Vitest' }))).json()) as {
      result: { isError: boolean; content: { text: string }[] };
    };
    expect(badArgs.result.isError).toBe(true);
    expect(badArgs.result.content[0]!.text).toMatch(/topic/);

    const secret = (await (await rpc(tokA, call(5, 'memory_upsert', { topic: 'x', title: 'k', content: 'password: hunter22', agent: 'Vitest' }))).json()) as {
      result: { isError: boolean; content: { text: string }[] };
    };
    expect(secret.result.isError).toBe(true);
    expect(secret.result.content[0]!.text).toMatch(/redact/i);
  });

  it('rejects GET (no SSE), oversized bodies and wrong content types', async () => {
    const get = await fetchW('/mcp', { headers: { Authorization: `Bearer ${tokA}`, Accept: 'text/event-stream' } });
    expect(get.status).toBe(405);
    const big = await rpc(tokA, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(70_000) } }));
    expect(big.status).toBe(413);
    const ct = await fetchW('/mcp', { method: 'POST', headers: { Authorization: `Bearer ${tokA}`, 'Content-Type': 'text/plain' }, body: '{}' });
    expect(ct.status).toBe(415);
  });

  it('answers JSON-RPC batches message by message', async () => {
    const r = await rpc(tokA, [
      { jsonrpc: '2.0', id: 1, method: 'ping' },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    ]);
    const body = (await r.json()) as { id: number }[];
    expect(body.map((b) => b.id)).toEqual([1, 2]);
    const onlyNotes = await rpc(tokA, [{ jsonrpc: '2.0', method: 'notifications/initialized' }]);
    expect(onlyNotes.status).toBe(202);
    const empty = await rpc(tokA, []);
    expect(empty.status).toBe(400);
  });

  it('isolates tenants end to end and refuses cross-account updates', async () => {
    const created = (await (await rpc(tokA, call(1, 'memory_upsert', { topic: 'secret-project', title: '代号', content: '项目代号：青鸟' }))).json()) as {
      result: { structuredContent: { id: string } };
    };
    const id = created.result.structuredContent.id;
    const search = (await (await rpc(tokB, call(2, 'memory_search', { query: '青鸟' }))).json()) as { result: { content: { text: string }[] } };
    expect(search.result.content[0]!.text).toMatch(/No memories/);
    const hijack = (await (await rpc(tokB, call(3, 'memory_upsert', { id, topic: 'x', title: 'y', content: 'z' }))).json()) as {
      result: { isError: boolean };
    };
    expect(hijack.result.isError).toBe(true);
    const archive = (await (await rpc(tokB, call(4, 'memory_archive', { id }))).json()) as { result: { isError: boolean } };
    expect(archive.result.isError).toBe(true);
    // Bob's console cannot delete it either.
    const del = await fetchW(`/api/memories/${id}`, { method: 'DELETE', headers: { Cookie: bob.cookie, 'X-CSRF-Token': bob.csrf } });
    expect(del.status).toBe(404);
  });

  it('stops accepting a token immediately after it is revoked', async () => {
    const t = await createToken(alice, 'temp');
    expect((await rpc(t, { jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(200);
    const list = (await (await fetchW('/api/tokens', { headers: { Cookie: alice.cookie } })).json()) as { tokens: { id: string; name: string }[] };
    const row = list.tokens.find((x) => x.name === 'temp')!;
    const rev = await fetchW(`/api/tokens/${row.id}`, { method: 'DELETE', headers: { Cookie: alice.cookie, 'X-CSRF-Token': alice.csrf } });
    expect(rev.status).toBe(200);
    expect((await rpc(t, { jsonrpc: '2.0', id: 2, method: 'ping' })).status).toBe(401);
  });
});

describe('MCP protocol (2026-07-28 stateless era)', () => {
  const modern = (method: string, params: Record<string, unknown> = {}, client = 'ModernAgent') => ({
    jsonrpc: '2.0',
    id: 1,
    method,
    params: {
      ...params,
      _meta: {
        'io.modelcontextprotocol/protocolVersion': '2026-07-28',
        'io.modelcontextprotocol/clientInfo': { name: client, version: '1.0.0' },
        'io.modelcontextprotocol/clientCapabilities': {},
      },
    },
  });
  const mh = (method: string, name?: string) => ({
    'MCP-Protocol-Version': '2026-07-28',
    'Mcp-Method': method,
    ...(name ? { 'Mcp-Name': name } : {}),
  });

  it('answers server/discover and stateless tool calls with per-request client info', async () => {
    const d = (await (await rpc(tokA, modern('server/discover'), mh('server/discover'))).json()) as {
      result: { supportedVersions: string[]; capabilities: object; _meta: Record<string, unknown>; resultType: string };
    };
    expect(d.result.supportedVersions).toContain('2026-07-28');
    expect(d.result.supportedVersions).toContain('2025-06-18');
    expect(d.result._meta['io.modelcontextprotocol/serverInfo']).toBeDefined();
    expect(d.result.resultType).toBe('complete');

    const up = await rpc(
      tokA,
      modern('tools/call', { name: 'memory_upsert', arguments: { topic: 'modern', title: '风格', content: '回答尽量简洁' } }, 'Claude'),
      mh('tools/call', 'memory_upsert'),
    );
    expect(up.status).toBe(200);
    expect(up.headers.get('Mcp-Session-Id')).toBeNull();
    const read = (await (
      await rpc(tokA, modern('tools/call', { name: 'memory_read_topic', arguments: { topic: 'modern' } }), mh('tools/call', 'memory_read_topic'))
    ).json()) as { result: { content: { text: string }[] } };
    expect(read.result.content[0]!.text).toContain('via Claude');
  });

  it('validates headers against the body', async () => {
    const missing = await rpc(tokA, modern('tools/list'));
    expect(missing.status).toBe(400);
    expect(((await missing.json()) as { error: { code: number } }).error.code).toBe(-32020);
    const wrongName = await rpc(tokA, modern('tools/call', { name: 'memory_brief', arguments: {} }), mh('tools/call', 'memory_search'));
    expect(((await wrongName.json()) as { error: { code: number } }).error.code).toBe(-32020);
    const b64 = await rpc(tokA, modern('tools/call', { name: 'memory_brief', arguments: {} }), mh('tools/call', `=?base64?${btoa('memory_brief')}?=`));
    expect(b64.status).toBe(200);
  });

  it('reports unsupported versions and unknown methods the modern way', async () => {
    const body = modern('tools/list');
    (body.params._meta as Record<string, unknown>)['io.modelcontextprotocol/protocolVersion'] = '2030-01-01';
    const r = await rpc(tokA, body, { 'MCP-Protocol-Version': '2030-01-01', 'Mcp-Method': 'tools/list' });
    expect(r.status).toBe(400);
    const e = (await r.json()) as { error: { code: number; data: { supported: string[] } } };
    expect(e.error.code).toBe(-32022);
    expect(e.error.data.supported).toContain('2026-07-28');
    const nf = await rpc(tokA, modern('resources/list'), mh('resources/list'));
    expect(nf.status).toBe(404);
  });
});

describe('console API', () => {
  it('has no endpoint that creates or edits memories', async () => {
    for (const method of ['POST', 'PUT', 'PATCH']) {
      const r = await fetchW('/api/memories', {
        method,
        headers: { Cookie: alice.cookie, 'X-CSRF-Token': alice.csrf, 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic: 'x', title: 'y', content: 'z' }),
      });
      expect([404, 405]).toContain(r.status);
      const r2 = await fetchW('/api/memories/mem_0000000000000000000000', {
        method,
        headers: { Cookie: alice.cookie, 'X-CSRF-Token': alice.csrf, 'Content-Type': 'application/json' },
        body: '{}',
      });
      expect([404, 405]).toContain(r2.status);
    }
  });

  it('requires a session and CSRF for mutations', async () => {
    expect((await fetchW('/api/memories')).status).toBe(401);
    const noCsrf = await fetchW('/api/tokens', { method: 'POST', headers: { Cookie: alice.cookie, 'Content-Type': 'application/json' }, body: '{"name":"x"}' });
    expect(noCsrf.status).toBe(403);
    const wrongOrigin = await fetchW('/api/tokens', {
      method: 'POST',
      headers: { Cookie: alice.cookie, 'X-CSRF-Token': alice.csrf, Origin: 'https://evil.example', 'Content-Type': 'application/json' },
      body: '{"name":"x"}',
    });
    expect(wrongOrigin.status).toBe(403);
  });

  it('lists, searches, exports and deletes own memories, writing an audit trail', async () => {
    const c = { Cookie: alice.cookie };
    const list = (await (await fetchW('/api/memories', { headers: c })).json()) as { memories: { id: string; title: string }[] };
    expect(list.memories.length).toBeGreaterThan(0);
    const search = (await (await fetchW(`/api/memories?q=${encodeURIComponent('咖啡')}`, { headers: c })).json()) as { memories: unknown[] };
    expect(search.memories.length).toBe(1);
    const md = await fetchW('/api/export?format=md', { headers: c });
    expect(md.headers.get('Content-Disposition')).toContain('.md');
    expect(await md.text()).toContain('# MemGate export');
    const js = (await (await fetchW('/api/export', { headers: c })).json()) as { format: string; memories: unknown[] };
    expect(js.format).toBe('memgate-export');
    const target = list.memories[0]!;
    const del = await fetchW(`/api/memories/${target.id}`, { method: 'DELETE', headers: { ...c, 'X-CSRF-Token': alice.csrf } });
    expect(del.status).toBe(200);
    const audit = (await (await fetchW('/api/audit', { headers: c })).json()) as { events: { action: string; clientName: string }[] };
    expect(audit.events[0]!.action).toBe('delete_by_user');
    expect(audit.events.some((e) => e.action === 'upsert' && e.clientName === 'Claude Code')).toBe(true);
  });

  it('dev login is only available on localhost and the account can be deleted', async () => {
    const tmp = await login('temp-user');
    const tok = await createToken(tmp);
    await rpc(tok, call(1, 'memory_upsert', { topic: 'x', title: 'y', content: 'z' }));
    const wrong = await fetchW('/api/account', {
      method: 'DELETE',
      headers: { Cookie: tmp.cookie, 'X-CSRF-Token': tmp.csrf, 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: 'nope' }),
    });
    expect(wrong.status).toBe(400);
    const ok = await fetchW('/api/account', {
      method: 'DELETE',
      headers: { Cookie: tmp.cookie, 'X-CSRF-Token': tmp.csrf, 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: 'temp-user' }),
    });
    expect(ok.status).toBe(200);
    expect((await fetchW('/api/me', { headers: { Cookie: tmp.cookie } })).status).toBe(401);
    expect((await rpc(tok, { jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(401);
  });

  it('rate limits writes per token', async () => {
    const tmp = await login('ratelimit');
    const tok = await createToken(tmp);
    let limited = 0;
    for (let i = 0; i < 125; i++) {
      const r = await rpc(tok, call(i, 'memory_archive', { id: 'mem_0000000000000000000000', agent: 'Vitest' }));
      if (r.status === 429) limited++;
    }
    expect(limited).toBeGreaterThanOrEqual(1);
  });
});

describe('discovery', () => {
  it('serves root and path-specific protected resource metadata plus AS metadata', async () => {
    const root = (await (await fetchW('/.well-known/oauth-protected-resource')).json()) as { resource: string };
    expect(root.resource).toBe(`${BASE}/mcp`);
    const path = (await (await fetchW('/.well-known/oauth-protected-resource/mcp')).json()) as { resource: string; authorization_servers: string[] };
    expect(path.resource).toBe(`${BASE}/mcp`);
    const as = (await (await fetchW('/.well-known/oauth-authorization-server')).json()) as { registration_endpoint: string; code_challenge_methods_supported: string[] };
    expect(as.registration_endpoint).toBe(`${BASE}/register`);
    expect(as.code_challenge_methods_supported).toContain('S256');
  });
  it('session endpoint answers 200 when signed out', async () => {
    const r = await fetchW('/api/session');
    expect(r.status).toBe(200);
    expect(((await r.json()) as { user: unknown }).user).toBeNull();
  });
});

describe('OAuth token rows', () => {
  const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
  async function pkce() {
    const verifier = 'v'.repeat(20) + crypto.randomUUID().replace(/-/g, '');
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const challenge = btoa(String.fromCharCode(...digest)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return { verifier, challenge };
  }
  async function authorize(l: Login, clientId: string, challenge: string): Promise<string> {
    const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, scope: 'memory', state: 's', code_challenge: challenge, code_challenge_method: 'S256', resource: `${BASE}/mcp` });
    const page = await fetchW(`/authorize?${q}`, { headers: { Cookie: l.cookie }, redirect: 'manual' });
    expect(page.status).toBe(200);
    // Chrome applies form-action to the post-consent redirect: the client's callback must be allowed.
    expect(page.headers.get('Content-Security-Policy')).toContain("form-action 'self' https://claude.ai;");
    const handle = /name="handle" value="([^"]+)"/.exec(await page.text())![1]!;
    const cookies = page.headers.getSetCookie().map((c) => c.split(';')[0]);
    const post = await fetchW('/authorize', {
      method: 'POST',
      headers: { Cookie: [l.cookie, ...cookies].join('; '), 'Content-Type': 'application/x-www-form-urlencoded', Origin: BASE },
      body: new URLSearchParams({ handle, decision: 'approve' }),
      redirect: 'manual',
    });
    expect(post.status).toBe(302);
    return new URL(post.headers.get('Location')!).searchParams.get('code')!;
  }
  const exchange = (clientId: string, code: string, verifier: string) =>
    fetchW('/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: clientId, code_verifier: verifier, resource: `${BASE}/mcp` }),
    });
  type Tok = { id: string; kind: string; name: string; revokedAt: number | null };
  const listTokens = async (l: Login) => ((await (await fetchW('/api/tokens', { headers: { Cookie: l.cookie } })).json()) as { tokens: Tok[] }).tokens;

  it('marks a row revoked once its grant is gone (code replay), but not inside the grace window', async () => {
    const carol = await login('carol-oauth');
    const reg = await fetchW('/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_name: 'Replay Client', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }),
    });
    expect(reg.status).toBe(201);
    const clientId = ((await reg.json()) as { client_id: string }).client_id;

    // A healthy grant: row stays active even when backdated past the grace window.
    const p1 = await pkce();
    const ok = await exchange(clientId, await authorize(carol, clientId, p1.challenge), p1.verifier);
    expect(ok.status).toBe(200);
    let row = (await listTokens(carol)).find((t) => t.kind === 'oauth' && t.name === 'Replay Client')!;
    expect(row.revokedAt).toBeNull();
    const db = (env as unknown as { DB: D1Database }).DB;
    await db.prepare(`UPDATE agent_tokens SET created_at = created_at - 600000 WHERE id = ?`).bind(row.id).run();
    expect((await listTokens(carol)).find((t) => t.id === row.id)!.revokedAt).toBeNull();

    // Re-authorize and replay the code: the provider revokes the grant, D1 does not know yet.
    const p2 = await pkce();
    const code = await authorize(carol, clientId, p2.challenge);
    const first = await exchange(clientId, code, p2.verifier);
    expect(first.status).toBe(200);
    expect((await exchange(clientId, code, p2.verifier)).status).toBe(400);
    const access = ((await first.json()) as { access_token: string }).access_token;
    expect((await rpc(access, { jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(401);

    // Inside the grace window the row is left alone (grant listings are eventually consistent).
    row = (await listTokens(carol)).find((t) => t.id === row.id)!;
    expect(row.revokedAt).toBeNull();
    // Past the window it is reconciled to revoked, with an audit entry. Reconciliation (a KV
    // list) runs at most once per 5 minutes per user: inside that window nothing changes yet.
    await db.prepare(`UPDATE agent_tokens SET created_at = created_at - 600000 WHERE id = ?`).bind(row.id).run();
    row = (await listTokens(carol)).find((t) => t.id === row.id)!;
    expect(row.revokedAt).toBeNull();
    await db.prepare(`DELETE FROM rate_limits WHERE key LIKE 'reconcile:%'`).run();
    row = (await listTokens(carol)).find((t) => t.id === row.id)!;
    expect(row.revokedAt).not.toBeNull();
    const audit = (await (await fetchW('/api/audit', { headers: { Cookie: carol.cookie } })).json()) as { events: { action: string; clientName: string }[] };
    expect(audit.events[0]).toMatchObject({ action: 'oauth_ended', clientName: 'Replay Client' });
    // Idempotent: a second listing adds no further audit rows.
    await db.prepare(`DELETE FROM rate_limits WHERE key LIKE 'reconcile:%'`).run();
    await listTokens(carol);
    const audit2 = (await (await fetchW('/api/audit', { headers: { Cookie: carol.cookie } })).json()) as { events: { action: string }[] };
    expect(audit2.events.filter((e) => e.action === 'oauth_ended')).toHaveLength(1);

    // Authorizing again re-activates the same row.
    const p3 = await pkce();
    expect((await exchange(clientId, await authorize(carol, clientId, p3.challenge), p3.verifier)).status).toBe(200);
    expect((await listTokens(carol)).find((t) => t.id === row.id)!.revokedAt).toBeNull();
  });

  it('refuses refresh and access for a grant whose console row was revoked or re-activated (epoch)', async () => {
    const dan = await login('dan-oauth');
    const reg = await fetchW('/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_name: 'Epoch Client', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }),
    });
    const clientId = ((await reg.json()) as { client_id: string }).client_id;
    const p1 = await pkce();
    const t1 = (await (await exchange(clientId, await authorize(dan, clientId, p1.challenge), p1.verifier)).json()) as { access_token: string; refresh_token: string };
    const row = (await listTokens(dan)).find((t) => t.name === 'Epoch Client')!;
    const db = (env as unknown as { DB: D1Database }).DB;
    const refresh = (rt: string) =>
      fetchW('/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: rt, client_id: clientId }) });

    // Simulate a revocation the grant store never saw: the D1 row alone is revoked, then re-activated
    // under a new epoch (what upsertOAuth does on re-authorization).
    await db.prepare(`UPDATE agent_tokens SET revoked_at = 1 WHERE id = ?`).bind(row.id).run();
    await db.prepare(`UPDATE agent_tokens SET revoked_at = NULL, grant_epoch = grant_epoch + 1 WHERE id = ?`).bind(row.id).run();
    expect((await rpc(t1.access_token, { jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(401);
    expect((await refresh(t1.refresh_token)).status).toBe(400);

    // A fresh authorization carries the current epoch and works.
    const p2 = await pkce();
    const t2 = (await (await exchange(clientId, await authorize(dan, clientId, p2.challenge), p2.verifier)).json()) as { access_token: string; refresh_token: string };
    expect((await rpc(t2.access_token, { jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(200);
    expect((await refresh(t2.refresh_token)).status).toBe(200);

    // A D1-only revocation stops refresh even if the grant itself was never revoked.
    await db.prepare(`UPDATE agent_tokens SET revoked_at = 1 WHERE id = ?`).bind(row.id).run();
    const t3 = await refresh(t2.refresh_token);
    expect(t3.status).toBe(400);
    expect(((await t3.json()) as { error: string }).error).toBe('invalid_grant');

    // Re-authorizing a revoked row bumps the epoch.
    const p3 = await pkce();
    expect((await exchange(clientId, await authorize(dan, clientId, p3.challenge), p3.verifier)).status).toBe(200);
    const after = await db.prepare(`SELECT grant_epoch, revoked_at FROM agent_tokens WHERE id = ?`).bind(row.id).first<{ grant_epoch: number; revoked_at: number | null }>();
    expect(after).toMatchObject({ grant_epoch: 2, revoked_at: null });
  });
});
