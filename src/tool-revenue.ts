import { OwnerzError, type AuthContext, type Env } from "./types";

/**
 * Third-party tool revenue sharing (gated).
 *
 * Default split: 80% creator / 20% Ownerz platform, stored per tool in
 * basis points so an approved agreement can differ without code changes.
 * Accrual is in microcredits (1 credit = 1,000,000 microcredits) so a
 * 5-credit job splits exactly (3.5 / 1.5) instead of rounding per job.
 * Nothing accrues unless TOOL_CONTRIBUTIONS_ENABLED=true AND the tool
 * has an approved contributor row. Self-use never earns: a creator
 * running their own tool would otherwise wash credits into earnings.
 */
export const MICRO_PER_CREDIT = 1_000_000;
export const DEFAULT_CREATOR_SHARE_BPS = 8_000;
export const MIN_PAYOUT_CREDITS = 2_500; // USD 25 reference

const now = () => Math.floor(Date.now() / 1000);
const id = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;

export function contributionsEnabled(env: Env): boolean {
  return env.TOOL_CONTRIBUTIONS_ENABLED === "true" || env.TOOL_CONTRIBUTIONS_ENABLED === "1";
}

export function computeSplit(grossCredits: number, creatorShareBps: number) {
  if (!Number.isInteger(grossCredits) || grossCredits < 0) {
    throw new OwnerzError("invalid_split", "gross credits must be a non-negative integer");
  }
  if (!Number.isInteger(creatorShareBps) || creatorShareBps < 0 || creatorShareBps > 10_000) {
    throw new OwnerzError("invalid_split", "creator share must be 0-10000 basis points");
  }
  const grossMicro = grossCredits * MICRO_PER_CREDIT;
  const creatorMicrocredits = Math.floor((grossMicro * creatorShareBps) / 10_000);
  return {
    creatorMicrocredits,
    platformMicrocredits: grossMicro - creatorMicrocredits,
  };
}

export interface RevenueSplitPlan {
  splitId: string;
  /** Gross credits backed by paid top-ups; promo credits never accrue. */
  eligibleCredits: number;
  creatorAccountId: string;
  creatorShareBps: number;
  creatorMicrocredits: number;
  platformMicrocredits: number;
  payoutMode: string;
}

/**
 * Resolve the split for a settling job, or null when gated off, the tool
 * has no approved contributor, the job is free, or payer == creator.
 * The caller includes insertSplitStatement() in the same D1 batch as the
 * job settlement so accrual is exactly-once with the charge.
 */
export async function planToolRevenueSplit(
  env: Env,
  args: { toolId: string; payerAccountId: string; grossCredits: number },
): Promise<RevenueSplitPlan | null> {
  if (!contributionsEnabled(env) || args.grossCredits <= 0) return null;
  let row: Record<string, unknown> | null = null;
  try {
    row = await env.DB.prepare(
      `SELECT creator_account_id, revenue_share_bps, payout_mode
         FROM tool_contributors
        WHERE tool_id = ? AND status = 'approved'`,
    ).bind(args.toolId).first<Record<string, unknown>>();
  } catch {
    // Migration not applied yet: stay gated, never break a paid job.
    return null;
  }
  if (!row) return null;
  const creatorAccountId = String(row.creator_account_id);
  if (creatorAccountId === args.payerAccountId) return null;
  // Only paid credits generate earnings: cap accrual by the payer's
  // lifetime paid top-ups minus gross already backed by them, so
  // welcome/trial credits can never wash into creator payout.
  const backing = await env.DB.prepare(
    `SELECT
       (SELECT COALESCE(SUM(amount_credits), 0) FROM ledger_entries
         WHERE account_id = ? AND kind = 'topup' AND amount_credits > 0) AS paid,
       (SELECT COALESCE(SUM(gross_credits), 0) FROM tool_revenue_splits
         WHERE payer_account_id = ? AND status != 'reversed') AS backed`,
  ).bind(args.payerAccountId, args.payerAccountId).first<Record<string, number>>();
  const eligibleCredits = Math.min(
    args.grossCredits,
    Math.max(0, Number(backing?.paid ?? 0) - Number(backing?.backed ?? 0)),
  );
  if (eligibleCredits <= 0) return null;
  const creatorShareBps = Number(row.revenue_share_bps);
  const { creatorMicrocredits, platformMicrocredits } = computeSplit(eligibleCredits, creatorShareBps);
  return {
    splitId: id("split"),
    eligibleCredits,
    creatorAccountId,
    creatorShareBps,
    creatorMicrocredits,
    platformMicrocredits,
    payoutMode: String(row.payout_mode),
  };
}

export function insertSplitStatement(
  env: Env,
  plan: RevenueSplitPlan,
  args: { jobId: string; toolId: string; payerAccountId: string; grossCredits: number },
) {
  return env.DB.prepare(
    `INSERT OR IGNORE INTO tool_revenue_splits
       (id, job_id, tool_id, payer_account_id, creator_account_id, gross_credits,
        creator_share_bps, creator_microcredits, platform_microcredits,
        payout_mode, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'accrued', ?)`,
  ).bind(
    plan.splitId, args.jobId, args.toolId, args.payerAccountId, plan.creatorAccountId,
    plan.eligibleCredits, plan.creatorShareBps, plan.creatorMicrocredits,
    plan.platformMicrocredits, plan.payoutMode, now(),
  );
}

/** Creator earnings summary: accrued (unclaimed) and lifetime, bounded. */
export async function creatorEarnings(env: Env, auth: AuthContext) {
  const row = await env.DB.prepare(
    `SELECT
       COALESCE(SUM(CASE WHEN status = 'accrued' THEN creator_microcredits END), 0) AS accrued_micro,
       COALESCE(SUM(CASE WHEN status != 'reversed' THEN creator_microcredits END), 0) AS lifetime_micro,
       COUNT(*) AS splits
     FROM tool_revenue_splits WHERE creator_account_id = ?`,
  ).bind(auth.accountId).first<Record<string, number>>();
  const accruedMicro = Number(row?.accrued_micro ?? 0);
  return {
    accrued_microcredits: accruedMicro,
    accrued_credits: accruedMicro / MICRO_PER_CREDIT,
    claimable_credits: Math.floor(accruedMicro / MICRO_PER_CREDIT),
    lifetime_credits: Number(row?.lifetime_micro ?? 0) / MICRO_PER_CREDIT,
    splits: Number(row?.splits ?? 0),
    min_payout_credits: MIN_PAYOUT_CREDITS,
    contributions_enabled: contributionsEnabled(env),
  };
}

/**
 * Claim accrued earnings as Ownerz credits (payout_mode 'credits' rows).
 * Whole credits convert; the microcredit remainder stays accrued.
 * Escrow / private-link payouts are operator-executed against the same
 * accrued rows and are never auto-converted here.
 */
export async function claimCreatorCredits(env: Env, auth: AuthContext) {
  if (!contributionsEnabled(env)) {
    throw new OwnerzError("contributions_gated", "Tool contributions are not enabled yet", 503);
  }
  const rows = await env.DB.prepare(
    `SELECT id, creator_microcredits FROM tool_revenue_splits
      WHERE creator_account_id = ? AND status = 'accrued' AND payout_mode = 'credits'
      ORDER BY created_at ASC LIMIT 500`,
  ).bind(auth.accountId).all<Record<string, unknown>>();
  const totalMicro = rows.results.reduce((sum, r) => sum + Number(r.creator_microcredits), 0);
  const wholeCredits = Math.floor(totalMicro / MICRO_PER_CREDIT);
  if (wholeCredits <= 0) {
    throw new OwnerzError("nothing_to_claim", "No whole credits accrued yet", 400);
  }
  // Consume oldest splits first; the last consumed split keeps any
  // remainder by staying accrued with a reduced amount via a reversal
  // pair is overkill: instead only fully-consumed splits flip to
  // 'claimed' and a single adjustment split carries the remainder.
  const claimId = id("claim");
  // Race-safe claim in one batch: the balance update only fires while
  // enough microcredits are still accrued, the ledger entry only fires
  // if the balance moved (changes()), and split consumption only fires
  // if the ledger entry exists. A concurrent second claim no-ops.
  const statements = [
    env.DB.prepare(
      `UPDATE accounts SET balance_credits = balance_credits + ?
        WHERE id = ? AND (
          SELECT COALESCE(SUM(creator_microcredits), 0) FROM tool_revenue_splits
           WHERE creator_account_id = ? AND status = 'accrued' AND payout_mode = 'credits'
        ) >= ?`,
    ).bind(wholeCredits, auth.accountId, auth.accountId, wholeCredits * MICRO_PER_CREDIT),
    env.DB.prepare(
      `INSERT OR IGNORE INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at)
       SELECT ?, ?, 'tool_revenue', ?, ?, ? WHERE changes() > 0`,
    ).bind(id("led"), auth.accountId, wholeCredits, claimId, now()),
  ];
  let remainingMicro = wholeCredits * MICRO_PER_CREDIT;
  for (const r of rows.results) {
    if (remainingMicro <= 0) break;
    const amount = Number(r.creator_microcredits);
    const guard = "AND EXISTS (SELECT 1 FROM ledger_entries WHERE kind = 'tool_revenue' AND reference_id = ?)";
    if (amount <= remainingMicro) {
      statements.push(env.DB.prepare(
        `UPDATE tool_revenue_splits SET status = 'claimed', settled_at = ? WHERE id = ? AND status = 'accrued' ${guard}`,
      ).bind(now(), String(r.id), claimId));
      remainingMicro -= amount;
    } else {
      // Partial consumption: remainder stays accrued; the consumed part
      // moves to the platform column so the split-sum CHECK holds.
      statements.push(env.DB.prepare(
        `UPDATE tool_revenue_splits SET creator_microcredits = ?, platform_microcredits = platform_microcredits + ? WHERE id = ? AND status = 'accrued' ${guard}`,
      ).bind(amount - remainingMicro, remainingMicro, String(r.id), claimId));
      remainingMicro = 0;
    }
  }
  const results = await env.DB.batch(statements);
  if (!results[0]?.meta.changes) {
    throw new OwnerzError("nothing_to_claim", "Earnings were already claimed", 409);
  }
  return { claimed_credits: wholeCredits, claim_id: claimId, ...(await creatorEarnings(env, auth)) };
}
