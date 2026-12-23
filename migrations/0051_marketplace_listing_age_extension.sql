-- Marketplace listing age + seller extension.
-- listed_at is the first time a listing entered listed visibility and
-- is never moved by an extension, so age/reputation cannot be reset
-- by paying for more time. Existing listed rows backfill from their
-- creation time (the best available evidence for pre-0051 rows).
ALTER TABLE paid_file_unlocks ADD COLUMN listed_at INTEGER;
UPDATE paid_file_unlocks
   SET listed_at = created_at
 WHERE visibility = 'listed' AND listed_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_unlock_listed_at
  ON paid_file_unlocks(visibility, network, listed_at);

-- One row per paid extension attempt. The seller-scoped idempotency
-- key makes retries exactly-once: a replay returns the recorded
-- extension instead of charging or extending again.
CREATE TABLE IF NOT EXISTS paid_file_unlock_extensions (
  id TEXT PRIMARY KEY,
  unlock_id TEXT NOT NULL REFERENCES paid_file_unlocks(id),
  seller_account_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  days INTEGER NOT NULL CHECK (days IN (1, 7, 30)),
  credits INTEGER NOT NULL CHECK (credits > 0),
  previous_expires_at INTEGER NOT NULL,
  new_expires_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'completed', 'failed')),
  created_at INTEGER NOT NULL,
  completed_at INTEGER,
  UNIQUE (seller_account_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_unlock_extensions_unlock
  ON paid_file_unlock_extensions(unlock_id, created_at);
