# Wallet connect: desktop injected and Ready mobile

Ownerz sign-in is a SNIP-12 challenge on Starknet Sepolia; signing moves
no funds and starts a 7-day browser session. Two linking paths:

- **Desktop injected**: Ready/Xverse browser extension, detected via
  get-starknet discovery and direct injected providers. This is the only
  path with the STRK20 Wallet API today (shielded balances, private
  top-up, token-gate clearing).
- **Ready mobile (WalletConnect)**: StarknetKit's Ready connector
  (`starknetkit/argentMobile`, pinned 3.4.3) lazy-loaded from
  `/assets/ready-mobile.js` only when the user picks it in the wallet
  selector on home or `/app`. Desktop shows a QR to scan with the Ready
  app, a mobile browser deep-links into the app, and inside the Ready
  app browser the connector uses the injected provider. The connector is
  initialized for `SN_SEPOLIA` with the Ownerz name, description, URL,
  and butterfly icon so the app does not present Ownerz as unknown.

## Honest STRK20 boundary

Verified against starknetkit@3.4.3: the WalletConnect adapter's request
map implements `wallet_requestAccounts`, `wallet_requestChainId`,
`wallet_getPermissions`, `wallet_signTypedData`,
`wallet_addInvokeTransaction`, and `wallet_supportedSpecs` only. It
throws "Not implemented" for `wallet_supportedWalletApi` and every
`wallet_strk20*` method, so Ready mobile over WalletConnect covers
sign-in and public transactions, not private STRK20. The UI labels this
in the wallet panel and the private-payment path fails before creating
an intent with the same explanation. Inside the Ready app browser the
injected provider is used instead, so the normal STRK20 capability
check decides there.

No WalletConnect project ID is configured yet; StarknetKit's default is
used, which it logs as a recommendation to register an Ownerz project
ID. Registering one is an external account step for the owner.
