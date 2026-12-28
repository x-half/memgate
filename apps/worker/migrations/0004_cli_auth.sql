-- CLI sign-in (memgate-cli login): short-lived, single-use authorization records.
--   kind='loopback': created when the user clicks 授权 on /cli/authorize; secret_hash is the
--                    SHA-256 of the one-time code sent to http://127.0.0.1:<port>/callback,
--                    redeemable once with the PKCE verifier (S256 code_challenge) within 5 min.
--   kind='device':   RFC 8628 device authorization; secret_hash is the SHA-256 of the device_code
--                    the CLI polls with, user_code_hash the SHA-256 of the short code the user types.
-- No token is ever stored here: the mg_sk_ token is minted when the record is redeemed, and the
-- record is deleted in the same step (DELETE … RETURNING), so a code can be used only once.
CREATE TABLE cli_auth (
  id              TEXT PRIMARY KEY,
  kind            TEXT NOT NULL CHECK (kind IN ('loopback', 'device')),
  secret_hash     TEXT NOT NULL UNIQUE,
  user_code_hash  TEXT UNIQUE,
  code_challenge  TEXT,
  device_name     TEXT NOT NULL,
  client_name     TEXT NOT NULL,
  user_id         TEXT,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied')),
  last_poll_at    INTEGER,
  created_at      INTEGER NOT NULL,
  expires_at      INTEGER NOT NULL
);
CREATE INDEX idx_cli_auth_expiry ON cli_auth(expires_at);
CREATE INDEX idx_cli_auth_user ON cli_auth(user_id);
