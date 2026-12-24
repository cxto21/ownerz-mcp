# Changelog

## v0.33.2 - 2026-12-24

- Fixed same-origin framing for the home catalog workspace overlay (`/app?embed=1` only: `frame-ancestors 'self'` + `X-Frame-Options: SAMEORIGIN`); every other route keeps framing denied.

## v0.33.1 - 2026-12-24

- Fixed the catalog workspace client: removed a stray closing script tag and a broken trade-room regex left by KV extraction, defined the missing DOM helper, and made session/balance rendering independent from wallet detection with timeouts and retryable error states.
- Home is now the canonical catalog. Modal tools open in the home overlay workspace, focused tools keep their routes, and /app is a legacy alias preserving tool, filter, returnTo and other deep-link parameters. Added the /image-crop-online SEO alias and a shared tool-route map audited across all 137 catalog tools.

One entry per release. Tag `vX.Y.Z` must equal `package.json`
version (`npm run check:version`). See `docs/devops.md`.

## v0.33.0 - 2026-12-24
- Added: Ownerz Platform + Connect (Starknet Sepolia testnet only). Third-party products register against a developer account (publishable key origin-bound, secret key shown once and stored only as SHA-512 hash + prefix), hosted PKCE authorization at `/connect/authorize` issuing short-lived scoped spend-capped sessions with opaque per-product subjects, idempotent platform billing (developer/user/hybrid, daily caps, never a mainnet balance in this phase), namespaced encrypted storage priced size x time, entitlements, private-channel/payment-request/paid-unlock primitives, and HMAC-SHA-512 signed webhooks. Health: `GET /api/platform/health`. SDK packages `packages/ownerz-sdk`, `ownerz-browser`, `ownerz-miniapp`; docs in `docs/platform/`, examples in `examples/`.
- Changed: PDF text extraction (pdf_to_text/pdf_to_markdown) runs in the internal `ownerz-pdf` Worker via the `PDF_SERVICE` service binding (no public route, workers.dev disabled); the unpdf/pdf.js parser no longer ships in the main Worker bundle (bundle alias stub, local/tests load the real parser). Same caps, errors and pricing.
- Migrations: `0061_platform_connect.sql` (applied to production D1 before deploy; additive `platform_*` tables/indexes only).
- Deploy: main Worker version 97c37801-ac05-494c-b817-846aa342bda2 promoted 100% (61 bindings incl. 8 secrets preserved, `PLATFORM_ENABLED=true`, `PDF_SERVICE` added); BASTION portal Ownerz channel deployed in demo/testnet unconfigured mode.

## v0.32.99 - 2026-12-24
- Changed: sidebar/mobile drawer trimmed. Media Studio, Secret Vault and Blind Relay removed from the shared sidebar only; their routes, catalog cards, SEO landings, MCP tools, direct links and My edits stay live and unchanged. Core workspace navigation stays: Catalog, Private agent, Private chats, Project Memory, Expiry Center, Marketplace, Trade room, Season 1, Agents, Tools, Free tools, Pricing, Developers, Status, Support.
- Migrations: none.

## v0.32.98 - 2026-12-24
- Added: Project Memory project ids and focused view. Stable `PROJECT-n` display id per account/network (never reused), copy ID/link on list cards and board, focused `/projects/<project_id>` route (kanban/decisions/docs/milestones/questions, scoped search, add item, `?item=TASK-1` highlight), list/search by name, `PROJECT-n`, or opaque id. MCP/HTTP create/list/get/board/search/export return `display_id`, `direct_path`, `direct_url`; new MCP `get_project`; project arguments accept opaque or `PROJECT-n`. The id/link is an identifier, not a credential: page shell carries no data, owner account+network sign-in still required, other account/network gets not-found with no metadata, signed-out returnTo preserved. Sharing stays a separate future explicit token.
- Migrations: `0059_project_display_seq.sql` (applied before deploy; backfills existing projects).
- Added: everyday tools batches A-E (64 catalog cards, focused `/everyday/<tool_id>` pages, SEO landings). Local free no-signup: PDF merge/split/compress/rotate/organize/to-images/images-to-PDF/sign-fill/password-protect/to-Word, Office to PDF, HEIC to JPG, video to GIF, batch image convert, compress to target KB, social crop, favicon, SVG optimize, video merge/rotate-crop/vertical resize, captions editor/burn, silence remover, basic noise reduction, audio join, ringtone, text to speech, screen recorder, teleprompter, password/passphrase, ZIP, checksum, CV/quote/receipt/contract, file compare; real type checked from bytes, caps enforced, WebM/WAV export honesty. Hosted free MCP/HTTP: currency/unit/timezone, word counter, text cleaner, SEO preview, broken links, SPF/DKIM/DMARC, email headers, bounded wallet/tax CSV, token brief, address risk, Ed25519 verify. Stored size x retention: short link, bio page, poll, form, booking page with My edits + Expiry Center integration and MCP object tools; agents use `everyday_tool_link` for local tools. Gated honestly: PNG-to-SVG, AI upscale/restore/object-remove, vocal separation, OCR searchable PDF. No smart contracts.
- Migrations: `0060_everyday_objects.sql` (apply before/with deploy).
- Added: Expiry Center (/expiring, alias /renewals, catalog tool `expiry_center`, sidebar entry with <=7d count badge). Soonest-first account deadlines on the selected network, metadata only, filters window/type/extendable/status/search/sort and pagination. Covers listings/dispute windows, private channels/recovery envelopes/files, Secret Vault items/grants, hosted memory, Project Memory lots, payment/sign/media links, trial lots, API keys/OAuth grants, Blind Relay jobs/mailbox, trade rooms, marketplace order/dispute/download windows, badge claim windows, ZOR sessions, Season share link, external tool access, job results, and stored everyday objects. Extend in place reusing each object's exact quote/extend path (listing +1/+7/+30 preserving listed_at, channel +1/+7 incl. recovery/file storage, vault/hosted memory +30/+90/+365, payment link free within 30 days of creation, Project Memory lot +365, everyday object +1/+7/+30/+90), idempotent, refunded on race, never above the confirmed quote. Security windows/hashed terms are action-required, never silently extended. Bulk extend is sequential after one confirmation with partial results. MCP `list_expiring_items`/`quote_extend_item`/`extend_item` and HTTP `/api/expiring*` parity; agents without spend scope/cap room get a human renewal URL and no charge. No email/Telegram reminders.
- Changed: mainnet trial expiry 14 -> 30 days. New claims get 30 days; existing unexpired trial lots/keys extend to claim + 30 days (never shortened), expired lots do not revive. Purchased credits do not expire; trial stays informational/non-extendable in Expiry Center.
- Migrations: `0057_expiry_extensions.sql`, `0058_mainnet_trial_30_days.sql` (apply before/with deploy).
- Added: agent-prepared Media Studio edit links. MCP `create_media_edit_link` / `get_media_edit_link_status` / `cancel_media_edit_link` and HTTP `/api/media-edit-links` create one unique bearer link (`/media-studio/edit/<id>#t=...`, secret in the fragment, only its SHA-512 hash stored) with allowlisted presets (kind, filter, trim, mute/volume, speed, export format, retention, return download or save-unlock), plain-text title/instructions, no URLs/redirects/callbacks, expiry default 60 minutes max 24 hours, max 10 pending per account/network, idempotency supported (bearer link shown once). The human edits locally; camera/mic/files start only on tap and never upload. Completion is one-time and metadata only (type, size, duration/dimensions, SHA-256, unlock id when saved); a local download is reported as `completed_local_download` and the agent does not receive the file.
- Added: individual LOCAL media tools on the shared Media Studio engine (catalog cards, SEO landings, /media-studio?tool=<id> focused presets, agent edit-link preset operations): image_filter, image_crop, image_resize_compress, image_convert, image_watermark, image_blur_region (manual region, no face detection), audio_effects, audio_trim, audio_normalize, audio_convert_wav, video_trim, video_mute, video_speed, video_poster, video_extract_audio, video_resize_compress. New controls: photo quality, text watermark, manual blur region (no face detection/AI claim), video resize width + bitrate. Metadata cleaning is the existing clean_metadata tool (linked from My edits), not duplicated; photo export strips EXIF by re-encode.
- Added: Media Studio sidebar/workspace entry (mobile drawer included; navbar unchanged) and My edits on /media-studio: agent-prepared tasks with status, saved Media Studio unlock listings (marked at save, plus unlocks saved by completed tasks), and recent local exports as browser-only metadata (removable, no media or thumbnails uploaded). Account and network isolated, paginated via GET /api/media-edits. Camera/microphone Permissions-Policy is (self) only on Media Studio routes; every other route keeps camera=(), microphone=().
- Migrations: `0056_media_edit_links.sql` (apply before/with deploy).
- Added: Media Studio (/media-studio, LOCAL catalog tool): device camera/microphone capture on explicit tap only (photo, video max 60s, audio max 5 min; front/back + device selectors, timer, tracks stopped on stop/leave), photo editor (presets, brightness/contrast/saturation/grayscale/sepia/blur, rotate/flip, resize/center-crop, PNG/JPEG/WebP export with metadata stripped by re-encode), video editor (trim, filter, volume, speed, poster frame, audio extract WAV, WebM re-encode export; no fake MP4), audio editor (waveform, trim, gain/normalize, fades, reverse, speed, WAV export; no fake MP3). Secure type identification from real bytes/container structure in tab and hosted media_inspect tool (free, header-only, storage quote): PDF renamed .mp3 and MP3 renamed .pdf rejected, extension/MIME mismatch, truncated/corrupt, polyglot signatures, and size/pixel/duration/bitrate caps enforced. Local capture/edit free; saving reuses encrypted Paid File Unlock storage (2 + 1 per started MiB per day, +2/day listed, 5 MiB cap, deleted at expiry) with exact quote first. Agents have no camera access; media_inspect is header inspection only.
- Added: wallet-recoverable private chats. The account registers an ML-KEM-768 recovery key (private key wrapped client-side under a deterministic wallet-signature-derived key, ciphertext only on Ownerz); each chat secret is sealed in the browser to that key and stored as ciphertext only, storage priced size x time (1 credit per started 4 KiB per started day) included in creation/save/extend and hard-deleted at expiry or owner delete. Reopen on any browser after wallet sign-in + one recovery signature; the full #k= link remains the guest invite and a browser-cached link is only an optional cache. Web creation seals by default (link-only only on explicit confirm when the wallet cannot sign); existing/joined chats save recovery from the card or channel page with exact quote first. Channel extend (+1h/24h/7d, 30-day horizon, envelope storage included) and owner delete added. HTTP + MCP parity (recovery key register/get/delete, envelope quote/save/get/delete, extend, delete).
- Migrations: `0055_channel_key_recovery.sql` (apply before/with deploy).
- Fixed: private chats list now opens channels. Creating or opening a full `#k=` link saves it only in that browser, scoped to the account (`ownerz_channel_links_v1`, bounded, removable per channel or clear-all); the secret still never reaches Ownerz servers. Cards without a saved link say so honestly and accept the original full link once (Save & open) instead of linking to the bare channel address.
- Added: Project Memory stable human ids (`TASK-1`, `DECISION-1`, `DOC-1`, `MILESTONE-1`, `QUESTION-1`) assigned once per project/kind, shown on kanban cards with Copy ID and an expandable detail (display id + full `item_id`), searchable, and used in markdown export frontmatter/file names. Deletes never renumber or reuse an id.
- Migrations: `0054_project_item_display_seq.sql` (apply before/with deploy).

## v0.32.68 - 2026-12-22
- Added: external registered-tool payments on Starknet mainnet, public mode only server-enforced (creator-issued quote verified against mainnet registry, escrow v2 payment link, one-time invocation token hash-only, payout to creator, never Ownerz credits; ~USD 10/invocation plus mainnet caps). Sepolia keeps public/private STRK20. Private mainnet awaits helper v3 estimate/approval.
- Migrations: `0039_external_tool_payments.sql` applied with this deploy.

## v0.32.67 - 2026-12-22
- Fixed: medium screens (641-1023px) no longer lose navigation. The tablet icon rail hid the hamburger, bottom nav and every sidebar section; medium widths now use the mobile pattern (visible hamburger, slide-in drawer with full labels, bottom nav, logo and wallet pill reachable).
- Added: external registered-tool payments Sepolia pilot (creator-signed quote, escrow payment link public/private STRK20, one-time invocation token hash-only, payout to creator, never Ownerz credits).
- Migrations: `0039_external_tool_payments.sql`.

## v0.32.66 - 2026-12-22
- Added: Wikipedia human result view in the web popup (article cards, attribution, back/refine, read/search-this-title through the same endpoint) with JSON for agents one toggle away; `wikipedia_search` gains optional `mode: "read"` for one article by exact title. API/MCP JSON contract preserved.
- Migrations: none.

## v0.32.65 - 2026-12-22
- Changed: Season 1 moved out of the tool catalog/pricing/SEO tool surfaces into its own Ownerz launch-program subroute `/season-1` (alias `/season`; legacy tool and SEO links redirect). Points, missions, referrals, tracked links and Telegram functionality are preserved; sidebar links to the subroute. Collapsed desktop sidebar now widens page shells to full width so catalog grids gain columns. Desktop type floor raised: secondary/meta 13-14px, card titles 15px, body 16px, grid columns preserved. Navbar regrouped as a centered logo/search/nav/wallet cluster instead of edge-to-edge spread.
- Fixed: `wikipedia_search` no longer sends `maxlag` on interactive searches (every query failed on replica lag); one bounded retry on lag/rate-limit, `list=search` fallback, accurate provider errors, no credits charged on error.
- Migrations: none.

## v0.32.54 - 2026-12-22
- Added: Starknet mainnet open. Functional network selector with per-network session/credential and balances (never summed, no conversion); public top-up to beneficiary-bound escrow v2, private STRK20 top-up once the owner set_helper call is detected on-chain (in-app owner-only signing sheet), metered mainnet-only tools spend mainnet credits, payment links, paid file unlock, soulbound badges, token-gated channels and Privacy Bridge on mainnet. Caps: USD 10 per intent, USD 20 per account/day, USD 200 global/day; kill switches per rail. Operator: Exponencial INC SAS; terms/refund published. Trial/welcome credits remain Sepolia-only.
- Migrations: 0038 privacy bridge mainnet chains (apply before/with deploy).

## v0.32.53 - 2026-12-22
- Changed: network state is a compact flag pill in the navbar (amber TESTNET / green MAINNET dot + compact credit balance); long mainnet banner removed so switching view never shifts layout. Detail stays in the pill tooltip and wallet modal; balances remain separate, never summed.
- Fixed: meta viewport now ships from the shared site head on every route (agents/tools explorers rendered at 980px desktop width on real phones).
- Migrations: none.

- DevOps: wrangler config as code, manual/tag GitHub Actions deploy
  with production environment approval and post-deploy smoke,
  separate manual D1 migrations with backup export, version
  single-source gate.

<!-- Template:
## vX.Y.Z - YYYY-MM-DD
- Added/Changed/Fixed: one line each, user-visible first.
- Migrations: none, or list numbers applied manually.
- Verified: suite count, health version on ownerz.naiamstudio.com.
-->
