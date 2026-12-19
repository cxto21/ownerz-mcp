-- Minimal channel organization: reply threads + ephemeral messages.
-- message_ttl_seconds is chosen by the creator at creation (0 = off,
-- 300 = 5 minutes, 3600 = 1 hour), bound into the channel config hash,
-- and immutable afterwards like allow_files/allow_payments. Legacy
-- channels default to 0 (messages kept until channel expiry).
-- parent_message_id is routing metadata only; message content stays
-- ciphertext. expires_at is when the ciphertext row is auto-deleted.
ALTER TABLE private_channels ADD COLUMN message_ttl_seconds INTEGER NOT NULL DEFAULT 0;
ALTER TABLE private_channel_messages ADD COLUMN parent_message_id TEXT;
ALTER TABLE private_channel_messages ADD COLUMN expires_at INTEGER;
CREATE INDEX IF NOT EXISTS private_channel_messages_thread
  ON private_channel_messages(channel_id, parent_message_id);
CREATE INDEX IF NOT EXISTS private_channel_messages_expiry
  ON private_channel_messages(expires_at) WHERE expires_at IS NOT NULL;
