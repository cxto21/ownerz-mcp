import { describe, expect, it } from "vitest";
import {
  bulkExtendItems, bulkQuoteExtend, extendExpiringItem,
  listExpiringItems, quoteExtendItem,
} from "../src/expiry-center";
import { expiryCenterPage } from "../src/expiry-page";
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

const DAY = 86_400;
const MIGRATIONS = [
  "0001_init.sql", "0003_trial_keys.sql", "0005_security_ops.sql",
  "0006_checkout_payments.sql", "0009_web_sessions.sql",
  "0011_payment_links.sql", "0012_payment_link_fixed_amount.sql",
  "0013_soulbound_badges.sql", "0014_zor_sessions.sql",
  "0015_hosted_memories.sql", "0016_private_channels.sql",
  "0017_private_channel_files_payments.sql",
  "0018_private_channel_feature_config.sql",
  "0019_private_channel_threads_ephemeral.sql",
  "0020_paid_file_unlocks.sql", "0021_usernames.sql", "0023_oauth.sql",
  "0025_api_key_kinds.sql", "0026_unlock_password.sql",
  "0027_channel_username_identity.sql", "0028_channel_token_gate.sql",
  "0029_privacy_bridge_intents.sql", "0030_channel_gate_token.sql",
  "0032_account_balances_by_network.sql",
  "0033_ledger_jobs_receipts_by_network.sql",
  "0034_credentials_by_network.sql", "0035_payment_intents_by_network.sql",
  "0036_objects_by_network.sql", "0037_season1_points.sql",
  "0040_sign_intents.sql", "0041_secret_vault.sql", "0042_trade_rooms.sql",
  "0044_marketplace_blind_relay.sql", "0045_marketplace_orders.sql",
  "0046_blind_relay_jobs.sql", "0047_credit_lots.sql",
  "0048_marketplace_checkout_v3.sql", "0049_project_memory.sql",
  "0050_project_journal.sql", "0051_marketplace_listing_age_extension.sql",
  "0052_marketplace_accepted_assets.sql",
  "0053_marketplace_order_accepted_assets.sql",
  "0054_project_item_display_seq.sql", "0055_channel_key_recovery.sql",
  "0056_media_edit_links.sql", "0057_expiry_extensions.sql",
];

function setup() {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const migration of MIGRATIONS) {
    db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  }
  const ts = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?,?,?,?,?,?)")
    .run("acct_1", "0xabc123", 1000, 0, 0, ts - 90 * DAY);
  db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?,?,?,?,?,?)")
    .run("acct_2", "0xdef456", 1000, 0, 0, ts - 90 * DAY);
  db.prepare("INSERT INTO account_balances (account_id, network, available_credits, reserved_credits, spent_credits) VALUES ('acct_1','starknet-mainnet',1000,0,0)").run();
  db.prepare("INSERT INTO account_balances (account_id, network, available_credits, reserved_credits, spent_credits) VALUES ('acct_1','starknet-sepolia',1000,0,0)").run();
  db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at, kind, network)
    VALUES ('key_1','acct_1','hash_1','ownerz_test','["tools:run","balance:read","topup:create"]',10000,0,?,?,'user','starknet-mainnet')`)
    .run(ts + 365 * DAY, ts);
  const env = {
    DB: new FakeD1(db),
    RESULT_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  } as unknown as Env;
  const auth: AuthContext = {
    accountId: "acct_1", apiKeyId: "key_1", walletAddress: "0xabc123",
    scopes: ["tools:run", "balance:read", "topup:create"],
    spendingCapCredits: 10_000, authMethod: "session",
    network: "starknet-mainnet",
  };
  return { db, env, auth, ts };
}

function seed(db: any, ts: number) {
  // Payment link expiring in 2 days (extendable, free).
  db.prepare(`INSERT INTO payment_links
    (id, creator_account_id, credits, currency, allowed_modes, note, beneficiary_address, status, expires_at, created_at, network)
    VALUES ('pay_1','acct_1',500,'USDC','both','secret note','0xabc','active',?,?, 'starknet-mainnet')`)
    .run(ts + 2 * DAY, ts - DAY);
  // Other account + other network must never appear.
  db.prepare(`INSERT INTO payment_links
    (id, creator_account_id, credits, currency, allowed_modes, beneficiary_address, status, expires_at, created_at, network)
    VALUES ('pay_other','acct_2',500,'USDC','both','0xdef','active',?,?, 'starknet-mainnet')`)
    .run(ts + DAY, ts - DAY);
  db.prepare(`INSERT INTO payment_links
    (id, creator_account_id, credits, currency, allowed_modes, beneficiary_address, status, expires_at, created_at, network)
    VALUES ('pay_sepolia','acct_1',500,'USDC','both','0xabc','active',?,?, 'starknet-sepolia')`)
    .run(ts + DAY, ts - DAY);
  // Vault item expiring in 5 days (extendable, paid).
  db.prepare(`INSERT INTO secret_vault_items
    (id, account_id, network, display_name, secret_type, alg, alg_version, layer, envelope_json, byte_size, credits_paid, retention_days, recipient_fingerprint, created_at, expires_at)
    VALUES ('vault_1','acct_1','starknet-mainnet','Prod key','api_key','alg',1,'pqc','{"ciphertext":"SECRET"}',2048,8,30,'abc',?,?)`)
    .run(ts - 25 * DAY, ts + 5 * DAY);
  // Trial lot expiring in 3 days (informational, 30-day grant).
  db.prepare(`INSERT INTO credit_lots
    (id, account_id, network, kind, amount, remaining, expires_at, created_at, reference_id)
    VALUES ('lot_1','acct_1','starknet-mainnet','trial_mainnet',25,20,?,?, 'acct_1:mainnet')`)
    .run(ts + 3 * DAY, ts - 27 * DAY);
  // Sign link expiring in 10 minutes (action required, soonest).
  db.prepare(`INSERT INTO sign_intents
    (id, account_id, tool_id, action, network, amount_label, target_path, status, expires_at, created_at)
    VALUES ('sign_1','acct_1','paid_file_unlock','pay','starknet-mainnet','5 USDC','/unlock/x','pending',?,?)`)
    .run(ts + 600, ts);
  // Expired payment link.
  db.prepare(`INSERT INTO payment_links
    (id, creator_account_id, credits, currency, allowed_modes, beneficiary_address, status, expires_at, created_at, network)
    VALUES ('pay_dead','acct_1',500,'USDC','both','0xabc','active',?,?, 'starknet-mainnet')`)
    .run(ts - DAY, ts - 10 * DAY);
}

describe("expiry center list", () => {
  it("soonest first, filters, pagination, isolation, no secret leakage", async () => {
    const { db, env, auth, ts } = setup();
    seed(db, ts);
    const result: any = await listExpiringItems(env, auth, { window: "30d", limit: 50 });
    const ids = result.items.map((i: any) => i.id);
    expect(ids).not.toContain("pay_other");
    expect(ids).not.toContain("pay_sepolia");
    expect(result.items[0].id).toBe("pay_dead"); // expired surfaces first
    const future = result.items.filter((i: any) => i.expires_at > ts);
    expect(future.map((i: any) => i.id)).toEqual(
      expect.arrayContaining(["sign_1", "pay_1", "lot_1", "vault_1"]));
    const futureIds = future.map((i: any) => i.id);
    expect(futureIds.indexOf("sign_1")).toBeLessThan(futureIds.indexOf("pay_1"));
    expect(futureIds.indexOf("pay_1")).toBeLessThan(futureIds.indexOf("lot_1"));
    expect(futureIds.indexOf("lot_1")).toBeLessThan(futureIds.indexOf("vault_1"));
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("SECRET");
    expect(serialized).not.toContain("secret note");
    expect(serialized).not.toContain("hash_1");
    expect(result.counts.within_7d).toBeGreaterThanOrEqual(4);
    expect(result.counts.expired).toBeGreaterThanOrEqual(1);

    const extendable: any = await listExpiringItems(env, auth,
      { window: "all", extendable_only: true });
    expect(extendable.items.every((i: any) => i.extendable)).toBe(true);
    expect(extendable.items.map((i: any) => i.id)).toContain("vault_1");

    const expired: any = await listExpiringItems(env, auth, { window: "expired" });
    expect(expired.items.map((i: any) => i.id)).toContain("pay_dead");
    expect(expired.items.every((i: any) => i.urgency === "expired")).toBe(true);

    const searched: any = await listExpiringItems(env, auth,
      { window: "all", search: "vault" });
    expect(searched.items.map((i: any) => i.id)).toContain("vault_1");

    const page1: any = await listExpiringItems(env, auth, { window: "all", limit: 2, offset: 0 });
    const page2: any = await listExpiringItems(env, auth, { window: "all", limit: 2, offset: 2 });
    expect(page1.items).toHaveLength(2);
    expect(page1.has_more).toBe(true);
    expect(page2.items[0].item_key).not.toBe(page1.items[0].item_key);

    const trial = result.items.find((i: any) => i.type === "trial_credit_lot");
    expect(trial).toMatchObject({ extendable: false, classification: "informational" });
    expect(trial.consequence).toContain("30 days");
    expect(trial.consequence).toContain("Purchased credits do not expire");
  });

  it("rejects invalid filters", async () => {
    const { env, auth } = setup();
    await expect(listExpiringItems(env, auth, { window: "year" })).rejects.toThrow(/window/);
    await expect(listExpiringItems(env, auth, { type: "nope" })).rejects.toThrow(/type/);
    await expect(listExpiringItems(env, auth, { sort: "random" })).rejects.toThrow(/sort/);
  });
});

describe("expiry center quote and extend", () => {
  it("quotes exact credits and extends vault + payment link idempotently", async () => {
    const { db, env, auth, ts } = setup();
    seed(db, ts);
    const quote: any = await quoteExtendItem(env, auth,
      { item_type: "secret_vault_item", item_id: "vault_1", days: 30 }, "https://ownerz.example");
    // 2048 chars = 1 block x 1 period x 2 credits, no base fee again.
    expect(quote).toMatchObject({ extendable: true, credits: 2 });
    expect(quote.human_renewal_url).toContain("/expiring?item=");

    const extended: any = await extendExpiringItem(env, auth, {
      item_type: "secret_vault_item", item_id: "vault_1", days: 30,
      idempotency_key: "ext-vault-1",
    }, "https://ownerz.example");
    expect(extended).toMatchObject({ extended: true, credits_charged: 2 });
    expect(db.prepare("SELECT expires_at FROM secret_vault_items WHERE id='vault_1'").get().expires_at)
      .toBe(ts + 35 * DAY);
    expect(db.prepare("SELECT available_credits FROM account_balances WHERE account_id='acct_1' AND network='starknet-mainnet'").get().available_credits)
      .toBe(998);

    const replay: any = await extendExpiringItem(env, auth, {
      item_type: "secret_vault_item", item_id: "vault_1", days: 30,
      idempotency_key: "ext-vault-1",
    }, "https://ownerz.example");
    expect(replay).toMatchObject({ already_extended: true, credits_charged: 0 });
    expect(db.prepare("SELECT expires_at FROM secret_vault_items WHERE id='vault_1'").get().expires_at)
      .toBe(ts + 35 * DAY);
    await expect(extendExpiringItem(env, auth, {
      item_type: "secret_vault_item", item_id: "vault_1", days: 90,
      idempotency_key: "ext-vault-1",
    })).rejects.toThrow(/different input/);

    const link: any = await extendExpiringItem(env, auth, {
      item_type: "payment_link", item_id: "pay_1", days: 7,
      idempotency_key: "ext-pay-1",
    });
    expect(link).toMatchObject({ extended: true, credits_charged: 0 });
    expect(db.prepare("SELECT expires_at FROM payment_links WHERE id='pay_1'").get().expires_at)
      .toBe(ts + 9 * DAY);
  });

  it("non-extendable deadlines return the action, never a charge", async () => {
    const { db, env, auth, ts } = setup();
    seed(db, ts);
    const result: any = await extendExpiringItem(env, auth, {
      item_type: "trial_credit_lot", item_id: "lot_1", days: 30,
      idempotency_key: "ext-trial-1",
    }, "https://ownerz.example");
    expect(result).toMatchObject({ status: "not_extendable", extended: false });
    expect(db.prepare("SELECT available_credits FROM account_balances WHERE account_id='acct_1' AND network='starknet-mainnet'").get().available_credits)
      .toBe(1000);
  });

  it("other account cannot quote or extend", async () => {
    const { db, env, auth, ts } = setup();
    seed(db, ts);
    const other: AuthContext = { ...auth, accountId: "acct_2" };
    await expect(quoteExtendItem(env, other,
      { item_type: "secret_vault_item", item_id: "vault_1", days: 30 }))
      .rejects.toThrow(/not found/);
    await expect(extendExpiringItem(env, other, {
      item_type: "payment_link", item_id: "pay_1", days: 7,
      idempotency_key: "ext-other-1",
    })).rejects.toThrow(/not found/);
  });

  it("bulk quote then sequential confirmed extend with partial results", async () => {
    const { db, env, auth, ts } = setup();
    seed(db, ts);
    const items = [
      { item_type: "payment_link", item_id: "pay_1", days: 1 },
      { item_type: "secret_vault_item", item_id: "vault_1", days: 30 },
      { item_type: "trial_credit_lot", item_id: "lot_1", days: 30 },
    ];
    const quote: any = await bulkQuoteExtend(env, auth, { items });
    expect(quote.total_credits).toBe(2);
    const unconfirmed: any = await bulkExtendItems(env, auth,
      { items, idempotency_key: "bulk-1" });
    expect(unconfirmed.status).toBe("confirmation_required");
    const done: any = await bulkExtendItems(env, auth,
      { items, confirm: true, idempotency_key: "bulk-1" });
    expect(done.succeeded).toBe(2);
    expect(done.failed).toBe(1);
    expect(done.total_credits_charged).toBe(2);
    expect(db.prepare("SELECT expires_at FROM payment_links WHERE id='pay_1'").get().expires_at)
      .toBe(ts + 3 * DAY);
  });

  it("agent without spend room gets a human renewal link, no charge", async () => {
    const { db, env, auth, ts } = setup();
    seed(db, ts);
    db.prepare("UPDATE api_keys SET spending_cap_credits = 1 WHERE id = 'key_1'").run();
    const agent: AuthContext = { ...auth, authMethod: "api_key", spendingCapCredits: 1 };
    const result: any = await extendExpiringItem(env, agent, {
      item_type: "secret_vault_item", item_id: "vault_1", days: 30,
      idempotency_key: "ext-agent-1",
    }, "https://ownerz.example");
    expect(result.status).toBe("human_approval_required");
    expect(result.human_renewal_url).toContain("https://ownerz.example/expiring?item=");
    expect(db.prepare("SELECT available_credits FROM account_balances WHERE account_id='acct_1' AND network='starknet-mainnet'").get().available_credits)
      .toBe(1000);
  });
});

describe("expiry center page", () => {
  it("renders filters, soonest-first copy, and bulk controls", () => {
    const html = expiryCenterPage();
    expect(html).toContain("What expires next");
    expect(html).toContain("Soonest first");
    expect(html).toContain("Extendable only");
    expect(html).toContain("bulkExtend");
    expect(html).toContain("/assets/expiry.js");
    const client = readFileSync(join(process.cwd(), "src/expiry-client.js"), "utf8");
    expect(client).toContain("/api/expiring");
    expect(client).toContain("/api/expiring/bulk-extend");
    expect(html).toContain("30 days after the grant");
    expect(html).toContain("Purchased credits do not expire");
  });
});
