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
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function digestHex(algorithm: "SHA-256" | "SHA-512", value: string | Uint8Array): Promise<string> {
  const bytes = typeof value === "string" ? encoder.encode(value) : value;
  const digest = await crypto.subtle.digest(algorithm, bytes as BufferSource);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(value: string | Uint8Array): Promise<string> {
  return digestHex("SHA-256", value);
}

export async function sha512Hex(value: string | Uint8Array): Promise<string> {
  return digestHex("SHA-512", value);
}

/**
 * Hash stored for newly issued bearer tokens (web sessions, API keys, ZOR
 * sessions, deletion confirmations). SHA-512 (128 hex chars) replaces the
 * legacy SHA-256 (64 hex chars); the stored length alone identifies which
 * generation a row belongs to, so no schema change is needed.
 */
export async function tokenHashHex(token: string): Promise<string> {
  return sha512Hex(token);
}

/**
 * Lookup candidates for a presented bearer token: the current SHA-512 hash
 * first, then the legacy SHA-256 hash, so tokens issued before the migration
 * keep working until they expire or are revoked. Queries match with
 * `WHERE token_hash IN (?, ?)` bound to this tuple. Drop the legacy entry
 * once every pre-migration token has expired.
 */
export async function tokenHashCandidates(token: string): Promise<[string, string]> {
  return Promise.all([sha512Hex(token), sha256Hex(token)]);
}

/** Constant-time string equality for secret/hash comparisons. Length
 * mismatch returns early; lengths of hashes/tokens are public. */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function randomToken(bytes = 32): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** Master secret bytes, exactly 32. A shorter configured key must fail
 * closed here, never silently downgrade AES-256 to AES-128/192 or be
 * zero-padded into the hybrid wrap material. */
export function masterKeyBytes(env: Env): Uint8Array {
  if (!env.RESULT_ENCRYPTION_KEY) throw new Error("RESULT_ENCRYPTION_KEY is not configured");
  const bytes = fromBase64(env.RESULT_ENCRYPTION_KEY);
  if (bytes.length !== 32) throw new Error("RESULT_ENCRYPTION_KEY must decode to exactly 32 bytes (AES-256)");
  return bytes;
}

async function resultKey(env: Env): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", masterKeyBytes(env) as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"]);
}

/**
 * Marker stored in the `iv` column when the `ciphertext` column holds a
 * base64-encoded MemoryEnvelope JSON (see encryptEnvelope below: hybrid
 * ML-KEM-768 + AES-256-GCM wrap, envelope v2, with the envelope's own v1
 * classical fallback only where the runtime lacks ML-KEM). The marker is
 * not a valid base64 AES-GCM IV, so the two formats can never be confused.
 * This one pair of functions covers job results, mail payloads, the
 * paid-file key escrow, and the private top-up secret: every caller that
 * stored a bare AES-GCM ciphertext now stores an envelope, with no schema
 * change. Legacy rows (real base64 IV) still decrypt on the old path.
 */
export const RESULT_ENVELOPE_IV_MARKER = "ownerz-envelope-v2";

export async function encryptResult(env: Env, value: unknown): Promise<{ ciphertext: string; iv: string }> {
  const envelope = await encryptEnvelope(env, value);
  return {
    ciphertext: toBase64(encoder.encode(JSON.stringify(envelope))),
    iv: RESULT_ENVELOPE_IV_MARKER,
  };
}

export async function decryptResult(env: Env, ciphertext: string, iv: string): Promise<unknown> {
  if (iv === RESULT_ENVELOPE_IV_MARKER) {
    const trimmed = ciphertext.trim();
    const json = trimmed.startsWith("{") ? trimmed : decoder.decode(fromBase64(trimmed));
    return decryptEnvelope(env, JSON.parse(json) as MemoryEnvelope);
  }
  // Legacy format: bare AES-256-GCM under the master key, base64 IV.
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

// HKDF stays SHA-256 with the existing salt/labels on purpose: these
// derivations produce the ML-KEM/ML-DSA seeds and the envelope wrap key, so
// changing the hash (e.g. to SHA-512) or any label would orphan every stored
// v2 envelope and change the receipt co-signing key. A future derivation
// that needs a different hash must use a new versioned label and its own
// envelope/receipt version, never mutate this one.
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
        const seed = await hkdfBits(masterKeyBytes(env), "ownerz:ml-kem-768:envelope-wrap:v1", 512);
        const privateKey = await (crypto.subtle.importKey as (...a: unknown[]) => Promise<CryptoKey>)("raw-seed", seed, { name: "ML-KEM-768" }, true, ["decapsulateBits"]);
        const publicKey = subtle().getPublicKey ? await subtle().getPublicKey!(privateKey, ["encapsulateBits"]) : null;
        if (!publicKey) pqcDiag = "mlkem_no_public_key";
        return publicKey ? { publicKey, privateKey } : null;
      } catch (e) { pqcDiag = `mlkem_error:${e instanceof Error ? e.name + ":" + e.message.slice(0, 120) : "unknown"}`; return null; }
    })();
    // Never cache a null derivation for the isolate's lifetime: a
    // transient failure or a secret configured after first use must be
    // retried on the next call instead of disabling PQC silently.
    void mlKemKeys.then((keys) => { if (!keys) mlKemKeys = null; });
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
        const publicKey = subtle().getPublicKey ? await subtle().getPublicKey!(privateKey, ["verify"]) : null;
        if (!publicKey) return null;
        const spki = toBase64(new Uint8Array(await crypto.subtle.exportKey("spki", publicKey)));
        return { publicKey, privateKey, spki };
      } catch (e) { pqcDiag = `mldsa_error:${e instanceof Error ? e.name + ":" + e.message.slice(0, 140) : "unknown"}`; return null; }
    })();
    void mlDsaKeys.then((keys) => { if (!keys) mlDsaKeys = null; });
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
    // New hash-only commitments are SHA-512; sha256-hash-only is
    // verify-only legacy (see verify-receipt tool).
    return { signature: await sha512Hex(bytes), algorithm: "sha512-hash-only" };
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
  material.set(sharedSecret); material.set(masterKeyBytes(env), sharedSecret.length);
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
  // Scheme agility is an explicit accepting set per version: the wrap
  // label must match the version exactly, and fixed-size fields must
  // have their exact lengths (negative vectors, never best-effort).
  const expectedWrap = envelope.v === 2 ? "ML-KEM-768+AES-256-GCM-HKDF" : "AES-256-GCM";
  if (envelope.wrap_alg !== expectedWrap) throw new Error("unsupported memory envelope wrap algorithm");
  if (fromBase64(envelope.iv).length !== 12 || fromBase64(envelope.wrap_iv).length !== 12
      || fromBase64(envelope.wrapped_dek).length !== 48
      || (envelope.v === 2 && (!envelope.kem_ciphertext || fromBase64(envelope.kem_ciphertext).length !== 1088))
      || (envelope.v === 1 && envelope.kem_ciphertext)) {
    throw new Error("malformed memory envelope");
  }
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
