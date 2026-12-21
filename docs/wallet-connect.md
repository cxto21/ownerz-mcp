# Wallet connect: desktop injected and Ready mobile in-app

Ownerz sign-in is a SNIP-12 challenge on Starknet Sepolia; signing moves
no funds and starts a 7-day browser session. Two linking paths:

- **Desktop injected**: Ready/Xverse browser extension, detected via
  get-starknet discovery and direct injected providers. Ready is the
  proven primary wallet. This path exposes the STRK20 Wallet API today
  (shielded balances, private top-up, token-gate clearing).
- **Bramble (desktop)**: the Starknet Foundation extension, detected
  explicitly via `window.starknet_bramble` (id `bramble`), including
  late injection announced by `starknet#initialized`, and labeled
  "Bramble (desktop)" in the selector after Ready. Desktop only; it
  does not replace Ready on mobile. Compatibility is implemented and
  covered by mocked-provider tests, but a real Bramble Sepolia run
  (install, sign-in, private payment, token-gate clearing) is still
  pending, so Bramble is supported, not yet proven.
- **Ready mobile (in-app browser)**: open Ownerz inside the Ready app
  browser and pick "Ready mobile (in-app browser)" in the wallet
  selector on home or `/app`. Ready injects its Starknet provider there;
  Ownerz wraps it with the same wallet-standard shape as the desktop
  extension, so sign-in and public payments run unchanged.

## No WalletConnect QR pairing, by license decision

QR/deep-link pairing from a desktop or mobile browser would require
StarknetKit plus the WalletConnect/Reown SDK (WalletConnect Community
License, commercial license above RPC/MAU thresholds) and pulls in
Cartridge's proprietary-licensed controller as a transitive dependency.
Ethan declined those licenses, so Ownerz ships none of them: no
starknetkit, no Reown/WalletConnect, no Cartridge code or dependency.
Selecting Ready mobile outside the app browser therefore shows honest
guidance instead of a QR code.

## Partial mobile Wallet API, degraded honestly

Verified on a real device on 2026-12-21: Ready X mobile approves
`wallet_requestAccounts` in its in-app browser, then answers
`wallet_requestChainId` — the next call in the wallet-standard connect
sequence — with "This feature is not implemented yet". Ownerz shims
only that partial surface for the mobile entry: a missing chain id
falls back to a provider-reported chain, or to Sepolia as a
connect-shape placeholder when the wallet reports none (the signed
challenge is still verified on Sepolia, which is what decides), and a
missing chain switch reports `false` instead of killing the connect.
A provider-reported mainnet chain is never masked as Sepolia; sign-in
stops with switch-or-desktop guidance. Calls that cannot be faked —
`wallet_signTypedData`, `wallet_addInvokeTransaction` — surface a
plain not-implemented message pointing at the desktop extension, with
no funds moved, if the mobile provider misses them too.

## Honest STRK20 boundary

Private STRK20 needs a wallet exposing the STRK20 Wallet API. On mobile
that depends on the Ready in-app injected provider; the existing
capability check (`wallet_supportedWalletApi` >= 0.10.3 plus shielded
balance preflight) decides and fails closed with the
desktop-extension label when it is not exposed. No mobile STRK20
support is claimed until verified on a real device.

## Bramble strictness, handled in the client

Bramble prompts only from a user click (Ownerz discovery never calls
`provider.request`), allows at most 5 pending requests per site and one
account per site, wants exact params, requires the typed-data chainId
to match the wallet chain, has no `wallet_disconnect`, rejects
paymaster/fee params, caps invoke batches at 16 calls, wants lowercase
hex addresses, and breaks on `CallData.compile` output carrying a
`__compiled__` property. The shared client wrapper
(`src/bramble-client.ts`) enforces that shape before any request reaches
Bramble: fee/paymaster fields are stripped, calldata is flattened to a
plain felt array, addresses are lowercased, oversize batches and
chain-mismatched signing requests fail locally with a human next step,
pending requests are capped at 5, and `wallet_disconnect` is a local
no-op (Ownerz disconnect revokes the server session). SNIP-12 signature
normalization accepts Bramble/OpenZeppelin `[r, s]` and Argent-prefixed
smart-account shapes server-side. The STRK20 capability check stays
fail-closed per wallet, and its errors name Ready and Bramble.
