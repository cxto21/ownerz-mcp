-- Escrow release tracking: credited intents released by the operator to the
-- server-side beneficiary. Exactly-once is enforced on-chain by the checkout
-- contract (status HELD -> RELEASED); these columns are the off-chain record.
ALTER TABLE payment_intents ADD COLUMN released_at INTEGER;
ALTER TABLE payment_intents ADD COLUMN release_tx_hash TEXT;
