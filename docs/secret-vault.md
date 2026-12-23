# Secret Vault

Client-encrypted storage for API keys, tokens and passwords that
agents need at runtime. Ownerz stores ciphertext only.

## Policy: PQC first

- Default: **PQC** `ownerz.secret.v1.ml-kem-768+aes-256-gcm+hkdf-sha512`
  (ML-KEM-768 encapsulation, HKDF-SHA-512, AES-256-GCM).
- **Hybrid** X25519 + ML-KEM-768 only for transition/interop.
- **Classical** X25519 only behind explicit labeled opt-in
  (`allow_classical_explicit=true`); the UI badge shows the actual
  layer on every secret and grant.
- Negotiation is versioned by algorithm id. The server rejects any
  envelope whose alg/layer does not match the requested policy:
  never a silent downgrade. A grant weaker than the stored layer
  needs `allow_downgrade_explicit=true`.
- Crypto-agility: a future suite is a new alg id plus DEK rewrap.
  Ciphertext is never re-encrypted and the product never needs
  reimplementing for PQC. Ownerz is not the bottleneck: the client
  bundle ships ML-KEM-768 (`@noble/post-quantum` 0.8.0, MIT) so PQC
  works even where the browser lacks native ML-KEM.

## Flow

1. Owner generates a vault recipient keypair in the browser at
   `/vault` and downloads the backup. Private keys live in tab memory
   and the backup file only; never browser storage, never Ownerz.
2. Secret is encrypted on the client (fresh DEK, AES-256-GCM; DEK
   wrapped to the recipient). Server stores envelope + metadata.
3. Agent generates its own recipient keypair locally and calls MCP
   `request_secret_unlock` with public keys, TTL and max uses.
4. Owner opens `approve_url`, imports the vault backup, and approves
   with a fresh web session. The browser rewraps the DEK to the agent
   recipient; plaintext is never materialized server-side.
5. Agent calls `fetch_granted_secret` and decrypts locally.
   Use-counted atomically, audited, revocable, expiring.

## Limits and pricing

Size x retention: **6 credits record + 2 credits per started 4,096
ciphertext characters per started 30 days**, charged on the actual
envelope size. Examples: a typical PQC envelope (~2K characters) is
8 credits / 30 days, 12 / 90 days, 32 / 365 days; a maximum 64 KB
envelope is 38 / 30 days and 422 / 365 days. The fixed record part
covers audit, grants, support and abuse surface, which dominate the
marginal D1 storage cost; the size part stops large notes being
subsidized by small API keys. Caps: 100 secrets and 1 MB ciphertext
per account, 64 KB per envelope, retention 30/90/365 days, grant TTL
up to 7 days, max 100 uses. Quote before charge via
`quote_secret_vault`.

## Refused

Seeds, mnemonics and wallet private keys. Input types are only
`api_key`, `token`, `password`, `note`, with an explicit
`not_seed_or_wallet_key` attestation. The server cannot inspect
ciphertext, so the attestation is client-side and audited; display
names suggesting seeds/keys are rejected.

## Honest limits

Unaudited. Losing the vault backup loses the secrets. A compromised
owner device or agent recipient key compromises granted secrets;
keep grant TTL/uses minimal and revoke on suspicion. Metadata
(display name, type, layer, timing) is visible to Ownerz.
