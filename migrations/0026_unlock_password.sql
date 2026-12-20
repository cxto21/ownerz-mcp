-- Optional password protection for paid file unlocks. The seller client
-- derives a key with PBKDF2-HMAC-SHA-512 (random salt, stored iterations)
-- and sends only SHA-512(derived key) as the verifier; the password and
-- derived key never reach Ownerz at creation. Buyers prove the password
-- by re-deriving locally; the server hashes the proof and compares.
ALTER TABLE paid_file_unlocks ADD COLUMN password_salt TEXT;
ALTER TABLE paid_file_unlocks ADD COLUMN password_verifier TEXT;
ALTER TABLE paid_file_unlocks ADD COLUMN password_iterations INTEGER;
