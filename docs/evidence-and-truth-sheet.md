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
| Network abstraction Phase 0 (0.1-0.7) | Starknet Sepolia (mainnet disabled) | Complete | Migrations 0032-0036 + full suite + /health, catalog, badge and quote-rejection checks on ownerz.naiamstudio.com (v0.32.47) | Per-network balances, ledger/jobs/receipts (receipt payload v2 binds network; v1 still verifies), credentials and payment intents carry server-side `network`; trial/welcome are Sepolia-only. Slice 0.6: every catalog manifest declares `marginal_cost` + `networks` (mirrored in discovery, ERC-8257 manifests, tool discovery, SEO landings and catalog badges); metered-provider tools (ocr_image, remove_background, website_screenshot, transcribe_video, zor_proxy incl. new ZOR packs/extensions, hosted image_resize) are mainnet-only and reject quote/run on Sepolia with `tool_unavailable_on_network` before reserve/provider, no charge, no internal-account exception; private_agent/proton_translate Ownerz-key mode is mainnet-only while bring-your-own-key mode stays on Sepolia; deterministic paid and capped free external tools stay on Sepolia; storage tools stay on Sepolia inside declared small testnet caps. A ZOR pack paid before 0.6 is honored until expiry and cannot extend on Sepolia. Slice 0.7 (migration 0036): payment links, paid file unlocks, soulbound badges/claims, private channels (payments + token-gate challenges) and Privacy Bridge intents carry their own network; creation binds the credential network, cross-network pay/claim/clear/complete is rejected, mainnet creation is rejected while mainnet is disabled. Mainnet remains hard-disabled, unconfigured, born at zero, never debitable/creditable; no selector, no mainnet rail, no conversion. Phase 1 (visible selector, read-only mainnet) is next and needs visual approval |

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
