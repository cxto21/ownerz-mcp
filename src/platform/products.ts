import { randomToken, tokenHashHex } from "../crypto";
import { OwnerzError, type AuthContext } from "../types";
import {
  PLATFORM_MAX_KEYS_PER_PRODUCT,
  PLATFORM_MAX_PRODUCTS_PER_ACCOUNT,
  PLATFORM_NETWORK,
  PLATFORM_SCOPES,
  PUBLISHABLE_SCOPES,
  auditPlatform,
  boundedString,
  ensureBackingApiKey,
  getProduct,
  newId,
  now,
  parseOrigins,
  parseRedirectUris,
  parseScopes,
  productFromRow,
  revokePlatformForKey,
  revokePlatformForProduct,
  storedScopes,
  type PlatformEnv,
  type PlatformProduct,
} from "./shared";
import { deriveWebhookSecret, normalizeWebhookUrl, webhookSecretRecord } from "./webhooks";

/**
 * Product registration and key management (developer-authenticated).
 * Registration issues one publishable key and one secret key; the
 * secret plaintext and the webhook secret are returned exactly once
 * and never stored (hash + prefix only).
 */

export type BillingMode = "developer" | "user" | "hybrid";

export function parseBillingMode(value: unknown): BillingMode {
  const mode = value === undefined || value === null ? "developer" : String(value);
  if (mode !== "developer" && mode !== "user" && mode !== "hybrid") {
    throw new OwnerzError("invalid_billing_mode", "billing_mode must be developer, user or hybrid");
  }
  return mode;
}

export function developerShareBps(mode: BillingMode, value: unknown): number {
  if (mode === "developer") return 10000;
  if (mode === "user") return 0;
  const bps = value === undefined || value === null ? 5000 : Number(value);
  if (!Number.isInteger(bps) || bps < 1 || bps > 9999) {
    throw new OwnerzError(
      "invalid_billing_mode",
      "hybrid billing requires developer_share_bps between 1 and 9999 (use developer/user mode for a single payer)",
    );
  }
  return bps;
}

function boundedInt(value: unknown, field: string, min: number, max: number, fallback: number): number {
  if (value === undefined || value === null) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new OwnerzError("invalid_input", `${field} must be an integer between ${min} and ${max}`);
  }
  return n;
}

export function productView(product: PlatformProduct) {
  return {
    product_id: product.id,
    slug: product.slug,
    name: product.name,
    status: product.status,
    network: PLATFORM_NETWORK,
    testnet_only: true,
    billing_mode: product.billingMode,
    developer_share_bps: product.developerShareBps,
    allowed_origins: product.allowedOrigins,
    redirect_uris: product.redirectUris,
    webhook_url: product.webhookUrl,
    max_charge_credits: product.maxChargeCredits,
    daily_cap_credits: product.dailyCapCredits,
    storage_quota_bytes: product.storageQuotaBytes,
    created_at: product.createdAt,
    updated_at: product.updatedAt,
  };
}

async function issueKey(
  env: PlatformEnv,
  productId: string,
  kind: "publishable" | "secret",
  scopes: string[],
  spendingCapCredits: number,
  expiresAt: number | null,
  options: { spentCredits?: number; excludeKeyId?: string; enforceLimit?: boolean } = {},
): Promise<{ keyId: string; plaintext: string; prefix: string } | null> {
  const keyId = newId("pkey");
  const plaintext = kind === "publishable"
    ? `ow_pk_test_${randomToken(24)}`
    : `ow_sk_test_${randomToken(32)}`;
  const prefix = plaintext.slice(0, 15);
  const limitGuard = options.enforceLimit === false
    ? ""
    : `WHERE (SELECT COUNT(*) FROM platform_keys
               WHERE product_id = ? AND revoked_at IS NULL AND id != ?) < ?`;
  const result = await env.DB.prepare(
    `INSERT INTO platform_keys
       (id, product_id, kind, key_value, key_hash, key_prefix, scopes,
        spending_cap_credits, spent_credits, expires_at, created_at)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? ${limitGuard}`,
  ).bind(
    keyId, productId, kind,
    kind === "publishable" ? plaintext : null,
    kind === "secret" ? await tokenHashHex(plaintext) : null,
    prefix, JSON.stringify(scopes), spendingCapCredits,
    options.spentCredits ?? 0, expiresAt, now(),
    ...(options.enforceLimit === false
      ? [] : [productId, options.excludeKeyId ?? "", PLATFORM_MAX_KEYS_PER_PRODUCT]),
  ).run();
  if (!result.meta.changes) return null;
  return { keyId, plaintext, prefix };
}

/** Minimal view for publishable-key / Connect-session callers: no
 * webhook URL, redirect URIs, origins, caps or quota. */
export function publicProductView(product: PlatformProduct) {
  return {
    product_id: product.id,
    slug: product.slug,
    name: product.name,
    status: product.status,
    network: PLATFORM_NETWORK,
    testnet_only: true,
    billing_mode: product.billingMode,
  };
}

const RESERVED_SLUGS = new Set([
  "ownerz", "admin", "support", "official", "connect", "platform",
  "api", "www", "login", "account", "billing", "security", "help",
]);

function assertRedirectOriginsAllowed(origins: string[], redirectUris: string[]): void {
  for (const uri of redirectUris) {
    if (!origins.includes(new URL(uri).origin)) {
      throw new OwnerzError("origin_not_allowed",
        "Every redirect_uri origin must also be in allowed_origins");
    }
  }
}

export async function registerProduct(
  env: PlatformEnv,
  auth: AuthContext,
  input: Record<string, unknown>,
) {
  const name = boundedString(input.name, "name", 80, 1).trim();
  if (!name) throw new OwnerzError("invalid_input", "name is required");
  const slugRaw = input.slug === undefined || input.slug === null
    ? name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48)
    : boundedString(input.slug, "slug", 48, 3);
  if (!/^[a-z0-9][a-z0-9-]{2,47}$/.test(slugRaw) || RESERVED_SLUGS.has(slugRaw)
      || slugRaw.startsWith("deleted-")) {
    throw new OwnerzError("invalid_input", "slug must be 3-48 chars of lowercase letters, digits and hyphens and not reserved");
  }
  const billingMode = parseBillingMode(input.billing_mode);
  const shareBps = developerShareBps(billingMode, input.developer_share_bps);
  const origins = parseOrigins(input.allowed_origins);
  const redirectUris = parseRedirectUris(input.redirect_uris);
  assertRedirectOriginsAllowed(origins, redirectUris);
  const webhookUrl = normalizeWebhookUrl(input.webhook_url);
  const maxCharge = boundedInt(input.max_charge_credits, "max_charge_credits", 1, 100000, 1000);
  const dailyCap = boundedInt(input.daily_cap_credits, "daily_cap_credits", 1, 1000000, 10000);
  const storageQuota = boundedInt(input.storage_quota_bytes, "storage_quota_bytes", 1024, 104857600, 10485760);
  const keyCap = boundedInt(input.secret_key_spending_cap_credits, "secret_key_spending_cap_credits", 0, 1000000, dailyCap);

  const slugTaken = await env.DB.prepare(
    "SELECT id FROM platform_products WHERE slug = ? LIMIT 1",
  ).bind(slugRaw).first<Record<string, unknown>>();
  if (slugTaken) throw new OwnerzError("slug_taken", `Slug ${slugRaw} is already registered`, 409);
  const productId = newId("prod");
  const ts = now();
  const backingApiKeyId = await ensureBackingApiKey(env, auth.accountId);
  const webhookSecret = webhookUrl ? await deriveWebhookSecret(env, productId, 1) : null;
  const webhookRecord = webhookSecret ? await webhookSecretRecord(webhookSecret) : null;
  let inserted;
  try {
    // Atomic per-account product limit: the row only inserts while the
    // owner is under the cap, so concurrent registrations cannot race past it.
    inserted = await env.DB.prepare(
      `INSERT INTO platform_products
         (id, owner_account_id, slug, name, status, network, billing_mode,
          developer_share_bps, allowed_origins, redirect_uris, webhook_url,
          webhook_secret_version, webhook_secret_hash, webhook_secret_prefix,
          max_charge_credits, daily_cap_credits, storage_quota_bytes,
          backing_api_key_id, created_at, updated_at)
       SELECT ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE (SELECT COUNT(*) FROM platform_products
                WHERE owner_account_id = ? AND slug NOT LIKE 'deleted-%') < ?`,
    ).bind(
      productId, auth.accountId, slugRaw, name, PLATFORM_NETWORK, billingMode,
      shareBps, JSON.stringify(origins), JSON.stringify(redirectUris), webhookUrl,
      webhookRecord?.hash ?? null, webhookRecord?.prefix ?? null,
      maxCharge, dailyCap, storageQuota, backingApiKeyId, ts, ts,
      auth.accountId, PLATFORM_MAX_PRODUCTS_PER_ACCOUNT,
    ).run();
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/UNIQUE|unique/.test(message)) {
      throw new OwnerzError("slug_taken", `Slug ${slugRaw} is already registered`, 409);
    }
    throw error;
  }
  if (!inserted.meta.changes) {
    throw new OwnerzError("too_many_products",
      `At most ${PLATFORM_MAX_PRODUCTS_PER_ACCOUNT} products per developer account in the testnet demo`);
  }
  let publishable;
  let secret;
  try {
    publishable = await issueKey(env, productId, "publishable", [...PUBLISHABLE_SCOPES], 0, null);
    secret = await issueKey(
      env, productId, "secret",
      PLATFORM_SCOPES.filter((scope) => scope !== "connect:start"),
      keyCap, null,
    );
    if (!publishable || !secret) throw new Error("key issuance failed");
  } catch (error) {
    // No orphans: a half-registered product is removed entirely.
    await env.DB.batch([
      env.DB.prepare("DELETE FROM platform_keys WHERE product_id = ?").bind(productId),
      env.DB.prepare("DELETE FROM platform_products WHERE id = ?").bind(productId),
    ]).catch(() => undefined);
    throw error;
  }
  await auditPlatform(env, "platform.product.registered", auth.accountId, productId,
    { kind: billingMode, status: "active" });
  const product = await getProduct(env, productId);
  return {
    ...productView(product!),
    publishable_key: publishable!.plaintext,
    publishable_key_id: publishable!.keyId,
    secret_key: secret!.plaintext,
    secret_key_id: secret!.keyId,
    ...(webhookSecret ? { webhook_secret: webhookSecret } : {}),
    show_once_note:
      "secret_key and webhook_secret are shown exactly once and stored only as hashes. Store them in a secret manager; rotate if leaked.",
  };
}

export async function listProducts(env: PlatformEnv, auth: AuthContext) {
  const rows = await env.DB.prepare(
    "SELECT * FROM platform_products WHERE owner_account_id = ? AND slug NOT LIKE 'deleted-%' ORDER BY created_at DESC LIMIT 50",
  ).bind(auth.accountId).all<Record<string, unknown>>();
  return { products: rows.results.map((row) => productView(productFromRow(row))) };
}

export async function requireOwnedProduct(
  env: PlatformEnv,
  auth: AuthContext,
  productId: string,
): Promise<PlatformProduct> {
  const product = await getProduct(env, productId);
  // Same 404 for missing and not-owned: product ids are not an oracle.
  if (!product || product.ownerAccountId !== auth.accountId || product.status === "deleted") {
    throw new OwnerzError("product_not_found", "Product not found", 404);
  }
  return product;
}

export async function updateProduct(
  env: PlatformEnv,
  auth: AuthContext,
  productId: string,
  input: Record<string, unknown>,
) {
  const product = await requireOwnedProduct(env, auth, productId);
  if (input.status !== undefined || input.slug !== undefined) {
    throw new OwnerzError("invalid_input", "Use the suspend/resume/delete endpoints for status; slug is immutable");
  }
  const billingMode = input.billing_mode === undefined ? product.billingMode : parseBillingMode(input.billing_mode);
  const shareBps = input.billing_mode === undefined && input.developer_share_bps === undefined
    ? product.developerShareBps
    : developerShareBps(billingMode, input.developer_share_bps ?? product.developerShareBps);
  const origins = input.allowed_origins === undefined ? product.allowedOrigins : parseOrigins(input.allowed_origins);
  const redirectUris = input.redirect_uris === undefined ? product.redirectUris : parseRedirectUris(input.redirect_uris);
  const webhookUrl = input.webhook_url === undefined ? product.webhookUrl : normalizeWebhookUrl(input.webhook_url);
  const maxCharge = boundedInt(input.max_charge_credits, "max_charge_credits", 1, 100000, product.maxChargeCredits);
  const dailyCap = boundedInt(input.daily_cap_credits, "daily_cap_credits", 1, 1000000, product.dailyCapCredits);
  const storageQuota = boundedInt(input.storage_quota_bytes, "storage_quota_bytes", 1024, 104857600, product.storageQuotaBytes);
  const name = input.name === undefined ? product.name : boundedString(input.name, "name", 80, 1).trim();
  if (!name) throw new OwnerzError("invalid_input", "name must not be empty");
  assertRedirectOriginsAllowed(origins, redirectUris);
  // Reveal a webhook secret only the first time one is ever configured.
  // Toggling the URL off/on or changing it never re-reveals the secret;
  // rotation is the only way to get a new one.
  let webhookSecret: string | null = null;
  if (webhookUrl && !product.webhookSecretConfigured) {
    webhookSecret = await deriveWebhookSecret(env, product.id, product.webhookSecretVersion);
    const record = await webhookSecretRecord(webhookSecret);
    await env.DB.prepare(
      "UPDATE platform_products SET webhook_secret_hash = ?, webhook_secret_prefix = ? WHERE id = ?",
    ).bind(record.hash, record.prefix, product.id).run();
  }
  await env.DB.prepare(
    `UPDATE platform_products
        SET name = ?, billing_mode = ?, developer_share_bps = ?,
            allowed_origins = ?, redirect_uris = ?, webhook_url = ?,
            max_charge_credits = ?, daily_cap_credits = ?,
            storage_quota_bytes = ?, updated_at = ?
      WHERE id = ?`,
  ).bind(
    name, billingMode, shareBps, JSON.stringify(origins), JSON.stringify(redirectUris),
    webhookUrl, maxCharge, dailyCap, storageQuota, now(), product.id,
  ).run();
  await auditPlatform(env, "platform.product.updated", auth.accountId, product.id,
    { kind: billingMode, status: product.status });
  const updated = await getProduct(env, product.id);
  return {
    ...productView(updated!),
    ...(webhookSecret ? { webhook_secret: webhookSecret, show_once_note: "webhook_secret is shown exactly once." } : {}),
  };
}

export async function rotateWebhookSecret(env: PlatformEnv, auth: AuthContext, productId: string) {
  const product = await requireOwnedProduct(env, auth, productId);
  const version = product.webhookSecretVersion + 1;
  const secret = await deriveWebhookSecret(env, product.id, version);
  const record = await webhookSecretRecord(secret);
  await env.DB.prepare(
    `UPDATE platform_products
        SET webhook_secret_version = ?, webhook_secret_hash = ?,
            webhook_secret_prefix = ?, updated_at = ?
      WHERE id = ? AND webhook_secret_version = ?`,
  ).bind(version, record.hash, record.prefix, now(), product.id, product.webhookSecretVersion).run();
  await auditPlatform(env, "platform.webhook_secret.rotated", auth.accountId, product.id,
    { count: version, status: "rotated" });
  return {
    product_id: product.id,
    webhook_secret: secret,
    webhook_secret_version: version,
    show_once_note: "Shown exactly once. The previous webhook secret stops verifying immediately.",
  };
}

function keyView(row: Record<string, unknown>) {
  return {
    key_id: String(row.id),
    kind: String(row.kind),
    // Publishable keys are public; secret keys expose prefix only.
    ...(row.kind === "publishable" ? { publishable_key: String(row.key_value) } : {}),
    key_prefix: String(row.key_prefix),
    scopes: storedScopes(row.scopes),
    spending_cap_credits: Number(row.spending_cap_credits),
    spent_credits: Number(row.spent_credits),
    expires_at: row.expires_at === null ? null : Number(row.expires_at),
    revoked_at: row.revoked_at === null ? null : Number(row.revoked_at),
    last_used_at: row.last_used_at === null ? null : Number(row.last_used_at),
    created_at: Number(row.created_at),
  };
}

export async function listKeys(env: PlatformEnv, auth: AuthContext, productId: string) {
  const product = await requireOwnedProduct(env, auth, productId);
  const rows = await env.DB.prepare(
    "SELECT * FROM platform_keys WHERE product_id = ? ORDER BY created_at DESC LIMIT 50",
  ).bind(product.id).all<Record<string, unknown>>();
  return { keys: rows.results.map(keyView) };
}

export async function createKey(
  env: PlatformEnv,
  auth: AuthContext,
  productId: string,
  input: Record<string, unknown>,
) {
  const product = await requireOwnedProduct(env, auth, productId);
  const kind = String(input.kind ?? "secret");
  if (kind !== "publishable" && kind !== "secret") {
    throw new OwnerzError("invalid_input", "kind must be publishable or secret");
  }
  const scopes = parseScopes(
    input.scopes ?? (kind === "publishable" ? [...PUBLISHABLE_SCOPES] : ["platform:read"]),
    kind === "publishable" ? PUBLISHABLE_SCOPES
      : PLATFORM_SCOPES.filter((scope) => scope !== "connect:start"),
  );
  const cap = kind === "publishable"
    ? 0
    : boundedInt(input.spending_cap_credits, "spending_cap_credits", 0, 1000000, product.dailyCapCredits);
  const ttl = input.expires_in_seconds === undefined || input.expires_in_seconds === null
    ? null
    : boundedInt(input.expires_in_seconds, "expires_in_seconds", 3600, 365 * 86400, 0);
  const issued = await issueKey(env, product.id, kind, scopes, cap, ttl ? now() + ttl : null);
  if (!issued) {
    throw new OwnerzError("too_many_keys",
      `At most ${PLATFORM_MAX_KEYS_PER_PRODUCT} active keys per product; revoke one first`);
  }
  await auditPlatform(env, "platform.key.created", auth.accountId, issued.keyId,
    { kind, status: "active" });
  return {
    key_id: issued.keyId,
    kind,
    ...(kind === "publishable"
      ? { publishable_key: issued.plaintext }
      : { secret_key: issued.plaintext, show_once_note: "secret_key is shown exactly once and stored only as a hash." }),
    key_prefix: issued.prefix,
    scopes,
    spending_cap_credits: cap,
  };
}

export async function revokeKey(
  env: PlatformEnv,
  auth: AuthContext,
  productId: string,
  keyId: string,
) {
  const product = await requireOwnedProduct(env, auth, productId);
  const result = await env.DB.prepare(
    "UPDATE platform_keys SET revoked_at = ? WHERE id = ? AND product_id = ? AND revoked_at IS NULL",
  ).bind(now(), keyId, product.id).run();
  if (!result.meta.changes) {
    const existing = await env.DB.prepare(
      "SELECT id, revoked_at FROM platform_keys WHERE id = ? AND product_id = ?",
    ).bind(keyId, product.id).first<Record<string, unknown>>();
    if (!existing) throw new OwnerzError("key_not_found", "Key not found", 404);
    await revokePlatformForKey(env, product.id, keyId);
    return { key_id: keyId, status: "already_revoked" };
  }
  await revokePlatformForKey(env, product.id, keyId);
  await auditPlatform(env, "platform.key.revoked", auth.accountId, keyId, { status: "revoked" });
  return { key_id: keyId, status: "revoked" };
}

/**
 * Rotate a key: issue a replacement with the same kind/scopes/cap and
 * retire the old one immediately, or after `grace_seconds` (bounded,
 * secret keys only in practice) so a server can swap config first.
 */
export async function rotateKey(
  env: PlatformEnv,
  auth: AuthContext,
  productId: string,
  keyId: string,
  input: Record<string, unknown>,
) {
  const product = await requireOwnedProduct(env, auth, productId);
  const row = await env.DB.prepare(
    "SELECT * FROM platform_keys WHERE id = ? AND product_id = ? AND revoked_at IS NULL",
  ).bind(keyId, product.id).first<Record<string, unknown>>();
  if (!row) throw new OwnerzError("key_not_found", "Active key not found", 404);
  const grace = boundedInt(input.grace_seconds, "grace_seconds", 0, 86400, 0);
  const kind = String(row.kind) as "publishable" | "secret";
  const spent = Number(row.spent_credits);
  const cap = Number(row.spending_cap_credits);
  if (!Number.isFinite(spent) || !Number.isFinite(cap) || spent < 0 || cap < 0 || spent > cap) {
    throw new OwnerzError("key_misconfigured", "Key cap accounting is corrupt; revoke and create a new key", 503);
  }
  // Rotation preserves spent_credits (cap headroom never resets) and
  // counts against the active-key limit: with grace, the old key stays
  // active, so a free slot is required; without grace the old key is
  // the excluded slot.
  const issued = await issueKey(
    env, product.id, kind, storedScopes(row.scopes), cap,
    row.expires_at === null ? null : Number(row.expires_at),
    { spentCredits: spent, excludeKeyId: grace > 0 ? "" : keyId },
  );
  if (!issued) {
    throw new OwnerzError("too_many_keys",
      `At most ${PLATFORM_MAX_KEYS_PER_PRODUCT} active keys per product; revoke one first or rotate without grace`);
  }
  if (grace > 0) {
    await env.DB.prepare(
      "UPDATE platform_keys SET expires_at = ? WHERE id = ? AND (expires_at IS NULL OR expires_at > ?)",
    ).bind(now() + grace, keyId, now() + grace).run();
  } else {
    await env.DB.prepare("UPDATE platform_keys SET revoked_at = ? WHERE id = ?")
      .bind(now(), keyId).run();
    await revokePlatformForKey(env, product.id, keyId);
  }
  await auditPlatform(env, "platform.key.rotated", auth.accountId, issued.keyId,
    { kind, status: grace > 0 ? "grace" : "revoked" });
  return {
    key_id: issued.keyId,
    rotated_from_key_id: keyId,
    kind,
    ...(kind === "publishable"
      ? { publishable_key: issued.plaintext }
      : { secret_key: issued.plaintext, show_once_note: "secret_key is shown exactly once and stored only as a hash." }),
    key_prefix: issued.prefix,
    old_key_status: grace > 0 ? `expires_in_${grace}s` : "revoked",
    spending_cap_credits: cap,
    spent_credits: spent,
  };
}

export async function suspendProduct(env: PlatformEnv, auth: AuthContext, productId: string) {
  const product = await requireOwnedProduct(env, auth, productId);
  await env.DB.prepare(
    "UPDATE platform_products SET status = 'suspended', updated_at = ? WHERE id = ?",
  ).bind(now(), product.id).run();
  await revokePlatformForProduct(env, product.id);
  await auditPlatform(env, "platform.product.suspended", auth.accountId, product.id, { status: "suspended" });
  return { product_id: product.id, status: "suspended" };
}

export async function resumeProduct(env: PlatformEnv, auth: AuthContext, productId: string) {
  const product = await requireOwnedProduct(env, auth, productId);
  await env.DB.prepare(
    "UPDATE platform_products SET status = 'active', updated_at = ? WHERE id = ?",
  ).bind(now(), product.id).run();
  await auditPlatform(env, "platform.product.resumed", auth.accountId, product.id, { status: "active" });
  return { product_id: product.id, status: "active" };
}

/** Soft delete: slug freed, config cleared, keys/sessions/codes revoked. */
export async function deleteProduct(env: PlatformEnv, auth: AuthContext, productId: string) {
  const product = await getProduct(env, productId);
  if (!product || product.ownerAccountId !== auth.accountId) {
    throw new OwnerzError("product_not_found", "Product not found", 404);
  }
  if (product.status === "deleted") return { product_id: product.id, status: "deleted" };
  const ts = now();
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE platform_products
          SET status = 'suspended', slug = ?, webhook_url = NULL,
              allowed_origins = '[]', redirect_uris = '[]', updated_at = ?
        WHERE id = ?`,
    ).bind(`deleted-${product.id.slice(5)}`, ts, product.id),
    env.DB.prepare(
      "UPDATE platform_keys SET revoked_at = ? WHERE product_id = ? AND revoked_at IS NULL",
    ).bind(ts, product.id),
  ]);
  await revokePlatformForProduct(env, product.id);
  await auditPlatform(env, "platform.product.deleted", auth.accountId, product.id, { status: "deleted" });
  return { product_id: product.id, status: "deleted" };
}

export async function listProductSessions(env: PlatformEnv, auth: AuthContext, productId: string) {
  const product = await requireOwnedProduct(env, auth, productId);
  const rows = await env.DB.prepare(
    `SELECT s.id, s.scopes, s.spending_cap_credits, s.spent_credits,
            s.expires_at, s.revoked_at, s.created_at, u.subject
       FROM platform_sessions s
       LEFT JOIN platform_connect_users u
         ON u.product_id = s.product_id AND u.account_id = s.account_id
      WHERE s.product_id = ? ORDER BY s.created_at DESC LIMIT 50`,
  ).bind(product.id).all<Record<string, unknown>>();
  return {
    sessions: rows.results.map((row) => ({
      session_id: String(row.id),
      subject: row.subject ? String(row.subject) : null,
      scopes: storedScopes(row.scopes),
      spending_cap_credits: Number(row.spending_cap_credits),
      spent_credits: Number(row.spent_credits),
      expires_at: Number(row.expires_at),
      revoked_at: row.revoked_at === null ? null : Number(row.revoked_at),
      created_at: Number(row.created_at),
    })),
  };
}

export async function revokeProductSession(
  env: PlatformEnv, auth: AuthContext, productId: string, sessionId: string,
) {
  const product = await requireOwnedProduct(env, auth, productId);
  const result = await env.DB.prepare(
    "UPDATE platform_sessions SET revoked_at = ? WHERE id = ? AND product_id = ? AND revoked_at IS NULL",
  ).bind(now(), sessionId, product.id).run();
  if (!result.meta.changes) {
    const existing = await env.DB.prepare(
      "SELECT id FROM platform_sessions WHERE id = ? AND product_id = ?",
    ).bind(sessionId, product.id).first<Record<string, unknown>>();
    if (!existing) throw new OwnerzError("session_not_found", "Session not found", 404);
    return { session_id: sessionId, status: "already_revoked" };
  }
  await auditPlatform(env, "platform.session.revoked", auth.accountId, sessionId, { status: "revoked" });
  return { session_id: sessionId, status: "revoked" };
}
