# Security policy

Ownerz handles sensitive documents and prepaid balances, so security reports
are taken seriously and answered before feature work.

## Reporting a vulnerability

- Use GitHub's private vulnerability reporting on this repository
  (Security tab → Report a vulnerability) if it is enabled.
- If it is not, open an issue that says only that you have a security
  report and how to reach you — no details, no proof of concept, no data.
  A maintainer will move the conversation to a private channel.

Please do not disclose publicly until a fix is available or 90 days have
passed, whichever comes first.

## Never put these in an issue, PR, or log

- API keys, trial keys, or session tokens — yours or anyone else's
- Wallet private keys, seed phrases, or STRK20 viewing keys
- Proton passwords, 2FA codes, or recovery material
- `RESULT_ENCRYPTION_KEY`, `RECEIPT_PRIVATE_KEY_JWK`, or any `.dev.vars`
  content
- Personal data or document content, including your own test files if they
  contain real information. Reproduce with synthetic data.

If you accidentally posted a secret, rotate or revoke it first, then tell us.

## Scope

In scope: this repository's Worker code, MCP and HTTP surfaces, ledger and
billing logic, Proton mail-order loop, wallet challenge verification,
top-up verification, and the deployment configuration examples.

Out of scope: third-party services themselves (Cloudflare, Proton, Starknet
RPC providers, wallets), social engineering, and denial of service against
a deployment you do not operate. Rate-limit and abuse-control bypasses in
the code are in scope; volume attacks are not.

## What we promise, and what we do not

Ownerz declares a privacy level for every tool and names its
post-quantum-ready layers exactly. It does not promise absolute anonymity
or full post-quantum security, and reports that assume either will be
answered with the documented model. Sandbox tools see plaintext ephemerally;
that boundary is documented, not a vulnerability by itself. Anything that
crosses a documented boundary — content retained past expiry, charges
without a quote, double settlement, keys stored in plaintext, logs
containing content — is a security bug and we want to hear about it.

## Supported versions

Only the latest release line receives security fixes. Self-hosters should
track releases and redeploy promptly; there is no long-term support branch.

## Cryptography declaration

Ownerz is **PQC-ready by layer, not full PQC**. Badges mean exactly:
**PQC** = post-quantum algorithm is the default; **Hybrid** = classical
+ PQC combined for transition/interop; **Classical** = explicit labeled
fallback or upstream layer. A negotiated PQC/hybrid mode never silently
downgrades; weaker modes require explicit selection and are labeled.

| Layer | Exact cryptography | Badge |
|---|---|---|
| Data in transit | TLS 1.3; hybrid **X25519MLKEM768** key exchange when client and Cloudflare edge negotiate it; otherwise classical TLS 1.3 key exchange. Certificates are classical. | Hybrid / Classical |
| Data at rest: results, mail input, hosted memory, paid-file key escrow, private top-up secret | Fresh AES-256-GCM data key; wrap is **ML-KEM-768 + classical master secret via HKDF** (envelope v2) where runtime supports ML-KEM, legacy AES-256-GCM envelope v1 readable until expiry/re-wrap. | Hybrid |
| Secret Vault | Default `ownerz.secret.v1.ml-kem-768+aes-256-gcm+hkdf-sha512`: **ML-KEM-768 + HKDF-SHA-512 + AES-256-GCM**, client-encrypted, ciphertext-only server. Hybrid `x25519+ml-kem-768` interop; classical X25519 explicit opt-in only. | PQC / Hybrid / Classical |
| Private channels and trade chat | Default `ownerz.channel.v3.ml-kem-768+aes-256-gcm+hkdf-sha512`: per-message **ML-KEM-768 wrap + HKDF-SHA-512 + AES-256-GCM**, ciphertext-only server, key in URL fragment. Hybrid X25519+ML-KEM-768 explicit interop; classical X25519 explicit opt-in; legacy v1/v2 readable until expiry. Bearer-link root: full link can read. | PQC / Hybrid / Classical |
| Receipts | **Ed25519 + ML-DSA-44 co-signature** over the same payload where runtime supports ML-DSA-44; persisted with the receipt and returned on retrieval/export. Hash-only fallback is SHA-512, never newly SHA-256. | Hybrid |
| Username credential | Registration proof of possession over a single-use server challenge binding account, username, and public keys. **ECDSA P-256 with SHA-256** always; **ML-DSA-44** additionally required when a dual credential is registered. Fingerprints are SHA-512 truncated to 128 bits. Bearer credential, not soulbound. | Classical / Hybrid |
| Sessions, API keys, OAuth tokens | Bearer secrets stored only as **SHA-512** hashes; legacy SHA-256 hashes verify by stored length until expiry/revocation, never newly issued. Web session sliding renewal is capped at **30 days absolute** from creation. PKCE S256 is OAuth interop and classical. | Classical bearer, SHA-512 at rest |
| Hashes and commitments | New token hashes, input/output hashes, idempotency hashes, subject hashes, and fingerprints use **SHA-512**. SHA-256 remains only for legacy verification, interop formats that name it (PKCE S256, attachment `sha256`, ECDSA P-256), Starknet felt commitments, and existing HKDF derivations whose change would orphan stored envelopes/keys. | SHA-512 new; SHA-256 legacy/interop |
| Wallet and Starknet/STRK20 | Starknet account signatures, STRK20 viewing-key channels, and pool cryptography are **classical** today; STARK proofs are hash-based. Ownerz never asks for a viewing key or wallet private key. | Classical |
| Proton | Proton Mail/Drive/Lumo cryptography is Proton-controlled. Ownerz claims Proton PQC only for eligible encrypted mail when enabled by both accounts; Drive wrapping remains classical in this declaration. | Upstream |
| Hosted tools | Plaintext transits Worker memory during execution. This is operational confidentiality, **not end-to-end encryption** and not full PQC. | Declared limit |

Lesson applied from public post-quantum private-payment research:
private-note discovery, diversified addresses, and proof/ciphertext size
costs must be designed and measured per layer; algebra that curves gave
for free does not automatically exist post-quantum. Ownerz therefore
versions every envelope/signature, labels the layer, and keeps a
re-wrap/re-sign path instead of claiming a uniform property.
