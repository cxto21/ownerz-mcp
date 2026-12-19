import type { Env } from "./types";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export function fromBase64(value: string): Uint8Array {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function sha256Hex(value: string | Uint8Array): Promise<string> {
  const bytes = typeof value === "string" ? encoder.encode(value) : value;
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function randomToken(bytes = 32): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

async function resultKey(env: Env): Promise<CryptoKey> {
  if (!env.RESULT_ENCRYPTION_KEY) throw new Error("RESULT_ENCRYPTION_KEY is not configured");
  return crypto.subtle.importKey("raw", fromBase64(env.RESULT_ENCRYPTION_KEY) as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function encryptResult(env: Env, value: unknown): Promise<{ ciphertext: string; iv: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = encoder.encode(JSON.stringify(value));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await resultKey(env), plaintext);
  return { ciphertext: toBase64(new Uint8Array(encrypted)), iv: toBase64(iv) };
}

export async function decryptResult(env: Env, ciphertext: string, iv: string): Promise<unknown> {
  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(iv) as BufferSource },
    await resultKey(env),
    fromBase64(ciphertext) as BufferSource,
  );
  return JSON.parse(decoder.decode(decrypted));
}

export interface PqcSignature { algorithm: "ML-DSA-44"; signature: string; public_key_spki: string }

// --- PQC (ML-KEM-768 / ML-DSA-44 via Workers Web Crypto modern algorithms) ---
// Keys are deterministically derived (HKDF, versioned labels) from the
// existing operator secrets, so no new secret material is stored anywhere.
// Every PQC path feature-detects and falls back to the classical path:
// a runtime without the flag/algorithm must never break receipts or memory.
type SubtleExtra = SubtleCrypto & {
  encapsulateBits?: (alg: unknown, key: CryptoKey) => Promise<{ sharedKey: ArrayBuffer; ciphertext: ArrayBuffer }>;
  decapsulateBits?: (alg: unknown, key: CryptoKey, ciphertext: BufferSource) => Promise<ArrayBuffer>;
  getPublicKey?: (key: CryptoKey, usages?: string[]) => Promise<CryptoKey>;
};
const subtle = () => crypto.subtle as SubtleExtra;

async function hkdfBits(secretMaterial: Uint8Array, label: string, bits: number): Promise<Uint8Array> {
  const base = await crypto.subtle.importKey("raw", secretMaterial as BufferSource, "HKDF", false, ["deriveBits"]);
  const derived = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: encoder.encode("ownerz-pqc-v1"), info: encoder.encode(label) },
    base, bits,
  );
  return new Uint8Array(derived);
}

let pqcDiag = "not_probed";
let mlKemKeys: Promise<{ publicKey: CryptoKey; privateKey: CryptoKey } | null> | null = null;
function deriveMlKem(env: Env) {
  if (!mlKemKeys) {
    mlKemKeys = (async () => {
      try {
        if (!env.RESULT_ENCRYPTION_KEY || !subtle().encapsulateBits || !subtle().decapsulateBits) { pqcDiag = `missing:${!env.RESULT_ENCRYPTION_KEY ? "secret" : ""}${!subtle().encapsulateBits ? " encapsulateBits" : ""}${!subtle().decapsulateBits ? " decapsulateBits" : ""} getPublicKey=${Boolean(subtle().getPublicKey)}`; return null; }
        const seed = await hkdfBits(fromBase64(env.RESULT_ENCRYPTION_KEY), "ownerz:ml-kem-768:envelope-wrap:v1", 512);
        const privateKey = await (crypto.subtle.importKey as (...a: unknown[]) => Promise<CryptoKey>)("raw-seed", seed, { name: "ML-KEM-768" }, true, ["decapsulateBits"]);
        const publicKey = subtle().getPublicKey ? await subtle().getPublicKey!(privateKey, ["encapsulateBits"]) : null;
        if (!publicKey) pqcDiag = "mlkem_no_public_key";
        return publicKey ? { publicKey, privateKey } : null;
      } catch (e) { pqcDiag = `mlkem_error:${e instanceof Error ? e.name + ":" + e.message.slice(0, 120) : "unknown"}`; return null; }
    })();
  }
  return mlKemKeys;
}

let mlDsaKeys: Promise<{ publicKey: CryptoKey; privateKey: CryptoKey; spki: string } | null> | null = null;
function deriveMlDsa(env: Env) {
  if (!mlDsaKeys) {
    mlDsaKeys = (async () => {
      try {
        if (!env.RECEIPT_PRIVATE_KEY_JWK) return null;
        const seed = await hkdfBits(encoder.encode(env.RECEIPT_PRIVATE_KEY_JWK), "ownerz:ml-dsa-44:receipts:v1", 256);
        const privateKey = await (crypto.subtle.importKey as (...a: unknown[]) => Promise<CryptoKey>)("raw-seed", seed, { name: "ML-DSA-44" }, true, ["sign"]);
        const publicKey = subtle().getPublicKey ? await subtle().getPublicKey!(privateKey, ["encapsulateBits"]) : null;
        if (!publicKey) return null;
        const spki = toBase64(new Uint8Array(await crypto.subtle.exportKey("spki", publicKey)));
        return { publicKey, privateKey, spki };
      } catch (e) { pqcDiag = `mldsa_error:${e instanceof Error ? e.name + ":" + e.message.slice(0, 140) : "unknown"}`; return null; }
    })();
  }
  return mlDsaKeys;
}

export async function pqcStatus(env: Env): Promise<Record<string, unknown>> {
  const [kem, dsa] = await Promise.all([deriveMlKem(env), deriveMlDsa(env)]);
  return {
    tls: "TLS 1.3; Cloudflare edge negotiates hybrid X25519MLKEM768 when the client offers it (no zone toggle for workers.dev; client-dependent)",
    workers_webcrypto_modern_algorithms: Boolean(kem || dsa),
    ml_kem_768_envelope_wrap: kem ? "live_hybrid_with_aes_256_gcm_master" : "unavailable_in_runtime_fallback_v1",
    ml_dsa_44_receipt_cosignature: dsa ? "live_dual_sign_with_ed25519" : "unavailable_in_runtime_ed25519_only",
    falcon: "signature_only_not_encryption_not_used",
    runtime_diagnostic: pqcDiag,
    honest_limit: "PQC-ready by layer, not full PQC: Starknet accounts/STRK20 viewing keys and Proton Drive remain classical; hosted plaintext still transits Worker memory",
  };
}

export async function signReceipt(env: Env, payload: unknown): Promise<{ signature: string; algorithm: string; pqc?: PqcSignature }> {
  const bytes = encoder.encode(JSON.stringify(payload));
  if (!env.RECEIPT_PRIVATE_KEY_JWK) {
    return { signature: await sha256Hex(bytes), algorithm: "sha256-hash-only" };
  }
  const jwk = JSON.parse(env.RECEIPT_PRIVATE_KEY_JWK) as JsonWebKey;
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "Ed25519" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("Ed25519", key, bytes);
  const result: { signature: string; algorithm: string; pqc?: PqcSignature } =
    { signature: base64Url(new Uint8Array(signature)), algorithm: "Ed25519" };
  const dsa = await deriveMlDsa(env);
  if (dsa) {
    try {
      const pqcSig = await crypto.subtle.sign({ name: "ML-DSA-44" } as AlgorithmIdentifier, dsa.privateKey, bytes as BufferSource);
      result.pqc = { algorithm: "ML-DSA-44", signature: base64Url(new Uint8Array(pqcSig)), public_key_spki: dsa.spki };
    } catch { /* classical signature remains authoritative */ }
  }
  return result;
}

// Envelope encryption for hosted memories: a fresh random data key per
// memory encrypts the payload (AES-256-GCM); the data key is wrapped by
// the server master key. The envelope is versioned so the wrapping layer
// can migrate to a hybrid PQC KEM later -- that is the exact PQC-ready
// layer. Today the wrap is classical AES-GCM; never claim full PQC here.
export interface MemoryEnvelope {
  v: 1 | 2;
  alg: "AES-256-GCM";
  wrap_alg: "AES-256-GCM" | "ML-KEM-768+AES-256-GCM-HKDF";
  pqc_ready: string;
  kem_ciphertext?: string;
  wrapped_dek: string;
  wrap_iv: string;
  iv: string;
  ciphertext: string;
}

async function hybridWrapKey(env: Env, sharedSecret: Uint8Array): Promise<CryptoKey> {
  // Combine ML-KEM shared secret with the classical master secret: breaking
  // either layer alone does not unwrap the DEK.
  const material = new Uint8Array(sharedSecret.length + 32);
  material.set(sharedSecret); material.set(fromBase64(env.RESULT_ENCRYPTION_KEY!).subarray(0, 32), sharedSecret.length);
  const raw = await hkdfBits(material, "ownerz:envelope-wrap-key:v2", 256);
  return crypto.subtle.importKey("raw", raw as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function encryptEnvelope(env: Env, value: unknown): Promise<MemoryEnvelope> {
  const dekRaw = crypto.getRandomValues(new Uint8Array(32));
  const dek = await crypto.subtle.importKey("raw", dekRaw as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv }, dek, encoder.encode(JSON.stringify(value)),
  );
  const wrapIv = crypto.getRandomValues(new Uint8Array(12));
  const kem = await deriveMlKem(env);
  if (kem) {
    try {
      const { sharedKey, ciphertext } = await subtle().encapsulateBits!({ name: "ML-KEM-768" }, kem.publicKey);
      const wrapped = await crypto.subtle.encrypt({ name: "AES-GCM", iv: wrapIv }, await hybridWrapKey(env, new Uint8Array(sharedKey)), dekRaw as BufferSource);
      return {
        v: 2, alg: "AES-256-GCM", wrap_alg: "ML-KEM-768+AES-256-GCM-HKDF",
        pqc_ready: "hybrid_ml_kem_768_wrap_live",
        kem_ciphertext: toBase64(new Uint8Array(ciphertext)),
        wrapped_dek: toBase64(new Uint8Array(wrapped)), wrap_iv: toBase64(wrapIv),
        iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(encrypted)),
      };
    } catch { /* fall through to v1 */ }
  }
  const wrapped = await crypto.subtle.encrypt({ name: "AES-GCM", iv: wrapIv }, await resultKey(env), dekRaw as BufferSource);
  return {
    v: 1, alg: "AES-256-GCM", wrap_alg: "AES-256-GCM",
    pqc_ready: "versioned_envelope_wrap_layer",
    wrapped_dek: toBase64(new Uint8Array(wrapped)), wrap_iv: toBase64(wrapIv),
    iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(encrypted)),
  };
}

export async function decryptEnvelope(env: Env, envelope: MemoryEnvelope): Promise<unknown> {
  if ((envelope.v !== 1 && envelope.v !== 2) || envelope.alg !== "AES-256-GCM") throw new Error("unsupported memory envelope");
  let wrapKey = await resultKey(env);
  if (envelope.v === 2) {
    const kem = await deriveMlKem(env);
    if (!kem || !envelope.kem_ciphertext) throw new Error("ML-KEM unavailable for v2 envelope");
    const shared = await subtle().decapsulateBits!({ name: "ML-KEM-768" }, kem.privateKey, fromBase64(envelope.kem_ciphertext) as BufferSource);
    wrapKey = await hybridWrapKey(env, new Uint8Array(shared));
  }
  const dekRaw = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(envelope.wrap_iv) as BufferSource },
    wrapKey, fromBase64(envelope.wrapped_dek) as BufferSource,
  );
  const dek = await crypto.subtle.importKey("raw", dekRaw, "AES-GCM", false, ["decrypt"]);
  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(envelope.iv) as BufferSource },
    dek, fromBase64(envelope.ciphertext) as BufferSource,
  );
  return JSON.parse(decoder.decode(decrypted));
}
