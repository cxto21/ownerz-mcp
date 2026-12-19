# Ownerz PQC-ready posture (v0.27.0)

Ownerz is **PQC-ready by layer, not full PQC**. Every layer that can
prefer post-quantum today does; layers that cannot are named honestly.

| Layer | Today | Status |
|---|---|---|
| Visitor TLS | TLS 1.3; Cloudflare edge negotiates hybrid **X25519MLKEM768** when the client offers it | Live, client-dependent; no customer toggle exists for `workers.dev` hostnames. A custom zone would add Automatic key exchange (on by default) for origin pulls; Ownerz has no origin, the Worker is the origin. Forcing `pqh` compliance would 525 non-PQC destinations, so it is deliberately not forced. |
| Workers Web Crypto | `webcrypto_modern_algorithms` compatibility flag enabled | Live in `wrangler.jsonc` / `wrangler.example.jsonc` |
| Hosted-memory envelope | AES-256-GCM payload; DEK wrapped by **ML-KEM-768 shared secret combined with the classical master secret via HKDF** (envelope v2) | Live where the runtime exposes ML-KEM; v1 classical fallback otherwise, both decryptable. Breaking either layer alone does not unwrap. |
| Receipts | Ed25519 signature **plus ML-DSA-44 co-signature** (`pqc` field) | Live where ML-DSA exists; `verify_receipt` verifies it when present and invalidates on mismatch. Ed25519 stays for compatibility. |
| Private channels | AES-256-GCM + HKDF from fragment secret, ciphertext-only server | E2E classical; envelope versioned for hybrid ML-KEM + X25519 establishment when browsers expose it |
| Paid file unlock | AES-256-GCM, key escrowed wrapped | Declared not E2E against Ownerz |
| Starknet / STRK20 | ECDSA accounts, ECDH viewing keys; STARK proofs hash-based | Classical authentication; Falcon is a signature scheme, never encryption, and is not used |
| Proton Mail | Hybrid OpenPGP PQC opt-in on Proton's side | Proton-controlled, per product |
| Proton Drive / Private Brain | AES-256 content, classical key wrap today | Local vault; no hosted Drive promise |

Key derivation: ML-KEM/ML-DSA keys are HKDF-derived with versioned labels
from existing operator secrets. No new secret material is stored, and
rotating the master/receipt secret rotates the PQC keys with it (old v2
envelopes must be re-wrapped before rotation; see secret-rotation.md).

Verification limits: hybrid TLS can only be observed with a client that
offers X25519MLKEM768; `/health` reports the live PQC layer status from
inside the Worker (`pqc` field), including whether ML-KEM/ML-DSA actually
initialized in the deployed runtime.
