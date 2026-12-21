# Wallet connect: desktop injected and Ready mobile in-app

Ownerz sign-in is a SNIP-12 challenge on Starknet Sepolia; signing moves
no funds and starts a 7-day browser session. Two linking paths:

- **Desktop injected**: Ready/Xverse browser extension, detected via
  get-starknet discovery and direct injected providers. This path
  exposes the STRK20 Wallet API today (shielded balances, private
  top-up, token-gate clearing).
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
