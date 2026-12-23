# ERC-8257 registration plan

Status checked 2026-12-20. This is the public decision record for
registering Ownerz tools in the ERC-8257 Agent Tool Registry.
Research notes stay internal; only the plan and its gates land here.

**Nothing in this document authorizes registration, gas spend,
mainnet use, or a public listing.** Ownerz manifests are served
pre-registration at `/.well-known/ai-tool/<slug>.json`, and public
copy stays "pre-registration" until an onchain registration is
verified end to end.

## Decision

Register in phases, one pilot tool first, never the whole catalog
at once. ERC-8257 is a discovery and commitment layer: it binds a
creator, a manifest URI, a manifest hash, and an optional access
predicate. It is not agent identity (that is ERC-8004), not payment
settlement (the registry never handles funds), and not an
invocation protocol. Ownerz needs no new agent product to
register; it is already the tool provider. A consumer test harness
that discovers, verifies, and calls the pilot like a stranger agent
is spike tooling, not a product.

## Pilot scope

- First candidate: `website_screenshot`, a bounded stateless tool
  with a truly fixed price (5 credits, USD 0.05 reference).
- Alternative first listing: `cert_search` as discovery-only,
  pending written clarification of how absent or zero pricing is
  displayed by indexers.
- Local tools (Private Brain) are never registered: their
  endpoints are not HTTPS and cannot satisfy origin binding.
- Variable-priced, stateful, and private tools stay on prepaid
  credits until their pricing and access can be encoded honestly.

## Pricing honesty

ERC-8257 `pricing` encodes a fixed amount per invocation in a
CAIP-19 asset to a CAIP-10 recipient. Ownerz credits are variable
prepaid balances with quote-before-charge; they have no CAIP asset
and no EVM recipient that honestly represents the ledger.

- Never encode a zero amount for a paid tool, a base price as a
  fixed price, an invented credit asset, or a ceiling amount
  without verified indexer semantics and real settlement at or
  below the ceiling.
- Until a fixed-price rail is approved, omit `pricing` and carry
  the full variable model in the `io.ownerz.pricing` extension,
  with prepaid credits and quote-before-charge stated in the
  description.
- A fixed x402 price for the pilot requires its own approval:
  payTo address, facilitator, replay protection, refund and
  failure semantics, accounting, and support for accountless
  buyers. Credits remain the rail for repeat, variable, stateful,
  and private work.

## Conformance gates (offline, zero spend)

1. Final manifest hash covers the full served document with
   nothing stripped; no embedded preview hash may be mistaken for
   the onchain commitment. Cross-check with the OpenSea SDK hash
   on the exact served bytes.
2. Verifiability values stay inside the spec enums and honest:
   self-attested, standard execution, scoped retention. No TEE,
   E2EE, verifiable, or full-PQC claim from a manifest field.
3. Access declaration matches reality: an open predicate with
   endpoint-enforced OAuth/API-key and credit auth is declared
   discovery-only and never implies free invocation.
4. Tags, description length, NFC normalization, lowercase hex,
   small explicit JSON Schemas, and a version that tracks the
   real release.
5. Manifest freshness runbook: any manifest change recomputes the
   hash, updates onchain metadata, and re-verifies the indexer
   before public copy changes.

## Creator wallet, chain, images, terms

- The registry creator is immutable and is the only account that
  can update metadata or deregister. Creator custody, backup, and
  update signing are explicit owner decisions. Creator, x402
  payTo, and any future ERC-8004 holder are separate roles and
  separate addresses unless explicitly decided otherwise; none is
  the Starknet escrow beneficiary, which stays server-side only.
- Recommended pilot chain: Base, for SDK support, x402 USDC, and
  cheap manifest updates. Registry address, name, version, and
  bytecode are re-verified fresh before any transaction; the spec
  is Draft and the reference registry is pre-beta, so
  re-registration risk is priced into the pilot scope.
- Images use original Ownerz assets only: square butterfly icon
  for `image`, true 16:9 featured art for `featuredImage`. The
  1200x630 social OG card is not 16:9 and is reused only if its
  exact art is approved for the registry. Images are visually
  approved before the manifest hash is frozen.
- Production terms and a real support contact are published
  before a public listing; lab-preview terms do not cover a paid
  public rail. Legal review precedes real value movement.

## Zero-spend spike

No testnet registry is assumed. The spike is local and read-only:

1. SDK validate, hash, and register dry-run against the frozen
   pilot manifest; record SDK version, exact bytes, and hash.
2. Local fork lifecycle: deploy the reference registry, register,
   run the four consumer checks (fetch, origin binding, JCS hash,
   creator binding), update metadata, deregister.
3. Consumer harness invocation attempts: unauthenticated, with
   credits, and failure modes, asserting honest errors and no
   double-charge path.
4. Written indexer questions on absent-pricing display,
   discovery-only access, and ceiling semantics.
5. Gas simulation for register, update, and deregister, presented
   as a budget before any approval request.

## Approval checklist

Registration proceeds only with explicit approval naming the
pilot tool, creator address and custody, chain and registry,
gas budget, pricing model and payTo if any, approved images,
published terms and support, access wording, and legal review.
After registration, the canonical tool reference is published in
Ownerz discovery surfaces only after independent verification of
the onchain record, manifest hash, creator binding, and indexer
display.

## Audit 2026-12-21: why tools show "not registered onchain"

Correct, not a bug: no Ownerz tool has been registered anywhere.
ERC-8257 targets EVM chains; no Starknet registry exists, so the
Starknet side can only be discovery over manifests. Registration
would happen in the EVM ToolRegistry
`0x265BB2DBFC0A8165C9A1941Eb1372F349baD2cf1` (name `ToolRegistry`,
version `0.2`), verified live 2026-12-21 on Base (toolCount 1104),
Ethereum (263) and Base Sepolia testnet (4). External tools in
`/tools` are read from that registry and are not verified by Ownerz.

What was wrong or missing in our own manifests, fixed 2026-12-21:

- `creatorAddress` is a required manifest field; without it the
  manifest is not yet valid ERC-8257, not merely unregistered.
- The embedded `previewHash` excludes itself and must never be the
  onchain `manifestHash`; the registrable hash is keccak256 of the
  JCS form of the full served manifest, previewHash included.
  `buildErc8257Manifest` now returns that as `manifestHash`.
- `verifiability` values outside the spec enums (`local`,
  `user-owned`, `source-available`) were replaced/omitted.
- Manifest `version` tracks the Worker release, so every deploy
  changes every manifest hash. Before registering, freeze the
  manifest version per tool or budget an `updateToolMetadata`
  transaction per release; registering all tools at once multiplies
  this by the catalog size. Pilot one tool first.

## Exact testnet registration path (no mainnet spend)

1. Owner picks the pilot (`website_screenshot` fixed price, or
   `cert_search` discovery-only) and an EVM creator wallet with
   custody/backup decided. Creator is immutable and must equal
   manifest `creatorAddress` (lowercase) and `msg.sender`. It is
   not the Starknet wallet, escrow, or x402 payTo.
2. Owner approves icon/featured images visually; terms/support
   URLs are already live.
3. Pricing decision: omit `pricing` (spec: no pricing information,
   not free; verify indexer display) or approve fixed x402 testnet
   pricing (screenshot: amount `50000`, Base Sepolia USDC,
   separate payTo, facilitator, replay/refund semantics). Never
   encode variable credits as a fixed amount.
4. Access decision: `accessPredicate = address(0)` (open) with
   endpoint-enforced auth/credits declared in the manifest, or a
   predicate contract. Open predicate never means free invocation.
5. Freeze the pilot manifest (stable version), serve it at
   `/.well-known/ai-tool/<slug>.json`, compute
   `manifestHash = keccak256(JCS(full served manifest))`.
6. From the creator wallet on Base Sepolia, call
   `registerTool(metadataURI, manifestHash, accessPredicate)` on
   the registry above with testnet gas only.
7. Verify the four consumer checks (fetch, origin binding, JCS
   hash, creator binding), the indexer/explorer display, and a
   stranger-agent invocation; then test `updateToolMetadata` and
   `deregisterTool` on testnet.
8. Only after that, ask for explicit mainnet approval naming
   chain (Base recommended), tool, creator, gas budget simulated
   fresh, pricing/payTo, images, terms/support, and legal review.
