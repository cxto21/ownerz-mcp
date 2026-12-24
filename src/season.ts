// Ownerz Season 1: points for using Ownerz (testnet ledger).
//
// Clean-room implementation of the approved Season 1 design. Points are
// a loyalty and reputation record inside Ownerz: they are not a token,
// not an investment, cannot be bought, sold, or transferred, and do not
// promise any future token, airdrop, payment, or profit. This ledger is
// the Starknet Sepolia testnet ledger, separate from credits and from
// any future mainnet season.
//
// Every point is born from one idempotent event row. Caps (season total,
// social+community, daily and weekly social+community) are enforced in
// the same INSERT statement that creates the event, so concurrent or
// retried claims cannot double-award or exceed a cap.
import { randomToken, sha512Hex, timingSafeEqual, toBase64, fromBase64 } from "./crypto";
import { OwnerzError, type AuthContext, type Env } from "./types";
import { privacyHashHex } from "./security";

export const SEASON_ID = "season1";
export const SEASON_NETWORK = "starknet-sepolia";
export const SEASON_TOTAL_CAP = 10_000;
export const SEASON_SOCIAL_COMMUNITY_CAP = 1_500;
export const SEASON_SOCIAL_DAILY_CAP = 30;
export const SEASON_SOCIAL_WEEKLY_CAP = 120;
export const SEASON_DISCOVERY_SEASON_CAP = 30;
export const SEASON_REFERRAL_WEEKLY_CAP = 5;
export const SEASON_REFERRAL_PAID_SEASON_CAP = 20;
export const SEASON_REFERRAL_TOTAL_CAP = 100;
export const SEASON_HISTORY_MAX_LIMIT = 50;

export const SEASON_DISCLAIMER =
  "Points are a loyalty and reputation record inside Ownerz for using " +
  "Ownerz on Starknet Sepolia testnet. They are not a token, not an " +
  "investment, cannot be bought, sold, or transferred, and do not " +
  "promise any future token, airdrop, payment, conversion, or profit. " +
  "Ownerz may use points for tiers, discounts, and access, and may " +
  "change or end the program.";

/**
 * Paid-use evidence for Season 1 (trial spend-wall, plan section 2):
 * a job counts as paid only when it settled on the Season network
 * (Sepolia) AND was funded entirely by paid credits. Trial-funded and
 * mixed-funded jobs never earn paid-use points, and a mainnet job —
 * trial or paid — can never satisfy Sepolia Season evidence. The
 * funding column arrives with migration 0047; on a pre-0047 database
 * the legacy quote>0 check runs, still network-filtered.
 */
async function paidRunExists(
  env: Env,
  accountId: string,
  since?: number,
): Promise<boolean> {
  const sinceClause = since === undefined ? "" : " AND created_at >= ?";
  const binds = since === undefined
    ? [accountId, SEASON_NETWORK]
    : [accountId, SEASON_NETWORK, since];
  try {
    const row = await env.DB.prepare(
      `SELECT id FROM jobs WHERE account_id = ? AND network = ?
         AND status = 'delivered' AND quote_credits > 0
         AND funding = 'paid'${sinceClause} LIMIT 1`,
    ).bind(...binds).first();
    return Boolean(row);
  } catch {
    const row = await env.DB.prepare(
      `SELECT id FROM jobs WHERE account_id = ? AND network = ?
         AND status = 'delivered' AND quote_credits > 0${sinceClause} LIMIT 1`,
    ).bind(...binds).first().catch(() => null);
    return Boolean(row);
  }
}

export type SeasonCategory = "product" | "social" | "community" | "referral";
export type SeasonState = "pending" | "matured" | "clawed_back" | "rejected";

export interface SeasonMission {
  id: string;
  title: string;
  points: number;
  cadence: "daily" | "weekly" | "once";
  category: SeasonCategory;
  proof: string;
  cap: string;
}

export const SEASON_MISSIONS: SeasonMission[] = [
  { id: "discover_free_tool", title: "Use a different free tool", points: 2, cadence: "daily", category: "product", proof: "A settled free tool run today; account at least 7 days old.", cap: "3 tools/day, 30/season" },
  { id: "share_clicks", title: "Share your link and get real clicks", points: 1, cadence: "daily", category: "social", proof: "1 point per 3 unique visitors through your tracked link; your own clicks and known bots do not count.", cap: "5/day" },
  { id: "daily_share", title: "Share your work in a verified post", points: 10, cadence: "daily", category: "social", proof: "Paste the post URL; it must contain your Season 1 code or tracked link and be fetchable so Ownerz can verify it. Original posts only.", cap: "1/day" },
  { id: "weekly_post", title: "Post about a tool you used this week", points: 25, cadence: "weekly", category: "social", proof: "Verified post with your code/link plus a tool run in the last 7 days.", cap: "1/week" },
  { id: "referral_active", title: "Bring someone who uses a tool", points: 10, cadence: "weekly", category: "referral", proof: "A new, distinct account registers with your referral code and settles a tool run. Registration alone earns nothing.", cap: "5/week" },
  { id: "referral_paid", title: "Your referral consumes paid credits", points: 30, cadence: "weekly", category: "referral", proof: "Referred account settles a paid tool run; matures after 14 days.", cap: "20/season" },
  { id: "username_registered", title: "Register a private @username", points: 10, cadence: "once", category: "product", proof: "An active @username on this account.", cap: "Once" },
  { id: "telegram_join", title: "Join the Telegram community and stay a week", points: 25, cadence: "once", category: "community", proof: "Link Telegram, be a group member, and still be a member 7 days later. The bot only checks membership; it does not read your messages.", cap: "Once; Telegram is gated until the group and bot are configured" },
  { id: "telegram_checkin", title: "Daily Telegram check-in", points: 2, cadence: "daily", category: "community", proof: "/checkin to the bot while linked and a group member.", cap: "1/day; gated with Telegram" },
];

const DAY_SECONDS = 86_400;
const nowSeconds = (now?: number) => now ?? Math.floor(Date.now() / 1000);

export function seasonDayKey(now: number): string {
  return new Date(now * 1000).toISOString().slice(0, 10);
}
/** ISO-8601 week key (UTC), e.g. 2026-W52. Mission windows reset on it. */
export function seasonWeekKey(now: number): string {
  const date = new Date(now * 1000);
  const day = (date.getUTCDay() + 6) % 7; // Monday = 0
  date.setUTCDate(date.getUTCDate() - day + 3); // Thursday of this week
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((date.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

interface PointsEventRow {
  id: string; account_id: string; kind: string; category: SeasonCategory;
  points: number; state: SeasonState; idempotency_key: string;
  period_day: string; period_week: string; created_at: number;
  matures_at: number | null; decided_at: number | null;
  decision_reason: string | null;
}

export interface AwardInput {
  accountId: string;
  kind: string;
  category: SeasonCategory;
  points: number;
  idempotencyKey: string;
  state?: "pending" | "matured";
  maturesAt?: number | null;
  evidenceHash?: string | null;
  /** Extra per-kind season cap (e.g. discovery 30/season). */
  kindSeasonCap?: number;
  now?: number;
}

export interface AwardResult {
  awarded: boolean;
  duplicate: boolean;
  event: PointsEventRow;
}

/**
 * Award points exactly once. The INSERT ... SELECT carries every cap as
 * a WHERE condition over pending+matured events, so the cap check and
 * the insert are one statement: no race can slip two awards past a cap,
 * and the UNIQUE idempotency key makes replays return the first event.
 */
export async function awardSeasonPoints(env: Env, input: AwardInput): Promise<AwardResult> {
  const now = nowSeconds(input.now);
  if (!Number.isSafeInteger(input.points) || input.points <= 0 || input.points > SEASON_TOTAL_CAP) {
    throw new OwnerzError("invalid_input", "points must be a positive integer within the season cap");
  }
  if (!/^[a-z][a-z0-9_]{0,63}$/.test(input.kind) || input.idempotencyKey.length < 8 || input.idempotencyKey.length > 200) {
    throw new OwnerzError("invalid_input", "invalid mission kind or idempotency key");
  }
  const social = input.category === "social" || input.category === "community" ? 1 : 0;
  const day = seasonDayKey(now);
  const week = seasonWeekKey(now);
  const id = `pts_${randomToken(12)}`;
  const result = await env.DB.prepare(
    `INSERT OR IGNORE INTO season_points_events
       (id, account_id, season, network, kind, category, points, state,
        idempotency_key, evidence_hash, period_day, period_week,
        created_at, matures_at, decided_at)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
     WHERE
       (SELECT COALESCE(SUM(points), 0) FROM season_points_events
         WHERE account_id = ? AND season = ? AND network = ?
           AND state IN ('pending', 'matured')) + ? <= ?
       AND (? = 0 OR (SELECT COALESCE(SUM(points), 0) FROM season_points_events
         WHERE account_id = ? AND season = ? AND network = ?
           AND category IN ('social', 'community')
           AND state IN ('pending', 'matured')) + ? <= ?)
       AND (? = 0 OR (SELECT COALESCE(SUM(points), 0) FROM season_points_events
         WHERE account_id = ? AND category IN ('social', 'community')
           AND period_day = ? AND state IN ('pending', 'matured')) + ? <= ?)
       AND (? = 0 OR (SELECT COALESCE(SUM(points), 0) FROM season_points_events
         WHERE account_id = ? AND category IN ('social', 'community')
           AND period_week = ? AND state IN ('pending', 'matured')) + ? <= ?)
       AND (? IS NULL OR (SELECT COALESCE(SUM(points), 0) FROM season_points_events
         WHERE account_id = ? AND kind = ? AND season = ?
           AND state IN ('pending', 'matured')) + ? <= ?)`,
  ).bind(
    id, input.accountId, SEASON_ID, SEASON_NETWORK, input.kind, input.category,
    input.points, input.state ?? "matured", input.idempotencyKey,
    input.evidenceHash ?? null, day, week, now, input.maturesAt ?? null,
    input.state === "pending" ? null : now,
    input.accountId, SEASON_ID, SEASON_NETWORK, input.points, SEASON_TOTAL_CAP,
    social, input.accountId, SEASON_ID, SEASON_NETWORK, input.points, SEASON_SOCIAL_COMMUNITY_CAP,
    social, input.accountId, day, input.points, SEASON_SOCIAL_DAILY_CAP,
    social, input.accountId, week, input.points, SEASON_SOCIAL_WEEKLY_CAP,
    input.kindSeasonCap ?? null, input.accountId, input.kind, SEASON_ID,
    input.points, input.kindSeasonCap ?? SEASON_TOTAL_CAP,
  ).run();
  const event = await env.DB.prepare(
    "SELECT * FROM season_points_events WHERE idempotency_key = ?",
  ).bind(input.idempotencyKey).first<PointsEventRow>();
  if (!event) {
    throw new OwnerzError(
      "season_cap_reached",
      "A Season 1 cap would be exceeded (10,000 total; social + community 1,500/season, 30/day, 120/week). Nothing was awarded.",
      409,
    );
  }
  const awarded = Number((result as any)?.meta?.changes ?? 0) > 0;
  return { awarded, duplicate: !awarded, event };
}

/** Mature pending events whose wait is over (referral paid, Telegram join). */
export async function matureSeasonPoints(env: Env, now?: number): Promise<number> {
  const ts = nowSeconds(now);
  // Telegram join only matures while Telegram is configured and the
  // member re-check passes; that path decides it explicitly. Everything
  // else matures on time alone.
  const result = await env.DB.prepare(
    `UPDATE season_points_events SET state = 'matured', decided_at = ?
     WHERE state = 'pending' AND matures_at IS NOT NULL AND matures_at <= ?
       AND kind <> 'telegram_join'`,
  ).bind(ts, ts).run();
  return Number((result as any)?.meta?.changes ?? 0);
}

export async function clawbackSeasonPoints(
  env: Env, idempotencyKey: string, reason: string, now?: number,
): Promise<boolean> {
  const result = await env.DB.prepare(
    `UPDATE season_points_events
     SET state = 'clawed_back', decided_at = ?, decision_reason = ?
     WHERE idempotency_key = ? AND state IN ('pending', 'matured')`,
  ).bind(nowSeconds(now), reason.slice(0, 64), idempotencyKey).run();
  return Number((result as any)?.meta?.changes ?? 0) > 0;
}

async function accountRow(env: Env, accountId: string) {
  return env.DB.prepare("SELECT id, wallet_address, created_at FROM accounts WHERE id = ?")
    .bind(accountId).first<{ id: string; wallet_address: string; created_at: number }>();
}

async function ensureCode(
  env: Env, table: "season_share_links" | "season_referral_codes",
  accountId: string, now: number,
): Promise<string> {
  const existing = await env.DB.prepare(`SELECT code FROM ${table} WHERE account_id = ?`)
    .bind(accountId).first<{ code: string }>();
  if (existing) return existing.code;
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomToken(9).replaceAll("-", "").replaceAll("_", "").slice(0, 12).toLowerCase();
    const insert = table === "season_share_links"
      ? env.DB.prepare(
          "INSERT OR IGNORE INTO season_share_links (code, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
        ).bind(code, accountId, now, now + 365 * DAY_SECONDS)
      : env.DB.prepare(
          "INSERT OR IGNORE INTO season_referral_codes (code, account_id, created_at) VALUES (?, ?, ?)",
        ).bind(code, accountId, now);
    const result = await insert.run();
    if (Number((result as any)?.meta?.changes ?? 0) > 0) return code;
    const raced = await env.DB.prepare(`SELECT code FROM ${table} WHERE account_id = ?`)
      .bind(accountId).first<{ code: string }>();
    if (raced) return raced.code;
  }
  throw new OwnerzError("season_code_unavailable", "Could not allocate a Season 1 code; retry.", 503);
}

/**
 * Product missions derived from settled work. Runs on status reads and
 * is fully idempotent, so reading your points can never farm them:
 * discovery pays once per distinct free tool per UTC day (account at
 * least 7 days old), the username bonus pays once ever.
 */
export async function syncProductMissions(env: Env, accountId: string, now?: number): Promise<void> {
  const ts = nowSeconds(now);
  const account = await accountRow(env, accountId);
  if (!account) return;
  const dayStart = ts - (ts % DAY_SECONDS);
  if (account.created_at <= ts - 7 * DAY_SECONDS) {
    const tools = await env.DB.prepare(
      `SELECT DISTINCT tool_id FROM jobs
       WHERE account_id = ? AND network = ? AND status = 'delivered' AND quote_credits = 0
         AND created_at >= ? AND created_at < ?
       ORDER BY tool_id LIMIT 3`,
    ).bind(accountId, SEASON_NETWORK, dayStart, dayStart + DAY_SECONDS).all<{ tool_id: string }>();
    for (const row of tools.results ?? []) {
      await awardSeasonPoints(env, {
        accountId, kind: "discover_free_tool", category: "product", points: 2,
        idempotencyKey: `${accountId}|${SEASON_ID}|discover|${seasonDayKey(ts)}|${row.tool_id}`,
        kindSeasonCap: SEASON_DISCOVERY_SEASON_CAP, now: ts,
      }).catch((error) => {
        if (!(error instanceof OwnerzError && error.code === "season_cap_reached")) throw error;
      });
    }
  }
  const username = await env.DB.prepare(
    "SELECT username FROM usernames WHERE account_id = ? AND status = 'active' LIMIT 1",
  ).bind(accountId).first<{ username: string }>().catch(() => null);
  if (username) {
    await awardSeasonPoints(env, {
      accountId, kind: "username_registered", category: "product", points: 10,
      idempotencyKey: `${accountId}|${SEASON_ID}|username_registered`, now: ts,
    }).catch((error) => {
      if (!(error instanceof OwnerzError && error.code === "season_cap_reached")) throw error;
    });
  }
}

/**
 * Referral verification: pending -> verified only when the referred
 * account settled a tool run after claiming. Weekly and season caps
 * leave excess referrals pending for a later window instead of paying
 * past the cap. Paid consumption awards 30 pending, maturing in 14 days.
 */
export async function syncReferrals(env: Env, now?: number): Promise<void> {
  const ts = nowSeconds(now);
  const pending = await env.DB.prepare(
    `SELECT r.id, r.referrer_account_id, r.referred_account_id, r.created_at,
            r.status, r.paid_status
     FROM season_referrals r
     WHERE r.status = 'pending' OR r.paid_status IN ('none', 'pending')
     ORDER BY r.created_at ASC LIMIT 100`,
  ).all<any>();
  for (const referral of pending.results ?? []) {
    const freeRun = await env.DB.prepare(
      `SELECT id FROM jobs WHERE account_id = ? AND network = ? AND status = 'delivered'
         AND created_at >= ? LIMIT 1`,
    ).bind(referral.referred_account_id, SEASON_NETWORK, referral.created_at).first();
    if (referral.status === "pending" && freeRun) {
      const weekStart = ts - ((new Date(ts * 1000).getUTCDay() + 6) % 7) * DAY_SECONDS - (ts % DAY_SECONDS);
      const verifiedThisWeek = await env.DB.prepare(
        `SELECT COUNT(*) AS n FROM season_referrals
         WHERE referrer_account_id = ? AND status = 'verified' AND verified_at >= ?`,
      ).bind(referral.referrer_account_id, weekStart).first<{ n: number }>();
      if (Number(verifiedThisWeek?.n ?? 0) < SEASON_REFERRAL_WEEKLY_CAP) {
        const updated = await env.DB.prepare(
          `UPDATE season_referrals SET status = 'verified', verified_at = ?
           WHERE id = ? AND status = 'pending'`,
        ).bind(ts, referral.id).run();
        if (Number((updated as any)?.meta?.changes ?? 0) > 0) {
          await awardSeasonPoints(env, {
            accountId: referral.referrer_account_id, kind: "referral_active",
            category: "referral", points: 10,
            idempotencyKey: `${referral.referrer_account_id}|${SEASON_ID}|referral_active|${referral.id}`,
            now: ts,
          }).catch((error) => {
            if (!(error instanceof OwnerzError && error.code === "season_cap_reached")) throw error;
          });
        }
      }
    }
    if (referral.paid_status === "none") {
      const paidRun = await paidRunExists(
        env, referral.referred_account_id, Number(referral.created_at),
      );
      if (paidRun) {
        const paidCount = await env.DB.prepare(
          `SELECT COUNT(*) AS n FROM season_referrals
           WHERE referrer_account_id = ? AND paid_status IN ('pending', 'verified')`,
        ).bind(referral.referrer_account_id).first<{ n: number }>();
        if (Number(paidCount?.n ?? 0) < SEASON_REFERRAL_PAID_SEASON_CAP) {
          const updated = await env.DB.prepare(
            `UPDATE season_referrals SET paid_status = 'pending', paid_verified_at = ?
             WHERE id = ? AND paid_status = 'none'`,
          ).bind(ts, referral.id).run();
          if (Number((updated as any)?.meta?.changes ?? 0) > 0) {
            await awardSeasonPoints(env, {
              accountId: referral.referrer_account_id, kind: "referral_paid",
              category: "referral", points: 30, state: "pending",
              maturesAt: ts + 14 * DAY_SECONDS,
              idempotencyKey: `${referral.referrer_account_id}|${SEASON_ID}|referral_paid|${referral.id}`,
              now: ts,
            }).catch((error) => {
              if (!(error instanceof OwnerzError && error.code === "season_cap_reached")) throw error;
            });
          }
        }
      }
    }
    if (referral.paid_status === "pending" && ts >= Number(referral.created_at) + 14 * DAY_SECONDS) {
      await env.DB.prepare(
        "UPDATE season_referrals SET paid_status = 'verified' WHERE id = ? AND paid_status = 'pending'",
      ).bind(referral.id).run();
    }
  }
}

export async function claimReferral(
  env: Env, auth: AuthContext, body: Record<string, unknown>, now?: number,
) {
  const ts = nowSeconds(now);
  const code = String(body?.code ?? body?.referral_code ?? "").trim().toLowerCase();
  if (!/^[a-z0-9]{6,24}$/.test(code)) {
    throw new OwnerzError("invalid_input", "Enter a valid referral code.");
  }
  const owner = await env.DB.prepare(
    "SELECT account_id FROM season_referral_codes WHERE code = ?",
  ).bind(code).first<{ account_id: string }>();
  if (!owner) throw new OwnerzError("referral_not_found", "That referral code does not exist.", 404);
  if (owner.account_id === auth.accountId) {
    throw new OwnerzError("self_referral_blocked", "You cannot refer yourself. Self-referrals earn nothing.", 403);
  }
  const referred = await accountRow(env, auth.accountId);
  if (!referred) throw new OwnerzError("account_not_found", "Account not found.", 404);
  if (referred.created_at < ts - 30 * DAY_SECONDS) {
    throw new OwnerzError(
      "referral_window_closed",
      "Referral codes can only be claimed within 30 days of creating your account.",
      409,
    );
  }
  const total = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM season_referrals WHERE referrer_account_id = ? AND status <> 'rejected'",
  ).bind(owner.account_id).first<{ n: number }>();
  if (Number(total?.n ?? 0) >= SEASON_REFERRAL_TOTAL_CAP) {
    throw new OwnerzError("referral_cap_reached", "This referral code reached its Season 1 cap.", 409);
  }
  const id = `ref_${randomToken(12)}`;
  const inserted = await env.DB.prepare(
    `INSERT OR IGNORE INTO season_referrals
       (id, referrer_account_id, referred_account_id, code, status, paid_status, created_at)
     VALUES (?, ?, ?, ?, 'pending', 'none', ?)`,
  ).bind(id, owner.account_id, auth.accountId, code, ts).run();
  if (Number((inserted as any)?.meta?.changes ?? 0) === 0) {
    throw new OwnerzError(
      "referral_already_claimed",
      "This account already claimed a referral code. One referrer per account, ever.",
      409,
    );
  }
  await syncReferrals(env, ts);
  const row = await env.DB.prepare("SELECT status, paid_status FROM season_referrals WHERE id = ?")
    .bind(id).first<{ status: string; paid_status: string }>();
  return {
    referral_id: id, status: row?.status ?? "pending", paid_status: row?.paid_status ?? "none",
    note: "Pending until you settle a tool run; registration alone earns your referrer nothing. Points are loyalty only: no token or profit is promised.",
  };
}

const BOT_UA = /bot|crawler|spider|preview|headless|curl|wget|python-requests/i;

/**
 * Tracked share link click (proof level 1). Unique visitors only:
 * deduped by a daily-salted hash, own clicks and known bots excluded.
 * Every 3 unique clicks in a UTC day award 1 point, capped at 5/day
 * (and by the social daily/weekly/season caps in the ledger insert).
 */
export async function recordShareClick(
  env: Env, code: string, visitor: { ip: string; userAgent: string; accountId?: string | null },
  now?: number,
): Promise<{ counted: boolean; reason: string }> {
  const ts = nowSeconds(now);
  const link = await env.DB.prepare(
    "SELECT code, account_id, expires_at FROM season_share_links WHERE code = ?",
  ).bind(code.toLowerCase()).first<{ code: string; account_id: string; expires_at: number }>();
  if (!link || link.expires_at <= ts) return { counted: false, reason: "unknown_or_expired_link" };
  if (visitor.accountId && visitor.accountId === link.account_id) {
    return { counted: false, reason: "own_click" };
  }
  if (BOT_UA.test(visitor.userAgent.slice(0, 256))) return { counted: false, reason: "bot" };
  const day = seasonDayKey(ts);
  // Keyed HMAC, not a bare hash: IP + UA is low-entropy and a stored
  // SHA-512 would be reversible by dictionary.
  const visitorHash = await privacyHashHex(
    env, "season-click",
    `${day}|${visitor.ip.slice(0, 64)}|${visitor.userAgent.slice(0, 256)}`,
  );
  const inserted = await env.DB.prepare(
    "INSERT OR IGNORE INTO season_share_clicks (link_code, visitor_hash, day, created_at) VALUES (?, ?, ?, ?)",
  ).bind(link.code, visitorHash, day, ts).run();
  if (Number((inserted as any)?.meta?.changes ?? 0) === 0) {
    return { counted: false, reason: "duplicate_visitor_today" };
  }
  const clicks = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM season_share_clicks WHERE link_code = ? AND day = ?",
  ).bind(link.code, day).first<{ n: number }>();
  const earned = Math.min(5, Math.floor(Number(clicks?.n ?? 0) / 3));
  const already = await env.DB.prepare(
    `SELECT COALESCE(SUM(points), 0) AS n FROM season_points_events
     WHERE account_id = ? AND kind = 'share_clicks' AND period_day = ?
       AND state IN ('pending', 'matured')`,
  ).bind(link.account_id, day).first<{ n: number }>();
  const delta = earned - Number(already?.n ?? 0);
  if (delta > 0) {
    await awardSeasonPoints(env, {
      accountId: link.account_id, kind: "share_clicks", category: "social",
      points: delta,
      idempotencyKey: `${link.account_id}|${SEASON_ID}|share_clicks|${day}|${earned}`,
      now: ts,
    }).catch((error) => {
      if (!(error instanceof OwnerzError && error.code === "season_cap_reached")) throw error;
    });
  }
  return { counted: true, reason: "unique_visitor" };
}

const SOCIAL_HOSTS: Record<string, string> = {
  "x.com": "x", "twitter.com": "x", "t.me": "telegram",
  "discord.com": "discord", "instagram.com": "instagram",
};

export type SeasonFetcher = (url: string) => Promise<{ ok: boolean; text: string }>;

/**
 * Social proof (level 2): the post must contain the account's Season 1
 * code or tracked link, and Ownerz must be able to fetch the public
 * post and see it. Unfetchable posts stay pending_verification with no
 * points — a screenshot or a share-button tap never earns. One URL can
 * be claimed once ever; account must be 7+ days old or have a paid run.
 */
export async function submitSocialProof(
  env: Env, auth: AuthContext, body: Record<string, unknown>,
  options: { now?: number; fetcher?: SeasonFetcher; origin?: string } = {},
) {
  const ts = nowSeconds(options.now);
  const kind = body?.kind === "weekly_post" ? "weekly_post" : "daily_share";
  const rawUrl = String(body?.url ?? body?.proof_url ?? "").trim();
  if (rawUrl.length > 512) throw new OwnerzError("invalid_input", "Post URL is too long.");
  let parsed: URL;
  try { parsed = new URL(rawUrl); } catch {
    throw new OwnerzError("invalid_input", "Paste the full public URL of your post.");
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  const provider = SOCIAL_HOSTS[host];
  if (parsed.protocol !== "https:" || !provider) {
    throw new OwnerzError(
      "unsupported_social_proof",
      "Verified posts are accepted from X, Telegram, Discord, and Instagram public URLs. WhatsApp shares earn through tracked-link clicks only.",
    );
  }
  const account = await accountRow(env, auth.accountId);
  if (!account) throw new OwnerzError("account_not_found", "Account not found.", 404);
  if (account.created_at > ts - 7 * DAY_SECONDS) {
    const paid = await paidRunExists(env, auth.accountId);
    if (!paid) {
      throw new OwnerzError(
        "account_too_new",
        "Verified-post missions need an account at least 7 days old or one settled paid tool run. Tracked-link clicks already count.",
        403,
      );
    }
  }
  if (kind === "weekly_post") {
    const used = await env.DB.prepare(
      `SELECT id FROM jobs WHERE account_id = ? AND network = ? AND status = 'delivered'
         AND created_at >= ? LIMIT 1`,
    ).bind(auth.accountId, SEASON_NETWORK, ts - 7 * DAY_SECONDS).first();
    if (!used) {
      throw new OwnerzError(
        "weekly_post_needs_use",
        "The weekly post mission is about a tool you used: settle a tool run in the last 7 days first.",
        409,
      );
    }
  }
  const shareCode = await ensureCode(env, "season_share_links", auth.accountId, ts);
  const seasonCode = `ownz-${shareCode.slice(0, 8)}`;
  const normalized = `${parsed.origin}${parsed.pathname}`.toLowerCase();
  const urlHash = await sha512Hex(`ownerz-season-proof-v1|${normalized}`);
  const existing = await env.DB.prepare(
    "SELECT id, account_id, status FROM season_social_proofs WHERE url_hash = ?",
  ).bind(urlHash).first<{ id: string; account_id: string; status: string }>();
  if (existing) {
    throw new OwnerzError(
      "social_proof_already_claimed",
      existing.account_id === auth.accountId
        ? "You already submitted this post."
        : "This post was already claimed by another account.",
      409,
    );
  }
  const fetcher = options.fetcher ?? (async (url: string) => {
    const response = await fetch(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(8_000),
      headers: { "user-agent": "OwnerzSeasonVerifier/1.0 (+https://ownerz.naiamstudio.com)" },
    });
    const text = (await response.text()).slice(0, 262_144);
    return { ok: response.ok, text };
  });
  let verified = false;
  let evidenceHash: string | null = null;
  try {
    const fetched = await fetcher(parsed.toString());
    const haystack = fetched.text.toLowerCase();
    verified = fetched.ok && (haystack.includes(seasonCode) || haystack.includes(`/s/${shareCode}`));
    if (verified) evidenceHash = await sha512Hex(`ownerz-season-evidence-v1|${urlHash}|${seasonCode}`);
  } catch {
    verified = false;
  }
  const id = `proof_${randomToken(12)}`;
  await env.DB.prepare(
    `INSERT INTO season_social_proofs
       (id, account_id, provider, kind, url, url_hash, evidence_hash, status, created_at, decided_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    id, auth.accountId, provider, kind, normalized, urlHash, evidenceHash,
    verified ? "verified" : "pending_verification", ts, verified ? ts : null,
  ).run();
  if (!verified) {
    return {
      proof_id: id, status: "pending_verification", points_awarded: 0,
      note: `Ownerz could not fetch your code (${seasonCode}) or tracked link in that public post, so no points yet. Make sure the post is public and contains ${seasonCode} or your /s/ link, then submit a new post. Spam, copied text, and bought engagement earn nothing.`,
    };
  }
  const period = kind === "daily_share" ? seasonDayKey(ts) : seasonWeekKey(ts);
  try {
    const award = await awardSeasonPoints(env, {
      accountId: auth.accountId, kind, category: "social",
      points: kind === "daily_share" ? 10 : 25,
      idempotencyKey: `${auth.accountId}|${SEASON_ID}|${kind}|${period}`,
      evidenceHash, now: ts,
    });
    return {
      proof_id: id, status: "verified",
      points_awarded: award.awarded ? award.event.points : 0,
      duplicate: award.duplicate,
      note: award.awarded
        ? "Verified post. Points are loyalty only: no token, conversion, or profit is promised."
        : "Post verified, but this period's mission was already claimed, so no extra points.",
    };
  } catch (error) {
    if (error instanceof OwnerzError && error.code === "season_cap_reached") {
      return {
        proof_id: id, status: "verified", points_awarded: 0,
        note: "Post verified, but a social cap (30/day, 120/week, 1,500/season) is already reached, so no points for this one.",
      };
    }
    throw error;
  }
}

// --- Telegram (gated until Ethan creates the group/bot and loads the
// secrets in Cloudflare; the token never lives in code or chat) ---

export interface TelegramGate {
  configured: boolean;
  status: "gated" | "ready";
  missing: string[];
  note: string;
}

export function telegramGate(env: Env): TelegramGate {
  const missing: string[] = [];
  if (!env.TELEGRAM_BOT_TOKEN) missing.push("TELEGRAM_BOT_TOKEN");
  if (!env.TELEGRAM_WEBHOOK_SECRET) missing.push("TELEGRAM_WEBHOOK_SECRET");
  if (!env.TELEGRAM_GROUP_CHAT_ID) missing.push("TELEGRAM_GROUP_CHAT_ID");
  const configured = missing.length === 0;
  return {
    configured,
    status: configured ? "ready" : "gated",
    missing,
    note: configured
      ? "Telegram community is configured. The bot only checks group membership; it does not read your messages."
      : "Telegram community is gated: the group and bot are not configured yet, so no Telegram points can be earned today. Nothing is promised for waiting.",
  };
}

async function telegramKey(env: Env): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(env.TELEGRAM_WEBHOOK_SECRET ?? "") as BufferSource,
    "HKDF", false, ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "HKDF", hash: "SHA-512",
      salt: new TextEncoder().encode("ownerz-season-telegram-v1") as BufferSource,
      info: new TextEncoder().encode("subject-id-aes-256-gcm") as BufferSource,
    },
    material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  );
}

async function encryptSubject(env: Env, subjectId: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv }, await telegramKey(env),
    new TextEncoder().encode(subjectId) as BufferSource,
  );
  return `${toBase64(iv)}.${toBase64(new Uint8Array(ciphertext))}`;
}

async function decryptSubject(env: Env, stored: string): Promise<string> {
  const [ivB64, dataB64] = stored.split(".");
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(ivB64) as BufferSource },
    await telegramKey(env), fromBase64(dataB64) as BufferSource,
  );
  return new TextDecoder().decode(plain);
}

export type TelegramFetcher = (method: string, payload: Record<string, unknown>) => Promise<any>;

function telegramApi(env: Env, fetcher?: TelegramFetcher): TelegramFetcher {
  return fetcher ?? (async (method, payload) => {
    const response = await fetch(
      `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`,
      {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(payload), signal: AbortSignal.timeout(8_000),
      },
    );
    return response.json().catch(() => ({ ok: false }));
  });
}

export const TELEGRAM_WEBHOOK_URL = "https://ownerz.naiamstudio.com/api/telegram/webhook";
export const TELEGRAM_ALLOWED_UPDATES = ["message", "chat_member"] as const;

function sanitizedWebhookInfo(result: any) {
  const info = result?.result ?? {};
  return {
    webhook_url: typeof info.url === "string" ? info.url.slice(0, 256) : null,
    webhook_url_matches: info.url === TELEGRAM_WEBHOOK_URL,
    pending_update_count: Number.isSafeInteger(info.pending_update_count) ? info.pending_update_count : null,
    allowed_updates: Array.isArray(info.allowed_updates)
      ? info.allowed_updates.filter((u: unknown) => typeof u === "string").slice(0, 8).map((u: string) => u.slice(0, 32))
      : null,
    last_error_date: Number.isSafeInteger(info.last_error_date) ? info.last_error_date : null,
  };
}

/**
 * Safe self-setup: registers exactly the hardcoded Ownerz webhook using
 * only Worker env secrets. It accepts no caller input, so nobody can
 * redirect the bot or learn the token/secret from the response; calling
 * it repeatedly is idempotent. The owner loads the values in Cloudflare
 * and never pastes them anywhere.
 */
export async function setupTelegramWebhook(
  env: Env, options: { fetcher?: TelegramFetcher } = {},
): Promise<{ status: number; payload: Record<string, unknown> }> {
  const gate = telegramGate(env);
  if (!gate.configured) {
    return { status: 503, payload: { ok: false, status: "gated", missing: gate.missing, note: gate.note } };
  }
  const api = telegramApi(env, options.fetcher);
  try {
    const result = await api("setWebhook", {
      url: TELEGRAM_WEBHOOK_URL,
      secret_token: env.TELEGRAM_WEBHOOK_SECRET,
      allowed_updates: [...TELEGRAM_ALLOWED_UPDATES],
    });
    if (result?.ok !== true) {
      return { status: 502, payload: {
        ok: false, status: "telegram_setup_failed",
        telegram_error_code: Number.isSafeInteger(result?.error_code) ? result.error_code : null,
        note: "Telegram rejected setWebhook. Check the bot token secret and that the bot exists; no secret values are shown here.",
      } };
    }
    const info = await api("getWebhookInfo", {}).catch(() => null);
    return { status: 200, payload: {
      ok: true, status: "webhook_registered", webhook_url: TELEGRAM_WEBHOOK_URL,
      allowed_updates: [...TELEGRAM_ALLOWED_UPDATES],
      ...(info?.ok === true ? sanitizedWebhookInfo(info) : {}),
      note: "Webhook registered. Make sure the bot is a group admin with minimal permissions, then link from Season 1.",
    } };
  } catch {
    return { status: 502, payload: {
      ok: false, status: "telegram_setup_failed", telegram_error_code: null,
      note: "Telegram could not be reached. Retry once; no secret values are shown here.",
    } };
  }
}

/** getWebhookInfo equivalent without secrets: config gate + sanitized info. */
export async function telegramSetupStatus(
  env: Env, options: { fetcher?: TelegramFetcher } = {},
): Promise<{ status: number; payload: Record<string, unknown> }> {
  const gate = telegramGate(env);
  if (!gate.configured) {
    return { status: 503, payload: { ok: false, status: "gated", missing: gate.missing, note: gate.note } };
  }
  try {
    const info = await telegramApi(env, options.fetcher)("getWebhookInfo", {});
    if (info?.ok !== true) {
      return { status: 502, payload: { ok: false, status: "telegram_unreachable",
        telegram_error_code: Number.isSafeInteger(info?.error_code) ? info.error_code : null } };
    }
    return { status: 200, payload: { ok: true, status: "ready", ...sanitizedWebhookInfo(info) } };
  } catch {
    return { status: 502, payload: { ok: false, status: "telegram_unreachable", telegram_error_code: null } };
  }
}

async function telegramIsMember(env: Env, subjectId: string, fetcher?: TelegramFetcher): Promise<boolean> {
  const result = await telegramApi(env, fetcher)("getChatMember", {
    chat_id: env.TELEGRAM_GROUP_CHAT_ID, user_id: Number(subjectId),
  });
  const status = result?.result?.status;
  return result?.ok === true && ["member", "administrator", "creator"].includes(status);
}

export async function createTelegramLinkCode(env: Env, auth: AuthContext, now?: number) {
  const gate = telegramGate(env);
  if (!gate.configured) {
    return { status: "gated" as const, missing: gate.missing, note: gate.note };
  }
  const ts = nowSeconds(now);
  const code = randomToken(16);
  await env.DB.prepare(
    `INSERT INTO season_link_codes (code_hash, account_id, provider, expires_at, used_at, created_at)
     VALUES (?, ?, 'telegram', ?, NULL, ?)`,
  ).bind(await sha512Hex(`ownerz-season-link-v1|${code}`), auth.accountId, ts + 600, ts).run();
  return {
    status: "ready" as const,
    code,
    expires_at: ts + 600,
    deep_link: env.TELEGRAM_BOT_USERNAME
      ? `https://t.me/${env.TELEGRAM_BOT_USERNAME}?start=link_${code}`
      : null,
    note: "Open the bot in a private chat and send /start with this code within 10 minutes, then confirm the link here. The bot only checks group membership; it does not read your messages.",
  };
}

export async function confirmTelegramLink(
  env: Env, auth: AuthContext, body: Record<string, unknown>,
  options: { now?: number; fetcher?: TelegramFetcher } = {},
) {
  const gate = telegramGate(env);
  if (!gate.configured) return { status: "gated" as const, missing: gate.missing, note: gate.note };
  const ts = nowSeconds(options.now);
  const link = await env.DB.prepare(
    `SELECT subject_hash, subject_enc, status FROM season_social_links
     WHERE account_id = ? AND provider = 'telegram'`,
  ).bind(auth.accountId).first<any>();
  if (!link) {
    throw new OwnerzError("telegram_link_not_started", "Start the link from the bot first, then confirm here.", 409);
  }
  if (body?.confirm !== true) {
    await env.DB.prepare(
      "DELETE FROM season_social_links WHERE account_id = ? AND provider = 'telegram' AND status = 'pending'",
    ).bind(auth.accountId).run();
    return { status: "rejected" as const, note: "Link rejected. Nothing was linked." };
  }
  if (link.status === "pending") {
    await env.DB.prepare(
      `UPDATE season_social_links SET status = 'active', linked_at = ?
       WHERE account_id = ? AND provider = 'telegram' AND status = 'pending'`,
    ).bind(ts, auth.accountId).run();
  }
  const subjectId = link.subject_enc ? await decryptSubject(env, link.subject_enc) : null;
  const member = subjectId ? await telegramIsMember(env, subjectId, options.fetcher) : false;
  let joinPoints = 0;
  if (member) {
    const award = await awardSeasonPoints(env, {
      accountId: auth.accountId, kind: "telegram_join", category: "community",
      points: 25, state: "pending", maturesAt: ts + 7 * DAY_SECONDS,
      idempotencyKey: `${auth.accountId}|${SEASON_ID}|telegram_join`, now: ts,
    }).catch((error) => {
      if (error instanceof OwnerzError && error.code === "season_cap_reached") return null;
      throw error;
    });
    joinPoints = award?.awarded ? 25 : 0;
  }
  return {
    status: "active" as const, group_member: member, join_points_pending: joinPoints,
    note: member
      ? "Linked and in the group. 25 points mature after 7 days if you are still a member."
      : "Linked. Join the group, then confirm again to start the 7-day join mission.",
  };
}

/** Decide due telegram_join events by re-checking membership (truth at claim). */
export async function decideTelegramJoins(
  env: Env, options: { now?: number; fetcher?: TelegramFetcher } = {},
): Promise<void> {
  if (!telegramGate(env).configured) return;
  const ts = nowSeconds(options.now);
  const due = await env.DB.prepare(
    `SELECT id, account_id FROM season_points_events
     WHERE kind = 'telegram_join' AND state = 'pending'
       AND matures_at IS NOT NULL AND matures_at <= ? LIMIT 50`,
  ).bind(ts).all<{ id: string; account_id: string }>();
  for (const event of due.results ?? []) {
    const link = await env.DB.prepare(
      `SELECT subject_enc, status FROM season_social_links
       WHERE account_id = ? AND provider = 'telegram'`,
    ).bind(event.account_id).first<any>();
    const subjectId = link?.status === "active" && link.subject_enc
      ? await decryptSubject(env, link.subject_enc).catch(() => null) : null;
    const member = subjectId ? await telegramIsMember(env, subjectId, options.fetcher) : false;
    await env.DB.prepare(
      `UPDATE season_points_events
       SET state = ?, decided_at = ?, decision_reason = ?
       WHERE id = ? AND state = 'pending'`,
    ).bind(
      member ? "matured" : "clawed_back", ts,
      member ? "still_member_after_7d" : "left_before_maturity", event.id,
    ).run();
  }
}

/**
 * Telegram webhook. Gated (503, explicit status) until the bot token,
 * webhook secret, and group chat id are loaded as Worker secrets/vars.
 * When configured: constant-time secret check, update_id dedupe,
 * allowlisted commands, membership truth via getChatMember at claim.
 */
export async function telegramWebhook(
  env: Env, request: Request, body: Record<string, any>,
  options: { now?: number; fetcher?: TelegramFetcher } = {},
): Promise<{ status: number; payload: Record<string, unknown> }> {
  const gate = telegramGate(env);
  if (!gate.configured) {
    return { status: 503, payload: { ok: false, status: "gated", missing: gate.missing, note: gate.note } };
  }
  const presented = request.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (!timingSafeEqual(presented, env.TELEGRAM_WEBHOOK_SECRET ?? "")) {
    return { status: 401, payload: { ok: false, status: "unauthorized" } };
  }
  const ts = nowSeconds(options.now);
  const updateId = Number(body?.update_id);
  if (!Number.isSafeInteger(updateId) || updateId < 0) {
    return { status: 400, payload: { ok: false, status: "invalid_update" } };
  }
  const inserted = await env.DB.prepare(
    "INSERT OR IGNORE INTO season_telegram_updates (update_id, processed_at) VALUES (?, ?)",
  ).bind(updateId, ts).run();
  if (Number((inserted as any)?.meta?.changes ?? 0) === 0) {
    return { status: 200, payload: { ok: true, status: "duplicate_update" } };
  }
  const api = telegramApi(env, options.fetcher);
  const message = body?.message;
  const fromId = message?.from?.id;
  const chatId = message?.chat?.id;
  const text = typeof message?.text === "string" ? message.text.slice(0, 512) : "";
  const reply = async (replyText: string) => {
    if (chatId !== undefined) await api("sendMessage", { chat_id: chatId, text: replyText }).catch(() => null);
  };
  if (fromId === undefined || !text.startsWith("/")) {
    return { status: 200, payload: { ok: true, status: "ignored" } };
  }
  const subjectId = String(fromId);
  const subjectHash = await sha512Hex(`ownerz-season-subject-v1|telegram|${subjectId}`);
  const [command, arg] = text.split(/\s+/, 2);
  if (command === "/start" && arg?.startsWith("link_")) {
    const codeHash = await sha512Hex(`ownerz-season-link-v1|${arg.slice(5)}`);
    const code = await env.DB.prepare(
      `SELECT account_id, expires_at, used_at FROM season_link_codes
       WHERE code_hash = ? AND provider = 'telegram'`,
    ).bind(codeHash).first<any>();
    if (!code || code.used_at || code.expires_at <= ts) {
      await reply("That link code is invalid or expired. Generate a new one in Ownerz Season 1.");
      return { status: 200, payload: { ok: true, status: "link_code_invalid" } };
    }
    const taken = await env.DB.prepare(
      "SELECT account_id FROM season_social_links WHERE provider = 'telegram' AND subject_hash = ? AND status <> 'unlinked'",
    ).bind(subjectHash).first<any>();
    if (taken && taken.account_id !== code.account_id) {
      await reply("This Telegram account is already linked to another Ownerz account.");
      return { status: 200, payload: { ok: true, status: "already_linked_elsewhere" } };
    }
    await env.DB.prepare(
      "UPDATE season_link_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL",
    ).bind(ts, codeHash).run();
    await env.DB.prepare(
      `INSERT INTO season_social_links
         (account_id, provider, subject_hash, subject_enc, status, linked_at)
       VALUES (?, 'telegram', ?, ?, 'pending', ?)
       ON CONFLICT(account_id, provider) DO UPDATE SET
         subject_hash = excluded.subject_hash, subject_enc = excluded.subject_enc,
         status = 'pending', linked_at = excluded.linked_at, unlinked_at = NULL`,
    ).bind(code.account_id, subjectHash, await encryptSubject(env, subjectId), ts).run();
    await reply("Almost linked. Confirm the link in Ownerz Season 1 to finish. The bot only checks group membership; it does not read your messages.");
    return { status: 200, payload: { ok: true, status: "link_pending_confirmation" } };
  }
  const link = await env.DB.prepare(
    `SELECT account_id, status FROM season_social_links
     WHERE provider = 'telegram' AND subject_hash = ?`,
  ).bind(subjectHash).first<any>();
  if (command === "/checkin") {
    if (!link || link.status !== "active") {
      await reply("Link your Ownerz account first from Season 1 in the app.");
      return { status: 200, payload: { ok: true, status: "not_linked" } };
    }
    const member = await telegramIsMember(env, subjectId, options.fetcher);
    if (!member) {
      await reply("Join the Ownerz group first; check-in needs group membership.");
      return { status: 200, payload: { ok: true, status: "not_member" } };
    }
    const award = await awardSeasonPoints(env, {
      accountId: link.account_id, kind: "telegram_checkin", category: "community",
      points: 2,
      idempotencyKey: `${link.account_id}|${SEASON_ID}|telegram_checkin|${seasonDayKey(ts)}`,
      now: ts,
    }).catch((error) => {
      if (error instanceof OwnerzError && error.code === "season_cap_reached") return null;
      throw error;
    });
    await reply(award?.awarded ? "+2 Season 1 points. See you tomorrow." : "Already checked in today (or a social cap is reached).");
    return { status: 200, payload: { ok: true, status: award?.awarded ? "checked_in" : "already_checked_in" } };
  }
  if (command === "/points" || command === "/missions" || command === "/help" || command === "/start") {
    await reply(
      "Ownerz Season 1: points for using Ownerz on testnet. Loyalty only: no token, conversion, or profit is promised. " +
      "Open Season 1 in the app for missions: https://ownerz.naiamstudio.com/season-1 — /checkin earns 2/day as a group member.",
    );
    return { status: 200, payload: { ok: true, status: "help" } };
  }
  return { status: 200, payload: { ok: true, status: "ignored_command" } };
}

// --- Status / history (bounded) ---

export async function seasonStatus(
  env: Env, auth: AuthContext, origin: string, now?: number,
) {
  const ts = nowSeconds(now);
  await matureSeasonPoints(env, ts);
  await decideTelegramJoins(env, { now: ts }).catch(() => undefined);
  await syncProductMissions(env, auth.accountId, ts);
  await syncReferrals(env, ts);
  const shareCode = await ensureCode(env, "season_share_links", auth.accountId, ts);
  const referralCode = await ensureCode(env, "season_referral_codes", auth.accountId, ts);
  const sums = await env.DB.prepare(
    `SELECT
       COALESCE(SUM(CASE WHEN state = 'matured' THEN points END), 0) AS matured,
       COALESCE(SUM(CASE WHEN state = 'pending' THEN points END), 0) AS pending,
       COALESCE(SUM(CASE WHEN category IN ('social', 'community')
         AND state IN ('pending', 'matured') THEN points END), 0) AS social_community,
       COALESCE(SUM(CASE WHEN category IN ('social', 'community')
         AND period_day = ? AND state IN ('pending', 'matured') THEN points END), 0) AS social_today,
       COALESCE(SUM(CASE WHEN category IN ('social', 'community')
         AND period_week = ? AND state IN ('pending', 'matured') THEN points END), 0) AS social_week
     FROM season_points_events
     WHERE account_id = ? AND season = ? AND network = ?`,
  ).bind(seasonDayKey(ts), seasonWeekKey(ts), auth.accountId, SEASON_ID, SEASON_NETWORK)
    .first<any>();
  const progress = await env.DB.prepare(
    `SELECT kind, COALESCE(SUM(points), 0) AS points, COUNT(*) AS events
     FROM season_points_events
     WHERE account_id = ? AND season = ? AND state IN ('pending', 'matured')
       AND ((period_day = ?) OR (period_week = ?) OR kind IN ('username_registered', 'telegram_join'))
     GROUP BY kind LIMIT 20`,
  ).bind(auth.accountId, SEASON_ID, seasonDayKey(ts), seasonWeekKey(ts)).all<any>();
  const progressByKind = new Map((progress.results ?? []).map((row: any) => [row.kind, row]));
  const referrals = await env.DB.prepare(
    `SELECT status, paid_status, COUNT(*) AS n FROM season_referrals
     WHERE referrer_account_id = ? GROUP BY status, paid_status LIMIT 10`,
  ).bind(auth.accountId).all<any>();
  const referralCounts = { pending: 0, verified: 0, paid_pending: 0, paid_verified: 0 };
  for (const row of referrals.results ?? []) {
    if (row.status === "pending") referralCounts.pending += Number(row.n);
    if (row.status === "verified") referralCounts.verified += Number(row.n);
    if (row.paid_status === "pending") referralCounts.paid_pending += Number(row.n);
    if (row.paid_status === "verified") referralCounts.paid_verified += Number(row.n);
  }
  const myReferral = await env.DB.prepare(
    "SELECT status, paid_status FROM season_referrals WHERE referred_account_id = ?",
  ).bind(auth.accountId).first<any>();
  const telegramLink = await env.DB.prepare(
    `SELECT status FROM season_social_links
     WHERE account_id = ? AND provider = 'telegram'`,
  ).bind(auth.accountId).first<any>().catch(() => null);
  const gate = telegramGate(env);
  return {
    season: SEASON_ID,
    network: SEASON_NETWORK,
    network_label: "Starknet Sepolia testnet",
    points_matured: Number(sums?.matured ?? 0),
    points_pending: Number(sums?.pending ?? 0),
    caps: {
      total: SEASON_TOTAL_CAP,
      total_used: Number(sums?.matured ?? 0) + Number(sums?.pending ?? 0),
      social_community: SEASON_SOCIAL_COMMUNITY_CAP,
      social_community_used: Number(sums?.social_community ?? 0),
      social_daily: SEASON_SOCIAL_DAILY_CAP,
      social_today_used: Number(sums?.social_today ?? 0),
      social_weekly: SEASON_SOCIAL_WEEKLY_CAP,
      social_week_used: Number(sums?.social_week ?? 0),
    },
    missions: SEASON_MISSIONS.map((mission) => ({
      ...mission,
      progress_points: Number(progressByKind.get(mission.id)?.points ?? 0),
      progress_events: Number(progressByKind.get(mission.id)?.events ?? 0),
      gated: mission.id.startsWith("telegram_") && !gate.configured,
    })),
    share: {
      code: `ownz-${shareCode.slice(0, 8)}`,
      tracked_link: `${origin}/s/${shareCode}`,
      note: "Put your code or tracked link in your post. Original posts only; spam, copied text, and bought engagement earn nothing. Disclose that you are in Season 1 (for example #OwnerzSeason1).",
    },
    referrals: {
      code: referralCode,
      link: `${origin}/season-1?ref=${referralCode}`,
      ...referralCounts,
      weekly_cap: SEASON_REFERRAL_WEEKLY_CAP,
      paid_season_cap: SEASON_REFERRAL_PAID_SEASON_CAP,
      claimed_by_me: myReferral
        ? { status: myReferral.status, paid_status: myReferral.paid_status }
        : null,
      note: "Referrals pay for real use, not registration. Self-referrals are blocked; one referrer per account, ever.",
    },
    telegram: {
      status: gate.status,
      configured: gate.configured,
      missing: gate.missing,
      link_status: telegramLink?.status ?? "not_linked",
      note: gate.note,
    },
    disclaimer: SEASON_DISCLAIMER,
  };
}

export async function seasonHistory(
  env: Env, auth: AuthContext, query: { limit?: unknown; offset?: unknown } = {},
) {
  const limit = Math.min(
    SEASON_HISTORY_MAX_LIMIT,
    Math.max(1, Math.floor(Number(query.limit ?? 20)) || 20),
  );
  const offset = Math.min(10_000, Math.max(0, Math.floor(Number(query.offset ?? 0)) || 0));
  const rows = await env.DB.prepare(
    `SELECT kind, category, points, state, period_day, period_week,
            created_at, matures_at, decision_reason
     FROM season_points_events
     WHERE account_id = ? AND season = ? AND network = ?
     ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
  ).bind(auth.accountId, SEASON_ID, SEASON_NETWORK, limit + 1, offset).all<any>();
  const events = (rows.results ?? []).slice(0, limit);
  return {
    events,
    limit, offset,
    has_more: (rows.results ?? []).length > limit,
  };
}
