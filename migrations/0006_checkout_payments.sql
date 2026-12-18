-- Ownerz Checkout escrow payments (Starknet Sepolia).
--
-- The public payment destination is the checkout contract, not a personal
-- treasury wallet. Rebuild payment_intents without treasury_address and add
-- the checkout binding: intent_hash commitment, payer, checkout contract,
-- and the server-side beneficiary snapshot (never returned to payers).
-- Legacy pending wallet-transfer intents keep NULL checkout/intent_hash and
-- can never be credited under the escrow model.
--
-- Apply before deploying Worker code that inserts the new columns.

CREATE TABLE payment_intents_new (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  credits INTEGER NOT NULL,
  amount_micro_usdc INTEGER NOT NULL,
  checkout_contract_address TEXT,
  beneficiary_address TEXT,
  payer_address TEXT,
  intent_hash TEXT,
  token_address TEXT NOT NULL,
  chain_id TEXT NOT NULL,
  status TEXT NOT NULL,
  tx_hash TEXT UNIQUE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  credited_at INTEGER
);

INSERT INTO payment_intents_new
  (id, account_id, credits, amount_micro_usdc, checkout_contract_address,
   beneficiary_address, payer_address, intent_hash, token_address, chain_id,
   status, tx_hash, expires_at, created_at, credited_at)
SELECT
  id, account_id, credits, amount_micro_usdc, NULL,
  NULL, NULL, NULL, token_address, chain_id,
  status, tx_hash, expires_at, created_at, NULL
FROM payment_intents;

DROP TABLE payment_intents;
ALTER TABLE payment_intents_new RENAME TO payment_intents;

CREATE UNIQUE INDEX idx_payment_intents_intent_hash
  ON payment_intents(intent_hash)
  WHERE intent_hash IS NOT NULL;
CREATE INDEX idx_payment_intents_account_status
  ON payment_intents(account_id, status, expires_at);
