-- Ownerz Platform + Connect (testnet/demo only).
--
-- Third-party products register against an Ownerz developer account,
-- receive a publishable key (public identifier, origin-bound) and a
-- secret key (shown once, stored only as a SHA-512 hash plus a display
-- prefix), and connect end users through a hosted PKCE authorization
-- page that issues short-lived, scoped, spend-capped sessions.
--
-- Every platform row is bound to Starknet Sepolia testnet by CHECK:
-- platform billing can never debit a mainnet balance in this phase.
-- Billing operations claim (product_id, idempotency_key) before any
-- debit, so a replay or a concurrent duplicate can never double-charge.
-- Auth codes and session tokens are stored only as SHA-512 hashes.
-- Webhook signing secrets are never stored: they are derived per
-- product/version from the server master key (HKDF-SHA-512) and only
-- their hash + prefix are recorded for identification.

CREATE TABLE IF NOT EXISTS platform_products (
  id TEXT PRIMARY KEY,
  owner_account_id TEXT NOT NULL REFERENCES accounts(id),
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  network TEXT NOT NULL DEFAULT 'starknet-sepolia'
    CHECK (network = 'starknet-sepolia'),
  billing_mode TEXT NOT NULL DEFAULT 'developer'
    CHECK (billing_mode IN ('developer', 'user', 'hybrid')),
  -- Developer share of a hybrid charge, basis points (0..10000).
  developer_share_bps INTEGER NOT NULL DEFAULT 10000
    CHECK (developer_share_bps BETWEEN 0 AND 10000),
  allowed_origins TEXT NOT NULL DEFAULT '[]',
  redirect_uris TEXT NOT NULL DEFAULT '[]',
  webhook_url TEXT,
  webhook_secret_version INTEGER NOT NULL DEFAULT 1,
  webhook_secret_hash TEXT,
  webhook_secret_prefix TEXT,
  max_charge_credits INTEGER NOT NULL DEFAULT 1000
    CHECK (max_charge_credits BETWEEN 1 AND 100000),
  daily_cap_credits INTEGER NOT NULL DEFAULT 10000
    CHECK (daily_cap_credits BETWEEN 1 AND 1000000),
  storage_quota_bytes INTEGER NOT NULL DEFAULT 10485760
    CHECK (storage_quota_bytes BETWEEN 1024 AND 104857600),
  -- Internal api_keys backing row (kind='platform', unusable key
  -- material) so existing channel/unlock services can account their
  -- creation fee against a real credential row. Never issued, never
  -- listed, never accepted as a bearer key by core authenticate().
  backing_api_key_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_platform_products_owner
  ON platform_products(owner_account_id, created_at DESC);

CREATE TABLE IF NOT EXISTS platform_keys (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES platform_products(id),
  kind TEXT NOT NULL CHECK (kind IN ('publishable', 'secret')),
  -- Publishable keys are public identifiers: the full value is the
  -- lookup key. Secret keys store only key_hash (SHA-512 hex) and a
  -- short display prefix; the plaintext is shown exactly once.
  key_value TEXT,
  key_hash TEXT,
  key_prefix TEXT NOT NULL,
  scopes TEXT NOT NULL DEFAULT '[]',
  spending_cap_credits INTEGER NOT NULL DEFAULT 0
    CHECK (spending_cap_credits >= 0),
  spent_credits INTEGER NOT NULL DEFAULT 0 CHECK (spent_credits >= 0),
  expires_at INTEGER,
  revoked_at INTEGER,
  last_used_at INTEGER,
  created_at INTEGER NOT NULL,
  CHECK ((kind = 'publishable' AND key_value IS NOT NULL AND key_hash IS NULL)
      OR (kind = 'secret' AND key_hash IS NOT NULL AND key_value IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_platform_keys_value
  ON platform_keys(key_value) WHERE key_value IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_platform_keys_hash
  ON platform_keys(key_hash) WHERE key_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_platform_keys_product
  ON platform_keys(product_id, kind, revoked_at);

-- One opaque subject per (product, user account). The subject is the
-- only user identifier a product ever sees; wallet, username and email
-- never leave Ownerz through Connect.
CREATE TABLE IF NOT EXISTS platform_connect_users (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES platform_products(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  subject TEXT NOT NULL UNIQUE,
  backing_api_key_id TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (product_id, account_id)
);

CREATE TABLE IF NOT EXISTS platform_auth_codes (
  code_hash TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES platform_products(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  scopes TEXT NOT NULL,
  spending_cap_credits INTEGER NOT NULL CHECK (spending_cap_credits >= 0),
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_platform_codes_expiry
  ON platform_auth_codes(expires_at);

CREATE TABLE IF NOT EXISTS platform_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  product_id TEXT NOT NULL REFERENCES platform_products(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  scopes TEXT NOT NULL,
  spending_cap_credits INTEGER NOT NULL CHECK (spending_cap_credits >= 0),
  spent_credits INTEGER NOT NULL DEFAULT 0 CHECK (spent_credits >= 0),
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_platform_sessions_product_account
  ON platform_sessions(product_id, account_id, revoked_at);
CREATE INDEX IF NOT EXISTS idx_platform_sessions_expiry
  ON platform_sessions(expires_at);

-- Idempotent billing claim. The row is inserted (status='pending')
-- before any credit moves; debits carry ledger references derived
-- from this id, so the ledger uniqueness is a second guard. A failed
-- operation may be reclaimed by the same key + same input hash; a
-- settled operation replays its stored result forever.
CREATE TABLE IF NOT EXISTS platform_billing_operations (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES platform_products(id),
  idempotency_key TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  kind TEXT NOT NULL,
  reference_id TEXT,
  billing_mode TEXT NOT NULL CHECK (billing_mode IN ('developer', 'user', 'hybrid')),
  credits INTEGER NOT NULL CHECK (credits >= 1),
  developer_credits INTEGER NOT NULL DEFAULT 0 CHECK (developer_credits >= 0),
  user_credits INTEGER NOT NULL DEFAULT 0 CHECK (user_credits >= 0),
  developer_account_id TEXT NOT NULL,
  user_account_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'settled', 'failed', 'refunded')),
  caps_reserved INTEGER NOT NULL DEFAULT 0,
  result_json TEXT,
  error_code TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (product_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_platform_billing_product_created
  ON platform_billing_operations(product_id, created_at DESC);

-- Atomic per-product daily spend counter (UTC day bucket). Incremented
-- with a conditional UPDATE so concurrent charges cannot pass the cap.
CREATE TABLE IF NOT EXISTS platform_daily_spend (
  product_id TEXT NOT NULL REFERENCES platform_products(id),
  day TEXT NOT NULL,
  spent_credits INTEGER NOT NULL DEFAULT 0 CHECK (spent_credits >= 0),
  PRIMARY KEY (product_id, day)
);

-- Namespaced storage, priced size x time. Values are stored as an
-- encrypted envelope (AES-256-GCM, PQC-ready wrap); the Worker sees
-- plaintext in memory on write/read, so this is not end-to-end
-- encryption and is documented as such.
CREATE TABLE IF NOT EXISTS platform_storage_objects (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES platform_products(id),
  namespace TEXT NOT NULL,
  object_key TEXT NOT NULL,
  user_account_id TEXT,
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
  content_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  ciphertext TEXT NOT NULL,
  iv TEXT NOT NULL,
  credits_paid INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (product_id, namespace, object_key)
);
CREATE INDEX IF NOT EXISTS idx_platform_storage_product_ns
  ON platform_storage_objects(product_id, namespace, expires_at);
CREATE INDEX IF NOT EXISTS idx_platform_storage_expiry
  ON platform_storage_objects(expires_at);

CREATE TABLE IF NOT EXISTS platform_entitlements (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES platform_products(id),
  account_id TEXT NOT NULL,
  entitlement_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'revoked')),
  metadata_json TEXT NOT NULL DEFAULT '{}',
  expires_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (product_id, account_id, entitlement_key)
);
CREATE INDEX IF NOT EXISTS idx_platform_entitlements_lookup
  ON platform_entitlements(product_id, account_id, status);

-- Platform wrappers around existing primitives (private channel,
-- payment request, paid file unlock). Records the billing operation
-- and whether the hybrid user-share rebate to the developer landed,
-- so a replay never rebates twice.
CREATE TABLE IF NOT EXISTS platform_primitives (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES platform_products(id),
  kind TEXT NOT NULL CHECK (kind IN ('channel', 'payment_request', 'unlock')),
  external_id TEXT,
  creator_account_id TEXT NOT NULL,
  user_account_id TEXT,
  billing_operation_id TEXT,
  fee_credits INTEGER NOT NULL DEFAULT 0,
  rebate_credits INTEGER NOT NULL DEFAULT 0,
  rebate_done INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT,
  status TEXT NOT NULL DEFAULT 'created',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (product_id, kind, idempotency_key)
);

CREATE TABLE IF NOT EXISTS platform_webhook_deliveries (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES platform_products(id),
  event_type TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'delivered', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_status_code INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_platform_webhooks_product_created
  ON platform_webhook_deliveries(product_id, created_at DESC);
