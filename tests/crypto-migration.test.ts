import { describe, expect, it } from "vitest";
import {
  decryptResult,
  encryptResult,
  fromBase64,
  RESULT_ENVELOPE_IV_MARKER,
  sha256Hex,
  sha512Hex,
  toBase64,
  tokenHashCandidates,
  tokenHashHex,
  type MemoryEnvelope,
} from "../src/crypto";
import { authenticate, issueSessionCredential } from "../src/core";
import { createApiKey } from "../src/security";
import { authenticateSession, createWebSession, revokeWebSession } from "../src/session";
import { buyZorSession, zorSessionStatus } from "../src/zor-sessions";
import type { AuthContext, Env } from "../src/types";

interface DatabaseSyncInstance {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...params: unknown[]): { changes: number | bigint };
    get(...params: unknown[]): Record<string, unknown> | undefined;
    all(...params: unknown[]): Record<string, unknown>[];
  };
}
type DatabaseSyncConstructor = new (path: string) => DatabaseSyncInstance;
declare const process: { cwd(): string };
const { DatabaseSync } = await import("node:sqlite" as string) as { DatabaseSync: DatabaseSyncConstructor };
const { readFileSync } = await import("node:fs" as string) as { readFileSync(path: string, encoding: string): string };
const { join } = await import("node:path" as string) as { join(...parts: string[]): string };

class FakeStatement {
  private params: unknown[] = [];
  constructor(private db: DatabaseSyncInstance, private sql: string) {}
  bind(...params: unknown[]) { this.params = params; return this; }
  async first<T>() { return (this.db.prepare(this.sql).get(...this.params) ?? null) as T | null; }
  async all<T>() { return { results: this.db.prepare(this.sql).all(...this.params) as T[] }; }
  async run() { return { meta: { changes: Number(this.db.prepare(this.sql).run(...this.params).changes) } }; }
}
class FakeD1 {
  constructor(private db: DatabaseSyncInstance) {}
  prepare(sql: string) { return new FakeStatement(this.db, sql); }
  async batch(statements: FakeStatement[]) {
    const results = [];
    for (const statement of statements) results.push(await statement.run());
    return results;
  }
}

const WALLET = `0x${"a".repeat(64)}`;
const MASTER_KEY = toBase64(new Uint8Array(32).fill(7));

function makeEnv() {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const migration of ["0001_init.sql", "0032_account_balances_by_network.sql", "0033_ledger_jobs_receipts_by_network.sql", "0035_payment_intents_by_network.sql", "0005_security_ops.sql", "0009_web_sessions.sql", "0014_zor_sessions.sql", "0023_oauth.sql", "0025_api_key_kinds.sql", "0009_web_sessions.sql", "0034_credentials_by_network.sql"]) {
    db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  }
  const ts = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, 500, 0, 0, ?)")
    .run("acct_1", WALLET, ts);
  const env = { DB: new FakeD1(db), RESULT_ENCRYPTION_KEY: MASTER_KEY } as unknown as Env;
  return { env, db, ts };
}

function insertApiKey(db: DatabaseSyncInstance, ts: number, id: string, keyHash: string) {
  db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at)
              VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`)
    .run(id, "acct_1", keyHash, "ownerz_abcd", JSON.stringify(["tools:run", "balance:read"]), 10000, ts + 30 * 86400, ts);
}

describe("SHA-512 token hashes with legacy SHA-256 dual lookup", () => {
  it("sha512Hex matches the known vector and tokenHashHex is SHA-512", async () => {
    expect(await sha512Hex("abc")).toBe(
      "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f",
    );
    expect(await tokenHashHex("ownerz_example")).toBe(await sha512Hex("ownerz_example"));
    expect(await tokenHashHex("ownerz_example")).toHaveLength(128);
    expect(await tokenHashCandidates("ownerz_example")).toEqual([
      await sha512Hex("ownerz_example"),
      await sha256Hex("ownerz_example"),
    ]);
  });

  it("sign-in mints no API key; new user keys store SHA-512 and authenticate; legacy SHA-256 keys still authenticate", async () => {
    const { env, db, ts } = makeEnv();
    const issued = await issueSessionCredential(env, WALLET) as Record<string, unknown>;
    expect(issued.api_key).toBeUndefined();
    const sessionRow = db.prepare("SELECT key_hash, kind FROM api_keys").get() as Record<string, unknown>;
    expect(sessionRow.kind).toBe("session");
    expect(String(sessionRow.key_hash)).toHaveLength(128);
    const bearer = (token: string) => new Request("https://ownerz.example/api/balance", {
      headers: { authorization: `Bearer ${token}` },
    });
    const created = await createApiKey(env, {
      accountId: "acct_1", apiKeyId: String(issued.key_id), walletAddress: WALLET,
      scopes: ["tools:run", "balance:read"], spendingCapCredits: 10000, authMethod: "session",
    });
    const stored = db.prepare("SELECT key_hash FROM api_keys WHERE id = ?").get(created.key_id) as Record<string, unknown>;
    expect(String(stored.key_hash)).toBe(await sha512Hex(created.api_key));
    expect((await authenticate(env, bearer(created.api_key)))?.accountId).toBe("acct_1");

    const legacyToken = "ownerz_legacykeytoken";
    insertApiKey(db, ts, "key_legacy", await sha256Hex(legacyToken));
    expect((await authenticate(env, bearer(legacyToken)))?.apiKeyId).toBe("key_legacy");
    expect(await authenticate(env, bearer("ownerz_wrong"))).toBeNull();
  });

  it("new web sessions store SHA-512; legacy SHA-256 sessions authenticate and revoke", async () => {
    const { env, db, ts } = makeEnv();
    insertApiKey(db, ts, "key_1", "hash");
    const created = await createWebSession(env, "acct_1", "key_1", WALLET);
    const row = db.prepare("SELECT token_hash FROM web_sessions WHERE id = ?").get(created.sessionId) as Record<string, unknown>;
    expect(String(row.token_hash)).toBe(await sha512Hex(created.token));

    const legacyToken = "ownerz_sess_legacytoken";
    db.prepare(`INSERT INTO web_sessions
        (id, account_id, api_key_id, wallet_address, token_hash, authenticated_at, expires_at, last_seen_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run("sess_legacy", "acct_1", "key_1", WALLET, await sha256Hex(legacyToken), ts, ts + 86400, ts, ts);
    const cookie = (token: string) => new Request("https://ownerz.example/api/balance", {
      headers: { cookie: `ownerz_session=${token}` },
    });
    expect((await authenticateSession(env, cookie(created.token)))?.sessionId).toBe(created.sessionId);
    expect((await authenticateSession(env, cookie(legacyToken)))?.sessionId).toBe("sess_legacy");
    expect(await revokeWebSession(env, cookie(legacyToken))).toBe(true);
    expect(await authenticateSession(env, cookie(legacyToken))).toBeNull();
  });

  it("ZOR sessions store SHA-512; legacy SHA-256 ZOR tokens still resolve", async () => {
    const { env, db, ts } = makeEnv();
    insertApiKey(db, ts, "key_1", "hash");
    const auth: AuthContext = {
      accountId: "acct_1", apiKeyId: "key_1", walletAddress: WALLET,
      scopes: ["tools:run", "balance:read"], spendingCapCredits: 10000, authMethod: "api_key",
    };
    // Slice 0.6: new packs are mainnet-only; seed a prepaid session
    // the way buyZorSession stored it (SHA-512 token hash only).
    await expect(buyZorSession(env, auth, { minutes: 10 }))
      .rejects.toMatchObject({ code: "tool_unavailable_on_network" });
    const seededToken = "zor_sess_seeded_prepaid_session_token";
    db.prepare(`INSERT INTO zor_sessions
        (id, account_id, api_key_id, token_hash, pack_minutes, credits, requests_cap, bytes_cap, starts_at, expires_at, created_at)
       VALUES (?, ?, ?, ?, 10, 15, 60, 25000000, ?, ?, ?)`)
      .run("zor_seeded", "acct_1", "key_1", await sha512Hex(seededToken), ts, ts + 600, ts);
    const row = db.prepare("SELECT token_hash FROM zor_sessions WHERE id = ?").get("zor_seeded") as Record<string, unknown>;
    expect(String(row.token_hash)).toBe(await sha512Hex(seededToken));
    expect((await zorSessionStatus(env, auth, seededToken)).session?.session_id).toBe("zor_seeded");

    const legacyToken = "zor_sess_legacytoken";
    db.prepare(`INSERT INTO zor_sessions
        (id, account_id, api_key_id, token_hash, pack_minutes, credits, requests_cap, bytes_cap, starts_at, expires_at, created_at)
       VALUES (?, ?, ?, ?, 10, 15, 60, 25000000, ?, ?, ?)`)
      .run("zor_legacy", "acct_1", "key_1", await sha256Hex(legacyToken), ts, ts + 600, ts);
    expect((await zorSessionStatus(env, auth, legacyToken)).session?.session_id).toBe("zor_legacy");
  });
});

describe("encryptResult hybrid envelope migration", () => {
  const env = { RESULT_ENCRYPTION_KEY: MASTER_KEY } as unknown as Env;

  it("stores a base64 MemoryEnvelope JSON in ciphertext with the iv marker and round-trips", async () => {
    const value = { secret: "top-up-secret", intent_id: "pay_1", nested: [1, 2, 3] };
    const encrypted = await encryptResult(env, value);
    expect(encrypted.iv).toBe(RESULT_ENVELOPE_IV_MARKER);
    expect(encrypted.ciphertext).not.toContain("top-up-secret");
    const envelope = JSON.parse(new TextDecoder().decode(fromBase64(encrypted.ciphertext))) as MemoryEnvelope;
    expect([1, 2]).toContain(envelope.v);
    if (envelope.v === 2) expect(envelope.wrap_alg).toBe("ML-KEM-768+AES-256-GCM-HKDF");
    expect(envelope.wrapped_dek).toBeTruthy();
    await expect(decryptResult(env, encrypted.ciphertext, encrypted.iv)).resolves.toEqual(value);
  });

  it("still decrypts legacy bare AES-256-GCM rows (real base64 IV)", async () => {
    const value = { email: "user@example.com" };
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await crypto.subtle.importKey("raw", fromBase64(MASTER_KEY) as BufferSource, "AES-GCM", false, ["encrypt"]);
    const ciphertext = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(value)),
    );
    await expect(decryptResult(env, toBase64(new Uint8Array(ciphertext)), toBase64(iv))).resolves.toEqual(value);
  });

  it("rejects a tampered envelope ciphertext", async () => {
    const encrypted = await encryptResult(env, { secret: "x" });
    const envelope = JSON.parse(new TextDecoder().decode(fromBase64(encrypted.ciphertext))) as MemoryEnvelope;
    envelope.ciphertext = toBase64(new Uint8Array(32).fill(9));
    const tampered = toBase64(new TextEncoder().encode(JSON.stringify(envelope)));
    await expect(decryptResult(env, tampered, encrypted.iv)).rejects.toThrow();
  });
});
