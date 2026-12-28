/**
 * Regression tests for the independent code review (spec/review-code.md): H1, H2, M1–M5, L1–L13.
 */
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env, exports } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { safeNext } from '../src/auth/session';
import type { Env } from '../src/env';
import worker from '../src/index';
import { LIMITS } from '../src/lib/limits';
import { ipKey } from '../src/lib/ratelimit';
import { callTool } from '../src/mcp/tools';
import { McpSessionRepo, MemoryRepo, pruneAudit, RepoError, SessionRepo, TokenRepo, UserRepo } from '../src/repo';

const E = env as unknown as Env;
const DB = E.DB;
const BASE = 'http://localhost:8787';
const fetchW = (path: string, init?: RequestInit) => (exports as unknown as { default: Fetcher }).default.fetch(`${BASE}${path}`, init);
const actor = { tokenId: 'tok_test', clientName: 'vitest' };
let n = 0;
async function newUser(prefix = 'fx') {
  n++;
  return new UserRepo(DB).upsertExternal({ githubId: `test:${prefix}${n}:${crypto.randomUUID()}`, login: `${prefix}${n}`, name: null, email: null, avatarUrl: null });
}
async function login(name: string) {
  const r = await fetchW(`/auth/dev?login=${name}`, { redirect: 'manual' });
  const cookie = r.headers.get('Set-Cookie')!.split(';')[0]!;
  const me = (await (await fetchW('/api/me', { headers: { Cookie: cookie } })).json()) as { csrfToken: string; user: { id: string } };
  return { cookie, csrf: me.csrfToken, userId: me.user.id };
}
async function bearer(userId: string, name = 't') {
  return (await new TokenRepo(DB, userId).create(name)).token;
}
function rpc(token: string, body: unknown, headers: Record<string, string> = {}) {
  return fetchW('/mcp', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify(body),
  });
}
const call = (id: number, name: string, args: unknown) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
const count = async (sql: string, ...b: unknown[]) => (await DB.prepare(sql).bind(...b).first<{ n: number }>())!.n;

afterEach(() => vi.restoreAllMocks());

// ---------------------------------------------------------------------------
describe('H1: GitHub sign-in keeps the full return URL (real cookie path)', () => {
  const ghEnv = () => ({ ...E, GITHUB_CLIENT_ID: 'Iv1.testclient', GITHUB_CLIENT_SECRET: 'test-secret' }) as Env;
  async function run(path: string, init: RequestInit = {}) {
    const ctx = createExecutionContext();
    const res = await worker.fetch(new Request(`${BASE}${path}`, { redirect: 'manual', ...init }), ghEnv(), ctx);
    await waitOnExecutionContext(ctx);
    return res;
  }

  it('round-trips a dotted, %-escaped /authorize URL through /auth/github and the callback', async () => {
    const next =
      '/authorize?response_type=code&client_id=abc.def&redirect_uri=https%3A%2F%2Fclaude.ai%2Fapi%2Fmcp%2Fauth_callback&state=st.1.2&code_challenge=x.y&code_challenge_method=S256&resource=https%3A%2F%2Fmemgate.half-snow-3.workers.dev%2Fmcp';
    const start = await run(`/auth/github?next=${encodeURIComponent(next)}`);
    expect(start.status).toBe(302);
    const gh = new URL(start.headers.get('Location')!);
    expect(gh.origin).toBe('https://github.com');
    const state = gh.searchParams.get('state')!;
    const setCookie = start.headers.get('Set-Cookie')!;
    // The cookie carries only the state: the destination is stored server side.
    expect(setCookie).toMatch(/^mg_gh_state=[0-9A-Za-z]{32};/);
    expect(setCookie).not.toContain('authorize');
    const cookie = setCookie.split(';')[0]!;

    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url === 'https://github.com/login/oauth/access_token') return Response.json({ access_token: 'gho_test' });
      if (url === 'https://api.github.com/user') return Response.json({ id: 987654321, login: 'gh-dotted', name: 'Dotted', email: 'd@example.com', avatar_url: null });
      return realFetch(input, init);
    });
    const cb = await run(`/auth/github/callback?code=thecode&state=${state}`, { headers: { Cookie: cookie } });
    expect(cb.status).toBe(302);
    expect(cb.headers.get('Location')).toBe(next);
    expect(cb.headers.getSetCookie().some((c) => c.startsWith('mg_session='))).toBe(true);

    // The stored state is one-time.
    const again = await run(`/auth/github/callback?code=thecode&state=${state}`, { headers: { Cookie: cookie } });
    expect(again.headers.get('Location')).toMatch(/^\/login\?error=github_failed|^\/login\?error=state_mismatch|^\/dashboard/);
    expect(again.headers.get('Location')).not.toBe(next);
  });

  it('refuses a callback whose state does not match the cookie', async () => {
    const start = await run(`/auth/github?next=${encodeURIComponent('/tokens')}`);
    const cookie = start.headers.get('Set-Cookie')!.split(';')[0]!;
    const cb = await run(`/auth/github/callback?code=c&state=${'A'.repeat(32)}`, { headers: { Cookie: cookie } });
    expect(cb.headers.get('Location')).toBe('/login?error=state_mismatch&next=%2Fdashboard');
  });

  it('login page config reports github only when both secrets are set', async () => {
    const r = await run('/api/config');
    expect(((await r.json()) as { github: boolean }).github).toBe(true);
    const plain = (await (await fetchW('/api/config')).json()) as { github: boolean };
    expect(plain.github).toBe(false);
  });
});

// ---------------------------------------------------------------------------
describe('M1: post-login redirects stay on this origin', () => {
  it('rejects control characters, backslashes and off-origin forms', () => {
    for (const bad of ['/\t/evil.com', '/\n/evil.com', '/\r//evil.com', '/\u0000/x', '/\u007f', '/\\evil.com', '/x\\y', '//evil.com', 'https://evil.com', 'evil.com', '/\u0085/x']) {
      expect(safeNext(bad), JSON.stringify(bad)).toBe('/dashboard');
    }
    for (const good of ['/dashboard', '/tokens?new=1', '/authorize?a=b.c&redirect_uri=https%3A%2F%2Fx.y', '/%09/still-a-path']) {
      expect(safeNext(good)).toBe(good);
    }
  });

  it('the dev login does not redirect through a TAB-prefixed path', async () => {
    const r = await fetchW('/auth/dev?login=redir&next=%2F%09%2Fevil.com', { redirect: 'manual' });
    expect(r.headers.get('Location')).toBe('/dashboard');
  });
});

// ---------------------------------------------------------------------------
describe('H2: per-user ceilings', () => {
  it('keeps usage counters exact through create, update, archive and delete', async () => {
    const u = await newUser();
    const repo = new MemoryRepo(DB, u.id);
    const a = (await repo.upsert({ topic: 't', title: 'a', content: '你好世界', tags: ['x'] }, actor)).memory;
    await repo.upsert({ topic: 't', title: 'b', content: 'hello', tags: [] }, actor);
    await repo.upsert({ id: a.id, topic: 't', title: 'a', content: '更长的内容在这里', tags: [] }, actor);
    await repo.archive(a.id, 'old', actor);
    const usage = await repo.usage();
    const truth = await DB.prepare(
      `SELECT COUNT(*) AS memories, SUM(status='active') AS active,
              SUM(length(CAST(topic AS BLOB)) + length(CAST(title AS BLOB)) + length(CAST(content AS BLOB)) + length(CAST(tags AS BLOB))) AS bytes
       FROM memories WHERE user_id = ?`,
    )
      .bind(u.id)
      .first<{ memories: number; active: number; bytes: number }>();
    expect(usage).toMatchObject(truth!);
    expect(usage.audit).toBe(await count(`SELECT COUNT(*) AS n FROM audit_logs WHERE user_id = ?`, u.id));
    await repo.deleteByUser(a.id);
    expect((await repo.usage()).memories).toBe(1);
    expect((await repo.usage()).active).toBe(1);
  });

  it('caps total memories (archived included) and storage bytes', async () => {
    const u = await newUser();
    const repo = new MemoryRepo(DB, u.id);
    const m = (await repo.upsert({ topic: 't', title: 'keep', content: 'x', tags: [] }, actor)).memory;
    await repo.archive(m.id, undefined, actor);
    await DB.prepare(`UPDATE user_usage SET memories = ? WHERE user_id = ?`).bind(LIMITS.totalMemoriesPerUser, u.id).run();
    await expect(repo.upsert({ topic: 't', title: 'new', content: 'x', tags: [] }, actor)).rejects.toThrow(/stored memories/);
    // Updating an existing memory is still allowed at the count cap.
    await expect(repo.upsert({ id: m.id, topic: 't', title: 'keep', content: 'y', tags: [] }, actor)).resolves.toMatchObject({ op: 'update' });

    await DB.prepare(`UPDATE user_usage SET memories = 1, bytes = ? WHERE user_id = ?`).bind(LIMITS.storageBytesPerUser - 10, u.id).run();
    await expect(repo.upsert({ topic: 't', title: 'big', content: 'x'.repeat(100), tags: [] }, actor)).rejects.toThrow(/storage limit/);
    // Shrinking an existing memory is fine even at the limit.
    await expect(repo.upsert({ id: m.id, topic: 't', title: 'keep', content: 'z', tags: [] }, actor)).resolves.toBeTruthy();
  });

  it('limits writes per user across tokens and per day', async () => {
    const u = await newUser();
    const tokens = await Promise.all([1, 2, 3, 4].map((i) => bearer(u.id, `t${i}`)));
    // No single token reaches its own limit (60/min) before the account limit (120/min) trips.
    // Loop long enough to cover a minute-window boundary falling inside the run.
    let accountLimited = false;
    for (let i = 0; i < 400 && !accountLimited; i++) {
      const r = await rpc(tokens[i % 4]!, call(i, 'memory_upsert', { topic: 'rl', title: `m${i % 20}`, content: `v${i}`, agent: 'Vitest' }));
      if (r.status === 429) {
        const body = (await r.json()) as { error: { message: string } };
        expect(body.error.message).toMatch(/per account/);
        accountLimited = true;
      }
    }
    expect(accountLimited).toBe(true);

    const v = await newUser();
    const tv = await bearer(v.id);
    const day = Math.floor(Date.now() / 86_400_000) * 86_400_000;
    await DB.prepare(`INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, ?)`).bind(`day:${v.id}:w`, day, LIMITS.userWritesPerDay).run();
    const r = await rpc(tv, call(1, 'memory_upsert', { topic: 'rl', title: 'x', content: 'y', agent: 'Vitest' }));
    expect(r.status).toBe(429);
    expect(((await r.json()) as { error: { message: string } }).error.message).toMatch(/Daily limit/);
    // Reads are not affected by the write quota.
    expect((await rpc(tv, call(2, 'memory_brief', {}))).status).toBe(200);
  });

  it('reuses MCP sessions per client and caps them per token; rate-limits initialize', async () => {
    const u = await newUser();
    const t = await bearer(u.id);
    const init = (id: number, name: string) => rpc(t, { jsonrpc: '2.0', id, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name, version: '1' } } });
    const sids = new Set<string>();
    for (let i = 0; i < 5; i++) sids.add((await init(i, 'Cursor')).headers.get('Mcp-Session-Id')!);
    expect(sids.size).toBe(1);
    for (let i = 0; i < 24; i++) expect((await init(100 + i, `client-${i}`)).status).toBe(200);
    const tokenId = (await new TokenRepo(DB, u.id).list())[0]!.id;
    expect(await count(`SELECT COUNT(*) AS n FROM mcp_sessions WHERE token_id = ?`, tokenId)).toBe(LIMITS.mcpSessionsPerToken);
    let limited = false;
    for (let i = 0; i < 5 && !limited; i++) limited = (await init(200 + i, 'Cursor')).status === 429;
    expect(limited).toBe(true);

    // Direct repo: 40 initializes of the same client write one row.
    const repo = new McpSessionRepo(DB);
    const v = await newUser();
    const ids = new Set<string>();
    for (let i = 0; i < 40; i++) ids.add(await repo.create({ tokenId: 'tok_x', userId: v.id, clientName: 'Same', clientVersion: '1', protocolVersion: '2025-06-18' }));
    expect(ids.size).toBe(1);
  });

  it('caps console sessions, token rows and OAuth authorizations per user', async () => {
    const u = await newUser();
    const sessions = new SessionRepo(DB);
    for (let i = 0; i < LIMITS.consoleSessionsPerUser + 4; i++) await sessions.create(u.id, Date.now() + i);
    expect(await count(`SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?`, u.id)).toBe(LIMITS.consoleSessionsPerUser);

    const tokens = new TokenRepo(DB, u.id);
    for (let i = 0; i < LIMITS.tokenRowsPerUser + 10; i++) {
      const { row } = await tokens.create(`t${i}`);
      await tokens.revoke(row.id, Date.now() + i);
    }
    expect(await count(`SELECT COUNT(*) AS n FROM agent_tokens WHERE user_id = ?`, u.id)).toBeLessThanOrEqual(LIMITS.tokenRowsPerUser);

    for (let i = 0; i < LIMITS.activeTokensPerUser; i++) await tokens.upsertOAuth(`client-${i}`, `Client ${i}`);
    await expect(tokens.upsertOAuth('one-more', 'One more')).rejects.toThrow(RepoError);
    await expect(tokens.create('one-more')).rejects.toThrow(/At most/);
  });

  it('prunes audit rows by age and per-user count, and nothing else can delete them', async () => {
    const u = await newUser();
    const now = Date.now();
    const old = now - (LIMITS.auditRetentionDays + 1) * 86_400_000;
    await DB.prepare(
      `WITH RECURSIVE s(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM s WHERE i < 30)
       INSERT INTO audit_logs (id, user_id, token_id, client_name, action, created_at) SELECT 'aud_old_' || ?1 || '_' || i, ?1, 'tok', 'c', 'upsert', ?2 FROM s`,
    )
      .bind(u.id, old)
      .run();
    await DB.prepare(
      `WITH RECURSIVE s(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM s WHERE i < ?3)
       INSERT INTO audit_logs (id, user_id, token_id, client_name, action, created_at) SELECT 'aud_new_' || ?1 || '_' || i, ?1, 'tok', 'c', 'upsert', ?2 + i FROM s`,
    )
      .bind(u.id, now - 1000_000, LIMITS.auditMaxPerUser + 7)
      .run();
    await expect(DB.prepare(`DELETE FROM audit_logs WHERE user_id = ?`).bind(u.id).run()).rejects.toThrow(/append-only/);
    await pruneAudit(DB, now, 100);
    expect(await count(`SELECT COUNT(*) AS n FROM audit_logs WHERE user_id = ? AND created_at < ?`, u.id, old + 1)).toBe(0);
    expect(await count(`SELECT COUNT(*) AS n FROM audit_logs WHERE user_id = ?`, u.id)).toBe(LIMITS.auditMaxPerUser);
    // The oldest were dropped first.
    expect(await count(`SELECT COUNT(*) AS n FROM audit_logs WHERE id = ?`, `aud_new_${u.id}_1`)).toBe(0);
    expect(await count(`SELECT COUNT(*) AS n FROM user_purge`)).toBe(0);
    expect((await new MemoryRepo(DB, u.id).usage()).audit).toBe(LIMITS.auditMaxPerUser);
    await expect(DB.prepare(`DELETE FROM audit_logs WHERE user_id = ?`).bind(u.id).run()).rejects.toThrow(/append-only/);
  }, 60_000);

  it('deletes a large account in chunks and leaves no rows behind', async () => {
    const u = await newUser();
    const repo = new MemoryRepo(DB, u.id);
    await repo.upsert({ topic: 'a', title: 'real', content: '真实内容', tags: [] }, actor);
    await DB.prepare(
      `WITH RECURSIVE s(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM s WHERE i < 1300)
       INSERT INTO memories (id, user_id, topic, title, content, tags, source_agent, status, created_at, updated_at)
       SELECT 'mem_bulk' || ?1 || i, ?1, 'bulk', 'title ' || i, 'content ' || i, '[]', 'x', 'archived', 1, 1 FROM s`,
    )
      .bind(u.id)
      .run();
    await DB.prepare(
      `WITH RECURSIVE s(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM s WHERE i < 4500)
       INSERT INTO audit_logs (id, user_id, token_id, client_name, action, created_at) SELECT 'aud_bulk_' || ?1 || '_' || i, ?1, 'tok', 'c', 'upsert', i FROM s`,
    )
      .bind(u.id)
      .run();
    const t = new TokenRepo(DB, u.id);
    await t.create('cli');
    await t.upsertOAuth('c1', 'Claude');
    await new SessionRepo(DB).create(u.id);
    await new McpSessionRepo(DB).create({ tokenId: 'x', userId: u.id, clientName: 'c', clientVersion: null, protocolVersion: '2025-06-18' });
    await new UserRepo(DB).deleteAccount(u.id);
    for (const table of ['memories', 'audit_logs', 'agent_tokens', 'sessions', 'mcp_sessions', 'user_usage']) {
      expect(await count(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`, u.id), table).toBe(0);
    }
    expect(await count(`SELECT COUNT(*) AS n FROM users WHERE id = ?`, u.id)).toBe(0);
    expect(await count(`SELECT COUNT(*) AS n FROM user_purge`)).toBe(0);
    expect(await count(`SELECT COUNT(*) AS n FROM memories_fts WHERE memories_fts MATCH ?`, `user_id : "${u.id}"`)).toBe(0);
  }, 60_000);

  it('M4: account deletion succeeds even when the OAuth KV listing fails', async () => {
    const l = await login('kvbroken');
    await new TokenRepo(DB, l.userId).upsertOAuth('c', 'Claude');
    const brokenKv = new Proxy(E.OAUTH_KV, {
      get(target, prop) {
        if (prop === 'list' || prop === 'get' || prop === 'delete') return () => Promise.reject(new Error('KV list quota exceeded'));
        const v = Reflect.get(target, prop);
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });
    const ctx = createExecutionContext();
    const r = await worker.fetch(
      new Request(`${BASE}/api/account`, {
        method: 'DELETE',
        headers: { Cookie: l.cookie, 'X-CSRF-Token': l.csrf, 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: 'kvbroken' }),
      }),
      { ...E, OAUTH_KV: brokenKv } as Env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(r.status).toBe(200);
    expect(await count(`SELECT COUNT(*) AS n FROM users WHERE id = ?`, l.userId)).toBe(0);
    expect(await count(`SELECT COUNT(*) AS n FROM agent_tokens WHERE user_id = ?`, l.userId)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
describe('L8: one active memory per topic + title', () => {
  it('refuses an update by id that would duplicate another active memory, and serializes concurrent creates', async () => {
    const u = await newUser();
    const repo = new MemoryRepo(DB, u.id);
    const a = (await repo.upsert({ topic: 'p', title: 'A', content: '1', tags: [] }, actor)).memory;
    const b = (await repo.upsert({ topic: 'p', title: 'B', content: '2', tags: [] }, actor)).memory;
    await expect(repo.upsert({ id: b.id, topic: 'p', title: 'A', content: '3', tags: [] }, actor)).rejects.toThrow(new RegExp(a.id));
    // Restoring an archived memory whose title is now taken is refused too.
    await repo.archive(a.id, undefined, actor);
    const a2 = (await repo.upsert({ topic: 'p', title: 'A', content: 'new A', tags: [] }, actor)).memory;
    await expect(repo.upsert({ id: a.id, topic: 'p', title: 'A', content: 'old A', tags: [] }, actor)).rejects.toThrow(new RegExp(a2.id));

    const results = await Promise.all([1, 2, 3, 4, 5].map((i) => repo.upsert({ topic: 'race', title: 'same', content: `v${i}`, tags: [] }, actor)));
    expect(results.filter((r) => r.op === 'create').length).toBe(1);
    expect(await count(`SELECT COUNT(*) AS n FROM memories WHERE user_id = ? AND topic = 'race' AND status = 'active'`, u.id)).toBe(1);
  });

  it('the database itself refuses a second active row', async () => {
    const u = await newUser();
    const repo = new MemoryRepo(DB, u.id);
    await repo.upsert({ topic: 'p', title: 'A', content: '1', tags: [] }, actor);
    await expect(
      DB.prepare(
        `INSERT INTO memories (id, user_id, topic, title, content, tags, source_agent, status, created_at, updated_at) VALUES ('mem_dupe', ?, 'p', 'A', 'x', '[]', 'x', 'active', 1, 1)`,
      )
        .bind(u.id)
        .run(),
    ).rejects.toThrow(/UNIQUE/);
  });
});

// ---------------------------------------------------------------------------
describe('M3 / L1 / L12: search', () => {
  it('scopes FTS to the caller and never matches the user id column', async () => {
    const a = await newUser();
    const b = await newUser();
    const ra = new MemoryRepo(DB, a.id);
    await ra.upsert({ topic: 'x', title: 'deployment notes', content: 'uses wrangler deploy', tags: [] }, actor);
    await new MemoryRepo(DB, b.id).upsert({ topic: 'x', title: 'deployment notes', content: 'uses wrangler deploy too', tags: [] }, actor);
    const found = await ra.search('wrangler', { limit: 10 });
    expect(found.memories).toHaveLength(1);
    expect((await ra.search(a.id.slice(0, 12), { limit: 10 })).memories).toEqual([]);
    expect((await ra.search('usr', { limit: 10 })).memories).toEqual([]);
  });

  it('rejects control characters in MCP queries as a validation error, and the console strips them', async () => {
    const u = await newUser();
    const r = await callTool('memory_search', { query: 'abc\u0000def' }, new MemoryRepo(DB, u.id), actor);
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toMatch(/control characters/);
    const l = await login('nulq');
    const c = await fetchW('/api/memories?q=abc%00def', { headers: { Cookie: l.cookie } });
    expect(c.status).toBe(200);
  });

  it('normalizes stored text so half-width queries find full-width content', async () => {
    const u = await newUser();
    const repo = new MemoryRepo(DB, u.id);
    const t = (await callTool('memory_upsert', { topic: 'nf', title: 'ＡＰＩ 版本', content: '使用 ＶＥＲＳＩＯＮ２ 接口' }, repo, actor)) as unknown as { structuredContent: { id: string } };
    const m = await repo.get(t.structuredContent.id);
    expect(m!.title).toBe('API 版本');
    expect(m!.content).toBe('使用 VERSION2 接口');
    // Chinese punctuation is kept as written.
    const p = (await callTool('memory_upsert', { topic: 'nf', title: '标点', content: '短句；少形容词，（例子）：好。' }, repo, actor)) as unknown as { structuredContent: { id: string } };
    expect((await repo.get(p.structuredContent.id))!.content).toBe('短句；少形容词，（例子）：好。');
    expect((await repo.search('VERSION2', { limit: 5 })).memories).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
describe('L2 / L3 / L13: protocol and routing hardening', () => {
  it('DELETE /api/session without a session is 401, not 500', async () => {
    const r = await fetchW('/api/session', { method: 'DELETE' });
    expect(r.status).toBe(401);
  });

  it('refuses a batched initialize and a null id', async () => {
    const u = await newUser();
    const t = await bearer(u.id);
    const batch = await fetchW('/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' },
      body: JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'x' } } }]),
    });
    const out = (await batch.json()) as { error: { code: number } }[];
    expect(out[0]!.error.code).toBe(-32600);
    expect(batch.headers.get('Mcp-Session-Id')).toBeNull();
    const nul = await rpc(t, { jsonrpc: '2.0', id: null, method: 'ping' });
    expect(nul.status).toBe(400);
    expect(((await nul.json()) as { error: { code: number } }).error.code).toBe(-32600);
  });

  it('requires PKCE on /authorize for every client', async () => {
    const l = await login('pkce');
    const reg = await fetchW('/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_name: 'Confidential', redirect_uris: ['https://app.example.com/cb'], grant_types: ['authorization_code'], response_types: ['code'] }),
    });
    const clientId = ((await reg.json()) as { client_id: string }).client_id;
    const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: 'https://app.example.com/cb', scope: 'memory', state: 's' });
    const r = await fetchW(`/authorize?${q}`, { headers: { Cookie: l.cookie }, redirect: 'manual' });
    expect(r.status).toBe(400);
    expect(await r.text()).toMatch(/PKCE/);
  });
});

// ---------------------------------------------------------------------------
describe('M5 / L6 / L7: write cost and small fixes', () => {
  it('writes last_used_at at most once per window for the same client', async () => {
    const u = await newUser();
    const t = new TokenRepo(DB, u.id);
    const { row } = await t.create('c');
    const now = Date.now();
    expect(await t.touch(row.id, 'Cursor', now)).toBe(true);
    const fresh = (await t.get(row.id))!;
    expect(await t.touch(row.id, 'Cursor', now + 1000, fresh)).toBe(false);
    expect(await t.touch(row.id, 'Cursor', now + 1000)).toBe(false);
    expect(await t.touch(row.id, 'Codex', now + 2000, fresh)).toBe(true);
    expect(await t.touch(row.id, 'Codex', now + LIMITS.touchEveryMs + 5000, (await t.get(row.id))!)).toBe(true);
  });

  it('memory_brief structured content lists at most 8 topics', async () => {
    const u = await newUser();
    const repo = new MemoryRepo(DB, u.id);
    for (let i = 0; i < 12; i++) await repo.upsert({ topic: `topic-${i}`, title: 't', content: 'c', tags: [] }, actor);
    const r = (await callTool('memory_brief', {}, repo, actor)) as unknown as { structuredContent: { topics: unknown[]; topic_count: number } };
    expect(r.structuredContent.topics.length).toBe(8);
    expect(r.structuredContent.topic_count).toBe(12);
  });

  it('keys IPv6 clients by /64', () => {
    expect(ipKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2::/64');
    expect(ipKey('2001:db8:1:2::1')).toBe('2001:db8:1:2::/64');
    expect(ipKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(ipKey('203.0.113.9')).toBe('203.0.113.9');
    expect(ipKey(null)).toBe('local');
  });

  it('delete events keep the topic but not the title (L11)', async () => {
    const u = await newUser();
    const repo = new MemoryRepo(DB, u.id);
    const m = (await repo.upsert({ topic: 'p', title: 'embarrassing title', content: 'x', tags: [] }, actor)).memory;
    await repo.deleteByUser(m.id);
    const d = await DB.prepare(`SELECT detail FROM audit_logs WHERE user_id = ? AND action = 'delete_by_user'`).bind(u.id).first<{ detail: string }>();
    expect(d!.detail).not.toContain('embarrassing');
  });
});
