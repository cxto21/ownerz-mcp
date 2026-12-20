import { fromBase64, randomToken, sha256Hex, tokenHashCandidates, tokenHashHex } from "./crypto";
import { OwnerzError, type AuthContext, type Env } from "./types";
import { resolvePaymentConfig } from "./payments";

/**
 * Security and operations primitives for the coordinator to wire into HTTP/MCP.
 *
 * Design rules:
 * - Rate-limit and audit subjects are hashed before storage.
 * - Audit metadata is allowlisted and content-free.
 * - API-key plaintext is returned only once by rotation; only hashes are stored.
 * - Account deletion anonymizes the account and revokes credentials while
 *   retaining pseudonymous ledger/receipt records for financial evidence.
 */

export interface SecurityEnv extends Env {
  OWNERZ_ENVIRONMENT?: string;
  OWNERZ_KILL_SWITCH?: string;
  OWNERZ_DISABLED_OPERATIONS?: string;
}

export type Operation =
  | "tool_execution"
  | "quote"
  | "wallet_challenge"
  | "trial_key"
  | "topup"
  | "channel_payment"
  | "mail_simulation"
  | "account_export"
  | "account_deletion";

export interface RateLimitPolicy {
  scope: string;
  limit: number;
  windowSeconds: number;
}

export const RATE_LIMIT_POLICIES = {
  quote_per_ip: { scope: "quote:ip", limit: 120, windowSeconds: 60 },
  quote_per_account: { scope: "quote:account", limit: 300, windowSeconds: 60 },
  run_per_account: { scope: "run:account", limit: 60, windowSeconds: 60 },
  run_per_api_key: { scope: "run:api_key", limit: 30, windowSeconds: 60 },
  wallet_challenge_per_ip: { scope: "wallet_challenge:ip", limit: 20, windowSeconds: 600 },
  wallet_challenge_per_wallet: { scope: "wallet_challenge:wallet", limit: 10, windowSeconds: 600 },
  trial_key_per_ip: { scope: "trial_key:ip", limit: 5, windowSeconds: 3600 },
  topup_per_account: { scope: "topup:account", limit: 20, windowSeconds: 3600 },
  payment_link_per_ip: { scope: "payment_link:ip", limit: 30, windowSeconds: 3600 },
  // Private-channel traffic gets its own buckets: the chat page polls
  // every 2.5s, so sharing the 30/hour payment-link bucket starved
  // posting, file quote/download and the payment card within ~75s.
  channel_poll_per_ip: { scope: "channel_poll:ip", limit: 240, windowSeconds: 60 },
  channel_post_per_ip: { scope: "channel_post:ip", limit: 120, windowSeconds: 60 },
  channel_join_per_ip: { scope: "channel_join:ip", limit: 60, windowSeconds: 3600 },
  channel_file_per_ip: { scope: "channel_file:ip", limit: 60, windowSeconds: 3600 },
  channel_payment_per_account: { scope: "channel_payment:account", limit: 30, windowSeconds: 3600 },
  mail_simulation_per_account: { scope: "mail_simulation:account", limit: 30, windowSeconds: 3600 },
  export_per_account: { scope: "export:account", limit: 10, windowSeconds: 3600 },
  deletion_per_account: { scope: "deletion:account", limit: 5, windowSeconds: 86400 },
  oauth_register_per_ip: { scope: "oauth_register:ip", limit: 20, windowSeconds: 3600 },
  oauth_authorize_per_ip: { scope: "oauth_authorize:ip", limit: 60, windowSeconds: 3600 },
  oauth_token_per_ip: { scope: "oauth_token:ip", limit: 120, windowSeconds: 3600 },
  oauth_revoke_per_ip: { scope: "oauth_revoke:ip", limit: 60, windowSeconds: 3600 },
  keys_manage_per_account: { scope: "keys_manage:account", limit: 60, windowSeconds: 3600 },
  keys_list_per_account: { scope: "keys_list:account", limit: 120, windowSeconds: 60 },
  wallet_verify_per_ip: { scope: "wallet_verify:ip", limit: 30, windowSeconds: 600 },
  wallet_verify_per_wallet: { scope: "wallet_verify:wallet", limit: 15, windowSeconds: 600 },
} as const satisfies Record<string, RateLimitPolicy>;

export type RateLimitPolicyName = keyof typeof RATE_LIMIT_POLICIES;

const nowSeconds = () => Math.floor(Date.now() / 1000);
const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;
const truthy = (value: string | undefined) => ["1", "true", "yes", "on"].includes((value ?? "").trim().toLowerCase());

function assertSafeIdentifier(value: string, label: string, maxLength = 160): string {
  const normalized = value.trim();
  if (!normalized || normalized.length > maxLength || !/^[A-Za-z0-9._:@/-]+$/.test(normalized)) {
    throw new OwnerzError("invalid_security_identifier", `${label} is invalid`);
  }
  return normalized;
}

export function clientIp(request: Request): string {
  // Cloudflare sets cf-connecting-ip. Do not trust x-forwarded-for by default:
  // clients can spoof it when the Worker is reached through another proxy.
  return request.headers.get("cf-connecting-ip")?.trim() || "unknown";
}

export async function rateLimitSubjectHash(scope: string, subject: string): Promise<string> {
  return sha256Hex(`ownerz-rate-limit:${scope}:${subject}`);
}

export interface RateLimitResult {
  allowed: boolean;
  scope: string;
  limit: number;
  remaining: number;
  reset_at: number;
  retry_after_seconds: number;
}

export async function consumeRateLimit(
  env: SecurityEnv,
  input: { scope: string; subject: string; limit: number; windowSeconds: number; cost?: number; now?: number },
): Promise<RateLimitResult> {
  const scope = assertSafeIdentifier(input.scope, "Rate-limit scope", 80);
  const limit = Math.floor(input.limit);
  const windowSeconds = Math.floor(input.windowSeconds);
  const cost = Math.floor(input.cost ?? 1);
  const timestamp = Math.floor(input.now ?? nowSeconds());
  if (limit < 1 || windowSeconds < 1 || cost < 1 || cost > limit) {
    throw new OwnerzError("invalid_rate_limit_policy", "Rate-limit policy is invalid", 500);
  }

  const windowStart = Math.floor(timestamp / windowSeconds) * windowSeconds;
  const resetAt = windowStart + windowSeconds;
  const subjectHash = await rateLimitSubjectHash(scope, input.subject);
  const row = await env.DB.prepare(
    `INSERT INTO rate_limit_buckets (scope, subject_hash, window_start, window_seconds, count, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(scope, subject_hash, window_start, window_seconds)
     DO UPDATE SET count = rate_limit_buckets.count + excluded.count,
                   updated_at = excluded.updated_at
     WHERE rate_limit_buckets.count + excluded.count <= ?
     RETURNING count`,
  ).bind(scope, subjectHash, windowStart, windowSeconds, cost, timestamp, limit)
    .first<Record<string, unknown>>();

  if (row) {
    const count = Number(row.count);
    return {
      allowed: true,
      scope,
      limit,
      remaining: Math.max(0, limit - count),
      reset_at: resetAt,
      retry_after_seconds: 0,
    };
  }

  const existing = await env.DB.prepare(
    `SELECT count FROM rate_limit_buckets
      WHERE scope = ? AND subject_hash = ? AND window_start = ? AND window_seconds = ?`,
  ).bind(scope, subjectHash, windowStart, windowSeconds).first<Record<string, unknown>>();
  const count = Number(existing?.count ?? limit);
  return {
    allowed: false,
    scope,
    limit,
    remaining: Math.max(0, limit - count),
    reset_at: resetAt,
    retry_after_seconds: Math.max(1, resetAt - timestamp),
  };
}

export async function enforceRateLimit(
  env: SecurityEnv,
  input: { scope: string; subject: string; limit: number; windowSeconds: number; cost?: number; now?: number; requestId?: string; accountId?: string },
): Promise<RateLimitResult> {
  const result = await consumeRateLimit(env, input);
  if (!result.allowed) {
    await recordAuditEvent(env, {
      accountId: input.accountId,
      actorType: input.accountId ? "account" : "anonymous",
      eventType: "rate_limit.denied",
      outcome: "denied",
      requestId: input.requestId,
      subject: `${input.scope}:${input.subject}`,
      metadata: { scope: input.scope, limit: input.limit, window_seconds: input.windowSeconds },
    }).catch(() => undefined);
    throw new OwnerzError("rate_limited", `Rate limit exceeded. Retry in about ${result.retry_after_seconds} seconds.`, 429, {
      scope: result.scope,
      limit: result.limit,
      remaining: result.remaining,
      reset_at: result.reset_at,
      retry_after_seconds: result.retry_after_seconds,
    });
  }
  return result;
}

export async function enforceRateLimitPolicy(
  env: SecurityEnv,
  policyName: RateLimitPolicyName,
  subject: string,
  options: { cost?: number; requestId?: string; accountId?: string } = {},
): Promise<RateLimitResult> {
  const policy = RATE_LIMIT_POLICIES[policyName];
  return enforceRateLimit(env, { ...policy, subject, ...options });
}

const AUDIT_METADATA_KEYS = new Set([
  "tool_id",
  "job_id",
  "key_id",
  "replacement_key_id",
  "scope",
  "status",
  "code",
  "operation",
  "count",
  "credits",
  "limit",
  "window_seconds",
  "reason_code",
  "kind",
  "auth_method",
  "grant_id",
]);

export function sanitizeAuditMetadata(metadata: Record<string, unknown> = {}): Record<string, string | number | boolean> {
  const safe: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (!AUDIT_METADATA_KEYS.has(key)) continue;
    if (typeof value === "number" && Number.isFinite(value)) safe[key] = value;
    else if (typeof value === "boolean") safe[key] = value;
    else if (typeof value === "string") {
      const normalized = value.trim().slice(0, 128);
      if (!normalized || normalized.includes("@") || /ownerz(?:_[a-z]+)*_[A-Za-z0-9_-]{8,}/.test(normalized) || /^Bearer\s+/i.test(normalized)) continue;
      safe[key] = normalized;
    }
  }
  return safe;
}

export async function recordAuditEvent(
  env: SecurityEnv,
  input: {
    accountId?: string;
    actorType: "account" | "anonymous" | "operator" | "system";
    eventType: string;
    outcome: "allowed" | "denied" | "completed" | "failed";
    requestId?: string;
    subject?: string;
    metadata?: Record<string, unknown>;
    now?: number;
  },
): Promise<{ audit_event_id: string }> {
  const eventType = assertSafeIdentifier(input.eventType, "Audit event type", 80);
  const auditEventId = newId("audit");
  const subjectHash = input.subject ? await sha256Hex(`ownerz-audit-subject:${input.subject}`) : null;
  await env.DB.prepare(
    `INSERT INTO security_audit_events
       (id, account_id, actor_type, event_type, outcome, request_id, subject_hash, metadata_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    auditEventId,
    input.accountId ?? null,
    input.actorType,
    eventType,
    input.outcome,
    input.requestId ? assertSafeIdentifier(input.requestId, "Request ID", 128) : null,
    subjectHash,
    JSON.stringify(sanitizeAuditMetadata(input.metadata)),
    Math.floor(input.now ?? nowSeconds()),
  ).run();
  return { audit_event_id: auditEventId };
}

export async function setOperationalBlock(
  env: SecurityEnv,
  input: { operation: Operation | "global"; blocked: boolean; reasonCode: string; actorSubject: string; requestId?: string },
): Promise<{ operation: string; blocked: boolean; reason_code: string }> {
  const operation = input.operation === "global" ? "global" : assertSafeIdentifier(input.operation, "Operation", 80);
  const reasonCode = assertSafeIdentifier(input.reasonCode, "Reason code", 80);
  const actorHash = await sha256Hex(`ownerz-operator:${input.actorSubject}`);
  await env.DB.prepare(
    `INSERT INTO operational_flags (flag_key, blocked, reason_code, updated_by_hash, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(flag_key) DO UPDATE SET blocked = excluded.blocked,
       reason_code = excluded.reason_code,
       updated_by_hash = excluded.updated_by_hash,
       updated_at = excluded.updated_at`,
  ).bind(operation, input.blocked ? 1 : 0, reasonCode, actorHash, nowSeconds()).run();
  await recordAuditEvent(env, {
    actorType: "operator",
    eventType: input.blocked ? "operation.blocked" : "operation.unblocked",
    outcome: "completed",
    requestId: input.requestId,
    subject: operation,
    metadata: { operation, reason_code: reasonCode },
  });
  return { operation, blocked: input.blocked, reason_code: reasonCode };
}

export async function getOperationalBlocks(env: SecurityEnv): Promise<Array<{ operation: string; blocked: boolean; reason_code: string; updated_at: number }>> {
  const rows = await env.DB.prepare(
    "SELECT flag_key, blocked, reason_code, updated_at FROM operational_flags ORDER BY flag_key",
  ).all<Record<string, unknown>>();
  return rows.results.map((row) => ({
    operation: String(row.flag_key),
    blocked: Number(row.blocked) === 1,
    reason_code: String(row.reason_code),
    updated_at: Number(row.updated_at),
  }));
}

export async function assertOperationEnabled(
  env: SecurityEnv,
  operation: Operation,
  options: { requestId?: string; accountId?: string } = {},
): Promise<void> {
  const disabledByEnv = new Set((env.OWNERZ_DISABLED_OPERATIONS ?? "").split(",").map((value) => value.trim()).filter(Boolean));
  let reasonCode: string | null = null;
  if (truthy(env.OWNERZ_KILL_SWITCH)) reasonCode = "environment_kill_switch";
  else if (disabledByEnv.has("global") || disabledByEnv.has(operation)) reasonCode = "environment_disabled_operation";
  else {
    const rows = await env.DB.prepare(
      "SELECT flag_key, reason_code FROM operational_flags WHERE blocked = 1 AND flag_key IN ('global', ?)",
    ).bind(operation).all<Record<string, unknown>>();
    if (rows.results.length) reasonCode = String(rows.results[0].reason_code || "operational_block");
  }

  if (reasonCode) {
    await recordAuditEvent(env, {
      accountId: options.accountId,
      actorType: options.accountId ? "account" : "anonymous",
      eventType: "operation.denied",
      outcome: "denied",
      requestId: options.requestId,
      subject: operation,
      metadata: { operation, reason_code: reasonCode },
    }).catch(() => undefined);
    throw new OwnerzError("operation_disabled", "This Ownerz operation is temporarily disabled.", 503, {
      operation,
      reason_code: reasonCode,
      retryable: true,
    });
  }
}

export interface SecurityConfigReport {
  ok: boolean;
  environment: string;
  errors: string[];
  warnings: string[];
  checks: Record<string, boolean>;
}

export function validateSecurityConfig(
  env: SecurityEnv,
  options: {
    production?: boolean;
    /** Require checkout + server-side beneficiary (payments must be live). */
    requirePayments?: boolean;
    /** @deprecated Legacy alias for requirePayments; treasury is not public. */
    requireTreasury?: boolean;
  } = {},
): SecurityConfigReport {
  const environment = (env.OWNERZ_ENVIRONMENT ?? "development").trim().toLowerCase() || "development";
  const production = options.production ?? environment === "production";
  const errors: string[] = [];
  const warnings: string[] = [];
  const checks: Record<string, boolean> = {};

  checks.database_binding = Boolean(env.DB);
  checks.kv_binding = Boolean(env.KV);
  if (!checks.database_binding) errors.push("database_binding_missing");
  if (!checks.kv_binding) warnings.push("kv_binding_missing");

  let resultKeyValid = false;
  try {
    resultKeyValid = Boolean(env.RESULT_ENCRYPTION_KEY) && fromBase64(env.RESULT_ENCRYPTION_KEY!).length === 32;
  } catch {
    resultKeyValid = false;
  }
  checks.result_encryption_key = resultKeyValid;
  if (!resultKeyValid) (production ? errors : warnings).push("result_encryption_key_missing_or_invalid");

  let receiptPrivateValid = false;
  let receiptPublicValid = false;
  try {
    const jwk = JSON.parse(env.RECEIPT_PRIVATE_KEY_JWK ?? "{}") as JsonWebKey;
    receiptPrivateValid = jwk.kty === "OKP" && jwk.crv === "Ed25519" && Boolean(jwk.x) && Boolean(jwk.d);
  } catch {
    receiptPrivateValid = false;
  }
  try {
    const jwk = JSON.parse(env.RECEIPT_PUBLIC_KEY_JWK ?? "{}") as JsonWebKey;
    receiptPublicValid = jwk.kty === "OKP" && jwk.crv === "Ed25519" && Boolean(jwk.x) && !jwk.d;
  } catch {
    receiptPublicValid = false;
  }
  checks.receipt_private_key = receiptPrivateValid;
  checks.receipt_public_key = receiptPublicValid;
  if (!receiptPrivateValid) (production ? errors : warnings).push("receipt_private_key_missing_or_invalid");
  if (!receiptPublicValid) (production ? errors : warnings).push("receipt_public_key_missing_or_invalid");

  checks.starknet_rpc_https = /^https:\/\//i.test(env.STARKNET_RPC_URL ?? "");
  checks.starknet_chain = ["SN_SEPOLIA", "SN_MAIN"].includes(env.STARKNET_CHAIN_ID ?? "");
  checks.usdc_address = /^0x[0-9a-fA-F]{64}$/.test(env.USDC_ADDRESS ?? "");
  // Payment destination is the checkout contract. The beneficiary is
  // server-side only: report booleans/codes, never the address itself.
  const payments = resolvePaymentConfig(env);
  checks.checkout_contract_address = payments.checkoutConfigured;
  checks.beneficiary_address = payments.beneficiaryConfigured;
  checks.payments_enabled = payments.paymentsEnabled;
  if (!checks.starknet_rpc_https) errors.push("starknet_rpc_must_use_https");
  if (!checks.starknet_chain) errors.push("starknet_chain_invalid");
  if (!checks.usdc_address) errors.push("usdc_address_invalid");
  const requirePayments = options.requirePayments ?? options.requireTreasury ?? false;
  if (!payments.checkoutConfigured) {
    (requirePayments ? errors : warnings).push("checkout_contract_not_configured");
  }
  if (!payments.beneficiaryConfigured) {
    (requirePayments ? errors : warnings).push("beneficiary_address_not_configured");
  }
  if (payments.checkoutConfigured && !payments.testnetOnly) {
    errors.push("checkout_mainnet_disabled");
  }
  if (production && env.STARKNET_CHAIN_ID === "SN_SEPOLIA") warnings.push("production_environment_uses_sepolia");
  if (truthy(env.OWNERZ_KILL_SWITCH)) warnings.push("kill_switch_enabled");

  return { ok: errors.length === 0, environment, errors, warnings, checks };
}

export function assertSecurityConfig(
  env: SecurityEnv,
  options: { production?: boolean; requirePayments?: boolean; requireTreasury?: boolean } = {},
): SecurityConfigReport {
  const report = validateSecurityConfig(env, options);
  if (!report.ok) {
    throw new OwnerzError("security_config_invalid", "Ownerz security configuration is incomplete.", 503, {
      errors: report.errors,
      warnings: report.warnings,
    });
  }
  return report;
}

function parseScopes(value: unknown): string[] {
  try {
    const parsed = JSON.parse(String(value));
    return Array.isArray(parsed) ? parsed.filter((scope): scope is string => typeof scope === "string") : [];
  } catch {
    return [];
  }
}

function keyStatus(row: Record<string, unknown>, timestamp: number): "active" | "revoked" | "expired" {
  if (row.revoked_at) return "revoked";
  if (Number(row.expires_at) <= timestamp) return "expired";
  return "active";
}

export type ApiKeyKind = "user" | "trial" | "session" | "oauth";

/** Kind, never the key prefix, decides manageability. Legacy rows created
 * before kind discipline carry kind='api_key' and are user keys. */
export function normalizeKeyKind(value: unknown): ApiKeyKind {
  const kind = String(value ?? "user");
  if (kind === "trial" || kind === "session" || kind === "oauth") return kind;
  return "user";
}

/** Stored prefixes of older keys carry more secret characters; list output
 * is truncated to ownerz_ + 4 (trial: ownerz_trial_ + 4) for every row. */
function displayKeyPrefix(prefix: string, kind: ApiKeyKind): string {
  if (kind === "trial") return prefix.slice(0, 17);
  if (kind === "user") return prefix.slice(0, 11);
  return prefix;
}

/**
 * Key-management authorization, enforced in the service layer so HTTP and
 * MCP inherit it identically:
 * - OAuth grants can never manage API keys (audience-bound to /mcp tools).
 * - A bearer key may rotate/revoke only itself, never another key, and
 *   rotation cannot exceed the caller's scopes or spending cap.
 * - A wallet session (fresh signature enforced by the HTTP layer) may
 *   manage the account's user/trial keys.
 * - Internal session/oauth backing rows are never rotatable/revocable
 *   through key endpoints; they answer 404 like a missing key.
 */
function assertKeyManagementAuth(auth: AuthContext): "session" | "api_key" {
  if (auth.authMethod === "oauth") {
    throw new OwnerzError(
      "oauth_key_management_forbidden",
      "OAuth grants cannot list, create, rotate or revoke API keys. Manage keys from the connected wallet session on the website.",
      403,
    );
  }
  return auth.authMethod === "session" ? "session" : "api_key";
}

function assertManageableRow(auth: AuthContext, method: "session" | "api_key", row: Record<string, unknown> | null): ApiKeyKind {
  if (!row) throw new OwnerzError("api_key_not_found", "API key not found", 404);
  const kind = normalizeKeyKind(row.kind);
  if (kind === "session" || kind === "oauth") {
    throw new OwnerzError("api_key_not_found", "API key not found", 404);
  }
  if (method === "api_key" && String(row.id) !== auth.apiKeyId) {
    // 404, not 403: a low-privilege key must not learn other key ids exist.
    throw new OwnerzError("api_key_not_found", "API key not found", 404);
  }
  return kind;
}

function validateIntegerOption(value: number | undefined, label: string, min: number, max: number): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new OwnerzError("invalid_key_option", `${label} must be an integer between ${min} and ${max}.`, 400);
  }
  return value;
}

async function claimKeyIdempotency(
  env: SecurityEnv,
  auth: AuthContext,
  operation: string,
  keyId: string,
  idempotencyKey?: string,
): Promise<boolean> {
  if (!idempotencyKey) return false;
  if (idempotencyKey.length > 128) {
    throw new OwnerzError("invalid_idempotency_key", "idempotency_key must be at most 128 characters.", 400);
  }
  try {
    await env.DB.prepare(
      "INSERT INTO api_key_idempotency (account_id, idempotency_key, operation, key_id, created_at) VALUES (?, ?, ?, ?, ?)",
    ).bind(auth.accountId, idempotencyKey, operation, keyId, nowSeconds()).run();
    return true;
  } catch {
    throw new OwnerzError(
      "idempotency_replay",
      "This idempotency key was already used. The one-time API key plaintext is never shown again; list keys and rotate if you did not save it.",
      409,
    );
  }
}

async function releaseKeyIdempotency(env: SecurityEnv, auth: AuthContext, idempotencyKey?: string): Promise<void> {
  if (!idempotencyKey) return;
  await env.DB.prepare("DELETE FROM api_key_idempotency WHERE account_id = ? AND idempotency_key = ?")
    .bind(auth.accountId, idempotencyKey).run().catch(() => undefined);
}

export async function listApiKeys(env: SecurityEnv, auth: AuthContext) {
  const method = assertKeyManagementAuth(auth);
  const timestamp = nowSeconds();
  // Session sees the account's user/trial keys. A bearer key sees only
  // itself: key metadata of sibling keys is not its business. Internal
  // session/oauth rows are never listed.
  const rows = method === "session"
    ? await env.DB.prepare(
        `SELECT id, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, revoked_at, created_at, kind
           FROM api_keys WHERE account_id = ? AND kind IN ('user', 'trial', 'api_key')
          ORDER BY created_at DESC LIMIT 100`,
      ).bind(auth.accountId).all<Record<string, unknown>>()
    : await env.DB.prepare(
        `SELECT id, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, revoked_at, created_at, kind
           FROM api_keys WHERE account_id = ? AND id = ? AND kind IN ('user', 'trial', 'api_key')
          ORDER BY created_at DESC LIMIT 100`,
      ).bind(auth.accountId, auth.apiKeyId).all<Record<string, unknown>>();
  return {
    api_keys: rows.results.map((row) => {
      const kind = normalizeKeyKind(row.kind);
      return {
        key_id: String(row.id),
        kind,
        key_prefix: displayKeyPrefix(String(row.key_prefix), kind),
        scopes: parseScopes(row.scopes),
        spending_cap_credits: Number(row.spending_cap_credits),
        spent_credits: Number(row.spent_credits),
        expires_at: Number(row.expires_at),
        revoked_at: row.revoked_at ? Number(row.revoked_at) : null,
        created_at: Number(row.created_at),
        status: keyStatus(row, timestamp),
        current: String(row.id) === auth.apiKeyId,
      };
    }),
  };
}

export async function createApiKey(
  env: SecurityEnv,
  auth: AuthContext,
  options: {
    scopes?: string[];
    spendingCapCredits?: number;
    expiresInSeconds?: number;
    requestId?: string;
    idempotencyKey?: string;
  } = {},
) {
  // Minting a new credential is a wallet-session action, never something a
  // bearer key or OAuth grant can do to perpetuate itself. The HTTP layer
  // also requires a fresh wallet signature before calling this.
  if (auth.authMethod !== "session") {
    throw new OwnerzError("wallet_session_required", "Create API keys from the connected wallet session on the website.", 403);
  }
  const scopes = options.scopes ?? auth.scopes;
  if (!scopes.length || scopes.some((scope) => !auth.scopes.includes(scope))) {
    throw new OwnerzError("scope_broadening_not_allowed", "A new API key cannot broaden the wallet session scopes.", 403);
  }
  const requestedCap = validateIntegerOption(options.spendingCapCredits, "spending_cap_credits", 0, 1_000_000);
  const spendingCapCredits = requestedCap ?? Math.min(auth.spendingCapCredits, 10_000);
  if (spendingCapCredits > auth.spendingCapCredits) {
    throw new OwnerzError("spending_cap_broadening_not_allowed", "A new API key cannot exceed the wallet session spending cap.", 403);
  }
  const expiresInSeconds = validateIntegerOption(options.expiresInSeconds, "expires_in_seconds", 3600, 90 * 24 * 3600)
    ?? 30 * 24 * 3600;
  const timestamp = nowSeconds();
  const expiresAt = timestamp + expiresInSeconds;
  const apiKey = `ownerz_${randomToken(32)}`;
  const keyId = newId("key");
  const claimed = await claimKeyIdempotency(env, auth, "create", keyId, options.idempotencyKey);
  let inserted;
  try {
    inserted = await env.DB.prepare(
      `INSERT INTO api_keys
         (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at, kind)
       SELECT ?, ?, ?, ?, ?, ?, 0, ?, ?, 'user'
        WHERE (SELECT COUNT(*) FROM api_keys
                WHERE account_id = ? AND revoked_at IS NULL AND expires_at > ?
                  AND kind IN ('user', 'api_key')) < 10`,
    ).bind(
      keyId,
      auth.accountId,
      await tokenHashHex(apiKey),
      apiKey.slice(0, 11),
      JSON.stringify(scopes),
      spendingCapCredits,
      expiresAt,
      timestamp,
      auth.accountId,
      timestamp,
    ).run();
  } catch (error) {
    if (claimed) await releaseKeyIdempotency(env, auth, options.idempotencyKey);
    throw error;
  }
  if (!inserted.meta.changes) {
    if (claimed) await releaseKeyIdempotency(env, auth, options.idempotencyKey);
    throw new OwnerzError("api_key_limit_reached", "This account already has 10 active API keys. Revoke one before creating another.", 409);
  }
  await recordAuditEvent(env, {
    accountId: auth.accountId,
    actorType: "account",
    eventType: "api_key.created",
    outcome: "completed",
    requestId: options.requestId,
    subject: keyId,
    metadata: { key_id: keyId, kind: "user", auth_method: "session" },
  }).catch(() => undefined);
  return {
    key_id: keyId,
    kind: "user" as const,
    api_key: apiKey,
    key_prefix: apiKey.slice(0, 11),
    scopes,
    spending_cap_credits: spendingCapCredits,
    spent_credits: 0,
    expires_at: expiresAt,
    warning: "Store this API key now. Ownerz stores only its hash and cannot show it again.",
  };
}

export async function revokeApiKey(
  env: SecurityEnv,
  auth: AuthContext,
  keyId: string,
  options: { confirmCurrent?: boolean; requestId?: string } = {},
) {
  const method = assertKeyManagementAuth(auth);
  const safeKeyId = assertSafeIdentifier(keyId, "API key ID", 128);
  const existing = await env.DB.prepare(
    "SELECT id, kind, revoked_at FROM api_keys WHERE id = ? AND account_id = ?",
  ).bind(safeKeyId, auth.accountId).first<Record<string, unknown>>();
  const kind = assertManageableRow(auth, method, existing);
  if (safeKeyId === auth.apiKeyId && !options.confirmCurrent) {
    throw new OwnerzError("current_key_confirmation_required", "Confirm before revoking the API key used for this request.", 409);
  }
  if (existing!.revoked_at) {
    return { key_id: safeKeyId, kind, status: "already_revoked", revoked_at: Number(existing!.revoked_at) };
  }
  const timestamp = nowSeconds();
  const update = await env.DB.prepare(
    `UPDATE api_keys SET revoked_at = ?
      WHERE id = ? AND account_id = ? AND revoked_at IS NULL AND kind IN ('user', 'trial', 'api_key')`,
  ).bind(timestamp, safeKeyId, auth.accountId).run();
  if (!update.meta.changes) {
    const row = await env.DB.prepare("SELECT revoked_at FROM api_keys WHERE id = ? AND account_id = ?")
      .bind(safeKeyId, auth.accountId).first<Record<string, unknown>>();
    return { key_id: safeKeyId, kind, status: "already_revoked", revoked_at: Number(row?.revoked_at ?? timestamp) };
  }
  await recordAuditEvent(env, {
    accountId: auth.accountId,
    actorType: "account",
    eventType: "api_key.revoked",
    outcome: "completed",
    requestId: options.requestId,
    subject: safeKeyId,
    metadata: { key_id: safeKeyId, kind, auth_method: method },
  }).catch(() => undefined);
  return { key_id: safeKeyId, kind, status: "revoked", revoked_at: timestamp };
}

export async function rotateApiKey(
  env: SecurityEnv,
  auth: AuthContext,
  keyId: string,
  options: {
    scopes?: string[];
    spendingCapCredits?: number;
    expiresInSeconds?: number;
    graceSeconds?: number;
    requestId?: string;
    idempotencyKey?: string;
  } = {},
) {
  const method = assertKeyManagementAuth(auth);
  const safeKeyId = assertSafeIdentifier(keyId, "API key ID", 128);
  const timestamp = nowSeconds();
  const old = await env.DB.prepare(
    `SELECT id, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, revoked_at, kind
       FROM api_keys WHERE id = ? AND account_id = ?`,
  ).bind(safeKeyId, auth.accountId).first<Record<string, unknown>>();
  const kind = assertManageableRow(auth, method, old);
  const isTrial = kind === "trial";
  const status = keyStatus(old!, timestamp);
  // A revoked trial key may be replaced once after exposure, from the
  // wallet session (a revoked bearer key cannot authenticate at all).
  // Replacement never grants credits and never extends the original
  // expiry, cap, scopes, or spent total.
  const replacingRevokedTrial = status === "revoked" && isTrial && Number(old!.expires_at) > timestamp;
  if (status !== "active" && !replacingRevokedTrial) {
    throw new OwnerzError("api_key_not_active", "Only an active API key can be rotated. A revoked trial key can be replaced before its original expiry.", 409);
  }
  if (replacingRevokedTrial) {
    const activeTrial = await env.DB.prepare(
      `SELECT id FROM api_keys WHERE account_id = ? AND kind = 'trial'
        AND revoked_at IS NULL AND expires_at > ? LIMIT 1`,
    ).bind(auth.accountId, timestamp).first<Record<string, unknown>>();
    if (activeTrial) throw new OwnerzError("trial_key_already_active", "An active trial key already exists. Rotate that key instead.", 409);
  }

  const oldScopes = parseScopes(old!.scopes);
  // Scopes must stay within caller ∩ old: a bearer key rotating itself
  // cannot widen, and a session cannot widen the key it rotates.
  const ceilingScopes = method === "api_key" ? oldScopes.filter((scope) => auth.scopes.includes(scope)) : oldScopes;
  const scopes = options.scopes ?? ceilingScopes;
  if (!scopes.length || scopes.some((scope) => !ceilingScopes.includes(scope))) {
    throw new OwnerzError("scope_broadening_not_allowed", "Rotation cannot broaden API-key scopes.", 403);
  }
  const oldCap = Number(old!.spending_cap_credits);
  const capCeiling = method === "api_key" ? Math.min(oldCap, auth.spendingCapCredits) : oldCap;
  const requestedCap = validateIntegerOption(options.spendingCapCredits, "spending_cap_credits", 0, 1_000_000);
  const spendingCapCredits = requestedCap ?? capCeiling;
  if (spendingCapCredits > capCeiling) {
    throw new OwnerzError("spending_cap_broadening_not_allowed", "Rotation cannot increase the spending cap.", 403);
  }
  const requestedExpiresInSeconds = validateIntegerOption(options.expiresInSeconds, "expires_in_seconds", 3600, 90 * 24 * 3600)
    ?? 30 * 24 * 3600;
  const graceSeconds = replacingRevokedTrial
    ? 0
    : validateIntegerOption(options.graceSeconds, "grace_seconds", 0, 3600) ?? 0;
  const apiKey = `${isTrial ? "ownerz_trial_" : "ownerz_"}${randomToken(32)}`;
  const replacementId = newId("key");
  // Rotation/replacement cannot extend authority beyond the original expiry.
  const expiresAt = Math.min(Number(old!.expires_at), timestamp + requestedExpiresInSeconds);
  const oldExpiresAt = graceSeconds ? Math.min(Number(old!.expires_at), timestamp + graceSeconds) : Number(old!.expires_at);

  const claimed = await claimKeyIdempotency(env, auth, "rotate", replacementId, options.idempotencyKey);
  let results;
  try {
    results = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO api_keys
           (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at, kind)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
          WHERE EXISTS (
            SELECT 1 FROM api_keys
             WHERE id = ? AND account_id = ? AND expires_at > ?
               AND kind IN ('user', 'trial', 'api_key')
               AND (revoked_at IS NULL OR kind = 'trial')
          )
          AND NOT EXISTS (
            SELECT 1 FROM api_keys
             WHERE account_id = ? AND kind = 'trial'
               AND revoked_at IS NULL AND expires_at > ? AND id <> ? AND ? = 1
          )`,
      ).bind(
        replacementId,
        auth.accountId,
        await tokenHashHex(apiKey),
        isTrial ? apiKey.slice(0, 17) : apiKey.slice(0, 11),
        JSON.stringify(scopes),
        spendingCapCredits,
        Number(old!.spent_credits),
        expiresAt,
        timestamp,
        kind,
        safeKeyId,
        auth.accountId,
        timestamp,
        auth.accountId,
        timestamp,
        safeKeyId,
        replacingRevokedTrial ? 1 : 0,
      ),
      env.DB.prepare(
        `UPDATE api_keys
            SET revoked_at = CASE WHEN ? = 0 THEN ? ELSE revoked_at END,
                expires_at = ?
          WHERE id = ? AND account_id = ? AND revoked_at IS NULL
            AND kind IN ('user', 'trial', 'api_key')
            AND EXISTS (SELECT 1 FROM api_keys WHERE id = ? AND account_id = ?)`,
      ).bind(graceSeconds, timestamp, oldExpiresAt, safeKeyId, auth.accountId, replacementId, auth.accountId),
    ]);
  } catch (error) {
    if (claimed) await releaseKeyIdempotency(env, auth, options.idempotencyKey);
    throw error;
  }
  if (!results[0]?.meta.changes) {
    if (claimed) await releaseKeyIdempotency(env, auth, options.idempotencyKey);
    throw new OwnerzError("api_key_rotation_conflict", "API key changed during rotation. Retry.", 409);
  }

  await recordAuditEvent(env, {
    accountId: auth.accountId,
    actorType: "account",
    eventType: "api_key.rotated",
    outcome: "completed",
    requestId: options.requestId,
    subject: safeKeyId,
    metadata: { key_id: safeKeyId, replacement_key_id: replacementId, kind, auth_method: method },
  }).catch(() => undefined);

  const account = await env.DB.prepare("SELECT balance_credits FROM accounts WHERE id = ?")
    .bind(auth.accountId).first<Record<string, unknown>>().catch(() => null);
  return {
    balance_credits: account ? Number(account.balance_credits) : null,
    key_id: replacementId,
    kind,
    replaced_key_id: safeKeyId,
    api_key: apiKey,
    key_prefix: isTrial ? apiKey.slice(0, 17) : apiKey.slice(0, 11),
    scopes,
    spending_cap_credits: spendingCapCredits,
    spent_credits: Number(old!.spent_credits),
    expires_at: expiresAt,
    previous_key_status: graceSeconds ? "expiring" : "revoked",
    previous_key_expires_at: graceSeconds ? oldExpiresAt : null,
    warning: "Store this API key now. Ownerz stores only its hash and cannot show it again. If this rotation ran over MCP, the plaintext is in the agent transcript: treat it as exposed to that harness and store it in its secret store.",
  };
}

const FORBIDDEN_EXPORT_KEYS = new Set([
  "api_key",
  "key_hash",
  "result_ciphertext",
  "result_iv",
  "email",
  "email_ciphertext",
  "email_iv",
  "private_key",
  "viewing_key",
  "wallet_signature",
  "content",
  "extracted_text",
  "plaintext",
  "prompt",
  "body",
]);

export function validateExportPayload(payload: unknown): { ok: boolean; violations: string[] } {
  const violations: string[] = [];
  const visit = (value: unknown, path: string) => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${path}[${index}]`));
      return;
    }
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const normalized = key.toLowerCase();
      const childPath = path ? `${path}.${key}` : key;
      const receiptSignature = normalized === "signature" && /(^|\.)receipts(\[|\.)/.test(childPath);
      if (FORBIDDEN_EXPORT_KEYS.has(normalized) || (normalized === "signature" && !receiptSignature)) {
        violations.push(childPath);
      }
      visit(child, childPath);
    }
  };
  visit(payload, "");
  return { ok: violations.length === 0, violations };
}

export function assertExportSafe<T>(payload: T): T {
  const result = validateExportPayload(payload);
  if (!result.ok) {
    throw new OwnerzError("export_contains_forbidden_fields", "Export blocked because it contains forbidden fields.", 500, {
      violations: result.violations,
    });
  }
  return payload;
}

export async function getAccountExportManifest(env: SecurityEnv, auth: AuthContext) {
  const [account, jobs, receipts, ledger, keys] = await Promise.all([
    env.DB.prepare("SELECT balance_credits, reserved_credits, spent_credits, deleted_at FROM accounts WHERE id = ?")
      .bind(auth.accountId).first<Record<string, unknown>>(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM jobs WHERE account_id = ?").bind(auth.accountId).first<Record<string, unknown>>(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM receipts WHERE account_id = ?").bind(auth.accountId).first<Record<string, unknown>>(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM ledger_entries WHERE account_id = ?").bind(auth.accountId).first<Record<string, unknown>>(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM api_keys WHERE account_id = ? AND revoked_at IS NULL AND kind IN ('user', 'trial', 'api_key')").bind(auth.accountId).first<Record<string, unknown>>(),
  ]);
  if (!account) throw new OwnerzError("account_not_found", "Account not found", 404);
  return {
    schema_version: "ownerz.account-export-manifest.v1",
    account_deleted: Boolean(account.deleted_at),
    balance_credits: Number(account.balance_credits),
    reserved_credits: Number(account.reserved_credits),
    spent_credits: Number(account.spent_credits),
    counts: {
      jobs: Number(jobs?.count ?? 0),
      receipts: Number(receipts?.count ?? 0),
      ledger_entries: Number(ledger?.count ?? 0),
      unrevoked_api_keys: Number(keys?.count ?? 0),
    },
    excludes: ["file_content", "extracted_text", "api_keys", "key_hashes", "result_ciphertext", "proton_email", "wallet_signatures", "private_keys", "viewing_keys"],
  };
}

export async function getAccountDeletionBlockers(
  env: SecurityEnv,
  auth: AuthContext,
  options: { forfeitCredits?: boolean } = {},
): Promise<string[]> {
  const [account, activeJobs, pendingIntents] = await Promise.all([
    env.DB.prepare("SELECT balance_credits, reserved_credits, deleted_at FROM accounts WHERE id = ?")
      .bind(auth.accountId).first<Record<string, unknown>>(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM jobs WHERE account_id = ? AND status IN ('quoted', 'running')")
      .bind(auth.accountId).first<Record<string, unknown>>(),
    env.DB.prepare("SELECT COUNT(*) AS count FROM payment_intents WHERE account_id = ? AND status = 'pending' AND expires_at > ?")
      .bind(auth.accountId, nowSeconds()).first<Record<string, unknown>>(),
  ]);
  if (!account) return ["account_not_found"];
  const blockers: string[] = [];
  if (account.deleted_at) blockers.push("account_already_deleted");
  if (Number(account.reserved_credits) > 0) blockers.push("reserved_credits_present");
  if (Number(account.balance_credits) > 0 && !options.forfeitCredits) blockers.push("positive_balance_requires_forfeit_confirmation");
  if (Number(activeJobs?.count ?? 0) > 0) blockers.push("active_jobs_present");
  if (Number(pendingIntents?.count ?? 0) > 0) blockers.push("pending_payment_intents_present");
  return blockers;
}

export async function requestAccountDeletion(
  env: SecurityEnv,
  auth: AuthContext,
  input: { confirmation: string; exportAcknowledged: boolean; forfeitCredits?: boolean; requestId?: string },
) {
  await assertOperationEnabled(env, "account_deletion", { requestId: input.requestId, accountId: auth.accountId });
  if (input.confirmation !== "DELETE") {
    throw new OwnerzError("deletion_confirmation_required", "Type DELETE to request account deletion.", 400);
  }
  if (!input.exportAcknowledged) {
    throw new OwnerzError("export_acknowledgement_required", "Export your evidence before requesting deletion.", 400);
  }
  const blockers = await getAccountDeletionBlockers(env, auth, { forfeitCredits: input.forfeitCredits });
  if (blockers.length) {
    throw new OwnerzError("account_deletion_blocked", "Account deletion is blocked.", 409, { blockers });
  }
  const timestamp = nowSeconds();
  const requestId = newId("delete");
  const token = `ownerz_delete_${randomToken(32)}`;
  const expiresAt = timestamp + 15 * 60;
  await env.DB.batch([
    env.DB.prepare("UPDATE account_deletion_requests SET status = 'cancelled' WHERE account_id = ? AND status = 'pending'")
      .bind(auth.accountId),
    env.DB.prepare(
      `INSERT INTO account_deletion_requests
         (id, account_id, token_hash, status, export_acknowledged, forfeit_credits, expires_at, created_at)
       VALUES (?, ?, ?, 'pending', 1, ?, ?, ?)`,
    ).bind(requestId, auth.accountId, await tokenHashHex(token), input.forfeitCredits ? 1 : 0, expiresAt, timestamp),
    env.DB.prepare("UPDATE accounts SET deletion_requested_at = ? WHERE id = ? AND deleted_at IS NULL")
      .bind(timestamp, auth.accountId),
  ]);
  await recordAuditEvent(env, {
    accountId: auth.accountId,
    actorType: "account",
    eventType: "account.deletion_requested",
    outcome: "completed",
    requestId: input.requestId,
    subject: auth.accountId,
    metadata: { status: "pending" },
  }).catch(() => undefined);
  return {
    deletion_request_id: requestId,
    confirmation_token: token,
    expires_at: expiresAt,
    warning: "Confirm within 15 minutes. Deletion revokes API keys, removes Proton linkage and encrypted results, and anonymizes the wallet address. Pseudonymous ledger and receipt records are retained.",
  };
}

export async function confirmAccountDeletion(
  env: SecurityEnv,
  auth: AuthContext,
  input: { confirmationToken: string; requestId?: string },
) {
  await assertOperationEnabled(env, "account_deletion", { requestId: input.requestId, accountId: auth.accountId });
  const timestamp = nowSeconds();
  const request = await env.DB.prepare(
    `SELECT id, forfeit_credits FROM account_deletion_requests
      WHERE account_id = ? AND token_hash IN (?, ?) AND status = 'pending' AND expires_at > ?`,
  ).bind(auth.accountId, ...await tokenHashCandidates(input.confirmationToken), timestamp).first<Record<string, unknown>>();
  if (!request) throw new OwnerzError("deletion_token_invalid", "Deletion confirmation token is invalid or expired.", 400);

  const blockers = await getAccountDeletionBlockers(env, auth, { forfeitCredits: Number(request.forfeit_credits) === 1 });
  if (blockers.length) {
    throw new OwnerzError("account_deletion_blocked", "Account deletion is blocked.", 409, { blockers });
  }

  const claim = await env.DB.prepare(
    "UPDATE account_deletion_requests SET status = 'processing' WHERE id = ? AND account_id = ? AND status = 'pending' AND expires_at > ?",
  ).bind(request.id, auth.accountId, timestamp).run();
  if (!claim.meta.changes) throw new OwnerzError("deletion_token_invalid", "Deletion confirmation token is invalid or expired.", 400);

  const anonymizedWallet = `deleted:${(await sha256Hex(`ownerz-deleted-account:${auth.accountId}`)).slice(0, 40)}`;
  try {
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE accounts
            SET wallet_address = ?, balance_credits = 0, reserved_credits = 0,
                deleted_at = ?, deletion_requested_at = COALESCE(deletion_requested_at, ?)
          WHERE id = ? AND deleted_at IS NULL`,
      ).bind(anonymizedWallet, timestamp, timestamp, auth.accountId),
      env.DB.prepare(
        "UPDATE api_keys SET revoked_at = COALESCE(revoked_at, ?), key_hash = 'deleted:' || id WHERE account_id = ?",
      ).bind(timestamp, auth.accountId),
      env.DB.prepare(
        "UPDATE jobs SET result_ciphertext = NULL, result_iv = NULL, result_expires_at = NULL, updated_at = ? WHERE account_id = ?",
      ).bind(timestamp, auth.accountId),
      env.DB.prepare("DELETE FROM proton_links WHERE account_id = ?").bind(auth.accountId),
      env.DB.prepare("DELETE FROM mail_orders WHERE account_id = ?").bind(auth.accountId),
      env.DB.prepare("DELETE FROM trial_key_issues WHERE account_id = ?").bind(auth.accountId),
      env.DB.prepare(
        "UPDATE account_deletion_requests SET status = 'completed', completed_at = ? WHERE id = ? AND status = 'processing'",
      ).bind(timestamp, request.id),
    ]);
  } catch (error) {
    await env.DB.prepare("UPDATE account_deletion_requests SET status = 'pending' WHERE id = ? AND status = 'processing'")
      .bind(request.id).run().catch(() => undefined);
    throw error;
  }

  await recordAuditEvent(env, {
    accountId: auth.accountId,
    actorType: "account",
    eventType: "account.deleted",
    outcome: "completed",
    requestId: input.requestId,
    subject: auth.accountId,
    metadata: { status: "completed" },
  }).catch(() => undefined);

  return {
    status: "deleted",
    deleted_at: timestamp,
    retained: ["pseudonymous_ledger_entries", "signed_receipts", "job_hashes", "payment_references"],
    removed_or_revoked: ["api_keys", "proton_link", "mail_orders", "encrypted_results", "wallet_address_link"],
  };
}

export async function cleanupExpiredSecurityData(
  env: SecurityEnv,
  options: { now?: number; auditRetentionDays?: number } = {},
) {
  const timestamp = Math.floor(options.now ?? nowSeconds());
  const auditRetentionDays = Math.min(3650, Math.max(30, Math.floor(options.auditRetentionDays ?? 365)));
  const results = await env.DB.batch([
    env.DB.prepare("DELETE FROM rate_limit_buckets WHERE window_start + window_seconds < ?")
      .bind(timestamp - 24 * 3600),
    env.DB.prepare("DELETE FROM security_audit_events WHERE created_at < ?")
      .bind(timestamp - auditRetentionDays * 24 * 3600),
    env.DB.prepare("UPDATE account_deletion_requests SET status = 'expired' WHERE status = 'pending' AND expires_at <= ?")
      .bind(timestamp),
    env.DB.prepare("DELETE FROM wallet_challenges WHERE expires_at < ?")
      .bind(timestamp - 7 * 24 * 3600),
    env.DB.prepare("DELETE FROM web_sessions WHERE expires_at < ? OR revoked_at < ?")
      .bind(timestamp - 7 * 24 * 3600, timestamp - 7 * 24 * 3600),
  ]);
  return {
    rate_limit_buckets_deleted: Number(results[0]?.meta.changes ?? 0),
    audit_events_deleted: Number(results[1]?.meta.changes ?? 0),
    deletion_requests_expired: Number(results[2]?.meta.changes ?? 0),
    wallet_challenges_deleted: Number(results[3]?.meta.changes ?? 0),
    web_sessions_deleted: Number(results[4]?.meta.changes ?? 0),
  };
}

export const SECURITY_HEADERS: Record<string, string> = {
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(self), usb=(), serial=(), bluetooth=()",
  "cross-origin-opener-policy": "same-origin-allow-popups",
  "cross-origin-resource-policy": "same-site",
  "origin-agent-cluster": "?1",
  // Inline scripts/styles are load-bearing in the single-Worker UI.
  // script-src is an allowlist (Turnstile + the /app ffmpeg/almostnode/
  // qrcode dynamic imports), never bare https:. img/media/connect/frame
  // stay https: for ZOR proxied browsing, wallet RPC and user media;
  // object/base/form hijacking and framing of Ownerz itself are killed.
  "content-security-policy": "default-src 'self' https: data: blob:; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com https://unpkg.com https://esm.sh blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' https: data: blob:; media-src 'self' https: data: blob:; font-src 'self' https://fonts.gstatic.com data:; connect-src 'self' https: wss:; frame-src https: data: blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
};
export function applySecurityHeaders(headers: Headers): void {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) headers.set(k, v);
}
