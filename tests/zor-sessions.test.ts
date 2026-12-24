import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buyZorSession, extendZorSession, zorBrowse, zorFetch, zorSessionStatus, ZOR_PACKS, zorPackWorstCostUsd } from "../src/zor-sessions";
import { appPage } from "../src/app-page";
import { transformBrowseHtml } from "../src/zor-browse";
import type { AuthContext, Env } from "../src/types";
import { sha512Hex } from "../src/crypto";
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
  for (const migration of ["0001_init.sql", "0032_account_balances_by_network.sql", "0033_ledger_jobs_receipts_by_network.sql", "0035_payment_intents_by_network.sql", "0005_security_ops.sql", "0014_zor_sessions.sql"]) {
    db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  }
  const ts = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, ?, 0, 0, ?)")
    .run("acct_1", auth.walletAddress, balance, ts);
  db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at)
              VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`)
    .run("key_1", "acct_1", "hash", "ownerz_abcd", JSON.stringify(auth.scopes), 10000, ts + 30 * 86400, ts);
  return { env: { DB: new FakeD1(db) } as unknown as Env, db, ts };
}


// Slice 0.6: new ZOR packs are mainnet-only, so Sepolia tests seed a
// session pack paid for before the slice (honored until expiry).
async function seedZorSession(db: any, ts: number) {
  const token = "zor_sess_seeded_prepaid_session_token";
  db.prepare(`INSERT INTO zor_sessions
      (id, account_id, api_key_id, token_hash, pack_minutes, credits, requests_cap, bytes_cap, starts_at, expires_at, created_at)
     VALUES (?, 'acct_1', 'key_1', ?, 10, 15, 60, 25000000, ?, ?, ?)`)
    .run("zor_seeded", await sha512Hex(token), ts, ts + 600, ts);
  return { session_token: token, session_id: "zor_seeded" };
}

describe("zor time sessions", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("packs are priced far above worst-case Cloudflare cost", () => {
    expect(ZOR_PACKS.map((p) => [p.minutes, p.credits])).toEqual([[10, 15], [30, 36], [60, 60]]);
    for (const pack of ZOR_PACKS) {
      const margin = 1 - zorPackWorstCostUsd(pack) / (pack.credits / 100);
      expect(margin).toBeGreaterThan(0.99);
    }
  });
  it("new packs are mainnet-only: buy rejects on Sepolia without charging", async () => {
    const { env, db } = makeEnv();
    await expect(buyZorSession(env, auth, { minutes: 10, idempotency_key: "k1" }))
      .rejects.toMatchObject({ code: "tool_unavailable_on_network" });
    expect(Number((db.prepare("SELECT COUNT(*) AS n FROM zor_sessions").get() as any).n)).toBe(0);
    const balance = db.prepare("SELECT balance_credits FROM accounts WHERE id = 'acct_1'").get() as Record<string, unknown>;
    expect(Number(balance.balance_credits)).toBe(200);
  });
  it("fetch deducts request/bandwidth caps and reports time remaining + warning", async () => {
    const { env, db, ts } = makeEnv();
    const bought = await seedZorSession(db, ts);
    // Move expiry to 90 seconds out: warning must fire (<=2 min).
    db.prepare("UPDATE zor_sessions SET expires_at = ?").run(ts + 90);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html><head><title>T</title></head><body>Hello zor</body></html>",
      { status: 200, headers: { "content-type": "text/html" } })));
    const out = await zorFetch(env, auth, { session_token: bought.session_token, url: "example.com" }) as any;
    expect(out.credits_charged).toBe(0);
    expect(out.text).toContain("Hello zor");
    expect(out.session.requests_remaining).toBe(59);
    expect(out.session.bytes_used).toBeGreaterThan(0);
    expect(out.session.time_remaining_seconds).toBeLessThanOrEqual(90);
    expect(out.session.warning).toBe("session_expiring_soon");
    expect(out.session.warning_message).toContain("running out");
  });
  it("extend is mainnet-only: a prepaid session cannot extend on Sepolia", async () => {
    const { env, db, ts } = makeEnv();
    const bought = await seedZorSession(db, ts);
    db.prepare("UPDATE zor_sessions SET expires_at = ?").run(ts - 60);
    const status = await zorSessionStatus(env, auth, bought.session_token) as any;
    expect(status.session.warning).toBe("session_expired");
    await expect(extendZorSession(env, auth, { session_token: bought.session_token }))
      .rejects.toMatchObject({ code: "tool_unavailable_on_network" });
    const balance = db.prepare("SELECT balance_credits FROM accounts WHERE id = 'acct_1'").get() as Record<string, unknown>;
    expect(Number(balance.balance_credits)).toBe(200);
  });
  it("expired beyond grace and exhausted caps are rejected without fetch", async () => {
    const { env, db, ts } = makeEnv();
    const bought = await seedZorSession(db, ts);
    db.prepare("UPDATE zor_sessions SET expires_at = ?").run(ts - 3600);
    await expect(zorFetch(env, auth, { session_token: bought.session_token, url: "example.com" }))
      .rejects.toMatchObject({ code: "zor_session_expired" });
    await expect(extendZorSession(env, auth, { session_token: bought.session_token }))
      .rejects.toMatchObject({ code: "tool_unavailable_on_network" });
    db.prepare("UPDATE zor_sessions SET expires_at = ?, requests_used = requests_cap").run(ts + 600);
    await expect(zorFetch(env, auth, { session_token: bought.session_token, url: "example.com" }))
      .rejects.toMatchObject({ code: "zor_requests_exhausted" });
  });
  it("browser transform strips scripts/forms and rewrites links/images/css", () => {
    const out = transformBrowseHtml(
      `<html><head><title>Hi</title><link rel="stylesheet" href="/a.css"><script>alert(1)</script></head>
       <body onclick="x()"><a href="/next">Next</a><a href="javascript:evil()">Bad</a>
       <img src="/i.png" srcset="/i2.png 2x" alt="pic">
       <form action="https://evil.example/login"><input type="password"><input type="submit" value="Go"></form>
       <iframe src="https://evil.example"></iframe></body></html>`,
      "https://example.com/page");
    expect(out.title).toBe("Hi");
    expect(out.html).not.toContain("alert(1)");
    expect(out.html).not.toContain("onclick");
    expect(out.html).not.toContain("evil.example");
    expect(out.html).toContain('data-zor-url="https://example.com/next"');
    expect(out.html).toContain('data-zor-img="https://example.com/i.png"');
    expect(out.html).not.toContain('src="/i.png"');
    expect(out.html).toContain("zor-navigate");
    expect(out.html).toContain("disabled");
    expect(out.stylesheets).toEqual(["https://example.com/a.css"]);
    expect(out.images).toEqual(["https://example.com/i.png"]);
  });
  it("browse consumes session caps and returns proxied html", async () => {
    const { env, db, ts } = makeEnv();
    const bought = await seedZorSession(db, ts);
    vi.stubGlobal("fetch", vi.fn(async (url: string) => String(url).endsWith(".css")
      ? new Response("body{color:red}", { status: 200, headers: { "content-type": "text/css" } })
      : new Response(`<html><head><title>P</title><link rel="stylesheet" href="/a.css"></head><body><a href="/x">X</a></body></html>`,
        { status: 200, headers: { "content-type": "text/html" } })));
    const out = await zorBrowse(env, auth, { session_token: bought.session_token, url: "example.com" }) as any;
    expect(out.html).toContain("color:red");
    expect(out.html).toContain('data-zor-url="https://example.com/x"');
    expect(out.session.requests_remaining).toBe(59);
    expect(out.session.bytes_used).toBeGreaterThan(0);
    expect(out.session.time_remaining_seconds).toBeGreaterThan(0);
  });
  it("web modal shows packs, countdown warning and extend button", () => {
    const html = appPage("https://ownerz.example") + APP_CLIENT_JS;
    expect(html).toContain("10 min · 15 credits");
    expect(html).toContain("Extend +10 min · 12 credits");
    expect(html).toContain("session time running out");
    expect(html).toContain("/api/zor/sessions");
    expect(html).toContain("/api/zor/extend");
    expect(html).toContain("zorFrame");
    expect(html).toContain('sandbox="allow-scripts"');
    expect(html).toContain("zorAddress");
    expect(html).toContain("zorBack");
    expect(html).toContain("/api/zor/browse");
  });
});
