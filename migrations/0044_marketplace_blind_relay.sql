ALTER TABLE paid_file_unlocks ADD COLUMN sale_mode TEXT NOT NULL DEFAULT 'sale';
ALTER TABLE paid_file_unlocks ADD COLUMN visibility TEXT NOT NULL DEFAULT 'unlisted';
ALTER TABLE paid_file_unlocks ADD COLUMN preview_text TEXT;
ALTER TABLE paid_file_unlocks ADD COLUMN license_terms TEXT;
ALTER TABLE paid_file_unlocks ADD COLUMN file_sha256 TEXT;
ALTER TABLE paid_file_unlocks ADD COLUMN commission_bps INTEGER NOT NULL DEFAULT 210;
ALTER TABLE paid_file_unlocks ADD COLUMN dispute_status TEXT NOT NULL DEFAULT 'none';
ALTER TABLE paid_file_unlocks ADD COLUMN dispute_until INTEGER;
CREATE INDEX IF NOT EXISTS idx_unlock_marketplace ON paid_file_unlocks(visibility, network, expires_at);
CREATE INDEX IF NOT EXISTS idx_unlock_hash ON paid_file_unlocks(file_sha256);
CREATE TABLE IF NOT EXISTS blind_relay_nodes (
  id TEXT PRIMARY KEY, account_id TEXT NOT NULL, public_key TEXT NOT NULL,
  alg TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, revoked_at INTEGER
);
CREATE TABLE IF NOT EXISTS blind_relay_messages (
  id TEXT PRIMARY KEY, node_id TEXT NOT NULL, ciphertext TEXT NOT NULL, alg TEXT NOT NULL,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, delivered_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_relay_messages_node ON blind_relay_messages(node_id, delivered_at, expires_at);
