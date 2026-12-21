-- Phase 0 slice 0.4: credentials are bound to a network server-side.
--
-- api_keys.network is the source of truth for every credential kind
-- (user, trial, session backing row, oauth grant backing row).
-- oauth_tokens and oauth_authorization_codes inherit the network of
-- their backing api_keys row at issue time and are checked against it
-- on every authentication; web_sessions.network must match its backing
-- key's network; wallet_challenges.network is the network the SNIP-12
-- challenge was issued for (the signed typed data includes it).
-- All pre-existing rows are Sepolia. Mainnet credentials cannot be
-- created while mainnet is hard-disabled in code (src/network.ts);
-- the CHECK only bounds the value space.
ALTER TABLE api_keys ADD COLUMN network TEXT NOT NULL DEFAULT 'starknet-sepolia'
  CHECK (network IN ('starknet-sepolia', 'starknet-mainnet'));
ALTER TABLE oauth_tokens ADD COLUMN network TEXT NOT NULL DEFAULT 'starknet-sepolia'
  CHECK (network IN ('starknet-sepolia', 'starknet-mainnet'));
ALTER TABLE oauth_authorization_codes ADD COLUMN network TEXT NOT NULL DEFAULT 'starknet-sepolia'
  CHECK (network IN ('starknet-sepolia', 'starknet-mainnet'));
ALTER TABLE web_sessions ADD COLUMN network TEXT NOT NULL DEFAULT 'starknet-sepolia'
  CHECK (network IN ('starknet-sepolia', 'starknet-mainnet'));
ALTER TABLE wallet_challenges ADD COLUMN network TEXT NOT NULL DEFAULT 'starknet-sepolia'
  CHECK (network IN ('starknet-sepolia', 'starknet-mainnet'));

-- Backfill OAuth rows from their backing grant key (a no-op today since
-- everything is Sepolia, but keeps the inheritance invariant explicit).
UPDATE oauth_tokens
   SET network = COALESCE(
     (SELECT network FROM api_keys WHERE api_keys.id = oauth_tokens.api_key_id),
     'starknet-sepolia');
UPDATE oauth_authorization_codes
   SET network = COALESCE(
     (SELECT network FROM api_keys
       WHERE api_keys.id = oauth_authorization_codes.api_key_id),
     'starknet-sepolia');
UPDATE web_sessions
   SET network = COALESCE(
     (SELECT network FROM api_keys WHERE api_keys.id = web_sessions.api_key_id),
     'starknet-sepolia');

CREATE INDEX IF NOT EXISTS idx_api_keys_account_network
  ON api_keys(account_id, network, revoked_at, expires_at);
