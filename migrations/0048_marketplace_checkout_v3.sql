-- Marketplace CheckoutV3 Sepolia wiring (backend gate).
--
-- Orders now pay the deployed OwnerzMarketplaceEscrow on Starknet
-- Sepolia (policy 1 USDC / policy 11 STRK, both 210 bps) instead of
-- the CheckoutV2 payment-link escrow that paid one beneficiary 100%.
-- The per-order payment_links row stays only as the unique placeholder
-- created with the order; it is marked paid/cancelled with the order
-- and generic payment-link intent creation refuses marketplace order
-- links, so there is no V2 bypass around the split/dispute escrow.
--
-- order_hash is the poseidon commitment binding secret, seller,
-- token, amount and policy. The secret itself is stored only
-- envelope-encrypted (secret_ciphertext/secret_iv, same scheme as
-- private top-up intents) and is returned solely to the claim-token
-- holder inside private-pay / confirm / dispute calldata.
-- Sepolia only: no mainnet column or promise is added here.

ALTER TABLE marketplace_orders ADD COLUMN checkout_escrow_address TEXT;
ALTER TABLE marketplace_orders ADD COLUMN checkout_helper_address TEXT;
ALTER TABLE marketplace_orders ADD COLUMN seller_address TEXT;
ALTER TABLE marketplace_orders ADD COLUMN token_address TEXT;
ALTER TABLE marketplace_orders ADD COLUMN payment_mode TEXT
  CHECK (payment_mode IS NULL OR payment_mode IN ('public', 'private'));
ALTER TABLE marketplace_orders ADD COLUMN payer_address TEXT;
ALTER TABLE marketplace_orders ADD COLUMN order_hash TEXT;
ALTER TABLE marketplace_orders ADD COLUMN secret_ciphertext TEXT;
ALTER TABLE marketplace_orders ADD COLUMN secret_iv TEXT;
ALTER TABLE marketplace_orders ADD COLUMN intent_expires_at INTEGER;
ALTER TABLE marketplace_orders ADD COLUMN escrow_expiry INTEGER;
ALTER TABLE marketplace_orders ADD COLUMN buyer_confirmed_at INTEGER;
ALTER TABLE marketplace_orders ADD COLUMN confirm_tx_hash TEXT;
ALTER TABLE marketplace_orders ADD COLUMN dispute_tx_hash TEXT;

-- One on-chain order hash can settle at most one backend order.
CREATE UNIQUE INDEX IF NOT EXISTS idx_marketplace_orders_order_hash
  ON marketplace_orders(order_hash) WHERE order_hash IS NOT NULL;
