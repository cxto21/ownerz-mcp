import { afterEach, describe, expect, it, vi } from "vitest";
import {
  normalizeWikipediaLanguage,
  normalizeWikipediaQuery,
  shapeWikipediaResults,
  wikipediaApiUrl,
  wikipediaSearchTool,
} from "../src/tools/wikipedia-search";
import { findTool, quoteCredits } from "../src/tools/registry";
import { dailyCapFor, validateToolInput } from "../src/tokenomics";
import { appPage } from "../src/app-page";

const payload = {
  query: {
    pages: [
      { pageid: 2, title: "Starknet", index: 2, extract: "Second result.", fullurl: "https://en.wikipedia.org/wiki/Starknet" },
      { pageid: 1, title: "Zero-knowledge proof", index: 1, extract: "First result.", fullurl: "https://en.wikipedia.org/wiki/Zero-knowledge_proof" },
      { pageid: 3, title: "Evil", index: 3, extract: "x", fullurl: "https://evil.example/wiki/Evil" },
    ],
  },
};

describe("wikipedia_search", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("validates query and language against bounds and allowlist", () => {
    expect(normalizeWikipediaQuery("  Río   Ceballos ")).toBe("Río Ceballos");
    expect(() => normalizeWikipediaQuery("")).toThrow();
    expect(() => normalizeWikipediaQuery("x".repeat(201))).toThrow();
    expect(normalizeWikipediaLanguage("ES")).toBe("es");
    expect(normalizeWikipediaLanguage(undefined)).toBe("en");
    expect(() => normalizeWikipediaLanguage("en.evil.example")).toThrow();
    const tool = findTool("wikipedia_search")!;
    expect(() => validateToolInput(tool, { query: "x", language: "xx" })).toThrow(/language must be/);
    expect(() => validateToolInput(tool, { query: "x", limit: 11 })).toThrow(/limit must be 1-10/);
    expect(() => validateToolInput(tool, { query: "x", url: "https://evil.example" })).toThrow(/unknown input field/);
  });

  it("builds the official API URL on the allowlisted edition host only", () => {
    const url = new URL(wikipediaApiUrl("zero knowledge", "es", 5));
    expect(url.origin).toBe("https://es.wikipedia.org");
    expect(url.pathname).toBe("/w/api.php");
    expect(url.searchParams.get("generator")).toBe("search");
    expect(url.searchParams.get("gsrlimit")).toBe("5");
    expect(url.searchParams.get("maxlag")).toBe("5");
  });

  it("ranks results, keeps only Wikipedia links, and carries CC BY-SA attribution", () => {
    const out = shapeWikipediaResults("zk", "en", payload, 10);
    expect(out.results.map((result) => result.title)).toEqual([
      "Zero-knowledge proof", "Starknet", "Evil",
    ]);
    expect(out.results[2].url).toBe("https://en.wikipedia.org/wiki/Evil");
    expect(out.license).toBe("CC BY-SA 4.0");
    expect(out.attribution).toContain("Wikipedia contributors");
    expect(out.returned).toBe(3);
  });

  it("is free with courtesy caps", () => {
    const tool = findTool("wikipedia_search")!;
    expect(quoteCredits(tool, { query: "Starknet" })).toBe(0);
    expect(dailyCapFor(tool)).toEqual({ account: 60, global: 1_000 });
    expect(tool.provider).toBe("wikimedia");
    expect(tool.privacyLevel).toBe("processor");
  });

  it("proxies Wikimedia server-side with a compliant user agent and caches by hash", async () => {
    const store = new Map<string, string>();
    const kv = {
      get: vi.fn(async (key: string) => store.has(key) ? JSON.parse(store.get(key)!) : null),
      put: vi.fn(async (key: string, value: string, opts: { expirationTtl: number }) => {
        expect(opts.expirationTtl).toBe(3600);
        expect(key).not.toContain("Starknet");
        store.set(key, value);
      }),
    };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toContain("https://en.wikipedia.org/w/api.php");
      const headers = init?.headers as Record<string, string>;
      expect(headers["user-agent"]).toContain("Ownerz/");
      expect(headers["api-user-agent"]).toContain("ownerz.naiamstudio.com");
      return new Response(JSON.stringify(payload), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const env = { KV: kv } as never;
    const first = await wikipediaSearchTool.run!({ query: "Starknet" }, env) as { cached: boolean; returned: number };
    expect(first.cached).toBe(false);
    expect(first.returned).toBe(3);
    const second = await wikipediaSearchTool.run!({ query: "Starknet" }, env) as { cached: boolean };
    expect(second.cached).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("maps rate limits to a human error with no charge", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("slow down", { status: 429 })));
    await expect(wikipediaSearchTool.run!({ query: "Starknet" }, {} as never))
      .rejects.toThrow(/rate limit.*No credits were charged/);
  });

  it("appears in /app with query, language, and limit parameters", () => {
    const html = appPage("https://ownerz.example");
    expect(html).toContain("wikipedia_search");
    expect(html).toContain("Search Wikipedia");
    expect(html).toContain("CC BY-SA 4.0");
  });
});
