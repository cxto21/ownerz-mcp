-- Private channel files and in-chat payment requests.
-- Files are client-encrypted AES-256-GCM chunks; filename/type metadata is
-- also ciphertext. The server sees only sizes, timing, and chunk counts.
CREATE TABLE IF NOT EXISTS private_channel_files (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  idempotency_key TEXT,
  input_hash TEXT,
  metadata_ciphertext TEXT NOT NULL,
  metadata_iv TEXT NOT NULL,
  plaintext_size INTEGER NOT NULL,
  ciphertext_size INTEGER NOT NULL,
  chunk_count INTEGER NOT NULL,
  credits_paid INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS private_channel_files_idempotency
  ON private_channel_files(account_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS private_channel_files_channel
  ON private_channel_files(channel_id, created_at);

CREATE TABLE IF NOT EXISTS private_channel_file_chunks (
  file_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  ciphertext TEXT NOT NULL,
  iv TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  PRIMARY KEY (file_id, chunk_index)
);

-- Association only: payment terms/status live in payment_links, and the
-- shareable card travels inside the encrypted channel message.
CREATE TABLE IF NOT EXISTS private_channel_payments (
  payment_link_id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS private_channel_payments_channel
  ON private_channel_payments(channel_id, created_at);
