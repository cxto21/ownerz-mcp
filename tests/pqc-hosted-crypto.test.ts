import { describe, expect, it } from "vitest";
import {
  decryptEnvelope, decryptResult, encryptEnvelope, encryptResult, fromBase64,
  masterKeyBytes, randomToken, sha256Hex, sha512Hex, timingSafeEqual, toBase64,
  type MemoryEnvelope,
} from "../src/crypto";
import {
  HOSTED_MEMORY, extendHostedMemory, listHostedMemories, recallHosted, rememberHosted,
} from "../src/hosted-memory";
import type { AuthContext, Env } from "../src/types";

// Slice E/C negative vectors + known-answer fixtures for the PQC layer.
// ML-DSA-44 signing in Web Crypto is hedged (randomized), so the golden
// fixture is the deterministic public key for a fixed seed (SHA-512 of
// SPKI) plus verify/tamper behavior, not a fixed signature.

const env = { RESULT_ENCRYPTION_KEY: toBase64(new Uint8Array(32).fill(7)) } as unknown as Env;
const subtle = crypto.subtle as SubtleCrypto & {
  encapsulateBits?: unknown; decapsulateBits?: unknown; getPublicKey?: unknown;
};
const hasPqc = Boolean(subtle.encapsulateBits && subtle.decapsulateBits && subtle.getPublicKey);

const flipFirstChar = (b64: string) => (b64[0] === "A" ? "B" : "A") + b64.slice(1);

describe("envelope negative vectors (fail closed)", () => {
  it("round-trips, then rejects every tampered field", async () => {
    const envelope = await encryptEnvelope(env, { secret: "memory" });
    await expect(decryptEnvelope(env, envelope)).resolves.toEqual({ secret: "memory" });
    const tampered: MemoryEnvelope[] = [
      { ...envelope, ciphertext: flipFirstChar(envelope.ciphertext) },
      { ...envelope, wrapped_dek: flipFirstChar(envelope.wrapped_dek) },
      { ...envelope, iv: flipFirstChar(envelope.iv) },
      { ...envelope, wrap_iv: flipFirstChar(envelope.wrap_iv) },
      ...(envelope.kem_ciphertext
        ? [{ ...envelope, kem_ciphertext: flipFirstChar(envelope.kem_ciphertext) }]
        : []),
    ];
    for (const bad of tampered) await expect(decryptEnvelope(env, bad)).rejects.toThrow();
  });

  it("rejects wrong version, wrap algorithm, and field lengths", async () => {
    const envelope = await encryptEnvelope(env, { a: 1 });
    const bad = [
      { ...envelope, v: 3 },
      { ...envelope, alg: "AES-128-GCM" },
      { ...envelope, wrap_alg: envelope.v === 2 ? "AES-256-GCM" : "ML-KEM-768+AES-256-GCM-HKDF" },
      { ...envelope, iv: toBase64(new Uint8Array(16)) },
      { ...envelope, wrap_iv: toBase64(new Uint8Array(11)) },
      { ...envelope, wrapped_dek: toBase64(new Uint8Array(32)) },
      { ...envelope, ciphertext: "A".repeat(33_554_433) },
      { ...envelope, ciphertext: "not base64!!" },
      { ...envelope, kem_ciphertext: toBase64(new Uint8Array(100)) },
      null, "envelope", [], { v: 1 },
    ] as unknown as MemoryEnvelope[];
    for (const candidate of bad) await expect(decryptEnvelope(env, candidate)).rejects.toThrow();
  });

  it("decryptResult rejects corrupt rows and wrong-length legacy IVs", async () => {
    const stored = await encryptResult(env, { ok: true });
    await expect(decryptResult(env, stored.ciphertext, stored.iv)).resolves.toEqual({ ok: true });
    await expect(decryptResult(env, "!!!", stored.iv)).rejects.toThrow();
    await expect(decryptResult(env, toBase64(new TextEncoder().encode("{nope")), stored.iv)).rejects.toThrow();
    await expect(decryptResult(env, stored.ciphertext, toBase64(new Uint8Array(16)))).rejects.toThrow();
    await expect(decryptResult(env, "A".repeat(33_554_433 + 4097), stored.iv)).rejects.toThrow();
  });

  it("master key must be exactly 32 bytes; token/compare bounds hold", () => {
    expect(masterKeyBytes(env)).toHaveLength(32);
    for (const key of [toBase64(new Uint8Array(16)), toBase64(new Uint8Array(64)), "A".repeat(5000), ""]) {
      expect(() => masterKeyBytes({ RESULT_ENCRYPTION_KEY: key } as unknown as Env)).toThrow();
    }
    expect(timingSafeEqual("abc", "abc")).toBe(true);
    expect(timingSafeEqual("abc", "abd")).toBe(false);
    expect(timingSafeEqual("abc", "abcd")).toBe(false);
    expect(timingSafeEqual(undefined as never, "abc")).toBe(false);
    expect(() => randomToken(5)).toThrow();
    expect(() => randomToken(65)).toThrow();
    expect(() => randomToken(Number.NaN)).toThrow();
    expect(fromBase64(randomToken(32))).toHaveLength(32);
  });
});

describe.skipIf(!hasPqc)("ML-KEM-768 / ML-DSA-44 known-answer fixtures", () => {
  it("ML-DSA-44: fixed seed yields the golden public key; tamper fails", async () => {
    const privateKey = await (crypto.subtle.importKey as (...a: unknown[]) => Promise<CryptoKey>)(
      "raw-seed", new Uint8Array(32).fill(9), { name: "ML-DSA-44" }, true, ["sign"]);
    const publicKey = await (subtle as never as {
      getPublicKey(k: CryptoKey, u: string[]): Promise<CryptoKey>;
    }).getPublicKey(privateKey, ["verify"]);
    const spki = new Uint8Array(await crypto.subtle.exportKey("spki", publicKey));
    expect(spki).toHaveLength(1334);
    expect(await sha512Hex(spki)).toBe(
      "807bfe58c70cea2edd7eba12c915922e75adce6ec4db659a087211ed908850028c96d34f56d0b8bfac0b21c7a46b1e30b031bf119496cffea6fe3e21b53a9ae8");
    const message = new TextEncoder().encode("ownerz-kat-v1");
    const signature = new Uint8Array(await crypto.subtle.sign(
      { name: "ML-DSA-44" } as AlgorithmIdentifier, privateKey, message as BufferSource));
    expect(signature).toHaveLength(2420);
    const verify = (sig: Uint8Array, msg: Uint8Array) => crypto.subtle.verify(
      { name: "ML-DSA-44" } as AlgorithmIdentifier, publicKey, sig as BufferSource, msg as BufferSource);
    await expect(verify(signature, message)).resolves.toBe(true);
    const tampered = Uint8Array.from(signature); tampered[0] ^= 1;
    await expect(verify(tampered, message)).resolves.toBe(false);
    await expect(verify(signature, new TextEncoder().encode("ownerz-kat-v2"))).resolves.toBe(false);
    await expect(verify(signature.slice(0, 2419), message)).resolves.toBe(false);
    await expect((crypto.subtle.importKey as (...a: unknown[]) => Promise<CryptoKey>)(
      "raw-seed", new Uint8Array(31), { name: "ML-DSA-44" }, true, ["sign"])).rejects.toThrow();
  });

  it("ML-KEM-768: fixed seed yields the golden public key; decaps matches, tamper implicitly rejects", async () => {
    const privateKey = await (crypto.subtle.importKey as (...a: unknown[]) => Promise<CryptoKey>)(
      "raw-seed", new Uint8Array(64).fill(3), { name: "ML-KEM-768" }, true, ["decapsulateBits"]);
    const publicKey = await (subtle as never as {
      getPublicKey(k: CryptoKey, u: string[]): Promise<CryptoKey>;
    }).getPublicKey(privateKey, ["encapsulateBits"]);
    const spki = new Uint8Array(await crypto.subtle.exportKey("spki", publicKey));
    expect(spki).toHaveLength(1206);
    expect(await sha512Hex(spki)).toBe(
      "1b1e44fe8bf8a650a88dbd58f8ee5d1f1de24088585573b2151863b025edf173830a6ff8ef530d309fd68b3adbcf708bee0cf7c321f4473b2b70aaa731e599ef");
    const kem = subtle as never as {
      encapsulateBits(a: unknown, k: CryptoKey): Promise<{ sharedKey: ArrayBuffer; ciphertext: ArrayBuffer }>;
      decapsulateBits(a: unknown, k: CryptoKey, c: BufferSource): Promise<ArrayBuffer>;
    };
    const { sharedKey, ciphertext } = await kem.encapsulateBits({ name: "ML-KEM-768" }, publicKey);
    expect(ciphertext.byteLength).toBe(1088);
    expect(sharedKey.byteLength).toBe(32);
    const decapsulated = await kem.decapsulateBits({ name: "ML-KEM-768" }, privateKey, ciphertext);
    expect(new Uint8Array(decapsulated)).toEqual(new Uint8Array(sharedKey));
    // Implicit rejection: tampered ciphertext decapsulates to a different
    // secret (the envelope AES-GCM tag then fails), never the real one.
    const bad = new Uint8Array(ciphertext); bad[0] ^= 1;
    const rejected = await kem.decapsulateBits({ name: "ML-KEM-768" }, privateKey, bad);
    expect(new Uint8Array(rejected)).not.toEqual(new Uint8Array(sharedKey));
    await expect(kem.decapsulateBits({ name: "ML-KEM-768" }, privateKey, new Uint8Array(1087))).rejects.toThrow();
    await expect((crypto.subtle.importKey as (...a: unknown[]) => Promise<CryptoKey>)(
      "raw-seed", new Uint8Array(32), { name: "ML-KEM-768" }, true, ["decapsulateBits"])).rejects.toThrow();
  });
});

// --- hosted-memory atomic caps / corrupt rows (real SQLite via node:sqlite)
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
const auth: AuthContext = {
  accountId: "acct_1", apiKeyId: "key_1", walletAddress: `0x${"a".repeat(64)}`,
  scopes: ["tools:run", "balance:read"], spendingCapCredits: 100000, authMethod: "api_key",
};
function makeEnv(balance = 100000) {
  const db = new DatabaseSync(":memory:");
  for (const migration of ["0001_init.sql", "0032_account_balances_by_network.sql", "0033_ledger_jobs_receipts_by_network.sql", "0035_payment_intents_by_network.sql", "0005_security_ops.sql", "0015_hosted_memories.sql"]) {
    db.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
  }
  const ts = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, ?, 0, 0, ?)")
    .run("acct_1", auth.walletAddress, balance, ts);
  db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at)
              VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`)
    .run("key_1", "acct_1", "hash", "ownerz_abcd", JSON.stringify(auth.scopes), 100000, ts + 30 * 86400, ts);
  const key = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");
  return { env: { DB: new FakeD1(db), RESULT_ENCRYPTION_KEY: key } as unknown as Env, db, ts };
}
const balance = (db: DatabaseSyncInstance) =>
  Number((db.prepare("SELECT balance_credits FROM accounts WHERE id = 'acct_1'").get() as Record<string, unknown>).balance_credits);

describe("hosted memory atomic caps and corrupt rows", () => {
  it("byte cap is enforced atomically at insert with refund, no overshoot", async () => {
    const { env: e, db, ts } = makeEnv();
    // Seed rows just under the byte cap directly (bypassing remember).
    db.prepare(`INSERT INTO hosted_memories (id, account_id, ciphertext, iv, envelope_version, byte_size, credits_paid, retention_days, created_at, expires_at, grace_until)
                VALUES ('mem_seed', 'acct_1', '{}', 'x', 1, ?, 4, 30, ?, ?, ?)`)
      .run(HOSTED_MEMORY.maxAccountBytes - 10, ts, ts + 86400, ts + 2 * 86400);
    const before = balance(db);
    await expect(rememberHosted(e, auth, { text: "x".repeat(100), retention_days: 30 }))
      .rejects.toMatchObject({ code: "hosted_memory_cap_reached" });
    expect(balance(db)).toBe(before);
    expect(db.prepare("SELECT COUNT(*) AS n FROM hosted_memories").get()).toMatchObject({ n: 1 });
  });

  it("new idempotency commitment is SHA-512; legacy SHA-256 rows still replay, changed input conflicts", async () => {
    const { env: e, db } = makeEnv();
    const stored = await rememberHosted(e, auth, { text: "note", retention_days: 30, idempotency_key: "k1" }) as { memory_id: string };
    const row = db.prepare("SELECT ciphertext FROM hosted_memories WHERE id = ?").get(stored.memory_id) as Record<string, unknown>;
    const parsed = JSON.parse(String(row.ciphertext)) as { input_hash: string };
    expect(parsed.input_hash).toHaveLength(128);
    // Downgrade the stored commitment to the legacy form and replay.
    const payload = { text: "note", source: "", tags: [] as string[] };
    parsed.input_hash = await sha256Hex(JSON.stringify({ payload, days: 30 }));
    db.prepare("UPDATE hosted_memories SET ciphertext = ? WHERE id = ?").run(JSON.stringify(parsed), stored.memory_id);
    const replay = await rememberHosted(e, auth, { text: "note", retention_days: 30, idempotency_key: "k1" }) as { already_stored?: boolean };
    expect(replay.already_stored).toBe(true);
    await expect(rememberHosted(e, auth, { text: "other", retention_days: 30, idempotency_key: "k1" }))
      .rejects.toMatchObject({ code: "idempotency_conflict" });
    await expect(rememberHosted(e, auth, { text: "note", retention_days: 30, idempotency_key: "k".repeat(129) }))
      .rejects.toMatchObject({ code: "invalid_input" });
  });

  it("corrupt rows fail closed cleanly; search marks them unavailable instead of dying", async () => {
    const { env: e, db } = makeEnv();
    const good = await rememberHosted(e, auth, { text: "findable note", retention_days: 30 }) as { memory_id: string };
    const bad = await rememberHosted(e, auth, { text: "broken note", retention_days: 30 }) as { memory_id: string };
    db.prepare("UPDATE hosted_memories SET ciphertext = 'not json' WHERE id = ?").run(bad.memory_id);
    await expect(recallHosted(e, auth, { memory_id: bad.memory_id }))
      .rejects.toMatchObject({ code: "hosted_memory_corrupt" });
    const list = await listHostedMemories(e, auth, { query: "findable" }) as { memories: Array<Record<string, unknown>> };
    expect(list.memories.some((m) => m.memory_id === good.memory_id && m.text === "findable note")).toBe(true);
    expect(list.memories.some((m) => m.memory_id === bad.memory_id && m.unavailable === true)).toBe(true);
    await expect(listHostedMemories(e, auth, { query: "q".repeat(1001) }))
      .rejects.toMatchObject({ code: "invalid_input" });
  });

  it("sequential extends stack from stored expiry; corrupt byte_size refuses before charging", async () => {
    const { env: e, db } = makeEnv();
    const stored = await rememberHosted(e, auth, { text: "extend me", retention_days: 30 }) as { memory_id: string; expires_at: number };
    const first = await extendHostedMemory(e, auth, { memory_id: stored.memory_id, days: 30 });
    const second = await extendHostedMemory(e, auth, { memory_id: stored.memory_id, days: 30 });
    expect(second.memory!.expires_at).toBe(first.memory!.expires_at + 30 * 86400);
    expect(second.memory!.extended_count).toBe(2);
    db.prepare("UPDATE hosted_memories SET byte_size = -5 WHERE id = ?").run(stored.memory_id);
    const before = balance(db);
    await expect(extendHostedMemory(e, auth, { memory_id: stored.memory_id, days: 30 }))
      .rejects.toMatchObject({ code: "hosted_memory_corrupt" });
    expect(balance(db)).toBe(before);
  });

  it("bounded inputs: object text, huge tag arrays, object retention rejected/truncated safely", async () => {
    const { env: e } = makeEnv();
    await expect(rememberHosted(e, auth, { text: { evil: true }, retention_days: 30 }))
      .rejects.toMatchObject({ code: "invalid_input" });
    await expect(rememberHosted(e, auth, { text: "ok", retention_days: [30] }))
      .rejects.toMatchObject({ code: "invalid_retention" });
    const stored = await rememberHosted(e, auth, {
      text: "tagged", retention_days: 30, tags: Array.from({ length: 5000 }, (_, i) => `t${i}`),
    }) as { memory_id: string };
    const recalled = await recallHosted(e, auth, { memory_id: stored.memory_id }) as { tags: string[] };
    expect(recalled.tags).toHaveLength(20);
  });
});
