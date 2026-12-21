# Deployment truth sheet and evidence

Canonical record of what is deployed where. Other documents link here
instead of repeating addresses or hashes. Update this file in the same
change as any deploy that alters a row. A row is only "verified" with
the method and date that proved it; otherwise it says pending.

## Status legend

- **Complete** — live and verified on the named network/domain.
- **Rehearsed** — proven on testnet, not production.
- **Pending** — built, awaiting verification or a named decision.
- **Blocked** — cannot proceed; blocker named in the row.

## Surfaces

| Surface | Network | Status | Verified by | Known limitation |
| --- | --- | --- | --- | --- |
| Worker + catalog + MCP | ownerz.naiamstudio.com | Complete | /health + domain checks per release | Free-tier quotas cap daily volume |
| Escrow / checkout | Starknet Sepolia | Rehearsed | On-chain top-up and release runs | Operator-run release; no mainnet |
| STRK20 private payments | Starknet Sepolia | Rehearsed | Real private top-up receipt | Classical cryptography, not PQC |
| Privacy Bridge | Base/Ethereum Sepolia to Starknet Sepolia | Pending | Wallet execution wired; real transfer E2E pending | Legs publicly linked; only pool note private |
| Token-gated channels | Starknet Sepolia | Pending | Clearing client live; shielded E2E pending | Bearer proof: borrowed capital passes |
| Soulbound badges | Starknet Sepolia | Rehearsed | Claim flow live | One claim per wallet, testnet only |
| Private agent chat | Browser + Worker runtime | Pending | Session-key flow live; no real provider run yet | Session key transits the Worker per message |
| Wallet connect (Ready) | Starknet Sepolia, desktop + mobile in-app | Rehearsed | Real-device sign-in, private top-up receipt | STRK20 mobile Wallet API unproven |
| Wallet connect (Bramble) | Starknet Sepolia, desktop extension | Pending | Mocked-provider tests only (detection, sign, invoke shape) | Real Bramble E2E pending: install, sign, private payment, token-gate |
| Mainnet anything | — | Blocked | — | Explicit approval + legal review required |
| Network abstraction Phase 0.1-0.5 | Starknet Sepolia (mainnet disabled) | Complete | Migrations 0032-0035 + suite + /health per release (v0.32.46) | Per-network balances, ledger/jobs/receipts (receipt payload v2 binds network; v1 still verifies), credentials (API keys, OAuth grants/tokens, web sessions, wallet challenge) and payment intents all carry server-side `network`; idempotency is scoped per network, cross-network reference/tx replay is rejected, activity/export are separated by network, trial/welcome are Sepolia-only. Mainnet is hard-disabled in code, unconfigured (no escrow/tokens), born at zero, and never debitable or creditable; no selector, no mainnet rail, no conversion between networks. Cost classification/testnet metered blocking (0.6) and per-object networks (0.7) are later slices |

## Evidence convention

Every example, demo, or eval states what it proves in one line and
keeps a checkable artifact: signed receipt, content hash, or run
transcript with secrets removed. Screenshots alone are not evidence.

## Known limitations (summary)

Ownerz is PQC-ready by layer, never full PQC. Starknet/STRK20, wallet
signatures, and provider processing remain classical or plaintext at
the processor, as declared per tool in the catalog and `docs/pqc.md`.
No surface here is externally audited yet; testnet value caps apply
until that changes.
