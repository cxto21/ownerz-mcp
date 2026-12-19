-- Hosted encrypted Private Brain memories: paid by size + retention time.
-- Only ciphertext + size/date metadata; text/source/tags live inside the
-- encrypted envelope. Local Private Brain stays free and user-owned.
CREATE TABLE IF NOT EXISTS hosted_memories (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  api_key_id TEXT,
  idempotency_key TEXT,
  ciphertext TEXT NOT NULL,
  iv TEXT NOT NULL,
  envelope_version INTEGER NOT NULL DEFAULT 1,
  byte_size INTEGER NOT NULL,
  credits_paid INTEGER NOT NULL,
  retention_days INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  grace_until INTEGER NOT NULL,
  extended_count INTEGER NOT NULL DEFAULT 0,
  last_extended_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS hosted_memories_idempotency
  ON hosted_memories(account_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS hosted_memories_account_expiry
  ON hosted_memories(account_id, expires_at);
CREATE INDEX IF NOT EXISTS hosted_memories_grace
  ON hosted_memories(grace_until);
