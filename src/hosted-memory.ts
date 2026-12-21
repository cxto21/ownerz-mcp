import { decryptEnvelope, encryptEnvelope, sha256Hex, type MemoryEnvelope } from "./crypto";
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
  const sizeUnits = Math.max(1, Math.ceil(byteSize / 10_240));
  const timeUnits = Math.max(1, Math.ceil(retentionDays / 30));
  return HOSTED_MEMORY.baseCredits + sizeUnits * timeUnits * HOSTED_MEMORY.creditsPer10KbPer30Days;
}

/** Worst-case D1 storage cost in USD for size x time. */
export function hostedMemoryWorstCostUsd(byteSize: number, retentionDays: number): number {
  return (byteSize / 1_000_000_000) * 0.75 * (retentionDays / 30);
}

function retentionDays(value: unknown, options: readonly number[], field = "retention_days"): number {
  const days = Number(value ?? 30);
  if (!options.includes(days)) {
    throw new OwnerzError("invalid_retention", `${field} must be one of ${options.join(", ")} days`);
  }
  return days;
}

interface MemoryPayload { text: string; source: string; tags: string[] }

function payloadOf(input: Record<string, unknown>): MemoryPayload {
  const text = String(input.text ?? "");
  if (!text.trim()) throw new OwnerzError("invalid_input", "text is required");
  if (text.length > HOSTED_MEMORY.maxTextChars) {
    throw new OwnerzError("input_too_large", `text exceeds ${HOSTED_MEMORY.maxTextChars.toLocaleString("en-US")} characters`, 413);
  }
  const source = String(input.source ?? "").slice(0, 200);
  const tagsRaw = Array.isArray(input.tags) ? input.tags.join(",") : String(input.tags ?? "");
  const tags = tagsRaw.split(",").map((t) => t.trim().slice(0, 40)).filter(Boolean).slice(0, 20);
  return { text, source, tags };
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
  const idempotencyKey = String(input.idempotency_key ?? "").slice(0, 128) || null;
  const inputHash = await sha256Hex(JSON.stringify({ payload, days }));
  if (idempotencyKey) {
    const existing = await env.DB.prepare(
      "SELECT * FROM hosted_memories WHERE account_id = ? AND idempotency_key = ?",
    ).bind(auth.accountId, idempotencyKey).first<Record<string, unknown>>();
    if (existing) {
      const stored = JSON.parse(String(existing.ciphertext)) as MemoryEnvelope & { input_hash?: string };
      if (stored.input_hash && stored.input_hash !== inputHash) {
        throw new OwnerzError("idempotency_conflict", "Idempotency key was already used with different input", 409);
      }
      return { ...memoryView(existing), already_stored: true, credits_charged: 0,
        balance_credits: await balanceOf(env, auth.accountId) };
    }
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
    await env.DB.prepare(
      `INSERT INTO hosted_memories
         (id, account_id, api_key_id, idempotency_key, ciphertext, iv, envelope_version,
          byte_size, credits_paid, retention_days, status, created_at, expires_at, grace_until)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
    ).bind(memoryId, auth.accountId, auth.apiKeyId, idempotencyKey,
      JSON.stringify({ ...envelope, input_hash: inputHash }), envelope.iv, envelope.v,
      byteSize, credits, days, timestamp, expiresAt, expiresAt + HOSTED_MEMORY.graceDays * DAY).run();
  } catch (error) {
    await refund(env, auth, credits, "hosted_memory_refund", memoryId, timestamp);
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
  const query = String(input.query ?? "").trim().toLowerCase();
  const memories = [];
  for (const row of rows.results) {
    const view = memoryView(row);
    if (!query) { memories.push(view); continue; }
    const payload = await decryptEnvelope(env, JSON.parse(String(row.ciphertext)) as MemoryEnvelope) as MemoryPayload;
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
  const memoryId = String(input.memory_id ?? "");
  if (memoryId) {
    const row = await env.DB.prepare("SELECT * FROM hosted_memories WHERE id = ? AND account_id = ?")
      .bind(memoryId, auth.accountId).first<Record<string, unknown>>();
    if (!row) throw new OwnerzError("memory_not_found", "Hosted memory not found for this account (it may have expired past grace and been deleted)", 404);
    const payload = await decryptEnvelope(env, JSON.parse(String(row.ciphertext)) as MemoryEnvelope) as MemoryPayload;
    return { ...memoryView(row), text: payload.text, source: payload.source, tags: payload.tags, credits_charged: 0 };
  }
  return listHostedMemories(env, auth, { query: input.query });
}

export async function extendHostedMemory(env: Env, auth: AuthContext, input: Record<string, unknown>) {
  if (!auth.scopes.includes("tools:run")) throw new OwnerzError("forbidden", "API key cannot run tools", 403);
  const memoryId = String(input.memory_id ?? "");
  if (!memoryId) throw new OwnerzError("invalid_input", "memory_id is required");
  const days = retentionDays(input.days ?? input.retention_days, HOSTED_MEMORY.extendOptionsDays, "days");
  const timestamp = now();
  const row = await env.DB.prepare("SELECT * FROM hosted_memories WHERE id = ? AND account_id = ?")
    .bind(memoryId, auth.accountId).first<Record<string, unknown>>();
  if (!row) throw new OwnerzError("memory_not_found", "Hosted memory not found for this account", 404);
  if (Number(row.grace_until) <= timestamp) {
    await cleanupHostedMemories(env, auth.accountId);
    throw new OwnerzError("memory_expired", "Hosted memory expired past its grace period and was deleted; store it again", 410);
  }
  const credits = hostedMemoryCredits(Number(row.byte_size), days);
  await charge(env, auth, credits, "hosted_memory_extend", `${memoryId}:ext${Number(row.extended_count ?? 0) + 1}`, timestamp);
  const newExpiry = Math.max(timestamp, Number(row.expires_at)) + days * DAY;
  const update = await env.DB.prepare(
    `UPDATE hosted_memories
        SET expires_at = ?, grace_until = ?, status = 'active',
            credits_paid = credits_paid + ?, extended_count = extended_count + 1, last_extended_at = ?
      WHERE id = ? AND account_id = ? AND grace_until > ?`,
  ).bind(newExpiry, newExpiry + HOSTED_MEMORY.graceDays * DAY, credits, timestamp,
    memoryId, auth.accountId, timestamp).run();
  if (!update.meta.changes) {
    await refund(env, auth, credits, "hosted_memory_extend_refund", memoryId, timestamp);
    throw new OwnerzError("memory_expired", "Hosted memory could not be extended; credits refunded", 410);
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
  const memoryId = String(input.memory_id ?? "");
  if (!memoryId) throw new OwnerzError("invalid_input", "memory_id is required");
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
