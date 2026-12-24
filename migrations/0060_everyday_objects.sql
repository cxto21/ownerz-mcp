CREATE TABLE IF NOT EXISTS everyday_objects (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('short_link','bio_page','poll_maker','form_builder','booking_page')),
  slug TEXT NOT NULL,
  owner_account_id TEXT NOT NULL,
  network TEXT NOT NULL,
  config_json TEXT NOT NULL,
  responses_json TEXT NOT NULL DEFAULT '[]',
  response_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(kind, slug)
);
CREATE INDEX IF NOT EXISTS idx_everyday_objects_owner
  ON everyday_objects(owner_account_id, network, expires_at);
CREATE INDEX IF NOT EXISTS idx_everyday_objects_expiry
  ON everyday_objects(expires_at);
