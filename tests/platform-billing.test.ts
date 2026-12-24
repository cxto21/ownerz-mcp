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

function balance(db: DatabaseSyncInstance, accountId: string): number {
  const row = db.prepare(
    "SELECT available_credits FROM account_balances WHERE account_id = ? AND network = 'starknet-sepolia'",
  ).get(accountId) as Record<string, unknown>;
  return Number(row.available_credits);
}
function setBalance(db: DatabaseSyncInstance, accountId: string, credits: number) {
  db.prepare("UPDATE account_balances SET available_credits = ? WHERE account_id = ?")
    .run(credits, accountId);
  db.prepare("UPDATE accounts SET balance_credits = ? WHERE id = ?").run(credits, accountId);
}
const sk = (product: Record<string, any>) => ({ authorization: `Bearer ${product.secret_key}` });

async function connectSubject(
  app: ReturnType<typeof createPlatformApp>,
  env: PlatformEnv,
  db: DatabaseSyncInstance,
  product: Record<string, any>,
): Promise<string> {
  // Insert the connect-user link directly; the full PKCE flow is
  // covered in platform-connect.test.ts.
  const subject = `sub_test_${Math.random().toString(36).slice(2, 12)}`;
  const ts = Math.floor(Date.now() / 1000);
  db.prepare(
    "INSERT INTO platform_connect_users (id, product_id, account_id, subject, created_at) VALUES (?, ?, 'acct_user', ?, ?)",
  ).run(`pcu_${subject}`, product.product_id, subject, ts);
  db.prepare(
    `INSERT INTO platform_sessions (id, token_hash, product_id, account_id, scopes,
       spending_cap_credits, spent_credits, expires_at, created_at)
     VALUES (?, ?, ?, 'acct_user', ?, 10000, 0, ?, ?)`,
  ).run(`psess_${subject}`, await tokenHashHex(`grant-${subject}`), product.product_id,
    JSON.stringify(["platform:read", "billing:charge", "storage:read", "storage:write",
      "channels:create", "payments:create", "unlocks:create", "entitlements:read"]),
    ts + 3600, ts);
  return subject;
}

describe("platform billing modes, idempotency and races", () => {
  it("developer mode debits only the developer; replay and conflict are exact", async () => {
    const { env, db } = await makeEnv();
    const app = createPlatformApp({ fetchImpl: (async () => new Response("ok", { status: 200 })) as typeof fetch });
    const product = await register(app, env);
    const before = balance(db, "acct_dev");
    const first = await req(app, env, "/api/platform/billing/charge", json(
      { credits: 100, idempotency_key: "dev-1" }, sk(product),
    ));
    expect(first.status).toBe(200);
    const firstBody = await first.json() as Record<string, any>;
    expect(firstBody).toMatchObject({ developer_credits: 100, user_credits: 0, replayed: false });
    expect(balance(db, "acct_dev")).toBe(before - 100);

    const replay = await req(app, env, "/api/platform/billing/charge", json(
      { credits: 100, idempotency_key: "dev-1" }, sk(product),
    ));
    const replayBody = await replay.json() as Record<string, any>;
    expect(replayBody.replayed).toBe(true);
    expect(replayBody.operation_id).toBe(firstBody.operation_id);
    expect(balance(db, "acct_dev")).toBe(before - 100);

    const conflict = await req(app, env, "/api/platform/billing/charge", json(
      { credits: 101, idempotency_key: "dev-1" }, sk(product),
    ));
    expect(conflict.status).toBe(409);
    expect(balance(db, "acct_dev")).toBe(before - 100);
  });

  it("concurrent duplicates with one idempotency key debit exactly once", async () => {
    const { env, db } = await makeEnv();
    const app = createPlatformApp({ fetchImpl: (async () => new Response("ok", { status: 200 })) as typeof fetch });
    const product = await register(app, env);
    const before = balance(db, "acct_dev");
    const responses = await Promise.all(Array.from({ length: 6 }, () =>
      req(app, env, "/api/platform/billing/charge", json(
        { credits: 70, idempotency_key: "race-1" }, sk(product),
      ))));
    const bodies = await Promise.all(responses.map((r) => r.json())) as Array<Record<string, any>>;
    expect(responses.every((r) => r.status === 200)).toBe(true);
    expect(new Set(bodies.map((b) => b.operation_id)).size).toBe(1);
    expect(bodies.filter((b) => !b.replayed)).toHaveLength(1);
    expect(balance(db, "acct_dev")).toBe(before - 70);
    const ledger = db.prepare(
      "SELECT COUNT(*) AS n FROM ledger_entries WHERE kind = 'platform_charge'",
    ).get() as Record<string, unknown>;
    expect(Number(ledger.n)).toBe(1);
  });

  it("user mode debits only the connected user and requires a subject", async () => {
    const { env, db } = await makeEnv();
    const app = createPlatformApp({ fetchImpl: (async () => new Response("ok", { status: 200 })) as typeof fetch });
    const product = await register(app, env, { billing_mode: "user", slug: "user-product" });
    const subject = await connectSubject(app, env, db, product);
    const devBefore = balance(db, "acct_dev");
    const userBefore = balance(db, "acct_user");

    const missing = await req(app, env, "/api/platform/billing/charge", json(
      { credits: 50, idempotency_key: "user-missing" }, sk(product),
    ));
    expect(missing.status).toBe(400);

    const charged = await req(app, env, "/api/platform/billing/charge", json(
      { credits: 50, idempotency_key: "user-1", subject }, sk(product),
    ));
    expect(charged.status).toBe(200);
    expect(await charged.json()).toMatchObject({ developer_credits: 0, user_credits: 50 });
    expect(balance(db, "acct_dev")).toBe(devBefore);
    expect(balance(db, "acct_user")).toBe(userBefore - 50);
  });

  it("hybrid mode splits exactly; user insufficiency refunds the developer share", async () => {
    const { env, db } = await makeEnv();
    const app = createPlatformApp({ fetchImpl: (async () => new Response("ok", { status: 200 })) as typeof fetch });
    const product = await register(app, env, {
      billing_mode: "hybrid", developer_share_bps: 3000, slug: "hybrid-product",
    });
    const subject = await connectSubject(app, env, db, product);
    const devBefore = balance(db, "acct_dev");
    const userBefore = balance(db, "acct_user");
    const charged = await req(app, env, "/api/platform/billing/charge", json(
      { credits: 101, idempotency_key: "hybrid-1", subject }, sk(product),
    ));
    expect(charged.status).toBe(200);
    // ceil(101 * 30%) = 31 developer, 70 user; sums to 101 exactly.
    expect(await charged.json()).toMatchObject({ developer_credits: 31, user_credits: 70 });
    expect(balance(db, "acct_dev")).toBe(devBefore - 31);
    expect(balance(db, "acct_user")).toBe(userBefore - 70);

    setBalance(db, "acct_user", 10);
    const devMid = balance(db, "acct_dev");
    const failed = await req(app, env, "/api/platform/billing/charge", json(
      { credits: 100, idempotency_key: "hybrid-2", subject }, sk(product),
    ));
    expect(failed.status).toBe(402);
    expect(balance(db, "acct_dev")).toBe(devMid); // developer share refunded
    expect(balance(db, "acct_user")).toBe(10);

    // Failed operation can be reclaimed with the same key after top-up.
    setBalance(db, "acct_user", 1000);
    const retried = await req(app, env, "/api/platform/billing/charge", json(
      { credits: 100, idempotency_key: "hybrid-2", subject }, sk(product),
    ));
    expect(retried.status).toBe(200);
    expect(balance(db, "acct_user")).toBe(1000 - 70);
  });

  it("enforces per-charge, daily and secret-key caps atomically under concurrency", async () => {
    const { env, db } = await makeEnv();
    const app = createPlatformApp({ fetchImpl: (async () => new Response("ok", { status: 200 })) as typeof fetch });
    const product = await register(app, env, {
      slug: "capped-product",
      max_charge_credits: 100,
      daily_cap_credits: 150,
      secret_key_spending_cap_credits: 100000,
    });
    const tooLarge = await req(app, env, "/api/platform/billing/charge", json(
      { credits: 101, idempotency_key: "cap-large" }, sk(product),
    ));
    expect(tooLarge.status).toBe(400);

    const before = balance(db, "acct_dev");
    const responses = await Promise.all(Array.from({ length: 4 }, (_, i) =>
      req(app, env, "/api/platform/billing/charge", json(
        { credits: 100, idempotency_key: `cap-race-${i}` }, sk(product),
      ))));
    const statuses = responses.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 429, 429, 429]);
    expect(balance(db, "acct_dev")).toBe(before - 100);
  });

  it("refunds a settled charge exactly once", async () => {
    const { env, db } = await makeEnv();
    const app = createPlatformApp({ fetchImpl: (async () => new Response("ok", { status: 200 })) as typeof fetch });
    const product = await register(app, env, { slug: "refund-product" });
    const before = balance(db, "acct_dev");
    const charged = await req(app, env, "/api/platform/billing/charge", json(
      { credits: 40, idempotency_key: "refund-1" }, sk(product),
    ));
    const { operation_id } = await charged.json() as Record<string, any>;
    expect(balance(db, "acct_dev")).toBe(before - 40);
    const refund = await req(
      app, env, `/api/platform/billing/operations/${operation_id}/refund`, json({}, sk(product)),
    );
    expect(refund.status).toBe(200);
    expect(balance(db, "acct_dev")).toBe(before);
    const again = await req(
      app, env, `/api/platform/billing/operations/${operation_id}/refund`, json({}, sk(product)),
    );
    expect(again.status).toBe(200);
    expect((await again.json() as Record<string, any>).replayed).toBe(true);
    expect(balance(db, "acct_dev")).toBe(before);
  });

  it("channel primitive delegates to private channels under developer and hybrid billing", async () => {
    const { env, db } = await makeEnv();
    const app = createPlatformApp({ fetchImpl: (async () => new Response("ok", { status: 200 })) as typeof fetch });
    const verifier = "a".repeat(128);
    const devProduct = await register(app, env, { slug: "channel-dev" });
    const devBefore = balance(db, "acct_dev");
    const created = await req(app, env, "/api/platform/channels", json({
      access_verifier: verifier,
      expires_in_seconds: 86400,
      idempotency_key: "chan-1",
    }, sk(devProduct)));
    expect(created.status).toBe(201);
    const createdBody = await created.json() as Record<string, any>;
    expect(createdBody.channel_id).toMatch(/^chan_/);
    expect(createdBody.platform_billing.billing_mode).toBe("developer");
    const fee = Number(createdBody.credits_charged);
    expect(fee).toBeGreaterThan(0);
    expect(balance(db, "acct_dev")).toBe(devBefore - fee);
    const channelRow = db.prepare("SELECT * FROM private_channels WHERE id = ?")
      .get(createdBody.channel_id) as Record<string, unknown>;
    expect(channelRow.account_id).toBe("acct_dev");

    // Replay: same channel, no second fee.
    const replay = await req(app, env, "/api/platform/channels", json({
      access_verifier: verifier,
      expires_in_seconds: 86400,
      idempotency_key: "chan-1",
    }, sk(devProduct)));
    expect(replay.status).toBe(201);
    expect(balance(db, "acct_dev")).toBe(devBefore - fee);

    const hybrid = await register(app, env, {
      slug: "channel-hybrid", billing_mode: "hybrid", developer_share_bps: 5000,
    });
    const subject = await connectSubject(app, env, db, hybrid);
    const devMid = balance(db, "acct_dev");
    const userMid = balance(db, "acct_user");
    const hybridCreated = await req(app, env, "/api/platform/channels", json({
      access_verifier: "b".repeat(128),
      expires_in_seconds: 86400,
      idempotency_key: "chan-hybrid-1",
      subject,
    }, sk(hybrid)));
    expect(hybridCreated.status).toBe(201);
    const hybridBody = await hybridCreated.json() as Record<string, any>;
    const hybridFee = Number(hybridBody.platform_billing.fee_credits);
    const userShare = Number(hybridBody.platform_billing.user_credits);
    const devShare = Number(hybridBody.platform_billing.developer_credits);
    expect(devShare + userShare).toBe(hybridFee);
    expect(balance(db, "acct_user")).toBe(userMid - userShare);
    expect(balance(db, "acct_dev")).toBe(devMid - devShare);
  });

  it("payment request pays the developer wallet and entitlements grant/check/revoke", async () => {
    const { env, db } = await makeEnv();
    const app = createPlatformApp({ fetchImpl: (async () => new Response("ok", { status: 200 })) as typeof fetch });
    const product = await register(app, env, { slug: "pay-product" });
    const subject = await connectSubject(app, env, db, product);
    const created = await req(app, env, "/api/platform/payment-requests", json({
      amount_usd: "2.50",
      idempotency_key: "pay-1",
    }, sk(product)));
    expect(created.status).toBe(201);
    const body = await created.json() as Record<string, any>;
    expect(body.payment_link_id).toMatch(/^plink_/);
    expect(body.platform_billing.fee_credits).toBe(0);
    const linkRow = db.prepare("SELECT * FROM payment_links WHERE id = ?")
      .get(body.payment_link_id) as Record<string, unknown>;
    expect(linkRow.creator_account_id).toBe("acct_dev");
    expect(linkRow.network).toBe("starknet-sepolia");

    const replay = await req(app, env, "/api/platform/payment-requests", json({
      amount_usd: "2.50",
      idempotency_key: "pay-1",
    }, sk(product)));
    expect((await replay.json() as Record<string, any>).payment_link_id).toBe(body.payment_link_id);

    const grant = await req(app, env, "/api/platform/entitlements", json({
      subject, entitlement_key: "pro-plan", metadata: { tier: "pro" },
    }, sk(product)));
    expect(grant.status).toBe(201);
    const check = await req(
      app, env,
      `/api/platform/entitlements/check?subject=${subject}&entitlement_key=pro-plan`,
      { headers: sk(product) },
    );
    expect(await check.json()).toMatchObject({ entitled: true, metadata: { tier: "pro" } });
    const revoke = await req(app, env, "/api/platform/entitlements", {
      method: "DELETE",
      headers: { "content-type": "application/json", ...sk(product) },
      body: JSON.stringify({ subject, entitlement_key: "pro-plan" }),
    });
    expect(revoke.status).toBe(200);
    const checkAfter = await req(
      app, env,
      `/api/platform/entitlements/check?subject=${subject}&entitlement_key=pro-plan`,
      { headers: sk(product) },
    );
    expect((await checkAfter.json() as Record<string, any>).entitled).toBe(false);
  });

  it("unlock primitive delegates to paid file unlocks under developer billing", async () => {
    const { env, db } = await makeEnv();
    const app = createPlatformApp({ fetchImpl: (async () => new Response("ok", { status: 200 })) as typeof fetch });
    const product = await register(app, env, { slug: "unlock-product" });
    const b64 = (bytes: number) => Buffer.alloc(bytes, 7).toString("base64");
    const before = balance(db, "acct_dev");
    const created = await req(app, env, "/api/platform/unlocks", json({
      title: "Demo file",
      plaintext_size: 10,
      expires_in_seconds: 604800,
      amount_usd: "1.00",
      metadata_ciphertext: b64(32),
      metadata_iv: b64(12),
      file_key_base64: b64(32),
      chunks: [{ ciphertext: b64(26), iv: b64(12) }],
      idempotency_key: "unlock-1",
    }, sk(product)));
    expect(created.status).toBe(201);
    const body = await created.json() as Record<string, any>;
    expect(body.unlock_id).toBeTruthy();
    expect(body.platform_billing.billing_mode).toBe("developer");
    const fee = Number(body.platform_billing.fee_credits);
    expect(fee).toBeGreaterThan(0);
    expect(balance(db, "acct_dev")).toBe(before - fee);
    const row = db.prepare("SELECT * FROM paid_file_unlocks WHERE id = ?")
      .get(body.unlock_id) as Record<string, unknown>;
    expect(row.seller_account_id).toBe("acct_dev");
  });
});
