# Everyday tools

Ownerz everyday tools cover the small jobs people usually do on ad-heavy
converter sites. One definition in `src/everyday-definitions.ts` drives the
catalog cards, SEO landings, the focused page at `/everyday/<tool_id>`, and
agent links. No smart contracts are used by this batch.

## Modes

- **Local, free, no signup.** The file stays in the browser tab. Real file
  type is checked from bytes before processing, so a PDF renamed `.mp3` is
  rejected. Caps are enforced per tool and downloads are produced locally.
- **Hosted, free, account.** Deterministic or public-data tools run through
  the normal MCP/HTTP tool path with quote, idempotency, daily caps, and
  signed receipts. External lookups are cached where useful and bounded.
- **Stored, quoted.** Short links, bio pages, polls, forms, and booking
  pages are account/network scoped, priced by size x retention
  (2 credits + 1 per started 16 KB per day, 1/7/30/90 days), capped at
  16 KB config and 200 responses, listed in My edits, and extendable in
  Expiry Center. Public pages are `noindex`.
- **Gated, honest.** PNG-to-SVG tracing, AI upscale, AI photo restoration,
  AI object removal, vocal separation, and OCR searchable PDF are gated
  until a real license-clean model/provider, exact quote, and caps are
  approved and verified. Ownerz does not fake these results.

## Batches

- **A PDF/HEIC/GIF:** merge, split, compress (optimize or raster with the
  selectable-text tradeoff stated), rotate, remove/reorder pages, PDF to
  images, images to PDF, sign/fill (visual signature, not qualified),
  password-protect your own PDF, PDF to Word (simplified layout), Office to
  PDF (simplified layout), HEIC to JPG, video to GIF.
- **B Image/creator:** batch convert, compress to target KB, social crops,
  favicon set, SVG optimize. AI creator tools gated as above.
- **C Video/audio:** merge, rotate/crop, vertical resize, captions editor
  and burn-in, silence remover, basic noise reduction (filtering, not AI),
  audio join, ringtone maker, text to speech playback, screen recorder,
  teleprompter. Video export is WebM and audio export is WAV; MP4/MP3 are
  not claimed where the browser cannot encode them.
- **D Daily/work:** password and passphrase generators, ZIP create/extract
  with zip-slip and decompression caps, checksum, short link, bio page,
  poll, form, booking page, CV, quote, receipt, simple contract (template
  only, not legal advice), currency/unit/timezone converters, word counter,
  text cleaner, file compare.
- **E Web/security/crypto:** SEO/meta/OG preview, broken-link checker,
  SPF/DKIM/DMARC check, email-header analyzer, bounded Starknet STRK/USDC
  transfer history CSV, token market brief, address risk signals, Ed25519
  signature verify, tax-history transfer export. Public data only, SSRF
  guard and rate limits on fetches, no financial or tax advice. Wallet and
  tax exports are bounded recent-block scans, not complete histories.

## Agents

- Hosted everyday tools are normal catalog tools over MCP and HTTP.
- `everyday_tool_link` returns the focused page for a local tool so an agent
  can send the human there; the human controls files, camera, microphone,
  and screen capture.
- `create_everyday_object`, `list_everyday_objects`,
  `get_everyday_object_results`, and `delete_everyday_object` manage stored
  objects. Quote with `quote_only=true` before creating.
- Stored objects appear in Expiry Center as `everyday_object` and extend
  through `quote_extend_item` / `extend_item`.

## Browser-loaded libraries

Local PDF/image/ZIP work loads pinned browser libraries on demand from the
existing CSP allowlist: pdf-lib (MIT), a pdf-lib fork with encryption for
password protection (MIT), PDF.js (Apache-2.0), JSZip (MIT option of its
dual license), and a HEIC decoder fallback only when the browser cannot
decode HEIC itself (wrapper MIT; decoder components retain their own
licenses and load as a separate replaceable file). See
`THIRD_PARTY_NOTICES.md`.
