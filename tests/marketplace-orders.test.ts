import { describe, expect, it } from "vitest";
import { createPaidFileUnlock } from "../src/paid-file-unlock";
import {
  cancelMarketplaceOrder, confirmMarketplaceOrder, createMarketplaceOrder,
  createMarketplaceOrderIntent, disputeMarketplaceOrder,
  downloadMarketplaceOrder, listMarketplaceSales,
  marketplaceCheckoutV3Config, releaseMarketplaceOrder,
  releaseMarketplaceOrderIntent, resolveMarketplaceDispute,
  splitAtomic, updateMarketplaceListingTerms, verifyMarketplaceOrder,
} from "../src/marketplace-orders";
import {
  MARKETPLACE_EVENT_SELECTORS, MARKETPLACE_V3_SEPOLIA_ESCROW,
  MARKETPLACE_V3_SEPOLIA_FEE_RECIPIENT, MARKETPLACE_V3_SEPOLIA_HELPER,
  MARKETPLACE_V3_SEPOLIA_POOL,
} from "../src/marketplace-checkout-v3";
import { createPaymentLink, createPaymentLinkIntent, quotePaymentLinkAsset } from "../src/payment-links";
import { getPublicPaidFileUnlock, quotePaidFileUnlockAsset } from "../src/paid-file-unlock";
import { listMarketplace } from "../src/marketplace";
import { PAYMENT_TEST_FIXTURES } from "../src/payments";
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

const u256 = (amount: bigint) => [
  `0x${(amount & ((1n << 128n) - 1n)).toString(16)}`,
  `0x${(amount >> 128n).toString(16)}`,
];
function receipt(txHash: string, events: any[]) {
  return {
    transaction_hash: txHash, execution_status: "SUCCEEDED",
    finality_status: "ACCEPTED_ON_L2", events,
  };
}
function orderPaidReceipt(intent: Record<string, any>, buyer: string, txHash: string) {
  const amount = BigInt(intent.amount_atomic);
  const deadline = Math.floor(Date.now() / 1000) + 172800;
  const events: any[] = [{
    from_address: MARKETPLACE_V3_SEPOLIA_ESCROW,
    keys: [MARKETPLACE_EVENT_SELECTORS.OrderPaid, intent.order_hash,
      intent.mode === "private" ? MARKETPLACE_V3_SEPOLIA_HELPER : buyer],
    data: [intent.seller_address, intent.token_address, ...u256(amount),
      "0xd2", `0x${intent.policy_id.toString(16)}`,
      `0x${deadline.toString(16)}`, `0x${intent.escrow_expiry.toString(16)}`,
      intent.mode === "private" ? "0x1" : "0x0"],
  }];
  if (intent.mode === "private") {
    events.push({
      from_address: MARKETPLACE_V3_SEPOLIA_HELPER,
      keys: [MARKETPLACE_EVENT_SELECTORS.PrivateOrderPaid, intent.order_hash],
      data: [intent.seller_address, intent.token_address,
        `0x${amount.toString(16)}`, `0x${intent.policy_id.toString(16)}`],
    });
  }
  return receipt(txHash, events);
}
// Mock Sepolia preflight reads: deployed wiring, policy 210/172800.
async function rpcCall(contract: string, entrypoint: string, calldata: string[]) {
  const escrow = MARKETPLACE_V3_SEPOLIA_ESCROW;
  const helper = MARKETPLACE_V3_SEPOLIA_HELPER;
  if (entrypoint === "is_paused") return ["0x0"];
  if (entrypoint === "helper") return [helper];
  if (entrypoint === "fee_recipient") return [MARKETPLACE_V3_SEPOLIA_FEE_RECIPIENT];
  if (entrypoint === "get_policy") {
    // Policy 11 (STRK, 18 decimals) cap must cover whole-token amounts.
    return calldata[0] === "0xb"
      ? ["0xd2", "0x2a300", "0x56bc75e2d63100000", "0x0", "0x1"]
      : ["0xd2", "0x2a300", "0x174876e800", "0x0", "0x1"];
  }
  if (entrypoint === "is_token_allowed") return ["0x1"];
  if (entrypoint === "escrow") return [escrow];
  if (entrypoint === "pool") return [MARKETPLACE_V3_SEPOLIA_POOL];
  throw new Error(`unexpected rpc ${contract} ${entrypoint} ${calldata}`);
}
const depsFor = (receiptValue: any) => ({
  rpcCall, fetchReceipt: async () => receiptValue,
});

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

  it("is gated without the enable flag and never reads mainnet vars", async () => {
    const { env, auth } = makeEnv(false);
    const { unlockId } = await makeListing(env, auth);
    const config = marketplaceCheckoutV3Config({
      ...env,
      MARKETPLACE_CHECKOUT_V3_MAINNET_ADDRESS: `0x${"a1".repeat(32)}`,
    } as Env);
    expect(config.enabled).toBe(false);
    expect(config.mainnet).toBe("not_configured_no_promise");
    expect(config.escrow_address).toBe(MARKETPLACE_V3_SEPOLIA_ESCROW);
    expect(config.split_enforcement).toBe("onchain_checkout_v3_sepolia");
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
      { claim_token: orderA.claim_token, payer_address: BUYER_A, mode: "public" },
      { rpcCall }) as any;
    const intentC = await createMarketplaceOrderIntent(env, orderC.order_id,
      { claim_token: orderC.claim_token, payer_address: BUYER_B, mode: "public" },
      { rpcCall }) as any;
    expect(intentA.intent_id).not.toBe(intentC.intent_id);
    expect(intentA.escrow_address).toBe(MARKETPLACE_V3_SEPOLIA_ESCROW);
    expect(intentA.policy_id).toBe(1);
    expect(intentA.wallet_calls[1]).toMatchObject({
      contract_address: MARKETPLACE_V3_SEPOLIA_ESCROW, entrypoint: "pay",
    });
    expect(intentA.wallet_calls[1].calldata[0]).toBe(
      `0x${BigInt(intentA.order_hash).toString(16)}`);
    // Generic payment-link flow cannot bypass CheckoutV3.
    await expect(createPaymentLinkIntent(env, orderA.payment_link_id,
      { payer_address: BUYER_A, mode: "public" }))
      .rejects.toMatchObject({ code: "marketplace_order_link" });
    // Same payer/mode reuses the commitment instead of double-charging.
    const intentAgain = await createMarketplaceOrderIntent(env, orderA.order_id,
      { claim_token: orderA.claim_token, payer_address: BUYER_A, mode: "public" },
      { rpcCall }) as any;
    expect(intentAgain.order_hash).toBe(intentA.order_hash);
    expect(intentAgain.reused_pending_intent).toBe(true);

    // No download before verified payment.
    await expect(downloadMarketplaceOrder(env, orderA.order_id,
      { claim_token: orderA.claim_token }))
      .rejects.toMatchObject({ code: "payment_required" });

    const txA = `0x${"ab".repeat(32)}`;
    const txC = `0x${"cd".repeat(32)}`;
    const verifiedA = await verifyMarketplaceOrder(env, orderA.order_id, {
      claim_token: orderA.claim_token, intent_id: intentA.intent_id, tx_hash: txA,
    }, ORIGIN, { fetchReceipt: async () => orderPaidReceipt(intentA, BUYER_A, txA) } as any) as any;
    expect(verifiedA.status).toBe("paid_hold");
    expect(verifiedA.dispute_deadline).toBeGreaterThan(verifiedA.paid_at);
    const verifiedC = await verifyMarketplaceOrder(env, orderC.order_id, {
      claim_token: orderC.claim_token, intent_id: intentC.intent_id, tx_hash: txC,
    }, ORIGIN, { fetchReceipt: async () => orderPaidReceipt(intentC, BUYER_B, txC) } as any) as any;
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
    expect(dispute.dispute_call.entrypoint).toBe("open_dispute");
    // No tx hash: arbiter calldata only, nothing recorded as refunded.
    const pendingResolve = await resolveMarketplaceDispute(env, dispute.dispute_id,
      { outcome: "refund" }) as any;
    expect(pendingResolve.status).toBe("open");
    expect(pendingResolve.resolve_call).toMatchObject({
      contract_address: MARKETPLACE_V3_SEPOLIA_ESCROW,
      entrypoint: "resolve_dispute",
    });
    const resolveTx = `0x${"ef".repeat(32)}`;
    const resolved = await resolveMarketplaceDispute(env, dispute.dispute_id,
      { outcome: "refund", resolve_tx_hash: resolveTx },
      depsFor(receipt(resolveTx, [{
        from_address: MARKETPLACE_V3_SEPOLIA_ESCROW,
        keys: [MARKETPLACE_EVENT_SELECTORS.DisputeResolved, intentA.order_hash],
        data: ["0x2710", ...u256(10_000_000n), ...u256(0n), ...u256(0n)],
      }]))) as any;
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
    const pendingRelease = await releaseMarketplaceOrder(env, orderC.order_id, {}) as any;
    expect(pendingRelease.status).toBe("paid_hold");
    expect(pendingRelease.release_calls.authorize_release.entrypoint)
      .toBe("authorize_release");
    expect(pendingRelease.release_calls.execute_split.entrypoint)
      .toBe("execute_split");
    const releaseTx = `0x${"99".repeat(32)}`;
    const released = await releaseMarketplaceOrder(env, orderC.order_id,
      { release_tx_hash: releaseTx },
      depsFor(receipt(releaseTx, [{
        from_address: MARKETPLACE_V3_SEPOLIA_ESCROW,
        keys: [MARKETPLACE_EVENT_SELECTORS.SplitExecuted, intentC.order_hash, SELLER],
        data: [intentC.token_address, ...u256(9_790_000n), ...u256(210_000n)],
      }]))) as any;
    expect(released.status).toBe("released");

    const sales = await listMarketplaceSales(env, auth, ORIGIN) as any;
    expect(sales.count).toBe(3);
    expect(sales.totals).toEqual([{
      currency: "USDC", orders: 1, gross_atomic: "10000000",
      fee_atomic: "210000", seller_atomic: "9790000",
    }]);
  });

  it("private STRK20 intent, verify, confirm-with-secret calldata and recording", async () => {
    const { env, auth } = makeEnv();
    const { unlockId } = await makeListing(env, auth);
    const order = await createMarketplaceOrder(env, unlockId, {}, ORIGIN) as any;
    const intent = await createMarketplaceOrderIntent(env, order.order_id,
      { claim_token: order.claim_token, payer_address: BUYER_A, mode: "private" },
      { rpcCall }) as any;
    expect(intent.wallet_api_actions).toHaveLength(3);
    expect(intent.wallet_api_actions[0]).toMatchObject({
      type: "withdraw", amount: "0x989681", // 10 USDC + 1 atomic dust
      recipient: `0x${BigInt(MARKETPLACE_V3_SEPOLIA_HELPER).toString(16)}`,
    });
    const invoke = intent.wallet_api_actions[2];
    expect(invoke.type).toBe("invoke");
    expect(invoke.calldata).toHaveLength(6);
    expect(invoke.calldata[3]).toBe("0x989680"); // 10_000_000
    expect(invoke.calldata[4]).toBe("0x1"); // policy 1
    expect(invoke.calldata[5]).toBe("${openNoteIds[0]}");
    // Release requires explicit no-payment confirmation, then re-intent
    // as public gets a fresh commitment.
    await expect(releaseMarketplaceOrderIntent(env, order.order_id,
      { claim_token: order.claim_token, intent_id: intent.intent_id }))
      .rejects.toMatchObject({ code: "payment_in_progress" });
    const tx = `0x${"77".repeat(32)}`;
    const verified = await verifyMarketplaceOrder(env, order.order_id, {
      claim_token: order.claim_token, intent_id: intent.intent_id, tx_hash: tx,
    }, ORIGIN, depsFor(orderPaidReceipt(intent, BUYER_A, tx))) as any;
    expect(verified.status).toBe("paid_hold");
    expect(verified.payment_mode).toBe("private");
    const confirm = await confirmMarketplaceOrder(env, order.order_id,
      { claim_token: order.claim_token }) as any;
    expect(confirm.confirm_call.entrypoint).toBe("confirm_with_secret");
    expect(confirm.confirm_call.calldata[1]).toBe(invoke.calldata[0]);
    const confirmTx = `0x${"88".repeat(32)}`;
    const confirmed = await confirmMarketplaceOrder(env, order.order_id,
      { claim_token: order.claim_token, tx_hash: confirmTx },
      depsFor(receipt(confirmTx, [{
        from_address: MARKETPLACE_V3_SEPOLIA_ESCROW,
        keys: [MARKETPLACE_EVENT_SELECTORS.DeliveryConfirmed, intent.order_hash],
        data: [],
      }]))) as any;
    expect(confirmed.buyer_confirmed_at).toBeGreaterThan(0);
    // Confirmed: release calldata available inside the window.
    const pending = await releaseMarketplaceOrder(env, order.order_id, {}) as any;
    expect(pending.release_calls.execute_split.entrypoint).toBe("execute_split");
  });

  it("preflight mismatch fails closed before any intent is stored", async () => {
    const { env, db, auth } = makeEnv();
    const { unlockId } = await makeListing(env, auth);
    const order = await createMarketplaceOrder(env, unlockId, {}, ORIGIN) as any;
    const badRpc = async (contract: string, entrypoint: string, calldata: string[]) => {
      if (entrypoint === "get_policy") return ["0x1", "0x2a300", "0x174876e800", "0x0", "0x1"];
      return rpcCall(contract, entrypoint, calldata);
    };
    await expect(createMarketplaceOrderIntent(env, order.order_id,
      { claim_token: order.claim_token, payer_address: BUYER_A, mode: "public" },
      { rpcCall: badRpc })).rejects.toMatchObject({
      code: "marketplace_preflight_failed", status: 503,
    });
    const row = db.prepare(
      "SELECT claim_intent_id, order_hash FROM marketplace_orders WHERE id = ?",
    ).get(order.order_id) as any;
    expect(row.claim_intent_id).toBeNull();
    expect(row.order_hash).toBeNull();
  });

  it("multi-asset: seller accepts USDC+STRK, buyer chooses, exact quote before pay", async () => {
    const { env, db, auth } = makeEnv();
    const now = Math.floor(Date.now() / 1000);
    (env as any).KV = { get: async () => JSON.stringify({
      rateUsd: 0.5, source: "test", sources: ["test"], fetchedAt: now,
      expiresAt: now + 60, stale: false, bufferBps: 100,
    }), put: async () => undefined };
    const { unlockId } = await makeListing(env, auth, {
      accepted_assets: ["STRK", "USDC"], idempotency_key: "multi-asset-1",
    });
    const view = await getPublicPaidFileUnlock(env, unlockId, ORIGIN) as any;
    expect(view).toMatchObject({ accepted_assets: ["USDC", "STRK"], price_usd: 10 });
    const listed = await listMarketplace(env, "", "starknet-sepolia") as any;
    expect(listed.items[0]).toMatchObject({
      accepted_assets: ["USDC", "STRK"], price_usd: 10,
      price_display: "$10.00 USD \u00b7 pay in USDC or STRK",
    });
    // Buyer must choose; no silent default when seller accepts both.
    await expect(createMarketplaceOrder(env, unlockId, {}, ORIGIN))
      .rejects.toMatchObject({ code: "asset_required" });
    await expect(createMarketplaceOrder(env, unlockId, { asset: "ETH" }, ORIGIN))
      .rejects.toMatchObject({ code: "asset_not_accepted" });
    // Failed choices reserved no slot.
    const row = db.prepare(
      "SELECT sales_reserved FROM paid_file_unlocks WHERE id = ?").get(unlockId) as any;
    expect(Number(row.sales_reserved)).toBe(0);
    // Exact quotes: USDC 1:1, STRK = 10/0.5 * 1.01 = 20.2 STRK.
    const qUsdc = await quotePaidFileUnlockAsset(env, unlockId, { asset: "USDC" }) as any;
    expect(qUsdc).toMatchObject({ asset: "USDC", amount_atomic: "10000000", price_usd: 10 });
    const qStrk = await quotePaidFileUnlockAsset(env, unlockId, { asset: "STRK" }) as any;
    expect(qStrk.asset).toBe("STRK");
    expect(BigInt(qStrk.amount_atomic)).toBe(20200000000000000000n);
    expect(qStrk.note).toContain("1%");
    // STRK order + private intent; asset cannot switch at intent time.
    const order = await createMarketplaceOrder(env, unlockId, { asset: "STRK" }, ORIGIN) as any;
    expect(order).toMatchObject({
      currency: "STRK", asset: "STRK", accepted_assets: ["USDC", "STRK"], price_usd: 10,
    });
    await expect(createMarketplaceOrderIntent(env, order.order_id,
      { claim_token: order.claim_token, payer_address: BUYER_A, mode: "private", asset: "USDC" },
      { rpcCall })).rejects.toMatchObject({ code: "asset_not_accepted" });
    const intent = await createMarketplaceOrderIntent(env, order.order_id,
      { claim_token: order.claim_token, payer_address: BUYER_A, mode: "private", asset: "STRK" },
      { rpcCall }) as any;
    expect(intent).toMatchObject({ asset: "STRK", price_usd: 10, policy_id: 11 });
    expect(BigInt(intent.amount_atomic)).toBe(20200000000000000000n);
    // USDC order on same listing, public intent exact 10 USDC.
    const orderUsdc = await createMarketplaceOrder(env, unlockId, { asset: "USDC" }, ORIGIN) as any;
    const intentUsdc = await createMarketplaceOrderIntent(env, orderUsdc.order_id,
      { claim_token: orderUsdc.claim_token, payer_address: BUYER_B, mode: "public" },
      { rpcCall }) as any;
    expect(intentUsdc).toMatchObject({ asset: "USDC", amount_atomic: "10000000", policy_id: 1 });
    // Single-asset seller: other asset rejected, omitted asset defaults to it.
    const single = await makeListing(env, auth, {
      accepted_assets: ["STRK"], idempotency_key: "multi-asset-single",
    });
    await expect(createMarketplaceOrder(env, single.unlockId, { asset: "USDC" }, ORIGIN))
      .rejects.toMatchObject({ code: "asset_not_accepted" });
    const singleOrder = await createMarketplaceOrder(env, single.unlockId, {}, ORIGIN) as any;
    expect(singleOrder.currency).toBe("STRK");
    // Fixed amount_token cannot be multi-asset.
    await expect(makeListing(env, auth, {
      amount_usd: undefined, amount_token: "6", accepted_assets: ["USDC", "STRK"],
      idempotency_key: "multi-asset-fixed",
    })).rejects.toMatchObject({ code: "invalid_assets" });
    // Payment link multi-asset + quote + buyer choice at intent.
    const link = await createPaymentLink(env, auth, {
      amount_usd: 5, accepted_assets: ["USDC", "STRK"], mode: "both",
    }, ORIGIN) as any;
    expect(link).toMatchObject({ accepted_assets: ["USDC", "STRK"], price_usd: 5 });
    const linkId = link.url.split("/pay/")[1];
    const lq = await quotePaymentLinkAsset(env, linkId, { asset: "STRK" }) as any;
    expect(BigInt(lq.amount_atomic)).toBe(10100000000000000000n);
    await expect(createPaymentLinkIntent(env, linkId,
      { payer_address: BUYER_A, mode: "public" }))
      .rejects.toMatchObject({ code: "asset_required" });
    const linkIntent = await createPaymentLinkIntent(env, linkId,
      { payer_address: BUYER_A, mode: "private", asset: "STRK" }) as any;
    expect(linkIntent.asset).toBe("STRK");
    expect(BigInt(linkIntent.amount_atomic)).toBe(10100000000000000000n);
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
      "/api/marketplace/orders/:id/confirm",
      "/api/marketplace/sales",
      "/api/operator/marketplace/disputes/:id/resolve",
    ]) expect(index).toContain(route);
  });
});
