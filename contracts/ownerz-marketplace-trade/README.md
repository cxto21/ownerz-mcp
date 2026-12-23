# Ownerz marketplace + trade contracts (Sepolia lab, unaudited)

Split/dispute marketplace escrow and conditional atomic trade escrow,
each with a STRK20 `privacy_invoke` helper. Design plan:
`research-internal/ownerz-marketplace-trade-contracts-plan.md`.
Sepolia deployment evidence: [SEPOLIA_DEPLOYMENT.md](./SEPOLIA_DEPLOYMENT.md).

**Unaudited. Sepolia only.** Mainnet deployment requires the explicit
per-rail owner approval plus legal/audit gates in
`docs/mainnet-rails-checklist.md`. Nothing here is wired into the
Worker/backend yet; no product copy may claim atomic split, dispute
freeze, or conditional trade settlement until backend integration and
real-wallet private-path proofs land.

## Contracts

| Contract | Custody | Role |
| --- | --- | --- |
| `OwnerzMarketplaceEscrow` | Yes | Policy-bound split escrow with dispute window, freeze, arbiter resolution, expiry and arbiter-SLA refunds |
| `OwnerzMarketplaceHelper` | Transient | STRK20 invoke -> marketplace escrow under poseidon commitment |
| `OwnerzTradeEscrow` | Yes | Conditional atomic swap; no operator, no arbiter, no admin withdraw |
| `OwnerzTradeHelper` | Transient | STRK20 invoke -> locks one private trade portion |

Plus test-only mocks (`MockERC20`, `BlacklistMock`,
`FeeOnTransferMock`, `ReentrantMock`): permissionless mint, never
mainnet, never allowlist.

Toolchain pinned identical to `ownerz-checkout`: scarb 2.22.0,
snforge/sncast 0.65.0, `starknet = "2.22.0"`,
`snforge_std = "0.65.0"`, edition `2024_07`, no external Cairo deps.

## Marketplace escrow

Fee terms are owner-registered policies, never payer-supplied. A
payment snapshots `fee_bps`, dispute window, and fee recipient.
Intended policies (per-token ids keep `max_amount` caps meaningful
across decimals):

| Policy | Use | Fee | Dispute window |
| --- | --- | --- | --- |
| 1 / 11 | Paid file unlock (USDC / STRK) | 210 bps (97.9% seller / 2.1% Ownerz) | 48h |
| 2 / 12 | Contributed tools (USDC / STRK) | 2000 bps (80/20) | 7d |
| 3 / 13 | Founding tools (USDC / STRK) | 1500 bps (85/15) | 7d |

State machine: `HELD -> RELEASED` (arbiter authorize + anyone
executes split), `HELD -> DISPUTED -> RESOLVED` (arbiter, fee only on
the part the seller keeps), `DISPUTED -> REFUNDED` (anyone, after the
14-day arbiter SLA), `HELD -> REFUNDED` (anyone, at expiry, even if
authorized). The arbiter cannot authorize inside the dispute window
unless the buyer confirmed delivery; private buyers confirm/dispute
by revealing the single-use commitment secret
(`confirm_with_secret` / `open_dispute_with_secret`), which proves
"buyer session or backend", never buyer alone.

Trust sentence: the arbiter decides which pre-bound outcome happens
(full split, full refund, or partial split between the same bound
buyer/seller/fee-recipient). It cannot redirect funds to a third
party, change the fee, or take more than the bound fee. There is no
admin withdraw. Pause blocks new payments only.

Commitment: `poseidon('OWNERZ_MARKET_V1', secret, seller, token,
amount, policy_id)`; confirm hash:
`poseidon('OWNERZ_MARKET_CONFIRM_V1', secret)`. Invoke calldata:
`[secret, seller, token, amount, policy_id, openNoteId]` (six felts;
real-wallet acceptance still to prove on Sepolia — helper v3 proved
five). Privacy: token, amount, seller, policy, timing public at the
pool edge; only payer identity inside the pool is hidden. Never
"anonymous purchase". Private refunds return to the helper; owner
`rescue` + manual re-shield is the support path.

## Trade escrow

No operator discretion: outcomes are exactly atomic settle of every
portion to its bound recipient, or refund of every locked portion to
its depositor. Bounds match the live trade room: 1-5 signers/side,
1-10 portions/side, creator in side a, every signer has a portion,
expiry 1h-30d, thresholds stored per side (backend passes unanimous
n-of-n). Confirmations only count once every portion is locked.
Settle is permissionless up to 24h after expiry (grace); refund opens
at expiry when thresholds are unmet, after grace regardless, or
immediately on unanimous cancel. Pause blocks create/lock only. The
ABI has no rescue/withdraw/release selector; the owner can only pause
new trades/locks, manage token caps, and set the helper.

Canonical hashing (amounts as low/high felts):

```text
trade_id   = poseidon(['OWNERZ_TRADE_ID_V1', creator, nonce, expiry,
  threshold_a, threshold_b, signer_count_a, signers_a...,
  signer_count_b, signers_b..., portion_count,
  per portion: side, signer, token, amount.low, amount.high, mode,
  recipient])
terms_hash = poseidon(['OWNERZ_TRADE_TERMS_V1', expiry, threshold_a,
  threshold_b, signer_count_a, signers_a..., signer_count_b,
  signers_b..., portion_count, portions...])
commitment = poseidon('OWNERZ_TRADE_V1', secret, trade_id,
  portion_index, token, amount)
```

Invoke calldata: `[secret, trade_id, portion_index, token, amount,
openNoteId]`. Private mode hides who funded a portion; amounts,
recipients, timing, and settle/refund transfers are public. Claim
only "payer hidden on funding", never "private trade".

Known-answer vectors for every hash above are pinned in `tests/`
(cross-checked against starknet.js `computePoseidonHashOnElements`).

## Tests

```sh
export PATH="$HOME/.local/share/scarb-2.22.0/bin:$HOME/.local/share/snfoundry-0.65.0/bin:$HOME/.local/share/usc-2.12.0/bin:$PATH"
scarb build
snforge test
```

122 tests: split math + fuzzer, dispute freeze/resolve/SLA, expiry
refund, validation matrices, policy snapshots, thresholds, grace and
cancel rules, max shape (5v5 signers, 20 portions), blacklist /
fee-on-transfer / reentrant token atomicity, helper commitment
binding, replay, and secret confirm/dispute.

## Deploy (Sepolia only)

`./deploy-sepolia.sh` declares and deploys all four contracts with
the existing `ownerz-sepolia-deployer` lab account, wires helpers,
token allowlists/caps, and policies 1/2/3 (USDC) + 11/12/13 (STRK),
and refuses any network but Sepolia. It is non-idempotent: every run
deploys new contracts. The Sepolia lab reuses the deployer for
owner/arbiter/fee-recipient; split those keys (multisig preferred)
before any mainnet discussion.
