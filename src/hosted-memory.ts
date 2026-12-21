import { decryptEnvelope, encryptEnvelope, sha256Hex, sha512Hex, timingSafeEqual, type MemoryEnvelope } from "./crypto";
import { consumeRateLimit } from "./security";
import { OwnerzError, type AuthContext, type Env } from "./types";

// Hosted encrypted Private Brain memories. Local Private Brain stays free
// (user-owned vault, zero Ownerz storage cost). Hosted storage has a real
// cost over time, so it is priced by size x retention, like ZOR time.
//
// Cost basis (Cloudflare list prices, checked 2026-12-19; verify before
// budgeting): D1 storage USD 0.75/GB-month beyond 5 GB included, KV
// USD 0.50/GB-month beyond 1 GB, R2 USD 0.015/GB-month. Worst case here
// is D1: 100 KB kept 365 days costs about USD 0.00009. Price formula:
// 3 credits base + 1 credit per started 10 KB per started 30 days, so
// the smallest 30-day memory is 4 credits (USD 0.04) and a max-size
// 100 KB memory for a year is 3 + 10 x 13 = 133 credits (USD 1.33),
// margin above 99.9% over storage even with the free quota exhausted.
// Account caps bound total hosted bytes so storage can never grow
// unbounded: 5 MB and 500 memories per account.
//
// Honest crypto: AES-256-GCM envelope at rest (fresh data key per
// memory, wrapped by the server master key, versioned so the wrap layer
// can migrate to a hybrid PQC KEM -- PQC-ready envelope, not full PQC).
// The Worker sees plaintext in memory on write and on recall; this is
// not end-to-end encryption. Local remains the zero-upload option.
export const HOSTED_MEMORY = {
  maxTextChars: 100_000,
  maxAccountBytes: 5_000_000,
  maxAccountMemories: 500,
  retentionOptionsDays: [7, 30, 90, 365],
  extendOptionsDays: [30, 90, 365],
  graceDays: 7,
  warnWithinDays: 7,
  baseCredits: 3,
  creditsPer10KbPer30Days: 1,
  dailyCap: { account: 100, global: 2_000 },
} as const;

const now = () => Math.floor(Date.now() / 1000);
const id = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;
const DAY = 86_400;

export function hostedMemoryCredits(byteSize: number, retentionDays: number): number {
  // Fail closed on corrupt size/retention instead of pricing NaN credits.
  if (!Number.isFinite(byteSize) || byteSize < 0 || byteSize > HOSTED_MEMORY.maxAccountBytes
      || !Number.isFinite(retentionDays) || retentionDays < 0 || retentionDays > 3650) {
    throw new OwnerzError("hosted_memory_corrupt", "Hosted memory size or retention is out of bounds", 500);
  }
  const sizeUnits = Math.max(1, Math.ceil(byteSize / 10_240));
  const timeUnits = Math.max(1, Math.ceil(retentionDays / 30));
  return HOSTED_MEMORY.baseCredits + sizeUnits * timeUnits * HOSTED_MEMORY.creditsPer10KbPer30Days;
}

/** Worst-case D1 storage cost in USD for size x time. */
export function hostedMemoryWorstCostUsd(byteSize: number, retentionDays: number): number {
  return (byteSize / 1_000_000_000) * 0.75 * (retentionDays / 30);
}

function retentionDays(value: unknown, options: readonly number[], field = "retention_days"): number {
  if (value !== undefined && value !== null && typeof value !== "number" && typeof value !== "string") {
    throw new OwnerzError("invalid_retention", `${field} must be one of ${options.join(", ")} days`);
  }
  const days = Number(value ?? 30);
  if (!options.includes(days)) {
    throw new OwnerzError("invalid_retention", `${field} must be one of ${options.join(", ")} days`);
  }
  return days;
}

interface MemoryPayload { text: string; source: string; tags: string[] }

function scalarText(value: unknown, field: string): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "object") throw new OwnerzError("invalid_input", `${field} must be a string`);
  return String(value);
}

function payloadOf(input: Record<string, unknown>): MemoryPayload {
  const text = scalarText(input.text, "text");
  if (!text.trim()) throw new OwnerzError("invalid_input", "text is required");
  if (text.length > HOSTED_MEMORY.maxTextChars) {
    throw new OwnerzError("input_too_large", `text exceeds ${HOSTED_MEMORY.maxTextChars.toLocaleString("en-US")} characters`, 413);
  }
  const source = scalarText(input.source, "source").slice(0, 200);
  // Bound tag work before joining/splitting: at most 100 entries, each
  // truncated, so a huge array cannot force a huge intermediate string.
  const tagsRaw = Array.isArray(input.tags)
    ? input.tags.slice(0, 100).map((t) => scalarText(t, "tags").slice(0, 200)).join(",")
    : scalarText(input.tags, "tags").slice(0, 4_000);
  const tags = tagsRaw.split(",").map((t) => t.trim().slice(0, 40)).filter(Boolean).slice(0, 20);
  return { text, source, tags };
}

function memoryIdOf(value: unknown): string {
  const memoryId = scalarText(value, "memory_id");
  if (!memoryId) throw new OwnerzError("invalid_input", "memory_id is required");
  if (memoryId.length > 128) throw new OwnerzError("invalid_input", "memory_id is too long");
  return memoryId;
}

/** Parse a stored envelope; corrupt rows fail closed with a clean error,
 * never a raw SyntaxError/TypeError leaking row internals. */
function parseStoredEnvelope(row: Record<string, unknown>): MemoryEnvelope & { input_hash?: string } {
  try {
    const parsed = JSON.parse(String(row.ciphertext)) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("shape");
    return parsed as MemoryEnvelope & { input_hash?: string };
  } catch {
    throw new OwnerzError("hosted_memory_corrupt", "Stored hosted memory is corrupt and cannot be read", 500);
  }
}

async function decryptStored(env: Env, row: Record<string, unknown>): Promise<MemoryPayload> {
  let payload: unknown;
  try {
    payload = await decryptEnvelope(env, parseStoredEnvelope(row));
  } catch (error) {
    if (error instanceof OwnerzError) throw error;
    throw new OwnerzError("hosted_memory_corrupt", "Stored hosted memory is corrupt and cannot be decrypted", 500);
  }
  const p = payload as Partial<MemoryPayload> | null;
  if (!p || typeof p.text !== "string" || typeof p.source !== "string"
      || !Array.isArray(p.tags) || p.tags.length > 20 || p.tags.some((t) => typeof t !== "string")) {
    throw new OwnerzError("hosted_memory_corrupt", "Stored hosted memory payload is corrupt", 500);
  }
  return p as MemoryPayload;
}

export function quoteHostedMemory(input: Record<string, unknown>) {
  const payload = payloadOf(input);
  const days = retentionDays(input.retention_days, HOSTED_MEMORY.retentionOptionsDays);
  const byteSize = new TextEncoder().encode(JSON.stringify(payload)).length;
  const credits = hostedMemoryCredits(byteSize, days);
  return {
    quote_credits: credits, usd_reference: credits / 100, byte_size: byteSize,
    retention_days: days, grace_days: HOSTED_MEMORY.graceDays,
    pricing: "3 credits base + 1 credit per started 10 KB per started 30 days",
    local_alternative: "Local Private Brain remember is free in your own vault; hosted pays for Ownerz storage time.",
    crypto: "AES-256-GCM envelope at rest, PQC-ready versioned wrap layer (not full PQC). Worker sees plaintext in memory on write/recall; not end-to-end encrypted.",
  };
}

function memoryView(row: Record<string, unknown>, at = now()) {
  for (const field of ["byte_size", "credits_paid", "retention_days", "created_at", "expires_at", "grace_until"]) {
    const value = Number(row[field]);
    if (!Number.isFinite(value) || value < 0) {
      throw new OwnerzError("hosted_memory_corrupt", "Stored hosted memory metadata is corrupt", 500);
    }
  }
  const expiresAt = Number(row.expires_at);
  const graceUntil = Number(row.grace_until);
  const remainingSeconds = Math.max(0, expiresAt - at);
  const retentionSeconds = Math.max(1, expiresAt - Number(row.created_at));
  const status = at < expiresAt ? "active" : at < graceUntil ? "grace" : "expired_pending_delete";
  const expiringSoon = status === "active" &&
    (remainingSeconds <= HOSTED_MEMORY.warnWithinDays * DAY || remainingSeconds <= retentionSeconds * 0.2);
  const warning = status === "grace" ? "memory_in_grace_period"
    : expiringSoon ? "memory_expiring_soon" : null;
  const extendCredits = hostedMemoryCredits(Number(row.byte_size), 30);
  return {
    memory_id: String(row.id),
    status,
    byte_size: Number(row.byte_size),
    credits_paid: Number(row.credits_paid),
    retention_days: Number(row.retention_days),
    created_at: Number(row.created_at),
    expires_at: expiresAt,
    grace_until: graceUntil,
    time_remaining_seconds: remainingSeconds,
    days_remaining: Math.round((remainingSeconds / DAY) * 10) / 10,
    expiring_soon: expiringSoon || status === "grace",
    warning,
    warning_message: status === "grace"
      ? `Hosted memory ${String(row.id)} expired and is in its ${HOSTED_MEMORY.graceDays}-day grace period. Extend now or it will be deleted after ${new Date(graceUntil * 1000).toISOString()}.`
      : expiringSoon
        ? `Hosted memory ${String(row.id)} expires in ${Math.max(1, Math.ceil(remainingSeconds / DAY))} day(s). Extend retention or it will be deleted after the ${HOSTED_MEMORY.graceDays}-day grace period.`
        : null,
    extend: { days: 30, credits: extendCredits, options_days: HOSTED_MEMORY.extendOptionsDays },
    extended_count: Number(row.extended_count ?? 0),
  };
}

function notifications(rows: Record<string, unknown>[], at = now()) {
  return rows.map((row) => memoryView(row, at))
    .filter((view) => view.warning)
    .map((view) => ({
      type: view.warning, memory_id: view.memory_id, status: view.status,
      expires_at: view.expires_at, grace_until: view.grace_until,
      days_remaining: view.days_remaining, message: view.warning_message,
      extend: view.extend,
    }));
}

async function charge(env: Env, auth: AuthContext, credits: number, kind: string, reference: string, timestamp: number) {
  if (!Number.isInteger(credits) || credits <= 0) throw new OwnerzError("hosted_memory_corrupt", "Invalid credit amount", 500);
  const debit = await env.DB.prepare(
    "UPDATE accounts SET balance_credits = balance_credits - ?, spent_credits = spent_credits + ? WHERE id = ? AND balance_credits >= ?",
  ).bind(credits, credits, auth.accountId, credits).run();
  if (!debit.meta.changes) {
    const row = await env.DB.prepare("SELECT balance_credits FROM accounts WHERE id = ?")
      .bind(auth.accountId).first<Record<string, number>>();
    throw new OwnerzError("insufficient_balance", "Insufficient Ownerz credits", 402, {
      balance_credits: row ? Number(row.balance_credits) : 0,
      estimated_cost_credits: credits, topup_tool: "create_topup",
    });
  }
  const spendKey = await env.DB.prepare(
    `UPDATE api_keys SET spent_credits = spent_credits + ?
      WHERE id = ? AND revoked_at IS NULL AND expires_at > ? AND spent_credits + ? <= spending_cap_credits`,
  ).bind(credits, auth.apiKeyId, timestamp, credits).run();
  if (!spendKey.meta.changes) {
    await env.DB.prepare(
      "UPDATE accounts SET balance_credits = balance_credits + ?, spent_credits = spent_credits - ? WHERE id = ?",
    ).bind(credits, credits, auth.accountId).run();
    throw new OwnerzError("spending_cap_exceeded", "API key spending cap exceeded", 402);
  }
  await env.DB.prepare(
    "INSERT INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).bind(id("led"), auth.accountId, kind, -credits, reference, timestamp).run();
}

async function refund(env: Env, auth: AuthContext, credits: number, kind: string, reference: string, timestamp: number) {
  if (!Number.isInteger(credits) || credits <= 0) return;
  await env.DB.batch([
    env.DB.prepare("UPDATE accounts SET balance_credits = balance_credits + ?, spent_credits = spent_credits - ? WHERE id = ?")
      .bind(credits, credits, auth.accountId),
    env.DB.prepare("UPDATE api_keys SET spent_credits = spent_credits - ? WHERE id = ?").bind(credits, auth.apiKeyId),
    env.DB.prepare("INSERT INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(id("led"), auth.accountId, kind, credits, reference, timestamp),
  ]);
}

async function balanceOf(env: Env, accountId: string): Promise<number | null> {
  const row = await env.DB.prepare("SELECT balance_credits FROM accounts WHERE id = ?")
    .bind(accountId).first<Record<string, number>>();
  return row ? Number(row.balance_credits) : null;
}

/** Delete ciphertext past the grace period. Called by the daily cron and
 * opportunistically on list/notifications so warnings never outlive data. */
export async function cleanupHostedMemories(env: Env, accountId?: string): Promise<number> {
  const timestamp = now();
  const result = accountId
    ? await env.DB.prepare("DELETE FROM hosted_memories WHERE account_id = ? AND grace_until <= ?")
      .bind(accountId, timestamp).run()
    : await env.DB.prepare("DELETE FROM hosted_memories WHERE grace_until <= ?").bind(timestamp).run();
  return Number(result.meta.changes ?? 0);
}

export async function rememberHosted(env: Env, auth: AuthContext, input: Record<string, unknown>) {
  if (!auth.scopes.includes("tools:run")) throw new OwnerzError("forbidden", "API key cannot run tools", 403);
  const payload = payloadOf(input);
  const days = retentionDays(input.retention_days, HOSTED_MEMORY.retentionOptionsDays);
  const byteSize = new TextEncoder().encode(JSON.stringify(payload)).length;
  const credits = hostedMemoryCredits(byteSize, days);
  const idempotencyRaw = scalarText(input.idempotency_key, "idempotency_key");
  if (idempotencyRaw.length > 128) throw new OwnerzError("invalid_input", "idempotency_key is too long");
  const idempotencyKey = idempotencyRaw || null;
  // New input commitments are SHA-512; legacy rows carry SHA-256 (64 hex)
  // and are still verified, constant-time, until they expire. A row with
  // no commitment cannot prove same-input replay, so it fails closed.
  const commitment = JSON.stringify({ payload, days });
  const inputHash = await sha512Hex(commitment);
  const replayView = async (existing: Record<string, unknown>) => {
    const stored = parseStoredEnvelope(existing);
    const storedHash = typeof stored.input_hash === "string" ? stored.input_hash : "";
    const expected = storedHash.length === 64 ? await sha256Hex(commitment) : inputHash;
    if (!storedHash || !timingSafeEqual(storedHash, expected)) {
      throw new OwnerzError("idempotency_conflict", "Idempotency key was already used with different input", 409);
    }
    return { ...memoryView(existing), already_stored: true, credits_charged: 0,
      balance_credits: await balanceOf(env, auth.accountId) };
  };
  if (idempotencyKey) {
    const existing = await env.DB.prepare(
      "SELECT * FROM hosted_memories WHERE account_id = ? AND idempotency_key = ?",
    ).bind(auth.accountId, idempotencyKey).first<Record<string, unknown>>();
    if (existing) return replayView(existing);
  }
  const totals = await env.DB.prepare(
    "SELECT COUNT(*) AS n, COALESCE(SUM(byte_size), 0) AS bytes FROM hosted_memories WHERE account_id = ?",
  ).bind(auth.accountId).first<Record<string, number>>();
  if (Number(totals?.n ?? 0) >= HOSTED_MEMORY.maxAccountMemories ||
      Number(totals?.bytes ?? 0) + byteSize > HOSTED_MEMORY.maxAccountBytes) {
    throw new OwnerzError("hosted_memory_cap_reached",
      `Hosted memory account cap reached (${HOSTED_MEMORY.maxAccountMemories} memories / 5 MB). Forget or let memories expire, or use free local Private Brain. No credits were charged.`, 429);
  }
  for (const [subject, limit] of [[auth.accountId, HOSTED_MEMORY.dailyCap.account], ["global", HOSTED_MEMORY.dailyCap.global]] as const) {
    const result = await consumeRateLimit(env, { scope: "daily:hosted_memory", subject, limit, windowSeconds: DAY });
    if (!result.allowed) throw new OwnerzError("daily_cap_reached", "Hosted memory daily cap reached; no credits were charged.", 429);
  }
  const timestamp = now();
  const memoryId = id("mem");
  const expiresAt = timestamp + days * DAY;
  const envelope = await encryptEnvelope(env, payload);
  await charge(env, auth, credits, "hosted_memory", memoryId, timestamp);
  try {
    // Atomic account caps: the count/bytes check and the insert are one
    // statement, so concurrent remembers cannot both pass the pre-check
    // above and overshoot 500 memories / 5 MB.
    const inserted = await env.DB.prepare(
      `INSERT INTO hosted_memories
         (id, account_id, api_key_id, idempotency_key, ciphertext, iv, envelope_version,
          byte_size, credits_paid, retention_days, status, created_at, expires_at, grace_until)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?
        WHERE (SELECT COUNT(*) FROM hosted_memories WHERE account_id = ?) < ?
          AND (SELECT COALESCE(SUM(byte_size), 0) FROM hosted_memories WHERE account_id = ?) + ? <= ?`,
    ).bind(memoryId, auth.accountId, auth.apiKeyId, idempotencyKey,
      JSON.stringify({ ...envelope, input_hash: inputHash }), envelope.iv, envelope.v,
      byteSize, credits, days, timestamp, expiresAt, expiresAt + HOSTED_MEMORY.graceDays * DAY,
      auth.accountId, HOSTED_MEMORY.maxAccountMemories,
      auth.accountId, byteSize, HOSTED_MEMORY.maxAccountBytes).run();
    if (!inserted.meta.changes) {
      await refund(env, auth, credits, "hosted_memory_refund", memoryId, timestamp);
      throw new OwnerzError("hosted_memory_cap_reached",
        `Hosted memory account cap reached (${HOSTED_MEMORY.maxAccountMemories} memories / 5 MB). Forget or let memories expire, or use free local Private Brain. No credits were charged.`, 429);
    }
  } catch (error) {
    if (error instanceof OwnerzError) throw error;
    await refund(env, auth, credits, "hosted_memory_refund", memoryId, timestamp);
    // Concurrent same-key insert won the unique index: replay its row
    // (already refunded) instead of surfacing a raw constraint error.
    if (idempotencyKey) {
      const raced = await env.DB.prepare(
        "SELECT * FROM hosted_memories WHERE account_id = ? AND idempotency_key = ?",
      ).bind(auth.accountId, idempotencyKey).first<Record<string, unknown>>();
      if (raced) return replayView(raced);
    }
    throw error;
  }
  const row = await env.DB.prepare("SELECT * FROM hosted_memories WHERE id = ?")
    .bind(memoryId).first<Record<string, unknown>>();
  return {
    ...(row ? memoryView(row, timestamp) : { memory_id: memoryId }),
    credits_charged: credits, usd_reference: credits / 100,
    balance_credits: await balanceOf(env, auth.accountId),
    crypto: "AES-256-GCM envelope at rest, PQC-ready versioned wrap layer (not full PQC). Worker saw plaintext in memory on write; not end-to-end encrypted.",
    note: `Stored encrypted until expiry, then a ${HOSTED_MEMORY.graceDays}-day grace period with warnings on your account, then deleted. Extend any time to keep it. Local Private Brain remains free.`,
  };
}

export async function listHostedMemories(env: Env, auth: AuthContext, input: { query?: unknown } = {}) {
  await cleanupHostedMemories(env, auth.accountId);
  const rows = await env.DB.prepare(
    "SELECT * FROM hosted_memories WHERE account_id = ? ORDER BY expires_at ASC LIMIT 500",
  ).bind(auth.accountId).all<Record<string, unknown>>();
  const query = scalarText(input.query, "query").trim().toLowerCase();
  if (query.length > 1_000) throw new OwnerzError("invalid_input", "query is too long");
  const memories = [];
  for (const row of rows.results) {
    const view = memoryView(row);
    if (!query) { memories.push(view); continue; }
    let payload: MemoryPayload;
    try {
      payload = await decryptStored(env, row);
    } catch {
      // One corrupt row must not deny search over the rest; surface it as
      // unavailable (fail closed for that memory, never guessed content).
      memories.push({ ...view, unavailable: true });
      continue;
    }
    const haystack = `${payload.text} ${payload.source} ${payload.tags.join(" ")}`.toLowerCase();
    if (haystack.includes(query)) memories.push({ ...view, text: payload.text, source: payload.source, tags: payload.tags });
  }
  const notes = notifications(rows.results);
  return {
    memories, count: memories.length,
    expiring_soon: notes,
    notifications: notes,
    pricing: "3 credits base + 1 credit per started 10 KB per started 30 days; local Private Brain is free.",
  };
}

export async function recallHosted(env: Env, auth: AuthContext, input: { memory_id?: unknown; query?: unknown }) {
  await cleanupHostedMemories(env, auth.accountId);
  const memoryId = scalarText(input.memory_id, "memory_id");
  if (memoryId.length > 128) throw new OwnerzError("invalid_input", "memory_id is too long");
  if (memoryId) {
    const row = await env.DB.prepare("SELECT * FROM hosted_memories WHERE id = ? AND account_id = ?")
      .bind(memoryId, auth.accountId).first<Record<string, unknown>>();
    if (!row) throw new OwnerzError("memory_not_found", "Hosted memory not found for this account (it may have expired past grace and been deleted)", 404);
    const payload = await decryptStored(env, row);
    return { ...memoryView(row), text: payload.text, source: payload.source, tags: payload.tags, credits_charged: 0 };
  }
  return listHostedMemories(env, auth, { query: input.query });
}

export async function extendHostedMemory(env: Env, auth: AuthContext, input: Record<string, unknown>) {
  if (!auth.scopes.includes("tools:run")) throw new OwnerzError("forbidden", "API key cannot run tools", 403);
  const memoryId = memoryIdOf(input.memory_id);
  const days = retentionDays(input.days ?? input.retention_days, HOSTED_MEMORY.extendOptionsDays, "days");
  const timestamp = now();
  const row = await env.DB.prepare("SELECT * FROM hosted_memories WHERE id = ? AND account_id = ?")
    .bind(memoryId, auth.accountId).first<Record<string, unknown>>();
  if (!row) throw new OwnerzError("memory_not_found", "Hosted memory not found for this account", 404);
  if (Number(row.grace_until) <= timestamp) {
    await cleanupHostedMemories(env, auth.accountId);
    throw new OwnerzError("memory_expired", "Hosted memory expired past its grace period and was deleted; store it again", 410);
  }
  const extendedCount = Number(row.extended_count ?? 0);
  if (!Number.isInteger(extendedCount) || extendedCount < 0) {
    throw new OwnerzError("hosted_memory_corrupt", "Stored hosted memory metadata is corrupt", 500);
  }
  const credits = hostedMemoryCredits(Number(row.byte_size), days);
  await charge(env, auth, credits, "hosted_memory_extend", `${memoryId}:ext${extendedCount + 1}`, timestamp);
  // Compare-and-swap on extended_count, expiry computed from the stored
  // value in SQL: a concurrent extend cannot be silently overwritten
  // (paid twice, extended once) -- the loser refunds and may retry.
  const extendSeconds = days * DAY;
  const graceSeconds = HOSTED_MEMORY.graceDays * DAY;
  const update = await env.DB.prepare(
    `UPDATE hosted_memories
        SET expires_at = MAX(?, expires_at) + ?,
            grace_until = MAX(?, expires_at) + ? + ?, status = 'active',
            credits_paid = credits_paid + ?, extended_count = extended_count + 1, last_extended_at = ?
      WHERE id = ? AND account_id = ? AND grace_until > ? AND extended_count = ?`,
  ).bind(timestamp, extendSeconds, timestamp, extendSeconds, graceSeconds,
    credits, timestamp, memoryId, auth.accountId, timestamp, extendedCount).run();
  if (!update.meta.changes) {
    await refund(env, auth, credits, "hosted_memory_extend_refund", memoryId, timestamp);
    throw new OwnerzError("memory_extend_conflict", "Hosted memory changed concurrently or expired; credits refunded, retry the extend", 409);
  }
  const fresh = await env.DB.prepare("SELECT * FROM hosted_memories WHERE id = ?")
    .bind(memoryId).first<Record<string, unknown>>();
  return {
    extended: true, credits_charged: credits, usd_reference: credits / 100,
    balance_credits: await balanceOf(env, auth.accountId),
    memory: fresh ? memoryView(fresh, timestamp) : null,
  };
}

export async function forgetHosted(env: Env, auth: AuthContext, input: { memory_id?: unknown }) {
  const memoryId = memoryIdOf(input.memory_id);
  const result = await env.DB.prepare("DELETE FROM hosted_memories WHERE id = ? AND account_id = ?")
    .bind(memoryId, auth.accountId).run();
  if (!result.meta.changes) throw new OwnerzError("memory_not_found", "Hosted memory not found for this account", 404);
  return { forgotten: memoryId, credits_charged: 0, note: "Ciphertext deleted. Retention already paid is not refunded." };
}

export async function hostedMemoryNotifications(env: Env, auth: AuthContext) {
  await cleanupHostedMemories(env, auth.accountId);
  const rows = await env.DB.prepare(
    "SELECT * FROM hosted_memories WHERE account_id = ? ORDER BY expires_at ASC LIMIT 500",
  ).bind(auth.accountId).all<Record<string, unknown>>();
  const notes = notifications(rows.results);
  return {
    notifications: notes, expiring_soon: notes, count: notes.length,
    total_memories: rows.results.length,
    message: notes.length
      ? `${notes.length} hosted ${notes.length === 1 ? "memory is" : "memories are"} expiring soon or in grace. Extend retention or they will be deleted after the grace period.`
      : "No hosted memories expiring soon.",
  };
}
