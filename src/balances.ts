import { authNetwork, credentialNetwork, requireNetworkEnabled, type Network } from "./network";
import { OwnerzError, type AuthContext, type Env } from "./types";

/**
 * Per-network balances (Phase 0 slices 0.2/0.3) — the single debit path.
 *
 * `account_balances(account_id, network)` is the source of truth.
 * The legacy `accounts.balance_credits / reserved_credits /
 * spent_credits` columns are mirror-written for Sepolia for one
 * release (syncMirrorStatement) so older readers stay correct; they
 * are never read to decide a debit. Mainnet rows are created lazily
 * at zero and are never debitable while mainnet is hard-disabled
 * (requireNetworkEnabled runs before any balance mutation).
 *
 * This module is re-exported from src/core.ts as the core debit
 * helper. It lives in its own file only to avoid an import cycle:
 * core imports tool-revenue, and tool-revenue credits balances here.
 */

export interface NetworkBalance {
  network: Network;
  available_credits: number;
  balance_credits: number;
  reserved_credits: number;
  spent_credits: number;
}

const id = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;
const now = () => Math.floor(Date.now() / 1000);

function assertCredits(credits: number): void {
  if (!Number.isInteger(credits) || credits <= 0) {
    throw new OwnerzError("invalid_credits", "credits must be a positive integer", 400);
  }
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

export async function getNetworkBalance(
  env: Env,
  accountId: string,
  network: Network,
): Promise<NetworkBalance> {
  const account = await env.DB.prepare("SELECT id FROM accounts WHERE id = ?")
    .bind(accountId).first<Record<string, unknown>>();
  if (!account) throw new OwnerzError("account_not_found", "Account not found", 404);
  await ensureBalanceRow(env, accountId, network);
  const row = await env.DB.prepare(
    `SELECT available_credits, reserved_credits, spent_credits
       FROM account_balances WHERE account_id = ? AND network = ?`,
  ).bind(accountId, network).first<Record<string, number>>();
  const available = row ? Number(row.available_credits) : 0;
  return {
    network,
    available_credits: available,
    balance_credits: available,
    reserved_credits: row ? Number(row.reserved_credits) : 0,
    spent_credits: row ? Number(row.spent_credits) : 0,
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
  /** Reverse the debit if the ledger insert fails (proton-translate). */
  reverseOnLedgerFailure?: boolean;
  insufficientMessage?: string;
  /** Include balance/estimate/topup details in the 402 (default true). */
  insufficientDetails?: boolean;
  spendingCapMessage?: string;
}

/**
 * The single debit helper. Conditional update on the auth network's
 * row only; insufficient balance and spending-cap failures charge
 * nothing. Returns the post-debit balance.
 */
export async function debitCredits(
  env: Env,
  accountId: string,
  network: Network,
  credits: number,
  options: DebitCreditsOptions = {},
): Promise<NetworkBalance> {
  requireNetworkEnabled(network);
  assertCredits(credits);
  if (options.ledger) {
    await assertLedgerReferenceNetwork(env, options.ledger.kind, options.ledger.reference, network);
  }
  await ensureBalanceRow(env, accountId, network);
  const debit = await env.DB.prepare(
    `UPDATE account_balances
        SET available_credits = available_credits - ?, spent_credits = spent_credits + ?
      WHERE account_id = ? AND network = ? AND available_credits >= ?`,
  ).bind(credits, credits, accountId, network, credits).run();
  if (!debit.meta.changes) {
    const balance = await getNetworkBalance(env, accountId, network).catch(() => null);
    throw new OwnerzError(
      "insufficient_balance",
      options.insufficientMessage ?? "Insufficient Ownerz credits",
      402,
      options.insufficientDetails === false ? {} : {
        balance_credits: balance ? balance.available_credits : 0,
        estimated_cost_credits: credits,
        topup_tool: "create_topup",
      },
    );
  }
  await syncMirror(env, accountId, network);
  if (options.apiKeyId) {
    const spendKey = await env.DB.prepare(
      `UPDATE api_keys SET spent_credits = spent_credits + ?
        WHERE id = ? AND revoked_at IS NULL AND expires_at > ? AND spent_credits + ? <= spending_cap_credits`,
    ).bind(credits, options.apiKeyId, options.timestamp ?? now(), credits).run();
    if (!spendKey.meta.changes) {
      await reverseDebit(env, accountId, network, credits);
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
      if (options.reverseOnLedgerFailure) {
        await reverseDebit(env, accountId, network, credits, options.apiKeyId).catch(() => undefined);
      }
      throw error;
    }
  }
  return getNetworkBalance(env, accountId, network);
}

/** Undo a debit's balance (and optionally key-spend) without a ledger row. */
export async function reverseDebit(
  env: Env,
  accountId: string,
  network: Network,
  credits: number,
  apiKeyId?: string,
): Promise<void> {
  await ensureBalanceRow(env, accountId, network);
  await env.DB.prepare(
    `UPDATE account_balances
        SET available_credits = available_credits + ?,
            spent_credits = MAX(0, spent_credits - ?)
      WHERE account_id = ? AND network = ?`,
  ).bind(credits, credits, accountId, network).run();
  await syncMirror(env, accountId, network);
  if (apiKeyId) {
    await env.DB.prepare("UPDATE api_keys SET spent_credits = MAX(0, spent_credits - ?) WHERE id = ?")
      .bind(credits, apiKeyId).run();
  }
}

export interface RefundCreditsOptions {
  apiKeyId?: string;
  ledger?: { kind: string; reference: string; timestamp?: number; id?: string };
  /** Guard spent counters so a replayed refund cannot drive them
   *  negative (paid-file-unlock semantics). */
  guardSpent?: boolean;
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
  const guard = options.guardSpent ? " AND spent_credits >= ?" : "";
  const statements = [
    env.DB.prepare(
      `UPDATE account_balances
          SET available_credits = available_credits + ?, spent_credits = spent_credits - ?
        WHERE account_id = ? AND network = ?${guard}`,
    ).bind(...(options.guardSpent
      ? [credits, credits, accountId, network, credits]
      : [credits, credits, accountId, network])),
  ];
  if (network === "starknet-sepolia") statements.push(syncMirrorStatement(env, accountId));
  if (options.apiKeyId) {
    statements.push(env.DB.prepare(
      `UPDATE api_keys SET spent_credits = spent_credits - ? WHERE id = ?${options.guardSpent ? " AND spent_credits >= ?" : ""}`,
    ).bind(...(options.guardSpent
      ? [credits, options.apiKeyId, credits]
      : [credits, options.apiKeyId])));
  }
  if (options.ledger) {
    statements.push(env.DB.prepare(
      "INSERT INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at, network) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).bind(
      options.ledger.id ?? id("led"),
      accountId,
      options.ledger.kind,
      credits,
      options.ledger.reference,
      options.ledger.timestamp ?? now(),
      network,
    ));
  }
  await env.DB.batch(statements);
}

/** Reserve credits for a running job: available -> reserved. */
export async function reserveCredits(
  env: Env,
  accountId: string,
  network: Network,
  credits: number,
): Promise<boolean> {
  requireNetworkEnabled(network);
  // Free tools quote 0 credits; reserving zero is a no-op success.
  if (credits === 0) return true;
  assertCredits(credits);
  await ensureBalanceRow(env, accountId, network);
  const result = await env.DB.prepare(
    `UPDATE account_balances
        SET available_credits = available_credits - ?, reserved_credits = reserved_credits + ?
      WHERE account_id = ? AND network = ? AND available_credits >= ?`,
  ).bind(credits, credits, accountId, network, credits).run();
  if (!result.meta.changes) return false;
  await syncMirror(env, accountId, network);
  return true;
}

/** Release a reservation back to available (spending-cap failure path). */
export async function releaseReservation(
  env: Env,
  accountId: string,
  network: Network,
  credits: number,
): Promise<void> {
  await ensureBalanceRow(env, accountId, network);
  await env.DB.prepare(
    `UPDATE account_balances
        SET available_credits = available_credits + ?,
            reserved_credits = MAX(0, reserved_credits - ?)
      WHERE account_id = ? AND network = ?`,
  ).bind(credits, credits, accountId, network).run();
  await syncMirror(env, accountId, network);
}

/** Settle statement for a delivered job: reserved -> spent. */
export function settleReservationStatement(env: Env, accountId: string, network: Network, credits: number) {
  return env.DB.prepare(
    `UPDATE account_balances
        SET reserved_credits = MAX(0, reserved_credits - ?), spent_credits = spent_credits + ?
      WHERE account_id = ? AND network = ?`,
  ).bind(credits, credits, accountId, network);
}

/** Refund statement for a failed job: reserved -> available. */
export function refundReservationStatement(env: Env, accountId: string, network: Network, credits: number) {
  return env.DB.prepare(
    `UPDATE account_balances
        SET available_credits = available_credits + ?,
            reserved_credits = MAX(0, reserved_credits - ?)
      WHERE account_id = ? AND network = ?`,
  ).bind(credits, credits, accountId, network);
}
