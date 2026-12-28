/**
 * Repository layer. Every tenant-scoped repository is constructed with a userId and binds it
 * into EVERY statement it runs (WHERE user_id = ?). Nothing outside this file writes SQL
 * against tenant tables, so cross-tenant access cannot be expressed by callers.
 */
import { generateAgentToken, hashToken, newId, randomBase62, sha256Hex } from './lib/crypto';
import { LIMITS } from './lib/limits';
import { planSearch } from './lib/search';
import type { UpsertInput } from './lib/validation';

export class RepoError extends Error {
  constructor(
    public code: 'not_found' | 'limit' | 'conflict' | 'invalid',
    message: string,
  ) {
    super(message);
  }
}

export interface MemoryRow {
  id: string;
  user_id: string;
  topic: string;
  title: string;
  content: string;
  tags: string;
  source_agent: string;
  token_id: string | null;
  session_id: string | null;
  status: 'active' | 'archived';
  archived_reason: string | null;
  created_at: number;
  updated_at: number;
}

export interface Memory {
  id: string;
  topic: string;
  title: string;
  content: string;
  tags: string[];
  source_agent: string;
  session_id: string | null;
  status: 'active' | 'archived';
  archived_reason: string | null;
  created_at: number;
  updated_at: number;
}

export function toMemory(r: MemoryRow): Memory {
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(r.tags);
    if (Array.isArray(parsed)) tags = parsed.filter((t) => typeof t === 'string');
  } catch {
    /* tolerate bad rows */
  }
  return {
    id: r.id,
    topic: r.topic,
    title: r.title,
    content: r.content,
    tags,
    source_agent: r.source_agent,
    session_id: r.session_id,
    status: r.status,
    archived_reason: r.archived_reason,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

/** Who performed a write: recorded on the memory and in the audit log. */
export interface Actor {
  tokenId: string;
  clientName: string;
}

const MEMORY_COLS =
  'id, user_id, topic, title, content, tags, source_agent, token_id, session_id, status, archived_reason, created_at, updated_at';

// ---------------------------------------------------------------------------
// Memories

export class MemoryRepo {
  constructor(
    private db: D1Database,
    readonly userId: string,
  ) {
    if (!userId) throw new Error('MemoryRepo requires a userId');
  }

  async get(id: string): Promise<Memory | null> {
    const row = await this.db
      .prepare(`SELECT ${MEMORY_COLS} FROM memories WHERE id = ? AND user_id = ?`)
      .bind(id, this.userId)
      .first<MemoryRow>();
    return row ? toMemory(row) : null;
  }

  async countActive(): Promise<number> {
    const r = await this.db
      .prepare(`SELECT COUNT(*) AS n FROM memories WHERE user_id = ? AND status = 'active'`)
      .bind(this.userId)
      .first<{ n: number }>();
    return r?.n ?? 0;
  }

  /**
   * Create or update. With `id`: the memory must belong to this user, otherwise not_found
   * (never creates). Without `id`: an active memory with the same topic + title is updated
   * instead of duplicated.
   */
  async upsert(input: UpsertInput, actor: Actor, now = Date.now()): Promise<{ memory: Memory; op: 'create' | 'update'; reactivated: boolean }> {
    let existing: Memory | null = null;
    if (input.id) {
      existing = await this.get(input.id);
      if (!existing) throw new RepoError('not_found', `No memory with id ${input.id} exists for this account. Omit id to create a new memory.`);
    } else {
      const row = await this.db
        .prepare(`SELECT ${MEMORY_COLS} FROM memories WHERE user_id = ? AND status = 'active' AND topic = ? AND title = ? LIMIT 1`)
        .bind(this.userId, input.topic, input.title)
        .first<MemoryRow>();
      existing = row ? toMemory(row) : null;
    }

    const tags = JSON.stringify(input.tags ?? []);
    const sessionId = input.session_id ?? null;

    if (existing) {
      const reactivated = existing.status === 'archived';
      if (reactivated && (await this.countActive()) >= LIMITS.activeMemoriesPerUser) {
        throw new RepoError('limit', capMessage());
      }
      const auditId = newId('aud');
      const detail = JSON.stringify({ op: 'update', topic: input.topic, title: input.title, reactivated: reactivated || undefined });
      const [upd] = await this.db.batch([
        this.db
          .prepare(
            `UPDATE memories SET topic = ?, title = ?, content = ?, tags = ?, source_agent = ?, token_id = ?,
               session_id = COALESCE(?, session_id), status = 'active', archived_reason = NULL, updated_at = ?
             WHERE id = ? AND user_id = ?`,
          )
          .bind(input.topic, input.title, input.content, tags, actor.clientName, actor.tokenId, sessionId, now, existing.id, this.userId),
        this.db
          .prepare(
            `INSERT INTO audit_logs (id, user_id, token_id, client_name, action, memory_id, detail, created_at)
             SELECT ?, ?, ?, ?, 'upsert', ?, ?, ? WHERE EXISTS (SELECT 1 FROM memories WHERE id = ? AND user_id = ?)`,
          )
          .bind(auditId, this.userId, actor.tokenId, actor.clientName, existing.id, detail, now, existing.id, this.userId),
      ]);
      if (!upd?.meta.changes) throw new RepoError('not_found', `No memory with id ${existing.id} exists for this account.`);
      const memory = await this.get(existing.id);
      return { memory: memory!, op: 'update', reactivated };
    }

    if ((await this.countActive()) >= LIMITS.activeMemoriesPerUser) throw new RepoError('limit', capMessage());
    const id = newId('mem');
    const detail = JSON.stringify({ op: 'create', topic: input.topic, title: input.title });
    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO memories (id, user_id, topic, title, content, tags, source_agent, token_id, session_id, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
        )
        .bind(id, this.userId, input.topic, input.title, input.content, tags, actor.clientName, actor.tokenId, sessionId, now, now),
      this.db
        .prepare(
          `INSERT INTO audit_logs (id, user_id, token_id, client_name, action, memory_id, detail, created_at)
           VALUES (?, ?, ?, ?, 'upsert', ?, ?, ?)`,
        )
        .bind(newId('aud'), this.userId, actor.tokenId, actor.clientName, id, detail, now),
    ]);
    const memory = await this.get(id);
    return { memory: memory!, op: 'create', reactivated: false };
  }

  async archive(id: string, reason: string | undefined, actor: Actor, now = Date.now()): Promise<Memory> {
    const existing = await this.get(id);
    if (!existing) throw new RepoError('not_found', `No memory with id ${id} exists for this account.`);
    if (existing.status === 'archived') return existing;
    const detail = JSON.stringify({ topic: existing.topic, title: existing.title, reason: reason || undefined });
    await this.db.batch([
      this.db
        .prepare(`UPDATE memories SET status = 'archived', archived_reason = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
        .bind(reason ?? null, now, id, this.userId),
      this.db
        .prepare(
          `INSERT INTO audit_logs (id, user_id, token_id, client_name, action, memory_id, detail, created_at)
           VALUES (?, ?, ?, ?, 'archive', ?, ?, ?)`,
        )
        .bind(newId('aud'), this.userId, actor.tokenId, actor.clientName, id, detail, now),
    ]);
    return (await this.get(id))!;
  }

  /** Hard delete by the human owner from the console. Audited as delete_by_user. */
  async deleteByUser(id: string, now = Date.now()): Promise<boolean> {
    const existing = await this.get(id);
    if (!existing) return false;
    const detail = JSON.stringify({ topic: existing.topic, title: existing.title });
    const [del] = await this.db.batch([
      this.db.prepare(`DELETE FROM memories WHERE id = ? AND user_id = ?`).bind(id, this.userId),
      this.db
        .prepare(
          `INSERT INTO audit_logs (id, user_id, token_id, client_name, action, memory_id, detail, created_at)
           VALUES (?, ?, 'console', 'console', 'delete_by_user', ?, ?, ?)`,
        )
        .bind(newId('aud'), this.userId, id, detail, now),
    ]);
    return (del?.meta.changes ?? 0) > 0;
  }

  /** Full-text search over this user's active memories. */
  async search(query: string, opts: { topic?: string; limit: number; status?: 'active' | 'archived' }): Promise<{ memories: Memory[]; terms: string[] }> {
    const plan = planSearch(query);
    const status = opts.status ?? 'active';
    const limit = Math.max(1, Math.min(opts.limit, 100));

    const likeSql = plan.likePatterns
      .map(() => `(m.title LIKE ? ESCAPE '\\' OR m.content LIKE ? ESCAPE '\\' OR m.tags LIKE ? ESCAPE '\\' OR m.topic LIKE ? ESCAPE '\\')`)
      .join(' AND ');
    const likeBinds = plan.likePatterns.flatMap((p) => [p, p, p, p]);
    const topicSql = opts.topic ? ' AND m.topic = ?' : '';
    const topicBind = opts.topic ? [opts.topic] : [];

    const runFts = async (match: string) => {
      const sql = `SELECT ${MEMORY_COLS.split(', ').map((c) => 'm.' + c).join(', ')}
        FROM memories_fts JOIN memories m ON m.seq = memories_fts.rowid
        WHERE memories_fts MATCH ? AND m.user_id = ? AND m.status = ?${topicSql}${likeSql ? ' AND ' + likeSql : ''}
        ORDER BY bm25(memories_fts, 2.0, 4.0, 1.0, 2.0), m.updated_at DESC
        LIMIT ?`;
      const res = await this.db
        .prepare(sql)
        .bind(match, this.userId, status, ...topicBind, ...likeBinds, limit)
        .all<MemoryRow>();
      return res.results.map(toMemory);
    };

    if (plan.ftsAnd) {
      let rows = await runFts(plan.ftsAnd);
      if (!rows.length && plan.ftsOr) rows = await runFts(plan.ftsOr);
      if (!rows.length && plan.ftsFuzzy) rows = await runFts(plan.ftsFuzzy);
      if (!rows.length && plan.bigramPatterns.length >= 2) rows = await this.bigramSearch(plan.bigramPatterns, status, opts.topic, limit);
      return { memories: rows, terms: plan.terms };
    }
    if (!likeSql) return { memories: [], terms: plan.terms };
    const res = await this.db
      .prepare(
        `SELECT ${MEMORY_COLS.split(', ').map((c) => 'm.' + c).join(', ')} FROM memories m
         WHERE m.user_id = ? AND m.status = ?${topicSql} AND ${likeSql}
         ORDER BY m.updated_at DESC LIMIT ?`,
      )
      .bind(this.userId, status, ...topicBind, ...likeBinds, limit)
      .all<MemoryRow>();
    return { memories: res.results.map(toMemory), terms: plan.terms };
  }

  /**
   * Last resort for natural-language CJK questions: score each memory by how many of the
   * query's bigrams it contains and keep those matching at least two.
   */
  private async bigramSearch(patterns: string[], status: string, topic: string | undefined, limit: number): Promise<Memory[]> {
    const score = patterns.map(() => `((m.title LIKE ? ESCAPE '\\') + (m.content LIKE ? ESCAPE '\\') + (m.tags LIKE ? ESCAPE '\\') > 0)`).join(' + ');
    const binds = patterns.flatMap((p) => [p, p, p]);
    const min = Math.min(2, patterns.length);
    const res = await this.db
      .prepare(
        `SELECT * FROM (SELECT ${MEMORY_COLS.split(', ').map((c) => 'm.' + c).join(', ')}, (${score}) AS score FROM memories m
           WHERE m.user_id = ? AND m.status = ?${topic ? ' AND m.topic = ?' : ''})
         WHERE score >= ? ORDER BY score DESC, updated_at DESC LIMIT ?`,
      )
      .bind(...binds, this.userId, status, ...(topic ? [topic] : []), min, limit)
      .all<MemoryRow>();
    return res.results.map(toMemory);
  }

  async readTopic(topic: string, limit: number = LIMITS.readTopicMax): Promise<{ memories: Memory[]; total: number }> {
    const [rows, count] = await this.db.batch<MemoryRow | { n: number }>([
      this.db
        .prepare(`SELECT ${MEMORY_COLS} FROM memories WHERE user_id = ? AND status = 'active' AND topic = ? ORDER BY updated_at DESC LIMIT ?`)
        .bind(this.userId, topic, limit),
      this.db.prepare(`SELECT COUNT(*) AS n FROM memories WHERE user_id = ? AND status = 'active' AND topic = ?`).bind(this.userId, topic),
    ]);
    return {
      memories: (rows!.results as MemoryRow[]).map(toMemory),
      total: (count!.results[0] as { n: number })?.n ?? 0,
    };
  }

  async topics(status: 'active' | 'archived' = 'active'): Promise<{ topic: string; count: number; updated_at: number }[]> {
    const res = await this.db
      .prepare(
        `SELECT topic, COUNT(*) AS count, MAX(updated_at) AS updated_at FROM memories
         WHERE user_id = ? AND status = ? GROUP BY topic ORDER BY updated_at DESC`,
      )
      .bind(this.userId, status)
      .all<{ topic: string; count: number; updated_at: number }>();
    return res.results;
  }

  async recent(limit: number): Promise<Memory[]> {
    const res = await this.db
      .prepare(`SELECT ${MEMORY_COLS} FROM memories WHERE user_id = ? AND status = 'active' ORDER BY updated_at DESC LIMIT ?`)
      .bind(this.userId, limit)
      .all<MemoryRow>();
    return res.results.map(toMemory);
  }

  /** Console listing with keyset pagination on (updated_at, id). */
  async list(opts: { topic?: string; status: 'active' | 'archived'; limit: number; before?: { t: number; id: string } }): Promise<Memory[]> {
    const where = ['user_id = ?', 'status = ?'];
    const binds: unknown[] = [this.userId, opts.status];
    if (opts.topic) {
      where.push('topic = ?');
      binds.push(opts.topic);
    }
    if (opts.before) {
      where.push('(updated_at < ? OR (updated_at = ? AND id < ?))');
      binds.push(opts.before.t, opts.before.t, opts.before.id);
    }
    const res = await this.db
      .prepare(`SELECT ${MEMORY_COLS} FROM memories WHERE ${where.join(' AND ')} ORDER BY updated_at DESC, id DESC LIMIT ?`)
      .bind(...binds, opts.limit)
      .all<MemoryRow>();
    return res.results.map(toMemory);
  }

  async exportAll(): Promise<Memory[]> {
    const res = await this.db
      .prepare(`SELECT ${MEMORY_COLS} FROM memories WHERE user_id = ? ORDER BY topic ASC, updated_at DESC`)
      .bind(this.userId)
      .all<MemoryRow>();
    return res.results.map(toMemory);
  }

  async stats(): Promise<{ active: number; archived: number; topics: number }> {
    const r = await this.db
      .prepare(
        `SELECT SUM(status = 'active') AS active, SUM(status = 'archived') AS archived,
                COUNT(DISTINCT CASE WHEN status = 'active' THEN topic END) AS topics
         FROM memories WHERE user_id = ?`,
      )
      .bind(this.userId)
      .first<{ active: number | null; archived: number | null; topics: number | null }>();
    return { active: r?.active ?? 0, archived: r?.archived ?? 0, topics: r?.topics ?? 0 };
  }
}

function capMessage() {
  return `This account has reached the limit of ${LIMITS.activeMemoriesPerUser} active memories. Archive outdated memories with memory_archive before adding new ones.`;
}

// ---------------------------------------------------------------------------
// Agent tokens

export interface TokenRow {
  id: string;
  user_id: string;
  kind: 'bearer' | 'oauth';
  name: string;
  token_prefix: string;
  oauth_client_id: string | null;
  last_client: string | null;
  last_used_at: number | null;
  revoked_at: number | null;
  created_at: number;
  grant_epoch: number;
}

const TOKEN_COLS = 'id, user_id, kind, name, token_prefix, oauth_client_id, last_client, last_used_at, revoked_at, created_at, grant_epoch';

/** Whether a credential's D1 row still authorizes it: present, not revoked, and (OAuth) same epoch. */
export function oauthRowLive(row: TokenRow | null, auth: { kind: 'bearer' | 'oauth'; epoch?: number }): row is TokenRow {
  if (!row || row.revoked_at) return false;
  if (auth.kind === 'oauth' && (auth.epoch ?? 0) !== row.grant_epoch) return false;
  return true;
}

export class TokenRepo {
  constructor(
    private db: D1Database,
    readonly userId: string,
  ) {
    if (!userId) throw new Error('TokenRepo requires a userId');
  }

  async list(): Promise<TokenRow[]> {
    const res = await this.db
      .prepare(`SELECT ${TOKEN_COLS} FROM agent_tokens WHERE user_id = ? ORDER BY revoked_at IS NOT NULL, created_at DESC`)
      .bind(this.userId)
      .all<TokenRow>();
    return res.results;
  }

  async get(id: string): Promise<TokenRow | null> {
    return this.db.prepare(`SELECT ${TOKEN_COLS} FROM agent_tokens WHERE id = ? AND user_id = ?`).bind(id, this.userId).first<TokenRow>();
  }

  async countActive(): Promise<number> {
    const r = await this.db
      .prepare(`SELECT COUNT(*) AS n FROM agent_tokens WHERE user_id = ? AND revoked_at IS NULL`)
      .bind(this.userId)
      .first<{ n: number }>();
    return r?.n ?? 0;
  }

  /** Creates a bearer token. The plaintext is returned exactly once and never stored. */
  async create(name: string, now = Date.now()): Promise<{ token: string; row: TokenRow }> {
    if ((await this.countActive()) >= LIMITS.activeTokensPerUser) {
      throw new RepoError('limit', `At most ${LIMITS.activeTokensPerUser} active tokens per account. Revoke unused tokens first.`);
    }
    const { token, prefix } = generateAgentToken();
    const id = newId('tok');
    const hash = await hashToken(token);
    await this.db.batch([
      this.db
        .prepare(`INSERT INTO agent_tokens (id, user_id, kind, name, token_hash, token_prefix, created_at) VALUES (?, ?, 'bearer', ?, ?, ?, ?)`)
        .bind(id, this.userId, name, hash, prefix, now),
      this.db
        .prepare(
          `INSERT INTO audit_logs (id, user_id, token_id, client_name, action, memory_id, detail, created_at)
           VALUES (?, ?, 'console', 'console', 'token_create', NULL, ?, ?)`,
        )
        .bind(newId('aud'), this.userId, JSON.stringify({ token_id: id, name, kind: 'bearer' }), now),
    ]);
    return { token, row: (await this.get(id))! };
  }

  /**
   * One row per (user, OAuth client). Re-authorizing the same client reuses and re-activates
   * the row, mirroring completeAuthorization() replacing that client's earlier grant.
   */
  async upsertOAuth(clientId: string, clientName: string, now = Date.now()): Promise<TokenRow> {
    const existing = await this.db
      .prepare(`SELECT ${TOKEN_COLS} FROM agent_tokens WHERE user_id = ? AND kind = 'oauth' AND oauth_client_id = ? ORDER BY created_at DESC LIMIT 1`)
      .bind(this.userId, clientId)
      .first<TokenRow>();
    const audit = (id: string) =>
      this.db
        .prepare(
          `INSERT INTO audit_logs (id, user_id, token_id, client_name, action, memory_id, detail, created_at)
           VALUES (?, ?, ?, ?, 'oauth_grant', NULL, ?, ?)`,
        )
        .bind(newId('aud'), this.userId, id, clientName, JSON.stringify({ token_id: id, name: clientName, kind: 'oauth' }), now);
    if (existing) {
      await this.db.batch([
        this.db
          // Re-activating a revoked row starts a new epoch, so grants issued before the revocation stay dead.
          .prepare(`UPDATE agent_tokens SET name = ?, revoked_at = NULL, created_at = ?, grant_epoch = grant_epoch + (CASE WHEN revoked_at IS NULL THEN 0 ELSE 1 END) WHERE id = ? AND user_id = ?`)
          .bind(clientName, now, existing.id, this.userId),
        audit(existing.id),
      ]);
      return (await this.get(existing.id))!;
    }
    const id = newId('tok');
    // OAuth access tokens live in the OAuth provider (hashed in KV); this row is the handle the
    // console shows and revokes. token_hash holds a random unguessable placeholder (UNIQUE).
    const placeholder = 'oauth:' + (await sha256Hex(id + randomBase62(32)));
    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO agent_tokens (id, user_id, kind, name, token_hash, token_prefix, oauth_client_id, created_at)
           VALUES (?, ?, 'oauth', ?, ?, 'OAuth', ?, ?)`,
        )
        .bind(id, this.userId, clientName, placeholder, clientId, now),
      audit(id),
    ]);
    return (await this.get(id))!;
  }

  /**
   * Marks active OAuth rows whose grant no longer exists as revoked. A grant can end without
   * the console seeing it: re-authorization that replaces it, an authorization-code replay,
   * refresh-token expiry or the provider's purge. `liveTokenIds` is the set of tokenIds found
   * in the user's current grants. Rows touched within the grace window are skipped, because
   * the grant listing is eventually consistent. Returns the reconciled rows.
   */
  async reconcileOAuth(liveTokenIds: Set<string>, now = Date.now(), graceMs: number = LIMITS.oauthReconcileGraceMs): Promise<TokenRow[]> {
    const res = await this.db
      .prepare(`SELECT ${TOKEN_COLS} FROM agent_tokens WHERE user_id = ? AND kind = 'oauth' AND revoked_at IS NULL AND created_at < ?`)
      .bind(this.userId, now - graceMs)
      .all<TokenRow>();
    const stale = res.results.filter((r) => !liveTokenIds.has(r.id));
    if (!stale.length) return [];
    await this.db.batch(
      stale.flatMap((r) => [
        this.db.prepare(`UPDATE agent_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL`).bind(now, r.id, this.userId),
        this.db.prepare(`DELETE FROM mcp_sessions WHERE token_id = ? AND user_id = ?`).bind(r.id, this.userId),
        this.db
          .prepare(
            `INSERT INTO audit_logs (id, user_id, token_id, client_name, action, memory_id, detail, created_at)
             VALUES (?, ?, ?, ?, 'oauth_ended', NULL, ?, ?)`,
          )
          .bind(newId('aud'), this.userId, r.id, r.name, JSON.stringify({ token_id: r.id, name: r.name, kind: 'oauth', reason: 'grant_gone' }), now),
      ]),
    );
    return stale;
  }

  async revoke(id: string, now = Date.now()): Promise<TokenRow | null> {
    const row = await this.get(id);
    if (!row) return null;
    if (row.revoked_at) return row;
    await this.db.batch([
      this.db.prepare(`UPDATE agent_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL`).bind(now, id, this.userId),
      this.db.prepare(`DELETE FROM mcp_sessions WHERE token_id = ? AND user_id = ?`).bind(id, this.userId),
      this.db
        .prepare(
          `INSERT INTO audit_logs (id, user_id, token_id, client_name, action, memory_id, detail, created_at)
           VALUES (?, ?, 'console', 'console', 'token_revoke', NULL, ?, ?)`,
        )
        .bind(newId('aud'), this.userId, JSON.stringify({ token_id: id, name: row.name, kind: row.kind }), now),
    ]);
    return this.get(id);
  }

  /** Records the most recent client; throttled to one write per minute per token. */
  async touch(id: string, clientName: string | null, now = Date.now()): Promise<void> {
    await this.db
      .prepare(
        `UPDATE agent_tokens SET last_used_at = ?, last_client = COALESCE(?, last_client)
         WHERE id = ? AND user_id = ? AND (last_used_at IS NULL OR last_used_at < ? OR COALESCE(last_client, '') <> COALESCE(?, last_client, ''))`,
      )
      .bind(now, clientName, id, this.userId, now - 60_000, clientName)
      .run();
  }
}

/** Resolve a presented mg_sk_ token to its active row. The token itself is the identity. */
export async function resolveBearerToken(db: D1Database, token: string): Promise<TokenRow | null> {
  const hash = await hashToken(token);
  return db
    .prepare(`SELECT ${TOKEN_COLS} FROM agent_tokens WHERE token_hash = ? AND kind = 'bearer' AND revoked_at IS NULL`)
    .bind(hash)
    .first<TokenRow>();
}

// ---------------------------------------------------------------------------
// Audit log (read side; writes happen in the same batch as the change they record)

export interface AuditRow {
  id: string;
  token_id: string;
  client_name: string;
  action: string;
  memory_id: string | null;
  detail: string | null;
  created_at: number;
}

export class AuditRepo {
  constructor(
    private db: D1Database,
    readonly userId: string,
  ) {
    if (!userId) throw new Error('AuditRepo requires a userId');
  }

  async list(opts: { limit: number; before?: { t: number; id: string } }): Promise<AuditRow[]> {
    const where = ['user_id = ?'];
    const binds: unknown[] = [this.userId];
    if (opts.before) {
      where.push('(created_at < ? OR (created_at = ? AND id < ?))');
      binds.push(opts.before.t, opts.before.t, opts.before.id);
    }
    const res = await this.db
      .prepare(
        `SELECT id, token_id, client_name, action, memory_id, detail, created_at FROM audit_logs
         WHERE ${where.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT ?`,
      )
      .bind(...binds, opts.limit)
      .all<AuditRow>();
    return res.results;
  }
}

// ---------------------------------------------------------------------------
// MCP sessions

export interface McpSessionRow {
  id: string;
  token_id: string;
  user_id: string;
  client_name: string;
  client_version: string | null;
  protocol_version: string;
  last_seen_at: number;
}

export class McpSessionRepo {
  constructor(private db: D1Database) {}

  async create(s: { tokenId: string; userId: string; clientName: string; clientVersion: string | null; protocolVersion: string }, now = Date.now()) {
    const id = randomBase62(32);
    await this.db
      .prepare(
        `INSERT INTO mcp_sessions (id, token_id, user_id, client_name, client_version, protocol_version, created_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(id, s.tokenId, s.userId, s.clientName, s.clientVersion, s.protocolVersion, now, now)
      .run();
    return id;
  }

  /** A session is only valid for the token that created it. */
  async get(id: string, tokenId: string, userId: string): Promise<McpSessionRow | null> {
    if (!/^[0-9A-Za-z]{32}$/.test(id)) return null;
    return this.db
      .prepare(
        `SELECT id, token_id, user_id, client_name, client_version, protocol_version, last_seen_at
         FROM mcp_sessions WHERE id = ? AND token_id = ? AND user_id = ?`,
      )
      .bind(id, tokenId, userId)
      .first<McpSessionRow>();
  }

  async touch(id: string, now = Date.now()) {
    await this.db.prepare(`UPDATE mcp_sessions SET last_seen_at = ? WHERE id = ? AND last_seen_at < ?`).bind(now, id, now - 60_000).run();
  }

  async delete(id: string, tokenId: string, userId: string): Promise<boolean> {
    const r = await this.db.prepare(`DELETE FROM mcp_sessions WHERE id = ? AND token_id = ? AND user_id = ?`).bind(id, tokenId, userId).run();
    return (r.meta.changes ?? 0) > 0;
  }
}

// ---------------------------------------------------------------------------
// Users and console sessions

export interface UserRow {
  id: string;
  github_id: string | null;
  github_login: string | null;
  email: string | null;
  display_name: string | null;
  avatar_url: string | null;
  created_at: number;
}

export class UserRepo {
  constructor(private db: D1Database) {}

  get(id: string): Promise<UserRow | null> {
    return this.db.prepare(`SELECT * FROM users WHERE id = ?`).bind(id).first<UserRow>();
  }

  /** Find by external identity (github id or "dev:<name>"), creating the user on first login. */
  async upsertExternal(p: { githubId: string; login: string; name: string | null; email: string | null; avatarUrl: string | null }, now = Date.now()): Promise<UserRow> {
    const existing = await this.db.prepare(`SELECT * FROM users WHERE github_id = ?`).bind(p.githubId).first<UserRow>();
    if (existing) {
      await this.db
        .prepare(`UPDATE users SET github_login = ?, display_name = ?, email = COALESCE(?, email), avatar_url = ? WHERE id = ?`)
        .bind(p.login, p.name, p.email, p.avatarUrl, existing.id)
        .run();
      return (await this.get(existing.id))!;
    }
    const id = newId('usr');
    await this.db
      .prepare(`INSERT INTO users (id, github_id, github_login, email, display_name, avatar_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, p.githubId, p.login, p.email, p.name, p.avatarUrl, now)
      .run();
    return (await this.get(id))!;
  }

  /**
   * Deletes the account and every row that belongs to it, in one transaction.
   * The user_purge marker is the only way the append-only audit triggers allow deletes.
   * OAuth grants in KV are revoked separately by the caller.
   */
  async deleteAccount(userId: string): Promise<void> {
    const b = (sql: string) => this.db.prepare(sql).bind(userId);
    await this.db.batch([
      b(`INSERT OR IGNORE INTO user_purge (user_id) VALUES (?)`),
      b(`DELETE FROM audit_logs WHERE user_id = ?`),
      b(`DELETE FROM memories WHERE user_id = ?`),
      b(`DELETE FROM mcp_sessions WHERE user_id = ?`),
      b(`DELETE FROM agent_tokens WHERE user_id = ?`),
      b(`DELETE FROM sessions WHERE user_id = ?`),
      b(`DELETE FROM users WHERE id = ?`),
      b(`DELETE FROM user_purge WHERE user_id = ?`),
    ]);
  }
}

export interface ConsoleSession {
  user: UserRow;
  csrfToken: string;
  idHash: string;
}

export class SessionRepo {
  constructor(private db: D1Database) {}

  async create(userId: string, now = Date.now()): Promise<{ cookieValue: string; csrfToken: string; expiresAt: number }> {
    const cookieValue = randomBase62(43);
    const csrfToken = randomBase62(32);
    const expiresAt = now + LIMITS.sessionTtlMs;
    await this.db
      .prepare(`INSERT INTO sessions (id_hash, user_id, csrf_token, created_at, expires_at) VALUES (?, ?, ?, ?, ?)`)
      .bind(await sha256Hex(cookieValue), userId, csrfToken, now, expiresAt)
      .run();
    return { cookieValue, csrfToken, expiresAt };
  }

  async get(cookieValue: string, now = Date.now()): Promise<ConsoleSession | null> {
    if (!/^[0-9A-Za-z]{43}$/.test(cookieValue)) return null;
    const idHash = await sha256Hex(cookieValue);
    const row = await this.db
      .prepare(
        `SELECT s.csrf_token, u.* FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.id_hash = ? AND s.expires_at > ?`,
      )
      .bind(idHash, now)
      .first<UserRow & { csrf_token: string }>();
    if (!row) return null;
    const { csrf_token, ...user } = row;
    return { user, csrfToken: csrf_token, idHash };
  }

  async delete(idHash: string) {
    await this.db.prepare(`DELETE FROM sessions WHERE id_hash = ?`).bind(idHash).run();
  }
}

// ---------------------------------------------------------------------------
// Rate limiting (fixed window, one atomic upsert per hit)

export async function rateLimitHit(db: D1Database, key: string, limit: number, windowMs = 60_000, now = Date.now()): Promise<{ ok: boolean; count: number; retryAfter: number }> {
  const windowStart = Math.floor(now / windowMs) * windowMs;
  const r = await db
    .prepare(
      `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN rate_limits.window_start = excluded.window_start THEN rate_limits.count + 1 ELSE 1 END,
         window_start = excluded.window_start
       RETURNING count`,
    )
    .bind(key, windowStart)
    .first<{ count: number }>();
  const count = r?.count ?? 1;
  return { ok: count <= limit, count, retryAfter: Math.ceil((windowStart + windowMs - now) / 1000) };
}

/** Periodic cleanup of expired rows (cron). */
export async function cleanupExpired(db: D1Database, now = Date.now()) {
  await db.batch([
    db.prepare(`DELETE FROM sessions WHERE expires_at < ?`).bind(now),
    db.prepare(`DELETE FROM mcp_sessions WHERE last_seen_at < ?`).bind(now - LIMITS.mcpSessionIdleMs),
    db.prepare(`DELETE FROM rate_limits WHERE window_start < ?`).bind(now - 3600_000 * 2),
  ]);
}
