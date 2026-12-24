import { describe, expect, it } from "vitest";
import {
  createPaidFileUnlock, createPaidFileUnlockIntent, downloadPaidFileUnlock,
  getPublicPaidFileUnlock, releasePaidFileUnlockIntent, unlockPage,
} from "../src/paid-file-unlock";
import {
  claimCreatorCredits, computeSplit, creatorEarnings, insertSplitStatement,
  MAX_SPLIT_GROSS_CREDITS, planToolRevenueSplit,
} from "../src/tool-revenue";
import { PAYMENT_TEST_FIXTURES } from "../src/payments";
import type { AuthContext, Env } from "../src/types";

// Negative vectors for the PQC best-practices slice: bounded inputs
// before charge, strict canonical base64, claim-slot CAS/binding, and
// atomic tool-revenue guards. In-memory SQLite as D1, no RPC, no funds.
const F = PAYMENT_TEST_FIXTURES;
const SELLER = `0x${"cc".repeat(32)}`;
const BUYER = `0x${"dd".repeat(32)}`;
const BUYER2 = `0x${"ee".repeat(32)}`;
const ORIGIN = "https://ownerz.example";
const { DatabaseSync } = (await import("node:sqlite" as string)) as any;
const { readFileSync } = (await import("node:fs" as string)) as any;
const { join } = (await import("node:path" as string)) as any;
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
    "0024_tool_contributions.sql", "0026_unlock_password.sql", "0035_payment_intents_by_network.sql", "0013_soulbound_badges.sql", "0016_private_channels.sql", "0017_private_channel_files_payments.sql", "0028_channel_token_gate.sql", "0029_privacy_bridge_intents.sql", "0036_objects_by_network.sql", "0044_marketplace_blind_relay.sql", "0051_marketplace_listing_age_extension.sql", "0052_marketplace_accepted_assets.sql",
  ]) db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  const ts = Math.floor(Date.now() / 1000);
  for (const [accountId, wallet, credits] of [
    ["acct_seller", SELLER, balance],
    ["acct_creator", `0x${"b".repeat(64)}`, 0],
    ["acct_payer", `0x${"a".repeat(64)}`, 500],
  ] as const) {
    db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, ?, 0, 0, ?)")
      .run(accountId, wallet, credits, ts);
  }
  db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at)
              VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`)
    .run("key_1", "acct_seller", "hash", "ownerz_abcd",
      JSON.stringify(["tools:run", "topup:create"]), 10000, ts + 30 * 86400, ts);
  db.prepare(`INSERT INTO tool_contributors
    (tool_id, creator_account_id, creator_wallet_address, revenue_share_bps, payout_mode, status, approved_at, created_at, updated_at)
    VALUES ('text_to_pdf', 'acct_creator', ?, 8000, 'credits', 'approved', ?, ?, ?)`)
    .run(`0x${"b".repeat(64)}`, ts, ts, ts);
  db.prepare("INSERT INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at) VALUES ('led_topup', 'acct_payer', 'topup', 500, 'intent_test', ?)").run(ts);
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
    TOOL_CONTRIBUTIONS_ENABLED: "true",
  } as unknown as Env;
  const auth: AuthContext = {
    accountId: "acct_seller", apiKeyId: "key_1", walletAddress: SELLER,
    scopes: ["tools:run", "topup:create"], spendingCapCredits: 10_000,
  };
  const creator: AuthContext = {
    accountId: "acct_creator", apiKeyId: "key_creator",
    walletAddress: `0x${"b".repeat(64)}`, scopes: ["tools:run"], spendingCapCredits: 10_000,
  };
  return { env, db, auth, creator };
}

async function sellerEncrypt(plain: Uint8Array, rawKey = crypto.getRandomValues(new Uint8Array(32))) {
  const key = await crypto.subtle.importKey("raw", rawKey as BufferSource, { name: "AES-GCM" }, false, ["encrypt"]);
  const b64 = (bytes: ArrayBuffer | Uint8Array) => Buffer.from(bytes as ArrayBuffer).toString("base64");
  const seal = async (bytes: Uint8Array) => {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, bytes as BufferSource);
    return { ciphertext: b64(data), iv: b64(iv) };
  };
  const chunks = [await seal(plain)];
  const meta = await seal(new TextEncoder().encode(JSON.stringify(
    { name: "note.txt", type: "text/plain", size: plain.length })));
  return { rawKey, file_key_base64: b64(rawKey), chunks, meta };
}

const plain = new TextEncoder().encode("bounded secret contents");
async function validInput(overrides: Record<string, unknown> = {}) {
  const sealed = await sellerEncrypt(plain);
  return {
    sealed,
    input: {
      title: "Note", amount_usd: 5, currency: "USDC", mode: "both",
      expires_in_seconds: 86400, plaintext_size: plain.length,
      metadata_ciphertext: sealed.meta.ciphertext, metadata_iv: sealed.meta.iv,
      file_key_base64: sealed.file_key_base64, chunks: sealed.chunks,
      ...overrides,
    } as Record<string, unknown>,
  };
}

describe("paid file unlock bounds (negative vectors)", () => {
  it("rejects malformed encodings, amounts, and scope before any charge", async () => {
    const { env, db, auth } = makeEnv();
    const { sealed, input } = await validInput();
    const balance = () => db.prepare(
      "SELECT balance_credits FROM accounts WHERE id = 'acct_seller'").get().balance_credits;
    const attempts: Array<[string, Record<string, unknown>, AuthContext?]> = [
      ["salt script injection", { ...input, password_salt: 'x";alert(1);//', password_verifier: "a".repeat(128), password_iterations: 310000 }],
      ["salt whitespace", { ...input, password_salt: "AAAAAAAAAAAAAAAAAAAA AA==", password_verifier: "a".repeat(128), password_iterations: 310000 }],
      // 16 zero bytes canonically end "AA=="; "AB==" has non-zero trailing bits.
      ["salt non-canonical trailing bits", { ...input, password_salt: "AAAAAAAAAAAAAAAAAAAAAB==", password_verifier: "a".repeat(128), password_iterations: 310000 }],
      ["salt oversized", { ...input, password_salt: "A".repeat(100_000), password_verifier: "a".repeat(128), password_iterations: 310000 }],
      ["verifier not hex", { ...input, password_salt: Buffer.alloc(16).toString("base64"), password_verifier: "z".repeat(128), password_iterations: 310000 }],
      ["iterations below floor", { ...input, password_salt: Buffer.alloc(16).toString("base64"), password_verifier: "a".repeat(128), password_iterations: 99_999 }],
      ["metadata IV 16 bytes", { ...input, metadata_iv: Buffer.alloc(16).toString("base64") }],
      ["chunk IV 11 bytes", { ...input, chunks: [{ ciphertext: sealed.chunks[0].ciphertext, iv: Buffer.alloc(11).toString("base64") }] }],
      ["chunk mixed base64 alphabets", { ...input, chunks: [{ ciphertext: `${sealed.chunks[0].ciphertext.slice(0, -4)}+-+/`, iv: sealed.chunks[0].iv }] }],
      ["chunk sum mismatch", { ...input, chunks: [{ ciphertext: Buffer.alloc(plain.length + 15).toString("base64"), iv: sealed.chunks[0].iv }] }],
      ["file key 31 bytes", { ...input, file_key_base64: Buffer.alloc(31).toString("base64") }],
      ["amount below minimum", { ...input, amount_usd: "0.001" }],
      ["amount above cap", { ...input, amount_usd: 101 }],
      ["amount negative", { ...input, amount_usd: -5 }],
      ["amount both forms", { ...input, amount_token: "5" }],
      ["currency invalid", { ...input, currency: "BTC" }],
      ["fractional size", { ...input, plaintext_size: plain.length + 0.5 }],
      ["title not a string", { ...input, title: { x: 1 } }],
      ["idempotency key too long", { ...input, idempotency_key: "k".repeat(129) }],
      ["tools:run-only scope", input, { ...auth, scopes: ["tools:run"] }],
    ];
    for (const [label, attempt, attemptAuth] of attempts) {
      await expect(createPaidFileUnlock(env, attemptAuth ?? auth, attempt, ORIGIN), label)
        .rejects.toBeTruthy();
      expect(balance(), label).toBe(200);
    }
    expect(db.prepare("SELECT COUNT(*) AS n FROM paid_file_unlocks").get().n).toBe(0);
    expect(db.prepare("SELECT COUNT(*) AS n FROM payment_links").get().n).toBe(0);
    expect(db.prepare("SELECT COUNT(*) AS n FROM ledger_entries WHERE kind LIKE 'paid_file_unlock%'").get().n).toBe(0);
  });

  it("canonicalizes URL-safe encodings and never reflects raw salt into the page", async () => {
    const { env, db, auth } = makeEnv();
    const rawKey = new Uint8Array(32).fill(9);
    rawKey.set([251, 255, 254], 0); // standard base64 starts "+//+"
    const sealed = await sellerEncrypt(plain, rawKey);
    const urlSafe = (text: string) => text.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
    const salt = new Uint8Array(16).fill(3);
    salt.set([251, 255, 254], 0);
    const created = await createPaidFileUnlock(env, auth, {
      title: "Note", amount_usd: 5, mode: "both", expires_in_seconds: 86400,
      plaintext_size: plain.length,
      metadata_ciphertext: sealed.meta.ciphertext, metadata_iv: sealed.meta.iv,
      file_key_base64: urlSafe(sealed.file_key_base64), chunks: sealed.chunks,
      password_salt: urlSafe(Buffer.from(salt).toString("base64")),
      password_verifier: "a".repeat(128), password_iterations: 310000,
    }, ORIGIN) as any;
    expect(created.password_salt).toBe(Buffer.from(salt).toString("base64"));
    const page = unlockPage(await getPublicPaidFileUnlock(env, created.unlock_id, ORIGIN) as any);
    expect(page).toContain(JSON.stringify(Buffer.from(salt).toString("base64")));
    const sellerDownload = await downloadPaidFileUnlock(env, created.unlock_id, {}, auth) as any;
    expect(sellerDownload.file_key_base64).toBe(sealed.file_key_base64);
    expect(db.prepare("SELECT password_salt FROM paid_file_unlocks").get().password_salt)
      .toBe(Buffer.from(salt).toString("base64"));

    // Defense in depth: a hostile stored view cannot break the script.
    const hostile = unlockPage({
      unlock_id: 'x";alert(1);//', url: `${ORIGIN}/unlock/x`, title: "T", description: null,
      plaintext_size: 10, chunk_count: 1, amount_display: "5.00 USDC", currency: "USDC",
      allowed_modes: "both", status: "active", recipient: "0xabc", expires_at: 9999999999,
      created_at: 1, paid_at: null, downloads: 0, password_protected: true,
      password_salt: 'x";alert(1);//', password_iterations: 999_999_999,
      network: "Starknet Sepolia testnet", mainnet_enabled: false, crypto: "c", escrow_note: "e",
    } as any);
    expect(hostile).not.toContain("alert(1)");
    expect(hostile).toContain("Number(0)");
  });

  it("idempotency hash covers IVs and the full password gate; legacy rows still replay", async () => {
    const { env, db, auth } = makeEnv();
    const { sealed, input } = await validInput({
      idempotency_key: "bounds-1",
      password_salt: Buffer.alloc(16, 4).toString("base64"),
      password_verifier: "b".repeat(128), password_iterations: 310000,
    });
    const created = await createPaidFileUnlock(env, auth, input, ORIGIN) as any;
    // Normalized amount replays instead of conflicting.
    const replay = await createPaidFileUnlock(env, auth,
      { ...input, amount_usd: "5.00" }, ORIGIN) as any;
    expect(replay.already_created).toBe(true);
    expect(replay.unlock_id).toBe(created.unlock_id);
    const otherIv = Buffer.alloc(12, 8).toString("base64");
    await expect(createPaidFileUnlock(env, auth,
      { ...input, metadata_iv: otherIv }, ORIGIN))
      .rejects.toMatchObject({ code: "idempotency_conflict" });
    await expect(createPaidFileUnlock(env, auth,
      { ...input, chunks: [{ ciphertext: sealed.chunks[0].ciphertext, iv: otherIv }] }, ORIGIN))
      .rejects.toMatchObject({ code: "idempotency_conflict" });
    await expect(createPaidFileUnlock(env, auth,
      { ...input, password_iterations: 320000 }, ORIGIN))
      .rejects.toMatchObject({ code: "idempotency_conflict" });
    await expect(createPaidFileUnlock(env, auth,
      { ...input, password_salt: Buffer.alloc(16, 5).toString("base64") }, ORIGIN))
      .rejects.toMatchObject({ code: "idempotency_conflict" });

    // Pre-v2 stored hash: same input still resolves as a replay.
    const sha256 = async (value: string | Uint8Array) => Buffer.from(
      await crypto.subtle.digest("SHA-256",
        (typeof value === "string" ? new TextEncoder().encode(value) : value) as BufferSource)).toString("hex");
    const legacyHash = await sha256(JSON.stringify({
      title: "Note", description: null, size: plain.length, ttl: 86400, mode: "both",
      amount_usd: 5, amount_token: null, currency: "USDC",
      metadataCiphertext: sealed.meta.ciphertext,
      passwordVerifier: "b".repeat(128),
      fileKeyHash: await sha256(sealed.rawKey),
      chunks: [await sha256(sealed.chunks[0].ciphertext)],
    }));
    db.prepare("UPDATE paid_file_unlocks SET input_hash = ? WHERE id = ?")
      .run(legacyHash, created.unlock_id);
    const legacyReplay = await createPaidFileUnlock(env, auth, input, ORIGIN) as any;
    expect(legacyReplay.already_created).toBe(true);
  });

  it("claim is bound to the paid intent and release clears only its own slot", async () => {
    const { env, db, auth } = makeEnv();
    const { input } = await validInput();
    const created = await createPaidFileUnlock(env, auth, input, ORIGIN) as any;
    const intentA = await createPaidFileUnlockIntent(env, created.unlock_id,
      { payer_address: BUYER, mode: "public" }) as any;
    // Slot expires; a second buyer takes the claim slot.
    db.prepare("UPDATE payment_links SET active_intent_expires_at = ?")
      .run(Math.floor(Date.now() / 1000) - 10);
    const intentB = await createPaidFileUnlockIntent(env, created.unlock_id,
      { payer_address: BUYER2, mode: "public" }) as any;
    expect(intentB.claim_token).not.toBe(intentA.claim_token);
    // First payer's payment verifies: the second buyer's claim must
    // not release a file they did not pay for.
    db.prepare("UPDATE payment_links SET status = 'paid', paid_intent_id = ?, paid_at = ?")
      .run(intentA.intent_id, Math.floor(Date.now() / 1000));
    await expect(downloadPaidFileUnlock(env, created.unlock_id,
      { claim_token: intentB.claim_token }))
      .rejects.toMatchObject({ code: "claim_token_required" });
    await expect(downloadPaidFileUnlock(env, created.unlock_id,
      { claim_token: "x".repeat(100_000) }))
      .rejects.toMatchObject({ code: "claim_token_required" });

    // Release clears its own claim slot...
    const second = await createPaidFileUnlock(env, auth,
      (await validInput()).input, ORIGIN) as any;
    const intent = await createPaidFileUnlockIntent(env, second.unlock_id,
      { payer_address: BUYER, mode: "public" }) as any;
    const released = await releasePaidFileUnlockIntent(env, second.unlock_id,
      { intent_id: intent.intent_id, payer_address: BUYER,
        claim_token: intent.claim_token }) as any;
    expect(released.claim_cleared).toBe(true);
    expect(db.prepare("SELECT claim_token_hash, claim_intent_id FROM paid_file_unlocks WHERE id = ?")
      .get(second.unlock_id)).toMatchObject({ claim_token_hash: null, claim_intent_id: null });

    // ...but a stale release cannot clear a newer buyer's claim.
    const third = await createPaidFileUnlock(env, auth,
      (await validInput()).input, ORIGIN) as any;
    const stale = await createPaidFileUnlockIntent(env, third.unlock_id,
      { payer_address: BUYER, mode: "public" }) as any;
    db.prepare("UPDATE payment_links SET active_intent_expires_at = ? WHERE id = (SELECT payment_link_id FROM paid_file_unlocks WHERE id = ?)")
      .run(Math.floor(Date.now() / 1000) - 10, third.unlock_id);
    const newer = await createPaidFileUnlockIntent(env, third.unlock_id,
      { payer_address: BUYER2, mode: "public" }) as any;
    const staleRelease = await releasePaidFileUnlockIntent(env, third.unlock_id,
      { intent_id: stale.intent_id, payer_address: BUYER,
        intent_claim_token: stale.intent_claim_token }) as any;
    expect(staleRelease.claim_cleared).toBe(false);
    expect(db.prepare("SELECT claim_intent_id FROM paid_file_unlocks WHERE id = ?")
      .get(third.unlock_id).claim_intent_id).toBe(newer.intent_id);
  });

  it("password proof fails closed on malformed or oversized encodings", async () => {
    const { env, auth } = makeEnv();
    const { input } = await validInput({
      password_salt: Buffer.alloc(16, 4).toString("base64"),
      password_verifier: "c".repeat(128), password_iterations: 310000,
    });
    const created = await createPaidFileUnlock(env, auth, input, ORIGIN) as any;
    for (const proof of ["A".repeat(100_000), "not base64!!", 42, Buffer.alloc(31).toString("base64")]) {
      await expect(createPaidFileUnlockIntent(env, created.unlock_id,
        { payer_address: BUYER, mode: "public", password_proof: proof }))
        .rejects.toMatchObject({ code: "password_incorrect" });
    }
  });
});

describe("tool revenue bounds (negative vectors)", () => {
  it("computeSplit is exact and bounded", () => {
    expect(computeSplit(1_000_000_000, 3333)).toEqual({
      creatorMicrocredits: 333_300_000_000_000,
      platformMicrocredits: 666_700_000_000_000,
    });
    expect(() => computeSplit(MAX_SPLIT_GROSS_CREDITS + 1, 8000)).toThrow();
    expect(() => computeSplit(Number.NaN, 8000)).toThrow();
    expect(() => computeSplit(10, 8000.5)).toThrow();
    expect(() => computeSplit(-1, 8000)).toThrow();
  });

  it("plan resolves malformed input or contributor rows to no accrual, never throws", async () => {
    const { env, db } = makeEnv();
    const plan = (grossCredits: number) => planToolRevenueSplit(env,
      { toolId: "text_to_pdf", payerAccountId: "acct_payer", grossCredits });
    expect(await plan(Number.NaN)).toBeNull();
    expect(await plan(1.5)).toBeNull();
    expect(await plan(-3)).toBeNull();
    expect(await planToolRevenueSplit(env,
      { toolId: "", payerAccountId: "acct_payer", grossCredits: 5 })).toBeNull();
    db.prepare("UPDATE tool_contributors SET revenue_share_bps = 8000.5").run();
    expect(await plan(5)).toBeNull();
    db.exec("PRAGMA foreign_keys = OFF");
    db.prepare("UPDATE tool_contributors SET revenue_share_bps = 8000, creator_account_id = ''").run();
    expect(await plan(5)).toBeNull();
  });

  it("insert re-checks backing and contributor approval atomically", async () => {
    const { env, db } = makeEnv();
    const plan = await planToolRevenueSplit(env,
      { toolId: "text_to_pdf", payerAccountId: "acct_payer", grossCredits: 100 });
    expect(plan?.eligibleCredits).toBe(100);
    // A concurrent job consumes the whole paid backing first.
    const ts = Math.floor(Date.now() / 1000);
    db.prepare(`INSERT INTO tool_revenue_splits
      (id, job_id, tool_id, payer_account_id, creator_account_id, gross_credits,
       creator_share_bps, creator_microcredits, platform_microcredits, payout_mode, status, created_at)
      VALUES ('split_other', 'job_other', 'text_to_pdf', 'acct_payer', 'acct_creator', 500,
              8000, 400000000, 100000000, 'credits', 'accrued', ?)`).run(ts);
    const statement = insertSplitStatement(env, plan!,
      { jobId: "job_1", toolId: "text_to_pdf", payerAccountId: "acct_payer", grossCredits: 100 });
    expect((await statement.run()).meta.changes).toBe(0);
    expect(db.prepare("SELECT COUNT(*) AS n FROM tool_revenue_splits WHERE id = ?")
      .get(plan!.splitId).n).toBe(0);

    const fresh = makeEnv();
    const freshPlan = await planToolRevenueSplit(fresh.env,
      { toolId: "text_to_pdf", payerAccountId: "acct_payer", grossCredits: 10 });
    fresh.db.prepare("UPDATE tool_contributors SET status = 'suspended'").run();
    const revoked = insertSplitStatement(fresh.env, freshPlan!,
      { jobId: "job_2", toolId: "text_to_pdf", payerAccountId: "acct_payer", grossCredits: 10 });
    expect((await revoked.run()).meta.changes).toBe(0);

    expect(() => insertSplitStatement(env,
      { ...plan!, creatorMicrocredits: plan!.creatorMicrocredits + 1 },
      { jobId: "job_3", toolId: "text_to_pdf", payerAccountId: "acct_payer", grossCredits: 100 }))
      .toThrow();
  });

  it("claim consumes exactly the credited total, boundary remainder stays accrued", async () => {
    const { env, db, creator } = makeEnv();
    const ts = Math.floor(Date.now() / 1000);
    const seed = (id: string, gross: number, creatorMicro: number, at: number, mode = "credits") =>
      db.prepare(`INSERT INTO tool_revenue_splits
        (id, job_id, tool_id, payer_account_id, creator_account_id, gross_credits,
         creator_share_bps, creator_microcredits, platform_microcredits, payout_mode, status, created_at)
        VALUES (?, ?, 'text_to_pdf', 'acct_payer', 'acct_creator', ?, 8000, ?, ?, ?, 'accrued', ?)`)
        .run(id, `job_${id}`, gross, creatorMicro, gross * 1_000_000 - creatorMicro, mode, at);
    seed("s1", 9, 7_200_000, ts);
    seed("s2", 9, 7_200_000, ts + 1);
    seed("s3", 1, 100_000, ts + 2);
    seed("s4", 1, 100_000, ts + 3);
    const claimed = await claimCreatorCredits(env, creator);
    expect(claimed.claimed_credits).toBe(14);
    expect(claimed.accrued_credits).toBeCloseTo(0.6);
    const rows = db.prepare(
      "SELECT id, creator_microcredits, status, settled_at FROM tool_revenue_splits ORDER BY created_at").all();
    expect(rows.map((r: any) => r.status)).toEqual(["claimed", "accrued", "accrued", "accrued"]);
    expect(rows[1].creator_microcredits).toBe(400_000);
    expect(rows[1].settled_at).toBeNull();
    expect(db.prepare("SELECT balance_credits FROM accounts WHERE id = 'acct_creator'").get()
      .balance_credits).toBe(14);
    await expect(claimCreatorCredits(env, creator)).rejects.toThrow(/No whole credits/);

    // Exact boundary: zero rows after it are not swept into the claim.
    const exact = makeEnv();
    const seedExact = (id: string, gross: number, creatorMicro: number, at: number) =>
      exact.db.prepare(`INSERT INTO tool_revenue_splits
        (id, job_id, tool_id, payer_account_id, creator_account_id, gross_credits,
         creator_share_bps, creator_microcredits, platform_microcredits, payout_mode, status, created_at)
        VALUES (?, ?, 'text_to_pdf', 'acct_payer', 'acct_creator', ?, 8000, ?, ?, 'credits', 'accrued', ?)`)
        .run(id, `job_${id}`, gross, creatorMicro, gross * 1_000_000 - creatorMicro, at);
    seedExact("e1", 1, 1_000_000, ts);
    seedExact("e2", 0, 0, ts + 1);
    seedExact("e3", 1, 500_000, ts + 2);
    const exactClaim = await claimCreatorCredits(exact.env, exact.creator);
    expect(exactClaim.claimed_credits).toBe(1);
    expect(exact.db.prepare("SELECT status FROM tool_revenue_splits ORDER BY created_at").all()
      .map((r: any) => r.status)).toEqual(["claimed", "accrued", "accrued"]);
  });

  it("claimable credits exclude escrow-mode accrual", async () => {
    const { env, db, creator } = makeEnv();
    const ts = Math.floor(Date.now() / 1000);
    db.prepare(`INSERT INTO tool_revenue_splits
      (id, job_id, tool_id, payer_account_id, creator_account_id, gross_credits,
       creator_share_bps, creator_microcredits, platform_microcredits, payout_mode, status, created_at)
      VALUES ('esc1', 'job_esc1', 'text_to_pdf', 'acct_payer', 'acct_creator', 10,
              8000, 5000000, 5000000, 'escrow', 'accrued', ?),
             ('cr1', 'job_cr1', 'text_to_pdf', 'acct_payer', 'acct_creator', 2,
              8000, 1500000, 500000, 'credits', 'accrued', ?)`).run(ts, ts + 1);
    const earnings = await creatorEarnings(env, creator);
    expect(earnings.accrued_credits).toBeCloseTo(6.5);
    expect(earnings.claimable_credits).toBe(1);
  });
});
