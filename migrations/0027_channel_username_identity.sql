-- Optional signed @username identity in private channels. Anonymous is
-- the default: these columns stay NULL/0 unless a member proves
-- ownership of a registered username by signing a channel+member-bound
-- challenge (ECDSA P-256, plus ML-DSA-44 when the name is a dual
-- credential). No wallet address is stored or shown. The identity is
-- snapshotted onto each message at post time so history keeps its
-- verified sender even after the member seat idles out; clearing the
-- identity affects future messages only. Rows are deleted with the
-- channel at expiry.
ALTER TABLE private_channel_members ADD COLUMN username TEXT;
ALTER TABLE private_channel_members ADD COLUMN identity_pqc INTEGER NOT NULL DEFAULT 0;
ALTER TABLE private_channel_messages ADD COLUMN sender_username TEXT;
ALTER TABLE private_channel_messages ADD COLUMN sender_pqc INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS private_channel_identity_challenges (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  username TEXT NOT NULL,
  nonce TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS private_channel_identity_challenges_channel
  ON private_channel_identity_challenges(channel_id, expires_at);
