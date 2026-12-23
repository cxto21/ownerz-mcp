// Blind Relay wire protocol v1: ciphertext-only job relay between a
// requester (agent or browser) and the same account's browser node,
// routed by a per-account Durable Object over WebSocket.
//
// PQC only, by construction: the single accepted algorithm id is
// ML-KEM-768 key establishment + HKDF-SHA-512 + AES-256-GCM chunk
// encryption. There is no hybrid/classical variant of this protocol
// and no negotiation field to downgrade through; any other `alg`
// value is rejected before a job is created. Ownerz (Worker + DO +
// D1) only ever sees ciphertext chunks and bounded metadata (tool id,
// sizes, timing, node id). Plaintext PDF bytes and extracted text
// exist only in the requester's and the node's memory.
export const BLIND_RELAY_ALG = "ownerz.blind-relay.v1.ml-kem-768+aes-256-gcm+hkdf-sha512";
export const BLIND_RELAY_TOOL = "pdf_to_text" as const;
export type BlindRelayTool = typeof BLIND_RELAY_TOOL;
export type BlindRelayDirection = "request" | "result";

// Caps mirror the hosted pdf_to_text tool (5 MB PDF, 1,000,000 output
// characters) so the blind path never accepts more than the tool it
// executes. Result plaintext is UTF-8 JSON, hence the 4 MiB byte cap.
export const BLIND_RELAY_CHUNK_PLAINTEXT_BYTES = 256 * 1024;
export const BLIND_RELAY_MAX_REQUEST_PLAINTEXT_BYTES = 5_000_000;
export const BLIND_RELAY_MAX_REQUEST_CHUNKS = 20; // ceil(5,000,000 / 256 KiB)
export const BLIND_RELAY_MAX_RESULT_PLAINTEXT_BYTES = 4 * 1024 * 1024;
export const BLIND_RELAY_MAX_RESULT_CHUNKS = 16;
export const BLIND_RELAY_GCM_TAG_BYTES = 16;
/** Largest legitimate frame: one base64 chunk plus JSON overhead. */
export const BLIND_RELAY_MAX_FRAME_CHARS = 400_000;
export const BLIND_RELAY_MIN_TTL_SECONDS = 60;
export const BLIND_RELAY_MAX_TTL_SECONDS = 900;
export const BLIND_RELAY_DEFAULT_TTL_SECONDS = 600;
export const BLIND_RELAY_MAX_ACTIVE_JOBS = 4;
// Pricing: 2 + 1 per started MiB of request plaintext, max 7 credits
// per job (the 5,000,000-byte request cap reaches exactly 7). Hard
// daily caps bound relay cost even when jobs are refunded.
export const BLIND_RELAY_BASE_CREDITS = 2;
export const BLIND_RELAY_CREDITS_PER_MIB = 1;
export const BLIND_RELAY_MAX_CREDITS = 7;
export const BLIND_RELAY_DAILY_JOBS_PER_ACCOUNT = 100;
export const BLIND_RELAY_DAILY_JOBS_GLOBAL = 2_000;
export const BLIND_RELAY_DAILY_REQUEST_BYTES_PER_ACCOUNT = 100_000_000;

/** Credits for one job: 2 + ceil(request MiB), capped at 7. */
export function blindRelayJobCredits(requestPlaintextBytes: number): number {
  if (!Number.isInteger(requestPlaintextBytes)
    || requestPlaintextBytes < 1
    || requestPlaintextBytes > BLIND_RELAY_MAX_REQUEST_PLAINTEXT_BYTES) {
    throw new Error("blind_relay_request_size_out_of_bounds");
  }
  return Math.min(
    BLIND_RELAY_MAX_CREDITS,
    BLIND_RELAY_BASE_CREDITS
      + BLIND_RELAY_CREDITS_PER_MIB * Math.ceil(requestPlaintextBytes / (1024 * 1024)),
  );
}
export const BLIND_RELAY_MAX_NODE_SOCKETS = 4;
export const BLIND_RELAY_MAX_REQUESTER_SOCKETS = 4;

// Exact decoded sizes for the one accepted suite. Anything else is a
// different (or broken) suite and fails closed.
export const ML_KEM_768_PUBLIC_KEY_BYTES = 1184;
export const ML_KEM_768_SECRET_KEY_BYTES = 2400;
export const ML_KEM_768_CIPHERTEXT_BYTES = 1088;
export const BLIND_RELAY_SALT_BYTES = 32;
export const BLIND_RELAY_IV_PREFIX_BYTES = 8;
export const BLIND_RELAY_WRAP_IV_BYTES = 12;
export const BLIND_RELAY_WRAPPED_DEK_BYTES = 32 + BLIND_RELAY_GCM_TAG_BYTES;
export const BLIND_RELAY_NONCE_BYTES = 32;

export interface BlindRelayHeader {
  alg: typeof BLIND_RELAY_ALG;
  /** ML-KEM-768 encapsulation ciphertext for the recipient key. */
  kem_ciphertext: string;
  /** HKDF-SHA-512 salt, fresh per payload. */
  salt: string;
  wrap_iv: string;
  /** Per-payload DEK, AES-256-GCM wrapped under the HKDF KEK. */
  wrapped_dek: string;
  /** Chunk IVs are iv_prefix || uint32be(seq); seq never repeats. */
  iv_prefix: string;
  total_chunks: number;
  plaintext_bytes: number;
}

export type BlindRelayJobStatus =
  | "queued" | "delivered" | "running" | "result_ready"
  | "completed" | "failed" | "expired" | "cancelled";

/** Fixed node error codes: free text from a node could echo document
 * content, so the relay forwards codes only, never messages. */
export const BLIND_RELAY_NODE_ERRORS = [
  "decrypt_failed", "invalid_pdf", "pdf_too_large", "pdf_too_many_pages",
  "extraction_failed", "result_too_large", "node_busy",
] as const;
export type BlindRelayNodeError = (typeof BLIND_RELAY_NODE_ERRORS)[number];

const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const B64URL_RE = /^[A-Za-z0-9_-]+$/;
export const BLIND_RELAY_NODE_ID_RE = /^node_[a-f0-9]{32}$/;
export const BLIND_RELAY_JOB_ID_RE = /^job_[a-f0-9]{32}$/;

/** Decoded byte length of a strict base64 string, or -1 if invalid. */
export function base64DecodedLength(value: unknown): number {
  if (typeof value !== "string" || value.length === 0 || value.length % 4 !== 0) return -1;
  if (!B64_RE.test(value)) return -1;
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  if (padding && value.slice(0, -padding).includes("=")) return -1;
  return (value.length / 4) * 3 - padding;
}

export function isBase64OfBytes(value: unknown, bytes: number): value is string {
  return base64DecodedLength(value) === bytes;
}

/** Nonce: 32 random bytes, base64url without padding (43 chars).
 * Bound into every chunk's AAD and unique per account (D1 UNIQUE),
 * so a captured job can never be replayed as a new one. */
export function isBlindRelayNonce(value: unknown): value is string {
  return typeof value === "string" && value.length === 43 && B64URL_RE.test(value);
}

export function maxChunksFor(direction: BlindRelayDirection): number {
  return direction === "request" ? BLIND_RELAY_MAX_REQUEST_CHUNKS : BLIND_RELAY_MAX_RESULT_CHUNKS;
}
export function maxPlaintextFor(direction: BlindRelayDirection): number {
  return direction === "request"
    ? BLIND_RELAY_MAX_REQUEST_PLAINTEXT_BYTES
    : BLIND_RELAY_MAX_RESULT_PLAINTEXT_BYTES;
}

/** Validate an envelope header for a direction. Returns a fixed error
 * code or null. This is the downgrade gate: alg must match exactly. */
export function validateBlindRelayHeader(
  header: unknown, direction: BlindRelayDirection,
): string | null {
  if (!header || typeof header !== "object" || Array.isArray(header)) return "invalid_header";
  const h = header as Record<string, unknown>;
  if (h.alg !== BLIND_RELAY_ALG) return "unsupported_alg";
  if (!isBase64OfBytes(h.kem_ciphertext, ML_KEM_768_CIPHERTEXT_BYTES)) return "invalid_header";
  if (!isBase64OfBytes(h.salt, BLIND_RELAY_SALT_BYTES)) return "invalid_header";
  if (!isBase64OfBytes(h.wrap_iv, BLIND_RELAY_WRAP_IV_BYTES)) return "invalid_header";
  if (!isBase64OfBytes(h.wrapped_dek, BLIND_RELAY_WRAPPED_DEK_BYTES)) return "invalid_header";
  if (!isBase64OfBytes(h.iv_prefix, BLIND_RELAY_IV_PREFIX_BYTES)) return "invalid_header";
  const total = h.total_chunks;
  const bytes = h.plaintext_bytes;
  if (!Number.isInteger(total) || (total as number) < 1 || (total as number) > maxChunksFor(direction)) {
    return "invalid_header";
  }
  if (!Number.isInteger(bytes) || (bytes as number) < 1 || (bytes as number) > maxPlaintextFor(direction)) {
    return "invalid_header";
  }
  // Chunk count must be the exact ceiling: no padding chunks to smuggle
  // extra ciphertext past the byte cap, no missing tail chunk.
  if (total !== Math.ceil((bytes as number) / BLIND_RELAY_CHUNK_PLAINTEXT_BYTES)) {
    return "invalid_header";
  }
  return null;
}

/** Expected ciphertext byte length for chunk `seq` of a header. */
export function blindRelayChunkCiphertextBytes(header: BlindRelayHeader, seq: number): number {
  const remaining = header.plaintext_bytes - seq * BLIND_RELAY_CHUNK_PLAINTEXT_BYTES;
  return Math.min(remaining, BLIND_RELAY_CHUNK_PLAINTEXT_BYTES) + BLIND_RELAY_GCM_TAG_BYTES;
}

export function validateBlindRelayChunk(
  header: BlindRelayHeader, seq: unknown, data: unknown,
): string | null {
  if (!Number.isInteger(seq) || (seq as number) < 0 || (seq as number) >= header.total_chunks) {
    return "invalid_chunk_seq";
  }
  if (base64DecodedLength(data) !== blindRelayChunkCiphertextBytes(header, seq as number)) {
    return "invalid_chunk_size";
  }
  return null;
}

export function clampBlindRelayTtl(value: unknown): number | null {
  if (value === undefined || value === null) return BLIND_RELAY_DEFAULT_TTL_SECONDS;
  if (!Number.isInteger(value)) return null;
  const ttl = value as number;
  if (ttl < BLIND_RELAY_MIN_TTL_SECONDS || ttl > BLIND_RELAY_MAX_TTL_SECONDS) return null;
  return ttl;
}

/** Parse one client frame. Size is capped before JSON.parse so an
 * oversize frame is never fully materialized as an object. */
export function parseBlindRelayFrame(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > BLIND_RELAY_MAX_FRAME_CHARS) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    if (typeof (parsed as Record<string, unknown>).type !== "string") return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}
