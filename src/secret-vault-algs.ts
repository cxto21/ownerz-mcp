// Algorithm registry: versioned ids, negotiation, no silent downgrade.
export const VAULT_ALGORITHMS = {
  pqc: {
    id: "ownerz.secret.v1.ml-kem-768+aes-256-gcm+hkdf-sha512",
    layer: "pqc",
    badge: "PQC · ML-KEM-768",
    needs: ["ml_kem_768_public_key"],
  },
  hybrid: {
    id: "ownerz.secret.v1.x25519+ml-kem-768+aes-256-gcm+hkdf-sha512",
    layer: "hybrid",
    badge: "Hybrid · X25519 + ML-KEM-768",
    needs: ["ml_kem_768_public_key", "x25519_public_key"],
  },
  classical: {
    id: "ownerz.secret.v1.x25519+aes-256-gcm+hkdf-sha512",
    layer: "classical",
    badge: "Classical · X25519 (explicit opt-in)",
    needs: ["x25519_public_key"],
  },
} as const;
export type VaultPolicy = keyof typeof VAULT_ALGORITHMS;
export type VaultAlgId = (typeof VAULT_ALGORITHMS)[VaultPolicy]["id"];

export function vaultPolicyForAlg(alg: string): VaultPolicy | null {
  for (const [policy, spec] of Object.entries(VAULT_ALGORITHMS)) {
    if (spec.id === alg) return policy as VaultPolicy;
  }
  return null;
}

/** Negotiation: pick the strongest suite both sides support.
 * PQC first, hybrid for interop, classical only when the caller
 * explicitly opted in. Returns null when nothing acceptable matches
 * (fail closed, never silently downgrade). */
export function negotiateVaultAlg(
  recipient: { ml_kem_768_public_key?: string; x25519_public_key?: string },
  opts: { allowHybrid?: boolean; allowClassicalExplicit?: boolean } = {},
): VaultPolicy | null {
  if (recipient.ml_kem_768_public_key && !opts.allowHybrid) return "pqc";
  if (recipient.ml_kem_768_public_key && recipient.x25519_public_key && opts.allowHybrid) return "hybrid";
  if (recipient.ml_kem_768_public_key) return "pqc";
  if (recipient.x25519_public_key && opts.allowClassicalExplicit) return "classical";
  return null;
}

export interface VaultEnvelope {
  v: 1;
  alg: VaultAlgId;
  alg_version: 1;
  layer: "pqc" | "hybrid" | "classical";
  /** AES-256-GCM ciphertext of the secret payload JSON. */
  ciphertext: string;
  iv: string;
  /** DEK wrapped to the recipient (AES-256-GCM under HKDF KEK). */
  wrapped_dek: string;
  wrap_iv: string;
  /** ML-KEM encapsulation ciphertext (pqc/hybrid). */
  kem_ciphertext?: string;
  /** Ephemeral X25519 public key (hybrid/classical). */
  ephemeral_x25519_public_key?: string;
  /** HKDF salt, fresh per envelope. */
  salt: string;
  recipient_fingerprint: string;
}
