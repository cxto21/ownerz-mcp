# Ownerz architecture: core, tool modules, Private Brain

Ownerz is modular on purpose. The core is one thing; each tool is another.

For per-tool audit slices (core contract plus one unit, generated
closure, capabilities, hashes, tests, docs and migrations), boundary
rules, current gaps and the phased migration, see
[docs/audit-modularity.md](audit-modularity.md) and `audit/units.json`.
This page describes the runtime shape; the audit page is the review
contract.

## Core (`src/core.ts`, `src/index.ts`, `src/mail.ts`, `src/security.ts`)

The core owns identity, API keys, the prepaid credit ledger, quote-before-
charge, idempotency, encrypted results, signed receipts, rate limits, the
Proton Mail order channel, and the MCP/HTTP surfaces. The core knows tools
only through the registry. It never contains tool business logic.

## Tool modules (`src/tools/`)

Each tool is one module that owns its manifest and, for hosted tools, its
execution:

| Module | Tool IDs | Execution |
| --- | --- | --- |
| `src/tools/pdf-to-text.ts` | `pdf_to_text` | hosted sandbox |
| `src/tools/text-to-pdf.ts` | `text_to_pdf` | hosted sandbox |
| `src/tools/redact-pii.ts` | `redact_pii` | hosted sandbox |
| `src/tools/summarize.ts` | `summarize` | hosted sandbox |
| `src/tools/get-balance.ts` | `get_balance` | account, no content |
| `src/tools/private-brain.ts` | `context_status`, `context_search`, `context_pack`, `remember`, `recall`, `forget`, `export_context` | local agent |
| `src/tools/developer-pack.ts` | `jwt_decode`, `regex_test`, `text_diff`, `cron_explain`, `csv_json_convert`, `url_safety_check` | hosted sandbox, free |

`src/tools/registry.ts` is the only import surface for the core: it exposes
`TOOLS`, `findTool`, `searchTools`, `quoteCredits`, and
`runDeterministicTool` dispatch. `src/catalog.ts` and `src/tools.ts` are
thin compatibility facades over the registry.

Every manifest declares its `family` (`documents`, `account`, or
`private-brain`), price, privacy level, content access, retention,
transport, provider, and input/output schema before the tool can run.

## Ownerz Private Brain (`context-agent/`)

Private Brain is the local search-and-memory family. It runs on the user's
device over a user-owned vault: a local folder, or a Proton Drive folder the
user downloaded or synced with the official Drive CLI under their own
account. The hosted service never receives a Proton password, session, key,
or Drive access, and hosted `run_tool` rejects Private Brain tools with an
explicit message. Tool IDs keep their stable `context_*` names; Private
Brain is the family and product name.

## Adding a tool

1. Create `src/tools/<tool-name>.ts` exporting a `ToolModule`: manifest
   first (family, price, privacy level, retention, provider, schema), then
   `run` for hosted tools. Local tools declare `execution: "local"` and no
   hosted `run`.
2. Register the module in `src/tools/registry.ts`. Nothing else in the core
   changes.
3. Add tests for quote, execution or local rejection, and privacy claims.
4. Never log content. Never claim sandbox plaintext processing is
   end-to-end encrypted. Premium pricing belongs to work with real marginal
   cost (OCR, external AI, retained storage, large files); near-zero-cost
   deterministic tools are free-tier candidates within limits.

## Runtime infrastructure (what actually runs where)

There are **no dynamic Workers and no per-tool Workers**. One Cloudflare
Worker (`ownerz-mcp`, TypeScript, Hono + official MCP SDK) serves the home,
HTTP API, MCP endpoint, catalog, and every hosted tool. A tool call is a
function call inside that Worker: core authenticates the API key, quotes,
reserves credits in D1, dispatches through `src/tools/registry.ts` to the
tool module's `run`, encrypts the result, signs a receipt, and settles or
refunds exactly once. Adding a tool adds a module to the same bundle; it
does not spawn infrastructure.

| Piece | Role |
| --- | --- |
| Cloudflare Worker | All hosted execution, in-request, deterministic code only |
| D1 (`ownerz-mcp`) | Accounts, hashed API keys, append-only credit ledger, jobs, encrypted results, receipts, payment intents, rate limits |
| KV (`ownerz-mcp`) | Bound and health-checked; not on the tool execution path |
| `unpdf` | `pdf_to_text` extraction inside the Worker |
| `pdf-lib` | `text_to_pdf` generation inside the Worker |
| Regex/deterministic code | `redact_pii`, `secret_scan`, `detect_pii`, `clean_metadata`, `json_validate_repair` |
| Extractive scoring | `summarize`: sentence frequency scoring, no external AI provider |

Free hosted tools (`verify_receipt`, `clean_metadata`, `secret_scan`,
`detect_pii`, `json_validate_repair`, and the developer pack
`jwt_decode`, `regex_test`, `text_diff`, `cron_explain`,
`csv_json_convert`, `url_safety_check`) are regular tool modules in the
same registry with zero-credit quotes and smaller input limits. The
developer pack is deterministic and provider-free: `jwt_decode` accepts
no key material and never verifies signatures, and `url_safety_check`
is a static analysis that never fetches the URL.

Project Memory (`src/project-memory.ts`, page `src/project-memory-page.ts`
at `/projects`, migration `0049_project_memory.sql`) is the one
account-state family beside the catalog: account+network-scoped boards
(tasks, decisions, docs, milestones, ask/answer inbox) in D1, served
over MCP (`quote_project_memory`, `create_project`, `create_project_item`,
`get_project_board`, `search_project_memory`, `export_project_memory`,
and the rest of the board verbs) and HTTP (`/api/project-memory/*`)
from the same core. Small writes are free; larger writes price by size
(see `docs/pricing.md` and `docs/project-memory.md`). Board content is
plaintext in Ownerz storage so boards can render and search — not
end-to-end encrypted, and never for secrets (that is Secret Vault).

## Plaintext, retention, limits

Hosted tools are **sandbox plaintext processing, not end-to-end
encryption**: the Worker sees the input in memory for the duration of the
request. Inputs are not stored; only hashes are kept on the job row.
Results are stored AES-GCM encrypted in D1 and stop being returned after
1 hour (`result_expires_at`). Receipts are Ed25519-signed over hashes,
tool, credits, privacy level, and provider, never content, and job
responses include the receipt public key JWK so `verify_receipt` can check
them without extra lookup.

Limits: PDF 5 MB / 100 pages; paid text tools 100,000 characters; free
text tools 50,000 characters; free image metadata cleaning 2 MB. Credits
are quoted before execution (base + variable per size unit), reserved
conditionally, and refunded on tool failure; idempotency keys make retries
return the original job instead of charging again.
