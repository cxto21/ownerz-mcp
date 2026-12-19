-- Soulbound badges (Starknet Sepolia only). A creator defines a badge
-- (name/event/image/max claims/claim expiry); anyone with the claim link
-- mints one non-transferable token per wallet from the OwnerzSoulboundBadge
-- contract. Badge terms are hashed into the on-chain badge_id, so the
-- Worker holds no minting key and terms cannot be altered after creation.
-- Public badge: the claim transaction links wallet and event on-chain.
CREATE TABLE soulbound_badges (
  id TEXT PRIMARY KEY,
  creator_account_id TEXT NOT NULL REFERENCES accounts(id),
  issuer_address TEXT NOT NULL,
  name TEXT NOT NULL,
  event_name TEXT,
  description TEXT,
  image_url TEXT,
  metadata_hash TEXT NOT NULL,
  badge_id TEXT NOT NULL,
  salt TEXT NOT NULL,
  max_claims INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_soulbound_badges_creator ON soulbound_badges(creator_account_id, created_at);
CREATE INDEX idx_soulbound_badges_badge_id ON soulbound_badges(badge_id);
CREATE TABLE soulbound_claims (
  id TEXT PRIMARY KEY,
  badge_link_id TEXT NOT NULL REFERENCES soulbound_badges(id),
  claimer_address TEXT NOT NULL,
  token_id TEXT NOT NULL,
  tx_hash TEXT NOT NULL,
  claimed_at INTEGER NOT NULL,
  UNIQUE(badge_link_id, claimer_address)
);
CREATE INDEX idx_soulbound_claims_badge ON soulbound_claims(badge_link_id, claimed_at);
