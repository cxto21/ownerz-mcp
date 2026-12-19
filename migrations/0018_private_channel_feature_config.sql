-- Immutable per-channel feature config chosen by the creator at creation.
-- Default off for new channels (enforced in code); legacy channels created
-- before this toggle keep files/payments enabled via the column default.
-- config_hash binds channel id + feature flags + limits + verifier so a
-- tampered row is rejected server-side.
ALTER TABLE private_channels ADD COLUMN allow_files INTEGER NOT NULL DEFAULT 1;
ALTER TABLE private_channels ADD COLUMN allow_payments INTEGER NOT NULL DEFAULT 1;
ALTER TABLE private_channels ADD COLUMN config_hash TEXT;
