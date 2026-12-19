CREATE TABLE IF NOT EXISTS usernames (
  username TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  public_key_jwk TEXT NOT NULL,
  display_name TEXT,
  payout_address TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  credits_charged INTEGER NOT NULL,
  idempotency_key TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_usernames_idempotency ON usernames(account_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_usernames_account ON usernames(account_id);
CREATE TABLE IF NOT EXISTS username_challenges (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  nonce TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL
);
