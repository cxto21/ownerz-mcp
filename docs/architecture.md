# Ownerz architecture: core, tool modules, Private Brain

Ownerz is modular on purpose. The core is one thing; each tool is another.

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
