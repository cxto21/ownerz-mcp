import { randomToken, tokenHashCandidates, tokenHashHex } from "./crypto";
import { consumeRateLimit } from "./security";
import { fetchZorProxy, fetchZorRaw } from "./tools/zor-proxy";
import { transformBrowseHtml } from "./zor-browse";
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
  const pack = ZOR_PACKS.find((p) => p.minutes === Number(minutes));
  if (!pack) throw new OwnerzError("invalid_pack", "minutes must be 10, 30, or 60");
  return pack;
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
  const idempotencyKey = String(input.idempotency_key ?? "").slice(0, 128) || null;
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
  if (token) {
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

async function consumeSession(env: Env, auth: AuthContext, token: string, countRequest: boolean) {
  if (!token) throw new OwnerzError("zor_session_required", "session_token is required (buy_zor_session first)", 401);
  const timestamp = now();
  const row = await env.DB.prepare("SELECT * FROM zor_sessions WHERE token_hash IN (?, ?) AND account_id = ?")
    .bind(...await tokenHashCandidates(token), auth.accountId).first<Record<string, unknown>>();
  if (!row) throw new OwnerzError("zor_session_not_found", "ZOR session not found for this account", 404);
  if (Number(row.expires_at) <= timestamp || String(row.status) !== "active") {
    throw new OwnerzError("zor_session_expired", "ZOR session expired; extend within 5 minutes or buy a new pack, or use per-request zor_proxy (2 credits)", 410,
      { session: sessionView(row, timestamp) });
  }
  const bytesRemaining = Number(row.bytes_cap) - Number(row.bytes_used);
  if (bytesRemaining <= 0) {
    throw new OwnerzError("zor_bandwidth_exhausted", "ZOR session bandwidth cap reached", 429, { session: sessionView(row, timestamp) });
  }
  if (!countRequest) return { row, bytesRemaining, timestamp };
  // Atomically consume one request slot and one rate slot before the
  // fetch. The rate window is a fixed 60-second bucket on the session.
  const windowStart = Math.floor(timestamp / 60) * 60;
  const consume = await env.DB.prepare(
    `UPDATE zor_sessions
        SET requests_used = requests_used + 1,
            rate_window_count = CASE WHEN rate_window_start = ? THEN rate_window_count + 1 ELSE 1 END,
            rate_window_start = ?,
            last_used_at = ?
      WHERE id = ? AND status = 'active' AND expires_at > ?
        AND requests_used < requests_cap AND bytes_used < bytes_cap
        AND (rate_window_start <> ? OR rate_window_count < ?)`,
  ).bind(windowStart, windowStart, timestamp, String(row.id), timestamp, windowStart, ZOR_RATE_PER_MINUTE).run();
  if (!consume.meta.changes) {
    const fresh = await env.DB.prepare("SELECT * FROM zor_sessions WHERE id = ?")
      .bind(String(row.id)).first<Record<string, unknown>>();
    const view = fresh ? sessionView(fresh, timestamp) : sessionView(row, timestamp);
    const code = view.requests_remaining <= 0 ? "zor_requests_exhausted"
      : view.bytes_remaining <= 0 ? "zor_bandwidth_exhausted" : "zor_rate_limited";
    throw new OwnerzError(code, `ZOR session limit reached (${code}); no fetch was made`, 429, { session: view });
  }
  return { row, bytesRemaining, timestamp };
}

async function settleSessionBytes(env: Env, sessionId: string, bytes: number) {
  await env.DB.prepare("UPDATE zor_sessions SET bytes_used = bytes_used + ?, last_used_at = ? WHERE id = ?")
    .bind(bytes, now(), sessionId).run();
  const fresh = await env.DB.prepare("SELECT * FROM zor_sessions WHERE id = ?")
    .bind(sessionId).first<Record<string, unknown>>();
  return fresh ? sessionView(fresh) : null;
}

export async function zorFetch(
  env: Env,
  auth: AuthContext,
  input: { session_token?: unknown; url?: unknown; max_chars?: unknown },
) {
  const { row, bytesRemaining } = await consumeSession(env, auth, String(input.session_token ?? ""), true);
  try {
    const result = await fetchZorProxy(
      String(input.url ?? ""),
      Number(input.max_chars ?? 20_000),
      Math.min(1_000_000, bytesRemaining),
    );
    const session = await settleSessionBytes(env, String(row.id), Number(result.bytes_read ?? 0));
    return { ...result, credits_charged: 0, billing: "zor_session", session };
  } catch (error) {
    // A failed fetch returns its request slot; the rate slot stays spent
    // so error loops cannot hammer the egress.
    await env.DB.prepare("UPDATE zor_sessions SET requests_used = MAX(0, requests_used - 1) WHERE id = ?")
      .bind(String(row.id)).run();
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
  const token = String(input.session_token ?? "");
  if (!token) throw new OwnerzError("zor_session_required", "session_token is required", 401);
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
  const newExpiry = Math.max(timestamp, Number(row.expires_at)) + ZOR_EXTEND.minutes * 60;
  const update = await env.DB.prepare(
    `UPDATE zor_sessions
        SET expires_at = ?, status = 'active', extensions_used = extensions_used + 1,
            requests_cap = requests_cap + ?, bytes_cap = bytes_cap + ?
      WHERE id = ? AND extensions_used < ? AND expires_at + ? > ?`,
  ).bind(newExpiry, ZOR_EXTEND.requestsCap, ZOR_EXTEND.bytesCap, String(row.id),
    ZOR_EXTEND.maxExtensions, ZOR_EXTEND.graceSeconds, timestamp).run();
  if (!update.meta.changes) {
    await env.DB.batch([
      env.DB.prepare("UPDATE accounts SET balance_credits = balance_credits + ?, spent_credits = spent_credits - ? WHERE id = ?")
        .bind(credits, credits, auth.accountId),
      env.DB.prepare("UPDATE api_keys SET spent_credits = spent_credits - ? WHERE id = ?").bind(credits, auth.apiKeyId),
    ]);
    throw new OwnerzError("zor_extend_failed", "ZOR session could not be extended; credits refunded", 409);
  }
  await env.DB.prepare(
    `INSERT INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at)
     VALUES (?, ?, 'zor_session_extend', ?, ?, ?)`,
  ).bind(id("led"), auth.accountId, -credits, `${String(row.id)}:ext${Number(row.extensions_used ?? 0) + 1}`, timestamp).run();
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
  const { row, bytesRemaining } = await consumeSession(env, auth, String(input.session_token ?? ""), true);
  try {
    const page = await fetchZorRaw(String(input.url ?? ""), {
      maxBodyBytes: Math.min(1_000_000, bytesRemaining),
      accept: "text/html,application/xhtml+xml,text/plain;q=0.9",
      allow: /(text\/html|text\/plain|application\/xhtml)/i,
    });
    let bytes = page.bytes_read;
    const isHtml = /html/i.test(page.content_type);
    const rawHtml = isHtml ? page.text
      : `<html><head><title>${page.final_url}</title></head><body><pre>${page.text.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</pre></body></html>`;
    const transformed = transformBrowseHtml(rawHtml, page.final_url);
    let html = transformed.html;
    for (const [index, cssUrl] of transformed.stylesheets.entries()) {
      let css = "";
      const budget = Math.min(200_000, bytesRemaining - bytes);
      if (budget > 0) {
        try {
          const sheet = await fetchZorRaw(cssUrl, { maxBodyBytes: budget, accept: "text/css,*/*;q=0.5", allow: /(text\/css|text\/plain)/i });
          css = sheet.text.replace(/<\/style/gi, "<\\/style");
          bytes += sheet.bytes_read;
        } catch { css = ""; }
      }
      html = html.replace(`<!--zor-css-${index}-->`, css ? `<style>${css}</style>` : "");
    }
    const session = await settleSessionBytes(env, String(row.id), bytes);
    return {
      url: page.url, final_url: page.final_url, status: page.status,
      title: transformed.title, html, images: transformed.images,
      bytes_read: bytes, credits_charged: 0, billing: "zor_session", session,
      limits_note: "Proxied reading browser: page JavaScript stripped, forms disabled, images and CSS proxied through Ownerz. JS-rendered sites show static HTML.",
    };
  } catch (error) {
    await env.DB.prepare("UPDATE zor_sessions SET requests_used = MAX(0, requests_used - 1) WHERE id = ?")
      .bind(String(row.id)).run();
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
  const { row, bytesRemaining } = await consumeSession(env, auth, String(input.session_token ?? ""), false);
  const rate = await consumeRateLimit(env, { scope: "zor_asset_per_account", subject: auth.accountId, limit: 120, windowSeconds: 60 });
  if (!rate.allowed) throw new OwnerzError("zor_rate_limited", "ZOR asset rate limit reached", 429);
  const asset = await fetchZorRaw(String(input.url ?? ""), {
    maxBodyBytes: Math.min(2_000_000, bytesRemaining),
    accept: "image/*",
    allow: /^image\//i,
  });
  const session = await settleSessionBytes(env, String(row.id), asset.bytes_read);
  return { data: asset.data, content_type: asset.content_type, bytes_read: asset.bytes_read, session };
}
