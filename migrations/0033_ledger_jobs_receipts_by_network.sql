-- Phase 0 slice 0.3: ledger, jobs, and receipts carry their network.
--
-- The legacy UNIQUE constraints ((kind, reference_id) on ledger_entries
-- and receipts, (account_id, idempotency_key) on jobs) are stricter than
-- the per-network uniqueness Phase 0 needs: the same idempotency key must
-- be usable once per network. SQLite cannot drop a table constraint, so
-- each table is rebuilt: create the new shape, copy every row verbatim
-- with network = 'starknet-sepolia' (all pre-existing rows are Sepolia),
-- drop the old table, rename. No other table references these three, so
-- the rebuild cannot orphan foreign keys. Row counts and contents are
-- preserved exactly; rehearsed locally against a populated copy before
-- applying to production.
--
-- Uniqueness becomes (network, kind, reference_id) for ledger/receipts
-- and (account_id, network, idempotency_key) for jobs. Application code
-- additionally rejects replaying one reference across networks
-- (cross_network_replay): reference ids are globally unique job/intent
-- ids, so a second network claiming the same reference is never a
-- legitimate second credit.

CREATE TABLE ledger_entries_new (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  kind TEXT NOT NULL,
  amount_credits INTEGER NOT NULL,
  reference_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  network TEXT NOT NULL DEFAULT 'starknet-sepolia'
    CHECK (network IN ('starknet-sepolia', 'starknet-mainnet')),
  UNIQUE(network, kind, reference_id)
);
INSERT INTO ledger_entries_new
  (id, account_id, kind, amount_credits, reference_id, created_at, network)
SELECT id, account_id, kind, amount_credits, reference_id, created_at,
       'starknet-sepolia'
  FROM ledger_entries;
DROP TABLE ledger_entries;
ALTER TABLE ledger_entries_new RENAME TO ledger_entries;
CREATE INDEX idx_ledger_account_created
  ON ledger_entries(account_id, created_at DESC);
CREATE INDEX idx_ledger_account_network_created
  ON ledger_entries(account_id, network, created_at DESC);

CREATE TABLE jobs_new (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  api_key_id TEXT NOT NULL REFERENCES api_keys(id),
  tool_id TEXT NOT NULL,
  quote_credits INTEGER NOT NULL,
  status TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  output_hash TEXT,
  result_ciphertext TEXT,
  result_iv TEXT,
  result_expires_at INTEGER,
  receipt_id TEXT,
  error_code TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  network TEXT NOT NULL DEFAULT 'starknet-sepolia'
    CHECK (network IN ('starknet-sepolia', 'starknet-mainnet')),
  UNIQUE(account_id, network, idempotency_key)
);
INSERT INTO jobs_new
  (id, account_id, api_key_id, tool_id, quote_credits, status,
   idempotency_key, input_hash, output_hash, result_ciphertext, result_iv,
   result_expires_at, receipt_id, error_code, created_at, updated_at, network)
SELECT id, account_id, api_key_id, tool_id, quote_credits, status,
       idempotency_key, input_hash, output_hash, result_ciphertext, result_iv,
       result_expires_at, receipt_id, error_code, created_at, updated_at,
       'starknet-sepolia'
  FROM jobs;
DROP TABLE jobs;
ALTER TABLE jobs_new RENAME TO jobs;
CREATE INDEX idx_jobs_account_created
  ON jobs(account_id, created_at DESC);
CREATE INDEX idx_jobs_account_network_created
  ON jobs(account_id, network, created_at DESC);

CREATE TABLE receipts_new (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  kind TEXT NOT NULL,
  reference_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  signature TEXT NOT NULL,
  algorithm TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  network TEXT NOT NULL DEFAULT 'starknet-sepolia'
    CHECK (network IN ('starknet-sepolia', 'starknet-mainnet')),
  UNIQUE(network, kind, reference_id)
);
INSERT INTO receipts_new
  (id, account_id, kind, reference_id, payload_json, signature, algorithm,
   created_at, network)
SELECT id, account_id, kind, reference_id, payload_json, signature,
       algorithm, created_at, 'starknet-sepolia'
  FROM receipts;
DROP TABLE receipts;
ALTER TABLE receipts_new RENAME TO receipts;
CREATE INDEX idx_receipts_account_network_created
  ON receipts(account_id, network, created_at DESC);
