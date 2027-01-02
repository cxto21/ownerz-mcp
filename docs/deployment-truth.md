# Current deployment

This file records the current contract deployment.
Other documents link to this file for deployment status.
Update this file in the same change as a deploy.

The last on-chain read date is 2027-01-02.
Live class hashes came from `sncast get class-hash-at`.
Live state came from `sncast call` at block tag `latest`.
No transaction was signed or sent for that read.

## Mainnet contracts in use

Mainnet is live and open under low caps.
The caps are USD 10, USD 20, and USD 200.

| Contract | Address | Live class hash | Status |
| --- | --- | --- | --- |
| Checkout escrow v2 | `0x019c5c838136fb50862b0770e21fa20dd0548e203249f1cc9722bb9ad2b9e6a6` | `0x05716719b37589b71d74b4d74d7031f5519bd20b40546688d47e805620e2142a` | In use |
| Helper v3 | `0x03bc7606c9008de5bfe1abcc5a03242de3176fb3556ab8c373e87bbe53ecf056` | `0x02fa89bac2185a24862be314d8ab81d9ab16bf65381399479a8d937dbb7645b8` | In use. Set in the escrow |
| Token gate STRK | `0x06816838a822a895ef1410d027b57bff3530dfeeb17cac0571ba89ad0d3c7f82` | `0x0061f07d7d81a347ec96a802a4b43f206644948aa07a8f8ffa90a804b3a9e796` | In use |
| Token gate USDC | `0x05e13d3a763752077eec13bd1baf924dd982f8670530a40c47f78cbab1636c41` | `0x0061f07d7d81a347ec96a802a4b43f206644948aa07a8f8ffa90a804b3a9e796` | In use |
| Soulbound badge v1 | `0x05e6adec9e4b41f05dca1adddd9ee5c0f0121488fdd9f9e622b0ecf80ccc767c` | `0x02a28669a0a5ce9a68ea5d03d063eb3f6a9a59deb0794781751ec85c1fb5f863` | In use. Supply 0 |
| Tool registry | `0x074fea5914e720b1c58d1fdfdd3fea13b50e55cf7f7ac35453002a0346ec582d` | `0x025416adcb810b7245ae08b0c77bfb10b2f38110250d730ac363387f1d2e7f74` | In use. 33 tools |

Checkout `helper()` returned the helper v3 address.
The helper idle balance was 0 USDC and 0 STRK.
The checkout owner is `0x05899825bd110a0a1ca7b64410b04d83209202fda54a406fbad0d9e115f1930a`.
The checkout operator is `0x00590615fdf3bdcb9ae318a70eb7833e0f98cb5bd73f075f012fe0ed797aba8d`.
The helper owner equals the checkout operator.

## Sepolia contracts in use

| Contract | Address | Live class hash | Status |
| --- | --- | --- | --- |
| Checkout escrow v1 | `0x07a61d5eedf531733ec4dee406c2b33b2f27b131d39efc60baee02878b3dff2d` | `0x02d3da5aa82ad420811db7ff947135baad6f85bd7a0f47a5b4cd25553e667ad5` | In use |
| Helper | `0x0781764c5cde6bf04c0f680fa37aeffb041ed82a3a3ab03169072026cacf3607` | `0x06dc88d0eb512d75d44df7615ef84064cbd4870c899f3810bc86264b3979b14d` | In use. Set in the escrow |
| Token gate STRK | `0x02e2a80b66834559bc958db2a572d53feaf7bcfcea1cce66fed3a9da5b90858a` | `0x0061f07d7d81a347ec96a802a4b43f206644948aa07a8f8ffa90a804b3a9e796` | In use |
| Token gate USDC | `0x07740e208c324ec6cc098c97b1ce3f4e8bbdbbc20c70b541726ba45fbdbc711d` | `0x0061f07d7d81a347ec96a802a4b43f206644948aa07a8f8ffa90a804b3a9e796` | In use |
| Soulbound badge v1 | `0x0016ce002fe67fdc83f20409eb3524150f7264af8577c34d1db63c6ed7fa59b7` | `0x028deb7495134008570ba000a4da999620f892669d3a071700535ccde67dc01e` | In use. Supply 1 |
| Tool registry | `0x075fb0f97793abcf96c5648286746ed0ac8bbe6fa6ec30e83ea288387b208683` | `0x025416adcb810b7245ae08b0c77bfb10b2f38110250d730ac363387f1d2e7f74` | In use. 33 tools |

Checkout `helper()` returned the configured helper address.
The helper idle balance was 0 USDC and 0 STRK.
The checkout owner equals the checkout operator.
The owner is `0x0727b250db4d293befed1d6b495e562faa13a90f4f4311d017ebdaae15998148`.

## Sepolia-only contracts in repository configuration

Marketplace escrow is `0x0497e1ae2b99956164bb6b3800ba71fcb860b77c0352fd20a0425d7c123d8514`.
The marketplace helper is `0x0542a080be75cf4b494c9e2f067abb2c6d7fb053e2adfaed4ea65411bbd2f5f1`.
`MARKETPLACE_ORDERS_ENABLED` is absent from `wrangler.jsonc`.
Trade escrow is `0x0020ff7b8f0d4522e6680943b2b7dfadfd6396dd34b0a0cb6d75f489ac79946e`.
The trade helper is `0x030a7d5d022eba1261265d159b49b94d6b35ede2f2bb67a08ce9305f41a63525`.
Marketplace and trade open on mainnet only by a separate decision.
Dashboard values are set outside the repository.

## Staged rollout state

Helper v4 adds an accounted idle balance.
Badge v2 adds signed issuer terms.
Helper v4 and badge v2 are in staged rollout.
They open per network after deploy and configuration.

New private intents on mainnet are paused during the upgrade.
`OWNERZ_MAINNET_PRIVATE_TOPUP_ENABLED` is `false` by default.
Public top-up on mainnet stays open.
Private top-up on Sepolia stays open.
Paid mainnet intents still verify and settle.

Badge creation on mainnet is paused during the upgrade.
It opens when the badge v2 address is configured for mainnet.
Badge creation on Sepolia stays open.
Existing badges keep claim and verify paths on both networks.

Caps and kill switches stay as policy gates.

## Activation steps

### Helper v4, per network

1. Deploy helper v4 on the network.
2. Set helper v4 in the escrow with `set_helper`.
3. Put the v4 address in the current helper variable.
4. Put the prior helper address in the previous helper variable.
5. Read `helper()` on chain and record the new state here.
6. On mainnet, set `OWNERZ_MAINNET_PRIVATE_TOPUP_ENABLED` to `true`.
7. Clear the previous helper variable after old intents settle or expire.

Use `MAINNET_STRK20_HELPER_ADDRESS` on mainnet.
Use `STRK20_HELPER_ADDRESS` on Sepolia.
Use the matching `_PREVIOUS_` variable for the prior helper.

### Badge v2, per network

1. Apply migration `0064_soulbound_badge_v2.sql`.
2. Deploy badge v2 on the network.
3. Set the badge v2 address variable for that network.
4. Create one badge with signed issuer terms.
5. Claim that badge once and record the new state here.

Use `MAINNET_SOULBOUND_BADGE_V2_CONTRACT_ADDRESS` on mainnet.
Use `SOULBOUND_BADGE_V2_CONTRACT_ADDRESS` on Sepolia.
