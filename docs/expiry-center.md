# Expiry Center

Expiry Center answers one question for the signed-in account on the
selected network: **what expires next, and can it be extended?**

- Human route: `/expiring` (alias `/renewals`), sidebar entry with an
  in-app count badge for expired, grace, or expiring within 7 days.
- Catalog tool: `expiry_center` (free list/quote).
- MCP: `list_expiring_items`, `quote_extend_item`, `extend_item`.
- HTTP: `GET /api/expiring`, `GET /api/expiring/count`,
  `POST /api/expiring/quote`, `POST /api/expiring/extend`,
  `POST /api/expiring/bulk-quote`, `POST /api/expiring/bulk-extend`.

Default order is soonest first. Filters: window
(`24h`/`7d`/`30d`/`all`/`expired`), type, extendable only, status,
search, sort (`soonest`/`latest`/`size`/`quote`), bounded pagination.
The page shows exact expiry in local time, a relative countdown,
size, consequence of expiry, and quote options. Lists are metadata
only: no content, ciphertext, secrets, key hashes, claim tokens,
notes, or instructions. Another account's items and the other
network's items never appear.

No email or Telegram reminders are sent. The in-app badge, banner,
and this page are the alert surface until an opt-in channel exists.

## Covered types

Marketplace/paid unlock listings and dispute windows, private
channels, channel recovery envelopes and files, Secret Vault items
and grants, hosted memory, Project Memory storage lots, payment
links, sign links, media edit links, trial credit lots, API keys,
OAuth agent grants, Blind Relay jobs and mailbox messages, trade
rooms, marketplace orders (intent, dispute, download windows),
soulbound badge claim windows, ZOR sessions, the Season 1 share
link, external tool quote/access, stored job results, and stored
everyday objects (short links, bio pages, polls, forms, booking
pages).

Usernames and Season points have no expiry, so they are not listed.
Short-lived challenges, OAuth access tokens/codes, web sessions, and
payment intents are excluded as ephemeral.

## Extendable in place

Each extension reuses the object's own quote/extend path and price;
Expiry Center does not duplicate pricing logic.

| Type | Increments | Price |
|---|---|---|
| Marketplace listing | +1/+7/+30 days | started MiB x days, +2/day if listed; 90-day horizon; `listed_at` and reputation preserved |
| Private channel | +1/+7 days | channel lifetime + recovery-envelope storage + channel-file storage, size x added days; 30-day horizon from creation |
| Secret Vault item | +30/+90/+365 days | 2 credits per started 4,096 envelope characters per started 30 days; no base fee again |
| Hosted memory | +30/+90/+365 days | 3 credits base + 1 per started 10 KB per started 30 days; extendable during the 7-day grace period |
| Payment link | +1/+7/+30 days | free; active links only; at most 30 days from creation |
| Project Memory lot | +365 days | required blocks x 13 credits; content is never auto-deleted, renewal only prepays storage coverage |
| Everyday object | +1/+7/+30/+90 days | 2 credits + 1 per started 16 KiB of config per added day |

Exact credits are quoted before any charge. Extensions are
owner-only, idempotent, horizon-capped, and refunded on a
concurrent-change race. If a concurrent change would make an
underlying extend charge more than the confirmed quote, the
difference is refunded: nobody pays above the quote.

Bulk extend is quote-first, one explicit confirmation, then
sequential per item (max 20), each requoted before its charge, with
partial results reported item by item. There is no silent partial
charge.

Agents: a paid `extend_item` needs `tools:run` or `topup:create`
scope plus spend-cap room. Without it, the call returns
`human_approval_required` with a human renewal URL
(`/expiring?item=<type>:<id>&days=<days>`, no secret) and charges
nothing. Trial credits cannot pay for storage objects.

## Action-required and informational

Security windows and hashed/signed terms are never silently
extended: Secret Vault grants, sign links, media edit links, API
keys, OAuth grants, trade rooms, marketplace order/dispute/download
windows, badge claim windows, ZOR sessions (extend from the ZOR tool
with its session token), Season share link, and external tool
quote/access show the action to take instead (recreate, re-authorize,
rotate, dispute, download, claim).

Informational deadlines follow another object or cannot be bought:
channel recovery envelopes and files (extend the channel), trial
credit lots, Blind Relay jobs/messages, and stored job results.

## Trial and purchased credits

Purchased credits do not expire. Mainnet trial credits expire
**30 days after the grant**, are shown as informational, and cannot
be extended. Existing unexpired mainnet trial lots and trial keys
were extended to claim + 30 days by migration
`0058_mainnet_trial_30_days.sql`; expired lots were not revived, and
no lot was shortened.

## Limitations

- Adapters read at most 500 rows per type (200 for short-lived
  types), soonest first, so the page stays bounded.
- Project Memory coverage is aggregated from ledger lots; buying a
  renewal prepays the full required blocks for 365 days from the
  later of now and the earliest lot expiry.
- Blind Relay mailbox messages and the Season share link predate
  network binding and are shown on Sepolia only; Blind Relay jobs
  and ZOR sessions prove their network through their billing ledger
  row; hosted memory proves it through its envelope wrapper.
