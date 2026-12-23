# Ownerz — Agent and Engineering Standards

Ownerz is **PQC-ready by layer and agent-native by design**. Every
change is judged against both. This file is the standard for humans
and coding agents working in this repository.

## Language

- All code, comments, documentation, commit messages, public copy,
  error messages, and repository files are in **commercial English**.
  No language mixing inside a deliverable.
- Product copy is honest and literal. Never claim a property
  ("every screen", "full PQC", "end-to-end", "anonymous") that is
  not true for the exact surface it describes.

## PQC-ready standard

Migrate everything that can be post-quantum today; name honestly
what cannot. See `docs/pqc.md` and `SECURITY.md` for the live layer table and cryptography declaration.

**Criterion: PQC-first, never the bottleneck.** Ownerz must never be
the reason a user, agent, or integration cannot move to post-quantum
cryptography. Whenever the client and the underlying technology
support PQC, use PQC. Hybrid classical+PQC is a transition and
interoperability mode, not the destination. Classical-only operation
is a fallback for real-world usability only when PQC is unavailable,
and it must be explicit, labeled per layer, and never a silent
downgrade. New features ship PQC-ready from day one: negotiated
algorithm selection, versioned algorithm identifiers on every stored
or signed object, and a re-wrap / re-sign / migration path, so moving
to PQC never requires reimplementing the product. When an upstream
dependency is still classical, isolate it behind an adapter, name it
honestly, and keep every Ownerz-controlled layer PQC-first so the
dependency — not Ownerz — is the only thing left to upgrade.

- **Transport:** TLS 1.3; prefer hybrid X25519MLKEM768 key exchange
  wherever the platform negotiates it. Never force a PQC-only mode
  that breaks non-PQC peers without an explicit product decision.
- **Symmetric:** AES-256-GCM only. AES-256 is PQ-resistant
  (Grover ~2^128); do not downgrade to AES-128.
- **Key establishment / envelope wrap:** PQC-first ML-KEM-768 via
  HKDF-SHA-512 wherever the client supports it; hybrid X25519 +
  ML-KEM-768 only as a labeled transition/interop mode; classical
  only as explicit labeled opt-in, never a silent downgrade. Version
  every envelope with its algorithm id; legacy records must still
  decrypt and rewrap without re-encrypting payloads.
- **Signatures:** dual-sign Ed25519 + ML-DSA-44 where the runtime
  supports it. Falcon is a signature scheme, never encryption.
- **Hashes:** SHA-512 (or SHA-384) for new token hashes, verifiers,
  fingerprints, and content commitments. SHA-256 only for legacy
  lookup compatibility and interop formats that require it
  (e.g. PKCE S256, existing HKDF derivations whose change would
  orphan stored data). Never issue new SHA-256 token hashes.
- **KDF:** HKDF-SHA-512 for new derivations, with versioned,
  domain-separated labels. Changing an existing derivation requires
  a migration path, not a silent swap.
- **OAuth / tokens:** authorization codes, access tokens, and
  refresh tokens are stored only as SHA-512 hashes, are short-lived,
  scoped, spend-capped, and revocable; refresh tokens rotate.
  PKCE S256 is required by the OAuth/MCP standard (interop), and is
  documented as classical, not PQC.
- **Honest limits:** Starknet/STRK20 authentication, wallet
  signatures, Proton Drive wrapping, and browsers without native
  ML-DSA remain classical. Say so per layer. Never claim full PQC.
- **Crypto-agility:** every stored cryptographic object carries an
  algorithm/version marker so it can be re-wrapped or re-signed
  when standards move.

## Agent-native standard

- **MCP first, HTTP parity.** Every capability is a catalog tool
  with a manifest: price, privacy level, plaintext access,
  retention, transport, provider, input/output schema. The web UI
  is a thin client over the same core, never a separate logic path.
- **Discovery:** `llms.txt`, `/agent-install.md`, `auth.md`,
  `/.well-known/ownerz.json`, agent-skills index, and OpenAPI stay
  current with every release. If a tool ships, its discovery entry
  ships in the same change.
- **Auth for agents:** OAuth 2.1 (MCP authorization standard) is
  the preferred path: URL-only setup, wallet sign-in, consent with
  scopes and spend cap, short-lived tokens. API keys remain the
  fallback for scripts/CI and are referenced as `OWNERZ_API_KEY`
  from an environment variable or secret store — never pasted into
  a committed config file, never shared in chat.
- **Quote before charge.** Reserve, settle, or refund exactly once.
  Idempotency keys are scoped to the account and reject changed
  input. Size is validated before reserving credits or calling a
  provider, so no tool can cost more than it charges.
- **Bounded everything:** any list, log, activity feed, or UI
  surface that can grow is capped and paginated. Tokenomics caps
  are atomic in D1, per account and global.
- **Capabilities are tools, navbar is product navigation.** New
  features enter the unified catalog as tool cards with their own
  parameters in a popup workspace; they never become navbar items.
  One identical sticky navbar on every route.
- **Receipts:** every paid run returns a signed receipt
  (Ed25519 + ML-DSA-44) with hashes only, never content.

## Privacy and safety non-negotiables

- Never log file content, extracted text, API keys, OAuth tokens,
  wallet signatures, or private keys.
- Declare the privacy level of every tool. Never claim sandbox
  plaintext processing is end-to-end encrypted. Hosted tools see
  plaintext in Worker memory; private channels are ciphertext-only.
- Ownerz never asks for a user's STRK20 viewing key, Proton
  password/session, or wallet private key. Private Brain local
  tools run over a user-owned vault.
- Payment links and paid file unlocks pay out to the creator/seller
  address via escrow; they never credit Ownerz credits. Top-ups
  credit credits exactly once after on-chain verification.
- No database transaction stays open during tool execution or
  Starknet RPC calls.
- Use original Ownerz branding assets. Do not reinvent the logo.
  Title: "Ownerz - Post Quantum Sovereign".

**Criterion: network-view purity (owner, 2026-12-22).** When MAINNET
is selected, nothing Sepolia/testnet-related is visible anywhere;
when Sepolia is selected, nothing mainnet-related is visible. The
only exceptions are the network selector control itself and
object-bound pages (sign/channel/claim) that must name the object's
network for signing safety. Legal pages are not exempt. Guarded by
`tests/network-view-purity.test.ts`; the client filter lives in
`src/network-view.ts`.

## Delivery standard

- **Commit and push before deploying, never deploy direct.**
  Progress lives in the repository first.
- Verify on the exact public domain (ownerz.naiamstudio.com), not
  only on workers.dev, and in a fresh session.
- Typecheck clean and the full test suite green before deploy.
  New behavior ships with tests, including cross-tool state
  isolation in the web app.
- Cloudflare stays on the free/testnet tier on purpose while
  developing; do not activate paid features without an explicit
  decision. Mainnet is open (explicit owner approval 2026-12-22, operator
  Exponencial INC SAS) with low caps (USD 10/20/200) and kill
  switches; raising caps requires explicit approval.
- Third-party code/assets only with a verified commercial license;
  keep required attribution in `THIRD_PARTY_NOTICES.md`.

## Supply-chain and reliability standard

Modeled on the Starknet L1 PQC best practices: minimal scope,
scheme agility per surface, known-answer and negative test vectors,
constant-time secret comparison, bounded inputs, and a supply-chain
gate that fails closed.

- **Exact pins only.** Every direct dependency is pinned to an exact
  version (no `^`, `~`, `latest`, ranges, tags, or URL specifiers);
  GitHub Actions are pinned by commit SHA with the release tag in a
  trailing comment. `package-lock.json` is the reviewed artifact:
  its root name, version, and specifiers stay in sync with
  `package.json`, and a version bump updates both in the same change.
- **Gate in CI.** `npm run check:supply-chain`
  (`scripts/supply-chain-check.mjs`) enforces exact pins, lockfile
  sync, a permissive-license allowlist, and a reviewed install-script
  list; CI also runs `npm audit --audit-level=high`. A new license or
  install script enters only as a written, scoped exception in that
  script, with the reason recorded there.
- **Docs in the same change.** Behavior, scheme, or surface changes
  update `docs/pqc.md`, discovery files, and this standard in the
  same commit, never as a follow-up. A claim that is not yet true in
  code does not ship in docs.
- **Negative vectors.** Crypto and auth changes ship known-answer
  fixtures plus negative vectors (wrong length, wrong version,
  tampered tag, replay) that must fail closed; CI must not pass
  without the PQC paths actually exercised.
- **Reliability checklist before deploy:** typecheck clean, full
  suite green, supply-chain gate green, commit and push first,
  deploy, then verify health and the changed surface on
  ownerz.naiamstudio.com in a fresh session. State plainly what was
  not verified (for example, a real wallet flow) instead of implying
  full coverage.

## Evidence and deployment truth standard

- **One truth sheet.** Deployed contract addresses, class hashes,
  owners, network, and known drift live in exactly one canonical
  document (`docs/evidence-and-truth-sheet.md`). READMEs and product
  copy link to it instead of repeating values that go stale. A deploy
  that changes any of them updates the truth sheet in the same change.
- **Status is a table, not prose.** Every surface declares one of:
  complete, rehearsed on testnet, pending, or blocked, with the
  blocker named (audit, legal, provider, owner decision). "Live"
  without the network and verification method is not a status.
- **Known limitations next to claims.** Each privacy/security claim
  ships with its known limitation, mitigation, and the value/network
  cap recommended until it is verified. Unaudited surfaces say so
  before their feature list, not after.
- **Examples prove one thing.** Every example, demo, or eval states
  in one line what it proves and produces a checkable artifact
  (signed receipt, hash, transcript) — not only a screenshot.
- **Deterministic preflight before judgment.** Review/audit skills
  and agent flows run a scripted, reproducible preflight first and
  gate findings on it, so false positives are filtered by checks,
  not by model confidence.
- **Signer boundary.** Direct private keys are local-development
  only. Any production signing (escrow release, operator actions)
  sits behind an explicit, separate boundary with a rotation
  runbook; the Worker never holds a key that can move user funds
  beyond its documented escrow role.
- **Zero custom cryptography.** Primitives come from audited,
  exact-pinned libraries; each crypto dependency is listed with
  version, purpose, and audit status. A known vulnerability in a
  dependency class becomes a regression check, not a comment.
- **Reproducible installs.** Toolchain versions are pinned and
  verifiable with one command; skill/tool installs document a
  pinned-ref path, not only "latest".
- **Test taxonomy by intent.** Security, end-to-end, unit, and
  integration suites stay separately runnable; cross-implementation
  vectors are regenerated by script before any deploy artifact that
  depends on them changes.

## Privacy-rail preflight standard

- **Build-only preflight before any signature.** Every privacy flow
  validates chain, contract roles, token/decimals, shielded balance
  plus pool fee, and note maturity before the wallet is asked to
  sign; where the wallet supports it, simulate before proving.
  `npm run check:privacy-preflight` is the offline half: it
  cross-checks configured addresses/flags against compiled constants
  and the truth sheet in CI, sends nothing, and lists what it skipped
  (RPC class checks, wallet balance/nonce) instead of implying
  coverage. A skipped check is a named human/E2E step, never a pass.
- **Pending is not spendable.** Shielded value has states (pending
  until mature/rolled over, then current). Copy and preflight name
  the state and the wait; public balance never counts for a private
  rail, and the pool fee is quoted as its own shielded requirement.
- **Emergency exit is a named path.** Every shielded surface
  documents how the user exits alone (unshield/withdraw to their own
  address) without Ownerz cooperation, and what that exit reveals
  (amount and timing at the edge).
- **Errors normalize to code + hint.** Wallet/provider failures map
  to a stable code and one human next step ("shield X, wait ~10
  blocks, retry; no funds moved"); raw provider strings never reach
  the user, and diagnostics never include keys, viewing material,
  or full calldata.
- **No credential in committed config.** RPC URLs, deployment
  records, and examples carry no API keys or tokens; a key that
  lands in a repo is treated as leaked and rotated, not just
  removed. Private keys never persist in browser storage in
  plaintext; the wallet holds viewing/signing material.
