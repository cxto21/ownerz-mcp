# Private usernames

Unique `@username` registry, live from v0.26.0.

## Why this is not delivered through the STRK20 pool

The STRK20 privacy pool moves fungible ERC-20 notes: token, amount and
recipient, with no unique identity metadata. The holder of a shielded
note can privately transfer it or withdraw it to a different address.
Anything delivered shielded is therefore a private **bearer pass**,
never a soulbound credential. A custom username token would also need
pool token/screening support that does not exist for an Ownerz identity
token today. Ownerz does not claim otherwise.

## What it is

A private bearer username credential:

- The claimant generates an ECDSA P-256 keypair in their browser or
  agent. Only the public key is sent and stored; the private key never
  reaches Ownerz.
- The public profile (`/u/<name>`) shows no wallet address unless the
  owner publishes a payout address with a signed update.
- Proof of ownership: `POST /api/usernames/<name>/challenge`, sign
  `OWNERZ_USERNAME_V1:<name>:<nonce>` (ECDSA P-256, SHA-256, raw r||s
  base64), then `POST /api/usernames/<name>/verify`. Challenges are
  single-use and expire in 5 minutes. The same proof can update
  display name / payout address.
- Registration price by length (anti-squatting): 3 chars 5000 credits,
  4: 2500, 5: 1000, 6-7: 500, 8+: 200 (100 credits ≈ ~USD 1 estimated reference). Max 5
  usernames per account in the lab. Idempotent registration; exactly
  one ledger debit.

## Honest limits

- Bearer credential: whoever holds the private key controls the name,
  so it is transferable by sharing the key. It is not strict
  soulbound. Losing the key loses the name; there is no recovery.
- Ownerz server-side knows which account paid the registration
  credits, so the name is not unlinkable from Ownerz itself. Funding
  those credits with a private STRK20 top-up hides the payer on-chain.
- For a strict non-transferable credential, use soulbound badges
  (public on-chain). The two can be combined later: a username whose
  owner also proves a badge claim.

## Surfaces

- Web: **Private username** card in the `/app` catalog (keypair
  generated in the tab, private key shown once for backup), public
  profile at `/u/<name>`.
- HTTP: `GET /api/usernames/check/<name>`, `POST/GET /api/usernames`,
  `GET /api/usernames/<name>`, `POST /api/usernames/<name>/challenge`,
  `POST /api/usernames/<name>/verify`.
- MCP: `check_username`, `username_registration_challenge`, `register_username`, `resolve_username`,
  `list_usernames`.
- Private channels: a member may optionally prove this `@username`
  inside a channel by signing a channel+member-bound challenge;
  dual ML-DSA-44 names render with the butterfly **PQC-signed**
  badge, ECDSA-only names with a **verified** badge. Anonymous is
  the channel default; opting in lets the server see that the name
  joined that channel, never a wallet. See
  `docs/private-channels.md`.

Registration requires proof of possession: call `username_registration_challenge` (MCP) or `POST /api/usernames/registration-challenge`, sign `sign_this` locally with the ECDSA P-256 private key (and ML-DSA-44 private key for a dual credential), then register with `challenge_id`, `signature_base64`, and `pqc_signature_base64` when dual. Private keys never reach Ownerz.
