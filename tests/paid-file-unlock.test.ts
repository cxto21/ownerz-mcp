import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createPaidFileUnlock, createPaidFileUnlockIntent, downloadPaidFileUnlock,
  getPublicPaidFileUnlock, listPaidFileUnlocks, paidFileUnlockCredits,
  quotePaidFileUnlock, unlockPage, verifyPaidFileUnlock,
} from "../src/paid-file-unlock";
import { PAYMENT_RECEIVED_SELECTOR, PAYMENT_TEST_FIXTURES } from "../src/payments";
import { webCatalog } from "../src/app-catalog";
import { appPage } from "../src/app-page";
import type { AuthContext, Env } from "../src/types";
// App/channel clients ship as KV assets (/assets/app.js, /assets/channel.js);
// surface assertions cover page HTML plus the client that runs on it.
const APP_CLIENT_JS = readFileSync(new URL("../src/app-client.js", import.meta.url), "utf8");
const CHANNEL_CLIENT_JS = readFileSync(new URL("../src/channel-client.js", import.meta.url), "utf8");

// Simulated paid E2E: fake addresses, in-memory SQLite as D1, injected
// receipt fetcher. No RPC, no funds, no mainnet.
const F = PAYMENT_TEST_FIXTURES;
const SELLER = `0x${"cc".repeat(32)}`;
const BUYER = `0x${"dd".repeat(32)}`;
const TX_HASH = `0x${"ab".repeat(32)}`;
const ORIGIN = "https://ownerz.example";
const sqliteSpecifier = "node:sqlite";
const fsSpecifier = "node:fs";
const pathSpecifier = "node:path";
const { DatabaseSync } = (await import(sqliteSpecifier)) as any;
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

function makeEnv(balance = 200) {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const migration of [
    "0001_init.sql", "0032_account_balances_by_network.sql", "0033_ledger_jobs_receipts_by_network.sql", "0005_security_ops.sql", "0006_checkout_payments.sql",
    "0007_private_strk20_topups.sql", "0008_topup_currencies.sql",
    "0010_escrow_releases.sql", "0011_payment_links.sql",
    "0012_payment_link_fixed_amount.sql", "0020_paid_file_unlocks.sql",
    "0026_unlock_password.sql", "0035_payment_intents_by_network.sql", "0013_soulbound_badges.sql", "0016_private_channels.sql", "0017_private_channel_files_payments.sql", "0028_channel_token_gate.sql", "0029_privacy_bridge_intents.sql", "0036_objects_by_network.sql", "0044_marketplace_blind_relay.sql", "0051_marketplace_listing_age_extension.sql", "0052_marketplace_accepted_assets.sql",
  ]) db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  const ts = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, ?, 0, 0, ?)")
    .run("acct_seller", SELLER, balance, ts);
  db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at)
              VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`)
    .run("key_1", "acct_seller", "hash", "ownerz_abcd", JSON.stringify(["tools:run"]), 10000, ts + 30 * 86400, ts);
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
    accountId: "acct_seller", apiKeyId: "key_1", walletAddress: SELLER,
    scopes: ["tools:run", "topup:create"], spendingCapCredits: 10_000,
  };
  return { env, db, auth };
}

// Seller client encryption exactly as /app does it.
async function sellerEncrypt(plain: Uint8Array, name: string) {
  const rawKey = crypto.getRandomValues(new Uint8Array(32));
  const key = await crypto.subtle.importKey("raw", rawKey as BufferSource, { name: "AES-GCM" }, false, ["encrypt"]);
  const b64 = (bytes: ArrayBuffer | Uint8Array) => Buffer.from(bytes as ArrayBuffer).toString("base64");
  const seal = async (bytes: Uint8Array) => {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, bytes as BufferSource);
    return { ciphertext: b64(data), iv: b64(iv) };
  };
  const chunks = [];
  for (let offset = 0; offset < plain.length; offset += 256 * 1024) {
    chunks.push(await seal(plain.slice(offset, offset + 256 * 1024)));
  }
  const meta = await seal(new TextEncoder().encode(JSON.stringify(
    { name, type: "application/pdf", size: plain.length })));
  return { rawKey, file_key_base64: b64(rawKey), chunks, meta };
}

function receiptFor(intent: Record<string, any>) {
  const amount = BigInt(intent.amount_atomic);
  return {
    transaction_hash: TX_HASH, execution_status: "SUCCEEDED", finality_status: "ACCEPTED_ON_L2",
    events: [{
      from_address: F.checkoutContractAddress,
      keys: [PAYMENT_RECEIVED_SELECTOR, intent.intent_hash, BUYER],
      data: [F.tokenAddress,
        `0x${(amount & ((1n << 128n) - 1n)).toString(16)}`,
        `0x${(amount >> 128n).toString(16)}`,
        `0x${Number(intent.expires_at).toString(16)}`, "0x0"],
    }],
  };
}

describe("paid file unlock", () => {
  it("prices storage by size x days and quotes before charging", async () => {
    expect(paidFileUnlockCredits(1024, 86400)).toBe(3);
    expect(paidFileUnlockCredits(5 * 1024 * 1024, 604800)).toBe(37);
    expect(() => paidFileUnlockCredits(6 * 1024 * 1024, 86400)).toThrowError(/File size/);
    const quote = await quotePaidFileUnlock({ plaintext_size: 300 * 1024, expires_in_seconds: 604800 }) as any;
    expect(quote.storage_credits).toBe(9);
    expect(quote.crypto).toContain("not end-to-end");
  });

  it("simulated paid E2E: key released to buyer only after verified payment, payout to seller, no credits for the sale", async () => {
    const { env, db, auth } = makeEnv();
    const plain = new Uint8Array(300 * 1024);
    for (let i = 0; i < plain.length; i++) plain[i] = i % 251;
    const sealed = await sellerEncrypt(plain, "vault-secret.pdf");
    const created = await createPaidFileUnlock(env, auth, {
      title: "Research pack", description: "PDF, 300 KB",
      amount_usd: 5, currency: "USDC", mode: "both", expires_in_seconds: 604800,
      plaintext_size: plain.length,
      metadata_ciphertext: sealed.meta.ciphertext, metadata_iv: sealed.meta.iv,
      file_key_base64: sealed.file_key_base64, chunks: sealed.chunks,
      idempotency_key: "unlock-1",
    }, ORIGIN) as any;
    expect(created.status).toBe("active");
    expect(created.url).toContain("/unlock/unlock_");
    expect(created.credits_charged).toBe(9); // storage listing fee only
    expect(created.balance_credits).toBe(191);
    expect(created.crypto).toContain("key escrow");

    // Server rows: ciphertext + wrapped key only, no plaintext/filename/raw key.
    const rows = JSON.stringify(db.prepare("SELECT * FROM paid_file_unlocks").all())
      + JSON.stringify(db.prepare("SELECT * FROM paid_file_unlock_chunks").all());
    expect(rows).not.toContain("vault-secret");
    expect(rows).not.toContain(sealed.file_key_base64);

    // Replay: no second charge, no second link.
    const replay = await createPaidFileUnlock(env, auth, {
      title: "Research pack", description: "PDF, 300 KB",
      amount_usd: 5, currency: "USDC", mode: "both", expires_in_seconds: 604800,
      plaintext_size: plain.length,
      metadata_ciphertext: sealed.meta.ciphertext, metadata_iv: sealed.meta.iv,
      file_key_base64: sealed.file_key_base64, chunks: sealed.chunks,
      idempotency_key: "unlock-1",
    }, ORIGIN) as any;
    expect(replay.already_created).toBe(true);
    expect(replay.credits_charged).toBe(0);

    const unlockId = created.unlock_id;
    const publicView = await getPublicPaidFileUnlock(env, unlockId, ORIGIN) as any;
    expect(publicView.title).toBe("Research pack");
    expect(JSON.stringify(publicView)).not.toContain(sealed.file_key_base64);
    expect(unlockPage(publicView)).toContain("Pay 5.00 USDC");

    // Before payment: no key for anyone but the seller.
    await expect(downloadPaidFileUnlock(env, unlockId, { claim_token: "nope" }))
      .rejects.toMatchObject({ code: "payment_required" });

    // Buyer intent issues the claim token; wrong mode is enforced.
    const intent = await createPaidFileUnlockIntent(env, unlockId,
      { payer_address: BUYER, mode: "public" }) as any;
    expect(intent.claim_token).toBeTruthy();
    expect(JSON.stringify(db.prepare("SELECT claim_token_hash FROM paid_file_unlocks").all()))
      .not.toContain(intent.claim_token);
    await expect(downloadPaidFileUnlock(env, unlockId, { claim_token: intent.claim_token }))
      .rejects.toMatchObject({ code: "payment_required" });

    // Simulated verified payment releases key + ciphertext to the buyer.
    const deps = { fetchReceipt: async () => receiptFor(intent) };
    const verified = await verifyPaidFileUnlock(env, unlockId, {
      intent_id: intent.intent_id, tx_hash: TX_HASH, claim_token: intent.claim_token,
    }, deps as any) as any;
    expect(verified.status).toBe("paid");
    expect(verified.payout_owed_to.toLowerCase()).toBe(SELLER.toLowerCase());
    expect(verified.download.file_key_base64).toBe(sealed.file_key_base64);
    expect(verified.download.chunks).toHaveLength(2);

    // Buyer decrypts byte-for-byte, filename included.
    const key = await crypto.subtle.importKey("raw",
      Buffer.from(verified.download.file_key_base64, "base64") as BufferSource,
      { name: "AES-GCM" }, false, ["decrypt"]);
    const metaBytes = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: Buffer.from(verified.download.metadata_iv, "base64") },
      key, Buffer.from(verified.download.metadata_ciphertext, "base64"));
    expect(JSON.parse(new TextDecoder().decode(metaBytes)).name).toBe("vault-secret.pdf");
    const parts: Uint8Array[] = [];
    for (const chunk of verified.download.chunks) {
      parts.push(new Uint8Array(await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: Buffer.from(chunk.iv, "base64") },
        key, Buffer.from(chunk.ciphertext, "base64"))));
    }
    const joined = Buffer.concat(parts.map((p) => Buffer.from(p)));
    expect(joined.equals(Buffer.from(plain))).toBe(true);

    // Wrong claim token cannot re-download; seller list shows paid-by.
    await expect(downloadPaidFileUnlock(env, unlockId, { claim_token: "wrong" }))
      .rejects.toMatchObject({ code: "claim_token_required" });
    const again = await downloadPaidFileUnlock(env, unlockId, { claim_token: intent.claim_token }) as any;
    expect(again.released_to).toBe("buyer");
    const mine = await listPaidFileUnlocks(env, auth, ORIGIN) as any;
    expect(mine.count).toBe(1);
    expect(mine.paid_file_unlocks[0].status).toBe("paid");
    expect(mine.paid_file_unlocks[0].paid_by).toContain(BUYER.slice(-4));
    // Sale issued no credits: balance only moved by the listing fee.
    expect(db.prepare("SELECT balance_credits FROM accounts WHERE id = 'acct_seller'").get())
      .toMatchObject({ balance_credits: 191 });
  });

  it("private-only mode is enforced and insufficient listing balance charges nothing", async () => {
    const { env, db, auth } = makeEnv(2);
    const plain = new TextEncoder().encode("small secret");
    const sealed = await sellerEncrypt(plain, "note.txt");
    await expect(createPaidFileUnlock(env, auth, {
      title: "Note", amount_usd: 1, mode: "private", expires_in_seconds: 86400,
      plaintext_size: plain.length,
      metadata_ciphertext: sealed.meta.ciphertext, metadata_iv: sealed.meta.iv,
      file_key_base64: sealed.file_key_base64, chunks: sealed.chunks,
    }, ORIGIN)).rejects.toMatchObject({ code: "insufficient_balance" });
    expect(db.prepare("SELECT COUNT(*) AS n FROM paid_file_unlocks").get()).toMatchObject({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM payment_links").get()).toMatchObject({ n: 0 });

    const rich = makeEnv();
    const created = await createPaidFileUnlock(rich.env, rich.auth, {
      title: "Note", amount_usd: 1, mode: "private", expires_in_seconds: 86400,
      plaintext_size: plain.length,
      metadata_ciphertext: sealed.meta.ciphertext, metadata_iv: sealed.meta.iv,
      file_key_base64: sealed.file_key_base64, chunks: sealed.chunks,
    }, ORIGIN) as any;
    await expect(createPaidFileUnlockIntent(rich.env, created.unlock_id,
      { payer_address: BUYER, mode: "public" })).rejects.toMatchObject({ code: "mode_not_allowed" });
  });

  it("optional password gate: only password holders can pay or download", async () => {
    const { env, db, auth } = makeEnv();
    const plain = new TextEncoder().encode("password gated file contents");
    const sealed = await sellerEncrypt(plain, "gated.txt");
    // Seller client derivation exactly as /app does it.
    const derive = async (password: string, salt: Uint8Array, iterations: number) => {
      const material = await crypto.subtle.importKey(
        "raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
      return new Uint8Array(await crypto.subtle.deriveBits(
        { name: "PBKDF2", hash: "SHA-512", salt: salt as BufferSource, iterations }, material, 256));
    };
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iterations = 100_000;
    const derived = await derive("correct horse battery", salt, iterations);
    const verifier = Buffer.from(await crypto.subtle.digest("SHA-512", derived as BufferSource)).toString("hex");
    const created = await createPaidFileUnlock(env, auth, {
      title: "Gated pack", amount_usd: "0.01", currency: "USDC", mode: "both",
      expires_in_seconds: 86400, plaintext_size: plain.length,
      metadata_ciphertext: sealed.meta.ciphertext, metadata_iv: sealed.meta.iv,
      file_key_base64: sealed.file_key_base64, chunks: sealed.chunks,
      password_salt: Buffer.from(salt).toString("base64"),
      password_verifier: verifier, password_iterations: iterations,
      idempotency_key: "unlock-pw",
    }, ORIGIN) as any;
    expect(created.password_protected).toBe(true);
    expect(created.amount_display).toBe("0.01 USDC");
    const rows = JSON.stringify(db.prepare("SELECT * FROM paid_file_unlocks").all());
    expect(rows).not.toContain("correct horse");
    expect(rows).not.toContain(Buffer.from(derived).toString("base64"));
    const page = unlockPage(await getPublicPaidFileUnlock(env, created.unlock_id, ORIGIN) as any);
    expect(page).toContain('id="unlockPassword"');
    expect(page).toContain("Save your claim token");
    expect(page).toContain('id="copyClaim"');

    // No password and wrong password cannot even start payment.
    await expect(createPaidFileUnlockIntent(env, created.unlock_id,
      { payer_address: BUYER, mode: "public" }))
      .rejects.toMatchObject({ code: "password_required" });
    const wrong = await derive("wrong password here", salt, iterations);
    await expect(createPaidFileUnlockIntent(env, created.unlock_id,
      { payer_address: BUYER, mode: "public", password_proof: Buffer.from(wrong).toString("base64") }))
      .rejects.toMatchObject({ code: "password_incorrect" });

    const proof = Buffer.from(derived).toString("base64");
    const intent = await createPaidFileUnlockIntent(env, created.unlock_id,
      { payer_address: BUYER, mode: "public", password_proof: proof }) as any;
    expect(intent.amount_atomic).toBe("10000");
    const deps = { fetchReceipt: async () => receiptFor(intent) };
    const verified = await verifyPaidFileUnlock(env, created.unlock_id, {
      intent_id: intent.intent_id, tx_hash: TX_HASH,
      claim_token: intent.claim_token, password_proof: proof,
    }, deps as any) as any;
    expect(verified.download).toBeTruthy();
    // Re-download needs claim token AND password.
    await expect(downloadPaidFileUnlock(env, created.unlock_id,
      { claim_token: intent.claim_token }))
      .rejects.toMatchObject({ code: "password_required" });
    const again = await downloadPaidFileUnlock(env, created.unlock_id,
      { claim_token: intent.claim_token, password_proof: proof }) as any;
    expect(again.released_to).toBe("buyer");
    const paidPage = unlockPage(await getPublicPaidFileUnlock(env, created.unlock_id, ORIGIN) as any);
    expect(paidPage).toContain('id="redownload"');
    expect(paidPage).toContain('id="claimTokenInput"');
  });

  it("catalog card and /app panel encrypt in-tab", () => {
    const card = webCatalog().find((tool) => tool.id === "paid_file_unlock") as any;
    expect(card).toBeTruthy();
    expect(card.runMode).toBe("panel");
    expect(card.description).toContain("key escrow");
    const page = appPage(ORIGIN) + APP_CLIENT_JS;
    expect(page).toContain("paid_file_unlock");
    expect(page).toContain("/api/paid-file-unlocks");
    expect(page).toContain("List my file unlocks");
  });
});

describe("paid unlock CFO P0 (listed premium, commission honesty, cleanup guard)", () => {
  it("listed visibility pays +2 credits/day; commission copy is honest", async () => {
    expect(paidFileUnlockCredits(1024, 604800)).toBe(9);
    expect(paidFileUnlockCredits(1024, 604800, "listed")).toBe(9 + 14);
    expect(paidFileUnlockCredits(1024, 604800, "unlisted")).toBe(9);
    const quote = await quotePaidFileUnlock({
      plaintext_size: 1024, expires_in_seconds: 604800, visibility: "listed",
    }) as any;
    expect(quote.storage_credits).toBe(23);
    expect(quote.commission_percent).toBe(0);
    expect(quote.pricing).toContain("No Ownerz commission on this checkout");
    expect(quote.pricing).toContain("Sepolia CheckoutV3");
    expect(quote.pricing).toContain("7-day post-payment download window");
  });

  it("cleanup never deletes ciphertext with a paid order/download window", async () => {
    const { cleanupPaidFileUnlocks } = await import("../src/paid-file-unlock");
    const { env, db, auth } = makeEnv();
    const plain = new Uint8Array(1024);
    const sealed = await sellerEncrypt(plain, "pack.pdf");
    const created = await createPaidFileUnlock(env, auth, {
      title: "Pack", amount_usd: 5, currency: "USDC", mode: "public",
      expires_in_seconds: 86400, plaintext_size: plain.length,
      metadata_ciphertext: sealed.meta.ciphertext, metadata_iv: sealed.meta.iv,
      file_key_base64: sealed.file_key_base64, chunks: sealed.chunks,
      visibility: "listed",
    }, ORIGIN) as any;
    expect(created.commission_percent).toBe(0);
    expect(created.credits_charged).toBe(3 + 2); // 1 day listed premium
    const ts = Math.floor(Date.now() / 1000);
    // Orders table (0045) + a paid order whose window outlives the listing.
    const { readFileSync } = (await import(fsSpecifier)) as any;
    const { join } = (await import(pathSpecifier)) as any;
    db.exec(readFileSync(join(process.cwd(), "migrations", "0045_marketplace_orders.sql"), "utf8"));
    db.prepare("UPDATE paid_file_unlocks SET expires_at = ? WHERE id = ?").run(ts - 10, created.unlock_id);
    db.prepare(`INSERT INTO marketplace_orders (id, unlock_id, seller_account_id, payment_link_id, status, currency, reference_cents, download_until, created_at, expires_at)
      VALUES ('order_1', ?, 'acct_seller', (SELECT payment_link_id FROM paid_file_unlocks WHERE id = ?), 'released', 'USDC', 500, ?, ?, ?)`)
      .run(created.unlock_id, created.unlock_id, ts + 7 * 86400, ts, ts + 3600);
    expect(await cleanupPaidFileUnlocks(env)).toBe(0);
    expect(db.prepare("SELECT COUNT(*) AS n FROM paid_file_unlock_chunks WHERE unlock_id = ?")
      .get(created.unlock_id)).toMatchObject({ n: 1 });
    // Window closed and order released: cleanup proceeds.
    db.prepare("UPDATE marketplace_orders SET download_until = ?").run(ts - 10);
    expect(await cleanupPaidFileUnlocks(env)).toBe(1);
    expect(db.prepare("SELECT COUNT(*) AS n FROM paid_file_unlock_chunks WHERE unlock_id = ?")
      .get(created.unlock_id)).toMatchObject({ n: 0 });
  });
});
