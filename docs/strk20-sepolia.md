# STRK20 Sepolia readiness

Status on 2026-12-18: Worker v0.9.0 private intent support is live on
Starknet Sepolia (`POST /api/topup/private`, MCP `create_private_topup` /
`verify_topup`, home/pricing instructions). Helper and checkout are deployed;
Worker verifies helper + checkout events and credits exactly once. The first
real Ready/Xverse wallet payment proof is still pending. Nothing here
authorizes mainnet use or real funds. See `docs/payments-checkout.md` for
the exact Ethan/wallet steps and refund path. The isolated readiness model
below remains reference material.

## Official references

- StarkWare privacy monorepo (Privacy SDK, pool contracts, anonymizer
  reference packages): https://github.com/starkware-libs/starknet-privacy
- STRK20 documentation, Starknet Wallet API overview (the recommended
  application-layer route; the wallet holds keys, notes, and proving):
  https://strk20.starknet.io/docs/starknet-wallet-api/overview
- Installed dependency: `starknet` 11.14.2. Its `WalletAccountV6` exposes
  `strk20InvokeTransaction(actions)`, `strk20PrepareInvoke(actions, simulate?)`,
  `strk20Balances(tokens, validUntil?)`, and `strk20ShadowAccountCommitment`.
  `src/strk20.ts` imports the action variant types
  (`STRK20_DEPOSIT_ACTION`, `STRK20_TRANSFER_ACTION`, `STRK20_WITHDRAW_ACTION`,
  `STRK20_REGISTER_ACTION`) type-only from that package, so the shapes cannot
  silently drift from the library. Wallet support varies by wallet and
  version; capability must be detected before offering an action, and the
  account must be registered in the pool (`[{ type: "register" }]`, alone in
  its request) before other actions, or the wallet answers `NOT_REGISTERED`.

## What the module provides

### Config gate (disabled by default, Sepolia only)

`resolveStrk20SepoliaConfig(input)` returns `ready: false` unless **all** of
these hold: `enabled === true` explicitly, chain is `SN_SEPOLIA` (name or the
felt `0x534e5f5345504f4c4941` wallets report), a Sepolia token address is
configured, and an Ownerz Checkout contract recipient is configured
(never a personal wallet). Mainnet (`SN_MAIN` or anything else) is a
blocker, never coerced. No token or checkout address is invented as a default. An optional `maxAmountAtomic` cap
is enforced before any wallet call. Every client method re-checks the gate,
so a disabled config never reaches the wallet object.

Suggested coordinator wiring names (not yet read anywhere):

```text
STRK20_SEPOLIA_ENABLED=false
STRK20_SEPOLIA_TOKEN_ADDRESS=
STRK20_SEPOLIA_CHECKOUT_CONTRACT_ADDRESS=
STRK20_SEPOLIA_MAX_AMOUNT_ATOMIC=
```

### Wallet API client path (injected wallet, no RPC of our own)

`createStrk20SepoliaClient({ config, wallet })` where `wallet` is any object
satisfying `Strk20WalletAccountLike`, the structural `strk20*` subset of
starknet.js `WalletAccountV6`. A real `WalletAccountV6` satisfies it; so does
`createMockStrk20Wallet()` for tests. Methods: `register()`, `shield()`,
`privateTransfer()`, `unshield()`, `privateTopup(intent)`, `balances()`.

Action mapping (pure builders, amounts encoded as felts from atomic decimal
strings):

| Intent | Wallet API action |
| --- | --- |
| Shield | `{ type: "deposit", token, amount }` |
| Private transfer | `{ type: "transfer", token, amount, recipient }` |
| Unshield | `{ type: "withdraw", token, amount, recipient }` |
| Register | `{ type: "register" }` (only action in its request) |

`privateTopup` additionally forces the intent's token and checkout contract to match
the configured ones and refuses to resubmit an intent that already left
`created`/`awaiting_wallet`. Wallets without `strk20InvokeTransaction` fail
with `wallet_strk20_unsupported` instead of a confusing downstream error.

### Private top-up intent and state machine (pure)

`createPrivateTopupIntent(...)` quotes an intent (credits, exact atomic
amount, token, checkout contract, `orderCommitment` hash, expiry). Creating an intent
moves no funds and is safe while the wallet path is disabled.

```text
created -> awaiting_wallet -> submitted -> note_detected -> reconciling -> credited
   |              |               |              |               |
   +-> expired    +-> expired     +-> manual_review (submitted past expiry)
                                  +-> manual_review / refund_required / failed
manual_review -> reconciling / credited / refund_required / failed / expired
credited: terminal
```

`transitionPrivateTopup` enforces the map, requires a tx hash for
`submitted`, a note reference hash for `note_detected`, a reason for
`manual_review`, and note hash + credit reference for `credited`. Same-status
transitions are idempotent no-ops, so duplicate verification cannot append
history or re-credit. Every real transition is recorded in `history`.
`expirePrivateTopups` expires unsubmitted intents but parks submitted ones in
manual review, because funds may already have moved.

### Reconciliation and exactly-once credit decision (pure)

`decidePrivateTopupCredit({ intents, observation, ledger })` takes a
checkout-side note observation (hashes only, never raw note/viewing material)
plus ledger facts loaded by the caller, and returns one of:

- `credit_once` — unique eligible match; carries the stable
  `creditReference` (`strk20-sepolia:<intentId>:<noteReferenceHash>`).
- `already_credited` — duplicate observation of a note already credited to
  that intent (or that credit reference already in the ledger).
- `manual_review` — ambiguous amount-only match (all candidates parked),
  expired match, a note already credited to a different intent (replay
  conflict), or an observation whose order commitment matches no intent.
- `reject` — no matching intent.

Rules that matter: an observation carrying an order commitment can only match
that exact commitment and never falls back to amount-only matching;
amount-only matching credits only when exactly one eligible intent matches
token + checkout contract + amount; expired matches never auto-credit.
`applyCreditDecision` walks the matched intent to `credited` (recording an
honest manual-review detour if a note appears without a submission record) or
parks ambiguous candidates in `manual_review` with the reason.

This function decides; it does not persist. Before any balance mutation the
coordinator must enforce, in the same storage transaction as the credit:
unique `creditReference`, unique `noteReferenceHash`, and the account-scoped
idempotency key rejecting changed input. Quote before charge; reserve,
settle, or refund exactly once.

### Mocks and fixtures

`createMockStrk20Wallet()` records every action batch and balance call and
can be made to fail. `STRK20_TEST_FIXTURES`, `fixturePrivateTopupIntent()`,
and `fixtureCheckoutObservation()` use clearly fake addresses/hashes; they
are not a Sepolia token, checkout contract, or wallet.

## Honest blockers

These are also exported as `STRK20_SEPOLIA_EXTERNAL_BLOCKERS` so no surface
can claim readiness while they remain:

1. **Ethan's wallet acceptance.** No real Ready/Xverse wallet has run the
   Sepolia register/shield/private-transfer/unshield path against this code.
   Wallet API support and consent behavior vary by wallet/version and must be
   verified with the actual wallet Ethan will use.
2. **Sepolia checkout contract and test USDC unconfirmed.** No checkout
   contract recipient address and no Sepolia test-token address have been
   confirmed for STRK20 top-up, so both config fields intentionally have
   no defaults.
3. **Checkout registration and discovery unproven.** How the Ownerz checkout
   account registers in the pool and how buyers discover the correct
   recipient, without exposing checkout viewing material to the Worker or
   logs, is not designed or proven.
4. **Checkout note reconciliation proof pending.** The core open problem:
   the Wallet API transfer action carries only `token`, `amount`, and
   `recipient` — there is no memo or order-commitment field a dapp can
   attach. How the checkout side detects an incoming private note and binds it to
   a specific intent (unique amounts, a separate commitment channel, shadow
   accounts, or something else) must be proven on Sepolia before any credit
   is automated. Until then, amount-only ambiguity and unmatched commitments
   correctly end in manual review, and Ownerz must not claim STRK20 checkout.
5. **Order commitment binding unproven.** `orderCommitment` is modeled as a
   hash today; nothing yet proves a detected note was created for that
   commitment.

Privacy honesty for any future copy: Ownerz never asks for a buyer's viewing
key; shield/unshield edges and timing are public even when in-pool movement
is private; exact-amount correlation can link an intent to a note. Do not
claim end-to-end encryption or full post-quantum security for this rail.

## Relationship to `src/distribution.ts`

`distribution.ts` already contains an earlier STRK20 top-up model
(`createStrk20TopupIntent`, `transitionStrk20Topup`, `reconcileStrk20Note`).
This module deliberately uses distinct names and stricter rules (no
amount-only fall-back when a commitment is present, replay conflicts, ledger
view, history). Coordinator recommendation: converge on one model before
wiring anything — keep this module's decision function and gate, and retire
or re-export the distribution model rather than maintaining two state
machines. That consolidation was out of scope here; `distribution.ts`,
`index.ts`, `catalog.ts`, `pages.ts`, and `README.md` were not edited.

## Verification

`tests/strk20.test.ts` (22 tests) covers: disabled-by-default and mainnet
rejection, action shapes and amount/address validation, the gate never
touching the wallet while disabled, shield/transfer/unshield/register/balance
through the mock, checkout/token forcing and resubmission refusal, the amount
cap, unsupported-wallet errors, state-machine happy path/history/terminal
`credited`, missing-proof rejections, expiry sweep, and reconciliation:
unique credit + duplicate deduplication, ambiguity to manual review,
commitment disambiguation, no commitment fall-back, expired match, no match,
and replay-to-another-intent conflicts.

## Private payment attempt, 2026-12-18 (blocked before shield)

On-chain wiring verified on Sepolia: helper `pool()` is the official pool
`0x0254a6b2997ef52e9f830ce1f543f6b29768295e8d17e2267d672c552cfe0d91`,
helper `checkout()` is the Ownerz checkout, checkout `helper()` is the
Ownerz helper, and the helper is not paused.

The shield step cannot be run headlessly with the funded deployer account:

- Deposits require StarkWare-administered screening access. Every deposit
  is Elliptic-screened and the attestation signer is FPI-managed; the
  proving service behind it is not an open endpoint, and self-hosting a
  prover does not bypass deposit screening (official STRK20 docs,
  "Proving Configuration" and Starknet docs "STRK20 privacy pool").
- The low-level Privacy SDK is published to GitHub Packages (token
  required), needs a proving service URL and a discovery/indexer URL, and
  neither is a public Sepolia endpoint. This workspace also has no Docker
  for the official local prover image.
- The supported route is the Starknet Wallet API in a real STRK20-capable
  wallet (Ready/Xverse, Wallet API >= 0.10.4): the wallet holds the
  viewing key, proves, and handles the screening round-trip.

Worker private leg implemented in v0.9.0: private intents bind
`intent_commitment = poseidon('OWNERZ_INTENT_V1', secret)`, exact amount,
token, helper-as-payer, 7-day intent expiry, and helper escrow expiry
(payment time + 7 days). Verification requires both helper and checkout
events and credits exactly once.

Ethan step now: create a 100-credit private intent, then in Ready/Xverse on
Starknet Sepolia, register in the pool if prompted, shield a small amount
of Sepolia USDC (for example 1 USDC = 100 credits), wait for note maturity
(10 blocks), then approve the Ownerz private top-up action
(withdraw to helper + `invoke` with calldata
`[intent_commitment, usdc_token, amount]`) and share the transaction hash.
Never share a viewing key.


## Private payment attempt, 2026-12-19 (INVALID_REQUEST_PAYLOAD) and helper v2

Ethan's first private attempt was rejected by Ready before submission with
`INVALID_REQUEST_PAYLOAD`: no helper/checkout event on-chain, intent left
pending, no credits moved. Root cause: the actions were withdraw + invoke
with no paired open note. The documented classic shape is withdraw +
transfer `OPEN` + invoke with `${openNoteIds[0]}` in calldata; Ready
validates that open notes filled match open notes created.

Fix in v0.9.9: three-action `wallet_api_actions`, helper v2
`0x019d3e501e394426fc2de7d0420ddd1fad9b39f116f56cce8af1d984482dbc23`
(class `0x06f9024a76ea94263148fd32fb1180b4ddb041cc70808d43c009dff54278917f`,
deploy tx `0x00da01fd71fac19428b8f47e6c3af9b0230487a4429a50a9d3fc274abb418090`,
`set_helper` tx `0x05dfd057e1a03a23e8bbef19899649fd6a8fda5f0bc3d25a221d051ce08492f9`)
whose `privacy_invoke(commitment, token, amount, note_id)` escrows the
funds and fills the open note with a zero deposit. The home now checks
shielded balance before invoking and maps wallet errors to human steps.
Real wallet proof is still pending Ethan's retest with shielded USDC.

## Repo study 2026-12-19 and v0.10.0 fix (zero open-note deposit)

Ethan's retest still failed with `INVALID_REQUEST_PAYLOAD`. Deep study of
starkware-libs/starknet-privacy (pool contract + Vesu/Ekubo/shadow
anonymizers), odinfree/strk20-skills, PoulavBhowmick03/Erebus,
starkience/strk20-shadow-account-starter, AVNU private swaps and the
starknet.js WalletAccountV6 types found what Ownerz had wrong:

1. **Zero open-note fill can never settle.** The pool contract asserts
   every open-note deposit is non-zero (`_deposit_to_open_note`:
   `assert(amount.is_non_zero(), ZERO_AMOUNT)`). Helper v2 filled the note
   with 0. Fix: the withdraw carries `amount + 1` atomic unit, the helper
   escrows `amount` and fills the open note with exactly 1 atomic unit of
   dust back to the payer. Helper v3
   `0x0781764c5cde6bf04c0f680fa37aeffb041ed82a3a3ab03169072026cacf3607`
   (class `0x06dc88d0eb512d75d44df7615ef84064cbd4870c899f3810bc86264b3979b14d`,
   deploy tx `0x00632b52c373dae490aac27caa423339a4af0a05d872b1423bf019b9571e7e13`,
   `set_helper` tx `0x01c9c0591e46e134e1890d00b1f2f77b6eac96359a69bf4dd2b74e27b522dd74`),
   verified on-chain: checkout `helper()` is v3, helper `pool()`/`checkout()`
   correct, not paused. 16/16 snforge tests.
2. **Wallet felts must be canonical.** The wallet-api FELT pattern allows
   at most 63 hex digits with no leading zero; Ownerz sent zero-padded
   64-digit token/helper/recipient/commitment values. All
   `wallet_api_actions` felts are now minimal hex (`canonicalFelt`).
3. **Pool fee preflight was missing.** Sepolia pool `get_fee_amount()` is
   2 STRK, charged from shielded STRK on top of the pack amount. The home
   now checks shielded pack token (amount + dust) and shielded STRK fee
   with consent, and stops with the real error code instead of invoking
   blind after a failed balance read (the old code swallowed balance
   errors and proceeded).
4. **Best-practice UX from the repos:** capability check via
   `wallet_supportedWalletApi` (never probe balances), explicit Register
   and Check-shielded-balance buttons, shield guidance (pack + 2 STRK,
   ~10 blocks), `strk20PrepareInvoke(actions, true)` simulate dry-run
   before proving, and wallet `error.code` + `error.data` in diagnostics.
5. **Screening policy:** helper v3 `get_open_note_screening_policy` on the
   Sepolia pool is `Required` (default), so the wallet screening
   round-trip covers the helper address. Only the pool app governor can
   set Exempt/Delegated. If Ready still rejects a correct payload, test
   the same flow in Xverse to isolate wallet-build gating of external
   invokes (reported by other live dapps).

Real wallet proof remains pending Ethan's retest: register if needed,
shield 1 USDC + 2 STRK Sepolia in Ready, wait ~10 blocks, Pay private.

## Offline configuration preflight

`npm run check:privacy-preflight` (`scripts/privacy-preflight.mjs`, wired
into CI) is the deterministic, no-send half of the privacy preflight: it
validates the Sepolia chain gate and mainnet-approval flags, checks every
configured privacy address is a valid non-zero felt, that money-moving
roles (checkout, pool, helper, beneficiary) never collapse onto one
address, that each token-gate token has its own anonymizer, that the RPC
URL embeds no credential, and that configured USDC/pool values still
match the constants compiled into the Worker and the deployment truth
sheet. It sends no transaction and calls no RPC; checks that need a live
RPC or a real wallet (on-chain class existence, shielded balance and
nonce, simulate-before-proving, emergency-exit E2E) are reported as
explicit skips, not passes. Negative tests in
`tests/privacy-preflight-script.test.ts` cover a flipped mainnet flag,
collapsed roles, an embedded RPC credential, and config drift.

Emergency exit: shielded funds are the user's, in their wallet. A user
can unshield/withdraw to their own public address from the wallet alone,
without Ownerz cooperation; that edge reveals amount and timing, as
declared in the privacy honesty notes above.
