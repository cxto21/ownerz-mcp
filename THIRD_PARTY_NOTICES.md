# Third-party notices

Ownerz MCP is an independent implementation.

Product-pattern reference: `tomcharlesosman/treg-lens`, MIT License. Patterns adapted conceptually include estimate-before-paid-work, provenance receipts, known versus unknown billing, private per-key history, credential-free evidence export, portable contracts, and a small dependency footprint. No treg-lens source code is copied into this package.

Runtime dependencies retain their own licences: Cloudflare Agents SDK (MIT), Model Context Protocol TypeScript SDK (Apache-2.0/MIT), Hono (MIT), Zod (MIT), unpdf (MIT, bundling PDF.js under Apache-2.0), pdf-lib (MIT), qrcode (MIT), get-starknet (MIT), starknet.js (MIT), @noble/post-quantum 0.8.0 (MIT, ML-KEM-768 client bundle for Secret Vault).

Browser-loaded components, fetched on demand by the web app and not bundled in the Worker: almostnode (MIT) powers the Ownerz Node local runner; ffmpeg.wasm (@ffmpeg/ffmpeg MIT wrapper, @ffmpeg/core GPL-3.0-or-later build of FFmpeg) powers local MP4-to-MP3 conversion. Everyday local tools load pdf-lib 1.17.1 (MIT), @cantoo/pdf-lib (MIT fork, PDF encryption), pdfjs-dist 4.2.67 (Apache-2.0), JSZip 3.10.1 (used under the MIT option of its MIT/GPLv3 dual license), and, only when the browser cannot decode HEIC itself, heic2any 0.0.4 (MIT wrapper; its bundled libheif/libde265 decoder components are LGPL-3.0 and load as a separate replaceable file, not bundled into the Worker). Their licences apply to those components.

Project-pattern reference: Backlog.md (MrLesk/Backlog.md), MIT License. Project Memory's markdown export is backlog-compatible in concept (frontmatter task/decision/doc/milestone files); it is a clean-room Ownerz implementation with no Backlog.md source code, UI, or assets copied or bundled, and no connection to that project.

Wikipedia content: article extracts returned by `wikipedia_search` come
from Wikipedia contributors via the official Wikimedia Action API and are
licensed CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/);
every result links its article and carries attribution text. The tool is
a clean-room Ownerz implementation against the public API; no third-party
Wikipedia MCP server code is copied or bundled.

Integration reference: `starkware-libs/privacy-bridge`, Apache License 2.0.
The live testnet Privacy Bridge surface pins bridge-core 0.1.24
(commit 80277215ce66fffa148d7cb33217cfcf3b439bec) and its Sepolia
Inbound/Outbound anonymizer deployments over Circle CCTP V2; no upstream
source code is copied or bundled into the Worker, and mainnet is disabled.

Transitive build-time components retain their own licences:
lightningcss (MPL-2.0, unmodified upstream binary, build time only)
and caniuse-lite (CC-BY-4.0, browser-support data by the Can I Use /
Browserslist contributors, unmodified). Dev-only image tooling via
wrangler/miniflare includes @img/sharp-libvips (LGPL-3.0-or-later);
none of these are bundled into the deployed Worker.
