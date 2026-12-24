import { debitCredits, refundCredits } from "../balances";
import { OwnerzError } from "../types";
import {
  PLATFORM_LEASE_SECONDS, PLATFORM_NETWORK, assertProductActive, auditPlatform,
  finiteInt, inputHashOf, newId, now, parseIdempotencyKey, productFromRow,
  timingSafeEqual, type PlatformCredential, type PlatformEnv,
  type PlatformOptions, type PlatformProduct, type PlatformScope,
} from "./shared";
import { deliverWebhook } from "./webhooks";

/**
 * Platform billing: developer / user / hybrid payer modes over the
 * existing single debit path (paid credits only; trial credits never
 * fund platform charges). Every fee — direct charges, storage, channel
 * and unlock creation fees — goes through one reservation operation:
 * claim (product-scoped idempotency) -> cap reservation -> debit/settle.
 * Caps: per-charge, product daily (total), secret-key (total; cap 0
 * means zero) and Connect-session (user share), all conditional
 * UPDATEs. Caps release only on failure without settling; a refund
 * does not restore headroom (gross consent caps) and a refunded
 * operation is terminal, never reusable. User-funded shares require
 * billing:charge plus an active Connect session/grant — a bare
 * subject id is identification, never continuing authorization.
 * Per-attempt ledger references make partial-failure refunds and
 * retries net exactly once; refunds are resumable per share; pending
 * operations carry a lease recoverable by retry or the sweeper hook.
 */

export interface ChargeInput {
  product: PlatformProduct;
  credential: PlatformCredential;
  userAccountId?: string | null;
  authorizationSessionId?: string | null;
  requiredOperationScope?: PlatformScope;
  credits: number;
  idempotencyKey: unknown;
  kind: string;
  referenceId?: string | null;
  inputIdentity?: unknown;
  splitOverride?: { developerCredits: number; userCredits: number };
}

export interface ChargeResult {
  operation_id: string;
  status: "settled" | "refunded";
  billing_mode: string;
  credits: number;
  developer_credits: number;
  user_credits: number;
  replayed: boolean;
}

export interface FeeReservation extends Omit<ChargeResult, "status"> {
  status: "pending" | "settled";
  attempt: number;
}

export function splitCredits(
  product: PlatformProduct,
  credits: number,
): { developerCredits: number; userCredits: number } {
  if (product.billingMode === "developer") return { developerCredits: credits, userCredits: 0 };
  if (product.billingMode === "user") return { developerCredits: 0, userCredits: credits };
  const developerCredits = Math.ceil((credits * product.developerShareBps) / 10000);
  return { developerCredits, userCredits: credits - developerCredits };
}

interface OperationState {
  v: 1;
  attempt: number;
  lease_until: number;
  day: string;
  credential_kind: string;
  credential_id: string;
  authorization_session_id: string | null;
  caps: { daily: boolean; secret: boolean; session: boolean };
  external_fee: boolean;
  refund_complete?: boolean;
  recovery?: string;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const dayBucket = (ts: number) => new Date(ts * 1000).toISOString().slice(0, 10);

function parseState(row: Record<string, unknown>): OperationState | null {
  try {
    const parsed = JSON.parse(String(row.result_json ?? "")) as { state?: OperationState };
    return parsed?.state?.v === 1 ? parsed.state : null;
  } catch { return null; }
}

function resultFromRow(row: Record<string, unknown>, replayed: boolean): ChargeResult {
  return {
    operation_id: String(row.id),
    status: String(row.status) === "refunded" ? "refunded" : "settled",
    billing_mode: String(row.billing_mode),
    credits: Number(row.credits),
    developer_credits: Number(row.developer_credits),
    user_credits: Number(row.user_credits),
    replayed,
  };
}

async function getOperation(env: PlatformEnv, productId: string, idempotencyKey: string) {
  return env.DB.prepare(
    "SELECT * FROM platform_billing_operations WHERE product_id = ? AND idempotency_key = ?",
  ).bind(productId, idempotencyKey).first<Record<string, unknown>>();
}

async function updateOperation(
  env: PlatformEnv,
  operationId: string,
  patch: { status?: string; errorCode?: string | null; state?: OperationState; capsReserved?: number; result?: ChargeResult },
): Promise<void> {
  const row = await env.DB.prepare("SELECT result_json FROM platform_billing_operations WHERE id = ?")
    .bind(operationId).first<Record<string, unknown>>();
  let stored: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(String(row?.result_json ?? "{}")) as unknown;
    if (parsed && typeof parsed === "object") stored = parsed as Record<string, unknown>;
  } catch { stored = {}; }
  const merged = {
    ...stored,
    ...(patch.result ? { ...patch.result } : {}),
    ...(patch.state ? { state: patch.state } : {}),
  };
  await env.DB.prepare(
    `UPDATE platform_billing_operations
        SET status = COALESCE(?, status), error_code = ?,
            caps_reserved = COALESCE(?, caps_reserved),
            result_json = ?, updated_at = ?
      WHERE id = ?`,
  ).bind(patch.status ?? null, patch.errorCode === undefined ? null : patch.errorCode,
    patch.capsReserved ?? null, JSON.stringify(merged), now(), operationId).run();
}

interface PreparedCharge {
  developerCredits: number;
  userCredits: number;
  userAccountId: string | null;
  authorizationSessionId: string | null;
  kind: string;
  idempotencyKey: string;
  inputHash: string;
}

async function assertAccountLive(env: PlatformEnv, accountId: string, label: string): Promise<void> {
  const row = await env.DB.prepare("SELECT deleted_at FROM accounts WHERE id = ?")
    .bind(accountId).first<Record<string, unknown>>();
  if (!row || row.deleted_at) {
    throw new OwnerzError("account_deleted", `${label} account is deleted. No credits were charged.`, 403);
  }
}

async function prepareCharge(env: PlatformEnv, input: ChargeInput, externalFee: boolean): Promise<PreparedCharge> {
  const { product, credential, credits } = input;
  assertProductActive(product);
  if (!Number.isInteger(credits) || credits < 1) {
    throw new OwnerzError("invalid_credits", "credits must be a positive integer");
  }
  if (credits > product.maxChargeCredits) {
    throw new OwnerzError("charge_too_large",
      `credits exceeds this product's per-charge cap of ${product.maxChargeCredits}. No credits were charged.`, 400);
  }
  if (credential.kind === "publishable") {
    throw new OwnerzError("insufficient_scope", "Publishable keys cannot charge or create fee-bearing primitives", 403);
  }
  const idempotencyKey = parseIdempotencyKey(input.idempotencyKey)!;
  const { developerCredits, userCredits } = input.splitOverride ?? splitCredits(product, credits);
  if (developerCredits + userCredits !== credits || developerCredits < 0 || userCredits < 0
      || !Number.isInteger(developerCredits) || !Number.isInteger(userCredits)) {
    throw new OwnerzError("invalid_credits", "Billing split does not sum to the charge total");
  }
  const userAccountId = input.userAccountId ?? null;
  let authorizationSessionId: string | null = null;
  if (userCredits > 0) {
    if (!userAccountId) {
      throw new OwnerzError("user_required",
        `Billing mode ${product.billingMode} charges the connected user; a Connect session is required. No credits were charged.`, 400);
    }
    if (!credential.scopes.includes("billing:charge")) {
      throw new OwnerzError("insufficient_scope",
        "Charging the connected user requires the billing:charge scope. No credits were charged.", 403);
    }
    if (credential.kind === "session") {
      if (credential.accountId !== userAccountId) {
        throw new OwnerzError("user_required", "Connect session does not belong to the charged user", 403);
      }
      if (input.requiredOperationScope && !credential.scopes.includes(input.requiredOperationScope)) {
        throw new OwnerzError("insufficient_scope", `Connect session does not carry ${input.requiredOperationScope}`, 403);
      }
      authorizationSessionId = credential.sessionId;
    } else {
      authorizationSessionId = input.authorizationSessionId ?? null;
      if (!authorizationSessionId) {
        throw new OwnerzError("user_authorization_required",
          "A subject id alone does not authorize charging the user; an active Connect session/grant with billing:charge is required. No credits were charged.", 403);
      }
      const grant = await env.DB.prepare(
        `SELECT account_id, scopes, spending_cap_credits, spent_credits, expires_at, revoked_at
           FROM platform_sessions WHERE id = ? AND product_id = ?`,
      ).bind(authorizationSessionId, product.id).first<Record<string, unknown>>();
      let grantScopes: string[] = [];
      try {
        const parsed = JSON.parse(String(grant?.scopes ?? "[]")) as unknown;
        if (Array.isArray(parsed)) grantScopes = parsed.filter((x): x is string => typeof x === "string");
      } catch { grantScopes = []; }
      const grantCap = grant ? finiteInt(grant.spending_cap_credits) : null;
      const grantSpent = grant ? finiteInt(grant.spent_credits) : null;
      if (!grant || grant.revoked_at || !Number.isFinite(Number(grant.expires_at))
          || Number(grant.expires_at) <= now() || String(grant.account_id) !== userAccountId
          || !grantScopes.includes("billing:charge")
          || (input.requiredOperationScope && !grantScopes.includes(input.requiredOperationScope))
          || grantCap === null || grantSpent === null || grantSpent > grantCap) {
        throw new OwnerzError("user_authorization_required",
          "The Connect grant for this user is missing, expired, revoked or lacks billing:charge. No credits were charged.", 403);
      }
    }
    await assertAccountLive(env, userAccountId, "Connected user");
  }
  await assertAccountLive(env, product.ownerAccountId, "Developer");
  const kind = String(input.kind || "platform_charge").slice(0, 64);
  const inputHash = await inputHashOf({
    kind, reference: input.referenceId ?? null, credits, mode: product.billingMode,
    shareBps: product.developerShareBps, developerCredits, userCredits,
    userAccountId, externalFee, identity: input.inputIdentity ?? null,
  });
  return { developerCredits, userCredits, userAccountId, authorizationSessionId, kind, idempotencyKey, inputHash };
}

function credentialIdOf(input: ChargeInput): string {
  return input.credential.kind === "secret" ? input.credential.keyId
    : input.credential.kind === "session" ? input.credential.sessionId : "";
}

function initialState(input: ChargeInput, prepared: PreparedCharge, externalFee: boolean): OperationState {
  return {
    v: 1, attempt: 1, lease_until: now() + PLATFORM_LEASE_SECONDS, day: dayBucket(now()),
    credential_kind: input.credential.kind, credential_id: credentialIdOf(input),
    authorization_session_id: prepared.authorizationSessionId,
    caps: { daily: false, secret: false, session: false }, external_fee: externalFee,
  };
}

interface ClaimedOperation {
  operationId: string;
  state: OperationState;
  capsReserved: boolean;
  replay: ChargeResult | null;
}

async function claimOperation(
  env: PlatformEnv, input: ChargeInput, prepared: PreparedCharge, externalFee: boolean,
): Promise<ClaimedOperation> {
  const { product, credits } = input;
  for (let attempt = 0; attempt < 80; attempt++) {
    const candidateId = newId("pop");
    const state = initialState(input, prepared, externalFee);
    try {
      await env.DB.prepare(
        `INSERT INTO platform_billing_operations
           (id, product_id, idempotency_key, input_hash, kind, reference_id,
            billing_mode, credits, developer_credits, user_credits,
            developer_account_id, user_account_id, status, caps_reserved,
            result_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?)`,
      ).bind(candidateId, product.id, prepared.idempotencyKey, prepared.inputHash, prepared.kind,
        input.referenceId ?? null, product.billingMode, credits,
        prepared.developerCredits, prepared.userCredits, product.ownerAccountId,
        prepared.userAccountId, JSON.stringify({ state }), now(), now()).run();
      return { operationId: candidateId, state, capsReserved: false, replay: null };
    } catch {
      const existing = await getOperation(env, product.id, prepared.idempotencyKey);
      if (!existing) {
        throw new OwnerzError("billing_unavailable", "Billing claim failed; retry with the same idempotency key", 503);
      }
      if (!timingSafeEqual(String(existing.input_hash), prepared.inputHash)) {
        throw new OwnerzError("idempotency_conflict",
          "Idempotency key was already used with different input. No credits were charged.", 409);
      }
      const status = String(existing.status);
      const existingState = parseState(existing) ?? initialState(input, prepared, externalFee);
      if (status === "settled" || status === "refunded") {
        if (status === "refunded" && existingState.refund_complete === false) {
          throw new OwnerzError("operation_in_progress", "Refund of this operation is still completing; retry the refund", 409);
        }
        return {
          operationId: String(existing.id), state: existingState,
          capsReserved: Number(existing.caps_reserved) === 1,
          replay: resultFromRow(existing, true),
        };
      }
      const leaseUntil = existingState.lease_until
        || (finiteInt(existing.updated_at) ?? 0) + PLATFORM_LEASE_SECONDS;
      if (status === "failed" || leaseUntil <= now()) {
        const capsReserved = Number(existing.caps_reserved) === 1;
        const nextState: OperationState = {
          ...existingState,
          lease_until: now() + PLATFORM_LEASE_SECONDS,
          external_fee: externalFee,
          ...(capsReserved ? {} : {
            day: dayBucket(now()),
            credential_kind: input.credential.kind,
            credential_id: credentialIdOf(input),
            authorization_session_id: prepared.authorizationSessionId,
            caps: { daily: false, secret: false, session: false },
          }),
        };
        const reclaim = await env.DB.prepare(
          `UPDATE platform_billing_operations
              SET status = 'pending', error_code = NULL, result_json = ?, updated_at = ?
            WHERE id = ? AND status = ? AND updated_at = ?`,
        ).bind(JSON.stringify({ state: nextState }), now(), String(existing.id), status,
          Number(existing.updated_at)).run();
        if (reclaim.meta.changes) {
          return { operationId: String(existing.id), state: nextState, capsReserved, replay: null };
        }
      }
      await sleep(50);
    }
  }
  throw new OwnerzError("operation_in_progress",
    "An operation with this idempotency key is still in progress; retry with the same key to get its result.", 409);
}

async function releaseCapComponents(
  env: PlatformEnv, productId: string, credits: number, userCredits: number,
  state: OperationState, components: { daily: boolean; secret: boolean; session: boolean },
): Promise<void> {
  if (components.daily) {
    await env.DB.prepare(
      `UPDATE platform_daily_spend SET spent_credits = MAX(0, spent_credits - ?)
        WHERE product_id = ? AND day = ?`,
    ).bind(credits, productId, state.day).run().catch(() => undefined);
  }
  if (components.secret && state.credential_kind === "secret") {
    await env.DB.prepare(
      "UPDATE platform_keys SET spent_credits = MAX(0, spent_credits - ?) WHERE id = ?",
    ).bind(credits, state.credential_id).run().catch(() => undefined);
  }
  if (components.session && state.authorization_session_id && userCredits > 0) {
    await env.DB.prepare(
      "UPDATE platform_sessions SET spent_credits = MAX(0, spent_credits - ?) WHERE id = ?",
    ).bind(userCredits, state.authorization_session_id).run().catch(() => undefined);
  }
}

async function reserveCaps(
  env: PlatformEnv, input: ChargeInput, prepared: PreparedCharge,
  operationId: string, state: OperationState,
): Promise<void> {
  const { product, credits } = input;
  const reserved = { daily: false, secret: false, session: false };
  try {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO platform_daily_spend (product_id, day, spent_credits) VALUES (?, ?, 0)",
    ).bind(product.id, state.day).run();
    const daily = await env.DB.prepare(
      `UPDATE platform_daily_spend SET spent_credits = spent_credits + ?
        WHERE product_id = ? AND day = ? AND spent_credits + ? <= ?`,
    ).bind(credits, product.id, state.day, credits, product.dailyCapCredits).run();
    if (!daily.meta.changes) {
      throw new OwnerzError("daily_cap_reached",
        `Product daily cap of ${product.dailyCapCredits} credits reached. No credits were charged.`, 429);
    }
    reserved.daily = true;
    if (input.credential.kind === "secret") {
      const key = await env.DB.prepare(
        `UPDATE platform_keys SET spent_credits = spent_credits + ?
          WHERE id = ? AND product_id = ? AND revoked_at IS NULL
            AND (expires_at IS NULL OR expires_at > ?)
            AND spent_credits + ? <= spending_cap_credits`,
      ).bind(credits, input.credential.keyId, product.id, now(), credits).run();
      if (!key.meta.changes) {
        throw new OwnerzError("spending_cap_exceeded",
          "Secret key spending cap exceeded (cap 0 allows no charges). No credits were charged.", 402);
      }
      reserved.secret = true;
    }
    if (prepared.userCredits > 0 && prepared.authorizationSessionId) {
      const session = await env.DB.prepare(
        `UPDATE platform_sessions SET spent_credits = spent_credits + ?
          WHERE id = ? AND product_id = ? AND account_id = ? AND revoked_at IS NULL
            AND expires_at > ? AND spent_credits + ? <= spending_cap_credits`,
      ).bind(prepared.userCredits, prepared.authorizationSessionId, product.id,
        prepared.userAccountId, now(), prepared.userCredits).run();
      if (!session.meta.changes) {
        throw new OwnerzError("spending_cap_exceeded",
          "Connect session spending cap exceeded. No credits were charged.", 402);
      }
      reserved.session = true;
    }
  } catch (error) {
    await releaseCapComponents(env, product.id, credits, prepared.userCredits, state, reserved);
    throw error;
  }
  state.caps = reserved;
  await updateOperation(env, operationId, { state, capsReserved: 1 });
}

async function failOperation(
  env: PlatformEnv, input: ChargeInput, prepared: PreparedCharge,
  operationId: string, state: OperationState, errorCode: string,
): Promise<void> {
  await releaseCapComponents(env, input.product.id, input.credits, prepared.userCredits, state, state.caps);
  state.caps = { daily: false, secret: false, session: false };
  state.lease_until = 0;
  await updateOperation(env, operationId, {
    status: "failed", errorCode, state, capsReserved: 0,
  }).catch(() => undefined);
}

/** Re-verify product/credential/grant/accounts immediately before money moves. */
export async function assertPlatformAuthorizationLive(
  env: PlatformEnv, input: ChargeInput,
  prepared: { userCredits: number; userAccountId: string | null; authorizationSessionId: string | null },
): Promise<void> {
  const productRow = await env.DB.prepare(
    `SELECT p.status, p.slug, a.deleted_at AS owner_deleted_at, a.wallet_address AS owner_wallet_address
       FROM platform_products p LEFT JOIN accounts a ON a.id = p.owner_account_id WHERE p.id = ?`,
  ).bind(input.product.id).first<Record<string, unknown>>();
  if (!productRow || productRow.owner_deleted_at || String(productRow.status) !== "active"
      || String(productRow.slug).startsWith("deleted-")) {
    throw new OwnerzError("product_suspended",
      "Product is suspended, deleted or its owner account is deleted. No credits were charged.", 403);
  }
  if (input.credential.kind === "secret") {
    const key = await env.DB.prepare(
      "SELECT revoked_at, expires_at FROM platform_keys WHERE id = ? AND product_id = ?",
    ).bind(input.credential.keyId, input.product.id).first<Record<string, unknown>>();
    if (!key || key.revoked_at || !(key.expires_at === null || Number(key.expires_at) > now())) {
      throw new OwnerzError("invalid_secret_key", "Secret key was revoked or expired", 401);
    }
  }
  if (prepared.userCredits > 0) {
    if (!prepared.authorizationSessionId || !prepared.userAccountId) {
      throw new OwnerzError("user_authorization_required", "Active Connect grant required", 403);
    }
    const grant = await env.DB.prepare(
      `SELECT s.revoked_at, s.expires_at, a.deleted_at
         FROM platform_sessions s LEFT JOIN accounts a ON a.id = s.account_id
        WHERE s.id = ? AND s.product_id = ? AND s.account_id = ?`,
    ).bind(prepared.authorizationSessionId, input.product.id, prepared.userAccountId)
      .first<Record<string, unknown>>();
    if (!grant || grant.revoked_at || grant.deleted_at || Number(grant.expires_at) <= now()) {
      throw new OwnerzError("user_authorization_required",
        "Connect grant expired or was revoked. No credits were charged.", 403);
    }
  }
}

function shareReference(operationId: string, role: "developer" | "user", attempt: number): string {
  return attempt <= 1 ? `${operationId}:${role}` : `${operationId}:${role}:a${attempt}`;
}

async function ledgerExists(env: PlatformEnv, kind: string, reference: string): Promise<boolean> {
  const row = await env.DB.prepare(
    "SELECT id FROM ledger_entries WHERE network = ? AND kind = ? AND reference_id = ? LIMIT 1",
  ).bind(PLATFORM_NETWORK, kind, reference).first<Record<string, unknown>>().catch(() => null);
  return Boolean(row);
}

async function debitShare(
  env: PlatformEnv, operationId: string, state: OperationState,
  role: "developer" | "user", accountId: string, credits: number,
): Promise<void> {
  if (credits <= 0) return;
  const reference = shareReference(operationId, role, state.attempt);
  if (await ledgerExists(env, "platform_charge", reference)) {
    if (await ledgerExists(env, "platform_charge_refund", reference)) {
      throw new OwnerzError("billing_recovery_pending",
        "Charge attempt was refunded; retry with the same idempotency key", 503);
    }
    return;
  }
  await debitCredits(env, accountId, PLATFORM_NETWORK, credits, {
    ledger: { kind: "platform_charge", reference },
    reverseOnLedgerFailure: true,
    insufficientMessage: role === "developer"
      ? "Developer account has insufficient paid Ownerz credits for this charge"
      : "Connected user has insufficient paid Ownerz credits for this charge",
  });
}

async function refundShareIfDebited(
  env: PlatformEnv, operationId: string, state: OperationState,
  role: "developer" | "user", accountId: string, credits: number,
): Promise<void> {
  if (credits <= 0) return;
  const reference = shareReference(operationId, role, state.attempt);
  if (!(await ledgerExists(env, "platform_charge", reference))) return;
  if (await ledgerExists(env, "platform_charge_refund", reference)) return;
  await refundCredits(env, accountId, PLATFORM_NETWORK, credits, {
    ledger: { kind: "platform_charge_refund", reference },
  });
}

async function shareDebitedNet(
  env: PlatformEnv, operationId: string, state: OperationState,
  role: "developer" | "user", credits: number,
): Promise<boolean> {
  if (credits <= 0) return true;
  const reference = shareReference(operationId, role, state.attempt);
  return (await ledgerExists(env, "platform_charge", reference))
    && !(await ledgerExists(env, "platform_charge_refund", reference));
}

async function settleOperation(
  env: PlatformEnv, input: ChargeInput, prepared: PreparedCharge,
  operationId: string, state: OperationState, options: PlatformOptions, webhook: boolean,
): Promise<ChargeResult> {
  const result: ChargeResult = {
    operation_id: operationId, status: "settled",
    billing_mode: input.product.billingMode, credits: input.credits,
    developer_credits: prepared.developerCredits, user_credits: prepared.userCredits,
    replayed: false,
  };
  state.lease_until = 0;
  await updateOperation(env, operationId, { status: "settled", errorCode: null, state, result });
  await auditPlatform(env, "platform.billing.settled", input.product.ownerAccountId, operationId,
    { kind: prepared.kind, credits: input.credits, status: "settled" });
  if (webhook) {
    await deliverWebhook(env, input.product, "billing.charged", { ...result }, options,
      `billing:${operationId}`).catch(() => undefined);
  }
  return result;
}

export async function chargePlatform(
  env: PlatformEnv, input: ChargeInput, options: PlatformOptions = {},
): Promise<ChargeResult> {
  const prepared = await prepareCharge(env, input, false);
  const claimed = await claimOperation(env, input, prepared, false);
  if (claimed.replay) {
    if (claimed.replay.status === "settled") {
      await deliverWebhook(env, input.product, "billing.charged", { ...claimed.replay }, options,
        `billing:${claimed.operationId}`).catch(() => undefined);
    }
    return claimed.replay;
  }
  const { operationId, state } = claimed;
  try {
    if (!claimed.capsReserved) await reserveCaps(env, input, prepared, operationId, state);
    const devRefunded = prepared.developerCredits > 0 && await ledgerExists(
      env, "platform_charge_refund", shareReference(operationId, "developer", state.attempt));
    const userRefunded = prepared.userCredits > 0 && await ledgerExists(
      env, "platform_charge_refund", shareReference(operationId, "user", state.attempt));
    if (devRefunded || userRefunded) {
      await refundShareIfDebited(env, operationId, state, "developer",
        input.product.ownerAccountId, prepared.developerCredits);
      if (prepared.userAccountId) {
        await refundShareIfDebited(env, operationId, state, "user",
          prepared.userAccountId, prepared.userCredits);
      }
      state.attempt += 1;
      state.lease_until = now() + PLATFORM_LEASE_SECONDS;
      await updateOperation(env, operationId, { state });
    }
    await assertPlatformAuthorizationLive(env, input, prepared);
    try {
      await debitShare(env, operationId, state, "developer",
        input.product.ownerAccountId, prepared.developerCredits);
      if (prepared.userCredits > 0) {
        await debitShare(env, operationId, state, "user", prepared.userAccountId!, prepared.userCredits);
      }
    } catch (error) {
      try {
        await refundShareIfDebited(env, operationId, state, "developer",
          input.product.ownerAccountId, prepared.developerCredits);
        if (prepared.userAccountId) {
          await refundShareIfDebited(env, operationId, state, "user",
            prepared.userAccountId, prepared.userCredits);
        }
      } catch {
        state.lease_until = 0;
        state.recovery = "refund_partial";
        await updateOperation(env, operationId, { state, errorCode: "refund_pending" }).catch(() => undefined);
        throw new OwnerzError("billing_recovery_pending",
          "Charge failed and its partial refund is still completing; retry with the same idempotency key. No net charge will remain.", 503);
      }
      throw error;
    }
  } catch (error) {
    if (error instanceof OwnerzError && error.code === "billing_recovery_pending") throw error;
    const code = error instanceof OwnerzError ? error.code : "billing_failed";
    await failOperation(env, input, prepared, operationId, state, code);
    throw error;
  }
  return settleOperation(env, input, prepared, operationId, state, options, true);
}

/**
 * Reserve caps for an external creation fee (channel/unlock) that the
 * upstream service debits itself. Hybrid: upstream debits the
 * developer the full fee, the user share is debited here and rebated
 * to the developer exactly once.
 */
export async function reservePlatformFee(env: PlatformEnv, input: ChargeInput): Promise<FeeReservation> {
  const prepared = await prepareCharge(env, input, true);
  const claimed = await claimOperation(env, input, prepared, true);
  const base = {
    operation_id: claimed.operationId, billing_mode: input.product.billingMode,
    credits: input.credits, developer_credits: prepared.developerCredits,
    user_credits: prepared.userCredits, attempt: claimed.state.attempt,
  };
  if (claimed.replay) {
    if (claimed.replay.status === "refunded") {
      throw new OwnerzError("operation_refunded",
        "This fee operation was refunded and cannot be reused; use a new idempotency key", 409);
    }
    return { ...base, status: "settled", replayed: true };
  }
  try {
    if (!claimed.capsReserved) await reserveCaps(env, input, prepared, claimed.operationId, claimed.state);
    await assertPlatformAuthorizationLive(env, input, prepared);
  } catch (error) {
    const code = error instanceof OwnerzError ? error.code : "billing_failed";
    await failOperation(env, input, prepared, claimed.operationId, claimed.state, code);
    throw error;
  }
  return { ...base, status: "pending", replayed: false };
}

async function loadOperation(env: PlatformEnv, productId: string, operationId: string) {
  const row = await env.DB.prepare(
    "SELECT * FROM platform_billing_operations WHERE id = ? AND product_id = ?",
  ).bind(operationId, productId).first<Record<string, unknown>>();
  if (!row) throw new OwnerzError("operation_not_found", "Billing operation not found", 404);
  return row;
}

/** Hybrid only: debit the user share before upstream creation. */
export async function debitPlatformFeeUserShare(
  env: PlatformEnv, input: ChargeInput, reservation: FeeReservation,
): Promise<void> {
  if (reservation.status === "settled" || reservation.user_credits <= 0
      || input.product.billingMode !== "hybrid") return;
  const prepared = await prepareCharge(env, input, true);
  const row = await loadOperation(env, input.product.id, reservation.operation_id);
  const state = parseState(row) ?? initialState(input, prepared, true);
  if (await ledgerExists(env, "platform_charge_refund",
    shareReference(reservation.operation_id, "user", state.attempt))) {
    state.attempt += 1;
    reservation.attempt = state.attempt;
    state.lease_until = now() + PLATFORM_LEASE_SECONDS;
    await updateOperation(env, reservation.operation_id, { state });
  }
  await assertPlatformAuthorizationLive(env, input, prepared);
  await debitShare(env, reservation.operation_id, state, "user", prepared.userAccountId!, prepared.userCredits);
}

/** Hybrid only: rebate the user share to the developer exactly once. */
export async function rebatePlatformFeeUserShare(
  env: PlatformEnv, input: ChargeInput, reservation: FeeReservation,
): Promise<void> {
  if (reservation.user_credits <= 0 || input.product.billingMode !== "hybrid") return;
  if (await ledgerExists(env, "platform_hybrid_rebate", reservation.operation_id)) return;
  await refundCredits(env, input.product.ownerAccountId, PLATFORM_NETWORK, reservation.user_credits, {
    ledger: { kind: "platform_hybrid_rebate", reference: reservation.operation_id },
  });
}

export async function settlePlatformFee(
  env: PlatformEnv, input: ChargeInput, reservation: FeeReservation, options: PlatformOptions = {},
): Promise<ChargeResult> {
  const prepared = await prepareCharge(env, input, true);
  const row = await loadOperation(env, input.product.id, reservation.operation_id);
  if (String(row.status) === "settled") return resultFromRow(row, true);
  const state = parseState(row) ?? initialState(input, prepared, true);
  return settleOperation(env, input, prepared, reservation.operation_id, state, options, false);
}

/** Upstream creation failed: refund hybrid user share, release caps, mark failed (reclaimable). */
export async function failPlatformFee(
  env: PlatformEnv, input: ChargeInput, reservation: FeeReservation, errorCode: string,
): Promise<void> {
  if (reservation.status === "settled") return;
  const prepared = await prepareCharge(env, input, true).catch(() => null);
  const row = await loadOperation(env, input.product.id, reservation.operation_id).catch(() => null);
  if (!row || String(row.status) === "settled" || !prepared) return;
  const state = parseState(row) ?? initialState(input, prepared, true);
  if (await ledgerExists(env, "platform_hybrid_rebate", reservation.operation_id)) return;
  try {
    if (prepared.userAccountId && input.product.billingMode === "hybrid") {
      await refundShareIfDebited(env, reservation.operation_id, state, "user",
        prepared.userAccountId, prepared.userCredits);
    }
  } catch {
    state.lease_until = 0;
    state.recovery = "refund_partial";
    await updateOperation(env, reservation.operation_id, { state, errorCode: "refund_pending" }).catch(() => undefined);
    throw new OwnerzError("billing_recovery_pending",
      "Fee refund is still completing; retry with the same idempotency key", 503);
  }
  await failOperation(env, input, prepared, reservation.operation_id, state, errorCode);
}

/**
 * Refund a settled direct charge exactly once, resumable per share.
 * Caps are not restored and the idempotency key is never reusable.
 * External fee operations are not refundable here.
 */
export async function refundPlatformCharge(
  env: PlatformEnv, product: PlatformProduct, operationId: string, options: PlatformOptions = {},
): Promise<ChargeResult> {
  const row = await loadOperation(env, product.id, operationId);
  const state = parseState(row);
  if (state?.external_fee) {
    throw new OwnerzError("operation_not_refundable",
      "Creation-fee operations cannot be refunded through billing; the primitive was created and its fee paid.", 409);
  }
  const status = String(row.status);
  if (status === "refunded" && state?.refund_complete !== false) return resultFromRow(row, true);
  if (status !== "settled" && status !== "refunded") {
    throw new OwnerzError("operation_not_refundable", `Operation is ${status} and cannot be refunded`, 409);
  }
  const nextState: OperationState = state ?? {
    v: 1, attempt: 1, lease_until: 0, day: dayBucket(Number(row.created_at) || now()),
    credential_kind: "", credential_id: "", authorization_session_id: null,
    caps: { daily: true, secret: false, session: false }, external_fee: false,
  };
  if (status === "settled") {
    nextState.refund_complete = false;
    const claim = await env.DB.prepare(
      `UPDATE platform_billing_operations SET status = 'refunded', result_json = ?, updated_at = ?
        WHERE id = ? AND status = 'settled'`,
    ).bind(JSON.stringify({ state: nextState }), now(), operationId).run();
    if (!claim.meta.changes) {
      const fresh = await loadOperation(env, product.id, operationId);
      if (String(fresh.status) === "refunded" && parseState(fresh)?.refund_complete !== false) {
        return resultFromRow(fresh, true);
      }
    }
  }
  const developerCredits = Number(row.developer_credits);
  const userCredits = Number(row.user_credits);
  try {
    if (developerCredits > 0
        && !(await ledgerExists(env, "platform_refund", `${operationId}:developer`))) {
      await refundCredits(env, String(row.developer_account_id), PLATFORM_NETWORK, developerCredits, {
        ledger: { kind: "platform_refund", reference: `${operationId}:developer` },
      });
    }
    if (userCredits > 0 && row.user_account_id
        && !(await ledgerExists(env, "platform_refund", `${operationId}:user`))) {
      await refundCredits(env, String(row.user_account_id), PLATFORM_NETWORK, userCredits, {
        ledger: { kind: "platform_refund", reference: `${operationId}:user` },
      });
    }
  } catch (error) {
    await updateOperation(env, operationId, { state: nextState, errorCode: "refund_pending" }).catch(() => undefined);
    throw error;
  }
  nextState.refund_complete = true;
  const result = resultFromRow({ ...row, status: "refunded" }, false);
  await updateOperation(env, operationId, { state: nextState, errorCode: null, result });
  await auditPlatform(env, "platform.billing.refunded", product.ownerAccountId, operationId,
    { credits: Number(row.credits), status: "refunded" });
  await deliverWebhook(env, product, "billing.refunded", { ...result }, options,
    `billing-refund:${operationId}`).catch(() => undefined);
  return result;
}

/**
 * Cron/sweeper hook: settle fully-debited pending direct charges,
 * refund partial ones and mark them failed (caps released), resume
 * incomplete refunds. External-fee pending ops are left for an
 * idempotent retry (only the caller knows whether upstream created).
 */
export async function recoverPlatformBilling(
  env: PlatformEnv, options: PlatformOptions = {}, limit = 50,
): Promise<{ settled: number; failed: number; refunds_resumed: number; external_pending: number }> {
  const bounded = Math.min(200, Math.max(1, Math.floor(limit) || 50));
  const rows = await env.DB.prepare(
    `SELECT * FROM platform_billing_operations
      WHERE status IN ('pending', 'refunded') ORDER BY updated_at ASC LIMIT ?`,
  ).bind(bounded).all<Record<string, unknown>>();
  let settled = 0;
  let failed = 0;
  let refundsResumed = 0;
  let externalPending = 0;
  for (const row of rows.results) {
    const state = parseState(row);
    const operationId = String(row.id);
    if (String(row.status) === "refunded") {
      if (state?.refund_complete === false) {
        const productRow = await env.DB.prepare(
          `SELECT p.*, a.deleted_at AS owner_deleted_at, a.wallet_address AS owner_wallet_address FROM platform_products p
             LEFT JOIN accounts a ON a.id = p.owner_account_id WHERE p.id = ?`,
        ).bind(String(row.product_id)).first<Record<string, unknown>>().catch(() => null);
        if (productRow) {
          await refundPlatformCharge(env, productFromRow(productRow), operationId, options)
            .then(() => { refundsResumed += 1; }).catch(() => undefined);
        }
      }
      continue;
    }
    const leaseUntil = state?.lease_until ?? (finiteInt(row.updated_at) ?? 0) + PLATFORM_LEASE_SECONDS;
    if (leaseUntil > now()) continue;
    if (state?.external_fee) { externalPending += 1; continue; }
    const effectiveState: OperationState = state ?? {
      v: 1, attempt: 1, lease_until: 0, day: dayBucket(Number(row.created_at) || now()),
      credential_kind: "", credential_id: "", authorization_session_id: null,
      caps: { daily: Number(row.caps_reserved) === 1, secret: false, session: false },
      external_fee: false,
    };
    const developerCredits = Number(row.developer_credits);
    const userCredits = Number(row.user_credits);
    const devDone = await shareDebitedNet(env, operationId, effectiveState, "developer", developerCredits);
    const userDone = await shareDebitedNet(env, operationId, effectiveState, "user", userCredits);
    if (devDone && userDone && (developerCredits > 0 || userCredits > 0)) {
      effectiveState.lease_until = 0;
      const result = resultFromRow({ ...row, status: "settled" }, false);
      await updateOperation(env, operationId, {
        status: "settled", errorCode: null, state: effectiveState, result,
      }).catch(() => undefined);
      settled += 1;
      continue;
    }
    try {
      await refundShareIfDebited(env, operationId, effectiveState, "developer",
        String(row.developer_account_id), developerCredits);
      if (row.user_account_id) {
        await refundShareIfDebited(env, operationId, effectiveState, "user",
          String(row.user_account_id), userCredits);
      }
      await releaseCapComponents(env, String(row.product_id), Number(row.credits), userCredits,
        effectiveState, effectiveState.caps);
      effectiveState.caps = { daily: false, secret: false, session: false };
      effectiveState.lease_until = 0;
      await updateOperation(env, operationId, {
        status: "failed", errorCode: "recovered_pending", state: effectiveState, capsReserved: 0,
      });
      failed += 1;
    } catch { /* leave pending for the next sweep */ }
  }
  return { settled, failed, refunds_resumed: refundsResumed, external_pending: externalPending };
}

export async function listBillingOperations(env: PlatformEnv, productId: string, limit = 50) {
  const bounded = Math.min(50, Math.max(1, Math.floor(limit) || 50));
  const rows = await env.DB.prepare(
    `SELECT id, kind, reference_id, billing_mode, credits, developer_credits,
            user_credits, status, error_code, created_at, updated_at
       FROM platform_billing_operations WHERE product_id = ?
      ORDER BY created_at DESC LIMIT ?`,
  ).bind(productId, bounded).all<Record<string, unknown>>();
  return { operations: rows.results };
}
