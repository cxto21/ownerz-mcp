import { describe, expect, it } from "vitest";
import {
  BADGE_CLAIMED_SELECTOR,
  SRC6_VALID_FELT,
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
// Version 2 terms go through SNIP-12 encoding, which range-checks
// felts. The version 2 issuer must stay below the Starknet prime.
const ISSUER_V2 = `0x${"00".repeat(28)}${"cc".repeat(4)}`;
const CLAIMER = `0x${"dd".repeat(32)}`;
const CONTRACT = "0x0016ce002fe67fdc83f20409eb3524150f7264af8577c34d1db63c6ed7fa59b7";
// Fake version 2 contract address for tests only. It is not deployed.
const CONTRACT_V2 = "0x0026ce002fe67fdc83f20409eb3524150f7264af8577c34d1db63c6ed7fa59b7";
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

function makeEnv(options: { badgeV2?: boolean } = {}) {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  const migrations = ["0001_init.sql", "0005_security_ops.sql", "0032_account_balances_by_network.sql", "0033_ledger_jobs_receipts_by_network.sql", "0035_payment_intents_by_network.sql", "0013_soulbound_badges.sql", "0011_payment_links.sql", "0012_payment_link_fixed_amount.sql", "0052_marketplace_accepted_assets.sql", "0016_private_channels.sql", "0017_private_channel_files_payments.sql", "0020_paid_file_unlocks.sql", "0028_channel_token_gate.sql", "0029_privacy_bridge_intents.sql", "0036_objects_by_network.sql"];
  if (options.badgeV2) migrations.push("0064_soulbound_badge_v2.sql");
  for (const migration of migrations) {
    db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  }
  const issuer = options.badgeV2 ? ISSUER_V2 : ISSUER;
  const ts = Math.floor(Date.now() / 1000);
  db.prepare(
    "INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run("acct_issuer", issuer, 100, 0, 0, ts);
  const env = {
    DB: new FakeD1(db),
    KV: { get: async () => null, put: async () => undefined },
    STARKNET_RPC_URL: "https://example.invalid/rpc",
    STARKNET_CHAIN_ID: "SN_SEPOLIA",
    USDC_ADDRESS: `0x${"11".repeat(32)}`,
    SOULBOUND_BADGE_CONTRACT_ADDRESS: CONTRACT,
    ...(options.badgeV2 ? { SOULBOUND_BADGE_V2_CONTRACT_ADDRESS: CONTRACT_V2 } : {}),
  } as unknown as Env;
  const auth: AuthContext = {
    accountId: "acct_issuer", apiKeyId: "key_1", walletAddress: issuer,
    scopes: ["topup:create"], spendingCapCredits: 10_000,
  };
  return { env, db, auth, issuer };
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

  it("mainnet badge creation is paused until version 2; existing badges stay readable", async () => {
    const { env, auth, db } = makeEnv();
    const mainnetAuth: AuthContext = { ...auth, network: "starknet-mainnet" };
    // Staged rollout: no version 2 address for mainnet, so creation
    // there is paused and stores no row. Sepolia creation stays open.
    const paused = await createSoulboundBadge(env, mainnetAuth, {
      name: "Mainnet launch", max_claims: 10,
    }, ORIGIN).catch((caught: any) => caught);
    expect(paused.code).toBe("mainnet_badge_creation_paused");
    expect(paused.status).toBe(503);
    expect(Number((db.prepare("SELECT COUNT(*) AS n FROM soulbound_badges").get() as any).n)).toBe(0);
    const sepoliaBadge = await createSoulboundBadge(env, auth, { name: "Sepolia launch" }, ORIGIN);
    expect(sepoliaBadge.network_id).toBe("starknet-sepolia");

    // An existing mainnet badge row stays readable: public claim data,
    // list, record, and verify keep working during the pause.
    const ts = Math.floor(Date.now() / 1000);
    const linkId = `badge_${"a".repeat(32)}`;
    const badgeId = computeBadgeId({
      issuer: ISSUER, metadataHash: "0x1234", maxClaims: 10,
      expiresAt: ts + 604_800, salt: "0xabcd",
    });
    db.prepare(
      `INSERT INTO soulbound_badges
         (id, creator_account_id, issuer_address, name, metadata_hash, badge_id,
          salt, max_claims, expires_at, status, created_at, network)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, 'starknet-mainnet')`,
    ).run(linkId, auth.accountId, ISSUER, "Mainnet launch", "0x1234", badgeId,
      "0xabcd", 10, ts + 604_800, ts);
    const pub = await getPublicBadge(env, linkId, ORIGIN);
    expect(pub.network).toBe("Starknet mainnet");
    expect(pub.network_id).toBe("starknet-mainnet");
    expect(pub.chain_id).toBe("SN_MAIN");
    expect(pub.contract_address)
      .toBe("0x05e6adec9e4b41f05dca1adddd9ee5c0f0121488fdd9f9e622b0ecf80ccc767c");
    expect(pub.rpc_url).toBe("https://starknet-rpc.publicnode.com");
    const listed = await listSoulboundBadges(env, mainnetAuth, ORIGIN);
    expect(listed.soulbound_badges.map((b: any) => b.badge_link_id)).toContain(linkId);
    const page = claimPage(pub);
    expect(page).toContain("Starknet mainnet");
    expect(page).toContain("0x534e5f4d41494e"); // SN_MAIN felt switch
    expect(page).not.toContain("starknet-sepolia-rpc");

    const rpc = async (method: string) => {
      if (method === "starknet_getTransactionReceipt") {
        return { execution_status: "SUCCEEDED", events: [{
          from_address: pub.contract_address,
          keys: [BADGE_CLAIMED_SELECTOR, badgeId, CLAIMER],
          data: ["0x9", "0x0", ISSUER],
        }] };
      }
      return ["0x1"];
    };
    const recorded = await recordSoulboundClaim(
      env, linkId, { address: CLAIMER, tx_hash: TX_HASH }, { rpc },
    );
    expect(recorded.network_id).toBe("starknet-mainnet");
    expect(recorded.chain_id).toBe("SN_MAIN");
    const verified = await verifySoulboundBadge(
      env, linkId, { address: CLAIMER }, { rpc },
    );
    expect(verified.has_badge).toBe(true);
    expect(verified.network).toBe("Starknet mainnet");
  });

  it("mainnet badge creation opens when version 2 is configured for mainnet", async () => {
    const { env, auth } = makeEnv({ badgeV2: true });
    const mainnetEnv = {
      ...env, MAINNET_SOULBOUND_BADGE_V2_CONTRACT_ADDRESS: CONTRACT_V2,
    } as unknown as Env;
    const mainnetAuth: AuthContext = { ...auth, network: "starknet-mainnet" };
    const prepared = await createSoulboundBadge(mainnetEnv, mainnetAuth, {
      name: "Mainnet launch", max_claims: 10, expires_in_seconds: 604_800,
    }, ORIGIN);
    expect(prepared.status).toBe("signature_required");
    expect(prepared.contract_version).toBe(2);
    expect(prepared.network_id).toBe("starknet-mainnet");
    expect(prepared.chain_id).toBe("SN_MAIN");
    expect(prepared.contract_address).toBe(CONTRACT_V2);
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

describe("soulbound badge version 2", () => {
  // Fake signature felts. The mocked RPC decides if they are valid.
  const SIGNATURE = ["0x1234", "0x5678"];
  const padFelt = (hex: string) => `0x${hex.slice(2).padStart(64, "0")}`;
  const badgeCount = (db: any) =>
    Number((db.prepare("SELECT COUNT(*) AS n FROM soulbound_badges").get() as any).n);

  async function prepareV2(env: Env, auth: AuthContext) {
    return createSoulboundBadge(env, auth, {
      name: "Attended the launch", max_claims: 50, expires_in_seconds: 604_800,
    }, ORIGIN);
  }

  it("rejects signature fields when version 2 is not configured", async () => {
    const { env, auth, db } = makeEnv();
    const error = await createSoulboundBadge(env, auth, {
      name: "Attended",
      salt: "0xabcd",
      expires_at: Math.floor(Date.now() / 1000) + 604_800,
      issuer_signature: SIGNATURE,
    }, ORIGIN).catch((caught: any) => caught);
    expect(error.code).toBe("soulbound_v2_not_configured");
    expect(error.status).toBe(503);
    expect(badgeCount(db)).toBe(0);
  });

  it("first call returns signature_required and stores no badge", async () => {
    const { env, auth, db } = makeEnv({ badgeV2: true });
    const prepared = await prepareV2(env, auth);
    expect(prepared.status).toBe("signature_required");
    expect(prepared.contract_version).toBe(2);
    expect(prepared.contract_address).toBe(CONTRACT_V2);
    expect(prepared.claim_url).toBeUndefined();
    expect(prepared.salt).toMatch(/^0x[0-9a-f]{64}$/);
    expect(prepared.expires_at).toBeGreaterThan(Math.floor(Date.now() / 1000));
    expect(prepared.typed_data.primaryType).toBe("OwnerzBadgeTerms");
    expect(prepared.typed_data.domain).toMatchObject({
      name: "Ownerz Badge", version: "2", chainId: "SN_SEPOLIA", revision: "1",
    });
    expect(prepared.typed_data.message).toMatchObject({
      tag: "OWNERZ_BADGE_V2", contract: CONTRACT_V2, issuer: ISSUER_V2,
      max_claims: 50, expiry: prepared.expires_at, salt: prepared.salt,
    });
    expect(badgeCount(db)).toBe(0);
  });

  it("second call with a valid signature creates a version 2 badge", async () => {
    const { env, auth, db } = makeEnv({ badgeV2: true });
    const prepared = await prepareV2(env, auth);
    const calls: any[] = [];
    const rpc = async (method: string, params: any) => {
      calls.push({ method, params });
      return [SRC6_VALID_FELT];
    };
    const badge = await createSoulboundBadge(env, auth, {
      name: "Attended the launch", max_claims: 50, expires_in_seconds: 604_800,
      salt: prepared.salt, expires_at: prepared.expires_at,
      issuer_signature: SIGNATURE,
    }, ORIGIN, { rpc });
    expect(badge.contract_version).toBe(2);
    expect(badge.contract_address).toBe(CONTRACT_V2);
    expect(badge.badge_id).toBe(prepared.badge_id);
    expect(badge.claim_url).toContain("/claim/badge_");
    // The Worker checks the signature on the issuer account with the
    // same terms hash that the contract checks at claim time.
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("starknet_call");
    expect(calls[0].params.request.contract_address).toBe(ISSUER_V2);
    expect(calls[0].params.request.calldata).toEqual([
      prepared.terms_hash, "0x2", ...SIGNATURE.map(padFelt),
    ]);
    const row = db.prepare("SELECT * FROM soulbound_badges").get() as any;
    expect(Number(row.contract_version)).toBe(2);
    expect(row.contract_address).toBe(CONTRACT_V2);
    expect(JSON.parse(row.issuer_signature)).toEqual(SIGNATURE.map(padFelt));
  });

  it("rejects a signature the issuer account does not accept", async () => {
    const { env, auth, db } = makeEnv({ badgeV2: true });
    const prepared = await prepareV2(env, auth);
    const rpc = async () => ["0x0"];
    const error = await createSoulboundBadge(env, auth, {
      name: "Attended the launch", max_claims: 50, expires_in_seconds: 604_800,
      salt: prepared.salt, expires_at: prepared.expires_at,
      issuer_signature: SIGNATURE,
    }, ORIGIN, { rpc }).catch((caught: any) => caught);
    expect(error.code).toBe("invalid_issuer_signature");
    expect(error.status).toBe(422);
    expect(badgeCount(db)).toBe(0);
  });

  it("claim calldata carries the issuer signature", async () => {
    const { env, auth } = makeEnv({ badgeV2: true });
    const prepared = await prepareV2(env, auth);
    const rpc = async () => [SRC6_VALID_FELT];
    const badge = await createSoulboundBadge(env, auth, {
      name: "Attended the launch", max_claims: 50, expires_in_seconds: 604_800,
      salt: prepared.salt, expires_at: prepared.expires_at,
      issuer_signature: SIGNATURE,
    }, ORIGIN, { rpc });
    const pub = await getPublicBadge(env, String(badge.badge_link_id), ORIGIN);
    expect(pub.contract_version).toBe(2);
    expect(pub.claim_call.contract_address).toBe(CONTRACT_V2);
    expect(pub.claim_call.entrypoint).toBe("claim");
    expect(pub.claim_call.calldata).toHaveLength(8);
    expect(pub.claim_call.calldata[0]).toBe(ISSUER_V2);
    expect(pub.claim_call.calldata[2]).toBe("0x32"); // 50 max claims
    expect(pub.claim_call.calldata[4]).toBe(prepared.salt);
    expect(pub.claim_call.calldata[5]).toBe("0x2"); // signature length
    expect(pub.claim_call.calldata.slice(6)).toEqual(SIGNATURE.map(padFelt));
  });
});
