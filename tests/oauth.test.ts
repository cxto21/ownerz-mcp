import { describe, expect, it } from "vitest";
import { authenticate, runTool } from "../src/core";
import {
  approveAuthorize,
  authenticateOAuthToken,
  authorizationServerMetadata,
  authorizePage,
  OAuthError,
  protectedResourceMetadata,
  redirectUriMatches,
  registerClient,
  resolveClient,
  revokeEndpoint,
  tokenEndpoint,
  validateAuthorize,
  validateRedirectUri,
} from "../src/oauth";
import { createWebSession } from "../src/session";
import { tokenHashHex } from "../src/crypto";
import { AGENT_INSTALL_MD, AUTH_MD, LLMS_TXT } from "../src/web";
import type { Env } from "../src/types";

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
class FakeKV {
  store = new Map<string, string>();
  async get(key: string) { return this.store.get(key) ?? null; }
  async put(key: string, value: string) { this.store.set(key, value); }
}

const WALLET = `0x${"b".repeat(64)}`;
const ORIGIN = "https://ownerz.naiamstudio.com";
const VERIFIER = "test-verifier-0123456789-abcdefghijklmnopqrstuvwxyz-0123456789";

async function challengeFor(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return Buffer.from(digest).toString("base64url");
}

function makeEnv() {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const migration of ["0001_init.sql", "0032_account_balances_by_network.sql", "0033_ledger_jobs_receipts_by_network.sql", "0035_payment_intents_by_network.sql", "0005_security_ops.sql", "0009_web_sessions.sql", "0023_oauth.sql", "0025_api_key_kinds.sql", "0009_web_sessions.sql", "0034_credentials_by_network.sql"]) {
    db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  }
  const ts = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, 125, 0, 0, ?)")
    .run("acct_oauth", WALLET, ts);
  db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at)
              VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`)
    .run("key_session", "acct_oauth", "session-key-hash", "ownerz_sess", JSON.stringify(["catalog:read", "tools:run", "balance:read", "topup:create"]), 10000, ts + 30 * 86400, ts);
  const env = {
    DB: new FakeD1(db),
    KV: new FakeKV(),
    STARKNET_CHAIN_ID: "SN_SEPOLIA",
    RESULT_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  } as unknown as Env;
  return { env, db, ts };
}

async function consentRequest(env: Env) {
  const { token } = await createWebSession(env, "acct_oauth", "key_session", WALLET);
  return new Request(`${ORIGIN}/oauth/authorize`, { headers: { cookie: `ownerz_session=${token}` } });
}

async function authorizeParams(env: Env, clientId: string, extra: Record<string, string> = {}) {
  const raw = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: "http://127.0.0.1:8765/callback",
    code_challenge: await challengeFor(VERIFIER),
    code_challenge_method: "S256",
    scope: "tools:run balance:read",
    state: "state-123",
    resource: `${ORIGIN}/mcp`,
    ...extra,
  });
  return { raw, params: await validateAuthorize(env, raw, ORIGIN) };
}

describe("MCP OAuth 2.1", () => {
  it("publishes RFC 9728 / RFC 8414 metadata", () => {
    const prm = protectedResourceMetadata(ORIGIN);
    expect(prm.resource).toBe(`${ORIGIN}/mcp`);
    expect(prm.authorization_servers).toEqual([ORIGIN]);
    const asm = authorizationServerMetadata(ORIGIN);
    expect(asm.issuer).toBe(ORIGIN);
    expect(asm.code_challenge_methods_supported).toEqual(["S256"]);
    expect(asm.client_id_metadata_document_supported).toBe(true);
    expect(asm.grant_types_supported).toContain("refresh_token");
  });

  it("validates redirect URIs: https or loopback http, loopback any port", () => {
    expect(validateRedirectUri("https://client.example/cb")).toBe(true);
    expect(validateRedirectUri("http://127.0.0.1:8765/cb")).toBe(true);
    expect(validateRedirectUri("http://evil.example/cb")).toBe(false);
    expect(validateRedirectUri("https://client.example/cb#frag")).toBe(false);
    expect(redirectUriMatches(["http://127.0.0.1:1111/cb"], "http://127.0.0.1:9999/cb")).toBe(true);
    expect(redirectUriMatches(["https://client.example/cb"], "https://client.example/other")).toBe(false);
  });

  it("full flow: DCR -> consent -> code -> tokens -> run tool -> refresh rotation -> reuse kills family", async () => {
    const { env, db } = makeEnv();
    const registered = await registerClient(env, {
      client_name: "Test Agent",
      redirect_uris: ["http://127.0.0.1:8765/callback"],
      grant_types: ["authorization_code", "refresh_token"],
      token_endpoint_auth_method: "none",
    });
    expect(registered.client_id).toMatch(/^ownerz_client_/);

    const request = await consentRequest(env);
    const { raw, params } = await authorizeParams(env, registered.client_id);
    const page = await authorizePage(env, request, params, raw);
    expect(page).toContain("Connect Test Agent");
    expect(page).toContain("Spending cap for this agent");
    const csrf = page.match(/name="csrf" value="([^"]+)"/)?.[1];
    expect(csrf).toBeTruthy();

    const form = new URLSearchParams(raw);
    form.set("csrf", csrf!);
    form.set("decision", "approve");
    form.append("granted_scope", "tools:run");
    form.append("granted_scope", "balance:read");
    form.set("spending_cap_credits", "500");
    const redirect = new URL(await approveAuthorize(env, request, form));
    expect(redirect.origin + redirect.pathname).toBe("http://127.0.0.1:8765/callback");
    expect(redirect.searchParams.get("state")).toBe("state-123");
    expect(redirect.searchParams.get("iss")).toBe(ORIGIN);
    const code = redirect.searchParams.get("code")!;
    expect(code).toMatch(/^ownerz_code_/);
    // Grant row carries the consented cap and scopes, hidden from key lists.
    const grant = db.prepare("SELECT * FROM api_keys WHERE kind = 'oauth'").get() as Record<string, unknown>;
    expect(Number(grant.spending_cap_credits)).toBe(500);
    expect(JSON.parse(String(grant.scopes))).toEqual(["tools:run", "balance:read"]);

    const tokenForm = new URLSearchParams({
      grant_type: "authorization_code",
      client_id: registered.client_id,
      code,
      redirect_uri: "http://127.0.0.1:8765/callback",
      code_verifier: VERIFIER,
      resource: `${ORIGIN}/mcp`,
    });
    const tokens = await tokenEndpoint(env, new Request(`${ORIGIN}/oauth/token`, { method: "POST" }), tokenForm);
    expect(tokens.access_token).toMatch(/^ownerz_oat_/);
    expect(tokens.refresh_token).toMatch(/^ownerz_ort_/);
    expect(tokens.expires_in).toBeGreaterThan(3500);
    expect(tokens.scope).toBe("tools:run balance:read");

    // Code replay fails.
    await expect(tokenEndpoint(env, new Request(`${ORIGIN}/oauth/token`, { method: "POST" }), tokenForm))
      .rejects.toMatchObject({ error: "invalid_grant" });

    // Access token authenticates and can spend within the cap.
    const auth = await authenticateOAuthToken(env, tokens.access_token);
    expect(auth?.authMethod).toBe("oauth");
    expect(auth?.spendingCapCredits).toBe(500);
    const viaHeader = await authenticate(env, new Request(`${ORIGIN}/mcp`, {
      method: "POST", headers: { authorization: `Bearer ${tokens.access_token}` },
    }));
    expect(viaHeader?.accountId).toBe("acct_oauth");
    const job = await runTool(env, auth!, "secret_scan", { text: "hello world" }, "oauth-e2e-1");
    expect(job.status).toBe("delivered");

    // Refresh rotates; the new pair works.
    const refreshed = await tokenEndpoint(env, new Request(`${ORIGIN}/oauth/token`, { method: "POST" }),
      new URLSearchParams({ grant_type: "refresh_token", client_id: registered.client_id, refresh_token: tokens.refresh_token }));
    expect(refreshed.access_token).not.toBe(tokens.access_token);
    expect(await authenticateOAuthToken(env, refreshed.access_token)).not.toBeNull();

    // Reusing the rotated refresh token revokes the whole family + grant.
    await expect(tokenEndpoint(env, new Request(`${ORIGIN}/oauth/token`, { method: "POST" }),
      new URLSearchParams({ grant_type: "refresh_token", client_id: registered.client_id, refresh_token: tokens.refresh_token })))
      .rejects.toMatchObject({ error: "invalid_grant" });
    expect(await authenticateOAuthToken(env, refreshed.access_token)).toBeNull();
    const grantAfter = db.prepare("SELECT revoked_at FROM api_keys WHERE kind = 'oauth'").get() as Record<string, unknown>;
    expect(grantAfter.revoked_at).not.toBeNull();
  });

  it("rejects bad PKCE, redirect mismatch, unknown client, bad scope/resource, tampered CSRF, and denial redirects", async () => {
    const { env } = makeEnv();
    const registered = await registerClient(env, {
      client_name: "Test Agent",
      redirect_uris: ["https://client.example/callback"],
      token_endpoint_auth_method: "none",
    });
    await expect(authorizeParams(env, "ownerz_client_unknown")).rejects.toMatchObject({ error: "invalid_client" });
    await expect(authorizeParams(env, registered.client_id, { redirect_uri: "https://evil.example/cb" }))
      .rejects.toMatchObject({ error: "invalid_request" });
    await expect(authorizeParams(env, registered.client_id, {
      redirect_uri: "https://client.example/callback", scope: "admin:all",
    })).rejects.toMatchObject({ error: "invalid_scope" });
    await expect(authorizeParams(env, registered.client_id, {
      redirect_uri: "https://client.example/callback", resource: "https://other.example/mcp",
    })).rejects.toMatchObject({ error: "invalid_target" });
    await expect(authorizeParams(env, registered.client_id, {
      redirect_uri: "https://client.example/callback", code_challenge_method: "plain",
    })).rejects.toMatchObject({ error: "invalid_request" });

    const request = await consentRequest(env);
    const { raw, params } = await authorizeParams(env, registered.client_id, {
      redirect_uri: "https://client.example/callback",
    });
    const page = await authorizePage(env, request, params, raw);
    const csrf = page.match(/name="csrf" value="([^"]+)"/)?.[1]!;

    const tampered = new URLSearchParams(raw);
    tampered.set("csrf", "forged");
    tampered.set("decision", "approve");
    tampered.append("granted_scope", "tools:run");
    await expect(approveAuthorize(env, request, tampered)).rejects.toBeInstanceOf(OAuthError);

    const deny = new URLSearchParams(raw);
    deny.set("csrf", csrf);
    deny.set("decision", "deny");
    const denied = new URL(await approveAuthorize(env, request, deny));
    expect(denied.searchParams.get("error")).toBe("access_denied");
    expect(denied.searchParams.get("state")).toBe("state-123");

    // Wrong PKCE verifier cannot exchange a real code.
    const approve = new URLSearchParams(raw);
    approve.set("csrf", csrf);
    approve.set("decision", "approve");
    approve.append("granted_scope", "tools:run");
    const code = new URL(await approveAuthorize(env, request, approve)).searchParams.get("code")!;
    await expect(tokenEndpoint(env, new Request(`${ORIGIN}/oauth/token`, { method: "POST" }),
      new URLSearchParams({
        grant_type: "authorization_code", client_id: registered.client_id, code,
        redirect_uri: "https://client.example/callback",
        code_verifier: "wrong-verifier-0123456789-abcdefghijklmnopqrstuvwxyz-0123",
      }))).rejects.toMatchObject({ error: "invalid_grant" });
  });

  it("revocation endpoint kills access and refresh grants; legacy API key still works", async () => {
    const { env, db, ts } = makeEnv();
    const registered = await registerClient(env, {
      client_name: "Test Agent",
      redirect_uris: ["http://localhost:3000/callback"],
      token_endpoint_auth_method: "client_secret_post",
    });
    expect(registered.client_secret).toBeTruthy();
    const request = await consentRequest(env);
    const { raw, params } = await authorizeParams(env, registered.client_id, {
      redirect_uri: "http://localhost:3000/callback",
    });
    const page = await authorizePage(env, request, params, raw);
    const form = new URLSearchParams(raw);
    form.set("csrf", page.match(/name="csrf" value="([^"]+)"/)![1]);
    form.set("decision", "approve");
    form.append("granted_scope", "balance:read");
    const code = new URL(await approveAuthorize(env, request, form)).searchParams.get("code")!;

    // Confidential client must present its secret.
    const base = {
      grant_type: "authorization_code", client_id: registered.client_id, code,
      redirect_uri: "http://localhost:3000/callback", code_verifier: VERIFIER,
    };
    await expect(tokenEndpoint(env, new Request(`${ORIGIN}/oauth/token`, { method: "POST" }),
      new URLSearchParams(base))).rejects.toMatchObject({ error: "invalid_client" });
    const tokens = await tokenEndpoint(env, new Request(`${ORIGIN}/oauth/token`, { method: "POST" }),
      new URLSearchParams({ ...base, client_secret: registered.client_secret! }));
    expect(await authenticateOAuthToken(env, tokens.access_token)).not.toBeNull();

    await revokeEndpoint(env, new Request(`${ORIGIN}/oauth/revoke`, { method: "POST" }),
      new URLSearchParams({ token: tokens.refresh_token, client_id: registered.client_id, client_secret: registered.client_secret! }));
    expect(await authenticateOAuthToken(env, tokens.access_token)).toBeNull();

    // Legacy API key bearer still authenticates.
    const legacyKey = "ownerz_legacy_test_key_value";
    db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at)
                VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`)
      .run("key_legacy", "acct_oauth", await tokenHashHex(legacyKey), "ownerz_legacy",
        JSON.stringify(["tools:run"]), 1000, ts + 86400, ts);
    const legacyAuth = await authenticate(env, new Request(`${ORIGIN}/mcp`, {
      method: "POST", headers: { authorization: `Bearer ${legacyKey}` },
    }));
    expect(legacyAuth?.authMethod).toBe("api_key");
  });

  it("resolves Client ID Metadata Documents and refuses private hosts", async () => {
    const { env } = makeEnv();
    const clientId = "https://agent.example/oauth/client.json";
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response(JSON.stringify({
      client_id: clientId,
      client_name: "Metadata Agent",
      redirect_uris: ["https://agent.example/callback"],
      grant_types: ["authorization_code", "refresh_token"],
      token_endpoint_auth_method: "none",
    }), { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;
    try {
      const client = await resolveClient(env, clientId);
      expect(client?.registrationType).toBe("cimd");
      expect(client?.clientName).toBe("Metadata Agent");
      expect(await resolveClient(env, "https://127.0.0.1/client.json")).toBeNull();
      expect(await resolveClient(env, "https://10.0.0.5/client.json")).toBeNull();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("install prompt, llms and auth.md lead with OAuth URL-only and env-var fallback", () => {
    for (const text of [AGENT_INSTALL_MD, LLMS_TXT, AUTH_MD]) {
      expect(text).toContain("OAuth 2.1");
      expect(text).toContain("OWNERZ_API_KEY");
      expect(text).toContain("https://ownerz.naiamstudio.com/mcp");
    }
    expect(AGENT_INSTALL_MD).toContain("URL only");
    expect(AGENT_INSTALL_MD).toContain("never");
    expect(AGENT_INSTALL_MD).toContain("bearer_token_env_var");
    expect(AGENT_INSTALL_MD).not.toContain("Authorization\": \"Bearer ${OWNERZ_API_KEY}\" }\n    }\n  }\n}\n```\nClaude Code: `claude mcp add --transport http ownerz https://ownerz.naiamstudio.com/mcp --header");
  });
});
