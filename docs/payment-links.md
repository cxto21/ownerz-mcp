# Payment links

Starknet Sepolia only. Mainnet payments are disabled.

A creator sets an amount (USD 1–100, i.e. 100–10,000 credits), a currency
(USDC or STRK), a note, an expiry (1 hour to 30 days), and the payment
mode they allow:

- `public` — payer pays the checkout escrow in one wallet transaction.
- `private` — payer pays from shielded STRK20 balance through the helper.
- `both` — the payer chooses; the pay page shows both buttons.

The pay page (`/pay/<id>`) only shows the allowed buttons, and intent
creation enforces the mode server-side (`mode_not_allowed` otherwise).

## Money flow

The payer never pays the creator's wallet directly. Payment goes to the
Ownerz Checkout escrow contract, bound to an intent created when the
payer connects (public intent hash binds payer, amount, token, expiry;
private intent binds a poseidon commitment). A link claims a single
active intent slot so two payers cannot both pay it; the slot frees when
the intent expires unpaid.

On verified payment (checkout `PaymentReceived`, plus helper
`PrivatePaymentReceived` for private), the creator's Ownerz account is
credited exactly once, the link flips to `paid` in the same atomic
batch, and the escrow release is owed to the creator beneficiary address
snapshotted on the intent. Release is operator-executed and exactly-once
on-chain (`scripts/release-escrow.sh` with `BENEFICIARY` set to the
creator address for that intent hash); `list_payment_links` shows
`release_owed_to_creator` until `released_at` is recorded.

## Surfaces

- Web: `/links` (create, QR, list; wallet session), `/pay/<id>` (public).
- HTTP: `POST/GET /api/payment-links` (auth), `GET /api/pay/<id>`,
  `POST /api/pay/<id>/intent`, `POST /api/pay/<id>/verify` (public,
  rate-limited per IP; payer binding comes from the stored intent).
- MCP: `create_payment_link`, `list_payment_links`.

## Anti-abuse caps

Amount capped at USD 100 per link, at most 20 active links per account,
note capped at 140 characters, expiry capped at 30 days, creation
rate-limited per account, public intent/verify rate-limited per IP.
