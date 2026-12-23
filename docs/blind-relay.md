# Blind Relay (DO/WebSocket, browser ML-KEM `pdf_to_text`)

Status: implemented in repo, not yet deployed. Deploy needs the D1
migration `0046_blind_relay_jobs.sql` plus the Durable Object
migration in `wrangler.jsonc` (tag `v1`, `new_sqlite_classes:
["BlindRelayDO"]`), then a live check on ownerz.naiamstudio.com.

## What it proves

A `pdf_to_text` job can run on the account's own browser tab while
Ownerz only routes ciphertext: the PDF is sealed to the node's
ML-KEM-768 public key, extracted locally in the tab (unpdf/pdf.js),
and the result is sealed to a fresh ephemeral ML-KEM-768 reply key.
Worker, Durable Object and D1 never see the PDF, the extracted text,
or any private key.

## Shape

- One Durable Object per account (`idFromName(accountId)`), so
  same-account isolation is structural. Node ownership is also
  checked in D1 at WebSocket upgrade and at `job.create`.
- Roles over one WebSocket endpoint, `GET /api/blind-relay/ws`:
  `role=node&node_id=...` (browser tab) and `role=requester`
  (agent/browser). Auth is the normal session cookie or API key;
  the Worker overwrites the internal headers the DO trusts.
- Node registration: `POST /api/blind-relay/nodes` with a base64
  ML-KEM-768 public key (exactly 1184 bytes); `GET` lists the
  account's nodes with SHA-512 fingerprints for out-of-band pinning.
  The node secret key lives only in tab memory, never browser
  storage; closing the tab takes the node offline.
- Page: `/blind-relay` registers a browser node and can self-test a
  PDF through it. Client bundle: `/assets/blind-relay.js`
  (`npm run build:blind-relay`, source `src/browser/blind-relay-entry.ts`).

## Protocol v1 (`src/blind-relay-protocol.ts`)

Single suite, no negotiation, no downgrade:
`ownerz.blind-relay.v1.ml-kem-768+aes-256-gcm+hkdf-sha512`.
Per payload: fresh DEK, AES-256-GCM per 256 KiB chunk
(IV = random 8-byte prefix || uint32be(seq)), DEK wrapped under an
HKDF-SHA-512 KEK from the ML-KEM-768 shared secret. AAD binds alg,
job id, nonce, tool, direction, seq and total chunks.

Frames: `job.create` (client-chosen `job_<32 hex>`, 32-byte
base64url nonce, reply public key, header) → `job.chunk` × N →
`job.commit`; node answers `job.result` → `job.result.chunk` × N →
`job.result.commit`, or `job.error` with a fixed code only.
`job.resume` replays a ready result after reconnect; `job.ack`
deletes the job; `job.cancel` drops it. Offline nodes/requesters
are served from DO storage until expiry, then an alarm deletes the
ciphertext and marks the D1 row expired.

Caps: request plaintext ≤ 5,000,000 bytes / 20 chunks (mirrors the
hosted tool), result ≤ 4 MiB / 16 chunks, frame ≤ 400,000 chars,
TTL 60–900 s (default 600), ≤ 4 active jobs and ≤ 4 sockets per
role per account, ≤ 8 registered nodes. Nonce is unique per account
forever (D1 `UNIQUE(account_id, nonce)`), so captured jobs cannot
be replayed. Chunk resends are idempotent; conflicting resends are
rejected.

## Data

D1 `blind_relay_jobs` (migration 0046) is metadata only: ids, tool,
alg, nonce, status, sizes, timestamps, error code. It deliberately
has no ciphertext/plaintext/filename/text column. Ciphertext chunks
live only in DO storage until ack/cancel/expiry. The legacy
ciphertext mailbox (`/api/blind-relay/messages`, poll) remains for
compatibility and is now same-account only.

## Honest limits

- Metadata (timing, sizes, node id, tool) is visible to Ownerz.
- Node public keys are server-returned; compare the fingerprint
  shown in the node tab out of band if key substitution is in your
  threat model. Same-account scoping stops other accounts, not a
  malicious server.
- The browser tab must stay open; there is no background execution.
  A queued job whose node never returns simply expires.
- No credits are charged for blind jobs yet; pricing/billing is a
  separate decision. Hosted `pdf_to_text` is unchanged.
- TLS and wallet/session auth remain classical layers; the payload
  layer is PQC. Never claim "full PQC" for the whole surface.
