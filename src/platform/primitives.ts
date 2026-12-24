import { createPaidFileUnlock, quotePaidFileUnlock } from "../paid-file-unlock";
import { createPaymentLink, getPublicPaymentLink } from "../payment-links";
import { channelCredits, createPrivateChannel } from "../private-channels";
import { OwnerzError } from "../types";
import {
  debitPlatformFeeUserShare, failPlatformFee, rebatePlatformFeeUserShare,
  reservePlatformFee, settlePlatformFee, splitCredits, type ChargeInput,
} from "./billing";
import { accountForSubject, findActiveGrant, getOrCreateConnectUser, subjectForAccount } from "./connect";
import {
  auditPlatform, boundedString, claimPlatformIdempotency, finiteInt, inputHashOf,
  newId, now, parseIdempotencyKey, requirePlatformScope, syntheticAuth,
  updatePlatformClaim, type PlatformCredential, type PlatformEnv,
  type PlatformOptions, type PlatformScope,
} from "./shared";
import { deliverWebhook } from "./webhooks";

/**
 * Platform primitives: private channels, payment requests, paid file
 * unlocks and entitlements.
 *
 * Every channel/unlock creation fee is reserved through platform billing
 * first (per-charge, daily, secret-key and Connect-session caps), then
 * the upstream service debits its creator exactly as it does outside
 * Platform. Developer mode: developer creates/pays. User mode: connected
 * user creates/pays. Hybrid: developer creates and upstream debits the
 * developer the full fee; the user share is debited through billing
 * before creation and rebated to the developer exactly once after, so
 * the net split matches developer_share_bps. User-funded shares require
 * billing:charge plus an active Connect session/grant; a subject id is
 * identification, never continuing authorization.
 *
 * Idempotency is product-scoped: a claim with an input hash is inserted
 * before any fee or upstream creation, upstream keys are namespaced by
 * product/kind/client key, and webhooks are deduped per claim so a
 * replay never re-sends. Payment requests carry no creation fee; their
 * claim is still inserted before create with an input hash.
 */

interface Actor {
  userAccountId: string | null;
  userBackingApiKeyId: string | null;
  subject: string | null;
}

async function resolveActor(env: PlatformEnv, credential: PlatformCredential,
  input: Record<string, unknown>): Promise<Actor> {
  if (credential.kind === "publishable") {
    throw new OwnerzError("insufficient_scope", "Publishable keys cannot create primitives", 403);
  }
  if (credential.kind === "session") {
    const { subject, backingApiKeyId } = await getOrCreateConnectUser(env, credential.product.id, credential.accountId);
    return { userAccountId: credential.accountId, userBackingApiKeyId: backingApiKeyId, subject };
  }
  const subject = typeof input.subject === "string" ? input.subject : null;
  if (!subject) return { userAccountId: null, userBackingApiKeyId: null, subject: null };
  const user = await accountForSubject(env, credential.product.id, subject);
  if (!user) throw new OwnerzError("subject_not_found", "Unknown subject for this product", 404);
  const resolved = await getOrCreateConnectUser(env, credential.product.id, user.accountId);
  return { userAccountId: user.accountId, userBackingApiKeyId: resolved.backingApiKeyId, subject };
}

async function recordPrimitive(env: PlatformEnv, credential: PlatformCredential,
  kind: "channel" | "payment_request" | "unlock", externalId: string | null,
  creatorAccountId: string, actor: Actor, billingOperationId: string | null,
  feeCredits: number, rebateCredits: number, idempotencyKey: string): Promise<void> {
  const ts = now();
  await env.DB.prepare(
    `INSERT INTO platform_primitives
       (id, product_id, kind, external_id, creator_account_id, user_account_id,
        billing_operation_id, fee_credits, rebate_credits, rebate_done, idempotency_key,
        status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'created', ?, ?)
     ON CONFLICT(product_id, kind, idempotency_key) DO UPDATE SET
       external_id = excluded.external_id,
       billing_operation_id = excluded.billing_operation_id,
       fee_credits = excluded.fee_credits,
       rebate_credits = excluded.rebate_credits,
       rebate_done = MAX(platform_primitives.rebate_done, excluded.rebate_done),
       status = 'created', updated_at = excluded.updated_at`,
  ).bind(newId("pprim"), credential.product.id, kind, externalId, creatorAccountId,
    actor.userAccountId, billingOperationId, feeCredits, rebateCredits,
    rebateCredits > 0 ? 0 : 1, idempotencyKey, ts, ts).run();
}

async function derivedKey(prefix: string, productId: string, kind: string, clientKey: string): Promise<string> {
  return `${prefix}:${(await inputHashOf({ productId, kind, clientKey })).slice(0, 48)}`;
}

interface FeePrimitiveSpec<T extends Record<string, unknown>> {
  kind: "channel" | "unlock";
  scope: PlatformScope;
  feeCredits: number;
  idempotencyKey: string;
  inputIdentity: unknown;
  create: (auth: Awaited<ReturnType<typeof syntheticAuth>>, upstreamKey: string) => Promise<T>;
  externalIdOf: (result: T) => string | null;
  replayResult: (externalId: string) => Promise<Record<string, unknown>>;
  webhookEvent: string;
  webhookPayload: (externalId: string | null, actor: Actor) => Record<string, unknown>;
}

async function runFeePrimitive<T extends Record<string, unknown>>(
  env: PlatformEnv, credential: PlatformCredential, actor: Actor,
  spec: FeePrimitiveSpec<T>, options: PlatformOptions,
): Promise<Record<string, unknown>> {
  const product = credential.product;
  const { developerCredits, userCredits } = splitCredits(product, spec.feeCredits);
  if (userCredits > 0 && !actor.userAccountId) {
    throw new OwnerzError("user_required",
      `Billing mode ${product.billingMode} charges the connected user; a Connect session or subject with an active grant is required. No credits were charged.`, 400);
  }
  if (product.billingMode === "user" && !actor.userBackingApiKeyId) {
    throw new OwnerzError("user_required",
      "Billing mode user requires a Connect session or a subject. No credits were charged.", 400);
  }
  if (product.billingMode !== "user" && !product.backingApiKeyId) {
    throw new OwnerzError("product_misconfigured", "Product backing credential is missing", 500);
  }
  const inputHash = await inputHashOf({
    kind: spec.kind, feeCredits: spec.feeCredits, billingMode: product.billingMode,
    developerShareBps: product.developerShareBps, actorAccountId: actor.userAccountId,
    identity: spec.inputIdentity,
  });
  const claim = await claimPlatformIdempotency(env, product.id, spec.kind, spec.idempotencyKey, inputHash,
    { fee_credits: spec.feeCredits });
  const billingView = (operationId: string | null, replayed: boolean) => ({
    billing_mode: product.billingMode, fee_credits: spec.feeCredits,
    developer_credits: developerCredits, user_credits: userCredits,
    payer: product.billingMode === "user" ? "user" : product.billingMode === "developer" ? "developer" : "hybrid",
    operation_id: operationId, replayed,
  });
  if (claim.replayed) {
    if (!claim.externalId) throw new OwnerzError("primitive_corrupt", "Completed primitive claim has no external id", 500);
    const result = await spec.replayResult(claim.externalId);
    const operationId = typeof claim.state.operation_id === "string" ? claim.state.operation_id : null;
    return { ...result, already_created: true, credits_charged: 0,
      platform_billing: billingView(operationId, true) };
  }

  let authorizationSessionId: string | null = null;
  if (userCredits > 0 && credential.kind === "secret") {
    authorizationSessionId = await findActiveGrant(env, product.id, actor.userAccountId!, spec.scope, userCredits);
  }
  const chargeInput: ChargeInput = {
    product, credential, userAccountId: actor.userAccountId, authorizationSessionId,
    requiredOperationScope: spec.scope, credits: spec.feeCredits,
    idempotencyKey: await derivedKey("fee", product.id, spec.kind, spec.idempotencyKey),
    kind: `${spec.kind}_creation_fee`,
    referenceId: (await inputHashOf({ kind: spec.kind, key: spec.idempotencyKey })).slice(0, 64),
    inputIdentity: spec.inputIdentity,
  };
  let reservation;
  try {
    reservation = await reservePlatformFee(env, chargeInput);
  } catch (error) {
    await updatePlatformClaim(env, product.id, spec.kind, spec.idempotencyKey, { status: "failed" }).catch(() => undefined);
    throw error;
  }
  const creatorAccountId = product.billingMode === "user" ? actor.userAccountId! : product.ownerAccountId;
  const backingApiKeyId = product.billingMode === "user" ? actor.userBackingApiKeyId! : product.backingApiKeyId!;
  try {
    await debitPlatformFeeUserShare(env, chargeInput, reservation);
    const auth = await syntheticAuth(env, creatorAccountId, backingApiKeyId);
    const upstreamKey = await derivedKey("platform", product.id, spec.kind, spec.idempotencyKey);
    const result = await spec.create(auth, upstreamKey);
    const externalId = spec.externalIdOf(result);
    if (!externalId) throw new OwnerzError("primitive_failed", "Upstream creation returned no id", 502);
    await recordPrimitive(env, credential, spec.kind, externalId, creatorAccountId, actor,
      reservation.operation_id, spec.feeCredits, product.billingMode === "hybrid" ? userCredits : 0,
      spec.idempotencyKey);
    if (product.billingMode === "hybrid" && userCredits > 0) {
      await rebatePlatformFeeUserShare(env, chargeInput, reservation);
      await env.DB.prepare(
        "UPDATE platform_primitives SET rebate_done = 1, updated_at = ? WHERE product_id = ? AND kind = ? AND idempotency_key = ?",
      ).bind(now(), product.id, spec.kind, spec.idempotencyKey).run().catch(() => undefined);
    }
    await settlePlatformFee(env, chargeInput, reservation, options);
    await updatePlatformClaim(env, product.id, spec.kind, spec.idempotencyKey, {
      status: "completed", externalId, state: { operation_id: reservation.operation_id },
    });
    await auditPlatform(env, `platform.${spec.kind}.created`,
      credential.kind === "session" ? credential.accountId : product.ownerAccountId,
      externalId, { kind: spec.kind, credits: spec.feeCredits, status: reservation.replayed ? "replayed" : "created" });
    await deliverWebhook(env, product, spec.webhookEvent, spec.webhookPayload(externalId, actor), options,
      `primitive:${spec.kind}:${product.id}:${spec.idempotencyKey}`).catch(() => undefined);
    return { ...result, platform_billing: billingView(reservation.operation_id, reservation.replayed) };
  } catch (error) {
    const code = error instanceof OwnerzError ? error.code : "primitive_failed";
    // If the rebate already landed, failPlatformFee is a no-op and the
    // retry settles; otherwise the hybrid user share is refunded and
    // caps released so the same key can retry net exactly once.
    await failPlatformFee(env, chargeInput, reservation, code).catch(() => undefined);
    await updatePlatformClaim(env, product.id, spec.kind, spec.idempotencyKey, { status: "failed" }).catch(() => undefined);
    throw error;
  }
}

export async function createPlatformChannel(env: PlatformEnv, credential: PlatformCredential,
  input: Record<string, unknown>, origin: string, options: PlatformOptions = {}) {
  requirePlatformScope(credential, "channels:create");
  if (input.recovery_envelope !== undefined && input.recovery_envelope !== null) {
    throw new OwnerzError("unsupported_input",
      "recovery_envelope is not supported through Platform v1 (the fee must quote exactly before billing); create the channel, then seal recovery from the channel page.", 400);
  }
  const ttl = Number(input.expires_in_seconds ?? 86400);
  const feeCredits = channelCredits(ttl);
  const idempotencyKey = parseIdempotencyKey(input.idempotency_key)!;
  const actor = await resolveActor(env, credential, input);
  const { subject: _subject, idempotency_key: _key, ...identity } = input;
  return runFeePrimitive(env, credential, actor, {
    kind: "channel", scope: "channels:create", feeCredits, idempotencyKey,
    inputIdentity: identity,
    create: (auth, upstreamKey) => createPrivateChannel(env, auth, { ...input, idempotency_key: upstreamKey }, origin),
    externalIdOf: (r) => (typeof r.channel_id === "string" ? r.channel_id : null),
    replayResult: async (externalId) => ({
      channel_id: externalId, channel_url: `${origin}/channel/${externalId}`,
      note: "Replay: no new charge. Reuse the original link with its #k= secret.",
    }),
    webhookEvent: "channel.created",
    webhookPayload: (externalId, a) => ({ channel_id: externalId, subject: a.subject }),
  }, options);
}

export async function createPlatformPaymentRequest(env: PlatformEnv, credential: PlatformCredential,
  input: Record<string, unknown>, origin: string, options: PlatformOptions = {}) {
  requirePlatformScope(credential, "payments:create");
  const product = credential.product;
  const idempotencyKey = parseIdempotencyKey(input.idempotency_key)!;
  const actor = await resolveActor(env, credential, input);
  if (product.billingMode === "user" && (!actor.userAccountId || !actor.userBackingApiKeyId)) {
    throw new OwnerzError("user_required",
      "Billing mode user pays out to the connected user; a Connect session or subject is required.", 400);
  }
  if (product.billingMode !== "user" && !product.backingApiKeyId) {
    throw new OwnerzError("product_misconfigured", "Product backing credential is missing", 500);
  }
  // A secret key naming a user beneficiary must hold a live grant for
  // that user; a bare subject never redirects payout by itself.
  if (product.billingMode === "user" && credential.kind === "secret") {
    const grant = await findActiveGrant(env, product.id, actor.userAccountId!, "payments:create", 0);
    if (!grant) {
      throw new OwnerzError("user_authorization_required",
        "Creating a payment request that pays out to this user requires an active Connect session/grant with payments:create and billing:charge.", 403);
    }
  }
  const identity = {
    amount_usd: input.amount_usd ?? null, amount_token: input.amount_token ?? null,
    currency: input.currency ?? null, accepted_assets: input.accepted_assets ?? null,
    mode: input.mode ?? null, note: input.note ?? null,
    expires_in_seconds: input.expires_in_seconds ?? null,
    actorAccountId: actor.userAccountId, billingMode: product.billingMode,
  };
  const inputHash = await inputHashOf(identity);
  const claim = await claimPlatformIdempotency(env, product.id, "payment_request", idempotencyKey, inputHash, {});
  const billingView = (replayed: boolean) => ({
    billing_mode: product.billingMode, fee_credits: 0,
    beneficiary: product.billingMode === "user" ? "user" : "developer", replayed,
    note: "Payment requests carry no creation fee; the payer pays the creator wallet via escrow and no Ownerz credits are issued for the sale.",
  });
  if (claim.replayed) {
    if (!claim.externalId) throw new OwnerzError("primitive_corrupt", "Completed payment claim has no external id", 500);
    const link = await getPublicPaymentLink(env, claim.externalId, origin);
    return { ...link, already_created: true, platform_billing: billingView(true) };
  }
  const creatorAccountId = product.billingMode === "user" ? actor.userAccountId! : product.ownerAccountId;
  const backingApiKeyId = product.billingMode === "user" ? actor.userBackingApiKeyId! : product.backingApiKeyId!;
  try {
    const auth = await syntheticAuth(env, creatorAccountId, backingApiKeyId);
    const link = await createPaymentLink(env, auth, {
      amount_usd: input.amount_usd, amount_token: input.amount_token,
      currency: input.currency, accepted_assets: input.accepted_assets,
      mode: input.mode, note: input.note, expires_in_seconds: input.expires_in_seconds,
    }, origin);
    const externalId = typeof link.payment_link_id === "string" ? link.payment_link_id : null;
    if (!externalId) throw new OwnerzError("primitive_failed", "Payment link creation returned no id", 502);
    await recordPrimitive(env, credential, "payment_request", externalId, creatorAccountId, actor, null, 0, 0, idempotencyKey);
    await updatePlatformClaim(env, product.id, "payment_request", idempotencyKey,
      { status: "completed", externalId });
    await auditPlatform(env, "platform.payment_request.created",
      credential.kind === "session" ? credential.accountId : product.ownerAccountId,
      externalId, { kind: "payment_request", status: "created" });
    await deliverWebhook(env, product, "payment_request.created",
      { payment_link_id: externalId, subject: actor.subject }, options,
      `primitive:payment_request:${product.id}:${idempotencyKey}`).catch(() => undefined);
    return { ...link, platform_billing: billingView(false) };
  } catch (error) {
    await updatePlatformClaim(env, product.id, "payment_request", idempotencyKey, { status: "failed" }).catch(() => undefined);
    throw error;
  }
}

export async function createPlatformUnlock(env: PlatformEnv, credential: PlatformCredential,
  input: Record<string, unknown>, origin: string, options: PlatformOptions = {}) {
  requirePlatformScope(credential, "unlocks:create");
  // Normalize visibility exactly as upstream create does, so the quoted
  // fee reserved through billing equals the fee upstream debits.
  const hasPasswordGate = Boolean(input.password_salt || input.password_verifier || input.password_gate);
  const visibility = ["listed", "unlisted", "private"].includes(String(input.visibility))
    ? String(input.visibility) : (hasPasswordGate ? "private" : "unlisted");
  const normalized: Record<string, unknown> = { ...input, visibility };
  const quote = await quotePaidFileUnlock(normalized);
  const feeCredits = Number(quote.storage_credits);
  if (!Number.isInteger(feeCredits) || feeCredits < 1) {
    throw new OwnerzError("primitive_failed", "Unlock fee quote is invalid", 502);
  }
  const idempotencyKey = parseIdempotencyKey(input.idempotency_key)!;
  const actor = await resolveActor(env, credential, input);
  const { subject: _subject, idempotency_key: _key, ...identity } = normalized;
  return runFeePrimitive(env, credential, actor, {
    kind: "unlock", scope: "unlocks:create", feeCredits, idempotencyKey,
    inputIdentity: identity,
    create: (auth, upstreamKey) => createPaidFileUnlock(env, auth, { ...normalized, idempotency_key: upstreamKey }, origin),
    externalIdOf: (r) => (typeof r.unlock_id === "string" ? r.unlock_id : null),
    replayResult: async (externalId) => ({
      unlock_id: externalId, unlock_url: `${origin}/unlock/${externalId}`,
      note: "Replay: no new charge.",
    }),
    webhookEvent: "unlock.created",
    webhookPayload: (externalId, a) => ({ unlock_id: externalId, subject: a.subject }),
  }, options);
}

// --- Entitlements -----------------------------------------------------

function entitlementKey(value: unknown): string {
  const key = boundedString(value, "entitlement_key", 128, 1);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(key)) {
    throw new OwnerzError("invalid_input", "entitlement_key must be letters, digits, dot, underscore, colon or hyphen");
  }
  return key;
}
async function entitlementTarget(env: PlatformEnv, credential: PlatformCredential, input: Record<string, unknown>) {
  const actor = await resolveActor(env, credential, input);
  if (!actor.userAccountId) throw new OwnerzError("user_required", "A Connect session or subject is required", 400);
  return { accountId: actor.userAccountId, subject: actor.subject };
}
function entitlementActive(row: Record<string, unknown> | null): boolean {
  if (!row || String(row.status) !== "active") return false;
  if (row.expires_at === null) return true;
  const expires = finiteInt(row.expires_at);
  return expires !== null && expires > now();
}

export async function grantEntitlement(env: PlatformEnv, credential: PlatformCredential,
  input: Record<string, unknown>, options: PlatformOptions = {}) {
  requirePlatformScope(credential, "entitlements:write");
  if (credential.kind !== "secret") {
    throw new OwnerzError("insufficient_scope", "Only a secret key can grant entitlements", 403);
  }
  const key = entitlementKey(input.entitlement_key);
  const { accountId, subject } = await entitlementTarget(env, credential, input);
  const metadata = input.metadata === undefined ? {} : input.metadata;
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)
    || JSON.stringify(metadata).length > 2048) {
    throw new OwnerzError("invalid_input", "metadata must be a JSON object of at most 2048 characters");
  }
  const ttl = input.expires_in_seconds === undefined || input.expires_in_seconds === null
    ? null : Number(input.expires_in_seconds);
  if (ttl !== null && (!Number.isInteger(ttl) || ttl < 60 || ttl > 365 * 86400)) {
    throw new OwnerzError("invalid_input", "expires_in_seconds must be between 60 and 31536000");
  }
  const ts = now();
  const expiresAt = ttl ? ts + ttl : null;
  const before = await env.DB.prepare(
    "SELECT status, metadata_json, expires_at FROM platform_entitlements WHERE product_id = ? AND account_id = ? AND entitlement_key = ?",
  ).bind(credential.product.id, accountId, key).first<Record<string, unknown>>();
  const unchanged = entitlementActive(before)
    && String(before!.metadata_json) === JSON.stringify(metadata)
    && (before!.expires_at === null ? expiresAt === null
      : expiresAt !== null && Math.abs(Number(before!.expires_at) - expiresAt) <= 5);
  await env.DB.prepare(
    `INSERT INTO platform_entitlements
       (id, product_id, account_id, entitlement_key, status, metadata_json, expires_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)
     ON CONFLICT(product_id, account_id, entitlement_key) DO UPDATE SET
       status = 'active', metadata_json = excluded.metadata_json,
       expires_at = excluded.expires_at, updated_at = excluded.updated_at`,
  ).bind(newId("pent"), credential.product.id, accountId, key, JSON.stringify(metadata), expiresAt, ts, ts).run();
  await auditPlatform(env, "platform.entitlement.granted", credential.product.ownerAccountId,
    `${credential.product.id}:${key}`, { kind: "entitlement", status: unchanged ? "replayed" : "granted" });
  if (!unchanged) {
    const dedupe = `entitlement-grant:${credential.product.id}:${accountId}:${key}:${ts}`;
    await deliverWebhook(env, credential.product, "entitlement.granted",
      { subject, entitlement_key: key, expires_at: expiresAt }, options, dedupe).catch(() => undefined);
  }
  return { subject, entitlement_key: key, status: "active", expires_at: expiresAt, replayed: unchanged };
}

export async function checkEntitlement(env: PlatformEnv, credential: PlatformCredential, input: Record<string, unknown>) {
  requirePlatformScope(credential, "entitlements:read");
  const key = entitlementKey(input.entitlement_key);
  const { accountId, subject } = await entitlementTarget(env, credential, input);
  const row = await env.DB.prepare(
    "SELECT status, metadata_json, expires_at FROM platform_entitlements WHERE product_id = ? AND account_id = ? AND entitlement_key = ?",
  ).bind(credential.product.id, accountId, key).first<Record<string, unknown>>();
  const active = entitlementActive(row);
  if (!active) return { subject, entitlement_key: key, entitled: false };
  let metadata: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(String(row!.metadata_json)) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("corrupt");
    metadata = parsed as Record<string, unknown>;
  } catch {
    throw new OwnerzError("entitlement_corrupt", "Entitlement metadata is corrupt", 500);
  }
  return { subject, entitlement_key: key, entitled: true, metadata,
    expires_at: row!.expires_at === null ? null : Number(row!.expires_at) };
}

export async function listEntitlements(env: PlatformEnv, credential: PlatformCredential, input: Record<string, unknown>) {
  requirePlatformScope(credential, "entitlements:read");
  const { accountId, subject } = await entitlementTarget(env, credential, input);
  const rows = await env.DB.prepare(
    `SELECT entitlement_key, status, expires_at, updated_at FROM platform_entitlements
      WHERE product_id = ? AND account_id = ? ORDER BY entitlement_key ASC LIMIT 50`,
  ).bind(credential.product.id, accountId).all<Record<string, unknown>>();
  return { subject, entitlements: rows.results.map((row) => ({
    entitlement_key: String(row.entitlement_key), status: String(row.status),
    active: entitlementActive(row),
    expires_at: row.expires_at === null ? null : finiteInt(row.expires_at),
    updated_at: finiteInt(row.updated_at),
  })) };
}

export async function revokeEntitlement(env: PlatformEnv, credential: PlatformCredential,
  input: Record<string, unknown>, options: PlatformOptions = {}) {
  requirePlatformScope(credential, "entitlements:write");
  if (credential.kind !== "secret") {
    throw new OwnerzError("insufficient_scope", "Only a secret key can revoke entitlements", 403);
  }
  const key = entitlementKey(input.entitlement_key);
  const { accountId, subject } = await entitlementTarget(env, credential, input);
  const ts = now();
  const result = await env.DB.prepare(
    `UPDATE platform_entitlements SET status = 'revoked', updated_at = ?
      WHERE product_id = ? AND account_id = ? AND entitlement_key = ? AND status = 'active'`,
  ).bind(ts, credential.product.id, accountId, key).run();
  if (result.meta.changes) {
    await auditPlatform(env, "platform.entitlement.revoked", credential.product.ownerAccountId,
      `${credential.product.id}:${key}`, { kind: "entitlement", status: "revoked" });
    await deliverWebhook(env, credential.product, "entitlement.revoked",
      { subject, entitlement_key: key }, options,
      `entitlement-revoke:${credential.product.id}:${accountId}:${key}:${ts}`).catch(() => undefined);
  }
  return { subject, entitlement_key: key, status: result.meta.changes ? "revoked" : "not_active" };
}

export { subjectForAccount };
