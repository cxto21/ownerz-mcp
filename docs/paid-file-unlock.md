# Paid file unlock

Sell a file download gated by payment on Starknet Sepolia testnet
or mainnet: each listing binds the network it was created on (the
seller's session/credential network) and can only be paid on that
network; the unlock page switches the buyer wallet to it (SN_MAIN
`0x534e5f4d41494e` with mainnet RPC, or SN_SEPOLIA). The seller sets
the price and the payment mode (public, private STRK20, or both —
buyer chooses), shares the `/unlock/<id>` link or QR, and the buyer
gets the file only after verified payment. Mainnet is open,
operated by Exponencial INC SAS, with caps of USD 10 per intent,
USD 20 per account per day and USD 200 global per day; private
STRK20 on mainnet is paused for new intents in the staged
rollout. It opens with helper v4. Public payment stays open.
See `docs/deployment-truth.md`.

## Honest crypto design

This is **key escrow, not end-to-end encryption against Ownerz**.

- The seller's client encrypts the file with a random 32-byte AES-256
  key: 256 KiB AES-GCM chunks, filename/type metadata encrypted too.
  Plaintext never uploads; the server stores ciphertext only.
- Somebody must release the key after payment while the seller is
  offline, so Ownerz stores the file key wrapped by the server master
  key. Ownerz can technically unwrap it; the guarantee is procedural:
  key + ciphertext are released to the buyer only after the linked
  payment verifies on-chain.
- Buyer binding is a claim token issued when the payment intent is
  created (only its SHA-256 hash is stored; the buyer browser keeps it
  in sessionStorage). This also binds private STRK20 payments, where
  the payer address is hidden by design. Losing the claim token after
  a private payment means the download cannot be re-issued
  automatically.
- Download window: until listing expiry or 7 days after payment,
  whichever is later. After that, ciphertext and the wrapped key are
  deleted by the daily cleanup.

## Money flow

- Buyer pays the Ownerz Checkout escrow on the listing's network
  (public approve+pay multicall with the intent's token/checkout/
  calldata, or private STRK20 via the helper), never the seller
  wallet directly.
- On verified payment the payout is owed to the seller address and
  released from escrow (operator-executed, not automatic yet).
- **No Ownerz credits are issued for the sale.** The seller only pays
  a storage listing fee in credits, quoted before charging:
  2 credits base + 1 per started MiB per day listed
  (1/7/30-day listings, file up to 5 MB). Idempotent creation replays
  charge nothing.
- Price: USD 0.01–100 reference (USDC or STRK), or an exact token amount
  via `amount_token`, same caps as payment links. One buyer per
  listing: the payment link settles exactly once.

## Surfaces

- Web: `/app` → Paid file unlock card (encrypt in tab, create, list
  mine with paid-by seller-only); public `/unlock/<id>` pay-and-download
  page (decrypts in the buyer tab).
- HTTP: `POST /api/paid-file-unlocks/quote`,
  `POST|GET /api/paid-file-unlocks`, `GET /api/unlock/<id>`,
  `POST /api/unlock/<id>/intent|verify|download`.
- MCP: `create_paid_file_unlock` (agent encrypts client-side and sends
  ciphertext chunks + `file_key_base64`), `list_paid_file_unlocks`,
  `list_marketplace`, `quote_extend_paid_file_unlock`,
  `extend_paid_file_unlock`.
- Extend before expiry: +1/+7/+30 days, added size x time plus
  2 credits/day listed premium, no creation base fee, 90-day horizon
  cap, idempotency-key exactly-once. HTTP
  `POST /api/marketplace/listings/<id>/extend/quote|extend`; seller
  buttons live in `/marketplace` under Your listings. Extensions
  preserve original `listed_at`; marketplace cards/API show listed
  since, age badge, sales, disputes and reputation score
  (20 + age up to 40 + sales up to 40 - 20/dispute, 0-100), with
  sort newest/oldest/reputation/sales/ending_soon and age/reputation
  filters.


## Optional password protection

The seller can set a password when creating the unlock. Share the link
through one channel and the password through another: only password
holders can start payment or download.

- Derivation happens in the seller/buyer client: PBKDF2-HMAC-SHA-512,
  random 16-byte salt, 310,000 iterations by default (100,000-1,000,000
  accepted), 256-bit derived key.
- The server stores only `SHA-512(derived key)` as the verifier plus
  salt and iterations. The password never reaches Ownerz at creation;
  the buyer sends the locally derived key as `password_proof` over TLS
  and the server hashes and compares in constant time.
- Attempts are rate-limited per IP on the intent/download routes.
- PQC-ready by layer: SHA-512 and AES-256-GCM are PQ-resistant. This is
  a password gate on top of key escrow, not E2E encryption against
  Ownerz, and a weak password can still be guessed offline if the
  verifier leaks: use a long passphrase.
- After payment the file decrypts in the tab and the page shows a
  visible **Save file** link: mobile and in-app browsers (for example
  Ready X) can silently drop a programmatic blob download, especially
  after asynchronous decryption, so the save tap uses the share sheet
  where available and otherwise opens the file in a new tab. Plaintext
  is never uploaded to the server to get a Content-Disposition header.
- After payment the unlock page shows the claim token with a copy
  button. Save it: it is the receipt for re-downloading within the
  window (expiry or 7 days after payment, with the password if set).
  Ownerz stores only its hash and cannot re-issue it.

## Accepted assets (multi-asset, v0.32.93)

Sellers price in USD and select `accepted_assets` (any of `USDC`,
`STRK`; default both in the web UI, `[currency]` for legacy API
callers). The buyer chooses one accepted asset at order/intent time
(`asset`); choosing none when several are accepted fails with
`asset_required`, choosing an unaccepted asset with
`asset_not_accepted`, and no sales slot is reserved for a failed
choice. Exact token amount is quoted before signing:
`GET /api/unlock/:id/quote?asset=STRK` and
`GET /api/pay/:id/quote?asset=USDC`. USDC is 1:1 with the USD price;
STRK uses the live rate plus a disclosed 1% buffer, rounded up.
Public and private STRK20 modes work with either asset. Fixed
`amount_token` listings stay single-asset. Legacy listings keep
their single legacy currency (migrations 0052/0053 backfill, never
widen). The chosen asset is snapshotted on the order and cannot be
switched at intent time; cancel and re-order to change it.
