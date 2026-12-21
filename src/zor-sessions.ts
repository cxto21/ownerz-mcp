import { randomToken, tokenHashCandidates, tokenHashHex } from "./crypto";
import { consumeRateLimit } from "./security";
import { fetchZorProxy, fetchZorRaw } from "./tools/zor-proxy";
import { sanitizeCss, transformBrowseHtml } from "./zor-browse";
import { OwnerzError, type AuthContext, type Env } from "./types";

// ZOR time-based pricing. Ethan's original ZOR billed per minute of
// browsing; this is that model on Ownerz credits. A session pack buys a
// wall-clock window plus hard request/bandwidth/rate caps. The caps are
// the tokenomics: worst-case Cloudflare cost is bounded by requests,
// not by minutes, so every pack is priced far above its worst case.
//
// Cost basis (Cloudflare list prices, checked 2026-12-19; verify before
// budgeting): Workers Paid USD 5/month includes 10M requests, then
// USD 0.30 per additional million (USD 0.0000003/request); CPU
// USD 0.02 per million CPU-ms, and a capped 1 MB text fetch with
// extraction stays well under 50 CPU-ms (<= USD 0.000001); D1 row
// writes are fractions of a cent per thousand; Cloudflare charges no
// egress bandwidth fee. Worst case per session request is therefore
// under USD 0.00001 all-in. A 60-minute pack allows at most 250
// requests, so worst-case provider cost is under USD 0.0025 against a
// 60-credit (USD 0.60) price: margin above 99.5% even if every cap is
// maxed and the free Workers quota is already exhausted. The real
// scarce resource is the shared egress IP and the 100k requests/day
// free quota, which the daily pack caps below protect.
export interface ZorPack {
  minutes: number;
  credits: number;
  requestsCap: number;
  bytesCap: number;
}
export const ZOR_PACKS: ZorPack[] = [
  { minutes: 10, credits: 15, requestsCap: 60, bytesCap: 25_000_000 },
  { minutes: 30, credits: 36, requestsCap: 150, bytesCap: 60_000_000 },
  { minutes: 60, credits: 60, requestsCap: 250, bytesCap: 100_000_000 },
];
export const ZOR_RATE_PER_MINUTE = 20;
export const ZOR_DAILY_PACK_CAP = { account: 5, global: 100 };
export const ZOR_PER_REQUEST_CREDITS = 2;
export const ZOR_EXTEND = { minutes: 10, credits: 12, requestsCap: 40, bytesCap: 15_000_000, maxExtensions: 6, graceSeconds: 300 };

export function zorPack(minutes: unknown): ZorPack {
  if ((typeof minutes !== "number" && typeof minutes !== "string")
    || (typeof minutes === "string" && minutes.length > 4)) {
    throw new OwnerzError("invalid_pack", "minutes must be 10, 30, or 60");
  }
  const pack = ZOR_PACKS.find((p) => p.minutes === Number(minutes));
  if (!pack) throw new OwnerzError("invalid_pack", "minutes must be 10, 30, or 60");
  return pack;
}

// Bounded inputs, validated before hashing, DB work, or slot consumption
// (Starknet L1 PQC best practices). Issued tokens are "zor_sess_" plus
// 43 base64url chars; the cap leaves headroom without hashing megabytes.
export const MAX_ZOR_TOKEN_CHARS = 128;
export const MAX_ZOR_URL_CHARS = 8_192;
const MAX_ZOR_IDEMPOTENCY_CHARS = 128;
// Per-request fetch budgets. fetchZorRaw hard-caps bodies at 1 MB, so
// reserving more than that for an asset would strand session bandwidth.
const ZOR_FETCH_RESERVE_BYTES = 1_000_000;
const ZOR_ASSET_RESERVE_BYTES = 1_000_000;

function boundedSessionToken(input: unknown): string {
  if (typeof input !== "string" || !input) {
    throw new OwnerzError("zor_session_required", "session_token is required (buy_zor_session first)", 401);
  }
  if (input.length > MAX_ZOR_TOKEN_CHARS) {
    throw new OwnerzError("zor_session_not_found", "ZOR session not found for this account", 404);
  }
  return input;
}

function boundedZorUrl(input: unknown): string {
  if (typeof input !== "string" || !input || input.length > MAX_ZOR_URL_CHARS) {
    throw new OwnerzError("invalid_input", `url is required and at most ${MAX_ZOR_URL_CHARS} characters`);
  }
  return input;
}

/** Worst-case provider cost of a pack in USD, at the caps above. */
export function zorPackWorstCostUsd(pack: ZorPack): number {
  return pack.requestsCap * 0.00001;
}

const now = () => Math.floor(Date.now() / 1000);
const id = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;

function sessionView(row: Record<string, unknown>, at = now()) {
  const expiresAt = Number(row.expires_at);
  const remainingSeconds = Math.max(0, expiresAt - at);
  const packSeconds = Number(row.pack_minutes) * 60;
  const warning = remainingSeconds > 0 && (remainingSeconds <= 120 || remainingSeconds <= packSeconds * 0.2)
    ? "session_expiring_soon" : remainingSeconds === 0 ? "session_expired" : null;
  return {
    session_id: String(row.id),
    pack_minutes: Number(row.pack_minutes),
    credits: Number(row.credits),
    status: remainingSeconds > 0 && String(row.status) === "active" ? "active" : "expired",
    starts_at: Number(row.starts_at),
    expires_at: expiresAt,
    remaining_seconds: remainingSeconds,
    time_remaining_seconds: remainingSeconds,
    warning,
    warning_message: warning === "session_expiring_soon"
      ? `ZOR session time running out: ${remainingSeconds} seconds left. Extend +10 minutes for ${ZOR_EXTEND.credits} credits without losing the session.`
      : warning === "session_expired" ? "ZOR session expired. Extend within 5 minutes to keep the same token, or buy a new pack." : null,
    extensions_used: Number(row.extensions_used ?? 0),
    extend: { minutes: ZOR_EXTEND.minutes, credits: ZOR_EXTEND.credits, requests_cap: ZOR_EXTEND.requestsCap, bytes_cap: ZOR_EXTEND.bytesCap },
    remaining_minutes: Math.round((remainingSeconds / 60) * 10) / 10,
    requests_used: Number(row.requests_used),
    requests_cap: Number(row.requests_cap),
    requests_remaining: Math.max(0, Number(row.requests_cap) - Number(row.requests_used)),
    bytes_used: Number(row.bytes_used),
    bytes_cap: Number(row.bytes_cap),
    bytes_remaining: Math.max(0, Number(row.bytes_cap) - Number(row.bytes_used)),
    rate_per_minute: ZOR_RATE_PER_MINUTE,
  };
}

export async function buyZorSession(
  env: Env,
  auth: AuthContext,
  input: { minutes?: unknown; idempotency_key?: unknown },
) {
  if (!auth.scopes.includes("tools:run")) throw new OwnerzError("forbidden", "API key cannot run tools", 403);
  const pack = zorPack(input.minutes ?? 10);
  // Reject instead of silently truncating: two keys differing only after
  // char 128 must not collide into one purchase.
  if (input.idempotency_key !== undefined && input.idempotency_key !== null
    && (typeof input.idempotency_key !== "string"
      || input.idempotency_key.length > MAX_ZOR_IDEMPOTENCY_CHARS)) {
    throw new OwnerzError("invalid_input", `idempotency_key must be a string of at most ${MAX_ZOR_IDEMPOTENCY_CHARS} characters`);
  }
  const idempotencyKey = (input.idempotency_key as string | undefined) || null;
  if (idempotencyKey) {
    const existing = await env.DB.prepare(
      "SELECT * FROM zor_sessions WHERE account_id = ? AND idempotency_key = ?",
    ).bind(auth.accountId, idempotencyKey).first<Record<string, unknown>>();
    if (existing) {
      if (Number(existing.pack_minutes) !== pack.minutes) {
        throw new OwnerzError("idempotency_conflict", "Idempotency key was already used for a different pack", 409);
      }
      // Token is shown once and stored only as a hash; a replay cannot
      // re-issue it and never charges again.
      return { ...sessionView(existing), session_token: null, already_purchased: true,
        note: "Session already purchased with this idempotency key; the token was shown once at purchase and is not stored in plaintext." };
    }
  }
  for (const [subject, limit] of [[auth.accountId, ZOR_DAILY_PACK_CAP.account], ["global", ZOR_DAILY_PACK_CAP.global]] as const) {
    const result = await consumeRateLimit(env, { scope: "daily:zor_session", subject, limit, windowSeconds: 86_400 });
    if (!result.allowed) throw new OwnerzError("daily_cap_reached", "ZOR session daily cap reached; try again tomorrow. No credits were charged.", 429);
  }
  const sessionId = id("zor");
  const token = `zor_sess_${randomToken(32)}`;
  const timestamp = now();
  const expiresAt = timestamp + pack.minutes * 60;
  // Charge exactly once: conditional balance debit, conditional API-key
  // spend, ledger entry unique per session. Any failure compensates.
  const debit = await env.DB.prepare(
    "UPDATE accounts SET balance_credits = balance_credits - ?, spent_credits = spent_credits + ? WHERE id = ? AND balance_credits >= ?",
  ).bind(pack.credits, pack.credits, auth.accountId, pack.credits).run();
  if (!debit.meta.changes) {
    const row = await env.DB.prepare("SELECT balance_credits FROM accounts WHERE id = ?")
      .bind(auth.accountId).first<Record<string, number>>();
    throw new OwnerzError("insufficient_balance", "Insufficient Ownerz credits", 402, {
      balance_credits: row ? Number(row.balance_credits) : 0,
      estimated_cost_credits: pack.credits, topup_tool: "create_topup",
    });
  }
  const spendKey = await env.DB.prepare(
    `UPDATE api_keys SET spent_credits = spent_credits + ?
      WHERE id = ? AND revoked_at IS NULL AND expires_at > ? AND spent_credits + ? <= spending_cap_credits`,
  ).bind(pack.credits, auth.apiKeyId, timestamp, pack.credits).run();
  if (!spendKey.meta.changes) {
    await env.DB.prepare(
      "UPDATE accounts SET balance_credits = balance_credits + ?, spent_credits = spent_credits - ? WHERE id = ?",
    ).bind(pack.credits, pack.credits, auth.accountId).run();
    throw new OwnerzError("spending_cap_exceeded", "API key spending cap exceeded", 402);
  }
  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO zor_sessions
           (id, account_id, api_key_id, token_hash, idempotency_key, pack_minutes, credits,
            requests_cap, bytes_cap, starts_at, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(sessionId, auth.accountId, auth.apiKeyId, await tokenHashHex(token), idempotencyKey,
        pack.minutes, pack.credits, pack.requestsCap, pack.bytesCap, timestamp, expiresAt, timestamp),
      env.DB.prepare(
        `INSERT OR IGNORE INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at)
         VALUES (?, ?, 'zor_session', ?, ?, ?)`,
      ).bind(id("led"), auth.accountId, -pack.credits, sessionId, timestamp),
    ]);
  } catch (error) {
    await env.DB.batch([
      env.DB.prepare("UPDATE accounts SET balance_credits = balance_credits + ?, spent_credits = spent_credits - ? WHERE id = ?")
        .bind(pack.credits, pack.credits, auth.accountId),
      env.DB.prepare("UPDATE api_keys SET spent_credits = spent_credits - ? WHERE id = ?").bind(pack.credits, auth.apiKeyId),
    ]);
    throw error;
  }
  const balance = await env.DB.prepare("SELECT balance_credits FROM accounts WHERE id = ?")
    .bind(auth.accountId).first<Record<string, number>>();
  return {
    session_id: sessionId,
    session_token: token,
    pack_minutes: pack.minutes,
    credits: pack.credits,
    usd_reference: pack.credits / 100,
    status: "active",
    starts_at: timestamp,
    expires_at: expiresAt,
    remaining_seconds: pack.minutes * 60,
    time_remaining_seconds: pack.minutes * 60,
    warning: null, warning_message: null, extensions_used: 0,
    extend: { minutes: ZOR_EXTEND.minutes, credits: ZOR_EXTEND.credits, requests_cap: ZOR_EXTEND.requestsCap, bytes_cap: ZOR_EXTEND.bytesCap },
    remaining_minutes: pack.minutes,
    requests_cap: pack.requestsCap,
    requests_remaining: pack.requestsCap,
    bytes_cap: pack.bytesCap,
    bytes_remaining: pack.bytesCap,
    rate_per_minute: ZOR_RATE_PER_MINUTE,
    balance_credits: balance ? Number(balance.balance_credits) : null,
    packs: ZOR_PACKS.map((p) => ({ minutes: p.minutes, credits: p.credits, requests_cap: p.requestsCap, bytes_cap: p.bytesCap })),
    note: "Token shown once; only its SHA-512 hash is stored. Send it as the x-zor-session header or session_token field, never in a URL. Fetches inside the window cost no extra credits; per-request zor_proxy stays 2 credits.",
  };
}

export async function zorSessionStatus(env: Env, auth: AuthContext, token?: string) {
  if (token !== undefined && token !== null && token !== "") {
    boundedSessionToken(token);
    const row = await env.DB.prepare("SELECT * FROM zor_sessions WHERE token_hash IN (?, ?) AND account_id = ?")
      .bind(...await tokenHashCandidates(token), auth.accountId).first<Record<string, unknown>>();
    if (!row) throw new OwnerzError("zor_session_not_found", "ZOR session not found for this account", 404);
    return { session: sessionView(row), packs: ZOR_PACKS };
  }
  const rows = await env.DB.prepare(
    "SELECT * FROM zor_sessions WHERE account_id = ? ORDER BY created_at DESC LIMIT 10",
  ).bind(auth.accountId).all<Record<string, unknown>>();
  return { sessions: rows.results.map((row) => sessionView(row)), packs: ZOR_PACKS };
}

/**
 * Atomically reserve session capacity before any fetch: one request
 * slot and one rate slot (when countRequest) plus a byte reserve of
 * min(reserveCap, bytes remaining), all in one conditional UPDATE.
 * Reserving bytes up front is what makes bytes_cap a hard bound under
 * concurrency; settling after the fetch only refunds the unused part
 * of the reserve. A failed conditional update changes nothing, so the
 * bounded retry below can shrink the reserve to the fresh remainder
 * without double-counting request or rate slots.
 */
async function consumeSession(
  env: Env,
  auth: AuthContext,
  tokenInput: unknown,
  countRequest: boolean,
  reserveCap: number,
) {
  const token = boundedSessionToken(tokenInput);
  const timestamp = now();
  const initial = await env.DB.prepare("SELECT * FROM zor_sessions WHERE token_hash IN (?, ?) AND account_id = ?")
    .bind(...await tokenHashCandidates(token), auth.accountId).first<Record<string, unknown>>();
  if (!initial) throw new OwnerzError("zor_session_not_found", "ZOR session not found for this account", 404);
  let row: Record<string, unknown> = initial;
  const windowStart = Math.floor(timestamp / 60) * 60;

  for (let attempt = 0; attempt < 4; attempt++) {
    if (Number(row.expires_at) <= timestamp || String(row.status) !== "active") {
      throw new OwnerzError("zor_session_expired", "ZOR session expired; extend within 5 minutes or buy a new pack, or use per-request zor_proxy (2 credits)", 410,
        { session: sessionView(row, timestamp) });
    }
    const bytesRemaining = Number(row.bytes_cap) - Number(row.bytes_used);
    if (bytesRemaining <= 0) {
      throw new OwnerzError("zor_bandwidth_exhausted", "ZOR session bandwidth cap reached", 429, { session: sessionView(row, timestamp) });
    }
    const reservedBytes = Math.min(reserveCap, bytesRemaining);
    const consume = countRequest
      ? await env.DB.prepare(
        `UPDATE zor_sessions
            SET requests_used = requests_used + 1,
                bytes_used = bytes_used + ?,
                rate_window_count = CASE WHEN rate_window_start = ? THEN rate_window_count + 1 ELSE 1 END,
                rate_window_start = ?,
                last_used_at = ?
          WHERE id = ? AND status = 'active' AND expires_at > ?
            AND requests_used < requests_cap AND bytes_used <= bytes_cap - ?
            AND (rate_window_start <> ? OR rate_window_count < ?)`,
      ).bind(reservedBytes, windowStart, windowStart, timestamp, String(row.id), timestamp,
        reservedBytes, windowStart, ZOR_RATE_PER_MINUTE).run()
      : await env.DB.prepare(
        `UPDATE zor_sessions
            SET bytes_used = bytes_used + ?, last_used_at = ?
          WHERE id = ? AND status = 'active' AND expires_at > ?
            AND bytes_used <= bytes_cap - ?`,
      ).bind(reservedBytes, timestamp, String(row.id), timestamp, reservedBytes).run();
    if (consume.meta.changes) {
      return { row, bytesRemaining: reservedBytes, reservedBytes, timestamp };
    }
    const fresh = await env.DB.prepare("SELECT * FROM zor_sessions WHERE id = ?")
      .bind(String(row.id)).first<Record<string, unknown>>();
    if (!fresh) throw new OwnerzError("zor_session_not_found", "ZOR session not found for this account", 404);
    const view = sessionView(fresh, timestamp);
    if (Number(fresh.expires_at) <= timestamp || String(fresh.status) !== "active") {
      throw new OwnerzError("zor_session_expired", "ZOR session expired; extend within 5 minutes or buy a new pack, or use per-request zor_proxy (2 credits)", 410,
        { session: view });
    }
    if (view.bytes_remaining <= 0) {
      throw new OwnerzError("zor_bandwidth_exhausted", "ZOR session bandwidth cap reached", 429, { session: view });
    }
    if (countRequest && view.requests_remaining <= 0) {
      throw new OwnerzError("zor_requests_exhausted", "ZOR session limit reached (zor_requests_exhausted); no fetch was made", 429, { session: view });
    }
    if (countRequest && Number(fresh.rate_window_start) === windowStart
      && Number(fresh.rate_window_count) >= ZOR_RATE_PER_MINUTE) {
      throw new OwnerzError("zor_rate_limited", "ZOR session limit reached (zor_rate_limited); no fetch was made", 429, { session: view });
    }
    // Otherwise a concurrent fetch reserved bytes first; retry with the
    // fresh (smaller) remainder.
    row = fresh;
  }
  throw new OwnerzError("zor_rate_limited", "ZOR session is busy with concurrent fetches; retry shortly. No fetch was made", 429,
    { session: sessionView(row, timestamp) });
}

/** Settle a byte reserve: refund the unused part, never charge beyond
 * the reserve, so bytes_used can never exceed bytes_cap. */
async function settleSessionBytes(env: Env, sessionId: string, actualBytes: number, reservedBytes: number) {
  const settled = Math.min(Math.max(0, Math.floor(actualBytes) || 0), reservedBytes);
  await env.DB.prepare(
    "UPDATE zor_sessions SET bytes_used = MAX(0, bytes_used + ?), last_used_at = ? WHERE id = ?",
  ).bind(settled - reservedBytes, now(), sessionId).run();
  const fresh = await env.DB.prepare("SELECT * FROM zor_sessions WHERE id = ?")
    .bind(sessionId).first<Record<string, unknown>>();
  return fresh ? sessionView(fresh) : null;
}

/** Failed fetch: refund the whole byte reserve. The request slot is
 * also returned when one was consumed; the rate slot stays spent so
 * error loops cannot hammer the egress. */
async function refundSessionReserve(
  env: Env,
  sessionId: string,
  reservedBytes: number,
  countRequest: boolean,
) {
  await env.DB.prepare(
    `UPDATE zor_sessions
        SET bytes_used = MAX(0, bytes_used - ?),
            requests_used = MAX(0, requests_used - ?)
      WHERE id = ?`,
  ).bind(reservedBytes, countRequest ? 1 : 0, sessionId).run();
}

export async function zorFetch(
  env: Env,
  auth: AuthContext,
  input: { session_token?: unknown; url?: unknown; max_chars?: unknown },
) {
  // Validate bounded inputs before consuming any session slot.
  const url = boundedZorUrl(input.url);
  if (input.max_chars !== undefined && input.max_chars !== null
    && (typeof input.max_chars === "boolean" || typeof input.max_chars === "object"
      || !Number.isFinite(Number(input.max_chars)))) {
    throw new OwnerzError("invalid_input", "max_chars must be a finite number");
  }
  const { row, reservedBytes } = await consumeSession(env, auth, input.session_token, true, ZOR_FETCH_RESERVE_BYTES);
  try {
    const result = await fetchZorProxy(
      url,
      Number(input.max_chars ?? 20_000),
      reservedBytes,
    );
    const session = await settleSessionBytes(env, String(row.id), Number(result.bytes_read ?? 0), reservedBytes);
    return { ...result, credits_charged: 0, billing: "zor_session", session };
  } catch (error) {
    await refundSessionReserve(env, String(row.id), reservedBytes, true);
    throw error;
  }
}

/** One-click extend: +10 minutes on the same token, priced below a fresh
 * 10-minute pack because the session already exists. Works while active
 * and for a 5-minute grace window after expiry, so running out mid-task
 * never loses the session. Caps grow by the extend allowance; the daily
 * pack cap still applies, so extends cannot bypass tokenomics. */
export async function extendZorSession(env: Env, auth: AuthContext, input: { session_token?: unknown }) {
  if (!auth.scopes.includes("tools:run")) throw new OwnerzError("forbidden", "API key cannot run tools", 403);
  const token = boundedSessionToken(input.session_token);
  const timestamp = now();
  const row = await env.DB.prepare("SELECT * FROM zor_sessions WHERE token_hash IN (?, ?) AND account_id = ?")
    .bind(...await tokenHashCandidates(token), auth.accountId).first<Record<string, unknown>>();
  if (!row) throw new OwnerzError("zor_session_not_found", "ZOR session not found for this account", 404);
  if (Number(row.extensions_used ?? 0) >= ZOR_EXTEND.maxExtensions) {
    throw new OwnerzError("zor_extend_limit", "ZOR session extend limit reached; buy a new pack", 429, { session: sessionView(row, timestamp) });
  }
  if (Number(row.expires_at) + ZOR_EXTEND.graceSeconds <= timestamp) {
    throw new OwnerzError("zor_session_expired", "ZOR session expired beyond the 5-minute extend grace window; buy a new pack", 410,
      { session: sessionView(row, timestamp) });
  }
  for (const [subject, limit] of [[auth.accountId, ZOR_DAILY_PACK_CAP.account], ["global", ZOR_DAILY_PACK_CAP.global]] as const) {
    const result = await consumeRateLimit(env, { scope: "daily:zor_session", subject, limit, windowSeconds: 86_400 });
    if (!result.allowed) throw new OwnerzError("daily_cap_reached", "ZOR session daily cap reached; no credits were charged.", 429);
  }
  const credits = ZOR_EXTEND.credits;
  const debit = await env.DB.prepare(
    "UPDATE accounts SET balance_credits = balance_credits - ?, spent_credits = spent_credits + ? WHERE id = ? AND balance_credits >= ?",
  ).bind(credits, credits, auth.accountId, credits).run();
  if (!debit.meta.changes) throw new OwnerzError("insufficient_balance", "Insufficient Ownerz credits", 402,
    { estimated_cost_credits: credits, topup_tool: "create_topup" });
  const spendKey = await env.DB.prepare(
    `UPDATE api_keys SET spent_credits = spent_credits + ?
      WHERE id = ? AND revoked_at IS NULL AND expires_at > ? AND spent_credits + ? <= spending_cap_credits`,
  ).bind(credits, auth.apiKeyId, timestamp, credits).run();
  if (!spendKey.meta.changes) {
    await env.DB.prepare("UPDATE accounts SET balance_credits = balance_credits + ?, spent_credits = spent_credits - ? WHERE id = ?")
      .bind(credits, credits, auth.accountId).run();
    throw new OwnerzError("spending_cap_exceeded", "API key spending cap exceeded", 402);
  }
  // Expiry computed in SQL from the current row, so concurrent extends
  // each add their full window instead of overwriting the same expiry.
  const update = await env.DB.prepare(
    `UPDATE zor_sessions
        SET expires_at = MAX(?, expires_at) + ?, status = 'active',
            extensions_used = extensions_used + 1,
            requests_cap = requests_cap + ?, bytes_cap = bytes_cap + ?
      WHERE id = ? AND extensions_used < ? AND expires_at + ? > ?`,
  ).bind(timestamp, ZOR_EXTEND.minutes * 60, ZOR_EXTEND.requestsCap, ZOR_EXTEND.bytesCap,
    String(row.id), ZOR_EXTEND.maxExtensions, ZOR_EXTEND.graceSeconds, timestamp).run();
  if (!update.meta.changes) {
    await env.DB.batch([
      env.DB.prepare("UPDATE accounts SET balance_credits = balance_credits + ?, spent_credits = spent_credits - ? WHERE id = ?")
        .bind(credits, credits, auth.accountId),
      env.DB.prepare("UPDATE api_keys SET spent_credits = spent_credits - ? WHERE id = ?").bind(credits, auth.apiKeyId),
    ]);
    throw new OwnerzError("zor_extend_failed", "ZOR session could not be extended; credits refunded", 409);
  }
  // Unique reference per extend: ledger_entries has UNIQUE(kind,
  // reference_id), and concurrent extends read the same extensions_used,
  // so a deterministic extN reference made the second insert throw after
  // the charge and update had already landed.
  await env.DB.prepare(
    `INSERT INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at)
     VALUES (?, ?, 'zor_session_extend', ?, ?, ?)`,
  ).bind(id("led"), auth.accountId, -credits,
    `${String(row.id)}:ext${Number(row.extensions_used ?? 0) + 1}:${randomToken(6)}`, timestamp).run();
  const fresh = await env.DB.prepare("SELECT * FROM zor_sessions WHERE id = ?")
    .bind(String(row.id)).first<Record<string, unknown>>();
  const balance = await env.DB.prepare("SELECT balance_credits FROM accounts WHERE id = ?")
    .bind(auth.accountId).first<Record<string, number>>();
  return {
    extended: true, credits_charged: credits,
    balance_credits: balance ? Number(balance.balance_credits) : null,
    session: fresh ? sessionView(fresh) : null,
    note: "Same session token; no new token issued.",
  };
}

/** ZOR browser view: proxied HTML for the sandboxed iframe in the modal.
 * Consumes one session request plus bandwidth (HTML + inlined CSS).
 * Page scripts/forms are stripped or disabled in transformBrowseHtml;
 * links come back as data-zor-url for the parent to route through this
 * same authenticated endpoint, so navigation never leaves the session
 * and the token never appears in a URL. */
export async function zorBrowse(
  env: Env,
  auth: AuthContext,
  input: { session_token?: unknown; url?: unknown },
) {
  const url = boundedZorUrl(input.url);
  const { row, reservedBytes } = await consumeSession(env, auth, input.session_token, true, ZOR_FETCH_RESERVE_BYTES);
  try {
    const page = await fetchZorRaw(url, {
      maxBodyBytes: reservedBytes,
      accept: "text/html,application/xhtml+xml,text/plain;q=0.9",
      allow: /(text\/html|text\/plain|application\/xhtml)/i,
    });
    let bytes = page.bytes_read;
    const isHtml = /html/i.test(page.content_type);
    const escapedUrl = page.final_url.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
    const rawHtml = isHtml ? page.text
      : `<html><head><title>${escapedUrl}</title></head><body><pre>${page.text.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</pre></body></html>`;
    const transformed = transformBrowseHtml(rawHtml, page.final_url);
    let html = transformed.html;
    for (const [index, cssUrl] of transformed.stylesheets.entries()) {
      let css = "";
      const budget = Math.min(200_000, reservedBytes - bytes);
      if (budget > 0) {
        try {
          const sheet = await fetchZorRaw(cssUrl, { maxBodyBytes: budget, accept: "text/css,*/*;q=0.5", allow: /(text\/css|text\/plain)/i });
          // Inlined CSS must not load network references from the frame.
          css = sanitizeCss(sheet.text).replace(/<\/style/gi, "<\\/style");
          bytes += sheet.bytes_read;
        } catch { css = ""; }
      }
      const replacement = css ? `<style>${css}</style>` : "";
      html = html.replace(`<!--zor-css-${index}-->`, () => replacement);
    }
    const session = await settleSessionBytes(env, String(row.id), bytes, reservedBytes);
    return {
      url: page.url, final_url: page.final_url, status: page.status,
      title: transformed.title, html, images: transformed.images,
      bytes_read: bytes, credits_charged: 0, billing: "zor_session", session,
      limits_note: "Proxied reading browser: page JavaScript stripped, forms disabled, images and CSS proxied through Ownerz. JS-rendered sites show static HTML.",
    };
  } catch (error) {
    await refundSessionReserve(env, String(row.id), reservedBytes, true);
    throw error;
  }
}

/** Proxied image asset for the browser view. Deducts bandwidth only;
 * bounded by the session byte cap and a per-account rate limit. */
export async function zorAsset(
  env: Env,
  auth: AuthContext,
  input: { session_token?: unknown; url?: unknown },
) {
  const url = boundedZorUrl(input.url);
  boundedSessionToken(input.session_token);
  const rate = await consumeRateLimit(env, { scope: "zor_asset_per_account", subject: auth.accountId, limit: 120, windowSeconds: 60 });
  if (!rate.allowed) throw new OwnerzError("zor_rate_limited", "ZOR asset rate limit reached", 429);
  const { row, reservedBytes } = await consumeSession(env, auth, input.session_token, false, ZOR_ASSET_RESERVE_BYTES);
  try {
    const asset = await fetchZorRaw(url, {
      maxBodyBytes: reservedBytes,
      accept: "image/*",
      allow: /^image\//i,
    });
    const session = await settleSessionBytes(env, String(row.id), asset.bytes_read, reservedBytes);
    return { data: asset.data, content_type: asset.content_type, bytes_read: asset.bytes_read, session };
  } catch (error) {
    await refundSessionReserve(env, String(row.id), reservedBytes, false);
    throw error;
  }
}
