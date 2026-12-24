# Ownerz pricing and tokenomics

100 credits = 1 USDC = USD 1 reference. 1 credit = USD 0.01.

## Rules that keep every job profitable

1. **Validate before money moves.** Input bounds are checked at quote time
   and again before credit reservation and before any provider call
   (`src/tokenomics.ts`). Oversize input is rejected with
   `input_too_large` (413): no reservation, no charge, no provider call.
   Encoded base64 length is rejected before decoding allocates memory.
2. **Variable price where cost scales.** PDFs price by bytes, text by
   characters, provider images by megapixels above an included allowance.
3. **Atomic daily caps.** Per-account and global caps are consumed in D1
   (`rate_limit_buckets`, conditional update) before reservation. Failed
   provider jobs still count, which is what protects account-wide provider
   quotas. KV counters are not used for caps (not atomic).
4. **Bounded outputs.** Provider output bytes, OCR output tokens, PDF
   extracted characters, screenshot viewport/timeout, and QR size are all
   capped; oversize provider output refunds the job.
5. **Free means bounded, not unlimited.** Free hosted tools have smaller
   inputs plus 100/day per account and 2,000/day global caps, inside the
   Workers free request quota. Local tools cost Ownerz nothing and are
   bounded only to protect the user's own device.
6. **Welcome/trial credits are a capped acquisition cost:** Sepolia
   100 welcome + 25 trial = 125 initial credits (USD 1.25 reference)
   once per verified wallet; mainnet trial is 25 credits expiring
   30 days after the grant, non-metered runs only. Purchased credits
   do not expire. Worst-case provider cost of spending trial credits
   is a few US cents at the margins below.

Provider list prices checked 2026-12-19 (verify before budgeting):
Cloudflare Images transformations 5,000 unique/month included, then
USD 0.50 per 1,000 (USD 0.0005 each); Workers AI USD 0.011 per 1,000
Neurons with 10,000 Neurons/day free, Llama 3.2 11B Vision USD 0.049/M
input and USD 0.676/M output tokens; Browser Rendering 10
browser-minutes/day free, then USD 0.09 per browser-hour.

## Tool table

Worst cost is the provider/allocated cost of the largest allowed job,
excluding the fixed Workers plan. Margin is against the minimum price
for that job size.

| Tool | Price (credits) | Max input | Worst cost | Margin | Daily cap account/global |
| --- | --- | --- | --- | --- | --- |
| pdf_to_text | 10 + 2/100 KB (max 110) | 5 MB, 100 pages, 1M output chars | <USD 0.001 Worker CPU | >99% | 500 / 10,000 |
| pdf_to_markdown | 10 + 2/100 KB (max 110) | 5 MB, 100 pages, 1M output chars | <USD 0.001 | >99% | 500 / 10,000 |
| text_to_pdf | 8 + 1/5k chars (max 28) | 100,000 chars, title 120 | <USD 0.001 | >99% | 500 / 10,000 |
| markdown_to_pdf | 8 + 1/5k chars (max 28) | 100,000 chars, title 120 | <USD 0.001 | >99% | 500 / 10,000 |
| redact_pii | 5 + 1/5k chars (max 25) | 100,000 chars | <USD 0.001 | >98% | 500 / 10,000 |
| summarize | 12 + 1/5k chars (max 32) | 100,000 chars, 12 sentences | <USD 0.001 | >99% | 500 / 10,000 |
| remove_background | 5 + 1/MP over 4 MP (max 17) | 5 MB, 4096px/side, 16 MP, output 10 MB | USD 0.0005 | 99% | 20 / 80 |
| image_resize (hosted) | 2 + 1/MP over 2 MP (max 16) | 5 MB, 4096px/side, 16 MP, output width 2048, output 10 MB | USD 0.0005 | 97.5% | 30 / 80 |
| ocr_image | 10 + 2/MP over 4 MP (max 34) | 5 MB, 4096px/side, 16 MP, max_tokens 1,024 | ~USD 0.0017 incl. input allowance | ~98% | 20 / 100 |
| transcribe_video | 5 + 2/extra started minute (max 23) | 10 MB, 10 min hard cap, file or direct media URL | USD 0.00051/min (46.63 Neurons/min) | >97% per billed minute | 10 / 30 |
| website_screenshot | 5 | Public URL 2,048 chars, viewport max 1440x900, 15s timeout, output 5 MB | USD 0.000375 | 99% | 10 / 40 |
| get_balance | Free | Account read | ~0 | n/a | rate-limited |
| verify_receipt | Free | 32,768 chars | <USD 0.0001 | quota-bounded | 100 / 2,000 |
| clean_metadata | Free | 10 MB MP4/MOV/M4A, WebM, MP3, WAV, OGG, FLAC, PDF, JPEG, PNG, WebP, or GIF, or 50,000 chars | <USD 0.0001 | quota-bounded | 50 / 500 |
| secret_scan | Free | 50,000 chars, 200 findings | <USD 0.0001 | quota-bounded | 100 / 2,000 |
| detect_pii | Free | 50,000 chars, 200 findings | <USD 0.0001 | quota-bounded | 100 / 2,000 |
| json_validate_repair | Free | 50,000 chars | <USD 0.0001 | quota-bounded | 100 / 2,000 |
| developer pack (`jwt_decode`, `regex_test`, `text_diff`, `cron_explain`, `csv_json_convert`, `url_safety_check`) | Free | JWT 8,192 chars (no key, signature never verified); regex pattern 512 / sample 5,000 chars; diff 20,000 chars per side; cron 200 chars, next 1-20 runs; CSV/JSON 50,000 chars; URL 2,048 chars, static check, never fetched | <USD 0.0001 deterministic, no provider | quota-bounded | 100 / 2,000 each |
| extract_palette (hosted) | Free | 2 MB PNG, 4096px/side, 16 MP, 200k samples | <USD 0.0001 | quota-bounded | 100 / 2,000 |
| qr_generate | Free | 2,000 chars, 1024px | <USD 0.0001 | quota-bounded | 100 / 2,000 |
| invoice_pdf | 8 credits | 1-50 items, exact decimal totals | ~USD 0 deterministic | profitable | default |
| file_reputation | Free | SHA-256 only, KV cache 1h | ~USD 0 (CIRCL CC-BY) | courtesy/abuse caps | 60 / 1,000 |
| cert_search | Free | domain, limit 1-200, 8 MB upstream cap, KV cache 1h | ~USD 0 (crt.sh public) | courtesy/abuse caps | 30 / 500 |
| wikipedia_search | Free | query 200 chars, 12 editions, limit 1-10, 512 KB upstream cap, KV cache 1h | ~USD 0 (Wikimedia public API) | courtesy/abuse caps | 60 / 1,000 |
| zor_proxy | 2 credits | one public URL, 1 MB body cap, 12s timeout, 20k text chars | <USD 0.00001 | >99.9% | 50 / 1,000 |
| ZOR session 10 min | 15 credits | 60 fetches, 25 MB, 20/min | <USD 0.0006 | >99.6% | 5 packs / 100 packs |
| ZOR session 30 min | 36 credits | 150 fetches, 60 MB, 20/min | <USD 0.0015 | >99.5% | 5 packs / 100 packs |
| ZOR session 60 min | 60 credits | 250 fetches, 100 MB, 20/min | <USD 0.0025 | >99.5% | 5 packs / 100 packs |
| ZOR extend +10 min | 12 credits | +40 fetches, +15 MB, max 6/session | <USD 0.0004 | >99.6% | counts as a pack |
| Private Brain (7 tools) | Free, local | User-owned vault on user device | USD 0 to Ownerz | n/a | local |
| hosted_memory (remember_hosted) | from 4 credits | 3 base + 1 per started 10 KB per started 30 days; retention 7/30/90/365 days, 100k chars max, 5 MB / 500 memories per account per network | <USD 0.0001 (100 KB x 365d D1) | >99.9% | 100 / 2,000 creates |
| secret_vault (store_secret) | from 8 credits | 6 record + 2 per started 4,096 ciphertext chars per started 30 days; retention 30/90/365; caps 100 secrets / 1 MB ciphertext per account (both networks), 64 KB envelope, 20 live grants/account/network (5/secret, 1 MB wrapped copies), audit TTL 90 days | <USD 0.0001 | >99.9% | account caps |
| project_memory | Free to 256 KB/account/network, then 365-day lots | reads/search/export/moves/deletes free; excess `ceil((total-262,144)/40,960)*13` credits per 365-day lot (1 MB = 247, 5 MB = 1,508), only uncovered blocks charged, renewal on first write after expiry; caps 20 projects, 1,000 items/project, 2,000 items / 5 MB per account per network, hard deletes | <USD 0.05 (5 MB x 365d storage) | >99% | 500 / 10,000 writes |
| blind_relay (`pdf_to_text` via own browser node) | 2 + 1/started MiB (max 7) | request ≤5 MB, result ≤4 MiB, TTL ≤900s; refunded if no result committed; legacy mailbox ≤100 msgs / 8 MiB ciphertext per account, 1h TTL, cleaned on send/poll | <USD 0.002 relay duration worst case | >90% | 100 jobs + 100 MB/day per account, 2,000 jobs/day global |
| extend_hosted_memory | from 4 credits | +30/90/365 days, same size x time formula | <USD 0.0001 | >99.9% | grace 7 days |
| responsive_preview | Free, local | 5 fixed widths, direct iframes, no proxy | USD 0 to Ownerz | n/a | local |
| mp4_to_mp3 | Free, local | 200 MB, 30 minutes, ffmpeg.wasm in tab only | USD 0 to Ownerz | n/a | local |
| Ownerz Node | Free, local | 100,000 chars code, 100,000 chars output | USD 0 to Ownerz | n/a | local |
| extract_palette / image_resize / qr_generate in /app | Free, local | 25 MB, 8192px/side, 16 MP (palette/resize) | USD 0 to Ownerz | n/a | local |

ZOR time pricing: minutes are the product, caps are the cost bound.
Cloudflare list prices checked 2026-12-19: Workers Paid includes 10M
requests then USD 0.30/million (USD 0.0000003/request), CPU USD 0.02
per million CPU-ms (a capped 1 MB text fetch stays under 50 CPU-ms),
D1 writes fractions of a cent per thousand, and no egress bandwidth
fee. Worst case is under USD 0.00001 per session fetch, so even a
fully maxed 60-minute pack (250 fetches) costs under USD 0.0025
against USD 0.60 of credits. The binding constraints are the shared
egress IP and the free 100k requests/day quota: 100 packs/day global
at most 25,000 session fetches, inside quota, and per-account 5
packs/day. Session responses carry `time_remaining_seconds` and a
`session_expiring_soon` warning at <=2 minutes or <=20% left; extend
(+10 min, 12 credits, same token, 5-minute post-expiry grace) counts
against the same daily pack cap.

Hosted memory pricing: storage time is the product, like ZOR minutes.
Local Private Brain is free because the vault is the user's and Ownerz
stores nothing. Hosted memories are AES-256-GCM envelope-encrypted at
rest (fresh data key per memory, versioned wrap layer that can migrate
to a hybrid PQC KEM: PQC-ready envelope, not full PQC; the Worker sees
plaintext in memory on write/recall, so it is not end-to-end encrypted).
Cloudflare list prices checked 2026-12-19: D1 storage USD 0.75/GB-month
beyond 5 GB, KV USD 0.50/GB-month, R2 USD 0.015/GB-month. Worst case
D1: 100 KB for 365 days is about USD 0.00009 against 133 credits
(USD 1.33). Account caps (5 MB, 500 memories) bound total storage.
Warnings (`memory_expiring_soon` at <=7 days or <=20% left,
`memory_in_grace_period` after expiry) appear in /app account
notifications and every API/MCP list response; extend is one click and
works through the 7-day grace period, after which ciphertext is
deleted by the daily cron.

Marketplace / paid file unlock pricing: listing fee 2 credits base +
1 per started MiB per day (1/7/30 days), plus a listed-visibility
premium of 2 credits per day; the fee includes retention through the
7-day post-payment download window. Sellers can extend before expiry
by 1, 7, or 30 days at the same added size x time rate plus listed
premium (no creation base fee), up to a 90-day horizon cap; extension
preserves the original listed_at, so age badge/reputation cannot be
reset or manufactured by paying for more time. Listing reputation is
transparent: 20 base + up to 40 age (5/week) + up to 40 sales
(8/sale) - 20 per dispute, clamped 0-100, sortable/filterable in
/marketplace and list_marketplace. Stored listing ciphertext is
globally capped at 512 MiB. Legacy single-buyer downloads cap at 100;
marketplace orders default to 5 downloads per order, seller-settable
up to 100. Commission honesty: the legacy checkout on both networks
(including mainnet) pays the seller 100% via escrow with no Ownerz
commission; the 2.1% split applies only to Sepolia CheckoutV3
marketplace orders. Cleanup never deletes ciphertext while a paid or
disputed marketplace order or its download window is live. Hosted
memories are bound to the network that paid for them (legacy rows are
Sepolia-only) and are invisible on the other network.

Combined Images caps (80 + 80 = 160/day, 4,800 per 30 days) stay inside
the 5,000 included monthly transformations. Screenshot caps
(40 x 15s = 10 minutes) stay inside the free browser-minutes. OCR caps
keep worst-case Neuron use near the free daily allocation, and the price
covers paid Neurons many times over if it is exceeded.

Re-check this table whenever a provider changes list prices, a model is
swapped, or a limit is raised. Raising a limit without raising the
variable price or lowering a cap breaks the invariant.

Transcription duration is auto-detected from the media container structure
(MP3 frame counts, WAV data size, FLAC total samples, Ogg granule position,
MP4/MOV mvhd/mdhd/stts, WebM Duration/cluster timestamps; the maximum signal
wins) before credits are reserved or the provider is called. Declared
duration and a size floor only raise billed minutes, never lower them. Media
over the 10-minute hard cap, or whose duration cannot be proven from its
structure, is rejected with no charge and no provider spend, however small
the compressed file is. A URL quote is the 10-minute maximum (the quote
endpoint never fetches); the run path fetches, pre-analyzes, and reserves
only the exact detected minutes. Whisper large-v3-turbo list price checked
2026-12-21: 46.63 Neurons per audio minute at USD 0.011 per 1,000 Neurons
= USD 0.00051/min, against 2 credits (USD 0.02) per extra billed minute and
5 credits for the first, so margin stays above 97% even beyond the 10,000
free Neurons/day. Daily caps (10/account, 30 global, max 300 audio-minutes)
bound worst-case provider cost to about USD 0.15/day.

Dollar figures marked with ~ are estimated reference values for Ownerz credits only. Credits are usable only inside Ownerz tools; they are not cash, fiat, a token, or an external market asset, and they are not redeemable, transferable, or convertible outside Ownerz. Actual top-up, payment-link, and paid-unlock amounts are shown separately as the exact token amount (for example USDC or STRK) before signing.
