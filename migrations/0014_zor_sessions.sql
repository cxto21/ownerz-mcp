-- ZOR time-based sessions: buy a navigation pack (10/30/60 minutes) in
-- credits, receive a session token shown once. Only the SHA-256 hash of
-- the token is stored, never the token itself, and the token travels in
-- an Authorization-style header or request body, never in a query string
-- (the original ZOR leaked session tokens through URLs/logs).
CREATE TABLE zor_sessions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  api_key_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  idempotency_key TEXT,
  pack_minutes INTEGER NOT NULL,
  credits INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  requests_used INTEGER NOT NULL DEFAULT 0,
  requests_cap INTEGER NOT NULL,
  bytes_used INTEGER NOT NULL DEFAULT 0,
  bytes_cap INTEGER NOT NULL,
  rate_window_start INTEGER NOT NULL DEFAULT 0,
  rate_window_count INTEGER NOT NULL DEFAULT 0,
  starts_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  extensions_used INTEGER NOT NULL DEFAULT 0,
  last_used_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE(account_id, idempotency_key)
);
CREATE INDEX idx_zor_sessions_account ON zor_sessions(account_id, created_at);
CREATE INDEX idx_zor_sessions_expiry ON zor_sessions(expires_at);
