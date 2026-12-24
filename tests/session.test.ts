import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { authenticate } from "../src/core";
import {
  authenticateSession,
  createWebSession,
  requireFreshSignature,
  revokeWebSession,
  sessionCookieHeader,
  touchWebSession,
  SESSION_TTL_SECONDS, SESSION_ABSOLUTE_TTL_SECONDS,
} from "../src/session";
import { homePage } from "../src/web";
import { appPage } from "../src/app-page";
import type { Env } from "../src/types";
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
    const results = [];
    for (const statement of statements) results.push(await statement.run());
    return results;
  }
}

const WALLET = `0x${"a".repeat(64)}`;

function makeEnv() {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const migration of ["0001_init.sql", "0032_account_balances_by_network.sql", "0033_ledger_jobs_receipts_by_network.sql", "0035_payment_intents_by_network.sql", "0005_security_ops.sql", "0009_web_sessions.sql", "0023_oauth.sql", "0025_api_key_kinds.sql", "0009_web_sessions.sql", "0034_credentials_by_network.sql"]) {
    db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  }
  const ts = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, 325, 0, 0, ?)")
    .run("acct_1", WALLET, ts);
  db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at)
              VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`)
    .run("key_1", "acct_1", "hash", "ownerz_abcd", JSON.stringify(["tools:run", "balance:read"]), 10000, ts + 30 * 86400, ts);
  const env = { DB: new FakeD1(db), KV: {}, STARKNET_CHAIN_ID: "SN_SEPOLIA" } as unknown as Env;
  return { env, db, ts };
}

function cookieRequest(token: string, init: RequestInit = {}) {
  return new Request("https://ownerz.example/api/balance", {
    ...init,
    headers: { cookie: `ownerz_session=${token}`, ...(init.headers as Record<string, string> | undefined) },
  });
}

describe("persistent web session (sign once)", () => {
  it("authenticates by cookie, stores only the token hash, cookie is httpOnly Path=/", async () => {
    const { env, db } = makeEnv();
    const { token, expiresAt } = await createWebSession(env, "acct_1", "key_1", WALLET);
    const row = db.prepare("SELECT token_hash FROM web_sessions").get() as Record<string, unknown>;
    expect(String(row.token_hash)).not.toContain(token);
    expect(expiresAt - Math.floor(Date.now() / 1000)).toBeGreaterThan(SESSION_TTL_SECONDS - 60);
    const header = sessionCookieHeader(token, new Request("https://ownerz.example/"));
    expect(header).toContain("HttpOnly");
    expect(header).toContain("Path=/");
    expect(header).toContain("SameSite=Lax");
    expect(header).toContain("Secure");
    const auth = await authenticate(env, cookieRequest(token));
    expect(auth?.accountId).toBe("acct_1");
    expect(auth?.authMethod).toBe("session");
    expect(auth?.apiKeyId).toBe("key_1");
  });

  it("requires the CSRF header for cookie mutations, rejects cross-origin", async () => {
    const { env } = makeEnv();
    const { token } = await createWebSession(env, "acct_1", "key_1", WALLET);
    const noHeader = cookieRequest(token, { method: "POST" });
    expect(await authenticateSession(env, noHeader)).toBeNull();
    const withHeader = cookieRequest(token, { method: "POST", headers: { "x-ownerz-csrf": "1", origin: "https://ownerz.example" } });
    expect((await authenticateSession(env, withHeader))?.accountId).toBe("acct_1");
    const crossOrigin = cookieRequest(token, { method: "POST", headers: { "x-ownerz-csrf": "1", origin: "https://evil.example" } });
    expect(await authenticateSession(env, crossOrigin)).toBeNull();
  });

  it("dies on logout, expiry, and bound-key revocation", async () => {
    const { env, db, ts } = makeEnv();
    const first = await createWebSession(env, "acct_1", "key_1", WALLET);
    expect(await revokeWebSession(env, cookieRequest(first.token, { method: "POST" }))).toBe(true);
    expect(await authenticateSession(env, cookieRequest(first.token))).toBeNull();

    const second = await createWebSession(env, "acct_1", "key_1", WALLET);
    db.prepare("UPDATE web_sessions SET expires_at = ? WHERE id = ?").run(ts - 1, second.sessionId);
    expect(await authenticateSession(env, cookieRequest(second.token))).toBeNull();

    const third = await createWebSession(env, "acct_1", "key_1", WALLET);
    db.prepare("UPDATE api_keys SET revoked_at = ? WHERE id = 'key_1'").run(ts);
    expect(await authenticateSession(env, cookieRequest(third.token))).toBeNull();
  });

  it("slides expiry at most hourly and step-up gates sensitive actions", async () => {
    const { env, db, ts } = makeEnv();
    const { token, sessionId } = await createWebSession(env, "acct_1", "key_1", WALLET);
    expect(await touchWebSession(env, cookieRequest(token))).toBeNull();
    db.prepare("UPDATE web_sessions SET last_seen_at = ?, expires_at = ?, authenticated_at = ? WHERE id = ?")
      .run(ts - 7200, ts + 3600, ts - 3600, sessionId);
    const renewed = await touchWebSession(env, cookieRequest(token));
    expect(renewed).toContain("ownerz_session=");
    const row = db.prepare("SELECT expires_at FROM web_sessions WHERE id = ?").get(sessionId) as Record<string, unknown>;
    expect(Number(row.expires_at)).toBeGreaterThan(ts + SESSION_TTL_SECONDS - 60);

    const auth = await authenticateSession(env, cookieRequest(token));
    expect(auth).not.toBeNull();
    expect(() => requireFreshSignature(auth!)).toThrow("fresh wallet signature");
    expect(() => requireFreshSignature({ ...auth!, authMethod: "api_key" })).not.toThrow();
    db.prepare("UPDATE web_sessions SET authenticated_at = ? WHERE id = ?").run(ts, sessionId);
    const fresh = await authenticateSession(env, cookieRequest(token));
    expect(() => requireFreshSignature(fresh!)).not.toThrow();
  });
  it("absolute cap: sliding renewal never passes 30 days from creation", async () => {
    const { env, db, ts } = makeEnv();
    const { token, sessionId } = await createWebSession(env, "acct_1", "key_1", WALLET);
    const created = ts - SESSION_ABSOLUTE_TTL_SECONDS + 3600;
    db.prepare("UPDATE web_sessions SET created_at = ?, last_seen_at = ?, expires_at = ? WHERE id = ?")
      .run(created, ts - 7200, ts + 3600, sessionId);
    await touchWebSession(env, cookieRequest(token));
    const row = db.prepare("SELECT expires_at FROM web_sessions WHERE id = ?").get(sessionId) as Record<string, unknown>;
    expect(Number(row.expires_at)).toBeLessThanOrEqual(created + SESSION_ABSOLUTE_TTL_SECONDS);
    db.prepare("UPDATE web_sessions SET created_at = ?, expires_at = ? WHERE id = ?")
      .run(ts - SESSION_ABSOLUTE_TTL_SECONDS - 1, ts + 3600, sessionId);
    expect(await authenticateSession(env, cookieRequest(token))).toBeNull();
    expect(await touchWebSession(env, cookieRequest(token))).toBeNull();
  });
});

describe("session shared between home and /app", () => {
  const home = homePage("https://ownerz.example", "", { paymentsEnabled: true }) + HOME_CLIENT_JS;
  const app = appPage("https://ownerz.example") + APP_CLIENT_JS;

  it("home restores from /api/session without signing and preserves returnTo", () => {
    expect(home).toContain('fetchJson("/api/session"');
    expect(home).toContain("session_restored_no_sign");
    expect(home).toContain("No signature needed");
    expect(home).toContain("returnToPath");
    expect(home).toContain("Return to the app");
    expect(home).toContain("/api/session/logout");
    // API key is no longer persisted in sessionStorage by the home page.
    expect(home).not.toContain('sessionStorage.setItem("ownerz_session_key"');
  });

  it("/app connects inline, shares the cookie session, and links add-credits with returnTo", () => {
    expect(app).toContain('id="connectWallet"');
    expect(app).toContain("connectWalletInline");
    expect(app).toContain('href="/?returnTo=/%23catalog"');
    expect(app).toContain("/api/session");
    expect(app).toContain("no signature was needed");
    expect(app).not.toContain("Connect your wallet on the home page first");
    const scripts = [...app.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    for (const script of scripts) expect(() => new Function(script)).not.toThrow();
  });
});
