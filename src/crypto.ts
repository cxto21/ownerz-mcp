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

export async function signReceipt(env: Env, payload: unknown): Promise<{ signature: string; algorithm: string }> {
  const bytes = encoder.encode(JSON.stringify(payload));
  if (!env.RECEIPT_PRIVATE_KEY_JWK) {
    return { signature: await sha256Hex(bytes), algorithm: "sha256-hash-only" };
  }
  const jwk = JSON.parse(env.RECEIPT_PRIVATE_KEY_JWK) as JsonWebKey;
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "Ed25519" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("Ed25519", key, bytes);
  return { signature: base64Url(new Uint8Array(signature)), algorithm: "Ed25519" };
}

// Envelope encryption for hosted memories: a fresh random data key per
// memory encrypts the payload (AES-256-GCM); the data key is wrapped by
// the server master key. The envelope is versioned so the wrapping layer
// can migrate to a hybrid PQC KEM later -- that is the exact PQC-ready
// layer. Today the wrap is classical AES-GCM; never claim full PQC here.
export interface MemoryEnvelope {
  v: 1;
  alg: "AES-256-GCM";
  wrap_alg: "AES-256-GCM";
  pqc_ready: "versioned_envelope_wrap_layer";
  wrapped_dek: string;
  wrap_iv: string;
  iv: string;
  ciphertext: string;
}

export async function encryptEnvelope(env: Env, value: unknown): Promise<MemoryEnvelope> {
  const dekRaw = crypto.getRandomValues(new Uint8Array(32));
  const dek = await crypto.subtle.importKey("raw", dekRaw as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv }, dek, encoder.encode(JSON.stringify(value)),
  );
  const wrapIv = crypto.getRandomValues(new Uint8Array(12));
  const wrapped = await crypto.subtle.encrypt({ name: "AES-GCM", iv: wrapIv }, await resultKey(env), dekRaw as BufferSource);
  return {
    v: 1, alg: "AES-256-GCM", wrap_alg: "AES-256-GCM",
    pqc_ready: "versioned_envelope_wrap_layer",
    wrapped_dek: toBase64(new Uint8Array(wrapped)), wrap_iv: toBase64(wrapIv),
    iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(encrypted)),
  };
}

export async function decryptEnvelope(env: Env, envelope: MemoryEnvelope): Promise<unknown> {
  if (envelope.v !== 1 || envelope.alg !== "AES-256-GCM") throw new Error("unsupported memory envelope");
  const dekRaw = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(envelope.wrap_iv) as BufferSource },
    await resultKey(env), fromBase64(envelope.wrapped_dek) as BufferSource,
  );
  const dek = await crypto.subtle.importKey("raw", dekRaw, "AES-GCM", false, ["decrypt"]);
  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(envelope.iv) as BufferSource },
    dek, fromBase64(envelope.ciphertext) as BufferSource,
  );
  return JSON.parse(decoder.decode(decrypted));
}
