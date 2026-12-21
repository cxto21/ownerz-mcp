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
    expect(data.registrationStatus).toBe("not_registered_onchain");
    expect(data.starknetRegistry).toContain("none_found");
    for (const t of data.tools) {
      expect(t.manifestUrl).toContain("/.well-known/ai-tool/");
      expect(t.registrationStatus).toBe("not_registered_onchain");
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
    expect(toolDetail(ORIGIN, "nope", "0.32.35")).toBeNull();
  });
  it("page renders search, cards and honest note without XSS", async () => {
    const html = await toolsPage(ORIGIN, { query: "<script>alert(1)</script>", source: "ownerz" }, "0.32.35");
    expect(html).toContain("not registered onchain");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("/api/tools");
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
