import { afterEach, describe, expect, it, vi } from "vitest";
import {
  normalizeWikipediaLanguage,
  normalizeWikipediaQuery,
  shapeWikipediaResults,
  wikipediaApiUrl,
  wikipediaArticleApiUrl,
  wikipediaSearchTool,
} from "../src/tools/wikipedia-search";
import { findTool, quoteCredits } from "../src/tools/registry";
import { dailyCapFor, validateToolInput } from "../src/tokenomics";
import { appPage } from "../src/app-page";
import { readFileSync } from "node:fs";
// App/channel clients ship as KV assets (/assets/app.js, /assets/channel.js);
// surface assertions cover page HTML plus the client that runs on it.
const APP_CLIENT_JS = readFileSync(new URL("../src/app-client.js", import.meta.url), "utf8");
const CHANNEL_CLIENT_JS = readFileSync(new URL("../src/channel-client.js", import.meta.url), "utf8");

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
    expect(normalizeWikipediaQuery("  Ada   Lovelace ")).toBe("Ada Lovelace");
    expect(() => normalizeWikipediaQuery("")).toThrow();
    expect(() => normalizeWikipediaQuery("x".repeat(201))).toThrow();
    expect(normalizeWikipediaLanguage("ES")).toBe("es");
    expect(normalizeWikipediaLanguage(undefined)).toBe("en");
    expect(() => normalizeWikipediaLanguage("en.evil.example")).toThrow();
    const tool = findTool("wikipedia_search")!;
    expect(() => validateToolInput(tool, { query: "x", language: "xx" })).toThrow(/language must be/);
    expect(() => validateToolInput(tool, { query: "x", limit: 11 })).toThrow(/limit must be 1-10/);
    expect(() => validateToolInput(tool, { query: "x", url: "https://evil.example" })).toThrow(/unknown input field/);
    expect(() => validateToolInput(tool, { query: "x", mode: "delete" })).toThrow(/mode must be search or read/);
    expect(() => validateToolInput(tool, { query: "Abstract art", mode: "read" })).not.toThrow();
  });

  it("builds the official API URL on the allowlisted edition host only", () => {
    const url = new URL(wikipediaApiUrl("zero knowledge", "es", 5));
    expect(url.origin).toBe("https://es.wikipedia.org");
    expect(url.pathname).toBe("/w/api.php");
    expect(url.searchParams.get("generator")).toBe("search");
    expect(url.searchParams.get("gsrlimit")).toBe("5");
    expect(url.searchParams.get("exlimit")).toBe("5");
    // Interactive search: no maxlag, which made every query fail on lag.
    expect(url.searchParams.has("maxlag")).toBe(false);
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


  it("reads one article by exact title through the same endpoint", async () => {
    const url = new URL(wikipediaArticleApiUrl("Abstract art", "en"));
    expect(url.origin).toBe("https://en.wikipedia.org");
    expect(url.searchParams.get("titles")).toBe("Abstract art");
    expect(url.searchParams.get("redirects")).toBe("1");
    expect(url.searchParams.get("exsentences")).toBe("12");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      query: { pages: [{ pageid: 147847, title: "Abstract art", extract: "Longer article intro.", fullurl: "https://en.wikipedia.org/wiki/Abstract_art" }] },
    }), { status: 200 })));
    const out = await wikipediaSearchTool.run!(
      { query: "Abstract art", mode: "read", language: "en" }, {} as never,
    ) as { mode: string; article: { title: string }; results: unknown[]; license: string };
    expect(out.mode).toBe("read");
    expect(out.article.title).toBe("Abstract art");
    expect(out.results).toHaveLength(1);
    expect(out.license).toBe("CC BY-SA 4.0");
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

  it("retries once on a maxlag API error payload and then succeeds", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      calls += 1;
      return calls === 1
        ? new Response(JSON.stringify({ error: { code: "maxlag", info: "lagged" } }), { status: 200 })
        : new Response(JSON.stringify(payload), { status: 200 });
    }));
    const out = await wikipediaSearchTool.run!({ query: "black holes" }, {} as never) as { returned: number };
    expect(out.returned).toBe(3);
    expect(calls).toBe(2);
  });

  it("falls back to list=search when the generator request errors", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      urls.push(url);
      if (url.includes("generator=search")) {
        return new Response(JSON.stringify({ error: { code: "internal_api_error" } }), { status: 200 });
      }
      return new Response(JSON.stringify({
        query: { search: [
          { pageid: 7, title: "Fotosíntesis", snippet: "Proceso <span class=\"searchmatch\">biológico</span> clave." },
        ] },
      }), { status: 200 });
    }));
    const out = await wikipediaSearchTool.run!(
      { query: "fotosíntesis", language: "es", limit: 3 },
      {} as never,
    ) as { returned: number; results: Array<{ title: string; extract: string; url: string }> };
    expect(urls[1]).toContain("list=search");
    expect(urls[1]).toContain("https://es.wikipedia.org/w/api.php");
    expect(out.returned).toBe(1);
    expect(out.results[0].extract).toBe("Proceso biológico clave.");
    expect(out.results[0].url).toContain("https://es.wikipedia.org/wiki/");
  });

  it("runs multiple queries and languages at zero credits", async () => {
    vi.stubGlobal("fetch", vi.fn(async () =>
      new Response(JSON.stringify(payload), { status: 200 })));
    for (const input of [
      { query: "Starknet", language: "en" },
      { query: "agujeros negros", language: "es" },
      { query: "Ada Lovelace", language: "simple", limit: 1 },
    ]) {
      const out = await wikipediaSearchTool.run!(input, {} as never) as { returned: number };
      expect(out.returned).toBeGreaterThan(0);
      expect(quoteCredits(findTool("wikipedia_search")!, input)).toBe(0);
    }
  });

  it("appears in /app with query, language, and limit parameters", () => {
    const html = appPage("https://ownerz.example") + APP_CLIENT_JS;
    expect(html).toContain("wikipedia_search");
    expect(html).toContain("Search Wikipedia");
    expect(html).toContain("CC BY-SA 4.0");
    // Human-first result view with the robot JSON one toggle away, and
    // result cards that feed the next query back into the same endpoint.
    expect(html).toContain('id="wikipediaHumanView"');
    expect(html).toContain("JSON · agents");
    expect(html).toContain("Read article");
    expect(html).toContain("Search this title");
    expect(html).toContain('id="wikipediaBack"');
    expect(html).toContain('id="wikipediaRefine"');
    expect(html).toContain('mode: "read"');
    expect(html).toContain("Human view first; JSON stays available for agents.");
  });
});
