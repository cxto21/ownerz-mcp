-- Optional ML-DSA-44 second factor for the private username credential.
-- NULL = legacy ECDSA P-256-only credential (existing rows keep working
-- unchanged). Non-NULL = base64 SubjectPublicKeyInfo (SPKI) of an
-- ML-DSA-44 public key; ownership proofs then require BOTH the ECDSA
-- signature and a valid ML-DSA-44 signature over the same challenge.
-- Only the public key is stored; the private key never reaches Ownerz.
ALTER TABLE usernames ADD COLUMN pqc_public_key_spki TEXT;
