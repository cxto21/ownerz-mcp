# Marketplace orders — CheckoutV3 Sepolia backend gate

Status: **rehearsed on testnet, gated OFF by default**. Multi-buyer
orders for sale listings pay the deployed `OwnerzMarketplaceEscrow`
on Starknet Sepolia; there is no mainnet marketplace promise, no
mainnet variable is read, and mainnet listings are rejected.

## Contracts (Sepolia, unaudited)

Evidence: `contracts/ownerz-marketplace-trade/SEPOLIA_DEPLOYMENT.md`
and `docs/evidence-and-truth-sheet.md`.

- Escrow `0x0497e1ae2b99956164bb6b3800ba71fcb860b77c0352fd20a0425d7c123d8514`
- STRK20 helper `0x0542a080be75cf4b494c9e2f067abb2c6d7fb053e2adfaed4ea65411bbd2f5f1`
- Policy 1 (USDC) and policy 11 (STRK): 210 bps fee (97.9% seller /
  2.1% Ownerz), 172800s dispute window, active, verified by on-chain
  reads 2026-12-23. Public 1 USDC flow pay → confirm → authorize →
  execute_split proven; seller received exactly 979000 atomic.
- Lab shortcut: owner = arbiter = fee recipient = Sepolia deployer.
  Split keys before any mainnet decision.

## Gate and configuration

Order creation and intents require `MARKETPLACE_ORDERS_ENABLED=true`
(Worker var). Address overrides
(`MARKETPLACE_CHECKOUT_V3_SEPOLIA_ADDRESS`,
`..._HELPER_ADDRESS`, `..._FEE_RECIPIENT_ADDRESS`, `..._POOL_ADDRESS`)
default to the deployed pair; every intent re-reads escrow/helper/
policy/token state over Sepolia RPC and fails closed on mismatch
(paused, wrong helper/fee recipient/pool, policy not 210 bps/172800s,
amount over cap, token not allowlisted). Migration
`0048_marketplace_checkout_v3.sql` must be applied before enabling.

## Flow (claim token is the buyer credential, shown once)

1. `POST /api/marketplace/listings/:id/orders` — reserve a sales slot
   (CAS), snapshot seller/token/policy/split. Listing
   `dispute_window_hours` must be 48 (the policy window).
2. `POST /api/marketplace/orders/:id/intent` `{claim_token,
   payer_address, mode}` — sign-ready calldata. Public: approve +
   `pay(order_hash, policy_id, seller, token, amount, expiry)`
   multicall. Private: STRK20 wallet actions (withdraw amount+1 dust
   to helper, open note, six-felt helper invoke). `order_hash` is
   `poseidon(OWNERZ_MARKET_V1, secret, seller, token, amount,
   policy_id)`; the secret is stored envelope-encrypted and returned
   only to the claim holder. Same payer/mode reuses the intent.
3. `POST /api/marketplace/orders/:id/verify` `{claim_token,
   intent_id, tx_hash}` — verifies the escrow `OrderPaid` event
   (plus `PrivateOrderPaid` for private) exactly once; download
   unlocks, dispute deadline comes from the event.
4. `POST /api/marketplace/orders/:id/confirm` — without `tx_hash`
   returns `confirm_delivery` / `confirm_with_secret` calldata;
   with it, verifies `DeliveryConfirmed`. Confirmation waives the
   remaining dispute window for release authorization.
5. `POST /api/marketplace/orders/:id/dispute` — freezes payout in
   the backend, returns `open_dispute` /
   `open_dispute_with_secret` calldata; posting `dispute_tx_hash`
   verifies `DisputeOpened`. Evidence is a hash only.
6. Operator `POST /api/operator/marketplace/orders/:id/release` —
   without `release_tx_hash` returns arbiter `authorize_release` +
   anyone `execute_split` calldata; with it, verifies
   `SplitExecuted` exact 97.9/2.1 amounts before recording released.
7. Operator `POST /api/operator/marketplace/disputes/:id/resolve`
   `{outcome: refund|release}` — without `resolve_tx_hash` returns
   arbiter `resolve_dispute` calldata and records nothing; with it,
   verifies `DisputeResolved` before recording. Partial `buyer_bps`
   splits are contract-supported but not wired in backend accounting
   yet and are rejected rather than misbooked.

The per-order payment-link row is only a unique placeholder: generic
payment-link intent/verify refuse marketplace order links, so there
is no CheckoutV2 bypass around the split escrow. No Ownerz credits
are issued for a sale. Sign-intent actions
`marketplace_order_pay|confirm|dispute` are Sepolia-only and land on
`/marketplace/orders/:id`, which carries no claim token or order
data; calldata is issued only by the claim-token endpoints above.

## Known limitations

- Private STRK20 helper path follows the deployed ABI but is **not
  yet proven with a real shielded wallet** (needs a Ready wallet
  with shielded funds + 2 STRK shielded pool fee; payer hidden,
  seller/token/amount/policy/timing public at the edge).
- Trade escrow settle with a second signer is likewise pending:
  only one Sepolia lab account exists in this workspace.
- Arbiter/owner/fee-recipient are one lab key; unaudited contracts;
  dispute resolution and release authorization are operator-signed
  outside the Worker (it never holds the arbiter key).
- Private-payment refunds return to the helper as payer of record
  and need manual rescue/re-shield.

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
