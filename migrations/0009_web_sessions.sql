-- Persistent web sessions: sign the SNIP-12 challenge once, then reconnect
-- with an httpOnly cookie instead of signing on every visit (SIWE pattern).
-- Only the SHA-256 hash of the session token is stored. A session is bound
-- to the API key issued at sign-in, so revoking/rotating that key, deleting
-- the account, disconnecting, or expiry all end the session.
CREATE TABLE IF NOT EXISTS web_sessions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  api_key_id TEXT NOT NULL REFERENCES api_keys(id),
  wallet_address TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  authenticated_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_web_sessions_account ON web_sessions(account_id, revoked_at);
CREATE INDEX IF NOT EXISTS idx_web_sessions_expiry ON web_sessions(expires_at);
