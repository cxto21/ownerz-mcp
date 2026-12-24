import { authNetwork, credentialNetwork, requireNetworkEnabled, type Network } from "./network";
import { OwnerzError, type AuthContext, type Env } from "./types";
import { assertRailEnabled, assertValueCaps, releaseValueCapReservation, type Rail } from "./ops-guard";

/**
 * Per-network balances (Phase 0 slices 0.2/0.3) — the single debit path.
 *
 * `account_balances(account_id, network)` is the source of truth.
 * The legacy `accounts.balance_credits / reserved_credits /
 * spent_credits` columns are mirror-written for Sepolia for one
 * release (syncMirrorStatement) so older readers stay correct; they
 * are never read to decide a debit. Mainnet rows are created lazily
 * at zero.
 *
 * Trial spend-wall (migration 0047): mainnet trial credits live in
 * `credit_lots` rows with a 30-day expiry. The paid portion of a
 * balance is derived — available minus unexpired trial remainder — so
 * paid credits never expire and need no lot rows. Debits are paid-only
 * by default: metered tools, Ownerz-key Lumo/Translate, storage
 * objects, usernames, channels, unlock listings and every other
 * payout-adjacent or object-creating path can never consume trial
 * credits unless a caller explicitly passes `trialEligible` (only
 * non-metered tool runs do, via src/tool-cost.ts classification).
 * Trial-eligible debits consume the trial lot first (FIFO by expiry),
 * then paid. Expired lots are swept lazily on balance read, debit and
 * reserve, so expired trial credits are never spendable even if no
 * cron runs. A pre-0047 database (no credit_lots table) degrades to
 * the legacy undifferentiated balance; deploy order is migration
 * first, then code.
 *
 * This module is re-exported from src/core.ts as the core debit
 * helper. It lives in its own file only to avoid an import cycle:
 * core imports tool-revenue, and tool-revenue credits balances here.
 */

export type Funding = "paid" | "trial" | "mixed" | "free";

export interface CreditSplit {
  trial_credits_used: number;
  paid_credits_used: number;
  funding: Funding;
}

export interface NetworkBalance {
  network: Network;
  available_credits: number;
  balance_credits: number;
  reserved_credits: number;
  spent_credits: number;
  /** Available credits that are not trial-lot credits. Never expires. */
  paid_credits: number;
  /** Unexpired trial-lot remainder included in available_credits. */
  trial_credits: number;
  /** Earliest expiry among live trial lots, or null when none. */
  trial_expires_at: number | null;
}

const id = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;
const now = () => Math.floor(Date.now() / 1000);

function assertCredits(credits: number): void {
  if (!Number.isInteger(credits) || credits <= 0) {
    throw new OwnerzError("invalid_credits", "credits must be a positive integer", 400);
  }
}

function fundingFor(credits: number, trialUsed: number): Funding {
  if (credits <= 0) return "free";
  if (trialUsed <= 0) return "paid";
  return trialUsed >= credits ? "trial" : "mixed";
}

/**
 * Reject replaying one ledger reference across networks (slice 0.3).
 * Reference ids are globally unique job/intent/object ids, so the same
 * (kind, reference_id) on a second network is never a legitimate second
 * charge or credit. Checked before any balance mutation.
 */
export async function assertLedgerReferenceNetwork(
  env: Env,
  kind: string,
  reference: string,
  network: Network,
): Promise<void> {
  const existing = await env.DB.prepare(
    "SELECT network FROM ledger_entries WHERE kind = ? AND reference_id = ? LIMIT 1",
  ).bind(kind, reference).first<Record<string, unknown>>().catch(() => null);
  if (existing && credentialNetwork(existing.network) && existing.network !== network) {
    throw new OwnerzError(
      "cross_network_replay",
      "This reference was already recorded on a different network and cannot be replayed here. No credits were charged.",
      409,
      { network },
    );
  }
}

/**
 * Ensure the (account, network) row exists. Sepolia seeds from the
 * legacy accounts columns (accounts created after migration 0032 by
 * older code, or welcome grants); mainnet seeds at exactly zero.
 * INSERT OR IGNORE makes concurrent first access safe.
 */
export async function ensureBalanceRow(env: Env, accountId: string, network: Network): Promise<void> {
  if (network === "starknet-sepolia") {
    await env.DB.prepare(
      `INSERT OR IGNORE INTO account_balances
         (account_id, network, available_credits, reserved_credits, spent_credits)
       SELECT id, 'starknet-sepolia', balance_credits, reserved_credits, spent_credits
         FROM accounts WHERE id = ?`,
    ).bind(accountId).run();
    return;
  }
  await env.DB.prepare(
    `INSERT OR IGNORE INTO account_balances
       (account_id, network, available_credits, reserved_credits, spent_credits)
     SELECT id, ?, 0, 0, 0 FROM accounts WHERE id = ?`,
  ).bind(network, accountId).run();
}

/**
 * Mirror-write statement: sync the legacy accounts columns from the
 * Sepolia balance row. Include after a Sepolia balance mutation in
 * the same batch, or run via syncMirror after a sequential mutation.
 * Syncing from the row (instead of replaying deltas) means the mirror
 * can never accumulate drift.
 */
export function syncMirrorStatement(env: Env, accountId: string) {
  return env.DB.prepare(
    `UPDATE accounts
        SET balance_credits = (SELECT available_credits FROM account_balances
                                WHERE account_id = ? AND network = 'starknet-sepolia'),
            reserved_credits = (SELECT reserved_credits FROM account_balances
                                 WHERE account_id = ? AND network = 'starknet-sepolia'),
            spent_credits = (SELECT spent_credits FROM account_balances
                              WHERE account_id = ? AND network = 'starknet-sepolia')
      WHERE id = ? AND EXISTS (SELECT 1 FROM account_balances
                                WHERE account_id = ? AND network = 'starknet-sepolia')`,
  ).bind(accountId, accountId, accountId, accountId, accountId);
}

export async function syncMirror(env: Env, accountId: string, network: Network): Promise<void> {
  if (network !== "starknet-sepolia") return;
  await syncMirrorStatement(env, accountId).run();
}

/* ------------------------------------------------------------------ */
/* Trial credit lots                                                   */
/* ------------------------------------------------------------------ */

interface TrialLotState {
  trialCredits: number;
  trialExpiresAt: number | null;
}

/** Live trial-lot remainder, or null on a pre-0047 database. */
async function trialLotState(
  env: Env,
  accountId: string,
  network: Network,
  timestamp: number,
): Promise<TrialLotState | null> {
  try {
    const row = await env.DB.prepare(
      `SELECT COALESCE(SUM(remaining), 0) AS trial,
              MIN(CASE WHEN remaining > 0 THEN expires_at END) AS expires_at
         FROM credit_lots
        WHERE account_id = ? AND network = ? AND kind LIKE 'trial%'
          AND remaining > 0 AND (expires_at IS NULL OR expires_at > ?)`,
    ).bind(accountId, network, timestamp).first<Record<string, unknown>>();
    return {
      trialCredits: Math.max(0, Number(row?.trial ?? 0)),
      trialExpiresAt: row?.expires_at == null ? null : Number(row.expires_at),
    };
  } catch {
    return null;
  }
}

/**
 * Lazy expiry: zero expired trial lots, deduct their remainder from
 * available (never below zero), and write one 'trial_expired' ledger
 * entry per lot. Conditional lot update makes concurrent sweeps
 * exactly-once. Returns credits expired. Safe on pre-0047 databases.
 */
export async function expireTrialLots(
  env: Env,
  accountId: string,
  network: Network,
  timestamp: number = now(),
): Promise<number> {
  let lots: Record<string, unknown>[];
  try {
    const rows = await env.DB.prepare(
      `SELECT id, remaining FROM credit_lots
        WHERE account_id = ? AND network = ? AND kind LIKE 'trial%'
          AND remaining > 0 AND expires_at IS NOT NULL AND expires_at <= ?
        ORDER BY expires_at ASC LIMIT 20`,
    ).bind(accountId, network, timestamp).all<Record<string, unknown>>();
    lots = rows.results ?? [];
  } catch {
    return 0;
  }
  let expired = 0;
  for (const lot of lots) {
    const remaining = Number(lot.remaining);
    if (!Number.isInteger(remaining) || remaining <= 0) continue;
    const zeroed = await env.DB.prepare(
      "UPDATE credit_lots SET remaining = 0 WHERE id = ? AND remaining = ?",
    ).bind(String(lot.id), remaining).run();
    if (!zeroed.meta.changes) continue;
    // Deduct only what available actually holds (reserved trial credits
    // were already removed from the lot at reserve time, so available
    // normally covers the remainder in full).
    const balance = await env.DB.prepare(
      "SELECT available_credits FROM account_balances WHERE account_id = ? AND network = ?",
    ).bind(accountId, network).first<Record<string, number>>();
    const deduct = Math.min(remaining, Math.max(0, Number(balance?.available_credits ?? 0)));
    const statements = [];
    if (deduct > 0) {
      statements.push(env.DB.prepare(
        `UPDATE account_balances SET available_credits = available_credits - ?
          WHERE account_id = ? AND network = ? AND available_credits >= ?`,
      ).bind(deduct, accountId, network, deduct));
      statements.push(env.DB.prepare(
        `INSERT OR IGNORE INTO ledger_entries
           (id, account_id, kind, amount_credits, reference_id, created_at, network)
         VALUES (?, ?, 'trial_expired', ?, ?, ?, ?)`,
      ).bind(id("led"), accountId, -deduct, String(lot.id), timestamp, network));
    }
    if (network === "starknet-sepolia") statements.push(syncMirrorStatement(env, accountId));
    if (statements.length) await env.DB.batch(statements);
    expired += deduct;
  }
  return expired;
}

/**
 * Global expiry sweep for the daily cron: bounded batch of accounts
 * holding expired trial lots. Lazy expiry on read/debit is the
 * backstop; this only keeps balances and the ledger tidy.
 */
export async function sweepExpiredTrialLots(
  env: Env,
  timestamp: number = now(),
  limit = 200,
): Promise<{ accounts: number; credits_expired: number }> {
  const bounded = Math.min(1000, Math.max(1, Math.floor(limit) || 200));
  let rows: Record<string, unknown>[];
  try {
    const result = await env.DB.prepare(
      `SELECT DISTINCT account_id, network FROM credit_lots
        WHERE kind LIKE 'trial%' AND remaining > 0
          AND expires_at IS NOT NULL AND expires_at <= ?
        LIMIT ?`,
    ).bind(timestamp, bounded).all<Record<string, unknown>>();
    rows = result.results ?? [];
  } catch {
    return { accounts: 0, credits_expired: 0 };
  }
  let credits = 0;
  for (const row of rows) {
    const network = credentialNetwork(row.network);
    if (!network) continue;
    credits += await expireTrialLots(env, String(row.account_id), network, timestamp);
  }
  return { accounts: rows.length, credits_expired: credits };
}

/** Consume trial lots FIFO by expiry. Returns credits actually taken. */
async function consumeTrialLots(
  env: Env,
  accountId: string,
  network: Network,
  credits: number,
  timestamp: number,
): Promise<number> {
  if (credits <= 0) return 0;
  let lots: Record<string, unknown>[];
  try {
    const rows = await env.DB.prepare(
      `SELECT id, remaining FROM credit_lots
        WHERE account_id = ? AND network = ? AND kind LIKE 'trial%'
          AND remaining > 0 AND (expires_at IS NULL OR expires_at > ?)
        ORDER BY expires_at ASC, created_at ASC LIMIT 20`,
    ).bind(accountId, network, timestamp).all<Record<string, unknown>>();
    lots = rows.results ?? [];
  } catch {
    return 0;
  }
  let taken = 0;
  for (const lot of lots) {
    if (taken >= credits) break;
    const take = Math.min(credits - taken, Number(lot.remaining));
    if (!Number.isInteger(take) || take <= 0) continue;
    const updated = await env.DB.prepare(
      "UPDATE credit_lots SET remaining = remaining - ? WHERE id = ? AND remaining >= ?",
    ).bind(take, String(lot.id), take).run();
    if (updated.meta.changes) taken += take;
  }
  return taken;
}

/**
 * Return trial credits to the earliest-expiring live lot (capped at
 * the lot amount). If every lot has expired meanwhile, the refunded
 * trial credits die — declared in the trial guard copy. Returns the
 * credits actually restored to a lot.
 */
async function restoreTrialLots(
  env: Env,
  accountId: string,
  network: Network,
  credits: number,
  timestamp: number,
): Promise<number> {
  if (credits <= 0) return 0;
  let lot: Record<string, unknown> | null;
  try {
    lot = await env.DB.prepare(
      `SELECT id, amount, remaining FROM credit_lots
        WHERE account_id = ? AND network = ? AND kind LIKE 'trial%' AND remaining < amount
          AND (expires_at IS NULL OR expires_at > ?)
        ORDER BY expires_at ASC, created_at ASC LIMIT 1`,
    ).bind(accountId, network, timestamp).first<Record<string, unknown>>();
  } catch {
    return 0;
  }
  if (!lot) return 0;
  const headroom = Math.max(0, Number(lot.amount) - Number(lot.remaining));
  const restored = Math.min(credits, headroom);
  if (restored <= 0) return 0;
  const updated = await env.DB.prepare(
    "UPDATE credit_lots SET remaining = remaining + ? WHERE id = ? AND remaining + ? <= amount",
  ).bind(restored, String(lot.id), restored).run();
  return updated.meta.changes ? restored : 0;
}

/**
 * Split a prospective debit into trial/paid parts under the funding
 * policy, after lazy expiry. Throws nothing; callers decide the error.
 */
async function planSplit(
  env: Env,
  accountId: string,
  network: Network,
  credits: number,
  trialEligible: boolean,
  timestamp: number,
): Promise<{ split: CreditSplit; balance: NetworkBalance }> {
  await expireTrialLots(env, accountId, network, timestamp);
  const balance = await getNetworkBalance(env, accountId, network, timestamp);
  const trialUsed = trialEligible ? Math.min(credits, balance.trial_credits) : 0;
  return {
    balance,
    split: {
      trial_credits_used: trialUsed,
      paid_credits_used: credits - trialUsed,
      funding: fundingFor(credits, trialUsed),
    },
  };
}

function trialBlockedError(
  credits: number,
  balance: NetworkBalance,
  split: CreditSplit,
): OwnerzError {
  return new OwnerzError(
    "trial_credits_not_spendable",
    "Trial credits cannot pay for this. It needs topped-up (paid) credits; trial credits only cover non-metered tool runs and expire 30 days after the grant. No credits were charged.",
    402,
    {
      balance_credits: balance.available_credits,
      paid_credits: balance.paid_credits,
      trial_credits: balance.trial_credits,
      trial_expires_at: balance.trial_expires_at,
      estimated_cost_credits: credits,
      paid_credits_required: split.paid_credits_used,
      topup_tool: "create_topup",
    },
  );
}

export async function getNetworkBalance(
  env: Env,
  accountId: string,
  network: Network,
  timestamp: number = now(),
): Promise<NetworkBalance> {
  const account = await env.DB.prepare("SELECT id FROM accounts WHERE id = ?")
    .bind(accountId).first<Record<string, unknown>>();
  if (!account) throw new OwnerzError("account_not_found", "Account not found", 404);
  await ensureBalanceRow(env, accountId, network);
  // Lazy expiry backstop: expired trial credits leave available before
  // any reader can spend or display them.
  await expireTrialLots(env, accountId, network, timestamp);
  const row = await env.DB.prepare(
    `SELECT available_credits, reserved_credits, spent_credits
       FROM account_balances WHERE account_id = ? AND network = ?`,
  ).bind(accountId, network).first<Record<string, number>>();
  const available = row ? Number(row.available_credits) : 0;
  const lots = await trialLotState(env, accountId, network, timestamp);
  // Trial remainder can never exceed available; clamp so a drifted lot
  // row cannot make paid credits negative or invent spendable balance.
  const trial = Math.min(available, lots?.trialCredits ?? 0);
  return {
    network,
    available_credits: available,
    balance_credits: available,
    reserved_credits: row ? Number(row.reserved_credits) : 0,
    spent_credits: row ? Number(row.spent_credits) : 0,
    paid_credits: available - trial,
    trial_credits: trial,
    trial_expires_at: trial > 0 ? (lots?.trialExpiresAt ?? null) : null,
  };
}

/** Available credits for an auth context, or null if the account is gone. */
export async function availableCredits(env: Env, auth: AuthContext): Promise<number | null> {
  try {
    return (await getNetworkBalance(env, auth.accountId, authNetwork(auth))).available_credits;
  } catch (error) {
    if (error instanceof OwnerzError && error.code === "account_not_found") return null;
    throw error;
  }
}

export interface DebitCreditsOptions {
  /** When set, the credential's spending cap is consumed atomically-ish:
   *  cap failure reverses the debit exactly as the legacy paths did. */
  apiKeyId?: string;
  /** Timestamp for the api_keys expiry check (defaults to now). */
  timestamp?: number;
  /** Ledger entry written after a successful debit. */
  ledger?: { kind: string; reference: string; timestamp?: number; id?: string };
  /** Reverse the debit if the ledger insert fails. Default true: a
   *  debit without its ledger row must never stand. Only a caller
   *  that records the charge elsewhere may opt out explicitly. */
  reverseOnLedgerFailure?: boolean;
  insufficientMessage?: string;
  /** Include balance/estimate/topup details in the 402 (default true). */
  insufficientDetails?: boolean;
  spendingCapMessage?: string;
  /** Kill-switch rail for this debit (core guard, HTTP+MCP parity). */
  rail?: Rail;
  /**
   * Funding policy. Default false = paid-only: trial-lot credits can
   * never fund this debit (metered tools, Ownerz-key Lumo/Translate,
   * storage objects, anything payout-adjacent). Only non-metered tool
   * runs pass true (classification in src/tool-cost.ts).
   */
  trialEligible?: boolean;
}

export type DebitResult = NetworkBalance & CreditSplit;


/**
 * Conditional available-balance move with the spend-wall guard: after
 * trial lots are consumed, `available - live trial remainder` is the
 * paid portion plus the trial portion of this debit, so requiring it
 * to cover the full debit makes a paid-only debit unable to dip into
 * trial credits even under a concurrent eligible debit. Falls back to
 * the legacy conditional update on a pre-0047 database.
 */
async function moveAvailable(
  env: Env,
  accountId: string,
  network: Network,
  credits: number,
  timestamp: number,
  mode: "spend" | "reserve",
): Promise<boolean> {
  const set = mode === "spend"
    ? "available_credits = available_credits - ?, spent_credits = spent_credits + ?"
    : "available_credits = available_credits - ?, reserved_credits = reserved_credits + ?";
  try {
    const guarded = await env.DB.prepare(
      `UPDATE account_balances SET ${set}
        WHERE account_id = ? AND network = ? AND available_credits >= ?
          AND available_credits - COALESCE((
            SELECT SUM(remaining) FROM credit_lots
             WHERE account_id = ? AND network = ? AND kind LIKE 'trial%'
               AND remaining > 0 AND (expires_at IS NULL OR expires_at > ?)
          ), 0) >= ?`,
    ).bind(credits, credits, accountId, network, credits,
      accountId, network, timestamp, credits).run();
    return Boolean(guarded.meta.changes);
  } catch {
    const legacy = await env.DB.prepare(
      `UPDATE account_balances SET ${set}
        WHERE account_id = ? AND network = ? AND available_credits >= ?`,
    ).bind(credits, credits, accountId, network, credits).run();
    return Boolean(legacy.meta.changes);
  }
}

/**
 * The single debit helper. Conditional update on the auth network's
 * row only; insufficient balance and spending-cap failures charge
 * nothing. Trial-lot credits are consumed first only when the caller
 * declares the debit trial-eligible; otherwise the paid portion alone
 * must cover the debit, even when the total balance would. Returns
 * the post-debit balance with the funding split.
 */
export async function debitCredits(
  env: Env,
  accountId: string,
  network: Network,
  credits: number,
  options: DebitCreditsOptions = {},
): Promise<DebitResult> {
  requireNetworkEnabled(network);
  assertCredits(credits);
  // Core kill switch + value caps: every debit path (HTTP and MCP)
  // obeys the same incident brake before any balance mutation.
  await assertRailEnabled(env, options.rail ?? "credit_spend", network, { accountId });
  await assertValueCaps(env, { accountId, network, credits, kind: "spend" });
  if (options.ledger) {
    await assertLedgerReferenceNetwork(env, options.ledger.kind, options.ledger.reference, network);
  }
  await ensureBalanceRow(env, accountId, network);
  const timestamp = options.timestamp ?? now();
  const { split, balance } = await planSplit(
    env, accountId, network, credits, Boolean(options.trialEligible), timestamp,
  );
  if (split.paid_credits_used > balance.paid_credits) {
    await releaseValueCapReservation(env, { accountId, network, credits, kind: "spend" });
    if (balance.available_credits >= credits && balance.trial_credits > 0) {
      throw trialBlockedError(credits, balance, split);
    }
    throw new OwnerzError(
      "insufficient_balance",
      options.insufficientMessage ?? "Insufficient Ownerz credits",
      402,
      options.insufficientDetails === false ? {} : {
        balance_credits: balance.available_credits,
        paid_credits: balance.paid_credits,
        trial_credits: balance.trial_credits,
        estimated_cost_credits: credits,
        topup_tool: "create_topup",
      },
    );
  }
  // Consume the trial lot first so the guarded balance move below
  // sees the post-consume remainder and cannot dip into trial credits
  // on a paid-only debit.
  if (split.trial_credits_used > 0) {
    const taken = await consumeTrialLots(
      env, accountId, network, split.trial_credits_used, timestamp,
    );
    if (taken !== split.trial_credits_used) {
      await restoreTrialLots(env, accountId, network, taken, timestamp);
      await releaseValueCapReservation(env, { accountId, network, credits, kind: "spend" });
      throw new OwnerzError(
        "insufficient_balance",
        options.insufficientMessage ?? "Insufficient Ownerz credits",
        402,
        options.insufficientDetails === false ? {} : {
          balance_credits: balance.available_credits,
          paid_credits: balance.paid_credits,
          trial_credits: balance.trial_credits,
          estimated_cost_credits: credits,
          topup_tool: "create_topup",
        },
      );
    }
  }
  const moved = await moveAvailable(env, accountId, network, credits, timestamp, "spend");
  if (!moved) {
    await restoreTrialLots(env, accountId, network, split.trial_credits_used, timestamp);
    await releaseValueCapReservation(env, { accountId, network, credits, kind: "spend" });
    const fresh = await getNetworkBalance(env, accountId, network).catch(() => null);
    if (fresh && fresh.available_credits >= credits && fresh.trial_credits > 0
        && split.paid_credits_used > fresh.paid_credits) {
      throw trialBlockedError(credits, fresh, split);
    }
    throw new OwnerzError(
      "insufficient_balance",
      options.insufficientMessage ?? "Insufficient Ownerz credits",
      402,
      options.insufficientDetails === false ? {} : {
        balance_credits: fresh ? fresh.available_credits : 0,
        paid_credits: fresh ? fresh.paid_credits : 0,
        trial_credits: fresh ? fresh.trial_credits : 0,
        estimated_cost_credits: credits,
        topup_tool: "create_topup",
      },
    );
  }
  let debitReversed = false;
  try {
  await syncMirror(env, accountId, network);
  if (options.apiKeyId) {
    const spendKey = await env.DB.prepare(
      `UPDATE api_keys SET spent_credits = spent_credits + ?
        WHERE id = ? AND revoked_at IS NULL AND expires_at > ? AND spent_credits + ? <= spending_cap_credits`,
    ).bind(credits, options.apiKeyId, timestamp, credits).run();
    if (!spendKey.meta.changes) {
      await reverseDebit(env, accountId, network, credits, undefined, split.trial_credits_used);
      debitReversed = true;
      await releaseValueCapReservation(env, { accountId, network, credits, kind: "spend" });
      throw new OwnerzError(
        "spending_cap_exceeded",
        options.spendingCapMessage ?? "API key spending cap exceeded",
        402,
      );
    }
  }
  if (options.ledger) {
    try {
      await env.DB.prepare(
        "INSERT INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at, network) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).bind(
        options.ledger.id ?? id("led"),
        accountId,
        options.ledger.kind,
        -credits,
        options.ledger.reference,
        options.ledger.timestamp ?? now(),
        network,
      ).run();
    } catch (error) {
      if (options.reverseOnLedgerFailure !== false) {
        await reverseDebit(
          env, accountId, network, credits, options.apiKeyId, split.trial_credits_used,
        ).catch(() => undefined);
        debitReversed = true;
        await releaseValueCapReservation(env, { accountId, network, credits, kind: "spend" });
      } else {
        debitReversed = true; // caller opted out of reversal explicitly
      }
      throw error;
    }
  }
  } catch (error) {
    // Mirror/key failures after the balance move: the spending-cap
    // and ledger paths above already reversed (and rethrow their own
    // error); anything else here must not leave a bare debit behind.
    if (!debitReversed) {
      await reverseDebit(
        env, accountId, network, credits, options.apiKeyId, split.trial_credits_used,
      ).catch(() => undefined);
      await releaseValueCapReservation(env, { accountId, network, credits, kind: "spend" });
    }
    throw error;
  }
  return { ...(await getNetworkBalance(env, accountId, network)), ...split };
}

/**
 * Undo a debit's balance (and optionally key-spend) without a ledger
 * row. The trial portion returns to its lot when the lot is still
 * live; if it expired meanwhile that portion dies instead of becoming
 * paid credits.
 */
export async function reverseDebit(
  env: Env,
  accountId: string,
  network: Network,
  credits: number,
  apiKeyId?: string,
  trialCredits = 0,
): Promise<void> {
  await ensureBalanceRow(env, accountId, network);
  const trial = Math.max(0, Math.min(credits, Math.floor(trialCredits) || 0));
  const restored = trial > 0
    ? await restoreTrialLots(env, accountId, network, trial, now())
    : 0;
  const availableBack = credits - trial + restored;
  const statements = [
    env.DB.prepare(
      `UPDATE account_balances
          SET available_credits = available_credits + ?,
              spent_credits = MAX(0, spent_credits - ?)
        WHERE account_id = ? AND network = ?`,
    ).bind(availableBack, credits, accountId, network),
  ];
  if (network === "starknet-sepolia") statements.push(syncMirrorStatement(env, accountId));
  if (apiKeyId) {
    statements.push(env.DB.prepare(
      "UPDATE api_keys SET spent_credits = MAX(0, spent_credits - ?) WHERE id = ?",
    ).bind(credits, apiKeyId));
  }
  await env.DB.batch(statements);
}

/**
 * Trial-lot restore as a batchable statement for atomic terminal
 * transitions (core billing settle/refund). Returns the statement
 * plus how many credits it will restore, computed from the earliest
 * live lot's headroom; the statement itself is CAS-guarded on that
 * lot still having the headroom, so a raced restore cannot overshoot
 * the lot amount. Null statement when no live lot can take credits.
 */
export async function trialRestoreStatement(
  env: Env,
  accountId: string,
  network: Network,
  trialCredits: number,
  timestamp: number = now(),
): Promise<{ statement: ReturnType<Env["DB"]["prepare"]> | null; restored: number }> {
  const trial = Math.max(0, Math.floor(trialCredits) || 0);
  if (trial <= 0) return { statement: null, restored: 0 };
  let lot: Record<string, unknown> | null;
  try {
    lot = await env.DB.prepare(
      `SELECT id, amount, remaining FROM credit_lots
        WHERE account_id = ? AND network = ? AND kind LIKE 'trial%' AND remaining < amount
          AND (expires_at IS NULL OR expires_at > ?)
        ORDER BY expires_at ASC, created_at ASC LIMIT 1`,
    ).bind(accountId, network, timestamp).first<Record<string, unknown>>();
  } catch {
    return { statement: null, restored: 0 };
  }
  if (!lot) return { statement: null, restored: 0 };
  const restored = Math.min(trial, Math.max(0, Number(lot.amount) - Number(lot.remaining)));
  if (restored <= 0) return { statement: null, restored: 0 };
  return {
    restored,
    statement: env.DB.prepare(
      "UPDATE credit_lots SET remaining = remaining + ? WHERE id = ? AND remaining + ? <= amount",
    ).bind(restored, String(lot.id), restored),
  };
}

export interface RefundCreditsOptions {
  apiKeyId?: string;
  ledger?: { kind: string; reference: string; timestamp?: number; id?: string };
  /** Guard spent counters so a replayed refund cannot drive them
   *  negative (paid-file-unlock semantics). */
  guardSpent?: boolean;
  /** Trial-lot portion of the original debit. Returns to the lot when
   *  still live; dies if the lot expired meanwhile. Default 0 (paid). */
  trialCredits?: number;
}

/** Refund a previous debit on the same network, with optional ledger row. */
export async function refundCredits(
  env: Env,
  accountId: string,
  network: Network,
  credits: number,
  options: RefundCreditsOptions = {},
): Promise<void> {
  requireNetworkEnabled(network);
  if (!Number.isInteger(credits) || credits <= 0) return;
  if (options.ledger) {
    await assertLedgerReferenceNetwork(env, options.ledger.kind, options.ledger.reference, network);
  }
  await ensureBalanceRow(env, accountId, network);
  const trial = Math.max(0, Math.min(credits, Math.floor(options.trialCredits ?? 0) || 0));
  const restored = trial > 0
    ? await restoreTrialLots(env, accountId, network, trial, now())
    : 0;
  const availableBack = credits - trial + restored;
  const guard = options.guardSpent ? " AND spent_credits >= ?" : "";
  const statements = [];
  if (options.ledger) {
    // Ledger first, conditional on the same spent guard the balance
    // update uses: a replayed/guarded-out refund writes no ledger
    // row claiming money moved when it did not. Same batch, so the
    // balance/key/mirror updates below are atomic with it.
    statements.push(env.DB.prepare(
      `INSERT INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at, network)
       SELECT ?, ?, ?, ?, ?, ?, ?
        WHERE EXISTS (SELECT 1 FROM account_balances
                       WHERE account_id = ? AND network = ?${guard})`,
    ).bind(
      options.ledger.id ?? id("led"),
      accountId,
      options.ledger.kind,
      credits,
      options.ledger.reference,
      options.ledger.timestamp ?? now(),
      network,
      ...(options.guardSpent
        ? [accountId, network, credits]
        : [accountId, network]),
    ));
  }
  statements.push(env.DB.prepare(
    `UPDATE account_balances
        SET available_credits = available_credits + ?, spent_credits = spent_credits - ?
      WHERE account_id = ? AND network = ?${guard}`,
  ).bind(...(options.guardSpent
    ? [availableBack, credits, accountId, network, credits]
    : [availableBack, credits, accountId, network])));
  if (network === "starknet-sepolia") statements.push(syncMirrorStatement(env, accountId));
  if (options.apiKeyId) {
    statements.push(env.DB.prepare(
      `UPDATE api_keys SET spent_credits = spent_credits - ? WHERE id = ?${options.guardSpent ? " AND spent_credits >= ?" : ""}`,
    ).bind(...(options.guardSpent
      ? [credits, options.apiKeyId, credits]
      : [credits, options.apiKeyId])));
  }
  await env.DB.batch(statements);
}

/**
 * Reserve credits for a running job: available -> reserved. Returns
 * the funding split, or null when the balance (under the funding
 * policy) cannot cover the reservation. Paid-only by default, exactly
 * like debitCredits; trial-eligible reservations consume the trial
 * lot first and the split must be carried on the job row so settle /
 * refund / release know which portion was trial.
 */
export async function reserveCredits(
  env: Env,
  accountId: string,
  network: Network,
  credits: number,
  rail: Rail = "tool_execution",
  options: { trialEligible?: boolean; timestamp?: number } = {},
): Promise<CreditSplit | null> {
  requireNetworkEnabled(network);
  await assertRailEnabled(env, rail, network, { accountId });
  if (credits > 0) await assertValueCaps(env, { accountId, network, credits, kind: "spend" });
  // Free tools quote 0 credits; reserving zero is a no-op success.
  if (credits === 0) return { trial_credits_used: 0, paid_credits_used: 0, funding: "free" };
  assertCredits(credits);
  await ensureBalanceRow(env, accountId, network);
  const timestamp = options.timestamp ?? now();
  const { split, balance } = await planSplit(
    env, accountId, network, credits, Boolean(options.trialEligible), timestamp,
  );
  if (split.paid_credits_used > balance.paid_credits
      || balance.available_credits < credits) {
    await releaseValueCapReservation(env, { accountId, network, credits, kind: "spend" });
    return null;
  }
  if (split.trial_credits_used > 0) {
    const taken = await consumeTrialLots(
      env, accountId, network, split.trial_credits_used, timestamp,
    );
    if (taken !== split.trial_credits_used) {
      await restoreTrialLots(env, accountId, network, taken, timestamp);
      await releaseValueCapReservation(env, { accountId, network, credits, kind: "spend" });
      return null;
    }
  }
  const moved = await moveAvailable(env, accountId, network, credits, timestamp, "reserve");
  if (!moved) {
    await restoreTrialLots(env, accountId, network, split.trial_credits_used, timestamp);
    await releaseValueCapReservation(env, { accountId, network, credits, kind: "spend" });
    return null;
  }
  await syncMirror(env, accountId, network);
  return split;
}

/**
 * Release a reservation back to available (spending-cap failure path).
 * The trial portion returns to its lot when still live.
 */
export async function releaseReservation(
  env: Env,
  accountId: string,
  network: Network,
  credits: number,
  trialCredits = 0,
): Promise<void> {
  await ensureBalanceRow(env, accountId, network);
  const trial = Math.max(0, Math.min(credits, Math.floor(trialCredits) || 0));
  const restored = trial > 0
    ? await restoreTrialLots(env, accountId, network, trial, now())
    : 0;
  await env.DB.prepare(
    `UPDATE account_balances
        SET available_credits = available_credits + ?,
            reserved_credits = MAX(0, reserved_credits - ?)
      WHERE account_id = ? AND network = ?`,
  ).bind(credits - trial + restored, credits, accountId, network).run();
  await syncMirror(env, accountId, network);
}

/** Settle statement for a delivered job: reserved -> spent. The trial
 *  lot was already consumed at reserve time, so settle moves no lots. */
export function settleReservationStatement(env: Env, accountId: string, network: Network, credits: number) {
  return env.DB.prepare(
    `UPDATE account_balances
        SET reserved_credits = MAX(0, reserved_credits - ?), spent_credits = spent_credits + ?
      WHERE account_id = ? AND network = ?`,
  ).bind(credits, credits, accountId, network);
}

/**
 * Refund a failed job's reservation: reserved -> available, with the
 * trial portion returning to its lot when still live (it dies if the
 * lot expired while the job ran). Exactly-once is the caller's job
 * status transition, as before.
 */
export async function refundReservation(
  env: Env,
  accountId: string,
  network: Network,
  credits: number,
  trialCredits = 0,
): Promise<void> {
  await ensureBalanceRow(env, accountId, network);
  const trial = Math.max(0, Math.min(credits, Math.floor(trialCredits) || 0));
  const restored = trial > 0
    ? await restoreTrialLots(env, accountId, network, trial, now())
    : 0;
  const statements = [
    env.DB.prepare(
      `UPDATE account_balances
          SET available_credits = available_credits + ?,
              reserved_credits = MAX(0, reserved_credits - ?)
        WHERE account_id = ? AND network = ?`,
    ).bind(credits - trial + restored, credits, accountId, network),
  ];
  if (network === "starknet-sepolia") statements.push(syncMirrorStatement(env, accountId));
  await env.DB.batch(statements);
}

/** Refund statement for a failed job: reserved -> available.
 *  Paid-only legacy form; lot-aware callers use refundReservation. */
export function refundReservationStatement(env: Env, accountId: string, network: Network, credits: number) {
  return env.DB.prepare(
    `UPDATE account_balances
        SET available_credits = available_credits + ?,
            reserved_credits = MAX(0, reserved_credits - ?)
      WHERE account_id = ? AND network = ?`,
  ).bind(credits, credits, accountId, network);
}
