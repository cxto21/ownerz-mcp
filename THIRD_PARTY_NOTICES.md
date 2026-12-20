# Third-party notices

Ownerz MCP is an independent implementation.

Product-pattern reference: `tomcharlesosman/treg-lens`, MIT License. Patterns adapted conceptually include estimate-before-paid-work, provenance receipts, known versus unknown billing, private per-key history, credential-free evidence export, portable contracts, and a small dependency footprint. No treg-lens source code is copied into this package.

Runtime dependencies retain their own licences: Cloudflare Agents SDK (MIT), Model Context Protocol TypeScript SDK (Apache-2.0/MIT), Hono (MIT), Zod (MIT), unpdf (MIT, bundling PDF.js under Apache-2.0), pdf-lib (MIT), get-starknet (MIT), and starknet.js (MIT).

Browser-loaded components, fetched on demand by the web app and not bundled in the Worker: almostnode (MIT) powers the Ownerz Node local runner; ffmpeg.wasm (@ffmpeg/ffmpeg MIT wrapper, @ffmpeg/core GPL-3.0-or-later build of FFmpeg) powers local MP4-to-MP3 conversion. Their licences apply to those components.

Integration reference: `starkware-libs/privacy-bridge`, Apache License 2.0.
The gated Privacy Bridge plan surface references its architecture
(Inbound/Outbound anonymizer contracts over Circle CCTP); no upstream
source code is copied or bundled, and execution is disabled.
