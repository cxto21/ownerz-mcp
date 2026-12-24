import { OwnerzValidationError } from "./errors.ts";
import { assertWebhookSecret } from "./keys.ts";

const encoder = new TextEncoder();
async function hmacSha512Hex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret) as BufferSource,
    { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(payload) as BufferSource);
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
/** Verify `Ownerz-Signature: t=<unix>,v1=<hex HMAC-SHA-512>` over `${t}.${rawBody}`. */
export async function verifyWebhookSignature(
  secret: string, rawBody: string, header: string,
  toleranceSeconds = 300, at = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  assertWebhookSecret(secret);
  const match = /^t=(\d+),v1=([a-f0-9]{128})$/.exec(header.trim());
  if (!match) return false;
  const timestamp = Number(match[1]);
  if (!Number.isFinite(timestamp) || Math.abs(at - timestamp) > toleranceSeconds) return false;
  return timingSafeEqual(await hmacSha512Hex(secret, `${timestamp}.${rawBody}`), match[2]);
}
export async function signWebhookPayload(secret: string, rawBody: string, timestamp: number): Promise<string> {
  assertWebhookSecret(secret);
  if (!Number.isInteger(timestamp) || timestamp < 0) throw new OwnerzValidationError("timestamp must be unix seconds");
  return `t=${timestamp},v1=${await hmacSha512Hex(secret, `${timestamp}.${rawBody}`)}`;
}
