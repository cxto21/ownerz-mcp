-- Secret Vault: client-encrypted envelopes only. Ownerz stores
-- ciphertext + wrapped DEK + algorithm id; never plaintext, never a
-- recipient private key, never a seed or wallet private key.
CREATE TABLE IF NOT EXISTS secret_vault_items (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  network TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  secret_type TEXT NOT NULL,
  alg TEXT NOT NULL,
  alg_version INTEGER NOT NULL,
  layer TEXT NOT NULL,
  envelope_json TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  credits_paid INTEGER NOT NULL,
  retention_days INTEGER NOT NULL,
  recipient_fingerprint TEXT NOT NULL,
  idempotency_key TEXT,
  input_hash TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS secret_vault_idempotency
  ON secret_vault_items (account_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS secret_vault_account
  ON secret_vault_items (account_id, network, deleted_at, expires_at);

CREATE TABLE IF NOT EXISTS secret_vault_grants (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  network TEXT NOT NULL,
  agent_label TEXT NOT NULL DEFAULT '',
  alg TEXT NOT NULL,
  layer TEXT NOT NULL,
  recipient_public_json TEXT NOT NULL,
  recipient_fingerprint TEXT NOT NULL,
  scope TEXT NOT NULL,
  max_uses INTEGER NOT NULL,
  uses INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  wrapped_envelope_json TEXT,
  created_at INTEGER NOT NULL,
  approved_at INTEGER,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS secret_vault_grants_account
  ON secret_vault_grants (account_id, status, expires_at);
CREATE INDEX IF NOT EXISTS secret_vault_grants_item
  ON secret_vault_grants (item_id, status);

CREATE TABLE IF NOT EXISTS secret_vault_audit (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  network TEXT NOT NULL,
  item_id TEXT,
  grant_id TEXT,
  event TEXT NOT NULL,
  alg TEXT,
  layer TEXT,
  actor TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS secret_vault_audit_account
  ON secret_vault_audit (account_id, created_at);
