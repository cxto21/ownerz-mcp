import { describe, expect, it } from "vitest";
import {
  assertRailEnabled, assertValueCaps, operationalStatus, reconciliationReport,
  recordEscrowRelease, releaseOwedReport, releaseValueCapReservation, valueCapsFor,
} from "../src/ops-guard";
import { runTool } from "../src/core";
import { debitCredits } from "../src/balances";
import { setOperationalBlock } from "../src/security";
import { navbarHtml, NAVBAR_CSS } from "../src/navbar";
import type { AuthContext, Env } from "../src/types";

// Node's built-in SQLite as a D1-shaped test double (same pattern as
// tests/security.test.ts). Only the tables the guard touches are created.
interface DatabaseSyncInstance {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...params: unknown[]): { changes: number | bigint };
    get(...params: unknown[]): Record<string, unknown> | undefined;
    all(...params: unknown[]): Record<string, unknown>[];
  };
}
type DatabaseSyncConstructor = new (path: string) => DatabaseSyncInstance;
const { DatabaseSync } = await import("node:sqlite" as string) as { DatabaseSync: DatabaseSyncConstructor };

class FakeStatement {
  private params: unknown[] = [];
  constructor(private db: DatabaseSyncInstance, private sql: string) {}
  bind(...params: unknown[]) { this.params = params; return this; }
  async first<T>() { return (this.db.prepare(this.sql).get(...this.params) ?? null) as T | null; }
  async all<T>() { return { results: this.db.prepare(this.sql).all(...this.params) as T[] }; }
  async run() {
    const result = this.db.prepare(this.sql).run(...this.params);
    return { meta: { changes: Number(result.changes) } };
  }
}
class FakeD1 {
  constructor(private db: DatabaseSyncInstance) {}
  prepare(sql: string) { return new FakeStatement(this.db, sql); }
  async batch(statements: FakeStatement[]) {
    this.db.exec("BEGIN");
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      this.db.exec("COMMIT");
      return results;
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }
}

function makeEnv(extra: Record<string, string> = {}): { env: Env; db: DatabaseSyncInstance } {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE operational_flags (flag_key TEXT PRIMARY KEY, blocked INTEGER NOT NULL,
      reason_code TEXT NOT NULL, updated_by_hash TEXT, updated_at INTEGER NOT NULL);
    CREATE TABLE security_audit_events (id TEXT PRIMARY KEY, account_id TEXT, actor_type TEXT,
      event_type TEXT, outcome TEXT, request_id TEXT, subject_hash TEXT, metadata_json TEXT,
      created_at INTEGER);
    CREATE TABLE accounts (id TEXT PRIMARY KEY, wallet_address TEXT, balance_credits INTEGER DEFAULT 0,
      reserved_credits INTEGER DEFAULT 0, spent_credits INTEGER DEFAULT 0);
    CREATE TABLE account_balances (account_id TEXT, network TEXT, available_credits INTEGER DEFAULT 0,
      reserved_credits INTEGER DEFAULT 0, spent_credits INTEGER DEFAULT 0,
      PRIMARY KEY (account_id, network));
    CREATE TABLE ledger_entries (id TEXT PRIMARY KEY, account_id TEXT, kind TEXT,
      amount_credits INTEGER, reference_id TEXT, created_at INTEGER, network TEXT);
    CREATE TABLE payment_intents (id TEXT PRIMARY KEY, account_id TEXT, credits INTEGER,
      status TEXT, created_at INTEGER, network TEXT, beneficiary_address TEXT,
      intent_hash TEXT, payment_link_id TEXT, released_at INTEGER, release_tx_hash TEXT,
      currency TEXT, amount_atomic TEXT, credited_at INTEGER);
    CREATE TABLE jobs (id TEXT PRIMARY KEY, status TEXT, updated_at INTEGER);
    INSERT INTO accounts (id, wallet_address, balance_credits) VALUES ('acct_1', '0x123', 100000);
    INSERT INTO account_balances VALUES ('acct_1', 'starknet-sepolia', 100000, 0, 0);
    INSERT INTO account_balances VALUES ('acct_1', 'starknet-mainnet', 0, 0, 0);
  `);
  const env = { DB: new FakeD1(db), KV: {}, ...extra } as unknown as Env;
  return { env, db };
}

const auth: AuthContext = {
  accountId: "acct_1", apiKeyId: "key_1", walletAddress: "0x123",
  scopes: ["tools:run", "topup:create"], spendingCapCredits: 100000,
  network: "starknet-sepolia",
};

describe("core kill switch (HTTP+MCP parity)", () => {
  it("blocks MCP run_tool via the shared core path when a block is set", async () => {
    const { env } = makeEnv();
    await setOperationalBlock(env, {
      operation: "tool_execution", blocked: true,
      reasonCode: "incident", actorSubject: "test-operator",
    });
    // runTool is exactly what the MCP run_tool handler calls: the old
    // HTTP-only guard bypass is closed.
    await expect(runTool(env, auth, "text_to_pdf", { text: "hello" }, "idem-1"))
      .rejects.toMatchObject({ code: "operation_disabled", status: 503 });
    await setOperationalBlock(env, {
      operation: "tool_execution", blocked: false,
      reasonCode: "resolved", actorSubject: "test-operator",
    });
    await expect(assertRailEnabled(env, "tool_execution", "starknet-sepolia"))
      .resolves.toBeUndefined();
  });

  it("kill switch is per rail and per network", async () => {
    const { env } = makeEnv();
    await setOperationalBlock(env, {
      operation: "topup_private:starknet-sepolia", blocked: true,
      reasonCode: "rail_incident", actorSubject: "test-operator",
    });
    await expect(assertRailEnabled(env, "topup_private", "starknet-sepolia"))
      .rejects.toMatchObject({ code: "operation_disabled" });
    // Other rails and the legacy topup operation stay open.
    await expect(assertRailEnabled(env, "topup_public", "starknet-sepolia"))
      .resolves.toBeUndefined();
    await expect(assertRailEnabled(env, "payment_link", "starknet-sepolia"))
      .resolves.toBeUndefined();
    const status = await operationalStatus(env);
    expect(status.operational_blocks.map((b) => b.flag_key)).toContain("topup_private:starknet-sepolia");
    expect((status.rails as any)["starknet-sepolia"].topup_private).toBe("blocked");
    // Mainnet is open: a Sepolia rail block does not brake mainnet.
    expect((status.rails as any)["starknet-mainnet"].topup_private).toBe("enabled");
    expect(status.mainnet_enabled).toBe(true);
    await expect(assertRailEnabled(env, "topup_private", "starknet-mainnet"))
      .resolves.toBeUndefined();
    // And a mainnet rail block brakes only mainnet.
    await setOperationalBlock(env, {
      operation: "topup_private:starknet-mainnet", blocked: true,
      reasonCode: "rail_incident", actorSubject: "test-operator",
    });
    await expect(assertRailEnabled(env, "topup_private", "starknet-mainnet"))
      .rejects.toMatchObject({ code: "operation_disabled" });
    await expect(assertRailEnabled(env, "topup_public", "starknet-mainnet"))
      .resolves.toBeUndefined();
    const blocked = await operationalStatus(env);
    expect((blocked.rails as any)["starknet-mainnet"].topup_private).toBe("blocked");
    expect((blocked.rails as any)["starknet-mainnet"].topup_public).toBe("enabled");
  });

  it("environment kill switch blocks core debits; invalid flag keys fail closed", async () => {
    const { env } = makeEnv({ OWNERZ_KILL_SWITCH: "true" });
    await expect(debitCredits(env, "acct_1", "starknet-sepolia", 10))
      .rejects.toMatchObject({ code: "operation_disabled" });
    await expect(setOperationalBlock(env, {
      operation: "not_a_rail", blocked: true, reasonCode: "x", actorSubject: "op",
    })).rejects.toMatchObject({ code: "invalid_security_identifier" });
  });
});

describe("value caps", () => {
  it("mainnet defaults are USD 10/20/200; sepolia defaults do not break current use", () => {
    const { env } = makeEnv();
    expect(valueCapsFor(env, "starknet-mainnet")).toEqual({
      perIntentCredits: 1000, accountDayCredits: 2000, globalDayCredits: 20000,
    });
    expect(valueCapsFor(env, "starknet-sepolia").accountDayCredits).toBeGreaterThanOrEqual(100000);
  });

  it("mainnet per-intent cap rejects above 1000 credits before any debit", async () => {
    const { env, db } = makeEnv();
    db.exec("UPDATE account_balances SET available_credits = 5000 WHERE network = 'starknet-mainnet'");
    await expect(assertValueCaps(env, {
      accountId: "acct_1", network: "starknet-mainnet", credits: 1001, kind: "spend",
    })).rejects.toMatchObject({ code: "value_cap_exceeded", status: 429 });
    await expect(debitCredits(env, "acct_1", "starknet-mainnet", 1001))
      .rejects.toMatchObject({ code: "value_cap_exceeded" });
    const row = db.prepare("SELECT available_credits FROM account_balances WHERE network='starknet-mainnet'")
      .get() as Record<string, unknown>;
    expect(Number(row.available_credits)).toBe(5000);
    // Within the cap, a funded mainnet balance is debitable and only
    // the mainnet row moves.
    await debitCredits(env, "acct_1", "starknet-mainnet", 1000);
    const after = db.prepare(
      "SELECT network, available_credits FROM account_balances ORDER BY network",
    ).all() as Array<Record<string, unknown>>;
    expect(after).toEqual([
      { network: "starknet-mainnet", available_credits: 4000 },
      { network: "starknet-sepolia", available_credits: 100000 },
    ]);
  });

  it("account/day cap rejects before debit and charges nothing", async () => {
    const { env, db } = makeEnv({ OWNERZ_CAP_SEPOLIA_ACCOUNT_DAY_CREDITS: "100" });
    const now = Math.floor(Date.now() / 1000);
    db.prepare("INSERT INTO ledger_entries VALUES ('l1','acct_1','tool_spend',-90,'job1',?,'starknet-sepolia')")
      .run(now);
    await expect(assertValueCaps(env, {
      accountId: "acct_1", network: "starknet-sepolia", credits: 20, kind: "spend",
    })).rejects.toMatchObject({ code: "value_cap_exceeded", status: 429 });
    await expect(debitCredits(env, "acct_1", "starknet-sepolia", 20))
      .rejects.toMatchObject({ code: "value_cap_exceeded" });
    const row = db.prepare("SELECT available_credits FROM account_balances WHERE network='starknet-sepolia'")
      .get() as Record<string, unknown>;
    expect(Number(row.available_credits)).toBe(100000);
    // Under the cap still works.
    await expect(assertValueCaps(env, {
      accountId: "acct_1", network: "starknet-sepolia", credits: 10, kind: "spend",
    })).resolves.toBeUndefined();
  });
});

describe("reconciliation", () => {
  it("clean state reports no alert; mismatch sets the alert flag", async () => {
    const { env, db } = makeEnv();
    const clean = await reconciliationReport(env);
    expect(clean.alert).toBe(false);
    expect(clean.ok).toBe(true);
    db.exec("UPDATE accounts SET balance_credits = 999 WHERE id = 'acct_1'");
    const dirty = await reconciliationReport(env);
    expect(dirty.alert).toBe(true);
    expect(dirty.checks.find((c) => c.code === "sepolia_mirror_mismatch")?.count).toBe(1);
  });

  it("nonzero mainnet balance is normal; negative mainnet balance alerts", async () => {
    const { env, db } = makeEnv();
    // Mainnet is open and topped up: a positive balance is not a mismatch.
    db.exec("UPDATE account_balances SET available_credits = 500 WHERE network = 'starknet-mainnet'");
    const funded = await reconciliationReport(env);
    expect(funded.alert).toBe(false);
    expect(funded.ok).toBe(true);
    expect(funded.checks.find((c) => c.code === "mainnet_negative_balances")?.count).toBe(0);
    // A negative mainnet balance is the invariant violation.
    db.exec("UPDATE account_balances SET available_credits = -5 WHERE network = 'starknet-mainnet'");
    const report = await reconciliationReport(env);
    expect(report.alert).toBe(true);
    expect(report.checks.find((c) => c.code === "mainnet_negative_balances")?.count).toBe(1);
    expect(report.checks.find((c) => c.code === "negative_balances")?.count).toBe(1);
  });
});

describe("escrow release recording + beneficiary check", () => {
  const beneficiary = "0x00000000000000000000000000000000000000000000000000000000000000ab";
  it("refuses a mismatched beneficiary and writes nothing", async () => {
    const { env, db } = makeEnv();
    db.prepare(`INSERT INTO payment_intents (id, account_id, credits, status, created_at, network,
      beneficiary_address, intent_hash, payment_link_id) VALUES ('pay_1','acct_1',500,'credited',1,
      'starknet-sepolia', ?, '0xabc', 'link_1')`).run(beneficiary);
    await expect(recordEscrowRelease(env, {
      intentId: "pay_1", beneficiary: "0xcd", txHash: "0x1234",
    })).rejects.toMatchObject({ code: "beneficiary_mismatch" });
    const row = db.prepare("SELECT released_at FROM payment_intents WHERE id='pay_1'")
      .get() as Record<string, unknown>;
    expect(row.released_at).toBeNull();
  });

  it("records released_at/release_tx_hash exactly once; replay is a no-op", async () => {
    const { env, db } = makeEnv();
    db.prepare(`INSERT INTO payment_intents (id, account_id, credits, status, created_at, network,
      beneficiary_address, intent_hash, payment_link_id) VALUES ('pay_1','acct_1',500,'credited',1,
      'starknet-sepolia', ?, '0xabc', 'link_1')`).run(beneficiary);
    const dry = await recordEscrowRelease(env, {
      intentHash: "0xabc", beneficiary: "0xab", txHash: "0x1234", dryRun: true,
    });
    expect(dry.status).toBe("beneficiary_verified");
    const recorded = await recordEscrowRelease(env, {
      intentId: "pay_1", beneficiary: "0xab", txHash: "0x1234",
    });
    expect(recorded.status).toBe("released");
    const row = db.prepare("SELECT released_at, release_tx_hash FROM payment_intents WHERE id='pay_1'")
      .get() as Record<string, unknown>;
    expect(Number(row.released_at)).toBeGreaterThan(0);
    expect(row.release_tx_hash).toBe("0x1234");
    const replay = await recordEscrowRelease(env, {
      intentId: "pay_1", beneficiary: "0xab", txHash: "0x1234",
    });
    expect(replay.already_recorded).toBe(true);
    await expect(recordEscrowRelease(env, {
      intentId: "pay_1", beneficiary: "0xab", txHash: "0x9999",
    })).rejects.toMatchObject({ code: "already_released" });
  });
});

describe("Phase 1 network selector rendering", () => {
  it("navbar carries the persistent pill, functional selector, labeled balances and live mainnet state", () => {
    const html = navbarHtml("/app");
    expect(html).toContain("TESTNET");
    expect(html).toContain("MAINNET");
    expect(html).toContain("netSepolia");
    expect(html).toContain("netMainnet");
    expect(html).toContain("MAINNET · live");
    expect(html).toContain("Mainnet live.");
    expect(html).toContain("Public top-up open, caps USD 10 / 20 / 200");
    // Switching network is functional: wallet chain switch + fresh
    // challenge, so session/credential bind the selected network.
    expect(html).toContain("Switching network asks your wallet to switch chain and sign a fresh challenge");
    expect(html).toContain("balances stay separate, never summed");
    expect(html).toContain("Private STRK20 mainnet status is checked live below");
    expect(html).toContain("0 credits");
    expect(html).toContain("ownerz_network_view");
    expect(html).not.toContain("not open yet");
    expect(html).not.toContain("read-only");
    expect(html).not.toContain("no top-up, no execution");
  });

  it("mobile CSS keeps the selector and pill bounded at small widths", () => {
    expect(NAVBAR_CSS).toContain("@media(max-width:760px)");
    expect(NAVBAR_CSS).toContain(".net-selector");
    expect(NAVBAR_CSS).toContain("grid-template-columns:1fr 1fr");
    expect(NAVBAR_CSS).not.toContain(".network-banner");
    expect(NAVBAR_CSS).toContain(".net-dot");
  });
});

describe("release owed automation list", () => {
  it("lists credited unreleased intents oldest first, bounded", async () => {
    const { env, db } = makeEnv();
    const now = Math.floor(Date.now() / 1000);
    db.prepare(`INSERT INTO payment_intents
      (id, account_id, credits, status, created_at, network, beneficiary_address,
       intent_hash, payment_link_id, released_at, release_tx_hash, currency, amount_atomic, credited_at)
      VALUES (?, 'acct_1', 500, ?, ?, 'starknet-sepolia', '0xabc', ?, ?, ?, ?, 'USDC', '5000000', ?)`)
      .run("int_owed", "credited", now - 90000, "0xhash1", null, null, null, now - 90000);
    db.prepare(`INSERT INTO payment_intents
      (id, account_id, credits, status, created_at, network, beneficiary_address,
       intent_hash, payment_link_id, released_at, release_tx_hash, currency, amount_atomic, credited_at)
      VALUES (?, 'acct_1', 500, ?, ?, 'starknet-sepolia', '0xabc', ?, ?, ?, ?, 'USDC', '5000000', ?)`)
      .run("int_done", "credited", now - 1000, "0xhash2", null, now - 500, "0xtx", now - 1000);
    const report = await releaseOwedReport(env);
    expect(report.count).toBe(1);
    expect(report.release_owed[0].intent_id).toBe("int_owed");
    expect(report.release_owed[0].age_seconds).toBeGreaterThan(86_400);
    expect(report.automation).toContain("worker_holds_no_fund_key");
    const reconciliation = await reconciliationReport(env);
    expect(reconciliation.release_owed_count).toBe(1);
    expect(reconciliation.release_owed_oldest_age_seconds).toBeGreaterThan(86_400);
  });
});

describe("track D fail-closed guard and cap reservations", () => {
  it("kill-switch store failure fails closed on mainnet and sepolia", async () => {
    const broken = { DB: { prepare() { throw new Error("d1 unavailable"); } }, KV: {} } as unknown as Env;
    await expect(assertRailEnabled(broken, "topup_public", "starknet-mainnet"))
      .rejects.toMatchObject({ code: "operation_disabled", status: 503 });
    await expect(assertRailEnabled(broken, "topup_public", "starknet-sepolia"))
      .rejects.toMatchObject({ code: "operation_disabled", status: 503 });
  });
  it("conditional cap reservations cannot overshoot and release restores headroom", async () => {
    const { env } = makeEnv({ OWNERZ_CAP_SEPOLIA_ACCOUNT_DAY_CREDITS: "100",
      OWNERZ_CAP_SEPOLIA_GLOBAL_DAY_CREDITS: "1000",
      OWNERZ_CAP_SEPOLIA_INTENT_CREDITS: "100" });
    const input = { accountId: "acct_1", network: "starknet-sepolia" as const,
      credits: 60, kind: "intent" as const };
    const results = await Promise.allSettled([
      assertValueCaps(env, input), assertValueCaps(env, input)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    await releaseValueCapReservation(env, input);
    await expect(assertValueCaps(env, input)).resolves.toBeUndefined();
  });
  it("refund-required intent refuses escrow release and alerts reconciliation", async () => {
    const { env, db } = makeEnv();
    const now = Math.floor(Date.now() / 1000);
    db.prepare(`INSERT INTO payment_intents
      (id, account_id, credits, status, created_at, network, beneficiary_address,
       intent_hash, payment_link_id, released_at, release_tx_hash, currency, amount_atomic, credited_at)
      VALUES ('int_refund', 'acct_1', 500, 'refund_required', ?, 'starknet-sepolia',
        '0xabc', '0xhashr', 'link_1', NULL, NULL, 'USDC', '5000000', NULL)`).run(now);
    await expect(recordEscrowRelease(env, {
      intentId: "int_refund", beneficiary: "0xabc", txHash: "0x9999",
    })).rejects.toMatchObject({ code: "refund_required" });
    const report = await reconciliationReport(env) as any;
    expect(report.alert).toBe(true);
    expect(JSON.stringify(report)).toContain("intents_refund_required");
  });
});
