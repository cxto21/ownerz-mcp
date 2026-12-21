import { fromBase64 } from "../crypto";
import { OwnerzError } from "../types";

export const MAX_TEXT = 100_000;

export function requireText(input: Record<string, unknown>): string {
  const raw = input.text;
  // Fail closed on structured values: coercing an object/array through
  // String() would run arbitrary toString work and can materialize an
  // unbounded string before the length check below ever runs. Plain
  // numbers/booleans keep their historical coercion.
  if (raw !== null && raw !== undefined && typeof raw !== "string" && typeof raw !== "number" && typeof raw !== "boolean") {
    throw new OwnerzError("invalid_input", "text must be a string");
  }
  const text = String(raw ?? "");
  if (!text.trim()) throw new OwnerzError("invalid_input", "text is required");
  if (text.length > MAX_TEXT) throw new OwnerzError("input_too_large", "text exceeds 100,000 characters", 413);
  return text;
}

/** Optional short string input (for example a title), sliced before any
 * regex or rendering work runs on it. Non-strings become the fallback
 * instead of being coerced through String(). */
export function boundedOptionalText(value: unknown, maxChars: number, fallback = ""): string {
  return typeof value === "string" ? value.slice(0, maxChars) : fallback;
}

/** Decode base64 with the encoded length checked before decoding, so an
 * oversized payload is rejected without allocating the decoded buffer. */
export function decodeBase64Capped(value: unknown, maxBytes: number, field: string): Uint8Array {
  if (typeof value !== "string" || !value.trim()) {
    throw new OwnerzError("invalid_input", `${field} is required`);
  }
  const encoded = value.replace(/\s/g, "");
  if (encoded.length > Math.ceil(maxBytes / 3) * 4 + 4) {
    throw new OwnerzError("input_too_large", `${field} exceeds ${maxBytes.toLocaleString("en-US")} bytes`, 413);
  }
  let bytes: Uint8Array;
  try {
    bytes = fromBase64(encoded);
  } catch {
    throw new OwnerzError("invalid_input", `${field} is not valid base64`);
  }
  if (bytes.length > maxBytes) {
    throw new OwnerzError("input_too_large", `${field} exceeds ${maxBytes.toLocaleString("en-US")} bytes`, 413);
  }
  return bytes;
}

/** Provider-returned text, bounded before any splitting/regex work.
 * Non-strings become "" (fail closed) instead of leaking objects. */
export function capProviderText(value: unknown, maxChars: number): string {
  return typeof value === "string" ? value.slice(0, maxChars) : "";
}

function sanitizeCap(maxBytes: number): number {
  // A non-finite or negative cap is a caller bug; fail closed at zero
  // rather than letting NaN comparisons disable the bound entirely.
  return Number.isFinite(maxBytes) ? Math.max(0, Math.floor(maxBytes)) : 0;
}

function declaredLength(response: Response): number | null {
  const raw = response.headers.get("content-length")?.trim();
  // Only a plain non-negative integer is trusted for the fast fail; the
  // streamed byte count stays authoritative because the header can lie.
  return raw && /^\d+$/.test(raw) ? Number(raw) : null;
}

/** Read a provider/fetch response body with a hard byte cap. The body is
 * consumed chunk by chunk and cancelled as soon as the cap is exceeded,
 * so an oversized or endless response is never fully buffered the way an
 * unbounded response.arrayBuffer() would buffer it. A declared
 * Content-Length over the cap fails fast without reading at all. */
export async function readResponseBytesCapped(
  response: Response,
  maxBytes: number,
  makeTooLargeError: () => OwnerzError,
): Promise<Uint8Array> {
  const cap = sanitizeCap(maxBytes);
  const declared = declaredLength(response);
  if (declared !== null && declared > cap) {
    await response.body?.cancel().catch(() => undefined);
    throw makeTooLargeError();
  }
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      // Check before retaining the chunk: memory held stays within the
      // cap plus at most the one chunk the runtime already handed us.
      if (total + value.byteLength > cap) {
        await reader.cancel().catch(() => undefined);
        throw makeTooLargeError();
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** Truncating variant for surfaces whose contract is a capped prefix of
 * the body (ZOR): reads at most maxBytes, cancels the stream past the
 * cap, and reports whether truncation happened. */
export async function readResponseBytesTruncated(
  response: Response,
  maxBytes: number,
): Promise<{ data: Uint8Array; bytes: number; truncated: boolean }> {
  const cap = sanitizeCap(maxBytes);
  if (!response.body) return { data: new Uint8Array(), bytes: 0, truncated: false };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      if (total + value.byteLength > cap) {
        const keep = cap - total;
        if (keep > 0) chunks.push(value.subarray(0, keep));
        total = cap;
        truncated = true;
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  const data = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    data.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { data, bytes: total, truncated };
}

/** Bound how long the Worker waits on a provider binding call. The
 * binding APIs expose no AbortSignal, so this cannot cancel provider-side
 * work; it fails the request closed (credits refunded by the caller path)
 * instead of hanging until the platform kills it. */
export async function withProviderTimeout<T>(work: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new OwnerzError("provider_failed", `${label} timed out; credits refunded`, 502)),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
