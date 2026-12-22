# Payments: Ownerz Checkout escrow (Starknet Sepolia)

Reference rate: **100 credits are priced at 1 USDC for top-ups and shown as ~USD 1 estimated reference; 1 credit ≈ ~USD 0.01**.
Welcome 100 credits (~$1.00) + trial 25 credits (~$0.25) = 125 credits (~$1.25).
Top-up packs: 500 credits / 5 USDC, 1,000 / 10 USDC, 5,000 / 50 USDC, custom
from 100 credits.

## Where payments go

The public payment destination is the **Ownerz Checkout contract** on
Starknet Sepolia, never a personal or treasury wallet. It is pending
deployment: `CHECKOUT_CONTRACT_ADDRESS` defaults to empty, and while it is
empty payments are disabled (`paymentsEnabled: false`,
`topups: checkout_pending`) and no contract or wallet receives funds.

The escrow beneficiary is server-side configuration only
(`BENEFICIARY_ADDRESS`; current lab beneficiary is recorded shortened as
`0x074b…3cb0`). The full beneficiary address is never shown on the home,
pricing, or status pages, in `/health`, `/.well-known/ownerz.json`, the
catalog, tool manifests, or a payment intent. `TREASURY_ADDRESS` survives
only as a legacy server-side alias for the beneficiary during config
migration; it is not a payment destination and enabling it alone enables
nothing.

`paymentsEnabled` is true only when all of these hold: a valid non-zero
`CHECKOUT_CONTRACT_ADDRESS` is configured, a server-side beneficiary is
configured, and the network is `SN_SEPOLIA`. Mainnet payments are disabled
pending explicit approval and legal review; configuration alone can never
enable mainnet.

## Top-up intent and commitment

`create_topup` / `POST /api/topup` creates a 30-minute intent for the exact
pack amount (no unique micro-amount suffix). The response contains the
checkout contract address, token, exact amount, payer, expiry, and
`intent_hash` — and no beneficiary/treasury field.

`intent_hash` is the commitment binding the payment to the intent:
SHA-256 (masked to felt252 range) over the canonical preimage
`ownerz.topup-intent.v1` with intent ID, account ID, payer, credits, exact
amount in micro-USDC, token, checkout contract, chain ID, and expiry. The
beneficiary is deliberately excluded from the preimage so the public hash
cannot confirm guesses about the server-side beneficiary; the contract
enforces the beneficiary onchain and the Worker checks it in the event.
The payer approves the checkout contract for the exact amount, then calls
`pay(intent_hash, token, amount, expiry)`; the intent response includes
that call as `checkout_call` calldata.

## Escrow release and refund

The checkout contract holds the Sepolia USDC in escrow per intent hash:

- **Release:** after the Worker verifies the `PaymentReceived` event and
  credits the intent exactly once, escrow releases to the configured
  beneficiary under the contract rules.
- **Refund:** if the intent expires without a verified credit, the payer
  refunds from the checkout contract under its expiry rules. Ownerz does
  not refund to, or ask payment to, a personal wallet.
- A payment to any other address (including a direct token transfer to a
  wallet) is not an Ownerz top-up and is never credited.

## Verification

`POST /api/topup/verify` credits only when every check passes:

1. The intent exists for the account, is still pending (or already
   credited, which returns the original credit idempotently), and has not
   expired. Legacy wallet-transfer intents without a checkout contract and
   intent hash are rejected and never credited.
2. The stored intent recomputes to its stored `intent_hash`, so a tampered
   amount, token, checkout, payer, credits, chain, or expiry cannot verify.
3. The Starknet receipt succeeded and is accepted on L2/L1, and its
   transaction hash matches the submitted hash when present.
4. The receipt contains a `PaymentReceived` event emitted by the intent's
   checkout contract whose intent hash, payer, token, exact amount, and
   expiry all match the intent, with `is_private == false`. The beneficiary
   is a release-time, server-side choice and is not a payment-time event
   field.

Canonical contract event (a flat, non-keyed layout with the same fields in
the same order is also accepted by the parser):

```cairo
PaymentReceived {
    #[key] intent_hash: felt252,
    #[key] payer: ContractAddress,
    token: ContractAddress,
    amount: u256,                 // serialized as low, high felts
    expiry: u64,
    is_private: bool,             // must be false for public top-up credit
}
```

Crediting is exactly once: one atomic D1 batch flips the intent
`pending -> credited`, inserts the unique ledger entry, moves the balance
only while `credited_at` is unset, and stamps `credited_at`. Duplicate or
concurrent verification returns the same credited receipt without moving
the balance again. Fixtures/mocks for the event parser, receipt verifier,
intent flow, and duplicate credit live in `tests/payments.test.ts`; no test
touches an RPC, real funds, or mainnet.

## Micro-amount fallback: documented only, not implemented

An earlier design sent the exact amount plus a unique 1–999 micro-USDC
suffix to a receiving wallet so transfers could be matched by amount. That
fallback is **not implemented** and must not be re-enabled against a
personal address. If a future operator ever needs a non-contract fallback,
it requires a separate explicit approval, a dedicated non-personal
receiving address, published reconciliation/refund rules, and legal review
— the checkout escrow above is the supported path.

## STRK20 private top-up: Sepolia intent support live, wallet proof pending

Worker v0.9.0 accepts private intents on Starknet Sepolia only. Mainnet
remains disabled. The first real Ready/Xverse payment proof is still pending,
so do not market private checkout as proven until that transaction verifies.

- Create: `POST /api/topup/private` or MCP `create_private_topup` with
  `credits` (100 minimum; 100 credits = 1 USDC). Response includes
  `intent_id`, `intent_commitment`, exact amount/token, checkout, helper,
  pool, 7-day intent expiry, and `wallet_api_actions`. The secret behind
  `poseidon('OWNERZ_INTENT_V1', secret)` is generated server-side, stored
  only AES-GCM encrypted plus a SHA-256 hash, and never returned or placed
  onchain. Ownerz never asks for a viewing key.
- Pay in Ready/Xverse on Starknet Sepolia: register in the pool if prompted
  (its own request), shield the exact Sepolia USDC amount, wait for note
  maturity (about 10 blocks), then approve one STRK20 transaction with the
  returned actions: `withdraw` exact amount to the helper, then `invoke`
  helper calldata `[intent_commitment, token, amount]`.
- Verify: `POST /api/topup/verify` or MCP `verify_topup` with only
  `intent_id` and `tx_hash`. Worker checks final receipt, helper
  `PrivatePaymentReceived(commitment, token, amount)`, checkout
  `PaymentReceived(commitment, payer=helper, token, amount, escrow_expiry,
  is_private=true)`, exact amount/token, secret/commitment integrity, and
  payment time derived as `escrow_expiry - 7 days` inside the intent window.
  Credit is exactly once; duplicate verify returns the same receipt.
- Privacy boundary: payer inside the pool is hidden; token, exact amount,
  helper, checkout, commitment, timing, and shield/unshield edges are public.
  Not absolute anonymity.
- Refund: if not credited before escrow expiry (payment time + 7 days),
  checkout `refund(commitment)` returns funds to the helper as payer of
  record. Operator `rescue` plus manual re-shield/support is required to
  return value to the payer; there is no automatic personal-wallet refund.
  Do not pay again when status is unknown; recover by verifying the receipt.

## Operator checklist (coordinator)

1. Deploy the Ownerz Checkout contract on Starknet Sepolia with the
   beneficiary and token configured onchain and the event above.
2. Apply `migrations/0006_checkout_payments.sql` (rebuilds
   `payment_intents` without `treasury_address`) before deploying Worker
   code that inserts checkout-bound intents.
3. Set `CHECKOUT_CONTRACT_ADDRESS` to the deployed contract and keep
   `BENEFICIARY_ADDRESS` in private operator config / Worker secret, then
   deploy. Until then the empty default keeps payments disabled.
4. Verify `/health`, `/pricing`, `/status`, `/.well-known/ownerz.json`, and
   `/api/catalog` show only the checkout contract (or pending deployment),
   then run one Sepolia testnet top-up end to end, including a duplicate
   verify and an expired-intent refund.

ERC-8257 `creatorAddress` and x402 `payTo` are separate EVM addresses for
registry/distribution; they are not the Starknet checkout contract or its
beneficiary. Future marketplace revenue splits are not live and require
separate terms, escrow, tax, and refund design before activation.

## Sepolia deployment record (2026-12-18)

Starknet Sepolia testnet only. Mainnet payments remain disabled.

| Item | Address / transaction |
| --- | --- |
| Ownerz Checkout escrow | `0x07a61d5eedf531733ec4dee406c2b33b2f27b131d39efc60baee02878b3dff2d` |
| Checkout class hash | `0x02d3da5aa82ad420811db7ff947135baad6f85bd7a0f47a5b4cd25553e667ad5` |
| Checkout deploy tx | `0x03c1c587d673bcb0c0f8a02f5e535e67abd8a1898c7befd8af4a7baf3a6a0a04` |
| STRK20 helper | `0x03e1d913a62d483ebbc8c93055f75e85d22fe0a17e2d2108d056b2e382eacbfc` |
| Helper class hash | `0x45e0490837dac3dee825820e113c21dda617279c6cf85592c858ad3b4ed6751` |
| Helper declare tx | `0x20895739fb702f683ccc1c18cafd8711754d90bd89c289fafae4acc8bbf750a` |
| Helper deploy tx | `0x04b3dcaf2861afe8173a380a06ac4b66982cdc15a9e14d48f15fffb687d96a88` |
| `set_helper` tx | `0x026b0beab11ebaca00293e8942fc52e45672798724fab7fefb12aac5717eebea` |
| STRK20 pool (official Sepolia) | `0x0254a6b2997ef52e9f830ce1f543f6b29768295e8d17e2267d672c552cfe0d91` |
| Circle native USDC (Sepolia) | `0x0512feAc6339Ff7889822cb5aA2a86C848e9D392bB0E3E237C008674feeD8343` |

Lab roles: the Sepolia deployer account is checkout owner and operator.
Split owner/operator keys (ideally multisig) before any mainnet discussion.
The escrow beneficiary remains server-side configuration only and is not
published here or in any public surface. Worker private intent/verification support is live in v0.9.0; a private
payment through the helper still must be proven on Sepolia before claiming
private checkout is proven.

### End-to-end Sepolia proof (2026-12-18)

- Intent `pay_d737aab0bd5c49bf81bca2fa64c0a19b`: 500 credits, exact
  5 USDC Sepolia paid to the checkout contract, approve tx
  `0x0701c3c2854626fe503e06fbcfa9cfeffa1bb7722699058415dbd1a81d367a67`,
  pay tx `0x013f77b69507f024f934bfda42210f8c2469285ce5a1c19a921c005b07a8dbc2`.
  Worker verified the `PaymentReceived` event and credited exactly once
  (balance 100 -> 600); duplicate verify returned the same signed receipt
  with no second credit. Escrow release tx
  `0x07f4d413b07fd38dc21d3a57588716ca10b50c628eaacdd976e028652ecaa22c`.
- Second intent `pay_0c574c394eb541c2a64b394397fee8cd`: 100 credits,
  1 USDC, pay tx
  `0x01502580e504fcaed8f2de9e786fe30981facefd34e6ee7246e67b8d662e4d13`,
  credited (balance 600 -> 700), release tx
  `0x00781e418060e384dcd5a5054dfc388d86d797905367184470e17b0b7bdcc439`.
- The temporary E2E account rows were removed after verification; the
  onchain transactions above remain the proof.

## Currencies: USDC and STRK

Credits stay pegged to USD (100 credits ≈ ~USD 1 estimated reference). USDC intents are exact
(1 credit = 10,000 micro-USDC). STRK intents are priced at creation from a
live STRK/USD spot quote: independent sources fetched in parallel
(Coinbase Exchange, Kraken, OKX, Binance, the Pragma oracle read on
Starknet mainnet, Coinbase Spot, CoinGecko), sanity-bounded with
outliers beyond 20% of the median dropped and the median quoted with
its source list. Requests carry a User-Agent: Coinbase Exchange
answers 400 and CoinGecko 403 without one, which is how the quote
broke live on 2026-12-19 while Ethan held shielded STRK. KV cache is
60 seconds fresh; on total source failure the last good rate is served
only with `stale=true` (age shown in the UI) and never beyond
30 minutes on testnet; otherwise intent creation fails with
`rate_unavailable` instead of pricing silently.
The exact STRK amount includes a disclosed 1% slippage buffer, is bound
into the intent hash/commitment, and the intent expiry bounds the quote.
The checkout and STRK20 helper contracts are token-agnostic
(`pay(intent_hash, token, amount, expiry)`,
`privacy_invoke(commitment, token, amount)`), so STRK needs no contract
change. Sepolia STRK: `0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d` (18 decimals).
Quote preview: `GET /api/topup/quote?credits=100&currency=STRK`.

Dollar figures marked with ~ are estimated reference values for Ownerz credits only. Credits are usable only inside Ownerz tools; they are not cash, fiat, a token, or an external market asset, and they are not redeemable, transferable, or convertible outside Ownerz. Actual top-up, payment-link, and paid-unlock amounts are shown separately as the exact token amount (for example USDC or STRK) before signing.
