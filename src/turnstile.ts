import { OwnerzError, type Env } from "./types";
export async function verifyTurnstile(env: Env, token: unknown, remoteIp?: string): Promise<void> {
  if (!env.TURNSTILE_SECRET_KEY) return;
  if (typeof token !== "string" || !token) throw new OwnerzError("captcha_required", "Complete the Turnstile captcha before connecting a wallet or claiming the trial", 403);
  const body = new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY, response: token });
  if (remoteIp && remoteIp !== "unknown") body.set("remoteip", remoteIp);
  const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
  const data = await response.json().catch(() => null) as { success?: boolean } | null;
  if (!response.ok || !data?.success) throw new OwnerzError("captcha_failed", "Turnstile verification failed; complete the captcha and retry", 403);
}
