import { describe, expect, it, vi } from "vitest";
import { quote, runTool } from "../src/core";
import { TOOLS, erc8257Manifest } from "../src/catalog";
import { webCatalog } from "../src/app-catalog";
import { toolEntry } from "../src/tool-discovery-core";
import { buildErc8257Manifest } from "../src/distribution";
import { seoLandingPage, seoTools } from "../src/seo-landings";
import { appPage } from "../src/app-page";
import {
  assertToolAvailableOnNetwork, isMainnetOnlyTool, TOOL_COST_CLASSIFICATION,
} from "../src/tool-cost";
import { privateAgentChat } from "../src/private-agent-runtime";
import { protonTranslate } from "../src/proton-translate";
import { buyZorSession, extendZorSession } from "../src/zor-sessions";
import {
  createPaymentLink, createPaymentLinkIntent, verifyPaymentLink,
} from "../src/payment-links";
import { createPaidFileUnlockIntent } from "../src/paid-file-unlock";
import {
  createSoulboundBadge, getPublicBadge, recordSoulboundClaim,
} from "../src/soulbound";
import {
  channelGateChallenge, createChannelPaymentLink, createPrivateChannel,
  joinPrivateChannel, verifyChannelGate,
} from "../src/private-channels";
import {
  createPrivacyBridgeIntent, recordPrivacyBridgeBurn,
} from "../src/privacy-bridge";
import { sha512Hex } from "../src/crypto";
import type { AuthContext, Env } from "../src/types";

const sqliteSpecifier = "node:sqlite";
const fsSpecifier = "node:fs";
const pathSpecifier = "node:path";
const { DatabaseSync } = (await import(sqliteSpecifier)) as any;
const { readFileSync, readdirSync } = (await import(fsSpecifier)) as any;
const { join } = (await import(pathSpecifier)) as any;
declare const process: { cwd(): string };
declare const Buffer: { alloc(n: number, v: number): { toString(enc: string): string } };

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

const WALLET = `0x${"a".repeat(64)}`;
const ORIGIN = "https://ownerz.naiamstudio.com";
const CHECKOUT = "0x07a61d5eedf531733ec4dee406c2b33b2f27b131d39efc60baee02878b3dff2d";
const BENEFICIARY = "0x074b985112a5a3a67b1f0719c92650695fd29858117a40b5dbda831fddbe3cb0";
const USDC = "0x053c91253bc9682c04929ca02ed00b3e243a7a5a";
const HELPER = "0x0781764c5cde6bf04c0f680fa37aeffb041ed82a3a3ab03169072026cacf3607";

function migrationFiles(): string[] {
  return readdirSync(join(process.cwd(), "migrations"))
    .filter((f: string) => f.endsWith(".sql")).sort();
}
function applyMigrations(db: any, files: string[]) {
  for (const f of files) {
    db.exec(readFileSync(join(process.cwd(), "migrations", f), "utf8"));
  }
}

function setup(extraEnv: Record<string, unknown> = {}) {
  const db = new DatabaseSync(":memory:");
  applyMigrations(db, migrationFiles());
  const ts = Math.floor(Date.now() / 1000);
  db.prepare(
    "INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?,?,?,?,?,?)",
  ).run("acct_1", WALLET, 500, 0, 0, ts);
  db.prepare(
    "INSERT INTO account_balances (account_id, network, available_credits, reserved_credits, spent_credits) VALUES ('acct_1','starknet-sepolia',500,0,0)",
  ).run();
  db.prepare(
    `INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at, kind, network)
     VALUES ('key_1','acct_1','hash-key_1','ownerz_',?,10000,0,?,?, 'user','starknet-sepolia')`,
  ).run(JSON.stringify(["catalog:read", "tools:run", "balance:read", "topup:create"]), ts + 86400, ts);
  const providerCalls = { ai: 0, images: 0, browser: 0 };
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
    AI: { run: async () => { providerCalls.ai += 1; throw new Error("provider must not be called"); } },
    IMAGES: { input: () => { providerCalls.images += 1; throw new Error("provider must not be called"); } },
    BROWSER: { fetch: async () => { providerCalls.browser += 1; throw new Error("provider must not be called"); } },
    OCR_ENABLED: "true", REMOVE_BACKGROUND_ENABLED: "true",
    SCREENSHOT_ENABLED: "true", TRANSCRIBE_ENABLED: "true",
    SOULBOUND_BADGE_CONTRACT_ADDRESS: "0x0016ce002fe67fdc83f20409eb3524150f7264af8577c34d1db63c6ed7fa59b7",
    PRIVACY_BRIDGE_ENABLED: "true",
    TOKEN_GATE_ANONYMIZER_STRK_ADDRESS: `0x${"c".repeat(64)}`,
    ...extraEnv,
  } as unknown as Env;
  const auth: AuthContext = {
    accountId: "acct_1", apiKeyId: "key_1", walletAddress: WALLET,
    scopes: ["catalog:read", "tools:run", "balance:read", "topup:create"],
    spendingCapCredits: 10000, authMethod: "api_key", apiKeyKind: "user",
    network: "starknet-sepolia",
  };
  const mainnetAuth: AuthContext = { ...auth, network: "starknet-mainnet" };
  const balance = () => Number(db.prepare(
    "SELECT available_credits FROM account_balances WHERE account_id='acct_1' AND network='starknet-sepolia'",
  ).get().available_credits);
  return { db, env, auth, mainnetAuth, ts, balance, providerCalls };
}

const METERED = [
  "ocr_image", "remove_background", "website_screenshot",
  "transcribe_video", "zor_proxy", "image_resize",
];

describe("slice 0.6 marginal-cost classification", () => {
  it("classifies every catalog and web tool, consistently across surfaces", () => {
    for (const tool of TOOLS) {
      expect(tool.marginal_cost, tool.id).toBeTruthy();
      expect(tool.networks?.length, tool.id).toBeGreaterThan(0);
      const entry = toolEntry(tool, ORIGIN);
      expect(entry.marginal_cost).toBe(tool.marginal_cost);
      expect(entry.networks).toEqual(tool.networks);
      const manifest = erc8257Manifest(tool, ORIGIN) as any;
      expect(manifest["io.ownerz.networkCost"].marginal_cost).toBe(tool.marginal_cost);
      expect(manifest["io.ownerz.networkCost"].networks).toEqual(tool.networks);
      const built = buildErc8257Manifest(tool, { origin: ORIGIN }).manifest as any;
      expect(built["io.ownerz.pricing"].marginalCost).toBe(tool.marginal_cost);
      expect(built["io.ownerz.pricing"].networks).toEqual(tool.networks);
    }
    const web = webCatalog();
    expect(web.length).toBe(43);
    for (const tool of web) {
      expect(tool.marginal_cost, tool.id).toBeTruthy();
      expect(tool.networks?.length, tool.id).toBeGreaterThan(0);
      expect(TOOL_COST_CLASSIFICATION[tool.id]).toBeTruthy();
    }
    for (const id of METERED) {
      expect(isMainnetOnlyTool(id), id).toBe(true);
      expect(TOOL_COST_CLASSIFICATION[id].marginal_cost).toBe("metered_provider");
    }
    for (const id of ["cert_search", "wikipedia_search", "agent_discovery", "tool_discovery"]) {
      expect(TOOL_COST_CLASSIFICATION[id].marginal_cost, id).toBe("external_free_capped");
      expect(TOOL_COST_CLASSIFICATION[id].networks).toContain("starknet-sepolia");
    }
    for (const id of ["hosted_memory", "private_channels", "paid_file_unlock"]) {
      expect(TOOL_COST_CLASSIFICATION[id].marginal_cost, id).toBe("storage");
      expect(TOOL_COST_CLASSIFICATION[id].networks).toContain("starknet-sepolia");
      expect(TOOL_COST_CLASSIFICATION[id].cost_note, id).toMatch(/Testnet caps/);
    }
    for (const id of ["private_agent", "proton_translate"]) {
      expect(TOOL_COST_CLASSIFICATION[id].mainnet_only_modes).toEqual(["ownerz_key"]);
      expect(TOOL_COST_CLASSIFICATION[id].networks).toContain("starknet-sepolia");
    }
    // No internal-account exception exists in the classification.
    expect(JSON.stringify(TOOL_COST_CLASSIFICATION)).not.toMatch(/internal|allowlist|exception/i);
  });

  it("catalog card badge and SEO landing state mainnet-only honestly", () => {
    const html = appPage(ORIGIN);
    expect(html).toContain("Mainnet only");
    const ocr = seoTools().find((t) => t.id === "ocr_image")!;
    const page = seoLandingPage(ORIGIN, ocr.slug)!;
    expect(page).toContain("Mainnet only");
    expect(page).toContain("does not run on Sepolia testnet");
    expect(page).not.toContain("125 trial");
    const resize = seoTools().find((t) => t.id === "image_resize")!;
    const resizePage = seoLandingPage(ORIGIN, resize.slug)!;
    expect(resizePage).toContain("local in your browser and free");
    expect(resizePage).toContain("hosted agent path is the mainnet-only one");
    const translate = seoTools().find((t) => t.id === "proton_translate")!;
    expect(seoLandingPage(ORIGIN, translate.slug)).toContain("Ownerz-key mode is mainnet only");
  });

  it("quote rejects every metered tool on Sepolia, prices it on mainnet", () => {
    for (const id of METERED) {
      expect(() => quote(id, { text: "x" }), id)
        .toThrowError(expect.objectContaining({ code: "tool_unavailable_on_network" }));
      expect(() => quote(id, { text: "x" }, "starknet-sepolia"), id)
        .toThrowError(/real provider cost\. No credits were charged/);
    }
    const mainnetQuote = quote("website_screenshot", { url: "https://example.com" }, "starknet-mainnet") as any;
    expect(mainnetQuote.credits).toBe(5);
    expect(mainnetQuote.marginal_cost).toBe("metered_provider");
    // Deterministic paid + free capped stay quotable on Sepolia.
    expect(quote("redact_pii", { text: "mail me at a@b.example" }).credits).toBeGreaterThan(0);
    expect(quote("cert_search", { domain: "example.com" }).credits).toBe(0);
    expect(quote("wikipedia_search", { query: "starknet" }).credits).toBe(0);
  });

  it("run rejects every metered tool on Sepolia: no debit, no job, no provider", async () => {
    const { db, env, auth, balance, providerCalls } = setup();
    for (const id of METERED) {
      await expect(runTool(env, auth, id, { text: "x" }, `k-${id}`), id)
        .rejects.toMatchObject({ code: "tool_unavailable_on_network" });
    }
    expect(balance()).toBe(500);
    expect(Number(db.prepare("SELECT COUNT(*) AS n FROM jobs").get().n)).toBe(0);
    expect(providerCalls).toEqual({ ai: 0, images: 0, browser: 0 });
    // ZOR packs/extensions are metered sales too.
    await expect(buyZorSession(env, auth, { minutes: 10 }))
      .rejects.toMatchObject({ code: "tool_unavailable_on_network" });
    await expect(extendZorSession(env, auth, { session_token: "zor_sess_x" }))
      .rejects.toMatchObject({ code: "tool_unavailable_on_network" });
    expect(balance()).toBe(500);
  });

  it("deterministic paid tool still runs and charges on Sepolia", async () => {
    const { env, auth, balance } = setup();
    const job = await runTool(env, auth, "redact_pii",
      { text: "mail me at a@b.example" }, "k-redact") as any;
    expect(job.status).toBe("delivered");
    expect(balance()).toBeLessThan(500);
  });

  it("BYO-key private agent and translate stay on Sepolia; Ownerz-key rejects", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: "hello" } }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
      translations: [{ text: "hola", detected_source_language: "en" }],
    }), { status: 200, headers: { "content-type": "application/json" } }));
    const byo = setup();
    const chat = await privateAgentChat(byo.env, byo.auth, {
      messages: [{ role: "user", content: "hi" }],
      lumo_api_key: "session-key-123456",
    } as any, fetchMock as any) as any;
    expect(chat.mode).toBe("session_key");
    expect(byo.balance()).toBe(500);
    const translated = await protonTranslate(byo.env, byo.auth, {
      text: "hello", target: "es", lumo_api_key: "session-key-123456",
    } as any, fetchMock as any) as any;
    expect(translated.mode).toBe("session_key");
    expect(byo.balance()).toBe(500);

    const hosted = setup({ LUMO_API_KEY: "ownerz-central-key-123456" });
    const callsBefore = fetchMock.mock.calls.length;
    await expect(privateAgentChat(hosted.env, hosted.auth, {
      messages: [{ role: "user", content: "hi" }],
    } as any, fetchMock as any))
      .rejects.toMatchObject({ code: "tool_unavailable_on_network" });
    await expect(protonTranslate(hosted.env, hosted.auth, {
      text: "hello", target: "es",
    } as any, fetchMock as any))
      .rejects.toMatchObject({ code: "tool_unavailable_on_network" });
    expect(fetchMock.mock.calls.length).toBe(callsBefore);
    expect(hosted.balance()).toBe(500);
  });

  it("assertToolAvailableOnNetwork is mode-aware and fail-closed", () => {
    expect(() => assertToolAvailableOnNetwork("private_agent", "starknet-sepolia", "session_key")).not.toThrow();
    expect(() => assertToolAvailableOnNetwork("private_agent", "starknet-sepolia", "ownerz_key")).toThrow();
    expect(() => assertToolAvailableOnNetwork("nope_tool", "starknet-sepolia")).toThrow();
  });
});

describe("slice 0.7 objects by network (migration 0036)", () => {
  it("migration rehearsal: populated pre-0036 rows backfill to Sepolia", () => {
    const db = new DatabaseSync(":memory:");
    const files = migrationFiles();
    applyMigrations(db, files.filter((f) => !f.startsWith("0036")));
    const ts = Math.floor(Date.now() / 1000);
    db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES ('a',?,0,0,0,?)")
      .run(WALLET, ts);
    db.prepare(`INSERT INTO payment_links (id, creator_account_id, credits, currency, allowed_modes, beneficiary_address, status, expires_at, created_at)
      VALUES ('plink_1','a',500,'USDC','both',?,'active',?,?)`).run(WALLET, ts + 3600, ts);
    applyMigrations(db, files.filter((f) => f.startsWith("0036")));
    expect(db.prepare("SELECT network FROM payment_links WHERE id='plink_1'").get().network)
      .toBe("starknet-sepolia");
    for (const table of [
      "payment_links", "paid_file_unlocks", "soulbound_badges", "soulbound_claims",
      "private_channels", "private_channel_payments",
      "private_channel_gate_challenges", "privacy_bridge_intents",
    ]) {
      const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c: any) => c.name);
      expect(cols, table).toContain("network");
    }
  });

  it("payment link binds credential network; cross-network pay/verify rejects", async () => {
    const { db, env, auth, mainnetAuth } = setup();
    await expect(createPaymentLink(env, mainnetAuth, { amount_usd: 5 }, ORIGIN))
      .rejects.toMatchObject({ code: "network_not_enabled" });
    const link = await createPaymentLink(env, auth, { amount_usd: 5 }, ORIGIN) as any;
    expect(link.network_id).toBe("starknet-sepolia");
    expect(db.prepare("SELECT network FROM payment_links WHERE id=?").get(link.payment_link_id).network)
      .toBe("starknet-sepolia");
    const intent = await createPaymentLinkIntent(env, link.payment_link_id,
      { payer_address: WALLET, mode: "public" }) as any;
    // Intent flipped to mainnet can never verify against a Sepolia link.
    db.prepare("UPDATE payment_intents SET network='starknet-mainnet' WHERE id=?").run(intent.intent_id);
    await expect(verifyPaymentLink(env, link.payment_link_id,
      { intent_id: intent.intent_id, tx_hash: `0x${"1".repeat(64)}` }))
      .rejects.toMatchObject({ code: "cross_network_object" });
    // A mainnet link cannot be paid while mainnet is disabled.
    db.prepare("UPDATE payment_links SET network='starknet-mainnet', active_intent_id=NULL WHERE id=?")
      .run(link.payment_link_id);
    await expect(createPaymentLinkIntent(env, link.payment_link_id,
      { payer_address: WALLET, mode: "public" }))
      .rejects.toMatchObject({ code: "network_not_enabled" });
  });

  it("paid unlock on another network cannot create a payment intent", async () => {
    const { db, env, auth, ts } = setup();
    const link = await createPaymentLink(env, auth, { amount_usd: 5 }, ORIGIN) as any;
    const unlockId = `unlock_${"d".repeat(32)}`;
    db.prepare(`INSERT INTO paid_file_unlocks
      (id, seller_account_id, payment_link_id, title, plaintext_size, ciphertext_size,
       chunk_count, metadata_ciphertext, metadata_iv, wrapped_key_ciphertext,
       wrapped_key_iv, credits_paid, created_at, expires_at, network)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'starknet-mainnet')`)
      .run(unlockId, "acct_1", link.payment_link_id, "file", 10, 26, 1,
        "AAAA", "AAAA", "AAAA", "AAAA", 3, ts, ts + 86400);
    await expect(createPaidFileUnlockIntent(env, unlockId,
      { payer_address: WALLET, mode: "public" }))
      .rejects.toMatchObject({ code: "network_not_enabled" });
  });

  it("badge binds network; mainnet badge cannot be viewed for claim or recorded", async () => {
    const { db, env, auth, mainnetAuth } = setup();
    await expect(createSoulboundBadge(env, mainnetAuth, { name: "x" }, ORIGIN))
      .rejects.toMatchObject({ code: "network_not_enabled" });
    const issuerAuth = { ...auth, walletAddress: `0x${"cc".repeat(32)}` };
    const badge = await createSoulboundBadge(env, issuerAuth, { name: "Launch" }, ORIGIN) as any;
    expect(badge.network_id).toBe("starknet-sepolia");
    db.prepare("UPDATE soulbound_badges SET network='starknet-mainnet' WHERE id=?")
      .run(badge.badge_link_id);
    await expect(getPublicBadge(env, badge.badge_link_id, ORIGIN))
      .rejects.toMatchObject({ code: "network_not_enabled" });
    await expect(recordSoulboundClaim(env, badge.badge_link_id,
      { address: WALLET, tx_hash: `0x${"2".repeat(64)}` }))
      .rejects.toMatchObject({ code: "network_not_enabled" });
  });

  it("channel binds network; payments and gate challenges cannot cross", async () => {
    const { db, env, auth, mainnetAuth } = setup();
    const accessToken = "channel-access-token-1";
    const verifier = await sha512Hex(accessToken);
    await expect(createPrivateChannel(env, mainnetAuth, {
      access_verifier: verifier, expires_in_seconds: 86400, max_members: 3,
    }, ORIGIN)).rejects.toMatchObject({ code: "network_not_enabled" });
    const created = await createPrivateChannel(env, auth, {
      access_verifier: verifier, expires_in_seconds: 86400, max_members: 3,
      allow_payments: true, token_gate_mode: "read_write",
      token_gate_token: "STRK", token_gate_threshold: 1,
      token_gate_recheck_seconds: 86400,
    }, ORIGIN) as any;
    expect(created.network).toBe("starknet-sepolia");
    const channelId = created.channel_id;
    const member = await joinPrivateChannel(env, channelId,
      { access_token: accessToken }, ORIGIN) as any;
    const memberInput = {
      access_token: accessToken, member_id: member.member_id,
      member_token: member.member_token,
    };
    // In-chat payment link from a mainnet credential into a Sepolia channel.
    await expect(createChannelPaymentLink(env, mainnetAuth, channelId,
      { ...memberInput, amount_usd: 5 }, ORIGIN))
      .rejects.toMatchObject({ code: "cross_network_object" });
    const paid = await createChannelPaymentLink(env, auth, channelId,
      { ...memberInput, amount_usd: 5 }, ORIGIN) as any;
    expect(db.prepare("SELECT network FROM private_channel_payments WHERE payment_link_id=?")
      .get(paid.payment_link_id).network).toBe("starknet-sepolia");
    // Gate challenge binds channel network; flipped challenge cannot clear.
    const challenge = await channelGateChallenge(env, channelId,
      { ...memberInput, wallet_address: WALLET }) as any;
    expect(db.prepare("SELECT network FROM private_channel_gate_challenges WHERE id=?")
      .get(challenge.challenge_id).network).toBe("starknet-sepolia");
    db.prepare("UPDATE private_channel_gate_challenges SET network='starknet-mainnet' WHERE id=?")
      .run(challenge.challenge_id);
    await expect(verifyChannelGate(env, channelId, {
      ...memberInput, challenge_id: challenge.challenge_id,
      tx_hash: `0x${"3".repeat(64)}`,
    })).rejects.toMatchObject({ code: "cross_network_object" });
    // A mainnet channel cannot be joined while mainnet is disabled.
    db.prepare("UPDATE private_channels SET network='starknet-mainnet' WHERE id=?").run(channelId);
    await expect(joinPrivateChannel(env, channelId, { access_token: accessToken }, ORIGIN))
      .rejects.toMatchObject({ code: "network_not_enabled" });
  });

  it("privacy bridge intent binds network and cannot cross", async () => {
    const { db, env, auth, mainnetAuth } = setup();
    const input = {
      direction: "evm_to_pool", evm_chain: "base_sepolia",
      amount_usd: "5", idempotency_key: "pb-1",
    };
    await expect(createPrivacyBridgeIntent(env, mainnetAuth, input))
      .rejects.toMatchObject({ code: "network_not_enabled" });
    const created = await createPrivacyBridgeIntent(env, auth, input) as any;
    expect(created.intent.network).toBe("starknet-sepolia");
    db.prepare("UPDATE privacy_bridge_intents SET network='starknet-mainnet' WHERE id=?")
      .run(created.intent.intent_id);
    await expect(recordPrivacyBridgeBurn(env, auth, created.intent.intent_id,
      { burn_tx_hash: `0x${"ab".repeat(32)}` }))
      .rejects.toMatchObject({ code: "cross_network_object" });
  });
});
