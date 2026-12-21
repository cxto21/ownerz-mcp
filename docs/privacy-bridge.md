# Privacy Bridge (live testnet)

Ownerz catalog tool `privacy_bridge`: move USDC between an EVM wallet and
the STRK20 privacy pool, so EVM funds can become a shielded balance (and
then fund Ownerz credits through the existing private STRK20 top-up), or
exit back to an EVM wallet.

Upstream: [starkware-libs/privacy-bridge](https://github.com/starkware-libs/privacy-bridge)
(Apache-2.0). It moves USDC over Circle CCTP V2 through its own
`InboundAnonymizer` / `OutboundAnonymizer` Cairo contracts, so the
funding side and the withdrawal side are not linked on-chain. Parts:
`packages/bridge-anonymizers`, `packages/bridge-core`
(`@starkware-libs/starknet-privacy-bridge`, framework-agnostic TypeScript
engine with optional React hooks), and a demo app.

## Pinned upstream

- Package `@starkware-libs/starknet-privacy-bridge@0.1.24`, commit
  `80277215ce66fffa148d7cb33217cfcf3b439bec`. Bump deliberately, never float.
- Starknet Sepolia (from the upstream bridge-core config at that commit,
  class hashes verified on-chain):
  - Pool `0x0254a6b2997ef52e9f830ce1f543f6b29768295e8d17e2267d672c552cfe0d91`
  - InboundAnonymizer `0x00d2a07c657d8c70f6eeddb7c8125e39b0955a40a608f63ca8a88d3ebbf72117`
    (class `0x0533023c9011dc9ffe62f590e96f4077c8a48d499da43346893e3e58e6dbcdb8`)
  - OutboundAnonymizer `0x05b85f2ae4d47c1e661533d5832fe3e4afd4c6a9b52e54b7f873a00c9b285f4e`
    (class `0x016c16379538afa9e29ac32721e7c1588262e06c2d19fb9215e21e2a8a6c57e1`)
  - USDC `0x0512feAc6339Ff7889822cb5aA2a86C848e9D392bB0E3E237C008674feeD8343`,
    CCTP domain 25, TokenMessengerMinter
    `0x04bDdE1E09a4B09a2F95d893D94a967b7717eB85A3f6dEcA8c080Ee01fBc3370`,
    MessageTransmitter
    `0x04db7926C64f1f32a840F3Fa95cB551f3801a3600Bae87aF87807A54DCE12Fe8`
- EVM testnets: Base Sepolia (chain 84532, CCTP domain 6, USDC
  `0x036CbD53842c5426634e7929541eC2318f3dCF7e`) and Ethereum Sepolia
  (chain 11155111, domain 0, USDC `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`),
  TokenMessengerV2 `0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA`.

## Current state: live testnet, mainnet off

- Web: `/app` catalog card **Privacy Bridge** (live), popup workspace,
  direction / testnet EVM chain / amount / destination EVM address /
  resume intent ID. Running executes in the user's own wallets (below);
  "My bridge intents" lists recovery intents with resume instructions.
- HTTP: `GET /api/privacy-bridge/status`,
  `POST /api/privacy-bridge/plan`,
  `POST /api/privacy-bridge/intents`,
  `GET /api/privacy-bridge/intents`,
  `GET /api/privacy-bridge/intents/:id`,
  `POST /api/privacy-bridge/intents/:id/burn`,
  `POST /api/privacy-bridge/intents/:id/complete` (authenticated).
- MCP: `privacy_bridge_status`, `plan_privacy_bridge`.
- `PRIVACY_BRIDGE_ENABLED=true` enables testnet execution. Mainnet chains
  (`base`, `ethereum`) are rejected in code regardless of flags; mainnet
  additionally requires `PRIVACY_BRIDGE_MAINNET_APPROVED`, explicit
  approval naming chain/wallet/budget, and legal review.
- Execution signs in the user's own wallets in the popup
  (`src/privacy-bridge-client.ts`), Ownerz charges 0 credits and never
  custodies funds or keys:
  - Inbound: recovery intent, connect Starknet + EVM wallets, USDC
    balance/allowance preflight, approve if needed, CCTP V2
    `depositForBurn` (standard finality 2000, zero max fee) to the
    Starknet address, burn recorded on the intent immediately, bounded
    attestation polling, Starknet `receive_message` claim, then shield
    into the STRK20 pool via the Wallet API deposit action. If shielding
    fails after the mint, funds stay public in the user's wallet to
    shield manually in Ready.
  - Outbound: recovery intent, shielded USDC + 2 STRK pool-fee preflight,
    unshield to the user's Starknet address (skipped when public USDC
    already covers the amount, so a resume never unshields twice),
    approve + Starknet `deposit_for_burn` multicall, burn recorded,
    attestation polling, EVM `receiveMessage` claim.
  - Resume: paste an intent ID; a recorded burn is never re-paid, polling
    continues to the claim, a completed intent reports its claim tx.
  - Mainnet chain IDs are refused in the popup before any wallet prompt.
- The upstream anonymizer engine (`moveIntoPool` / `cashOut` with a
  signature-derived pool identity) is **not bundled yet**. Verified
  blockers at the pinned commit: the package and its privacy SDK resolve
  from GitHub Packages and need auth; bridge-core hardcodes same-origin
  `/rpc`, `/prover`, `/indexer` with no public Sepolia prover/indexer
  upstreams in the repo; deploy/proven legs need an AVNU paymaster key
  with the Sepolia pool whitelisted; `OZ_ACCOUNT_CLASS_HASH_TESTNET` has
  no baked default; it peers `starknet@10.0.0-beta.6` exactly plus `viem`.
  Hand-rolling the anonymizer legs is unsafe (wrong commitment or a
  direct anonymizer transfer strands funds; both anonymizers are
  pool-caller-only), so the popup legs are publicly linked until those
  inputs exist. The derived bridge identity would also be separate from
  the user's Ready shielded balance.

## Recovery

Every transfer starts as an idempotent Ownerz intent (migration 0029,
bounded per account). After signing the burn, record its tx hash on the
intent; polling the intent checks Circle Iris sandbox
(`GET /v2/messages/{sourceDomain}?transactionHash=...`) and moves it to
`attestation_ready` when complete. A stalled attestation resumes from the
recorded burn: verify, never re-pay. The attested CCTP message stays
replayable until claimed once; completing the intent records the claim tx
and blocks replay bookkeeping. A different burn can never replace the
recorded one.

## Honest limits

- Ownerz never asks for or stores a wallet private key, seed, or STRK20
  viewing key.
- The popup legs are publicly linked: EVM address, Starknet address,
  amount, and timing are public. Only the STRK20 pool note is private;
  this is not absolute anonymity and not the anonymizer unlinkability.
- STRK20 wallet signatures and viewing keys remain classical, not PQC.
- Upstream bridge-core is early (0.1.x, GitHub Packages, privacy SDK RC);
  the pinned version above is the reviewed surface. A real end-to-end
  transfer still needs the user's own testnet wallets and funds (Base
  Sepolia USDC + gas, Starknet Sepolia shielded balance for the reverse).
