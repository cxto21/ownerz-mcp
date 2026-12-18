-- Closed Proton mail loop. Pending mail input is encrypted with the same
-- server-side AES-GCM envelope as job results and is erased on delivery,
-- rejection, or expiry. Sender and Message-ID values are stored only as hashes.
ALTER TABLE mail_orders ADD COLUMN sender_hash TEXT;
ALTER TABLE mail_orders ADD COLUMN message_id_hash TEXT;
ALTER TABLE mail_orders ADD COLUMN idempotency_key TEXT;
ALTER TABLE mail_orders ADD COLUMN input_ciphertext TEXT;
ALTER TABLE mail_orders ADD COLUMN input_iv TEXT;
ALTER TABLE mail_orders ADD COLUMN attachment_metadata_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE mail_orders ADD COLUMN expires_at INTEGER;
ALTER TABLE mail_orders ADD COLUMN approved_at INTEGER;
ALTER TABLE mail_orders ADD COLUMN rejected_at INTEGER;
ALTER TABLE mail_orders ADD COLUMN executed_job_id TEXT;
ALTER TABLE mail_orders ADD COLUMN claim_expires_at INTEGER;
ALTER TABLE mail_orders ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE mail_orders ADD COLUMN error_code TEXT;
ALTER TABLE mail_orders ADD COLUMN updated_at INTEGER;

UPDATE mail_orders
   SET expires_at = created_at + 86400,
       updated_at = created_at
 WHERE expires_at IS NULL;

CREATE UNIQUE INDEX idx_mail_orders_account_idempotency
  ON mail_orders(account_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE UNIQUE INDEX idx_mail_orders_account_message
  ON mail_orders(account_id, message_id_hash)
  WHERE message_id_hash IS NOT NULL;

CREATE INDEX idx_mail_orders_account_status_expiry
  ON mail_orders(account_id, status, expires_at);
