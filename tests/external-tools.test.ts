import { describe, expect, it } from "vitest";
import { decodeAggregate3, decodeToolConfig, encodeAggregate3, listExternalTools } from "../src/external-tools";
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

  it("multicall encode/decode round-trips", () => {
    expect(encodeAggregate3(["0xa0178453" + "0".repeat(63) + "1"])).toContain("82ad56cb");
    const ret = "0x" + ["20", "1", "20", "1", "40", "2"].map((h) => h.padStart(64, "0")).concat("abcd".padEnd(64, "0")).join("");
    expect(decodeAggregate3(ret, 1)).toEqual(["0xabcd"]);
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
        const c = calls[0];
        if (c.params[0].data.startsWith("0x82ad56cb")) {
          const items = [
            configHex("https://tools.example.org/.well-known/ai-tool/search.json", hash),
            configHex("https://127.0.0.1/.well-known/ai-tool/evil.json", "cd".repeat(32), "22".repeat(20)),
          ].map((hex) => {
            const bytes = hex.slice(2);
            return word("1") + word("40") + word((bytes.length / 2).toString(16))
              + bytes.padEnd(Math.ceil(bytes.length / 64) * 64, "0");
          });
          let off = items.length * 32;
          const offsets = items.map((t) => { const o = off; off += t.length / 2; return word(o.toString(16)); });
          const result = "0x" + word("20") + word("2") + offsets.join("") + items.join("");
          return Response.json({ jsonrpc: "2.0", id: c.id, result });
        }
        return Response.json({ jsonrpc: "2.0", id: c.id, result: "0x" + word("2") });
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
