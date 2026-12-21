-- Paid file unlock: seller encrypts the file client-side with a random
-- file key; Ownerz stores ciphertext chunks plus the file key wrapped
-- by the server master key (key escrow, honestly not E2E against
-- Ownerz). The wrapped key is released only after the linked payment
-- link verifies paid; payout goes to the seller address via escrow.
CREATE TABLE IF NOT EXISTS paid_file_unlocks (
  id TEXT PRIMARY KEY,
  seller_account_id TEXT NOT NULL,
  payment_link_id TEXT NOT NULL,
  idempotency_key TEXT,
  input_hash TEXT,
  title TEXT NOT NULL,
  description TEXT,
  plaintext_size INTEGER NOT NULL,
  ciphertext_size INTEGER NOT NULL,
  chunk_count INTEGER NOT NULL,
  metadata_ciphertext TEXT NOT NULL,
  metadata_iv TEXT NOT NULL,
  wrapped_key_ciphertext TEXT,
  wrapped_key_iv TEXT,
  credits_paid INTEGER NOT NULL,
  claim_token_hash TEXT,
  claim_intent_id TEXT,
  downloads INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS paid_file_unlocks_idempotency
  ON paid_file_unlocks(seller_account_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS paid_file_unlocks_seller ON paid_file_unlocks(seller_account_id, created_at);
CREATE INDEX IF NOT EXISTS paid_file_unlocks_expiry ON paid_file_unlocks(expires_at);

CREATE TABLE IF NOT EXISTS paid_file_unlock_chunks (
  unlock_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  ciphertext TEXT NOT NULL,
  iv TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  PRIMARY KEY (unlock_id, chunk_index)
);
