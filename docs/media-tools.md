# Media tools: what is live, local, or gated

Ownerz tools are callable by agents over MCP/HTTP and manually in the web
runner at `/app`. The differential is declared privacy per tool: hosted
tools see plaintext ephemerally in the Worker (not end-to-end encrypted),
local tools never upload, and processor tools name the external provider
before charging.

## extract_palette — live, free

- Hosted (`extract_palette`, MCP/HTTP): deterministic PNG decoding in the
  Worker with no image library (chunk parsing, zlib inflate, scanline
  unfiltering, 4-bit histogram over a bounded sample). Non-interlaced PNG,
  up to 2 MB / 16 MP. JPEG/WebP are rejected hosted with a pointer to the
  local runner, because a JPEG decoder would bloat the Worker bundle.
- Web (`/app`): palette extraction runs locally with browser canvas for
  any image format. The file never uploads and no credits are charged.

## mp4_to_mp3 — live as a local web tool, free

A Worker cannot run ffmpeg. In `/app`, audio extraction runs entirely in
the browser tab with ffmpeg.wasm (single-thread core, loaded on demand
from a public CDN, about 31 MB; the core build is GPL, the wrapper MIT).
Only converter code downloads; the video never uploads, so it is free and
needs no account. It is a web tool, not an MCP tool: agents have no user
browser. A lighter future path is Mediabunny + an MP3 encoder chunk
(WebCodecs decode, hundreds of KB, MPL-2.0/LGPL), which needs a Static
Assets binding to avoid embedding in the Worker bundle; Safari audio
decode support is the limiting factor there.

## remove_background — live

Background removal needs a segmentation model and is never faked.
Evaluation (December 2026):

| Route | Cost | Privacy |
| --- | --- | --- |
| Cloudflare Images `segment=foreground` (BiRefNet via Workers AI) | 5,000 unique transformations/month free, then USD 0.0005/image | Plaintext processed by Cloudflare, the same provider hosting the Worker; declared `privacyLevel: "processor"`, provider `cloudflare-images` |
| Bria RMBG via Workers AI | USD 0.018/image | Third party receives plaintext |
| Photoroom API | USD 0.02/image, USD 20/month minimum | Third party receives plaintext |
| Client-side `@imgly/background-removal` | Free | Local, but 40–80 MB model and AGPL licensing |

Chosen route: Cloudflare Images. The tool is in the catalog at 5 credits
(USD 0.05) with `availability: "gated"`. It refuses to run, charging
nothing, until both are true:

1. The `IMAGES` binding is deployed (`images: { binding: "IMAGES" }`).
2. `REMOVE_BACKGROUND_ENABLED=true` is set.

The free transformation quota is account-wide, so enabling also turns on
the built-in atomic D1 daily caps (20/account, 80 global) before any image is sent.
Verify transformation caching/retention behavior in the Cloudflare
dashboard before promising zero retention in public copy.

## Batch v0.14.0

- `pdf_to_markdown` (10 + 2/100 KB) and `markdown_to_pdf` (8 + 1/5k chars):
  deterministic, sandbox. Markdown structure is heuristic; tables are not
  reconstructed.
- `image_resize`: free local canvas in `/app`; hosted 2 credits via
  Cloudflare Images transforms for agents.
- `qr_generate`: free hosted and local.
- `ocr_image` (10 credits): Workers AI `@cf/meta/llama-3.2-11b-vision-instruct (Moondream returned empty results on this account, verified live)`
  (OCR-positioned, zero data retention), AI binding + `OCR_ENABLED=true`,
  daily caps 20/account and 100 global protecting the 10k Neurons/day free allocation.
- `transcribe_video` (5 credits first minute + 2 per extra started
  minute, max 23): Workers AI `@cf/openai/whisper-large-v3-turbo`,
  AI binding + `TRANSCRIBE_ENABLED=true`, daily caps 10/account and
  30 global. Input is exactly one of an uploaded audio/video file
  (`media_base64`, MP3/WAV/OGG/FLAC/WebM/MP4/M4A/MOV, max 10 MB) or a
  direct media `url` fetched server-side (SSRF guard, redirect
  revalidation, 10 MB cap). Duration is auto-detected from the media
  container structure before any charge or provider call
  (`src/media-duration.ts`); media over the 10-minute hard cap or with
  unprovable duration is rejected with no charge and no provider spend.
  Declared `duration_seconds` is only a cross-check that can raise billed
  minutes, never lower them. A URL quote is the 10-minute maximum; the
  run path pre-analyzes the fetched media and charges exact detected
  minutes. Page links such as YouTube watch pages are not media files and
  are rejected with guidance to upload the file. Returns text,
  timestamped segments (capped at 500), VTT when provided, detected
  language, and detected duration. Provider cost is USD 0.00051 per
  audio minute (46.63 Neurons/min, checked 2026-12-21).
- `website_screenshot` (5 credits): Browser Rendering Quick Actions
  (`env.BROWSER.quickAction("screenshot", ...)`), BROWSER binding +
  `SCREENSHOT_ENABLED=true`, daily caps 10/account and 40 global, 15s timeout, SSRF-validated public URLs only.
  This is the screenshot mode for responsive preview sites that block
  embedding.
- `remove_background` enabled: IMAGES binding +
  `REMOVE_BACKGROUND_ENABLED=true`, daily caps 20/account and 80 global. See docs/pricing.md for the full tokenomics table.
