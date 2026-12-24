import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  extendHostedMemory, forgetHosted, hostedMemoryCredits, hostedMemoryNotifications,
  hostedMemoryWorstCostUsd, listHostedMemories, quoteHostedMemory, recallHosted, rememberHosted,
} from "../src/hosted-memory";
import { appPage } from "../src/app-page";
import { webCatalog } from "../src/app-catalog";
import type { AuthContext, Env } from "../src/types";
// App/channel clients ship as KV assets (/assets/app.js, /assets/channel.js);
// surface assertions cover page HTML plus the client that runs on it.
const APP_CLIENT_JS = readFileSync(new URL("../src/app-client.js", import.meta.url), "utf8");
const CHANNEL_CLIENT_JS = readFileSync(new URL("../src/channel-client.js", import.meta.url), "utf8");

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
  scopes: ["tools:run", "balance:read"], spendingCapCredits: 10000, authMethod: "api_key",
};

function makeEnv(balance = 200) {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const migration of ["0001_init.sql", "0032_account_balances_by_network.sql", "0033_ledger_jobs_receipts_by_network.sql", "0035_payment_intents_by_network.sql", "0005_security_ops.sql", "0015_hosted_memories.sql"]) {
    db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  }
  const ts = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, ?, 0, 0, ?)")
    .run("acct_1", auth.walletAddress, balance, ts);
  db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at)
              VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`)
    .run("key_1", "acct_1", "hash", "ownerz_abcd", JSON.stringify(auth.scopes), 10000, ts + 30 * 86400, ts);
  const key = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");
  return { env: { DB: new FakeD1(db), RESULT_ENCRYPTION_KEY: key } as unknown as Env, db, ts };
}

describe("hosted encrypted memory", () => {
  it("prices by size x retention far above worst-case storage cost", () => {
    expect(hostedMemoryCredits(500, 30)).toBe(4);
    expect(hostedMemoryCredits(500, 7)).toBe(4);
    expect(hostedMemoryCredits(100_000, 365)).toBe(133);
    const margin = 1 - hostedMemoryWorstCostUsd(100_000, 365) / (hostedMemoryCredits(100_000, 365) / 100);
    expect(margin).toBeGreaterThan(0.999);
    const quote = quoteHostedMemory({ text: "hello", retention_days: 30 });
    expect(quote.quote_credits).toBe(4);
    expect(quote.local_alternative).toContain("free");
    expect(quote.crypto).toContain("not full PQC");
  });

  it("stores ciphertext only, charges once, replay does not recharge, recall decrypts", async () => {
    const { env, db } = makeEnv();
    const stored = await rememberHosted(env, auth, {
      text: "secret launch date", source: "chat", tags: "launch", retention_days: 30, idempotency_key: "m1",
    }) as any;
    expect(stored.credits_charged).toBe(4);
    expect(stored.balance_credits).toBe(196);
    expect(stored.expiring_soon).toBe(false);
    const row = db.prepare("SELECT ciphertext FROM hosted_memories").get() as Record<string, unknown>;
    expect(String(row.ciphertext)).not.toContain("secret launch date");
    expect(String(row.ciphertext)).toContain("AES-256-GCM");
    const replay = await rememberHosted(env, auth, {
      text: "secret launch date", source: "chat", tags: "launch", retention_days: 30, idempotency_key: "m1",
    }) as any;
    expect(replay.already_stored).toBe(true);
    expect(replay.credits_charged).toBe(0);
    await expect(rememberHosted(env, auth, {
      text: "different", retention_days: 30, idempotency_key: "m1",
    })).rejects.toMatchObject({ code: "idempotency_conflict" });
    const recalled = await recallHosted(env, auth, { memory_id: stored.memory_id }) as any;
    expect(recalled.text).toBe("secret launch date");
    expect(recalled.tags).toEqual(["launch"]);
    const balance = db.prepare("SELECT balance_credits FROM accounts WHERE id = 'acct_1'").get() as Record<string, unknown>;
    expect(Number(balance.balance_credits)).toBe(196);
  });

  it("warns before expiry, extends in grace, deletes after grace", async () => {
    const { env, db, ts } = makeEnv();
    const stored = await rememberHosted(env, auth, { text: "expiring note", retention_days: 30 }) as any;
    db.prepare("UPDATE hosted_memories SET expires_at = ?, grace_until = ?").run(ts + 3 * 86400, ts + 10 * 86400);
    const notes = await hostedMemoryNotifications(env, auth);
    expect(notes.count).toBe(1);
    expect(notes.notifications[0].type).toBe("memory_expiring_soon");
    expect(notes.notifications[0].message).toContain("deleted after");
    const list = await listHostedMemories(env, auth);
    expect(list.expiring_soon).toHaveLength(1);
    // Into grace: still extendable, warning escalates.
    db.prepare("UPDATE hosted_memories SET expires_at = ?, grace_until = ?").run(ts - 86400, ts + 6 * 86400);
    const grace = await hostedMemoryNotifications(env, auth);
    expect(grace.notifications[0].type).toBe("memory_in_grace_period");
    const extended = await extendHostedMemory(env, auth, { memory_id: stored.memory_id, days: 30 });
    expect(extended.credits_charged).toBe(4);
    expect(extended.memory!.status).toBe("active");
    expect(extended.memory!.warning).toBeNull();
    // Past grace: deleted on next read, extend refuses.
    db.prepare("UPDATE hosted_memories SET expires_at = ?, grace_until = ?").run(ts - 10 * 86400, ts - 3 * 86400);
    const after = await listHostedMemories(env, auth);
    expect(after.count).toBe(0);
    await expect(extendHostedMemory(env, auth, { memory_id: stored.memory_id, days: 30 }))
      .rejects.toMatchObject({ code: "memory_not_found" });
  });

  it("forget deletes ciphertext; insufficient balance charges nothing", async () => {
    const { env, db } = makeEnv(3);
    await expect(rememberHosted(env, auth, { text: "note", retention_days: 30 }))
      .rejects.toMatchObject({ code: "insufficient_balance" });
    expect(db.prepare("SELECT COUNT(*) AS n FROM hosted_memories").get()).toMatchObject({ n: 0 });
    const { env: env2 } = makeEnv();
    const stored = await rememberHosted(env2, auth, { text: "note", retention_days: 7 }) as any;
    const forgotten = await forgetHosted(env2, auth, { memory_id: stored.memory_id });
    expect(forgotten.forgotten).toBe(stored.memory_id);
    await expect(recallHosted(env2, auth, { memory_id: stored.memory_id }))
      .rejects.toMatchObject({ code: "memory_not_found" });
  });

  it("web catalog card is paid hosted while local remember stays free, with warnings UI", () => {
    const catalog = webCatalog();
    const hosted = catalog.find((t) => t.id === "hosted_memory") as any;
    expect(hosted.baseCredits).toBe(4);
    expect(hosted.execution).toBe("hosted");
    expect(hosted.description).toContain("Local remember stays free");
    const local = catalog.find((t) => t.id === "remember") as any;
    expect(local.baseCredits).toBe(0);
    expect(local.execution).toBe("local");
    const html = appPage("https://ownerz.example") + APP_CLIENT_JS;
    expect(html).toContain("Hosted memories expiring soon");
    expect(html).toContain("/api/hosted-memory/notifications");
    expect(html).toContain("Extend expiring memories +30 days");
    expect(html).toContain("/api/hosted-memory/extend");
  });
});

describe("hosted memory network isolation (CFO P0)", () => {
  it("Sepolia-funded memory is invisible on mainnet; legacy rows are Sepolia-only", async () => {
    const { env, db } = makeEnv();
    const mainnetAuth = { ...auth, network: "starknet-mainnet" } as AuthContext;
    const stored = await rememberHosted(env, auth, {
      text: "sepolia only note", retention_days: 30, idempotency_key: "net-1",
    }) as any;
    expect(stored.network).toBe("starknet-sepolia");
    expect((await listHostedMemories(env, mainnetAuth)).count).toBe(0);
    expect((await hostedMemoryNotifications(env, mainnetAuth)).total_memories).toBe(0);
    await expect(recallHosted(env, mainnetAuth, { memory_id: stored.memory_id }))
      .rejects.toMatchObject({ code: "memory_not_found" });
    await expect(extendHostedMemory(env, mainnetAuth, { memory_id: stored.memory_id, days: 30 }))
      .rejects.toMatchObject({ code: "memory_not_found" });
    await expect(forgetHosted(env, mainnetAuth, { memory_id: stored.memory_id }))
      .rejects.toMatchObject({ code: "memory_not_found" });
    // Same idempotency key on mainnet is not a replay of the Sepolia row:
    // it tries to charge the (empty) mainnet balance instead.
    await expect(rememberHosted(env, mainnetAuth, {
      text: "sepolia only note", retention_days: 30, idempotency_key: "net-1",
    })).rejects.toMatchObject({ code: "insufficient_balance" });
    // Legacy row without a network field: Sepolia-visible, mainnet-blind.
    const row = db.prepare("SELECT ciphertext FROM hosted_memories").get() as Record<string, unknown>;
    const legacy = JSON.parse(String(row.ciphertext));
    delete legacy.network;
    db.prepare("UPDATE hosted_memories SET ciphertext = ?").run(JSON.stringify(legacy));
    expect((await listHostedMemories(env, auth)).count).toBe(1);
    expect((await listHostedMemories(env, mainnetAuth)).count).toBe(0);
    const recalled = await recallHosted(env, auth, { memory_id: stored.memory_id }) as any;
    expect(recalled.text).toBe("sepolia only note");
  });
});
