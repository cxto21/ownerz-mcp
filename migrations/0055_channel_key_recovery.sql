-- Wallet-recoverable private channel keys (owner correction 2026-12-23:
-- chat access must not depend only on one browser's localStorage).
--
-- The account registers an ML-KEM-768 recovery public key. Its private
-- key is stored only as ciphertext wrapped client-side under a key
-- derived from a deterministic wallet signature; Ownerz never sees the
-- private key, the wallet signature, or any channel secret. Each
-- channel secret the account wants to recover is sealed client-side to
-- the recovery public key (ML-KEM-768 + AES-256-GCM + HKDF-SHA-512
-- envelope) and stored here as ciphertext only, priced by size x time
-- in the channel creation / save / extend charge, and hard-deleted
-- with the channel at expiry or owner delete. The full #k= link stays
-- the guest invite; a browser-local copy is only an optional cache.
CREATE TABLE IF NOT EXISTS account_channel_recovery_keys (
  account_id TEXT NOT NULL,
  network TEXT NOT NULL,
  alg TEXT NOT NULL,
  public_key TEXT NOT NULL,
  wrapped_private_key TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, network)
);

CREATE TABLE IF NOT EXISTS private_channel_key_envelopes (
  channel_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  network TEXT NOT NULL,
  alg TEXT NOT NULL,
  envelope TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  credits_paid INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (channel_id, account_id)
);
CREATE INDEX IF NOT EXISTS private_channel_key_envelopes_account
  ON private_channel_key_envelopes(account_id, network, expires_at);
CREATE INDEX IF NOT EXISTS private_channel_key_envelopes_expiry
  ON private_channel_key_envelopes(expires_at);
