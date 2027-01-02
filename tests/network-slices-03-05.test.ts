import { describe, expect, it, vi } from "vitest";
import {
  authenticate,
  claimTrialKey,
  createPrivateTopup,
  createTopup,
  creditTopup,
  debitCredits,
  exportEvidence,
  getBalance,
  listActivity,
  runTool,
  topupQuote,
} from "../src/core";
import { assertLedgerReferenceNetwork, getNetworkBalance } from "../src/balances";
import { assertBodyNetworkMatchesAuth } from "../src/network";
import { createApiKey, listApiKeys, rotateApiKey } from "../src/security";
import { authenticateSession, createWebSession } from "../src/session";
import {
  approveAuthorize,
  authenticateOAuthToken,
  authorizePage,
  registerClient,
  tokenEndpoint,
  validateAuthorize,
} from "../src/oauth";
import { challengeTypedData, createChallenge, verifyTopup } from "../src/wallet";
import { executeVerifyReceipt } from "../src/tools/verify-receipt";
import { signReceipt, tokenHashHex } from "../src/crypto";
import type { AuthContext, Env } from "../src/types";

const sqliteSpecifier = "node:sqlite";
const fsSpecifier = "node:fs";
const pathSpecifier = "node:path";
const { DatabaseSync } = (await import(sqliteSpecifier)) as any;
const { readFileSync } = (await import(fsSpecifier)) as any;
const { join } = (await import(pathSpecifier)) as any;
declare const process: { cwd(): string };
declare const Buffer: { alloc(n: number, v: number): { toString(enc: string): string }; from(data: ArrayBuffer): { toString(enc: string): string } };

class Stmt {
  private p: any[] = [];
  constructor(private db: any, private sql: string) {}
  bind(...p: any[]) { this.p = p; return this; }
  async first() { return this.db.prepare(this.sql).get(...this.p) ?? null; }
  async all() { return { results: this.db.prepare(this.sql).all(...this.p) }; }
  async run() {
    const r = this.db.prepare(this.sql).run(...this.p);
    return { meta: { changes: Number(r.changes) } };
  }
}
class FakeD1 {
  constructor(private db: any) {}
  prepare(sql: string) { return new Stmt(this.db, sql); }
  async batch(ss: Stmt[]) {
    const out = [];
    for (const s of ss) out.push(await s.run());
    return out;
  }
}
class FakeKV {
  store = new Map<string, string>();
  async get(key: string) { return this.store.get(key) ?? null; }
  async put(key: string, value: string) { this.store.set(key, value); }
}

function migration(name: string): string {
  return readFileSync(join(process.cwd(), "migrations", name), "utf8");
}

const WALLET = `0x${"a".repeat(64)}`;
const ORIGIN = "https://ownerz.naiamstudio.com";
const CHECKOUT = "0x07a61d5eedf531733ec4dee406c2b33b2f27b131d39efc60baee02878b3dff2d";
const BENEFICIARY = "0x074b985112a5a3a67b1f0719c92650695fd29858117a40b5dbda831fddbe3cb0";
const USDC = "0x053c91253bc9682c04929ca02ed00b3e243a7a5a";
const HELPER = "0x0781764c5cde6bf04c0f680fa37aeffb041ed82a3a3ab03169072026cacf3607";

const BASE_MIGRATIONS = [
  "0001_init.sql", "0002_proton.sql", "0003_trial_keys.sql",
  "0005_security_ops.sql", "0006_checkout_payments.sql",
  "0007_private_strk20_topups.sql", "0008_topup_currencies.sql",
  "0009_web_sessions.sql", "0010_escrow_releases.sql",
  "0011_payment_links.sql", "0052_marketplace_accepted_assets.sql", "0023_oauth.sql", "0025_api_key_kinds.sql",
  "0032_account_balances_by_network.sql",
];
const SLICE_MIGRATIONS = [
  "0033_ledger_jobs_receipts_by_network.sql",
  "0034_credentials_by_network.sql",
  "0035_payment_intents_by_network.sql",
];

function setup() {
  const db = new DatabaseSync(":memory:");
  for (const m of [...BASE_MIGRATIONS, ...SLICE_MIGRATIONS]) db.exec(migration(m));
  const ts = Math.floor(Date.now() / 1000);
  db.prepare(
    "INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?,?,?,?,?,?)",
  ).run("acct_1", WALLET, 500, 0, 0, ts);
  db.prepare(
    "INSERT INTO account_balances (account_id, network, available_credits, reserved_credits, spent_credits) VALUES ('acct_1','starknet-sepolia',500,0,0)",
  ).run();
  const env = {
    DB: new FakeD1(db),
    KV: new FakeKV(),
    STARKNET_CHAIN_ID: "SN_SEPOLIA",
    STARKNET_RPC_URL: "https://rpc.example.invalid",
    CHECKOUT_CONTRACT_ADDRESS: CHECKOUT,
    BENEFICIARY_ADDRESS: BENEFICIARY,
    USDC_ADDRESS: USDC,
    STRK20_HELPER_ADDRESS: HELPER,
    RESULT_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  } as unknown as Env;
  const auth: AuthContext = {
    accountId: "acct_1",
    apiKeyId: "key_1",
    walletAddress: WALLET,
    scopes: ["catalog:read", "tools:run", "balance:read", "topup:create"],
    spendingCapCredits: 10000,
    authMethod: "api_key",
    apiKeyKind: "user",
    network: "starknet-sepolia",
  };
  return { db, env, auth, ts };
}

async function insertKey(
  db: any, ts: number,
  opts: { id: string; kind?: string; network?: string; plaintext?: string },
) {
  const hash = opts.plaintext ? await tokenHashHex(opts.plaintext) : `hash-${opts.id}`;
  db.prepare(
    `INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at, kind, network)
     VALUES (?, 'acct_1', ?, 'ownerz_', ?, 10000, 0, ?, ?, ?, ?)`,
  ).run(opts.id, hash, JSON.stringify(["catalog:read", "tools:run", "balance:read", "topup:create"]),
    ts + 86400, ts, opts.kind ?? "user", opts.network ?? "starknet-sepolia");
}

describe("slice 0.3 ledger/jobs/receipts by network (migration 0033)", () => {
  it("rebuild rehearsal: populated pre-0033 tables keep every row", () => {
    const db = new DatabaseSync(":memory:");
    for (const m of BASE_MIGRATIONS) db.exec(migration(m));
    const ts = 1700000000;
    db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES ('a1','0xabc',500,0,10,?)").run(ts);
    db.prepare("INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, expires_at, created_at, kind) VALUES ('k1','a1','h1','ownerz_','[]',1000,? ,?,'user')").run(ts + 99999, ts);
    for (let i = 0; i < 50; i++) {
      db.prepare("INSERT INTO jobs (id, account_id, api_key_id, tool_id, quote_credits, status, idempotency_key, input_hash, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
        .run(`job_${i}`, "a1", "k1", "text_to_pdf", 5, "delivered", `idem_${i}`, `hash${i}`, ts + i, ts + i);
      db.prepare("INSERT INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at) VALUES (?,?,?,?,?,?)")
        .run(`led_${i}`, "a1", "tool_spend", -5, `job_${i}`, ts + i);
      db.prepare("INSERT INTO receipts (id, account_id, kind, reference_id, payload_json, signature, algorithm, created_at) VALUES (?,?,?,?,?,?,?,?)")
        .run(`rcpt_${i}`, "a1", "job", `job_${i}`, "{}", "sig", "Ed25519", ts + i);
    }
    db.prepare("INSERT INTO payment_intents (id, account_id, credits, amount_micro_usdc, token_address, chain_id, status, tx_hash, expires_at, created_at) VALUES ('pay_1','a1',500,5000000,'0xtok','SN_SEPOLIA','credited','0xtx1',?,?)")
      .run(ts + 999, ts);
    const before = {
      jobs: db.prepare("SELECT COUNT(*) c, SUM(quote_credits) s FROM jobs").get(),
      led: db.prepare("SELECT COUNT(*) c, SUM(amount_credits) s FROM ledger_entries").get(),
      rcpt: db.prepare("SELECT COUNT(*) c FROM receipts").get(),
    };
    for (const m of SLICE_MIGRATIONS) db.exec(migration(m));
    expect(db.prepare("SELECT COUNT(*) c, SUM(quote_credits) s FROM jobs").get()).toEqual(before.jobs);
    expect(db.prepare("SELECT COUNT(*) c, SUM(amount_credits) s FROM ledger_entries").get()).toEqual(before.led);
    expect(db.prepare("SELECT COUNT(*) c FROM receipts").get()).toEqual(before.rcpt);
    expect(db.prepare("SELECT DISTINCT network FROM jobs").all()).toEqual([{ network: "starknet-sepolia" }]);
    expect(db.prepare("SELECT network, chain_id FROM payment_intents WHERE id='pay_1'").get())
      .toEqual({ network: "starknet-sepolia", chain_id: "SN_SEPOLIA" });
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    // Same idempotency key on the other network no longer collides;
    // the same network still rejects duplicates.
    db.prepare("INSERT INTO jobs (id, account_id, api_key_id, tool_id, quote_credits, status, idempotency_key, input_hash, created_at, updated_at, network) VALUES ('job_m','a1','k1','text_to_pdf',5,'quoted','idem_0','hash0',?,?, 'starknet-mainnet')").run(ts, ts);
    expect(() => db.prepare("INSERT INTO jobs (id, account_id, api_key_id, tool_id, quote_credits, status, idempotency_key, input_hash, created_at, updated_at, network) VALUES ('job_dup','a1','k1','text_to_pdf',5,'quoted','idem_0','hash0',?,?, 'starknet-sepolia')").run(ts, ts)).toThrowError();
    expect(() => db.prepare("INSERT INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at, network) VALUES ('led_bad','a1','tool_spend',-5,'job_x',?,'bogus')").run(ts)).toThrowError();
  });

  it("runTool job/ledger/receipt carry sepolia; receipt v2 verifies, v1 legacy still verifies", async () => {
    const { db, env, auth, ts } = setup();
    await insertKey(db, ts, { id: "key_1" });
    const job: any = await runTool(env, auth, "text_to_pdf", { text: "hello" }, "slice03-1");
    expect(job.status).toBe("delivered");
    expect(job.network).toBe("starknet-sepolia");
    expect(db.prepare("SELECT network FROM jobs WHERE id=?").get(job.job_id).network).toBe("starknet-sepolia");
    expect(db.prepare("SELECT network FROM ledger_entries WHERE kind='tool_spend' AND reference_id=?").get(job.job_id).network)
      .toBe("starknet-sepolia");
    expect(job.receipt.network).toBe("starknet-sepolia");
    expect(job.receipt.payload.schema_version).toBe("ownerz.receipt.v2");
    expect(job.receipt.payload.network).toBe("starknet-sepolia");
    expect(job.receipt.payload.chain_id).toBe("SN_SEPOLIA");
    const verified: any = await executeVerifyReceipt({ receipt: job.receipt });
    expect(verified.valid).toBe(true);
    expect(verified.network).toBe("starknet-sepolia");
    expect(verified.checks.network).toBe(true);
    // Tampering with the signed network breaks verification.
    const tampered: any = await executeVerifyReceipt({
      receipt: { ...job.receipt, payload: { ...job.receipt.payload, network: "starknet-mainnet", chain_id: "SN_MAIN" } },
    });
    expect(tampered.valid).toBe(false);
    // Legacy v1 receipt (no network field) still verifies as sepolia.
    const v1Payload = {
      schema_version: "ownerz.receipt.v1", receipt_id: "rcpt_old", kind: "job",
      reference_id: "job_old", issued_at: ts, billing_status: "settled", credits: 5,
    };
    const signed = await signReceipt(env, v1Payload);
    const v1: any = await executeVerifyReceipt({
      receipt: { payload: v1Payload, signature: signed.signature, algorithm: signed.algorithm, public_key_jwk: null },
    });
    expect(v1.valid).toBe(true);
    expect(v1.network).toBe("starknet-sepolia");
  });

  it("same idempotency key on two networks does not collide or replay", async () => {
    const { db, env, auth, ts } = setup();
    await insertKey(db, ts, { id: "key_1" });
    // A mainnet job already owns this key (future state); the sepolia
    // run with the same key is a fresh job, not a replay of mainnet.
    db.prepare(
      `INSERT INTO jobs (id, account_id, api_key_id, tool_id, quote_credits, status, idempotency_key, input_hash, created_at, updated_at, network)
       VALUES ('job_mainnet','acct_1','key_1','text_to_pdf',5,'delivered','shared-key','deadbeef',?,?, 'starknet-mainnet')`,
    ).run(ts, ts);
    const job: any = await runTool(env, auth, "text_to_pdf", { text: "hello" }, "shared-key");
    expect(job.job_id).not.toBe("job_mainnet");
    expect(job.network).toBe("starknet-sepolia");
    // Replay on sepolia returns the sepolia job.
    const replay: any = await runTool(env, auth, "text_to_pdf", { text: "hello" }, "shared-key");
    expect(replay.job_id).toBe(job.job_id);
    // Mainnet auth is never served the sepolia job: the mainnet row
    // owns this key with different input, so it conflicts, no charge.
    const sepoliaBefore = (await getBalance(env, auth)).available_credits;
    await expect(runTool(env, { ...auth, network: "starknet-mainnet" }, "text_to_pdf", { text: "hello" }, "shared-key"))
      .rejects.toMatchObject({ code: "idempotency_conflict" });
    expect((await getBalance(env, auth)).available_credits).toBe(sepoliaBefore);
    // Funded mainnet runs under a fresh key and settles on mainnet only.
    db.prepare(
      "INSERT INTO account_balances (account_id, network, available_credits, reserved_credits, spent_credits) VALUES ('acct_1','starknet-mainnet',100,0,0)",
    ).run();
    const mainnetJob: any = await runTool(
      env, { ...auth, network: "starknet-mainnet" }, "text_to_pdf", { text: "hello" }, "mainnet-key-1");
    expect(mainnetJob.status).toBe("delivered");
    expect(mainnetJob.network).toBe("starknet-mainnet");
    expect((await getNetworkBalance(env, "acct_1", "starknet-mainnet")).available_credits)
      .toBe(100 - mainnetJob.credits);
    expect((await getBalance(env, auth)).available_credits).toBe(sepoliaBefore);
  });

  it("cross-network ledger reference replay is rejected with no debit", async () => {
    const { db, env, auth, ts } = setup();
    await insertKey(db, ts, { id: "key_1" });
    db.prepare(
      "INSERT INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at, network) VALUES ('led_m','acct_1','tool_spend',-5,'ref-x',?,'starknet-mainnet')",
    ).run(ts);
    await expect(assertLedgerReferenceNetwork(env, "tool_spend", "ref-x", "starknet-sepolia"))
      .rejects.toMatchObject({ code: "cross_network_replay" });
    await expect(debitCredits(env, "acct_1", "starknet-sepolia", 5, {
      apiKeyId: "key_1", ledger: { kind: "tool_spend", reference: "ref-x" },
    })).rejects.toMatchObject({ code: "cross_network_replay" });
    expect((await getBalance(env, auth)).available_credits).toBe(500);
  });

  it("activity and export are separated by network", async () => {
    const { db, env, auth, ts } = setup();
    await insertKey(db, ts, { id: "key_1" });
    await runTool(env, auth, "text_to_pdf", { text: "hello" }, "slice03-act");
    db.prepare(
      "INSERT INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at, network) VALUES ('led_m2','acct_1','tool_spend',-999,'job_mainnet',?,'starknet-mainnet')",
    ).run(ts + 10);
    db.prepare(
      "INSERT INTO receipts (id, account_id, kind, reference_id, payload_json, signature, algorithm, created_at, network) VALUES ('rcpt_m','acct_1','job','job_mainnet','{}','sig','Ed25519',?,'starknet-mainnet')",
    ).run(ts + 10);
    const activity: any = await listActivity(env, auth, 50);
    expect(activity.network).toBe("starknet-sepolia");
    expect(activity.activity.every((row: any) => row.network === "starknet-sepolia")).toBe(true);
    expect(activity.activity.some((row: any) => row.amount_credits === -999)).toBe(false);
    const exported: any = await exportEvidence(env, auth);
    expect(exported.network).toBe("starknet-sepolia");
    expect(exported.ledger.every((row: any) => row.network === "starknet-sepolia")).toBe(true);
    expect(exported.receipts.every((row: any) => row.network === "starknet-sepolia")).toBe(true);
    expect(exported.jobs.every((row: any) => row.network === "starknet-sepolia")).toBe(true);
    expect(exported.balances_by_network["starknet-mainnet"].available_credits).toBe(0);
    expect(exported.balances_by_network["starknet-sepolia"].available_credits)
      .toBe((await getBalance(env, auth)).available_credits);
  });
});

describe("slice 0.4 credentials bound to network (migration 0034)", () => {
  it("sepolia key + body mainnet is rejected with no debit; auth network comes from the key row", async () => {
    const { db, env, auth, ts } = setup();
    await insertKey(db, ts, { id: "key_1", plaintext: "ownerz_testkey123" });
    const authed = await authenticate(env, new Request(`${ORIGIN}/api/run`, {
      method: "POST", headers: { authorization: "Bearer ownerz_testkey123" },
    }));
    expect(authed?.network).toBe("starknet-sepolia");
    expect(() => assertBodyNetworkMatchesAuth(authed, { network: "starknet-mainnet" }))
      .toThrowError(expect.objectContaining({ code: "network_mismatch", status: 403 }));
    expect(assertBodyNetworkMatchesAuth(authed, { network: "starknet-sepolia" })).toBe("starknet-sepolia");
    expect(assertBodyNetworkMatchesAuth(authed, {})).toBe("starknet-sepolia");
    expect((await getBalance(env, auth)).available_credits).toBe(500);
    // The CHECK constraint makes a corrupt network value unrepresentable.
    expect(() => db.prepare("UPDATE api_keys SET network='bogus' WHERE id='key_1'").run()).toThrowError();
  });

  it("key list shows network; keys are born on the session network; rotation preserves network", async () => {
    const { db, env, auth, ts } = setup();
    await insertKey(db, ts, { id: "key_sess", kind: "session" });
    await insertKey(db, ts, { id: "key_1" });
    const sessionAuth: AuthContext = {
      ...auth, apiKeyId: "key_sess", authMethod: "session", apiKeyKind: "session",
      sessionId: "sess_1", sessionAuthenticatedAt: ts,
    };
    const listed: any = await listApiKeys(env, sessionAuth);
    expect(listed.api_keys.length).toBeGreaterThan(0);
    expect(listed.api_keys.every((key: any) => key.network === "starknet-sepolia")).toBe(true);
    // A Sepolia session cannot mint a mainnet key by naming it.
    await expect(createApiKey(env, sessionAuth, { network: "starknet-mainnet" }))
      .rejects.toMatchObject({ code: "network_mismatch" });
    expect(db.prepare("SELECT COUNT(*) c FROM api_keys WHERE network='starknet-mainnet'").get().c).toBe(0);
    const created: any = await createApiKey(env, sessionAuth, { network: "starknet-sepolia" });
    expect(created.network).toBe("starknet-sepolia");
    // A mainnet session mints a mainnet-bound credential.
    const mainnetCreated: any = await createApiKey(
      env, { ...sessionAuth, network: "starknet-mainnet" }, { network: "starknet-mainnet" });
    expect(mainnetCreated.network).toBe("starknet-mainnet");
    expect(db.prepare("SELECT network FROM api_keys WHERE id=?").get(mainnetCreated.key_id).network)
      .toBe("starknet-mainnet");
    await expect(createApiKey(
      env, { ...sessionAuth, network: "starknet-mainnet" }, { network: "starknet-sepolia" }))
      .rejects.toMatchObject({ code: "network_mismatch" });
    const rotated: any = await rotateApiKey(env, sessionAuth, "key_1", {});
    expect(rotated.network).toBe("starknet-sepolia");
    expect(db.prepare("SELECT network FROM api_keys WHERE id=?").get(rotated.key_id).network)
      .toBe("starknet-sepolia");
    // A mainnet-bound session cannot rotate a sepolia key.
    await expect(rotateApiKey(env, { ...sessionAuth, network: "starknet-mainnet" }, created.key_id, {}))
      .rejects.toMatchObject({ code: "network_mismatch" });
  });

  it("web session network must match its backing key; cross-network session is rejected", async () => {
    const { db, env, ts } = setup();
    await insertKey(db, ts, { id: "key_sess", kind: "session" });
    const { token } = await createWebSession(env, "acct_1", "key_sess", WALLET, "starknet-sepolia");
    const request = new Request(`${ORIGIN}/api/session`, { headers: { cookie: `ownerz_session=${token}` } });
    const authed = await authenticateSession(env, request);
    expect(authed?.network).toBe("starknet-sepolia");
    // Tamper: session claims mainnet while its key is sepolia.
    db.prepare("UPDATE web_sessions SET network='starknet-mainnet'").run();
    expect(await authenticateSession(env, request)).toBeNull();
    // A mainnet session backed by a mainnet key authenticates as mainnet.
    await insertKey(db, ts, { id: "key_sess_mainnet", kind: "session", network: "starknet-mainnet" });
    const mainnet = await createWebSession(env, "acct_1", "key_sess_mainnet", WALLET, "starknet-mainnet");
    const mainnetAuthed = await authenticateSession(env, new Request(`${ORIGIN}/api/session`, {
      headers: { cookie: `ownerz_session=${mainnet.token}` },
    }));
    expect(mainnetAuthed?.network).toBe("starknet-mainnet");
  });

  it("wallet challenge binds network in SNIP-12 on both networks", async () => {
    const { db, env } = setup();
    const typed = challengeTypedData(env, "0x123", 9999999999, "starknet-sepolia");
    expect(typed.domain.chainId).toBe("SN_SEPOLIA");
    expect(typed.message.network).toBe("starknet-sepolia");
    const challenge = await createChallenge(env, WALLET);
    expect(challenge.network).toBe("starknet-sepolia");
    expect(challenge.typed_data.message.network).toBe("starknet-sepolia");
    expect(db.prepare("SELECT network FROM wallet_challenges WHERE id=?").get(challenge.challenge_id).network)
      .toBe("starknet-sepolia");
    // Mainnet sign-in is open and binds SN_MAIN end to end.
    const mainnetTyped = challengeTypedData(env, "0x123", 9999999999, "starknet-mainnet");
    expect(mainnetTyped.domain.chainId).toBe("SN_MAIN");
    expect(mainnetTyped.message.network).toBe("starknet-mainnet");
    const mainnetChallenge = await createChallenge(env, WALLET, "starknet-mainnet");
    expect(mainnetChallenge.network).toBe("starknet-mainnet");
    expect(mainnetChallenge.chain_id).toBe("SN_MAIN");
    expect(mainnetChallenge.typed_data.domain.chainId).toBe("SN_MAIN");
    expect(mainnetChallenge.typed_data.message.network).toBe("starknet-mainnet");
    expect(db.prepare("SELECT network FROM wallet_challenges WHERE id=?").get(mainnetChallenge.challenge_id).network)
      .toBe("starknet-mainnet");
  });

  it("oauth consent shows network + cap; tokens inherit sepolia; refresh preserves; sepolia grant cannot spend mainnet", async () => {
    const { db, env, ts } = setup();
    await insertKey(db, ts, { id: "key_sess", kind: "session" });
    const { token } = await createWebSession(env, "acct_1", "key_sess", WALLET);
    const request = new Request(`${ORIGIN}/oauth/authorize`, { headers: { cookie: `ownerz_session=${token}` } });
    const registered = await registerClient(env, {
      client_name: "Test Agent",
      redirect_uris: ["http://127.0.0.1:8765/callback"],
      grant_types: ["authorization_code", "refresh_token"],
      token_endpoint_auth_method: "none",
    });
    const verifier = "test-verifier-0123456789-abcdefghijklmnopqrstuvwxyz-0123456789";
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    const raw = new URLSearchParams({
      response_type: "code",
      client_id: registered.client_id,
      redirect_uri: "http://127.0.0.1:8765/callback",
      code_challenge: Buffer.from(digest).toString("base64url"),
      code_challenge_method: "S256",
      scope: "tools:run balance:read",
      state: "state-1",
      resource: `${ORIGIN}/mcp`,
    });
    const params = await validateAuthorize(env, raw, ORIGIN);
    const page = await authorizePage(env, request, params, raw);
    expect(page).toContain("Starknet Sepolia testnet");
    expect(page).toContain("starknet-sepolia");
    expect(page).toContain("Spending cap for this agent");
    expect(page).toContain("cannot spend credits on any other network");
    const csrf = page.match(/name="csrf" value="([^"]+)"/)?.[1];
    const form = new URLSearchParams(raw);
    form.set("csrf", csrf!);
    form.set("decision", "approve");
    form.append("granted_scope", "tools:run");
    form.append("granted_scope", "balance:read");
    form.set("spending_cap_credits", "500");
    const redirect = new URL(await approveAuthorize(env, request, form));
    const grant = db.prepare("SELECT * FROM api_keys WHERE kind='oauth'").get();
    expect(grant.network).toBe("starknet-sepolia");
    expect(db.prepare("SELECT network FROM oauth_authorization_codes").get().network).toBe("starknet-sepolia");
    const tokens = await tokenEndpoint(env, new Request(`${ORIGIN}/oauth/token`, { method: "POST" }),
      new URLSearchParams({
        grant_type: "authorization_code", client_id: registered.client_id,
        code: redirect.searchParams.get("code")!,
        redirect_uri: "http://127.0.0.1:8765/callback",
        code_verifier: verifier, resource: `${ORIGIN}/mcp`,
      }));
    expect(db.prepare("SELECT DISTINCT network FROM oauth_tokens").all())
      .toEqual([{ network: "starknet-sepolia" }]);
    const oauthAuth = await authenticateOAuthToken(env, tokens.access_token);
    expect(oauthAuth?.network).toBe("starknet-sepolia");
    // Body asking for mainnet with a sepolia OAuth grant: rejected, no debit.
    expect(() => assertBodyNetworkMatchesAuth(oauthAuth, { network: "starknet-mainnet" }))
      .toThrowError(expect.objectContaining({ code: "network_mismatch" }));
    const job: any = await runTool(env, oauthAuth!, "secret_scan", { text: "hello" }, "oauth-net-1");
    expect(job.network).toBe("starknet-sepolia");
    expect((await getNetworkBalance(env, "acct_1", "starknet-mainnet")).available_credits).toBe(0);
    // Refresh preserves the network on the rotated pair.
    const refreshed = await tokenEndpoint(env, new Request(`${ORIGIN}/oauth/token`, { method: "POST" }),
      new URLSearchParams({ grant_type: "refresh_token", client_id: registered.client_id, refresh_token: tokens.refresh_token }));
    expect(db.prepare("SELECT DISTINCT network FROM oauth_tokens").all())
      .toEqual([{ network: "starknet-sepolia" }]);
    expect((await authenticateOAuthToken(env, refreshed.access_token))?.network).toBe("starknet-sepolia");
    // A token row tampered to mainnet no longer authenticates.
    db.prepare("UPDATE oauth_tokens SET network='starknet-mainnet' WHERE kind='access' AND revoked_at IS NULL").run();
    expect(await authenticateOAuthToken(env, refreshed.access_token)).toBeNull();
  });
});

describe("slice 0.5 trial/welcome and top-ups by network (migration 0035)", () => {
  it("sepolia and mainnet trials are independent 25-credit grants", async () => {
    const { db, env, auth, ts } = setup();
    await insertKey(db, ts, { id: "key_sess", kind: "session" });
    const sessionAuth: AuthContext = {
      ...auth, apiKeyId: "key_sess", authMethod: "session", apiKeyKind: "session",
    };
    const claimed: any = await claimTrialKey(env, sessionAuth);
    expect(claimed.network).toBe("starknet-sepolia");
    expect(claimed.credits_granted).toBe(25);
    expect(db.prepare("SELECT network FROM ledger_entries WHERE kind='trial_grant'").get().network)
      .toBe("starknet-sepolia");
    expect(db.prepare("SELECT network FROM api_keys WHERE kind='trial'").get().network)
      .toBe("starknet-sepolia");
    expect((await getNetworkBalance(env, "acct_1", "starknet-sepolia")).available_credits).toBe(525);
    expect((await getNetworkBalance(env, "acct_1", "starknet-mainnet")).available_credits).toBe(0);
    // Mainnet trial (25, once per wallet, 30-day lot) is independent:
    // claiming Sepolia neither grants nor blocks it, and balances
    // never mix. Lot spend-wall coverage: tests/trial-lots.test.ts.
    const mainnetClaim: any = await claimTrialKey(env, { ...sessionAuth, network: "starknet-mainnet" });
    expect(mainnetClaim).toMatchObject({
      network: "starknet-mainnet", status: "trial_claimed", credits_granted: 25,
      welcome_grant_credits: 0, max_initial_grant_credits: 25,
    });
    expect((await getNetworkBalance(env, "acct_1", "starknet-mainnet")).available_credits).toBe(25);
    expect((await getNetworkBalance(env, "acct_1", "starknet-sepolia")).available_credits).toBe(525);
    const repeat: any = await claimTrialKey(env, { ...sessionAuth, network: "starknet-mainnet" });
    expect(repeat).toMatchObject({ status: "trial_already_claimed", credits_granted: 0 });
  });

  it("top-up intents carry network; mainnet public top-up is open within caps, private waits for set_helper", async () => {
    const { db, env, auth, ts } = setup();
    await insertKey(db, ts, { id: "key_1" });
    const intent: any = await createTopup(env, auth, 500);
    expect(intent.network_id).toBe("starknet-sepolia");
    expect(intent.chain_id).toBe("SN_SEPOLIA");
    expect(db.prepare("SELECT network, chain_id FROM payment_intents WHERE id=?").get(intent.intent_id))
      .toEqual({ network: "starknet-sepolia", chain_id: "SN_SEPOLIA" });
    const priv: any = await createPrivateTopup(env, auth, 500);
    expect(priv.network_id).toBe("starknet-sepolia");
    expect(db.prepare("SELECT network FROM payment_intents WHERE id=?").get(priv.intent_id).network)
      .toBe("starknet-sepolia");

    // Mainnet with its own deployed-contract slots configured.
    const mainnetEnv = {
      ...env,
      STARKNET_MAINNET_RPC_URL: "https://rpc.example.invalid",
      MAINNET_CHECKOUT_CONTRACT_ADDRESS: CHECKOUT,
      MAINNET_BENEFICIARY_ADDRESS: BENEFICIARY,
      MAINNET_USDC_ADDRESS: USDC,
      MAINNET_STRK20_HELPER_ADDRESS: HELPER,
      MAINNET_STRK20_POOL_ADDRESS: HELPER,
    } as unknown as Env;
    const mainnetAuth = { ...auth, network: "starknet-mainnet" as const };
    const mainnetIntent: any = await createTopup(mainnetEnv, mainnetAuth, 500);
    expect(mainnetIntent.network_id).toBe("starknet-mainnet");
    expect(mainnetIntent.chain_id).toBe("SN_MAIN");
    expect(mainnetIntent.checkout_contract_address).toBe(CHECKOUT);
    expect(db.prepare("SELECT network, chain_id FROM payment_intents WHERE id=?").get(mainnetIntent.intent_id))
      .toEqual({ network: "starknet-mainnet", chain_id: "SN_MAIN" });
    const mainnetQuote: any = await topupQuote(mainnetEnv, 500, "USDC", "starknet-mainnet");
    expect(mainnetQuote.network).toBe("starknet-mainnet");
    expect(mainnetQuote.chain_id).toBe("SN_MAIN");
    // Per-intent cap: 1000 credits (USD 10) max on mainnet, no intent row.
    const beforeCap = db.prepare("SELECT COUNT(*) c FROM payment_intents").get().c;
    await expect(createTopup(mainnetEnv, mainnetAuth, 1001))
      .rejects.toMatchObject({ code: "value_cap_exceeded", status: 429 });
    expect(db.prepare("SELECT COUNT(*) c FROM payment_intents").get().c).toBe(beforeCap);

    // Staged rollout: new private intents on mainnet are paused by
    // default, before any on-chain check, and no intent exists.
    await expect(createPrivateTopup(mainnetEnv, mainnetAuth, 500))
      .rejects.toMatchObject({ code: "mainnet_private_topup_paused", status: 503 });
    expect(db.prepare("SELECT COUNT(*) c FROM payment_intents").get().c).toBe(beforeCap);
    const rolloutEnv = {
      ...mainnetEnv, OWNERZ_MAINNET_PRIVATE_TOPUP_ENABLED: "true",
    } as unknown as Env;
    // With the rollout gate open, the owner set_helper check applies:
    // helper not yet authorized -> owner_action_required.
    const fetchMock = vi.fn(async () => new Response(
      JSON.stringify({ jsonrpc: "2.0", id: 1, result: ["0x0"] }),
      { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      await expect(createPrivateTopup(rolloutEnv, mainnetAuth, 500))
        .rejects.toMatchObject({ code: "owner_action_required" });
      expect(db.prepare("SELECT COUNT(*) c FROM payment_intents").get().c).toBe(beforeCap);
      // Once helper() reports the configured helper on-chain, the same
      // request opens and binds mainnet.
      fetchMock.mockResolvedValue(new Response(
        JSON.stringify({ jsonrpc: "2.0", id: 1, result: [HELPER] }),
        { status: 200, headers: { "content-type": "application/json" } }));
      const mainnetPriv: any = await createPrivateTopup(rolloutEnv, mainnetAuth, 500);
      expect(mainnetPriv.network_id).toBe("starknet-mainnet");
      expect(mainnetPriv.chain_id).toBe("SN_MAIN");
      expect(mainnetPriv.helper_address).toBe(HELPER);
      expect(db.prepare("SELECT network, chain_id FROM payment_intents WHERE id=?").get(mainnetPriv.intent_id))
        .toEqual({ network: "starknet-mainnet", chain_id: "SN_MAIN" });
    } finally {
      vi.unstubAllGlobals();
    }
    const quote: any = await topupQuote(env, 500, "USDC");
    expect(quote.network).toBe("starknet-sepolia");
  });

  it("sepolia top-up credits sepolia only; cross-network intent and tx replay are rejected", async () => {
    const { db, env, auth, ts } = setup();
    await insertKey(db, ts, { id: "key_1" });
    const intent: any = await createTopup(env, auth, 500);
    const tx = `0x${"ab".repeat(32)}`;
    const credited: any = await creditTopup(env, "acct_1", intent.intent_id, tx, "starknet-sepolia");
    expect(credited.network).toBe("starknet-sepolia");
    expect(credited.receipt.payload.network).toBe("starknet-sepolia");
    expect((await getNetworkBalance(env, "acct_1", "starknet-sepolia")).available_credits).toBe(1000);
    expect((await getNetworkBalance(env, "acct_1", "starknet-mainnet")).available_credits).toBe(0);
    expect(db.prepare("SELECT network FROM ledger_entries WHERE kind='topup' AND reference_id=?").get(intent.intent_id).network)
      .toBe("starknet-sepolia");
    // Same tx hash against a second intent with a distinct intent
    // hash is a multicall (wallet layer verified its own distinct
    // PaymentReceived event): both intents credit exactly once.
    const second: any = await createTopup(env, auth, 500);
    const multicall: any = await creditTopup(env, "acct_1", second.intent_id, tx, "starknet-sepolia");
    expect(multicall.status).toBe("credited");
    expect((await getNetworkBalance(env, "acct_1", "starknet-sepolia")).available_credits).toBe(1500);
    // Re-crediting either intent adds nothing.
    await creditTopup(env, "acct_1", second.intent_id, tx, "starknet-sepolia");
    expect((await getNetworkBalance(env, "acct_1", "starknet-sepolia")).available_credits).toBe(1500);
    await expect(verifyTopup(env, "acct_1", WALLET, second.intent_id, tx, {
      expectedNetwork: "starknet-sepolia",
      fetchReceipt: async () => { throw new Error("RPC must not be called on tx replay"); },
    })).rejects.toMatchObject({ code: "tx_replay" });
    expect((await getNetworkBalance(env, "acct_1", "starknet-sepolia")).available_credits).toBe(1500);
    // Intent of one network cannot be credited from the other.
    await expect(creditTopup(env, "acct_1", second.intent_id, `0x${"cd".repeat(32)}`, "starknet-mainnet"))
      .rejects.toMatchObject({ code: "network_mismatch" });
    // Stored network/chain mismatch fails closed.
    db.prepare("UPDATE payment_intents SET chain_id='SN_MAIN' WHERE id=?").run(second.intent_id);
    await expect(creditTopup(env, "acct_1", second.intent_id, `0x${"ef".repeat(32)}`))
      .rejects.toMatchObject({ code: "network_chain_mismatch" });
    expect((await getNetworkBalance(env, "acct_1", "starknet-sepolia")).available_credits).toBe(1500);
    expect((await getNetworkBalance(env, "acct_1", "starknet-mainnet")).available_credits).toBe(0);
  });
});
