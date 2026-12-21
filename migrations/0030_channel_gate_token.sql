-- Token gate token becomes a creator-chosen parameter (STRK or USDC),
-- not a hardcoded STRK threshold. New gated channels store the gate
-- token plus the exact atomic threshold (STRK 18 decimals, USDC 6),
-- bound into config_hash v5. Legacy rows keep gate_threshold_atomic
-- NULL and stay STRK gates verified with the v4 hash until expiry.
ALTER TABLE private_channels ADD COLUMN gate_token TEXT NOT NULL DEFAULT 'STRK';
ALTER TABLE private_channels ADD COLUMN gate_threshold_atomic TEXT;
ALTER TABLE private_channel_gate_challenges ADD COLUMN gate_token TEXT;
ALTER TABLE private_channel_gate_challenges ADD COLUMN threshold_atomic TEXT;
