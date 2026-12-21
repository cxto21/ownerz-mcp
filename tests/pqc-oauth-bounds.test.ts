import { describe, expect, it } from "vitest";
import {
  approveAuthorize,
  authenticateOAuthToken,
  authorizePage,
  registerClient,
  resolveClient,
  revokeEndpoint,
  tokenEndpoint,
  validateAuthorize,
  validateRedirectUri,
} from "../src/oauth";
import { createWebSession } from "../src/session";
import type { Env } from "../src/types";

// Negative vectors for the OAuth PQC bounds slice: registered
// scope/grant enforcement, CIMD SSRF redirect revalidation + streamed
// size cap, and bounded inputs before DB lookup / hashing.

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
    .run("key_session", "acct_oauth", "session-key-hash", "ownerz_sess",
      JSON.stringify(["catalog:read", "tools:run", "balance:read", "topup:create"]), 10000, ts + 30 * 86400, ts);
  const env = {
    DB: new FakeD1(db),
    KV: new FakeKV(),
    STARKNET_CHAIN_ID: "SN_SEPOLIA",
    RESULT_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  } as unknown as Env;
  return { env, db, ts };
}

async function consentCode(env: Env, clientId: string, scope: string, granted: string[]): Promise<string> {
  const { token } = await createWebSession(env, "acct_oauth", "key_session", WALLET);
  const request = new Request(`${ORIGIN}/oauth/authorize`, { headers: { cookie: `ownerz_session=${token}` } });
  const raw = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: "http://127.0.0.1:8765/callback",
    code_challenge: await challengeFor(VERIFIER),
    code_challenge_method: "S256",
    scope,
    state: "state-123",
    resource: `${ORIGIN}/mcp`,
  });
  const params = await validateAuthorize(env, raw, ORIGIN);
  const page = await authorizePage(env, request, params, raw);
  const form = new URLSearchParams(raw);
  form.set("csrf", page.match(/name="csrf" value="([^"]+)"/)![1]);
  form.set("decision", "approve");
  for (const item of granted) form.append("granted_scope", item);
  form.set("spending_cap_credits", "500");
  return new URL(await approveAuthorize(env, request, form)).searchParams.get("code")!;
}

async function authorizeRaw(env: Env, clientId: string, extra: Record<string, string> = {}) {
  const raw = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: "http://127.0.0.1:8765/callback",
    code_challenge: await challengeFor(VERIFIER),
    code_challenge_method: "S256",
    resource: `${ORIGIN}/mcp`,
    ...extra,
  });
  return validateAuthorize(env, raw, ORIGIN);
}

const tokenRequest = () => new Request(`${ORIGIN}/oauth/token`, { method: "POST" });

describe("OAuth registered scope/grant enforcement", () => {
  it("authorize cannot exceed registered scopes; defaults stay within registration", async () => {
    const { env } = makeEnv();
    const registered = await registerClient(env, {
      client_name: "Narrow Agent",
      redirect_uris: ["http://127.0.0.1:8765/callback"],
      grant_types: ["authorization_code"],
      scope: "balance:read",
      token_endpoint_auth_method: "none",
    });
    await expect(authorizeRaw(env, registered.client_id, { scope: "tools:run" }))
      .rejects.toMatchObject({ error: "invalid_scope" });
    await expect(authorizeRaw(env, registered.client_id, { scope: "balance:read topup:create" }))
      .rejects.toMatchObject({ error: "invalid_scope" });
    // No scope requested: defaults intersect registration, never exceed it.
    const params = await authorizeRaw(env, registered.client_id);
    expect(params.scopes).toEqual(["balance:read"]);
    const client = await resolveClient(env, registered.client_id);
    expect(client?.scopes).toEqual(["balance:read"]);
    expect(client?.grantTypes).toEqual(["authorization_code"]);
  });

  it("no refresh token is issued or accepted without the refresh_token grant; token scope cannot exceed the grant", async () => {
    const { env } = makeEnv();
    const registered = await registerClient(env, {
      client_name: "No Refresh Agent",
      redirect_uris: ["http://127.0.0.1:8765/callback"],
      grant_types: ["authorization_code"],
      scope: "balance:read",
      token_endpoint_auth_method: "none",
    });
    const code = await consentCode(env, registered.client_id, "balance:read", ["balance:read"]);
    const base = {
      grant_type: "authorization_code",
      client_id: registered.client_id,
      code,
      redirect_uri: "http://127.0.0.1:8765/callback",
      code_verifier: VERIFIER,
    };
    // Scope escalation at the token endpoint fails and does not burn the code.
    await expect(tokenEndpoint(env, tokenRequest(),
      new URLSearchParams({ ...base, scope: "tools:run" })))
      .rejects.toMatchObject({ error: "invalid_scope" });
    const tokens = await tokenEndpoint(env, tokenRequest(), new URLSearchParams(base));
    expect(tokens.scope).toBe("balance:read");
    expect("refresh_token" in tokens).toBe(false);
    await expect(tokenEndpoint(env, tokenRequest(), new URLSearchParams({
      grant_type: "refresh_token", client_id: registered.client_id, refresh_token: "ownerz_ort_whatever",
    }))).rejects.toMatchObject({ error: "unauthorized_client" });
  });

  it("refresh scope may only narrow, and a rejected narrowing attempt does not burn the token", async () => {
    const { env } = makeEnv();
    const registered = await registerClient(env, {
      client_name: "Refresh Agent",
      redirect_uris: ["http://127.0.0.1:8765/callback"],
      grant_types: ["authorization_code", "refresh_token"],
      scope: "tools:run balance:read",
      token_endpoint_auth_method: "none",
    });
    const code = await consentCode(env, registered.client_id, "tools:run balance:read", ["tools:run", "balance:read"]);
    const tokens = await tokenEndpoint(env, tokenRequest(), new URLSearchParams({
      grant_type: "authorization_code",
      client_id: registered.client_id,
      code,
      redirect_uri: "http://127.0.0.1:8765/callback",
      code_verifier: VERIFIER,
    }));
    expect(tokens.refresh_token).toMatch(/^ownerz_ort_/);
    // Escalation beyond the registered/granted scopes is rejected...
    await expect(tokenEndpoint(env, tokenRequest(), new URLSearchParams({
      grant_type: "refresh_token", client_id: registered.client_id,
      refresh_token: tokens.refresh_token, scope: "topup:create",
    }))).rejects.toMatchObject({ error: "invalid_scope" });
    // ...and the same refresh token still works for a narrowing request.
    const narrowed = await tokenEndpoint(env, tokenRequest(), new URLSearchParams({
      grant_type: "refresh_token", client_id: registered.client_id,
      refresh_token: tokens.refresh_token, scope: "balance:read",
    }));
    expect(narrowed.scope).toBe("balance:read");
    // Narrowing is sticky: the rotated refresh token cannot re-escalate.
    await expect(tokenEndpoint(env, tokenRequest(), new URLSearchParams({
      grant_type: "refresh_token", client_id: registered.client_id,
      refresh_token: narrowed.refresh_token, scope: "tools:run",
    }))).rejects.toMatchObject({ error: "invalid_scope" });
  });
});

describe("CIMD fetch bounds (SSRF)", () => {
  it("revalidates every redirect hop and never fetches a private target", async () => {
    const { env } = makeEnv();
    const originalFetch = globalThis.fetch;
    const fetched: string[] = [];
    globalThis.fetch = (async (input: unknown) => {
      fetched.push(String(input));
      return new Response(null, { status: 302, headers: { location: "https://169.254.169.254/latest/meta-data" } });
    }) as typeof fetch;
    try {
      expect(await resolveClient(env, "https://agent.example/oauth/client.json")).toBeNull();
      expect(fetched).toEqual(["https://agent.example/oauth/client.json"]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("rejects http downgrade redirects and redirect chains over the hop cap", async () => {
    const { env } = makeEnv();
    const originalFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      return new Response(null, { status: 302, headers: { location: "http://agent.example/client.json" } });
    }) as typeof fetch;
    try {
      expect(await resolveClient(env, "https://agent.example/oauth/client.json")).toBeNull();
      expect(calls).toBe(1);
      calls = 0;
      globalThis.fetch = (async () => {
        calls++;
        return new Response(null, { status: 302, headers: { location: `https://agent.example/hop-${calls}.json` } });
      }) as typeof fetch;
      expect(await resolveClient(env, "https://agent.example/oauth/client.json")).toBeNull();
      expect(calls).toBeLessThanOrEqual(4); // initial + max 3 hops
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("caps the streamed body instead of buffering and truncating", async () => {
    const { env } = makeEnv();
    const originalFetch = globalThis.fetch;
    const clientId = "https://agent.example/oauth/client.json";
    const oversized = JSON.stringify({
      client_id: clientId,
      redirect_uris: ["https://agent.example/callback"],
      padding: "x".repeat(200_000),
    });
    globalThis.fetch = (async () => new Response(oversized, {
      status: 200, headers: { "content-type": "application/json" },
    })) as typeof fetch;
    try {
      expect(await resolveClient(env, clientId)).toBeNull();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("enforces CIMD registered grants/scopes and refuses private-range hosts", async () => {
    const { env } = makeEnv();
    const originalFetch = globalThis.fetch;
    const clientId = "https://agent.example/oauth/client.json";
    globalThis.fetch = (async () => new Response(JSON.stringify({
      client_id: clientId,
      client_name: "Metadata Agent",
      redirect_uris: ["https://agent.example/callback"],
      grant_types: ["authorization_code"],
      scope: "balance:read admin:all",
      token_endpoint_auth_method: "none",
    }), { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;
    try {
      const client = await resolveClient(env, clientId);
      expect(client?.grantTypes).toEqual(["authorization_code"]);
      expect(client?.scopes).toEqual(["balance:read"]);
      for (const host of ["100.64.0.1", "192.168.1.1", "172.16.0.9", "198.18.0.1", "224.0.0.1", "localhost."]) {
        expect(await resolveClient(env, `https://${host}/client.json`)).toBeNull();
      }
      // A document without authorization_code is not a usable client.
      globalThis.fetch = (async () => new Response(JSON.stringify({
        client_id: "https://other.example/client.json",
        redirect_uris: ["https://other.example/callback"],
        grant_types: ["refresh_token"],
        token_endpoint_auth_method: "none",
      }), { status: 200 })) as typeof fetch;
      expect(await resolveClient(env, "https://other.example/client.json")).toBeNull();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("OAuth bounded inputs", () => {
  it("rejects oversized code/token/secret/state/redirect values before lookup", async () => {
    const { env } = makeEnv();
    const registered = await registerClient(env, {
      client_name: "Bounds Agent",
      redirect_uris: ["http://127.0.0.1:8765/callback"],
      token_endpoint_auth_method: "client_secret_post",
    });
    const huge = "x".repeat(5000);
    await expect(tokenEndpoint(env, tokenRequest(), new URLSearchParams({
      grant_type: "authorization_code", client_id: registered.client_id,
      client_secret: registered.client_secret!, code: huge,
      redirect_uri: "http://127.0.0.1:8765/callback", code_verifier: VERIFIER,
    }))).rejects.toMatchObject({ error: "invalid_grant" });
    await expect(tokenEndpoint(env, tokenRequest(), new URLSearchParams({
      grant_type: "refresh_token", client_id: registered.client_id,
      client_secret: registered.client_secret!, refresh_token: huge,
    }))).rejects.toMatchObject({ error: "invalid_grant" });
    await expect(tokenEndpoint(env, tokenRequest(), new URLSearchParams({
      grant_type: "refresh_token", client_id: registered.client_id,
      client_secret: huge, refresh_token: "ownerz_ort_whatever",
    }))).rejects.toMatchObject({ error: "invalid_client" });
    expect(await authenticateOAuthToken(env, `ownerz_oat_${huge}`)).toBeNull();
    await expect(revokeEndpoint(env, tokenRequest(),
      new URLSearchParams({ token: huge, client_id: registered.client_id }))).resolves.toBeUndefined();
    await expect(authorizeRaw(env, registered.client_id, { state: huge }))
      .rejects.toMatchObject({ error: "invalid_request" });
    await expect(authorizeRaw(env, registered.client_id, { scope: huge }))
      .rejects.toMatchObject({ error: "invalid_scope" });
    expect(validateRedirectUri(`https://client.example/${huge}`)).toBe(false);
    expect(await resolveClient(env, huge)).toBeNull();
  });

  it("rejects oversized registration metadata", async () => {
    const { env } = makeEnv();
    await expect(registerClient(env, {
      redirect_uris: [`https://client.example/${"x".repeat(5000)}`],
    })).rejects.toMatchObject({ error: "invalid_redirect_uri" });
    await expect(registerClient(env, {
      redirect_uris: ["https://client.example/callback"],
      scope: "x".repeat(5000),
    })).rejects.toMatchObject({ error: "invalid_client_metadata" });
    await expect(registerClient(env, {
      redirect_uris: Array.from({ length: 11 }, (_, i) => `https://client.example/cb-${i}`),
    })).rejects.toMatchObject({ error: "invalid_redirect_uri" });
  });
});
