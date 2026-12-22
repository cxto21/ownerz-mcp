// Private-channel / trade-chat E2E envelope v3.
// PQC-first in the browser, above TLS: every message payload gets a
// fresh DEK, AES-256-GCM content encryption, and an ML-KEM-768 wrap.
// Hybrid X25519+ML-KEM is interop-only and explicit; classical is an
// explicit labeled opt-in. Legacy v1/v2 symmetric messages remain
// readable until channel expiry (migration by expiry, max 7 days).
//
// Honest root of trust: the channel recipient keypair is derived
// locally from the bearer-link fragment secret (HKDF-SHA-512 seed ->
// ML-KEM-768 keygen). The private key never leaves the tab and the
// fragment never reaches Ownerz. Anyone with the full link can read;
// ML-KEM does not turn a bearer link into separate-recipient identity.
// What it does guarantee: the E2E layer itself is PQC-first and
// versioned, so Ownerz is never the bottleneck to PQC transition.
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import {
  decryptVaultSecret, encryptVaultSecret,
  type VaultEnvelope, type VaultPolicy, type VaultRecipientPrivate,
} from "./secret-vault-crypto";

export const CHANNEL_PQC_ALG = "ownerz.channel.v3.ml-kem-768+aes-256-gcm+hkdf-sha512";
export const CHANNEL_HYBRID_ALG = "ownerz.channel.v3.x25519+ml-kem-768+aes-256-gcm+hkdf-sha512";
export const CHANNEL_CLASSICAL_ALG = "ownerz.channel.v3.x25519+aes-256-gcm+hkdf-sha512";
export type ChannelCryptoPolicy = VaultPolicy;

const enc = new TextEncoder();
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function hkdf(secret: string, channelId: string, info: string, bytes: number) {
  const base = await crypto.subtle.importKey("raw", enc.encode(secret), "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-512", salt: enc.encode(channelId), info: enc.encode(info) },
    base, bytes * 8,
  ));
}

/** Derive the channel recipient locally. X25519 material is derived
 * only for explicit hybrid/classical interop; default PQC needs none. */
export async function deriveChannelRecipient(
  secret: string, channelId: string, policy: ChannelCryptoPolicy = "pqc",
): Promise<VaultRecipientPrivate> {
  const seed = await hkdf(secret, channelId, "ownerz-channel-ml-kem-768-seed-v3", 64);
  const kem = ml_kem768.keygen(seed);
  seed.fill(0);
  const recipient: VaultRecipientPrivate = {
    ml_kem_768_public_key: b64(kem.publicKey),
    ml_kem_768_secret_key: b64(kem.secretKey),
  };
  if (policy !== "pqc") {
    // Deterministic X25519 via PKCS8 seed wrapping (RFC 8410 prefix).
    const xSeed = await hkdf(secret, channelId, "ownerz-channel-x25519-seed-v3", 32);
    const pkcs8 = new Uint8Array([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x6e, 0x04, 0x22, 0x04, 0x20, ...xSeed]);
    xSeed.fill(0);
    const priv = await crypto.subtle.importKey("pkcs8", pkcs8 as BufferSource, { name: "X25519" }, true, ["deriveBits"]);
    const jwk = await crypto.subtle.exportKey("jwk", priv);
    if (!jwk.x) throw new Error("X25519 public key unavailable");
    recipient.x25519_public_key = b64(unb64(jwk.x.replaceAll("-", "+").replaceAll("_", "/")));
    recipient.x25519_secret_key_pkcs8 = b64(pkcs8);
  }
  return recipient;
}

export interface ChannelEnvelope {
  v: 3;
  alg: string;
  layer: "pqc" | "hybrid" | "classical";
  envelope: VaultEnvelope;
}

const algFor = (policy: ChannelCryptoPolicy) =>
  policy === "pqc" ? CHANNEL_PQC_ALG : policy === "hybrid" ? CHANNEL_HYBRID_ALG : CHANNEL_CLASSICAL_ALG;

export async function encryptChannelJson(
  payload: Record<string, unknown>, secret: string, channelId: string,
  policy: ChannelCryptoPolicy = "pqc",
): Promise<{ ciphertext: string; iv: string; layer: ChannelEnvelope["layer"]; alg: string }> {
  const recipient = await deriveChannelRecipient(secret, channelId, policy);
  const envelope = await encryptVaultSecret(payload, recipient, policy, {
    allowClassicalExplicit: policy === "classical",
  });
  const wrapped: ChannelEnvelope = { v: 3, alg: algFor(policy), layer: envelope.layer, envelope };
  return {
    ciphertext: b64(enc.encode(JSON.stringify(wrapped))),
    iv: envelope.iv, layer: envelope.layer, alg: wrapped.alg,
  };
}

export function parseChannelEnvelope(ciphertext: string): ChannelEnvelope | null {
  try {
    const parsed = JSON.parse(new TextDecoder().decode(unb64(ciphertext))) as ChannelEnvelope;
    return parsed?.v === 3 && parsed.envelope ? parsed : null;
  } catch { return null; }
}

export async function decryptChannelJson(
  ciphertext: string, secret: string, channelId: string,
): Promise<Record<string, unknown> | null> {
  const wrapped = parseChannelEnvelope(ciphertext);
  if (!wrapped) return null; // legacy v1/v2 symmetric payload
  const policy: ChannelCryptoPolicy = wrapped.layer;
  const recipient = await deriveChannelRecipient(secret, channelId, policy);
  return decryptVaultSecret(wrapped.envelope, recipient);
}

export const channelCryptoBadge = (layer: string) =>
  layer === "pqc" ? "PQC · ML-KEM-768"
    : layer === "hybrid" ? "Hybrid · X25519 + ML-KEM-768"
    : layer === "classical" ? "Classical · X25519 (explicit)"
    : "Legacy symmetric · AES-256";
