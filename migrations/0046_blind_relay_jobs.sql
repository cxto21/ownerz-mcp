-- Blind Relay jobs (DO/WebSocket, browser ML-KEM pdf_to_text).
-- Metadata only: this table deliberately has NO ciphertext, plaintext,
-- filename, or extracted-text column. Ciphertext chunks live only in
-- the per-account Durable Object's storage until job expiry; D1 keeps
-- the bounded audit row and the per-account nonce uniqueness that
-- makes a captured job un-replayable.
CREATE TABLE IF NOT EXISTS blind_relay_jobs (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  tool TEXT NOT NULL DEFAULT 'pdf_to_text',
  alg TEXT NOT NULL,
  nonce TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  request_plaintext_bytes INTEGER NOT NULL,
  request_chunks INTEGER NOT NULL,
  result_plaintext_bytes INTEGER,
  result_chunks INTEGER,
  error_code TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  completed_at INTEGER,
  UNIQUE (account_id, nonce)
);
CREATE INDEX IF NOT EXISTS idx_blind_relay_jobs_account
  ON blind_relay_jobs(account_id, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_blind_relay_jobs_node
  ON blind_relay_jobs(node_id, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_blind_relay_jobs_expiry
  ON blind_relay_jobs(status, expires_at);
