# Trade room

Two-sided swap rooms on **Starknet Sepolia only** (testnet pilot).
No mainnet, no real-money settlement, no Ownerz credits: trade
portions are not credits and never enter a credit balance or
`payment_intents`.

Page: `/trade` (create / open) and `/trade/:id` (room). Sidebar:
**Trade room**. Catalog: `trade_room` card (free, Sepolia only),
opens `/trade` like Secret Vault opens `/vault`.

## Model

- Two sides, `a` and `b`, up to 5 signers per side and 10 portions
  per side. A signer address appears once, on one side.
- The creator must be a signer on side `a`. The page prefills that
  address from `GET /api/session` (`wallet_address`) when a session
  is available; the backend re-checks it against the credential.
- Creating a room requires a counterparty signer on side `b` and at
  least one portion on each side, and every signer needs at least
  one portion. There is no anonymous link-join seat: only listed
  signers can read or act in a room (outsiders get 404).
- Each portion is independent: `signer_address`, `token`
  (`STRK` | `USDC`), `amount` (decimal string), `mode`
  (`public` escrow | `private` STRK20), and `recipient_address`
  (defaults to the first signer of the opposite side, then is part
  of the terms either way). Amount cap: 100,000 tokens per portion
  (Sepolia pilot). Room expiry: 1 hour to 30 days, default 7 days.
  Max 20 open/locked rooms per creator.

## State machine

```text
open      portions editable by their own signer only. Any edit,
          add or remove bumps terms_version, recomputes the SHA-512
          terms_hash, clears every acceptance and voids lock
          intents of the old terms.
locked    every signer on both sides accepted the current
          terms_hash ("accept = lock"). One escrow intent record
          per portion, status awaiting_onchain_lock.
confirmed every signer confirmed after lock; intents move to
          release_pending_operator.
cancelled unilateral while open (intents void); while locked only
          when every signer requested cancel (intents ->
          refund_pending_operator).
expired   deadline passed while open/locked; lock intents move to
          refund_pending_operator and chat ciphertext is purged.
```

Accept and confirm both require the exact current `terms_hash`;
a stale hash is rejected (409) and locks/confirms nothing. Confirm
before `locked` is rejected (409). Locked terms are immutable.

**Honest limits.** Accepting creates escrow *intent records*; funds
are locked only when the on-chain lock transaction is verified,
which this backend does not claim. Confirmation settles nothing:
nothing is settled or refunded until a `release_tx_hash` /
`refund_tx_hash` exists. The room view always reports
`settled: false` and a `settlement_status` naming the pending step.

## Signing links

Wallet signing goes through `POST /api/sign-intents`:

- `{ "action": "trade_lock", "target_id": "<trade_room_id>" }`
  after accept.
- `{ "action": "trade_confirm", "target_id": "<trade_room_id>" }`
  after confirm (locked rooms only in the page flow).

Both return a same-origin `/sign/<id>` `sign_url` (15-minute TTL)
that continues to `/trade/<id>`. Mainnet credentials are rejected
for these actions. The URL carries no secret, amount or calldata
the server trusts; the room shows the exact portions and terms
hash before the wallet signs. Ownerz never holds a key. See
`docs/signing-deep-links.md`.

## Chat (PQC, ciphertext only)

Chat uses the private-channel envelope: the page lazy-loads
`/assets/secret-vault.js` and uses `window.OwnerzChannelPqc`
(`encryptChannelJson` / `decryptChannelJson`) with policy `pqc`:
ML-KEM-768 wrap + AES-256-GCM + HKDF-SHA-512, alg
`ownerz.channel.v3.ml-kem-768+aes-256-gcm+hkdf-sha512`, badge
`PQC · ML-KEM-768`. Key material derives from the `#k=` fragment
secret in the room link plus the room id; the fragment never
reaches the server. Without it, chat is disabled and plaintext is
never sent as a fallback. Anyone with the full link can read the
chat; the bearer link is the root of trust, as in private
channels.

The server stores ciphertext + iv + versioned alg/layer only,
rejects plaintext fields, unknown algs and alg/layer mismatches
(no silent downgrade), caps rooms at 500 messages, and pages with
`after_id` (max 100 per page). Starknet/STRK20 wallet signatures
remain classical; the chat layer is PQC, the chain layer is not.
Never "full PQC".

## API

All routes need a verified Starknet Sepolia wallet credential
(session or API key); a mainnet credential gets 403
`trade_room_sepolia_only` and no funds move.

| Route | Body / notes |
| --- | --- |
| `POST /api/trade-rooms` | `{ title?, expires_in_seconds?, network?, sides: { a: { signers, portions }, b: { signers, portions } } }` (`side_a`/`side_b` aliases accepted) |
| `GET /api/trade-rooms/:id` | Participant-only room view |
| `POST /api/trade-rooms/:id/portions` | Add own portion (open only) |
| `PUT`/`PATCH /api/trade-rooms/:id/portions/:portionId` | Edit own portion (open only) |
| `DELETE /api/trade-rooms/:id/portions/:portionId` | Remove own portion, never the last one |
| `POST /api/trade-rooms/:id/accept` | `{ terms_hash }` — accept = lock |
| `POST /api/trade-rooms/:id/confirm` | `{ terms_hash }` — only when locked |
| `POST /api/trade-rooms/:id/cancel` | Unilateral open; unanimous locked |
| `GET /api/trade-rooms/:id/messages?after_id=&limit=` | Ciphertext page |
| `POST /api/trade-rooms/:id/messages` | `{ ciphertext, iv, alg, layer }` |

Migration: `migrations/0042_trade_rooms.sql`
(`trade_rooms`, `trade_room_signers`, `trade_room_portions`,
`trade_escrow_intents`, `trade_room_messages`). Apply before
deploying a build that serves these routes.

Backend: `src/trade-room.ts`. Page client:
`src/trade-room-page.ts` (thin client over the canonical shapes
above). Tests: `tests/trade-room.test.ts`.
