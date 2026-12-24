import { describe, expect, it } from "vitest";
import {
  assertOperationEnabled,
  cleanupExpiredSecurityData,
  clientIp,
  privacyHashHex,
  confirmAccountDeletion,
  consumeRateLimit,
  createApiKey,
  RATE_LIMIT_POLICIES,
  listApiKeys,
  recordAuditEvent,
  requestAccountDeletion,
  revokeApiKey,
  rotateApiKey,
  sanitizeAuditMetadata,
  setOperationalBlock,
  validateExportPayload,
  validateSecurityConfig,
  type SecurityEnv,
} from "../src/security";
import type { AuthContext } from "../src/types";

// Node's built-in SQLite is used only as a D1-shaped test double. The Worker
// itself uses Cloudflare D1 and does not depend on node:sqlite. Dynamic
// specifiers keep this test typechecking without adding Node types to the
// Worker package.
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

const sqliteSpecifier = "node:sqlite";
const fsSpecifier = "node:fs";
const pathSpecifier = "node:path";
const { DatabaseSync } = await import(sqliteSpecifier) as { DatabaseSync: DatabaseSyncConstructor };
const { readFileSync } = await import(fsSpecifier) as { readFileSync(path: string, encoding: string): string };
const { join } = await import(pathSpecifier) as { join(...parts: string[]): string };

class FakeStatement {
  private params: unknown[] = [];
  constructor(private db: DatabaseSyncInstance, private sql: string) {}
  bind(...params: unknown[]) {
    this.params = params;
    return this;
  }
  async first<T>() {
    return (this.db.prepare(this.sql).get(...this.params) ?? null) as T | null;
  }
  async all<T>() {
    return { results: this.db.prepare(this.sql).all(...this.params) as T[] };
  }
  async run() {
    const result = this.db.prepare(this.sql).run(...this.params);
    return { meta: { changes: Number(result.changes) } };
  }
}

class FakeD1 {
  constructor(private db: DatabaseSyncInstance) {}
  prepare(sql: string) {
    return new FakeStatement(this.db, sql);
  }
  async batch(statements: FakeStatement[]) {
    this.db.exec("BEGIN");
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      this.db.exec("COMMIT");
      return results;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}

function makeEnv(): { env: SecurityEnv; db: DatabaseSyncInstance; auth: AuthContext } {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const migration of ["0001_init.sql", "0032_account_balances_by_network.sql", "0033_ledger_jobs_receipts_by_network.sql", "0035_payment_intents_by_network.sql", "0002_proton.sql", "0003_trial_keys.sql", "0005_security_ops.sql", "0009_web_sessions.sql", "0023_oauth.sql", "0025_api_key_kinds.sql", "0009_web_sessions.sql", "0034_credentials_by_network.sql"]) {
    db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  }
  const timestamp = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run("acct_1", "0xabc", 25, 0, 6, timestamp);
  db.prepare(`INSERT INTO api_keys
      (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run("key_1", "acct_1", "hash-one", "ownerz_abcd", JSON.stringify(["catalog:read", "tools:run", "balance:read"]), 100, 6, timestamp + 86400, timestamp);
  db.prepare(`INSERT INTO api_keys
      (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run("key_2", "acct_1", "hash-two", "ownerz_efgh", JSON.stringify(["balance:read"]), 10, 0, timestamp + 86400, timestamp);

  const env = {
    DB: new FakeD1(db),
    KV: {},
    STARKNET_RPC_URL: "https://example.invalid/rpc",
    STARKNET_CHAIN_ID: "SN_SEPOLIA",
    USDC_ADDRESS: `0x${"1".repeat(64)}`,
    CHECKOUT_CONTRACT_ADDRESS: "",
    BENEFICIARY_ADDRESS: "",
    RESULT_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    RECEIPT_PRIVATE_KEY_JWK: JSON.stringify({ kty: "OKP", crv: "Ed25519", x: "public", d: "private" }),
    RECEIPT_PUBLIC_KEY_JWK: JSON.stringify({ kty: "OKP", crv: "Ed25519", x: "public" }),
  } as unknown as SecurityEnv;
  const auth: AuthContext = {
    accountId: "acct_1",
    apiKeyId: "key_1",
    walletAddress: "0xabc",
    scopes: ["catalog:read", "tools:run", "balance:read"],
    spendingCapCredits: 100,
  };
  return { env, db, auth };
}

describe("security rate limits and audit", () => {
  it("channel polling cannot starve payment creation (separate buckets)", () => {
    // Chat polls every 2.5s = 24/min; its bucket must absorb that alone.
    expect(RATE_LIMIT_POLICIES.channel_poll_per_ip.limit).toBeGreaterThanOrEqual(120);
    expect(RATE_LIMIT_POLICIES.channel_poll_per_ip.windowSeconds).toBe(60);
    const scopes = new Set([
      RATE_LIMIT_POLICIES.channel_poll_per_ip.scope,
      RATE_LIMIT_POLICIES.channel_post_per_ip.scope,
      RATE_LIMIT_POLICIES.channel_file_per_ip.scope,
      RATE_LIMIT_POLICIES.channel_payment_per_account.scope,
      RATE_LIMIT_POLICIES.payment_link_per_ip.scope,
      RATE_LIMIT_POLICIES.topup_per_account.scope,
    ]);
    expect(scopes.size).toBe(6);
  });
  it("atomically limits a hashed subject and resets by window", async () => {
    const { env, db } = makeEnv();
    const input = { scope: "run:account", subject: "acct_1", limit: 2, windowSeconds: 60, now: 120 };
    await expect(consumeRateLimit(env, input)).resolves.toMatchObject({ allowed: true, remaining: 1 });
    await expect(consumeRateLimit(env, input)).resolves.toMatchObject({ allowed: true, remaining: 0 });
    await expect(consumeRateLimit(env, input)).resolves.toMatchObject({ allowed: false, retry_after_seconds: 60 });
    await expect(consumeRateLimit(env, { ...input, now: 180 })).resolves.toMatchObject({ allowed: true, remaining: 1 });
    const stored = db.prepare("SELECT subject_hash FROM rate_limit_buckets LIMIT 1").get() as { subject_hash: string };
    expect(stored.subject_hash).not.toContain("acct_1");
    expect(stored.subject_hash).toMatch(/^hmac512v1:[0-9a-f]{128}$/);
  });

  it("allowlists audit metadata and drops content or credentials", async () => {
    expect(sanitizeAuditMetadata({
      tool_id: "redact_pii",
      content: "secret file text",
      email: "person@example.com",
      key_id: "ownerz_12345678901234567890",
      credits: 6,
    })).toEqual({ tool_id: "redact_pii", credits: 6 });

    const { env, db } = makeEnv();
    await recordAuditEvent(env, {
      accountId: "acct_1",
      actorType: "account",
      eventType: "tool.completed",
      outcome: "completed",
      subject: "person@example.com",
      metadata: { tool_id: "redact_pii", content: "never store this" },
    });
    const row = db.prepare("SELECT subject_hash, metadata_json FROM security_audit_events").get() as Record<string, string>;
    expect(row.subject_hash).not.toContain("person@example.com");
    expect(row.metadata_json).not.toContain("never store this");
  });
});

describe("operational controls and config", () => {
  it("blocks operations through D1 flags and environment kill switch", async () => {
    const { env } = makeEnv();
    await setOperationalBlock(env, {
      operation: "tool_execution",
      blocked: true,
      reasonCode: "incident_response",
      actorSubject: "operator-one",
    });
    await expect(assertOperationEnabled(env, "tool_execution")).rejects.toMatchObject({ code: "operation_disabled", status: 503 });
    await expect(assertOperationEnabled(env, "quote")).resolves.toBeUndefined();
    env.OWNERZ_KILL_SWITCH = "true";
    await expect(assertOperationEnabled(env, "quote")).rejects.toMatchObject({ code: "operation_disabled" });
  });

  it("reports config problems without exposing secret values", () => {
    const { env } = makeEnv();
    const report = validateSecurityConfig(env, { production: true, requirePayments: true });
    expect(report.ok).toBe(false);
    expect(report.errors).toContain("checkout_contract_not_configured");
    expect(report.errors).toContain("beneficiary_address_not_configured");
    expect(report.checks.checkout_contract_address).toBe(false);
    expect(report.checks.payments_enabled).toBe(false);
    expect(JSON.stringify(report)).not.toContain('"private"');
    expect(JSON.stringify(report)).not.toContain(env.RESULT_ENCRYPTION_KEY);
  });
});

describe("API key lifecycle", () => {
  it("lists without hashes, revokes idempotently, and rotates without broadening authority", async () => {
    const { env, auth: bearerAuth } = makeEnv();
    const auth = { ...bearerAuth, authMethod: "session" as const };
    const listed = await listApiKeys(env, auth);
    expect(JSON.stringify(listed)).not.toContain("hash-one");
    expect(listed.api_keys).toHaveLength(2);

    await expect(revokeApiKey(env, auth, "key_1")).rejects.toMatchObject({ code: "current_key_confirmation_required" });
    await expect(revokeApiKey(env, auth, "key_2")).resolves.toMatchObject({ status: "revoked" });
    await expect(revokeApiKey(env, auth, "key_2")).resolves.toMatchObject({ status: "already_revoked" });

    await expect(rotateApiKey(env, auth, "key_1", { scopes: ["tools:run", "topup:create"] }))
      .rejects.toMatchObject({ code: "scope_broadening_not_allowed" });
    await expect(rotateApiKey(env, auth, "key_1", { spendingCapCredits: 101 }))
      .rejects.toMatchObject({ code: "spending_cap_broadening_not_allowed" });

    const rotated = await rotateApiKey(env, auth, "key_1", { scopes: ["tools:run"], spendingCapCredits: 50 });
    expect(rotated.api_key).toMatch(/^ownerz_/);
    expect(rotated.spent_credits).toBe(6);
    expect(rotated.previous_key_status).toBe("revoked");
    const after = await listApiKeys(env, auth);
    expect(after.api_keys.find((key) => key.key_id === "key_1")?.status).toBe("revoked");
    expect(after.api_keys.find((key) => key.key_id === rotated.key_id)?.status).toBe("active");
  });
});

describe("API key creation from wallet session", () => {
  it("creates a masked-listable key once, without broadening authority", async () => {
    const { env, auth } = makeEnv();
    await expect(createApiKey(env, auth)).rejects.toMatchObject({ code: "wallet_session_required" });
    const sessionAuth = { ...auth, authMethod: "session" as const };
    await expect(createApiKey(env, sessionAuth, { scopes: ["topup:create"] }))
      .rejects.toMatchObject({ code: "scope_broadening_not_allowed" });
    await expect(createApiKey(env, sessionAuth, { spendingCapCredits: 101 }))
      .rejects.toMatchObject({ code: "spending_cap_broadening_not_allowed" });
    const created = await createApiKey(env, sessionAuth);
    expect(created.api_key).toMatch(/^ownerz_/);
    expect(created.key_prefix).toBe(created.api_key.slice(0, 11));
    const listed = await listApiKeys(env, sessionAuth);
    expect(listed.api_keys.find((key) => key.key_id === created.key_id)).toMatchObject({
      key_prefix: created.key_prefix,
      status: "active",
      spending_cap_credits: 100,
    });
    expect(JSON.stringify(listed)).not.toContain(created.api_key);
  });
});

describe("export and deletion safeguards", () => {
  it("allows receipt signatures but blocks credentials and content in exports", () => {
    expect(validateExportPayload({ receipts: [{ signature: "receipt-signature" }] })).toEqual({ ok: true, violations: [] });
    expect(validateExportPayload({
      account: { email: "person@example.com" },
      jobs: [{ result_ciphertext: "ciphertext" }],
      signature: "wallet-signature",
    }).violations).toEqual(["account.email", "jobs[0].result_ciphertext", "signature"]);
  });

  it("requires export acknowledgement and forfeit confirmation, then anonymizes the account", async () => {
    const { env, db, auth } = makeEnv();
    await expect(requestAccountDeletion(env, auth, { confirmation: "DELETE", exportAcknowledged: false }))
      .rejects.toMatchObject({ code: "export_acknowledgement_required" });
    await expect(requestAccountDeletion(env, auth, { confirmation: "DELETE", exportAcknowledged: true }))
      .rejects.toMatchObject({ code: "account_deletion_blocked" });

    const requested = await requestAccountDeletion(env, auth, {
      confirmation: "DELETE",
      exportAcknowledged: true,
      forfeitCredits: true,
    });
    await expect(confirmAccountDeletion(env, auth, { confirmationToken: requested.confirmation_token }))
      .resolves.toMatchObject({ status: "deleted" });

    const account = db.prepare("SELECT wallet_address, balance_credits, deleted_at FROM accounts WHERE id = ?").get("acct_1") as Record<string, unknown>;
    expect(String(account.wallet_address)).toMatch(/^deleted:/);
    expect(account.balance_credits).toBe(0);
    expect(account.deleted_at).toBeTruthy();
    const keys = db.prepare("SELECT key_hash, revoked_at FROM api_keys WHERE account_id = ?").all("acct_1") as Record<string, unknown>[];
    expect(keys.every((key) => String(key.key_hash).startsWith("deleted:") && key.revoked_at)).toBe(true);
  });
});

describe("revoked trial key replacement", () => {
  it("replaces a revoked trial key without extending expiry or granting authority", async () => {
    const { env, auth: bearerAuth, db } = makeEnv();
    const auth = { ...bearerAuth, authMethod: "session" as const };
    const now = Math.floor(Date.now() / 1000);
    db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, revoked_at, created_at, kind)
      VALUES ('key_trial_old','acct_1','hash-trial-old','ownerz_trial_abcd','["tools:run"]',25,3,?,?,?,'trial')`)
      .run(now + 86400, now, now - 3600);
    const replaced = await rotateApiKey(env, auth, "key_trial_old");
    expect(replaced.api_key).toMatch(/^ownerz_trial_/);
    expect(replaced.expires_at).toBe(now + 86400);
    expect(replaced.spending_cap_credits).toBe(25);
    expect(replaced.spent_credits).toBe(3);
    await expect(rotateApiKey(env, auth, "key_trial_old")).rejects.toMatchObject({ code: "trial_key_already_active" });
  });
});

describe("track D privacy hashes and retention", () => {
  it("ignores spoofable x-forwarded-for, uses only cf-connecting-ip", () => {
    const spoofed = new Request("https://ownerz.example/", { headers: {
      "x-forwarded-for": "1.2.3.4", "cf-connecting-ip": "5.6.7.8" } });
    expect(clientIp(spoofed)).toBe("5.6.7.8");
    const xffOnly = new Request("https://ownerz.example/", { headers: {
      "x-forwarded-for": "1.2.3.4" } });
    expect(clientIp(xffOnly)).toBe("unknown");
    const garbage = new Request("https://ownerz.example/", { headers: {
      "cf-connecting-ip": "not an ip!!" } });
    expect(clientIp(garbage)).toBe("unknown");
  });
  it("privacy hash is versioned HMAC, domain and secret separated", async () => {
    const { env } = makeEnv();
    const a = await privacyHashHex(env, "season-click", "1.2.3.4");
    expect(a).toMatch(/^hmac512v1:[0-9a-f]{128}$/);
    expect(await privacyHashHex(env, "other-domain", "1.2.3.4")).not.toBe(a);
    const otherSecret = { ...env, RESULT_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64") } as typeof env;
    expect(await privacyHashHex(otherSecret, "season-click", "1.2.3.4")).not.toBe(a);
    const bare = Buffer.from(await crypto.subtle.digest("SHA-512",
      new TextEncoder().encode("1.2.3.4"))).toString("hex");
    expect(a).not.toContain(bare);
  });
  it("retention cleanup nulls expired job results and deletes stale privacy rows", async () => {
    const { env, db } = makeEnv();
    const now = Math.floor(Date.now() / 1000);
    db.exec(`CREATE TABLE IF NOT EXISTS season_share_clicks (id TEXT PRIMARY KEY, created_at INTEGER);
      CREATE TABLE IF NOT EXISTS season_link_codes (id TEXT PRIMARY KEY, expires_at INTEGER);
      CREATE TABLE IF NOT EXISTS api_key_idempotency (id TEXT PRIMARY KEY, created_at INTEGER);
      CREATE TABLE IF NOT EXISTS sign_intents (id TEXT PRIMARY KEY, expires_at INTEGER);
      CREATE TABLE IF NOT EXISTS username_challenges (id TEXT PRIMARY KEY, expires_at INTEGER);
      CREATE TABLE IF NOT EXISTS wallet_challenges (id TEXT PRIMARY KEY, expires_at INTEGER);`);
    db.prepare("INSERT INTO season_share_clicks (id, created_at) VALUES ('old', ?), ('new', ?)")
      .run(now - 100 * 86400, now);
    db.prepare("INSERT INTO season_link_codes (id, expires_at) VALUES ('old', ?), ('new', ?)")
      .run(now - 10 * 86400, now + 86400);
    db.prepare("INSERT INTO api_key_idempotency (account_id, idempotency_key, operation, key_id, created_at) VALUES ('acct_1', 'old', 'create', 'key_1', ?), ('acct_1', 'new', 'create', 'key_1', ?)")
      .run(now - 40 * 86400, now);
    db.prepare("INSERT INTO sign_intents (id, expires_at) VALUES ('old', ?), ('new', ?)")
      .run(now - 10 * 86400, now + 86400);
    const result = await cleanupExpiredSecurityData(env, { now });
    expect(result.season_share_clicks_deleted).toBe(1);
    expect(result.season_link_codes_deleted).toBe(1);
    expect(result.api_key_idempotency_deleted).toBe(1);
    expect(result.sign_intents_deleted).toBe(1);
    expect(db.prepare("SELECT COUNT(*) AS n FROM season_share_clicks").get()).toMatchObject({ n: 1 });
  });
});
