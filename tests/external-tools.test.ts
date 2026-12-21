import { describe, expect, it } from "vitest";
import { decodeToolConfig, listExternalTools } from "../src/external-tools";
import { canonicalizeJson, keccak256Hex } from "../src/distribution";

const word = (hex: string) => hex.replace(/^0x/, "").padStart(64, "0");
function configHex(uri: string, hash: string, predicate = "0".repeat(40)) {
  const bytes = new TextEncoder().encode(uri);
  const padded = Buffer.from(bytes).toString("hex").padEnd(Math.ceil(bytes.length / 32) * 64, "0");
  return "0x" + [
    word("11".repeat(20)), word("80"), word(hash), word(predicate),
    word(bytes.length.toString(16)), padded,
  ].join("");
}

describe("external ERC-8257 tools", () => {
  it("decodes getToolConfig and rejects garbage", () => {
    const cfg = decodeToolConfig(7, configHex("https://example.org/.well-known/ai-tool/x.json", "ab".repeat(32)));
    expect(cfg?.toolId).toBe(7);
    expect(cfg?.metadataURI).toContain("example.org");
    expect(decodeToolConfig(7, "0x1234")).toBeNull();
    expect(decodeToolConfig(7, configHex("https://e.org/x", "ab".repeat(32)).slice(0, 100))).toBeNull();
  });

  it("lists registry tools unverified, verifies manifest hash, blocks SSRF manifests", async () => {
    const manifest = {
      name: "Search Tool", description: "Searches things",
      endpoint: "https://tools.example.org/search", tags: ["ai"],
      pricing: [{ amount: "1000" }],
    };
    const hash = keccak256Hex(canonicalizeJson(manifest as never));
    const rpc = async (input: unknown, init?: { body?: string }) => {
      const url = String(input);
      if (url.includes("base.org") || url.includes("publicnode")) {
        const raw = JSON.parse(init?.body ?? "[]"); const calls = (Array.isArray(raw) ? raw : [raw]) as { id: number; params: [{ data: string }] }[];
        const results = calls.map((c) => ({
          jsonrpc: "2.0", id: c.id,
          result: c.params[0].data === "0xfaf23b23" ? "0x" + word("2")
            : c.params[0].data.endsWith("2") ? configHex("https://tools.example.org/.well-known/ai-tool/search.json", hash)
            : configHex("https://127.0.0.1/.well-known/ai-tool/evil.json", "cd".repeat(32), "22".repeat(20)),
        }));
        return Response.json(results.length === 1 ? results[0] : results);
      }
      if (url.includes("tools.example.org")) return Response.json(manifest);
      throw new Error(`unexpected fetch ${url}`);
    };
    const data = await listExternalTools("https://ownerz.naiamstudio.com", { chain: "base" }, rpc as typeof fetch);
    expect(data.verifiedByOwnerz).toBe(false);
    expect(data.registryTotal).toBe(2);
    expect(data.tools).toHaveLength(2);
    const good = data.tools.find((t) => t.toolId === 2)!;
    expect(good.title).toBe("Search Tool");
    expect(good.manifestHashMatches).toBe(true);
    expect(good.originBinding).toBe("same_origin");
    expect(good.verification).toBe("not_verified_by_ownerz");
    const evil = data.tools.find((t) => t.toolId === 1)!;
    expect(evil.manifestStatus).toBe("unsupported_uri");
    expect(evil.access).toBe("gated");
    expect(evil.endpoint).toBeNull();
  });
});
