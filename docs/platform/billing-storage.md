# Billing and storage

How mini-apps and tools charge, and what storage costs. The full
price table and margins live in `../pricing.md`; this document is
the contract a developer builds against.

## Credits

100 credits = 1 USDC = USD 1 reference; 1 credit = USD 0.01.
Credits are usable only inside Ownerz tools: they are not cash,
fiat, a token, or an external market asset, and are not redeemable,
transferable, or convertible outside Ownerz. Purchased credits do
not expire. Welcome/trial credits are capped and time-boxed (mainnet
trial: 25 credits expiring 30 days after grant, non-metered runs
only).

Every paid run follows the same discipline:

1. **Quote.** Price is computed from validated input bounds before
   anything is reserved. Oversize input is rejected with
   `input_too_large` (413): no reservation, no charge, no provider
   call.
2. **Reserve.** Credits are held atomically, with per-account and
   global daily caps consumed in the same step. Idempotency keys are
   scoped to the account and reject changed input.
3. **Settle or refund exactly once.** Success settles and returns a
   signed receipt (Ed25519 + ML-DSA-44 where the runtime supports
   it) containing hashes only, never content. Failure refunds.

Variable cost means variable price: tools price by bytes, characters,
megapixels, or minutes where cost scales, so no job can cost more
than it charges. Free tools are bounded, not unlimited: smaller
inputs plus daily caps. Local tools cost Ownerz nothing and are
free.

OAuth grants carry a spending cap set by the human on the consent
screen (100–10,000 credits); the cap always applies to credit spend,
whoever the client is.

## Platform billing (Sepolia testnet demo)

Third-party products registered at `/platform` choose who pays:
**developer-pays**, **user-pays** (the connected user), or a
**hybrid** split by developer share. Every platform charge is
quoted first and bounded by the product per-charge cap, the product
daily cap, the key spending cap, and the Connect session cap the
user approved; the tightest cap wins and an over-cap charge is
rejected with no debit. Operations are listed newest-first in the
console (bounded list) with developer/user split and status, and
refunds run server-side with a secret key.

Platform is gated by `PLATFORM_ENABLED` and bound to Starknet
Sepolia: it spends testnet credits only and **never debits a
mainnet balance in this phase**. A mainnet wallet session is
explicitly blocked in the console. The network pill changes the
network *view* only; the signed session network changes only on a
fresh wallet signature.

## Payment links and paid unlocks

A payment link pays the creator's address via escrow. It never
credits Ownerz credits, and the checkout page shows the exact token
amount and network before the wallet signs. Commission honesty: the
legacy checkout on both networks (including mainnet) pays the seller
100% via escrow with no Ownerz commission; a 2.1% split applies only
to Sepolia CheckoutV3 marketplace orders. Mini-app revenue share is
not set; do not quote one until it is published here.

Escrow nuance, stated plainly: escrow retains funds until release or
refund with the beneficiary bound on-chain, so the flow is
non-custodial in the sense that Ownerz cannot redirect payout, and
custodial in the sense that release is operator-executed today, not
automatic. Copy must not claim more than that.

## Storage is priced by size × time

Storage time is the product. Paid storage quotes from size and
retention before charge, warns before expiry, and deletes ciphertext
after the grace period. Current shapes (see `../pricing.md` for the
authoritative numbers):

| Surface | Price shape | Retention |
|---|---|---|
| Hosted memory | 3 base + 1 per started 10 KB per started 30 days, from 4 credits | 7/30/90/365 days, 7-day grace |
| Secret Vault | 6 record + 2 per started 4,096 ciphertext chars per started 30 days, from 8 credits | 30/90/365 days |
| Project memory | Free to 256 KB per account/network, then 365-day lots by size | Renewed on first write after expiry |
| Private channel | By lifetime: 1 hour 2, 24 hours 5, 7 days 15 credits | Deleted with the channel at expiry |
| Channel files | 2 base + 1 per started MiB per started day remaining | Deleted with the channel |
| Marketplace listing | 2 base + 1 per started MiB per day, plus listed premium | Includes the post-payment download window |
| Platform storage object | 3 base + 1 per started 10 KiB per started 30 days (size × time), quoted at `POST /api/platform/storage/quote` | 7/30/90/365 days chosen at write, inside the product storage quota |

Account caps bound total storage per account and network (for
example hosted memory: 5 MB / 500 memories), and hosted objects are
bound to the network that paid for them. Expiry warnings appear in
the account notifications and in list responses; extending is one
action inside the grace period.

Privacy per storage surface differs and is declared per layer:
Secret Vault and private channels are ciphertext-only; hosted memory
and platform storage are envelope-encrypted at rest but the Worker
sees plaintext in memory on write and read, so neither is
end-to-end encrypted. Platform namespaces confine a Connect session
to its own per-user namespace; publishable keys have no storage
access. Paid file unlocks escrow the wrapped key with Ownerz
(declared, not end-to-end encrypted against Ownerz); payment
requests are public on-chain and pay the creator wallet via escrow,
never Ownerz credits; entitlements are metadata checked against an
opaque per-product subject. See
[security-layers.md](security-layers.md).

## x402: gated, not live

x402 turns HTTP `402 Payment Required` into a machine payment
negotiation and fits accountless, stateless tool calls. Ownerz has a
gated x402 v2 adapter (`buildX402Challenge` / `verifyX402Payload`)
behind hard gates: it is disabled by default, Base mainnet
additionally requires explicit approval, and verification never
settles. There is no facilitator, no approved fixed price, and no
settlement today, so **no mini-app or tool may claim x402 payment
support**. Credits remain the canonical ledger; when x402 opens, it
will be a second rail for unauthenticated stateless calls only,
never a double charge alongside credits. An x402 payment is also a
public EVM transfer with classical ECDSA signatures: it is not
private and not post-quantum, and copy must never imply otherwise.
Gates and rationale: `../agent-standards.md`.
