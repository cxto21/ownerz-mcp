import { describe, expect, it, vi, afterEach } from "vitest";
import { certSearchTool, normalizeDomain, shapeCertResults } from "../src/tools/cert-search";
import { findTool, quoteCredits } from "../src/tools/registry";
import { dailyCapFor } from "../src/tokenomics";
import { appPage } from "../src/app-page";
import { readFileSync } from "node:fs";
// App/channel clients ship as KV assets (/assets/app.js, /assets/channel.js);
// surface assertions cover page HTML plus the client that runs on it.
const APP_CLIENT_JS = readFileSync(new URL("../src/app-client.js", import.meta.url), "utf8");
const CHANNEL_CLIENT_JS = readFileSync(new URL("../src/channel-client.js", import.meta.url), "utf8");

const entries = [
  { id: 2, issuer_name: "C=US, O=Let's Encrypt, CN=R3", common_name: "example.com", name_value: "example.com\nwww.example.com", not_before: "2026-01-01T00:00:00", not_after: "2027-01-01T00:00:00", serial_number: "aa" },
  { id: 1, issuer_name: "C=US, O=DigiCert Inc, CN=RapidSSL", common_name: "old.example.com", name_value: "old.example.com\nwww.example.com", not_before: "2020-01-01T00:00:00", not_after: "2021-01-01T00:00:00", serial_number: "bb" },
];

describe("cert_search", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("normalizes and validates domains", () => {
    expect(normalizeDomain("https://WWW.Example.com/path")).toBe("www.example.com");
    expect(normalizeDomain("*.example.com.")).toBe("example.com");
    expect(() => normalizeDomain("localhost")).toThrow();
    expect(() => normalizeDomain("127.0.0.1")).toThrow();
    expect(() => normalizeDomain("")).toThrow();
  });
  it("dedupes subdomains/issuers and flags expired", () => {
    const out = shapeCertResults("example.com", entries, 50, Date.parse("2026-06-01"));
    expect(out.unique_subdomains).toEqual(["example.com", "old.example.com", "www.example.com"]);
    expect(out.issuers).toEqual(["DigiCert Inc", "Let's Encrypt"]);
    expect(out.active_certificates).toBe(1);
    expect(out.expired_certificates).toBe(1);
    expect(out.certificates[0].expired).toBe(false);
    expect(out.source).toBe("crt.sh");
  });
  it("is free with courtesy caps", () => {
    const tool = findTool("cert_search")!;
    expect(quoteCredits(tool, { domain: "example.com" })).toBe(0);
    expect(dailyCapFor(tool)).toEqual({ account: 30, global: 500 });
  });
  it("proxies crt.sh server-side and caches in KV for 1h", async () => {
    const store = new Map<string, string>();
    const kv = {
      get: vi.fn(async (k: string) => store.has(k) ? JSON.parse(store.get(k)!) : null),
      put: vi.fn(async (k: string, v: string, opts: { expirationTtl: number }) => { expect(opts.expirationTtl).toBe(3600); store.set(k, v); }),
    };
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain("crt.sh");
      expect(decodeURIComponent(url)).toContain("%.example.com");
      return new Response(JSON.stringify(entries), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const env = { KV: kv } as never;
    const first = await certSearchTool.run!({ domain: "example.com" }, env) as { cached: boolean; returned: number };
    expect(first.cached).toBe(false);
    expect(first.returned).toBe(2);
    const second = await certSearchTool.run!({ domain: "example.com" }, env) as { cached: boolean };
    expect(second.cached).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("/app cert_search input mapping (regression: 'Paste text first.')", () => {
  const html = appPage("https://ownerz.example") + APP_CLIENT_JS;
  it("builds { domain, limit } from the domain field, never the text fallback", () => {
    expect(html).toContain('tool.id === "cert_search"');
    expect(html).toContain('paramValue("domain", tool.id)');
    expect(html).toContain("Enter a domain first");
    // The cert_search branch must run before the generic text check.
    expect(html.indexOf('tool.id === "cert_search"')).toBeLessThan(html.indexOf("Paste text first."));
  });
  it("maps non-text tools generically from their declared parameters", () => {
    expect(html).toContain('!params.some((param) => param.name === "text")');
  });
  it("Enter in a single-line parameter runs the tool", () => {
    expect(html).toContain('$("#paramFields").addEventListener("keydown"');
    expect(html).toContain('event.key !== "Enter"');
  });
});
