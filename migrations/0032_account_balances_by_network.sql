-- Phase 0 slice 0.2: balances by network.
-- One row per (account, network). Sepolia rows are backfilled exactly
-- from the legacy accounts columns, which stay as a mirror-written
-- Sepolia copy for one release and are not dropped here. Mainnet rows
-- are NOT backfilled: they are created lazily at zero on first access
-- and mainnet is hard-disabled in code (src/network.ts), so a mainnet
-- balance is never debitable in this phase. Testnet and mainnet
-- credits are never converted or mixed.
CREATE TABLE IF NOT EXISTS account_balances (
  account_id TEXT NOT NULL REFERENCES accounts(id),
  network TEXT NOT NULL CHECK (network IN ('starknet-sepolia', 'starknet-mainnet')),
  available_credits INTEGER NOT NULL DEFAULT 0 CHECK (available_credits >= 0),
  reserved_credits INTEGER NOT NULL DEFAULT 0 CHECK (reserved_credits >= 0),
  spent_credits INTEGER NOT NULL DEFAULT 0 CHECK (spent_credits >= 0),
  PRIMARY KEY (account_id, network)
);
INSERT OR IGNORE INTO account_balances
  (account_id, network, available_credits, reserved_credits, spent_credits)
SELECT id, 'starknet-sepolia', balance_credits, reserved_credits, spent_credits
  FROM accounts;
