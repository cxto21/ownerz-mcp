-- Expiry Center extension idempotency. One row per account/network/key;
-- result_json is bounded metadata only (never content or secrets).
CREATE TABLE IF NOT EXISTS expiry_extensions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  network TEXT NOT NULL
    CHECK (network IN ('starknet-sepolia', 'starknet-mainnet')),
  item_type TEXT NOT NULL,
  item_id TEXT NOT NULL,
  days INTEGER NOT NULL CHECK (days > 0 AND days <= 365),
  credits INTEGER NOT NULL CHECK (credits >= 0),
  idempotency_key TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'completed', 'failed')),
  result_json TEXT,
  created_at INTEGER NOT NULL,
  completed_at INTEGER,
  UNIQUE (account_id, network, idempotency_key)
);
CREATE INDEX IF NOT EXISTS expiry_extensions_account_item
  ON expiry_extensions (account_id, network, item_type, item_id, created_at);
