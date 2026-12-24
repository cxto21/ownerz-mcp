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
  BADGE_CLAIMED_SELECTOR, createSoulboundBadge, getPublicBadge, recordSoulboundClaim,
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
    // Mainnet is open: its own deployed-contract slots are configured.
    STARKNET_MAINNET_RPC_URL: "https://rpc.example.invalid",
    MAINNET_CHECKOUT_CONTRACT_ADDRESS: CHECKOUT,
    MAINNET_BENEFICIARY_ADDRESS: BENEFICIARY,
    MAINNET_USDC_ADDRESS: USDC,
    MAINNET_STRK_ADDRESS: `0x${"1".repeat(64)}`,
    MAINNET_STRK20_HELPER_ADDRESS: HELPER,
    MAINNET_STRK20_POOL_ADDRESS: HELPER,
    MAINNET_SOULBOUND_BADGE_CONTRACT_ADDRESS: "0x0016ce002fe67fdc83f20409eb3524150f7264af8577c34d1db63c6ed7fa59b7",
    MAINNET_TOKEN_GATE_ANONYMIZER_STRK_ADDRESS: `0x${"2".repeat(64)}`,
    MAINNET_TOKEN_GATE_ANONYMIZER_USDC_ADDRESS: `0x${"3".repeat(64)}`,
    PRIVACY_BRIDGE_MAINNET_APPROVED: "true",
    MAINNET_PRIVACY_BRIDGE_INBOUND_ANONYMIZER_ADDRESS: `0x${"4".repeat(64)}`,
    MAINNET_PRIVACY_BRIDGE_OUTBOUND_ANONYMIZER_ADDRESS: `0x${"5".repeat(64)}`,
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
  const mainnetBalance = () => {
    const row = db.prepare(
      "SELECT available_credits FROM account_balances WHERE account_id='acct_1' AND network='starknet-mainnet'",
    ).get();
    return row ? Number(row.available_credits) : 0;
  };
  // Simulate a credited mainnet top-up: mainnet is born zero and only
  // mainnet credits fund mainnet objects/tools.
  const fundMainnet = (credits: number) => db.prepare(
    `INSERT INTO account_balances (account_id, network, available_credits, reserved_credits, spent_credits)
     VALUES ('acct_1','starknet-mainnet',?,0,0)
     ON CONFLICT(account_id, network) DO UPDATE SET available_credits = excluded.available_credits`,
  ).run(credits);
  return { db, env, auth, mainnetAuth, ts, balance, mainnetBalance, fundMainnet, providerCalls };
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
    expect(web.length).toBe(137); // 73 before everyday batches A-E + 64 everyday tools // Season 1 is a launch subroute, not a tool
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
      // Storage tools run on both networks, each paid from its own
      // balance, with explicit size/retention caps in the note.
      expect(TOOL_COST_CLASSIFICATION[id].networks, id)
        .toEqual(expect.arrayContaining(["starknet-sepolia", "starknet-mainnet"]));
      expect(TOOL_COST_CLASSIFICATION[id].cost_note, id).toMatch(/Caps:/);
      expect(TOOL_COST_CLASSIFICATION[id].cost_note, id).not.toMatch(/Testnet caps|not open yet/i);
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
    expect(page).toContain("Starknet mainnet is open on Ownerz");
    expect(page).toContain("caps USD 10 per intent, USD 20 per account per day, USD 200 global per day");
    expect(page).not.toContain("125 trial");
    expect(page).not.toContain("not open yet");
    const resize = seoTools().find((t) => t.id === "image_resize")!;
    const resizePage = seoLandingPage(ORIGIN, resize.slug)!;
    expect(resizePage).toContain("local in your browser and free");
    expect(resizePage).toContain("hosted agent path is the mainnet-only one");
    const translate = seoTools().find((t) => t.id === "proton_translate")!;
    const translatePage = seoLandingPage(ORIGIN, translate.slug)!;
    expect(translatePage).toContain("Ownerz-key mode runs on mainnet with mainnet credits when configured");
    expect(translatePage).toContain("that mode runs on Sepolia or mainnet");
  });

  it("quote rejects every metered tool on Sepolia, prices it on mainnet", () => {
    for (const id of METERED) {
      expect(() => quote(id, { text: "x" }), id)
        .toThrowError(expect.objectContaining({ code: "tool_unavailable_on_network" }));
      expect(() => quote(id, { text: "x" }, "starknet-sepolia"), id)
        .toThrowError(/runs on Starknet mainnet because it has a real provider cost\. Switch the network selector to mainnet and top up mainnet credits \(trial credits cannot pay for it\)\. No credits were charged\./);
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
    expect(() => assertToolAvailableOnNetwork("private_agent", "starknet-mainnet", "ownerz_key")).not.toThrow();
    for (const id of METERED) {
      expect(() => assertToolAvailableOnNetwork(id, "starknet-mainnet"), id).not.toThrow();
      expect(() => assertToolAvailableOnNetwork(id, "starknet-sepolia"), id)
        .toThrowError(expect.objectContaining({ code: "tool_unavailable_on_network" }));
    }
    expect(() => assertToolAvailableOnNetwork("nope_tool", "starknet-sepolia")).toThrow();
    expect(() => assertToolAvailableOnNetwork("nope_tool", "starknet-mainnet")).toThrow();
  });
});

describe("slice 0.7 objects by network (migration 0036)", () => {
  it("migration rehearsal: populated pre-0036 rows backfill to Sepolia", () => {
    const db = new DatabaseSync(":memory:");
    const files = migrationFiles();
    applyMigrations(db, files.filter((f) => f < "0036" || (f >= "0037" && f < "0038") || (f >= "0039" && f < "0044")));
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
    // Mainnet link creation is open and binds mainnet.
    const mainnetLink = await createPaymentLink(env, mainnetAuth, { amount_usd: 5 }, ORIGIN) as any;
    expect(mainnetLink.network_id).toBe("starknet-mainnet");
    expect(db.prepare("SELECT network FROM payment_links WHERE id=?").get(mainnetLink.payment_link_id).network)
      .toBe("starknet-mainnet");
    // A mainnet link is paid with a mainnet intent on SN_MAIN.
    const mainnetIntent = await createPaymentLinkIntent(env, mainnetLink.payment_link_id,
      { payer_address: WALLET, mode: "public" }) as any;
    expect(mainnetIntent.network_id).toBe("starknet-mainnet");
    expect(mainnetIntent.chain_id).toBe("SN_MAIN");
    expect(db.prepare("SELECT network, chain_id FROM payment_intents WHERE id=?").get(mainnetIntent.intent_id))
      .toEqual({ network: "starknet-mainnet", chain_id: "SN_MAIN" });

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
    // And a Sepolia intent can never verify against a mainnet link.
    db.prepare("UPDATE payment_intents SET network='starknet-sepolia' WHERE id=?").run(mainnetIntent.intent_id);
    await expect(verifyPaymentLink(env, mainnetLink.payment_link_id,
      { intent_id: mainnetIntent.intent_id, tx_hash: `0x${"1".repeat(64)}` }))
      .rejects.toMatchObject({ code: "cross_network_object" });
  });

  it("paid unlock binds network; cross-network unlock/link cannot create an intent", async () => {
    const { db, env, auth, mainnetAuth, ts } = setup();
    const insertUnlock = (id: string, linkId: string, network: string) => db.prepare(`INSERT INTO paid_file_unlocks
      (id, seller_account_id, payment_link_id, title, plaintext_size, ciphertext_size,
       chunk_count, metadata_ciphertext, metadata_iv, wrapped_key_ciphertext,
       wrapped_key_iv, credits_paid, created_at, expires_at, network)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?, ?)`)
      .run(id, "acct_1", linkId, "file", 10, 26, 1,
        "AAAA", "AAAA", "AAAA", "AAAA", 3, ts, ts + 86400, network);
    // Mainnet unlock + mainnet link: open, intent binds mainnet.
    const mainnetLink = await createPaymentLink(env, mainnetAuth, { amount_usd: 5 }, ORIGIN) as any;
    const mainnetUnlockId = `unlock_${"e".repeat(32)}`;
    insertUnlock(mainnetUnlockId, mainnetLink.payment_link_id, "starknet-mainnet");
    const mainnetIntent = await createPaidFileUnlockIntent(env, mainnetUnlockId,
      { payer_address: WALLET, mode: "public" }) as any;
    expect(mainnetIntent.network_id ?? mainnetIntent.network).toBeTruthy();
    expect(db.prepare("SELECT network, chain_id FROM payment_intents WHERE id=?").get(mainnetIntent.intent_id))
      .toEqual({ network: "starknet-mainnet", chain_id: "SN_MAIN" });
    // Mainnet unlock pointing at a Sepolia link can never combine.
    const link = await createPaymentLink(env, auth, { amount_usd: 5 }, ORIGIN) as any;
    const unlockId = `unlock_${"d".repeat(32)}`;
    insertUnlock(unlockId, link.payment_link_id, "starknet-mainnet");
    await expect(createPaidFileUnlockIntent(env, unlockId,
      { payer_address: WALLET, mode: "public" }))
      .rejects.toMatchObject({ code: "cross_network_object" });
  });

  it("badge binds network; mainnet badge is viewable and its claim records on mainnet", async () => {
    const { db, env, auth, mainnetAuth } = setup();
    const issuer = `0x${"cc".repeat(32)}`;
    const mainnetBadge = await createSoulboundBadge(
      env, { ...mainnetAuth, walletAddress: issuer }, { name: "Mainnet launch" }, ORIGIN) as any;
    expect(mainnetBadge.network_id).toBe("starknet-mainnet");
    expect(mainnetBadge.chain_id).toBe("SN_MAIN");
    expect(mainnetBadge.mainnet_enabled).toBe(true);
    expect(db.prepare("SELECT network FROM soulbound_badges WHERE id=?").get(mainnetBadge.badge_link_id).network)
      .toBe("starknet-mainnet");
    const publicMainnet = await getPublicBadge(env, mainnetBadge.badge_link_id, ORIGIN) as any;
    expect(publicMainnet.network_id).toBe("starknet-mainnet");
    expect(publicMainnet.chain_id).toBe("SN_MAIN");
    expect(publicMainnet.claim_call.contract_address).toBe(publicMainnet.contract_address);
    const rpc = async (method: string) => {
      if (method === "starknet_getTransactionReceipt") {
        return {
          execution_status: "SUCCEEDED",
          events: [{
            from_address: publicMainnet.contract_address,
            keys: [BADGE_CLAIMED_SELECTOR, mainnetBadge.badge_id, WALLET],
            data: ["0x7", "0x0", issuer],
          }],
        };
      }
      throw new Error(`unexpected rpc ${method}`);
    };
    const recorded = await recordSoulboundClaim(env, mainnetBadge.badge_link_id,
      { address: WALLET, tx_hash: `0x${"2".repeat(64)}` }, { rpc }) as any;
    expect(recorded.network_id).toBe("starknet-mainnet");
    expect(recorded.chain_id).toBe("SN_MAIN");
    expect(db.prepare("SELECT network FROM soulbound_claims WHERE badge_link_id=?").get(mainnetBadge.badge_link_id).network)
      .toBe("starknet-mainnet");

    const issuerAuth = { ...auth, walletAddress: issuer };
    const badge = await createSoulboundBadge(env, issuerAuth, { name: "Launch" }, ORIGIN) as any;
    expect(badge.network_id).toBe("starknet-sepolia");
    expect(badge.chain_id).toBe("SN_SEPOLIA");
  });

  it("channel binds network; payments and gate challenges cannot cross", async () => {
    const { db, env, auth, mainnetAuth, balance, mainnetBalance, fundMainnet } = setup();
    const accessToken = "channel-access-token-1";
    const verifier = await sha512Hex(accessToken);
    // Mainnet born zero: Sepolia credits cannot fund a mainnet channel.
    await expect(createPrivateChannel(env, mainnetAuth, {
      access_verifier: verifier, expires_in_seconds: 86400, max_members: 3,
    }, ORIGIN)).rejects.toMatchObject({ code: "insufficient_balance" });
    expect(mainnetBalance()).toBe(0);
    expect(balance()).toBe(500);
    // Funded with mainnet credits, a mainnet channel opens, joins, and
    // debits only the mainnet row.
    fundMainnet(500);
    const mainnetAccessToken = "channel-access-token-mainnet";
    const mainnetCreated = await createPrivateChannel(env, mainnetAuth, {
      access_verifier: await sha512Hex(mainnetAccessToken),
      expires_in_seconds: 86400, max_members: 3,
      allow_payments: true, token_gate_mode: "read_write",
      token_gate_token: "STRK", token_gate_threshold: 1,
      token_gate_recheck_seconds: 86400,
    }, ORIGIN) as any;
    expect(mainnetCreated.network).toBe("starknet-mainnet");
    expect(db.prepare("SELECT network FROM private_channels WHERE id=?").get(mainnetCreated.channel_id).network)
      .toBe("starknet-mainnet");
    expect(mainnetBalance()).toBe(500 - mainnetCreated.credits_charged);
    expect(balance()).toBe(500);
    const mainnetMember = await joinPrivateChannel(env, mainnetCreated.channel_id,
      { access_token: mainnetAccessToken }, ORIGIN) as any;
    const mainnetMemberInput = {
      access_token: mainnetAccessToken, member_id: mainnetMember.member_id,
      member_token: mainnetMember.member_token,
    };
    const mainnetChallenge = await channelGateChallenge(env, mainnetCreated.channel_id,
      { ...mainnetMemberInput, wallet_address: WALLET }) as any;
    expect(db.prepare("SELECT network FROM private_channel_gate_challenges WHERE id=?")
      .get(mainnetChallenge.challenge_id).network).toBe("starknet-mainnet");
    // A Sepolia credential cannot pay into the mainnet channel.
    await expect(createChannelPaymentLink(env, auth, mainnetCreated.channel_id,
      { ...mainnetMemberInput, amount_usd: 5 }, ORIGIN))
      .rejects.toMatchObject({ code: "cross_network_object" });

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
    // Same-network member with gate clearance can pay; the payment row
    // binds the channel network.
    db.prepare("UPDATE private_channel_members SET gate_cleared_until = ? WHERE id = ?")
      .run(Math.floor(Date.now() / 1000) + 3600, member.member_id);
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
  });

  it("privacy bridge intent binds network and cannot cross", async () => {
    const { db, env, auth, mainnetAuth } = setup();
    const input = {
      direction: "evm_to_pool", evm_chain: "base_sepolia",
      amount_usd: "5", idempotency_key: "pb-1",
    };
    // A mainnet credential cannot create a testnet-chain intent.
    await expect(createPrivacyBridgeIntent(env, mainnetAuth, input))
      .rejects.toMatchObject({ code: "cross_network_object" });
    // Mainnet bridge is open with a mainnet EVM chain and binds mainnet.
    const mainnetCreated = await createPrivacyBridgeIntent(env, mainnetAuth, {
      direction: "evm_to_pool", evm_chain: "base",
      amount_usd: "5", idempotency_key: "pb-mainnet-1",
    }) as any;
    expect(mainnetCreated.intent.network).toBe("starknet-mainnet");
    expect(mainnetCreated.intent.evm_chain).toBe("base");
    expect(db.prepare("SELECT network FROM privacy_bridge_intents WHERE id=?")
      .get(mainnetCreated.intent.intent_id).network).toBe("starknet-mainnet");
    // A Sepolia credential cannot record a burn on the mainnet intent.
    await expect(recordPrivacyBridgeBurn(env, auth, mainnetCreated.intent.intent_id,
      { burn_tx_hash: `0x${"ab".repeat(32)}` }))
      .rejects.toMatchObject({ code: "cross_network_object" });

    const created = await createPrivacyBridgeIntent(env, auth, input) as any;
    expect(created.intent.network).toBe("starknet-sepolia");
    db.prepare("UPDATE privacy_bridge_intents SET network='starknet-mainnet' WHERE id=?")
      .run(created.intent.intent_id);
    await expect(recordPrivacyBridgeBurn(env, auth, created.intent.intent_id,
      { burn_tx_hash: `0x${"ab".repeat(32)}` }))
      .rejects.toMatchObject({ code: "cross_network_object" });
  });
});
