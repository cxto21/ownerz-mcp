# Registered-tool payments (STRK20 layer)

Status: mainnet public + Sepolia public/private implemented in the
Worker (Ethan approved both tracks 2026-12-22: mainnet public first,
helper v3 for private mainnet). Migration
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
   Mainnet accepts `mode: "public"` only (server-enforced); Sepolia
   accepts public/private/both. The server reads `creator_of` and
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

Ethan approved both tracks 2026-12-22. Mainnet public is live first
under existing caps. Private mainnet has one gap: helper v2 requires
the helper owner to call `register_beneficiary(intent_commitment,
creator)` before each private payment, an operator transaction per
quote. Helper v3 design/tests and a mainnet gas estimate are prepared
separately; no mainnet helper deploy spend happens before Ethan sees
that estimate. Until then private external-tool payment is Sepolia
only and mainnet quotes reject private/both server-side.
