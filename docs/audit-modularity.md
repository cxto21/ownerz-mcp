# Audit modularity: core once, one tool at a time

Ownerz is source-available. A developer who wants to audit one tool
should be able to read the shared core once, then read that tool's
slice, without reading the whole repository. This document is the
contract that makes that true, the honest list of where it is not true
yet, and the phased migration that fixes it without a rewrite.

It does not split the deployment. Ownerz stays one Cloudflare Worker
bundle. Audit modularity is a source, dependency and review boundary,
not a microservice boundary. Splitting Workers per tool would multiply
secrets, bindings, deploy provenance and failure modes without making
the code easier to trust.

## Strategy decision: hybrid modular monolith

Ownerz does not choose one isolation mechanism for every tool. The
target is a **hybrid modular monolith** with four deployment domains:

| Domain | Units | Isolation | Why |
| --- | --- | --- | --- |
| `browser-local` | Local/free tools and scorekeepers | Static page + browser storage; no server capability | Smallest audit slice and no secret, credit or egress reach. |
| `core-worker` | First-party hosted tools and ciphertext surfaces | One Worker, package boundaries, capability-scoped ports, CI import graph | Low latency/cost and one provenance chain while first-party code is reviewed as one product. In-process boundaries are audit boundaries, not a sandbox against malicious first-party code. |
| `money-worker` | Payment links, marketplace/trade settlement, escrow verification | Separate Worker behind a service binding when the gate below triggers | Money code gets its own bindings, secrets, deploy version and audit sign-off; core calls a narrow RPC port. |
| `sandboxed-third-party` | Contributor or customer tools | Dynamic Workers for ephemeral tool execution (explicit no/brokered egress, attenuated capability stubs, CPU/subrequest limits); Workers for Platforms only for persistent customer apps; WASM components as a future pure-compute format; no ambient bindings | Untrusted code never shares the core isolate, `Env`, D1 or secret bindings. |

Rejected as the default: a Worker per first-party tool. It would
multiply bindings, secrets, deploy versions, provenance records and
failure modes for 138 tools without making reviewed first-party code
meaningfully more trustworthy. Rejected also: microfrontends and a
monorepo-tool migration for their own sake. Package boundaries are
enforced by manifests, public entry points and the import graph; Nx,
Turborepo or Bazel are adopted only if build/cache scale proves the
current checker insufficient.

Decision gates for moving a unit to a stronger domain:

- `money-move`, escrow release or operator signing reach: target
  `money-worker`; split before raising mainnet caps or adding a new
  settlement rail.
- Untrusted or contributor code, dynamic code loading, or a tool that
  needs arbitrary egress: `sandboxed-third-party`, never core.
- A hosted tool whose slice exceeds budget for two releases, needs a
  secret no sibling should reach, or has independent scaling/failure
  requirements: service-binding candidate.
- A local tool that reaches core/money in its closure is a defect to
  cut, not a reason to give it server capabilities.

## PQC audit boundary

PQC is audited as its own unit, `crypto-core`, plus a per-unit
declaration. A tool does not invent envelope, signature or KDF code;
it calls versioned crypto ports and declares which layers it uses.
Each unit in `audit/units.json` declares `pqc.profile`,
`pqc.cryptoUnit`, `pqc.downgradePolicy`, `pqc.keyCustody`, and layers
(`transport`, `envelope`, `signature`, `hash-kdf`, `identity`,
`wallet-chain`, `provider`, `browser-storage`) with mode
(`pqc`, `hybrid`, `classical`, `upstream`, `none`), exact algorithms
and fallback. The checker rejects unknown layers/modes and PQC or
hybrid claims that name no algorithm.

The layer truth stays literal: TLS is hybrid only when
X25519MLKEM768 is negotiated, otherwise classical TLS; envelopes are
ML-KEM-768 + AES-256-GCM + HKDF-SHA-512 where declared; receipts are
Ed25519 + ML-DSA-44 co-signed; username ML-DSA-44 is optional dual;
new hashes/KDF use SHA-512/HKDF-SHA-512 with legacy SHA-256 verify-only;
Starknet/wallet/STRK20, Proton and provider layers are classical or
upstream and are named as such. A negotiated PQC/hybrid mode never
silently downgrades: weaker modes are explicit, labeled opt-ins or
legacy-read paths with expiry. Changing an algorithm identifier,
downgrade policy, key custody or crypto dependency invalidates the
crypto-core sign-off and every dependent unit until delta review.
Crypto dependencies are exact-pinned, license-checked and listed in
the bundle/SBOM; side-channel resistance is claimed only for the
library and operation actually used, never for the whole product.
Dual signatures are hybrid only under an all-required verification
policy with both algorithm identifiers inside the canonical signed
bytes. HKDF context binds version, algorithm identifiers, recipient,
epoch and purpose; AEAD associated data binds the full header.
Transport claims name the negotiated TLS group when observed and
treat unknown as unknown. A pure ML-KEM envelope declares
`hybrid: false` explicitly rather than implying a classical combiner.

## Slice budgets and metrics

`node scripts/audit-bundle.mjs --metrics` prints files, LOC,
capabilities, cross-unit dependencies, target domain/isolation and
PQC profile per unit. Budgets in `audit/units.json` are CI-enforced
ceilings, with a separate target file count so current debt cannot
quietly become the standard:

- Local tool target: at most 15 transitive files, zero core/money.
- Hosted tool target: at most 15 files and 8 capabilities, zero
  undeclared cross-unit imports.
- Critical surface: larger only through declared dependencies, with
  migrations and money/crypto capabilities named.
- Any budget increase is reviewed like a capability increase.

## Sign-off invalidation and provenance

An audit sign-off binds to unit id, commit, core contract version,
bundle hash, capabilities, PQC declaration, migrations, external
dependencies and known debt. It is not a product-wide badge. Unrelated
tool changes keep a unit current; its own code change makes it stale
pending delta review; capability, egress, secret, storage/retention,
money-rail, deployment-domain or crypto-policy change invalidates it;
a core-contract or crypto-core change makes dependents stale
transitively. Release provenance targets one deterministic bundle,
CycloneDX SBOM, signed provenance attestation and a published
commit-to-bundle-hash-to-Cloudflare-version mapping. Provenance proves
build origin, not that code is safe and not by itself that the edge
serves those bytes.

## The audit unit

The unit of audit is not a file and not the whole app. It is:

```text
audit slice = core contract
            + one unit (tool or stateful surface)
            + its declared dependencies on other units
            + its tests, docs, migrations and external dependencies
            + generated transitive closure with SHA-256 hashes
```

`audit/units.json` declares the slices. `scripts/audit-bundle.mjs`
derives closures, layer classification, external dependencies and
hashes mechanically from the static import graph, so the bundle cannot
drift by hand:

```bash
node scripts/audit-bundle.mjs --list
node scripts/audit-bundle.mjs --tool chinchon_scorekeeper
node scripts/audit-bundle.mjs --tool transcribe_video --format json
node scripts/audit-bundle.mjs --tool private_channels --out /tmp/bundle.md
npm run check:audit-boundaries
```

A bundle states kind, risk, capabilities, data flow, trust boundary,
declared unit dependencies, known audit debt, files by layer, tests,
docs, migrations, external dependencies with locked version/license/
integrity, SHA-256 per file, and exact reproduction commands. That is
the artifact an auditor reviews and signs off against a commit.

## Layers and dependency rules

| Layer | Owns | May import | Must never import |
| --- | --- | --- | --- |
| `core` | identity, session, OAuth/API keys, scopes, network isolation, quote, reserve/settle/refund, ledger, receipts, rate limits, abuse caps | core, money ports | a specific tool, UI, router |
| `money` | payment intents, escrow/helper verification, wallet/Starknet rails | core types, crypto | tools, UI, router |
| `ui-shell` | page shell, navbar, metadata, design system, dropdowns | ui-shell only | core, money, storage, tools |
| `tool-runtime` | tool manifest types and small shared hosted-tool helpers | core types | another tool's logic |
| `tool` / unit | one tool or stateful surface: manifest, execution, page, tests, docs, migrations | core ports, tool-runtime, ui-shell, declared units | undeclared units, router, `src/index.ts` |
| `router` | composition root: routes, registry, catalog facades | everything, for wiring only | business logic |
| `platform` | developer platform primitives (Connect, products, billing, storage, webhooks) | core, money ports | catalog tools |
| `browser` | wallet/vault/relay browser entries | browser-safe shared code | server secrets, D1, core |

Rules enforced or checked today by `check:audit-boundaries`:

1. Every declared unit file, test, doc and migration exists.
2. Capabilities come from a fixed vocabulary; unknown capability fails.
3. A local tool reaching `core` or `money` fails unless the exact debt
   is declared in `knownDebt` with rule, via, reason and phase.
4. A unit importing another unit's entry fails unless declared in
   `dependsOn` or as exact known debt.
5. No unit imports the router (`src/index.ts`).
6. Core importing a specific tool fails unless declared as known debt.
7. `ui-shell` importing core/money/tool/platform fails.
8. Unresolved internal imports fail.

Target rules for new code, enforced as units are migrated:

- Tools receive a narrow context, never the whole `Env`. Today
  `ToolModule.run(input, env)` receives every binding and secret name in
  `src/types.ts`; that is the single largest audit-boundary weakness.
  The target contract is capability-scoped ports, for example
  `ctx.provider.ai`, `ctx.storage.results`, `ctx.network.egress(url)`,
  with no access to unrelated secrets, D1 tables or money rails.
- A tool declares capabilities before it can run: network egress and
  allowlisted hosts, provider plaintext, D1/KV read/write by table or
  prefix, credits debit/refund, money move, wallet signature request,
  secret binding names, ciphertext storage, file upload, result
  encryption, signed receipt. Undeclared capability use is a review
  failure, and in the target runtime it is also a construction failure
  because the port is not handed to the tool.
- Cross-tool reuse goes through `tool-runtime` or a named shared
  module with its own tests. Tool A importing tool B's implementation
  is not reuse; it is a hidden dependency.
- Catalog metadata has one source per tool. Manifest, price, privacy,
  route, SEO landing, web parameters and cost classification are
  projections of that source, never five hand-edited tables.
- Migrations belong to the unit that owns the tables. Shared tables
  (accounts, ledger, receipts, rate limits) belong to core. A unit
  migration that alters a core table is a core change and is reviewed
  as core.

## Tool manifest contract (target)

The current `ToolManifest` in `src/tools/types.ts` already declares
family, price, execution, privacy level, content access, retention,
transport, provider and input/output schema, and `src/tool-cost.ts`
adds marginal cost and networks. The audit contract extends it, in the
same manifest, with:

```ts
interface ToolAuditContract {
  audit: {
    unit: string;                 // stable audit unit id
    risk: "low" | "medium" | "high" | "critical";
    capabilities: Capability[];   // fixed vocabulary, see audit/units.json
    egressHosts?: string[];       // exact hosts, never "*"
    secretBindings?: string[];    // names only, never values
    storage?: { d1Tables?: string[]; kvPrefixes?: string[]; retention: string };
    dataFlow: string;             // one paragraph, literal
    trustBoundary: string;        // what is NOT guaranteed
    tests: string[];
    docs: string[];
    migrations: string[];
  };
  preflight?: (input, ctx) => Promise<QuoteFacts>; // e.g. media duration
  run?: (input, ctx) => Promise<unknown>;          // narrow ctx, not Env
}
```

Until that lands in code, `audit/units.json` carries the same fields
for migrated units and the generator proves the slice. Moving the
fields into each manifest is phase 3; the JSON is the bridge, not a
second permanent source of truth.

## Core contract and versioning

Core is versioned separately from the product: `ownerz-core-contract/1`
in `audit/units.json`. The core contract is the set of guarantees every
hosted tool may rely on and every auditor checks once:

- Authentication: wallet session, API key hash-only storage, OAuth 2.1
  scopes and spend cap; credential determines network.
- Authorization: scope check before quote; fresh signature for
  sensitive credential actions.
- Billing: quote before charge, conditional reserve, settle or refund
  exactly once, idempotency scoped to account with changed-input
  rejection, atomic daily/global caps.
- Results and receipts: encrypted result with expiry, Ed25519 +
  ML-DSA-44 receipt over hashes only, never content.
- Network isolation: balances, credentials, objects and labels are
  per-network; mainnet view shows no Sepolia surface and vice versa.
- Abuse: rate limits, bounded inputs before reserve/provider call,
  kill switches and value caps.

A change to any guarantee bumps the core contract version and
invalidates prior core audit sign-off. A tool-only change that keeps
capabilities, data flow and core contract does not. A capability
increase (new egress host, new secret binding, money move, retention
change) is a re-audit of that unit even if the diff is small.

## Examples: three audit slices

Measured with the generator at package 0.33.11. Numbers are transitive
static closure from the unit entry files; they include shared layers an
auditor reads once.

| Unit | Kind / risk | Closure | Reading path |
| --- | --- | --- | --- |
| `chinchon_scorekeeper` | local, low | 78 files / 25,918 LOC today | Should be score logic + page + ui-shell only. It is not: `scorekeeper-page.ts` imports `pageShell` from `payment-links.ts`, dragging core, money, router and 32 tool modules into a local game's closure. Declared as phase-1 known debt. |
| `pdf_to_text` | hosted, medium | 10 files / 2,446 LOC | Core contract + `src/tools/pdf-to-text.ts` + PDF extraction + `unpdf` dependency + tests. This is the shape every hosted tool should have. |
| `transcribe_video` | hosted, high | 10 files / 2,752 LOC | Core contract + tool + media duration + SSRF/provider boundary. Small slice, high risk: egress, provider plaintext and metered cost are the audit, not LOC. Core imports it directly for pre-charge fetch; phase 2 replaces that with a `preflight` port. |
| `private_channels` | stateful, critical | 85 files / 30,630 LOC | Core + money dependency on `payment_links` + channel crypto/member access/recovery + migrations. Critical surfaces are allowed a large slice, but every part must be declared; undeclared reach is the failure. |
| `payment_links` | stateful, critical | 76 files / 25,497 LOC | Core + money + escrow verification + migrations. Also owns `pageShell` today, which is why unrelated pages inherit its closure; phase 1 moves the shell to ui-shell. |

The lesson is exact: slice size is a dependency-design output. Local
tools must have near-zero server closure. Hosted tools should stay in
the 10-file class. Critical stateful surfaces may be large, but only
through declared dependencies.

## Current state, honestly

What already helps:

- `src/tools/` modules own manifest + execution; core dispatches
  through `src/tools/registry.ts`; `src/catalog.ts` and `src/tools.ts`
  are thin facades.
- Manifests declare price, privacy, content access, retention,
  transport and provider; `src/tool-cost.ts` fails closed on an
  unclassified tool.
- Supply chain is already auditable: exact pins, lockfile as reviewed
  artifact, license allowlist, SHA-pinned Actions, `npm audit` in CI.
- Tests are extensive (142 files) and security claims are layered in
  `SECURITY.md` and `docs/pqc.md`.

What blocks per-tool audit today:

1. **God router.** `src/index.ts` is about 3,608 lines and imports 79
   modules. It is the composition root, but route handlers and wiring
   for every surface live together, so touching one surface reviews
   like touching all.
2. **God `Env`.** `src/types.ts` exposes every D1/KV/DO binding and
   secret name to any code that receives `Env`, including tool `run`.
   Capability declaration is documentation, not construction.
3. **Split catalog truth.** Tool facts live across
   `src/tools/registry.ts`, `src/everyday-definitions.ts` (65 everyday
   definitions), `src/app-catalog.ts` web parameters,
   `src/tool-cost.ts`, `src/tool-routes.ts` and `src/seo-landings.ts`.
   Catalog count is 138 tools; only part of them are registry modules.
4. **Multi-tool files.** `src/tools/developer-pack.ts` (about 1,579
   lines) and `src/tools/everyday-hosted.ts` bundle many tools in one
   module, so one tool's slice includes its siblings.
5. **Cross-tool imports.** Examples: `wikipedia-search.ts` and
   `file-reputation.ts` import `cert-search.ts`; `text-to-pdf.ts`
   imports `markdown-to-pdf.ts`; shared helpers in `shared.ts` /
   `free-shared.ts` are legitimate only while they stay generic.
6. **UI shell inside a money unit.** `pageShell` in
   `src/payment-links.ts` makes local pages transitively import
   payment, core, router and registry code (Chinchon: 78 files).
7. **Core special-cases a tool.** `src/core.ts` imports
   `fetchTranscribeMedia` from `src/tools/transcribe-video.ts` instead
   of calling a declared preflight port.
8. **Stateful surfaces are not catalog tools.** Private channels,
   payment links, marketplace, trade, vault, projects and platform are
   large modules wired in the router, with migrations spread across
   the shared sequence. They need unit declarations just like tools.
9. **No CODEOWNERS or review scopes** existed before this change, and
   CI had no boundary check; modularity was convention, not a gate.

## Phased migration, no big rewrite

Phase 0 — declare and measure (this change). `audit/units.json` for
representative local, hosted and critical units; generator; boundary
check in CI; CODEOWNERS review scopes; this contract. No runtime
behavior change.

Phase 1 — cut the worst transitive edges. Move `pageShell` and page
CSS from `payment-links.ts` to ui-shell; re-measure Chinchon until its
closure is score logic + page + ui-shell. Extract any other shell code
living in stateful units. Success metric: local-tool closure under
15 files, zero core/money reach, known-debt entry deleted.

Phase 2 — narrow the tool context. Introduce capability-scoped ports
and a `preflight` hook; migrate `transcribe_video` first to remove the
core-to-tool import, then provider tools (`ocr_image`,
`remove_background`, `website_screenshot`, `proton_translate`,
`private_agent`). Tools stop receiving whole `Env`. Success metric:
no tool module imports `src/types.ts` for `Env`; secret binding names
in a bundle equal the manifest declaration.

Phase 3 — one manifest source. Move audit fields into `ToolManifest`;
generate everyday definitions, web parameters, routes, SEO and cost
classification as projections; split `developer-pack.ts` and
`everyday-hosted.ts` into one module per tool or declare them as
explicit multi-tool units with per-tool entry points. Register every
catalog tool and stateful surface as an audit unit. Success metric:
138/138 catalog tools have a bundle; adding a tool without a unit
fails CI.

Phase 4 — router decomposition. Split `src/index.ts` into route
modules per unit behind the same composition root; each unit owns its
routes, page and client asset. Success metric: a tool diff touches its
unit directory plus one registry line.

Phase 5 — provenance. Release artifact includes per-unit bundles,
CycloneDX SBOM from the lockfile, file hashes, core contract version and build
inputs (Node, wrangler/esbuild versions, commit). Sign the release
manifest with the receipt key family or a dedicated release key;
publish the deployed Worker version next to the commit so an auditor
can bind reviewed source to running code. Reproducible bundle check:
same commit and toolchain produce the same bundle hash, or the diff is
explained in the release notes.

## Review scopes

`.github/CODEOWNERS` maps paths to review scopes. Core, money,
migrations for shared tables, workflows and supply-chain scripts are
critical review. A tool unit is reviewed by its owner plus core review
only when capabilities, core contract, migrations on shared tables or
money reach change. Known-debt additions require the same review as a
capability increase: debt is explicit, phased and deleted, never
normalized.

## What an auditor signs

A complete per-tool audit statement names: commit, package version,
core contract version, unit id, bundle hash, capabilities reviewed,
external dependencies and licenses, migrations reviewed, tests run,
known debt accepted, and what was not verified (for example a real
wallet flow, provider behavior, or deployed-bundle equivalence). That
last line is part of the audit, not a footnote.
