# Privacy Bridge (gated)

Ownerz catalog tool `privacy_bridge`: plan moving USDC between an EVM
wallet and the STRK20 privacy pool, so EVM funds can become a shielded
balance (and then fund Ownerz credits through the existing private
STRK20 top-up), or exit back to an EVM wallet.

Upstream: [starkware-libs/privacy-bridge](https://github.com/starkware-libs/privacy-bridge)
(Apache-2.0). It moves USDC over Circle CCTP through its own
`InboundAnonymizer` / `OutboundAnonymizer` Cairo contracts, so the
funding side and the withdrawal side are not linked on-chain. Parts:
`packages/bridge-anonymizers`, `packages/bridge-core`
(`@starkware-libs/starknet-privacy-bridge`, framework-agnostic TypeScript
engine with optional React hooks), and a demo app. It is early
(0.1.x, GitHub Packages) and moving fast: a reference to read and pin
deliberately, not a dependency to float on.

## Current state: gated, plan only

- Web: `/app` catalog card **Privacy Bridge** (Gated badge), popup
  workspace, direction / testnet EVM chain / amount.
- HTTP: `GET /api/privacy-bridge/status`,
  `POST /api/privacy-bridge/plan` (authenticated).
- MCP: `privacy_bridge_status`, `plan_privacy_bridge`.
- A plan validates direction, chain, and an exact decimal amount
  (USD 1–1000, at most 6 places, parsed to micro-USDC without floats)
  and returns the steps, honest limits, and gates. It charges
  0 credits, signs nothing, and moves no funds.
- Mainnet chains (`base`, `ethereum`) are rejected with
  `privacy_bridge_mainnet_not_approved` until
  `PRIVACY_BRIDGE_MAINNET_APPROVED` is set after explicit approval and
  legal review. `PRIVACY_BRIDGE_ENABLED` only marks the plan surface
  reviewed; execution stays off in code regardless.

## Honest limits

- Ownerz never asks for or stores a wallet private key, seed, or
  STRK20 viewing key. Any future execution signs in the user's own
  wallets.
- Amounts and timing on the EVM and CCTP legs are public. The pool
  note is private; this is not absolute anonymity.
- STRK20 wallet signatures and viewing keys remain classical, not PQC.
- Anonymizer contract addresses are pinned per network in the upstream
  bridge-core config and must be re-verified there before any
  execution; Ownerz deliberately hardcodes none from secondary sources.

## Gates before execution

1. Pin and audit an exact upstream bridge-core version for the flow.
2. Verified testnet end-to-end proof (Base Sepolia USDC in, shielded
   note, private top-up; and the reverse), with recovery semantics for
   a CCTP attestation that stalls mid-flight: verify, never re-pay.
3. Legal review for cross-chain value movement.
4. Explicit mainnet approval naming chain, wallet, and budget.
