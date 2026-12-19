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
6. **Welcome/trial credits are a capped acquisition cost:** 125 credits
   (USD 1.25 reference) once per verified wallet; worst-case provider cost
   of spending them is a few US cents at the margins below.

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
| website_screenshot | 5 | Public URL 2,048 chars, viewport max 1440x900, 15s timeout, output 5 MB | USD 0.000375 | 99% | 10 / 40 |
| get_balance | Free | Account read | ~0 | n/a | rate-limited |
| verify_receipt | Free | 32,768 chars | <USD 0.0001 | quota-bounded | 100 / 2,000 |
| clean_metadata | Free | 2 MB image 4096px/16 MP or 50,000 chars | <USD 0.0001 | quota-bounded | 100 / 2,000 |
| secret_scan | Free | 50,000 chars, 200 findings | <USD 0.0001 | quota-bounded | 100 / 2,000 |
| detect_pii | Free | 50,000 chars, 200 findings | <USD 0.0001 | quota-bounded | 100 / 2,000 |
| json_validate_repair | Free | 50,000 chars | <USD 0.0001 | quota-bounded | 100 / 2,000 |
| extract_palette (hosted) | Free | 2 MB PNG, 4096px/side, 16 MP, 200k samples | <USD 0.0001 | quota-bounded | 100 / 2,000 |
| qr_generate | Free | 2,000 chars, 1024px | <USD 0.0001 | quota-bounded | 100 / 2,000 |
| cert_search | Free | domain, limit 1-200, 8 MB upstream cap, KV cache 1h | ~USD 0 (crt.sh public) | courtesy/abuse caps | 30 / 500 |
| zor_proxy | 2 credits | one public URL, 1 MB body cap, 12s timeout, 20k text chars | ~USD 0 egress | egress abuse caps | 50 / 1,000 |
| Private Brain (7 tools) | Free, local | User-owned vault on user device | USD 0 to Ownerz | n/a | local |
| responsive_preview | Free, local | 5 fixed widths, direct iframes, no proxy | USD 0 to Ownerz | n/a | local |
| mp4_to_mp3 | Free, local | 200 MB, 30 minutes, ffmpeg.wasm in tab only | USD 0 to Ownerz | n/a | local |
| Ownerz Node | Free, local | 100,000 chars code, 100,000 chars output | USD 0 to Ownerz | n/a | local |
| extract_palette / image_resize / qr_generate in /app | Free, local | 25 MB, 8192px/side, 16 MP (palette/resize) | USD 0 to Ownerz | n/a | local |

Combined Images caps (80 + 80 = 160/day, 4,800 per 30 days) stay inside
the 5,000 included monthly transformations. Screenshot caps
(40 x 15s = 10 minutes) stay inside the free browser-minutes. OCR caps
keep worst-case Neuron use near the free daily allocation, and the price
covers paid Neurons many times over if it is exceeded.

Re-check this table whenever a provider changes list prices, a model is
swapped, or a limit is raised. Raising a limit without raising the
variable price or lowering a cap breaks the invariant.
