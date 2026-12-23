-- Trial spend-wall credit lots (blind-relay/trial/trade plan, section 2).
--
-- The mainnet 25-credit trial grant already shipped as a plain balance
-- increase; a single integer cannot express "these 25 credits expire in
-- 14 days and cannot buy metered tools, objects, or payout". Credit lots
-- carry that provenance. Only trial lots need rows: the paid portion of a
-- balance is derived as available_credits minus unexpired trial-lot
-- remainder (src/balances.ts), so paid credits keep the existing ledger
-- and never expire.
--
-- Invariant: available_credits = paid_available + SUM(remaining of
-- unexpired trial lots). Expired lots are swept lazily on balance read /
-- debit / reserve (ledger kind 'trial_expired', reference = lot id), so a
-- missed cron can never make expired trial credits spendable.
--
-- Jobs record how they were funded ('paid' | 'trial' | 'mixed' | 'free')
-- and how many trial credits were reserved, so refunds return to the lot
-- they came from and Season 1 paid-use evidence can require funding =
-- 'paid' (mixed counts as trial for points, conservative).

CREATE TABLE IF NOT EXISTS credit_lots (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  network TEXT NOT NULL
    CHECK (network IN ('starknet-sepolia', 'starknet-mainnet')),
  kind TEXT NOT NULL CHECK (kind IN ('trial_mainnet', 'paid', 'grant')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  remaining INTEGER NOT NULL CHECK (remaining >= 0 AND remaining <= amount),
  expires_at INTEGER,
  created_at INTEGER NOT NULL,
  reference_id TEXT NOT NULL,
  UNIQUE(network, kind, reference_id)
);
CREATE INDEX IF NOT EXISTS idx_credit_lots_account_network_expiry
  ON credit_lots(account_id, network, expires_at);
CREATE INDEX IF NOT EXISTS idx_credit_lots_expiry
  ON credit_lots(expires_at) WHERE remaining > 0;

ALTER TABLE jobs ADD COLUMN funding TEXT NOT NULL DEFAULT 'free'
  CHECK (funding IN ('paid', 'trial', 'mixed', 'free'));
ALTER TABLE jobs ADD COLUMN trial_credits_reserved INTEGER NOT NULL DEFAULT 0
  CHECK (trial_credits_reserved >= 0);

-- Legacy jobs: a positive quote was settled from the undifferentiated
-- balance. Season 1 additionally filters to its own network, so legacy
-- mainnet rows can never satisfy Season paid-use evidence either way.
UPDATE jobs SET funding = 'paid' WHERE quote_credits > 0;

-- Backfill lots for mainnet trial grants claimed before lots existed.
-- Remaining is the most trial-favourable reading consistent with the
-- ledger: 25 minus gross mainnet debits recorded since the grant (FIFO,
-- trial spent first), clamped to what is actually available now. Expiry
-- is grant + 14 days, matching the guard copy the grant shipped with;
-- already-expired remainders are removed by the lazy sweep on first
-- balance read, with a 'trial_expired' ledger entry.
INSERT OR IGNORE INTO credit_lots
  (id, account_id, network, kind, amount, remaining, expires_at,
   created_at, reference_id)
SELECT
  'lot_' || l.id,
  l.account_id,
  'starknet-mainnet',
  'trial_mainnet',
  25,
  MAX(0, MIN(
    25,
    COALESCE((SELECT available_credits FROM account_balances
               WHERE account_id = l.account_id
                 AND network = 'starknet-mainnet'), 0),
    25 - COALESCE((SELECT SUM(-amount_credits) FROM ledger_entries
                    WHERE account_id = l.account_id
                      AND network = 'starknet-mainnet'
                      AND amount_credits < 0
                      AND created_at >= l.created_at), 0)
  )),
  l.created_at + 14 * 24 * 3600,
  l.created_at,
  l.reference_id
FROM ledger_entries l
WHERE l.kind = 'trial_grant' AND l.network = 'starknet-mainnet';
