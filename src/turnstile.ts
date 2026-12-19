import { OwnerzError, type Env } from "./types";

/**
 * Turnstile is disabled by default. It is only enforced when the
 * TURNSTILE_ENABLED var is explicitly "true" or "1" (and a secret is set),
 * so the widget/secret can stay configured while the captcha is off.
 * Wallet challenge and trial claim remain protected by rate limits.
 */
export function turnstileEnabled(env: Env): boolean {
  const flag = String(env.TURNSTILE_ENABLED ?? "").trim().toLowerCase();
  return (flag === "true" || flag === "1") && Boolean(env.TURNSTILE_SECRET_KEY);
}

export async function verifyTurnstile(env: Env, token: unknown, remoteIp?: string): Promise<void> {
  if (!turnstileEnabled(env)) return;
  if (typeof token !== "string" || !token) throw new OwnerzError("captcha_required", "Complete the Turnstile captcha before connecting a wallet or claiming the trial", 403);
  const body = new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY as string, response: token });
  if (remoteIp && remoteIp !== "unknown") body.set("remoteip", remoteIp);
  const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
  const data = await response.json().catch(() => null) as { success?: boolean } | null;
  if (!response.ok || !data?.success) throw new OwnerzError("captcha_failed", "Turnstile verification failed; complete the captcha and retry", 403);
}
