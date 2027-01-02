# Ownerz - Post Quantum Sovereign

Private tools for agents. Ownerz is a source-available, agent-native tool service
for sensitive documents: a remote MCP server and HTTP API on one Cloudflare
Worker, with a prepaid credit ledger, quote-before-charge billing, encrypted
short-lived results, and signed receipts. Proton Mail works as an additional
order channel.

**License: Ownerz Source-Available License 1.0.** The code is public for
transparency, security audit, and personal non-commercial self-hosting.
Commercial, hosted, copied, redistributed, or rebranded use requires an
explicit written commercial license from the licensor. Brand assets are
reserved. This is source-available, not OSI open source.

## Install in your agent

Canonical deployment: https://ownerz.naiamstudio.com (MCP at `/mcp`;
fallback origin https://ownerz-mcp.naiam-founders.workers.dev).

Paste https://ownerz.naiamstudio.com/agent-install.md to your agent
harness and it will configure itself.

**Preferred: MCP OAuth 2.1, URL only.** Add the MCP server with just
the URL — no headers, no API key to copy:

```json
{
  "mcpServers": {
    "ownerz": {
      "type": "http",
      "url": "https://ownerz.naiamstudio.com/mcp"
    }
  }
}
```

The client discovers OAuth from the 401 challenge / RFC 9728
protected-resource metadata, registers (Client ID Metadata Document
preferred, dynamic client registration supported), and opens the
browser. The human connects a Starknet wallet (Sepolia testnet or
mainnet via the network selector), claims the Sepolia trial, and
approves scopes plus a spending cap on the consent page.
Access tokens last 1 hour, refresh tokens rotate, grants last at most
90 days and are revocable. See [docs/oauth.md](docs/oauth.md).

**Fallback: legacy API key** for scripts/CI and clients without OAuth.
Create a key in the website API key access panel (signing in itself creates no key) and put it in a secret store / `OWNERZ_API_KEY` env var and
reference only the variable in config (`Bearer ${OWNERZ_API_KEY}`,
Cursor `${env:OWNERZ_API_KEY}`, Codex `bearer_token_env_var`) — never
the key value in a repo config file, chat, or logs.

Agent discovery: `/llms.txt`, `/auth.md`, `/agent-install.md`,
`/.well-known/oauth-protected-resource`,
`/.well-known/oauth-authorization-server`, `/.well-known/ownerz.json`,
`/.well-known/agent-skills/index.json`, `/api/openapi.json`,
`/api/catalog`.

## Honest status

Ownerz is a **functional live lab with Starknet mainnet open under
low caps**, operated by Exponencial INC SAS. The reference deployment
runs on Cloudflare Workers with D1 and KV. Sepolia testnet and
mainnet share a functional network selector; balances are separate
and never convert, welcome/trial credits are Sepolia-only, and a
mainnet balance starts at zero. Mainnet caps: USD 10 per intent,
USD 20 per account per day, USD 200 global per day. Public top-up,
credit spend, payment links and paid file unlock are open on
mainnet. New private STRK20 intents on mainnet are paused
in the staged rollout. They open with helper v4 and its
accounted idle balance. Public mainnet and Sepolia stay open.
See `docs/deployment-truth.md`. What is proven: the
MCP/HTTP tool loop, wallet-gated trial claims, the ledger, receipts,
the Proton mail-order loop in software, and checkout-escrow top-ups
(Sepolia checkout `0x07a61d5eedf531733ec4dee406c2b33b2f27b131d39efc60baee02878b3dff2d`, STRK20 helper `0x03e1d913a62d483ebbc8c93055f75e85d22fe0a17e2d2108d056b2e382eacbfc` deployed; private STRK20 payment proven live on Sepolia with a real wallet payment). What is not live: ERC-8257 onchain
registration, x402 settlement, and a marketplace. Soulbound badges,
token-gate clearance and the Privacy Bridge are open on mainnet; Season 1 remains Sepolia
testnet rails. Remaining gates are listed under
[Roadmap and gates](#roadmap-and-gates).

No absolute claims: Ownerz does **not** promise total anonymity and is
**not** fully post-quantum. It is PQC-ready by layer — hybrid
X25519MLKEM768 TLS 1.3 where the client negotiates it, ML-KEM-768 hybrid
envelope wrapping for hosted memory, ML-DSA-44 receipt co-signatures,
Proton Mail's post-quantum protection on eligible encrypted mail, and
hash-based STARKs on Starknet — while standard account signatures remain
classical. Each layer is named exactly in [docs/pqc.md](docs/pqc.md).

The rule is **PQC-first, never the bottleneck**: whenever the client and
the underlying technology support post-quantum cryptography, Ownerz uses
it. Hybrid classical+PQC is a transition mode; classical-only is an
explicit, labeled fallback for usability when PQC is unavailable, never
a silent downgrade. Every stored or signed object carries a versioned
algorithm identifier with a re-wrap / re-sign migration path, so the PQC
transition never requires reimplementing Ownerz — and Ownerz is never
the thing holding it back.

## Tools and pricing

Every tool declares its price and privacy level before it runs. Credits are
integers; the reference rate is 100 credits = 1 USDC. You always get a
quote first, the amount is reserved, and it settles or refunds exactly once.

| Tool | What it does | Price (credits) | Privacy level |
| --- | --- | --- | --- |
| `pdf_to_text` | Extract text from a PDF (max 5 MB / 100 pages) | 10 + 2 per 100 KB | sandbox |
| `text_to_pdf` | Create a clean PDF from plain text (max 100,000 chars) | 8 + 1 per 5,000 chars | sandbox |
| `redact_pii` | Deterministically redact emails, phones, cards, URL tokens | 5 + 1 per 5,000 chars | sandbox |
| `summarize` | Extractive summary, no external AI provider | 12 + 1 per 5,000 chars | sandbox |
| `get_balance` | Read available, reserved, and spent credits | 0 | account |
| `verify_receipt` | Verify an Ownerz receipt signature/hash without echoing content | 0 | sandbox |
| `clean_metadata` | Strip metadata from MP4/MOV/M4A, WebM, MP3, WAV, OGG, FLAC, PDF, JPEG, PNG, WebP, GIF, or text, no re-encoding, 10 MB max | 0 | sandbox |
| `secret_scan` | Find secret-looking values without returning them | 0 | sandbox |
| `detect_pii` | Report PII types/locations without echoing values | 0 | sandbox |
| `json_validate_repair` | Validate and deterministically repair common JSON issues | 0 | sandbox |
| `jwt_decode` / `regex_test` / `text_diff` / `cron_explain` / `csv_json_convert` / `url_safety_check` | Developer pack: JWT structure check (no key accepted, signature never verified), ReDoS-screened regex test, bounded text diff, cron explainer with next runs, CSV/JSON conversion, static URL safety check (never fetched) | 0 | sandbox |
| `extract_palette` | Dominant PNG colors with hex/RGB/share; any format locally in `/app` | 0 | sandbox / local |
| `remove_background` (Mainnet only) | Foreground cutout (transparent PNG) via Cloudflare Images | 5 | processor |
| `pdf_to_markdown` | PDF as Markdown with headings/lists/page breaks | 10 + 2 per 100 KB | sandbox |
| `markdown_to_pdf` | Render Markdown as a clean PDF | 8 + 1 per 5,000 chars | sandbox |
| `image_resize` | Resize/compress image; free locally in `/app`, hosted for agents is Mainnet only | 2 hosted / 0 web | processor / local |
| `qr_generate` | QR code PNG from text/URL; also local in `/app` | 0 | sandbox / local |
| `ocr_image` (Mainnet only) | Image/screenshot text via Workers AI vision model | 10 | processor |
| `transcribe_video` (Mainnet only) | Speech-to-text from audio/video file or direct media URL via Workers AI Whisper | 5 + 2/min | processor |
| `website_screenshot` (Mainnet only) | Website screenshot at phone/tablet/desktop viewport | 5 | processor |
| `invoice_pdf` | Simple invoice PDF, exact decimal totals, not tax/legal advice | 8 | sandbox |
| `file_reputation` | SHA-256 known-hash check (CIRCL; unknown is not safe) | 0 | processor |
| `cert_search` | Certificate Transparency records for a domain/subdomains, proxied from crt.sh | 0 | processor |
| `wikipedia_search` | Wikipedia articles with short extracts and links, proxied from the official Wikimedia API (12 editions); extracts CC BY-SA 4.0 with attribution | 0 | processor |
| `zor_proxy` (Mainnet only) | Fetch a public URL through Ownerz egress; clean text, title and links back. Or buy a ZOR time pack (10/30/60 min = 15/36/60 credits) and fetch inside the session, extend +10 min for 12 | 2 / pack | processor |
| `context_status` / `context_search` / `context_pack` | Ownerz Private Brain: local search over a user-owned vault with citations | 0 local | local |
| `remember` / `recall` / `forget` / `export_context` | Ownerz Private Brain memory with provenance, user-owned vault | 0 local | local |
| `remember_hosted` / `recall_hosted` / `extend_hosted_memory` | Hosted encrypted memory, priced by size x retention time, expiry warnings + grace | from 4 | hosted |
| `create_project` / `create_project_item` / `get_project_board` / `export_project_memory` | Project Memory boards at /projects: kanban tasks, decisions, docs, milestones, ask/answer inbox, search, backlog-compatible markdown export | free small writes | hosted |

Privacy levels:

- **sandbox** — the tool sees your plaintext ephemerally inside the Worker
  to do the job. That is operational confidentiality with minimal
  retention, **not** end-to-end encryption. Results are stored encrypted
  (AES-GCM) and expire after one hour.
- **account** — no content is processed at all; only account metadata.
- **processor** — a named external provider processes plaintext (declared
  per tool before charging); used by `remove_background`, `image_resize` (hosted), `ocr_image`, `transcribe_video`, `website_screenshot`, `cert_search` (public CT data from crt.sh) and `wikipedia_search` (Wikimedia sees the query text); for both, the query leaves from Ownerz, not the caller IP, each with a daily cap protecting account quotas.
- **local** — runs on your device and never uploads; the `/app` web runner
  also runs palette extraction and MP4-to-MP3 locally for free.

Networks and marginal cost: every catalog manifest carries
`marginal_cost` (`none` | `metered_provider` | `storage` |
`external_free_capped`) and `networks`. Metered-provider tools
(`ocr_image`, `remove_background`, `website_screenshot`,
`transcribe_video`, `zor_proxy` including ZOR packs/extensions, hosted
`image_resize`) are **Mainnet only** and runnable with mainnet
credits: on Sepolia, quote and run reject with
`tool_unavailable_on_network` before any reserve or provider call,
no charge. `private_agent` and `proton_translate` in
bring-your-own-key mode run on either network (you pay Proton);
their Ownerz-key mode is mainnet-only and live when configured
(`LUMO_API_KEY` secret). Deterministic paid tools, capped free
external tools and storage tools (hosted memory, private
channels/files, paid file unlock, inside declared caps) run on
Sepolia and mainnet. Payment links, paid file unlocks and private
channels carry their own network (migration 0036); creation binds
the credential network and cross-network pay/complete is rejected.
Mainnet rails are reported in `/health` as `mainnet_rails` with the
low caps above and per-rail kill switches; see
`docs/mainnet-rails-checklist.md`.

Manual web runner: `/app` runs the same tools in the browser — upload a
file or paste text, see the quote, run with credits, download the result
and signed receipt. See `docs/media-tools.md`.
- **local** — the local Ownerz Private Brain agent processes plaintext on the
  user's device over a user-owned folder, including a Proton Drive folder
  downloaded or synced by the user under their own account. The hosted
  service receives no Proton session, keys, or Drive access.

Discovery and trust surfaces are free: catalog, quotes, balance, job
history, evidence export, and receipt verification cost nothing. After
wallet verification, the one-time trial claim adds 25 credits with a capped 7-day trial key, so an agent can prove the
loop before paying. Unauthenticated and non-wallet accounts cannot claim a trial; initial grants total at most 125 credits (100 welcome + 25 trial), on Sepolia testnet only.

Deterministic zero-cost tools are free within rate and size limits. Premium pricing belongs to work
that costs the operator real money — OCR, external AI, storage with
retention, large files.

## Ownerz Private Brain and Proton Drive

`context-agent/` is the zero-dependency local Ownerz Private Brain agent:
search and memory over a user-owned vault. Tool IDs (`context_search`,
`remember`, ...) stay stable; Private Brain is the family name. Point it at a local folder or at a
folder you downloaded/synced from your own Proton Drive with the official
Drive CLI. It indexes text, markdown, code, and extractable PDF text locally with TF-IDF ranking and incremental sync, returns file/line
citations, builds token-budgeted evidence packs, and stores memories with
provenance in `ownerz-memory.md` inside your vault.

Free tier: local keyword and structure search. Premium-gated and not live:
semantic embeddings, reranking, retained encrypted index storage, and
multi-project vaults. External embedding providers would be declared as
plaintext processors with explicit opt-in; local embeddings are preferred.
See [docs/private-brain-proton-drive.md](docs/private-brain-proton-drive.md) and
[context-agent/README.md](context-agent/README.md).

## Architecture

Modular by design: the core is one thing, each tool is another. The core
(identity, ledger, receipts, MCP/HTTP, Proton Mail channel) imports tools
only through `src/tools/registry.ts`; every tool owns its manifest and
execution in its own module under `src/tools/`, and Ownerz Private Brain
runs locally in `context-agent/`. See
[docs/architecture.md](docs/architecture.md).

One TypeScript Worker, no separate backend:

- **MCP** — stateless `createMcpHandler` (official MCP SDK) at `/mcp`,
  plus per-tool HTTPS endpoints at `POST /api/tools/<tool_id>`.
- **HTTP API parity** — OpenAPI 3.1 at `/api/openapi.json`, discovery at
  `/.well-known/ownerz.json`, `/llms.txt`, `/auth.md`, agent-skills index,
  and ERC-8257-style per-tool manifests. Errors are RFC 9457 Problem
  Details with explicit billing status.
- **Ledger** — D1, append-only, integer credits. Quote before charge,
  conditional reserve, per-key spending caps, idempotency scoped to the
  account (changed input under the same key is rejected), settle or refund
  exactly once.
- **Keys** — API keys stored only as SHA-512 hashes (legacy SHA-256 hashes accepted on lookup, never newly issued), with scopes, caps,
  expiry, revocation, and rotation. Starknet wallet ownership is proven by
  a single-use SNIP-12 challenge signature; it moves no funds.
- **Results and receipts** — results encrypted with AES-GCM, expiring in
  one hour. Receipts are Ed25519-signed with an ML-DSA-44 co-signature where the runtime supports it, and carry hashes, tool, credits,
  privacy level, and provider — never content.
- **Proton Mail channel** — structured `OWNERZ/1` orders. Import is
  authenticated and bound to the linked sender address, pending input is
  encrypted and expires in 24 hours, execution needs explicit approval and
  happens exactly once, and results return as manual drafts. Works with
  Proton Free; Bridge automation is an optional paid upgrade. Note the
  honest limit: sender binding does not yet prove mailbox ownership.
- **Payments** — USDC/STRK top-up on Starknet Sepolia or mainnet,
  paid to the Ownerz Checkout escrow contract on the intent's
  network, never to a personal wallet. Intents are bound by
  `intent_hash` (payer, credits, exact amount, token, checkout,
  chain, expiry); verification checks the receipt, finality, and the
  contract `PaymentReceived` event, then credits exactly once.
  Escrow releases to the server-side configured beneficiary after
  verified credit or refunds the payer after expiry. The beneficiary
  is never published. Mainnet caps: USD 10 per intent, USD 20 per
  account per day, USD 200 global per day; private STRK20 on mainnet
  is paused for new intents in the staged rollout. It opens
  with helper v4 and its accounted idle balance. Prepaid balances absorb fixed network fees across
  jobs instead of charging per call.
  See [docs/payments-checkout.md](docs/payments-checkout.md).
- **Operations** — D1 rate limits, kill switches, content-free audit
  events, export safeguards, two-step account deletion, daily cleanup
  cron, backup verifier.

## Quickstart (local)

Requires Node.js 20+.

```sh
npm ci
cp .dev.vars.example .dev.vars   # fill in your own local secrets
cp wrangler.example.jsonc wrangler.jsonc
npm run db:migrate:local
npm run dev
npm run typecheck
npm test
```

`.dev.vars` needs two secrets, generated by you and never committed:

- `RESULT_ENCRYPTION_KEY` — base64-encoded 32-byte AES-GCM key
- `RECEIPT_PRIVATE_KEY_JWK` — Ed25519 private JWK; put the matching public
  JWK in `RECEIPT_PUBLIC_KEY_JWK` in your `wrangler.jsonc`

## Deploy your own

Ownerz is designed to be self-hosted. You need a Cloudflare account with
Workers, D1, and KV.

1. Create a D1 database and a KV namespace for Ownerz.
2. Copy `wrangler.example.jsonc` to `wrangler.jsonc` and fill in your own
   database ID, KV ID, and receipt public key. `wrangler.jsonc` is
   gitignored so operator IDs never land in a public repo.
3. Apply migrations: `npx wrangler d1 migrations apply ownerz-mcp --remote`
4. Set secrets with `npx wrangler secret put RESULT_ENCRYPTION_KEY` and
   `npx wrangler secret put RECEIPT_PRIVATE_KEY_JWK`.
5. Deploy: `npm run deploy`
6. Verify `/health`, `/llms.txt`, and the MCP tool list on your own domain
   before pointing agents at it.

Keep `CHECKOUT_CONTRACT_ADDRESS` empty until your Ownerz Checkout escrow
contract is deployed and tested end to end on Sepolia; keep
`BENEFICIARY_ADDRESS` in private operator config only and never publish it.
Self-hosting with mainnet, real-money balances, and prepaid custody
needs legal, tax, and accounting review in your jurisdiction first —
this codebase does not provide that. (The reference deployment is
operated by Exponencial INC SAS under the low caps above.)

## Security model

- **Quote before charge.** No tool runs unpriced; reserve, settle, or
  refund happens exactly once, even under retries and duplicate
  idempotency keys.
- **No content logging.** File content, extracted text, API keys, wallet
  signatures, and private keys are never logged. Audit events are
  content-free.
- **Minimal retention.** Pending mail input is encrypted and expires in
  24 hours; results are encrypted and expire in one hour; cleanup runs
  daily.
- **Honest privacy levels.** Every tool declares how it touches content.
  Sandbox plaintext processing is never marketed as end-to-end encryption.
- **PQC-ready, by layer.** Hybrid X25519MLKEM768 TLS 1.3 where
  negotiated; ML-KEM-768 + AES-256-GCM hybrid envelope wrap; ML-DSA-44
  receipt co-signatures beside Ed25519; Proton Mail post-quantum
  protection for eligible new encrypted mail; Starknet STARKs are
  hash-based. Account signatures and STRK20 channels still use classical
  cryptography today. PQC-first whenever client and technology support
  it; hybrid is transition, classical-only is an explicit labeled
  fallback, and versioned crypto-agility keeps Ownerz from ever being
  the bottleneck to the PQC transition. Full layer table: [docs/pqc.md](docs/pqc.md) and [SECURITY.md](SECURITY.md).
- **No custody of user secrets.** Ownerz never asks for a STRK20 viewing
  key, a wallet private key, or a Proton password. Self-hosters hold their
  own operator secrets; users hold theirs.
- **Abuse controls.** Rate limits, trial caps, spending caps per key, and
  kill switches per operation.

Found a vulnerability? See [SECURITY.md](SECURITY.md). Please do not put
secrets, personal data, or live credentials in issues.

## Roadmap and gates

Deliberately not live yet, each behind a proof or an explicit decision:

- Real Proton send/receive proof between distinct accounts, and mailbox
  ownership verification for the mail channel.
- STRK20 private top-up on mainnet in staged rollout.
  New mainnet intents open with helper v4. Sepolia stays open. A
  shielded pass that can be transferred or withdrawn elsewhere is a
  private bearer pass, not a soulbound credential — that distinction
  gets tested before any soulbound claim.
- ERC-8257 onchain registration and x402 settlement, once creator wallet,
  chain, pricing model, terms, and gas are approved.
- OCR, translation, and structured extraction as premium tools with the
  external provider declared in the manifest — never a silent swap.
- A marketplace only after repeated paid use and a working payment loop.
- Production hardening: OAuth 2.1 if hosted MCP clients require it,
  monitoring and alerts, rehearsed backup/restore, secret rotation, a
  custom domain, and legally reviewed terms and privacy policy.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Tool creators: the gated
revenue-share program (80/20 default) is specified in
[docs/tool-contributions.md](docs/tool-contributions.md). Short version: commercial English in
code and docs, tests with every behavior change, privacy level declared for
every tool, and no absolute anonymity or post-quantum claims.

## License

[Ownerz Source-Available License 1.0](LICENSE) — source-available, not OSI open source. Personal non-commercial use and security audit are permitted; commercial, hosted, copied, redistributed, or rebranded use requires an explicit written commercial license. Brand assets are reserved. Third-party dependencies keep their own licenses; see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).


Pricing: 100 credits are priced at 1 USDC for top-ups and shown as ~USD 1 estimated reference; 1 credit ≈ ~USD 0.01. Dollar figures marked with ~ are estimated reference values for Ownerz credits only. Credits are usable only inside Ownerz tools; they are not cash, fiat, a token, or an external market asset, and they are not redeemable, transferable, or convertible outside Ownerz. Actual top-up, payment-link, and paid-unlock amounts are shown separately as the exact token amount (for example USDC or STRK) before signing. pdf_to_text from ~$0.10, text_to_pdf ~$0.08, redact_pii ~$0.05, summarize ~$0.12, free tools ~$0. 100 welcome + 25 trial = 125 initial credits (~$1.25), Sepolia testnet only. Packs: 500 credits / 5 USDC, 1,000 / 10, 5,000 / 50, custom (mainnet per-intent cap USD 10). Top-ups are paid only to the Ownerz Checkout escrow contract on the intent's network (Sepolia checkout 0x07a61d5eedf531733ec4dee406c2b33b2f27b131d39efc60baee02878b3dff2d; the mainnet intent carries the mainnet checkout, token and calldata), bound by intent hash with release after verified credit or refund after expiry. Never pay a personal wallet; the escrow beneficiary is server-side only and is not published. Mainnet is open, operated by Exponencial INC SAS, caps USD 10 per intent / USD 20 per account per day / USD 200 global per day; new private STRK20 intents on mainnet are paused in the staged rollout and open with helper v4. See docs/deployment-truth.md. See docs/payments-checkout.md. Per-tool limits, worst-case provider cost, margins, and daily caps: [docs/pricing.md](docs/pricing.md).
