import { normalizeStarknetAddressOrNull } from "./payments";
import { rateLimitSubjectHash, recordAuditEvent } from "./security";
import { OwnerzError, type Env } from "./types";
import { NETWORKS_ENABLED, type Network } from "./network";
import { mainnetRailsStatus } from "./mainnet-rails";

/**
 * Core operations guard (mainnet-hardening P0).
 *
 * Kill switches and value caps live HERE, in the core paths shared by
 * HTTP and MCP, never only in HTTP route guards: an MCP agent must obey
 * the same incident brake as the web app. Every spend/intent-creation
 * entry point calls assertRailEnabled (and assertValueCaps where a
 * credit value is known) before any debit, intent, or provider work.
 *
 * Flag keys in operational_flags (migration 0005), most specific wins
 * for the reason code; any blocked key blocks:
 *   global
 *   <rail>                       e.g. topup_public
 *   <rail>:<network>             e.g. topup_public:starknet-sepolia
 *   network:<network>            e.g. network:starknet-mainnet
 *   legacy operation names       tool_execution, topup, trial_key,
 *                                channel_payment (pre-P0 flags keep working)
 * Environment: OWNERZ_KILL_SWITCH=true blocks everything;
 * OWNERZ_DISABLED_OPERATIONS is a comma list of any of the keys above.
 *
 * Mainnet is enabled in src/network.ts. Kill switches and caps
 * are policy gates. Clearing a block does not change deployment.
 */
export type Rail =
  | "tool_execution"
  | "credit_spend"
  | "topup_public"
  | "topup_private"
  | "payment_link"
  | "paid_file_unlock"
  | "soulbound_badge"
  | "channel_payment"
  | "private_channel"
  | "token_gate"
  | "privacy_bridge"
  | "trial_key";

export const RAILS: Rail[] = [
  "tool_execution", "credit_spend", "topup_public", "topup_private",
  "payment_link", "paid_file_unlock", "soulbound_badge", "channel_payment",
  "private_channel", "token_gate", "privacy_bridge", "trial_key",
];

/** Legacy operation flag that also blocks each rail (back-compat). */
const LEGACY_OPERATION: Partial<Record<Rail, string>> = {
  topup_public: "topup",
  topup_private: "topup",
  payment_link: "topup",
  paid_file_unlock: "topup",
  channel_payment: "channel_payment",
  private_channel: "channel_payment",
};

export function railFlagKeys(rail: Rail, network: Network): string[] {
  const keys = ["global", rail, `${rail}:${network}`, `network:${network}`];
  const legacy = LEGACY_OPERATION[rail];
  if (legacy && legacy !== rail) keys.push(legacy, `${legacy}:${network}`);
  return keys;
}

const truthy = (value: string | undefined) =>
  ["1", "true", "yes", "on"].includes((value ?? "").trim().toLowerCase());

export interface OpsEnv extends Env {
  OWNERZ_OPERATOR_TOKEN?: string;
  OWNERZ_ALERTS_ENABLED?: string;
  OWNERZ_ALERT_WEBHOOK_URL?: string;
  OWNERZ_ALERT_WEBHOOK_TOKEN?: string;
  [key: string]: unknown;
}

export function mainnetPrivateTopupEnabled(env: Env): boolean {
  return truthy(env.OWNERZ_MAINNET_PRIVATE_TOPUP_ENABLED);
}

/**
 * Staged rollout gate: new private intents on mainnet stay paused
 * until the current helper version is live there and the operator
 * sets OWNERZ_MAINNET_PRIVATE_TOPUP_ENABLED=true. The code default
 * is paused, so a missing dashboard variable keeps the pause.
 * Sepolia private intents and mainnet public top-up are not
 * affected. Verification and settlement of paid intents never call
 * this gate.
 */
export async function assertMainnetPrivateTopupOpen(
  env: Env,
  network: Network,
  options: { accountId?: string; requestId?: string } = {},
): Promise<void> {
  if (network !== "starknet-mainnet" || mainnetPrivateTopupEnabled(env)) return;
  await recordAuditEvent(env, {
    accountId: options.accountId,
    actorType: options.accountId ? "account" : "anonymous",
    eventType: "operation.denied",
    outcome: "denied",
    requestId: options.requestId,
    subject: "topup_private:starknet-mainnet",
    metadata: { operation: "topup_private", reason_code: "staged_rollout_pause" },
  }).catch(() => undefined);
  throw new OwnerzError(
    "mainnet_private_topup_paused",
    "Private top-up on mainnet is paused during the current upgrade. Public top-up on mainnet and private top-up on Sepolia remain available. No credits were charged.",
    503,
    { operation: "topup_private", network, retryable: true },
  );
}

export async function assertRailEnabled(
  env: Env,
  rail: Rail,
  network: Network,
  options: { accountId?: string; requestId?: string } = {},
): Promise<void> {
  const keys = railFlagKeys(rail, network);
  // Mainnet open: all rails enabled, braked only by kill switches + caps.
  // Private STRK20 checks the configured helper on chain
  // in createPrivateTopup. New mainnet intents also need
  // the staged rollout gate above.
  let reasonCode: string | null = null;
  if (truthy(env.OWNERZ_KILL_SWITCH)) reasonCode = "environment_kill_switch";
  else {
    const disabled = new Set(
      (env.OWNERZ_DISABLED_OPERATIONS ?? "").split(",").map((v) => v.trim()).filter(Boolean),
    );
    if (keys.some((key) => disabled.has(key))) reasonCode = "environment_disabled_operation";
  }
  if (!reasonCode) {
    const placeholders = keys.map(() => "?").join(", ");
    let rows: { results: Record<string, unknown>[] } = { results: [] };
    try {
      rows = await env.DB.prepare(
        `SELECT flag_key, reason_code FROM operational_flags WHERE blocked = 1 AND flag_key IN (${placeholders}) LIMIT 8`,
      ).bind(...keys).all<Record<string, unknown>>();
    } catch (error) {
      // Fail closed: if the kill-switch store cannot be read, value
      // rails stop instead of assuming "not blocked". A pre-migration
      // database missing the table entirely is the only exception
      // (production has run migration 0005; mainnet never excepts).
      const missingTable = /no such table: operational_flags/i
        .test(String((error as Error)?.message ?? error));
      if (!missingTable || network === "starknet-mainnet") {
        reasonCode = "guard_unavailable";
      }
      rows = { results: [] };
    }
    // Only rows for the exact keys asked about can block (a partial or
    // test-double DB must never invent a block for another rail).
    rows = { results: (rows.results ?? []).filter((row) => keys.includes(String(row.flag_key))) };
    if (rows.results.length) {
      // Most specific key wins for the reported reason; a corrupt stored
      // reason still blocks (fail closed) but is never reflected raw.
      const byKey = new Map(rows.results.map((row) => [String(row.flag_key), String(row.reason_code ?? "")]));
      const specific = [...keys].reverse().find((key) => byKey.has(key));
      const stored = specific ? byKey.get(specific)! : "";
      reasonCode = /^[A-Za-z0-9._:@/-]{1,80}$/.test(stored) ? stored : "operational_block";
    }
  }
  if (reasonCode) {
    await recordAuditEvent(env, {
      accountId: options.accountId,
      actorType: options.accountId ? "account" : "anonymous",
      eventType: "operation.denied",
      outcome: "denied",
      requestId: options.requestId,
      subject: `${rail}:${network}`,
      metadata: { operation: rail, reason_code: reasonCode },
    }).catch(() => undefined);
    throw new OwnerzError(
      "operation_disabled",
      "This Ownerz operation is temporarily disabled. No credits were charged.",
      503,
      { operation: rail, rail, network, reason_code: reasonCode, retryable: true },
    );
  }
}

/**
 * Value caps per account/day and global/day, in credits (100 credits ≈ ~USD 1 estimated reference; credits only, no external cash value).
 * Sepolia defaults are deliberately far above current testnet use so
 * they never break legitimate work; they exist to bound a runaway.
 * Mainnet defaults are very low by design and mainnet is open with low caps
 * anyway: raising them is a separate explicit decision with legal
 * review, never a config-only change that opens a rail.
 * Env overrides (bounded integers): OWNERZ_CAP_<NET>_<SCOPE>_DAY_CREDITS
 * with NET = SEPOLIA|MAINNET, SCOPE = ACCOUNT|GLOBAL|INTENT.
 */
export interface ValueCaps {
  accountDayCredits: number;
  globalDayCredits: number;
  perIntentCredits: number;
}

const CAP_DEFAULTS: Record<Network, ValueCaps> = {
  "starknet-sepolia": { accountDayCredits: 2_000_000, globalDayCredits: 20_000_000, perIntentCredits: 100_000 },
  "starknet-mainnet": { accountDayCredits: 2_000, globalDayCredits: 20_000, perIntentCredits: 1_000 },
};

function capOverride(env: Env, name: string, fallback: number): number {
  const raw = (env as unknown as Record<string, unknown>)[name];
  if (typeof raw !== "string" || !/^\d{1,12}$/.test(raw.trim())) return fallback;
  const value = Number(raw.trim());
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

export function valueCapsFor(env: Env, network: Network): ValueCaps {
  const net = network === "starknet-mainnet" ? "MAINNET" : "SEPOLIA";
  const defaults = CAP_DEFAULTS[network];
  return {
    accountDayCredits: capOverride(env, `OWNERZ_CAP_${net}_ACCOUNT_DAY_CREDITS`, defaults.accountDayCredits),
    globalDayCredits: capOverride(env, `OWNERZ_CAP_${net}_GLOBAL_DAY_CREDITS`, defaults.globalDayCredits),
    perIntentCredits: capOverride(env, `OWNERZ_CAP_${net}_INTENT_CREDITS`, defaults.perIntentCredits),
  };
}

const dayStart = (nowSeconds: number) => Math.floor(nowSeconds / 86_400) * 86_400;

/**
 * Enforce value caps before a spend/intent, as conditional counter
 * reservations (account/day and global/day) in rate_limit_buckets:
 * the increment only lands while the counter stays within the cap, so
 * concurrent requests cannot all pass a read-then-write sum check and
 * overshoot. The counter is seeded from today's ledger/intent usage
 * (MAX of counter and observed usage) so pre-existing usage today
 * still counts. A failed downstream step gives the reservation back
 * via releaseValueCapReservation; a completed spend/intent keeps it.
 * Guard-store failures fail closed (a pre-migration database missing
 * the bucket table gets it created, matching migration 0005).
 */
export interface ValueCapInput {
  accountId: string;
  network: Network;
  credits: number;
  kind: "spend" | "intent";
  now?: number;
}

function valueCapScope(input: ValueCapInput, scope: "account" | "global"): string {
  return `valuecap:${input.kind}:${input.network}:${scope}`;
}

async function ensureCapBucketTable(env: Env): Promise<void> {
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS rate_limit_buckets (
       scope TEXT NOT NULL, subject_hash TEXT NOT NULL,
       window_start INTEGER NOT NULL, window_seconds INTEGER NOT NULL,
       count INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL,
       PRIMARY KEY (scope, subject_hash, window_start, window_seconds))`,
  ).bind().run();
}

export async function releaseValueCapReservation(
  env: Env,
  input: ValueCapInput,
): Promise<void> {
  if (!Number.isInteger(input.credits) || input.credits <= 0) return;
  const timestamp = input.now ?? Math.floor(Date.now() / 1000);
  const since = dayStart(timestamp);
  for (const scope of ["account", "global"] as const) {
    const subject = scope === "account" ? input.accountId : "global";
    const subjectHash = await rateLimitSubjectHash(valueCapScope(input, scope), subject, env)
      .catch(() => null);
    if (!subjectHash) continue;
    await env.DB.prepare(
      `UPDATE rate_limit_buckets SET count = MAX(0, count - ?), updated_at = ?
        WHERE scope = ? AND subject_hash = ? AND window_start = ? AND window_seconds = 86400`,
    ).bind(input.credits, timestamp, valueCapScope(input, scope), subjectHash, since)
      .run().catch(() => undefined);
  }
}

export async function assertValueCaps(
  env: Env,
  input: ValueCapInput,
): Promise<void> {
  if (!Number.isInteger(input.credits) || input.credits <= 0) return;
  const caps = valueCapsFor(env, input.network);
  const fail = (scope: string, limit: number): never => {
    throw new OwnerzError(
      "value_cap_exceeded",
      `Daily value cap reached for ${input.network} (${scope}). No credits were charged.`,
      429,
      { network: input.network, scope, limit_credits: limit, retryable: true },
    );
  };
  if (input.credits > caps.perIntentCredits) fail("per_intent", caps.perIntentCredits);
  const timestamp = input.now ?? Math.floor(Date.now() / 1000);
  const since = dayStart(timestamp);
  const usage = async (accountId: string | null): Promise<number> => {
    const row = input.kind === "intent"
      ? await env.DB.prepare(
        `SELECT COALESCE(SUM(credits), 0) AS total FROM payment_intents
          WHERE network = ? AND created_at >= ?
            AND status IN ('pending', 'credited', 'refund_required')
            ${accountId ? "AND account_id = ?" : ""}`,
      ).bind(...(accountId ? [input.network, since, accountId] : [input.network, since]))
        .first<Record<string, unknown>>()
      : await env.DB.prepare(
        `SELECT COALESCE(SUM(-amount_credits), 0) AS total FROM ledger_entries
          WHERE network = ? AND created_at >= ? AND amount_credits < 0 ${accountId ? "AND account_id = ?" : ""}`,
      ).bind(...(accountId ? [input.network, since, accountId] : [input.network, since]))
        .first<Record<string, unknown>>();
    const total = Number(row?.total ?? 0);
    if (!Number.isFinite(total) || total < 0) {
      throw new OwnerzError("value_cap_unavailable",
        "Value cap usage could not be verified. No credits were charged.", 503,
        { network: input.network, retryable: true });
    }
    return total;
  };
  const reserve = async (
    scope: "account" | "global", limit: number,
  ): Promise<boolean> => {
    const subject = scope === "account" ? input.accountId : "global";
    const observed = await usage(scope === "account" ? input.accountId : null);
    if (observed + input.credits > limit && observed >= limit) return false;
    const subjectHash = await rateLimitSubjectHash(valueCapScope(input, scope), subject, env);
    const attempt = () => env.DB.prepare(
      `INSERT INTO rate_limit_buckets
         (scope, subject_hash, window_start, window_seconds, count, updated_at)
       VALUES (?, ?, ?, 86400, ?, ?)
       ON CONFLICT(scope, subject_hash, window_start, window_seconds)
       DO UPDATE SET count = MAX(rate_limit_buckets.count, ?) + ?,
                     updated_at = excluded.updated_at
       WHERE MAX(rate_limit_buckets.count, ?) + ? <= ?
       RETURNING count`,
    ).bind(valueCapScope(input, scope), subjectHash, since,
      observed + input.credits, timestamp,
      observed, input.credits, observed, input.credits, limit)
      .first<Record<string, unknown>>();
    let row: Record<string, unknown> | null;
    try {
      row = await attempt();
    } catch (error) {
      if (!/no such table: rate_limit_buckets/i.test(String((error as Error)?.message ?? error))) {
        throw new OwnerzError("value_cap_unavailable",
          "Value cap guard is unavailable. No credits were charged.", 503,
          { network: input.network, retryable: true });
      }
      await ensureCapBucketTable(env);
      row = await attempt();
    }
    // First reservation of the day seeds from observed usage; the
    // INSERT arm must respect the cap too.
    if (row && Number(row.count) > limit) {
      await env.DB.prepare(
        `UPDATE rate_limit_buckets SET count = MAX(0, count - ?), updated_at = ?
          WHERE scope = ? AND subject_hash = ? AND window_start = ? AND window_seconds = 86400`,
      ).bind(input.credits, timestamp, valueCapScope(input, scope), subjectHash, since)
        .run().catch(() => undefined);
      return false;
    }
    return Boolean(row);
  };
  let accountReserved = false;
  try {
    accountReserved = await reserve("account", caps.accountDayCredits);
    if (!accountReserved) fail("account_day", caps.accountDayCredits);
    if (!(await reserve("global", caps.globalDayCredits))) {
      await releaseValueCapReservation(env, input).catch(() => undefined);
      fail("global_day", caps.globalDayCredits);
    }
  } catch (error) {
    if (accountReserved && !(error instanceof OwnerzError && error.code === "value_cap_exceeded")) {
      await releaseValueCapReservation(env, input).catch(() => undefined);
    }
    // Usage-store failure: fail closed on mainnet; a pre-migration
    // Sepolia database missing the usage table keeps the old bound.
    if (!(error instanceof OwnerzError)
        && /no such table: (payment_intents|ledger_entries)/i
          .test(String((error as Error)?.message ?? error))
        && input.network !== "starknet-mainnet") {
      return;
    }
    if (error instanceof OwnerzError) throw error;
    throw new OwnerzError("value_cap_unavailable",
      "Value cap guard is unavailable. No credits were charged.", 503,
      { network: input.network, retryable: true });
  }
}

/** Operational block + rail/network status for /health and /status. */
export async function operationalStatus(env: Env) {
  const rows = await env.DB.prepare(
    "SELECT flag_key, blocked, reason_code, updated_at FROM operational_flags ORDER BY flag_key LIMIT 100",
  ).all<Record<string, unknown>>().catch(() => ({ results: [] as Record<string, unknown>[] }));
  const blocks = rows.results.map((row) => ({
    flag_key: String(row.flag_key).slice(0, 80),
    blocked: Number(row.blocked) === 1,
    reason_code: String(row.reason_code ?? "").slice(0, 80),
    updated_at: Number(row.updated_at) || 0,
  }));
  const blockedKeys = new Set(blocks.filter((b) => b.blocked).map((b) => b.flag_key));
  const envDisabled = new Set(
    (env.OWNERZ_DISABLED_OPERATIONS ?? "").split(",").map((v) => v.trim()).filter(Boolean),
  );
  const killSwitch = truthy(env.OWNERZ_KILL_SWITCH);
  const railStatus = (rail: Rail, network: Network) =>
    !NETWORKS_ENABLED[network]
      ? "network_disabled"
      : killSwitch || railFlagKeys(rail, network).some((k) => blockedKeys.has(k) || envDisabled.has(k))
        ? "blocked"
        : "enabled";
  return {
    kill_switch: killSwitch,
    operational_blocks: blocks.filter((b) => b.blocked),
    rails: Object.fromEntries(
      (Object.keys(NETWORKS_ENABLED) as Network[]).map((network) => [
        network,
        Object.fromEntries(RAILS.map((rail) => [rail, railStatus(rail, network)])),
      ]),
    ),
    value_caps: Object.fromEntries(
      (Object.keys(NETWORKS_ENABLED) as Network[]).map((network) => [network, valueCapsFor(env, network)]),
    ),
    mainnet_enabled: true,
    mainnet_rails: mainnetRailsStatus(env, valueCapsFor(env, "starknet-mainnet")),
    alerts: alertHookStatus(env),
  };
}

/**
 * Alert hook, env-gated dry-run by default. Without
 * OWNERZ_ALERTS_ENABLED=true AND a valid https OWNERZ_ALERT_WEBHOOK_URL
 * nothing is ever sent; the payload is allowlisted codes only. No
 * webhook is configured in production today, so this is a dry-run
 * wiring proof, not a claim that anyone is paged.
 */
export function alertHookStatus(env: Env) {
  const ops = env as OpsEnv;
  let urlValid = false;
  try {
    const parsed = new URL(String(ops.OWNERZ_ALERT_WEBHOOK_URL ?? ""));
    urlValid = parsed.protocol === "https:" && !parsed.username && !parsed.password && !parsed.hash;
  } catch { urlValid = false; }
  const enabled = ops.OWNERZ_ALERTS_ENABLED === "true";
  return {
    enabled,
    webhook_configured: Boolean(ops.OWNERZ_ALERT_WEBHOOK_URL),
    webhook_url_valid: urlValid,
    mode: enabled && urlValid ? "live" : "dry_run",
  };
}

export async function dispatchOpsAlert(
  env: Env,
  event: string,
  severity: "info" | "warning" | "high" | "critical" = "warning",
): Promise<{ sent: boolean; dry_run: boolean; event: string }> {
  const status = alertHookStatus(env);
  const payload = {
    schema_version: "ownerz.alert.v1",
    service: "ownerz-mcp",
    event: /^[a-z0-9_]{1,64}$/.test(event) ? event : "unknown_event",
    severity,
    environment: /^[A-Za-z0-9._-]{1,32}$/.test(env.OWNERZ_ENVIRONMENT ?? "")
      ? env.OWNERZ_ENVIRONMENT : "unknown",
    occurred_at: new Date().toISOString(),
  };
  if (status.mode !== "live") {
    console.log(JSON.stringify({ level: "alert_dry_run", ...payload }));
    return { sent: false, dry_run: true, event: payload.event };
  }
  const ops = env as OpsEnv;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (ops.OWNERZ_ALERT_WEBHOOK_TOKEN) headers.authorization = `Bearer ${ops.OWNERZ_ALERT_WEBHOOK_TOKEN}`;
  const response = await fetch(String(ops.OWNERZ_ALERT_WEBHOOK_URL), {
    method: "POST", headers, body: JSON.stringify(payload),
    signal: AbortSignal.timeout(5000), redirect: "error",
  }).catch(() => null);
  return { sent: Boolean(response?.ok), dry_run: false, event: payload.event };
}

/**
 * Read-only reconciliation: ledger vs balances vs intents.
 * Checks are invariants that must hold exactly; any failure sets
 * alert=true. It never writes and never auto-blocks: an operator
 * decides, with the kill switch one script call away.
 */
export async function reconciliationReport(env: Env) {
  const one = async (sql: string, ...binds: unknown[]) => {
    const row = await env.DB.prepare(sql).bind(...binds).first<Record<string, unknown>>()
      .catch(() => null);
    return row ?? {};
  };
  const num = (row: Record<string, unknown>, key: string) => {
    const value = Number(row[key] ?? 0);
    return Number.isFinite(value) ? value : 0;
  };
  const checks: Array<{ code: string; ok: boolean; count: number }> = [];
  const add = (code: string, count: number) => checks.push({ code, ok: count === 0, count });

  add("negative_balances", num(await one(
    `SELECT COUNT(*) AS n FROM account_balances
      WHERE available_credits < 0 OR reserved_credits < 0 OR spent_credits < 0`), "n"));
  add("mainnet_negative_balances", num(await one(
    `SELECT COUNT(*) AS n FROM account_balances WHERE network = 'starknet-mainnet'
      AND (available_credits < 0 OR reserved_credits < 0 OR spent_credits < 0)`), "n"));
  add("sepolia_mirror_mismatch", num(await one(
    `SELECT COUNT(*) AS n FROM accounts a
      JOIN account_balances b ON b.account_id = a.id AND b.network = 'starknet-sepolia'
      WHERE a.balance_credits <> b.available_credits
         OR a.reserved_credits <> b.reserved_credits
         OR a.spent_credits <> b.spent_credits`), "n"));
  add("ledger_unknown_network", num(await one(
    `SELECT COUNT(*) AS n FROM ledger_entries
      WHERE network NOT IN ('starknet-sepolia', 'starknet-mainnet')`), "n"));
  add("intents_released_without_tx", num(await one(
    `SELECT COUNT(*) AS n FROM payment_intents
      WHERE released_at IS NOT NULL AND (release_tx_hash IS NULL OR release_tx_hash = '')`), "n"));
  add("intents_refund_required", num(await one(
    `SELECT COUNT(*) AS n FROM payment_intents WHERE status = 'refund_required'`), "n"));
  add("intents_released_not_credited", num(await one(
    `SELECT COUNT(*) AS n FROM payment_intents
      WHERE released_at IS NOT NULL AND status <> 'credited'`), "n"));
  add("jobs_delivered_without_spend_ledger", num(await one(
    `SELECT COUNT(*) AS n FROM jobs j WHERE j.status = 'delivered'
       AND j.quote_credits > 0 AND NOT EXISTS (
         SELECT 1 FROM ledger_entries l WHERE l.kind = 'tool_spend'
           AND l.reference_id = j.id AND l.network = j.network)`), "n"));
  add("jobs_refunded_without_refund_ledger", num(await one(
    `SELECT COUNT(*) AS n FROM jobs j WHERE j.status = 'refunded'
       AND j.quote_credits > 0 AND NOT EXISTS (
         SELECT 1 FROM ledger_entries l WHERE l.kind = 'tool_refund'
           AND l.reference_id = j.id AND l.network = j.network)`), "n"));
  add("intents_release_tx_without_released_at", num(await one(
    `SELECT COUNT(*) AS n FROM payment_intents
      WHERE released_at IS NULL AND release_tx_hash IS NOT NULL AND release_tx_hash <> ''`), "n"));
  const staleSince = Math.floor(Date.now() / 1000) - 900;
  const staleReservations = num(await one(
    `SELECT COUNT(*) AS n FROM jobs WHERE status = 'running' AND updated_at < ?`, staleSince), "n");

  const balances = await env.DB.prepare(
    `SELECT network, COUNT(*) AS accounts, COALESCE(SUM(available_credits),0) AS available,
            COALESCE(SUM(reserved_credits),0) AS reserved, COALESCE(SUM(spent_credits),0) AS spent
       FROM account_balances GROUP BY network LIMIT 4`,
  ).all<Record<string, unknown>>().catch(() => ({ results: [] as Record<string, unknown>[] }));
  const ledger = await env.DB.prepare(
    `SELECT network, COUNT(*) AS entries, COALESCE(SUM(amount_credits),0) AS net_credits
       FROM ledger_entries GROUP BY network LIMIT 4`,
  ).all<Record<string, unknown>>().catch(() => ({ results: [] as Record<string, unknown>[] }));
  const intents = await env.DB.prepare(
    `SELECT network, status, COUNT(*) AS n, COALESCE(SUM(credits),0) AS credits,
            SUM(CASE WHEN released_at IS NOT NULL THEN 1 ELSE 0 END) AS released
       FROM payment_intents GROUP BY network, status LIMIT 40`,
  ).all<Record<string, unknown>>().catch(() => ({ results: [] as Record<string, unknown>[] }));

  const owed = await one(
    `SELECT COUNT(*) AS n, MIN(COALESCE(credited_at, created_at)) AS oldest
       FROM payment_intents WHERE status = 'credited' AND released_at IS NULL`);
  const releaseOwedCount = num(owed, "n");
  const oldestOwed = Number(owed.oldest ?? 0);
  const releaseOwedOldestAgeSeconds = releaseOwedCount && oldestOwed
    ? Math.max(0, Math.floor(Date.now() / 1000) - oldestOwed) : 0;
  const alert = checks.some((check) => !check.ok);
  return {
    ok: !alert,
    alert,
    checked_at: new Date().toISOString(),
    checks,
    stale_reservations_over_15m: staleReservations,
    release_owed_count: releaseOwedCount,
    release_owed_oldest_age_seconds: releaseOwedOldestAgeSeconds,
    balances_by_network: balances.results,
    ledger_by_network: ledger.results,
    intents_by_network_status: intents.results,
    note: "Read-only. Ledger net and balances are reported side by side; welcome/trial grants and pre-ledger history mean they are not expected to be equal. Invariant checks above must be zero.",
  };
}

/**
 * Record an operator escrow release off-chain. The beneficiary must
 * match the intent's stored beneficiary_address exactly (normalized
 * felt comparison); for top-up intents (no payment link) it must also
 * match the configured beneficiary. A mismatch refuses and writes
 * nothing. Recording is exactly-once: replaying the same tx hash is a
 * no-op success, a different tx hash on a released intent conflicts.
 */
export async function recordEscrowRelease(
  env: Env,
  input: { intentId?: string; intentHash?: string; beneficiary: string; txHash: string; dryRun?: boolean },
) {
  const beneficiary = normalizeStarknetAddressOrNull(input.beneficiary);
  if (!beneficiary) throw new OwnerzError("invalid_beneficiary", "beneficiary must be a Starknet address", 400);
  if (!/^0x[0-9a-fA-F]{1,64}$/.test(input.txHash ?? "")) {
    throw new OwnerzError("invalid_tx_hash", "tx_hash must be a felt252 hex hash", 400);
  }
  const intent = input.intentId
    ? await env.DB.prepare("SELECT * FROM payment_intents WHERE id = ?").bind(input.intentId)
      .first<Record<string, unknown>>()
    : input.intentHash
      ? await env.DB.prepare("SELECT * FROM payment_intents WHERE intent_hash = ?").bind(input.intentHash)
        .first<Record<string, unknown>>()
      : null;
  if (!intent) throw new OwnerzError("intent_not_found", "Payment intent not found", 404);
  const storedBeneficiary = normalizeStarknetAddressOrNull(String(intent.beneficiary_address ?? ""));
  if (!storedBeneficiary || storedBeneficiary !== beneficiary) {
    throw new OwnerzError(
      "beneficiary_mismatch",
      "Beneficiary does not match the beneficiary recorded for this intent. Release refused; nothing was written.",
      409, { intent_id: String(intent.id) },
    );
  }
  const isTopup = !intent.payment_link_id;
  if (isTopup) {
    const configured = normalizeStarknetAddressOrNull(intent.network === "starknet-mainnet" ? (env.MAINNET_BENEFICIARY_ADDRESS ?? "") : (env.BENEFICIARY_ADDRESS ?? env.TREASURY_ADDRESS ?? ""));
    if (configured && configured !== beneficiary) {
      throw new OwnerzError(
        "beneficiary_mismatch",
        "Beneficiary does not match the configured Ownerz beneficiary. Release refused; nothing was written.",
        409, { intent_id: String(intent.id) },
      );
    }
  }
  if (String(intent.status) === "refund_required") {
    throw new OwnerzError("refund_required",
      "This intent is a duplicate payment marked refund-required: refund the payer from escrow, never release to the beneficiary. Nothing was written.",
      409, { intent_id: String(intent.id) });
  }
  if (String(intent.status) !== "credited" && !input.dryRun) {
    throw new OwnerzError("intent_not_credited",
      "Escrow release can only be recorded for a credited intent. Verify the payment first; nothing was written.",
      409, { intent_id: String(intent.id) });
  }
  if (intent.released_at) {
    if (String(intent.release_tx_hash ?? "").toLowerCase() === input.txHash.toLowerCase()) {
      return { intent_id: String(intent.id), status: "released", already_recorded: true,
        released_at: Number(intent.released_at), release_tx_hash: String(intent.release_tx_hash) };
    }
    throw new OwnerzError("already_released", "This intent already has a different recorded release.", 409,
      { intent_id: String(intent.id) });
  }
  if (input.dryRun) {
    return { intent_id: String(intent.id), status: "beneficiary_verified", dry_run: true,
      beneficiary_matches: true, already_recorded: false };
  }
  const releasedAt = Math.floor(Date.now() / 1000);
  const update = await env.DB.prepare(
    `UPDATE payment_intents SET released_at = ?, release_tx_hash = ?
      WHERE id = ? AND released_at IS NULL`,
  ).bind(releasedAt, input.txHash, String(intent.id)).run();
  if (!update.meta.changes) {
    throw new OwnerzError("already_released", "This intent was just recorded as released.", 409,
      { intent_id: String(intent.id) });
  }
  await recordAuditEvent(env, {
    actorType: "operator", eventType: "escrow.release_recorded", outcome: "completed",
    subject: String(intent.id), metadata: { operation: "escrow_release" },
  }).catch(() => undefined);
  return { intent_id: String(intent.id), status: "released", already_recorded: false,
    released_at: releasedAt, release_tx_hash: input.txHash };
}

/**
 * Escrow releases owed: credited intents not yet recorded as released.
 * Operator-only surface (the route requires the operator token): it
 * carries beneficiary addresses because the operator release flow needs
 * them, and it never appears in public health output (health carries
 * only the count and oldest age from reconciliationReport).
 *
 * Automation boundary: this report plus scripts/release-escrow.sh is
 * the Sepolia automation path today — an operator/keeper process
 * outside the Worker polls this list, verifies each beneficiary against
 * D1 (record-release dry-run), releases with the operator key held
 * outside Cloudflare, and records the tx. The Worker never holds a
 * fund-moving key. With escrow v2 the same list drives
 * authorize_release (operator) and anyone may then execute_release.
 */
export async function releaseOwedReport(env: Env, limit = 50) {
  const bounded = Math.min(50, Math.max(1, Math.floor(limit) || 50));
  const rows = await env.DB.prepare(
    `SELECT id, intent_hash, network, currency, amount_atomic, credits,
            beneficiary_address, payment_link_id, credited_at, created_at
       FROM payment_intents
      WHERE status = 'credited' AND released_at IS NULL
      ORDER BY COALESCE(credited_at, created_at) ASC LIMIT ?`,
  ).bind(bounded).all<Record<string, unknown>>().catch(() => ({ results: [] as Record<string, unknown>[] }));
  const now = Math.floor(Date.now() / 1000);
  return {
    checked_at: new Date().toISOString(),
    count: rows.results.length,
    limit: bounded,
    release_owed: rows.results.map((row) => ({
      intent_id: String(row.id),
      intent_hash: row.intent_hash ?? null,
      network: row.network ?? "starknet-sepolia",
      currency: row.currency ?? null,
      amount_atomic: row.amount_atomic ?? null,
      credits: Number(row.credits ?? 0),
      beneficiary_address: row.beneficiary_address ?? null,
      kind: row.payment_link_id ? "payment_link_or_unlock" : "topup",
      age_seconds: Math.max(0, now - Number(row.credited_at ?? row.created_at ?? now)),
    })),
    automation: "operator_or_keeper_outside_worker; worker_holds_no_fund_key",
  };
}
