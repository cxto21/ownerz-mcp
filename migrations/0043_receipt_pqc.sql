-- Persist the ML-DSA-44 co-signature with every receipt so retrieval,
-- mail drafts, and evidence export return the same dual signature that
-- was issued, instead of only the fresh-run response carrying it.
ALTER TABLE receipts ADD COLUMN pqc_algorithm TEXT;
ALTER TABLE receipts ADD COLUMN pqc_signature TEXT;
ALTER TABLE receipts ADD COLUMN pqc_public_key_spki TEXT;
