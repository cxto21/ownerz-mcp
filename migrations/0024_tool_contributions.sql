-- Third-party tool revenue sharing. Gated: no rows ship with this
-- migration, and accrual additionally requires
-- TOOL_CONTRIBUTIONS_ENABLED=true plus an approved contributor row.
-- Amounts accrue in microcredits (1 credit = 1,000,000 microcredits)
-- so small jobs split exactly without rounding loss.
CREATE TABLE tool_contributors (
  tool_id TEXT PRIMARY KEY,
  creator_account_id TEXT NOT NULL REFERENCES accounts(id),
  creator_wallet_address TEXT NOT NULL,
  revenue_share_bps INTEGER NOT NULL DEFAULT 8000
    CHECK (revenue_share_bps BETWEEN 0 AND 10000),
  payout_mode TEXT NOT NULL DEFAULT 'credits'
    CHECK (payout_mode IN ('credits', 'escrow', 'private_link')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'suspended')),
  approved_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE tool_revenue_splits (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL UNIQUE,
  tool_id TEXT NOT NULL,
  payer_account_id TEXT NOT NULL REFERENCES accounts(id),
  creator_account_id TEXT NOT NULL REFERENCES accounts(id),
  gross_credits INTEGER NOT NULL CHECK (gross_credits >= 0),
  creator_share_bps INTEGER NOT NULL CHECK (creator_share_bps BETWEEN 0 AND 10000),
  creator_microcredits INTEGER NOT NULL CHECK (creator_microcredits >= 0),
  platform_microcredits INTEGER NOT NULL CHECK (platform_microcredits >= 0),
  payout_mode TEXT NOT NULL CHECK (payout_mode IN ('credits', 'escrow', 'private_link')),
  status TEXT NOT NULL DEFAULT 'accrued'
    CHECK (status IN ('accrued', 'claimed', 'paid', 'reversed')),
  created_at INTEGER NOT NULL,
  settled_at INTEGER,
  CHECK (creator_microcredits + platform_microcredits = gross_credits * 1000000)
);
CREATE INDEX idx_tool_revenue_creator_status
  ON tool_revenue_splits(creator_account_id, status, created_at DESC);
CREATE INDEX idx_tool_revenue_tool_created
  ON tool_revenue_splits(tool_id, created_at DESC);
