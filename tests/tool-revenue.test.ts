import { describe, expect, it } from "vitest";
import { runTool } from "../src/core";
import {
  claimCreatorCredits,
  computeSplit,
  creatorEarnings,
  planToolRevenueSplit,
} from "../src/tool-revenue";
import type { AuthContext, Env } from "../src/types";

interface DatabaseSyncInstance {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...params: unknown[]): { changes: number | bigint };
    get(...params: unknown[]): Record<string, unknown> | undefined;
    all(...params: unknown[]): Record<string, unknown>[];
  };
}
type DatabaseSyncConstructor = new (path: string) => DatabaseSyncInstance;
declare const process: { cwd(): string };
const { DatabaseSync } = await import("node:sqlite" as string) as { DatabaseSync: DatabaseSyncConstructor };
const { readFileSync } = await import("node:fs" as string) as { readFileSync(path: string, encoding: string): string };
const { join } = await import("node:path" as string) as { join(...parts: string[]): string };

class FakeStatement {
  private params: unknown[] = [];
  constructor(private db: DatabaseSyncInstance, private sql: string) {}
  bind(...params: unknown[]) { this.params = params; return this; }
  async first<T>() { return (this.db.prepare(this.sql).get(...this.params) ?? null) as T | null; }
  async all<T>() { return { results: this.db.prepare(this.sql).all(...this.params) as T[] }; }
  async run() { return { meta: { changes: Number(this.db.prepare(this.sql).run(...this.params).changes) } }; }
}
class FakeD1 {
  constructor(private db: DatabaseSyncInstance) {}
  prepare(sql: string) { return new FakeStatement(this.db, sql); }
  async batch(statements: FakeStatement[]) {
    const results = [];
    for (const statement of statements) results.push(await statement.run());
    return results;
  }
}

const ts = () => Math.floor(Date.now() / 1000);

function makeEnv(enabled = true) {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const migration of ["0001_init.sql", "0032_account_balances_by_network.sql", "0033_ledger_jobs_receipts_by_network.sql", "0035_payment_intents_by_network.sql", "0005_security_ops.sql", "0024_tool_contributions.sql"]) {
    db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  }
  for (const [id, wallet, balance] of [
    ["acct_payer", `0x${"a".repeat(64)}`, 500],
    ["acct_creator", `0x${"b".repeat(64)}`, 0],
  ] as const) {
    db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, ?, 0, 0, ?)")
      .run(id, wallet, balance, ts());
    db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at)
                VALUES (?, ?, ?, ?, ?, 10000, 0, ?, ?)`)
      .run(`key_${id}`, id, `hash_${id}`, "ownerz_test", JSON.stringify(["tools:run", "balance:read"]), ts() + 86400, ts());
  }
  db.prepare(`INSERT INTO tool_contributors
    (tool_id, creator_account_id, creator_wallet_address, revenue_share_bps, payout_mode, status, approved_at, created_at, updated_at)
    VALUES ('text_to_pdf', 'acct_creator', ?, 8000, 'credits', 'approved', ?, ?, ?)`)
    .run(`0x${"b".repeat(64)}`, ts(), ts(), ts());
  // Payer balance is backed by a real paid top-up (promo credits never accrue).
  db.prepare("INSERT INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at) VALUES ('led_topup', 'acct_payer', 'topup', 500, 'intent_test', ?)").run(ts());
  const env = {
    DB: new FakeD1(db),
    KV: { get: async () => null, put: async () => undefined },
    TOOL_CONTRIBUTIONS_ENABLED: enabled ? "true" : undefined,
    RESULT_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  } as unknown as Env;
  return { db, env };
}

const payer: AuthContext = {
  accountId: "acct_payer", apiKeyId: "key_acct_payer",
  walletAddress: `0x${"a".repeat(64)}`, scopes: ["tools:run"], spendingCapCredits: 10000,
};
const creator: AuthContext = {
  accountId: "acct_creator", apiKeyId: "key_acct_creator",
  walletAddress: `0x${"b".repeat(64)}`, scopes: ["tools:run"], spendingCapCredits: 10000,
};

describe("tool revenue split", () => {
  it("splits exactly in microcredits, remainder to platform", () => {
    expect(computeSplit(10, 8000)).toEqual({ creatorMicrocredits: 8_000_000, platformMicrocredits: 2_000_000 });
    expect(computeSplit(5, 8000)).toEqual({ creatorMicrocredits: 4_000_000, platformMicrocredits: 1_000_000 });
    expect(computeSplit(1, 3333)).toEqual({ creatorMicrocredits: 333_300, platformMicrocredits: 666_700 });
    expect(() => computeSplit(10, 10001)).toThrow();
  });

  it("accrues 80% to the creator on a delivered job, exactly once", async () => {
    const { db, env } = makeEnv();
    const first = await runTool(env, payer, "text_to_pdf", { text: "hello" }, "idem-rev-1");
    expect(first.status).toBe("delivered");
    const replay = await runTool(env, payer, "text_to_pdf", { text: "hello" }, "idem-rev-1");
    expect(replay.job_id).toBe(first.job_id);
    const splits = db.prepare("SELECT * FROM tool_revenue_splits").all();
    expect(splits).toHaveLength(1);
    expect(Number(splits[0].gross_credits)).toBe(first.credits);
    expect(Number(splits[0].creator_microcredits)).toBe(Math.floor(first.credits * 800_000));
    const earnings = await creatorEarnings(env, creator);
    expect(earnings.accrued_credits).toBeCloseTo(first.credits * 0.8);
  });

  it("accrues nothing when gated off or on creator self-use", async () => {
    const gated = makeEnv(false);
    await runTool(gated.env, payer, "text_to_pdf", { text: "hi" }, "idem-gated");
    expect(gated.db.prepare("SELECT COUNT(*) AS n FROM tool_revenue_splits").get()?.n).toBe(0);

    const { db, env } = makeEnv();
    db.prepare("UPDATE accounts SET balance_credits = 500 WHERE id = 'acct_creator'").run();
    await runTool(env, creator, "text_to_pdf", { text: "mine" }, "idem-self");
    expect(db.prepare("SELECT COUNT(*) AS n FROM tool_revenue_splits").get()?.n).toBe(0);
    expect(await planToolRevenueSplit(env, { toolId: "summarize", payerAccountId: "acct_payer", grossCredits: 12 })).toBeNull();
  });

  it("promo credits never accrue earnings", async () => {
    const { db, env } = makeEnv();
    db.prepare("DELETE FROM ledger_entries WHERE kind = 'topup'").run();
    await runTool(env, payer, "text_to_pdf", { text: "free" }, "idem-promo");
    expect(db.prepare("SELECT COUNT(*) AS n FROM tool_revenue_splits").get()?.n).toBe(0);
  });

  it("claims whole credits once, remainder stays accrued", async () => {
    const { db, env } = makeEnv();
    // Two 8-credit jobs: 7.2 + 7.2 = 14.4 accrued, claim 14, 0.4 remains.
    await runTool(env, payer, "text_to_pdf", { text: "one" }, "idem-c1");
    await runTool(env, payer, "text_to_pdf", { text: "two" }, "idem-c2");
    const before = await creatorEarnings(env, creator);
    expect(before.claimable_credits).toBe(14);
    const claimed = await claimCreatorCredits(env, creator);
    expect(claimed.claimed_credits).toBe(14);
    expect(claimed.accrued_credits).toBeCloseTo(0.4);
    const balance = db.prepare("SELECT balance_credits FROM accounts WHERE id = 'acct_creator'").get();
    expect(Number(balance?.balance_credits)).toBe(14);
    const ledger = db.prepare("SELECT * FROM ledger_entries WHERE kind = 'tool_revenue'").all();
    expect(ledger).toHaveLength(1);
    await expect(claimCreatorCredits(env, creator)).rejects.toThrow(/No whole credits/);
  });
});
