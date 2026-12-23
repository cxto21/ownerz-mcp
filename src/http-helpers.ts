// HTTP helpers shared by the Worker entrypoint. They live outside
// src/index.ts because a module Worker's named exports must be
// handlers or Durable Object classes; exporting constants/functions
// from the entrypoint is rejected by workerd at startup.
import { redactSecrets } from "./secret-redaction";
import { OwnerzError } from "./types";

// Errors raised before any reservation (validation, oversize input, quote
// failures, balance/cap checks) never charge, and must say so instead of
// "unknown". Errors after reservation are refunded by the run wrapper and
// keep "unknown" here because this layer cannot prove the refund landed.
const NOT_CHARGED_CODES = new Set([
  "insufficient_balance", "spending_cap_exceeded", "input_too_large",
  "invalid_input", "invalid_idempotency_key", "tool_not_found",
  "tool_not_executable", "daily_cap_reached", "provider_not_enabled",
]);
export function billingStatusForError(error: unknown): "not_charged" | "unknown" {
  return error instanceof OwnerzError && NOT_CHARGED_CODES.has(error.code)
    ? "not_charged"
    : "unknown";
}

// Bounded request bodies (PQC best-practice: bounded inputs, fail closed).
// Every route reads its body through readBoundedBody with a tier sized to
// the largest legitimate payload downstream, so an oversize upload is
// rejected before it is fully buffered or parsed, and never charged
// (input_too_large is in NOT_CHARGED_CODES above).
// - SMALL (256 KiB): auth, OAuth, session, keys, quotes, payment/channel
//   creation and every other metadata-only route. The largest fields here
//   are a 12,000-char channel-message ciphertext and a 4,000-char
//   ML-DSA-44 public key, so 256 KiB is generous headroom.
// - TEXT (1 MiB): routes whose payload is up to 100,000 characters of
//   text (hosted memory, mail simulate/free-draft); worst-case JSON
//   escaping of 100k chars stays under 1 MiB.
// - LARGE (16 MiB): tool runs/quotes and /mcp (10 MB transcribe input is
//   ~13.4 MB base64; 5 MB PDF/image is ~6.7 MB), mail import (one 5 MB
//   PDF attachment as base64), paid-file-unlock create and channel file
//   upload (20 ciphertext chunks x 360,000 chars = 7.2 MB).
export const BODY_CAP_SMALL_BYTES = 256 * 1024;
export const BODY_CAP_TEXT_BYTES = 1024 * 1024;
export const BODY_CAP_LARGE_BYTES = 16 * 1024 * 1024;

export async function readBoundedBody(request: Request, maxBytes: number): Promise<Uint8Array<ArrayBuffer>> {
  const tooLarge = () => new OwnerzError(
    "input_too_large", `Request body exceeds ${maxBytes} bytes`, 413);
  // Fast-fail on a declared length before reading any of the body.
  const declared = request.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared.trim())
      && Number(declared) > maxBytes) {
    await request.body?.cancel().catch(() => undefined);
    throw tooLarge();
  }
  if (!request.body) return new Uint8Array(0);
  // Streaming cap: a missing or lying Content-Length cannot buffer more
  // than maxBytes; the stream is cancelled as soon as the cap is crossed.
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

export async function readBoundedText(request: Request, maxBytes: number): Promise<string> {
  return new TextDecoder().decode(await readBoundedBody(request, maxBytes));
}

export async function readBoundedJson<T = unknown>(request: Request, maxBytes: number): Promise<T> {
  return JSON.parse(await readBoundedText(request, maxBytes)) as T;
}

// Routes that historically treated a missing/malformed JSON body as {}
// keep that behavior, but an oversize body must fail closed, not be
// swallowed into an empty object.
export async function readBoundedJsonOrEmpty(
  request: Request, maxBytes: number,
): Promise<Record<string, any>> {
  try {
    return await readBoundedJson<Record<string, any>>(request, maxBytes);
  } catch (error) {
    if (error instanceof OwnerzError) throw error;
    return {};
  }
}

// Bounded structured error log: error name plus a truncated, single-line
// message only. Raw error objects can carry request data, tokens, or
// provider payloads and are never logged.
export function logStructuredError(scope: string, error: unknown): void {
  const name = error instanceof Error ? error.name : typeof error;
  const message = error instanceof Error ? error.message : "";
  console.error(JSON.stringify({
    level: "error",
    scope,
    error_name: name.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 64),
    // Generic bearer/field redaction: a session key echoed by a provider
    // or model into an error message must never reach Worker logs.
    message: redactSecrets(message).replace(/[\u0000-\u001f\u007f]+/g, " ").slice(0, 200),
  }));
}

