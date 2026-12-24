import { describe, expect, it } from "vitest";
import { EVERYDAY_TOOLS, EVERYDAY_TOOL_IDS } from "../src/everyday-definitions";
import { webCatalog } from "../src/app-catalog";
import { everydayToolPage } from "../src/everyday-page";
import {
  everydayObjectQuote, everydayPublicRespond, getEverydayObjectResults,
  normalizeEverydayConfig,
} from "../src/everyday-objects";
import { everydayHostedTools } from "../src/tools/everyday-hosted";
import { toolCostClassification } from "../src/tool-cost";
import { seoTools } from "../src/seo-landings";
import type { AuthContext, Env } from "../src/types";

const sqliteSpecifier = "node:sqlite";
const fsSpecifier = "node:fs";
const pathSpecifier = "node:path";
const { DatabaseSync } = (await import(sqliteSpecifier)) as any;
const { readFileSync } = (await import(fsSpecifier)) as any;
const { join } = (await import(pathSpecifier)) as any;
declare const process: { cwd(): string };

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
function fakeEnv() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(join(process.cwd(), "migrations", "0060_everyday_objects.sql"), "utf8"));
  const kv = new Map<string, string>();
  const env = {
    DB: { prepare: (sql: string) => new Stmt(db, sql) },
    KV: {
      get: async (key: string) => kv.get(key) ?? null,
      put: async (key: string, value: string) => { kv.set(key, value); },
    },
  } as unknown as Env;
  return { db, env };
}
const auth = (accountId = "acct_1"): AuthContext => ({
  accountId, apiKeyId: "key_1", walletAddress: "0xabc", scopes: ["tools:run"],
  spendingCapCredits: 1000, network: "starknet-sepolia", authMethod: "session",
});
const runner = (id: string) => everydayHostedTools.find((t) => t.manifest.id === id)!;

describe("everyday definitions and catalog", () => {
  it("has unique ids, classifications, catalog cards and SEO landings", () => {
    expect(new Set(EVERYDAY_TOOL_IDS).size).toBe(EVERYDAY_TOOL_IDS.length);
    expect(EVERYDAY_TOOLS.length).toBeGreaterThanOrEqual(60);
    for (const tool of EVERYDAY_TOOLS) {
      expect(toolCostClassification(tool.id).marginal_cost).toBeTruthy();
    }
    const catalogIds = new Set(webCatalog().map((t) => t.id));
    for (const id of EVERYDAY_TOOL_IDS) expect(catalogIds.has(id)).toBe(true);
    const slugs = seoTools().map((l: any) => l.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it("gated tools are honest and local page checks real type", () => {
    for (const id of ["png_to_svg", "image_upscale", "image_restore", "image_remove_object", "vocal_separator", "ocr_searchable_pdf"]) {
      const tool = EVERYDAY_TOOLS.find((t) => t.id === id)!;
      expect(tool.kind).toBe("gated");
      expect(everydayToolPage(id)).toContain("gated honestly");
    }
    const page = everydayToolPage("pdf_merge") + readFileSync(join(process.cwd(), "src", "everyday-client.js"), "utf8");
    expect(page).toContain("LOCAL · FREE · NO SIGNUP");
    expect(page).toContain("real type");
    expect(page).toContain("is really");
  });
});

describe("everyday hosted tools", () => {
  it("deterministic converters and text tools", async () => {
    const { env } = fakeEnv();
    expect(await runner("unit_converter").run!({ amount: 1, from: "km", to: "m" }, env))
      .toMatchObject({ converted: 1000 });
    expect(await runner("unit_converter").run!({ amount: 100, from: "c", to: "f" }, env))
      .toMatchObject({ converted: 212 });
    expect(await runner("word_counter").run!({ text: "One two three." }, env))
      .toMatchObject({ words: 3, sentences: 1 });
    expect(await runner("text_cleaner").run!({ text: "Hola Mundo!", mode: "slug" }, env))
      .toMatchObject({ text: "hola-mundo" });
    const tz: any = await runner("timezone_converter").run!(
      { datetime: "2026-12-24T12:00:00Z", from: "UTC", to: "America/Buenos_Aires" }, env);
    expect(tz.to_formatted).toContain("09:00");
    await expect(runner("unit_converter").run!({ amount: 1, from: "km", to: "kg" }, env))
      .rejects.toThrow(/same category/);
  });

  it("email header analyzer flags auth failures", async () => {
    const { env } = fakeEnv();
    const result: any = await runner("email_header_analyzer").run!({
      headers: "From: a@example.com\nReply-To: b@example.net\nAuthentication-Results: mx; spf=fail dkim=pass dmarc=none\nReceived: from x",
    }, env);
    expect(result.authentication).toMatchObject({ spf: "fail", dkim: "pass", dmarc: "none" });
    expect(result.warnings.join(" ")).toContain("SPF");
    expect(result.warnings.join(" ")).toContain("Reply-To");
  });

  it("Ed25519 signature verify accepts valid and rejects tampered", async () => {
    const { env } = fakeEnv();
    const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]) as CryptoKeyPair;
    const message = "ownerz everyday";
    const signature = new Uint8Array(await crypto.subtle.sign(
      { name: "Ed25519" }, pair.privateKey, new TextEncoder().encode(message)));
    const publicKey = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
    const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
    expect(await runner("signature_verify").run!(
      { message, public_key: hex(publicKey), signature: hex(signature) }, env))
      .toMatchObject({ valid: true });
    expect(await runner("signature_verify").run!(
      { message: "tampered", public_key: hex(publicKey), signature: hex(signature) }, env))
      .toMatchObject({ valid: false });
    await expect(runner("signature_verify").run!(
      { message, public_key: "abcd", signature: hex(signature) }, env)).rejects.toThrow(/32 bytes/);
  });
});

describe("everyday stored objects", () => {
  it("pricing is size x retention and config validation rejects unsafe links", () => {
    expect(everydayObjectQuote(100, 30).credits).toBe(32);
    expect(everydayObjectQuote(20_000, 7).credits).toBe(16);
    expect(() => everydayObjectQuote(100, 2)).toThrow(/1, 7, 30 or 90/);
    expect(() => normalizeEverydayConfig("short_link", { url: "http://127.0.0.1/admin" }))
      .toThrow(/Private|Local/);
    expect(() => normalizeEverydayConfig("poll_maker", { question: "Q", options: ["only"] }))
      .toThrow(/2-12/);
    expect(normalizeEverydayConfig("bio_page", {
      name: "Ada", headline: "Builder", links: [{ label: "Site", url: "https://example.com" }],
    })).toMatchObject({ name: "Ada" });
  });

  it("owner-only results and capped public poll responses", async () => {
    const { db, env } = fakeEnv();
    const ts = Math.floor(Date.now() / 1000);
    const id = "123e4567-e89b-12d3-a456-426614174000";
    db.prepare(
      `INSERT INTO everyday_objects
       (id, kind, slug, owner_account_id, network, config_json, responses_json, response_count, created_at, expires_at, updated_at)
       VALUES (?, 'poll_maker', 'test-poll', 'acct_1', 'starknet-sepolia', ?, '[]', 0, ?, ?, ?)`,
    ).run(id, JSON.stringify({ question: "Ship?", options: ["Yes", "No"] }), ts, ts + 86400, ts);
    const request = new Request("https://ownerz.example/p/test-poll/respond", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ option: 0 }),
    });
    expect(await everydayPublicRespond(env, "poll_maker", "test-poll", request)).toEqual({ ok: true });
    const results = await getEverydayObjectResults(env, auth(), id);
    expect(results.response_count).toBe(1);
    expect(results.responses[0]).toMatchObject({ label: "Yes" });
    await expect(getEverydayObjectResults(env, auth("acct_2"), id)).rejects.toThrow(/not found/i);
    const bad = new Request("https://ownerz.example/p/test-poll/respond", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ option: 99 }),
    });
    await expect(everydayPublicRespond(env, "poll_maker", "test-poll", bad)).rejects.toThrow(/option/);
  });
});
