-- Token-gated private channels (gated clearance). Creator-chosen at
-- creation and bound into config_hash v4: mode read_write (clearance
-- to read and write) or public_read_write (link holders read, only
-- cleared members write), shielded STRK threshold, periodic recheck.
-- No wallet, viewing key, or exact balance is stored; only clearance
-- expiry and a hash of the on-chain subject pseudonym.
ALTER TABLE private_channels ADD COLUMN gate_mode TEXT NOT NULL DEFAULT 'off';
ALTER TABLE private_channels ADD COLUMN gate_threshold_strk INTEGER NOT NULL DEFAULT 0;
ALTER TABLE private_channels ADD COLUMN gate_recheck_seconds INTEGER NOT NULL DEFAULT 0;
ALTER TABLE private_channel_members ADD COLUMN gate_cleared_until INTEGER;
ALTER TABLE private_channel_members ADD COLUMN gate_subject_hash TEXT;
CREATE TABLE IF NOT EXISTS private_channel_gate_challenges (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  nonce TEXT NOT NULL,
  threshold_strk INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  tx_hash TEXT,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS private_channel_gate_tx_unique
  ON private_channel_gate_challenges(tx_hash) WHERE tx_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS private_channel_gate_channel
  ON private_channel_gate_challenges(channel_id, expires_at);
