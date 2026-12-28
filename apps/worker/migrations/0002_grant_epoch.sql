-- Bumped each time a revoked OAuth row is authorized again. Grants and access tokens carry the
-- epoch they were issued under; a mismatch means they predate a revocation and are refused.
ALTER TABLE agent_tokens ADD COLUMN grant_epoch INTEGER NOT NULL DEFAULT 0;
