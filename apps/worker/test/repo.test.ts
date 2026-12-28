import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { LIMITS } from '../src/lib/limits';
import { AuditRepo, MemoryRepo, RepoError, resolveBearerToken, TokenRepo, UserRepo, rateLimitHit } from '../src/repo';

const DB = (env as unknown as { DB: D1Database }).DB;
let n = 0;
async function newUser(prefix = 'u') {
  n++;
  return new UserRepo(DB).upsertExternal({ githubId: `test:${prefix}${n}:${crypto.randomUUID()}`, login: `${prefix}${n}`, name: null, email: null, avatarUrl: null });
}
const actor = { tokenId: 'tok_test', clientName: 'vitest' };
const mem = (o: Partial<{ topic: string; title: string; content: string; tags: string[]; id: string }> = {}) => ({
  topic: 'work-prefs',
  title: 'Editor',
  content: 'Uses Neovim with LazyVim',
  tags: [] as string[],
  ...o,
});

describe('tenant isolation', () => {
  it('user B cannot read, update, archive, delete or find user A’s memory', async () => {
    const a = await newUser('a');
    const b = await newUser('b');
    const ra = new MemoryRepo(DB, a.id);
    const rb = new MemoryRepo(DB, b.id);
    const { memory } = await ra.upsert(mem({ content: '机密项目代号：蓝鲸计划' }), actor);

    expect(await rb.get(memory.id)).toBeNull();
    await expect(rb.upsert(mem({ id: memory.id, content: 'hijacked' }), actor)).rejects.toThrowError(RepoError);
    await expect(rb.archive(memory.id, 'x', actor)).rejects.toThrowError(/No memory/);
    expect(await rb.deleteByUser(memory.id)).toBe(false);
    expect((await rb.search('蓝鲸计划', { limit: 20 })).memories).toEqual([]);
    expect((await rb.search('蓝鲸', { limit: 20 })).memories).toEqual([]);
    expect(await rb.readTopic('work-prefs')).toEqual({ memories: [], total: 0 });
    expect(await rb.exportAll()).toEqual([]);
    expect(await rb.topics()).toEqual([]);

    const still = await ra.get(memory.id);
    expect(still?.content).toBe('机密项目代号：蓝鲸计划');
    expect(still?.status).toBe('active');
    // B's failed attempts left no audit entries in A's or B's log.
    expect((await new AuditRepo(DB, b.id).list({ limit: 10 })).length).toBe(0);
    expect((await new AuditRepo(DB, a.id).list({ limit: 10 })).length).toBe(1);
  });

  it('upsert with an unknown id errors instead of creating', async () => {
    const a = await newUser();
    const r = new MemoryRepo(DB, a.id);
    await expect(r.upsert(mem({ id: 'mem_0000000000000000000000' }), actor)).rejects.toThrowError(/No memory with id/);
    expect(await r.countActive()).toBe(0);
  });

  it('repositories refuse to be built without a user', () => {
    expect(() => new MemoryRepo(DB, '')).toThrow();
    expect(() => new TokenRepo(DB, '')).toThrow();
  });
});

describe('memories', () => {
  it('upserts by id, dedupes by topic+title, archives and audits', async () => {
    const u = await newUser();
    const r = new MemoryRepo(DB, u.id);
    const c = await r.upsert(mem(), actor);
    expect(c.op).toBe('create');
    const same = await r.upsert(mem({ content: 'Switched to Helix' }), { tokenId: 't2', clientName: 'Cursor' });
    expect(same.op).toBe('update');
    expect(same.memory.id).toBe(c.memory.id);
    expect(same.memory.source_agent).toBe('Cursor');
    const byId = await r.upsert(mem({ id: c.memory.id, title: 'Editor choice', content: 'Helix' }), actor);
    expect(byId.memory.title).toBe('Editor choice');
    expect(await r.countActive()).toBe(1);

    await r.archive(c.memory.id, 'outdated', actor);
    expect(await r.countActive()).toBe(0);
    expect((await r.search('Helix', { limit: 5 })).memories).toEqual([]);
    expect((await r.search('Helix', { limit: 5, status: 'archived' })).memories.length).toBe(1);

    const revived = await r.upsert(mem({ id: c.memory.id, content: 'Back to Neovim' }), actor);
    expect(revived.reactivated).toBe(true);

    const actions = (await new AuditRepo(DB, u.id).list({ limit: 10 })).map((e) => e.action);
    expect(actions.sort()).toEqual(['archive', 'upsert', 'upsert', 'upsert', 'upsert'].sort());
  });

  it('enforces the per-user active memory cap', async () => {
    const u = await newUser();
    const r = new MemoryRepo(DB, u.id);
    // Seed directly to the cap, then one more through the repository must fail.
    // Seed directly to the cap, then one more through the repository must fail.
    const uniq = Array.from({ length: LIMITS.activeMemoriesPerUser }, (_, i) =>
      DB.prepare(
        `INSERT INTO memories (id, user_id, topic, title, content, tags, source_agent, created_at, updated_at) VALUES (?, ?, 'bulk', ?, 'x', '[]', 'seed', 1, 1)`,
      ).bind(`mem_${u.id.slice(4, 14)}${String(i).padStart(12, '0')}`, u.id, `t${i}`),
    );
    for (let i = 0; i < uniq.length; i += 500) await DB.batch(uniq.slice(i, i + 500));
    await expect(r.upsert(mem({ topic: 'new', title: 'one more' }), actor)).rejects.toThrowError(/limit/);
  });
});

describe('Chinese full-text search', () => {
  it('finds 2-character and ≥3-character Chinese queries, mixed text and tags', async () => {
    const u = await newUser();
    const r = new MemoryRepo(DB, u.id);
    await r.upsert(mem({ topic: 'food', title: '咖啡偏好', content: '喜欢燕麦拿铁，不加糖；下午不喝咖啡。', tags: ['饮食'] }), actor);
    await r.upsert(mem({ topic: 'work', title: '部署流程', content: 'Deploy via wrangler to Cloudflare Workers; 先跑测试再发布。' }), actor);
    await r.upsert(mem({ topic: 'family', title: '家人', content: '妹妹在杭州读大学。' }), actor);

    const two = await r.search('咖啡', { limit: 5 });
    expect(two.memories.map((m) => m.title)).toEqual(['咖啡偏好']);
    const three = await r.search('燕麦拿铁', { limit: 5 });
    expect(three.memories.map((m) => m.title)).toEqual(['咖啡偏好']);
    const mixed = await r.search('wrangler 测试', { limit: 5 });
    expect(mixed.memories.map((m) => m.title)).toEqual(['部署流程']);
    const english = await r.search('cloudflare', { limit: 5 });
    expect(english.memories.map((m) => m.title)).toEqual(['部署流程']);
    const tag = await r.search('饮食', { limit: 5 });
    expect(tag.memories.map((m) => m.title)).toEqual(['咖啡偏好']);
    const sentence = await r.search('我妹妹在哪个城市读书', { limit: 5 });
    expect(sentence.memories.map((m) => m.title)).toContain('家人');
    const topicFiltered = await r.search('咖啡', { topic: 'work', limit: 5 });
    expect(topicFiltered.memories).toEqual([]);
  });

  it('treats FTS operators and LIKE wildcards in queries as plain text', async () => {
    const u = await newUser();
    const r = new MemoryRepo(DB, u.id);
    await r.upsert(mem({ title: 'progress', content: 'Coverage is 95% done_now' }), actor);
    for (const q of ['"', 'NEAR(', 'a OR b', '*', 'title:x', ')', '-', '^foo', 'AND', '%', '_']) {
      await expect(r.search(q, { limit: 5 })).resolves.toBeDefined();
    }
    expect((await r.search('%', { limit: 5 })).memories.length).toBe(1);
    expect((await r.search('_', { limit: 5 })).memories.length).toBe(1);
    expect((await r.search('x%', { limit: 5 })).memories.length).toBe(0);
  });

  it('keeps the FTS index in sync on update and delete', async () => {
    const u = await newUser();
    const r = new MemoryRepo(DB, u.id);
    const { memory } = await r.upsert(mem({ content: '旧内容：使用 npm 管理依赖' }), actor);
    await r.upsert(mem({ id: memory.id, content: '新内容：改用 pnpm workspaces' }), actor);
    expect((await r.search('使用 npm', { limit: 5 })).memories).toEqual([]);
    expect((await r.search('pnpm', { limit: 5 })).memories.length).toBe(1);
    await r.deleteByUser(memory.id);
    expect((await r.search('pnpm', { limit: 5 })).memories).toEqual([]);
  });
});

describe('agent tokens', () => {
  it('stores only the hash, resolves, and stops resolving after revoke', async () => {
    const u = await newUser();
    const t = new TokenRepo(DB, u.id);
    const { token, row } = await t.create('MacBook Cursor');
    expect(row.token_prefix).toBe(token.slice(0, 10));
    const raw = await DB.prepare('SELECT * FROM agent_tokens WHERE id = ?').bind(row.id).first<Record<string, unknown>>();
    expect(JSON.stringify(raw)).not.toContain(token);
    expect((await resolveBearerToken(DB, token))?.user_id).toBe(u.id);
    expect(await resolveBearerToken(DB, token + 'x')).toBeNull();
    await t.revoke(row.id);
    expect(await resolveBearerToken(DB, token)).toBeNull();
    // Another user cannot revoke or see it.
    const other = await newUser();
    expect(await new TokenRepo(DB, other.id).revoke(row.id)).toBeNull();
    expect(await new TokenRepo(DB, other.id).list()).toEqual([]);
  });

  it('keeps one oauth row per client and re-activates it', async () => {
    const u = await newUser();
    const t = new TokenRepo(DB, u.id);
    const a = await t.upsertOAuth('client-1', 'Claude');
    await t.revoke(a.id);
    const b = await t.upsertOAuth('client-1', 'Claude');
    expect(b.id).toBe(a.id);
    expect(b.revoked_at).toBeNull();
    expect((await t.list()).filter((r) => r.kind === 'oauth').length).toBe(1);
  });
});

describe('audit log is append-only', () => {
  it('refuses UPDATE and DELETE, but account deletion wipes everything', async () => {
    const u = await newUser();
    const r = new MemoryRepo(DB, u.id);
    await r.upsert(mem({ content: 'xyzzyplugh marker' }), actor);
    await new TokenRepo(DB, u.id).create('x');
    await expect(DB.prepare(`UPDATE audit_logs SET action = 'x' WHERE user_id = ?`).bind(u.id).run()).rejects.toThrow(/append-only/);
    await expect(DB.prepare(`DELETE FROM audit_logs WHERE user_id = ?`).bind(u.id).run()).rejects.toThrow(/append-only/);

    await new UserRepo(DB).deleteAccount(u.id);
    for (const table of ['memories', 'agent_tokens', 'audit_logs', 'sessions', 'mcp_sessions']) {
      const c = await DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`).bind(u.id).first<{ n: number }>();
      expect(c?.n, table).toBe(0);
    }
    expect(await new UserRepo(DB).get(u.id)).toBeNull();
    const fts = await DB.prepare(`SELECT COUNT(*) AS n FROM memories_fts WHERE memories_fts MATCH '"xyzzyplugh"'`).first<{ n: number }>();
    expect(fts?.n).toBe(0);
    const purge = await DB.prepare(`SELECT COUNT(*) AS n FROM user_purge`).first<{ n: number }>();
    expect(purge?.n).toBe(0);
  });
});

describe('rate limiting', () => {
  it('allows up to the limit per window', async () => {
    const key = `test:${crypto.randomUUID()}`;
    const now = 1_000_000_000_000;
    for (let i = 0; i < 3; i++) expect((await rateLimitHit(DB, key, 3, 60_000, now)).ok).toBe(true);
    expect((await rateLimitHit(DB, key, 3, 60_000, now)).ok).toBe(false);
    expect((await rateLimitHit(DB, key, 3, 60_000, now + 60_000)).ok).toBe(true);
  });
});
