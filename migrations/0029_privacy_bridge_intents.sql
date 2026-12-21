-- Privacy Bridge testnet recovery intents: one row per transfer so a
-- stalled CCTP attestation resumes from the recorded burn, never re-pays.
CREATE TABLE IF NOT EXISTS privacy_bridge_intents (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  idempotency_key TEXT,
  direction TEXT NOT NULL CHECK (direction IN ('evm_to_pool', 'pool_to_evm')),
  evm_chain TEXT NOT NULL CHECK (evm_chain IN ('base_sepolia', 'ethereum_sepolia')),
  amount_usd TEXT NOT NULL,
  amount_micro_usdc TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'created'
    CHECK (status IN ('created', 'attestation_pending', 'attestation_ready', 'completed')),
  burn_tx_hash TEXT,
  claim_tx_hash TEXT,
  attestation_status TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS privacy_bridge_intents_idempotency
  ON privacy_bridge_intents(account_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS privacy_bridge_intents_account
  ON privacy_bridge_intents(account_id, created_at DESC);
