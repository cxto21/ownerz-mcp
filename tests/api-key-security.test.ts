import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { authenticate, createTopup, getBalance, issueSessionCredential, requireScope } from "../src/core";
import {
  createApiKey,
  listApiKeys,
  revokeApiKey,
  rotateApiKey,
  sanitizeAuditMetadata,
  SECURITY_HEADERS,
} from "../src/security";
import {
  approveAuthorize,
  authorizePage,
  authenticateOAuthToken,
  listOAuthGrants,
  registerClient,
  revokeEndpoint,
  revokeOAuthGrant,
  tokenEndpoint,
  validateAuthorize,
} from "../src/oauth";
import { createWebSession } from "../src/session";
import { tokenHashHex } from "../src/crypto";
import { executeSecretScan } from "../src/tools/secret-scan";
import { homePage } from "../src/web";
import { appPage } from "../src/app-page";
import { developersPage } from "../src/pages";
import type { AuthContext, Env } from "../src/types";
// Home/trade clients ship as KV assets (/assets/home.js, /assets/trade.js).
const HOME_CLIENT_JS = readFileSync(new URL("../src/home-client.js", import.meta.url), "utf8");
const TRADE_CLIENT_JS = readFileSync(new URL("../src/trade-client.js", import.meta.url), "utf8");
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
class FakeKV {
  store = new Map<string, string>();
  async get(key: string) { return this.store.get(key) ?? null; }
  async put(key: string, value: string) { this.store.set(key, value); }
}

const WALLET = `0x${"c".repeat(64)}`;
const ORIGIN = "https://ownerz.naiamstudio.com";
const FULL_SCOPES = ["catalog:read", "tools:run", "balance:read", "topup:create"];

function makeEnv() {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const migration of [
    "0001_init.sql", "0032_account_balances_by_network.sql", "0033_ledger_jobs_receipts_by_network.sql", "0035_payment_intents_by_network.sql", "0002_proton.sql", "0003_trial_keys.sql", "0005_security_ops.sql",
    "0009_web_sessions.sql", "0023_oauth.sql", "0025_api_key_kinds.sql", "0009_web_sessions.sql", "0034_credentials_by_network.sql",
  ]) {
    db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  }
  const ts = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, 500, 0, 0, ?)")
    .run("acct_1", WALLET, ts);
  const insertKey = (id: string, kind: string, prefix: string, scopes: string[], cap: number) => {
    db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at, kind)
                VALUES (?, 'acct_1', ?, ?, ?, ?, 0, ?, ?, ?)`)
      .run(id, `hash-${id}`, prefix, JSON.stringify(scopes), cap, ts + 30 * 86400, ts, kind);
  };
  insertKey("key_full", "user", "ownerz_full", FULL_SCOPES, 10000);
  insertKey("key_low", "trial", "ownerz_trial_low1", ["catalog:read"], 25);
  insertKey("key_session_row", "session", "session", FULL_SCOPES, 10000);
  insertKey("key_oauth_row", "oauth", "oauth", ["tools:run"], 500);
  const env = {
    DB: new FakeD1(db),
    KV: new FakeKV(),
    STARKNET_CHAIN_ID: "SN_SEPOLIA",
    RESULT_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  } as unknown as Env;
  const sessionAuth: AuthContext = {
    accountId: "acct_1", apiKeyId: "key_session_row", walletAddress: WALLET,
    scopes: FULL_SCOPES, spendingCapCredits: 10000, authMethod: "session", apiKeyKind: "session",
  };
  const lowAuth: AuthContext = {
    accountId: "acct_1", apiKeyId: "key_low", walletAddress: WALLET,
    scopes: ["catalog:read"], spendingCapCredits: 25, authMethod: "api_key", apiKeyKind: "trial",
  };
  const oauthAuth: AuthContext = {
    accountId: "acct_1", apiKeyId: "key_oauth_row", walletAddress: WALLET,
    scopes: ["tools:run"], spendingCapCredits: 500, authMethod: "oauth", apiKeyKind: "oauth",
  };
  return { env, db, ts, sessionAuth, lowAuth, oauthAuth };
}

describe("key-management authorization (service layer: HTTP and MCP inherit)", () => {
  it("low-privilege bearer cannot rotate, revoke or list other keys", async () => {
    const { env, lowAuth } = makeEnv();
    await expect(rotateApiKey(env, lowAuth, "key_full")).rejects.toMatchObject({ code: "api_key_not_found", status: 404 });
    await expect(revokeApiKey(env, lowAuth, "key_full", { confirmCurrent: true })).rejects.toMatchObject({ code: "api_key_not_found", status: 404 });
    const listed = await listApiKeys(env, lowAuth);
    expect(listed.api_keys.map((k) => k.key_id)).toEqual(["key_low"]);
    // The full key is untouched.
    const sessionListed = await listApiKeys(env, { ...lowAuth, authMethod: "session" });
    expect(sessionListed.api_keys.find((k) => k.key_id === "key_full")?.status).toBe("active");
  });

  it("bearer rotating itself cannot broaden scopes or cap beyond caller intersection", async () => {
    const { env, lowAuth } = makeEnv();
    await expect(rotateApiKey(env, lowAuth, "key_low", { scopes: ["catalog:read", "tools:run"] }))
      .rejects.toMatchObject({ code: "scope_broadening_not_allowed" });
    await expect(rotateApiKey(env, lowAuth, "key_low", { spendingCapCredits: 26 }))
      .rejects.toMatchObject({ code: "spending_cap_broadening_not_allowed" });
    const rotated = await rotateApiKey(env, lowAuth, "key_low");
    expect(rotated.kind).toBe("trial");
    expect(rotated.scopes).toEqual(["catalog:read"]);
    expect(rotated.spending_cap_credits).toBe(25);
    expect(rotated.key_prefix).toBe(rotated.api_key.slice(0, 17));
  });

  it("OAuth auth is refused for all key management", async () => {
    const { env, oauthAuth } = makeEnv();
    await expect(listApiKeys(env, oauthAuth)).rejects.toMatchObject({ code: "oauth_key_management_forbidden", status: 403 });
    await expect(rotateApiKey(env, oauthAuth, "key_full")).rejects.toMatchObject({ code: "oauth_key_management_forbidden" });
    await expect(revokeApiKey(env, oauthAuth, "key_full", { confirmCurrent: true })).rejects.toMatchObject({ code: "oauth_key_management_forbidden" });
    await expect(createApiKey(env, oauthAuth)).rejects.toMatchObject({ code: "wallet_session_required" });
  });

  it("session/oauth backing rows are never rotatable or revocable via key endpoints (404)", async () => {
    const { env, sessionAuth } = makeEnv();
    for (const id of ["key_session_row", "key_oauth_row"]) {
      await expect(rotateApiKey(env, sessionAuth, id)).rejects.toMatchObject({ code: "api_key_not_found", status: 404 });
      await expect(revokeApiKey(env, sessionAuth, id, { confirmCurrent: true })).rejects.toMatchObject({ code: "api_key_not_found", status: 404 });
    }
    const listed = await listApiKeys(env, sessionAuth);
    expect(listed.api_keys.map((k) => k.key_id).sort()).toEqual(["key_full", "key_low"]);
    expect(listed.api_keys.every((k) => k.kind === "user" || k.kind === "trial")).toBe(true);
  });

  it("NaN and out-of-range options are 400; idempotency replay is 409 and never re-shows plaintext", async () => {
    const { env, sessionAuth } = makeEnv();
    await expect(createApiKey(env, sessionAuth, { spendingCapCredits: Number.NaN }))
      .rejects.toMatchObject({ code: "invalid_key_option", status: 400 });
    await expect(createApiKey(env, sessionAuth, { expiresInSeconds: 10 }))
      .rejects.toMatchObject({ code: "invalid_key_option", status: 400 });
    await expect(rotateApiKey(env, sessionAuth, "key_full", { graceSeconds: Number.NaN }))
      .rejects.toMatchObject({ code: "invalid_key_option", status: 400 });
    const created = await createApiKey(env, sessionAuth, { idempotencyKey: "create-1" });
    expect(created.key_prefix).toBe(created.api_key.slice(0, 11));
    await expect(createApiKey(env, sessionAuth, { idempotencyKey: "create-1" }))
      .rejects.toMatchObject({ code: "idempotency_replay", status: 409 });
    const rotated = await rotateApiKey(env, sessionAuth, created.key_id, { idempotencyKey: "rotate-1" });
    await expect(rotateApiKey(env, sessionAuth, rotated.key_id, { idempotencyKey: "rotate-1" }))
      .rejects.toMatchObject({ code: "idempotency_replay", status: 409 });
  });

  it("list serialization carries no hash or plaintext", async () => {
    const { env, sessionAuth } = makeEnv();
    const created = await createApiKey(env, sessionAuth);
    const listed = JSON.stringify(await listApiKeys(env, sessionAuth));
    expect(listed).not.toContain("key_hash");
    expect(listed).not.toContain(created.api_key);
    expect(listed).not.toContain("hash-key_full");
    const balance = JSON.stringify(await getBalance(env, sessionAuth));
    expect(balance).not.toContain("key_hash");
    expect(balance).not.toContain(created.api_key);
  });
});

describe("sign-in creates no bearer key", () => {
  it("signing in twice leaves the key list unchanged, returns no api_key, and create still works after many sign-ins", async () => {
    const { env, db, sessionAuth } = makeEnv();
    const before = (await listApiKeys(env, sessionAuth)).api_keys.map((k) => k.key_id).sort();
    for (let i = 0; i < 12; i++) {
      const issued = await issueSessionCredential(env, WALLET) as Record<string, unknown>;
      expect(issued.api_key).toBeUndefined();
      expect(JSON.stringify(issued)).not.toContain("ownerz_");
    }
    const after = (await listApiKeys(env, sessionAuth)).api_keys.map((k) => k.key_id).sort();
    expect(after).toEqual(before);
    const activeSessions = db.prepare(
      "SELECT COUNT(*) AS c FROM api_keys WHERE kind = 'session' AND revoked_at IS NULL",
    ).get() as { c: number };
    expect(Number(activeSessions.c)).toBeLessThanOrEqual(5);
    const created = await createApiKey(env, sessionAuth);
    expect(created.api_key).toMatch(/^ownerz_/);
  });
});

describe("OAuth audience, scopes and consent step-up", () => {
  async function oauthToken(env: Env, db: DatabaseSyncInstance, ts: number, resource = `${ORIGIN}/mcp`) {
    const token = "ownerz_oat_test_token_value";
    db.prepare(`INSERT INTO oauth_tokens (id, token_hash, kind, client_id, account_id, api_key_id, family_id, scopes, resource, expires_at, created_at)
                VALUES ('oat_1', ?, 'access', 'client_1', 'acct_1', 'key_oauth_row', 'fam_1', '["tools:run"]', ?, ?, ?)`)
      .run(await tokenHashHex(token), resource, ts + 3600, ts);
    return token;
  }

  it("OAuth tokens authenticate /mcp only and must carry the MCP resource", async () => {
    const { env, db, ts } = makeEnv();
    const token = await oauthToken(env, db, ts);
    const bearer = (path: string) => new Request(`${ORIGIN}${path}`, {
      method: "POST", headers: { authorization: `Bearer ${token}` },
    });
    expect((await authenticate(env, bearer("/mcp")))?.authMethod).toBe("oauth");
    expect(await authenticate(env, bearer("/api/keys"))).toBeNull();
    expect(await authenticate(env, bearer("/api/balance"))).toBeNull();
    expect(await authenticateOAuthToken(env, token, "https://other.example/mcp")).toBeNull();
  });

  it("balance:read and topup:create scopes are enforced", async () => {
    const { env, lowAuth } = makeEnv();
    expect(() => requireScope(lowAuth, "balance:read")).toThrowError(expect.objectContaining({ code: "insufficient_scope" }));
    await expect(createTopup(env, lowAuth, 100)).rejects.toMatchObject({ code: "insufficient_scope", status: 403 });
  });

  it("stale consent requires a fresh signature; subset and cap are enforced; topup is never pre-checked", async () => {
    const { env, db } = makeEnv();
    const registered = await registerClient(env, {
      client_name: "Test Agent",
      redirect_uris: ["http://127.0.0.1:8765/callback"],
      token_endpoint_auth_method: "none",
    });
    const { token } = await createWebSession(env, "acct_1", "key_session_row", WALLET);
    const request = new Request(`${ORIGIN}/oauth/authorize`, { headers: { cookie: `ownerz_session=${token}` } });
    const verifier = "test-verifier-0123456789-abcdefghijklmnopqrstuvwxyz-0123456789";
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    const raw = new URLSearchParams({
      response_type: "code",
      client_id: registered.client_id,
      redirect_uri: "http://127.0.0.1:8765/callback",
      code_challenge: Buffer.from(digest).toString("base64url"),
      code_challenge_method: "S256",
      scope: "tools:run balance:read topup:create",
      resource: `${ORIGIN}/mcp`,
    });
    const params = await validateAuthorize(env, raw, ORIGIN);
    const freshPage = await authorizePage(env, request, params, raw);
    expect(freshPage).toContain('name="granted_scope" value="tools:run" checked');
    expect(freshPage).not.toContain('name="granted_scope" value="topup:create" checked');
    const csrf = freshPage.match(/name="csrf" value="([^\"]+)"/)?.[1];
    expect(csrf).toBeTruthy();

    // Cap above the session cap is refused even when tampered into the form.
    db.prepare("UPDATE api_keys SET spending_cap_credits = 500 WHERE id = 'key_session_row'").run();
    const tamperedCap = new URLSearchParams(raw);
    tamperedCap.set("csrf", csrf!);
    tamperedCap.set("decision", "approve");
    tamperedCap.append("granted_scope", "tools:run");
    tamperedCap.set("spending_cap_credits", "10000");
    await expect(approveAuthorize(env, request, tamperedCap)).rejects.toMatchObject({ error: "invalid_request" });

    // Backdate the signature: consent page renders no approve form and
    // the POST is refused until the owner signs again.
    db.prepare("UPDATE web_sessions SET authenticated_at = authenticated_at - 3600").run();
    const stalePage = await authorizePage(env, request, params, raw);
    expect(stalePage).toContain("fresh");
    expect(stalePage).not.toContain('value="approve"');
    const staleForm = new URLSearchParams(raw);
    staleForm.set("csrf", csrf!);
    staleForm.set("decision", "approve");
    staleForm.append("granted_scope", "tools:run");
    staleForm.set("spending_cap_credits", "500");
    await expect(approveAuthorize(env, request, staleForm)).rejects.toMatchObject({ error: "login_required" });
  });

  it("grants list/revoke are session-only and confidential revoke requires client auth", async () => {
    const { env, db, ts, sessionAuth, oauthAuth } = makeEnv();
    await expect(listOAuthGrants(env, oauthAuth)).rejects.toMatchObject({ code: "wallet_session_required" });
    const listed = await listOAuthGrants(env, sessionAuth);
    expect(listed.grants.map((g) => g.grant_id)).toContain("key_oauth_row");
    await expect(revokeOAuthGrant(env, oauthAuth, "key_oauth_row")).rejects.toMatchObject({ code: "wallet_session_required" });
    await expect(revokeOAuthGrant(env, sessionAuth, "key_oauth_row")).resolves.toMatchObject({ status: "revoked" });

    const registered = await registerClient(env, {
      client_name: "Confidential Agent",
      redirect_uris: ["https://client.example/callback"],
      token_endpoint_auth_method: "client_secret_post",
    });
    const refresh = "ownerz_ort_confidential_value";
    db.prepare(`INSERT INTO oauth_tokens (id, token_hash, kind, client_id, account_id, api_key_id, family_id, scopes, resource, expires_at, created_at)
                VALUES ('ort_1', ?, 'refresh', ?, 'acct_1', 'key_oauth_row', 'fam_2', '["tools:run"]', ?, ?, ?)`)
      .run(await tokenHashHex(refresh), registered.client_id, `${ORIGIN}/mcp`, ts + 3600, ts);
    await expect(revokeEndpoint(
      env,
      new Request(`${ORIGIN}/oauth/revoke`, { method: "POST" }),
      new URLSearchParams({ token: refresh, client_id: registered.client_id }),
    )).rejects.toMatchObject({ error: "invalid_client" });
    await expect(revokeEndpoint(
      env,
      new Request(`${ORIGIN}/oauth/revoke`, { method: "POST" }),
      new URLSearchParams({ token: refresh, client_id: registered.client_id, client_secret: registered.client_secret! }),
    )).resolves.toBeUndefined();
    void tokenEndpoint;
  });
});

describe("one key surface per route, no secrets in HTML", () => {
  it("exactly one panel and one popup on /, /app and /developers, no duplicate ids", () => {
    for (const html of [
      homePage(ORIGIN),
      appPage(ORIGIN),
      developersPage({ origin: ORIGIN }),
    ]) {
      expect(html.match(/id="agent-access-/g)).toHaveLength(1);
      expect(html.match(/data-key-modal id=/g)).toHaveLength(1);
      expect(html).not.toContain('id="keyList"');
      expect(html).not.toContain('id="walletKeys"');
      expect(html).not.toContain("key_hash");
      expect(html).not.toMatch(/ownerz(?:_[a-z]+)*_[A-Za-z0-9_-]{24,}/);
      const ids = [...html.matchAll(/ id="([A-Za-z][A-Za-z0-9_-]*)"/g)].map((m) => m[1]);
      const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
      expect([...new Set(duplicates)]).toEqual([]);
    }
  });

  it("wallet.js version pin is identical on home and app; pasted key is memory-only", () => {
    const home = homePage(ORIGIN) + HOME_CLIENT_JS;
    const app = appPage(ORIGIN) + APP_CLIENT_JS;
    const pin = (html: string) => html.match(/wallet\.js\?v=([0-9.]+)/)?.[1];
    expect(pin(home)).toBeTruthy();
    expect(pin(home)).toBe(pin(app));
    expect(app).toContain("pastedApiKey");
    expect(app).not.toContain('sessionStorage.setItem("ownerz_session_key"');
    expect(app).not.toContain('sessionStorage.getItem("ownerz_session_key")');
  });
});

describe("hardening details", () => {
  it("secret_scan recognizes Ownerz keys without echoing them", async () => {
    const result = await executeSecretScan({ text: "leaked ownerz_trial_abcdefghijklmnopqrstuvwx here" }) as {
      clean: boolean; counts: Record<string, number>;
    };
    expect(result.clean).toBe(false);
    expect(result.counts.ownerz_key).toBe(1);
    expect(JSON.stringify(result)).not.toContain("abcdefghijklmnopqrstuvwx");
  });

  it("audit sanitizer drops every ownerz_* credential shape", () => {
    expect(sanitizeAuditMetadata({
      key_id: "ownerz_oat_abcdefghijklmnop",
      grant_id: "ownerz_ort_abcdefghijklmnop",
      kind: "oauth",
    })).toEqual({ kind: "oauth" });
  });

  it("CSP script-src is an allowlist and HSTS includes subdomains", () => {
    const csp = SECURITY_HEADERS["content-security-policy"];
    const scriptSrc = csp.split(";").find((part) => part.trim().startsWith("script-src")) ?? "";
    expect(scriptSrc).not.toMatch(/(^|\s)https:(\s|$)/);
    expect(scriptSrc).toContain("https://challenges.cloudflare.com");
    expect(SECURITY_HEADERS["strict-transport-security"]).toContain("includeSubDomains");
  });
});
