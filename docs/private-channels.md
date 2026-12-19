# Private channels

Dynamically generated group-chat links where only holders of the full
link can converse. Catalog tool `private_channels` in `/app`, HTTP
`/api/private-channels`, MCP `create_private_channel` /
`list_private_channels`, chat page `/channel/<id>#k=<secret>`.

## How the key works

- The creator's client generates a 32-byte secret locally. It travels
  only in the URL fragment (`#k=...`), which browsers never send to the
  server.
- Derived values: `access_token = SHA-256("ownerz-channel-access-v1:" + secret)`,
  `access_verifier = SHA-256(access_token)`. Only the verifier is sent
  at creation and stored.
- Message key: HKDF-SHA256(secret, salt = channel id,
  info = "ownerz-channel-aes256gcm-v1") -> AES-256-GCM in the browser.
- The Worker relays and stores ciphertext + IV only, enforces
  max members (2-50, idle seats free after 15 minutes), a 500-message
  cap, and expiry. Expired channels and their ciphertext are deleted
  by the daily cron and on access.
- Polling every 2.5 seconds (no Durable Objects on the free account
  yet); presence is member count, aliases travel inside the ciphertext.

## Honest crypto

Falcon is a post-quantum signature scheme; it cannot encrypt. Live
encryption is WebCrypto AES-256-GCM with HKDF. The envelope is
versioned so key establishment can migrate to hybrid ML-KEM + X25519
(PQC-ready), which is not live yet. Anyone with the full link can read
and post: the link is the key. The server still sees channel
existence, member count, message sizes, and timing.

## Pricing

By lifetime, charged exactly once with idempotency: 1 hour = 2
credits, 24 hours = 5, 7 days = 15. Worst-case storage is capped
(500 x ~8 KB ciphertext), so margin stays above 99% over D1 list cost.

## Meet (gated)

Voice/video via cloudflare/meet needs a Cloudflare Realtime SFU
application (app id + secret as Worker secret, optional TURN service)
and bills SFU/TURN egress after the shared monthly free allowance
(first 1,000 GB free, then USD 0.05/GB at list price, checked
2026-12-19; verify before budgeting). Meet's own E2EE mode uses MLS
(a Rust worker in that repo). Ownerz stays on the free/testnet account
on purpose, so meet is gated: the channel page says so, and no SFU
credentials are configured. Enabling it is a deliberate account/cost
decision by Ethan, priced per minute like ZOR sessions.
