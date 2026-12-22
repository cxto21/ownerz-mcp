import { describe, expect, it } from "vitest";
import { listTools, toolDetail, toolsPage } from "../src/tools-explorer";
import { listExternalTools } from "../src/external-tools";
import { TOOLS, findTool } from "../src/catalog";
import { quoteCredits } from "../src/tools/registry";

const ORIGIN = "https://ownerz.naiamstudio.com";

describe("tool discovery explorer", () => {
  it("lists all tools bounded with honest registration labels", () => {
    const data = listTools(ORIGIN, { limit: 50 });
    expect(data.total).toBe(TOOLS.length);
    expect(data.registrationStatus).toBe("registered_starknet_mainnet_and_sepolia");
    expect(data.starknetRegistry).toContain("ownerz_cairo_registry_mainnet");
    for (const t of data.tools) {
      expect(t.manifestUrl).toContain("/.well-known/ai-tool/");
      expect(t.registrationStatus).toBe("registered_starknet_mainnet_and_sepolia");
    }
  });
  it("searches by task and filters free/paid and family", () => {
    const ocr = listTools(ORIGIN, { query: "ocr" });
    expect(ocr.tools.some((t) => t.id === "ocr_image")).toBe(true);
    const free = listTools(ORIGIN, { price: "free", limit: 50 });
    expect(free.tools.every((t) => t.baseCredits === 0)).toBe(true);
    expect(free.tools.some((t) => t.id === "tool_discovery")).toBe(true);
    const agents = listTools(ORIGIN, { family: "agents", limit: 50 });
    expect(agents.tools.map((t) => t.id)).toContain("agent_discovery");
    expect(agents.tools.map((t) => t.id)).toContain("tool_discovery");
  });
  it("detail carries manifest preview hash and blockers", () => {
    const d = toolDetail(ORIGIN, "ocr_image", "0.32.35");
    expect(d?.tool.manifestPreviewHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(d?.tool.manifestHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(d?.tool.starknetRegistry.sepolia.address).toBe("0x075fb0f97793abcf96c5648286746ed0ac8bbe6fa6ec30e83ea288387b208683");
    expect(d?.tool.starknetRegistry.mainnet.address).toBe("0x074fea5914e720b1c58d1fdfdd3fea13b50e55cf7f7ac35453002a0346ec582d");
    expect(toolDetail(ORIGIN, "nope", "0.32.35")).toBeNull();
  });
  it("page renders search, cards and honest note without XSS", async () => {
    const html = await toolsPage(ORIGIN, { query: "<script>alert(1)</script>", source: "ownerz" }, "0.32.35");
    expect(html).toContain("registered on Starknet mainnet and Sepolia");
    expect(html).toContain("https://sepolia.voyager.online/contract/0x075fb0f97793abcf96c5648286746ed0ac8bbe6fa6ec30e83ea288387b208683");
    expect(html).toContain("https://voyager.online/contract/0x074fea5914e720b1c58d1fdfdd3fea13b50e55cf7f7ac35453002a0346ec582d");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("/api/tools");
  });
  it("keeps registry/payment detail collapsible with honest first-known claim", async () => {
    const html = await toolsPage(ORIGIN, {}, "0.32.71");
    expect(html).toContain("<summary>Registry &amp; payments</summary>");
    expect(html).toContain("First known ERC-8257-style Cairo registry on Starknet (searched 2026-12-22; none found before)");
    expect(html).toContain("payout to the creator, never Ownerz credits");
    expect(html).toContain("<summary>Registry note</summary>");
    const detail = await toolsPage(ORIGIN, { id: "ocr_image" }, "0.32.71");
    expect(detail).toContain("<summary>Registry, hashes &amp; payment</summary>");
    expect(detail).toContain("https://voyager.online/contract/0x074fea5914e720b1c58d1fdfdd3fea13b50e55cf7f7ac35453002a0346ec582d");
  });
  it("page defaults to Ownerz tools only, external behind explicit tab", async () => {
    for (const q of [{}, { source: "all" }, { source: "bogus" }]) {
      const html = await toolsPage(ORIGIN, q, "0.32.37");
      expect(html).toContain("<h2>Ownerz tools</h2>");
      expect(html).toContain("External · not verified");
      expect(html).not.toContain("All tools</a>");
      expect(html).not.toContain("External tools · base");
      expect(html).not.toContain("base #");
      expect(html).toContain("not STRK20, not payable");
    }
  });
  it("external warning says not STRK20 and not payable here", async () => {
    const data = await listExternalTools(ORIGIN, { chain: "base" }, async () => { throw new Error("offline"); });
    expect(data.warning).toContain("not STRK20");
    expect(data.warning).toContain("not payable here");
    expect(data.warning).toContain("cannot be paid with Ownerz credits");
    expect(data.tools).toEqual([]);
  });
  it("tool_discovery is a free catalog tool with bounded input", () => {
    const tool = findTool("tool_discovery");
    expect(tool?.baseCredits).toBe(0);
    expect(quoteCredits(tool!, { query: "ocr" })).toBe(0);
    expect(() => quoteCredits(tool!, { query: "x".repeat(513) })).toThrow();
    expect(() => quoteCredits(tool!, { price: "cheap" })).toThrow();
    expect(() => quoteCredits(tool!, { source: "mars" })).toThrow();
    expect(() => quoteCredits(tool!, { chain: "solana" })).toThrow();
    expect(quoteCredits(tool!, { source: "external", chain: "base" })).toBe(0);
  });
});
