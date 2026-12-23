import { describe, expect, it } from "vitest";
import {
  normalizeUsername, registerUsername, resolveUsername, usernameChallenge,
  usernameCredits, usernameRegistrationChallenge, verifyUsername, verifyUsernameProof,
} from "../src/usernames";
import {
  cleanupExpiredSecurityData, clientIp, confirmAccountDeletion, consumeRateLimit,
  createApiKey, listApiKeys, rotateApiKey, sanitizeAuditMetadata,
  validateExportPayload, validateSecurityConfig, type SecurityEnv,
} from "../src/security";
import { createChallenge, normalizeAddress, normalizeSignature, verifyChallenge, verifyTopup } from "../src/wallet";
import { APP_WALLET_CLIENT_JS } from "../src/app-wallet-client";
import type { AuthContext, Env } from "../src/types";

// Bounded-input and corrupt-row fail-closed vectors for the username,
// security, and wallet surfaces. Node's built-in SQLite is only a
// D1-shaped test double, as in the neighboring suites.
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

function makeDb(migrations: string[]) {
  const db = new DatabaseSync(":memory:");
  for (const migration of migrations) {
    db.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
  }
  return db;
}

const AUTH: AuthContext = {
  accountId: "acct_1", apiKeyId: "key_1", walletAddress: `0x${"aa".repeat(32)}`,
  scopes: ["catalog:read", "tools:run", "balance:read", "topup:create"],
  spendingCapCredits: 100000, authMethod: "session",
};

function makeUsernameEnv(balance = 10000) {
  const db = makeDb([
    "0001_init.sql", "0032_account_balances_by_network.sql", "0033_ledger_jobs_receipts_by_network.sql", "0006_checkout_payments.sql", "0007_private_strk20_topups.sql",
    "0008_topup_currencies.sql", "0021_usernames.sql", "0022_username_pqc.sql", "0035_payment_intents_by_network.sql", "0009_web_sessions.sql", "0023_oauth.sql", "0025_api_key_kinds.sql", "0034_credentials_by_network.sql",
  ]);
  const ts = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, ?, 0, 0, ?)")
    .run("acct_1", `0x${"aa".repeat(32)}`, balance, ts);
  db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at)
              VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`)
    .run("key_1", "acct_1", "hash", "ownerz_abcd", JSON.stringify(["tools:run"]), 100000, ts + 30 * 86400, ts);
  return { env: { DB: new FakeD1(db) } as unknown as Env, db };
}

function makeSecurityEnv() {
  const db = makeDb([
    "0001_init.sql", "0032_account_balances_by_network.sql", "0033_ledger_jobs_receipts_by_network.sql", "0035_payment_intents_by_network.sql", "0005_security_ops.sql", "0009_web_sessions.sql",
    "0021_usernames.sql", "0023_oauth.sql", "0025_api_key_kinds.sql", "0009_web_sessions.sql", "0034_credentials_by_network.sql",
  ]);
  const ts = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, ?, 0, 0, ?)")
    .run("acct_1", "0xabc", 100, ts);
  const env = {
    DB: new FakeD1(db), KV: {},
    STARKNET_RPC_URL: "https://example.invalid/rpc", STARKNET_CHAIN_ID: "SN_SEPOLIA",
    USDC_ADDRESS: `0x${"1".repeat(64)}`, CHECKOUT_CONTRACT_ADDRESS: "", BENEFICIARY_ADDRESS: "",
    RESULT_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    RECEIPT_PRIVATE_KEY_JWK: JSON.stringify({ kty: "OKP", crv: "Ed25519", x: "A".repeat(43), d: "B".repeat(43) }),
    RECEIPT_PUBLIC_KEY_JWK: JSON.stringify({ kty: "OKP", crv: "Ed25519", x: "A".repeat(43) }),
  } as unknown as SecurityEnv;
  return { env, db, ts };
}

async function keypair() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const pub = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return { pair, publicJwk: { kty: "EC", crv: "P-256", x: pub.x, y: pub.y } };
}
async function sign(pair: CryptoKeyPair, message: string) {
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" }, pair.privateKey, new TextEncoder().encode(message));
  return Buffer.from(signature).toString("base64");
}
async function registerWithProof(env: Env, input: any, pair: CryptoKeyPair) {
  const challenge = await usernameRegistrationChallenge(env, AUTH, input);
  return registerUsername(env, AUTH, { ...input, challenge_id: challenge.challenge_id,
    signature_base64: await sign(pair, challenge.sign_this) }, ORIGIN);
}
const balanceOf = (db: any) =>
  Number(db.prepare("SELECT balance_credits FROM accounts WHERE id = 'acct_1'").get().balance_credits);

describe("username input bounds (pre-DB, pre-charge)", () => {
  it("rejects non-string and oversize usernames before string work", () => {
    expect(() => normalizeUsername(["shadowfox"] as unknown)).toThrowError(/3-24/);
    expect(() => normalizeUsername({ toString: () => "shadowfox" } as unknown)).toThrowError(/3-24/);
    expect(() => normalizeUsername("a".repeat(65))).toThrowError(/3-24/);
    expect(() => normalizeUsername(` ${"a".repeat(100)}`)).toThrowError(/3-24/);
    expect(normalizeUsername("@ShadowFox")).toBe("shadowfox");
    expect(() => usernameCredits("ab")).toThrowError(/3-24/);
    expect(() => usernameCredits("a".repeat(25))).toThrowError(/3-24/);
  });

  it("rejects an off-curve EC point and oversize idempotency keys without charging", async () => {
    const { env, db } = makeUsernameEnv();
    const coord = (n: number) => Buffer.alloc(32, n).toString("base64url");
    await expect(registerUsername(env, AUTH, {
      username: "offcurvefox",
      public_key_jwk: { kty: "EC", crv: "P-256", x: coord(1), y: coord(2) },
    }, ORIGIN)).rejects.toThrowError(/public_key_jwk must be/);
    const { publicJwk } = await keypair();
    await expect(registerUsername(env, AUTH, {
      username: "longidemfox", public_key_jwk: publicJwk, idempotency_key: "k".repeat(129),
    }, ORIGIN)).rejects.toMatchObject({ code: "invalid_idempotency_key" });
    await expect(registerUsername(env, AUTH, {
      username: "longidemfox", public_key_jwk: publicJwk, idempotency_key: 42,
    }, ORIGIN)).rejects.toMatchObject({ code: "invalid_idempotency_key" });
    expect(balanceOf(db)).toBe(10000);
    expect(db.prepare("SELECT COUNT(*) AS n FROM usernames").get().n).toBe(0);
  });

  it("caps live username challenges atomically and prunes expired rows", async () => {
    const { env, db } = makeUsernameEnv();
    const { pair, publicJwk } = await keypair();
    await registerWithProof(env, { username: "cappedfox", public_key_jwk: publicJwk }, pair);
    for (let i = 0; i < 20; i++) await usernameChallenge(env, "cappedfox");
    await expect(usernameChallenge(env, "cappedfox")).rejects.toMatchObject({ code: "rate_limited", status: 429 });
    // Expired rows are pruned on the next issuance instead of blocking it.
    db.prepare("UPDATE username_challenges SET expires_at = expires_at - 1000").run();
    await expect(usernameChallenge(env, "cappedfox")).resolves.toMatchObject({ username: "@cappedfox" });
    expect(db.prepare("SELECT COUNT(*) AS n FROM username_challenges").get().n).toBe(1);
  });

  it("invalid profile updates and oversize signatures do not burn the challenge", async () => {
    const { env } = makeUsernameEnv();
    const { pair, publicJwk } = await keypair();
    await registerWithProof(env, { username: "retryfox", public_key_jwk: publicJwk }, pair);
    const challenge = await usernameChallenge(env, "retryfox");
    const signature = await sign(pair, challenge.sign_this);
    await expect(verifyUsername(env, "retryfox", {
      challenge_id: challenge.challenge_id, signature_base64: signature,
      display_name: "x".repeat(61),
    }, ORIGIN)).rejects.toMatchObject({ code: "invalid_display_name" });
    await expect(verifyUsername(env, "retryfox", {
      challenge_id: challenge.challenge_id, signature_base64: signature,
      payout_address: "not-an-address",
    }, ORIGIN)).rejects.toMatchObject({ code: "invalid_address" });
    await expect(verifyUsername(env, "retryfox", {
      challenge_id: challenge.challenge_id, signature_base64: "A".repeat(5000),
    }, ORIGIN)).rejects.toMatchObject({ code: "invalid_signature" });
    await expect(verifyUsername(env, "retryfox", {
      challenge_id: "c".repeat(500), signature_base64: signature,
    }, ORIGIN)).rejects.toMatchObject({ code: "challenge_expired" });
    // The same challenge still verifies after those rejections.
    const verified: any = await verifyUsername(env, "retryfox", {
      challenge_id: challenge.challenge_id, signature_base64: signature,
      display_name: "Retry Fox",
    }, ORIGIN);
    expect(verified.ownership_verified).toBe(true);
    expect(verified.display_name).toBe("Retry Fox");
  });
});

describe("username corrupt rows fail closed", () => {
  it("present-but-corrupt PQC key never downgrades to ECDSA-only", async () => {
    const { env, db } = makeUsernameEnv();
    const { pair, publicJwk } = await keypair();
    await registerWithProof(env, { username: "corruptfox", public_key_jwk: publicJwk }, pair);
    for (const corrupt of ["", "AAAA", "not base64!!", "A".repeat(3000)]) {
      db.prepare("UPDATE usernames SET pqc_public_key_spki = ? WHERE username = 'corruptfox'").run(corrupt);
      await expect(usernameChallenge(env, "corruptfox"))
        .rejects.toMatchObject({ code: "username_credential_corrupt" });
      await expect(resolveUsername(env, "corruptfox", ORIGIN))
        .rejects.toMatchObject({ code: "username_credential_corrupt" });
      const row = db.prepare("SELECT * FROM usernames WHERE username = 'corruptfox'").get();
      await expect(verifyUsernameProof(row, "OWNERZ_USERNAME_V1:corruptfox:nonce", {
        signature_base64: await sign(pair, "OWNERZ_USERNAME_V1:corruptfox:nonce"),
      })).rejects.toMatchObject({ code: "username_credential_corrupt" });
    }
    // NULL is the only legacy ECDSA-only state and keeps working.
    db.prepare("UPDATE usernames SET pqc_public_key_spki = NULL WHERE username = 'corruptfox'").run();
    await expect(usernameChallenge(env, "corruptfox")).resolves.toMatchObject({ pqc_required: false });
  });

  it("corrupt EC key, payout, and challenge expiry fail closed", async () => {
    const { env, db } = makeUsernameEnv();
    const { pair, publicJwk } = await keypair();
    await registerWithProof(env, { username: "brokenfox", public_key_jwk: publicJwk }, pair);
    db.prepare("UPDATE usernames SET payout_address = 'garbage' WHERE username = 'brokenfox'").run();
    const profile: any = await resolveUsername(env, "brokenfox", ORIGIN);
    expect(profile.payout_address).toBeNull();
    const challenge = await usernameChallenge(env, "brokenfox");
    db.prepare("UPDATE username_challenges SET expires_at = 'garbage' WHERE id = ?").run(challenge.challenge_id);
    await expect(verifyUsername(env, "brokenfox", {
      challenge_id: challenge.challenge_id,
      signature_base64: await sign(pair, challenge.sign_this),
    }, ORIGIN)).rejects.toMatchObject({ code: "challenge_expired" });
    db.prepare("UPDATE usernames SET public_key_jwk = ? WHERE username = 'brokenfox'")
      .run(JSON.stringify({ ...publicJwk, d: "private" }));
    await expect(resolveUsername(env, "brokenfox", ORIGIN))
      .rejects.toMatchObject({ code: "username_credential_corrupt" });
    const row = db.prepare("SELECT * FROM usernames WHERE username = 'brokenfox'").get();
    await expect(verifyUsernameProof(row, "message", { signature_base64: "AAAA" }))
      .rejects.toMatchObject({ code: "username_credential_corrupt" });
  });
});

describe("security bounds", () => {
  it("clientIp collapses garbage and oversize headers to one bucket", () => {
    const req = (value?: string) => new Request("https://ownerz.example", {
      headers: value ? { "cf-connecting-ip": value } : {},
    });
    expect(clientIp(req("203.0.113.7"))).toBe("203.0.113.7");
    expect(clientIp(req("2001:db8::1"))).toBe("2001:db8::1");
    expect(clientIp(req("x".repeat(500)))).toBe("unknown");
    expect(clientIp(req("not an ip!"))).toBe("unknown");
    expect(clientIp(req())).toBe("unknown");
  });

  it("rate limits reject NaN policies and oversize subjects pre-DB", async () => {
    const { env, db } = makeSecurityEnv();
    const base = { scope: "run:account", subject: "acct_1", limit: 2, windowSeconds: 60, now: 120 };
    await expect(consumeRateLimit(env, { ...base, limit: Number.NaN }))
      .rejects.toMatchObject({ code: "invalid_rate_limit_policy" });
    await expect(consumeRateLimit(env, { ...base, windowSeconds: Number.POSITIVE_INFINITY }))
      .rejects.toMatchObject({ code: "invalid_rate_limit_policy" });
    await expect(consumeRateLimit(env, { ...base, cost: Number.NaN }))
      .rejects.toMatchObject({ code: "invalid_rate_limit_policy" });
    await expect(consumeRateLimit(env, { ...base, subject: "s".repeat(257) }))
      .rejects.toMatchObject({ code: "invalid_rate_limit_subject" });
    expect(db.prepare("SELECT COUNT(*) AS n FROM rate_limit_buckets").get().n).toBe(0);
    await expect(consumeRateLimit(env, base)).resolves.toMatchObject({ allowed: true });
  });

  it("audit metadata drops oversize values instead of truncating them", () => {
    expect(sanitizeAuditMetadata({
      tool_id: "x".repeat(200),
      status: "ok",
      credits: 1e20,
      count: 3,
    })).toEqual({ status: "ok", count: 3 });
    expect(sanitizeAuditMetadata(null as unknown as Record<string, unknown>)).toEqual({});
  });

  it("export validation is bounded against cycles and deep payloads", () => {
    const cyclic: Record<string, unknown> = { receipts: [] };
    cyclic.self = cyclic;
    const result = validateExportPayload(cyclic);
    expect(result.ok).toBe(false);
    expect(result.violations).toContain("export_payload_too_large_or_deep");
    let deep: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 40; i++) deep = { nested: deep };
    expect(validateExportPayload(deep).ok).toBe(false);
    expect(validateExportPayload({ receipts: [{ signature: "s" }] }).ok).toBe(true);
  });

  it("config validation bounds secrets before decoding or parsing", () => {
    const { env } = makeSecurityEnv();
    expect(validateSecurityConfig(env).checks.receipt_private_key).toBe(true);
    const bad = {
      ...env,
      RESULT_ENCRYPTION_KEY: "A".repeat(100000),
      RECEIPT_PRIVATE_KEY_JWK: JSON.stringify({ kty: "OKP", crv: "Ed25519", x: "short", d: "short" }),
      RECEIPT_PUBLIC_KEY_JWK: "x".repeat(100000),
    } as SecurityEnv;
    const report = validateSecurityConfig(bad);
    expect(report.checks.result_encryption_key).toBe(false);
    expect(report.checks.receipt_private_key).toBe(false);
    expect(report.checks.receipt_public_key).toBe(false);
  });

  it("corrupt key rows list as expired and cannot rotate; scopes are bounded", async () => {
    const { env, db, ts } = makeSecurityEnv();
    db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at, kind)
                VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, 'user')`)
      .run("key_bad_expiry", "acct_1", "hash", "ownerz_abcdefghijklmnop", JSON.stringify(["tools:run"]), 100, "garbage", ts);
    db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at, kind)
                VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, 'user')`)
      .run("key_bad_cap", "acct_1", "hash-two", "ownerz_abcd", JSON.stringify(["tools:run"]), "garbage", ts + 86400, ts);
    const listed = await listApiKeys(env, AUTH);
    const badExpiry = listed.api_keys.find((key) => key.key_id === "key_bad_expiry");
    expect(badExpiry?.status).toBe("expired");
    expect(badExpiry?.key_prefix).toBe("ownerz_abcd");
    await expect(rotateApiKey(env, AUTH, "key_bad_cap"))
      .rejects.toMatchObject({ code: "api_key_not_active" });
    await expect(createApiKey(env, AUTH, { scopes: Array(33).fill("tools:run") }))
      .rejects.toMatchObject({ code: "invalid_key_option" });
    await expect(createApiKey(env, AUTH, { scopes: ["s".repeat(65)] }))
      .rejects.toMatchObject({ code: "invalid_key_option" });
  });

  it("deletion tokens are bounded before hashing and cleanup prunes username challenges", async () => {
    const { env, db } = makeSecurityEnv();
    await expect(confirmAccountDeletion(env, AUTH, { confirmationToken: "x".repeat(5000) }))
      .rejects.toMatchObject({ code: "deletion_token_invalid" });
    const ts = Math.floor(Date.now() / 1000);
    db.prepare("INSERT INTO username_challenges (id, username, nonce, expires_at, created_at) VALUES (?, ?, ?, ?, ?)")
      .run("uchal_old", "oldfox", "nonce", ts - 8 * 86400, ts - 8 * 86400);
    db.prepare("INSERT INTO username_challenges (id, username, nonce, expires_at, created_at) VALUES (?, ?, ?, ?, ?)")
      .run("uchal_new", "newfox", "nonce", ts + 300, ts);
    const cleaned = await cleanupExpiredSecurityData(env, { now: ts, auditRetentionDays: Number.NaN });
    expect(cleaned.username_challenges_deleted).toBe(1);
    expect(db.prepare("SELECT COUNT(*) AS n FROM username_challenges").get().n).toBe(1);
  });
});

describe("wallet bounds", () => {
  it("addresses are bounded and the zero address is rejected", () => {
    expect(normalizeAddress("0xABC")).toBe(`0x${"0".repeat(61)}abc`);
    expect(() => normalizeAddress("0x0")).toThrowError(/Invalid Starknet wallet/);
    expect(() => normalizeAddress(`0x${"a".repeat(5000)}`)).toThrowError(/Invalid Starknet wallet/);
    expect(() => normalizeAddress(undefined as unknown as string)).toThrowError(/Invalid Starknet wallet/);
  });

  it("signatures bound nested parts and felt length before BigInt", () => {
    expect(normalizeSignature([["0x1", "0x2"], "0x3"])).toEqual(["0x1", "0x2", "0x3"]);
    expect(() => normalizeSignature([Array(33).fill("0x1")])).toThrowError(/array of Starknet felts/);
    expect(() => normalizeSignature([`0x${"a".repeat(5000)}`])).toThrowError(/array of Starknet felts/);
    expect(() => normalizeSignature([`${"9".repeat(5000)}`])).toThrowError(/array of Starknet felts/);
    const manyKeys = Object.fromEntries(Array.from({ length: 33 }, (_, i) => [String(i), "0x1"]));
    expect(() => normalizeSignature(manyKeys)).toThrowError(/array of Starknet felts/);
  });

  it("wallet challenges cap live rows per wallet and prune expired rows", async () => {
    const { env, db } = makeUsernameEnv();
    const wallet = `0x${"bb".repeat(32)}`;
    for (let i = 0; i < 20; i++) await createChallenge(env, wallet);
    await expect(createChallenge(env, wallet)).rejects.toMatchObject({ code: "rate_limited", status: 429 });
    db.prepare("UPDATE wallet_challenges SET expires_at = expires_at - 1000").run();
    await expect(createChallenge(env, wallet)).resolves.toMatchObject({ wallet_address: wallet });
    expect(db.prepare("SELECT COUNT(*) AS n FROM wallet_challenges").get().n).toBe(1);
  });

  it("verifyChallenge bounds inputs before any DB lookup", async () => {
    const explodingEnv = {
      DB: { prepare() { throw new Error("DB must not be touched"); } },
    } as unknown as Env;
    const wallet = `0x${"bb".repeat(32)}`;
    await expect(verifyChallenge(explodingEnv, "c".repeat(500), wallet, ["0x1", "0x2"]))
      .rejects.toMatchObject({ code: "challenge_expired" });
    await expect(verifyChallenge(explodingEnv, "chal_1", wallet, [Array(100).fill("0x1")]))
      .rejects.toMatchObject({ code: "invalid_signature" });
  });

  it("verifyTopup fails closed on corrupt mode and numeric intent fields", async () => {
    const { env, db } = makeUsernameEnv();
    const ts = Math.floor(Date.now() / 1000);
    const insert = (id: string, mode: string, credits: unknown, amountAtomic: unknown) => {
      db.prepare(`INSERT INTO payment_intents
        (id, account_id, credits, amount_micro_usdc, amount_atomic, currency, payment_mode,
         checkout_contract_address, intent_hash, payer_address, token_address, chain_id,
         status, expires_at, created_at)
        VALUES (?, 'acct_1', ?, 1000000, ?, 'USDC', ?, ?, ?, ?, ?, 'SN_SEPOLIA', 'pending', ?, ?)`)
        .run(id, credits, amountAtomic, mode, `0x${"11".repeat(32)}`, `0x${id.length.toString(16).padStart(2, "0").repeat(32)}`,
          `0x${"aa".repeat(32)}`, `0x${"33".repeat(32)}`, ts + 3600, ts);
    };
    insert("intent_bad_mode", "sometimes_private", 100, "1000000");
    insert("intent_bad_credits", "public", "garbage", "1000000");
    insert("intent_bad_amount", "public", 100, "1.5");
    const wallet = `0x${"aa".repeat(32)}`;
    const tx = `0x${"44".repeat(32)}`;
    await expect(verifyTopup(env, "acct_1", wallet, "intent_bad_mode", tx))
      .rejects.toMatchObject({ code: "intent_not_creditable" });
    await expect(verifyTopup(env, "acct_1", wallet, "intent_bad_credits", tx))
      .rejects.toMatchObject({ code: "intent_not_checkout_bound" });
    await expect(verifyTopup(env, "acct_1", wallet, "intent_bad_amount", tx))
      .rejects.toMatchObject({ code: "intent_not_checkout_bound" });
    await expect(verifyTopup(env, "acct_1", wallet, "i".repeat(500), tx))
      .rejects.toMatchObject({ code: "intent_not_found" });
    await expect(verifyTopup(env, "acct_1", wallet, "intent_bad_mode", `0x${"a".repeat(5000)}`))
      .rejects.toMatchObject({ code: "invalid_tx_hash" });
  });

  it("app wallet client bounds signature parts and pasted keys", () => {
    const fn = APP_WALLET_CLIENT_JS.match(/function normalizeSignatureApp[\s\S]*?\n}\n/)?.[0];
    expect(fn).toBeTruthy();
    const run = new Function(`${fn}; return normalizeSignatureApp;`)();
    expect(run([["0x1", "2"], 3n])).toEqual(["0x1", "0x2", "0x3"]);
    expect(() => run([Array(33).fill("0x1")])).toThrowError(/unsupported signature/);
    expect(() => run([`0x${"a".repeat(5000)}`])).toThrowError(/unsupported signature/);
    expect(() => run(["-1"])).toThrowError(/unsupported signature/);
    expect(() => run([{}])).toThrowError(/unsupported signature/);
    expect(APP_WALLET_CLIENT_JS).toContain("key.length > 256");
    expect(APP_WALLET_CLIENT_JS).toContain(".slice(0, 16)");
  });
});
