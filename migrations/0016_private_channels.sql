-- Private E2E channels: the Worker stores ciphertext only. The channel
-- secret lives in the URL fragment (never sent to the server); only a
-- SHA-256 access verifier and message ciphertext/IV are stored.
CREATE TABLE IF NOT EXISTS private_channels (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  api_key_id TEXT,
  idempotency_key TEXT,
  input_hash TEXT,
  access_verifier TEXT NOT NULL,
  name_ciphertext TEXT,
  name_iv TEXT,
  max_members INTEGER NOT NULL,
  credits_paid INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS private_channels_idempotency
  ON private_channels(account_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS private_channels_account_expiry
  ON private_channels(account_id, expires_at);
CREATE INDEX IF NOT EXISTS private_channels_expiry ON private_channels(expires_at);

CREATE TABLE IF NOT EXISTS private_channel_members (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  member_token_hash TEXT NOT NULL,
  joined_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS private_channel_members_channel
  ON private_channel_members(channel_id, last_seen_at);

CREATE TABLE IF NOT EXISTS private_channel_messages (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  iv TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS private_channel_messages_channel_time
  ON private_channel_messages(channel_id, created_at);
