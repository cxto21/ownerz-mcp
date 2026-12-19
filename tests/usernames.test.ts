import { describe, expect, it } from "vitest";
import {
  checkUsername, normalizeUsername, registerUsername, resolveUsername,
  usernameChallenge, usernameCredits, verifyUsername,
} from "../src/usernames";
import { webCatalog } from "../src/app-catalog";
import type { AuthContext, Env } from "../src/types";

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

function makeEnv(balance = 1000) {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const migration of ["0001_init.sql", "0021_usernames.sql"]) {
    db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  }
  const ts = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, ?, 0, 0, ?)")
    .run("acct_1", `0x${"aa".repeat(32)}`, balance, ts);
  db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at)
              VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`)
    .run("key_1", "acct_1", "hash", "ownerz_abcd", JSON.stringify(["tools:run"]), 100000, ts + 30 * 86400, ts);
  const env = { DB: new FakeD1(db) } as unknown as Env;
  const auth: AuthContext = {
    accountId: "acct_1", apiKeyId: "key_1", walletAddress: `0x${"aa".repeat(32)}`,
    scopes: ["tools:run"], spendingCapCredits: 100000,
  };
  return { env, db, auth };
}

async function keypair() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const pub = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return { pair, publicJwk: { kty: "EC", crv: "P-256", x: pub.x, y: pub.y } };
}

describe("private username credential", () => {
  it("validates names and prices by length", () => {
    expect(normalizeUsername("@Ethan_Dev")).toBe("ethan_dev");
    expect(() => normalizeUsername("ab")).toThrowError(/3-24/);
    expect(() => normalizeUsername("ownerz")).toThrowError(/reserved/);
    expect(usernameCredits("abc")).toBe(5000);
    expect(usernameCredits("longusername")).toBe(200);
  });

  it("registers once, charges exactly, public profile hides wallet, challenge proof works", async () => {
    const { env, db, auth } = makeEnv();
    const { pair, publicJwk } = await keypair();
    const check = await checkUsername(env, "shadowfox", ORIGIN);
    expect(check.available).toBe(true);
    expect(check.registration_credits).toBe(200);
  });

  it("full flow", async () => {
    const { env, db, auth } = makeEnv();
    const { pair, publicJwk } = await keypair();
    const created: any = await registerUsername(env, auth,
      { username: "shadowfox", public_key_jwk: publicJwk, idempotency_key: "k1" }, ORIGIN);
    expect(created.username).toBe("@shadowfox");
    expect(created.soulbound).toBe(false);
    expect(created.delivered_via_strk20_pool).toBe(false);
    expect(created.credits_charged).toBe(200);
    expect(created.balance_credits).toBe(800);
    expect(created.note).toContain("never be soulbound");
    // Replay: no double charge.
    const replay: any = await registerUsername(env, auth,
      { username: "shadowfox", public_key_jwk: publicJwk, idempotency_key: "k1" }, ORIGIN);
    expect(replay.credits_charged).toBe(0);
    // Taken for others.
    await expect(registerUsername(env, auth,
      { username: "shadowfox", public_key_jwk: publicJwk }, ORIGIN)).rejects.toThrowError(/already registered/);
    // Private key component rejected.
    await expect(registerUsername(env, auth,
      { username: "othername", public_key_jwk: { ...publicJwk, d: "secret" } }, ORIGIN))
      .rejects.toThrowError(/no private component/);
    // Public resolve: no wallet, no account.
    const profile: any = await resolveUsername(env, "shadowfox", ORIGIN);
    expect(profile.payout_address).toBeNull();
    expect(JSON.stringify(profile)).not.toContain("acct_1");
    expect(JSON.stringify(profile)).not.toContain("aa".repeat(32));
    // Challenge + signed proof + signed payout update.
    const challenge = await usernameChallenge(env, "shadowfox");
    const signature = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" }, pair.privateKey,
      new TextEncoder().encode(challenge.sign_this));
    const verified: any = await verifyUsername(env, "shadowfox", {
      challenge_id: challenge.challenge_id,
      signature_base64: Buffer.from(signature).toString("base64"),
      display_name: "Shadow Fox",
      payout_address: `0x${"bb".repeat(32)}`,
    }, ORIGIN);
    expect(verified.ownership_verified).toBe(true);
    expect(verified.display_name).toBe("Shadow Fox");
    expect(verified.payout_address).toContain("bb");
    // Challenge is single-use.
    await expect(verifyUsername(env, "shadowfox", {
      challenge_id: challenge.challenge_id,
      signature_base64: Buffer.from(signature).toString("base64"),
    }, ORIGIN)).rejects.toThrowError(/used, or expired/);
    // Wrong key cannot prove.
    const other = await keypair();
    const challenge2 = await usernameChallenge(env, "shadowfox");
    const badSig = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" }, other.pair.privateKey,
      new TextEncoder().encode(challenge2.sign_this));
    await expect(verifyUsername(env, "shadowfox", {
      challenge_id: challenge2.challenge_id,
      signature_base64: Buffer.from(badSig).toString("base64"),
    }, ORIGIN)).rejects.toThrowError(/does not match/);
    // Ledger: exactly one registration debit.
    const ledger = db.prepare("SELECT amount_credits FROM ledger_entries WHERE kind = 'username_registration'").all();
    expect(ledger).toHaveLength(1);
    expect(Number(ledger[0].amount_credits)).toBe(-200);
  });

  it("catalog card is honest about bearer/not-soulbound", () => {
    const card = webCatalog().find((tool: any) => tool.id === "usernames") as any;
    expect(card).toBeTruthy();
    expect(card.description).toContain("not strict soulbound");
    expect(card.description).toContain("STRK20 pool");
  });
});
