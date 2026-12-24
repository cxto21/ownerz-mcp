import { describe, expect, it } from "vitest";
import { claimTrialKey, debitCredits, getBalance, refundCredits, runTool } from "../src/core";
import {
  expireTrialLots, getNetworkBalance, refundReservation, releaseReservation,
  reserveCredits, settleReservationStatement, sweepExpiredTrialLots,
} from "../src/balances";
import { trialEligibleForTool } from "../src/tool-cost";
import { syncReferrals } from "../src/season";
import type { AuthContext, Env } from "../src/types";

// Trial spend-wall credit lots (migration 0047, plan section 2):
// mainnet trial 25 expires in 30 days, funds non-metered tool runs
// only, never metered/Lumo/objects/payout, and never Season points.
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

const MIGRATIONS = [
  "0001_init.sql", "0003_trial_keys.sql", "0005_security_ops.sql",
  "0009_web_sessions.sql", "0023_oauth.sql", "0025_api_key_kinds.sql",
  "0032_account_balances_by_network.sql",
  "0033_ledger_jobs_receipts_by_network.sql",
  "0034_credentials_by_network.sql", "0037_season1_points.sql",
  "0047_credit_lots.sql",
];
const DAY = 86_400;

function setup(withLots = true) {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const m of MIGRATIONS) {
    if (!withLots && m === "0047_credit_lots.sql") continue;
    db.exec(readFileSync(join(root, "migrations", m), "utf8"));
  }
  const ts = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?,?,?,?,?,?)")
    .run("acct_1", "0xabc123", 100, 0, 0, ts - 30 * DAY);
  db.prepare("INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at, kind, network) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
    .run("key_1", "acct_1", "hash_1", "ownerz_test", '["tools:run","balance:read"]', 10_000, 0, ts + 365 * DAY, ts, "user", "starknet-mainnet");
  const env = { DB: new FakeD1(db), RESULT_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64") } as unknown as Env;
  const auth: AuthContext = {
    accountId: "acct_1", apiKeyId: "key_1", walletAddress: "0xabc123",
    scopes: ["tools:run", "balance:read"], spendingCapCredits: 10_000,
    authMethod: "session", network: "starknet-mainnet",
  };
  return { db, env, auth, ts };
}

function topUpPaid(db: any, credits: number) {
  db.prepare(
    `INSERT INTO account_balances (account_id, network, available_credits, reserved_credits, spent_credits)
     VALUES ('acct_1','starknet-mainnet',?,0,0)
     ON CONFLICT(account_id, network) DO UPDATE SET available_credits = available_credits + ?`,
  ).run(credits, credits);
}

describe("trial eligibility classification", () => {
  it("allows none/external-free, blocks metered, storage, objects, Ownerz-key Lumo", () => {
    expect(trialEligibleForTool("text_to_pdf")).toBe(true);
    expect(trialEligibleForTool("wikipedia_search")).toBe(true);
    for (const tool of [
      "ocr_image", "remove_background", "website_screenshot",
      "transcribe_video", "zor_proxy", "image_resize",
      "hosted_memory", "secret_vault", "private_channels",
      "paid_file_unlock", "payment_links", "usernames",
      "soulbound_badges", "privacy_bridge", "season_1", "trade_room",
      "no_such_tool",
    ]) expect(trialEligibleForTool(tool), tool).toBe(false);
    expect(trialEligibleForTool("private_agent", "ownerz_key")).toBe(false);
    expect(trialEligibleForTool("proton_translate", "ownerz_key")).toBe(false);
    // BYO-key modes charge no Ownerz credits: nothing to wall.
    expect(trialEligibleForTool("private_agent", "session_key")).toBe(true);
    expect(trialEligibleForTool("proton_translate", "session_key")).toBe(true);
  });
});

describe("mainnet trial lot grant and balance split", () => {
  it("claims 25 into a 30-day lot exactly once; split shows paid 0 / trial 25", async () => {
    const { db, env, auth, ts } = setup();
    const first: any = await claimTrialKey(env, auth);
    expect(first).toMatchObject({
      status: "trial_claimed", credits_granted: 25, balance_credits: 25,
      paid_credits: 0, trial_credits: 25,
    });
    expect(first.trial_expires_at).toBeGreaterThan(ts + 29 * DAY);
    expect(first.trial_expires_at).toBeLessThan(ts + 31 * DAY);
    const lot = db.prepare("SELECT * FROM credit_lots").get();
    expect(lot).toMatchObject({
      account_id: "acct_1", network: "starknet-mainnet",
      kind: "trial_mainnet", amount: 25, remaining: 25,
      reference_id: "acct_1:mainnet",
    });
    expect(lot.expires_at - lot.created_at).toBe(30 * DAY);

    const second: any = await claimTrialKey(env, auth);
    expect(second).toMatchObject({ status: "trial_already_claimed", credits_granted: 0 });
    expect(db.prepare("SELECT COUNT(*) c FROM credit_lots").get().c).toBe(1);
    expect(await getBalance(env, auth)).toMatchObject({
      available_credits: 25, paid_credits: 0, trial_credits: 25,
    });
  });
});

describe("spend-wall enforcement", () => {
  it("paid-only debit (metered/Lumo/object path) cannot touch trial credits", async () => {
    const { db, env, auth } = setup();
    await claimTrialKey(env, auth);
    await expect(
      debitCredits(env, "acct_1", "starknet-mainnet", 10),
    ).rejects.toMatchObject({ code: "trial_credits_not_spendable", status: 402 });
    expect(await getBalance(env, auth)).toMatchObject({
      available_credits: 25, paid_credits: 0, trial_credits: 25, spent_credits: 0,
    });
    expect(db.prepare("SELECT remaining FROM credit_lots").get().remaining).toBe(25);

    // Reserve path is paid-only by default too.
    expect(await reserveCredits(env, "acct_1", "starknet-mainnet", 10)).toBeNull();
    expect(await getBalance(env, auth)).toMatchObject({ available_credits: 25, reserved_credits: 0 });
  });

  it("eligible tool run is trial-funded, recorded on job and receipt", async () => {
    const { db, env, auth } = setup();
    await claimTrialKey(env, auth);
    const job: any = await runTool(env, auth, "text_to_pdf", { text: "hello world" }, "lot-1");
    expect(job.status).toBe("delivered");
    expect(job.funding).toBe("trial");
    expect(job.trial_credits_reserved).toBe(job.credits);
    expect(job.receipt.payload.funding).toBe("trial");
    expect(job.receipt.payload.trial_credits).toBe(job.credits);
    expect(job.receipt.payload.paid_credits).toBe(0);
    const row = db.prepare("SELECT funding, trial_credits_reserved FROM jobs WHERE id = ?").get(job.job_id);
    expect(row).toEqual({ funding: "trial", trial_credits_reserved: job.credits });
    expect(await getBalance(env, auth)).toMatchObject({
      available_credits: 25 - job.credits, paid_credits: 0,
      trial_credits: 25 - job.credits, spent_credits: job.credits,
    });
  });

  it("mixed funding: trial first, then paid; funding recorded as mixed", async () => {
    const { db, env, auth } = setup();
    await claimTrialKey(env, auth);
    // Spend most of the lot on an eligible debit, leaving 3 trial.
    const first = await debitCredits(env, "acct_1", "starknet-mainnet", 22, { trialEligible: true });
    expect(first).toMatchObject({ funding: "trial", trial_credits_used: 22, paid_credits_used: 0 });
    topUpPaid(db, 50);
    expect(await getBalance(env, auth)).toMatchObject({
      available_credits: 53, paid_credits: 50, trial_credits: 3,
    });
    // Paid-only debit leaves the trial remainder untouched.
    const paid = await debitCredits(env, "acct_1", "starknet-mainnet", 10);
    expect(paid).toMatchObject({ funding: "paid", trial_credits_used: 0, paid_credits_used: 10 });
    expect(await getBalance(env, auth)).toMatchObject({
      available_credits: 43, paid_credits: 40, trial_credits: 3,
    });
    // Eligible debit drains trial first, then paid.
    const mixed = await debitCredits(env, "acct_1", "starknet-mainnet", 8, { trialEligible: true });
    expect(mixed).toMatchObject({ funding: "mixed", trial_credits_used: 3, paid_credits_used: 5 });
    expect(await getBalance(env, auth)).toMatchObject({
      available_credits: 35, paid_credits: 35, trial_credits: 0, trial_expires_at: null,
    });
  });

  it("reserve/settle and reserve/release carry the trial split", async () => {
    const { env, auth } = setup();
    await claimTrialKey(env, auth);
    const split = await reserveCredits(
      env, "acct_1", "starknet-mainnet", 10, "tool_execution", { trialEligible: true },
    );
    expect(split).toEqual({ trial_credits_used: 10, paid_credits_used: 0, funding: "trial" });
    expect(await getBalance(env, auth)).toMatchObject({
      available_credits: 15, trial_credits: 15, reserved_credits: 10,
    });
    await releaseReservation(env, "acct_1", "starknet-mainnet", 10, split!.trial_credits_used);
    expect(await getBalance(env, auth)).toMatchObject({
      available_credits: 25, trial_credits: 25, reserved_credits: 0,
    });
    const split2 = await reserveCredits(
      env, "acct_1", "starknet-mainnet", 10, "tool_execution", { trialEligible: true },
    );
    await env.DB.batch([settleReservationStatement(env, "acct_1", "starknet-mainnet", 10)]);
    expect(split2!.funding).toBe("trial");
    expect(await getBalance(env, auth)).toMatchObject({
      available_credits: 15, trial_credits: 15, reserved_credits: 0, spent_credits: 10,
    });
  });
});

describe("expiry and refunds", () => {
  it("lazy expiry removes trial credits, writes ledger, paid untouched", async () => {
    const { db, env, auth, ts } = setup();
    await claimTrialKey(env, auth);
    topUpPaid(db, 40);
    db.prepare("UPDATE credit_lots SET expires_at = ?").run(ts - 1);
    expect(await getBalance(env, auth)).toMatchObject({
      available_credits: 40, paid_credits: 40, trial_credits: 0, trial_expires_at: null,
    });
    const entry = db.prepare(
      "SELECT amount_credits, network FROM ledger_entries WHERE kind = 'trial_expired'",
    ).get();
    expect(entry).toEqual({ amount_credits: -25, network: "starknet-mainnet" });
    // Idempotent: a second read/sweep expires nothing more.
    expect(await expireTrialLots(env, "acct_1", "starknet-mainnet")).toBe(0);
    expect(await sweepExpiredTrialLots(env)).toEqual({ accounts: 0, credits_expired: 0 });
    expect((await getBalance(env, auth)).available_credits).toBe(40);
  });

  it("global sweep expires lots across accounts", async () => {
    const { db, env, auth, ts } = setup();
    await claimTrialKey(env, auth);
    db.prepare("UPDATE credit_lots SET expires_at = ?").run(ts - 1);
    expect(await sweepExpiredTrialLots(env)).toEqual({ accounts: 1, credits_expired: 25 });
    expect((await getBalance(env, auth)).available_credits).toBe(0);
  });

  it("refund returns trial portion to a live lot; after expiry it dies", async () => {
    const { db, env, auth, ts } = setup();
    await claimTrialKey(env, auth);
    await debitCredits(env, "acct_1", "starknet-mainnet", 10, { trialEligible: true });
    await refundCredits(env, "acct_1", "starknet-mainnet", 10, { trialCredits: 10 });
    expect(await getBalance(env, auth)).toMatchObject({
      available_credits: 25, trial_credits: 25, paid_credits: 0,
    });
    // Debit again, expire the lot, then refund: trial portion dies
    // instead of becoming paid credits.
    await debitCredits(env, "acct_1", "starknet-mainnet", 10, { trialEligible: true });
    db.prepare("UPDATE credit_lots SET expires_at = ?").run(ts - 1);
    await refundReservation(env, "acct_1", "starknet-mainnet", 0, 0); // no-op sanity
    await refundCredits(env, "acct_1", "starknet-mainnet", 10, { trialCredits: 10 });
    const balance = await getBalance(env, auth);
    expect(balance.paid_credits).toBe(0);
    expect(balance.trial_credits).toBe(0);
    expect(balance.available_credits).toBe(0);
  });
});

describe("season paid-use evidence", () => {
  function referralSetup() {
    const ctx = setup();
    const { db, ts } = ctx;
    db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?,?,?,?,?,?)")
      .run("acct_ref", "0xdef456", 0, 0, 0, ts - 30 * DAY);
    db.prepare(
      "INSERT INTO season_referrals (id, referrer_account_id, referred_account_id, code, status, paid_status, created_at) VALUES (?,?,?,?,?,?,?)",
    ).run("ref_1", "acct_ref", "acct_1", "code123", "verified", "none", ts - DAY);
    return ctx;
  }
  function addJob(db: any, id: string, network: string, funding: string, ts: number) {
    db.prepare(
      `INSERT INTO jobs (id, account_id, api_key_id, tool_id, quote_credits, status,
         idempotency_key, input_hash, created_at, updated_at, network, funding, trial_credits_reserved)
       VALUES (?, 'acct_1', 'key_1', 'text_to_pdf', 9, 'delivered', ?, 'hash', ?, ?, ?, ?, ?)`,
    ).run(id, id, ts, ts, network, funding, funding === "paid" ? 0 : 9);
  }

  it("trial/mixed/mainnet jobs earn no referral_paid points", async () => {
    const { db, env, ts } = referralSetup();
    addJob(db, "job_trial_mainnet", "starknet-mainnet", "trial", ts);
    addJob(db, "job_mixed_sepolia", "starknet-sepolia", "mixed", ts);
    addJob(db, "job_paid_mainnet", "starknet-mainnet", "paid", ts);
    await syncReferrals(env, ts);
    expect(db.prepare("SELECT paid_status FROM season_referrals WHERE id = 'ref_1'").get().paid_status).toBe("none");
    expect(db.prepare(
      "SELECT COUNT(*) c FROM season_points_events WHERE kind = 'referral_paid'",
    ).get().c).toBe(0);
  });

  it("a Sepolia paid-funded job still earns referral_paid", async () => {
    const { db, env, ts } = referralSetup();
    addJob(db, "job_paid_sepolia", "starknet-sepolia", "paid", ts);
    await syncReferrals(env, ts);
    expect(db.prepare("SELECT paid_status FROM season_referrals WHERE id = 'ref_1'").get().paid_status).toBe("pending");
    expect(db.prepare(
      "SELECT COUNT(*) c FROM season_points_events WHERE kind = 'referral_paid'",
    ).get().c).toBe(1);
  });
});

describe("migration 0047 backfill", () => {
  it("backfills lots for pre-lot mainnet grants and job funding", async () => {
    const { db, env, ts } = setup(false);
    // Pre-lot mainnet trial: grant 25, spent 10, 15 available.
    db.prepare(
      "INSERT INTO account_balances (account_id, network, available_credits, reserved_credits, spent_credits) VALUES ('acct_1','starknet-mainnet',15,0,10)",
    ).run();
    db.prepare(
      "INSERT INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at, network) VALUES ('led_g','acct_1','trial_grant',25,'acct_1:mainnet',?,'starknet-mainnet')",
    ).run(ts - 2 * DAY);
    db.prepare(
      "INSERT INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at, network) VALUES ('led_s','acct_1','tool_spend',-10,'job_old',?,'starknet-mainnet')",
    ).run(ts - DAY);
    db.prepare(
      `INSERT INTO jobs (id, account_id, api_key_id, tool_id, quote_credits, status,
         idempotency_key, input_hash, created_at, updated_at, network)
       VALUES ('job_old','acct_1','key_1','text_to_pdf',10,'delivered','k1','h',?,?,'starknet-mainnet')`,
    ).run(ts - DAY, ts - DAY);
    db.exec(readFileSync(join(process.cwd(), "migrations", "0047_credit_lots.sql"), "utf8"));
    const lot = db.prepare("SELECT * FROM credit_lots").get();
    expect(lot).toMatchObject({ amount: 25, remaining: 15, kind: "trial_mainnet" });
    expect(lot.expires_at).toBe(ts - 2 * DAY + 14 * DAY);
    expect(db.prepare("SELECT funding FROM jobs WHERE id = 'job_old'").get().funding).toBe("paid");
    expect(await getNetworkBalance(env, "acct_1", "starknet-mainnet")).toMatchObject({
      available_credits: 15, paid_credits: 0, trial_credits: 15,
    });
  });
});

describe("migration 0058 mainnet trial 30 days", () => {
  it("extends unexpired lots/keys to claim+30d, never revives expired, paid untouched", () => {
    const { db, ts } = setup();
    const insertLot = db.prepare(
      `INSERT INTO credit_lots (id, account_id, network, kind, amount, remaining, expires_at, created_at, reference_id)
       VALUES (?, 'acct_1', 'starknet-mainnet', 'trial_mainnet', 25, ?, ?, ?, ?)`,
    );
    insertLot.run("lot_live", 20, ts - 10 * DAY + 14 * DAY, ts - 10 * DAY, "live:mainnet");
    insertLot.run("lot_dead", 20, ts - 20 * DAY + 14 * DAY, ts - 20 * DAY, "dead:mainnet");
    insertLot.run("lot_paid", 20, null, ts - 10 * DAY, "paid:mainnet");
    db.prepare(
      `INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at, kind, network)
       VALUES ('key_trial_old','acct_1','hash_trial_old','ownerz_trial','["tools:run"]',25,0,?,?, 'trial','starknet-mainnet')`,
    ).run(ts - 10 * DAY + 14 * DAY, ts - 10 * DAY);
    db.exec(readFileSync(join(process.cwd(), "migrations", "0058_mainnet_trial_30_days.sql"), "utf8"));
    expect(db.prepare("SELECT expires_at FROM credit_lots WHERE id='lot_live'").get().expires_at)
      .toBe(ts - 10 * DAY + 30 * DAY);
    expect(db.prepare("SELECT expires_at FROM credit_lots WHERE id='lot_dead'").get().expires_at)
      .toBe(ts - 20 * DAY + 14 * DAY);
    expect(db.prepare("SELECT expires_at FROM credit_lots WHERE id='lot_paid'").get().expires_at).toBeNull();
    expect(db.prepare("SELECT expires_at FROM api_keys WHERE id='key_trial_old'").get().expires_at)
      .toBe(ts - 10 * DAY + 30 * DAY);
  });
});
