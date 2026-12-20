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
]);

export function sanitizeAuditMetadata(metadata: Record<string, unknown> = {}): Record<string, string | number | boolean> {
  const safe: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (!AUDIT_METADATA_KEYS.has(key)) continue;
    if (typeof value === "number" && Number.isFinite(value)) safe[key] = value;
    else if (typeof value === "boolean") safe[key] = value;
    else if (typeof value === "string") {
      const normalized = value.trim().slice(0, 128);
      if (!normalized || normalized.includes("@") || /ownerz_(trial_)?[A-Za-z0-9_-]{12,}/.test(normalized) || /^Bearer\s+/i.test(normalized)) continue;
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

export async function listApiKeys(env: SecurityEnv, auth: AuthContext) {
  const timestamp = nowSeconds();
  const rows = await env.DB.prepare(
    `SELECT id, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, revoked_at, created_at
       FROM api_keys WHERE account_id = ? AND key_prefix != 'oauth' ORDER BY created_at DESC LIMIT 100`,
  ).bind(auth.accountId).all<Record<string, unknown>>();
  return {
    api_keys: rows.results.map((row) => ({
      key_id: String(row.id),
      key_prefix: String(row.key_prefix),
      scopes: parseScopes(row.scopes),
      spending_cap_credits: Number(row.spending_cap_credits),
      spent_credits: Number(row.spent_credits),
      expires_at: Number(row.expires_at),
      revoked_at: row.revoked_at ? Number(row.revoked_at) : null,
      created_at: Number(row.created_at),
      status: keyStatus(row, timestamp),
      current: String(row.id) === auth.apiKeyId,
    })),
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
  } = {},
) {
  // Minting a new credential is a wallet-session action, never something a
  // bearer key can do to perpetuate itself. The HTTP layer also requires a
  // fresh wallet signature (requireFreshSignature) before calling this.
  if (auth.authMethod !== "session") {
    throw new OwnerzError("wallet_session_required", "Create API keys from the connected wallet session on the website.", 403);
  }
  const scopes = options.scopes ?? auth.scopes;
  if (!scopes.length || scopes.some((scope) => !auth.scopes.includes(scope))) {
    throw new OwnerzError("scope_broadening_not_allowed", "A new API key cannot broaden the wallet session scopes.", 403);
  }
  const spendingCapCredits = Math.floor(options.spendingCapCredits ?? Math.min(auth.spendingCapCredits, 10_000));
  if (!Number.isFinite(spendingCapCredits) || spendingCapCredits < 0 || spendingCapCredits > auth.spendingCapCredits) {
    throw new OwnerzError("spending_cap_broadening_not_allowed", "A new API key cannot exceed the wallet session spending cap.", 403);
  }
  const expiresInSeconds = Math.min(90 * 24 * 3600, Math.max(3600, Math.floor(options.expiresInSeconds ?? 30 * 24 * 3600)));
  const timestamp = nowSeconds();
  const expiresAt = timestamp + expiresInSeconds;
  const apiKey = `ownerz_${randomToken(32)}`;
  const keyId = newId("key");
  const inserted = await env.DB.prepare(
    `INSERT INTO api_keys
       (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at)
     SELECT ?, ?, ?, ?, ?, ?, 0, ?, ?
      WHERE (SELECT COUNT(*) FROM api_keys
              WHERE account_id = ? AND revoked_at IS NULL AND expires_at > ?
                AND key_prefix NOT LIKE 'ownerz_trial%' AND key_prefix != 'oauth') < 10`,
  ).bind(
    keyId,
    auth.accountId,
    await tokenHashHex(apiKey),
    apiKey.slice(0, 14),
    JSON.stringify(scopes),
    spendingCapCredits,
    expiresAt,
    timestamp,
    auth.accountId,
    timestamp,
  ).run();
  if (!inserted.meta.changes) {
    throw new OwnerzError("api_key_limit_reached", "This account already has 10 active API keys. Revoke one before creating another.", 409);
  }
  await recordAuditEvent(env, {
    accountId: auth.accountId,
    actorType: "account",
    eventType: "api_key.created",
    outcome: "completed",
    requestId: options.requestId,
    subject: keyId,
    metadata: { key_id: keyId },
  }).catch(() => undefined);
  return {
    key_id: keyId,
    api_key: apiKey,
    key_prefix: apiKey.slice(0, 14),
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
  const safeKeyId = assertSafeIdentifier(keyId, "API key ID", 128);
  if (safeKeyId === auth.apiKeyId && !options.confirmCurrent) {
    throw new OwnerzError("current_key_confirmation_required", "Confirm before revoking the API key used for this request.", 409);
  }
  const timestamp = nowSeconds();
  const update = await env.DB.prepare(
    "UPDATE api_keys SET revoked_at = ? WHERE id = ? AND account_id = ? AND revoked_at IS NULL",
  ).bind(timestamp, safeKeyId, auth.accountId).run();
  if (!update.meta.changes) {
    const existing = await env.DB.prepare("SELECT id, revoked_at FROM api_keys WHERE id = ? AND account_id = ?")
      .bind(safeKeyId, auth.accountId).first<Record<string, unknown>>();
    if (!existing) throw new OwnerzError("api_key_not_found", "API key not found", 404);
    return { key_id: safeKeyId, status: "already_revoked", revoked_at: Number(existing.revoked_at) };
  }
  await recordAuditEvent(env, {
    accountId: auth.accountId,
    actorType: "account",
    eventType: "api_key.revoked",
    outcome: "completed",
    requestId: options.requestId,
    subject: safeKeyId,
    metadata: { key_id: safeKeyId },
  }).catch(() => undefined);
  return { key_id: safeKeyId, status: "revoked", revoked_at: timestamp };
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
  } = {},
) {
  const safeKeyId = assertSafeIdentifier(keyId, "API key ID", 128);
  const timestamp = nowSeconds();
  const old = await env.DB.prepare(
    `SELECT id, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, revoked_at
       FROM api_keys WHERE id = ? AND account_id = ?`,
  ).bind(safeKeyId, auth.accountId).first<Record<string, unknown>>();
  if (!old) throw new OwnerzError("api_key_not_found", "API key not found", 404);
  const isTrial = String(old.key_prefix).startsWith("ownerz_trial");
  const status = keyStatus(old, timestamp);
  // A revoked trial key may be replaced once after exposure, authenticated by
  // another active key for the same wallet account. Replacement never grants
  // credits and never extends the original expiry, cap, scopes, or spent total.
  const replacingRevokedTrial = status === "revoked" && isTrial && Number(old.expires_at) > timestamp;
  if (status !== "active" && !replacingRevokedTrial) {
    throw new OwnerzError("api_key_not_active", "Only an active API key can be rotated. A revoked trial key can be replaced before its original expiry.", 409);
  }
  if (replacingRevokedTrial) {
    const activeTrial = await env.DB.prepare(
      `SELECT id FROM api_keys WHERE account_id = ? AND key_prefix LIKE 'ownerz_trial%'
        AND revoked_at IS NULL AND expires_at > ? LIMIT 1`,
    ).bind(auth.accountId, timestamp).first<Record<string, unknown>>();
    if (activeTrial) throw new OwnerzError("trial_key_already_active", "An active trial key already exists. Rotate that key instead.", 409);
  }

  const oldScopes = parseScopes(old.scopes);
  const scopes = options.scopes ?? oldScopes;
  if (!scopes.length || scopes.some((scope) => !oldScopes.includes(scope))) {
    throw new OwnerzError("scope_broadening_not_allowed", "Rotation cannot broaden API-key scopes.", 403);
  }
  const oldCap = Number(old.spending_cap_credits);
  const spendingCapCredits = Math.floor(options.spendingCapCredits ?? oldCap);
  if (spendingCapCredits < 0 || spendingCapCredits > oldCap) {
    throw new OwnerzError("spending_cap_broadening_not_allowed", "Rotation cannot increase the spending cap.", 403);
  }
  const requestedExpiresInSeconds = Math.min(90 * 24 * 3600, Math.max(3600, Math.floor(options.expiresInSeconds ?? 30 * 24 * 3600)));
  const graceSeconds = replacingRevokedTrial ? 0 : Math.min(3600, Math.max(0, Math.floor(options.graceSeconds ?? 0)));
  const apiKey = `${isTrial ? "ownerz_trial_" : "ownerz_"}${randomToken(32)}`;
  const replacementId = newId("key");
  // Rotation/replacement cannot extend authority beyond the original expiry.
  const expiresAt = Math.min(Number(old.expires_at), timestamp + requestedExpiresInSeconds);
  const oldExpiresAt = graceSeconds ? Math.min(Number(old.expires_at), timestamp + graceSeconds) : Number(old.expires_at);

  const results = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO api_keys
         (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE EXISTS (
          SELECT 1 FROM api_keys
           WHERE id = ? AND account_id = ? AND expires_at > ?
             AND (revoked_at IS NULL OR key_prefix LIKE 'ownerz_trial%')
        )
        AND NOT EXISTS (
          SELECT 1 FROM api_keys
           WHERE account_id = ? AND key_prefix LIKE 'ownerz_trial%'
             AND revoked_at IS NULL AND expires_at > ? AND id <> ? AND ? = 1
        )`,
    ).bind(
      replacementId,
      auth.accountId,
      await tokenHashHex(apiKey),
      apiKey.slice(0, 14),
      JSON.stringify(scopes),
      spendingCapCredits,
      Number(old.spent_credits),
      expiresAt,
      timestamp,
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
          AND EXISTS (SELECT 1 FROM api_keys WHERE id = ? AND account_id = ?)`,
    ).bind(graceSeconds, timestamp, oldExpiresAt, safeKeyId, auth.accountId, replacementId, auth.accountId),
  ]);
  if (!results[0]?.meta.changes) {
    throw new OwnerzError("api_key_rotation_conflict", "API key changed during rotation. Retry.", 409);
  }

  await recordAuditEvent(env, {
    accountId: auth.accountId,
    actorType: "account",
    eventType: "api_key.rotated",
    outcome: "completed",
    requestId: options.requestId,
    subject: safeKeyId,
    metadata: { key_id: safeKeyId, replacement_key_id: replacementId },
  }).catch(() => undefined);

  const account = await env.DB.prepare("SELECT balance_credits FROM accounts WHERE id = ?")
    .bind(auth.accountId).first<Record<string, unknown>>().catch(() => null);
  return {
    balance_credits: account ? Number(account.balance_credits) : null,
    key_id: replacementId,
    replaced_key_id: safeKeyId,
    api_key: apiKey,
    scopes,
    spending_cap_credits: spendingCapCredits,
    spent_credits: Number(old.spent_credits),
    expires_at: expiresAt,
    previous_key_status: graceSeconds ? "expiring" : "revoked",
    previous_key_expires_at: graceSeconds ? oldExpiresAt : null,
    warning: "Store this API key now. Ownerz stores only its hash and cannot show it again.",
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
    env.DB.prepare("SELECT COUNT(*) AS count FROM api_keys WHERE account_id = ? AND revoked_at IS NULL").bind(auth.accountId).first<Record<string, unknown>>(),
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
  "strict-transport-security": "max-age=31536000",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(self), usb=(), serial=(), bluetooth=()",
  "cross-origin-opener-policy": "same-origin-allow-popups",
  "cross-origin-resource-policy": "same-site",
  "origin-agent-cluster": "?1",
  // Inline scripts/styles are load-bearing in the single-Worker UI and
  // responsive/ZOR previews embed third-party frames by design; the CSP
  // still kills object/base/form hijacking and framing of Ownerz itself.
  "content-security-policy": "default-src 'self' https: data: blob:; script-src 'self' 'unsafe-inline' https: blob:; style-src 'self' 'unsafe-inline' https:; img-src 'self' https: data: blob:; media-src 'self' https: data: blob:; font-src 'self' https: data:; connect-src 'self' https: wss:; frame-src https: data: blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
};
export function applySecurityHeaders(headers: Headers): void {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) headers.set(k, v);
}
