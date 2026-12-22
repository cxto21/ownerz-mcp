# Ownerz PQC-ready posture (v0.32.34)

Ownerz is **PQC-ready by layer, not full PQC**. Every layer that can
prefer post-quantum today does; layers that cannot are named honestly.

## Criterion: PQC-first, never the bottleneck

Ownerz must never be the reason a user, agent, or integration cannot
move to post-quantum cryptography.

- **PQC-first.** Whenever the client and the underlying technology
  support PQC, Ownerz negotiates and uses PQC.
- **Hybrid is transition.** Classical+PQC hybrids exist for
  interoperability while peers migrate; they are not the destination.
- **Classical is a labeled fallback.** Classical-only operation is
  tolerated for real-world usability only when PQC is unavailable. It
  is explicit, named per layer in the table below, and never a silent
  downgrade from a negotiated PQC mode.
- **Crypto-agility by construction.** Every stored or signed object
  carries a versioned algorithm identifier, algorithm selection is
  negotiated rather than hardcoded, and each format has a re-wrap /
  re-sign / migration path. Adopting a new PQC standard is a version
  bump and a migration, never a product reimplementation.
- **Upstream honesty.** When a dependency (a chain, a wallet, a
  provider, a browser) is still classical, Ownerz isolates it behind
  an adapter, keeps every Ownerz-controlled layer PQC-first, and names
  the dependency as the remaining classical layer — so the dependency,
  not Ownerz, is the only thing left to upgrade.

| Layer | Today | Status |
|---|---|---|
| Visitor TLS | TLS 1.3; Cloudflare edge negotiates hybrid **X25519MLKEM768** when the client offers it | Live, client-dependent |
| Workers Web Crypto | `webcrypto_modern_algorithms` flag | Live |
| Secret Vault envelope | Client-encrypted, ciphertext-only; **PQC-first ML-KEM-768** + AES-256-GCM + HKDF-SHA-512 default, hybrid interop, classical explicit labeled opt-in, versioned alg ids, DEK rewrap migration, no silent downgrade | Live /vault + MCP |
| Hosted-memory envelope | AES-256-GCM; DEK wrapped by **ML-KEM-768 + classical master via HKDF** (v2) | Live where runtime exposes ML-KEM; v1 fallback |
| Results / mail pending / paid-file key escrow / private top-up secret | Same hybrid ML-KEM-768 envelope via `encryptResult` | Live v0.29; legacy AES-GCM records still decrypt |
| Receipts | Ed25519 **plus ML-DSA-44 co-signature** | Live where ML-DSA exists |
| Private channels / trade chat | **ML-KEM-768 envelope v3** + AES-256-GCM + HKDF-SHA-512, ciphertext-only server | PQC-first in browser above TLS; recipient derived locally from fragment secret, lazy ~32 KB module. Hybrid explicit interop, classical explicit opt-in, legacy v1/v2 readable until expiry. Bearer-link root: anyone with full link can read |
| Paid file unlock | File AES-256-GCM in browser; key escrowed in hybrid ML-KEM envelope | Declared not E2E against Ownerz |
| Username credential | ECDSA P-256 **plus optional ML-DSA-44** dual signature when browser/agent supplies it | Both required when registered; classical-only legacy names still verify |
| Sessions / API keys / ZOR / claim tokens | **SHA-512** token hashes for new tokens | Legacy SHA-256 hashes accepted on lookup, never newly issued |
| Agent auth (OAuth 2.1 / API keys) | Codes/access/refresh tokens stored as **SHA-512** hashes, short-lived, scoped, spend-capped, refresh rotation; registered scope/grant_types enforced at authorize and token (refresh only when registered, scope narrowing only); CIMD metadata fetched with manual redirect revalidation and a 64 KiB streaming cap; PKCE S256 per MCP standard (interop, classical) | OAuth preferred; `OWNERZ_API_KEY` env-var fallback |
| Token-gated channels | Shielded STRK20 threshold proof (Sepolia), periodic recheck | Classical pool cryptography; reveals threshold/timing, not address or total balance |
| Privacy Bridge | Base/Ethereum Sepolia USDC via CCTP into STRK20 private note and reverse | Testnet only; classical EVM/Starknet authentication |
| Channel @username identity | Optional verified @username, butterfly PQC-signed badge only with ML-DSA-44 dual signature | Anonymous by default; server sees the username entered a channel, content stays E2E |
| Starknet / STRK20 | ECDSA accounts, ECDH viewing keys; STARK hash-based | Classical authentication; Falcon is signature, not encryption, not used |
| Proton Mail | Hybrid OpenPGP PQC opt-in, Proton side | Proton-controlled |
| Proton Drive / Private Brain | AES-256 content, classical wrap | Local vault |

Key derivation: ML-KEM/ML-DSA keys HKDF-derived with versioned labels
from existing operator secrets. Rotating master/receipt secret rotates
PQC keys; re-wrap v2 envelopes before rotation (secret-rotation.md).
Derived-key caches are keyed by a SHA-512 fingerprint of the source
secret, so rotation takes effect inside a long-lived isolate. Envelope
fields are length-bounded before decode (ciphertext cap 32 MiB base64
chars); hosted-memory input commitments are SHA-512 for new rows
(legacy SHA-256 verified constant-time, sunset pending). Payment and
Privacy Bridge state transitions are compare-and-swap; receipt
verification fails closed when a bound transaction hash is absent.

Bounded-input posture (v0.32.34): every HTTP body is read through a
capped streaming reader (256 KiB default, 1 MiB text, 16 MiB large
tool/MCP payloads; 413 before charge); tool inputs are allowlisted
against the manifest and size/depth/node capped before hashing, DB
work or charging; provider responses are streaming-capped with
timeouts; catalog/distribution manifests, usernames, wallet and
security inputs are length-bounded before DB/RPC work and corrupt
stored rows fail closed instead of downgrading. Catalog search and
credit quotes are bounded and fail closed on a corrupt manifest
(never a silent zero or negative quote); tool modules bound work
before provider calls (linear-time extraction, rendered-page and
output caps, fixed error codes without provider/parser echo);
served pages escape and length-bound every interpolated value and
validate payment addresses and support email fail-closed; wallet
clients fail closed on fund-moving calls unless Starknet Sepolia
is positively verified. Channel member,
message and file caps are enforced atomically. Username
proof-of-possession at registration, HMAC subject hashes, EC
fingerprint lengthening and the legacy SHA-256 sunset remain open
decisions, named here rather than silently changed. The agents
explorer, Proton Translate, private-agent runtime, served web/intro
clients, ops scripts, local context agent and Sepolia contract
sources received the same bounded-input, fail-closed and
negative-vector treatment (SSRF gates, streaming provider caps,
no fallback from a malformed user key to the central key, DOM-only
rendering of untrusted values); contract source caps apply only
after a separate Sepolia redeploy, which has not happened.

Bearer tokens, honestly: API keys, OAuth access/refresh tokens and web
session cookies are classical bearer secrets. Storing only their SHA-512
hash protects them at rest in D1, but presentation is not post-quantum:
whoever holds the plaintext can use it until expiry or revocation, and
there is no sender constraint (DPoP/mTLS) yet — that is roadmap, not a
live property. Short lifetimes, scopes, spending caps, rotation and
revocation are the live mitigations. Sign-in mints no API key; keys are
created explicitly from a fresh-signature wallet session, and OAuth
grants are audience-bound to /mcp and cannot manage keys.

Honest limits: no full PQC claim. Starknet/STRK20, Proton Drive,
wallet signatures and browsers without native ML-DSA remain classical.
Hosted plaintext still transits Worker memory.
