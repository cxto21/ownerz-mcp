-- Marketplace multi-buyer orders (Sepolia pilot backend, gated in code).
--
-- The listing row (paid_file_unlocks, sale_mode='sale') stays the
-- catalog object; each buyer gets a marketplace_orders row with its
-- OWN single-use payment link, claim token hash, download counter and
-- dispute state, so one sale never consumes the listing for the next
-- buyer. Legacy single-buyer unlocks keep their claim columns and
-- dual-read path untouched; no fake orders are backfilled.
--
-- Split accounting is 97.9% seller / 2.1% Ownerz (take_rate_bps=210,
-- snapshotted per listing/order, fee = floor(gross*210/10000), dust
-- to the seller) recorded in marketplace_order_accounting. This is
-- accounting only until CheckoutV3 (split/dispute escrow) is deployed
-- and wired into pay/verify: the existing CheckoutV2 escrow pays the
-- single bound beneficiary 100%, so order creation stays gated behind
-- MARKETPLACE_ORDERS_ENABLED + Sepolia CheckoutV3 env config in
-- src/marketplace-orders.ts. No mainnet marketplace is promised here.

ALTER TABLE paid_file_unlocks ADD COLUMN max_sales INTEGER
  CHECK (max_sales IS NULL OR (max_sales >= 1 AND max_sales <= 10000));
ALTER TABLE paid_file_unlocks ADD COLUMN sales_count INTEGER NOT NULL DEFAULT 0
  CHECK (sales_count >= 0);
ALTER TABLE paid_file_unlocks ADD COLUMN sales_reserved INTEGER NOT NULL DEFAULT 0
  CHECK (sales_reserved >= 0);
ALTER TABLE paid_file_unlocks ADD COLUMN max_downloads_per_order INTEGER
  CHECK (max_downloads_per_order IS NULL
    OR (max_downloads_per_order >= 1 AND max_downloads_per_order <= 1000));
ALTER TABLE paid_file_unlocks ADD COLUMN dispute_window_hours INTEGER NOT NULL DEFAULT 48
  CHECK (dispute_window_hours >= 1 AND dispute_window_hours <= 168);
ALTER TABLE paid_file_unlocks ADD COLUMN delisted_at INTEGER;

CREATE TABLE IF NOT EXISTS marketplace_orders (
  id TEXT PRIMARY KEY,                       -- order_<32 hex>
  unlock_id TEXT NOT NULL REFERENCES paid_file_unlocks(id),
  seller_account_id TEXT NOT NULL,
  buyer_account_id TEXT,                     -- null for anonymous/private buyers
  payment_link_id TEXT NOT NULL UNIQUE REFERENCES payment_links(id),
  network TEXT NOT NULL DEFAULT 'starknet-sepolia'
    CHECK (network IN ('starknet-sepolia', 'starknet-mainnet')),
  status TEXT NOT NULL DEFAULT 'intent'
    CHECK (status IN ('intent', 'paid_hold', 'disputed', 'released',
                      'refunded', 'expired', 'cancelled')),
  -- Sales-slot lifecycle, CAS-guarded so reserve/convert/release each
  -- happen exactly once against paid_file_unlocks counters.
  slot_status TEXT NOT NULL DEFAULT 'reserved'
    CHECK (slot_status IN ('reserved', 'converted', 'released')),
  claim_token_hash TEXT,                     -- SHA-512, token shown once
  claim_intent_id TEXT,
  currency TEXT NOT NULL CHECK (currency IN ('USDC', 'STRK')),
  reference_cents INTEGER NOT NULL,          -- USD reference sizing the caps
  -- Exact atomic amounts as decimal strings (STRK 18dp overflows JS
  -- numbers). Null only for USD-priced STRK until the intent quotes
  -- the exact atomic amount; split is then snapshotted from it.
  gross_atomic TEXT,
  fee_atomic TEXT,                           -- floor(gross * take_rate_bps / 10000)
  seller_atomic TEXT,                        -- gross - fee (dust to seller)
  take_rate_bps INTEGER NOT NULL DEFAULT 210
    CHECK (take_rate_bps >= 0 AND take_rate_bps <= 3000),
  checkout_version TEXT NOT NULL DEFAULT 'v3_sepolia_configured',
  checkout_policy_id TEXT,
  license_snapshot_hash TEXT,                -- SHA-512 of license/hash at sale time
  downloads INTEGER NOT NULL DEFAULT 0 CHECK (downloads >= 0),
  max_downloads INTEGER NOT NULL DEFAULT 10
    CHECK (max_downloads >= 1 AND max_downloads <= 1000),
  paid_intent_id TEXT,
  paid_tx_hash TEXT,
  paid_at INTEGER,
  dispute_deadline INTEGER,
  download_until INTEGER,
  released_at INTEGER,
  release_tx_hash TEXT,
  refunded_at INTEGER,
  refund_tx_hash TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL               -- unpaid order/slot expiry
);
CREATE INDEX IF NOT EXISTS idx_marketplace_orders_unlock
  ON marketplace_orders(unlock_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_marketplace_orders_seller
  ON marketplace_orders(seller_account_id, created_at);
CREATE INDEX IF NOT EXISTS idx_marketplace_orders_buyer
  ON marketplace_orders(buyer_account_id, created_at);
CREATE INDEX IF NOT EXISTS idx_marketplace_orders_hold
  ON marketplace_orders(status, dispute_deadline);
CREATE INDEX IF NOT EXISTS idx_marketplace_orders_expiry
  ON marketplace_orders(status, expires_at);

CREATE TABLE IF NOT EXISTS marketplace_disputes (
  id TEXT PRIMARY KEY,                       -- dispute_<32 hex>
  order_id TEXT NOT NULL REFERENCES marketplace_orders(id),
  unlock_id TEXT NOT NULL,
  reporter TEXT NOT NULL CHECK (reporter IN ('buyer', 'seller', 'third_party')),
  reason TEXT NOT NULL CHECK (reason IN
    ('malware', 'scam_not_as_described', 'copyright', 'illegal', 'other')),
  evidence_hash TEXT,                        -- SHA-512 only; never file or file key
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'upheld_refund', 'rejected', 'withdrawn')),
  decision_note TEXT,                        -- bounded operator note, no content
  created_at INTEGER NOT NULL,
  decided_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_marketplace_disputes_order
  ON marketplace_disputes(order_id, status);
-- At most one open dispute per order, enforced by the database.
CREATE UNIQUE INDEX IF NOT EXISTS idx_marketplace_disputes_one_open
  ON marketplace_disputes(order_id) WHERE status = 'open';

-- Append-only split accounting. Amounts mirror the order snapshot;
-- reversals are new rows, never edits. No Ownerz credits are issued
-- or settled here: payout/refund move on-chain via escrow only.
CREATE TABLE IF NOT EXISTS marketplace_order_accounting (
  id TEXT PRIMARY KEY,                       -- acct_<32 hex>
  order_id TEXT NOT NULL REFERENCES marketplace_orders(id),
  kind TEXT NOT NULL CHECK (kind IN
    ('seller_accrual', 'fee_accrual', 'seller_reversal', 'fee_reversal')),
  currency TEXT NOT NULL,
  amount_atomic TEXT NOT NULL,
  take_rate_bps INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (order_id, kind)
);
CREATE INDEX IF NOT EXISTS idx_marketplace_accounting_order
  ON marketplace_order_accounting(order_id, created_at);

CREATE TABLE IF NOT EXISTS marketplace_hash_blocklist (
  sha256 TEXT PRIMARY KEY,
  reason TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('reputation', 'dispute', 'report', 'operator')),
  created_at INTEGER NOT NULL
);
