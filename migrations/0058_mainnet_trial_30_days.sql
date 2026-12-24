-- Mainnet trial expiry: 14 -> 30 days (owner decision 2026-12-24).
-- Existing unexpired lots/keys extend to claim + 30 days, never
-- shorten; expired lots/keys do not revive. Purchased (paid) credits
-- have no expiry and are untouched.
UPDATE credit_lots
   SET expires_at = created_at + 30 * 24 * 3600
 WHERE network = 'starknet-mainnet'
   AND kind = 'trial_mainnet'
   AND remaining > 0
   AND expires_at IS NOT NULL
   AND expires_at > unixepoch()
   AND expires_at < created_at + 30 * 24 * 3600;

UPDATE api_keys
   SET expires_at = created_at + 30 * 24 * 3600
 WHERE network = 'starknet-mainnet'
   AND kind = 'trial'
   AND revoked_at IS NULL
   AND expires_at > unixepoch()
   AND expires_at < created_at + 30 * 24 * 3600;
