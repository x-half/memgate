/**
 * Console REST API. Read-only access to memories plus account management.
 * There is deliberately NO endpoint that creates or edits memory content:
 * memories are written only by AI agents through /mcp.
 */
import { Hono } from 'hono';
import { devLoginEnabled, githubConfigured } from '../auth/routes';
import { reviewLoginEnabled } from '../auth/review';
import { clearSessionCookie, csrfRefusal, loadSession, type AppEnv } from '../auth/session';
import { LIMITS } from '../lib/limits';
import { MEMORY_ID_RE, TOPIC_RE } from '../lib/validation';
import { SERVER_INFO } from '../mcp/handler';
import { AuditRepo, MemoryRepo, rateLimitHit, RepoError, TokenRepo, UserRepo, type Memory, type TokenRow } from '../repo';
import { toMarkdown } from './export';

export const api = new Hono<AppEnv>();

api.use('*', async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
});

api.get('/config', async (c) =>
  c.json({
    version: SERVER_INFO.version,
    publicUrl: c.env.PUBLIC_URL,
    mcpUrl: `${c.env.PUBLIC_URL}/mcp`,
    repoUrl: c.env.REPO_URL ?? 'https://github.com/x-half/memgate',
    github: githubConfigured(c.env),
    devLogin: devLoginEnabled(c.env),
    reviewLogin: await reviewLoginEnabled(c.env),
  }),
);

// Everything below requires a session; mutating verbs (POST/PUT/PATCH/DELETE) also require CSRF.
api.use('*', async (c, next) => {
  // Exact paths only: these two routes are public (GET) and answer by themselves.
  if ((c.req.path === '/api/config' || c.req.path === '/api/session') && c.req.method === 'GET') return next();
  const s = await loadSession(c);
  if (!s) return c.json({ error: 'unauthorized', message: 'Sign in required' }, 401);
  c.set('session', s);
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    const refusal = csrfRefusal(c);
    if (refusal) return c.json({ error: 'forbidden', message: refusal }, 403);
  }
  await next();
});

/** Per-user limit on console writes. */
async function consoleWriteAllowed(c: { env: AppEnv['Bindings'] }, userId: string) {
  return (await rateLimitHit(c.env.DB, `console:${userId}`, LIMITS.consoleWritesPerMinute)).ok;
}

const publicUser = (u: AppEnv['Variables']['session']['user']) => ({
  id: u.id,
  login: u.github_login,
  name: u.display_name,
  avatarUrl: u.avatar_url,
  createdAt: u.created_at,
});

/** Always 200: lets the SPA learn whether it is signed in without a failed request. */
api.get('/session', async (c) => {
  const s = await loadSession(c);
  if (!s) return c.json({ user: null, csrfToken: null, stats: null });
  const stats = await new MemoryRepo(c.env.DB, s.user.id).stats();
  return c.json({ user: publicUser(s.user), csrfToken: s.csrfToken, stats });
});

api.get('/me', async (c) => {
  const s = c.get('session');
  const stats = await new MemoryRepo(c.env.DB, s.user.id).stats();
  return c.json({ user: publicUser(s.user), csrfToken: s.csrfToken, stats });
});

const encodeCursor = (m: { t: number; id: string }) => btoa(`${m.t}:${m.id}`).replace(/=+$/, '');
function decodeCursor(v: string | undefined): { t: number; id: string } | undefined {
  if (!v) return undefined;
  try {
    const [t, id] = atob(v).split(':');
    if (!t || !id || !/^\d+$/.test(t) || id.length > 64) return undefined;
    return { t: Number(t), id };
  } catch {
    return undefined;
  }
}

const memoryJson = (m: Memory) => ({ ...m });

api.get('/memories', async (c) => {
  const s = c.get('session');
  const repo = new MemoryRepo(c.env.DB, s.user.id);
  const status = c.req.query('status') === 'archived' ? 'archived' : 'active';
  const topicQ = c.req.query('topic');
  const topic = topicQ && TOPIC_RE.test(topicQ) ? topicQ : undefined;
  // eslint-disable-next-line no-control-regex
  const q = (c.req.query('q') ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, LIMITS.queryMax);
  const limit = Math.min(Math.max(Number(c.req.query('limit')) || 30, 1), 100);
  if (q) {
    const { memories } = await repo.search(q, { topic, limit: 100, status });
    return c.json({ memories: memories.map(memoryJson), nextCursor: null });
  }
  const memories = await repo.list({ topic, status, limit: limit + 1, before: decodeCursor(c.req.query('cursor')) });
  const page = memories.slice(0, limit);
  const last = page[page.length - 1];
  return c.json({
    memories: page.map(memoryJson),
    nextCursor: memories.length > limit && last ? encodeCursor({ t: last.updated_at, id: last.id }) : null,
  });
});

api.delete('/memories/:id', async (c) => {
  const s = c.get('session');
  const id = c.req.param('id');
  if (!MEMORY_ID_RE.test(id)) return c.json({ error: 'not_found' }, 404);
  if (!(await consoleWriteAllowed(c, s.user.id))) return c.json({ error: 'rate_limited' }, 429);
  const ok = await new MemoryRepo(c.env.DB, s.user.id).deleteByUser(id);
  return ok ? c.json({ ok: true }) : c.json({ error: 'not_found' }, 404);
});

api.get('/topics', async (c) => {
  const s = c.get('session');
  const repo = new MemoryRepo(c.env.DB, s.user.id);
  const [active, archived, stats] = await Promise.all([repo.topics('active'), repo.topics('archived'), repo.stats()]);
  return c.json({ topics: active, archivedTopics: archived, stats });
});

api.get('/export', async (c) => {
  const s = c.get('session');
  const memories = await new MemoryRepo(c.env.DB, s.user.id).exportAll();
  const date = new Date().toISOString().slice(0, 10);
  if (c.req.query('format') === 'md') {
    return new Response(toMarkdown(memories, s.user.github_login ?? s.user.id), {
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Disposition': `attachment; filename="memgate-export-${date}.md"`,
        'Cache-Control': 'no-store',
      },
    });
  }
  const body = JSON.stringify(
    {
      format: 'memgate-export',
      version: 1,
      exported_at: new Date().toISOString(),
      account: s.user.github_login,
      memories: memories.map((m) => ({
        ...m,
        created_at: new Date(m.created_at).toISOString(),
        updated_at: new Date(m.updated_at).toISOString(),
      })),
    },
    null,
    2,
  );
  return new Response(body, {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="memgate-export-${date}.json"`,
      'Cache-Control': 'no-store',
    },
  });
});

const tokenJson = (t: TokenRow, clients: { name: string; at: number }[] = []) => ({
  id: t.id,
  kind: t.kind,
  name: t.name,
  prefix: t.token_prefix,
  lastClient: t.last_client,
  lastUsedAt: t.last_used_at,
  revokedAt: t.revoked_at,
  createdAt: t.created_at,
  /** AIs that used this credential, most recent first (from audit + MCP sessions). */
  clients,
});

/** tokenIds of every OAuth grant the user currently holds, or null if the listing failed. */
async function liveGrantTokenIds(env: AppEnv['Bindings'], userId: string): Promise<Set<string> | null> {
  try {
    const ids = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await env.OAUTH_PROVIDER.listUserGrants(userId, { cursor });
      for (const g of page.items) if (typeof g.metadata?.tokenId === 'string') ids.add(g.metadata.tokenId);
      cursor = page.cursor;
    } while (cursor);
    return ids;
  } catch (e) {
    console.error('listUserGrants failed', e);
    return null;
  }
}

api.get('/tokens', async (c) => {
  const s = c.get('session');
  const repo = new TokenRepo(c.env.DB, s.user.id);
  let tokens = await repo.list();
  // Reconcile OAuth rows whose grant ended outside the console (re-auth, code replay, expiry).
  // Listing grants is a KV list (1,000/day on the free plan), so it only runs when the user has
  // a live OAuth row past the grace window, and at most once per oauthReconcileEveryMs.
  const now = Date.now();
  const candidates = tokens.some((t) => t.kind === 'oauth' && !t.revoked_at && t.created_at < now - LIMITS.oauthReconcileGraceMs);
  if (candidates && (await rateLimitHit(c.env.DB, `reconcile:${s.user.id}`, 1, LIMITS.oauthReconcileEveryMs)).ok) {
    const live = await liveGrantTokenIds(c.env, s.user.id);
    if (live && (await repo.reconcileOAuth(live)).length) tokens = await repo.list();
  }
  const clients = await repo.clientsByToken();
  return c.json({ tokens: tokens.map((t) => tokenJson(t, clients.get(t.id))) });
});

api.post('/tokens', async (c) => {
  const s = c.get('session');
  const body = (await c.req.json().catch(() => ({}))) as { name?: unknown };
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  // eslint-disable-next-line no-control-regex
  if (!name || [...name].length > 48 || /[\u0000-\u001F\u007F]/.test(name)) {
    return c.json({ error: 'invalid', message: 'Name must be 1–48 characters' }, 400);
  }
  if (!(await consoleWriteAllowed(c, s.user.id))) return c.json({ error: 'rate_limited' }, 429);
  try {
    const { token, row } = await new TokenRepo(c.env.DB, s.user.id).create(name);
    return c.json({ token, info: tokenJson(row) }, 201);
  } catch (e) {
    if (e instanceof RepoError) return c.json({ error: e.code, message: e.message }, 400);
    throw e;
  }
});

/** Best effort: revoke OAuth grants issued for a console token row (or all of a user's grants). Never throws. */
async function revokeOAuthGrants(env: AppEnv['Bindings'], userId: string, tokenId?: string): Promise<void> {
  try {
    let cursor: string | undefined;
    do {
      const page = await env.OAUTH_PROVIDER.listUserGrants(userId, { cursor });
      for (const g of page.items) {
        if (!tokenId || g.metadata?.tokenId === tokenId) await env.OAUTH_PROVIDER.revokeGrant(g.id, userId).catch((e) => console.error('revokeGrant failed', e));
      }
      cursor = page.cursor;
    } while (cursor);
  } catch (e) {
    console.error('revokeOAuthGrants failed (D1 revocation already in force)', e);
  }
}

api.delete('/tokens/:id', async (c) => {
  const s = c.get('session');
  const repo = new TokenRepo(c.env.DB, s.user.id);
  const id = c.req.param('id');
  if (!(await consoleWriteAllowed(c, s.user.id))) return c.json({ error: 'rate_limited' }, 429);
  const row = await repo.revoke(id);
  if (!row) return c.json({ error: 'not_found' }, 404);
  // D1 is authoritative: /mcp and token refresh re-check the row, so the revocation is already in
  // force. Removing the KV grants is clean-up and must not turn a done revocation into a 500.
  if (row.kind === 'oauth') c.executionCtx.waitUntil(revokeOAuthGrants(c.env, s.user.id, row.id));
  return c.json({ ok: true, info: tokenJson(row) });
});

api.get('/audit', async (c) => {
  const s = c.get('session');
  const limit = Math.min(Math.max(Number(c.req.query('limit')) || 50, 1), 200);
  const rows = await new AuditRepo(c.env.DB, s.user.id).list({ limit: limit + 1, before: decodeCursor(c.req.query('cursor')) });
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return c.json({
    events: page.map((r) => {
      let detail: Record<string, unknown> | null = null;
      try {
        detail = r.detail ? JSON.parse(r.detail) : null;
      } catch {
        detail = null;
      }
      return { id: r.id, action: r.action, clientName: r.client_name, tokenId: r.token_id, memoryId: r.memory_id, detail, createdAt: r.created_at };
    }),
    nextCursor: rows.length > limit && last ? encodeCursor({ t: last.created_at, id: last.id }) : null,
  });
});

api.delete('/account', async (c) => {
  const s = c.get('session');
  const body = (await c.req.json().catch(() => ({}))) as { confirm?: unknown };
  const expected = s.user.github_login ?? s.user.id;
  if (body.confirm !== expected) return c.json({ error: 'invalid', message: `Type ${expected} to confirm` }, 400);
  // Delete in D1 first (chunked; interrupted runs can be repeated). Without the D1 rows no OAuth
  // grant can reach /mcp or refresh, so KV clean-up is best effort and never blocks deletion.
  await new UserRepo(c.env.DB).deleteAccount(s.user.id);
  c.executionCtx.waitUntil(revokeOAuthGrants(c.env, s.user.id));
  clearSessionCookie(c);
  return c.json({ ok: true });
});

api.all('*', (c) => c.json({ error: 'not_found' }, 404));
