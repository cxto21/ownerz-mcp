# Payments: Ownerz Checkout escrow (Starknet Sepolia)

Reference rate: **100 credits = 1 USDC = USD 1 reference; 1 credit = USD 0.01**.
Welcome 100 credits ($1.00) + trial 25 credits ($0.25) = 125 credits ($1.25).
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

## STRK20 private top-up: gated

The STRK20 helper (`src/strk20.ts`, `docs/strk20-sepolia.md`) stays disabled
by default and is not wired into the HTTP/MCP surface. Its private top-up
recipient is forced to the configured checkout contract, never a personal
wallet, and note reconciliation to a checkout-bound intent remains an
unproven external blocker. Ownerz never asks for a buyer's viewing key.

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
