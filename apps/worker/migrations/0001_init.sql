-- MemGate schema v1
-- Every business table carries user_id; all access goes through the repository layer,
-- which always binds user_id. Timestamps are Unix epoch milliseconds.

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  github_id     TEXT UNIQUE,
  github_login  TEXT,
  email         TEXT,
  display_name  TEXT,
  avatar_url    TEXT,
  created_at    INTEGER NOT NULL
);

-- Console login sessions. Only the SHA-256 of the cookie value is stored.
CREATE TABLE sessions (
  id_hash     TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token  TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE INDEX idx_sessions_expiry ON sessions(expires_at);

-- Agent credentials. kind='bearer': mg_sk_ token (hash only, shown once).
-- kind='oauth': one row per (user, OAuth client) grant, so web AIs appear in /tokens and can be revoked.
CREATE TABLE agent_tokens (
  id               TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind             TEXT NOT NULL DEFAULT 'bearer' CHECK (kind IN ('bearer', 'oauth')),
  name             TEXT NOT NULL,
  token_hash       TEXT NOT NULL UNIQUE,
  token_prefix     TEXT NOT NULL,
  oauth_client_id  TEXT,
  last_client      TEXT,
  last_used_at     INTEGER,
  revoked_at       INTEGER,
  created_at       INTEGER NOT NULL
);
CREATE INDEX idx_tokens_user ON agent_tokens(user_id, revoked_at);
CREATE INDEX idx_tokens_oauth ON agent_tokens(user_id, oauth_client_id);

-- Memories. seq is a stable integer rowid used by the external-content FTS index.
CREATE TABLE memories (
  seq             INTEGER PRIMARY KEY AUTOINCREMENT,
  id              TEXT NOT NULL UNIQUE,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  topic           TEXT NOT NULL,
  title           TEXT NOT NULL,
  content         TEXT NOT NULL,
  tags            TEXT NOT NULL DEFAULT '[]',
  source_agent    TEXT NOT NULL,
  token_id        TEXT,
  session_id      TEXT,
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  archived_reason TEXT,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);
CREATE INDEX idx_memories_user_topic ON memories(user_id, status, topic, updated_at DESC);
CREATE INDEX idx_memories_user_updated ON memories(user_id, status, updated_at DESC);

-- Full-text index (trigram: works for Chinese/Japanese and substrings; queries need >= 3 chars).
-- External content table kept in sync by triggers, so it can never drift from memories.
CREATE VIRTUAL TABLE memories_fts USING fts5(
  topic, title, content, tags,
  content = 'memories',
  content_rowid = 'seq',
  tokenize = 'trigram'
);

CREATE TRIGGER memories_ai AFTER INSERT ON memories BEGIN
  INSERT INTO memories_fts(rowid, topic, title, content, tags)
  VALUES (new.seq, new.topic, new.title, new.content, new.tags);
END;

CREATE TRIGGER memories_ad AFTER DELETE ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, topic, title, content, tags)
  VALUES ('delete', old.seq, old.topic, old.title, old.content, old.tags);
END;

CREATE TRIGGER memories_au AFTER UPDATE OF topic, title, content, tags ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, topic, title, content, tags)
  VALUES ('delete', old.seq, old.topic, old.title, old.content, old.tags);
  INSERT INTO memories_fts(rowid, topic, title, content, tags)
  VALUES (new.seq, new.topic, new.title, new.content, new.tags);
END;

-- MCP sessions (legacy initialize handshake): Mcp-Session-Id -> token + clientInfo.
CREATE TABLE mcp_sessions (
  id                TEXT PRIMARY KEY,
  token_id          TEXT NOT NULL,
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_name       TEXT NOT NULL,
  client_version    TEXT,
  protocol_version  TEXT NOT NULL,
  created_at        INTEGER NOT NULL,
  last_seen_at      INTEGER NOT NULL
);
CREATE INDEX idx_mcp_sessions_user ON mcp_sessions(user_id);
CREATE INDEX idx_mcp_sessions_seen ON mcp_sessions(last_seen_at);

-- Append-only audit trail. UPDATE is always refused; DELETE only while the owner's
-- account is being purged (marker row in user_purge). Enforced in the database.
CREATE TABLE audit_logs (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL,
  token_id     TEXT NOT NULL,
  client_name  TEXT NOT NULL,
  action       TEXT NOT NULL,
  memory_id    TEXT,
  detail       TEXT,
  created_at   INTEGER NOT NULL
);
CREATE INDEX idx_audit_user ON audit_logs(user_id, created_at DESC);

CREATE TABLE user_purge (
  user_id TEXT PRIMARY KEY
);

CREATE TRIGGER audit_logs_no_update BEFORE UPDATE ON audit_logs BEGIN
  SELECT RAISE(ABORT, 'audit_logs is append-only');
END;

CREATE TRIGGER audit_logs_no_delete BEFORE DELETE ON audit_logs
WHEN NOT EXISTS (SELECT 1 FROM user_purge WHERE user_id = old.user_id) BEGIN
  SELECT RAISE(ABORT, 'audit_logs is append-only');
END;

-- Fixed-window counters for rate limiting.
CREATE TABLE rate_limits (
  key           TEXT PRIMARY KEY,
  window_start  INTEGER NOT NULL,
  count         INTEGER NOT NULL
);
