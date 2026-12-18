# Ownerz checkout contracts (escrow + STRK20 helper)

Cairo package with two contracts for Ownerz payment intents, plus a
test-only mock token:

| Contract | Role |
| --- | --- |
| `OwnerzCheckout` | Exactly-once escrow. Public `pay(intent_hash, token, amount, expiry)` pulls funds with `transfer_from`; the operator releases to a beneficiary after off-chain intent verification; anyone can trigger `refund` after expiry, which can only pay the recorded payer. |
| `OwnerzStrk20Helper` | STRK20 anonymizer/helper. The privacy pool withdraws input tokens to it and calls `privacy_invoke(intent_commitment, token, amount)`; the helper forwards the held tokens into the escrow (`approve` + `pay_from_helper`) and returns an empty `Span<OpenNoteDeposit>`. |
| `MockERC20` | Permissionless-mint token for tests and Sepolia dry runs only. Never deploy on mainnet. |

**Status: Sepolia lab code, unaudited, not deployed.** Nothing here
authorizes mainnet use or real funds. STRK20 private top-up is not live in
Ownerz; see `../../docs/strk20-sepolia.md` for the readiness blockers this
package does and does not solve.

## How the private path works

```text
buyer wallet (STRK20)          privacy pool              helper                 escrow
        |  withdraw + invoke       |                       |                       |
        |------------------------->|  transfer token       |                       |
        |                          |---------------------->|                       |
        |                          |  privacy_invoke       |  approve +            |
        |                          |  (commitment, token,  |  pay_from_helper      |
        |                          |   amount)             |---------------------->|
        |                          |<----------------------|  returns empty span   |
        |                          |   Span<OpenNoteDeposit> = []                  |
```

- The empty span is a valid STRK20 helper return: it tells the pool
  "nothing comes back as an open note", which is correct for an escrow
  deposit. The funds sit in `OwnerzCheckout` under the commitment key
  until the operator releases them or the expiry window passes and a
  refund returns them to the helper (payer of record).
- Only the pool address pinned in the helper constructor may call
  `privacy_invoke`. Pool and checkout addresses are immutable in the
  helper; rotate by deploying a new helper and calling
  `OwnerzCheckout.set_helper`.
- `intent_commitment = poseidon(tag, secret)` is derived off-chain (for
  example tag `'OWNERZ_INTENT_V1'`, secret generated per intent and kept
  by the backend/buyer). The secret never goes on-chain. The backend maps
  commitment to intent; the operator releases only after verifying that
  mapping, the token, and the exact amount off-chain.
- Anti-double-claim is enforced twice: `claimed[commitment]` in the
  helper (set before any external call, never cleared) and the escrow's
  exactly-once payment record under the same key.
- Privacy honesty: the pool -> helper -> escrow leg is public. Token,
  amount, timing, and the commitment are visible; only the payer's
  identity inside the pool is hidden. Exact-amount correlation can still
  link an intent to a payment. Do not claim amount hiding or anonymity.

## ABI note: local `OpenNoteDeposit`

`src/interfaces.cairo` declares `OpenNoteDeposit { note_id: felt252,
token: ContractAddress, amount: u128 }` locally instead of depending on
the `privacy` package from starkware-libs/starknet-privacy. Cairo
serialization is positional, so this is ABI-compatible with
`privacy::objects::OpenNoteDeposit` while the field order and types match:
a span serializes as `[len, note_id, token, amount, ...]` and the empty
span as `[0]`, which is what the pool deserializes after `privacy_invoke`.
Before any mainnet deployment, re-verify the struct against the pinned
pool release and consider depending on the official package instead.

## Roles and trust assumptions

- **Owner** (both contracts): pause/unpause, rotate operator/helper
  (escrow), expiry window and rescue (helper), transfer ownership.
- **Operator** (escrow): the only caller of `release`. Trusted to pay the
  correct beneficiary after off-chain verification; the contract cannot
  check the intent preimage. A compromised operator can release held
  funds to anyone, so keep owner and operator on separate keys, ideally
  multisig, and cap escrow balances operationally.
- **Pause** blocks new payments (`pay`, `pay_from_helper`,
  `privacy_invoke`) but never release or refund, so funds cannot be
  trapped by the pause switch.
- **Private refunds** return to the helper, because the real payer is
  hidden by design. The owner recovers them with `rescue`; how a refunded
  private payer is made whole is an off-chain process that must be
  designed before this is offered to anyone. Prefer a long expiry window
  and operator release for private payments.
- Reentrancy: state transitions are written before token transfers
  (checks-effects-interactions) and a lock covers each external token
  call. Tokens are assumed to be standard snake_case ERC20 (Starknet USDC
  and STRK qualify); fee-on-transfer or rebasing tokens would break the
  escrow accounting and must not be used.

## Build and test

Toolchain used for this package (pin these or newer compatible versions):

- scarb 2.22.0 (cairo 2.22.0), `starknet` crate 2.22.0
- snforge 0.65.0 (`snforge_std` 0.65.0) + universal-sierra-compiler 2.12.0

```sh
cd contracts/ownerz-checkout
scarb build
snforge test   # 16 tests: pay/release/refund, exactly-once, pause,
               # roles, pool-only invoke, claimed anti-double, empty span
```

## Deploy to Sepolia (dry run, no real funds)

Prerequisites: a Sepolia account with test STRK for fees (sncast account),
and the **Sepolia privacy pool address** confirmed from the official
STRK20 docs for the exact pool release you target. Do not guess it, and do
not reuse a mainnet pool address. Also confirm the Sepolia test token
address (test USDC) from an official source before wiring anything.

```sh
export PATH="$HOME/.local/share/scarb-2.22.0/bin:$HOME/.local/share/snfoundry-0.65.0/bin:$PATH"
cd contracts/ownerz-checkout
scarb build

# 1. Declare both contracts on Sepolia.
sncast --account <sepolia-account> declare \
  --contract-name OwnerzCheckout --network sepolia
sncast --account <sepolia-account> declare \
  --contract-name OwnerzStrk20Helper --network sepolia

# 2. Deploy the escrow: constructor(owner, operator).
sncast --account <sepolia-account> deploy \
  --class-hash <checkout-class-hash> \
  --constructor-calldata <owner-address> <operator-address> \
  --network sepolia

# 3. Deploy the helper: constructor(owner, pool, checkout, expiry_window_secs).
#    Example window: 604800 (7 days).
sncast --account <sepolia-account> deploy \
  --class-hash <helper-class-hash> \
  --constructor-calldata <owner-address> <sepolia-pool-address> \
    <checkout-address> 604800 \
  --network sepolia

# 4. Authorize the helper in the escrow (owner key). Until this runs, the
#    private path is disabled. set_helper(0) disables it again.
sncast --account <owner-account> invoke \
  --contract-address <checkout-address> \
  --function set_helper --calldata <helper-address> \
  --network sepolia
```

Then verify, in order, with test funds only:

1. Public path: approve the escrow on the test token, `pay` a small
   intent, read `get_payment`, operator `release`, and a second intent
   refunded after a short expiry. Confirm `PaymentReceived` /
   `PaymentReleased` / `PaymentRefunded` events on a Sepolia explorer.
2. Private path: from a STRK20-capable wallet on Sepolia, register in the
   pool, shield test tokens, then run the withdraw + invoke action
   targeting the helper with calldata
   `[intent_commitment, token, amount]` (order must match
   `privacy_invoke` exactly). Confirm `PrivatePaymentReceived`, the escrow
   record under the commitment, and that a replay of the same commitment
   fails.
3. Negative checks: direct `privacy_invoke` from a user account fails
   (`only pool`), `pay_from_helper` from anyone but the helper fails,
   double `pay` / double `release` fail, pause blocks new payments while
   refund still works.

## Gates before mainnet

- Independent audit of both contracts and this exact commit.
- `OpenNoteDeposit` re-verified against the pinned mainnet pool release;
  pool address confirmed from official STRK20 sources.
- Wallet acceptance proven on Sepolia with the actual buyer wallet
  (register, shield, withdraw + invoke, commitment binding end to end).
- Backend reconciliation design: commitment -> intent mapping, exact
  amount/token checks, exactly-once crediting in the ledger, and the
  private-refund process.
- Owner/operator key custody (separate keys, multisig), balance caps,
  monitoring on `PaymentReceived` / `PrivatePaymentReceived`, and a
  pause runbook.
- Legal review for escrow/custody in the operating jurisdiction.
