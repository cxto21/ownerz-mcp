import { randomToken, tokenHashCandidates, tokenHashHex } from "./crypto";
import { OwnerzError, type AuthContext, type Env } from "./types";

/**
 * Persistent web sessions, following the Sign-In with Ethereum pattern
 * adapted to Starknet SNIP-12: the wallet signs a single-use, server-side
 * nonce challenge once; the server then issues a revocable session behind
 * an httpOnly cookie. Reconnecting restores the account without signing.
 * Signing again is required only when the session expires, is revoked
 * (disconnect, key revoke/rotate, account deletion), on a new device, or
 * for sensitive actions after the step-up window (see requireFreshSignature).
 *
 * The raw token exists only in the cookie. D1 stores its SHA-512 hash
 * (legacy SHA-256 hashes are still accepted on lookup until they expire).
 * The session is bound to an internal kind='session' credential row
 * created at sign-in (random unusable key material, never issued as a
 * bearer key, hidden from key lists and limits), so it inherits that
 * row's scopes and spending cap. Sign-in returns no API-key plaintext;
 * users create real API keys explicitly from the key panel.
 */
export const SESSION_COOKIE = "ownerz_session";
export const SESSION_TTL_SECONDS = 7 * 24 * 3600;
export const STEP_UP_WINDOW_SECONDS = 15 * 60;
const RENEW_AFTER_SECONDS = 3600;

const now = () => Math.floor(Date.now() / 1000);
const id = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;

export function sessionCookieHeader(token: string, request: Request, maxAge = SESSION_TTL_SECONDS): string {
  const secure = new URL(request.url).protocol === "https:";
  return [
    `${SESSION_COOKIE}=${token}`,
    "Path=/",
    `Max-Age=${maxAge}`,
    "HttpOnly",
    "SameSite=Lax",
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

export function clearSessionCookieHeader(request: Request): string {
  return sessionCookieHeader("", request, 0);
}

export function sessionTokenFromRequest(request: Request): string {
  const cookie = request.headers.get("cookie") ?? "";
  for (const part of cookie.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE) return rest.join("=").trim();
  }
  return "";
}

/**
 * Cookie-authenticated mutations require a custom header a cross-site form
 * cannot set (CSRF defense on top of SameSite=Lax), and a same-origin
 * Origin when the browser sends one. Bearer API-key requests are exempt:
 * they carry no ambient credential.
 */
function csrfOk(request: Request): boolean {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return true;
  if (request.headers.get("x-ownerz-csrf") !== "1") return false;
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      if (new URL(origin).host !== new URL(request.url).host) return false;
    } catch {
      return false;
    }
  }
  return true;
}

export async function createWebSession(
  env: Env,
  accountId: string,
  apiKeyId: string,
  walletAddress: string,
): Promise<{ token: string; sessionId: string; expiresAt: number }> {
  const token = `ownerz_sess_${randomToken(32)}`;
  const sessionId = id("sess");
  const timestamp = now();
  const expiresAt = timestamp + SESSION_TTL_SECONDS;
  await env.DB.prepare(
    `INSERT INTO web_sessions
       (id, account_id, api_key_id, wallet_address, token_hash, authenticated_at, expires_at, last_seen_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(sessionId, accountId, apiKeyId, walletAddress, await tokenHashHex(token), timestamp, expiresAt, timestamp, timestamp).run();
  return { token, sessionId, expiresAt };
}

export async function authenticateSession(env: Env, request: Request): Promise<AuthContext | null> {
  const token = sessionTokenFromRequest(request);
  if (!token || !csrfOk(request)) return null;
  const row = await env.DB.prepare(
    `SELECT s.id AS session_id, s.account_id, s.api_key_id, s.wallet_address,
            s.authenticated_at, s.expires_at AS session_expires_at, s.revoked_at AS session_revoked_at,
            k.scopes, k.spending_cap_credits, k.kind AS key_kind, k.expires_at AS key_expires_at, k.revoked_at AS key_revoked_at,
            a.deleted_at
       FROM web_sessions s
       JOIN api_keys k ON k.id = s.api_key_id
       JOIN accounts a ON a.id = s.account_id
      WHERE s.token_hash IN (?, ?)`,
  ).bind(...await tokenHashCandidates(token)).first<Record<string, unknown>>();
  if (
    !row || row.deleted_at || row.session_revoked_at || row.key_revoked_at ||
    Number(row.session_expires_at) <= now() || Number(row.key_expires_at) <= now()
  ) return null;
  return {
    accountId: String(row.account_id),
    apiKeyId: String(row.api_key_id),
    walletAddress: String(row.wallet_address),
    scopes: JSON.parse(String(row.scopes)) as string[],
    spendingCapCredits: Number(row.spending_cap_credits),
    authMethod: "session",
    apiKeyKind: (String(row.key_kind ?? "session") === "api_key" ? "user" : String(row.key_kind ?? "session")) as AuthContext["apiKeyKind"],
    sessionId: String(row.session_id),
    sessionAuthenticatedAt: Number(row.authenticated_at),
    sessionExpiresAt: Number(row.session_expires_at),
  };
}

/**
 * Sliding renewal: at most once an hour, extend a live session to a full
 * TTL from now and return the Set-Cookie value to send back. Returns null
 * when there is no live session or renewal is not due yet.
 */
export async function touchWebSession(env: Env, request: Request): Promise<string | null> {
  const token = sessionTokenFromRequest(request);
  if (!token) return null;
  const row = await env.DB.prepare(
    "SELECT id, expires_at, last_seen_at, revoked_at FROM web_sessions WHERE token_hash IN (?, ?)",
  ).bind(...await tokenHashCandidates(token)).first<Record<string, unknown>>();
  if (!row || row.revoked_at || Number(row.expires_at) <= now()) return null;
  if (now() - Number(row.last_seen_at) < RENEW_AFTER_SECONDS) return null;
  const expiresAt = now() + SESSION_TTL_SECONDS;
  await env.DB.prepare("UPDATE web_sessions SET expires_at = ?, last_seen_at = ? WHERE id = ? AND revoked_at IS NULL")
    .bind(expiresAt, now(), String(row.id)).run();
  return sessionCookieHeader(token, request);
}

export async function revokeWebSession(env: Env, request: Request): Promise<boolean> {
  const token = sessionTokenFromRequest(request);
  if (!token) return false;
  const result = await env.DB.prepare(
    "UPDATE web_sessions SET revoked_at = ? WHERE token_hash IN (?, ?) AND revoked_at IS NULL",
  ).bind(now(), ...await tokenHashCandidates(token)).run();
  return Boolean(result.meta.changes);
}

/** Legacy sessions bound to a user key: after rotating that key, keep the
 * session alive on the replacement. New sessions bind to kind='session'
 * rows, which key endpoints can never rotate, so this is legacy-only. */
export async function rebindWebSession(env: Env, sessionId: string, newApiKeyId: string): Promise<void> {
  await env.DB.prepare(
    "UPDATE web_sessions SET api_key_id = ?, authenticated_at = ?, last_seen_at = ? WHERE id = ? AND revoked_at IS NULL",
  ).bind(newApiKeyId, now(), now(), sessionId).run();
}

/**
 * Sensitive actions (rotate/revoke API keys, account deletion) require a
 * signature no older than the step-up window when authenticated by cookie
 * session. Bearer API-key possession is its own credential and is exempt.
 */
export function requireFreshSignature(auth: AuthContext): void {
  if (auth.authMethod !== "session") return;
  if (now() - Number(auth.sessionAuthenticatedAt ?? 0) <= STEP_UP_WINDOW_SECONDS) return;
  throw new OwnerzError(
    "step_up_required",
    "This sensitive action needs a fresh wallet signature. Sign the Ownerz challenge again, then retry.",
    403,
  );
}
