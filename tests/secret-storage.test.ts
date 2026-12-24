import { describe, expect, it } from "vitest";
import {
  CHANNEL_RECOVERY_ALG, CHANNEL_RECOVERY_KEY_WRAP_ALG, deleteChannelRecoveryKey,
  registerChannelRecoveryKey,
} from "../src/channel-key-recovery";
import {
  cleanupSecretStorage, deleteSecretStorageItem, extendSecretStorageItem,
  fetchSecretStorageEnvelope, listSecretStorageItems, quoteSecretStorage,
  secretStorageExtendCredits, storeSecretStorageItem,
} from "../src/secret-storage";
import {
  decryptVaultSecret, encryptVaultSecret, generateVaultRecipient, vaultFingerprint,
} from "../src/secret-vault-crypto";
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

const auth: AuthContext = {
  accountId: "acct_1", apiKeyId: "key_1", walletAddress: `0x${"a".repeat(64)}`,
  scopes: ["tools:run", "balance:read"], spendingCapCredits: 10000, authMethod: "api_key",
};
const otherAuth: AuthContext = { ...auth, accountId: "acct_2", apiKeyId: "key_2", walletAddress: `0x${"b".repeat(64)}` };
const mainnetAuth: AuthContext = { ...auth, network: "starknet-mainnet" } as AuthContext;

function makeEnv(balance = 500) {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const migration of [
    "0001_init.sql", "0032_account_balances_by_network.sql",
    "0033_ledger_jobs_receipts_by_network.sql", "0035_payment_intents_by_network.sql",
    "0005_security_ops.sql", "0055_channel_key_recovery.sql", "0062_secret_storage.sql",
  ]) {
    db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  }
  const ts = Math.floor(Date.now() / 1000);
  for (const [account, key, wallet] of [["acct_1", "key_1", auth.walletAddress], ["acct_2", "key_2", otherAuth.walletAddress]] as const) {
    db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, ?, 0, 0, ?)")
      .run(account, wallet, balance, ts);
    db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at)
                VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`)
      .run(key, account, "hash_" + key, "ownerz_abcd", JSON.stringify(auth.scopes), 10000, ts + 30 * 86400, ts);
  }
  return { env: { DB: new FakeD1(db) } as unknown as Env, db, ts };
}

async function setupRecovery(env: Env, who: AuthContext = auth) {
  const recipient = await generateVaultRecipient();
  const fingerprint = await vaultFingerprint({ ml_kem_768_public_key: recipient.ml_kem_768_public_key });
  const iv = crypto.getRandomValues(new Uint8Array(12));
  await registerChannelRecoveryKey(env, who, {
    alg: CHANNEL_RECOVERY_ALG,
    public_key: recipient.ml_kem_768_public_key,
    fingerprint,
    wrapped_private_key: {
      v: 1, alg: CHANNEL_RECOVERY_KEY_WRAP_ALG,
      iv: Buffer.from(iv).toString("base64"),
      ciphertext: Buffer.from("wrapped-fixture").toString("base64"),
    },
  });
  return { recipient, fingerprint };
}

const sealPayload = async (recipient: Awaited<ReturnType<typeof generateVaultRecipient>>, payload: unknown) =>
  encryptVaultSecret(payload as Record<string, unknown>,
    { ml_kem_768_public_key: recipient.ml_kem_768_public_key }, "pqc");

describe("secret storage", () => {
  it("quote + store provider key ciphertext-only, unlock fixture decrypts locally", async () => {
    const { env, db } = makeEnv();
    const { recipient } = await setupRecovery(env);
    const payload = { kind: "ownerz_provider_key_v1", provider_id: "openrouter", model: "openrouter/auto", api_key: "sk-or-fixture-secret" };
    const envelope = await sealPayload(recipient, payload);
    const input = {
      kind: "provider_key", label: "OpenRouter key", provider_id: "openrouter",
      retention_days: 30, envelope, not_seed_or_wallet_key: true,
    };
    const quote = await quoteSecretStorage(env, auth, input);
    expect(quote.credits).toBeGreaterThan(0);
    expect(quote.price_basis).toMatch(/size x retention/);
    const stored = await storeSecretStorageItem(env, auth, input);
    expect(stored.credits_charged).toBe(quote.credits);
    expect(JSON.stringify(stored)).not.toContain("sk-or-fixture-secret");
    const row = db.prepare("SELECT envelope, label FROM secret_storage_items WHERE id = ?").get(stored.id) as any;
    expect(String(row.envelope)).not.toContain("sk-or-fixture-secret");
    const fetched = await fetchSecretStorageEnvelope(env, auth, stored.id);
    await expect(decryptVaultSecret(fetched.envelope as any, recipient)).resolves.toEqual(payload);
    const list = await listSecretStorageItems(env, auth);
    expect(list.items).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain("sk-or-fixture-secret");
  });

  it("rejects plaintext fields, seed labels, missing attestation, wrong provider", async () => {
    const { env } = makeEnv();
    const { recipient } = await setupRecovery(env);
    const envelope = await sealPayload(recipient, { kind: "x" });
    const base = { kind: "provider_key", label: "Key", provider_id: "openai", retention_days: 30, envelope, not_seed_or_wallet_key: true };
    await expect(storeSecretStorageItem(env, auth, { ...base, api_key: "sk-plain" })).rejects.toThrow(/never accepts/);
    await expect(storeSecretStorageItem(env, auth, { ...base, label: "my seed phrase" })).rejects.toThrow(/plain name/);
    await expect(storeSecretStorageItem(env, auth, { ...base, not_seed_or_wallet_key: false })).rejects.toThrow(/attestation|Set not_seed/);
    await expect(storeSecretStorageItem(env, auth, { ...base, provider_id: "evil" })).rejects.toThrow(/registered/);
    await expect(storeSecretStorageItem(env, auth, { ...base, envelope: { ...envelope, secret: "x" } })).rejects.toThrow(/plaintext/);
  });

  it("wrong account and wrong network cannot fetch, extend, or delete", async () => {
    const { env } = makeEnv();
    const { recipient } = await setupRecovery(env);
    const envelope = await sealPayload(recipient, { kind: "ownerz_channel_access_v1", access: "chan-fixture" });
    const stored = await storeSecretStorageItem(env, auth, {
      kind: "channel_access", label: "Chat access", retention_days: 30,
      envelope, not_seed_or_wallet_key: true,
    });
    await expect(fetchSecretStorageEnvelope(env, otherAuth, stored.id)).rejects.toThrow(/not found/);
    await expect(fetchSecretStorageEnvelope(env, mainnetAuth, stored.id)).rejects.toThrow(/not found/);
    await expect(extendSecretStorageItem(env, otherAuth, stored.id, { days: 30 })).rejects.toThrow(/not found/);
    await expect(deleteSecretStorageItem(env, otherAuth, stored.id)).rejects.toThrow(/not found/);
    expect((await listSecretStorageItems(env, otherAuth)).items).toHaveLength(0);
  });

  it("envelope sealed to a different recovery key is refused", async () => {
    const { env } = makeEnv();
    await setupRecovery(env);
    const stranger = await generateVaultRecipient();
    const envelope = await sealPayload(stranger, { kind: "x" });
    await expect(storeSecretStorageItem(env, auth, {
      kind: "access", label: "Access", retention_days: 30, envelope, not_seed_or_wallet_key: true,
    })).rejects.toThrow(/different recovery key/);
  });

  it("extend quotes size x retention, charges once, delete clears ciphertext", async () => {
    const { env, db } = makeEnv();
    const { recipient } = await setupRecovery(env);
    const envelope = await sealPayload(recipient, { kind: "agent_profile", name: "fixture" });
    const stored = await storeSecretStorageItem(env, auth, {
      kind: "agent_profile", label: "Profile", retention_days: 30,
      envelope, not_seed_or_wallet_key: true,
    });
    const quote = await extendSecretStorageItem(env, auth, stored.id, { days: 30, quote_only: true });
    expect(quote.credits).toBe(secretStorageExtendCredits(stored.size_bytes, 30));
    const extended = await extendSecretStorageItem(env, auth, stored.id, { days: 30 }) as any;
    expect(extended.new_expires_at).toBe(stored.expires_at + 30 * 86400);
    expect(extended.credits_charged).toBe(quote.credits);
    await deleteSecretStorageItem(env, auth, stored.id);
    const row = db.prepare("SELECT envelope, deleted_at FROM secret_storage_items WHERE id = ?").get(stored.id) as any;
    expect(row.envelope).toBe("{}");
    expect(row.deleted_at).toBeTruthy();
    await expect(fetchSecretStorageEnvelope(env, auth, stored.id)).rejects.toThrow(/not found/);
  });

  it("expiry cleanup clears ciphertext; recovery-key delete removes items", async () => {
    const { env, db, ts } = makeEnv();
    const { recipient } = await setupRecovery(env);
    const envelope = await sealPayload(recipient, { kind: "x" });
    const stored = await storeSecretStorageItem(env, auth, {
      kind: "access", label: "Access", retention_days: 30, envelope, not_seed_or_wallet_key: true,
    });
    db.prepare("UPDATE secret_storage_items SET expires_at = ? WHERE id = ?").run(ts - 10, stored.id);
    await expect(fetchSecretStorageEnvelope(env, auth, stored.id)).rejects.toThrow(/expired/);
    expect(await cleanupSecretStorage(env)).toBe(1);
    const row = db.prepare("SELECT envelope FROM secret_storage_items WHERE id = ?").get(stored.id) as any;
    expect(row.envelope).toBe("{}");

    const envelope2 = await sealPayload(recipient, { kind: "y" });
    await storeSecretStorageItem(env, auth, {
      kind: "access", label: "Access 2", retention_days: 30, envelope: envelope2, not_seed_or_wallet_key: true,
    });
    const deleted = await deleteChannelRecoveryKey(env, auth);
    expect(deleted.secret_storage_deleted).toBeGreaterThanOrEqual(1);
    expect((await listSecretStorageItems(env, auth)).items).toHaveLength(0);
  });
});
