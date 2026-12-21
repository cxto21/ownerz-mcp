import { OwnerzError, type AuthContext, type Env } from "./types";
import { authNetwork, credentialNetwork, requireNetworkEnabled, type Network } from "./network";
// Direct balances import (not via core): core imports this module for
// job-settlement splits, so importing core here would be a cycle.
import { ensureBalanceRow, syncMirrorStatement } from "./balances";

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
/** Largest gross whose microcredit value stays an exact safe integer. */
export const MAX_SPLIT_GROSS_CREDITS = Math.floor(Number.MAX_SAFE_INTEGER / MICRO_PER_CREDIT);
export const PAYOUT_MODES = ["credits", "escrow", "private_link"] as const;

const now = () => Math.floor(Date.now() / 1000);
const id = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;

/** Bounded identifier: non-empty string, no whitespace/control chars. */
function isBoundedId(value: unknown): value is string {
  return typeof value === "string" && value.length >= 1 && value.length <= 128
    && !/[\s\u0000-\u001f\u007f]/.test(value);
}

function isValidBps(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 10_000;
}

export function contributionsEnabled(env: Env): boolean {
  return env.TOOL_CONTRIBUTIONS_ENABLED === "true" || env.TOOL_CONTRIBUTIONS_ENABLED === "1";
}

export function computeSplit(grossCredits: number, creatorShareBps: number) {
  if (!Number.isInteger(grossCredits) || grossCredits < 0
      || grossCredits > MAX_SPLIT_GROSS_CREDITS) {
    throw new OwnerzError("invalid_split",
      `gross credits must be an integer between 0 and ${MAX_SPLIT_GROSS_CREDITS}`);
  }
  if (!isValidBps(creatorShareBps)) {
    throw new OwnerzError("invalid_split", "creator share must be 0-10000 basis points");
  }
  // BigInt intermediate: grossMicro * bps exceeds the safe-integer
  // range long before grossMicro itself does, and float rounding
  // there would create or destroy microcredits.
  const grossMicro = BigInt(grossCredits) * BigInt(MICRO_PER_CREDIT);
  const creatorMicrocredits = Number((grossMicro * BigInt(creatorShareBps)) / 10_000n);
  return {
    creatorMicrocredits,
    platformMicrocredits: Number(grossMicro) - creatorMicrocredits,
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
  args: { toolId: string; payerAccountId: string; grossCredits: number; network?: Network },
): Promise<RevenueSplitPlan | null> {
  // This runs inside paid-job settlement: any malformed input or
  // contributor row resolves to "no accrual", never an exception that
  // could break delivery of a job the payer already paid for.
  if (!contributionsEnabled(env)
      || !isBoundedId(args.toolId) || !isBoundedId(args.payerAccountId)
      || !Number.isInteger(args.grossCredits) || args.grossCredits <= 0
      || args.grossCredits > MAX_SPLIT_GROSS_CREDITS) return null;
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
  if (!row || !isBoundedId(row.creator_account_id)
      || !isValidBps(row.revenue_share_bps)
      || !(PAYOUT_MODES as readonly string[]).includes(String(row.payout_mode))) return null;
  const creatorAccountId = row.creator_account_id;
  if (creatorAccountId === args.payerAccountId) return null;
  // Only paid credits generate earnings: cap accrual by the payer's
  // lifetime paid top-ups minus gross already backed by them, so
  // welcome/trial credits can never wash into creator payout. The
  // insert re-checks this atomically (see insertSplitStatement), so
  // concurrent jobs cannot both spend the same backing.
  let backing: Record<string, number> | null = null;
  try {
    backing = await env.DB.prepare(
      `SELECT
         (SELECT COALESCE(SUM(amount_credits), 0) FROM ledger_entries
           WHERE account_id = ? AND kind = 'topup' AND amount_credits > 0 AND network = ?) AS paid,
         (SELECT COALESCE(SUM(gross_credits), 0) FROM tool_revenue_splits
           WHERE payer_account_id = ? AND status != 'reversed') AS backed`,
    ).bind(args.payerAccountId, args.network ?? "starknet-sepolia", args.payerAccountId).first<Record<string, number>>();
  } catch {
    return null;
  }
  const paid = Number(backing?.paid ?? 0);
  const backed = Number(backing?.backed ?? 0);
  if (!Number.isFinite(paid) || !Number.isFinite(backed) || paid < 0 || backed < 0) return null;
  const eligibleCredits = Math.min(
    args.grossCredits,
    Math.max(0, Math.floor(paid) - Math.ceil(backed)),
  );
  if (eligibleCredits <= 0) return null;
  const creatorShareBps = row.revenue_share_bps;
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
  args: { jobId: string; toolId: string; payerAccountId: string; grossCredits: number; network?: Network },
) {
  // A plan object is not trusted just because it type-checks: every
  // field is re-validated and the split-sum invariant re-derived.
  if (!isBoundedId(plan.splitId) || !isBoundedId(args.jobId)
      || !isBoundedId(args.toolId) || !isBoundedId(args.payerAccountId)
      || !isBoundedId(plan.creatorAccountId)
      || plan.creatorAccountId === args.payerAccountId
      || !Number.isInteger(plan.eligibleCredits) || plan.eligibleCredits <= 0
      || plan.eligibleCredits > MAX_SPLIT_GROSS_CREDITS
      || !Number.isInteger(args.grossCredits)
      || args.grossCredits < plan.eligibleCredits
      || !isValidBps(plan.creatorShareBps)
      || !Number.isInteger(plan.creatorMicrocredits) || plan.creatorMicrocredits < 0
      || !Number.isInteger(plan.platformMicrocredits) || plan.platformMicrocredits < 0
      || plan.creatorMicrocredits + plan.platformMicrocredits
        !== plan.eligibleCredits * MICRO_PER_CREDIT
      || !(PAYOUT_MODES as readonly string[]).includes(plan.payoutMode)) {
    throw new OwnerzError("invalid_split", "Revenue split plan is inconsistent");
  }
  // Atomic guards, evaluated inside the settlement batch: the paid
  // backing must still cover this accrual (concurrent jobs for the
  // same payer cannot both spend it), and the contributor row must
  // still be approved on exactly the planned terms. If either moved,
  // the insert no-ops: no accrual, never an over-accrual. The job
  // itself still settles.
  return env.DB.prepare(
    `INSERT OR IGNORE INTO tool_revenue_splits
       (id, job_id, tool_id, payer_account_id, creator_account_id, gross_credits,
        creator_share_bps, creator_microcredits, platform_microcredits,
        payout_mode, status, created_at)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'accrued', ?
      WHERE (
        (SELECT COALESCE(SUM(amount_credits), 0) FROM ledger_entries
          WHERE account_id = ? AND kind = 'topup' AND amount_credits > 0 AND network = ?)
        - (SELECT COALESCE(SUM(gross_credits), 0) FROM tool_revenue_splits
            WHERE payer_account_id = ? AND status != 'reversed')
      ) >= ?
      AND EXISTS (
        SELECT 1 FROM tool_contributors
         WHERE tool_id = ? AND creator_account_id = ?
           AND revenue_share_bps = ? AND payout_mode = ? AND status = 'approved'
      )`,
  ).bind(
    plan.splitId, args.jobId, args.toolId, args.payerAccountId, plan.creatorAccountId,
    plan.eligibleCredits, plan.creatorShareBps, plan.creatorMicrocredits,
    plan.platformMicrocredits, plan.payoutMode, now(),
    args.payerAccountId, credentialNetwork(args.network) ?? "starknet-sepolia",
    args.payerAccountId, plan.eligibleCredits,
    args.toolId, plan.creatorAccountId, plan.creatorShareBps, plan.payoutMode,
  );
}

/** Creator earnings summary: accrued (unclaimed) and lifetime, bounded. */
export async function creatorEarnings(env: Env, auth: AuthContext) {
  if (!isBoundedId(auth.accountId)) {
    throw new OwnerzError("invalid_input", "Account id is required");
  }
  const row = await env.DB.prepare(
    `SELECT
       COALESCE(SUM(CASE WHEN status = 'accrued' THEN creator_microcredits END), 0) AS accrued_micro,
       COALESCE(SUM(CASE WHEN status = 'accrued' AND payout_mode = 'credits'
                    THEN creator_microcredits END), 0) AS claimable_micro,
       COALESCE(SUM(CASE WHEN status != 'reversed' THEN creator_microcredits END), 0) AS lifetime_micro,
       COUNT(*) AS splits
     FROM tool_revenue_splits WHERE creator_account_id = ?`,
  ).bind(auth.accountId).first<Record<string, number>>();
  // Clamp corrupt aggregates to a sane display; never report negative
  // or non-finite earnings.
  const saneMicro = (value: unknown) => {
    const amount = Number(value ?? 0);
    return Number.isFinite(amount) ? Math.max(0, Math.floor(amount)) : 0;
  };
  const accruedMicro = saneMicro(row?.accrued_micro);
  return {
    accrued_microcredits: accruedMicro,
    accrued_credits: accruedMicro / MICRO_PER_CREDIT,
    // Only 'credits'-mode accrual converts here; escrow/private-link
    // rows are operator-paid and must not inflate the claimable figure.
    claimable_credits: Math.floor(saneMicro(row?.claimable_micro) / MICRO_PER_CREDIT),
    lifetime_credits: saneMicro(row?.lifetime_micro) / MICRO_PER_CREDIT,
    splits: saneMicro(row?.splits),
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
  if (!isBoundedId(auth.accountId)) {
    throw new OwnerzError("invalid_input", "Account id is required");
  }
  // Bounded read sizes this claim; consumption below re-derives the
  // oldest splits inside the batch, so a stale read can never consume
  // a different total than the credits issued.
  const rows = await env.DB.prepare(
    `SELECT id, creator_microcredits FROM tool_revenue_splits
      WHERE creator_account_id = ? AND status = 'accrued' AND payout_mode = 'credits'
      ORDER BY created_at ASC, id ASC LIMIT 500`,
  ).bind(auth.accountId).all<Record<string, unknown>>();
  let totalMicro = 0;
  for (const row of rows.results) {
    const amount = row.creator_microcredits;
    if (typeof amount !== "number" || !Number.isInteger(amount) || amount < 0) {
      throw new OwnerzError("invalid_state", "Accrued earnings contain a malformed split", 409);
    }
    totalMicro += amount;
    if (!Number.isSafeInteger(totalMicro)) {
      throw new OwnerzError("invalid_state", "Accrued earnings exceed the exact-integer bound", 409);
    }
  }
  const wholeCredits = Math.floor(totalMicro / MICRO_PER_CREDIT);
  if (wholeCredits <= 0) {
    throw new OwnerzError("nothing_to_claim", "No whole credits accrued yet", 400);
  }
  const targetMicro = wholeCredits * MICRO_PER_CREDIT;
  const claimId = id("claim");
  // Transient marker for the boundary split inside this batch: after
  // partial consumption its cumulative sum can fall back under the
  // target, so the full-claim step must exclude it explicitly. The
  // marker is cleared before the batch ends.
  const boundaryMarker = -(Math.floor(Math.random() * 2_000_000_000) + 1);
  const orderedCte = `WITH ordered AS (
      SELECT id, creator_microcredits,
             SUM(creator_microcredits) OVER (ORDER BY created_at ASC, id ASC) AS cum
        FROM tool_revenue_splits
       WHERE creator_account_id = ? AND status = 'accrued' AND payout_mode = 'credits'
    )`;
  const ledgerGuard =
    "EXISTS (SELECT 1 FROM ledger_entries WHERE kind = 'tool_revenue' AND reference_id = ? AND network = ?)";
  // Race-safe claim in one batch: the balance update only fires while
  // enough microcredits are still accrued, the ledger entry only fires
  // if the balance moved (changes()), and consumption only fires if
  // the ledger entry exists. Consumption is computed from the rows as
  // they are inside the batch (oldest first, exact target): the
  // boundary split keeps its remainder accrued with the consumed part
  // moved to the platform column so the split-sum CHECK holds, and
  // fully consumed splits flip to 'claimed'. A concurrent claim that
  // already consumed the accrual makes the balance guard fail; one
  // that lands after new accrual consumes exactly the target from
  // whatever is oldest then. Either way credited == consumed.
  const network = requireNetworkEnabled(authNetwork(auth));
  await ensureBalanceRow(env, auth.accountId, network);
  const statements = [
    env.DB.prepare(
      `UPDATE account_balances SET available_credits = available_credits + ?
        WHERE account_id = ? AND network = ? AND (
          SELECT COALESCE(SUM(creator_microcredits), 0) FROM tool_revenue_splits
           WHERE creator_account_id = ? AND status = 'accrued' AND payout_mode = 'credits'
        ) >= ?`,
    ).bind(wholeCredits, auth.accountId, network, auth.accountId, targetMicro),
    env.DB.prepare(
      `INSERT OR IGNORE INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at, network)
       SELECT ?, ?, 'tool_revenue', ?, ?, ?, ? WHERE changes() > 0`,
    ).bind(id("led"), auth.accountId, wholeCredits, claimId, now(), network),
    env.DB.prepare(
      `${orderedCte}
       UPDATE tool_revenue_splits SET
         platform_microcredits = platform_microcredits
           + (? - ((SELECT cum FROM ordered WHERE ordered.id = tool_revenue_splits.id)
                   - creator_microcredits)),
         creator_microcredits =
           (SELECT cum FROM ordered WHERE ordered.id = tool_revenue_splits.id) - ?,
         settled_at = ?
        WHERE id = (SELECT id FROM ordered
                     WHERE cum > ? AND cum - creator_microcredits < ?
                     ORDER BY cum ASC LIMIT 1)
          AND status = 'accrued' AND ${ledgerGuard}`,
    ).bind(auth.accountId, targetMicro, targetMicro, boundaryMarker,
      targetMicro, targetMicro, claimId, network),
    env.DB.prepare(
      `${orderedCte}
       UPDATE tool_revenue_splits SET status = 'claimed', settled_at = ?
        WHERE status = 'accrued' AND payout_mode = 'credits' AND creator_account_id = ?
          AND (settled_at IS NULL OR settled_at <> ?)
          AND NOT EXISTS (
            SELECT 1 FROM tool_revenue_splits boundary
             WHERE boundary.creator_account_id = ? AND boundary.status = 'accrued'
               AND boundary.settled_at = ?
               AND (boundary.created_at < tool_revenue_splits.created_at
                    OR (boundary.created_at = tool_revenue_splits.created_at
                        AND boundary.id <= tool_revenue_splits.id))
          )
          AND id IN (SELECT id FROM ordered
                      WHERE cum <= ? AND cum - creator_microcredits < ?)
          AND ${ledgerGuard}`,
    ).bind(auth.accountId, now(), auth.accountId, boundaryMarker,
      auth.accountId, boundaryMarker, targetMicro, targetMicro, claimId, network),
    env.DB.prepare(
      `UPDATE tool_revenue_splits SET settled_at = NULL
        WHERE creator_account_id = ? AND status = 'accrued' AND settled_at = ?
          AND ${ledgerGuard}`,
    ).bind(auth.accountId, boundaryMarker, claimId, network),
  ];
  if (network === "starknet-sepolia") statements.push(syncMirrorStatement(env, auth.accountId));
  const results = await env.DB.batch(statements);
  if (!results[0]?.meta.changes || !results[1]?.meta.changes) {
    throw new OwnerzError("nothing_to_claim", "Earnings were already claimed", 409);
  }
  return { claimed_credits: wholeCredits, claim_id: claimId, ...(await creatorEarnings(env, auth)) };
}
