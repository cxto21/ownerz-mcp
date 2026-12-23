# Sepolia deployment evidence — marketplace + trade contracts

Status: **NOT DEPLOYED (blocked on testnet gas)** as of 2026-12-23.
No contract in this package has been declared or deployed on Sepolia
or mainnet. No mainnet transaction was sent and no real funds spent.
This file records the exact blocker and the ready-to-run deployment
so the next step is a faucet refill plus one script run.

## What is ready

- Four contracts implemented per
  `research-internal/ownerz-marketplace-trade-contracts-plan.md`:
  `OwnerzMarketplaceEscrow` (policy split 97.9/2.1 file, 80/20 and
  85/15 tools, dispute freeze/resolve, 14-day arbiter-SLA default
  refund, secret confirm/dispute for private orders),
  `OwnerzMarketplaceHelper` (STRK20, commitment binds secret, seller,
  token, amount, policy_id), `OwnerzTradeEscrow` (conditional atomic
  settle or refund, no operator/arbiter/admin withdraw),
  `OwnerzTradeHelper` (STRK20 private portion lock).
- `snforge test`: **122 passed, 0 failed** (pinned scarb 2.22.0,
  snforge 0.65.0), including poseidon known-answer vectors
  cross-checked against starknet.js, max trade shape (5v5 signers,
  20 portions; snforge gas report: `create_trade` 18,487,269 l2 gas,
  `settle` 17,154,960 l2 gas, `lock_portion` 3,561,660,
  `confirm` 1,365,460), and blacklist / fee-on-transfer / reentrant
  token atomicity.
- `deploy-sepolia.sh`: Sepolia-hardcoded, pinned-toolchain check,
  typed `DEPLOY` confirmation, declares + deploys all four, wires
  helpers, token allowlists/caps, and policies 1/2/3 (USDC) +
  11/12/13 (STRK). Non-idempotent by design.

## Blocker: deployer balance below declare cost

Existing lab deployer `ownerz-sepolia-deployer`
(`0x0727b250db4d293befed1d6b495e562faa13a90f4f4311d017ebdaae15998148`),
checked 2026-12-23 via `sncast call` on Sepolia:

- STRK balance: 13.544781837201672896
- USDC balance: 10.000000
- ETH balance: 0

`sncast declare --dry-run` fee estimates (release artifacts):

| Contract | Release class JSON | Declare estimate |
| --- | --- | --- |
| `OwnerzMarketplaceEscrow` | 381,318 B | ~16.3308 STRK |
| `OwnerzMarketplaceHelper` | 164,811 B | ~6.7242 STRK |
| `OwnerzTradeEscrow` | 414,806 B | ~17.0893 STRK |
| `OwnerzTradeHelper` | 128,065 B | ~5.6296 STRK |
| **Declares total** | | **~45.7739 STRK** |

Deploys, wiring invokes, and verification transactions add roughly
2-3 STRK. Total need is about 49 STRK against a 13.54 STRK balance:
**shortfall about 36 test STRK**. These estimates are real resource
fees, not buffers (calibration: the Sepolia tool-registry declare
`0x05ed391409f72dad636eb4dad8cd82f9323e92d4ae2b514bacad90b70d9e3c6a`
actually charged 11.22 STRK for a 222K class).

A partial deployment was deliberately not done: declaring only the
two helpers would spend about 12.35 of the 13.54 STRK and leave
orphan classes with no escrows.

Note for the mainnet estimate in the plan (section 7): the built
escrow classes (381K/415K) are larger than the plan's 190-320K
assumption, and current declare pricing is about 0.042 STRK per KB
of class JSON. The plan's staged caps (22 STRK marketplace pair,
26 STRK trade pair) are likely insufficient at current gas prices;
refresh with a mainnet dry-run before requesting staged approvals.

## Unblock step (human/browser)

Refill the deployer from the Starknet Foundation Sepolia faucet
(https://faucet.starknet.io/, 100 STRK/day tier is enough) to:

```text
0x0727b250db4d293befed1d6b495e562faa13a90f4f4311d017ebdaae15998148
```

The faucet requires browser interaction (captcha / optional GitHub
auth), which the implementing agent could not perform. Then run:

```sh
cd contracts/ownerz-marketplace-trade
./deploy-sepolia.sh   # type DEPLOY; Sepolia only
```

Lab wiring the script applies: owner = arbiter = fee_recipient =
deployer (recorded shortcut; split keys before mainnet), marketplace
helper window 1,209,600s, USDC+STRK allowlisted, policies
1/2/3 USDC and 11/12/13 STRK capped at 100,000 tokens per order,
trade per-portion caps 100,000 STRK / 100,000 USDC, pool
`0x0254a6b2997ef52e9f830ce1f543f6b29768295e8d17e2267d672c552cfe0d91`.

## Verification still owed after deployment

1. Reads: owner/arbiter/helper/fee_recipient/paused on both escrows;
   pool/escrow/window on both helpers; policies 1/2/3/11/12/13;
   trade token caps.
2. Marketplace public flow with test USDC: pay -> confirm ->
   authorize -> execute_split; second order pay -> dispute ->
   resolve 5000 bps; exact balances recorded here with tx hashes.
3. Trade public flow (needs a second Sepolia signer account):
   create -> lock -> confirm -> settle by a third party; partial-lock
   expiry refund.
4. Private paths with a real wallet (Ready): six-felt
   `privacy_invoke` acceptance for both helpers, replay failure,
   direct invoke failure (`only pool`). Not proven yet.
5. Record class hashes, addresses, tx hashes, and actual STRK costs
   in this file and in `docs/evidence-and-truth-sheet.md` in the same
   change as the deployment (truth-sheet update was out of scope for
   the contracts-only task that produced this package).

## Deployed 2026-12-23 (Sepolia only)

Deployer refilled to 113.544781837201672896 STRK; after declares,
deploys, wiring and the public marketplace flow below the balance
was 67.148887858534630176 STRK (about 46.40 test STRK spent).
No mainnet transaction was sent.

| Contract | Class hash | Address |
| --- | --- | --- |
| OwnerzMarketplaceEscrow | `0x0768727d1b9bfbc0c4b388fdbf236f7bdc58d8c8333f572c41c3b2e365dd534b` | `0x0497e1ae2b99956164bb6b3800ba71fcb860b77c0352fd20a0425d7c123d8514` |
| OwnerzMarketplaceHelper | `0x04fa50e8b4d4bdf5a68424500086ff651e61c77733a1158a303ebcb24ffa21ae` | `0x0542a080be75cf4b494c9e2f067abb2c6d7fb053e2adfaed4ea65411bbd2f5f1` |
| OwnerzTradeEscrow | `0x0125b810694df0ce7b6f23740bbd02cc826ba97d4ec37054c3093800cf2b6210` | `0x0020ff7b8f0d4522e6680943b2b7dfadfd6396dd34b0a0cb6d75f489ac79946e` |
| OwnerzTradeHelper | `0x06cda2c344aa07dcfdcbdaac3ceb24f48cbdc4b107e98e2494b4b4f1fe663884` | `0x030a7d5d022eba1261265d159b49b94d6b35ede2f2bb67a08ce9305f41a63525` |

Verified on-chain reads: owner/arbiter/fee_recipient = deployer
(lab shortcut), helpers wired, pool bound, not paused, policy 1 =
210 bps / 172800s / active, USDC allowed, trade USDC cap set.

Public marketplace flow verified with 1 test USDC, order
`0x123456789abcdef`: pay tx
`0x02eba5acd1fa1ad55bc57a5e65e0df6b38b01ab6a7b2591ed742b108dea36fe5`,
confirm `0x058bfd1528d091b24c10aeb04ad2337258744edef02a2fbb6198b8f214a43e1a`,
authorize `0x004fb673b8ea498d85f75e093bf755e939dbef59862a6cc410ca76f4e3669b9b`,
execute_split `0x049b4c4dc7401b3c4fced7fd79adf805fa48b2bf79de185e1b9f15b07db38b88`;
order status RELEASED, seller received exactly 979000 atomic USDC
(97.9%). Private STRK20 paths and trade public settle with a second
signer remain pending real-wallet verification. Unaudited.

## Second lab wallet + trade settle, 2026-12-23 (Sepolia only)

Second lab account `ownerz-sepolia-lab2`
(`0x2d8851417d20ccbe85f5ed7b620ca2430ba46dde1ec3fe26c760a35fa5a7c75`,
key only in the local accounts file, mode 600) created, funded from the
deployer with 5 test STRK + 2 test USDC (tx
`0x26b295b028356a30cf1d34eb86e6278a20187192d087722ec29139f1ed197ef`),
account deployed (tx
`0x52920c1c2e128969dcbf2d864749ac0a8e625f47e8c2d2a6ffc4a0a95ec2162`).

Trade public settle with two signers verified: trade
`0x50ea1fb65300a254430c5c29ce78a74beb047276a39f0e1d04bb61626abc1e3`,
0.1 USDC each side, recipients swapped. Create
`0x462a6655b7468239bef5ad719ad5f33c9d3be1fd7cc268a30335477f46dc5b`,
lock A `0x418c40a2bd85f7d480f08b57903fdfae4066d49e5a09d9fe26f6601e9e9b3c0`,
lock B `0x1d74ac3cd78f6463023ef85bf47919474164632aa628e0127f21c6efbdc98d3`,
confirm A `0xae340c1236dce353c6e93cafaa40bf0686326d7f8aaa13420eda3fcf4ff68e`,
confirm B `0x62c0e9b7a36541f1c9c950268c9a8760ad154ca3526f289b953e2cbea89c827`,
settle by lab2
`0x7c1e7016fc47c79d055ff39c07d318afba7cee18e493437de2736aec3aa6ff4`;
`get_trade` status = 2 (SETTLED), each side received exactly 100000
atomic USDC at settle.

Marketplace with lab2 as buyer verified: order `0x1a2a4a093e5abc`,
0.5 USDC, policy 1, seller = deployer. Pay
`0x6aed570fe5d8e4cc843f898e5d6a3f21649b0e6b7bbc3f68cf265ee871dd9e3`,
confirm `0x4e7505991ac918f2c6697e929e4cd3bce4bb99c3233f2b5d78fc048f2abea7c`,
authorize `0x7c81b642526e643a179b15a5aa715cf0e6d474b675c2efcf40146772a86938b`,
execute_split
`0x47549005ef50130932d746b37ea69f4e99680238e05d03b49e89838e6c58c97`;
status RELEASED (seller = fee recipient in lab wiring, so the deployer
received the full 500000 atomic: 489500 seller + 10500 fee).

Private STRK20 path: direct `privacy_invoke` calls to both helpers
from a non-pool caller are rejected on-chain (`only pool` guard).
Shielding itself cannot be run headlessly: deposits require
StarkWare-administered screening and the wallet-held viewing
key/proving in a real STRK20 wallet (Ready/Xverse), per
`docs/strk20-sepolia.md`. Lab2 therefore holds public test funds only;
no shielded balance was created and no private settle is claimed.
No mainnet transaction was sent.
