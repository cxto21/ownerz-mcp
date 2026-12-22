// Secret Vault client crypto. Runs in the browser / agent locally;
// Ownerz servers only ever store the envelopes produced here.
//
// Policy (Ethan, 2026-12-22): PQC first whenever the client supports
// it, hybrid only for transition/interop, classical only as an explicit
// labeled opt-in. Negotiation is versioned by algorithm id and the
// server rejects any envelope whose alg does not match the requested
// policy: never a silent downgrade. The UI badge shows the actual layer.
//
// Crypto-agility: every envelope carries `alg` (immutable id) and
// `alg_version`. A future ML-KEM-1024 / ML-DSA / HQC suite is a new alg
// id in this registry plus a rewrap migration (unwrap DEK with the old
// suite, wrap with the new one, ciphertext untouched) -- no format
// break, no re-encryption of secrets, no Ownerz bottleneck.
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";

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

export interface VaultRecipientPublic {
  ml_kem_768_public_key?: string; // base64, 1184 bytes
  x25519_public_key?: string; // base64, 32 bytes
}
export interface VaultRecipientPrivate extends VaultRecipientPublic {
  ml_kem_768_secret_key?: string; // base64, 2400 bytes -- never sent to Ownerz
  x25519_secret_key_pkcs8?: string; // base64 PKCS8 -- never sent to Ownerz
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

const enc = new TextEncoder();
const dec = new TextDecoder();
export const b64 = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
export const unb64 = (value: string) => {
  const bin = atob(value.replaceAll("-", "+").replaceAll("_", "/"));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

export async function vaultFingerprint(recipient: VaultRecipientPublic): Promise<string> {
  const material = `${recipient.ml_kem_768_public_key ?? ""}.${recipient.x25519_public_key ?? ""}`;
  const digest = await crypto.subtle.digest("SHA-512", enc.encode(material) as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

/** Generate a recipient keypair locally. Private keys never leave the
 * client; the caller must back them up (losing them loses the vault). */
export async function generateVaultRecipient(): Promise<VaultRecipientPrivate> {
  const kem = ml_kem768.keygen();
  const x = await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]);
  const xPub = new Uint8Array(await crypto.subtle.exportKey("raw", x.publicKey));
  const xPriv = new Uint8Array(await crypto.subtle.exportKey("pkcs8", x.privateKey));
  return {
    ml_kem_768_public_key: b64(kem.publicKey),
    ml_kem_768_secret_key: b64(kem.secretKey),
    x25519_public_key: b64(xPub),
    x25519_secret_key_pkcs8: b64(xPriv),
  };
}

async function x25519Shared(ephemeralOrRecipientPub: Uint8Array, privateKeyPkcs8?: string) {
  if (privateKeyPkcs8) {
    const priv = await crypto.subtle.importKey("pkcs8", unb64(privateKeyPkcs8) as BufferSource, { name: "X25519" }, false, ["deriveBits"]);
    const pub = await crypto.subtle.importKey("raw", ephemeralOrRecipientPub as BufferSource, { name: "X25519" }, false, []);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: "X25519", public: pub }, priv, 256));
  }
  const eph = await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]);
  const pub = await crypto.subtle.importKey("raw", ephemeralOrRecipientPub as BufferSource, { name: "X25519" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "X25519", public: pub }, eph.privateKey, 256));
  const ephPub = new Uint8Array(await crypto.subtle.exportKey("raw", eph.publicKey));
  return { shared, ephPub };
}

async function kekFrom(sharedParts: Uint8Array[], salt: Uint8Array, alg: string, fingerprint: string) {
  const ikm = new Uint8Array(sharedParts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of sharedParts) { ikm.set(p, off); off += p.length; }
  const base = await crypto.subtle.importKey("raw", ikm as BufferSource, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-512", salt: salt as BufferSource, info: enc.encode(`${alg}|${fingerprint}`) as BufferSource },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  );
}

async function wrapDek(dek: Uint8Array, recipient: VaultRecipientPublic, policy: VaultPolicy) {
  const spec = VAULT_ALGORITHMS[policy];
  const fingerprint = await vaultFingerprint(recipient);
  const salt = crypto.getRandomValues(new Uint8Array(32));
  const parts: Uint8Array[] = [];
  let kemCiphertext: string | undefined;
  let ephPub: string | undefined;
  if (policy !== "classical") {
    if (!recipient.ml_kem_768_public_key) throw new Error("recipient has no ML-KEM-768 public key; refusing to downgrade");
    const { cipherText, sharedSecret } = ml_kem768.encapsulate(unb64(recipient.ml_kem_768_public_key));
    kemCiphertext = b64(cipherText);
    parts.push(sharedSecret);
  }
  if (policy !== "pqc") {
    if (!recipient.x25519_public_key) throw new Error("recipient has no X25519 public key");
    const { shared, ephPub: ep } = await x25519Shared(unb64(recipient.x25519_public_key)) as { shared: Uint8Array; ephPub: Uint8Array };
    ephPub = b64(ep);
    parts.push(shared);
  }
  const kek = await kekFrom(parts, salt, spec.id, fingerprint);
  const wrapIv = crypto.getRandomValues(new Uint8Array(12));
  const wrapped = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: wrapIv as BufferSource }, kek, dek as BufferSource));
  return { wrapped_dek: b64(wrapped), wrap_iv: b64(wrapIv), kem_ciphertext: kemCiphertext, ephemeral_x25519_public_key: ephPub, salt: b64(salt), recipient_fingerprint: fingerprint };
}

async function unwrapDek(envelope: Pick<VaultEnvelope, "alg" | "wrapped_dek" | "wrap_iv" | "kem_ciphertext" | "ephemeral_x25519_public_key" | "salt" | "recipient_fingerprint">, recipient: VaultRecipientPrivate) {
  const policy = vaultPolicyForAlg(envelope.alg);
  if (!policy) throw new Error(`unknown vault algorithm ${envelope.alg}; upgrade the client, never guess`);
  const parts: Uint8Array[] = [];
  if (policy !== "classical") {
    if (!recipient.ml_kem_768_secret_key || !envelope.kem_ciphertext) throw new Error("ML-KEM-768 secret key required for this envelope");
    parts.push(ml_kem768.decapsulate(unb64(envelope.kem_ciphertext), unb64(recipient.ml_kem_768_secret_key)));
  }
  if (policy !== "pqc") {
    if (!recipient.x25519_secret_key_pkcs8 || !envelope.ephemeral_x25519_public_key) throw new Error("X25519 secret key required for this envelope");
    parts.push(await x25519Shared(unb64(envelope.ephemeral_x25519_public_key), recipient.x25519_secret_key_pkcs8) as Uint8Array);
  }
  const kek = await kekFrom(parts, unb64(envelope.salt), envelope.alg, envelope.recipient_fingerprint);
  return new Uint8Array(await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: unb64(envelope.wrap_iv) as BufferSource }, kek, unb64(envelope.wrapped_dek) as BufferSource,
  ));
}

/** Encrypt a secret payload for a recipient under an explicit policy.
 * Default policy is PQC; classical requires the explicit flag. */
export async function encryptVaultSecret(
  payload: Record<string, unknown>,
  recipient: VaultRecipientPublic,
  policy: VaultPolicy = "pqc",
  opts: { allowClassicalExplicit?: boolean } = {},
): Promise<VaultEnvelope> {
  if (policy === "classical" && !opts.allowClassicalExplicit) {
    throw new Error("classical vault envelopes require explicit opt-in; refusing silent downgrade");
  }
  const dek = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const dekKey = await crypto.subtle.importKey("raw", dek as BufferSource, "AES-GCM", false, ["encrypt"]);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource }, dekKey, enc.encode(JSON.stringify(payload)) as BufferSource,
  ));
  const wrap = await wrapDek(dek, recipient, policy);
  dek.fill(0);
  return {
    v: 1, alg: VAULT_ALGORITHMS[policy].id, alg_version: 1, layer: VAULT_ALGORITHMS[policy].layer,
    ciphertext: b64(ciphertext), iv: b64(iv), ...wrap,
  };
}

export async function decryptVaultSecret(envelope: VaultEnvelope, recipient: VaultRecipientPrivate) {
  const dek = await unwrapDek(envelope, recipient);
  const dekKey = await crypto.subtle.importKey("raw", dek as BufferSource, "AES-GCM", false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: unb64(envelope.iv) as BufferSource }, dekKey, unb64(envelope.ciphertext) as BufferSource,
  );
  dek.fill(0);
  return JSON.parse(dec.decode(plain)) as Record<string, unknown>;
}

/** Rewrap an envelope's DEK to a new recipient/policy (grant approval
 * and algorithm migration). Ciphertext is untouched; plaintext secret
 * is never materialized, only the DEK in client memory. */
export async function rewrapVaultEnvelope(
  envelope: VaultEnvelope,
  from: VaultRecipientPrivate,
  to: VaultRecipientPublic,
  policy: VaultPolicy = "pqc",
  opts: { allowClassicalExplicit?: boolean } = {},
): Promise<VaultEnvelope> {
  if (policy === "classical" && !opts.allowClassicalExplicit) {
    throw new Error("classical rewrap requires explicit opt-in; refusing silent downgrade");
  }
  const dek = await unwrapDek(envelope, from);
  const wrap = await wrapDek(dek, to, policy);
  dek.fill(0);
  return { ...envelope, alg: VAULT_ALGORITHMS[policy].id, layer: VAULT_ALGORITHMS[policy].layer, ...wrap };
}
