-- Soulbound badge version 2, signed issuer terms. A version 2 badge stores the
-- issuer signature over the SNIP-12 badge terms and the contract
-- address from creation time. The claim link carries the signature.
-- The contract checks the signature with SRC6 at claim time.
-- Version 1 rows keep contract_version 1 and no signature.
-- Apply this migration before the version 2 contract address is set
-- in the Worker configuration.
ALTER TABLE soulbound_badges ADD COLUMN contract_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE soulbound_badges ADD COLUMN issuer_signature TEXT;
ALTER TABLE soulbound_badges ADD COLUMN contract_address TEXT;
