# Registered-tool payments (STRK20 layer)

Status: mainnet public/private + Sepolia public/private implemented in
the Worker. Helper v3 deployed on Starknet mainnet 2026-12-22 at
`0x03bc7606c9008de5bfe1abcc5a03242de3176fb3556ab8c373e87bbe53ecf056`
(class `0x2fa89bac2185a24862be314d8ab81d9ab16bf65381399479a8d937dbb7645b8`);
new mainnet private intents are paused in the staged rollout.
They open with helper v4 and its accounted idle balance.
The server detects the configured helper live on chain.
See `docs/deployment-truth.md` for the current state. Migration
`0039_external_tool_payments.sql` applied with the enabling deploy.
No new smart contract was deployed for the public track.

## Does this need another smart contract?

No for mainnet public payment or the Sepolia private pilot:

- Registry (`OwnerzToolRegistry`) is discovery/access metadata. It
  never custodies funds and never calls the predicate.
- Checkout escrow holds the payment. On mainnet, escrow v2 binds the
  beneficiary (tool creator) onchain at payment time; release can
  only pay that beneficiary, refund only the payer after expiry.
- STRK20 helper moves shielded funds into escrow. On Sepolia the
  existing helper/escrow pair is reused through payment links.
- The missing layer was offchain binding, now implemented:
  creator-issued quote, single-use escrow intent, exactly-once
  verification, signed receipt, and a one-time invocation access
  token stored only as a SHA-512 hash. The creator endpoint consumes
  the token via `POST /api/tool-payments/access/consume` before
  serving. Ownerz does not proxy creator endpoints.

## Flow

1. Creator signs in with the registry creator wallet on the quote
   network and `POST /api/tool-payments/quotes` with
   `registry_tool_id`, `amount_usd` (exact, max ~USD 10 cap),
   `endpoint` (public https), optional `manifest_uri`, and `mode`.
   Mainnet and Sepolia accept public/private/both. New mainnet
   private intents open with helper v4 in the staged rollout.
   The server reads `creator_of` and
   `is_active` from that network's registry and rejects anyone else.
2. Payer opens the returned `pay_url` and pays the escrow (mainnet
   public; Sepolia public or private STRK20). Funds never go to a personal wallet and never
   become Ownerz credits; payout is owed to the creator.
3. Payer `POST /api/tool-payments/:quote_id/verify` with
   `intent_id` and `tx_hash`. Verification is exactly-once; the
   response carries the access token once (1 hour TTL).
4. Creator endpoint consumes the token exactly once, then serves.
   Replay, expiry, and wrong tokens fail closed.

## Refunds, caps, custody

- Unpaid quotes expire. Paid-but-unserved disputes are not
  auto-refunded by the pilot: escrow release is operator-executed,
  so the operator must not release until the creator serves or the
  dispute window passes; after escrow expiry the contract refund
  path returns funds to the payer (public) or helper (private,
  manual re-shield support path).
- Caps: ~USD 10 per invocation, mainnet USD 10 intent / 20 account-day / 200 global-day, payment-link active cap,
  rate limits, one access token per paid intent.
- Custody: escrow contract only, bounded by expiry. Ownerz Worker
  holds no fund-moving key; release authorization is the operator
  boundary already documented for payment links.

## Helper v3 (private mainnet)

Helper v2 required an operator `register_beneficiary` transaction per
private quote. Helper v3 removes it: commitment =
`poseidon('OWNERZ_INTENT_V3', secret, beneficiary, token, amount)`,
invoke calldata `[secret, beneficiary, token, amount, openNoteId]`.
Deployed mainnet 2026-12-22 (declare tx
`0x3dfa65dfdd5b914ddc105ee5e7794b1b200b0bb7e5cdf22f7e33d30ea861532`,
deploy tx
`0xfb7e79963c1280c05d9e7b5b683551b4c4296b8dede67d5af71260259f6aa8`,
total actual fee ~6.81 STRK; operator balance after ~10.08 STRK).
The secret is single-use payer-session material revealed in settled
calldata; it is never an authorization credential and never appears
in a shareable pay URL. Switching `set_helper` from v2 to v3 orphans
unpaid v2 private intents (4 pending mainnet, none with a tx, checked
2026-12-22); they cannot move funds and are superseded by v3 intents.
