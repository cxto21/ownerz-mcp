-- Phase 0 slice 0.7: objects carry their own network.
--
-- Payment links, paid file unlocks, soulbound badges and claims,
-- private channels (plus their in-chat payment links and token-gate
-- challenges), and Privacy Bridge intents each store the network they
-- were created on. All pre-existing rows are Starknet Sepolia by
-- construction (mainnet has never been enabled), so the default
-- backfills them correctly.
--
-- Creation binds the creator credential's network in application code
-- and is rejected while that network is disabled, so no mainnet object
-- can be created today. Paying, claiming, clearing, or completing an
-- object from another network is rejected before any intent, RPC, or
-- provider work; an object's intent/claim/challenge rows must carry
-- the same network as the object.
ALTER TABLE payment_links ADD COLUMN network TEXT NOT NULL DEFAULT 'starknet-sepolia'
  CHECK (network IN ('starknet-sepolia', 'starknet-mainnet'));
ALTER TABLE paid_file_unlocks ADD COLUMN network TEXT NOT NULL DEFAULT 'starknet-sepolia'
  CHECK (network IN ('starknet-sepolia', 'starknet-mainnet'));
ALTER TABLE soulbound_badges ADD COLUMN network TEXT NOT NULL DEFAULT 'starknet-sepolia'
  CHECK (network IN ('starknet-sepolia', 'starknet-mainnet'));
ALTER TABLE soulbound_claims ADD COLUMN network TEXT NOT NULL DEFAULT 'starknet-sepolia'
  CHECK (network IN ('starknet-sepolia', 'starknet-mainnet'));
ALTER TABLE private_channels ADD COLUMN network TEXT NOT NULL DEFAULT 'starknet-sepolia'
  CHECK (network IN ('starknet-sepolia', 'starknet-mainnet'));
ALTER TABLE private_channel_payments ADD COLUMN network TEXT NOT NULL DEFAULT 'starknet-sepolia'
  CHECK (network IN ('starknet-sepolia', 'starknet-mainnet'));
ALTER TABLE private_channel_gate_challenges ADD COLUMN network TEXT NOT NULL DEFAULT 'starknet-sepolia'
  CHECK (network IN ('starknet-sepolia', 'starknet-mainnet'));
ALTER TABLE privacy_bridge_intents ADD COLUMN network TEXT NOT NULL DEFAULT 'starknet-sepolia'
  CHECK (network IN ('starknet-sepolia', 'starknet-mainnet'));

CREATE INDEX IF NOT EXISTS idx_payment_links_network_status
  ON payment_links(network, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_paid_file_unlocks_network
  ON paid_file_unlocks(network, expires_at);
CREATE INDEX IF NOT EXISTS idx_soulbound_badges_network_status
  ON soulbound_badges(network, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_private_channels_network
  ON private_channels(network, expires_at);
CREATE INDEX IF NOT EXISTS idx_privacy_bridge_intents_network
  ON privacy_bridge_intents(network, status);
