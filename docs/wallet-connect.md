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

## Honest STRK20 boundary

Private STRK20 needs a wallet exposing the STRK20 Wallet API. On mobile
that depends on the Ready in-app injected provider; the existing
capability check (`wallet_supportedWalletApi` >= 0.10.3 plus shielded
balance preflight) decides and fails closed with the
desktop-extension label when it is not exposed. No mobile STRK20
support is claimed until verified on a real device.
