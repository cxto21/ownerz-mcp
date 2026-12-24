import { randomToken, sha512Hex, timingSafeEqual, tokenHashCandidates, tokenHashHex } from "../crypto";
import { authenticateSession, requireFreshSignature } from "../session";
import { consumeRateLimit, recordAuditEvent } from "../security";
import { OwnerzError, type AuthContext, type Env } from "../types";

/**
 * Ownerz Platform + Connect — shared validation and authentication.
 *
 * Testnet/demo only: every platform product, key, session and debit is
 * bound to Starknet Sepolia. A mainnet credential is rejected here
 * before anything can spend, and the migration CHECKs the network
 * column, so platform code has no path to a mainnet balance.
 *
 * Credential matrix (enforced in this module, tested in
 * tests/platform-auth.test.ts):
 * - Developer (product owner): sensitive management (register, update,
 *   key create/rotate/revoke, webhook secret, suspend/delete, session
 *   revoke) requires a Sepolia wallet session with a fresh signature;
 *   bearer API keys are forbidden there. Read-only developer views
 *   accept that session or a non-trial, unexhausted bearer carrying the
 *   explicit platform:manage scope. Never a product key: a leaked
 *   secret key cannot register products or rotate keys.
 * - Publishable key (ow_pk_test_...): public identifier for browsers.
 *   Requires an allowlisted Origin on every request. Read/connect
 *   scopes only; can never charge, write storage or create primitives.
 * - Secret key (ow_sk_test_...): server-to-server only. Stored as a
 *   SHA-512 hash plus display prefix, shown once. Rejected when an
 *   Origin header is present (a secret in a browser is a leak).
 * - Connect session (ow_sess_...): short-lived (1 hour), scoped and
 *   spend-capped user session issued by the hosted Connect page after
 *   PKCE authorization-code exchange. Stored hash-only.
 */

export interface PlatformEnv extends Env {
  /** Platform routes stay 503 until explicitly enabled ("true"/"1"). */
  PLATFORM_ENABLED?: string;
}

export interface PlatformOptions {
  /**
   * Developer authentication override for the integrator/tests. The
   * default resolves the existing Ownerz session cookie or API key.
   */
  authenticateDeveloper?: (env: PlatformEnv, request: Request) => Promise<AuthContext | null>;
  /** Fetch implementation for webhook delivery (tests inject a fake). */
  fetchImpl?: typeof fetch;
}

export const PLATFORM_NETWORK = "starknet-sepolia" as const;
export const PLATFORM_SESSION_TTL_SECONDS = 3600;
export const PLATFORM_CODE_TTL_SECONDS = 300;
export const PLATFORM_MAX_PRODUCTS_PER_ACCOUNT = 10;
export const PLATFORM_MAX_KEYS_PER_PRODUCT = 10;
export const PLATFORM_MAX_ORIGINS = 10;
export const PLATFORM_MAX_REDIRECT_URIS = 10;
export const PLATFORM_CAP_CHOICES = [0, 100, 500, 1000, 5000, 10000] as const;
/** Explicit scope a non-trial Ownerz bearer needs for developer reads. */
export const PLATFORM_MANAGE_SCOPE = "platform:manage";
export const PLATFORM_LEASE_SECONDS = 120;

export const PLATFORM_SCOPES = [
  "platform:read",
  "connect:start",
  "connect:exchange",
  "storage:read",
  "storage:write",
  "channels:create",
  "payments:create",
  "unlocks:create",
  "entitlements:read",
  "entitlements:write",
  "billing:charge",
] as const;
export type PlatformScope = (typeof PLATFORM_SCOPES)[number];

/** Scopes a publishable (browser) key may ever carry. */
export const PUBLISHABLE_SCOPES: readonly PlatformScope[] = ["platform:read", "connect:start"];
/** Scopes a Connect user session may be granted on the consent page. */
export const CONNECT_SCOPES: readonly PlatformScope[] = [
  "platform:read",
  "storage:read",
  "storage:write",
  "channels:create",
  "payments:create",
  "unlocks:create",
  "entitlements:read",
  "billing:charge",
];

export const PLATFORM_SCOPE_LABELS: Record<string, string> = {
  "platform:read": "Read this product's public platform info",
  "connect:start": "Start a Connect sign-in for this product",
  "connect:exchange": "Exchange Connect authorization codes (server only)",
  "storage:read": "Read your stored data in this product",
  "storage:write": "Store data for you in this product (priced by size and time)",
  "channels:create": "Create private encrypted channels for you",
  "payments:create": "Create payment requests payable to your wallet",
  "unlocks:create": "Create paid file unlocks sold by your wallet",
  "entitlements:read": "Check what you are entitled to in this product",
  "entitlements:write": "Grant or revoke entitlements (server only)",
  "billing:charge": "Charge your Ownerz credits up to the cap below",
};

export const now = () => Math.floor(Date.now() / 1000);
export const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;

export function platformEnabled(env: PlatformEnv): boolean {
  return env.PLATFORM_ENABLED === "true" || env.PLATFORM_ENABLED === "1";
}

export function assertPlatformEnabled(env: PlatformEnv): void {
  if (!platformEnabled(env)) {
    throw new OwnerzError(
      "platform_not_enabled",
      "Ownerz Platform is not enabled on this deployment (testnet/demo gate). No credits were charged.",
      503,
    );
  }
}

export function finiteInt(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? Math.floor(n) : null;
}

export function boundedString(value: unknown, field: string, max: number, min = 0): string {
  if (typeof value !== "string" || value.length < min || value.length > max) {
    throw new OwnerzError("invalid_input", `${field} must be a string of ${min}-${max} characters`);
  }
  return value;
}

export function parseScopes(value: unknown, allowed: readonly PlatformScope[], field = "scopes"): PlatformScope[] {
  const raw = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[\s,]+/).filter(Boolean)
      : [];
  if (raw.length > PLATFORM_SCOPES.length) {
    throw new OwnerzError("invalid_scope", `${field} has too many entries`);
  }
  const scopes = [...new Set(raw.map((s) => String(s)))];
  for (const scope of scopes) {
    if (!(PLATFORM_SCOPES as readonly string[]).includes(scope)) {
      throw new OwnerzError("invalid_scope", `Unknown scope: ${scope}. Supported: ${PLATFORM_SCOPES.join(" ")}`);
    }
    if (!allowed.includes(scope as PlatformScope)) {
      throw new OwnerzError("invalid_scope", `Scope ${scope} is not allowed for this credential type`);
    }
  }
  return scopes as PlatformScope[];
}

export function storedScopes(value: unknown): string[] {
  try {
    const parsed = JSON.parse(String(value ?? "[]")) as unknown;
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === "string") : [];
  } catch {
    return [];
  }
}

/** Stored scopes, fail-closed: corrupt JSON, non-strings, duplicates or
 * scopes outside the allowed set for this credential kind are invalid. */
export function storedScopesStrict(value: unknown, allowed: readonly string[]): string[] | null {
  try {
    const parsed = JSON.parse(String(value ?? "")) as unknown;
    if (!Array.isArray(parsed) || parsed.length > PLATFORM_SCOPES.length) return null;
    if (!parsed.every((x) => typeof x === "string" && allowed.includes(x))) return null;
    const scopes = parsed as string[];
    return new Set(scopes).size === scopes.length ? scopes : null;
  } catch { return null; }
}

/** Corrupt expiry fails closed. Null expiry is only valid when allowed. */
export function expiryValid(value: unknown, allowNull: boolean): boolean {
  if (value === null || value === undefined) return allowNull;
  const n = Number(value);
  return Number.isFinite(n) && n > now();
}

export function storedStringList(value: unknown): string[] {
  try {
    const parsed = JSON.parse(String(value ?? "[]")) as unknown;
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === "string") : [];
  } catch {
    return [];
  }
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "::1";
}

/**
 * Exact-origin allowlist entries: https origins, or http only on
 * loopback for local development. No wildcards, paths, queries or
 * credentials in v1 — an origin is scheme + host + port, nothing else.
 */
export function normalizeOrigin(value: unknown): string {
  const raw = boundedString(value, "origin", 256, 1).trim();
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new OwnerzError("invalid_origin", `Not a valid origin: ${raw}`);
  }
  if (url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) {
    throw new OwnerzError("invalid_origin", "Origins must be scheme://host[:port] with no path, query or credentials");
  }
  if (url.protocol === "http:" && !isLoopbackHost(url.hostname)) {
    throw new OwnerzError("invalid_origin", "http origins are only allowed on loopback; use https");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new OwnerzError("invalid_origin", "Origins must use https (http only on loopback)");
  }
  if (url.hostname.includes("*")) {
    throw new OwnerzError("invalid_origin", "Wildcard origins are not supported; list each exact origin");
  }
  return url.origin;
}

export function parseOrigins(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > PLATFORM_MAX_ORIGINS) {
    throw new OwnerzError("invalid_origin", `allowed_origins must be an array of at most ${PLATFORM_MAX_ORIGINS} origins`);
  }
  return [...new Set(value.map(normalizeOrigin))];
}

/** Redirect URIs: https, or http on loopback; exact-match only. */
export function normalizeRedirectUri(value: unknown): string {
  const raw = boundedString(value, "redirect_uri", 2048, 1).trim();
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new OwnerzError("invalid_redirect_uri", "redirect_uri is not a valid URL");
  }
  if (url.hash || url.username || url.password) {
    throw new OwnerzError("invalid_redirect_uri", "redirect_uri must not carry a fragment or credentials");
  }
  if (url.protocol === "http:" && !isLoopbackHost(url.hostname)) {
    throw new OwnerzError("invalid_redirect_uri", "http redirect URIs are only allowed on loopback; use https");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new OwnerzError("invalid_redirect_uri", "redirect_uri must use https (http only on loopback)");
  }
  return url.toString();
}

export function parseRedirectUris(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > PLATFORM_MAX_REDIRECT_URIS) {
    throw new OwnerzError("invalid_redirect_uri", `redirect_uris must be an array of at most ${PLATFORM_MAX_REDIRECT_URIS} URIs`);
  }
  return [...new Set(value.map(normalizeRedirectUri))];
}

export function requestOrigin(request: Request): string | null {
  const origin = request.headers.get("origin");
  if (!origin || origin.length > 256) return null;
  try {
    return new URL(origin).origin;
  } catch {
    return null;
  }
}

export interface PlatformProduct {
  id: string;
  ownerAccountId: string;
  slug: string;
  name: string;
  status: string;
  billingMode: "developer" | "user" | "hybrid";
  developerShareBps: number;
  allowedOrigins: string[];
  redirectUris: string[];
  webhookUrl: string | null;
  webhookSecretVersion: number;
  webhookSecretConfigured: boolean;
  maxChargeCredits: number;
  dailyCapCredits: number;
  storageQuotaBytes: number;
  backingApiKeyId: string | null;
  ownerDeleted: boolean;
  ownerWalletAddress: string | null;
  createdAt: number;
  updatedAt: number;
}

export function productFromRow(row: Record<string, unknown>): PlatformProduct {
  const mode = String(row.billing_mode ?? "");
  const rawStatus = String(row.status ?? "");
  const slug = String(row.slug ?? "");
  const deleted = slug.startsWith("deleted-");
  const share = finiteInt(row.developer_share_bps);
  const maxCharge = finiteInt(row.max_charge_credits);
  const dailyCap = finiteInt(row.daily_cap_credits);
  const quota = finiteInt(row.storage_quota_bytes);
  const version = finiteInt(row.webhook_secret_version);
  if ((mode !== "developer" && mode !== "user" && mode !== "hybrid")
      || (rawStatus !== "active" && rawStatus !== "suspended")
      || share === null || share < 0 || share > 10000
      || (mode === "developer" && share !== 10000)
      || (mode === "user" && share !== 0)
      || (mode === "hybrid" && (share < 1 || share > 9999))
      || maxCharge === null || maxCharge < 1 || maxCharge > 100000
      || dailyCap === null || dailyCap < 1 || dailyCap > 1000000
      || quota === null || quota < 1024 || quota > 104857600
      || version === null || version < 1
      || String(row.network ?? PLATFORM_NETWORK) !== PLATFORM_NETWORK) {
    throw new OwnerzError("product_misconfigured", "Product configuration is corrupt; no credits were charged.", 503);
  }
  return {
    id: String(row.id),
    ownerAccountId: String(row.owner_account_id),
    slug,
    name: String(row.name),
    status: deleted ? "deleted" : rawStatus,
    billingMode: mode,
    developerShareBps: share,
    allowedOrigins: storedStringList(row.allowed_origins),
    redirectUris: storedStringList(row.redirect_uris),
    webhookUrl: row.webhook_url ? String(row.webhook_url) : null,
    webhookSecretVersion: version,
    webhookSecretConfigured: Boolean(row.webhook_secret_hash),
    maxChargeCredits: maxCharge,
    dailyCapCredits: dailyCap,
    storageQuotaBytes: quota,
    backingApiKeyId: row.backing_api_key_id ? String(row.backing_api_key_id) : null,
    ownerDeleted: Boolean(row.owner_deleted_at),
    ownerWalletAddress: row.owner_wallet_address ? String(row.owner_wallet_address) : null,
    createdAt: finiteInt(row.created_at) ?? 0,
    updatedAt: finiteInt(row.updated_at) ?? 0,
  };
}

export async function getProduct(env: PlatformEnv, productId: string): Promise<PlatformProduct | null> {
  if (!/^prod_[a-f0-9]{32}$/.test(productId)) return null;
  const row = await env.DB.prepare(
    `SELECT p.*, a.deleted_at AS owner_deleted_at, a.wallet_address AS owner_wallet_address
       FROM platform_products p LEFT JOIN accounts a ON a.id = p.owner_account_id
      WHERE p.id = ?`,
  ).bind(productId).first<Record<string, unknown>>();
  return row ? productFromRow(row) : null;
}

export function assertProductActive(product: PlatformProduct): void {
  if (product.ownerDeleted) {
    throw new OwnerzError("account_deleted", "The product owner account is deleted. No credits were charged.", 403);
  }
  if (product.status !== "active") {
    throw new OwnerzError("product_suspended", "This product is suspended or deleted. No credits were charged.", 403);
  }
}

export function assertOriginAllowed(product: PlatformProduct, request: Request): string {
  const origin = requestOrigin(request);
  if (!origin) {
    throw new OwnerzError("origin_required", "This credential requires an Origin header from an allowlisted origin", 403);
  }
  if (!product.allowedOrigins.includes(origin)) {
    throw new OwnerzError("origin_not_allowed", `Origin ${origin} is not in this product's allowlist`, 403);
  }
  return origin;
}

export type PlatformCredential =
  | { kind: "publishable"; product: PlatformProduct; keyId: string; scopes: string[]; origin: string }
  | { kind: "secret"; product: PlatformProduct; keyId: string; scopes: string[]; spendingCapCredits: number; spentCredits: number }
  | {
      kind: "session";
      product: PlatformProduct;
      sessionId: string;
      accountId: string;
      scopes: string[];
      spendingCapCredits: number;
      spentCredits: number;
      expiresAt: number;
    };

/** Strict Authorization parsing: a present-but-malformed header fails
 * closed instead of falling back to a cookie or anonymous access. */
export function bearerTokenStrict(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (header === null) return null;
  const match = /^Bearer ([A-Za-z0-9._~+/=-]{8,256})$/.exec(header.trim());
  if (!match) throw new OwnerzError("invalid_authorization", "Authorization header is malformed", 401);
  return match[1];
}
function bearerToken(request: Request): string { return bearerTokenStrict(request) ?? ""; }

async function touchKeyLastUsed(env: PlatformEnv, keyId: string): Promise<void> {
  const ts = now();
  await env.DB.prepare(
    "UPDATE platform_keys SET last_used_at = ? WHERE id = ? AND (last_used_at IS NULL OR last_used_at <= ?)",
  ).bind(ts, keyId, ts - 3600).run().catch(() => undefined);
}

/**
 * Resolve a platform credential from the Authorization header:
 * publishable key, secret key, or Connect session token. Returns null
 * only when no platform credential is presented (a core Ownerz bearer
 * is not a platform credential); throws on a presented but invalid,
 * revoked, expired, corrupt or misused credential.
 */
export async function authenticatePlatformCredential(
  env: PlatformEnv,
  request: Request,
): Promise<PlatformCredential | null> {
  const bearer = bearerTokenStrict(request);
  const pkHeaderRaw = request.headers.get("x-ownerz-publishable-key");
  const pkHeader = pkHeaderRaw === null ? null : pkHeaderRaw.trim();
  if (pkHeader !== null && !/^ow_pk_test_[A-Za-z0-9_-]{16,200}$/.test(pkHeader)) {
    throw new OwnerzError("invalid_publishable_key", "Publishable key is malformed", 401);
  }
  if (bearer && pkHeader && bearer !== pkHeader) {
    throw new OwnerzError("invalid_authorization", "Conflicting platform credentials were presented", 401);
  }
  const token = bearer || pkHeader || "";
  if (!token) return null;
  if (!token.startsWith("ow_")) return null;

  if (token.startsWith("ow_pk_test_")) {
    const row = await env.DB.prepare(
      `SELECT k.id AS key_id, k.scopes, k.expires_at, k.revoked_at, p.*,
              a.deleted_at AS owner_deleted_at, a.wallet_address AS owner_wallet_address
         FROM platform_keys k JOIN platform_products p ON p.id = k.product_id
         LEFT JOIN accounts a ON a.id = p.owner_account_id
        WHERE k.kind = 'publishable' AND k.key_value = ?`,
    ).bind(token).first<Record<string, unknown>>();
    const scopes = row ? storedScopesStrict(row.scopes, PUBLISHABLE_SCOPES) : null;
    if (!row || row.revoked_at || !expiryValid(row.expires_at, true) || !scopes) {
      throw new OwnerzError("invalid_publishable_key", "Publishable key is invalid, revoked, expired or corrupt", 401);
    }
    const product = productFromRow(row);
    if (product.ownerDeleted) await revokePlatformForAccount(env, product.ownerAccountId).catch(() => undefined);
    assertProductActive(product);
    const origin = assertOriginAllowed(product, request);
    await touchKeyLastUsed(env, String(row.key_id));
    return { kind: "publishable", product, keyId: String(row.key_id), scopes, origin };
  }

  if (token.startsWith("ow_sk_test_")) {
    if (request.headers.get("origin")) {
      throw new OwnerzError(
        "secret_key_in_browser",
        "Secret keys are server-to-server only and must never be sent from a browser (Origin header present). Rotate this key if it shipped to a client.",
        403,
      );
    }
    const row = await env.DB.prepare(
      `SELECT k.id AS key_id, k.scopes, k.spending_cap_credits, k.spent_credits,
              k.expires_at, k.revoked_at, p.*, a.deleted_at AS owner_deleted_at, a.wallet_address AS owner_wallet_address
         FROM platform_keys k JOIN platform_products p ON p.id = k.product_id
         LEFT JOIN accounts a ON a.id = p.owner_account_id
        WHERE k.kind = 'secret' AND k.key_hash = ?`,
    ).bind(await tokenHashHex(token)).first<Record<string, unknown>>();
    const scopes = row ? storedScopesStrict(row.scopes, PLATFORM_SCOPES) : null;
    const cap = row ? finiteInt(row.spending_cap_credits) : null;
    const spent = row ? finiteInt(row.spent_credits) : null;
    if (!row || row.revoked_at || !expiryValid(row.expires_at, true) || !scopes
        || cap === null || cap < 0 || spent === null || spent < 0 || spent > cap) {
      throw new OwnerzError("invalid_secret_key", "Secret key is invalid, revoked, expired or corrupt", 401);
    }
    const product = productFromRow(row);
    if (product.ownerDeleted) await revokePlatformForAccount(env, product.ownerAccountId).catch(() => undefined);
    assertProductActive(product);
    await touchKeyLastUsed(env, String(row.key_id));
    return { kind: "secret", product, keyId: String(row.key_id), scopes, spendingCapCredits: cap, spentCredits: spent };
  }

  if (token.startsWith("ow_sess_")) {
    const row = await env.DB.prepare(
      `SELECT s.id AS session_id, s.account_id, s.scopes AS session_scopes,
              s.spending_cap_credits, s.spent_credits, s.expires_at, s.revoked_at, p.*,
              a.deleted_at AS owner_deleted_at, a.wallet_address AS owner_wallet_address, u.deleted_at AS user_deleted_at
         FROM platform_sessions s JOIN platform_products p ON p.id = s.product_id
         LEFT JOIN accounts a ON a.id = p.owner_account_id
         LEFT JOIN accounts u ON u.id = s.account_id
        WHERE s.token_hash = ?`,
    ).bind(await tokenHashHex(token)).first<Record<string, unknown>>();
    const scopes = row ? storedScopesStrict(row.session_scopes, CONNECT_SCOPES) : null;
    const cap = row ? finiteInt(row.spending_cap_credits) : null;
    const spent = row ? finiteInt(row.spent_credits) : null;
    if (!row || row.revoked_at || !expiryValid(row.expires_at, false) || !scopes
        || cap === null || cap < 0 || spent === null || spent < 0 || spent > cap
        || row.user_deleted_at) {
      if (row?.user_deleted_at) await revokePlatformForAccount(env, String(row.account_id)).catch(() => undefined);
      throw new OwnerzError("invalid_session", "Connect session is invalid, revoked, expired or corrupt", 401);
    }
    const product = productFromRow(row);
    if (product.ownerDeleted) await revokePlatformForAccount(env, product.ownerAccountId).catch(() => undefined);
    assertProductActive(product);
    if (request.headers.get("origin")) assertOriginAllowed(product, request);
    return {
      kind: "session", product, sessionId: String(row.session_id),
      accountId: String(row.account_id), scopes,
      spendingCapCredits: cap, spentCredits: spent, expiresAt: Number(row.expires_at),
    };
  }

  throw new OwnerzError("invalid_authorization", "Unknown Ownerz platform credential", 401);
}

export function requirePlatformScope(credential: PlatformCredential, scope: PlatformScope): void {
  if (!credential.scopes.includes(scope)) {
    throw new OwnerzError(
      "insufficient_scope",
      `This ${credential.kind} credential does not carry the ${scope} scope. No credits were charged.`,
      403,
    );
  }
}

export type DeveloperAccess = "read" | "sensitive";
export type DeveloperAuth = AuthContext & { developerSpentCredits?: number };

/**
 * Default developer authentication. A present Authorization header is
 * authoritative and never falls back to the cookie. Bearer rows are
 * returned with kind/spent so requireDeveloper can reject trial,
 * read-only (no platform:manage) and exhausted bearers; sensitive
 * management rejects every bearer regardless of scope.
 */
export async function authenticateDeveloperDefault(
  env: PlatformEnv,
  request: Request,
): Promise<DeveloperAuth | null> {
  const token = bearerTokenStrict(request);
  if (token === null) return authenticateSession(env, request);
  if (token.startsWith("ow_")) return null;
  const row = await env.DB.prepare(
    `SELECT k.id AS api_key_id, k.account_id, k.scopes, k.spending_cap_credits,
            k.spent_credits, k.kind, k.network, k.expires_at, k.revoked_at,
            a.wallet_address, a.deleted_at
       FROM api_keys k JOIN accounts a ON a.id = k.account_id
      WHERE k.key_hash IN (?, ?)`,
  ).bind(...await tokenHashCandidates(token)).first<Record<string, unknown>>();
  if (!row || row.deleted_at || row.revoked_at || !expiryValid(row.expires_at, false)) return null;
  const kind = String(row.kind ?? "") === "api_key" ? "user" : String(row.kind ?? "");
  if (kind !== "user" && kind !== "trial") return null;
  if (String(row.network ?? "") !== PLATFORM_NETWORK) {
    throw new OwnerzError(
      "platform_testnet_only",
      "Ownerz Platform is testnet/demo only in this phase; use a Starknet Sepolia credential. No credits were charged.",
      403,
    );
  }
  let scopes: unknown;
  try { scopes = JSON.parse(String(row.scopes)); } catch { return null; }
  if (!Array.isArray(scopes) || !scopes.every((x) => typeof x === "string")) return null;
  const cap = finiteInt(row.spending_cap_credits);
  const spent = finiteInt(row.spent_credits);
  if (cap === null || cap < 0 || spent === null || spent < 0) return null;
  return {
    accountId: String(row.account_id), apiKeyId: String(row.api_key_id),
    walletAddress: String(row.wallet_address), scopes: scopes as string[],
    spendingCapCredits: cap, developerSpentCredits: spent,
    authMethod: "api_key", apiKeyKind: kind as AuthContext["apiKeyKind"],
    network: PLATFORM_NETWORK,
  };
}

async function verifyDeveloperSessionRow(env: PlatformEnv, auth: DeveloperAuth): Promise<void> {
  if (!auth.sessionId) {
    throw new OwnerzError("step_up_required", "Developer management requires a wallet session. Sign in and retry.", 403);
  }
  const row = await env.DB.prepare(
    `SELECT s.account_id, s.api_key_id, s.authenticated_at, s.expires_at, s.revoked_at,
            s.network, k.kind AS key_kind, k.network AS key_network,
            k.expires_at AS key_expires_at, k.revoked_at AS key_revoked_at, a.deleted_at
       FROM web_sessions s JOIN api_keys k ON k.id = s.api_key_id
       JOIN accounts a ON a.id = s.account_id WHERE s.id = ?`,
  ).bind(auth.sessionId).first<Record<string, unknown>>();
  const authenticatedAt = row ? finiteInt(row.authenticated_at) : null;
  if (!row || row.deleted_at || row.revoked_at || row.key_revoked_at
      || String(row.account_id) !== auth.accountId
      || String(row.api_key_id) !== auth.apiKeyId
      || String(row.network) !== PLATFORM_NETWORK
      || String(row.key_network) !== PLATFORM_NETWORK
      || !expiryValid(row.expires_at, false) || !expiryValid(row.key_expires_at, false)
      || authenticatedAt === null) {
    throw new OwnerzError("unauthorized", "Wallet session is invalid, revoked or expired", 401);
  }
  auth.sessionAuthenticatedAt = authenticatedAt;
}

async function verifyDeveloperBearerRow(env: PlatformEnv, auth: DeveloperAuth): Promise<void> {
  const row = await env.DB.prepare(
    `SELECT k.account_id, k.scopes, k.spending_cap_credits, k.spent_credits, k.kind,
            k.network, k.expires_at, k.revoked_at, a.deleted_at
       FROM api_keys k JOIN accounts a ON a.id = k.account_id WHERE k.id = ?`,
  ).bind(auth.apiKeyId).first<Record<string, unknown>>();
  let scopes: unknown = null;
  try { scopes = row ? JSON.parse(String(row.scopes)) : null; } catch { scopes = null; }
  const cap = row ? finiteInt(row.spending_cap_credits) : null;
  const spent = row ? finiteInt(row.spent_credits) : null;
  const kind = row && String(row.kind) === "api_key" ? "user" : String(row?.kind ?? "");
  if (!row || row.deleted_at || row.revoked_at || !expiryValid(row.expires_at, false)
      || String(row.account_id) !== auth.accountId || String(row.network) !== PLATFORM_NETWORK
      || !Array.isArray(scopes) || !scopes.every((x) => typeof x === "string")
      || cap === null || spent === null || cap < 0 || spent < 0) {
    throw new OwnerzError("unauthorized", "Developer bearer credential is invalid, revoked or expired", 401);
  }
  auth.scopes = scopes as string[];
  auth.spendingCapCredits = cap;
  auth.developerSpentCredits = spent;
  auth.apiKeyKind = kind as AuthContext["apiKeyKind"];
}

export async function requireDeveloper(
  env: PlatformEnv,
  request: Request,
  options: PlatformOptions = {},
  access: DeveloperAccess = "read",
): Promise<DeveloperAuth> {
  const authenticate = options.authenticateDeveloper ?? authenticateDeveloperDefault;
  const auth = await authenticate(env, request) as DeveloperAuth | null;
  if (!auth) {
    throw new OwnerzError(
      "unauthorized",
      access === "sensitive"
        ? "Sensitive developer management requires a fresh Starknet Sepolia wallet signature. Bearer and product keys cannot manage products."
        : "Developer authentication required: sign in with your Ownerz wallet session or send a platform:manage Ownerz API key. Product keys cannot manage products.",
      401,
    );
  }
  if (auth.network !== PLATFORM_NETWORK) {
    throw new OwnerzError(
      "platform_testnet_only",
      "Ownerz Platform is testnet/demo only in this phase; use a Starknet Sepolia credential. No credits were charged.",
      403,
    );
  }
  const account = await env.DB.prepare("SELECT deleted_at FROM accounts WHERE id = ?")
    .bind(auth.accountId).first<Record<string, unknown>>();
  if (!account || account.deleted_at) {
    if (account?.deleted_at) await revokePlatformForAccount(env, auth.accountId).catch(() => undefined);
    throw new OwnerzError("account_deleted", "Developer account is deleted", 403);
  }
  if (access === "sensitive") {
    if (auth.authMethod !== "session") {
      await auditPlatform(env, "platform.management.denied", auth.accountId, auth.apiKeyId,
        { kind: String(auth.apiKeyKind ?? auth.authMethod ?? "bearer"), status: "bearer_forbidden" });
      throw new OwnerzError(
        "management_forbidden",
        "Sensitive developer management requires a wallet session with a fresh signature; bearer API keys are forbidden for this action.",
        403,
      );
    }
    await verifyDeveloperSessionRow(env, auth);
    requireFreshSignature(auth);
    return auth;
  }
  if (auth.authMethod === "session") {
    await verifyDeveloperSessionRow(env, auth);
    return auth;
  }
  await verifyDeveloperBearerRow(env, auth);
  if (auth.apiKeyKind !== "user" || !auth.scopes.includes(PLATFORM_MANAGE_SCOPE)
      || auth.spendingCapCredits <= 0
      || (auth.developerSpentCredits ?? auth.spendingCapCredits) >= auth.spendingCapCredits) {
    throw new OwnerzError(
      "management_forbidden",
      "Developer reads require a wallet session or a non-trial, unexhausted bearer with the explicit platform:manage scope.",
      403,
    );
  }
  return auth;
}

export async function accountWallet(env: PlatformEnv, accountId: string): Promise<string> {
  const row = await env.DB.prepare("SELECT wallet_address, deleted_at FROM accounts WHERE id = ?")
    .bind(accountId).first<Record<string, unknown>>();
  if (!row || row.deleted_at) throw new OwnerzError("account_not_found", "Account not found", 404);
  return String(row.wallet_address);
}

/**
 * Internal api_keys backing row for existing services that account a
 * creation fee against a credential row (private channels, paid file
 * unlocks). Kind 'platform': hidden from key lists, rejected as a
 * bearer by core authenticate(), unusable random key material, and
 * only the three scopes those services require. One live row per
 * account is reused so registration/connect cannot mint orphans.
 * Platform caps are reserved before delegation; syntheticAuth()
 * re-verifies this row on every use and exposes only its remaining cap.
 */
export const PLATFORM_BACKING_SCOPES = ["tools:run", "topup:create", "balance:read"] as const;

export async function ensureBackingApiKey(env: PlatformEnv, accountId: string): Promise<string> {
  await accountWallet(env, accountId);
  const existing = await env.DB.prepare(
    `SELECT id FROM api_keys WHERE account_id = ? AND kind = 'platform'
       AND network = ? AND revoked_at IS NULL AND expires_at > ?
      ORDER BY created_at DESC LIMIT 1`,
  ).bind(accountId, PLATFORM_NETWORK, now()).first<Record<string, unknown>>();
  if (existing) return String(existing.id);
  const keyId = newId("pback");
  const ts = now();
  await env.DB.prepare(
    `INSERT INTO api_keys
       (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at, kind, network)
     VALUES (?, ?, ?, 'platform', ?, 1000000000, 0, ?, ?, 'platform', ?)`,
  ).bind(
    keyId, accountId,
    await tokenHashHex(`ownerz-platform-backing-${randomToken(32)}`),
    JSON.stringify([...PLATFORM_BACKING_SCOPES]),
    ts + 10 * 365 * 86400, ts, PLATFORM_NETWORK,
  ).run();
  return keyId;
}

export async function syntheticAuth(
  env: PlatformEnv,
  accountId: string,
  backingApiKeyId: string,
): Promise<AuthContext> {
  const row = await env.DB.prepare(
    `SELECT k.account_id, k.scopes, k.spending_cap_credits, k.spent_credits,
            k.kind, k.network, k.expires_at, k.revoked_at,
            a.wallet_address, a.deleted_at
       FROM api_keys k JOIN accounts a ON a.id = k.account_id WHERE k.id = ?`,
  ).bind(backingApiKeyId).first<Record<string, unknown>>();
  let scopes: unknown = null;
  try { scopes = row ? JSON.parse(String(row.scopes)) : null; } catch { scopes = null; }
  const cap = row ? finiteInt(row.spending_cap_credits) : null;
  const spent = row ? finiteInt(row.spent_credits) : null;
  if (!row || row.deleted_at || row.revoked_at || !expiryValid(row.expires_at, false)
      || String(row.account_id) !== accountId || String(row.kind) !== "platform"
      || String(row.network) !== PLATFORM_NETWORK
      || !Array.isArray(scopes)
      || scopes.length !== PLATFORM_BACKING_SCOPES.length
      || !PLATFORM_BACKING_SCOPES.every((scope) => (scopes as string[]).includes(scope))
      || cap === null || spent === null || cap < 0 || spent < 0 || spent > cap) {
    throw new OwnerzError("product_misconfigured", "Platform backing credential is missing, revoked, expired or corrupt", 503);
  }
  return {
    accountId, apiKeyId: backingApiKeyId,
    walletAddress: String(row.wallet_address),
    scopes: [...PLATFORM_BACKING_SCOPES],
    spendingCapCredits: cap - spent,
    authMethod: "api_key", network: PLATFORM_NETWORK,
  };
}

export function parseIdempotencyKey(value: unknown, required = true): string | null {
  if (value === undefined || value === null || value === "") {
    if (required) {
      throw new OwnerzError("invalid_idempotency_key", "idempotency_key is required so a retry can never double-charge");
    }
    return null;
  }
  if (typeof value !== "string" || value.length > 128) {
    throw new OwnerzError("invalid_idempotency_key", "idempotency_key must be a string of at most 128 characters");
  }
  return value;
}

export async function inputHashOf(value: unknown): Promise<string> {
  return sha512Hex(JSON.stringify(value));
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}


/**
 * Auxiliary platform tables. The shipped migration has no columns for
 * code->publishable-key binding, session->key binding, product-scoped
 * primitive/storage claims, or a webhook outbox payload, so these are
 * created idempotently at runtime (CREATE TABLE IF NOT EXISTS) until a
 * migration folds them in. No secret material is stored in any of them:
 * code hashes, ids, input hashes, claim state and webhook payloads
 * (subjects/ids/credits only) — never keys, tokens or webhook secrets.
 */
const auxReady = new WeakMap<object, Promise<void>>();
export function ensurePlatformAuxTables(env: PlatformEnv): Promise<void> {
  const key = env.DB as unknown as object;
  let pending = auxReady.get(key);
  if (!pending) {
    pending = (async () => {
      await env.DB.batch([
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS platform_auth_code_bindings (
          code_hash TEXT PRIMARY KEY, publishable_key_id TEXT NOT NULL, created_at INTEGER NOT NULL)`),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS platform_session_bindings (
          session_id TEXT PRIMARY KEY, key_id TEXT NOT NULL, created_at INTEGER NOT NULL)`),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS platform_idempotency_claims (
          product_id TEXT NOT NULL, kind TEXT NOT NULL, idempotency_key TEXT NOT NULL,
          input_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
          external_id TEXT, state_json TEXT, lease_until INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
          PRIMARY KEY (product_id, kind, idempotency_key))`),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS platform_webhook_outbox (
          delivery_id TEXT PRIMARY KEY, product_id TEXT NOT NULL, event_type TEXT NOT NULL,
          payload_json TEXT NOT NULL, dedupe_key TEXT UNIQUE,
          attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER NOT NULL DEFAULT 0,
          lease_until INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`),
        env.DB.prepare(`CREATE INDEX IF NOT EXISTS idx_platform_claims_lease
          ON platform_idempotency_claims(status, lease_until)`),
        env.DB.prepare(`CREATE INDEX IF NOT EXISTS idx_platform_outbox_due
          ON platform_webhook_outbox(next_attempt_at, lease_until)`),
      ]);
    })().catch((error) => { auxReady.delete(key); throw error; });
    auxReady.set(key, pending);
  }
  return pending;
}

/** Audit event with allowlisted, secret-free metadata (ids/codes/counts). */
export async function auditPlatform(
  env: PlatformEnv,
  eventType: string,
  accountId: string | null,
  subject: string | null,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  await recordAuditEvent(env, {
    accountId: accountId ?? undefined,
    actorType: accountId ? "account" : "system",
    eventType,
    outcome: eventType.endsWith(".denied") ? "denied" : "completed",
    subject: subject ?? undefined,
    metadata,
  }).catch(() => undefined);
}

/** Fixed-window rate limit; throws 429 with retry_after_seconds. */
export async function rateLimitPlatform(
  env: PlatformEnv,
  scope: string,
  subject: string,
  limit: number,
  windowSeconds = 60,
): Promise<void> {
  const result = await consumeRateLimit(env, { scope, subject, limit, windowSeconds });
  if (!result.allowed) {
    await auditPlatform(env, "platform.rate_limit.denied", null, `${scope}:${subject}`,
      { scope, limit, window_seconds: windowSeconds });
    throw new OwnerzError(
      "rate_limited",
      `Rate limit exceeded. Retry in about ${result.retry_after_seconds} seconds.`,
      429,
      { retry_after_seconds: result.retry_after_seconds, scope },
    );
  }
}

export interface PlatformClaim {
  status: string;
  externalId: string | null;
  state: Record<string, unknown>;
  leaseUntil: number;
  /** True when this caller owns the (re)claimed pending claim. */
  owned: boolean;
  replayed: boolean;
}

function claimFromRow(row: Record<string, unknown>, owned: boolean): PlatformClaim {
  let state: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(String(row.state_json ?? "{}")) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      state = parsed as Record<string, unknown>;
    }
  } catch { state = {}; }
  return {
    status: String(row.status),
    externalId: row.external_id ? String(row.external_id) : null,
    state,
    leaseUntil: finiteInt(row.lease_until) ?? 0,
    owned,
    replayed: String(row.status) === "completed",
  };
}

const claimSleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Product-scoped idempotency claim, inserted before any fee or external
 * object creation. Same key + different input hash is a 409; a live
 * pending claim polls briefly then 409s; an expired-lease pending or a
 * failed claim is reclaimable by the same key + same input, so a crash
 * mid-creation resumes instead of double-creating or double-charging.
 */
export async function claimPlatformIdempotency(
  env: PlatformEnv,
  productId: string,
  kind: string,
  idempotencyKey: string,
  inputHash: string,
  state: Record<string, unknown> = {},
): Promise<PlatformClaim> {
  await ensurePlatformAuxTables(env);
  for (let attempt = 0; attempt < 40; attempt++) {
    const ts = now();
    try {
      await env.DB.prepare(
        `INSERT INTO platform_idempotency_claims
           (product_id, kind, idempotency_key, input_hash, status, state_json, lease_until, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
      ).bind(productId, kind, idempotencyKey, inputHash, JSON.stringify(state),
        ts + PLATFORM_LEASE_SECONDS, ts, ts).run();
      return { status: "pending", externalId: null, state, leaseUntil: ts + PLATFORM_LEASE_SECONDS, owned: true, replayed: false };
    } catch {
      const row = await env.DB.prepare(
        `SELECT * FROM platform_idempotency_claims
          WHERE product_id = ? AND kind = ? AND idempotency_key = ?`,
      ).bind(productId, kind, idempotencyKey).first<Record<string, unknown>>();
      if (!row) throw new OwnerzError("claim_unavailable", "Idempotency claim failed; retry with the same key", 503);
      if (!timingSafeEqual(String(row.input_hash), inputHash)) {
        throw new OwnerzError(
          "idempotency_conflict",
          "Idempotency key was already used with different input. No credits were charged.",
          409,
        );
      }
      const status = String(row.status);
      if (status === "completed") return claimFromRow(row, false);
      const leaseUntil = finiteInt(row.lease_until) ?? 0;
      if (status === "failed" || leaseUntil <= ts) {
        const reclaim = await env.DB.prepare(
          `UPDATE platform_idempotency_claims
              SET status = 'pending', lease_until = ?, updated_at = ?
            WHERE product_id = ? AND kind = ? AND idempotency_key = ?
              AND (status = 'failed' OR lease_until <= ?)`,
        ).bind(ts + PLATFORM_LEASE_SECONDS, ts, productId, kind, idempotencyKey, ts).run();
        if (reclaim.meta.changes) {
          const fresh = await env.DB.prepare(
            `SELECT * FROM platform_idempotency_claims
              WHERE product_id = ? AND kind = ? AND idempotency_key = ?`,
          ).bind(productId, kind, idempotencyKey).first<Record<string, unknown>>();
          return claimFromRow(fresh ?? row, true);
        }
      }
      await claimSleep(50);
    }
  }
  throw new OwnerzError(
    "operation_in_progress",
    "An operation with this idempotency key is still in progress; retry with the same key to get its result.",
    409,
  );
}

export async function updatePlatformClaim(
  env: PlatformEnv,
  productId: string,
  kind: string,
  idempotencyKey: string,
  patch: { status?: string; externalId?: string | null; state?: Record<string, unknown> },
): Promise<void> {
  await ensurePlatformAuxTables(env);
  const row = await env.DB.prepare(
    `SELECT state_json FROM platform_idempotency_claims
      WHERE product_id = ? AND kind = ? AND idempotency_key = ?`,
  ).bind(productId, kind, idempotencyKey).first<Record<string, unknown>>();
  let state: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(String(row?.state_json ?? "{}")) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) state = parsed as Record<string, unknown>;
  } catch { state = {}; }
  await env.DB.prepare(
    `UPDATE platform_idempotency_claims
        SET status = COALESCE(?, status), external_id = COALESCE(?, external_id),
            state_json = ?, lease_until = ?, updated_at = ?
      WHERE product_id = ? AND kind = ? AND idempotency_key = ?`,
  ).bind(
    patch.status ?? null, patch.externalId ?? null,
    JSON.stringify({ ...state, ...(patch.state ?? {}) }),
    patch.status === "completed" || patch.status === "failed" ? 0 : now() + PLATFORM_LEASE_SECONDS,
    now(), productId, kind, idempotencyKey,
  ).run();
}

/** Revocation cascades. Codes are killed by stamping used_at; sessions
 * by revoked_at. All bounded single statements, safe to re-run. */
export async function revokePlatformForProduct(env: PlatformEnv, productId: string): Promise<void> {
  const ts = now();
  await env.DB.batch([
    env.DB.prepare("UPDATE platform_sessions SET revoked_at = ? WHERE product_id = ? AND revoked_at IS NULL").bind(ts, productId),
    env.DB.prepare("UPDATE platform_auth_codes SET used_at = ? WHERE product_id = ? AND used_at IS NULL").bind(ts, productId),
  ]).catch(() => undefined);
}

export async function revokePlatformForKey(env: PlatformEnv, productId: string, keyId: string): Promise<void> {
  await ensurePlatformAuxTables(env).catch(() => undefined);
  const ts = now();
  await env.DB.prepare(
    `UPDATE platform_auth_codes SET used_at = ?
      WHERE product_id = ? AND used_at IS NULL AND code_hash IN
        (SELECT code_hash FROM platform_auth_code_bindings WHERE publishable_key_id = ?)`,
  ).bind(ts, productId, keyId).run().catch(() => undefined);
  await env.DB.prepare(
    `UPDATE platform_sessions SET revoked_at = ?
      WHERE product_id = ? AND revoked_at IS NULL AND id IN
        (SELECT session_id FROM platform_session_bindings WHERE key_id = ?)`,
  ).bind(ts, productId, keyId).run().catch(() => undefined);
}

/**
 * Account-deletion cascade: products the account owns are suspended
 * with keys/sessions/codes revoked; Connect sessions the account holds
 * anywhere are revoked; backing rows are revoked. Exported for the
 * account-deletion flow and cron; also invoked lazily when a deleted
 * account is seen authenticating.
 */
export async function revokePlatformForAccount(env: PlatformEnv, accountId: string): Promise<void> {
  const ts = now();
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE platform_sessions SET revoked_at = ? WHERE revoked_at IS NULL AND
         (account_id = ? OR product_id IN (SELECT id FROM platform_products WHERE owner_account_id = ?))`,
    ).bind(ts, accountId, accountId),
    env.DB.prepare(
      `UPDATE platform_auth_codes SET used_at = ? WHERE used_at IS NULL AND
         (account_id = ? OR product_id IN (SELECT id FROM platform_products WHERE owner_account_id = ?))`,
    ).bind(ts, accountId, accountId),
    env.DB.prepare(
      `UPDATE platform_keys SET revoked_at = ? WHERE revoked_at IS NULL AND
         product_id IN (SELECT id FROM platform_products WHERE owner_account_id = ?)`,
    ).bind(ts, accountId),
    env.DB.prepare(
      "UPDATE platform_products SET status = 'suspended', updated_at = ? WHERE owner_account_id = ? AND status = 'active'",
    ).bind(ts, accountId),
    env.DB.prepare(
      "UPDATE api_keys SET revoked_at = ? WHERE account_id = ? AND kind = 'platform' AND revoked_at IS NULL",
    ).bind(ts, accountId),
  ]).catch(() => undefined);
}

export { timingSafeEqual };

