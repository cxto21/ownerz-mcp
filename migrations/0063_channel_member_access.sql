-- Per-member revocable private-channel access (owner direction
-- 2026-12-24): personal wallet-bound ACL instead of everyone sharing
-- one bearer room key. Legacy bearer channels keep working unchanged
-- (access_mode='bearer', epoch 0). Member/mixed channels carry an
-- epoch key generated client-side and wrapped individually to each
-- active member's ML-KEM-768 recovery public key
-- (ML-KEM-768 + AES-256-GCM + HKDF-SHA-512 envelope, ciphertext only
-- here). Revoking a member deletes their wraps, invalidates their
-- seat token, and rotates the epoch for future messages/files;
-- plaintext already seen cannot be un-seen (stated in UI/docs).
-- Soulbound badge id is optional public proof metadata only, never
-- an access credential.
ALTER TABLE private_channels ADD COLUMN access_mode TEXT NOT NULL DEFAULT 'bearer';
ALTER TABLE private_channels ADD COLUMN current_epoch INTEGER NOT NULL DEFAULT 0;
ALTER TABLE private_channels ADD COLUMN epoch_rotation_pending INTEGER NOT NULL DEFAULT 0;
ALTER TABLE private_channel_members ADD COLUMN acl_member_id TEXT;
ALTER TABLE private_channel_messages ADD COLUMN epoch INTEGER NOT NULL DEFAULT 0;
ALTER TABLE private_channel_files ADD COLUMN epoch INTEGER NOT NULL DEFAULT 0;
ALTER TABLE private_channel_messages ADD COLUMN sender_acl_member_id TEXT;
ALTER TABLE private_channel_messages ADD COLUMN sender_display_name TEXT;
ALTER TABLE private_channel_messages ADD COLUMN sender_identity_mode TEXT;
ALTER TABLE private_channel_messages ADD COLUMN sender_fingerprint TEXT;

CREATE TABLE IF NOT EXISTS private_channel_acl_members (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  network TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  status TEXT NOT NULL DEFAULT 'pending_key',
  public_key TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  soulbound_badge_id TEXT,
  identity_mode TEXT NOT NULL DEFAULT 'wallet_pseudonym',
  display_name TEXT,
  display_name_key TEXT,
  display_name_locked INTEGER NOT NULL DEFAULT 0,
  username TEXT,
  identity_pqc INTEGER NOT NULL DEFAULT 0,
  invite_id TEXT,
  requested_at INTEGER,
  decided_at INTEGER,
  decided_by TEXT,
  joined_at INTEGER NOT NULL,
  expires_at INTEGER,
  revoked_at INTEGER,
  last_seen_at INTEGER NOT NULL,
  UNIQUE(channel_id, account_id)
);
CREATE INDEX IF NOT EXISTS idx_channel_acl_channel
  ON private_channel_acl_members(channel_id, status, role);
CREATE INDEX IF NOT EXISTS idx_channel_acl_account
  ON private_channel_acl_members(account_id, network, status);

CREATE TABLE IF NOT EXISTS private_channel_member_invites (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  created_by TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  credential_hash TEXT NOT NULL,
  max_uses INTEGER NOT NULL DEFAULT 1,
  uses INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  recipient_fingerprint TEXT,
  kind TEXT NOT NULL DEFAULT 'room',
  approval_mode TEXT NOT NULL DEFAULT 'approval',
  auto_approve_cap INTEGER NOT NULL DEFAULT 0,
  auto_approved INTEGER NOT NULL DEFAULT 0,
  direct_account_id TEXT,
  direct_username TEXT,
  wrapped_epoch_envelope TEXT,
  envelope_size_bytes INTEGER NOT NULL DEFAULT 0,
  credits_paid INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_channel_invites_channel
  ON private_channel_member_invites(channel_id, status, expires_at);

CREATE TABLE IF NOT EXISTS private_channel_epoch_wraps (
  channel_id TEXT NOT NULL,
  acl_member_id TEXT NOT NULL,
  epoch INTEGER NOT NULL,
  alg TEXT NOT NULL,
  envelope TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  credits_paid INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY(channel_id, acl_member_id, epoch)
);
CREATE INDEX IF NOT EXISTS idx_channel_epoch_wraps_expiry
  ON private_channel_epoch_wraps(expires_at);

CREATE TABLE IF NOT EXISTS private_channel_access_audit (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  actor_account_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target_member_id TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_channel_access_audit_channel
  ON private_channel_access_audit(channel_id, created_at);

-- Display names may repeat; identity is credential/fingerprint/@username.
CREATE INDEX IF NOT EXISTS idx_channel_acl_display_name
  ON private_channel_acl_members(channel_id, display_name_key)
  WHERE display_name_key IS NOT NULL AND status NOT IN ('revoked','rejected');
CREATE INDEX IF NOT EXISTS idx_channel_acl_queue
  ON private_channel_acl_members(channel_id, status, requested_at);
