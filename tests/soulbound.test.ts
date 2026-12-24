import { describe, expect, it } from "vitest";
import {
  BADGE_CLAIMED_SELECTOR,
  claimPage,
  computeBadgeId,
  createSoulboundBadge,
  getPublicBadge,
  listSoulboundBadges,
  metadataHashFelt,
  recordSoulboundClaim,
  verifySoulboundBadge,
} from "../src/soulbound";
import type { AuthContext, Env } from "../src/types";

// Fixtures only: fake addresses, in-memory SQLite as a D1 double, injected
// RPC. No network, no funds, no mainnet. The badge_id vector below was
// verified against the deployed Sepolia contract's badge_id_of.
const ISSUER = `0x${"cc".repeat(32)}`;
const CLAIMER = `0x${"dd".repeat(32)}`;
const CONTRACT = "0x0016ce002fe67fdc83f20409eb3524150f7264af8577c34d1db63c6ed7fa59b7";
const TX_HASH = `0x${"ab".repeat(32)}`;
const ORIGIN = "https://ownerz.example";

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

function makeEnv() {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const migration of ["0001_init.sql", "0005_security_ops.sql", "0032_account_balances_by_network.sql", "0033_ledger_jobs_receipts_by_network.sql", "0035_payment_intents_by_network.sql", "0013_soulbound_badges.sql", "0011_payment_links.sql", "0012_payment_link_fixed_amount.sql", "0052_marketplace_accepted_assets.sql", "0016_private_channels.sql", "0017_private_channel_files_payments.sql", "0020_paid_file_unlocks.sql", "0028_channel_token_gate.sql", "0029_privacy_bridge_intents.sql", "0036_objects_by_network.sql"]) {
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
  } as unknown as Env;
  const auth: AuthContext = {
    accountId: "acct_issuer", apiKeyId: "key_1", walletAddress: ISSUER,
    scopes: ["topup:create"], spendingCapCredits: 10_000,
  };
  return { env, db, auth };
}

describe("soulbound badge id", () => {
  it("matches the deployed contract badge_id_of vector", () => {
    const badgeId = computeBadgeId({
      issuer: "0x0727b250db4d293befed1d6b495e562faa13a90f4f4311d017ebdaae15998148",
      metadataHash: "0x1234",
      maxClaims: 100,
      expiresAt: 1893456000,
      salt: "0xabcd",
    });
    // Stored zero-padded to 64 hex chars; numeric value matches the contract.
    expect(badgeId).toBe("0x033ca8cfe9d97901cb00094008e82321424400c12fda4c13c490a7a6d5df6fad");
  });

  it("metadata hash felt stays inside the field", () => {
    const felt = metadataHashFelt("ff".repeat(32));
    expect(BigInt(felt)).toBeLessThan(2n ** 251n);
  });
});

describe("soulbound badge lifecycle", () => {
  it("creates, lists, and exposes claim calldata bound to terms", async () => {
    const { env, auth } = makeEnv();
    const badge = await createSoulboundBadge(env, auth, {
      name: "Attended the launch",
      event_name: "Ownerz launch",
      max_claims: 50,
      expires_in_seconds: 604_800,
    }, ORIGIN);
    expect(badge.claim_url).toContain("/claim/badge_");
    expect(badge.qr_svg).toContain("<svg");
    expect(badge.soulbound).toBe(true);
    expect(badge.privacy_note).toContain("Public badge");

    const listed = await listSoulboundBadges(env, auth, ORIGIN);
    expect(listed.soulbound_badges).toHaveLength(1);
    expect(listed.contract_address).toBe(CONTRACT);

    const pub = await getPublicBadge(env, String(badge.badge_link_id), ORIGIN);
    expect(pub.claim_call.entrypoint).toBe("claim");
    expect(pub.claim_call.calldata[0]).toBe(ISSUER);
    expect(pub.claim_call.calldata[2]).toBe("0x32"); // 50 max claims

    const page = claimPage(pub);
    expect(page).toContain("Attended the launch");
    expect(page).toContain("Claim badge");
    expect(page).toContain("cannot be transferred");
  });

  it("rejects invalid input", async () => {
    const { env, auth } = makeEnv();
    await expect(createSoulboundBadge(env, auth, { name: "" }, ORIGIN)).rejects.toThrow();
    await expect(createSoulboundBadge(env, auth, { name: "x", max_claims: 0 }, ORIGIN)).rejects.toThrow();
    await expect(createSoulboundBadge(env, auth, { name: "x", max_claims: 10_001 }, ORIGIN)).rejects.toThrow();
    await expect(createSoulboundBadge(env, auth, { name: "x", image_url: "http://example.com/a.png" }, ORIGIN)).rejects.toThrow();
    await expect(createSoulboundBadge(env, auth, { name: "x", expires_in_seconds: 60 }, ORIGIN)).rejects.toThrow();
  });

  it("records a claim from the BadgeClaimed event exactly once", async () => {
    const { env, auth, db } = makeEnv();
    const badge = await createSoulboundBadge(env, auth, { name: "Attended" }, ORIGIN);
    const rpc = async (method: string) => {
      if (method === "starknet_getTransactionReceipt") {
        return {
          execution_status: "SUCCEEDED",
          events: [{
            from_address: CONTRACT,
            keys: [BADGE_CLAIMED_SELECTOR, badge.badge_id, CLAIMER],
            data: ["0x7", "0x0", ISSUER],
          }],
        };
      }
      throw new Error(`unexpected rpc ${method}`);
    };
    const recorded = await recordSoulboundClaim(
      env, String(badge.badge_link_id), { address: CLAIMER, tx_hash: TX_HASH }, { rpc },
    );
    expect(recorded.token_id).toBe("7");
    expect(recorded.has_badge).toBe(true);
    // Duplicate record is a no-op, not a second row.
    await recordSoulboundClaim(env, String(badge.badge_link_id), { address: CLAIMER, tx_hash: TX_HASH }, { rpc });
    const rows = db.prepare("SELECT COUNT(*) AS n FROM soulbound_claims").get() as any;
    expect(Number(rows.n)).toBe(1);
  });

  it("rejects a receipt without the matching claim event", async () => {
    const { env, auth } = makeEnv();
    const badge = await createSoulboundBadge(env, auth, { name: "Attended" }, ORIGIN);
    const rpc = async () => ({ execution_status: "SUCCEEDED", events: [] });
    await expect(recordSoulboundClaim(
      env, String(badge.badge_link_id), { address: CLAIMER, tx_hash: TX_HASH }, { rpc },
    )).rejects.toThrow(/BadgeClaimed/);
  });

  it("mainnet badge: open, SN_MAIN claim page, verify and record on mainnet", async () => {
    const { env, auth } = makeEnv();
    const mainnetAuth: AuthContext = { ...auth, network: "starknet-mainnet" };
    const badge = await createSoulboundBadge(env, mainnetAuth, {
      name: "Mainnet launch", max_claims: 10,
    }, ORIGIN);
    expect(badge.network).toBe("Starknet mainnet");
    expect(badge.network_id).toBe("starknet-mainnet");
    expect(badge.chain_id).toBe("SN_MAIN");
    expect(badge.mainnet_enabled).toBe(true);
    // Deployed mainnet contract fallback (env var overrides in Worker).
    expect(badge.contract_address)
      .toBe("0x05e6adec9e4b41f05dca1adddd9ee5c0f0121488fdd9f9e622b0ecf80ccc767c");
    expect(badge.privacy_note).toContain("real mainnet gas");

    const pub = await getPublicBadge(env, String(badge.badge_link_id), ORIGIN);
    expect(pub.claim_call.contract_address).toBe(badge.contract_address);
    expect(pub.rpc_url).toBe("https://starknet-rpc.publicnode.com");
    const page = claimPage(pub);
    expect(page).toContain("Starknet mainnet");
    expect(page).toContain("0x534e5f4d41494e"); // SN_MAIN felt switch
    expect(page).toContain("https://starknet-rpc.publicnode.com");
    expect(page).toContain("real mainnet gas");
    expect(page).not.toContain("starknet-sepolia-rpc");
    expect(page).not.toContain("switching to Starknet Sepolia");

    const rpc = async (method: string) => {
      if (method === "starknet_getTransactionReceipt") {
        return { execution_status: "SUCCEEDED", events: [{
          from_address: badge.contract_address,
          keys: [BADGE_CLAIMED_SELECTOR, badge.badge_id, CLAIMER],
          data: ["0x9", "0x0", ISSUER],
        }] };
      }
      return ["0x1"];
    };
    const recorded = await recordSoulboundClaim(
      env, String(badge.badge_link_id), { address: CLAIMER, tx_hash: TX_HASH }, { rpc },
    );
    expect(recorded.network_id).toBe("starknet-mainnet");
    expect(recorded.chain_id).toBe("SN_MAIN");
    const verified = await verifySoulboundBadge(
      env, String(badge.badge_link_id), { address: CLAIMER }, { rpc },
    );
    expect(verified.has_badge).toBe(true);
    expect(verified.network).toBe("Starknet mainnet");
  });

  it("verifies ownership through on-chain has_badge", async () => {
    const { env, auth } = makeEnv();
    const badge = await createSoulboundBadge(env, auth, { name: "Attended", max_claims: 10 }, ORIGIN);
    const calls: string[] = [];
    const rpc = async (_method: string, params: any) => {
      calls.push(params.request.entry_point_selector);
      // has_badge -> 1, badge_claims -> 3 (order of calls in verify)
      return calls.length === 1 ? ["0x1"] : ["0x3"];
    };
    const verified = await verifySoulboundBadge(
      env, String(badge.badge_link_id), { address: CLAIMER }, { rpc },
    );
    expect(verified.has_badge).toBe(true);
    expect(verified.claims_on_chain).toBe(3);
    expect(verified.max_claims).toBe(10);
  });
});
