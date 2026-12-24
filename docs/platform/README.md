# Ownerz platform documentation

Ownerz is **private tools for agents**: the PQC-ready Swiss army
knife for humans and agents. PQC-ready by layer, not full PQC:
post-quantum where the client and the technology support it today,
hybrid in transition, and classical layers (wallet signatures, PKCE,
bearer keys) named honestly with no silent downgrade.

One wallet access, many products. Build a mini-app inside Ownerz, or
connect your own product through the Platform HTTP API and Ownerz
Connect. The developer console is `/platform` on the canonical
deployment. This folder is the developer-facing platform
documentation.

## Status, honestly

Status is a table, not prose. "Live" names the network and how it was
verified; anything else says what blocks it.

| Surface | Status | Notes |
|---|---|---|
| MCP server + HTTP API | Live | Canonical deployment `https://ownerz.naiamstudio.com`, MCP at `/mcp` |
| OAuth 2.1 connect (PKCE S256) | Live | MCP authorization spec; see [connect-protocol.md](connect-protocol.md) and `../oauth.md` |
| API keys (`OWNERZ_API_KEY`) | Live | Fallback for scripts and CI; never pasted into committed config |
| Credits billing (quote, reserve, settle/refund) | Live | 100 credits = 1 USDC reference; see [billing-storage.md](billing-storage.md) |
| Payment links / paid file unlock | Live | Payout to the creator address via escrow, never Ownerz credits |
| Private channels | Live | Ciphertext-only server; the full link is the key |
| Platform console (`/platform`) + Platform API (`/api/platform/*`) | Sepolia testnet demo, gated | Product registration, publishable/secret keys (secret shown once, hash + prefix stored), billing, storage, channels, payment requests, unlocks, entitlements, webhooks. Behind `PLATFORM_ENABLED`; spends Sepolia testnet credits only and never debits a mainnet balance in this phase. A mainnet wallet session is explicitly blocked in the console |
| Ownerz Connect (`/connect/authorize`) | Sepolia testnet demo, gated | Hosted PKCE authorization for third-party products: one-hour scoped, spend-capped sessions, opaque per-product subjects. Distinct from MCP OAuth below |
| Mini-app SDK (`packages/ownerz-miniapp`) | Developer preview | Manifest v1, host adapter, deep links; this folder documents it |
| Server/browser SDK packages (`packages/ownerz-sdk`, `packages/ownerz-browser`) | Client contracts, shipping separately | Their newer surfaces are not the live API yet; build against the documented `/api/platform/*` endpoints and reference secrets only as environment variables |
| Mini-app host embedding + catalog listing | Pending | Bridge protocol is specified in [connect-protocol.md](connect-protocol.md); host-side embedding and listing review ship separately and are not live yet |
| Ready in-app browser wallet | Live, partial | Verified on a real device 2026-12-21: account request works, some Wallet API calls answer "not implemented"; the SDK degrades honestly. No mobile STRK20 claim |
| x402 per-request payments | Gated, not live | Adapter exists behind hard gates; no settlement, no facilitator, no approved price. Credits stay the canonical ledger. See [billing-storage.md](billing-storage.md) |
| Post-quantum cryptography | PQC-ready by layer | Not full PQC. Per-layer truth in [security-layers.md](security-layers.md) and `../pqc.md` |

## Documents

- [connect-protocol.md](connect-protocol.md) — how clients connect:
  MCP OAuth 2.1 first for agents, Ownerz Connect for third-party
  products, API-key fallback, the mini-app host bridge protocol, and
  signing deep links.
- [sdk.md](sdk.md) — SDK status per package plus the
  `@ownerz/miniapp` API reference.
- [mini-apps.md](mini-apps.md) — the manifest format, capabilities,
  privacy declaration, and what listing a mini-app requires.
- [billing-storage.md](billing-storage.md) — credits, quote-before-
  charge, size-by-time storage pricing, payment links, and the gated
  x402 rail.
- [security-layers.md](security-layers.md) — the PQC checkbox table:
  exactly which layer is post-quantum, hybrid, or classical, and what
  each claim does not cover.
- [examples-bastion.md](examples-bastion.md) — walkthrough of the
  BASTION by Treazury example in `examples/bastion-miniapp/`.

## Ground rules for everything on this platform

- **Quote before charge.** Every paid run is quoted, reserved, then
  settled or refunded exactly once. Size is validated before money
  moves, so no job can cost more than it charges.
- **The user signs.** Ownerz and mini-apps never hold wallet keys.
  On-chain actions end in the user's own wallet, on a surface that
  shows network and amount first.
- **Honest layers.** Privacy and PQC claims are per surface, never
  blanket. Hosted tools see plaintext in server memory; private
  channels are ciphertext-only. Say which one you are.
- **Bounded everything.** Inputs, lists, and outputs are capped and
  paginated; oversize input is rejected before charge.
- **Secrets are shown once.** Product secret keys and webhook secrets
  are displayed exactly once at creation or rotation and stored only
  as a SHA-512 hash plus prefix. Reference them as environment
  variables (`OWNERZ_SECRET_KEY`, `OWNERZ_PUBLISHABLE_KEY`); never
  paste a value into code, config, chat, or a browser.
- **View is not session.** The network pill changes the network
  *view* only. The signed session network changes only when the user
  connects and signs a fresh challenge on that network; Platform
  requires a Sepolia session and blocks a mainnet session.
