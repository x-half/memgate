-- MemGate schema v3: per-user quotas, retention, server-side login state, tenant-scoped FTS.

-- 1. Per-user usage counters, kept exact by triggers so quota checks are one primary-key read
--    instead of a scan of the user's memories / audit rows.
CREATE TABLE user_usage (
  user_id   TEXT PRIMARY KEY,
  memories  INTEGER NOT NULL DEFAULT 0,   -- active + archived
  active    INTEGER NOT NULL DEFAULT 0,
  bytes     INTEGER NOT NULL DEFAULT 0,   -- UTF-8 bytes of topic + title + content + tags
  audit     INTEGER NOT NULL DEFAULT 0    -- audit rows currently kept
);

INSERT INTO user_usage (user_id, memories, active, bytes)
SELECT user_id, COUNT(*), SUM(status = 'active'),
       SUM(length(CAST(topic AS BLOB)) + length(CAST(title AS BLOB)) + length(CAST(content AS BLOB)) + length(CAST(tags AS BLOB)))
FROM memories GROUP BY user_id;

INSERT INTO user_usage (user_id, audit)
SELECT user_id, COUNT(*) FROM audit_logs GROUP BY user_id
ON CONFLICT(user_id) DO UPDATE SET audit = excluded.audit;

CREATE TRIGGER usage_mem_ai AFTER INSERT ON memories BEGIN
  INSERT INTO user_usage (user_id, memories, active, bytes)
  VALUES (new.user_id, 1, new.status = 'active',
          length(CAST(new.topic AS BLOB)) + length(CAST(new.title AS BLOB)) + length(CAST(new.content AS BLOB)) + length(CAST(new.tags AS BLOB)))
  ON CONFLICT(user_id) DO UPDATE SET
    memories = memories + 1,
    active = active + excluded.active,
    bytes = bytes + excluded.bytes;
END;

CREATE TRIGGER usage_mem_ad AFTER DELETE ON memories BEGIN
  UPDATE user_usage SET
    memories = memories - 1,
    active = active - (old.status = 'active'),
    bytes = bytes - (length(CAST(old.topic AS BLOB)) + length(CAST(old.title AS BLOB)) + length(CAST(old.content AS BLOB)) + length(CAST(old.tags AS BLOB)))
  WHERE user_id = old.user_id;
END;

CREATE TRIGGER usage_mem_au AFTER UPDATE OF status, topic, title, content, tags ON memories BEGIN
  UPDATE user_usage SET
    active = active + (new.status = 'active') - (old.status = 'active'),
    bytes = bytes
      + (length(CAST(new.topic AS BLOB)) + length(CAST(new.title AS BLOB)) + length(CAST(new.content AS BLOB)) + length(CAST(new.tags AS BLOB)))
      - (length(CAST(old.topic AS BLOB)) + length(CAST(old.title AS BLOB)) + length(CAST(old.content AS BLOB)) + length(CAST(old.tags AS BLOB)))
  WHERE user_id = new.user_id;
END;

CREATE TRIGGER usage_audit_ai AFTER INSERT ON audit_logs BEGIN
  INSERT INTO user_usage (user_id, audit) VALUES (new.user_id, 1)
  ON CONFLICT(user_id) DO UPDATE SET audit = audit + 1;
END;

CREATE TRIGGER usage_audit_ad AFTER DELETE ON audit_logs BEGIN
  UPDATE user_usage SET audit = audit - 1 WHERE user_id = old.user_id;
END;

-- 2. Audit retention. The log stays append-only: UPDATE is always refused, and DELETE is only
--    allowed while a purge marker is present: the owner's own id (account deletion) or the
--    '*retention*' marker that the retention job sets and clears inside one transaction.
DROP TRIGGER audit_logs_no_delete;
CREATE TRIGGER audit_logs_no_delete BEFORE DELETE ON audit_logs
WHEN NOT EXISTS (SELECT 1 FROM user_purge WHERE user_id = old.user_id OR user_id = '*retention*') BEGIN
  SELECT RAISE(ABORT, 'audit_logs is append-only');
END;
CREATE INDEX idx_audit_created ON audit_logs(created_at);

-- 3. One active memory per (user, topic, title).
CREATE UNIQUE INDEX uq_memories_active_title ON memories(user_id, topic, title) WHERE status = 'active';

-- 4. MCP sessions are reused per (token, client) instead of one row per initialize.
CREATE INDEX idx_mcp_sessions_token ON mcp_sessions(token_id, client_name, last_seen_at);

-- 5. GitHub sign-in state: the post-login destination is kept server side, keyed by the
--    SHA-256 of the state value; the cookie carries only the state.
CREATE TABLE login_states (
  state_hash  TEXT PRIMARY KEY,
  next        TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX idx_login_states_created ON login_states(created_at);

-- 6. Tenant-scoped full-text search: user_id is indexed as its own FTS column so a query can
--    be intersected with the caller's rows (user_id : "<id>" AND …) instead of scanning the
--    doclists of every tenant. Rebuilt from the content table.
DROP TRIGGER memories_ai;
DROP TRIGGER memories_ad;
DROP TRIGGER memories_au;
DROP TABLE memories_fts;

CREATE VIRTUAL TABLE memories_fts USING fts5(
  topic, title, content, tags, user_id,
  content = 'memories',
  content_rowid = 'seq',
  tokenize = 'trigram'
);

CREATE TRIGGER memories_ai AFTER INSERT ON memories BEGIN
  INSERT INTO memories_fts(rowid, topic, title, content, tags, user_id)
  VALUES (new.seq, new.topic, new.title, new.content, new.tags, new.user_id);
END;

CREATE TRIGGER memories_ad AFTER DELETE ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, topic, title, content, tags, user_id)
  VALUES ('delete', old.seq, old.topic, old.title, old.content, old.tags, old.user_id);
END;

CREATE TRIGGER memories_au AFTER UPDATE OF topic, title, content, tags ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, topic, title, content, tags, user_id)
  VALUES ('delete', old.seq, old.topic, old.title, old.content, old.tags, old.user_id);
  INSERT INTO memories_fts(rowid, topic, title, content, tags, user_id)
  VALUES (new.seq, new.topic, new.title, new.content, new.tags, new.user_id);
END;

INSERT INTO memories_fts(memories_fts) VALUES ('rebuild');
