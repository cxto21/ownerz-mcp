# Payment links

Starknet Sepolia and mainnet. Mainnet is open under low caps.
See `docs/deployment-truth.md` for the verified state.

A payment link is a **payout request, not a credit top-up**. A creator
sets an amount (USD 0.01–100 reference value, or an exact token amount such
as 6 STRK), a currency (USDC or STRK), a note, an expiry (1 hour to
30 days), and the payment mode they allow:

- `public` — payer pays the checkout escrow in one wallet transaction.
- `private` — payer pays from shielded STRK20 balance through the helper.
- `both` — the payer chooses; the pay page shows both buttons.

The pay page (`/pay/<id>`) only shows the allowed buttons, and intent
creation enforces the mode server-side (`mode_not_allowed` otherwise).
Validation is automatic: after submitting, the page polls verification
until the payment is confirmed; the manual transaction-hash check is
only a recovery path and disappears once paid.

## Money flow

The payer pays the Ownerz Checkout escrow contract, bound to an intent
created when the payer connects (public intent hash binds payer,
amount, token, expiry; private intent binds a poseidon commitment).
A link claims a single active intent slot so two payers cannot both
pay it; the slot frees when the intent expires unpaid.

On verified payment (checkout `PaymentReceived`, plus helper
`PrivatePaymentReceived` for private), the link flips to `paid`
exactly once and the **payout is owed to the creator address**
snapshotted on the intent. No Ownerz credits are issued and the
creator's credit balance does not change.

Release automation gap, honestly: the escrow release to the creator
address is currently **operator-executed** (`scripts/release-escrow.sh`
with `BENEFICIARY` set to the creator address for that intent hash),
exactly-once on-chain because releasing a non-HELD intent reverts.
`list_payment_links` shows `release_owed_to_creator` until
`released_at` is recorded. Automatic release needs a dedicated
operator key in the Worker, which is a separate security decision.

## Surfaces

- Web: the **Payment links** tool card in the `/app` catalog (create, QR, list inline in the tool workspace); `/links` stays as a direct route, `/pay/<id>` is public. Payment links are a tool, not navbar navigation.
- HTTP: `POST/GET /api/payment-links` (auth), `GET /api/pay/<id>`,
  `POST /api/pay/<id>/intent`, `POST /api/pay/<id>/verify` (public,
  rate-limited per IP; payer binding comes from the stored intent).
- MCP: `create_payment_link`, `list_payment_links`.

## Anti-abuse caps

Amount capped at USD 100 reference value per link, at most 20 active
links per account, note capped at 140 characters, expiry capped at
30 days, creation rate-limited per account, public intent/verify
rate-limited per IP.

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
