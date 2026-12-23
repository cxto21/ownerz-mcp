import { describe, expect, it } from "vitest";
import { createPaidFileUnlock } from "../src/paid-file-unlock";
import {
  cancelMarketplaceOrder, createMarketplaceOrder, createMarketplaceOrderIntent,
  disputeMarketplaceOrder, downloadMarketplaceOrder, listMarketplaceSales,
  marketplaceCheckoutV3Config, releaseMarketplaceOrder, resolveMarketplaceDispute,
  splitAtomic, updateMarketplaceListingTerms, verifyMarketplaceOrder,
} from "../src/marketplace-orders";
import { PAYMENT_RECEIVED_SELECTOR, PAYMENT_TEST_FIXTURES } from "../src/payments";
import type { AuthContext, Env } from "../src/types";

// Simulated multi-buyer E2E: fake addresses, in-memory SQLite as D1,
// injected receipt fetcher. No RPC, no funds, no mainnet.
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
    "0045_marketplace_orders.sql",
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
    ...(withV3 ? {
      MARKETPLACE_ORDERS_ENABLED: "true",
      MARKETPLACE_CHECKOUT_V3_SEPOLIA_ADDRESS: `0x${"a1".repeat(32)}`,
      MARKETPLACE_CHECKOUT_V3_SEPOLIA_HELPER_ADDRESS: `0x${"a2".repeat(32)}`,
      MARKETPLACE_CHECKOUT_V3_SEPOLIA_FEE_RECIPIENT_ADDRESS: `0x${"a3".repeat(32)}`,
      MARKETPLACE_CHECKOUT_V3_SEPOLIA_POLICY_ID: "1",
    } : {}),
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

function receiptFor(intent: Record<string, any>, buyer: string, txHash: string) {
  const amount = BigInt(intent.amount_atomic);
  return {
    transaction_hash: txHash, execution_status: "SUCCEEDED",
    finality_status: "ACCEPTED_ON_L2",
    events: [{
      from_address: F.checkoutContractAddress,
      keys: [PAYMENT_RECEIVED_SELECTOR, intent.intent_hash, buyer],
      data: [F.tokenAddress,
        `0x${(amount & ((1n << 128n) - 1n)).toString(16)}`,
        `0x${(amount >> 128n).toString(16)}`,
        `0x${Number(intent.expires_at).toString(16)}`, "0x0"],
    }],
  };
}

describe("marketplace orders", () => {
  it("splits 97.9/2.1 in atomic units, fee floors, dust to seller", () => {
    expect(splitAtomic(10_000_000n)).toMatchObject({
      feeAtomic: 210_000n, sellerAtomic: 9_790_000n,
    });
    const odd = splitAtomic(999n);
    expect(odd.feeAtomic).toBe(20n);
    expect(odd.sellerAtomic + odd.feeAtomic).toBe(999n);
    const strk = splitAtomic(1234567890123456789n);
    expect(strk.sellerAtomic + strk.feeAtomic).toBe(1234567890123456789n);
    expect(() => splitAtomic(0n)).toThrow();
  });

  it("is gated without Sepolia CheckoutV3 env and never reads mainnet vars", async () => {
    const { env, auth } = makeEnv(false);
    const { unlockId } = await makeListing(env, auth);
    const config = marketplaceCheckoutV3Config({
      ...env,
      MARKETPLACE_CHECKOUT_V3_MAINNET_ADDRESS: `0x${"a1".repeat(32)}`,
    } as Env);
    expect(config.enabled).toBe(false);
    expect(config.mainnet).toBe("not_configured_no_promise");
    expect(config.missing_env).toContain("MARKETPLACE_CHECKOUT_V3_SEPOLIA_ADDRESS");
    await expect(createMarketplaceOrder(env, unlockId, {}, ORIGIN))
      .rejects.toMatchObject({ code: "marketplace_orders_gated", status: 503 });
  });

  it("rejects transfer and mainnet listings", async () => {
    const { env, db, auth } = makeEnv();
    const transfer = await makeListing(env, auth, { sale_mode: "transfer", visibility: "unlisted" });
    await expect(createMarketplaceOrder(env, transfer.unlockId, {}, ORIGIN))
      .rejects.toMatchObject({ code: "not_a_sale_listing" });
    const sale = await makeListing(env, auth);
    db.prepare("UPDATE paid_file_unlocks SET network = 'starknet-mainnet' WHERE id = ?")
      .run(sale.unlockId);
    await expect(createMarketplaceOrder(env, sale.unlockId, {}, ORIGIN))
      .rejects.toMatchObject({ code: "marketplace_orders_gated" });
  });

  it("multi-buyer E2E: own link/claim/downloads/dispute per order, slot CAS, split accounting", async () => {
    const { env, db, auth } = makeEnv();
    const { unlockId, sealed } = await makeListing(env, auth);
    const terms = await updateMarketplaceListingTerms(env, auth, unlockId, {
      max_sales: 2, max_downloads_per_order: 1, dispute_window_hours: 48,
    }) as any;
    expect(terms).toMatchObject({ max_sales: 2, sales_count: 0, sales_reserved: 0 });

    const orderA = await createMarketplaceOrder(env, unlockId, {}, ORIGIN) as any;
    const orderB = await createMarketplaceOrder(env, unlockId, {}, ORIGIN) as any;
    expect(orderA.order_id).not.toBe(orderB.order_id);
    expect(orderA.payment_link_id).not.toBe(orderB.payment_link_id);
    expect(orderA.claim_token).not.toBe(orderB.claim_token);
    expect(orderA.split).toMatchObject({
      gross_atomic: "10000000", fee_atomic: "210000", seller_atomic: "9790000",
      seller_percent: 97.9, ownerz_percent: 2.1,
    });
    expect(JSON.stringify(db.prepare("SELECT claim_token_hash FROM marketplace_orders").all()))
      .not.toContain(orderA.claim_token);

    // Slot CAS: both slots reserved, third buyer is sold out.
    await expect(createMarketplaceOrder(env, unlockId, {}, ORIGIN))
      .rejects.toMatchObject({ code: "sold_out" });

    // Cancel frees exactly one slot; a replacement order can take it.
    const cancelled = await cancelMarketplaceOrder(env, orderB.order_id,
      { claim_token: orderB.claim_token }) as any;
    expect(cancelled).toMatchObject({ status: "cancelled", slot_released: true });
    const orderC = await createMarketplaceOrder(env, unlockId, {}, ORIGIN) as any;
    await expect(createMarketplaceOrder(env, unlockId, {}, ORIGIN))
      .rejects.toMatchObject({ code: "sold_out" });

    // Each buyer pays their own link; wrong claim cannot start or verify.
    await expect(createMarketplaceOrderIntent(env, orderA.order_id,
      { claim_token: orderC.claim_token, payer_address: BUYER_A, mode: "public" }))
      .rejects.toMatchObject({ code: "claim_token_required" });
    const intentA = await createMarketplaceOrderIntent(env, orderA.order_id,
      { claim_token: orderA.claim_token, payer_address: BUYER_A, mode: "public" }) as any;
    const intentC = await createMarketplaceOrderIntent(env, orderC.order_id,
      { claim_token: orderC.claim_token, payer_address: BUYER_B, mode: "public" }) as any;
    expect(intentA.intent_id).not.toBe(intentC.intent_id);

    // No download before verified payment.
    await expect(downloadMarketplaceOrder(env, orderA.order_id,
      { claim_token: orderA.claim_token }))
      .rejects.toMatchObject({ code: "payment_required" });

    const txA = `0x${"ab".repeat(32)}`;
    const txC = `0x${"cd".repeat(32)}`;
    const verifiedA = await verifyMarketplaceOrder(env, orderA.order_id, {
      claim_token: orderA.claim_token, intent_id: intentA.intent_id, tx_hash: txA,
    }, ORIGIN, { fetchReceipt: async () => receiptFor(intentA, BUYER_A, txA) } as any) as any;
    expect(verifiedA.status).toBe("paid_hold");
    expect(verifiedA.dispute_deadline).toBeGreaterThan(verifiedA.paid_at);
    const verifiedC = await verifyMarketplaceOrder(env, orderC.order_id, {
      claim_token: orderC.claim_token, intent_id: intentC.intent_id, tx_hash: txC,
    }, ORIGIN, { fetchReceipt: async () => receiptFor(intentC, BUYER_B, txC) } as any) as any;
    expect(verifiedC.status).toBe("paid_hold");

    // Slots converted exactly once; re-verify is idempotent.
    const listing = db.prepare(
      "SELECT sales_count, sales_reserved FROM paid_file_unlocks WHERE id = ?",
    ).get(unlockId) as any;
    expect(listing).toMatchObject({ sales_count: 2, sales_reserved: 0 });
    const again = await verifyMarketplaceOrder(env, orderA.order_id, {
      claim_token: orderA.claim_token, intent_id: intentA.intent_id, tx_hash: txA,
    }, ORIGIN) as any;
    expect(again.already_verified).toBe(true);

    // Split accounting rows per order, no credits issued.
    const accounting = db.prepare(
      "SELECT kind, amount_atomic FROM marketplace_order_accounting WHERE order_id = ? ORDER BY kind",
    ).all(orderA.order_id) as any[];
    expect(accounting).toEqual([
      { kind: "fee_accrual", amount_atomic: "210000" },
      { kind: "seller_accrual", amount_atomic: "9790000" },
    ]);

    // Per-order downloads: own claim works once (cap 1), cross-claim fails.
    const downloadA = await downloadMarketplaceOrder(env, orderA.order_id,
      { claim_token: orderA.claim_token }) as any;
    expect(downloadA.file_key_base64).toBe(sealed.file_key_base64);
    expect(downloadA.downloads).toBe(1);
    await expect(downloadMarketplaceOrder(env, orderA.order_id,
      { claim_token: orderA.claim_token }))
      .rejects.toMatchObject({ code: "download_limit_reached" });
    await expect(downloadMarketplaceOrder(env, orderC.order_id,
      { claim_token: orderA.claim_token }))
      .rejects.toMatchObject({ code: "claim_token_required" });

    // Dispute freezes payout only; refund outcome reverses accounting.
    const dispute = await disputeMarketplaceOrder(env, orderA.order_id, {
      claim_token: orderA.claim_token, reason: "scam_not_as_described",
      evidence_note: "file differs from listing",
    }) as any;
    expect(dispute.status).toBe("disputed");
    await expect(releaseMarketplaceOrder(env, orderA.order_id, {}))
      .rejects.toMatchObject({ code: "order_not_releasable" });
    const resolved = await resolveMarketplaceDispute(env, dispute.dispute_id,
      { outcome: "refund" }) as any;
    expect(resolved).toMatchObject({ status: "upheld_refund", order_status: "refunded" });
    const kinds = (db.prepare(
      "SELECT kind FROM marketplace_order_accounting WHERE order_id = ? ORDER BY kind",
    ).all(orderA.order_id) as any[]).map((r) => r.kind);
    expect(kinds).toEqual(["fee_accrual", "fee_reversal", "seller_accrual", "seller_reversal"]);

    // Other order is untouched: release blocked in window, allowed after.
    await expect(releaseMarketplaceOrder(env, orderC.order_id, {}))
      .rejects.toMatchObject({ code: "dispute_window_open" });
    db.prepare("UPDATE marketplace_orders SET dispute_deadline = ? WHERE id = ?")
      .run(Math.floor(Date.now() / 1000) - 1, orderC.order_id);
    await expect(disputeMarketplaceOrder(env, orderC.order_id, {
      claim_token: orderC.claim_token, reason: "other",
    })).rejects.toMatchObject({ code: "dispute_window_closed" });
    const released = await releaseMarketplaceOrder(env, orderC.order_id, {}) as any;
    expect(released.status).toBe("released");

    const sales = await listMarketplaceSales(env, auth, ORIGIN) as any;
    expect(sales.count).toBe(3);
    expect(sales.totals).toEqual([{
      currency: "USDC", orders: 1, gross_atomic: "10000000",
      fee_atomic: "210000", seller_atomic: "9790000",
    }]);
  });

  it("migration and routes are wired", () => {
    const root = process.cwd();
    const migration = readFileSync(join(root, "migrations", "0045_marketplace_orders.sql"), "utf8");
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS marketplace_orders");
    expect(migration).toContain("marketplace_order_accounting");
    expect(migration).toContain("idx_marketplace_disputes_one_open");
    const index = readFileSync(join(root, "src", "index.ts"), "utf8");
    for (const route of [
      "/api/marketplace/listings/:id/orders",
      "/api/marketplace/orders/:id/intent",
      "/api/marketplace/orders/:id/verify",
      "/api/marketplace/orders/:id/download",
      "/api/marketplace/orders/:id/dispute",
      "/api/marketplace/sales",
      "/api/operator/marketplace/disputes/:id/resolve",
    ]) expect(index).toContain(route);
  });
});
