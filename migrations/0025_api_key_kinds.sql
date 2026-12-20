-- API-key kind discipline: every credential row is exactly one of
-- 'user' (issued API key), 'trial', 'session' (internal web-session
-- backing row, never issued as a bearer key) or 'oauth' (grant backing
-- row). Kind, never the key prefix, decides listing, limits and whether
-- the key-management endpoints may touch a row.
UPDATE api_keys SET kind = 'trial' WHERE key_prefix LIKE 'ownerz_trial%';
UPDATE api_keys SET kind = 'oauth' WHERE key_prefix = 'oauth';
UPDATE api_keys SET kind = 'user' WHERE kind = 'api_key';

CREATE INDEX IF NOT EXISTS idx_api_keys_account_kind
  ON api_keys(account_id, kind, revoked_at, expires_at);

-- Idempotency claims for API-key create/rotate: a replayed request gets
-- 409 and the one-time plaintext is never shown again.
CREATE TABLE IF NOT EXISTS api_key_idempotency (
  account_id TEXT NOT NULL REFERENCES accounts(id),
  idempotency_key TEXT NOT NULL,
  operation TEXT NOT NULL,
  key_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, idempotency_key)
);
