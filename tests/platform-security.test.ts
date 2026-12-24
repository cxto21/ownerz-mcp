import { describe, expect, it } from "vitest";
import { tokenHashHex } from "../src/crypto";
import {
  cleanupPlatform, createPlatformApp, recoverPlatformBilling, retryPlatformWebhooks,
} from "../src/platform";
import type { PlatformEnv } from "../src/platform/shared";
import { channelCredits } from "../src/private-channels";
import { redactSecrets } from "../src/secret-redaction";
import { createWebSession } from "../src/session";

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
const { readFileSync, readdirSync } = await import("node:fs" as string) as {
  readFileSync(path: string, encoding: string): string;
  readdirSync(path: string): string[];
};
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

const ORIGIN = "https://ownerz.naiamstudio.com";
const APP_ORIGIN = "https://app.example.com";
const DEV_KEY = "ownerz_dev_key_for_platform_security_0123456789";
const VERIFIER = "connect-verifier-0123456789-abcdefghijklmnopqrstuvwxyz-0123";
let devHeaders: Record<string, string> = {};
let devWallet = "";
let userWallet = "";

async function makeEnv() {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const migration of readdirSync(join(root, "migrations")).sort()) {
    db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  }
  const ts = Math.floor(Date.now() / 1000);
  devWallet = `0x${"a".repeat(64)}`;
  userWallet = `0x${"b".repeat(64)}`;
  for (const [id, wallet] of [["acct_dev", devWallet], ["acct_user", userWallet]] as const) {
    db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, 100000, 0, 0, ?)")
      .run(id, wallet, ts);
    db.prepare("INSERT INTO account_balances (account_id, network, available_credits, reserved_credits, spent_credits) VALUES (?, 'starknet-sepolia', 100000, 0, 0)")
      .run(id);
  }
  db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at, kind, network)
              VALUES (?, ?, ?, 'ownerz_dev', ?, 100000, 0, ?, ?, 'user', 'starknet-sepolia')`)
    .run("key_dev", "acct_dev", await tokenHashHex(DEV_KEY),
      JSON.stringify(["tools:run", "topup:create", "balance:read", "platform:manage"]), ts + 86400, ts);
  db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at, kind, network)
              VALUES (?, ?, 'session-backing-hash', 'ownerz_sess', ?, 100000, 0, ?, ?, 'session', 'starknet-sepolia')`)
    .run("key_user_session", "acct_user",
      JSON.stringify(["tools:run", "topup:create", "balance:read"]), ts + 30 * 86400, ts);
  const env = {
    DB: new FakeD1(db), KV: new FakeKV(), PLATFORM_ENABLED: "true",
    STARKNET_CHAIN_ID: "SN_SEPOLIA",
    RESULT_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64"),
  } as unknown as PlatformEnv;
  const session = await createWebSession(env, "acct_dev", "key_dev", devWallet);
  devHeaders = { cookie: `ownerz_session=${session.token}`, "x-ownerz-csrf": "1" };
  return { env, db, ts };
}
function req(app: ReturnType<typeof createPlatformApp>, env: PlatformEnv, path: string, init: RequestInit = {}) {
  return app.request(`${ORIGIN}${path}`, init, env as unknown as Record<string, unknown>);
}
const json = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({
  method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body),
});
const sk = (product: Record<string, any>) => ({ authorization: `Bearer ${product.secret_key}` });
async function register(app: ReturnType<typeof createPlatformApp>, env: PlatformEnv, extra: Record<string, unknown> = {}) {
  const response = await req(app, env, "/api/platform/products", json({
    name: "Demo Product", slug: "demo-product", billing_mode: "developer",
    allowed_origins: [APP_ORIGIN], redirect_uris: [`${APP_ORIGIN}/callback`],
    webhook_url: "https://hooks.example.com/ownerz", ...extra,
  }, devHeaders));
  expect(response.status).toBe(201);
  return response.json() as Promise<Record<string, any>>;
}
function balance(db: DatabaseSyncInstance, accountId: string): number {
  return Number((db.prepare("SELECT available_credits FROM account_balances WHERE account_id = ?")
    .get(accountId) as Record<string, unknown>).available_credits);
}
function setBalance(db: DatabaseSyncInstance, accountId: string, credits: number) {
  db.prepare("UPDATE account_balances SET available_credits = ? WHERE account_id = ?").run(credits, accountId);
  db.prepare("UPDATE accounts SET balance_credits = ? WHERE id = ?").run(credits, accountId);
}
async function userCookie(env: PlatformEnv): Promise<string> {
  const { token } = await createWebSession(env, "acct_user", "key_user_session", userWallet);
  return `ownerz_session=${token}`;
}
async function challenge(): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(VERIFIER));
  return Buffer.from(digest).toString("base64url");
}
function authorizeQuery(product: Record<string, any>, chal: string, extra: Record<string, string> = {}) {
  return new URLSearchParams({
    publishable_key: product.publishable_key, redirect_uri: `${APP_ORIGIN}/callback`,
    response_type: "code", code_challenge: chal, code_challenge_method: "S256",
    scope: "platform:read storage:read storage:write billing:charge channels:create payments:create unlocks:create entitlements:read",
    state: "state-security-1", spending_cap_credits: "500", ...extra,
  });
}
async function connectSession(app: ReturnType<typeof createPlatformApp>, env: PlatformEnv,
  product: Record<string, any>, grantedCap = "500") {
  const cookie = await userCookie(env);
  const query = authorizeQuery(product, await challenge());
  const page = await req(app, env, `/connect/authorize?${query}`, { headers: { cookie } });
  expect(page.status).toBe(200);
  const html = await page.text();
  const csrf = html.match(/name="csrf" value="([^"]+)"/)?.[1];
  const form = new URLSearchParams(query);
  form.delete("spending_cap_credits");
  form.set("requested_spending_cap_credits", "500");
  form.set("granted_spending_cap_credits", grantedCap);
  form.set("csrf", csrf!);
  form.set("decision", "approve");
  for (const scope of query.get("scope")!.split(" ")) form.append("granted_scope", scope);
  const approved = await req(app, env, "/connect/authorize", {
    method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
    body: form.toString(), redirect: "manual",
  });
  expect(approved.status).toBe(302);
  const code = new URL(approved.headers.get("location")!).searchParams.get("code")!;
  const exchanged = await req(app, env, "/api/platform/connect/token", json({
    code, code_verifier: VERIFIER, redirect_uri: `${APP_ORIGIN}/callback`,
    publishable_key: product.publishable_key,
  }, { origin: APP_ORIGIN }));
  expect(exchanged.status).toBe(200);
  return exchanged.json() as Promise<Record<string, any>>;
}
async function insertSubject(db: DatabaseSyncInstance, product: Record<string, any>, grant: boolean) {
  const subject = `sub_test_${Math.random().toString(36).slice(2, 12)}`;
  const ts = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO platform_connect_users (id, product_id, account_id, subject, created_at) VALUES (?, ?, 'acct_user', ?, ?)")
    .run(`pcu_${subject}`, product.product_id, subject, ts);
  if (grant) {
    db.prepare(`INSERT INTO platform_sessions (id, token_hash, product_id, account_id, scopes,
        spending_cap_credits, spent_credits, expires_at, created_at) VALUES (?, ?, ?, 'acct_user', ?, 10000, 0, ?, ?)`)
      .run(`psess_${subject}`, await tokenHashHex(`grant-${subject}`), product.product_id,
        JSON.stringify(["platform:read", "billing:charge", "storage:read", "storage:write",
          "channels:create", "payments:create", "unlocks:create", "entitlements:read"]), ts + 3600, ts);
  }
  return subject;
}
function expectSecurityHeaders(response: Response) {
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.headers.get("x-frame-options")).toBe("DENY");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
}

describe("platform security regressions", () => {
  it("F1: bearer variants cannot manage; only platform:manage unexhausted bearer reads", async () => {
    const { env, db, ts } = await makeEnv();
    const app = createPlatformApp();
    const variants: Array<[string, string, string[], number, number]> = [
      ["trial", "trial", ["platform:manage"], 1000, 0],
      ["readonly", "user", ["balance:read"], 1000, 0],
      ["exhausted", "user", ["platform:manage"], 100, 100],
      ["manage", "user", ["platform:manage"], 1000, 0],
    ];
    for (const [name, kind, scopes, cap, spent] of variants) {
      const token = `ownerz_${name}_key_0123456789abcdef`;
      db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at, kind, network)
                  VALUES (?, 'acct_dev', ?, ?, ?, ?, ?, ?, ?, ?, 'starknet-sepolia')`)
        .run(`key_${name}`, await tokenHashHex(token), name, JSON.stringify(scopes), cap, spent, ts + 86400, ts, kind);
      const headers = { authorization: `Bearer ${token}` };
      const sensitive = await req(app, env, "/api/platform/products", json(
        { name: "Nope", slug: `nope-${name}` }, headers));
      expect(sensitive.status).toBe(403);
      const read = await req(app, env, "/api/platform/products", { headers });
      expect(read.status).toBe(name === "manage" ? 200 : 403);
    }
    // Malformed Authorization never falls back to the cookie.
    const malformed = await req(app, env, "/api/platform/products", {
      headers: { ...devHeaders, authorization: "Basic abc" },
    });
    expect(malformed.status).toBe(401);
    // Stale and future wallet signatures cannot do sensitive management.
    for (const authenticatedAt of [ts - 100000, ts + 100000]) {
      db.prepare("UPDATE web_sessions SET authenticated_at = ? WHERE account_id = 'acct_dev'").run(authenticatedAt);
      const stale = await req(app, env, "/api/platform/products", json(
        { name: "Stale", slug: `stale-${authenticatedAt}` }, devHeaders));
      expect(stale.status).toBe(403);
    }
    db.prepare("UPDATE web_sessions SET authenticated_at = ? WHERE account_id = 'acct_dev'").run(ts);
  });

  it("F2/F3/F6/F8: consent, headers, minimal view, connect binding", async () => {
    const { env, db } = await makeEnv();
    const app = createPlatformApp({ fetchImpl: (async () => new Response("ok")) as typeof fetch });
    const product = await register(app, env);
    const health = await req(app, env, "/api/platform/health");
    expectSecurityHeaders(health);
    const options = await req(app, env, "/api/platform/product", {
      method: "OPTIONS", headers: { origin: APP_ORIGIN, "access-control-request-method": "GET" },
    });
    expect(options.status).toBe(204);
    expectSecurityHeaders(options);
    const pkView = await req(app, env, "/api/platform/product", {
      headers: { authorization: `Bearer ${product.publishable_key}`, origin: APP_ORIGIN },
    });
    expectSecurityHeaders(pkView);
    const view = await pkView.json() as Record<string, any>;
    expect(view).not.toHaveProperty("webhook_url");
    expect(view).not.toHaveProperty("redirect_uris");
    expect(view).not.toHaveProperty("allowed_origins");
    expect(view).not.toHaveProperty("daily_cap_credits");
    expect(view).not.toHaveProperty("storage_quota_bytes");

    const cookie = await userCookie(env);
    const chal = await challenge();
    const noState = authorizeQuery(product, chal); noState.delete("state");
    expect((await req(app, env, `/connect/authorize?${noState}`, { headers: { cookie } })).status).toBe(400);
    const productIdPath = authorizeQuery(product, chal, { product_id: product.product_id });
    expect((await req(app, env, `/connect/authorize?${productIdPath}`, { headers: { cookie } })).status).toBe(400);
    const query = authorizeQuery(product, chal);
    const page = await req(app, env, `/connect/authorize?${query}`, { headers: { cookie } });
    expectSecurityHeaders(page);
    expect(page.headers.get("content-security-policy")).toContain(`form-action 'self' ${APP_ORIGIN}`);
    const html = await page.text();
    expect(html).toContain("demo-product");
    expect(html).toContain(APP_ORIGIN);
    expect(html).toContain("Check the slug and redirect origin");
    expect(html).not.toMatch(/value="billing:charge" checked/);
    expect(html).not.toMatch(/value="storage:write" checked/);
    const csrf = html.match(/name="csrf" value="([^"]+)"/)?.[1]!;
    const badCap = new URLSearchParams(query);
    badCap.delete("spending_cap_credits");
    badCap.set("requested_spending_cap_credits", "500");
    badCap.set("granted_spending_cap_credits", "250");
    badCap.set("csrf", csrf); badCap.set("decision", "approve");
    badCap.append("granted_scope", "platform:read");
    const badCapResponse = await req(app, env, "/connect/authorize", {
      method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
      body: badCap.toString(), redirect: "manual",
    });
    expect(badCapResponse.status).toBe(400);
    expectSecurityHeaders(badCapResponse);
    const tampered = new URLSearchParams(badCap);
    tampered.set("granted_spending_cap_credits", "500");
    tampered.set("state", "state-tampered-1");
    expect((await req(app, env, "/connect/authorize", {
      method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
      body: tampered.toString(), redirect: "manual",
    })).status).toBe(403);

    const session = await connectSession(app, env, product);
    expect(session.session_id).toMatch(/^psess_/);
    // A second publishable key cannot exchange codes bound to the first,
    // and a secret without connect:exchange cannot exchange at all.
    const secondPk = await req(app, env, `/api/platform/products/${product.product_id}/keys`,
      json({ kind: "publishable" }, devHeaders));
    const secondPkBody = await secondPk.json() as Record<string, any>;
    const cookie2 = await userCookie(env);
    const query2 = authorizeQuery(product, chal, { state: "state-security-2" });
    const page2 = await req(app, env, `/connect/authorize?${query2}`, { headers: { cookie: cookie2 } });
    const csrf2 = (await page2.text()).match(/name="csrf" value="([^"]+)"/)?.[1]!;
    const form2 = new URLSearchParams(query2);
    form2.delete("spending_cap_credits");
    form2.set("requested_spending_cap_credits", "500");
    form2.set("granted_spending_cap_credits", "0");
    form2.set("csrf", csrf2); form2.set("decision", "approve");
    form2.append("granted_scope", "platform:read");
    const approved2 = await req(app, env, "/connect/authorize", {
      method: "POST", headers: { cookie: cookie2, "content-type": "application/x-www-form-urlencoded" },
      body: form2.toString(), redirect: "manual",
    });
    expectSecurityHeaders(approved2);
    const code2 = new URL(approved2.headers.get("location")!).searchParams.get("code")!;
    const wrongPk = await req(app, env, "/api/platform/connect/token", json({
      code: code2, code_verifier: VERIFIER, redirect_uri: `${APP_ORIGIN}/callback`,
      publishable_key: secondPkBody.publishable_key,
    }, { origin: APP_ORIGIN }));
    expect(wrongPk.status).toBe(400);
    expectSecurityHeaders(wrongPk);
    const noExchange = await req(app, env, `/api/platform/products/${product.product_id}/keys`,
      json({ kind: "secret", scopes: ["platform:read"] }, devHeaders));
    const noExchangeBody = await noExchange.json() as Record<string, any>;
    const secretExchange = await req(app, env, "/api/platform/connect/token", json({
      code: code2, code_verifier: VERIFIER, redirect_uri: `${APP_ORIGIN}/callback`,
    }, { authorization: `Bearer ${noExchangeBody.secret_key}` }));
    expect(secretExchange.status).toBe(403);
    expect(db.prepare("SELECT COUNT(*) AS n FROM platform_sessions").get()).toBeTruthy();
  });

  it("F4: cap0, subject without grant, refunded terminal, caps not restored", async () => {
    const { env, db } = await makeEnv();
    const app = createPlatformApp({ fetchImpl: (async () => new Response("ok")) as typeof fetch });
    const capped = await register(app, env, { slug: "cap-zero", secret_key_spending_cap_credits: 0 });
    expect((await req(app, env, "/api/platform/billing/charge", json(
      { credits: 1, idempotency_key: "cap0" }, sk(capped)))).status).toBe(402);

    const userProduct = await register(app, env, { slug: "user-no-grant", billing_mode: "user" });
    const subject = await insertSubject(db, userProduct, false);
    const noGrant = await req(app, env, "/api/platform/billing/charge", json(
      { credits: 10, idempotency_key: "no-grant", subject }, sk(userProduct)));
    expect(noGrant.status).toBe(403);
    expect((await noGrant.json() as Record<string, any>).code).toBe("user_authorization_required");

    const daily = await register(app, env, { slug: "daily-refund", daily_cap_credits: 100 });
    const before = balance(db, "acct_dev");
    const charged = await req(app, env, "/api/platform/billing/charge", json(
      { credits: 100, idempotency_key: "daily-1" }, sk(daily)));
    const chargedBody = await charged.json() as Record<string, any>;
    await req(app, env, `/api/platform/billing/operations/${chargedBody.operation_id}/refund`, json({}, sk(daily)));
    expect(balance(db, "acct_dev")).toBe(before);
    const replay = await req(app, env, "/api/platform/billing/charge", json(
      { credits: 100, idempotency_key: "daily-1" }, sk(daily)));
    expect((await replay.json() as Record<string, any>).status).toBe("refunded");
    expect(balance(db, "acct_dev")).toBe(before);
    const again = await req(app, env, "/api/platform/billing/charge", json(
      { credits: 100, idempotency_key: "daily-2" }, sk(daily)));
    expect(again.status).toBe(429); // refund does not restore daily headroom
  });

  it("F4: hybrid channel retry nets exactly once after upstream failure", async () => {
    const { env, db } = await makeEnv();
    const app = createPlatformApp({ fetchImpl: (async () => new Response("ok")) as typeof fetch });
    const product = await register(app, env, {
      slug: "hybrid-retry", billing_mode: "hybrid", developer_share_bps: 5000,
    });
    const subject = await insertSubject(db, product, true);
    const fee = channelCredits(86400);
    setBalance(db, "acct_dev", fee - 1);
    const userBefore = balance(db, "acct_user");
    const input = {
      access_verifier: "c".repeat(128), expires_in_seconds: 86400,
      idempotency_key: "hybrid-retry-1", subject,
    };
    const failed = await req(app, env, "/api/platform/channels", json(input, sk(product)));
    expect(failed.status).toBe(402);
    expect(balance(db, "acct_user")).toBe(userBefore); // user share refunded
    setBalance(db, "acct_dev", 100000);
    const devBefore = balance(db, "acct_dev");
    const created = await req(app, env, "/api/platform/channels", json(input, sk(product)));
    expect(created.status).toBe(201);
    const body = await created.json() as Record<string, any>;
    expect(balance(db, "acct_user")).toBe(userBefore - body.platform_billing.user_credits);
    expect(balance(db, "acct_dev")).toBe(devBefore - body.platform_billing.developer_credits);
    const replay = await req(app, env, "/api/platform/channels", json(input, sk(product)));
    expect((await replay.json() as Record<string, any>).already_created).toBe(true);
    expect(balance(db, "acct_user")).toBe(userBefore - body.platform_billing.user_credits);
  });

  it("F4/F5: storage replay, quota race, revocation cascades, session admin", async () => {
    const { env, db } = await makeEnv();
    const deliveries: string[] = [];
    const app = createPlatformApp({
      fetchImpl: (async (_url: string, init: RequestInit) => {
        deliveries.push(String(init.body));
        return new Response("ok");
      }) as typeof fetch,
    });
    const product = await register(app, env, { slug: "storage-security", storage_quota_bytes: 4096 });
    const put = (key: string, size: number, idem: string) => req(app, env, "/api/platform/storage/object", {
      method: "PUT", headers: { "content-type": "application/json", ...sk(product) },
      body: JSON.stringify({ namespace: "notes", key, value: "x".repeat(size), retention_days: 30, idempotency_key: idem }),
    });
    const first = await put("a", 100, "store-a");
    expect(first.status).toBe(200);
    const firstBody = await first.json() as Record<string, any>;
    await req(app, env, "/api/platform/storage/object", {
      method: "DELETE", headers: { "content-type": "application/json", ...sk(product) },
      body: JSON.stringify({ namespace: "notes", key: "a" }),
    });
    const replay = await put("a", 100, "store-a");
    expect(replay.status).toBe(409);
    expect(db.prepare("SELECT COUNT(*) AS n FROM platform_storage_objects").get()).toMatchObject({ n: 0 });
    expect(firstBody.expires_at).toBeGreaterThan(Math.floor(Date.now() / 1000));
    const race = await Promise.all([put("b", 3000, "store-b"), put("c", 3000, "store-c")]);
    expect(race.map((r) => r.status).sort()).toEqual([200, 413]);

    const session = await connectSession(app, env, product);
    const sessionHeaders = { authorization: `Bearer ${session.access_token}`, origin: APP_ORIGIN };
    const listed = await req(app, env, `/api/platform/products/${product.product_id}/sessions`, { headers: devHeaders });
    expect(listed.status).toBe(200);
    const listedBody = await listed.json() as Record<string, any>;
    expect(listedBody.sessions.some((s: any) => s.session_id === session.session_id)).toBe(true);
    expect(JSON.stringify(listedBody)).not.toContain(session.access_token);
    const revoked = await req(app, env,
      `/api/platform/products/${product.product_id}/sessions/${session.session_id}/revoke`, json({}, devHeaders));
    expect((await revoked.json() as Record<string, any>).session_id).toBe(session.session_id);
    expect((await req(app, env, "/api/platform/connect/session", { headers: sessionHeaders })).status).toBe(401);

    const session2 = await connectSession(app, env, product);
    const session2Headers = { authorization: `Bearer ${session2.access_token}`, origin: APP_ORIGIN };
    await req(app, env, `/api/platform/products/${product.product_id}/keys/${product.publishable_key_id}/revoke`,
      json({}, devHeaders));
    expect((await req(app, env, "/api/platform/connect/session", { headers: session2Headers })).status).toBe(401);

    const suspended = await req(app, env, `/api/platform/products/${product.product_id}/suspend`, json({}, devHeaders));
    expect(suspended.status).toBe(200);
    expect((await req(app, env, "/api/platform/product", { headers: sk(product) })).status).toBe(403);
    await req(app, env, `/api/platform/products/${product.product_id}/resume`, json({}, devHeaders));
    expect((await req(app, env, "/api/platform/product", { headers: sk(product) })).status).toBe(200);
    const deleted = await req(app, env, `/api/platform/products/${product.product_id}`, {
      method: "DELETE", headers: devHeaders,
    });
    expect((await deleted.json() as Record<string, any>).status).toBe("deleted");
    expect((await req(app, env, "/api/platform/product", { headers: sk(product) })).status).toBe(401);
    const reused = await register(app, env, { slug: "storage-security" });
    expect(reused.slug).toBe("storage-security");
    expect(deliveries.join(" ")).not.toContain(product.secret_key);
  });

  it("F7/F10/F11: rate limit, audit, last_used throttle, webhook SSRF/retry, limits", async () => {
    const { env, db, ts } = await makeEnv();
    let webhookStatus = 302;
    const app = createPlatformApp({
      fetchImpl: (async () => new Response("redirect", { status: webhookStatus })) as typeof fetch,
    });
    for (const url of ["https://127.0.0.1/hook", "https://10.0.0.5/hook", "https://hooks.internal/hook", "http://hooks.example.com/hook"]) {
      const bad = await req(app, env, "/api/platform/products", json(
        { name: "Bad hook", slug: `bad-hook-${Math.random().toString(36).slice(2, 8)}`, webhook_url: url }, devHeaders));
      expect(bad.status).toBe(400);
    }
    const product = await register(app, env, { slug: "webhook-security" });
    const toggledOff = await req(app, env, `/api/platform/products/${product.product_id}`, {
      method: "PATCH", headers: { "content-type": "application/json", ...devHeaders },
      body: JSON.stringify({ webhook_url: null }),
    });
    expect((await toggledOff.json() as Record<string, any>).webhook_secret).toBeUndefined();
    const toggledOn = await req(app, env, `/api/platform/products/${product.product_id}`, {
      method: "PATCH", headers: { "content-type": "application/json", ...devHeaders },
      body: JSON.stringify({ webhook_url: "https://hooks.example.com/ownerz" }),
    });
    expect((await toggledOn.json() as Record<string, any>).webhook_secret).toBeUndefined();

    await req(app, env, "/api/platform/billing/charge", json(
      { credits: 5, idempotency_key: "wh-redirect" }, sk(product)));
    const delivery = db.prepare("SELECT * FROM platform_webhook_deliveries ORDER BY created_at DESC LIMIT 1")
      .get() as Record<string, unknown>;
    expect(Number(delivery.attempts)).toBe(1);
    expect(String(delivery.status)).not.toBe("delivered");
    db.prepare("UPDATE platform_webhook_outbox SET next_attempt_at = 0, lease_until = 0").run();
    webhookStatus = 200;
    const retried = await retryPlatformWebhooks(env, {
      fetchImpl: (async () => new Response("ok")) as typeof fetch,
    });
    expect(retried.delivered).toBe(1);

    const auditDump = JSON.stringify(db.prepare("SELECT * FROM security_audit_events").all());
    expect(auditDump).not.toContain(product.secret_key);
    expect(auditDump).not.toContain(product.webhook_secret);
    expect(auditDump).toContain("platform.product.registered");

    db.prepare("UPDATE platform_keys SET last_used_at = ? WHERE id = ?").run(ts, product.secret_key_id);
    await req(app, env, "/api/platform/product", { headers: sk(product) });
    expect(Number((db.prepare("SELECT last_used_at FROM platform_keys WHERE id = ?")
      .get(product.secret_key_id) as Record<string, unknown>).last_used_at)).toBe(ts);
    db.prepare("UPDATE platform_keys SET last_used_at = ? WHERE id = ?").run(ts - 7200, product.secret_key_id);
    await req(app, env, "/api/platform/product", { headers: sk(product) });
    expect(Number((db.prepare("SELECT last_used_at FROM platform_keys WHERE id = ?")
      .get(product.secret_key_id) as Record<string, unknown>).last_used_at)).toBeGreaterThan(ts - 7200);

    let lastStatus = 0;
    for (let i = 0; i < 61; i++) {
      const response = await req(app, env, "/api/platform/connect/token", json(
        { code: "ow_code_invalid" }, { "cf-connecting-ip": "203.0.113.9" }));
      lastStatus = response.status;
    }
    expect(lastStatus).toBe(429);
  });

  it("F11/Track2-12: atomic limits, rotate preserves spent, product-scoped idempotency", async () => {
    const { env, db } = await makeEnv();
    const app = createPlatformApp({ fetchImpl: (async () => new Response("ok")) as typeof fetch });
    const registrations = await Promise.all(Array.from({ length: 12 }, (_, i) =>
      req(app, env, "/api/platform/products", json({
        name: `Product ${i}`, slug: `limit-product-${i}`, billing_mode: "developer",
        allowed_origins: [APP_ORIGIN], redirect_uris: [`${APP_ORIGIN}/callback`],
      }, devHeaders))));
    expect(registrations.filter((r) => r.status === 201)).toHaveLength(10);
    const product = await registrations.find((r) => r.status === 201)!.json() as Record<string, any>;
    const duplicate = await req(app, env, "/api/platform/products", json({
      name: "Duplicate", slug: product.slug, billing_mode: "developer",
      allowed_origins: [APP_ORIGIN], redirect_uris: [`${APP_ORIGIN}/callback`],
    }, devHeaders));
    expect(duplicate.status).toBe(409);
    expect(Number((db.prepare("SELECT COUNT(*) AS n FROM platform_products WHERE slug = ?")
      .get(product.slug) as Record<string, unknown>).n)).toBe(1);

    await req(app, env, "/api/platform/billing/charge", json(
      { credits: 25, idempotency_key: "spend-before-rotate" }, sk(product)));
    const keyCreations = await Promise.all(Array.from({ length: 12 }, () =>
      req(app, env, `/api/platform/products/${product.product_id}/keys`,
        json({ kind: "secret", scopes: ["platform:read"] }, devHeaders))));
    expect(keyCreations.filter((r) => r.status === 201)).toHaveLength(8);
    const grace = await req(app, env,
      `/api/platform/products/${product.product_id}/keys/${product.secret_key_id}/rotate`,
      json({ grace_seconds: 60 }, devHeaders));
    expect(grace.status).toBe(400);
    const rotated = await req(app, env,
      `/api/platform/products/${product.product_id}/keys/${product.secret_key_id}/rotate`,
      json({}, devHeaders));
    expect(rotated.status).toBe(200);
    const rotatedBody = await rotated.json() as Record<string, any>;
    expect(rotatedBody.spent_credits).toBe(25);

    const products = db.prepare("SELECT id FROM platform_products ORDER BY created_at ASC LIMIT 2").all();
    expect(products).toHaveLength(2);
    const payment = (headers: Record<string, string>, amount: string) =>
      req(app, env, "/api/platform/payment-requests", json(
        { amount_usd: amount, idempotency_key: "shared-key" }, headers));
    const firstPayment = await payment({ authorization: `Bearer ${rotatedBody.secret_key}` }, "1.00");
    expect(firstPayment.status).toBe(201);
    const conflict = await payment({ authorization: `Bearer ${rotatedBody.secret_key}` }, "2.00");
    expect(conflict.status).toBe(409);
  });

  it("pending recovery, cleanup hook, corrupt expiry, redaction", async () => {
    const { env, db } = await makeEnv();
    const app = createPlatformApp({ fetchImpl: (async () => new Response("ok")) as typeof fetch });
    const product = await register(app, env, { slug: "recovery-product" });
    const charged = await req(app, env, "/api/platform/billing/charge", json(
      { credits: 10, idempotency_key: "recover-1" }, sk(product)));
    const { operation_id } = await charged.json() as Record<string, any>;
    const row = db.prepare("SELECT result_json FROM platform_billing_operations WHERE id = ?")
      .get(operation_id) as Record<string, unknown>;
    const parsed = JSON.parse(String(row.result_json));
    parsed.state.lease_until = 0;
    db.prepare("UPDATE platform_billing_operations SET status = 'pending', result_json = ? WHERE id = ?")
      .run(JSON.stringify(parsed), operation_id);
    const recovered = await recoverPlatformBilling(env);
    expect(recovered.settled).toBe(1);
    expect(String((db.prepare("SELECT status FROM platform_billing_operations WHERE id = ?")
      .get(operation_id) as Record<string, unknown>).status)).toBe("settled");
    const cleanup = await cleanupPlatform(env, { fetchImpl: (async () => new Response("ok")) as typeof fetch });
    expect(cleanup).toHaveProperty("billing");
    expect(cleanup).toHaveProperty("storage");

    const session = await connectSession(app, env, product);
    db.prepare("UPDATE platform_sessions SET expires_at = 'corrupt' WHERE id = ?").run(session.session_id);
    const corrupt = await req(app, env, "/api/platform/connect/session", {
      headers: { authorization: `Bearer ${session.access_token}`, origin: APP_ORIGIN },
    });
    expect(corrupt.status).toBe(401);
    const redacted = redactSecrets(
      `{"secret_key":"${product.secret_key}","webhook_secret":"${product.webhook_secret}","code":"ow_code_${"x".repeat(24)}"}`);
    expect(redacted).not.toContain("ow_sk_test_");
    expect(redacted).not.toContain("ow_whsec_");
    expect(redacted).not.toContain("ow_code_");
  });
});
