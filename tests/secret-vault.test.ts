import { describe, expect, it } from "vitest";
import {
  VAULT_ALGORITHMS, decryptVaultSecret, encryptVaultSecret, generateVaultRecipient,
  negotiateVaultAlg, rewrapVaultEnvelope,
} from "../src/secret-vault-crypto";
import { quoteSecretVault, secretVaultCredits, validateVaultEnvelope } from "../src/secret-vault";
import { secretVaultPage } from "../src/secret-vault-page";

describe("secret vault crypto (PQC first)", () => {
  it("round-trips PQC-only by default and badges the actual layer", async () => {
    const recipient = await generateVaultRecipient();
    const envelope = await encryptVaultSecret({ value: "sk-test" }, recipient);
    expect(envelope.alg).toBe(VAULT_ALGORITHMS.pqc.id);
    expect(envelope.layer).toBe("pqc");
    expect(envelope.kem_ciphertext).toBeTruthy();
    expect(envelope.ephemeral_x25519_public_key).toBeUndefined();
    expect(JSON.stringify(envelope)).not.toContain("sk-test");
    await expect(decryptVaultSecret(envelope, recipient)).resolves.toEqual({ value: "sk-test" });
  });

  it("hybrid is interop, classical needs explicit opt-in", async () => {
    const recipient = await generateVaultRecipient();
    const hybrid = await encryptVaultSecret({ value: "x" }, recipient, "hybrid");
    expect(hybrid.layer).toBe("hybrid");
    await expect(decryptVaultSecret(hybrid, recipient)).resolves.toEqual({ value: "x" });
    await expect(encryptVaultSecret({ value: "x" }, recipient, "classical"))
      .rejects.toThrow(/explicit opt-in/);
    const classical = await encryptVaultSecret({ value: "x" }, recipient, "classical", { allowClassicalExplicit: true });
    expect(classical.layer).toBe("classical");
    await expect(decryptVaultSecret(classical, recipient)).resolves.toEqual({ value: "x" });
  });

  it("negotiation never silently downgrades", async () => {
    const recipient = await generateVaultRecipient();
    expect(negotiateVaultAlg(recipient)).toBe("pqc");
    expect(negotiateVaultAlg(recipient, { allowHybrid: true })).toBe("hybrid");
    expect(negotiateVaultAlg({ x25519_public_key: recipient.x25519_public_key })).toBeNull();
    expect(negotiateVaultAlg({ x25519_public_key: recipient.x25519_public_key }, { allowClassicalExplicit: true })).toBe("classical");
  });

  it("rewrap migrates DEK to an agent recipient without touching ciphertext", async () => {
    const owner = await generateVaultRecipient();
    const agent = await generateVaultRecipient();
    const envelope = await encryptVaultSecret({ value: "agent-key" }, owner);
    const rewrapped = await rewrapVaultEnvelope(envelope, owner, agent, "pqc");
    expect(rewrapped.ciphertext).toBe(envelope.ciphertext);
    expect(rewrapped.wrapped_dek).not.toBe(envelope.wrapped_dek);
    await expect(decryptVaultSecret(rewrapped, agent)).resolves.toEqual({ value: "agent-key" });
    await expect(decryptVaultSecret(rewrapped, owner)).rejects.toThrow();
  });

  it("tampered envelope fails closed", async () => {
    const recipient = await generateVaultRecipient();
    const envelope = await encryptVaultSecret({ value: "x" }, recipient);
    const bad = { ...envelope, ciphertext: envelope.ciphertext.slice(0, -4) + "AAAA" };
    await expect(decryptVaultSecret(bad, recipient)).rejects.toThrow();
  });
});

describe("secret vault server gate", () => {
  it("rejects alg/policy mismatch and plaintext fields", async () => {
    const recipient = await generateVaultRecipient();
    const classical = await encryptVaultSecret({ value: "x" }, recipient, "classical", { allowClassicalExplicit: true });
    expect(() => validateVaultEnvelope(classical, "pqc")).toThrow(/silent downgrade/);
    expect(() => validateVaultEnvelope({ ...classical, plaintext: "x" }, "classical")).toThrow(/must not contain/);
    expect(validateVaultEnvelope(classical, "classical").layer).toBe("classical");
  });

  it("quotes PQC by default and prices retention", () => {
    expect(quoteSecretVault({}).layer).toBe("pqc");
    // Size x retention: 6 record + 2 per started 4K chars per 30 days.
    expect(secretVaultCredits(30, 2048)).toBe(8);
    expect(secretVaultCredits(90, 2048)).toBe(12);
    expect(secretVaultCredits(365, 2048)).toBe(32);
    expect(secretVaultCredits(30, 16384)).toBe(14);
    expect(secretVaultCredits(30, 65536)).toBe(38);
    expect(secretVaultCredits(365, 65536)).toBe(422);
    expect(() => quoteSecretVault({ policy: "classical" })).toThrow(/explicit/);
  });

  it("vault page badges the actual layer and defaults to PQC", () => {
    const page = secretVaultPage("https://ownerz.naiamstudio.com");
    expect(page).toContain("PQC · ML-KEM-768 (default)");
    expect(page).toContain("Classical · X25519 (explicit opt-in)");
    expect(page).toContain("/assets/secret-vault.js");
    expect(page).toContain("No seeds, no wallet private keys");
  });
});

describe("secret vault CFO P0 caps and cleanup", () => {
  const sqliteSpecifier = "node:sqlite";
  const fsSpecifier = "node:fs";
  const pathSpecifier = "node:path";
  async function makeVaultEnv() {
    const { DatabaseSync } = (await import(sqliteSpecifier)) as any;
    const { readFileSync } = (await import(fsSpecifier)) as any;
    const { join } = (await import(pathSpecifier)) as any;
    const db = new DatabaseSync(":memory:");
    for (const m of ["0001_init.sql", "0032_account_balances_by_network.sql",
      "0033_ledger_jobs_receipts_by_network.sql", "0041_secret_vault.sql"]) {
      db.exec(readFileSync(join((globalThis as any).process.cwd(), "migrations", m), "utf8"));
    }
    const ts = Math.floor(Date.now() / 1000);
    db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES ('acct_1', ?, 500, 0, 0, ?)")
      .run(`0x${"a".repeat(64)}`, ts);
    db.prepare("INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at) VALUES ('key_1','acct_1','hash','ownerz_abcd',?,10000,0,?,?)")
      .run(JSON.stringify(["tools:run"]), ts + 30 * 86400, ts);
    class Stmt {
      private params: unknown[] = [];
      constructor(private sql: string) {}
      bind(...p: unknown[]) { this.params = p; return this; }
      async first() { return db.prepare(this.sql).get(...this.params) ?? null; }
      async all() { return { results: db.prepare(this.sql).all(...this.params) }; }
      async run() { return { meta: { changes: Number(db.prepare(this.sql).run(...this.params).changes) } }; }
    }
    const env = { DB: { prepare: (sql: string) => new Stmt(sql) } } as any;
    const auth = {
      accountId: "acct_1", apiKeyId: "key_1", walletAddress: `0x${"a".repeat(64)}`,
      scopes: ["tools:run"], spendingCapCredits: 10000, authMethod: "api_key",
    } as any;
    return { env, db, auth, ts };
  }

  it("caps live grants per secret and cleanup clears wrapped copies + old audit", async () => {
    const { cleanupSecretVault, requestSecretGrant, storeSecret, SECRET_VAULT } =
      await import("../src/secret-vault");
    const { env, db, auth, ts } = await makeVaultEnv();
    const owner = await generateVaultRecipient();
    const envelope = await encryptVaultSecret({ value: "sk-test" }, owner);
    const stored = await storeSecret(env, auth, {
      envelope, retention_days: 30, not_seed_or_wallet_key: true, display_name: "api",
    }) as any;
    const agent = await generateVaultRecipient();
    for (let i = 0; i < SECRET_VAULT.maxLiveGrantsPerItem; i++) {
      await requestSecretGrant(env, auth, {
        secret_id: stored.secret_id, recipient_public: agent, ttl_seconds: 3600,
      }, "https://ownerz.example");
    }
    await expect(requestSecretGrant(env, auth, {
      secret_id: stored.secret_id, recipient_public: agent, ttl_seconds: 3600,
    }, "https://ownerz.example")).rejects.toMatchObject({ code: "grant_cap_reached" });

    // Expired approved grant with a duplicated envelope + stale audit row.
    db.prepare("UPDATE secret_vault_grants SET status='approved', wrapped_envelope_json=?, expires_at=?")
      .run(JSON.stringify(envelope), ts - 10);
    db.prepare("INSERT INTO secret_vault_audit (id, account_id, network, event, actor, created_at) VALUES ('sva_old','acct_1','starknet-sepolia','stored','api_key',?)")
      .run(ts - SECRET_VAULT.auditTtlSeconds - 10);
    await cleanupSecretVault(env);
    const grants = db.prepare("SELECT status, wrapped_envelope_json, recipient_public_json FROM secret_vault_grants").all() as any[];
    expect(grants.length).toBeGreaterThan(0);
    for (const g of grants) {
      expect(g.status).toBe("expired");
      expect(g.wrapped_envelope_json).toBeNull();
      expect(g.recipient_public_json).toBe("{}");
    }
    expect(db.prepare("SELECT COUNT(*) AS n FROM secret_vault_audit WHERE id='sva_old'").get())
      .toMatchObject({ n: 0 });
  });

  it("store cap rejects at 1 MB accounted without charging", async () => {
    const { storeSecret } = await import("../src/secret-vault");
    const { env, db, auth, ts } = await makeVaultEnv();
    db.prepare(`INSERT INTO secret_vault_items (id, account_id, network, display_name, secret_type, alg, alg_version, layer, envelope_json, byte_size, credits_paid, retention_days, recipient_fingerprint, created_at, expires_at)
      VALUES ('sec_big','acct_1','starknet-sepolia','','api_key','x',1,'pqc','{}',999999,8,30,?,?,?)`)
      .run("a".repeat(32), ts, ts + 30 * 86400);
    const owner = await generateVaultRecipient();
    const envelope = await encryptVaultSecret({ value: "sk-test" }, owner);
    await expect(storeSecret(env, auth, {
      envelope, retention_days: 30, not_seed_or_wallet_key: true,
    })).rejects.toMatchObject({ code: "vault_cap_reached" });
    const bal = db.prepare("SELECT balance_credits FROM accounts WHERE id='acct_1'").get() as any;
    expect(Number(bal.balance_credits)).toBe(500);
  });
});
