-- Trade rooms (Starknet Sepolia only pilot).
--
-- Two sides, up to 5 signers per side, independent portions per signer
-- (STRK/USDC, public escrow or private STRK20). Accepting the current
-- terms hash locks a signer's portions by creating escrow intent
-- records; when every signer on both sides has locked, the room is
-- locked and signers confirm. Confirmation never settles anything by
-- itself: intents move to release_pending_operator and settlement is
-- only real after on-chain lock verification + operator release.
-- Expiry/cancel move lock intents to refund_pending_operator; no
-- refund is claimed until a refund tx exists. Chat is ciphertext only
-- with a versioned algorithm id per message (PQC-first envelope).
CREATE TABLE IF NOT EXISTS trade_rooms (
  id TEXT PRIMARY KEY,
  network TEXT NOT NULL DEFAULT 'starknet-sepolia'
    CHECK (network = 'starknet-sepolia'),
  chain_id TEXT NOT NULL DEFAULT 'SN_SEPOLIA'
    CHECK (chain_id = 'SN_SEPOLIA'),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'locked', 'confirmed', 'cancelled', 'expired')),
  title TEXT NOT NULL DEFAULT '',
  created_by_account_id TEXT NOT NULL,
  creator_address TEXT NOT NULL,
  terms_version INTEGER NOT NULL DEFAULT 1,
  terms_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  locked_at INTEGER,
  confirmed_at INTEGER,
  cancelled_at INTEGER,
  expired_at INTEGER
);
CREATE INDEX IF NOT EXISTS trade_rooms_creator_status
  ON trade_rooms (created_by_account_id, status, expires_at);
CREATE INDEX IF NOT EXISTS trade_rooms_status_expiry
  ON trade_rooms (status, expires_at);

CREATE TABLE IF NOT EXISTS trade_room_signers (
  room_id TEXT NOT NULL REFERENCES trade_rooms(id),
  side TEXT NOT NULL CHECK (side IN ('a', 'b')),
  signer_address TEXT NOT NULL,
  account_id TEXT,
  accepted_terms_hash TEXT,
  accepted_at INTEGER,
  confirmed_at INTEGER,
  cancel_requested_at INTEGER,
  PRIMARY KEY (room_id, signer_address)
);
CREATE INDEX IF NOT EXISTS trade_room_signers_account
  ON trade_room_signers (account_id, room_id);

CREATE TABLE IF NOT EXISTS trade_room_portions (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES trade_rooms(id),
  side TEXT NOT NULL CHECK (side IN ('a', 'b')),
  signer_address TEXT NOT NULL,
  token TEXT NOT NULL CHECK (token IN ('STRK', 'USDC')),
  token_address TEXT NOT NULL,
  amount_atomic TEXT NOT NULL,
  amount_display TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('public', 'private')),
  recipient_address TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS trade_room_portions_room
  ON trade_room_portions (room_id, side, signer_address);

-- Escrow intent records: same concepts as payment_intents (payer,
-- beneficiary, token, chain, intent hash commitment, status, tx hash,
-- expiry) but trade portions are not Ownerz credits, so they never
-- enter payment_intents and never credit a balance.
CREATE TABLE IF NOT EXISTS trade_escrow_intents (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES trade_rooms(id),
  portion_id TEXT NOT NULL REFERENCES trade_room_portions(id),
  terms_version INTEGER NOT NULL,
  terms_hash TEXT NOT NULL,
  network TEXT NOT NULL DEFAULT 'starknet-sepolia'
    CHECK (network = 'starknet-sepolia'),
  chain_id TEXT NOT NULL DEFAULT 'SN_SEPOLIA',
  payer_address TEXT NOT NULL,
  beneficiary_address TEXT NOT NULL,
  token TEXT NOT NULL CHECK (token IN ('STRK', 'USDC')),
  token_address TEXT NOT NULL,
  amount_atomic TEXT NOT NULL,
  amount_display TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('public', 'private')),
  escrow_contract_address TEXT,
  intent_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'awaiting_onchain_lock'
    CHECK (status IN (
      'awaiting_onchain_lock', 'release_pending_operator',
      'refund_pending_operator', 'void'
    )),
  tx_hash TEXT UNIQUE,
  release_tx_hash TEXT,
  refund_tx_hash TEXT,
  settled_at INTEGER,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  UNIQUE (portion_id, terms_version)
);
CREATE INDEX IF NOT EXISTS trade_escrow_intents_room
  ON trade_escrow_intents (room_id, status);

-- Ciphertext only. alg/layer are versioned per message so the badge
-- shown to users is the layer actually used, never a silent downgrade.
CREATE TABLE IF NOT EXISTS trade_room_messages (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES trade_rooms(id),
  sender_address TEXT NOT NULL,
  account_id TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  iv TEXT NOT NULL,
  alg TEXT NOT NULL,
  layer TEXT NOT NULL CHECK (layer IN ('pqc', 'hybrid', 'classical')),
  byte_size INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS trade_room_messages_room
  ON trade_room_messages (room_id, created_at, id);
