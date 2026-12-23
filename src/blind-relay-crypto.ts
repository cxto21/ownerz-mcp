// Blind Relay payload crypto. Runs only in the requester and in the
// browser node; the Worker/Durable Object never import the decrypt
// path with a secret key and never see plaintext.
//
// Suite (the only one the protocol accepts): fresh per-payload DEK,
// AES-256-GCM per 256 KiB chunk, DEK wrapped under a KEK derived with
// HKDF-SHA-512 from an ML-KEM-768 shared secret (@noble/post-quantum,
// MIT, exact-pinned). Chunk IV = random 8-byte prefix || uint32be(seq)
// so a DEK never reuses an IV; AAD binds alg, job, nonce, tool,
// direction, seq and total chunks, so chunks cannot be reordered,
// spliced across jobs, or reflected request<->result.
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import {
  BLIND_RELAY_ALG, BLIND_RELAY_CHUNK_PLAINTEXT_BYTES,
  ML_KEM_768_PUBLIC_KEY_BYTES, ML_KEM_768_SECRET_KEY_BYTES,
  isBase64OfBytes, isBlindRelayNonce, maxPlaintextFor,
  validateBlindRelayChunk, validateBlindRelayHeader,
  type BlindRelayDirection, type BlindRelayHeader, type BlindRelayTool,
} from "./blind-relay-protocol";

const enc = new TextEncoder();
const dec = new TextDecoder();

export function blindRelayB64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}
export function blindRelayUnb64(value: string): Uint8Array {
  const bin = atob(value);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export function blindRelayNonce(): string {
  return blindRelayB64(crypto.getRandomValues(new Uint8Array(32)))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export interface BlindRelayKeypair {
  public_key: string; // base64, 1184 bytes; registered with Ownerz
  secret_key: string; // base64, 2400 bytes; never leaves the client
}

/** Generate a node (or ephemeral reply) keypair locally. */
export function generateBlindRelayKeypair(): BlindRelayKeypair {
  const kem = ml_kem768.keygen();
  return { public_key: blindRelayB64(kem.publicKey), secret_key: blindRelayB64(kem.secretKey) };
}

interface PayloadContext {
  job_id: string;
  nonce: string;
  tool: BlindRelayTool;
  direction: BlindRelayDirection;
}

const aadBase = (ctx: PayloadContext) =>
  `${BLIND_RELAY_ALG}|${ctx.job_id}|${ctx.nonce}|${ctx.tool}|${ctx.direction}`;

async function kekFrom(shared: Uint8Array, salt: Uint8Array, ctx: PayloadContext) {
  const base = await crypto.subtle.importKey("raw", shared as BufferSource, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    {
      name: "HKDF", hash: "SHA-512", salt: salt as BufferSource,
      info: enc.encode(`${BLIND_RELAY_ALG}|${ctx.direction}|${ctx.tool}`) as BufferSource,
    },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  );
}

function chunkIv(prefix: Uint8Array, seq: number): Uint8Array {
  const iv = new Uint8Array(12);
  iv.set(prefix, 0);
  new DataView(iv.buffer).setUint32(8, seq, false);
  return iv;
}

export interface BlindRelaySealedPayload {
  header: BlindRelayHeader;
  chunks: string[]; // base64 ciphertext, index = seq
}

export async function encryptBlindRelayPayload(
  plaintext: Uint8Array, recipientPublicKey: string, ctx: PayloadContext,
): Promise<BlindRelaySealedPayload> {
  if (!isBase64OfBytes(recipientPublicKey, ML_KEM_768_PUBLIC_KEY_BYTES)) {
    throw new Error("recipient ML-KEM-768 public key required; refusing to downgrade");
  }
  if (!isBlindRelayNonce(ctx.nonce)) throw new Error("invalid blind relay nonce");
  if (plaintext.length < 1 || plaintext.length > maxPlaintextFor(ctx.direction)) {
    throw new Error("blind relay payload out of bounds");
  }
  const total = Math.ceil(plaintext.length / BLIND_RELAY_CHUNK_PLAINTEXT_BYTES);
  const dek = crypto.getRandomValues(new Uint8Array(32));
  const salt = crypto.getRandomValues(new Uint8Array(32));
  const wrapIv = crypto.getRandomValues(new Uint8Array(12));
  const ivPrefix = crypto.getRandomValues(new Uint8Array(8));
  const { cipherText, sharedSecret } = ml_kem768.encapsulate(blindRelayUnb64(recipientPublicKey));
  try {
    const kek = await kekFrom(sharedSecret, salt, ctx);
    const wrapped = new Uint8Array(await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: wrapIv as BufferSource, additionalData: enc.encode(aadBase(ctx)) as BufferSource },
      kek, dek as BufferSource,
    ));
    const dekKey = await crypto.subtle.importKey("raw", dek as BufferSource, "AES-GCM", false, ["encrypt"]);
    const chunks: string[] = [];
    for (let seq = 0; seq < total; seq++) {
      const part = plaintext.subarray(
        seq * BLIND_RELAY_CHUNK_PLAINTEXT_BYTES,
        Math.min(plaintext.length, (seq + 1) * BLIND_RELAY_CHUNK_PLAINTEXT_BYTES),
      );
      const sealed = new Uint8Array(await crypto.subtle.encrypt(
        {
          name: "AES-GCM", iv: chunkIv(ivPrefix, seq) as BufferSource,
          additionalData: enc.encode(`${aadBase(ctx)}|${seq}|${total}`) as BufferSource,
        },
        dekKey, part as BufferSource,
      ));
      chunks.push(blindRelayB64(sealed));
    }
    return {
      header: {
        alg: BLIND_RELAY_ALG,
        kem_ciphertext: blindRelayB64(cipherText),
        salt: blindRelayB64(salt),
        wrap_iv: blindRelayB64(wrapIv),
        wrapped_dek: blindRelayB64(wrapped),
        iv_prefix: blindRelayB64(ivPrefix),
        total_chunks: total,
        plaintext_bytes: plaintext.length,
      },
      chunks,
    };
  } finally {
    dek.fill(0);
    sharedSecret.fill(0);
  }
}

export async function decryptBlindRelayPayload(
  header: BlindRelayHeader, chunks: string[], secretKey: string, ctx: PayloadContext,
): Promise<Uint8Array> {
  const headerError = validateBlindRelayHeader(header, ctx.direction);
  if (headerError) throw new Error(`blind relay header rejected: ${headerError}`);
  if (!isBase64OfBytes(secretKey, ML_KEM_768_SECRET_KEY_BYTES)) {
    throw new Error("ML-KEM-768 secret key required");
  }
  if (!isBlindRelayNonce(ctx.nonce)) throw new Error("invalid blind relay nonce");
  if (chunks.length !== header.total_chunks) throw new Error("blind relay chunk count mismatch");
  for (let seq = 0; seq < chunks.length; seq++) {
    const chunkError = validateBlindRelayChunk(header, seq, chunks[seq]);
    if (chunkError) throw new Error(`blind relay chunk rejected: ${chunkError}`);
  }
  const shared = ml_kem768.decapsulate(
    blindRelayUnb64(header.kem_ciphertext), blindRelayUnb64(secretKey),
  );
  let dek: Uint8Array | null = null;
  try {
    const kek = await kekFrom(shared, blindRelayUnb64(header.salt), ctx);
    dek = new Uint8Array(await crypto.subtle.decrypt(
      {
        name: "AES-GCM", iv: blindRelayUnb64(header.wrap_iv) as BufferSource,
        additionalData: enc.encode(aadBase(ctx)) as BufferSource,
      },
      kek, blindRelayUnb64(header.wrapped_dek) as BufferSource,
    ));
    const dekKey = await crypto.subtle.importKey("raw", dek as BufferSource, "AES-GCM", false, ["decrypt"]);
    const ivPrefix = blindRelayUnb64(header.iv_prefix);
    const out = new Uint8Array(header.plaintext_bytes);
    for (let seq = 0; seq < header.total_chunks; seq++) {
      const part = new Uint8Array(await crypto.subtle.decrypt(
        {
          name: "AES-GCM", iv: chunkIv(ivPrefix, seq) as BufferSource,
          additionalData: enc.encode(`${aadBase(ctx)}|${seq}|${header.total_chunks}`) as BufferSource,
        },
        dekKey, blindRelayUnb64(chunks[seq]) as BufferSource,
      ));
      out.set(part, seq * BLIND_RELAY_CHUNK_PLAINTEXT_BYTES);
    }
    return out;
  } finally {
    shared.fill(0);
    dek?.fill(0);
  }
}

/** Result payloads are JSON ({text, pages}); request payloads are the
 * raw PDF bytes. Helpers keep that convention in one place. */
export const encodeBlindRelayResult = (result: { text: string; pages: number }) =>
  enc.encode(JSON.stringify(result));
export function decodeBlindRelayResult(bytes: Uint8Array): { text: string; pages: number } {
  const parsed = JSON.parse(dec.decode(bytes)) as { text?: unknown; pages?: unknown };
  if (typeof parsed.text !== "string" || !Number.isInteger(parsed.pages)) {
    throw new Error("blind relay result malformed");
  }
  return { text: parsed.text, pages: parsed.pages as number };
}
