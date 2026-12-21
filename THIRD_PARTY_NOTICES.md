# Third-party notices

Ownerz MCP is an independent implementation.

Product-pattern reference: `tomcharlesosman/treg-lens`, MIT License. Patterns adapted conceptually include estimate-before-paid-work, provenance receipts, known versus unknown billing, private per-key history, credential-free evidence export, portable contracts, and a small dependency footprint. No treg-lens source code is copied into this package.

Runtime dependencies retain their own licences: Cloudflare Agents SDK (MIT), Model Context Protocol TypeScript SDK (Apache-2.0/MIT), Hono (MIT), Zod (MIT), unpdf (MIT, bundling PDF.js under Apache-2.0), pdf-lib (MIT), get-starknet (MIT), and starknet.js (MIT).

Browser-loaded components, fetched on demand by the web app and not bundled in the Worker: almostnode (MIT) powers the Ownerz Node local runner; ffmpeg.wasm (@ffmpeg/ffmpeg MIT wrapper, @ffmpeg/core GPL-3.0-or-later build of FFmpeg) powers local MP4-to-MP3 conversion. Their licences apply to those components.

Integration reference: `starkware-libs/privacy-bridge`, Apache License 2.0.
The live testnet Privacy Bridge surface pins bridge-core 0.1.24
(commit 80277215ce66fffa148d7cb33217cfcf3b439bec) and its Sepolia
Inbound/Outbound anonymizer deployments over Circle CCTP V2; no upstream
source code is copied or bundled into the Worker, and mainnet is disabled.
