import { base64Url, masterKeyBytes, sha512Hex, timingSafeEqual } from "../crypto";
import { OwnerzError } from "../types";
import {
  assertProductActive,
  auditPlatform,
  ensurePlatformAuxTables,
  newId,
  now,
  productFromRow,
  type PlatformEnv,
  type PlatformOptions,
  type PlatformProduct,
} from "./shared";

/**
 * Signed webhooks.
 *
 * The signing secret is never stored. It is derived per product and
 * version from the server master key with HKDF-SHA-512 under a
 * versioned, domain-separated label, shown to the developer once at
 * registration/rotation, and recomputed at delivery time. Only its
 * SHA-512 hash and display prefix are recorded. Rotating increments
 * the version, which changes the derived secret and invalidates the
 * old one immediately.
 *
 * Delivery signature (Stripe-style, documented for receivers):
 *   Ownerz-Signature: t=<unix seconds>,v1=<hex HMAC-SHA-512>
 * where the HMAC key is the webhook secret and the signed payload is
 * `${t}.${rawBody}`. Receivers must reject timestamps older than
 * 5 minutes and compare in constant time. HMAC-SHA-512 is the
 * symmetric layer; it is not a PQC signature and is not claimed as one.
 */

const encoder = new TextEncoder();

export async function deriveWebhookSecret(
  env: PlatformEnv,
  productId: string,
  version: number,
): Promise<string> {
  let master: Uint8Array;
  try {
    master = masterKeyBytes(env);
  } catch {
    throw new OwnerzError(
      "webhooks_not_configured",
      "Webhook signing is not configured on this deployment (server master key missing).",
      503,
    );
  }
  const base = await crypto.subtle.importKey("raw", master as BufferSource, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-512",
      salt: encoder.encode("ownerz-platform-webhook-v1"),
      info: encoder.encode(`product:${productId}:version:${version}`),
    },
    base,
    256,
  );
  return `ow_whsec_${base64Url(new Uint8Array(bits))}`;
}

export async function webhookSecretRecord(secret: string): Promise<{ hash: string; prefix: string }> {
  return { hash: await sha512Hex(secret), prefix: secret.slice(0, 15) };
}

async function hmacSha512Hex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret) as BufferSource,
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(payload) as BufferSource);
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function signWebhookPayload(
  secret: string,
  rawBody: string,
  timestamp: number,
): Promise<string> {
  return `t=${timestamp},v1=${await hmacSha512Hex(secret, `${timestamp}.${rawBody}`)}`;
}

/** Receiver-side verification helper, exported for SDKs and tests. */
export async function verifyWebhookSignature(
  secret: string,
  rawBody: string,
  header: string,
  toleranceSeconds = 300,
  at = now(),
): Promise<boolean> {
  const match = /^t=(\d+),v1=([a-f0-9]{128})$/.exec(header.trim());
  if (!match) return false;
  const timestamp = Number(match[1]);
  if (!Number.isFinite(timestamp) || Math.abs(at - timestamp) > toleranceSeconds) return false;
  const expected = await hmacSha512Hex(secret, `${timestamp}.${rawBody}`);
  return timingSafeEqual(expected, match[2]);
}

function isPrivateIpv4(host: string): boolean | null {
  const parts = host.split(".");
  if (parts.length !== 4 || !parts.every((x) => /^\d{1,3}$/.test(x))) return null;
  const [a, b] = parts.map(Number) as [number, number, number, number];
  if (parts.some((x) => Number(x) > 255)) return true;
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && (b === 0 || b === 88 || b === 168))
    || (a === 198 && (b === 18 || b === 19 || b === 51))
    || (a === 203 && b === 0);
}

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")
      || host.endsWith(".internal") || host.endsWith(".lan") || host.endsWith(".home")
      || !host.includes(".")) return true;
  const v4 = isPrivateIpv4(host);
  if (v4 !== null) return v4;
  if (host.includes(":")) {
    if (host === "::1" || host === "::" || host.startsWith("fe8") || host.startsWith("fe9")
        || host.startsWith("fea") || host.startsWith("feb") || host.startsWith("fc")
        || host.startsWith("fd") || host.startsWith("ff") || host.startsWith("2001:db8")) return true;
    const mapped = host.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIpv4(mapped[1]) !== false;
    return false;
  }
  return false;
}

/**
 * Webhook URLs: https only, no credentials/fragment, and no private,
 * loopback, link-local, reserved or internal hostnames (SSRF guard).
 * DNS rebinding to a private address cannot be fully prevented from a
 * Worker fetch; redirects are never followed at delivery time, which
 * closes the redirect-to-private path.
 */
export function normalizeWebhookUrl(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.length > 2048) {
    throw new OwnerzError("invalid_webhook_url", "webhook_url must be an https URL of at most 2048 characters");
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new OwnerzError("invalid_webhook_url", "webhook_url is not a valid URL");
  }
  if (url.protocol !== "https:") {
    throw new OwnerzError("invalid_webhook_url", "webhook_url must use https");
  }
  if (url.username || url.password || url.hash) {
    throw new OwnerzError("invalid_webhook_url", "webhook_url must not carry credentials or a fragment");
  }
  if (isPrivateHost(url.hostname)) {
    throw new OwnerzError("invalid_webhook_url",
      "webhook_url host must be a public https endpoint; private, loopback and internal hosts are blocked");
  }
  return url.toString();
}

export const PLATFORM_WEBHOOK_MAX_ATTEMPTS = 5;

async function attemptDelivery(
  env: PlatformEnv,
  product: PlatformProduct,
  deliveryId: string,
  options: PlatformOptions,
): Promise<{ delivery_id: string; status: string }> {
  await ensurePlatformAuxTables(env);
  const ts = now();
  const claim = await env.DB.prepare(
    `UPDATE platform_webhook_outbox SET lease_until = ?, updated_at = ?
      WHERE delivery_id = ? AND lease_until <= ? AND attempts < ? AND payload_json != '{}'`,
  ).bind(ts + 60, ts, deliveryId, ts, PLATFORM_WEBHOOK_MAX_ATTEMPTS).run();
  if (!claim.meta.changes) {
    const row = await env.DB.prepare(
      "SELECT status FROM platform_webhook_deliveries WHERE id = ?",
    ).bind(deliveryId).first<Record<string, unknown>>();
    return { delivery_id: deliveryId, status: String(row?.status ?? "failed") };
  }
  const outbox = await env.DB.prepare(
    "SELECT payload_json, event_type, attempts FROM platform_webhook_outbox WHERE delivery_id = ?",
  ).bind(deliveryId).first<Record<string, unknown>>();
  const body = String(outbox?.payload_json ?? "{}");
  const eventType = String(outbox?.event_type ?? "");
  const attempts = Number(outbox?.attempts ?? 0) + 1;
  let statusCode: number | null = null;
  let delivered = false;
  try {
    const url = normalizeWebhookUrl(product.webhookUrl);
    if (!url) throw new OwnerzError("invalid_webhook_url", "Webhook URL is not a public https endpoint");
    const secret = await deriveWebhookSecret(env, product.id, product.webhookSecretVersion);
    const fetchImpl = options.fetchImpl ?? fetch;
    const response = await fetchImpl(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "ownerz-signature": await signWebhookPayload(secret, body, ts),
        "ownerz-event-type": eventType,
        "ownerz-delivery-id": deliveryId,
      },
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
    statusCode = response.status;
    delivered = response.status >= 200 && response.status < 300;
  } catch {
    delivered = false;
  }
  const exhausted = attempts >= PLATFORM_WEBHOOK_MAX_ATTEMPTS;
  const nextAttempt = delivered || exhausted
    ? 0
    : now() + Math.min(3600, 60 * 2 ** (attempts - 1));
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE platform_webhook_deliveries
          SET status = ?, attempts = ?, last_status_code = ?, updated_at = ? WHERE id = ?`,
    ).bind(delivered ? "delivered" : "failed", attempts, statusCode, now(), deliveryId),
    env.DB.prepare(
      `UPDATE platform_webhook_outbox
          SET attempts = ?, next_attempt_at = ?, lease_until = 0,
              payload_json = ?, updated_at = ? WHERE delivery_id = ?`,
    ).bind(attempts, nextAttempt, delivered || exhausted ? "{}" : body, now(), deliveryId),
  ]).catch(() => undefined);
  return { delivery_id: deliveryId, status: delivered ? "delivered" : "failed" };
}

/**
 * Record and attempt one webhook delivery. Failures are recorded and
 * scheduled for bounded retry (retryPlatformWebhooks, cron hook),
 * never thrown into the caller's billing path. A dedupe key makes
 * replayed primitives/charges send at most one delivery.
 */
export async function deliverWebhook(
  env: PlatformEnv,
  product: PlatformProduct,
  eventType: string,
  payload: Record<string, unknown>,
  options: PlatformOptions = {},
  dedupeKey?: string,
): Promise<{ delivery_id: string; status: string } | null> {
  if (!product.webhookUrl) return null;
  assertProductActive(product);
  normalizeWebhookUrl(product.webhookUrl);
  await ensurePlatformAuxTables(env);
  if (dedupeKey) {
    const existing = await env.DB.prepare(
      `SELECT o.delivery_id, d.status FROM platform_webhook_outbox o
         LEFT JOIN platform_webhook_deliveries d ON d.id = o.delivery_id
        WHERE o.dedupe_key = ?`,
    ).bind(dedupeKey).first<Record<string, unknown>>();
    if (existing) {
      return { delivery_id: String(existing.delivery_id), status: String(existing.status ?? "pending") };
    }
  }
  const deliveryId = newId("whd");
  const ts = now();
  const body = JSON.stringify({
    id: deliveryId, type: eventType, created_at: ts,
    product_id: product.id, network: "starknet-sepolia", data: payload,
  });
  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO platform_webhook_deliveries
           (id, product_id, event_type, payload_hash, status, attempts, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'pending', 0, ?, ?)`,
      ).bind(deliveryId, product.id, eventType, await sha512Hex(body), ts, ts),
      env.DB.prepare(
        `INSERT INTO platform_webhook_outbox
           (delivery_id, product_id, event_type, payload_json, dedupe_key, attempts,
            next_attempt_at, lease_until, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, 0, ?, ?)`,
      ).bind(deliveryId, product.id, eventType, body, dedupeKey ?? null, ts, ts, ts),
    ]);
  } catch {
    if (dedupeKey) {
      const existing = await env.DB.prepare(
        "SELECT delivery_id FROM platform_webhook_outbox WHERE dedupe_key = ?",
      ).bind(dedupeKey).first<Record<string, unknown>>();
      if (existing) return { delivery_id: String(existing.delivery_id), status: "pending" };
    }
    throw new OwnerzError("webhook_unavailable", "Webhook delivery could not be recorded", 503);
  }
  const result = await attemptDelivery(env, product, deliveryId, options);
  await auditPlatform(env, "platform.webhook.delivery", product.ownerAccountId, deliveryId,
    { kind: eventType, status: result.status });
  return result;
}

/** Cron hook: retry due webhook deliveries, bounded per run. */
export async function retryPlatformWebhooks(
  env: PlatformEnv,
  options: PlatformOptions = {},
  limit = 50,
): Promise<{ attempted: number; delivered: number; failed: number }> {
  await ensurePlatformAuxTables(env);
  const bounded = Math.min(200, Math.max(1, Math.floor(limit) || 50));
  const rows = await env.DB.prepare(
    `SELECT o.delivery_id, p.*, a.deleted_at AS owner_deleted_at, a.wallet_address AS owner_wallet_address
       FROM platform_webhook_outbox o
       JOIN platform_products p ON p.id = o.product_id
       LEFT JOIN accounts a ON a.id = p.owner_account_id
      WHERE o.next_attempt_at <= ?
        AND o.lease_until <= ? AND o.attempts < ? AND o.payload_json != '{}'
      ORDER BY o.next_attempt_at ASC LIMIT ?`,
  ).bind(now(), now(), PLATFORM_WEBHOOK_MAX_ATTEMPTS, bounded).all<Record<string, unknown>>();
  let delivered = 0;
  let failed = 0;
  for (const row of rows.results) {
    let product: PlatformProduct;
    try {
      product = productFromRow(row);
      assertProductActive(product);
    } catch { continue; }
    const result = await attemptDelivery(env, product, String(row.delivery_id), options);
    if (result.status === "delivered") delivered += 1; else failed += 1;
  }
  return { attempted: delivered + failed, delivered, failed };
}

export async function listWebhookDeliveries(env: PlatformEnv, productId: string, limit = 50) {
  const bounded = Math.min(50, Math.max(1, Math.floor(limit) || 50));
  const rows = await env.DB.prepare(
    `SELECT id, event_type, status, attempts, last_status_code, created_at, updated_at
       FROM platform_webhook_deliveries WHERE product_id = ?
      ORDER BY created_at DESC LIMIT ?`,
  ).bind(productId, bounded).all<Record<string, unknown>>();
  return { deliveries: rows.results };
}
