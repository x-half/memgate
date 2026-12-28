/**
 * Repository layer. Every tenant-scoped repository is constructed with a userId and binds it
 * into EVERY statement it runs (WHERE user_id = ?). Nothing outside this file writes SQL
 * against tenant tables, so cross-tenant access cannot be expressed by callers.
 */
import { isPlaceholderName } from './mcp/identity';
import { generateAgentToken, hashToken, newId, randomBase62, sha256Hex } from './lib/crypto';
import { LIMITS } from './lib/limits';
import { planSearch, quoteFtsTerm } from './lib/search';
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
    return (await this.usage()).active;
  }

  /** Trigger-maintained counters (one primary-key read). */
  async usage(): Promise<Usage> {
    const r = await this.db
      .prepare(`SELECT memories, active, bytes, audit FROM user_usage WHERE user_id = ?`)
      .bind(this.userId)
      .first<Usage>();
    return r ?? { memories: 0, active: 0, bytes: 0, audit: 0 };
  }

  private async activeWithTitle(topic: string, title: string): Promise<Memory | null> {
    const row = await this.db
      .prepare(`SELECT ${MEMORY_COLS} FROM memories WHERE user_id = ? AND status = 'active' AND topic = ? AND title = ? LIMIT 1`)
      .bind(this.userId, topic, title)
      .first<MemoryRow>();
    return row ? toMemory(row) : null;
  }

  /**
   * Create or update. With `id`: the memory must belong to this user, otherwise not_found
   * (never creates). Without `id`: an active memory with the same topic + title is updated
   * instead of duplicated. There is never more than one active memory per topic + title
   * (unique index); a change that would create a second one is refused with a conflict that
   * names the existing memory.
   */
  async upsert(input: UpsertInput, actor: Actor, now = Date.now(), retry = true): Promise<{ memory: Memory; op: 'create' | 'update'; reactivated: boolean }> {
    let existing: Memory | null = null;
    if (input.id) {
      existing = await this.get(input.id);
      if (!existing) throw new RepoError('not_found', `No memory with id ${input.id} exists for this account. Omit id to create a new memory.`);
      if (existing.status === 'archived' || existing.topic !== input.topic || existing.title !== input.title) {
        const clash = await this.activeWithTitle(input.topic, input.title);
        if (clash && clash.id !== existing.id) throw new RepoError('conflict', conflictMessage(clash));
      }
    } else {
      existing = await this.activeWithTitle(input.topic, input.title);
    }

    const tags = JSON.stringify(input.tags ?? []);
    const sessionId = input.session_id ?? null;
    const usage = await this.usage();
    const newBytes = memoryBytes(input.topic, input.title, input.content, tags);

    try {
      if (existing) {
        const reactivated = existing.status === 'archived';
        if (reactivated && usage.active >= LIMITS.activeMemoriesPerUser) throw new RepoError('limit', capMessage());
        const oldBytes = memoryBytes(existing.topic, existing.title, existing.content, JSON.stringify(existing.tags));
        if (newBytes > oldBytes && usage.bytes - oldBytes + newBytes > LIMITS.storageBytesPerUser) throw new RepoError('limit', storageMessage());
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

      if (usage.memories >= LIMITS.totalMemoriesPerUser) throw new RepoError('limit', totalMessage());
      if (usage.active >= LIMITS.activeMemoriesPerUser) throw new RepoError('limit', capMessage());
      if (usage.bytes + newBytes > LIMITS.storageBytesPerUser) throw new RepoError('limit', storageMessage());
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
    } catch (e) {
      // A concurrent write created the same topic + title first (unique index): retry once,
      // which now finds that memory and updates it (or reports the conflict).
      if (!(e instanceof RepoError) && /UNIQUE constraint failed/i.test(String((e as Error)?.message ?? e))) {
        if (retry) return this.upsert(input, actor, now, false);
        const clash = await this.activeWithTitle(input.topic, input.title);
        throw new RepoError('conflict', clash ? conflictMessage(clash) : 'An active memory with this topic and title already exists.');
      }
      throw e;
    }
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
    // The title is deliberately not kept: a user may delete a memory because of what its title says.
    const detail = JSON.stringify({ topic: existing.topic });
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

    // The user_id column of the FTS index scopes the MATCH itself to this user's rows, so FTS5
    // intersects with a short doclist instead of walking every tenant's matches. The join on
    // m.user_id stays as the authoritative tenant filter.
    const scope = `user_id : ${quoteFtsTerm(this.userId)} AND `;
    const runFts = async (match: string) => {
      const sql = `SELECT ${MEMORY_COLS.split(', ').map((c) => 'm.' + c).join(', ')}
        FROM memories_fts JOIN memories m ON m.seq = memories_fts.rowid
        WHERE memories_fts MATCH ? AND m.user_id = ? AND m.status = ?${topicSql}${likeSql ? ' AND ' + likeSql : ''}
        ORDER BY bm25(memories_fts, 2.0, 4.0, 1.0, 2.0, 0.0), m.updated_at DESC
        LIMIT ?`;
      const res = await this.db
        .prepare(sql)
        .bind(`${scope}{topic title content tags} : (${match})`, this.userId, status, ...topicBind, ...likeBinds, limit)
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

export interface Usage {
  memories: number;
  active: number;
  bytes: number;
  audit: number;
}

const utf8Len = (s: string) => new TextEncoder().encode(s).length;
export const memoryBytes = (topic: string, title: string, content: string, tags: string) => utf8Len(topic) + utf8Len(title) + utf8Len(content) + utf8Len(tags);

function conflictMessage(m: Memory) {
  return `An active memory with topic "${m.topic}" and title "${m.title}" already exists (${m.id}). Update that memory by passing id ${m.id}, or choose a different title.`;
}

function totalMessage() {
  return `This account has reached the limit of ${LIMITS.totalMemoriesPerUser} stored memories (active and archived). Ask the user to delete memories they no longer need in the MemGate console.`;
}

function storageMessage() {
  return `This account has reached its storage limit of ${Math.round(LIMITS.storageBytesPerUser / 1024 / 1024)} MB. Shorten the memory, or ask the user to delete memories they no longer need in the MemGate console.`;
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

  /**
   * Which AIs have used each credential, most recent first: distinct client names from the
   * audit log (writes) and MCP sessions (initialize handshakes), plus the token's last client.
   * Placeholder and legacy "unknown (token …)" names are left out.
   */
  async clientsByToken(perToken = 6, now = Date.now()): Promise<Map<string, { name: string; at: number }[]>> {
    const res = await this.db
      .prepare(
        `SELECT token_id, client_name, MAX(t) AS at FROM (
           SELECT token_id, client_name, created_at AS t FROM audit_logs
             WHERE user_id = ?1 AND action IN ('upsert', 'archive') AND created_at > ?2
           UNION ALL
           SELECT token_id, client_name, last_seen_at AS t FROM mcp_sessions WHERE user_id = ?1 AND client_name <> ''
           UNION ALL
           SELECT id AS token_id, last_client AS client_name, COALESCE(last_used_at, created_at) AS t FROM agent_tokens
             WHERE user_id = ?1 AND last_client IS NOT NULL AND last_client <> ''
         ) GROUP BY token_id, client_name ORDER BY at DESC LIMIT 500`,
      )
      .bind(this.userId, now - LIMITS.auditRetentionDays * 86_400_000)
      .all<{ token_id: string; client_name: string; at: number }>();
    const out = new Map<string, { name: string; at: number }[]>();
    for (const r of res.results) {
      if (!r.client_name || isPlaceholderName(r.client_name)) continue;
      const list = out.get(r.token_id) ?? [];
      if (list.length < perToken && !list.some((x) => x.name === r.client_name)) list.push({ name: r.client_name, at: r.at });
      out.set(r.token_id, list);
    }
    return out;
  }

  async countActive(): Promise<number> {
    const r = await this.db
      .prepare(`SELECT COUNT(*) AS n FROM agent_tokens WHERE user_id = ? AND revoked_at IS NULL`)
      .bind(this.userId)
      .first<{ n: number }>();
    return r?.n ?? 0;
  }

  /**
   * Creates a bearer token. The plaintext is returned exactly once and never stored.
   * `via` marks tokens minted by a CLI sign-in (audited as cli_login, with the device name).
   */
  async create(name: string, now = Date.now(), via?: { kind: 'cli_loopback' | 'cli_device'; device: string; client: string }): Promise<{ token: string; row: TokenRow }> {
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
           VALUES (?, ?, ?, ?, ?, NULL, ?, ?)`,
        )
        .bind(
          newId('aud'),
          this.userId,
          via ? id : 'console',
          via ? via.client : 'console',
          via ? 'cli_login' : 'token_create',
          JSON.stringify(via ? { token_id: id, name, kind: 'bearer', via: via.kind, device: via.device } : { token_id: id, name, kind: 'bearer' }),
          now,
        ),
      this.pruneStatement(),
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
    const tokenCap = () => new RepoError('limit', `At most ${LIMITS.activeTokensPerUser} active tokens and authorizations per account. Revoke unused ones in the MemGate console first.`);
    if (existing) {
      if (existing.revoked_at && (await this.countActive()) >= LIMITS.activeTokensPerUser) throw tokenCap();
      await this.db.batch([
        this.db
          // Re-activating a revoked row starts a new epoch, so grants issued before the revocation stay dead.
          .prepare(`UPDATE agent_tokens SET name = ?, revoked_at = NULL, created_at = ?, grant_epoch = grant_epoch + (CASE WHEN revoked_at IS NULL THEN 0 ELSE 1 END) WHERE id = ? AND user_id = ?`)
          .bind(clientName, now, existing.id, this.userId),
        audit(existing.id),
      ]);
      return (await this.get(existing.id))!;
    }
    if ((await this.countActive()) >= LIMITS.activeTokensPerUser) throw tokenCap();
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
      this.pruneStatement(),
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
    // Logged so a revocation caused by a lagging grant listing can be told apart later.
    console.warn('reconcileOAuth: marking OAuth rows revoked (no live grant found)', stale.map((r) => ({ id: r.id, created_at: r.created_at })));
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

  /** `bySelf` = the credential revoked itself (memgate-cli logout), audited as cli_logout. */
  async revoke(id: string, now = Date.now(), bySelf?: { client: string }): Promise<TokenRow | null> {
    const row = await this.get(id);
    if (!row) return null;
    if (row.revoked_at) return row;
    if (bySelf) {
      await this.db.batch([
        this.db.prepare(`UPDATE agent_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL`).bind(now, id, this.userId),
        this.db.prepare(`DELETE FROM mcp_sessions WHERE token_id = ? AND user_id = ?`).bind(id, this.userId),
        this.db
          .prepare(
            `INSERT INTO audit_logs (id, user_id, token_id, client_name, action, memory_id, detail, created_at)
             VALUES (?, ?, ?, ?, 'cli_logout', NULL, ?, ?)`,
          )
          .bind(newId('aud'), this.userId, id, bySelf.client, JSON.stringify({ token_id: id, name: row.name, kind: row.kind }), now),
      ]);
      return this.get(id);
    }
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

  /** Keeps at most tokenRowsPerUser rows by deleting the oldest revoked ones. */
  private pruneStatement() {
    return this.db
      .prepare(
        `DELETE FROM agent_tokens WHERE id IN (
           SELECT id FROM agent_tokens WHERE user_id = ? AND revoked_at IS NOT NULL ORDER BY revoked_at ASC
           LIMIT MAX(0, (SELECT COUNT(*) FROM agent_tokens WHERE user_id = ?) - ?))`,
      )
      .bind(this.userId, this.userId, LIMITS.tokenRowsPerUser);
  }

  /**
   * Records when a token was last used and by which client. Free-tier D1 writes are scarce, so
   * the row is written only when the client changes or the stored time is older than
   * touchEveryMs; `row` (already loaded for the revocation check) lets us skip the write without
   * another query.
   */
  async touch(id: string, clientName: string | null, now = Date.now(), row?: Pick<TokenRow, 'last_used_at' | 'last_client'>): Promise<boolean> {
    if (row) {
      const fresh = row.last_used_at !== null && now - row.last_used_at < LIMITS.touchEveryMs;
      const sameClient = clientName === null || clientName === row.last_client;
      if (fresh && sameClient) return false;
    }
    const r = await this.db
      .prepare(
        `UPDATE agent_tokens SET last_used_at = ?, last_client = COALESCE(?, last_client)
         WHERE id = ? AND user_id = ? AND (last_used_at IS NULL OR last_used_at < ? OR COALESCE(last_client, '') <> COALESCE(?, last_client, ''))`,
      )
      .bind(now, clientName, id, this.userId, now - LIMITS.touchEveryMs, clientName)
      .run();
    return (r.meta.changes ?? 0) > 0;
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

  /**
   * Session for an initialize. A session only carries the client's self-reported name, so a
   * live session of the same token + client + version is reused instead of writing a row per
   * initialize; at most mcpSessionsPerToken rows are kept per token (oldest dropped).
   */
  async create(s: { tokenId: string; userId: string; clientName: string; clientVersion: string | null; protocolVersion: string }, now = Date.now()) {
    const reuse = await this.db
      .prepare(
        `SELECT id FROM mcp_sessions WHERE token_id = ? AND user_id = ? AND client_name = ? AND COALESCE(client_version, '') = ? AND protocol_version = ?
           AND last_seen_at > ? ORDER BY last_seen_at DESC LIMIT 1`,
      )
      .bind(s.tokenId, s.userId, s.clientName, s.clientVersion ?? '', s.protocolVersion, now - LIMITS.mcpSessionIdleMs)
      .first<{ id: string }>();
    if (reuse) return reuse.id;
    const id = randomBase62(32);
    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO mcp_sessions (id, token_id, user_id, client_name, client_version, protocol_version, created_at, last_seen_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(id, s.tokenId, s.userId, s.clientName, s.clientVersion, s.protocolVersion, now, now),
      this.db
        .prepare(
          `DELETE FROM mcp_sessions WHERE token_id = ? AND user_id = ? AND id NOT IN (
             SELECT id FROM mcp_sessions WHERE token_id = ? AND user_id = ? ORDER BY last_seen_at DESC LIMIT ?)`,
        )
        .bind(s.tokenId, s.userId, s.tokenId, s.userId, LIMITS.mcpSessionsPerToken),
    ]);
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

  /** Idle expiry is measured in days, so last_seen_at is refreshed at most hourly. */
  async touch(id: string, lastSeenAt: number, now = Date.now()) {
    if (now - lastSeenAt < 3600_000) return;
    await this.db.prepare(`UPDATE mcp_sessions SET last_seen_at = ? WHERE id = ? AND last_seen_at < ?`).bind(now, id, now - 3600_000).run();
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
   * Deletes the account and every row that belongs to it. Large accounts are deleted in chunks
   * (deleteChunk rows per statement) so no single statement can hit D1's time limit. The first
   * step revokes every credential, so a deletion interrupted half-way leaves an account that
   * no agent can use; running it again (the console session is kept until the end) finishes it.
   * The user_purge marker is the only way the append-only audit triggers allow deletes.
   * OAuth grants in KV are revoked separately, best effort, after this succeeds.
   */
  async deleteAccount(userId: string, now = Date.now()): Promise<void> {
    const b = (sql: string, ...more: unknown[]) => this.db.prepare(sql).bind(userId, ...more);
    const n = LIMITS.deleteChunk;
    await this.db.batch([
      b(`UPDATE agent_tokens SET revoked_at = COALESCE(revoked_at, ?2) WHERE user_id = ?1`, now),
      b(`DELETE FROM mcp_sessions WHERE user_id = ?`),
      // Approved but unredeemed CLI sign-ins must not mint a token for an account being deleted.
      b(`DELETE FROM cli_auth WHERE user_id = ?`),
    ]);
    for (;;) {
      const [, del] = await this.db.batch([
        b(`INSERT OR IGNORE INTO user_purge (user_id) VALUES (?)`),
        b(`DELETE FROM audit_logs WHERE rowid IN (SELECT rowid FROM audit_logs WHERE user_id = ?1 LIMIT ?2)`, n),
        b(`DELETE FROM user_purge WHERE user_id = ?`),
      ]);
      if ((del?.meta.changes ?? 0) < n) break;
    }
    // Each memory row also updates the FTS index through a trigger: smaller chunks.
    for (;;) {
      const r = await b(`DELETE FROM memories WHERE seq IN (SELECT seq FROM memories WHERE user_id = ?1 LIMIT ?2)`, Math.floor(n / 4)).run();
      if ((r.meta.changes ?? 0) < Math.floor(n / 4)) break;
    }
    await this.db.batch([
      b(`INSERT OR IGNORE INTO user_purge (user_id) VALUES (?)`),
      b(`DELETE FROM audit_logs WHERE user_id = ?`),
      b(`DELETE FROM memories WHERE user_id = ?`),
      b(`DELETE FROM mcp_sessions WHERE user_id = ?`),
      b(`DELETE FROM agent_tokens WHERE user_id = ?`),
      b(`DELETE FROM sessions WHERE user_id = ?`),
      b(`DELETE FROM cli_auth WHERE user_id = ?`),
      b(`DELETE FROM users WHERE id = ?`),
      b(`DELETE FROM user_usage WHERE user_id = ?`),
      b(`DELETE FROM rate_limits WHERE key LIKE '%' || ? || '%'`),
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
    await this.db.batch([
      this.db
        .prepare(`INSERT INTO sessions (id_hash, user_id, csrf_token, created_at, expires_at) VALUES (?, ?, ?, ?, ?)`)
        .bind(await sha256Hex(cookieValue), userId, csrfToken, now, expiresAt),
      // Keep the newest consoleSessionsPerUser sign-ins per user.
      this.db
        .prepare(`DELETE FROM sessions WHERE user_id = ? AND id_hash NOT IN (SELECT id_hash FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT ?)`)
        .bind(userId, userId, LIMITS.consoleSessionsPerUser),
    ]);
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

/** Periodic cleanup of expired rows and audit retention (cron). */
export async function cleanupExpired(db: D1Database, now = Date.now()) {
  await db.batch([
    db.prepare(`DELETE FROM sessions WHERE expires_at < ?`).bind(now),
    db.prepare(`DELETE FROM mcp_sessions WHERE last_seen_at < ?`).bind(now - LIMITS.mcpSessionIdleMs),
    db.prepare(`DELETE FROM rate_limits WHERE window_start < ?`).bind(now - 86_400_000 * 2),
    db.prepare(`DELETE FROM login_states WHERE created_at < ?`).bind(now - LOGIN_STATE_TTL_MS),
    db.prepare(`DELETE FROM cli_auth WHERE expires_at < ?`).bind(now),
  ]);
  await pruneAudit(db, now);
}

/**
 * Audit retention: drops rows older than auditRetentionDays, then trims any user above
 * auditMaxPerUser (oldest first). Runs in bounded chunks under the '*retention*' marker,
 * which the append-only trigger honours only inside these transactions.
 */
export async function pruneAudit(db: D1Database, now = Date.now(), maxChunks = 25): Promise<number> {
  const n = LIMITS.deleteChunk;
  const cutoff = now - LIMITS.auditRetentionDays * 86_400_000;
  const run = async (del: D1PreparedStatement) => {
    const [, r] = await db.batch([
      db.prepare(`INSERT OR IGNORE INTO user_purge (user_id) VALUES ('*retention*')`),
      del,
      db.prepare(`DELETE FROM user_purge WHERE user_id = '*retention*'`),
    ]);
    return r?.meta.changes ?? 0;
  };
  let total = 0;
  let chunks = 0;
  for (; chunks < maxChunks; chunks++) {
    const c = await run(db.prepare(`DELETE FROM audit_logs WHERE rowid IN (SELECT rowid FROM audit_logs WHERE created_at < ? LIMIT ?)`).bind(cutoff, n));
    total += c;
    if (c < n) break;
  }
  const over = await db
    .prepare(`SELECT user_id, audit FROM user_usage WHERE audit > ? LIMIT 20`)
    .bind(LIMITS.auditMaxPerUser)
    .all<{ user_id: string; audit: number }>();
  for (const u of over.results) {
    let excess = u.audit - LIMITS.auditMaxPerUser;
    while (excess > 0 && chunks++ < maxChunks) {
      const c = await run(
        db
          .prepare(`DELETE FROM audit_logs WHERE rowid IN (SELECT rowid FROM audit_logs WHERE user_id = ? ORDER BY created_at ASC LIMIT ?)`)
          .bind(u.user_id, Math.min(excess, n)),
      );
      total += c;
      excess -= c;
      if (!c) break;
    }
  }
  return total;
}

// ---------------------------------------------------------------------------
// GitHub sign-in state (the post-login destination stays server side)

export const LOGIN_STATE_TTL_MS = 10 * 60 * 1000;

export class LoginStateRepo {
  constructor(private db: D1Database) {}

  async put(state: string, next: string, now = Date.now()) {
    await this.db.prepare(`INSERT INTO login_states (state_hash, next, created_at) VALUES (?, ?, ?)`).bind(await sha256Hex(state), next, now).run();
  }

  /** One-time: returns the stored destination and deletes it, or null when unknown/expired. */
  async take(state: string, now = Date.now()): Promise<string | null> {
    if (!state) return null;
    const r = await this.db
      .prepare(`DELETE FROM login_states WHERE state_hash = ? RETURNING next, created_at`)
      .bind(await sha256Hex(state))
      .first<{ next: string; created_at: number }>();
    if (!r || now - r.created_at > LOGIN_STATE_TTL_MS) return null;
    return r.next;
  }
}
