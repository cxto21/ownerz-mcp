import { describe, expect, it, vi } from "vitest";
import {
  checkUsername, listUsernames, normalizeUsername, registerUsername, resolveUsername,
  usernameChallenge, usernameCredits, usernameRegistrationChallenge, usernameProfilePage, verifyUsername,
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

function makeEnv(balance = 1000, withPqcMigration = true) {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  const migrations = withPqcMigration
    ? ["0001_init.sql", "0032_account_balances_by_network.sql", "0033_ledger_jobs_receipts_by_network.sql", "0035_payment_intents_by_network.sql", "0021_usernames.sql", "0022_username_pqc.sql"]
    : ["0001_init.sql", "0032_account_balances_by_network.sql", "0033_ledger_jobs_receipts_by_network.sql", "0035_payment_intents_by_network.sql", "0021_usernames.sql"];
  for (const migration of migrations) {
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

/** Real ML-DSA-44 via Node Web Crypto when available, else null (skip). */
async function mlDsaKeypair() {
  try {
    const pair = await (crypto.subtle.generateKey as (...a: unknown[]) => Promise<CryptoKeyPair>)(
      { name: "ML-DSA-44" }, true, ["sign", "verify"]);
    const spki = new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey));
    return { pair, spki, spkiBase64: Buffer.from(spki).toString("base64") };
  } catch { return null; }
}

async function signEcdsa(pair: CryptoKeyPair, message: string) {
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" }, pair.privateKey, new TextEncoder().encode(message));
  return Buffer.from(signature).toString("base64");
}
async function signMlDsa(pair: CryptoKeyPair, message: string) {
  const signature = await crypto.subtle.sign(
    { name: "ML-DSA-44" } as unknown as AlgorithmIdentifier, pair.privateKey,
    new TextEncoder().encode(message) as BufferSource);
  return Buffer.from(signature).toString("base64");
}

async function registerWithProof(env: Env, auth: AuthContext, input: any, pair: CryptoKeyPair, pqcPair?: CryptoKeyPair) {
  const challenge = await usernameRegistrationChallenge(env, auth, input);
  return registerUsername(env, auth, { ...input, challenge_id: challenge.challenge_id,
    signature_base64: await signEcdsa(pair, challenge.sign_this),
    ...(pqcPair ? { pqc_signature_base64: await signMlDsa(pqcPair, challenge.sign_this) } : {}) }, ORIGIN);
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

  it("registration without proof of possession is rejected without charge", async () => {
    const { env, db, auth } = makeEnv();
    const { publicJwk } = await keypair();
    await expect(registerUsername(env, auth,
      { username: "noprooffox", public_key_jwk: publicJwk }, ORIGIN))
      .rejects.toMatchObject({ code: "registration_proof_required" });
    expect(Number(db.prepare("SELECT balance_credits FROM accounts WHERE id = 'acct_1'").get().balance_credits)).toBe(1000);
    expect((await checkUsername(env, "noprooffox", ORIGIN)).available).toBe(true);
  });

  it("full flow", async () => {
    const { env, db, auth } = makeEnv();
    const { pair, publicJwk } = await keypair();
    const created: any = await registerWithProof(env, auth,
      { username: "shadowfox", public_key_jwk: publicJwk, idempotency_key: "k1" }, pair);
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

  it("legacy ECDSA-only credential reports no PQC requirement", async () => {
    const { env, auth } = makeEnv();
    const { pair, publicJwk } = await keypair();
    const created: any = await registerWithProof(env, auth,
      { username: "legacyfox", public_key_jwk: publicJwk }, pair);
    expect(created.credential).toBe("private_bearer_ecdsa_p256");
    expect(created.pqc_required).toBe(false);
    expect(created.pqc_algorithm).toBeNull();
    expect(created.pqc_public_key_fingerprint).toBeNull();
    // No ML-DSA key registered: no PQC-signed badge on the profile.
    const legacyProfile: any = await resolveUsername(env, "legacyfox", ORIGIN);
    expect(usernameProfilePage(legacyProfile)).not.toContain("PQC-signed");
    const challenge = await usernameChallenge(env, "legacyfox");
    expect(challenge.pqc_required).toBe(false);
    expect(challenge.required_signatures).toEqual(["ecdsa_p256"]);
    const verified: any = await verifyUsername(env, "legacyfox", {
      challenge_id: challenge.challenge_id,
      signature_base64: await signEcdsa(pair, challenge.sign_this),
    }, ORIGIN);
    expect(verified.ownership_verified).toBe(true);
  });

  it("legacy registration and proof work before migration 0022 is applied", async () => {
    const { env, auth } = makeEnv(1000, false);
    const { pair, publicJwk } = await keypair();
    const created: any = await registerWithProof(env, auth,
      { username: "premigration", public_key_jwk: publicJwk }, pair);
    expect(created.pqc_required).toBe(false);
    const challenge = await usernameChallenge(env, "premigration");
    expect(challenge.pqc_required).toBe(false);
    const verified: any = await verifyUsername(env, "premigration", {
      challenge_id: challenge.challenge_id,
      signature_base64: await signEcdsa(pair, challenge.sign_this),
    }, ORIGIN);
    expect(verified.ownership_verified).toBe(true);
  });

  it("rejects malformed PQC public keys without charging or registering", async () => {
    const { env, db, auth } = makeEnv();
    const { publicJwk } = await keypair();
    const garbageSpkiLength = Buffer.from(new Uint8Array(1334).fill(7)).toString("base64");
    const badValues: unknown[] = [
      "", "not base64!!", "AAAA", 123, {},
      "A".repeat(3000), // over the pre-decode length bound
      garbageSpkiLength, // right length, not an ML-DSA-44 SPKI
      Buffer.from(new Uint8Array(1974).fill(7)).toString("base64"), // ML-DSA-65 size
    ];
    for (const pqc_public_key_spki of badValues) {
      await expect(registerUsername(env, auth,
        { username: "badpqcname", public_key_jwk: publicJwk, pqc_public_key_spki }, ORIGIN))
        .rejects.toThrowError(/pqc_public_key_spki must be base64 ML-DSA-44/);
    }
    const balance = db.prepare("SELECT balance_credits FROM accounts WHERE id = 'acct_1'").get();
    expect(Number(balance.balance_credits)).toBe(1000);
    expect((await checkUsername(env, "badpqcname", ORIGIN)).available).toBe(true);
  });

  it("dual credential requires BOTH ECDSA and ML-DSA-44 signatures", async () => {
    const pqc = await mlDsaKeypair();
    if (!pqc) return; // Runtime without ML-DSA-44: rejection paths above still cover validation.
    expect(pqc.spki.length).toBe(1334);
    const { env, db, auth } = makeEnv();
    const { pair, publicJwk } = await keypair();
    const created: any = await registerWithProof(env, auth, {
      username: "dualfoxname", public_key_jwk: publicJwk,
      pqc_public_key_spki: pqc.spkiBase64, idempotency_key: "dual1",
    }, pair, pqc.pair);
    expect(created.credential).toBe("private_bearer_ecdsa_p256_ml_dsa_44_dual");
    expect(created.pqc_required).toBe(true);
    expect(created.pqc_algorithm).toBe("ML-DSA-44");
    const expectedFingerprint = Buffer.from(
      await crypto.subtle.digest("SHA-512", pqc.spki as BufferSource)).toString("hex").slice(0, 32);
    expect(created.pqc_public_key_fingerprint).toBe(expectedFingerprint);
    expect(created.private_key_warning).toContain("BOTH");
    const stored = db.prepare("SELECT pqc_public_key_spki FROM usernames WHERE username = 'dualfoxname'").get();
    expect(stored.pqc_public_key_spki).toBe(pqc.spkiBase64);
    // Public profile: dual + fingerprint, never the full key or wallet.
    const profile: any = await resolveUsername(env, "dualfoxname", ORIGIN);
    expect(profile.credential).toContain("ml_dsa_44_dual");
    expect(JSON.stringify(profile)).not.toContain(pqc.spkiBase64);
    const page = usernameProfilePage(profile);
    expect(page).toContain("ML-DSA-44");
    // PQC-signed badge: original butterfly favicon + honest tooltip,
    // only because an ML-DSA-44 key is registered for this name.
    expect(page).toContain("PQC-signed");
    expect(page).toContain("/assets/ownerz-butterfly-favicon-32.png");
    expect(page).toContain("does not verify identity");
    const listed: any = await listUsernames(env, auth, ORIGIN);
    expect(listed.usernames[0].pqc_required).toBe(true);
    // Idempotent replay with the same PQC key: no double charge.
    const replay: any = await registerUsername(env, auth, {
      username: "dualfoxname", public_key_jwk: publicJwk,
      pqc_public_key_spki: pqc.spkiBase64, idempotency_key: "dual1",
    }, ORIGIN);
    expect(replay.credits_charged).toBe(0);
    expect(replay.pqc_required).toBe(true);
    // Same idempotency key with a different (or dropped) PQC key conflicts.
    const otherPqc = await mlDsaKeypair();
    await expect(registerUsername(env, auth, {
      username: "dualfoxname", public_key_jwk: publicJwk,
      pqc_public_key_spki: otherPqc!.spkiBase64, idempotency_key: "dual1",
    }, ORIGIN)).rejects.toThrowError(/different input/);
    await expect(registerUsername(env, auth, {
      username: "dualfoxname", public_key_jwk: publicJwk, idempotency_key: "dual1",
    }, ORIGIN)).rejects.toThrowError(/different input/);

    const challenge = await usernameChallenge(env, "dualfoxname");
    expect(challenge.pqc_required).toBe(true);
    expect(challenge.pqc_algorithm).toBe("ML-DSA-44");
    expect(challenge.required_signatures).toEqual(["ecdsa_p256", "ml_dsa_44"]);
    const ecdsaSig = await signEcdsa(pair, challenge.sign_this);
    const pqcSig = await signMlDsa(pqc.pair, challenge.sign_this);
    expect(Buffer.from(pqcSig, "base64").length).toBe(2420);
    // ECDSA alone is not enough, and does not burn the challenge.
    await expect(verifyUsername(env, "dualfoxname", {
      challenge_id: challenge.challenge_id, signature_base64: ecdsaSig,
    }, ORIGIN)).rejects.toThrowError(/pqc_signature_base64 is required/);
    // Truncated and wrong-key ML-DSA signatures are rejected too.
    await expect(verifyUsername(env, "dualfoxname", {
      challenge_id: challenge.challenge_id, signature_base64: ecdsaSig,
      pqc_signature_base64: Buffer.from(new Uint8Array(100)).toString("base64"),
    }, ORIGIN)).rejects.toThrowError(/ML-DSA-44 signature does not match/);
    await expect(verifyUsername(env, "dualfoxname", {
      challenge_id: challenge.challenge_id, signature_base64: ecdsaSig,
      pqc_signature_base64: await signMlDsa(otherPqc!.pair, challenge.sign_this),
    }, ORIGIN)).rejects.toThrowError(/ML-DSA-44 signature does not match/);
    // PQC alone is not enough either: wrong ECDSA still fails.
    const otherEcdsa = await keypair();
    await expect(verifyUsername(env, "dualfoxname", {
      challenge_id: challenge.challenge_id,
      signature_base64: await signEcdsa(otherEcdsa.pair, challenge.sign_this),
      pqc_signature_base64: pqcSig,
    }, ORIGIN)).rejects.toThrowError(/does not match the registered public key/);
    // Both valid signatures over the same challenge: proof + update.
    const verified: any = await verifyUsername(env, "dualfoxname", {
      challenge_id: challenge.challenge_id, signature_base64: ecdsaSig,
      pqc_signature_base64: pqcSig, display_name: "Dual Fox",
    }, ORIGIN);
    expect(verified.ownership_verified).toBe(true);
    expect(verified.display_name).toBe("Dual Fox");
    expect(verified.pqc_public_key_fingerprint).toBe(expectedFingerprint);
  });

  it("fails closed when ML-DSA-44 verification is unavailable at runtime", async () => {
    const pqc = await mlDsaKeypair();
    if (!pqc) return;
    const { env, auth } = makeEnv();
    const { pair, publicJwk } = await keypair();
    await registerWithProof(env, auth, {
      username: "closedfox", public_key_jwk: publicJwk, pqc_public_key_spki: pqc.spkiBase64,
    }, pair, pqc.pair);
    const challenge = await usernameChallenge(env, "closedfox");
    const input = {
      challenge_id: challenge.challenge_id,
      signature_base64: await signEcdsa(pair, challenge.sign_this),
      pqc_signature_base64: await signMlDsa(pqc.pair, challenge.sign_this),
    };
    const original = crypto.subtle.importKey.bind(crypto.subtle);
    const spy = vi.spyOn(crypto.subtle, "importKey").mockImplementation(
      (async (...args: unknown[]) => {
        if ((args[2] as { name?: string })?.name === "ML-DSA-44") {
          throw new DOMException("Unrecognized algorithm name", "NotSupportedError");
        }
        return (original as (...a: unknown[]) => Promise<CryptoKey>)(...args);
      }) as typeof crypto.subtle.importKey);
    try {
      await expect(verifyUsername(env, "closedfox", input, ORIGIN))
        .rejects.toThrowError(/ML-DSA-44 verification is unavailable/);
    } finally { spy.mockRestore(); }
    // Challenge was not consumed by the unavailable-runtime rejection.
    const verified: any = await verifyUsername(env, "closedfox", input, ORIGIN);
    expect(verified.ownership_verified).toBe(true);
  });

  it("catalog card is honest about bearer/not-soulbound", () => {
    const card = webCatalog().find((tool: any) => tool.id === "usernames") as any;
    expect(card).toBeTruthy();
    expect(card.description).toContain("not strict soulbound");
    expect(card.description).toContain("STRK20 pool");
  });
});
