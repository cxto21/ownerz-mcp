import { describe, expect, it } from "vitest";
import { tokenHashHex } from "../src/crypto";
import { createPlatformApp, verifyWebhookSignature } from "../src/platform";
import type { PlatformEnv } from "../src/platform/shared";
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
  const env = {
    DB: new FakeD1(db),
    KV: new FakeKV(),
    PLATFORM_ENABLED: enabled ? "true" : undefined,
    STARKNET_CHAIN_ID: "SN_SEPOLIA",
    RESULT_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64"),
  } as unknown as PlatformEnv;
  const devSession = await createWebSession(env, "acct_dev", "key_dev", wallet);
  devHeaders = { cookie: `ownerz_session=${devSession.token}`, "x-ownerz-csrf": "1" };
  return { env, db, ts };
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

describe("platform auth matrix and key storage", () => {
  it("stays gated off until PLATFORM_ENABLED is set", async () => {
    const { env } = await makeEnv(false);
    const app = createPlatformApp();
    const health = await req(app, env, "/api/platform/health");
    expect((await health.json() as Record<string, unknown>).enabled).toBe(false);
    const blocked = await req(app, env, "/api/platform/products", json({ name: "X" }, devHeaders));
    expect(blocked.status).toBe(503);
    expect((await blocked.json() as Record<string, unknown>).code).toBe("platform_not_enabled");
  });

  it("registers a product and stores secret + webhook secrets hash-only", async () => {
    const { env, db } = await makeEnv();
    const app = createPlatformApp();
    const product = await register(app, env);
    expect(product.publishable_key).toMatch(/^ow_pk_test_/);
    expect(product.secret_key).toMatch(/^ow_sk_test_/);
    expect(product.webhook_secret).toMatch(/^ow_whsec_/);
    expect(product.network).toBe("starknet-sepolia");
    expect(product.testnet_only).toBe(true);

    const keyRows = db.prepare("SELECT * FROM platform_keys").all();
    const secretRow = keyRows.find((row) => row.kind === "secret")!;
    expect(secretRow.key_value).toBeNull();
    expect(String(secretRow.key_hash)).toMatch(/^[a-f0-9]{128}$/);
    expect(String(secretRow.key_prefix)).toBe(product.secret_key.slice(0, 15));
    const dump = JSON.stringify([
      ...keyRows,
      ...db.prepare("SELECT * FROM platform_products").all(),
    ]);
    expect(dump).not.toContain(product.secret_key);
    expect(dump).not.toContain(product.webhook_secret);

    const listed = await req(app, env, `/api/platform/products/${product.product_id}/keys`, { headers: devHeaders });
    const listedText = await listed.text();
    expect(listedText).not.toContain(product.secret_key);
    expect(listedText).toContain(product.publishable_key);
  });

  it("enforces the credential matrix: pk origin-bound read-only, sk server-only, sk cannot manage", async () => {
    const { env } = await makeEnv();
    const app = createPlatformApp();
    const product = await register(app, env);
    const pk = { authorization: `Bearer ${product.publishable_key}` };
    const sk = { authorization: `Bearer ${product.secret_key}` };

    // Publishable key: no origin and wrong origin fail, allowlisted works.
    expect((await req(app, env, "/api/platform/product", { headers: pk })).status).toBe(403);
    expect((await req(app, env, "/api/platform/product", {
      headers: { ...pk, origin: "https://evil.example.com" },
    })).status).toBe(403);
    const ok = await req(app, env, "/api/platform/product", { headers: { ...pk, origin: APP_ORIGIN } });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("access-control-allow-origin")).toBe(APP_ORIGIN);

    // Publishable key can never charge, even from an allowlisted origin.
    const charge = await req(app, env, "/api/platform/billing/charge", json(
      { credits: 10, idempotency_key: "pk-charge" },
      { ...pk, origin: APP_ORIGIN },
    ));
    expect(charge.status).toBe(403);

    // Secret key: rejected from a browser (Origin present), fine server-side.
    expect((await req(app, env, "/api/platform/product", {
      headers: { ...sk, origin: APP_ORIGIN },
    })).status).toBe(403);
    expect((await req(app, env, "/api/platform/product", { headers: sk })).status).toBe(200);

    // Secret key is not a developer credential.
    const manage = await req(app, env, "/api/platform/products", json(
      { name: "Nope", slug: "nope-product" }, sk,
    ));
    expect(manage.status).toBe(401);

    // No credential at all.
    expect((await req(app, env, "/api/platform/product")).status).toBe(401);
    // Garbage secret key.
    expect((await req(app, env, "/api/platform/product", {
      headers: { authorization: "Bearer ow_sk_test_garbagegarbagegarbage" },
    })).status).toBe(401);
  });

  it("rejects wildcard/http origins and publishable keys with server scopes", async () => {
    const { env } = await makeEnv();
    const app = createPlatformApp();
    for (const origins of [["https://*.example.com"], ["http://app.example.com"], ["https://app.example.com/path"]]) {
      const response = await req(app, env, "/api/platform/products", json(
        { name: "Bad", slug: `bad-${Math.random().toString(36).slice(2, 8)}`, allowed_origins: origins },
        devHeaders,
      ));
      expect(response.status).toBe(400);
    }
    const product = await register(app, env);
    const badKey = await req(app, env, `/api/platform/products/${product.product_id}/keys`, json(
      { kind: "publishable", scopes: ["billing:charge"] }, devHeaders,
    ));
    expect(badKey.status).toBe(400);
    const unknownScope = await req(app, env, `/api/platform/products/${product.product_id}/keys`, json(
      { kind: "secret", scopes: ["admin:all"] }, devHeaders,
    ));
    expect(unknownScope.status).toBe(400);
  });

  it("rotates and revokes keys; old secret stops working immediately", async () => {
    const { env } = await makeEnv();
    const app = createPlatformApp();
    const product = await register(app, env);
    const rotated = await req(
      app, env,
      `/api/platform/products/${product.product_id}/keys/${product.secret_key_id}/rotate`,
      json({}, devHeaders),
    );
    expect(rotated.status).toBe(200);
    const rotatedBody = await rotated.json() as Record<string, any>;
    expect(rotatedBody.secret_key).toMatch(/^ow_sk_test_/);
    expect(rotatedBody.secret_key).not.toBe(product.secret_key);
    expect((await req(app, env, "/api/platform/product", {
      headers: { authorization: `Bearer ${product.secret_key}` },
    })).status).toBe(401);
    expect((await req(app, env, "/api/platform/product", {
      headers: { authorization: `Bearer ${rotatedBody.secret_key}` },
    })).status).toBe(200);

    const revoked = await req(
      app, env,
      `/api/platform/products/${product.product_id}/keys/${rotatedBody.key_id}/revoke`,
      json({}, devHeaders),
    );
    expect((await revoked.json() as Record<string, unknown>).status).toBe("revoked");
    expect((await req(app, env, "/api/platform/product", {
      headers: { authorization: `Bearer ${rotatedBody.secret_key}` },
    })).status).toBe(401);
  });

  it("signs webhooks verifiably and rotation invalidates the old secret", async () => {
    const { env } = await makeEnv();
    const deliveries: Array<{ headers: Record<string, string>; body: string }> = [];
    const app = createPlatformApp({
      fetchImpl: (async (_url: string, init: RequestInit) => {
        deliveries.push({ headers: init.headers as Record<string, string>, body: String(init.body) });
        return new Response("ok", { status: 200 });
      }) as typeof fetch,
    });
    const product = await register(app, env);
    const charge = await req(app, env, "/api/platform/billing/charge", json(
      { credits: 25, idempotency_key: "wh-charge-1" },
      { authorization: `Bearer ${product.secret_key}` },
    ));
    expect(charge.status).toBe(200);
    expect(deliveries).toHaveLength(1);
    const signature = deliveries[0].headers["ownerz-signature"];
    expect(await verifyWebhookSignature(product.webhook_secret, deliveries[0].body, signature)).toBe(true);
    expect(await verifyWebhookSignature(product.webhook_secret, `${deliveries[0].body} `, signature)).toBe(false);
    expect(await verifyWebhookSignature("ow_whsec_wrong", deliveries[0].body, signature)).toBe(false);

    const rotated = await req(
      app, env,
      `/api/platform/products/${product.product_id}/webhook-secret/rotate`,
      json({}, devHeaders),
    );
    const rotatedBody = await rotated.json() as Record<string, any>;
    expect(rotatedBody.webhook_secret).not.toBe(product.webhook_secret);
    await req(app, env, "/api/platform/billing/charge", json(
      { credits: 25, idempotency_key: "wh-charge-2" },
      { authorization: `Bearer ${product.secret_key}` },
    ));
    expect(deliveries).toHaveLength(2);
    const signature2 = deliveries[1].headers["ownerz-signature"];
    expect(await verifyWebhookSignature(rotatedBody.webhook_secret, deliveries[1].body, signature2)).toBe(true);
    expect(await verifyWebhookSignature(product.webhook_secret, deliveries[1].body, signature2)).toBe(false);
  });
});
