-- Agent-prepared Media Studio edit links. The URL fragment carries the
-- bearer token; only its SHA-512 hash is stored. Media content never
-- reaches this table: completion stores bounded metadata only.
CREATE TABLE IF NOT EXISTS media_edit_links (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  network TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  media_kind TEXT NOT NULL,
  title TEXT,
  instructions TEXT,
  preset_json TEXT NOT NULL DEFAULT '{}',
  return_mode TEXT NOT NULL DEFAULT 'download',
  status TEXT NOT NULL DEFAULT 'pending',
  idempotency_key TEXT,
  input_hash TEXT,
  result_mode TEXT,
  result_json TEXT,
  expires_at INTEGER NOT NULL,
  opened_at INTEGER,
  completed_at INTEGER,
  cancelled_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS media_edit_links_account_status
  ON media_edit_links (account_id, network, status, expires_at);
CREATE UNIQUE INDEX IF NOT EXISTS media_edit_links_idempotency
  ON media_edit_links (account_id, network, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS media_edit_links_expiry
  ON media_edit_links (status, expires_at);
