-- Security and operations hardening.
-- Rate-limit subjects and audit subjects are stored only as SHA-256 hashes.
-- Audit metadata is allowlisted in src/security.ts and must never contain file
-- content, extracted text, email addresses, API keys, signatures, or private keys.

ALTER TABLE accounts ADD COLUMN deleted_at INTEGER;
ALTER TABLE accounts ADD COLUMN deletion_requested_at INTEGER;

CREATE TABLE IF NOT EXISTS rate_limit_buckets (
  scope TEXT NOT NULL,
  subject_hash TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  window_seconds INTEGER NOT NULL CHECK (window_seconds > 0),
  count INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (scope, subject_hash, window_start, window_seconds)
);
CREATE INDEX IF NOT EXISTS idx_rate_limit_buckets_expiry
  ON rate_limit_buckets(window_start, window_seconds);

CREATE TABLE IF NOT EXISTS security_audit_events (
  id TEXT PRIMARY KEY,
  account_id TEXT,
  actor_type TEXT NOT NULL,
  event_type TEXT NOT NULL,
  outcome TEXT NOT NULL,
  request_id TEXT,
  subject_hash TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_security_audit_account_created
  ON security_audit_events(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_audit_event_created
  ON security_audit_events(event_type, created_at DESC);

CREATE TABLE IF NOT EXISTS operational_flags (
  flag_key TEXT PRIMARY KEY,
  blocked INTEGER NOT NULL DEFAULT 0 CHECK (blocked IN (0, 1)),
  reason_code TEXT NOT NULL DEFAULT 'none',
  updated_by_hash TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS account_deletion_requests (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL,
  export_acknowledged INTEGER NOT NULL DEFAULT 0 CHECK (export_acknowledged IN (0, 1)),
  forfeit_credits INTEGER NOT NULL DEFAULT 0 CHECK (forfeit_credits IN (0, 1)),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  completed_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_account_deletion_account_status
  ON account_deletion_requests(account_id, status, created_at DESC);
