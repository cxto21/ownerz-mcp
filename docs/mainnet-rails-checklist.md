# Ownerz mainnet rails checklist

Status: **Mainnet is live and open under low caps.**
The caps are USD 10, USD 20, and USD 200.
New mainnet private intents are paused in the staged rollout.
They open with helper v4 and its accounted idle balance.
Mainnet badge creation opens with badge v2 signed issuer terms.
Public mainnet and Sepolia stay open.
See `docs/deployment-truth.md`. It was verified on 2027-01-02.
The checklist below is a historical preparation record.
An unchecked box does not prove the current state.
Caps and kill switches stay as policy gates.

Each rail opens only with its own explicit Ethan approval naming
that rail, after legal review. One approval never covers the next
rail. Caps rise only with clean operating evidence or an audit,
never by config alone.

## Shared gates before any rail

- [ ] Legal: terms, privacy, refund/dispute policy, prepaid-balance
      custody, entity that receives funds, tax, applicable compliance.
      Legal review is a hard gate, not a follow-up.
- [ ] Alert destination chosen by Ethan, webhook configured
      (`OWNERZ_ALERTS_ENABLED` + `OWNERZ_ALERT_WEBHOOK_URL` + token),
      test alert received. Today alerts are dry-run: nobody is paged.
- [ ] Backup/restore drill on a production copy recorded (see
      `docs/operations.md`, drill log) and a recurring backup cadence
      with a dead man's switch decided.
- [ ] Secret rotation tabletop done; real rotation only on Ethan's
      instruction (`docs/secret-rotation.md`).
- [ ] Kill switch per rail + network proven (core-enforced,
      `src/ops-guard.ts`), reconciliation clean, release-owed list
      empty or explained.
- [ ] Initial caps and allowlist named by Ethan; copy warns real
      money before any signature; truth sheet updated in the same
      change as any deploy.

## Rail 1 — Public USDC/STRK top-up + provider-metered tools

Slots (configured 2026-12-22; rail now open under low caps): `STARKNET_MAINNET_RPC_URL`,
`MAINNET_CHECKOUT_CONTRACT_ADDRESS`, `MAINNET_BENEFICIARY_ADDRESS`
(secret, server-side only), `MAINNET_USDC_ADDRESS`,
`MAINNET_STRK_ADDRESS`, `MAINNET_ESCROW_OWNER_ADDRESS`,
`MAINNET_ESCROW_OPERATOR_ADDRESS`.
Kill switches: `topup_public`, `credit_spend`, `tool_execution`.

Escrow design: `OwnerzCheckoutV2`
(`contracts/ownerz-checkout/src/checkout_v2.cairo`) binds the
beneficiary on-chain at `pay` time, closing the v1 finding that the
release beneficiary was a free operator parameter. Release is
two-step: the operator authorizes after off-chain verification
(`authorize_release`), then anyone executes (`execute_release`) and
funds can only reach the bound beneficiary exactly once. Signer
boundary: the Worker never holds a fund-moving key; the operator
key lives outside Cloudflare, and execution can be automated by the
beneficiary, a keeper, or a capped relayer paying its own gas.
Rehearsed by snforge tests (beneficiary bound, execute-before-
authorize rejected, permissionless execute pays only the bound
beneficiary, exactly-once, refund after expiry even if authorized,
zero beneficiary rejected) and by
`node scripts/mainnet-escrow-dry-run.mjs --network mainnet-plan
--owner 0x... --operator 0x...`, which prints the deploy sequence
and refuses mainnet execution. Deployed mainnet 2026-12-22: escrow `0x019c5c838136fb50862b0770e21fa20dd0548e203249f1cc9722bb9ad2b9e6a6`, class `0x5716719b37589b71d74b4d74d7031f5519bd20b40546688d47e805620e2142a`, operator `0x00590615fdf3bdcb9ae318a70eb7833e0f98cb5bd73f075f012fe0ed797aba8d`, owner and operator are different accounts. The current helper is set. Gas 8.253664 STRK of the approved 30 STRK cap. The live Sepolia escrow remains v1.

- [x] Ethan approved escrow mainnet deploy + beneficiary + 30 STRK gas cap; deployed and verified on-chain 2026-12-22.
- [ ] Scoped security review of the exact escrow v2 commit.
- [ ] Owner and operator on separate keys (multisig preferred);
      The current helper is set. See `docs/deployment-truth.md`.
- [ ] First minimum real top-up by Ethan; reconciliation verified
      (ledger, balances, on-chain) before opening to third parties.
- [ ] Refund rehearsal on mainnet amounts before public opening.

## Rail 2 — STRK20 private top-up

Slots: `MAINNET_STRK20_POOL_ADDRESS`,
`MAINNET_STRK20_HELPER_ADDRESS`. Kill switch: `topup_private`.
Needs a helper v2 that passes the bound beneficiary into escrow v2
(the current helper targets the v1 ABI); pool address confirmed
from official STRK20 sources, `OpenNoteDeposit` re-verified
against the pinned pool release.

- [ ] Rail 1 operating clean; Sepolia private E2E evidence closed
      (including mobile if promised).
- [ ] Screening, pool fee, note reconciliation, emergency-exit copy
      (amount/timing at the edge are public; classical, not PQC).
- [ ] Ethan approves helper mainnet deploy + gas.

## Rail 3 — Payment links + paid file unlock

Slot: shared `MAINNET_CHECKOUT_CONTRACT_ADDRESS`. Kill switches:
`payment_link`, `paid_file_unlock`, `channel_payment`. Funds go to
the creator/seller beneficiary bound in escrow v2, never to Ownerz
credits. Release automation: operator/keeper polls
`GET /api/operator/release-owed`, verifies beneficiary against D1,
authorizes, and execution is permissionless; the Worker holds no
fund key.

- [ ] Rail 1 clean; release automation proven with Sepolia volume.
- [ ] Dispute/refund policy written; marketplace legal review.
- [ ] Per-link and per-account caps named.
- [ ] Ethan approves collecting for third parties on mainnet.

## Rail 4 — Soulbound badges + token-gated channels

Slots: `MAINNET_SOULBOUND_BADGE_CONTRACT_ADDRESS`,
`MAINNET_TOKEN_GATE_ANONYMIZER_STRK_ADDRESS`,
`MAINNET_TOKEN_GATE_ANONYMIZER_USDC_ADDRESS` (gate token is a
parameter, never hardcoded). Kill switches: `soulbound_badge`,
`token_gate`, `private_channel`.

- [ ] Sepolia shielded clearing E2E closed with evidence.
- [ ] Bearer-proof limit declared in copy (borrowed capital passes;
      threshold/timing revealed, never total balance).
- [ ] Ethan approves mainnet deploys + gas per contract/token.

## Rail 5 — Privacy Bridge (last, separate approval)

Slots: `MAINNET_PRIVACY_BRIDGE_INBOUND_ANONYMIZER_ADDRESS`,
`MAINNET_PRIVACY_BRIDGE_OUTBOUND_ANONYMIZER_ADDRESS`,
`PRIVACY_BRIDGE_MAINNET_APPROVED` is `true` in repository config. Kill switch:
`privacy_bridge`. Legs are publicly linked EVM <-> Starknet; only
the pool note is private. No unlinkability claim.

- [ ] Testnet E2E closed in both directions, recovery without
      re-paying proven.
- [ ] Cross-chain legal review; upstream pin re-verified.
- [ ] Ethan separately approves chains, wallets, budget, caps.
      Dropping this rail does not affect rails 1-4.

## Explicitly out of scope until separate decisions

ERC-8257 mainnet registration, x402 settlement, contributor
payouts with real money, paid Cloudflare plans, a central Lumo key
paid by Ownerz, welcome credits on mainnet (mainnet is born at 0;
trial stays Sepolia), and any testnet/mainnet credit conversion.
