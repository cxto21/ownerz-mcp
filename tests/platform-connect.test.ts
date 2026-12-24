import { describe, expect, it } from "vitest";
import { tokenHashHex } from "../src/crypto";
import { createPlatformApp, verifyWebhookSignature } from "../src/platform";
import type { PlatformEnv } from "../src/platform/shared";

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
const DEV_KEY = "ownerz_dev_key_for_platform_tests_0123456789";

async function makeEnv(enabled = true) {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const migration of readdirSync(join(root, "migrations")).sort()) {
    db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  }
  const ts = Math.floor(Date.now() / 1000);
  const wallet = `0x${"a".repeat(64)}`;
  db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, 100000, 0, 0, ?)")
    .run("acct_dev", wallet, ts);
  db.prepare("INSERT INTO account_balances (account_id, network, available_credits, reserved_credits, spent_credits) VALUES (?, 'starknet-sepolia', 100000, 0, 0)")
    .run("acct_dev");
  db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at, kind, network)
              VALUES (?, ?, ?, 'ownerz_dev', ?, 100000, 0, ?, ?, 'user', 'starknet-sepolia')`)
    .run("key_dev", "acct_dev", await tokenHashHex(DEV_KEY),
      JSON.stringify(["tools:run", "topup:create", "balance:read"]), ts + 86400, ts);
  const userWallet = `0x${"b".repeat(64)}`;
  db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, 100000, 0, 0, ?)")
    .run("acct_user", userWallet, ts);
  db.prepare("INSERT INTO account_balances (account_id, network, available_credits, reserved_credits, spent_credits) VALUES (?, 'starknet-sepolia', 100000, 0, 0)")
    .run("acct_user");
  db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at, kind, network)
              VALUES (?, ?, 'session-backing-hash', 'ownerz_sess', ?, 100000, 0, ?, ?, 'session', 'starknet-sepolia')`)
    .run("key_user_session", "acct_user",
      JSON.stringify(["tools:run", "topup:create", "balance:read"]), ts + 30 * 86400, ts);
  const env = {
    DB: new FakeD1(db),
    KV: new FakeKV(),
    PLATFORM_ENABLED: enabled ? "true" : undefined,
    STARKNET_CHAIN_ID: "SN_SEPOLIA",
    RESULT_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64"),
  } as unknown as PlatformEnv;
  const devSession = await createWebSession(env, "acct_dev", "key_dev", wallet);
  devHeaders = { cookie: `ownerz_session=${devSession.token}`, "x-ownerz-csrf": "1" };
  return { env, db, ts, userWallet };
}

function req(app: ReturnType<typeof createPlatformApp>, env: PlatformEnv, path: string, init: RequestInit = {}) {
  return app.request(`${ORIGIN}${path}`, init, env as unknown as Record<string, unknown>);
}
const json = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify(body),
});
let devHeaders: Record<string, string> = { authorization: `Bearer ${DEV_KEY}` };

async function register(app: ReturnType<typeof createPlatformApp>, env: PlatformEnv, extra: Record<string, unknown> = {}) {
  const response = await req(app, env, "/api/platform/products", json({
    name: "Demo Product",
    slug: "demo-product",
    billing_mode: "developer",
    allowed_origins: [APP_ORIGIN],
    redirect_uris: [`${APP_ORIGIN}/callback`],
    webhook_url: "https://hooks.example.com/ownerz",
    ...extra,
  }, devHeaders));
  expect(response.status).toBe(201);
  return response.json() as Promise<Record<string, any>>;
}

import { createWebSession } from "../src/session";

const VERIFIER = "connect-verifier-0123456789-abcdefghijklmnopqrstuvwxyz-0123";

async function challengeFor(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return Buffer.from(digest).toString("base64url");
}

async function userCookie(env: PlatformEnv, userWallet: string): Promise<string> {
  const { token } = await createWebSession(env, "acct_user", "key_user_session", userWallet);
  return `ownerz_session=${token}`;
}

function authorizeQuery(product: Record<string, any>, challenge: string, extra: Record<string, string> = {}) {
  return new URLSearchParams({
    publishable_key: product.publishable_key,
    redirect_uri: `${APP_ORIGIN}/callback`,
    response_type: "code",
    code_challenge: challenge,
    code_challenge_method: "S256",
    scope: "platform:read storage:read storage:write billing:charge entitlements:read",
    state: "state-xyz",
    spending_cap_credits: "500",
    ...extra,
  });
}

async function approveAndGetCode(
  app: ReturnType<typeof createPlatformApp>,
  env: PlatformEnv,
  cookie: string,
  product: Record<string, any>,
  challenge: string,
): Promise<string> {
  const query = authorizeQuery(product, challenge);
  const page = await req(app, env, `/connect/authorize?${query}`, { headers: { cookie } });
  expect(page.status).toBe(200);
  const html = await page.text();
  expect(html).toContain("Connect Demo Product");
  expect(html).toContain("opaque subject id");
  const csrf = html.match(/name="csrf" value="([^"]+)"/)?.[1];
  expect(csrf).toBeTruthy();
  expect(html).toContain("Product slug:");
  expect(html).toContain(APP_ORIGIN);
  expect(html).toContain("Check the slug and redirect origin");
  expect(html).toContain('name="requested_spending_cap_credits" value="500"');
  expect(html).toContain('name="granted_spending_cap_credits"');
  expect(html).not.toMatch(/value="billing:charge" checked/);
  const form = new URLSearchParams(query);
  form.delete("spending_cap_credits");
  form.set("requested_spending_cap_credits", "500");
  form.set("csrf", csrf!);
  form.set("decision", "approve");
  for (const scope of ["platform:read", "storage:read", "storage:write", "billing:charge", "entitlements:read"]) {
    form.append("granted_scope", scope);
  }
  form.set("granted_spending_cap_credits", "500");
  const approved = await req(app, env, "/connect/authorize", {
    method: "POST",
    headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
    body: form.toString(),
    redirect: "manual",
  });
  expect(approved.status).toBe(302);
  const redirect = new URL(approved.headers.get("location")!);
  expect(redirect.origin + redirect.pathname).toBe(`${APP_ORIGIN}/callback`);
  expect(redirect.searchParams.get("state")).toBe("state-xyz");
  const code = redirect.searchParams.get("code")!;
  expect(code).toMatch(/^ow_code_/);
  return code;
}

describe("Ownerz Connect PKCE flow and storage namespaces", () => {
  it("full flow: consent page -> code -> PKCE exchange -> short capped session", async () => {
    const { env, db, userWallet } = await makeEnv();
    const app = createPlatformApp({ fetchImpl: (async () => new Response("ok", { status: 200 })) as typeof fetch });
    const product = await register(app, env, { billing_mode: "user", slug: "connect-product" });
    const cookie = await userCookie(env, userWallet);
    const code = await approveAndGetCode(app, env, cookie, product, await challengeFor(VERIFIER));

    // Code is stored hash-only.
    const codeRows = db.prepare("SELECT * FROM platform_auth_codes").all();
    expect(JSON.stringify(codeRows)).not.toContain(code);
    expect(String(codeRows[0].code_hash)).toMatch(/^[a-f0-9]{128}$/);

    // Wrong verifier fails and does not consume the code.
    const wrong = await req(app, env, "/api/platform/connect/token", json({
      code,
      code_verifier: "wrong-verifier-0123456789-abcdefghijklmnopqrstuvwxyz-012",
      redirect_uri: `${APP_ORIGIN}/callback`,
      publishable_key: product.publishable_key,
    }, { origin: APP_ORIGIN }));
    expect(wrong.status).toBe(400);

    // Exchange from a non-allowlisted origin fails at the pk check.
    const badOrigin = await req(app, env, "/api/platform/connect/token", json({
      code,
      code_verifier: VERIFIER,
      redirect_uri: `${APP_ORIGIN}/callback`,
      publishable_key: product.publishable_key,
    }, { origin: "https://evil.example.com" }));
    expect(badOrigin.status).toBe(403);

    const exchanged = await req(app, env, "/api/platform/connect/token", json({
      code,
      code_verifier: VERIFIER,
      redirect_uri: `${APP_ORIGIN}/callback`,
      publishable_key: product.publishable_key,
    }, { origin: APP_ORIGIN }));
    expect(exchanged.status).toBe(200);
    const tokens = await exchanged.json() as Record<string, any>;
    expect(tokens.access_token).toMatch(/^ow_sess_/);
    expect(tokens.expires_in).toBe(3600);
    expect(tokens.subject).toMatch(/^sub_/);
    expect(JSON.stringify(tokens)).not.toContain(userWallet);

    // Session token is stored hash-only.
    const sessionRows = db.prepare("SELECT * FROM platform_sessions").all();
    expect(JSON.stringify(sessionRows)).not.toContain(tokens.access_token);

    // Code replay fails.
    const replay = await req(app, env, "/api/platform/connect/token", json({
      code,
      code_verifier: VERIFIER,
      redirect_uri: `${APP_ORIGIN}/callback`,
      publishable_key: product.publishable_key,
    }, { origin: APP_ORIGIN }));
    expect(replay.status).toBe(400);

    const sessionHeaders = { authorization: `Bearer ${tokens.access_token}`, origin: APP_ORIGIN };
    const info = await req(app, env, "/api/platform/connect/session", { headers: sessionHeaders });
    expect(info.status).toBe(200);
    expect(await info.json()).toMatchObject({ subject: tokens.subject, spending_cap_credits: 500 });

    // User-mode charge through the session debits the user, capped.
    const userBefore = Number((db.prepare(
      "SELECT available_credits FROM account_balances WHERE account_id = 'acct_user'",
    ).get() as Record<string, unknown>).available_credits);
    const charged = await req(app, env, "/api/platform/billing/charge", json(
      { credits: 60, idempotency_key: "session-charge-1" }, sessionHeaders,
    ));
    expect(charged.status).toBe(200);
    const userAfter = Number((db.prepare(
      "SELECT available_credits FROM account_balances WHERE account_id = 'acct_user'",
    ).get() as Record<string, unknown>).available_credits);
    expect(userAfter).toBe(userBefore - 60);

    const overCap = await req(app, env, "/api/platform/billing/charge", json(
      { credits: 441, idempotency_key: "session-charge-2" }, sessionHeaders,
    ));
    expect(overCap.status).toBe(402);

    // Revoke kills the session.
    const revoked = await req(app, env, "/api/platform/connect/revoke", json({}, sessionHeaders));
    expect(revoked.status).toBe(200);
    expect((await req(app, env, "/api/platform/connect/session", { headers: sessionHeaders })).status).toBe(401);
  });

  it("rejects unregistered redirects, non-allowlisted redirect origins and scope escalation", async () => {
    const { env, userWallet } = await makeEnv();
    const app = createPlatformApp({ fetchImpl: (async () => new Response("ok", { status: 200 })) as typeof fetch });
    const product = await register(app, env, { slug: "connect-guard" });
    const cookie = await userCookie(env, userWallet);
    const challenge = await challengeFor(VERIFIER);

    const badRedirect = authorizeQuery(product, challenge, { redirect_uri: `${APP_ORIGIN}/other` });
    expect((await req(app, env, `/connect/authorize?${badRedirect}`, { headers: { cookie } })).status).toBe(400);

    const evilRedirect = authorizeQuery(product, challenge, { redirect_uri: "https://evil.example.com/callback" });
    expect((await req(app, env, `/connect/authorize?${evilRedirect}`, { headers: { cookie } })).status).toBe(400);

    const escalated = authorizeQuery(product, challenge, { scope: "entitlements:write" });
    expect((await req(app, env, `/connect/authorize?${escalated}`, { headers: { cookie } })).status).toBe(400);

    const noPkce = authorizeQuery(product, challenge, { code_challenge_method: "plain" });
    expect((await req(app, env, `/connect/authorize?${noPkce}`, { headers: { cookie } })).status).toBe(400);

    // Signed-out visitor gets the hosted sign-in page, not a code.
    const signedOut = await req(app, env, `/connect/authorize?${authorizeQuery(product, challenge)}`);
    expect(signedOut.status).toBe(200);
    expect(await signedOut.text()).toContain("Connect wallet");
  });

  it("storage is namespaced per user, priced size x time, quota-bounded", async () => {
    const { env, db, userWallet } = await makeEnv();
    const app = createPlatformApp({ fetchImpl: (async () => new Response("ok", { status: 200 })) as typeof fetch });
    const product = await register(app, env, {
      billing_mode: "user", slug: "storage-product", storage_quota_bytes: 4096,
    });
    const cookie = await userCookie(env, userWallet);
    const code = await approveAndGetCode(app, env, cookie, product, await challengeFor(VERIFIER));
    const exchanged = await req(app, env, "/api/platform/connect/token", json({
      code,
      code_verifier: VERIFIER,
      redirect_uri: `${APP_ORIGIN}/callback`,
      publishable_key: product.publishable_key,
    }, { origin: APP_ORIGIN }));
    const tokens = await exchanged.json() as Record<string, any>;
    const sessionHeaders = { authorization: `Bearer ${tokens.access_token}`, origin: APP_ORIGIN };

    const quote = await req(app, env, "/api/platform/storage/quote", json(
      { size_bytes: 1024, retention_days: 30 }, sessionHeaders,
    ));
    expect(quote.status).toBe(200);
    expect((await quote.json() as Record<string, any>).credits).toBe(4);

    const put = await req(app, env, "/api/platform/storage/object", {
      method: "PUT",
      headers: { "content-type": "application/json", ...sessionHeaders },
      body: JSON.stringify({
        namespace: "notes", key: "hello", value: "private note",
        retention_days: 30, idempotency_key: "store-1",
      }),
    });
    expect(put.status).toBe(200);
    const putBody = await put.json() as Record<string, any>;
    expect(putBody.namespace).toContain(tokens.subject);
    expect(putBody.credits_charged).toBe(4);

    // Plaintext is not stored.
    const rows = db.prepare("SELECT ciphertext FROM platform_storage_objects").all();
    expect(JSON.stringify(rows)).not.toContain("private note");

    const got = await req(
      app, env, "/api/platform/storage/object?namespace=notes&key=hello",
      { headers: sessionHeaders },
    );
    expect(got.status).toBe(200);
    const gotBody = await got.json() as Record<string, any>;
    expect(Buffer.from(gotBody.value_base64, "base64").toString()).toBe("private note");

    // Secret key addressing the product namespace cannot see the user object.
    const skHeaders = { authorization: `Bearer ${product.secret_key}` };
    const cross = await req(
      app, env, "/api/platform/storage/object?namespace=notes&key=hello",
      { headers: skHeaders },
    );
    expect(cross.status).toBe(404);
    // Secret key with the subject can (server acting for the user).
    const viaSubject = await req(
      app, env,
      `/api/platform/storage/object?namespace=notes&key=hello&subject=${tokens.subject}`,
      { headers: skHeaders },
    );
    expect(viaSubject.status).toBe(200);

    // Quota: 4096-byte product quota rejects a 5000-byte object uncharged.
    const userBefore = Number((db.prepare(
      "SELECT available_credits FROM account_balances WHERE account_id = 'acct_user'",
    ).get() as Record<string, unknown>).available_credits);
    const tooBig = await req(app, env, "/api/platform/storage/object", {
      method: "PUT",
      headers: { "content-type": "application/json", ...sessionHeaders },
      body: JSON.stringify({
        namespace: "notes", key: "big", value: "x".repeat(5000),
        retention_days: 30, idempotency_key: "store-big",
      }),
    });
    expect(tooBig.status).toBe(413);
    const userAfter = Number((db.prepare(
      "SELECT available_credits FROM account_balances WHERE account_id = 'acct_user'",
    ).get() as Record<string, unknown>).available_credits);
    expect(userAfter).toBe(userBefore);

    const list = await req(
      app, env, "/api/platform/storage/objects?namespace=notes",
      { headers: sessionHeaders },
    );
    const listBody = await list.json() as Record<string, any>;
    expect(listBody.objects).toHaveLength(1);
    expect(listBody.objects[0].key).toBe("hello");
  });
});
