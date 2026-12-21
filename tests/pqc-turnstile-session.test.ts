import { afterEach, describe, expect, it, vi } from "vitest";
import { verifyTurnstile } from "../src/turnstile";
import {
  authenticateSession,
  createWebSession,
  requireFreshSignature,
  revokeWebSession,
  sessionCookieHeader,
  sessionTokenFromRequest,
  touchWebSession,
  SESSION_TTL_SECONDS,
} from "../src/session";
import type { AuthContext, Env } from "../src/types";

/**
 * Negative vectors for the PQC best-practices slice: Turnstile must fail
 * closed when enforced, and corrupt/oversized session state must never
 * authenticate, renew, or satisfy the step-up window.
 */

const enabledEnv = { TURNSTILE_ENABLED: "true", TURNSTILE_SECRET_KEY: "secret" } as Env;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("turnstile fail-closed", () => {
  it("keeps documented disabled behavior when flag or secret is absent", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(verifyTurnstile({} as Env, "")).resolves.toBeUndefined();
    await expect(verifyTurnstile({ TURNSTILE_SECRET_KEY: "secret" } as Env, "")).resolves.toBeUndefined();
    await expect(verifyTurnstile({ TURNSTILE_ENABLED: "false", TURNSTILE_SECRET_KEY: "secret" } as Env, "")).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects missing, non-string, and oversized tokens without calling siteverify", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(verifyTurnstile(enabledEnv, "")).rejects.toMatchObject({ code: "captcha_required", status: 403 });
    await expect(verifyTurnstile(enabledEnv, undefined)).rejects.toMatchObject({ code: "captcha_required", status: 403 });
    await expect(verifyTurnstile(enabledEnv, 12345)).rejects.toMatchObject({ code: "captcha_required", status: 403 });
    await expect(verifyTurnstile(enabledEnv, "x".repeat(2049))).rejects.toMatchObject({ code: "captcha_failed", status: 403 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("accepts only boolean success=true, with a bounded timeout signal", async () => {
    let seenInit: RequestInit | undefined;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      seenInit = init;
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }));
    await expect(verifyTurnstile(enabledEnv, "token", "203.0.113.7")).resolves.toBeUndefined();
    expect(seenInit?.signal).toBeInstanceOf(AbortSignal);
    expect(String(seenInit?.body)).toContain("remoteip=203.0.113.7");
  });

  it.each([
    ["success=false", async () => new Response(JSON.stringify({ success: false }), { status: 200 })],
    ["missing success", async () => new Response(JSON.stringify({}), { status: 200 })],
    ["success as string", async () => new Response(JSON.stringify({ success: "true" }), { status: 200 })],
    ["malformed JSON", async () => new Response("<html>oops", { status: 200 })],
    ["non-2xx with success=true", async () => new Response(JSON.stringify({ success: true }), { status: 500 })],
    ["network error", async () => { throw new TypeError("fetch failed"); }],
    ["timeout abort", async () => { throw new DOMException("timed out", "TimeoutError"); }],
  ])("denies on %s", async (_label, impl) => {
    vi.stubGlobal("fetch", vi.fn(impl));
    await expect(verifyTurnstile(enabledEnv, "token")).rejects.toMatchObject({ code: "captcha_failed", status: 403 });
  });

  it("does not forward an oversized remoteIp", async () => {
    let seenBody = "";
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      seenBody = String(init.body);
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }));
    await verifyTurnstile(enabledEnv, "token", "x".repeat(200));
    expect(seenBody).not.toContain("remoteip");
  });
});

// --- Session harness: real SQLite behind the D1-shaped fake (as session.test.ts) ---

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
    .run("key_1", "acct_1", "hash", "ownerz_abcd", JSON.stringify(["tools:run"]), 10000, ts + 30 * 86400, ts);
  const env = { DB: new FakeD1(db), KV: {}, STARKNET_CHAIN_ID: "SN_SEPOLIA" } as unknown as Env;
  return { env, db, ts };
}

const cookieRequest = (token: string) =>
  new Request("https://ownerz.example/api/balance", { headers: { cookie: `ownerz_session=${token}` } });

describe("session negative vectors", () => {
  it("issues a 256-bit token and stores only its SHA-512 hash", async () => {
    const { env, db } = makeEnv();
    const { token } = await createWebSession(env, "acct_1", "key_1", WALLET);
    expect(token).toMatch(/^ownerz_sess_[A-Za-z0-9_-]{43}$/);
    const row = db.prepare("SELECT token_hash FROM web_sessions").get() as Record<string, unknown>;
    expect(String(row.token_hash)).toMatch(/^[0-9a-f]{128}$/);
    expect(String(row.token_hash)).not.toContain(token);
  });

  it("bounds presented cookie tokens before hashing/lookup", async () => {
    const { env } = makeEnv();
    const oversized = "x".repeat(257);
    expect(sessionTokenFromRequest(cookieRequest(oversized))).toBe("");
    expect(await authenticateSession(env, cookieRequest(oversized))).toBeNull();
    expect(await revokeWebSession(env, cookieRequest(oversized))).toBe(false);
    expect(await touchWebSession(env, cookieRequest(oversized))).toBeNull();
  });

  it("fails closed on corrupt expiry, scopes, and spending cap rows", async () => {
    const { env, db } = makeEnv();
    const { token, sessionId } = await createWebSession(env, "acct_1", "key_1", WALLET);
    expect((await authenticateSession(env, cookieRequest(token)))?.accountId).toBe("acct_1");

    // NaN expiry compared as "not expired" before this fix.
    db.prepare("UPDATE web_sessions SET expires_at = 'not-a-number' WHERE id = ?").run(sessionId);
    expect(await authenticateSession(env, cookieRequest(token))).toBeNull();
    db.prepare("UPDATE web_sessions SET expires_at = ? WHERE id = ?").run(Math.floor(Date.now() / 1000) + 3600, sessionId);

    db.prepare("UPDATE api_keys SET expires_at = 'not-a-number' WHERE id = 'key_1'").run();
    expect(await authenticateSession(env, cookieRequest(token))).toBeNull();
    db.prepare("UPDATE api_keys SET expires_at = ? WHERE id = 'key_1'").run(Math.floor(Date.now() / 1000) + 3600);

    db.prepare("UPDATE api_keys SET scopes = '{broken json' WHERE id = 'key_1'").run();
    expect(await authenticateSession(env, cookieRequest(token))).toBeNull();
    db.prepare("UPDATE api_keys SET scopes = ? WHERE id = 'key_1'").run(JSON.stringify({ tools: true }));
    expect(await authenticateSession(env, cookieRequest(token))).toBeNull();
    db.prepare("UPDATE api_keys SET scopes = ? WHERE id = 'key_1'").run(JSON.stringify(["tools:run"]));

    db.prepare("UPDATE api_keys SET spending_cap_credits = 'not-a-number' WHERE id = 'key_1'").run();
    expect(await authenticateSession(env, cookieRequest(token))).toBeNull();
  });

  it("never renews an expired or revoked session", async () => {
    const { env, db, ts } = makeEnv();
    const expired = await createWebSession(env, "acct_1", "key_1", WALLET);
    db.prepare("UPDATE web_sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?")
      .run(ts - 7200, ts - 1, expired.sessionId);
    expect(await touchWebSession(env, cookieRequest(expired.token))).toBeNull();
    const row = db.prepare("SELECT expires_at FROM web_sessions WHERE id = ?").get(expired.sessionId) as Record<string, unknown>;
    expect(Number(row.expires_at)).toBe(ts - 1);

    const revoked = await createWebSession(env, "acct_1", "key_1", WALLET);
    db.prepare("UPDATE web_sessions SET last_seen_at = ?, revoked_at = ? WHERE id = ?")
      .run(ts - 7200, ts, revoked.sessionId);
    expect(await touchWebSession(env, cookieRequest(revoked.token))).toBeNull();
  });

  it("step-up rejects future or missing authenticated_at, accepts fresh", () => {
    const base = { authMethod: "session" } as AuthContext;
    const ts = Math.floor(Date.now() / 1000);
    expect(() => requireFreshSignature({ ...base, sessionAuthenticatedAt: ts })).not.toThrow();
    expect(() => requireFreshSignature({ ...base, sessionAuthenticatedAt: ts + 3600 })).toThrow("fresh wallet signature");
    expect(() => requireFreshSignature({ ...base, sessionAuthenticatedAt: Number.NaN })).toThrow("fresh wallet signature");
    expect(() => requireFreshSignature({ ...base, sessionAuthenticatedAt: undefined })).toThrow("fresh wallet signature");
    expect(() => requireFreshSignature({ ...base, authMethod: "api_key", sessionAuthenticatedAt: undefined })).not.toThrow();
  });

  it("clamps cookie Max-Age to [0, session TTL]", () => {
    const request = new Request("https://ownerz.example/");
    expect(sessionCookieHeader("t", request, SESSION_TTL_SECONDS * 10)).toContain(`Max-Age=${SESSION_TTL_SECONDS}`);
    expect(sessionCookieHeader("t", request, -5)).toContain("Max-Age=0");
    expect(sessionCookieHeader("t", request, Number.NaN)).toContain("Max-Age=0");
  });
});
