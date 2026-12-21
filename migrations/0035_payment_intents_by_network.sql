-- Phase 0 slice 0.5: payment intents carry an explicit network.
--
-- payment_intents already stores chain_id; network makes the Phase 0
-- context explicit and is validated for consistency with chain_id on
-- every verify/credit (SN_SEPOLIA <-> starknet-sepolia,
-- SN_MAIN <-> starknet-mainnet; anything else fails closed).
-- Backfill derives network from the stored chain_id. tx_hash stays
-- globally UNIQUE, so one transaction hash can never credit two
-- intents on any network; application code also rejects a tx hash
-- already bound to a different intent before any RPC work.
-- Mainnet top-up creation remains impossible by construction: mainnet
-- is hard-disabled in code and has no escrow/token configuration.
ALTER TABLE payment_intents ADD COLUMN network TEXT NOT NULL DEFAULT 'starknet-sepolia'
  CHECK (network IN ('starknet-sepolia', 'starknet-mainnet'));
UPDATE payment_intents
   SET network = CASE WHEN chain_id = 'SN_MAIN'
                      THEN 'starknet-mainnet'
                      ELSE 'starknet-sepolia' END;
CREATE INDEX IF NOT EXISTS idx_payment_intents_network_status
  ON payment_intents(network, status, expires_at);
