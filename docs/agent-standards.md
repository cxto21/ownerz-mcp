# Agent standards: decisions and roadmap

Status checked 2026-12-20. This document is the decision record
for agent-economy standards: what Ownerz adopts, what it defers,
and what gates must clear before any of it goes live. Research
notes stay internal; only decisions and roadmap land here.

**Nothing in this document authorizes registration, settlement,
mainnet use, gas spend, or a public listing.** Ownerz today is a
Sepolia/testnet lab: prepaid credits topped up through the Ownerz
Checkout escrow on Starknet Sepolia (public or private STRK20),
OAuth 2.1 / API-key agent auth, MCP + HTTP parity, signed receipts.
Every standard below is evaluated against that reality, not against
a roadmap fantasy.

## Summary

| Standard | Layer | Fit for Ownerz | State today |
| --- | --- | --- | --- |
| MCP OAuth 2.1 | Agent authorization | Preferred human/hosted path; API keys stay the headless fallback | In implementation |
| x402 v2 | Per-request payment over HTTP 402 | Accountless second rail for stateless tools only; credits stay the canonical ledger | Adapter gated, no settlement |
| ERC-8004 | Agent identity, reputation, validation registries | Offchain registration file now; no registration, reputation off, no validation claims | Not registered |
| ERC-8257 | Onchain registry of agent tools | Discovery only until pricing is truthful; one-tool pilot later | Manifests pre-registration |
| ERC-8137 | — | Not a standard; do not cite or build on it. Watch EIL instead | Closed |

Decisions in one line each: OAuth for people, keys for machines;
x402 for strangers, credits for accounts; ERC-8004/8257 for
discovery, never as trust or pricing truth; ERC-8137 dropped.

## MCP OAuth 2.1 — authorization decision

- OAuth is the human/hosted path (URL-only setup, wallet sign-in,
  consent); API keys remain the headless path for scripts and CI.
  Both map to one principal and one policy engine: scopes, spend
  cap, expiry, revocation, audit.
- Client ID Metadata Documents first, Dynamic Client Registration
  as a rate-limited fallback while major clients still need it,
  pre-registration as escape hatch.
- Opaque reference tokens hashed with SHA-512 at rest, not JWTs:
  instant revocation and cap changes, and no public-key signature
  to forge. Access tokens short-lived; refresh tokens rotate with
  reuse detection; revocation endpoint required.
- Scopes name capabilities; the spend cap lives in a server-side
  grant set on the consent screen (presets, never unlimited by
  default, per-call maximum, expiry, plain-language scopes, client
  domain and redirect host shown against phishing).
- API keys are referenced as `OWNERZ_API_KEY` from an environment
  variable or secret store, with per-client snippets — variable
  syntax differs per client and copy-paste breaks silently. Never
  a literal key in a committed config or in chat.
- One canonical resource URL and one issuer, exact strings;
  changing them later forces re-registration and re-consent.

## x402 v2 — payment inside the HTTP exchange

### What it is

x402 turns HTTP `402 Payment Required` into a machine payment
negotiation. In v2 the server answers `402` with a base64
`PaymentRequired` object in the `PAYMENT-REQUIRED` header listing
`accepts` options (scheme, CAIP-2 network, amount, asset, payee).
The client signs a `PaymentPayload` (for USDC, an EIP-3009 transfer
authorization) and retries with `PAYMENT-SIGNATURE`. The server
verifies locally or through a **facilitator** (`POST /verify`,
read-only), does the work, settles (`POST /settle`), and returns
`200` with a `PAYMENT-RESPONSE` settlement header. Schemes include
`exact` (fixed amount), `upto` (authorize a cap, settle actual
usage), and `batch-settlement` (escrow plus offchain vouchers
redeemed onchain in batches). The facilitator cannot divert funds:
the payer's signature fixes recipient and amount; it can only
refuse or delay. No account, no card, no subscription — the payment
is part of the request. That is exactly the shape an autonomous
agent with a wallet wants.

### How it fits Ownerz

Ownerz already charges per tool run, but through prepaid credits:
quote, reserve, settle or refund exactly once, signed receipt.
Credits exist for a reason — most Ownerz tools are priced by size
(per 100 KB, per megapixel, per 5,000 characters), and a fixed
per-call price would either overcharge small inputs or lose money
on large ones. x402 `exact` cannot express that; `upto` and
`batch-settlement` get closer but add facilitator and accounting
complexity.

The honest fit is a **second rail, not a replacement**:

- Stateless tools only. Anything needing identity, state, or
  escrow — payment links, private channels, paid file unlock,
  hosted memory, badges, ZOR sessions — stays on credits.
- `exact` for fixed prices; `upto` is the central fit for
  size-priced tools (authorize the quoted maximum, settle the
  measured amount). `batch-settlement` only if repeat volume
  justifies operating channels.
- Coexistence rule: an authenticated request (OAuth or API key)
  pays with credits; x402 applies only unauthenticated. Never
  double-charge.
- Execution precedes settlement, so a durable state machine
  (verified / executed / settled / pending / failed), idempotency
  by payment identifier, and no settlement on tool failure are
  required before any live rail. Price floor: facilitator fees
  make sub-2-credit calls uneconomic.

Privacy honesty: an x402 payment is a public EVM transfer. It does
not have STRK20's shielded payer. Ownerz copy must never imply
x402 calls are private; the private rail remains STRK20 top-up
into credits. PQC honesty: EIP-712/EIP-3009 signatures are
classical ECDSA, like Starknet wallet signatures today. x402 adds
no PQC property and removes none; the receipt Ownerz returns for
an x402-paid run can still be dual-signed Ed25519 + ML-DSA-44.

### What is already built

`src/distribution.ts` contains a gated x402 v2 adapter:
`buildX402Challenge` builds an `exact` challenge for Base Sepolia
or Base, and `verifyX402Payload` checks challenge binding,
EIP-3009 recipient/value/window/nonce, and returns a replay key.
Hard gates: `enabled` must be explicitly true, Base mainnet
additionally requires `mainnetApproved`, and a `payTo` plus a
positive fixed atomic price are required. Verification never
settles; results are explicitly `structurally_valid_not_settled`
or `facilitator_verified_not_settled`. Structural verification
does not prove the signature or the payer balance, and no paid
tool may execute from structural verification alone.

### Gates before x402 goes live

1. Explicit approval of network, `payTo` address, and the fixed
   price per tool offered on this rail. `payTo` is a public EVM
   address by design; it must never be confused with the
   server-side-only Starknet escrow beneficiary.
2. A chosen facilitator (or direct settlement) with known fees,
   and facilitator credentials kept server-side only.
3. Persistent replay storage keyed by replay key and authorization
   nonce, plus idempotency binding between payment, request-body
   hash, job, and receipt — the same exactly-once discipline the
   credit ledger already enforces.
4. Failure semantics: settlement succeeds but execution fails
   (refund path), execution succeeds but settlement is pending
   (`settlement_pending` is a real facilitator state), and abuse
   limits per payer.
5. Accounting, tax/invoice treatment, terms, and support for a
   rail where the buyer has no account.
6. Base Sepolia end-to-end tests first. Mainnet is a separate,
   explicit approval, with legal review, per `AGENTS.md`.

## ERC-8004 — Trustless Agents

### What it is

ERC-8004 (draft, created 2025-08-13) is a discovery and trust
layer for agents that transact across organizational boundaries
without pre-existing trust. Three per-chain singleton registries:

- **Identity Registry** — an ERC-721 with URIStorage. Each agent
  gets an `agentId` and an `agentURI` resolving to a registration
  file listing its services (MCP, A2A, ENS, DID, wallets). The
  global handle is `{namespace}:{chainId}:{identityRegistry}`.
- **Reputation Registry** — clients post signed feedback (fixed
  point value, tags, optional offchain file with keccak256 hash).
  Scoring and aggregation happen onchain for composability and
  offchain for sophistication.
- **Validation Registry** — generic hooks to request and record
  independent checks: stake-secured re-execution, zkML proofs,
  TEE oracles, trusted judges, returning a 0–100 score.

Payments are explicitly orthogonal: ERC-8004 says who an agent is
and why a counterparty might trust it; x402 or credits move the
money. Reference registries are deployed on Ethereum mainnet and
testnets, but the ERC itself is still **Draft** — a deployed
reference implementation is not a finalized standard, and the
interfaces can still change.

Signal quality warning: early empirical reads of live deployments
report that only a small fraction of registrations expose a valid
registration file and that most feedback comes from coordinated
Sybil reviewers. Reputation as currently used is not yet a trust
signal anyone should price risk on. The spec itself is honest
about this: it standardizes the record format, not Sybil
resistance.

### How it fits Ownerz

Ownerz is a tool service agents call, which is precisely the
"agent" ERC-8004 wants discoverable. The registration file maps
cleanly onto surfaces Ownerz already serves: MCP endpoint,
`llms.txt`, `/.well-known/ownerz.json`, agent skill, pricing,
privacy declarations. Preparing that file offchain is cheap and
useful even before any registration.

Decision: prepare the registration file offchain
(`/.well-known/agent-registration.json`, no invented `agentId`,
`supportedTrust: []`, payment support declared false until x402
settles, only real services listed), register nothing yet.
Reputation stays off; if it ever turns on, feedback must bind to
a signed-receipt hash with an allowlist of reviewers, and no
unfiltered summary score is ever displayed. Validation: do not
build on it while the spec is under revision. ERC-8004 identity
is never mapped to private usernames or soulbound badges — the
properties are opposite (public transferable EVM token vs private
bearer credential / non-transferable Starknet badge).

Where it does not fit yet:

- **Identity as a transferable ERC-721** is a branding and
  custody decision, not a technical one. Whoever holds the token
  owns the agent entry. That needs an explicit owner decision
  about which EVM wallet holds it — the same class of decision
  as the ERC-8257 creator address, and it must not be improvised.
- **Reputation** would only be honest if feedback is bound to
  real paid work. Ownerz already issues signed receipts per run;
  a feedback flow that references receipt hashes would be
  stronger than open Sybil feedback, but building it before
  there is repeat external usage is theater.
- **Validation** needs a validator that means something:
  re-executing a deterministic tool (PDF extraction, redaction)
  is plausible; attesting hosted plaintext handling is not
  something a TEE oracle can honestly claim for the current
  Worker. No validation claims until the mechanism is real.

Privacy honesty: registering links Ownerz publicly to an EVM
address and an endpoint. That is fine for a public service and
must stay separate from user privacy: no user wallet, channel,
or payment data ever belongs in a registration file or feedback
record.

### Gates before ERC-8004 registration

1. Explicit approval of the EVM wallet that will hold the
   identity token, the chain, and the gas spend. Testnet first.
2. Registration file prepared and served from the canonical
   domain, with endpoints that are actually live.
3. A decision on reputation: off by default; if enabled, feedback
   bound to signed-receipt evidence, with Sybil limits stated
   honestly in public copy.
4. No validation-registry claims until a real validator exists.
5. Re-check draft status and registry addresses at registration
   time; do not hardcode addresses from secondary sources.

## ERC-8257 — Agent Tool Registry

### What it is

ERC-8257 (draft) defines a permissionless onchain registry for AI
agent tools. A tool is a single-purpose HTTPS endpoint with a JSON
Schema interface, described by a manifest served at
`/.well-known/ai-tool/<slug>.json` **on the endpoint's own
origin**. Registration calls `registerTool` with the manifest URI
and the keccak256 hash of its JCS-canonicalized (RFC 8785) form;
the registry assigns a `toolId` scoped to
`(chainId, registryAddress)`. Consumers fetch the manifest,
verify the hash against the onchain commitment, check access
through an optional `IAccessPredicate` contract (NFT ownership,
subscription, pay-per-call, composites), and invoke. The manifest
carries name, description, endpoint, input/output schemas,
creator address, version, images, tags, protocol-agnostic pricing
hints (CAIP-19 asset, CAIP-10 recipient), access hints, and a
verifiability block. The registry never handles funds; the
endpoint enforces payment. It targets EVM chains.

### How it fits Ownerz

This is the closest standard to what Ownerz already is. Every
Ownerz tool already has a manifest (price, privacy level,
plaintext access, retention, provider, schemas), and the
distribution layer was built for this shape:

- `buildErc8257Manifest` emits the v1 type, endpoint, schemas,
  tags, square icon and 16:9 featured image, and an honest
  self-attested verifiability block, with Ownerz-specific access,
  privacy, and variable credit pricing namespaced under
  `io.ownerz.*`.
- Manifests are served pre-registration at
  `/.well-known/ai-tool/<slug>.json`, and the preview hash
  commits to the exact served JSON, verified against the live
  route. No fake `creatorAddress` is emitted while the EVM
  creator wallet is unapproved; that absence is an explicit
  registration blocker, not a gap to paper over.
- The one structural mismatch is pricing: the spec deliberately
  encodes only fixed per-invocation amounts; variable pricing is
  an endpoint concern. Never fake it (no invented credit asset,
  no zero amount, no base price dressed as fixed). Decision:
  omit `pricing` and carry the full model under `io.ownerz.*`
  now; fixed bounded tiers for a one-tool pilot later; an
  `x402-upto` ceiling only with written semantics confirmation
  plus real settlement at or below the ceiling.
- An access predicate cannot see the credit ledger, OAuth scopes,
  or Starknet identity, and its account parameter is advisory.
  Open predicate plus endpoint-enforced auth is defensible only
  as declared discovery-only.

That mismatch is also the strategic point: ERC-8257 is where
agents discover tools, and x402 is how they pay for one call
without an account. The two standards compose, and Ownerz's
credit system remains the rail for repeat, variable, and private
work. Registering a small set of fixed-price tools first (not the
whole catalog) keeps the listing truthful and the support surface
bounded.

### Gates before ERC-8257 registration

1. Approved EVM creator address (it must match `creatorAddress`
   in the manifest and the `registerTool` caller), registry
   chain, and gas spend. Testnet registration first.
2. Pricing decision per listed tool: fixed x402 price approved,
   or verified prepaid-credit acceptance by the registry/indexer.
3. Access-predicate decision: open access (`address(0)`) with
   endpoint-enforced payment, or a predicate contract — with the
   understanding that a predicate is public and must never gate
   on private user data.
4. Approved icon/featured images (original Ownerz assets only),
   public terms, support contact, and endpoint/domain stability.
5. Manifest hash recomputed over the final served bytes and
   verified onchain after registration; public copy stays
   "pre-registration" until that verification passes.

## ERC-8137 — closed, not a standard

ERC-8137 is not a standard and must not be cited or built on:
the number was assigned in a pull request that was closed after
the named authors disavowed authorship. The real work behind the
name is EIL (Ethereum Interoperability Layer): multichain
ERC-4337 operations under one signature, liquidity providers
fronting execution against stake, L1 fraud-proof arbitration.
Ownerz watches EIL only; it becomes relevant if an EVM/x402 rail
exists and buyers hold funds across chains. Its cryptography is
classical; never market it as PQC.

## Roadmap

Sequenced by closeness and honesty, not by hype. Each step is
independently gated; none implies the next.

1. **Now:** ship MCP OAuth 2.1 with consent caps and the
   connected-agents surface; keep ERC-8257 manifests served
   pre-registration; prepare the ERC-8004 registration file
   offchain; keep the x402 adapter gated.
2. **Testnet proofs (zero spend):** x402 spike on Base Sepolia
   (`exact` fixed tools + `upto` one variable tool, HTTP then
   MCP, rejection checklist, flag off); ERC-8257 conformance
   dry-run (validate, verify, hash) and indexer questions;
   ERC-8004 testnet registration only after the holder-wallet
   decision.
3. **Decision point:** EVM wallet set (creator / holder / payTo,
   decided together), chain, fixed prices, facilitator, consent
   cap presets, scope taxonomy, terms, support, images, legal
   review. Product and legal decisions, not engineering ones.
4. **Mainnet, only with explicit approval naming chain, registry,
   tool, wallet, and budget:** one-tool ERC-8257 pilot, x402
   pilot with small caps, ERC-8004 identity. Credits remain the
   rail for variable, repeat, stateful, and private (STRK20)
   work.
5. **Later, only with evidence:** x402 `batch-settlement`,
   receipt-bound reputation, validation attestations for
   deterministic tools, EIL crosschain payment.

## Non-negotiables

- No registration, settlement, or mainnet use without explicit
  approval of wallet, chain, price, and gas, plus legal review
  for anything that moves real value.
- Public copy names the exact state: pre-registration, testnet,
  structurally verified not settled. Never "live on ERC-8257",
  "x402 enabled", or "trustless" before it is literally true.
- No user data onchain: no user wallets, channel metadata,
  payment-link details, or content in manifests, registration
  files, feedback, or predicates.
- The Starknet escrow beneficiary stays server-side only; any
  EVM `payTo`/creator address is a separate, deliberately public
  address.
- PQC claims stay per layer. These standards are classical
  ECDSA/keccak systems today; Ownerz's PQC-ready layers (hybrid
  TLS, ML-KEM envelopes, ML-DSA receipt co-signatures) are
  unaffected and must not be marketed as properties of the
  standards themselves.
- Commit and push before deploying; verify on
  ownerz.naiamstudio.com in a fresh session.

## Sources

Checked 2026-12-20; re-verify status and addresses before acting
on any of this, as all four are moving targets.

- x402 v2 specification:
  https://github.com/coinbase/x402/blob/main/specs/x402-specification-v2.md
- ERC-8004 Trustless Agents:
  https://eips.ethereum.org/EIPS/eip-8004
- ERC-8257 Agent Tool Registry:
  https://docs.opensea.io/docs/agent-tool-registry and
  https://docs.opensea.io/docs/tool-manifest
- EIL (watch item replacing ERC-8137):
  https://blog.ethereum.org/2025/11/18/eil
- Ownerz implementation state: `src/distribution.ts`,
  `docs/context/payments-distribution.md`, `docs/pqc.md`,
  `AGENTS.md`.
