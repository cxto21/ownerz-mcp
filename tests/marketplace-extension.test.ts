import { describe, expect, it } from "vitest";
import {
  createPaidFileUnlock, extendPaidFileUnlock, listingAgeReputation,
  paidFileUnlockExtensionCredits, quotePaidFileUnlockExtension,
} from "../src/paid-file-unlock";
import { listMarketplace, marketplacePage } from "../src/marketplace";
import { PAYMENT_TEST_FIXTURES } from "../src/payments";
import type { AuthContext, Env } from "../src/types";

const F = PAYMENT_TEST_FIXTURES;
const SELLER = `0x${"cc".repeat(32)}`;
const BUYER_A = `0x${"dd".repeat(32)}`;
const BUYER_B = `0x${"ee".repeat(32)}`;
const ORIGIN = "https://ownerz.example";
const sqliteSpecifier = "node:sqlite";
const fsSpecifier = "node:fs";
const pathSpecifier = "node:path";
const { DatabaseSync } = (await import(sqliteSpecifier)) as any;
const { readFileSync } = (await import(fsSpecifier)) as any;
const { join } = (await import(pathSpecifier)) as any;
declare const process: { cwd(): string };

class FakeStatement {
  private params: unknown[] = [];
  constructor(private db: any, private sql: string) {}
  bind(...params: unknown[]) { this.params = params; return this; }
  async first<T>() { return (this.db.prepare(this.sql).get(...this.params) ?? null) as T | null; }
  async all<T>() { return { results: this.db.prepare(this.sql).all(...this.params) as T[] }; }
  async run() {
    const result = this.db.prepare(this.sql).run(...this.params);
    return { meta: { changes: Number(result.changes) } };
  }
}
class FakeD1 {
  constructor(private db: any) {}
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

function makeEnv(withV3 = true) {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const migration of [
    "0001_init.sql", "0032_account_balances_by_network.sql",
    "0033_ledger_jobs_receipts_by_network.sql", "0005_security_ops.sql",
    "0006_checkout_payments.sql", "0007_private_strk20_topups.sql",
    "0008_topup_currencies.sql", "0010_escrow_releases.sql",
    "0011_payment_links.sql", "0012_payment_link_fixed_amount.sql",
    "0020_paid_file_unlocks.sql", "0026_unlock_password.sql",
    "0035_payment_intents_by_network.sql", "0013_soulbound_badges.sql",
    "0016_private_channels.sql", "0017_private_channel_files_payments.sql",
    "0028_channel_token_gate.sql", "0029_privacy_bridge_intents.sql",
    "0036_objects_by_network.sql", "0044_marketplace_blind_relay.sql",
    "0045_marketplace_orders.sql", "0048_marketplace_checkout_v3.sql", "0051_marketplace_listing_age_extension.sql", "0052_marketplace_accepted_assets.sql", "0053_marketplace_order_accepted_assets.sql",
  ]) db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  const ts = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, 500, 0, 0, ?)")
    .run("acct_seller", SELLER, ts);
  db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at)
              VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`)
    .run("key_1", "acct_seller", "hash", "ownerz_abcd",
      JSON.stringify(["tools:run", "topup:create"]), 10000, ts + 30 * 86400, ts);
  const env = {
    DB: new FakeD1(db),
    KV: { get: async () => null, put: async () => undefined },
    STARKNET_RPC_URL: "https://example.invalid/rpc",
    STARKNET_CHAIN_ID: "SN_SEPOLIA",
    USDC_ADDRESS: F.tokenAddress,
    CHECKOUT_CONTRACT_ADDRESS: F.checkoutContractAddress,
    BENEFICIARY_ADDRESS: F.beneficiaryAddress,
    STRK20_HELPER_ADDRESS: F.helperAddress,
    STRK20_POOL_ADDRESS: `0x${"55".repeat(32)}`,
    RESULT_ENCRYPTION_KEY: Buffer.from(new Uint8Array(32).fill(7)).toString("base64"),
    ...(withV3 ? { MARKETPLACE_ORDERS_ENABLED: "true" } : {}),
  } as unknown as Env;
  const auth: AuthContext = {
    accountId: "acct_seller", apiKeyId: "key_1", walletAddress: SELLER,
    scopes: ["tools:run", "topup:create"], spendingCapCredits: 10_000,
  };
  return { env, db, auth, ts };
}

async function sellerEncrypt(plain: Uint8Array, name: string) {
  const rawKey = crypto.getRandomValues(new Uint8Array(32));
  const key = await crypto.subtle.importKey("raw", rawKey as BufferSource, { name: "AES-GCM" }, false, ["encrypt"]);
  const b64 = (bytes: ArrayBuffer | Uint8Array) => Buffer.from(bytes as ArrayBuffer).toString("base64");
  const seal = async (bytes: Uint8Array) => {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, bytes as BufferSource);
    return { ciphertext: b64(data), iv: b64(iv) };
  };
  const meta = await seal(new TextEncoder().encode(JSON.stringify(
    { name, type: "application/pdf", size: plain.length })));
  return { file_key_base64: b64(rawKey), chunks: [await seal(plain)], meta };
}

async function makeListing(env: Env, auth: AuthContext, extra: Record<string, unknown> = {}) {
  const plain = new TextEncoder().encode("marketplace file body");
  const sealed = await sellerEncrypt(plain, "pack.pdf");
  const created = await createPaidFileUnlock(env, auth, {
    title: "Research pack", description: "PDF",
    amount_usd: 10, currency: "USDC", mode: "both", expires_in_seconds: 604800,
    plaintext_size: plain.length,
    metadata_ciphertext: sealed.meta.ciphertext, metadata_iv: sealed.meta.iv,
    file_key_base64: sealed.file_key_base64, chunks: sealed.chunks,
    sale_mode: "sale", visibility: "listed",
    license_terms: "Personal use", file_sha256: "b".repeat(64),
    ...extra,
  }, ORIGIN) as any;
  return { unlockId: created.unlock_id as string, sealed };
}


describe("marketplace listing extension and age reputation", () => {
  it("prices extension size x time + listed premium, no base fee", () => {
    expect(paidFileUnlockExtensionCredits(300 * 1024, 7, "listed")).toBe(21);
    expect(paidFileUnlockExtensionCredits(300 * 1024, 7, "unlisted")).toBe(7);
    expect(paidFileUnlockExtensionCredits(5 * 1024 * 1024, 30, "listed")).toBe(210);
    expect(() => paidFileUnlockExtensionCredits(1024, 2, "listed")).toThrowError(/days/);
    const rep = listingAgeReputation({
      listedAt: 1_000_000, salesCount: 3, disputeCount: 1,
    }, 1_000_000 + 40 * 86400);
    expect(rep).toMatchObject({ age_days: 40, age_badge: "Established listing",
      sales_count: 3, dispute_count: 1, reputation_score: 49 });
  });

  it("extends before expiry exactly once and preserves listed_at", async () => {
    const { env, db, auth, ts } = makeEnv();
    const { unlockId } = await makeListing(env, auth);
    const listedAt = ts - 40 * 86400;
    db.prepare("UPDATE paid_file_unlocks SET listed_at = ?, created_at = ?, sales_count = 2 WHERE id = ?")
      .run(listedAt, listedAt, unlockId);
    const before = db.prepare("SELECT expires_at, credits_paid FROM paid_file_unlocks WHERE id = ?")
      .get(unlockId);
    const quote = await quotePaidFileUnlockExtension(env, auth, unlockId, { days: 7 }) as any;
    expect(quote).toMatchObject({ credits: 21, extendable: true,
      listed_at: listedAt, age_badge: "Established listing" });
    const extended = await extendPaidFileUnlock(env, auth, unlockId,
      { days: 7, idempotency_key: "ext-1" }, ORIGIN) as any;
    expect(extended.credits_charged).toBe(21);
    expect(extended.new_expires_at).toBe(before.expires_at + 7 * 86400);
    expect(extended.listed_at).toBe(listedAt);
    const row = db.prepare("SELECT expires_at, listed_at, credits_paid FROM paid_file_unlocks WHERE id = ?")
      .get(unlockId);
    const link = db.prepare("SELECT expires_at FROM payment_links WHERE id = (SELECT payment_link_id FROM paid_file_unlocks WHERE id = ?)")
      .get(unlockId);
    expect(row.expires_at).toBe(extended.new_expires_at);
    expect(row.listed_at).toBe(listedAt);
    expect(row.credits_paid).toBe(before.credits_paid + 21);
    expect(link.expires_at).toBe(extended.new_expires_at);
    const replay = await extendPaidFileUnlock(env, auth, unlockId,
      { days: 7, idempotency_key: "ext-1" }, ORIGIN) as any;
    expect(replay).toMatchObject({ already_extended: true, credits_charged: 0,
      new_expires_at: extended.new_expires_at });
    await expect(extendPaidFileUnlock(env, auth, unlockId,
      { days: 30, idempotency_key: "ext-1" }, ORIGIN))
      .rejects.toMatchObject({ code: "idempotency_conflict" });
    const balance = db.prepare("SELECT balance_credits FROM accounts WHERE id = 'acct_seller'").get();
    expect(balance.balance_credits).toBe(500 - 23 - 21);
  });

  it("rejects expired and over-horizon extensions without charging", async () => {
    const { env, db, auth, ts } = makeEnv();
    const { unlockId } = await makeListing(env, auth);
    db.prepare("UPDATE paid_file_unlocks SET expires_at = ? WHERE id = ?")
      .run(ts + 89 * 86400, unlockId);
    db.prepare("UPDATE payment_links SET expires_at = ? WHERE id = (SELECT payment_link_id FROM paid_file_unlocks WHERE id = ?)")
      .run(ts + 89 * 86400, unlockId);
    await expect(extendPaidFileUnlock(env, auth, unlockId,
      { days: 7, idempotency_key: "ext-cap" }, ORIGIN))
      .rejects.toMatchObject({ code: "listing_not_extendable" });
    db.prepare("UPDATE paid_file_unlocks SET expires_at = ? WHERE id = ?")
      .run(ts - 10, unlockId);
    await expect(extendPaidFileUnlock(env, auth, unlockId,
      { days: 1, idempotency_key: "ext-expired" }, ORIGIN))
      .rejects.toMatchObject({ code: "listing_not_extendable" });
    const balance = db.prepare("SELECT balance_credits FROM accounts WHERE id = 'acct_seller'").get();
    expect(balance.balance_credits).toBe(500 - 23);
  });

  it("sorts and filters by age reputation and renders seller extend UI", async () => {
    const { env, db, auth, ts } = makeEnv();
    const old = await makeListing(env, auth, { title: "Old trusted" });
    const fresh = await makeListing(env, auth, { title: "Fresh disputed" });
    db.prepare("UPDATE paid_file_unlocks SET listed_at = ?, sales_count = 5 WHERE id = ?")
      .run(ts - 100 * 86400, old.unlockId);
    db.prepare("UPDATE paid_file_unlocks SET listed_at = ?, dispute_status = 'reported' WHERE id = ?")
      .run(ts - 86400, fresh.unlockId);
    const byRep = await listMarketplace(env, "", "starknet-sepolia",
      { sort: "reputation" }) as any;
    expect(byRep.items[0]).toMatchObject({ id: old.unlockId,
      age_badge: "Veteran listing", sales_count: 5 });
    expect(byRep.items[0].reputation_score).toBeGreaterThan(byRep.items[1].reputation_score);
    const filtered = await listMarketplace(env, "", "starknet-sepolia",
      { minAgeDays: 30, minReputation: 60 }) as any;
    expect(filtered.items.map((i: any) => i.id)).toEqual([old.unlockId]);
    const page = await marketplacePage(env, ORIGIN, "", "starknet-sepolia",
      { sort: "reputation" });
    expect(page).toContain("Veteran listing");
    expect(page).toContain("Your listings");
    expect(readFileSync("assets/marketplace-extend.js", "utf8")).toContain("/extend");
    expect(page).toContain("/assets/marketplace-extend.js");
    expect(readFileSync("assets/marketplace-extend.js", "utf8")).toContain("Extend +");
    const index = readFileSync("src/index.ts", "utf8");
    expect(index).toContain("extend_paid_file_unlock");
    expect(index).toContain("/api/marketplace/listings/:id/extend");
  });
});
