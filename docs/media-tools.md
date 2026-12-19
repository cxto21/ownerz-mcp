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

## remove_background — implemented, gated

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
the built-in daily cap (100/day, KV counter) before any image is sent.
Verify transformation caching/retention behavior in the Cloudflare
dashboard before promising zero retention in public copy.
