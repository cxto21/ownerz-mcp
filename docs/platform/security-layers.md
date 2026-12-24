# Security layers

Ownerz is **PQC-ready by layer, not full PQC**. Every layer that can
prefer post-quantum cryptography today does; layers that cannot are
named honestly. Mini-app copy must match this table layer by layer:
a checkbox below is the strongest claim allowed for that layer, and
no surface may borrow a checkbox from another layer.

Criterion: **PQC-first, never the bottleneck.** Whenever the client
and the underlying technology support PQC, Ownerz negotiates and
uses it. Hybrid classical+PQC is a transition and interoperability
mode, not the destination. Classical-only operation is a labeled
fallback for when PQC is unavailable, never a silent downgrade.
Every stored or signed object carries a versioned algorithm
identifier and a re-wrap / re-sign path, so adopting a new standard
is a version bump, not a reimplementation. When an upstream
dependency is still classical, it sits behind an adapter and is
named as the remaining classical layer.

## The checkbox table

- [x] **Transport:** TLS 1.3; hybrid **X25519MLKEM768** key exchange
  when the client and the Cloudflare edge negotiate it. Certificates
  are classical, and a client that does not offer the hybrid gets
  classical TLS 1.3. Claim: "hybrid post-quantum TLS when negotiated",
  never "post-quantum transport" unqualified.
- [x] **Secret Vault envelope:** client-encrypted, ciphertext-only
  server; default **ML-KEM-768 + HKDF-SHA-512 + AES-256-GCM**,
  hybrid X25519+ML-KEM-768 for interop, classical X25519 only as
  explicit labeled opt-in. Versioned algorithm ids, DEK rewrap
  migration, no silent downgrade.
- [x] **Private channels and trade chat:** per-message
  **ML-KEM-768 wrap + HKDF-SHA-512 + AES-256-GCM**, ciphertext-only
  server, key in the URL fragment. Hybrid and classical modes are
  explicit selections; legacy envelopes stay readable until expiry.
  Limit: the full link is the key; anyone holding it can read. The
  server still sees channel existence, member count, message sizes,
  and timing.
- [x] **Hosted data at rest** (results, hosted memory, paid-file key
  escrow): fresh AES-256-GCM data key, wrap is **ML-KEM-768 +
  classical master via HKDF** where the runtime supports ML-KEM,
  legacy envelope readable until expiry or re-wrap. Limit: hosted
  tools see plaintext in Worker memory during execution. That is
  operational confidentiality, not end-to-end encryption.
- [x] **Receipts:** **Ed25519 + ML-DSA-44 co-signature** over the
  same payload where the runtime supports ML-DSA-44, persisted and
  returned on retrieval. Hash-only fallback is SHA-512.
- [x] **Username credential:** proof of possession over a single-use
  challenge; **ECDSA P-256** always, **ML-DSA-44** additionally
  required when a dual credential is registered. Classical-only
  legacy names still verify, and render as "verified", not
  "PQC-signed".
- [x] **Token storage:** sessions, API keys, and OAuth codes/access/
  refresh tokens are stored only as **SHA-512** hashes; new hashes
  are never SHA-256 (legacy hashes verify until expiry). OAuth
  tokens are short-lived, scoped, spend-capped, and refresh tokens
  rotate with reuse detection.
- [ ] **Bearer presentation:** API keys, OAuth tokens, and session
  cookies are classical bearer secrets. Hash-only storage protects
  them at rest, but whoever holds the plaintext can use it until
  expiry or revocation; there is no sender constraint (DPoP/mTLS)
  yet. That is roadmap, not a live property.
- [ ] **PKCE:** OAuth PKCE uses **S256**, required by the OAuth/MCP
  standard for interoperability. It is classical, and is documented
  as such wherever OAuth is described.
- [ ] **Wallet and Starknet/STRK20:** account signatures, viewing-key
  channels, and pool cryptography are **classical** today; STARK
  proofs are hash-based. Falcon is a signature scheme, never
  encryption, and is not used. Ownerz never asks for a viewing key
  or a wallet private key, and never reveals a shielded balance
  amount to the dapp.
- [ ] **x402 (gated):** EIP-712/EIP-3009 signatures are classical
  ECDSA and the transfer is public. The rail is not live; see
  [billing-storage.md](billing-storage.md).
- [ ] **Proton:** Proton Mail/Drive cryptography is Proton-controlled.
  Ownerz claims Proton PQC only for eligible encrypted mail when
  enabled by both accounts; Drive wrapping remains classical in this
  declaration.
- [ ] **Mini-app host bridge:** the bridge is a same-device message
  channel, not a cryptographic layer. It inherits the transport and
  wallet layers above and adds no PQC property of its own. Its
  protections are origin allowlisting, capability grants, bounded
  params, and the rule that secrets never cross it.

Symmetric cryptography is AES-256-GCM throughout (PQ-resistant under
Grover); new key derivation is HKDF-SHA-512 with versioned,
domain-separated labels; new hashes and commitments are SHA-512.
SHA-256 remains only where an interop format names it (PKCE S256,
ECDSA P-256, Starknet felt commitments) or where changing it would
orphan stored data.

## What a mini-app may claim

- Name the exact layer and algorithm: "documents move inside a
  private channel encrypted with ML-KEM-768 + AES-256-GCM;
  ciphertext-only server" is a claim. "Post-quantum secure" alone is
  not.
- If your backend sees plaintext, declare `hosted` in the manifest
  and never write "end-to-end encrypted" for that surface.
- If a mode is hybrid or classical, label it where the user chooses
  it. A negotiated PQC mode never silently downgrades.
- Wallet signatures, OAuth/PKCE, and bearer tokens are classical.
  Say so next to any PQC claim that sits beside them.

The authoritative, versioned declaration is `../pqc.md` and
`../../SECURITY.md`; if this page and those disagree, those win and
this page is the bug.
