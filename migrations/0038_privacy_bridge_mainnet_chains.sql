-- Privacy Bridge mainnet: allow Base/Ethereum mainnet EVM chains.
-- SQLite cannot alter a CHECK constraint, so rebuild the table.
CREATE TABLE privacy_bridge_intents_new (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  idempotency_key TEXT,
  direction TEXT NOT NULL CHECK (direction IN ('evm_to_pool', 'pool_to_evm')),
  evm_chain TEXT NOT NULL CHECK (evm_chain IN ('base_sepolia', 'ethereum_sepolia', 'base', 'ethereum')),
  amount_usd TEXT NOT NULL,
  amount_micro_usdc TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'created'
    CHECK (status IN ('created', 'attestation_pending', 'attestation_ready', 'completed')),
  burn_tx_hash TEXT,
  claim_tx_hash TEXT,
  attestation_status TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  network TEXT NOT NULL DEFAULT 'starknet-sepolia'
    CHECK (network IN ('starknet-sepolia', 'starknet-mainnet'))
);
INSERT INTO privacy_bridge_intents_new
  (id, account_id, idempotency_key, direction, evm_chain, amount_usd,
   amount_micro_usdc, status, burn_tx_hash, claim_tx_hash,
   attestation_status, created_at, updated_at, network)
SELECT id, account_id, idempotency_key, direction, evm_chain, amount_usd,
   amount_micro_usdc, status, burn_tx_hash, claim_tx_hash,
   attestation_status, created_at, updated_at, network
FROM privacy_bridge_intents;
DROP TABLE privacy_bridge_intents;
ALTER TABLE privacy_bridge_intents_new RENAME TO privacy_bridge_intents;
CREATE UNIQUE INDEX IF NOT EXISTS privacy_bridge_intents_idempotency
  ON privacy_bridge_intents(account_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS privacy_bridge_intents_account
  ON privacy_bridge_intents(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_privacy_bridge_intents_network
  ON privacy_bridge_intents(network, status);
