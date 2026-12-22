# Ownerz Season 1 points (v0.32.52)

Points for using Ownerz on Starknet Sepolia testnet. Points are a
loyalty and reputation record inside Ownerz. They are not a token, not
an investment, cannot be bought, sold, or transferred, and do not
promise any future token, airdrop, payment, conversion, or profit.
Ownerz may use points for tiers, discounts, and access, and may change
or end the program.

## Ledger

- Migration `0037_season1_points.sql`. One row per points event with a
  globally unique idempotency key; states `pending`, `matured`,
  `clawed_back`, `rejected`. The balance is the sum of matured rows,
  never a mutable counter.
- Caps are enforced inside the same `INSERT ... SELECT` that creates
  the event, over pending + matured points: **10,000/season total,
  social + community 1,500/season, 30/day, 120/week** (UTC day, ISO
  week). A claim that would exceed a cap awards nothing.
- The testnet ledger is separate from credits and from any future
  mainnet season. No conversion between them is promised or implied.

## Missions

Daily: discover a different free tool (2, max 3 tools/day, 30/season,
account at least 7 days old, derived from settled free jobs); tracked
share-link clicks (1 per 3 unique visitors, max 5/day; own clicks and
known bots excluded, visitors deduped by a daily-salted hash, no raw IP
stored); verified share post (10, 1/day); Telegram check-in (2, gated).
Weekly: verified post about a tool used in the last 7 days (25, 1/week);
referral who settles a tool run (10, max 5/week); referral who consumes
paid credits (30, pending, matures after 14 days, max 20/season).
Once: private @username registered (10); Telegram join + stay 7 days
(25, pending until the membership re-check, gated).

Social proof is verifiable or it pays nothing: the public post (X,
Telegram, Discord, Instagram) must contain the account's Season 1 code
or tracked `/s/` link and Ownerz must fetch it and see the code.
Unfetchable posts stay `pending_verification` at zero points. One post
URL can be claimed once, ever, by anyone. Verified-post missions need
an account at least 7 days old or one settled paid run. Original posts
only, with Season 1 disclosed; spam, copied text, and bought
engagement earn nothing. WhatsApp shares earn through tracked-link
clicks only (no share proof exists there).

Referrals pay for real use, not registration: self-referral is blocked,
one referrer per account ever, claim window 30 days from account
creation, weekly/season/total caps leave excess referrals `pending`
for a later window instead of paying past a cap.

## Telegram (gated)

The webhook (`POST /api/telegram/webhook`) returns an explicit
`503 {"status":"gated", ...}` and awards nothing until all of these are
configured in Cloudflare by the owner: `TELEGRAM_BOT_TOKEN` (Worker
secret), `TELEGRAM_WEBHOOK_SECRET` (Worker secret),
`TELEGRAM_GROUP_CHAT_ID` (var), and optionally
`TELEGRAM_BOT_USERNAME` (var) for deep links. The token never lives in
code, the repo, or chat.

Activation runbook (owner): create the group and the bot with
@BotFather, make the bot a group admin with minimal permissions
(privacy mode on), and load the three values in Cloudflare (Worker
`ownerz-mcp`, account naiam.founders@gmail.com):
`TELEGRAM_BOT_TOKEN` as a secret, `TELEGRAM_WEBHOOK_SECRET` as a
secret (invent a long random value; it is also the subject-encryption
key material, so rotating it later requires re-linking), and
`TELEGRAM_GROUP_CHAT_ID` as a plain variable (not a secret; the group
id can be shared with the operator to load). Never paste either secret
in chat or anywhere else. Then register the webhook with one call that
needs no values from anyone:

```sh
curl -X POST https://ownerz.naiamstudio.com/api/telegram/setup-webhook
curl https://ownerz.naiamstudio.com/api/telegram/setup-status
```

`POST /api/telegram/setup-webhook` reads no caller input: the webhook
URL is hardcoded, the bot token and webhook secret come only from
Worker env, `allowed_updates` is fixed to `["message", "chat_member"]`,
and the response contains only status fields, never secret values.
Calling it again is idempotent (rate-limited per IP). While any value
is missing it returns `503` naming exactly which names are absent.
`GET /api/telegram/setup-status` is the secret-free getWebhookInfo
equivalent: gate status plus webhook URL match, pending count, and
allowed updates.

When configured: constant-time webhook-secret check, `update_id`
dedupe, allowlisted commands (`/start link_<code>`, `/checkin`,
`/points`, `/missions`, `/help`), two-sided linking (one-time hashed
code, 10 minutes, web confirmation required, 1 Telegram per account),
and membership truth via `getChatMember` at claim and at maturity —
events alone never award. The Telegram user id is stored as a SHA-512
hash plus an AES-256-GCM ciphertext (HKDF-SHA-512 key from the webhook
secret; rotating that secret requires re-linking). The bot does not
read group messages (privacy mode) and never shows wallet or credits.

## Surfaces

- Dedicated launch-program subroute `/season-1` (alias `/season`;
  legacy `/app?tool=season_1` and `/ownerz-season-1` redirect there).
  Season 1 is not a catalog/pricing/registry tool.
- `GET /api/season/status`, `GET /api/season/history` (bounded,
  paginated, max 50), `POST /api/season/social-proof`,
  `POST /api/season/referrals/claim`, `GET /api/season/telegram/status`,
  `POST /api/season/telegram/link-code`,
  `POST /api/season/telegram/confirm`, `POST /api/telegram/webhook`,
  `POST /api/telegram/setup-webhook`, `GET /api/telegram/setup-status`,
  `GET /s/<code>` (tracked share link, redirects to `/season-1`).

## Known limits

- X/Instagram posts that block server fetches stay
  `pending_verification`; there is no paid X API verification or manual
  review queue in this slice.
- Points are private to the account (not anonymous against Ownerz,
  like credit consumption); there is no leaderboard in this slice.
- Telegram join maturity is decided on status reads and webhook
  activity, not by a cron; a due join settles the next time the account
  opens Season 1.
