-- Payment links (Starknet Sepolia only). A creator sets an amount and the
-- allowed payment mode (public, private STRK20, or both); the payer opens
-- /pay/<id>, connects a wallet, and only then is a checkout intent created
-- bound to that payer. Funds go to the Ownerz Checkout escrow, never
-- directly to a personal wallet; on verified payment the creator account
-- is credited exactly once and the escrow release is owed to the creator
-- beneficiary address snapshotted on the intent.
CREATE TABLE payment_links (
  id TEXT PRIMARY KEY,
  creator_account_id TEXT NOT NULL REFERENCES accounts(id),
  credits INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USDC',
  allowed_modes TEXT NOT NULL DEFAULT 'both',
  note TEXT,
  beneficiary_address TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  active_intent_id TEXT,
  active_intent_expires_at INTEGER,
  paid_intent_id TEXT,
  paid_tx_hash TEXT,
  paid_at INTEGER,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_payment_links_creator ON payment_links(creator_account_id, created_at);
CREATE INDEX idx_payment_links_status ON payment_links(status, expires_at);
ALTER TABLE payment_intents ADD COLUMN payment_link_id TEXT;
CREATE INDEX idx_payment_intents_link ON payment_intents(payment_link_id);
