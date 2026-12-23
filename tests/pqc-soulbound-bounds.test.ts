import { describe, expect, it } from "vitest";
import {
  BADGE_CLAIMED_SELECTOR,
  BADGE_MAX_ACTIVE,
  computeBadgeId,
  createSoulboundBadge,
  getPublicBadge,
  metadataHashFelt,
  recordSoulboundClaim,
  verifySoulboundBadge,
} from "../src/soulbound";
import type { AuthContext, Env } from "../src/types";

// Negative vectors for the soulbound PQC/bounds slice: Sepolia chain
// enforcement, bounded felts/addresses/inputs, receipt finality and
// replay guards. Fixtures only: fake addresses, in-memory SQLite as a D1
// double, injected RPC or stubbed fetch. No network, no funds, no mainnet.
const ISSUER = `0x${"cc".repeat(32)}`;
const CLAIMER = `0x${"dd".repeat(32)}`;
const CONTRACT = "0x0016ce002fe67fdc83f20409eb3524150f7264af8577c34d1db63c6ed7fa59b7";
const TX_HASH = `0x${"ab".repeat(32)}`;
const ORIGIN = "https://ownerz.example";
// 2^251 + 17*2^192 + 1 is the Starknet prime; this is above it.
const ABOVE_PRIME = `0x${"ff".repeat(32)}`;

const sqliteSpecifier = "node:sqlite";
const fsSpecifier = "node:fs";
const pathSpecifier = "node:path";
const { DatabaseSync } = (await import(sqliteSpecifier)) as any;
const { readFileSync } = (await import(fsSpecifier)) as any;
const { join } = (await import(pathSpecifier)) as any;
declare const process: { cwd(): string };

class FakeStatement {
  private params: unknown[] = [];
  constructor(private db: any, private sql: string) {}
  bind(...params: unknown[]) { this.params = params; return this; }
  async first<T>() { return (this.db.prepare(this.sql).get(...this.params) ?? null) as T | null; }
  async all<T>() { return { results: this.db.prepare(this.sql).all(...this.params) as T[] }; }
  async run() {
    const result = this.db.prepare(this.sql).run(...this.params);
    return { meta: { changes: Number(result.changes) } };
  }
}
class FakeD1 {
  constructor(private db: any) {}
  prepare(sql: string) { return new FakeStatement(this.db, sql); }
}

function makeEnv(overrides: Record<string, unknown> = {}) {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const migration of ["0001_init.sql", "0032_account_balances_by_network.sql", "0033_ledger_jobs_receipts_by_network.sql", "0035_payment_intents_by_network.sql", "0013_soulbound_badges.sql", "0011_payment_links.sql", "0012_payment_link_fixed_amount.sql", "0052_marketplace_accepted_assets.sql", "0016_private_channels.sql", "0017_private_channel_files_payments.sql", "0020_paid_file_unlocks.sql", "0028_channel_token_gate.sql", "0029_privacy_bridge_intents.sql", "0036_objects_by_network.sql"]) {
    db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  }
  const ts = Math.floor(Date.now() / 1000);
  db.prepare(
    "INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run("acct_issuer", ISSUER, 100, 0, 0, ts);
  const env = {
    DB: new FakeD1(db),
    KV: { get: async () => null, put: async () => undefined },
    STARKNET_RPC_URL: "https://example.invalid/rpc",
    STARKNET_CHAIN_ID: "SN_SEPOLIA",
    USDC_ADDRESS: `0x${"11".repeat(32)}`,
    SOULBOUND_BADGE_CONTRACT_ADDRESS: CONTRACT,
    ...overrides,
  } as unknown as Env;
  const auth: AuthContext = {
    accountId: "acct_issuer", apiKeyId: "key_1", walletAddress: ISSUER,
    scopes: ["topup:create"], spendingCapCredits: 10_000,
  };
  return { env, db, auth };
}

async function makeBadge(env: Env, auth: AuthContext) {
  const badge = await createSoulboundBadge(env, auth, { name: "Attended" }, ORIGIN);
  return { badge, linkId: String(badge.badge_link_id) };
}

function claimReceipt(badge: any, overrides: Record<string, unknown> = {}) {
  return {
    execution_status: "SUCCEEDED",
    finality_status: "ACCEPTED_ON_L2",
    transaction_hash: TX_HASH,
    events: [{
      from_address: CONTRACT,
      keys: [BADGE_CLAIMED_SELECTOR, badge.badge_id, CLAIMER],
      data: ["0x7", "0x0", ISSUER],
    }],
    ...overrides,
  };
}

describe("soulbound Sepolia chain enforcement", () => {
  it("rejects create/verify/record/public on SN_MAIN before any RPC", async () => {
    const { env, auth } = makeEnv();
    const { linkId } = await makeBadge(env, auth);
    const mainnet = { ...env, STARKNET_CHAIN_ID: "SN_MAIN" } as Env;
    let rpcCalls = 0;
    const rpc = async () => { rpcCalls += 1; return {}; };
    await expect(createSoulboundBadge(mainnet, auth, { name: "x" }, ORIGIN))
      .rejects.toMatchObject({ code: "soulbound_wrong_network" });
    await expect(getPublicBadge(mainnet, linkId, ORIGIN))
      .rejects.toMatchObject({ code: "soulbound_wrong_network" });
    await expect(verifySoulboundBadge(mainnet, linkId, { address: CLAIMER }, { rpc }))
      .rejects.toMatchObject({ code: "soulbound_wrong_network" });
    await expect(recordSoulboundClaim(mainnet, linkId, { address: CLAIMER, tx_hash: TX_HASH }, { rpc }))
      .rejects.toMatchObject({ code: "soulbound_wrong_network" });
    expect(rpcCalls).toBe(0);
  });

  it("rejects an unknown configured chain and accepts the felt form", async () => {
    const garbage = makeEnv({ STARKNET_CHAIN_ID: "SN_GOERLI" });
    await expect(createSoulboundBadge(garbage.env, garbage.auth, { name: "x" }, ORIGIN))
      .rejects.toMatchObject({ code: "soulbound_wrong_network" });
    const feltForm = makeEnv({ STARKNET_CHAIN_ID: "0x534e5f5345504f4c4941" });
    const badge = await createSoulboundBadge(feltForm.env, feltForm.auth, { name: "x" }, ORIGIN);
    expect(badge.network).toContain("Sepolia");
  });

  it("fails closed when the RPC endpoint itself reports mainnet", async () => {
    const { env, auth } = makeEnv({ STARKNET_RPC_URL: "https://mainnet.example.invalid/rpc" });
    const { linkId } = await makeBadge(env, auth);
    const methods: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: unknown, init: any) => {
      const method = JSON.parse(String(init.body)).method;
      methods.push(method);
      // SN_MAIN felt: the endpoint is not Sepolia whatever the config says.
      return { ok: true, json: async () => ({ result: "0x534e5f4d41494e" }) };
    }) as any;
    try {
      await expect(verifySoulboundBadge(env, linkId, { address: CLAIMER }))
        .rejects.toMatchObject({ code: "soulbound_wrong_network" });
    } finally {
      globalThis.fetch = originalFetch;
    }
    // Only the chain check ran; no contract call reached the endpoint.
    expect(methods).toEqual(["starknet_chainId"]);
  });

  it("treats a contract address outside the field as not configured", async () => {
    const { env, auth } = makeEnv({ SOULBOUND_BADGE_CONTRACT_ADDRESS: ABOVE_PRIME });
    await expect(createSoulboundBadge(env, auth, { name: "x" }, ORIGIN))
      .rejects.toMatchObject({ code: "soulbound_not_configured" });
  });
});

describe("soulbound bounded inputs", () => {
  it("rejects oversized or non-string addresses before RPC", async () => {
    const { env, auth } = makeEnv();
    const { linkId } = await makeBadge(env, auth);
    let rpcCalls = 0;
    const rpc = async () => { rpcCalls += 1; return ["0x0"]; };
    for (const address of [ `0x${"a".repeat(5000)}`, 12345, null, "0x0"]) {
      await expect(verifySoulboundBadge(env, linkId, { address }, { rpc }))
        .rejects.toMatchObject({ code: "invalid_address" });
      await expect(recordSoulboundClaim(env, linkId, { address, tx_hash: TX_HASH }, { rpc }))
        .rejects.toMatchObject({ code: "invalid_address" });
    }
    expect(rpcCalls).toBe(0);
  });

  it("rejects zero, oversized, or non-string tx hashes before RPC", async () => {
    const { env, auth } = makeEnv();
    const { linkId } = await makeBadge(env, auth);
    let rpcCalls = 0;
    const rpc = async () => { rpcCalls += 1; return {}; };
    for (const tx_hash of [ "0x0", `0x${"a".repeat(5000)}`, 42, "-0x1"]) {
      await expect(recordSoulboundClaim(env, linkId, { address: CLAIMER, tx_hash }, { rpc }))
        .rejects.toMatchObject({ code: "invalid_tx_hash" });
    }
    expect(rpcCalls).toBe(0);
  });

  it("rejects oversized or malformed claim link ids", async () => {
    const { env } = makeEnv();
    await expect(getPublicBadge(env, `badge_${"a".repeat(5000)}`, ORIGIN))
      .rejects.toMatchObject({ code: "badge_not_found" });
    await expect(getPublicBadge(env, "badge_xyz", ORIGIN))
      .rejects.toMatchObject({ code: "badge_not_found" });
  });

  it("rejects non-string/oversized badge text and oversized image URLs", async () => {
    const { env, auth } = makeEnv();
    await expect(createSoulboundBadge(env, auth, { name: { evil: true } }, ORIGIN)).rejects.toThrow();
    await expect(createSoulboundBadge(env, auth, { name: "x".repeat(5000) }, ORIGIN)).rejects.toThrow();
    await expect(createSoulboundBadge(env, auth, {
      name: "x", image_url: `https://example.com/${"a".repeat(600)}.png`,
    }, ORIGIN)).rejects.toMatchObject({ code: "invalid_image_url" });
  });

  it("validates felts in badge-id terms and the metadata hash", () => {
    expect(() => metadataHashFelt("not-hex")).toThrow();
    expect(() => metadataHashFelt("ab".repeat(31))).toThrow();
    const base = { issuer: ISSUER, metadataHash: "0x1234", maxClaims: 100, expiresAt: 1893456000, salt: "0xabcd" };
    expect(() => computeBadgeId({ ...base, metadataHash: ABOVE_PRIME })).toThrow();
    expect(() => computeBadgeId({ ...base, salt: `0x${"a".repeat(5000)}` })).toThrow();
    expect(() => computeBadgeId({ ...base, maxClaims: -1 })).toThrow();
    expect(() => computeBadgeId({ ...base, expiresAt: 1.5 })).toThrow();
  });

  it("enforces the active-badge cap", async () => {
    const { env, auth } = makeEnv();
    for (let i = 0; i < BADGE_MAX_ACTIVE; i += 1) {
      await createSoulboundBadge(env, auth, { name: `Badge ${i}` }, ORIGIN);
    }
    await expect(createSoulboundBadge(env, auth, { name: "one too many" }, ORIGIN))
      .rejects.toMatchObject({ code: "too_many_active_badges" });
  });
});

describe("soulbound claim finality and replay guards", () => {
  it("rejects a succeeded receipt that is not yet accepted on L2/L1", async () => {
    const { env, auth } = makeEnv();
    const { badge, linkId } = await makeBadge(env, auth);
    const rpc = async () => claimReceipt(badge, { finality_status: "RECEIVED" });
    await expect(recordSoulboundClaim(env, linkId, { address: CLAIMER, tx_hash: TX_HASH }, { rpc }))
      .rejects.toMatchObject({ code: "claim_not_final" });
  });

  it("rejects a receipt for a different transaction hash", async () => {
    const { env, auth } = makeEnv();
    const { badge, linkId } = await makeBadge(env, auth);
    const rpc = async () => claimReceipt(badge, { transaction_hash: `0x${"cd".repeat(32)}` });
    await expect(recordSoulboundClaim(env, linkId, { address: CLAIMER, tx_hash: TX_HASH }, { rpc }))
      .rejects.toMatchObject({ code: "claim_event_not_found" });
  });

  it("does not throw on malformed or oversized event felts; the event just does not match", async () => {
    const { env, auth } = makeEnv();
    const { badge, linkId } = await makeBadge(env, auth);
    for (const keys of [
      [BADGE_CLAIMED_SELECTOR, `0x${"a".repeat(100_000)}`, CLAIMER],
      [BADGE_CLAIMED_SELECTOR, ABOVE_PRIME, CLAIMER],
      [BADGE_CLAIMED_SELECTOR, badge.badge_id, ABOVE_PRIME],
      "not-an-array",
    ]) {
      const rpc = async () => claimReceipt(badge, {
        events: [{ from_address: CONTRACT, keys, data: ["0x7", "0x0"] }],
      });
      await expect(recordSoulboundClaim(env, linkId, { address: CLAIMER, tx_hash: TX_HASH }, { rpc }))
        .rejects.toMatchObject({ code: "claim_event_not_found" });
    }
  });

  it("rejects token_id limbs at or above 2^128", async () => {
    const { env, auth } = makeEnv();
    const { badge, linkId } = await makeBadge(env, auth);
    const rpc = async () => claimReceipt(badge, {
      events: [{
        from_address: CONTRACT,
        keys: [BADGE_CLAIMED_SELECTOR, badge.badge_id, CLAIMER],
        data: [`0x1${"0".repeat(32)}`, "0x0"],
      }],
    });
    await expect(recordSoulboundClaim(env, linkId, { address: CLAIMER, tx_hash: TX_HASH }, { rpc }))
      .rejects.toMatchObject({ code: "claim_event_not_found" });
  });

  it("records one claim per wallet even across different transactions", async () => {
    const { env, auth, db } = makeEnv();
    const { badge, linkId } = await makeBadge(env, auth);
    const secondTx = `0x${"ef".repeat(32)}`;
    const rpcFor = (tx: string) => async () => claimReceipt(badge, { transaction_hash: tx });
    await recordSoulboundClaim(env, linkId, { address: CLAIMER, tx_hash: TX_HASH }, { rpc: rpcFor(TX_HASH) });
    await recordSoulboundClaim(env, linkId, { address: CLAIMER, tx_hash: secondTx }, { rpc: rpcFor(secondTx) });
    const rows = db.prepare("SELECT COUNT(*) AS n FROM soulbound_claims").get() as any;
    expect(Number(rows.n)).toBe(1);
  });

  it("rejects out-of-range RPC results in verify instead of trusting them", async () => {
    const { env, auth } = makeEnv();
    const { linkId } = await makeBadge(env, auth);
    const hugeHas = async () => [`0x${"a".repeat(100_000)}`];
    await expect(verifySoulboundBadge(env, linkId, { address: CLAIMER }, { rpc: hugeHas }))
      .rejects.toMatchObject({ code: "starknet_rpc_error" });
    let call = 0;
    const hugeClaims = async () => { call += 1; return call === 1 ? ["0x1"] : ["0xffffffffffff"]; };
    await expect(verifySoulboundBadge(env, linkId, { address: CLAIMER }, { rpc: hugeClaims }))
      .rejects.toMatchObject({ code: "starknet_rpc_error" });
  });
});
