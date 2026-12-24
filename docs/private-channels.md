# Private channels

Dynamically generated group-chat links where only holders of the full
link can converse. Workspace subroute `/chats` (sidebar entry; lists the
channels this account created; fragment secrets are never stored
server-side. When the web app creates a channel or this browser opens a
full `#k=` link, the full link is saved only in that browser's
localStorage, scoped to the signed-in account and channel
(`ownerz_channel_links_v1`, at most 100 per account), so `/chats` Open
works. It can be removed per channel, cleared for the account, or
removed from channel Parameters; anyone using that browser profile
could read localStorage, and reopening the full link saves it again.
Cards without a saved link say so and accept the original full link
once (Save & open) instead of pretending the bare address can open.
The old `/app?tool=private_channels` deep link redirects there,
and creation keeps the quote-gated catalog form via `?create=1`), HTTP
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

## Encrypted files in chat

Members signed in to Ownerz can send files up to 5 MB. The browser
encrypts the file in 256 KiB AES-256-GCM chunks with the channel key and
encrypts filename/type metadata the same way, then uploads ciphertext
only (`POST /api/channels/<id>/files`, quote first at `.../files/quote`).
Recipients download ciphertext (`.../files/<file_id>/download`) and
decrypt in the browser, then save through a visible **Save file** link
(share sheet on mobile/in-app browsers, where programmatic blob
downloads can be dropped silently). Price covers storage for the channel's remaining
lifetime: 2 credits base + 1 per started MiB per started day remaining,
charged exactly once with idempotency. Caps: 50 files and 25 MiB per
channel; files are deleted with the channel at expiry. The server sees
file sizes, chunk counts, and timing, never names or content.

## Payments in chat

A signed-in member with a verified wallet can request payment inside the
channel (`POST /api/channels/<id>/payment-links`): amount, currency, and
mode public / private STRK20 / both. This creates a normal Ownerz payment
link (payout to the creator address via escrow, never credits) and the
client shares it as an encrypted message card with a Pay button opening
`/pay/<id>`. Card status (active / paid / expired) refreshes from
`POST /api/channels/<id>/payments`. Sepolia testnet only; escrow release
is operator-executed, not automatic.

## Immutable feature config

The creator enables encrypted files (`allow_files`) and in-chat payments
(`allow_payments`) at channel creation. Both default **off**. There is no
update path: the flags are bound into `config_hash` (SHA-256 over channel
id, flags, member cap, expiry, and access verifier), re-verified on every
channel access, and enforced server-side on file quote/upload/download
and payment-link creation/status. The chat UI disables the file and
payment controls when the creator left them off. To change the config,
create a new channel. Channels created before this toggle keep both
features enabled.

## Threads, ephemeral messages, paid-by (v0.24.0)

Minimal organization, no new surfaces:

- **Reply threads**: every message has a Reply button; replies carry
  `parent_message_id` (routing metadata only, content stays
  ciphertext) and render indented. "Thread (n)" filters the view to
  the parent plus its replies; the messages API also accepts
  `thread_parent_id` and returns `reply_count` per message.
- **Ephemeral messages**: the creator may set `message_ttl_seconds`
  at creation (0 off, 300 = 5 minutes, 3600 = 1 hour). Like
  files/payments it is immutable afterwards and bound into the
  channel config hash (v2; legacy ttl-0 channels keep their v1 hash).
  Expired ciphertext rows are auto-deleted on poll, by the daily
  cron, and with the channel at expiry.
- **Paid-by management**: who paid is visible ONLY to the payment
  link creator, server-enforced (other members see paid status only).
  Public payments show the truncated payer address to the creator;
  private STRK20 payments report "private STRK20 payer (hidden)" and
  are never deanonymized. The creator's channel list in `/app`
  (List my channels) shows members, messages, files/payments config,
  paid/total payment requests, ephemeral setting, and expiry.

## Optional signed @username identity

Anonymous is the default: members post under a free-text alias inside
the ciphertext, labelled anonymous (an alias that looks like a
`@username` is labelled unverified, never rendered as verified).

A member may opt in to a verified identity by proving ownership of a
registered Ownerz `@username`:

1. `POST /api/channels/<id>/identity/challenge` with the member seat
   credentials and `username` returns a single-use, 5-minute
   `sign_this` bound to channel + member + username + nonce.
2. The browser signs it locally with the username private key backup
   (ECDSA P-256; dual credentials also sign ML-DSA-44). The private
   key is never sent to Ownerz and is cleared from the page right
   after signing.
3. `POST /api/channels/<id>/identity/verify` checks the proof against
   the registered public keys (fail-closed for ML-DSA-44) and binds
   the name to that seat. One live seat per `@username` per channel.
4. The verified name is snapshotted onto each message posted from
   that seat (`sender_username`, `sender_pqc_signed`). Dual
   ML-DSA-44 names render with the original Ownerz butterfly +
   **PQC-signed** badge; ECDSA-only names render a **verified** badge.
5. `POST /api/channels/<id>/identity/clear` returns the seat to
   anonymous for future messages; already-posted messages keep the
   name they were sent with.

Honest metadata cost, disclosed in the UI before opting in: the
Ownerz server then sees that this `@username` joined this channel.
No wallet address is involved or shown, and message content stays
end-to-end encrypted ciphertext. Identity rows and challenges are
deleted with the channel at expiry.

## Token gate (live on Sepolia)

Optional shielded token gate at creation: `token_gate_mode`
(`read_write` or `public_read_write`), `token_gate_token` (`STRK` or
`USDC` — a creator-chosen parameter, never hardcoded),
`token_gate_threshold` (exact decimal amount in that token; legacy
`token_gate_threshold_strk` still accepted for STRK), periodic
`token_gate_recheck_seconds` (1h/24h/7d), immutable and bound into
the config hash (v5 binds token + atomic threshold). Enforcement and
clearance are live on Sepolia through the per-token Ownerz gate
anonymizer instance; the pool fee is always 2 shielded STRK on top. See
`docs/token-gated-channels.md` for the research and honest limits.

## Per-member revocable access (personal keys, one room link)

Recommendation implemented: wallet-bound personal ACL is the access
credential; a soulbound badge is optional public proof/entitlement
only, never the key or secret (linking it publicly ties that wallet
to the room). No new smart contract.

- Default UX is ONE room invite link/QR to share (mobile share sheet /
  copy / QR), with expiry, max claims, role, and revoke-invite. Each
  guest claims personal access in two taps: connect wallet, then
  claim, binding the wallet account plus their registered ML-KEM-768
  recovery/member public key. The personal credential is created at
  claim, not manually distributed. Direct invite by wallet account or
  @username remains for sensitive rooms (optionally pre-wrapped).
- Owner approval queue by default. Auto-approve only when the owner
  chooses it, only for verified @username or direct invites, up to a
  cap. Anonymous aliases always need approval.
- Identity modes: anonymous alias (explicitly unverified), wallet
  pseudonym (stable member fingerprint/short ID), verified @username
  (registered proof; ML-DSA-44 required for dual credentials). Display
  names may repeat: identity is the credential, fingerprint, or
  verified @username shown beside the name. Only impersonating a
  verified @username or owner/admin reserved labels is blocked;
  similar/confusable names warn in the approval queue. The owner can
  assign/lock a name optionally. Every member-mode message
  is server-stamped with display name, identity mode/label, and member
  short ID from the ACL credential; client alias fields are ignored,
  so an alias cannot be spoofed or changed mid-room.
- Entry requires wallet session + active ACL + personal seat token;
  the room epoch key is generated client-side and wrapped individually
  to each active member (ML-KEM-768 + AES-256-GCM + HKDF-SHA-512
  envelope, ciphertext only on the server, storage priced size x
  remaining time). No shared #k root for members. Roles:
  owner/admin/member/read-only. Personal access can be saved in
  Secret Storage (kind=channel_access) sealed client-side; ACL
  revocation still applies server-side.
- Revoke is immediate: ACL revoked, wraps deleted, seat token
  invalidated. The epoch rotates for future messages/files (wraps for
  remaining actives in the same call, or writes block until rotation
  completes). Honest limit: revocation cannot erase plaintext or an
  old epoch key already retained; it protects future epochs.
- Legacy bearer channels keep working. `access_mode=member` blocks
  the shared link server-side; `mixed` keeps it as an explicit guest
  mode labeled shared and not revocable per person.
- Layers, honestly: envelope PQC ML-KEM-768; wallet session/signature
  classical Starknet; TLS hybrid X25519MLKEM768 where negotiated.
  Not full PQC. Migration `0063_channel_member_access.sql`; HTTP under
  `/api/private-channels/:id/member-*`, `/members`, `/approval-queue`;
  MCP parity tools `enable_private_channel_member_access`,
  `create_private_channel_room_invite`, `claim_private_channel_access`,
  `list_private_channel_members`, `list_private_channel_approval_queue`,
  `decide_private_channel_claim`, `wrap_private_channel_epoch_for_member`,
  `revoke_private_channel_member`, `rotate_private_channel_epoch`,
  `enter_private_channel_as_member`, plus invite revoke, member update,
  member identity challenge/verify, and soulbound proof link.
