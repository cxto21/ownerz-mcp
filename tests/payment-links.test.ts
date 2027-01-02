import { describe, expect, it } from "vitest";
import {
  createPaymentLink,
  createPaymentLinkIntent,
  getPublicPaymentLink,
  listPaymentLinks,
  modeAllowed,
  normalizePaymentLinkMode,
  payPage,
  releasePaymentLinkIntent,
  verifyPaymentLink,
} from "../src/payment-links";
import { PAYMENT_RECEIVED_SELECTOR, PAYMENT_TEST_FIXTURES } from "../src/payments";
import type { AuthContext, Env } from "../src/types";

// Fixtures only: fake addresses, in-memory SQLite as a D1 double, injected
// receipt fetcher. No RPC, no funds, no mainnet.
const F = PAYMENT_TEST_FIXTURES;
const CREATOR = `0x${"cc".repeat(32)}`;
const PAYER = `0x${"dd".repeat(32)}`;
const TX_HASH = `0x${"ab".repeat(32)}`;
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
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}

function makeEnv() {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const migration of [
    "0001_init.sql", "0032_account_balances_by_network.sql", "0033_ledger_jobs_receipts_by_network.sql", "0002_proton.sql", "0003_trial_keys.sql", "0005_security_ops.sql",
    "0006_checkout_payments.sql", "0007_private_strk20_topups.sql", "0008_topup_currencies.sql",
    "0010_escrow_releases.sql", "0011_payment_links.sql", "0012_payment_link_fixed_amount.sql", "0035_payment_intents_by_network.sql", "0013_soulbound_badges.sql", "0016_private_channels.sql", "0017_private_channel_files_payments.sql", "0020_paid_file_unlocks.sql", "0028_channel_token_gate.sql", "0029_privacy_bridge_intents.sql", "0036_objects_by_network.sql", "0052_marketplace_accepted_assets.sql",
  ]) {
    db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  }
  const ts = Math.floor(Date.now() / 1000);
  db.prepare(
    "INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run("acct_creator", CREATOR, 100, 0, 0, ts);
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
  } as unknown as Env;
  const auth: AuthContext = {
    accountId: "acct_creator", apiKeyId: "key_1", walletAddress: CREATOR,
    scopes: ["topup:create"], spendingCapCredits: 10_000,
  };
  return { env, db, auth };
}

function receiptFor(intent: Record<string, any>) {
  const amount = BigInt(intent.amount_atomic);
  return {
    transaction_hash: TX_HASH,
    execution_status: "SUCCEEDED",
    finality_status: "ACCEPTED_ON_L2",
    events: [{
      from_address: F.checkoutContractAddress,
      keys: [PAYMENT_RECEIVED_SELECTOR, intent.intent_hash, PAYER],
      data: [
        F.tokenAddress,
        `0x${(amount & ((1n << 128n) - 1n)).toString(16)}`,
        `0x${(amount >> 128n).toString(16)}`,
        `0x${Number(intent.expires_at).toString(16)}`,
        "0x0",
      ],
    }],
  };
}

describe("payment link modes", () => {
  it("normalizes and enforces creator-chosen mode", () => {
    expect(normalizePaymentLinkMode("both")).toBe("both");
    expect(modeAllowed("both", "public")).toBe(true);
    expect(modeAllowed("both", "private")).toBe(true);
    expect(modeAllowed("public", "private")).toBe(false);
    expect(modeAllowed("private", "public")).toBe(false);
    expect(() => normalizePaymentLinkMode("whatever")).toThrow();
  });

  it("pay page shows only allowed buttons", async () => {
    const { env, auth } = makeEnv();
    const priv = await createPaymentLink(env, auth, { amount_usd: 5, mode: "private" }, ORIGIN);
    const privPage = payPage(priv as any, ORIGIN);
    expect(privPage).toContain("id=\"payPrivate\"");
    expect(privPage).not.toContain("id=\"payPublic\"");
    const both = await createPaymentLink(env, auth, { amount_usd: 5, mode: "both" }, ORIGIN);
    const bothPage = payPage(both as any, ORIGIN);
    expect(bothPage).toContain("id=\"payPublic\"");
    expect(bothPage).toContain("id=\"payPrivate\"");
  });

  it("mainnet private-only link pauses in staged rollout; public and both stay open", async () => {
    const { env, auth } = makeEnv();
    const mainnetAuth = { ...auth, network: "starknet-mainnet" as const };
    await expect(createPaymentLink(env, mainnetAuth, { amount_usd: 5, mode: "private" }, ORIGIN))
      .rejects.toMatchObject({ code: "mainnet_private_topup_paused", status: 503 });
    const pub = await createPaymentLink(env, mainnetAuth, { amount_usd: 5, mode: "public" }, ORIGIN);
    expect(pub.network_id ?? pub.network).toBeTruthy();
    const both = await createPaymentLink(env, mainnetAuth, { amount_usd: 5, mode: "both" }, ORIGIN);
    expect(both.payment_link_id).toBeTruthy();
    // A private attempt on the both link gets the pause message.
    await expect(createPaymentLinkIntent(
      env, String(both.payment_link_id), { payer_address: PAYER, mode: "private" },
    )).rejects.toMatchObject({ code: "mainnet_private_topup_paused", status: 503 });
  });

  it("server rejects a mode the creator did not allow", async () => {
    const { env, auth } = makeEnv();
    const link = await createPaymentLink(env, auth, { amount_usd: 5, mode: "public" }, ORIGIN);
    await expect(
      createPaymentLinkIntent(env, String(link.payment_link_id), { payer_address: PAYER, mode: "private" }),
    ).rejects.toMatchObject({ code: "mode_not_allowed" });
  });
});

describe("payment link lifecycle", () => {
  it("creates link with QR, caps amount, marks paid exactly once and issues no credits", async () => {
    const { env, db, auth } = makeEnv();
    await expect(createPaymentLink(env, auth, { amount_usd: 101 }, ORIGIN))
      .rejects.toMatchObject({ code: "invalid_amount" });
    const link = await createPaymentLink(env, auth, { amount_usd: 5, mode: "both", note: "Test" }, ORIGIN);
    expect(link.url).toBe(`${ORIGIN}/pay/${link.payment_link_id}`);
    expect(link.qr_svg).toContain("<svg");
    expect(link.status).toBe("active");

    const intent = await createPaymentLinkIntent(
      env, String(link.payment_link_id), { payer_address: PAYER, mode: "public" },
    ) as Record<string, any>;
    expect(intent.payer_address).toBe(PAYER);
    // Single active intent slot: a different payer cannot start paying,
    // but the same payer replaces their own unpaid attempt (failed,
    // rejected, or insufficient-balance retry) instead of being blocked.
    const otherPayer = `0x${"ee".repeat(32)}`;
    await expect(createPaymentLinkIntent(
      env, String(link.payment_link_id), { payer_address: otherPayer, mode: "public" },
    )).rejects.toMatchObject({ code: "payment_in_progress" });
    // Same payer without the claim token cannot replace either:
    // the payer address is public information.
    await expect(createPaymentLinkIntent(
      env, String(link.payment_link_id), { payer_address: PAYER, mode: "public" },
    )).rejects.toMatchObject({ code: "payment_in_progress" });
    const replaced = await createPaymentLinkIntent(
      env, String(link.payment_link_id),
      { payer_address: PAYER, mode: "public",
        previous_intent_claim_token: intent.intent_claim_token },
    ) as Record<string, any>;
    expect(replaced.intent_id).not.toBe(intent.intent_id);
    expect(db.prepare("SELECT status FROM payment_intents WHERE id = ?").get(intent.intent_id).status)
      .toBe("cancelled");
    // The cancelled intent can never be credited: no double pay.
    await expect(verifyPaymentLink(
      env, String(link.payment_link_id), { intent_id: intent.intent_id, tx_hash: TX_HASH },
      { fetchReceipt: async () => receiptFor(intent) },
    )).rejects.toMatchObject({ code: "intent_not_creditable" });
    // Slot covers the intent payment window plus verification grace,
    // so a paid-but-unverified payer cannot be double-paid over.
    const slot = db.prepare("SELECT active_intent_expires_at FROM payment_links WHERE id = ?")
      .get(link.payment_link_id);
    const slotSeconds = slot.active_intent_expires_at - Math.floor(Date.now() / 1000);
    expect(slotSeconds).toBeGreaterThan(900);
    expect(slotSeconds).toBeLessThanOrEqual(1800 + 24 * 3600);
    // Continue the lifecycle with the replacement intent.
    Object.assign(intent, replaced);

    const deps = { fetchReceipt: async () => receiptFor(intent) };
    const verified = await verifyPaymentLink(
      env, String(link.payment_link_id), { intent_id: intent.intent_id, tx_hash: TX_HASH }, deps,
    );
    expect(verified.link_status).toBe("paid");
    expect(verified.payout_status).toBe("payout_owed_to_creator");
    expect((verified as any).credits_credited_to_creator).toBeUndefined();
    expect(verified.release_owed_to).toBe(CREATOR);
    const balance = db.prepare("SELECT balance_credits FROM accounts WHERE id = 'acct_creator'").get();
    expect(balance.balance_credits).toBe(100);

    // Duplicate verify: same receipt, still no credits issued.
    await verifyPaymentLink(env, String(link.payment_link_id), { intent_id: intent.intent_id, tx_hash: TX_HASH }, deps);
    expect(db.prepare("SELECT balance_credits FROM accounts WHERE id = 'acct_creator'").get().balance_credits).toBe(100);
    const ledger = db.prepare("SELECT COUNT(*) AS n FROM ledger_entries WHERE reference_id = ?").get(intent.intent_id);
    expect(ledger.n).toBe(0);

    const listed = await listPaymentLinks(env, auth, ORIGIN);
    expect(listed.payment_links[0].status).toBe("paid");
    expect((listed.payment_links[0].release as any).status).toBe("release_owed_to_creator");
    expect((listed.payment_links[0].release as any).owed_to).toBe(CREATOR);
  });


  it("releasing an unpaid attempt frees the link for another payer", async () => {
    const { env, db, auth } = makeEnv();
    const link = await createPaymentLink(env, auth, { amount_usd: "0.01", mode: "both" }, ORIGIN);
    expect(link.amount_display).toBe("0.01 USDC");
    const intent = await createPaymentLinkIntent(
      env, String(link.payment_link_id), { payer_address: PAYER, mode: "private" },
    ) as Record<string, any>;
    expect(intent.amount_atomic).toBe("10000");
    const otherPayer = `0x${"ee".repeat(32)}`;
    // Wrong payer cannot release someone else's attempt.
    await expect(releasePaymentLinkIntent(env, String(link.payment_link_id),
      { intent_id: intent.intent_id, payer_address: otherPayer }))
      .rejects.toMatchObject({ code: "intent_not_found" });
    // Correct payer without the claim token cannot release.
    await expect(releasePaymentLinkIntent(env, String(link.payment_link_id),
      { intent_id: intent.intent_id, payer_address: PAYER }))
      .rejects.toMatchObject({ code: "intent_not_found" });
    const released = await releasePaymentLinkIntent(env, String(link.payment_link_id),
      { intent_id: intent.intent_id, payer_address: PAYER,
        intent_claim_token: intent.intent_claim_token });
    expect(released.released).toBe(true);
    // Idempotent, and the other payer can now start.
    await releasePaymentLinkIntent(env, String(link.payment_link_id),
      { intent_id: intent.intent_id, payer_address: PAYER,
        intent_claim_token: intent.intent_claim_token });
    const next = await createPaymentLinkIntent(
      env, String(link.payment_link_id), { payer_address: otherPayer, mode: "public" },
    ) as Record<string, any>;
    expect(next.intent_id).not.toBe(intent.intent_id);
    expect(db.prepare("SELECT status FROM payment_intents WHERE id = ?").get(intent.intent_id).status)
      .toBe("cancelled");
  });

  it("private mode creates a STRK20 helper intent bound to the link", async () => {
    const { env, auth } = makeEnv();
    const link = await createPaymentLink(env, auth, { amount_usd: 1, mode: "private" }, ORIGIN);
    const intent = await createPaymentLinkIntent(
      env, String(link.payment_link_id), { payer_address: PAYER, mode: "private" },
    ) as Record<string, any>;
    expect(intent.payment_mode).toBe("private_strk20");
    expect(intent.wallet_api_actions).toHaveLength(3);
    // Open-note recipient is the payer, not the creator.
    expect(intent.wallet_api_actions[1].recipient).toBe(`0x${BigInt(PAYER).toString(16)}`);
  });

  it("fixed token amount link shows exact amount and intent charges it", async () => {
    const { env, auth } = makeEnv();
    const link = await createPaymentLink(env, auth, { amount_token: 6, currency: "USDC", mode: "both", note: "Ownerz payment link test" }, ORIGIN) as any;
    expect(link.amount_display).toBe("6 USDC");
    expect(link.amount_atomic).toBe("6000000");
    const page = payPage(link, ORIGIN);
    expect(page).toContain("Pay 6 USDC · Public");
    expect(page).toContain("Pay 6 USDC · Private STRK20");
    const intent = await createPaymentLinkIntent(env, String(link.payment_link_id), { payer_address: PAYER, mode: "public" }) as any;
    expect(intent.amount_atomic).toBe("6000000");
    expect(intent.amount_display).toBe("6 USDC");
  });

  it("expired link reports expired and rejects intents", async () => {
    const { env, db, auth } = makeEnv();
    const link = await createPaymentLink(env, auth, { amount_usd: 1, expires_in_seconds: 3600 }, ORIGIN);
    db.prepare("UPDATE payment_links SET expires_at = ? WHERE id = ?")
      .run(Math.floor(Date.now() / 1000) - 10, link.payment_link_id);
    const pub = await getPublicPaymentLink(env, String(link.payment_link_id), ORIGIN);
    expect(pub.status).toBe("expired");
    await expect(createPaymentLinkIntent(
      env, String(link.payment_link_id), { payer_address: PAYER, mode: "public" },
    )).rejects.toMatchObject({ code: "payment_link_not_active" });
  });
});

describe("track D double-pay protection", () => {
  it("second verified intent for a paid link is refund-required, never payout-owed", async () => {
    const { env, db, auth } = makeEnv();
    const link = await createPaymentLink(env, auth, { amount_usd: 5, mode: "public" }, ORIGIN);
    const first = await createPaymentLinkIntent(env, String(link.payment_link_id),
      { payer_address: PAYER, mode: "public" }) as any;
    // Second payer started after the slot was force-expired in DB
    // (simulating a paid-but-unverified first attempt racing): both
    // intents are real, both payments verify on-chain.
    db.prepare("UPDATE payment_links SET active_intent_expires_at = ? WHERE id = ?")
      .run(Math.floor(Date.now() / 1000) - 10, link.payment_link_id);
    const second = await createPaymentLinkIntent(env, String(link.payment_link_id),
      { payer_address: PAYER, mode: "public" }) as any;
    const deps = { fetchReceipt: async () => receiptFor(first) };
    const verified = await verifyPaymentLink(env, String(link.payment_link_id),
      { intent_id: first.intent_id, tx_hash: TX_HASH }, deps) as any;
    expect(verified.payout_status).toBe("payout_owed_to_creator");
    const tx2 = `0x${"cd".repeat(32)}`;
    const result = await verifyPaymentLink(env, String(link.payment_link_id),
      { intent_id: second.intent_id, tx_hash: tx2 },
      { fetchReceipt: async () => ({ ...receiptFor(second), transaction_hash: tx2 }) }) as any;
    expect(result.refund_required).toBe(true);
    expect(result.payout_owed_to).toBeNull();
    expect(result.payout_status).toBe("refund_required_to_payer");
    expect(db.prepare("SELECT status FROM payment_intents WHERE id = ?").get(second.intent_id).status)
      .toBe("refund_required");
    expect(db.prepare("SELECT paid_intent_id FROM payment_links WHERE id = ?")
      .get(link.payment_link_id).paid_intent_id).toBe(first.intent_id);
  });
  it("per-link unpaid intent throttle trips", async () => {
    const { env, auth } = makeEnv();
    const link = await createPaymentLink(env, auth, { amount_usd: 1, mode: "public" }, ORIGIN);
    let last: any = null;
    for (let i = 0; i < 30; i++) {
      last = await createPaymentLinkIntent(env, String(link.payment_link_id),
        { payer_address: PAYER, mode: "public",
          previous_intent_claim_token: last?.intent_claim_token }) as any;
    }
    await expect(createPaymentLinkIntent(env, String(link.payment_link_id),
      { payer_address: PAYER, mode: "public",
        previous_intent_claim_token: last.intent_claim_token }))
      .rejects.toMatchObject({ code: "rate_limited" });
  });
});
