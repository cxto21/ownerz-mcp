-- External registered-tool payments (Sepolia pilot).
-- Money stays in the existing Ownerz Checkout escrow via a single-use
-- payment link; this table only binds that link to a registry tool and
-- stores the SHA-512 hash of the one-time invocation access token.
CREATE TABLE external_tool_payments (
  id TEXT PRIMARY KEY,
  payment_link_id TEXT NOT NULL UNIQUE REFERENCES payment_links(id),
  creator_account_id TEXT NOT NULL REFERENCES accounts(id),
  network TEXT NOT NULL,
  registry_address TEXT NOT NULL,
  registry_tool_id INTEGER NOT NULL,
  creator_address TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  manifest_uri TEXT,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  mode TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'quoted',
  access_token_hash TEXT,
  access_expires_at INTEGER,
  consumed_at INTEGER,
  paid_intent_id TEXT,
  paid_tx_hash TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_external_tool_payments_creator
  ON external_tool_payments(creator_account_id, created_at);
CREATE INDEX idx_external_tool_payments_token
  ON external_tool_payments(access_token_hash);
