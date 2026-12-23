import { randomToken, tokenHashCandidates, tokenHashHex } from "./crypto";
import { OwnerzError, type AuthContext, type Env } from "./types";
import { credentialNetwork, type Network } from "./network";

/**
 * Persistent web sessions, following the Sign-In with Ethereum pattern
 * adapted to Starknet SNIP-12: the wallet signs a single-use, server-side
 * nonce challenge once; the server then issues a revocable session behind
 * an httpOnly cookie. Reconnecting restores the account without signing.
 * Sliding renewal is capped at 30 days from creation. Signing again is
 * required when that absolute cap or the idle expiry is reached, is revoked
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
/** Hard ceiling from creation; sliding renewal can never pass it. */
export const SESSION_ABSOLUTE_TTL_SECONDS = 30 * 24 * 3600;
export const STEP_UP_WINDOW_SECONDS = 15 * 60;
const RENEW_AFTER_SECONDS = 3600;
// Issued tokens are "ownerz_sess_" + 43-char base64url (32 random bytes =
// 256-bit entropy). The cap only bounds hashing/lookup of presented
// cookies; legacy tokens of any shorter length still resolve by hash.
const MAX_SESSION_TOKEN_LENGTH = 256;
// Small tolerance for clock skew on authenticated_at; anything further in
// the future is corrupt/tampered and must not satisfy the step-up window.
const MAX_CLOCK_SKEW_SECONDS = 60;

/** Finite-number coercion for DB fields: NaN must never compare as
 * "not expired" (NaN <= now is false), so corrupt rows fail closed. */
function finiteNumber(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

const now = () => Math.floor(Date.now() / 1000);
const id = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;

export function sessionCookieHeader(token: string, request: Request, maxAge = SESSION_TTL_SECONDS): string {
  const secure = new URL(request.url).protocol === "https:";
  maxAge = Number.isFinite(maxAge) ? Math.min(Math.max(Math.floor(maxAge), 0), SESSION_TTL_SECONDS) : 0;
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
    if (name === SESSION_COOKIE) {
      const token = rest.join("=").trim();
      return token.length <= MAX_SESSION_TOKEN_LENGTH ? token : "";
    }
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
  network: Network = "starknet-sepolia",
): Promise<{ token: string; sessionId: string; expiresAt: number }> {
  const token = `ownerz_sess_${randomToken(32)}`;
  const sessionId = id("sess");
  const timestamp = now();
  const expiresAt = timestamp + SESSION_TTL_SECONDS;
  await env.DB.prepare(
    `INSERT INTO web_sessions
       (id, account_id, api_key_id, wallet_address, token_hash, authenticated_at, expires_at, last_seen_at, created_at, network)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(sessionId, accountId, apiKeyId, walletAddress, await tokenHashHex(token), timestamp, expiresAt, timestamp, timestamp, network).run();
  return { token, sessionId, expiresAt };
}

export async function authenticateSession(env: Env, request: Request): Promise<AuthContext | null> {
  const token = sessionTokenFromRequest(request);
  if (!token || !csrfOk(request)) return null;
  const row = await env.DB.prepare(
    `SELECT s.id AS session_id, s.account_id, s.api_key_id, s.wallet_address, s.network AS session_network,
            s.authenticated_at, s.created_at AS session_created_at, s.expires_at AS session_expires_at, s.revoked_at AS session_revoked_at,
            k.scopes, k.spending_cap_credits, k.kind AS key_kind, k.network AS key_network, k.expires_at AS key_expires_at, k.revoked_at AS key_revoked_at,
            a.deleted_at
       FROM web_sessions s
       JOIN api_keys k ON k.id = s.api_key_id
       JOIN accounts a ON a.id = s.account_id
      WHERE s.token_hash IN (?, ?)`,
  ).bind(...await tokenHashCandidates(token)).first<Record<string, unknown>>();
  if (!row || row.deleted_at || row.session_revoked_at || row.key_revoked_at) return null;
  const sessionExpiresAt = finiteNumber(row.session_expires_at);
  const keyExpiresAt = finiteNumber(row.key_expires_at);
  const authenticatedAt = finiteNumber(row.authenticated_at);
  const sessionCreatedAt = finiteNumber(row.session_created_at);
  const spendingCapCredits = finiteNumber(row.spending_cap_credits);
  if (
    sessionExpiresAt === null || sessionExpiresAt <= now() ||
    keyExpiresAt === null || keyExpiresAt <= now() ||
    authenticatedAt === null || sessionCreatedAt === null ||
    sessionCreatedAt + SESSION_ABSOLUTE_TTL_SECONDS <= now() ||
    spendingCapCredits === null || spendingCapCredits < 0
  ) return null;
  let scopes: unknown;
  try {
    scopes = JSON.parse(String(row.scopes));
  } catch {
    return null;
  }
  if (!Array.isArray(scopes) || !scopes.every((scope) => typeof scope === "string")) return null;
  // Session and its backing credential must agree on network (slice
  // 0.4): a Sepolia session never authenticates as mainnet, and a
  // corrupt/mismatched pair fails closed.
  const network = credentialNetwork(row.session_network ?? "starknet-sepolia");
  const keyNetwork = credentialNetwork(row.key_network ?? "starknet-sepolia");
  if (!network || !keyNetwork || network !== keyNetwork) return null;
  return {
    accountId: String(row.account_id),
    apiKeyId: String(row.api_key_id),
    walletAddress: String(row.wallet_address),
    scopes,
    spendingCapCredits,
    authMethod: "session",
    apiKeyKind: (String(row.key_kind ?? "session") === "api_key" ? "user" : String(row.key_kind ?? "session")) as AuthContext["apiKeyKind"],
    network,
    sessionId: String(row.session_id),
    sessionAuthenticatedAt: authenticatedAt,
    sessionExpiresAt,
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
    "SELECT id, expires_at, last_seen_at, created_at, revoked_at FROM web_sessions WHERE token_hash IN (?, ?)",
  ).bind(...await tokenHashCandidates(token)).first<Record<string, unknown>>();
  const rowExpiresAt = row ? finiteNumber(row.expires_at) : null;
  const lastSeenAt = row ? finiteNumber(row.last_seen_at) : null;
  const createdAt = row ? finiteNumber(row.created_at) : null;
  if (!row || row.revoked_at || rowExpiresAt === null || rowExpiresAt <= now() || lastSeenAt === null || createdAt === null
      || createdAt + SESSION_ABSOLUTE_TTL_SECONDS <= now()) return null;
  if (now() - lastSeenAt < RENEW_AFTER_SECONDS) return null;
  const timestamp = now();
  const expiresAt = Math.min(timestamp + SESSION_TTL_SECONDS, createdAt + SESSION_ABSOLUTE_TTL_SECONDS);
  // Re-check expiry/revocation in the UPDATE itself so a session that
  // expired or was revoked between SELECT and UPDATE is never resurrected.
  const result = await env.DB.prepare(
    "UPDATE web_sessions SET expires_at = ?, last_seen_at = ? WHERE id = ? AND revoked_at IS NULL AND expires_at > ?",
  ).bind(expiresAt, timestamp, String(row.id), timestamp).run();
  if (!result.meta.changes) return null;
  return sessionCookieHeader(token, request, expiresAt - timestamp);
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
  // Rebinding never crosses networks: the replacement key must carry
  // the session's network.
  await env.DB.prepare(
    `UPDATE web_sessions SET api_key_id = ?, authenticated_at = ?, last_seen_at = ?
      WHERE id = ? AND revoked_at IS NULL
        AND EXISTS (SELECT 1 FROM api_keys
                     WHERE api_keys.id = ? AND api_keys.network = web_sessions.network)`,
  ).bind(newApiKeyId, now(), now(), sessionId, newApiKeyId).run();
}

/**
 * Sensitive actions (rotate/revoke API keys, account deletion) require a
 * signature no older than the step-up window when authenticated by cookie
 * session. Bearer API-key possession is its own credential and is exempt.
 */
export function requireFreshSignature(auth: AuthContext): void {
  if (auth.authMethod !== "session") return;
  const authenticatedAt = finiteNumber(auth.sessionAuthenticatedAt);
  const age = authenticatedAt === null ? null : now() - authenticatedAt;
  if (age !== null && age >= -MAX_CLOCK_SKEW_SECONDS && age <= STEP_UP_WINDOW_SECONDS) return;
  throw new OwnerzError(
    "step_up_required",
    "This sensitive action needs a fresh wallet signature. Sign the Ownerz challenge again, then retry.",
    403,
  );
}
