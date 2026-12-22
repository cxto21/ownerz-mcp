# Changelog

One entry per release. Tag `vX.Y.Z` must equal `package.json`
version (`npm run check:version`). See `docs/devops.md`.

## Unreleased

## v0.32.54 - 2026-12-22
- Added: Starknet mainnet open. Functional network selector with per-network session/credential and balances (never summed, no conversion); public top-up to beneficiary-bound escrow v2, private STRK20 top-up once the owner set_helper call is detected on-chain (in-app owner-only signing sheet), metered mainnet-only tools spend mainnet credits, payment links, paid file unlock, soulbound badges, token-gated channels and Privacy Bridge on mainnet. Caps: USD 10 per intent, USD 20 per account/day, USD 200 global/day; kill switches per rail. Operator: Exponencial INC SAS; terms/refund published. Trial/welcome credits remain Sepolia-only.
- Migrations: 0038 privacy bridge mainnet chains (apply before/with deploy).

## v0.32.53 - 2026-12-22
- Changed: network state is a compact flag pill in the navbar (amber TESTNET / green MAINNET dot + compact credit balance); long mainnet banner removed so switching view never shifts layout. Detail stays in the pill tooltip and wallet modal; balances remain separate, never summed.
- Fixed: meta viewport now ships from the shared site head on every route (agents/tools explorers rendered at 980px desktop width on real phones).
- Migrations: none.

- DevOps: wrangler config as code, manual/tag GitHub Actions deploy
  with production environment approval and post-deploy smoke,
  separate manual D1 migrations with backup export, version
  single-source gate.

<!-- Template:
## vX.Y.Z - YYYY-MM-DD
- Added/Changed/Fixed: one line each, user-visible first.
- Migrations: none, or list numbers applied manually.
- Verified: suite count, health version on ownerz.naiamstudio.com.
-->
