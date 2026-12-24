import { decryptResult, encryptResult, sha512Hex } from "../crypto";
import { hostedMemoryCredits } from "../hosted-memory";
import { OwnerzError } from "../types";
import { chargePlatform, refundPlatformCharge, splitCredits } from "./billing";
import { accountForSubject, findActiveGrant, subjectForAccount } from "./connect";
import {
  auditPlatform, boundedString, claimPlatformIdempotency, ensurePlatformAuxTables,
  expiryValid, finiteInt, inputHashOf, newId, now, parseIdempotencyKey,
  requirePlatformScope, updatePlatformClaim, type PlatformCredential,
  type PlatformEnv, type PlatformOptions,
} from "./shared";

/**
 * Namespaced platform storage, priced size x time and charged through
 * platform billing. Values use an encrypted envelope; the Worker sees
 * plaintext in memory on write/read, so this is not end-to-end encryption.
 * A product-scoped claim plus an atomic quota reservation are taken
 * before charging. The claim records the intended expiry/object id, so
 * replay never extends or recreates an object and a charged write that
 * crashed can only complete to the originally paid expiry. User-funded
 * shares require billing:charge plus an active Connect grant; a subject
 * id alone never authorizes a charge.
 */
export const PLATFORM_STORAGE_MAX_OBJECT_BYTES = 256 * 1024;
export const PLATFORM_STORAGE_RETENTION_DAYS = [7, 30, 90, 365] as const;
const CLAIM_KIND = "storage_put";

function parseNamespacePart(value: unknown): string {
  const ns = value === undefined || value === null || value === "" ? "default" : String(value);
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(ns)) {
    throw new OwnerzError("invalid_namespace", "namespace must be 1-64 chars of lowercase letters, digits, hyphens, underscores");
  }
  return ns;
}
function parseObjectKey(value: unknown): string {
  const key = boundedString(value, "key", 256, 1);
  if (/[\u0000-\u001f\u007f]/.test(key)) throw new OwnerzError("invalid_input", "key must not contain control characters");
  return key;
}
async function resolveNamespace(env: PlatformEnv, credential: PlatformCredential, input: Record<string, unknown>) {
  const part = parseNamespacePart(input.namespace);
  if (credential.kind === "session") {
    const subject = await subjectForAccount(env, credential.product.id, credential.accountId);
    if (!subject) throw new OwnerzError("invalid_session", "Connect session has no subject record", 401);
    return { namespace: `user:${subject}:${part}`, userAccountId: credential.accountId, subject };
  }
  if (credential.kind === "secret") {
    const subject = typeof input.subject === "string" ? input.subject : null;
    if (subject) {
      const user = await accountForSubject(env, credential.product.id, subject);
      if (!user) throw new OwnerzError("subject_not_found", "Unknown subject for this product", 404);
      return { namespace: `user:${subject}:${part}`, userAccountId: user.accountId, subject };
    }
    return { namespace: `product:${part}`, userAccountId: null, subject: null };
  }
  throw new OwnerzError("insufficient_scope", "Publishable keys have no storage access", 403);
}
function retentionDays(value: unknown): number {
  const days = value === undefined || value === null ? 30 : Number(value);
  if (!(PLATFORM_STORAGE_RETENTION_DAYS as readonly number[]).includes(days)) {
    throw new OwnerzError("invalid_retention", `retention_days must be one of ${PLATFORM_STORAGE_RETENTION_DAYS.join(", ")}`);
  }
  return days;
}
export function quotePlatformStorage(input: Record<string, unknown>) {
  const size = Number(input.size_bytes);
  if (!Number.isInteger(size) || size < 0 || size > PLATFORM_STORAGE_MAX_OBJECT_BYTES) {
    throw new OwnerzError("invalid_input", `size_bytes must be an integer between 0 and ${PLATFORM_STORAGE_MAX_OBJECT_BYTES}`);
  }
  const days = retentionDays(input.retention_days);
  const credits = hostedMemoryCredits(size, days);
  return { size_bytes: size, retention_days: days, credits, usd_reference: credits / 100,
    pricing: "3 credits base + 1 credit per started 10 KiB per started 30 days (size x time)",
    network: "starknet-sepolia" };
}
function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
function decodeValue(input: Record<string, unknown>): Uint8Array {
  if (typeof input.value_base64 === "string") {
    if (input.value_base64.length > Math.ceil(PLATFORM_STORAGE_MAX_OBJECT_BYTES * 4 / 3) + 8
      || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(input.value_base64)) {
      throw new OwnerzError("invalid_input", "value_base64 must be canonical base64");
    }
    const binary = atob(input.value_base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    if (encodeBase64(bytes) !== input.value_base64) throw new OwnerzError("invalid_input", "value_base64 must be canonical base64");
    return bytes;
  }
  if (typeof input.value === "string") return new TextEncoder().encode(input.value);
  throw new OwnerzError("invalid_input", "value (string) or value_base64 is required");
}
function parseContentType(value: unknown): string {
  if (value === undefined || value === null) return "application/octet-stream";
  if (typeof value !== "string" || !value || value.length > 128 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new OwnerzError("invalid_input", "content_type must be 1-128 printable characters");
  }
  return value;
}

interface StorageState {
  namespace: string; key: string; size_bytes: number; content_type: string;
  value_hash: string; object_id: string; intended_expires_at: number;
  base_updated_at: number | null; phase: "reserved" | "charged" | "completed" | "refunded";
  operation_id?: string; credits?: number;
}
function storageState(value: Record<string, unknown>): StorageState | null {
  const size = finiteInt(value.size_bytes);
  const expires = finiteInt(value.intended_expires_at);
  const base = value.base_updated_at === null ? null : finiteInt(value.base_updated_at);
  if (typeof value.namespace !== "string" || typeof value.key !== "string" || size === null
    || size < 0 || size > PLATFORM_STORAGE_MAX_OBJECT_BYTES || typeof value.content_type !== "string"
    || typeof value.value_hash !== "string" || typeof value.object_id !== "string" || expires === null
    || (value.base_updated_at !== null && base === null)
    || !["reserved", "charged", "completed", "refunded"].includes(String(value.phase))) return null;
  return { namespace: value.namespace, key: value.key, size_bytes: size, content_type: value.content_type,
    value_hash: value.value_hash, object_id: value.object_id, intended_expires_at: expires,
    base_updated_at: base, phase: value.phase as StorageState["phase"],
    operation_id: typeof value.operation_id === "string" ? value.operation_id : undefined,
    credits: finiteInt(value.credits) ?? undefined };
}

const reservationReady = new WeakMap<object, Promise<void>>();
function ensureReservationTable(env: PlatformEnv): Promise<void> {
  const key = env.DB as unknown as object;
  let pending = reservationReady.get(key);
  if (!pending) {
    pending = (async () => {
      await ensurePlatformAuxTables(env);
      await env.DB.prepare(`CREATE TABLE IF NOT EXISTS platform_storage_reservations (
        product_id TEXT NOT NULL, claim_key TEXT NOT NULL, namespace TEXT NOT NULL,
        object_key TEXT NOT NULL, size_bytes INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'active',
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        PRIMARY KEY (product_id, claim_key))`).run();
    })().catch((error) => { reservationReady.delete(key); throw error; });
    reservationReady.set(key, pending);
  }
  return pending;
}
function projectionSql(): string {
  return `(
    COALESCE((SELECT SUM(size_bytes) FROM platform_storage_objects WHERE product_id = ? AND expires_at > ?), 0)
    - COALESCE((SELECT size_bytes FROM platform_storage_objects
                 WHERE product_id = ? AND namespace = ? AND object_key = ? AND expires_at > ?), 0)
    + COALESCE((SELECT SUM(size_bytes) FROM platform_storage_reservations
                 WHERE product_id = ? AND status = 'active' AND claim_key <> ?
                   AND NOT (namespace = ? AND object_key = ?)), 0)
    + MAX(COALESCE((SELECT MAX(size_bytes) FROM platform_storage_reservations
                     WHERE product_id = ? AND status = 'active' AND claim_key <> ?
                       AND namespace = ? AND object_key = ?), 0), ?))`;
}
function projectionBinds(productId: string, claimKey: string, namespace: string, key: string, size: number): unknown[] {
  const ts = now();
  return [productId, ts, productId, namespace, key, ts, productId, claimKey, namespace, key,
    productId, claimKey, namespace, key, size];
}
async function reserveQuota(env: PlatformEnv, credential: PlatformCredential, claimKey: string, state: StorageState): Promise<boolean> {
  await ensureReservationTable(env);
  const product = credential.product;
  const corrupt = await env.DB.prepare(
    `SELECT id FROM platform_storage_objects WHERE product_id = ? AND expires_at > ?
       AND (typeof(size_bytes) <> 'integer' OR size_bytes < 0 OR size_bytes > ?
         OR typeof(expires_at) <> 'integer' OR typeof(updated_at) <> 'integer') LIMIT 1`,
  ).bind(product.id, now(), PLATFORM_STORAGE_MAX_OBJECT_BYTES).first<Record<string, unknown>>();
  if (corrupt) throw new OwnerzError("storage_corrupt", "Stored object metadata is corrupt", 500);
  const existing = await env.DB.prepare(
    "SELECT status, namespace, object_key, size_bytes FROM platform_storage_reservations WHERE product_id = ? AND claim_key = ?",
  ).bind(product.id, claimKey).first<Record<string, unknown>>();
  if (existing && String(existing.status) !== "released") return true;
  const ts = now();
  const binds = projectionBinds(product.id, claimKey, state.namespace, state.key, state.size_bytes);
  if (existing) {
    const updated = await env.DB.prepare(
      `UPDATE platform_storage_reservations SET namespace = ?, object_key = ?, size_bytes = ?,
         status = 'active', updated_at = ?
       WHERE product_id = ? AND claim_key = ? AND status = 'released'
         AND ${projectionSql()} <= ?`,
    ).bind(state.namespace, state.key, state.size_bytes, ts, product.id, claimKey, ...binds, product.storageQuotaBytes).run();
    return Boolean(updated.meta.changes);
  }
  const inserted = await env.DB.prepare(
    `INSERT INTO platform_storage_reservations
       (product_id, claim_key, namespace, object_key, size_bytes, status, created_at, updated_at)
     SELECT ?, ?, ?, ?, ?, 'active', ?, ? WHERE ${projectionSql()} <= ?`,
  ).bind(product.id, claimKey, state.namespace, state.key, state.size_bytes, ts, ts, ...binds, product.storageQuotaBytes)
    .run().catch(() => null);
  if (inserted?.meta.changes) return true;
  const raced = await env.DB.prepare(
    "SELECT status FROM platform_storage_reservations WHERE product_id = ? AND claim_key = ?",
  ).bind(product.id, claimKey).first<Record<string, unknown>>();
  return Boolean(raced && String(raced.status) !== "released");
}
async function setReservationStatus(env: PlatformEnv, productId: string, claimKey: string, status: string): Promise<void> {
  await ensureReservationTable(env).catch(() => undefined);
  await env.DB.prepare(
    "UPDATE platform_storage_reservations SET status = ?, updated_at = ? WHERE product_id = ? AND claim_key = ?",
  ).bind(status, now(), productId, claimKey).run().catch(() => undefined);
}

export async function putPlatformObject(env: PlatformEnv, credential: PlatformCredential,
  input: Record<string, unknown>, options: PlatformOptions = {}) {
  requirePlatformScope(credential, "storage:write");
  const { namespace, userAccountId } = await resolveNamespace(env, credential, input);
  const key = parseObjectKey(input.key);
  const bytes = decodeValue(input);
  if (bytes.length > PLATFORM_STORAGE_MAX_OBJECT_BYTES) {
    throw new OwnerzError("input_too_large", `Object exceeds ${PLATFORM_STORAGE_MAX_OBJECT_BYTES} bytes`, 413);
  }
  const days = retentionDays(input.retention_days);
  const credits = hostedMemoryCredits(bytes.length, days);
  const contentType = parseContentType(input.content_type);
  const idempotencyKey = parseIdempotencyKey(input.idempotency_key)!;
  const valueHash = await sha512Hex(bytes);
  const base = await env.DB.prepare(
    "SELECT id, size_bytes, expires_at, updated_at FROM platform_storage_objects WHERE product_id = ? AND namespace = ? AND object_key = ?",
  ).bind(credential.product.id, namespace, key).first<Record<string, unknown>>();
  let baseUpdatedAt: number | null = null;
  if (base) {
    const size = finiteInt(base.size_bytes);
    const updated = finiteInt(base.updated_at);
    const expires = finiteInt(base.expires_at);
    if (size === null || size < 0 || updated === null || expires === null) {
      throw new OwnerzError("storage_corrupt", "Stored object metadata is corrupt", 500);
    }
    if (expires > now()) baseUpdatedAt = updated;
  }
  const actorAccountId = credential.kind === "session" ? credential.accountId : userAccountId;
  const inputIdentity = { namespace, key, size: bytes.length, days, valueHash, contentType,
    actorAccountId, billingMode: credential.product.billingMode,
    developerShareBps: credential.product.developerShareBps };
  const inputHash = await inputHashOf(inputIdentity);
  const initialState: StorageState = { namespace, key, size_bytes: bytes.length, content_type: contentType,
    value_hash: valueHash, object_id: newId("pobj"), intended_expires_at: now() + days * 86400,
    base_updated_at: baseUpdatedAt, phase: "reserved", credits };
  const claim = await claimPlatformIdempotency(env, credential.product.id, CLAIM_KIND, idempotencyKey, inputHash, { ...initialState });
  let state = storageState(claim.state);
  if (!state) throw new OwnerzError("storage_corrupt", "Storage claim state is corrupt", 500);

  if (claim.replayed) {
    if (state.phase === "refunded") {
      throw new OwnerzError("operation_refunded",
        "This storage charge was refunded and cannot be reused; use a new idempotency key. No object was written.", 409);
    }
    const row = await env.DB.prepare(
      "SELECT id, expires_at FROM platform_storage_objects WHERE product_id = ? AND namespace = ? AND object_key = ?",
    ).bind(credential.product.id, namespace, key).first<Record<string, unknown>>();
    if (!row || String(row.id) !== state.object_id || !expiryValid(row.expires_at, false)
      || Number(row.expires_at) !== state.intended_expires_at) {
      throw new OwnerzError("idempotency_replay_expired",
        "This idempotency key already paid for a storage object that has expired, been deleted or been replaced. It will not be recreated or extended for free; use a new idempotency key.", 409);
    }
    return { namespace, key, size_bytes: state.size_bytes, content_type: state.content_type,
      retention_days: days, expires_at: state.intended_expires_at, credits_charged: 0, replayed: true,
      billing: { operation_id: state.operation_id ?? null, status: "settled", replayed: true } };
  }

  if (state.phase === "reserved") {
    state = { ...state, intended_expires_at: now() + days * 86400, base_updated_at: baseUpdatedAt, credits };
    await updatePlatformClaim(env, credential.product.id, CLAIM_KIND, idempotencyKey, { state: { ...state } });
  }
  const failClaim = async () => {
    await setReservationStatus(env, credential.product.id, idempotencyKey, "released");
    await updatePlatformClaim(env, credential.product.id, CLAIM_KIND, idempotencyKey, { status: "failed" }).catch(() => undefined);
  };
  if (!(await reserveQuota(env, credential, idempotencyKey, state))) {
    await failClaim();
    throw new OwnerzError("storage_quota_exceeded",
      `Product storage quota of ${credential.product.storageQuotaBytes} bytes would be exceeded. No credits were charged.`, 413);
  }

  const { userCredits } = splitCredits(credential.product, credits);
  let authorizationSessionId: string | null = null;
  if (userCredits > 0 && credential.kind === "secret") {
    if (!userAccountId) {
      await failClaim();
      throw new OwnerzError("user_required",
        `Billing mode ${credential.product.billingMode} charges the connected user; a Connect session or subject with an active grant is required. No credits were charged.`, 400);
    }
    authorizationSessionId = await findActiveGrant(env, credential.product.id, userAccountId, "storage:write", userCredits);
  }
  const envelope = await encryptResult(env, { value_base64: encodeBase64(bytes) });
  const billingKey = `storage:${(await inputHashOf({ product: credential.product.id, idempotencyKey })).slice(0, 48)}`;
  let charge;
  try {
    charge = await chargePlatform(env, { product: credential.product, credential,
      userAccountId: actorAccountId, authorizationSessionId, requiredOperationScope: "storage:write",
      credits, idempotencyKey: billingKey, kind: "storage_put",
      referenceId: (await inputHashOf({ namespace, key })).slice(0, 64), inputIdentity }, options);
  } catch (error) {
    await failClaim();
    throw error;
  }
  if (charge.status === "refunded") {
    await setReservationStatus(env, credential.product.id, idempotencyKey, "released");
    await updatePlatformClaim(env, credential.product.id, CLAIM_KIND, idempotencyKey,
      { status: "completed", state: { ...state, phase: "refunded", operation_id: charge.operation_id } }).catch(() => undefined);
    throw new OwnerzError("operation_refunded",
      "This storage charge was refunded and cannot be reused; use a new idempotency key. No object was written.", 409);
  }
  const chargedState: StorageState = { ...state, phase: "charged", operation_id: charge.operation_id, credits };
  await updatePlatformClaim(env, credential.product.id, CLAIM_KIND, idempotencyKey, { state: { ...chargedState } });
  const ts = now();
  let written;
  try {
    written = await env.DB.prepare(
      `INSERT INTO platform_storage_objects
         (id, product_id, namespace, object_key, user_account_id, size_bytes, content_type,
          ciphertext, iv, credits_paid, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(product_id, namespace, object_key) DO UPDATE SET
         id = excluded.id, user_account_id = excluded.user_account_id, size_bytes = excluded.size_bytes,
         content_type = excluded.content_type, ciphertext = excluded.ciphertext, iv = excluded.iv,
         credits_paid = excluded.credits_paid, expires_at = excluded.expires_at, updated_at = excluded.updated_at
       WHERE platform_storage_objects.id = excluded.id
          OR platform_storage_objects.expires_at <= ?
          OR platform_storage_objects.updated_at = ?`,
    ).bind(state.object_id, credential.product.id, namespace, key, userAccountId, bytes.length, contentType,
      envelope.ciphertext, envelope.iv, credits, state.intended_expires_at, ts, ts, ts, state.base_updated_at).run();
  } catch (error) {
    await env.DB.prepare(
      "UPDATE platform_idempotency_claims SET lease_until = 0, updated_at = ? WHERE product_id = ? AND kind = ? AND idempotency_key = ?",
    ).bind(now(), credential.product.id, CLAIM_KIND, idempotencyKey).run().catch(() => undefined);
    throw error;
  }
  if (!written.meta.changes) {
    await refundPlatformCharge(env, credential.product, charge.operation_id, options).catch(() => undefined);
    await setReservationStatus(env, credential.product.id, idempotencyKey, "released");
    await updatePlatformClaim(env, credential.product.id, CLAIM_KIND, idempotencyKey,
      { status: "completed", state: { ...chargedState, phase: "refunded" } }).catch(() => undefined);
    throw new OwnerzError("object_superseded",
      "The storage object was replaced by a newer write; this charge was refunded and the newer object was left untouched.", 409);
  }
  await setReservationStatus(env, credential.product.id, idempotencyKey, "completed");
  await updatePlatformClaim(env, credential.product.id, CLAIM_KIND, idempotencyKey,
    { status: "completed", externalId: state.object_id, state: { ...chargedState, phase: "completed" } });
  await auditPlatform(env, "platform.storage.put",
    credential.kind === "session" ? credential.accountId : credential.product.ownerAccountId,
    (await inputHashOf({ namespace, key })).slice(0, 64),
    { kind: "storage_put", credits, count: bytes.length, status: charge.replayed ? "replayed" : "settled" });
  return { namespace, key, size_bytes: bytes.length, content_type: contentType, retention_days: days,
    expires_at: state.intended_expires_at, credits_charged: charge.replayed ? 0 : credits,
    replayed: charge.replayed, billing: charge };
}

function validatedRow(row: Record<string, unknown>) {
  const size = finiteInt(row.size_bytes);
  const expires = finiteInt(row.expires_at);
  const updated = finiteInt(row.updated_at);
  if (size === null || size < 0 || size > PLATFORM_STORAGE_MAX_OBJECT_BYTES || expires === null
    || expires <= now() || updated === null || typeof row.content_type !== "string") {
    throw new OwnerzError("storage_corrupt", "Stored object metadata is corrupt or expired", 500);
  }
  return { size, expires, updated };
}
export async function getPlatformObject(env: PlatformEnv, credential: PlatformCredential, input: Record<string, unknown>) {
  requirePlatformScope(credential, "storage:read");
  const { namespace } = await resolveNamespace(env, credential, input);
  const key = parseObjectKey(input.key);
  const row = await env.DB.prepare(
    "SELECT * FROM platform_storage_objects WHERE product_id = ? AND namespace = ? AND object_key = ?",
  ).bind(credential.product.id, namespace, key).first<Record<string, unknown>>();
  if (!row) throw new OwnerzError("object_not_found", "Storage object not found or expired", 404);
  const expires = finiteInt(row.expires_at);
  if (expires !== null && expires <= now()) throw new OwnerzError("object_not_found", "Storage object not found or expired", 404);
  const meta = validatedRow(row);
  const payload = await decryptResult(env, String(row.ciphertext), String(row.iv)) as { value_base64?: string };
  if (typeof payload?.value_base64 !== "string") throw new OwnerzError("storage_corrupt", "Stored object is corrupt", 500);
  return { namespace, key, size_bytes: meta.size, content_type: String(row.content_type),
    value_base64: payload.value_base64, expires_at: meta.expires, updated_at: meta.updated };
}
export async function deletePlatformObject(env: PlatformEnv, credential: PlatformCredential, input: Record<string, unknown>) {
  requirePlatformScope(credential, "storage:write");
  const { namespace } = await resolveNamespace(env, credential, input);
  const key = parseObjectKey(input.key);
  const result = await env.DB.prepare(
    "DELETE FROM platform_storage_objects WHERE product_id = ? AND namespace = ? AND object_key = ?",
  ).bind(credential.product.id, namespace, key).run();
  if (result.meta.changes) {
    await auditPlatform(env, "platform.storage.deleted",
      credential.kind === "session" ? credential.accountId : credential.product.ownerAccountId,
      (await inputHashOf({ namespace, key })).slice(0, 64), { kind: "storage_delete", status: "deleted" });
  }
  return { namespace, key, deleted: Boolean(result.meta.changes),
    note: "Deletion frees quota immediately; storage time already paid is not refunded." };
}
export async function listPlatformObjects(env: PlatformEnv, credential: PlatformCredential, input: Record<string, unknown>) {
  requirePlatformScope(credential, "storage:read");
  const { namespace } = await resolveNamespace(env, credential, input);
  const limitRaw = Number(input.limit ?? 50);
  const limit = Number.isInteger(limitRaw) ? Math.min(50, Math.max(1, limitRaw)) : 50;
  const after = typeof input.after === "string" ? input.after.slice(0, 256) : "";
  const rows = await env.DB.prepare(
    `SELECT object_key, size_bytes, content_type, expires_at, updated_at FROM platform_storage_objects
      WHERE product_id = ? AND namespace = ? AND expires_at > ? AND object_key > ?
      ORDER BY object_key ASC LIMIT ?`,
  ).bind(credential.product.id, namespace, now(), after, limit + 1).all<Record<string, unknown>>();
  const page = rows.results.slice(0, limit);
  return { namespace, objects: page.map((row) => { const meta = validatedRow(row); return {
      key: String(row.object_key), size_bytes: meta.size, content_type: String(row.content_type),
      expires_at: meta.expires, updated_at: meta.updated }; }),
    next_after: rows.results.length > limit ? String(page[page.length - 1].object_key) : null };
}

/** Cron hook. Completed claims are kept 400 days so replay cannot recreate
 * an object for free inside the maximum 365-day retention window. */
export async function cleanupPlatformStorageDetailed(env: PlatformEnv): Promise<{
  objects: number; claims_released: number; claims_pruned: number; reservations_pruned: number;
}> {
  await ensureReservationTable(env);
  const ts = now();
  const objects = await env.DB.prepare("DELETE FROM platform_storage_objects WHERE expires_at <= ?").bind(ts).run();
  const released = await env.DB.prepare(
    `UPDATE platform_idempotency_claims SET status = 'failed', lease_until = 0, updated_at = ?
      WHERE kind = ? AND status = 'pending' AND lease_until <= ?
        AND COALESCE(json_extract(state_json, '$.phase'), 'reserved') <> 'charged' AND updated_at < ?`,
  ).bind(ts, CLAIM_KIND, ts, ts - 7 * 86400).run();
  await env.DB.prepare(
    `UPDATE platform_storage_reservations SET status = 'released', updated_at = ?
      WHERE status = 'active' AND updated_at < ?
        AND NOT EXISTS (SELECT 1 FROM platform_idempotency_claims c
                         WHERE c.product_id = platform_storage_reservations.product_id
                           AND c.kind = ? AND c.idempotency_key = platform_storage_reservations.claim_key
                           AND c.status = 'pending'
                           AND json_extract(c.state_json, '$.phase') = 'charged')`,
  ).bind(ts, ts - 7 * 86400, CLAIM_KIND).run();
  const pruned = await env.DB.prepare(
    `DELETE FROM platform_idempotency_claims WHERE kind = ?
       AND ((status = 'failed' AND updated_at < ?) OR (status = 'completed' AND updated_at < ?))`,
  ).bind(CLAIM_KIND, ts - 30 * 86400, ts - 400 * 86400).run();
  const reservations = await env.DB.prepare(
    "DELETE FROM platform_storage_reservations WHERE status <> 'active' AND updated_at < ?",
  ).bind(ts - 30 * 86400).run();
  return { objects: Number(objects.meta.changes ?? 0), claims_released: Number(released.meta.changes ?? 0),
    claims_pruned: Number(pruned.meta.changes ?? 0), reservations_pruned: Number(reservations.meta.changes ?? 0) };
}
export async function cleanupPlatformStorage(env: PlatformEnv): Promise<number> {
  return (await cleanupPlatformStorageDetailed(env)).objects;
}
