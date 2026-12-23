-- Season 1 points (testnet ledger, separate from credits and from any
-- future mainnet season). One row per points event; the balance is the
-- sum of matured rows, never a mutable counter. Idempotency keys are
-- globally unique so a retried claim, webhook replay, or double tap can
-- never award twice. Points are a loyalty/reputation record: not a
-- token, not transferable, no conversion or profit promise.
CREATE TABLE IF NOT EXISTS season_points_events (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  season TEXT NOT NULL DEFAULT 'season1',
  network TEXT NOT NULL DEFAULT 'starknet-sepolia'
    CHECK (network IN ('starknet-sepolia', 'starknet-mainnet')),
  kind TEXT NOT NULL,
  category TEXT NOT NULL
    CHECK (category IN ('product', 'social', 'community', 'referral')),
  points INTEGER NOT NULL CHECK (points > 0 AND points <= 10000),
  state TEXT NOT NULL
    CHECK (state IN ('pending', 'matured', 'clawed_back', 'rejected')),
  idempotency_key TEXT NOT NULL UNIQUE,
  evidence_hash TEXT,
  period_day TEXT NOT NULL,
  period_week TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  matures_at INTEGER,
  decided_at INTEGER,
  decision_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_season_points_account_state
  ON season_points_events(account_id, season, network, state);
CREATE INDEX IF NOT EXISTS idx_season_points_account_period
  ON season_points_events(account_id, period_day, period_week, category);

-- Tracked share link: opaque code, no wallet or username in the URL.
CREATE TABLE IF NOT EXISTS season_share_links (
  code TEXT PRIMARY KEY,
  account_id TEXT NOT NULL UNIQUE REFERENCES accounts(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
-- Click dedupe: visitor hash uses a daily-rotating salt input; raw IP
-- and user agent are never stored.
CREATE TABLE IF NOT EXISTS season_share_clicks (
  link_code TEXT NOT NULL REFERENCES season_share_links(code),
  visitor_hash TEXT NOT NULL,
  day TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (link_code, visitor_hash, day)
);

-- Social proof submissions. One row per normalized post URL, ever, so
-- the same post cannot be claimed by two accounts.
CREATE TABLE IF NOT EXISTS season_social_proofs (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  provider TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('daily_share', 'weekly_post')),
  url TEXT NOT NULL,
  url_hash TEXT NOT NULL UNIQUE,
  evidence_hash TEXT,
  status TEXT NOT NULL
    CHECK (status IN ('verified', 'pending_verification', 'rejected')),
  created_at INTEGER NOT NULL,
  decided_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_season_proofs_account
  ON season_social_proofs(account_id, created_at DESC);

-- Referrals: one referrer per referred account, ever. States move
-- pending -> verified only after the referred account really uses a
-- tool; paid consumption is tracked separately and matures later.
CREATE TABLE IF NOT EXISTS season_referral_codes (
  code TEXT PRIMARY KEY,
  account_id TEXT NOT NULL UNIQUE REFERENCES accounts(id),
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS season_referrals (
  id TEXT PRIMARY KEY,
  referrer_account_id TEXT NOT NULL REFERENCES accounts(id),
  referred_account_id TEXT NOT NULL UNIQUE REFERENCES accounts(id),
  code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'verified', 'rejected')),
  paid_status TEXT NOT NULL DEFAULT 'none'
    CHECK (paid_status IN ('none', 'pending', 'verified')),
  created_at INTEGER NOT NULL,
  verified_at INTEGER,
  paid_verified_at INTEGER,
  CHECK (referrer_account_id <> referred_account_id)
);
CREATE INDEX IF NOT EXISTS idx_season_referrals_referrer
  ON season_referrals(referrer_account_id, status, created_at DESC);

-- Social account links (Telegram first). The subject id is stored as a
-- SHA-512 hash for uniqueness plus an AES-256-GCM ciphertext, because
-- membership checks need the raw id; it is decrypted in memory only.
CREATE TABLE IF NOT EXISTS season_social_links (
  account_id TEXT NOT NULL REFERENCES accounts(id),
  provider TEXT NOT NULL,
  subject_hash TEXT NOT NULL,
  subject_enc TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'unlinked')),
  linked_at INTEGER NOT NULL,
  unlinked_at INTEGER,
  PRIMARY KEY (account_id, provider),
  UNIQUE (provider, subject_hash)
);
CREATE TABLE IF NOT EXISTS season_link_codes (
  code_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  provider TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL
);
-- Telegram webhook update dedupe (replays return the stored outcome).
CREATE TABLE IF NOT EXISTS season_telegram_updates (
  update_id INTEGER PRIMARY KEY,
  processed_at INTEGER NOT NULL
);
