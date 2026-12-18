-- Ownerz private STRK20 top-up intents (Starknet Sepolia).
--
-- A private intent is bound by intent_commitment = poseidon(tag, secret).
-- The secret is generated server-side, stored only AES-GCM encrypted plus a
-- SHA-256 hash for integrity checks, and is never returned to clients or
-- placed onchain. The STRK20 helper is the expected payer of record; the
-- account wallet remains the authenticated Ownerz account, not the public
-- payer. Existing public intents default to payment_mode='public'.

ALTER TABLE payment_intents ADD COLUMN payment_mode TEXT NOT NULL DEFAULT 'public';
ALTER TABLE payment_intents ADD COLUMN helper_address TEXT;
ALTER TABLE payment_intents ADD COLUMN intent_commitment TEXT;
ALTER TABLE payment_intents ADD COLUMN secret_ciphertext TEXT;
ALTER TABLE payment_intents ADD COLUMN secret_iv TEXT;
ALTER TABLE payment_intents ADD COLUMN secret_hash TEXT;

CREATE UNIQUE INDEX idx_payment_intents_intent_commitment
  ON payment_intents(intent_commitment)
  WHERE intent_commitment IS NOT NULL;
CREATE INDEX idx_payment_intents_mode_status
  ON payment_intents(payment_mode, status, expires_at);
