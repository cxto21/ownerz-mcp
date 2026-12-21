import { describe, expect, it } from "vitest";
import {
  authNetwork,
  chainIdForNetwork,
  isNetworkEnabled,
  NETWORKS,
  NETWORKS_ENABLED,
  networkForChainId,
  parseNetwork,
  requireNetworkEnabled,
  resolveNetworkConfig,
} from "../src/network";
import { resolvePaymentConfig } from "../src/payments";
import { debitCredits, getBalance, refundCredits, runTool } from "../src/core";
import {
  getNetworkBalance,
  refundReservationStatement,
  reserveCredits,
  settleReservationStatement,
  syncMirrorStatement,
} from "../src/balances";
import type { AuthContext, Env } from "../src/types";

const sqliteSpecifier = "node:sqlite";
const fsSpecifier = "node:fs";
const pathSpecifier = "node:path";
const { DatabaseSync } = (await import(sqliteSpecifier)) as any;
const { readFileSync } = (await import(fsSpecifier)) as any;
const { join } = (await import(pathSpecifier)) as any;
declare const process: { cwd(): string };
declare const Buffer: { alloc(n: number, v: number): { toString(enc: string): string } };

class Stmt {
  private p: any[] = [];
  constructor(private db: any, private sql: string) {}
  bind(...p: any[]) { this.p = p; return this; }
  async first() { return this.db.prepare(this.sql).get(...this.p) ?? null; }
  async all() { return { results: this.db.prepare(this.sql).all(...this.p) }; }
  async run() {
    const r = this.db.prepare(this.sql).run(...this.p);
    return { meta: { changes: Number(r.changes) } };
  }
}
class FakeD1 {
  constructor(private db: any) {}
  prepare(sql: string) { return new Stmt(this.db, sql); }
  async batch(ss: Stmt[]) {
    const out = [];
    for (const s of ss) out.push(await s.run());
    return out;
  }
}

function migration(name: string): string {
  return readFileSync(join(process.cwd(), "migrations", name), "utf8");
}

/** DB with pre-0032 accounts, then migration 0032 applied on top. */
function setup() {
  const db = new DatabaseSync(":memory:");
  for (const m of [
    "0001_init.sql",
    "0003_trial_keys.sql",
    "0005_security_ops.sql",
    "0023_oauth.sql",
    "0025_api_key_kinds.sql",
  ]) db.exec(migration(m));
  const ts = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?,?,?,?,?,?)").run("acct_1", "0xabc123", 500, 40, 120, ts);
  db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?,?,?,?,?,?)").run("acct_2", "0xdef456", 0, 0, 0, ts);
  db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?,?,?,?,?,?)").run("acct_3", "0x999aaa", 125, 5, 7, ts);
  db.prepare(
    `INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at, kind)
     VALUES ('key_1','acct_1','hash1','ownerz_','["tools:run","balance:read"]',10000,0,?,?,'user')`,
  ).run(ts + 86400, ts);
  const before = db.prepare(
    "SELECT SUM(balance_credits) b, SUM(reserved_credits) r, SUM(spent_credits) s FROM accounts",
  ).get();
  db.exec(migration("0032_account_balances_by_network.sql"));
  db.exec(migration("0009_web_sessions.sql"));
  db.exec(migration("0033_ledger_jobs_receipts_by_network.sql"));
  db.exec(migration("0034_credentials_by_network.sql"));
  db.exec(migration("0035_payment_intents_by_network.sql"));
  const env = { DB: new FakeD1(db), RESULT_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64") } as unknown as Env;
  const auth: AuthContext = {
    accountId: "acct_1",
    apiKeyId: "key_1",
    walletAddress: "0xabc123",
    scopes: ["tools:run", "balance:read"],
    spendingCapCredits: 10000,
  };
  return { db, env, auth, before };
}

describe("slice 0.1 network type and config", () => {
  it("chain constants and parsing fail closed", () => {
    expect(chainIdForNetwork("starknet-sepolia")).toBe("SN_SEPOLIA");
    expect(chainIdForNetwork("starknet-mainnet")).toBe("SN_MAIN");
    expect(networkForChainId("SN_SEPOLIA")).toBe("starknet-sepolia");
    expect(networkForChainId("SN_MAIN")).toBe("starknet-mainnet");
    expect(networkForChainId("SN_GOERLI")).toBeNull();
    expect(parseNetwork("starknet-mainnet")).toBe("starknet-mainnet");
    expect(() => parseNetwork("mainnet")).toThrowError(/starknet-sepolia or starknet-mainnet/);
    expect(() => parseNetwork(undefined)).toThrowError();
    expect(NETWORKS["starknet-sepolia"].testnet).toBe(true);
    expect(NETWORKS["starknet-mainnet"].testnet).toBe(false);
  });

  it("mainnet is hard-disabled; sepolia is the default", () => {
    expect(NETWORKS_ENABLED).toEqual({ "starknet-sepolia": true, "starknet-mainnet": false });
    expect(isNetworkEnabled("starknet-sepolia")).toBe(true);
    expect(isNetworkEnabled("starknet-mainnet")).toBe(false);
    expect(requireNetworkEnabled("starknet-sepolia")).toBe("starknet-sepolia");
    expect(() => requireNetworkEnabled("starknet-mainnet")).toThrowError(
      expect.objectContaining({ code: "network_not_enabled", status: 503 }),
    );
    expect(() => requireNetworkEnabled("starknet-mainnet")).toThrowError(/not enabled.*No credits were charged/);
    expect(authNetwork(null)).toBe("starknet-sepolia");
    expect(authNetwork({})).toBe("starknet-sepolia");
    expect(authNetwork({ network: "starknet-mainnet" })).toBe("starknet-mainnet");
  });

  it("mainnet config is empty by construction and cannot enable payments", () => {
    const empty = resolveNetworkConfig({} as Env, "starknet-mainnet");
    expect(empty).toMatchObject({
      enabled: false,
      rpcUrl: null,
      checkoutContractAddress: null,
      beneficiaryAddress: null,
      usdcAddress: null,
      strk20PoolAddress: null,
    });
    // Even filled mainnet slots enable nothing.
    const filled = {
      MAINNET_CHECKOUT_CONTRACT_ADDRESS: "0x123",
      MAINNET_BENEFICIARY_ADDRESS: "0x456",
    } as unknown as Env;
    expect(resolveNetworkConfig(filled, "starknet-mainnet").enabled).toBe(false);
    const payments = resolvePaymentConfig(filled, "starknet-mainnet");
    expect(payments).toMatchObject({
      network: "SN_MAIN",
      testnetOnly: false,
      mainnetEnabled: false,
      paymentsEnabled: false,
      status: "mainnet_disabled",
    });
  });

  it("sepolia payment config is unchanged", () => {
    const env = {
      STARKNET_CHAIN_ID: "SN_SEPOLIA",
      CHECKOUT_CONTRACT_ADDRESS: "0x07a61d5eedf531733ec4dee406c2b33b2f27b131d39efc60baee02878b3dff2d",
      BENEFICIARY_ADDRESS: "0x074b985112a5a3a67b1f0719c92650695fd29858117a40b5dbda831fddbe3cb0",
    };
    expect(resolvePaymentConfig(env)).toMatchObject({
      network: "SN_SEPOLIA",
      testnetOnly: true,
      mainnetEnabled: false,
      paymentsEnabled: true,
      status: "configured",
    });
    expect(resolvePaymentConfig(env, "starknet-sepolia")).toEqual(resolvePaymentConfig(env));
    // A non-Sepolia chain id still fails closed on the sepolia path.
    expect(resolvePaymentConfig({ ...env, STARKNET_CHAIN_ID: "SN_MAIN" })).toMatchObject({
      paymentsEnabled: false,
      status: "mainnet_disabled",
    });
    expect(resolvePaymentConfig({})).toMatchObject({ status: "checkout_pending", paymentsEnabled: false });
  });
});

describe("slice 0.2 balances by network (migration 0032)", () => {
  it("backfill conserves every account exactly and creates no mainnet rows", () => {
    const { db, before } = setup();
    const after = db.prepare(
      `SELECT SUM(available_credits) b, SUM(reserved_credits) r, SUM(spent_credits) s
         FROM account_balances WHERE network = 'starknet-sepolia'`,
    ).get();
    expect(after).toEqual(before);
    expect(db.prepare("SELECT COUNT(*) c FROM account_balances WHERE network='starknet-mainnet'").get().c).toBe(0);
    expect(db.prepare("SELECT COUNT(*) c FROM account_balances").get().c).toBe(3);
    const row = db.prepare(
      "SELECT * FROM account_balances WHERE account_id='acct_1' AND network='starknet-sepolia'",
    ).get();
    expect(row).toMatchObject({ available_credits: 500, reserved_credits: 40, spent_credits: 120 });
    // CHECK constraints reject negative balances.
    expect(() => db.prepare(
      "UPDATE account_balances SET available_credits = -1 WHERE account_id='acct_1'",
    ).run()).toThrowError();
  });

  it("getBalance reads the auth network; mainnet is a lazy zero", async () => {
    const { db, env, auth } = setup();
    expect(await getBalance(env, auth)).toMatchObject({
      network: "starknet-sepolia",
      available_credits: 500,
      reserved_credits: 40,
      spent_credits: 120,
    });
    const mainnetAuth = { ...auth, network: "starknet-mainnet" as const };
    expect(await getBalance(env, mainnetAuth)).toMatchObject({
      network: "starknet-mainnet",
      available_credits: 0,
      reserved_credits: 0,
      spent_credits: 0,
    });
    // Lazy row now exists at zero; sepolia untouched.
    expect(db.prepare(
      "SELECT available_credits FROM account_balances WHERE account_id='acct_1' AND network='starknet-mainnet'",
    ).get().available_credits).toBe(0);
    expect((await getBalance(env, auth)).available_credits).toBe(500);
  });

  it("debitCredits moves only the auth network and mirror-writes sepolia", async () => {
    const { db, env, auth } = setup();
    await getNetworkBalance(env, "acct_1", "starknet-mainnet"); // lazy zero row
    const after = await debitCredits(env, auth.accountId, "starknet-sepolia", 30, {
      apiKeyId: auth.apiKeyId,
      ledger: { kind: "test_debit", reference: "ref-1" },
    });
    expect(after).toMatchObject({ available_credits: 470, spent_credits: 150 });
    // Mainnet row untouched.
    expect(await getNetworkBalance(env, "acct_1", "starknet-mainnet")).toMatchObject({
      available_credits: 0, spent_credits: 0,
    });
    // Legacy accounts columns mirror the sepolia row.
    expect(db.prepare("SELECT balance_credits, reserved_credits, spent_credits FROM accounts WHERE id='acct_1'").get())
      .toEqual({ balance_credits: 470, reserved_credits: 40, spent_credits: 150 });
    expect(db.prepare("SELECT amount_credits FROM ledger_entries WHERE kind='test_debit'").get().amount_credits).toBe(-30);
    // Refund restores sepolia + mirror only.
    await refundCredits(env, auth.accountId, "starknet-sepolia", 30, {
      apiKeyId: auth.apiKeyId,
      ledger: { kind: "test_refund", reference: "ref-1" },
    });
    expect(await getBalance(env, auth)).toMatchObject({ available_credits: 500, spent_credits: 120 });
    expect(db.prepare("SELECT balance_credits, spent_credits FROM accounts WHERE id='acct_1'").get())
      .toEqual({ balance_credits: 500, spent_credits: 120 });
  });

  it("mainnet balance is never debitable while disabled", async () => {
    const { env, auth } = setup();
    await expect(
      debitCredits(env, auth.accountId, "starknet-mainnet", 1),
    ).rejects.toMatchObject({ code: "network_not_enabled" });
    await expect(
      reserveCredits(env, auth.accountId, "starknet-mainnet", 1),
    ).rejects.toMatchObject({ code: "network_not_enabled" });
    expect(await getNetworkBalance(env, auth.accountId, "starknet-mainnet")).toMatchObject({
      available_credits: 0, reserved_credits: 0, spent_credits: 0,
    });
    // Insufficient sepolia balance charges nothing.
    await expect(
      debitCredits(env, auth.accountId, "starknet-sepolia", 501),
    ).rejects.toMatchObject({ code: "insufficient_balance", status: 402 });
    expect((await getBalance(env, auth)).available_credits).toBe(500);
  });

  it("reserve/settle and reserve/refund move only the auth network", async () => {
    const { db, env, auth } = setup();
    await getNetworkBalance(env, "acct_1", "starknet-mainnet");
    expect(await reserveCredits(env, auth.accountId, "starknet-sepolia", 50)).toBe(true);
    expect(await getBalance(env, auth)).toMatchObject({ available_credits: 450, reserved_credits: 90 });
    await env.DB.batch([
      settleReservationStatement(env, auth.accountId, "starknet-sepolia", 50),
      syncMirrorStatement(env, auth.accountId),
    ]);
    expect(await getBalance(env, auth)).toMatchObject({
      available_credits: 450, reserved_credits: 40, spent_credits: 170,
    });
    expect(db.prepare("SELECT balance_credits, reserved_credits, spent_credits FROM accounts WHERE id='acct_1'").get())
      .toEqual({ balance_credits: 450, reserved_credits: 40, spent_credits: 170 });

    expect(await reserveCredits(env, auth.accountId, "starknet-sepolia", 20)).toBe(true);
    await env.DB.batch([
      refundReservationStatement(env, auth.accountId, "starknet-sepolia", 20),
      syncMirrorStatement(env, auth.accountId),
    ]);
    expect(await getBalance(env, auth)).toMatchObject({ available_credits: 450, reserved_credits: 40 });
    expect(await getNetworkBalance(env, auth.accountId, "starknet-mainnet")).toMatchObject({
      available_credits: 0, reserved_credits: 0, spent_credits: 0,
    });
  });

  it("runTool on sepolia settles against the sepolia row; mainnet auth is rejected pre-charge", async () => {
    const { env, auth } = setup();
    const job: any = await runTool(env, auth, "text_to_pdf", { text: "hello world" }, "net-test-1");
    expect(job.status).toBe("delivered");
    const balance = await getBalance(env, auth);
    expect(balance.available_credits).toBe(500 - job.credits);
    expect(balance.spent_credits).toBe(120 + job.credits);
    expect(balance.reserved_credits).toBe(40);

    const mainnetAuth = { ...auth, network: "starknet-mainnet" as const };
    await expect(
      runTool(env, mainnetAuth, "text_to_pdf", { text: "hello world" }, "net-test-2"),
    ).rejects.toMatchObject({ code: "network_not_enabled" });
    expect((await getBalance(env, auth)).available_credits).toBe(500 - job.credits);
  });
});
