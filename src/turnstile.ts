import { OwnerzError, type Env } from "./types";

/**
 * Turnstile is disabled by default. It is only enforced when the
 * TURNSTILE_ENABLED var is explicitly "true" or "1" (and a secret is set),
 * so the widget/secret can stay configured while the captcha is off.
 * Wallet challenge and trial claim remain protected by rate limits.
 *
 * When enforced, verification fails closed: a missing/oversized token, a
 * network error, a timeout, a non-2xx response, malformed JSON, or any
 * `success` value other than boolean true all deny the request. A
 * siteverify outage must never silently become an open gate.
 */
// Cloudflare documents Turnstile response tokens as at most 2048 chars.
const MAX_TURNSTILE_TOKEN_LENGTH = 2048;
const SITEVERIFY_TIMEOUT_MS = 5000;

export function turnstileEnabled(env: Env): boolean {
  const flag = String(env.TURNSTILE_ENABLED ?? "").trim().toLowerCase();
  return (flag === "true" || flag === "1") && Boolean(env.TURNSTILE_SECRET_KEY);
}

export async function verifyTurnstile(env: Env, token: unknown, remoteIp?: string): Promise<void> {
  if (!turnstileEnabled(env)) return;
  if (typeof token !== "string" || !token) throw new OwnerzError("captcha_required", "Complete the Turnstile captcha before connecting a wallet or claiming the trial", 403);
  if (token.length > MAX_TURNSTILE_TOKEN_LENGTH) throw new OwnerzError("captcha_failed", "Turnstile verification failed; complete the captcha and retry", 403);
  const body = new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY as string, response: token });
  // Bound the forwarded IP (longest IPv6 text form is 45 chars); anything
  // longer is not an IP and is simply omitted, never forwarded as-is.
  if (remoteIp && remoteIp !== "unknown" && remoteIp.length <= 45) body.set("remoteip", remoteIp);
  let data: { success?: unknown } | null;
  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body,
      signal: AbortSignal.timeout(SITEVERIFY_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`siteverify HTTP ${response.status}`);
    data = await response.json().catch(() => null) as { success?: unknown } | null;
  } catch {
    throw new OwnerzError("captcha_failed", "Turnstile verification failed; complete the captcha and retry", 403);
  }
  if (data?.success !== true) throw new OwnerzError("captcha_failed", "Turnstile verification failed; complete the captcha and retry", 403);
}
