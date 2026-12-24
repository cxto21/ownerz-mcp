-- Secret Storage: optional BYOK provider keys/profiles and accesses
-- (channel invites, agent profiles), sealed client-side to the account
-- ML-KEM-768 recovery key. Ciphertext + metadata only; the server
-- never sees plaintext, provider keys, or wallet signatures.
CREATE TABLE IF NOT EXISTS secret_storage_items (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  network TEXT NOT NULL,
  kind TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  provider_id TEXT,
  alg TEXT NOT NULL,
  envelope TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  recipient_fingerprint TEXT NOT NULL,
  credits_paid INTEGER NOT NULL DEFAULT 0,
  retention_days INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_secret_storage_account
  ON secret_storage_items(account_id, network, expires_at);
