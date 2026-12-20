# Contributing a tool to Ownerz

Status: **policy published, program gated.** Third-party tools are not
live yet. Revenue-split accounting is implemented and tested, but it
accrues nothing until `TOOL_CONTRIBUTIONS_ENABLED=true` and a tool has
an approved contributor record. Nothing here promises acceptance,
listing, or payout before that approval exists in writing.

Ownerz is source-available, not OSI open source. Contributing a tool
does not grant commercial rights to Ownerz itself; see `LICENSE`. A
contributed tool is offered to users through Ownerz under the terms
below, and the creator keeps ownership of their original tool code
subject to the license grant in the contributor agreement signed at
approval.

## How a tool gets in

1. **Propose first.** Open an issue with the submission manifest
   (`docs/tool-submission-template.json`) filled in: what the tool
   does, inputs/outputs, privacy level, plaintext access, retention,
   provider and its cost, price in credits, and license of every
   dependency and asset. No manifest, no review.
2. **Review.** Ownerz checks, in order:
   - Privacy honesty: declared `privacyLevel`, `contentAccess`, and
     `retention` match what the code actually does. Hosted plaintext
     is never described as end-to-end encrypted.
   - Safety: input bounds validated before credits are reserved,
     output bounded, no SSRF, no secret/PII echo, no logging of
     content, synthetic test fixtures only.
   - Tokenomics: worst-case provider cost per job is below the
     platform share of the price, with atomic daily caps. A tool that
     can cost more than it charges is rejected or repriced.
   - License: every dependency and asset has a verified commercial
     license; required attribution lands in `THIRD_PARTY_NOTICES.md`.
   - Quality: deterministic behavior or declared provider variance,
     tests for the happy path, failure refund, and idempotency.
   - Originality: no copied branding, no trademark confusion, tool
     id does not squat a generic capability Ownerz already ships.
3. **Sandbox before listing.** Third-party code never runs
   same-origin with Ownerz. Until a cross-origin sandbox origin
   exists, contributed tools ship only as reviewed modules merged
   into this repository, or as local tools that run on the user's
   device. Remote third-party endpoints are not proxied.
4. **Approval record.** Listing creates a `tool_contributors` row:
   creator account, payout wallet, revenue share in basis points,
   payout mode, status. Only `approved` rows accrue revenue.
   Ownerz may suspend a tool (status change) for safety, legal, or
   quality reasons; accrued earnings up to suspension remain payable
   unless they came from fraud or abuse.

## Revenue share

- **Default split: 80% creator / 20% Ownerz** (founding contributors may be approved at 85/15 for their first 12 months), stored per tool in
  basis points (`revenue_share_bps`, default `8000`) so an approved
  agreement can differ without a code change.
- The split applies to the **gross credits charged** for a delivered
  job. Refunded jobs earn nothing. Free tools earn nothing.
- Accrual is in **microcredits** (1 credit = 1,000,000 microcredits)
  so small jobs split exactly: a 10-credit job accrues 8.0 credits
  to the creator and 2.0 to the platform; a 5-credit job accrues
  4.0 / 1.0 with no per-job rounding loss.
- **Self-use earns nothing.** A creator running their own tool does
  not accrue revenue; wash usage cannot mint earnings.
- Provider costs are covered by the platform share, which is why
  review requires worst-case cost below that share. Tools with
  unusually expensive providers get a different split or price at
  approval time, in writing, before listing.
- **Only paid credits generate earnings.** Accrual is capped by the
  payer's lifetime paid top-ups minus gross already backed by them,
  so welcome/trial (promotional) credits can run contributed tools
  but never convert into creator payout. This closes the wash loop
  where free credits would otherwise mint withdrawable earnings.
- Splits are recorded exactly once per job (`tool_revenue_splits`,
  unique `job_id`) in the same settlement batch as the charge, and
  are visible to the creator via `GET /api/creator/earnings`.

## Payouts

The creator chooses one payout mode at approval:

1. **`credits`** — claim accrued earnings as Ownerz credits with
   `POST /api/creator/claim`. Whole credits convert to balance
   (ledger kind `tool_revenue`); the microcredit remainder stays
   accrued. No minimum for credit claims.
2. **`escrow`** — operator-executed release from the Ownerz Checkout
   escrow to the creator's Starknet wallet, in USDC or STRK at the
   reference rate (100 credits = 1 USDC). Minimum payout 2,500 credits
   (USD 25 reference) so fees and operations stay sane. This is a
   public on-chain transfer to the creator address.
3. **`private_link`** — the creator issues a private (STRK20) Ownerz
   payment link for the payout amount and Ownerz pays it, so the
   payer side is shielded on chain. Amount and timing of a shielded
   payment are still observable; this is payer privacy, not
   invisibility, and it is never marketed as anonymity.

Payouts are never automatic from the Worker: no operator key lives in
the Worker. Escrow and private-link payouts are executed by the
operator against accrued rows, then marked `paid`, after a holdback
window for refunds and fraud review. **There is no anonymous payout:**
identity, tax documentation, sanctions screening, and proof of wallet
ownership are required before the first payout of any size, and the
private-link mode shields the payer on chain only — it does not hide
the payout from Ownerz or from tax obligations. Credits have no cash
value outside the payout modes above. Enabling real payouts also
requires the legal review named in `AGENTS.md` (mainnet gate); until
then the program runs gated, in shadow accounting only.

## Creator obligations

- Keep the tool working: breaking changes, provider shutdowns, or
  silent behavior changes are grounds for suspension.
- Declare every provider that sees user content, and update the
  manifest before changing one.
- Never ask users for secrets: no wallet private keys, STRK20
  viewing keys, Proton passwords, or API keys of other services.
- Support your tool's users through the channel named in the
  manifest; Ownerz support covers billing and platform issues.
- Do not game rankings, reviews, or usage: self-use, Sybil wallets,
  and incentivized fake runs forfeit accrued earnings.

## What Ownerz provides

Discovery (catalog, MCP, `llms.txt`, ERC-8257-style manifests),
OAuth/API-key auth, quote-before-charge billing with exactly-once
settlement, signed receipts, daily caps, abuse controls, and the
payment rails (public and private STRK20 top-ups into credits).
That platform work is what the 20% share pays for.
