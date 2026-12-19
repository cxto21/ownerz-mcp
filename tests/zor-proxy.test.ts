import { describe, expect, it, vi, afterEach } from "vitest";
import { extractReadable, zorProxyTool } from "../src/tools/zor-proxy";
import { findTool, quoteCredits } from "../src/tools/registry";
import { dailyCapFor } from "../src/tokenomics";

const html = `<html><head><title>Example &amp; Co</title><meta name="description" content="A test page"></head>
<body><script>alert(1)</script><style>.x{}</style><h1>Hello</h1><p>World text.</p>
<a href="/about">About us</a><a href="https://other.example/x">Other</a><a href="#frag">Skip</a></body></html>`;

describe("zor_proxy", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("extracts clean text, title, description and absolute links", () => {
    const out = extractReadable(html, "https://example.com/");
    expect(out.title).toBe("Example & Co");
    expect(out.description).toBe("A test page");
    expect(out.text).toContain("Hello");
    expect(out.text).toContain("World text.");
    expect(out.text).not.toContain("alert");
    expect(out.links).toEqual([
      { text: "About us", url: "https://example.com/about" },
      { text: "Other", url: "https://other.example/x" },
    ]);
  });
  it("costs 2 credits with egress caps", () => {
    const tool = findTool("zor_proxy")!;
    expect(quoteCredits(tool, { url: "https://example.com" })).toBe(2);
    expect(dailyCapFor(tool)).toEqual({ account: 50, global: 1000 });
  });
  it("fetches server-side without forwarding credentials", async () => {
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe("https://example.com/");
      const headers = init.headers as Record<string, string>;
      expect(headers.cookie).toBeUndefined();
      expect(headers.authorization).toBeUndefined();
      return new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    const out = await zorProxyTool.run!({ url: "example.com" }) as { status: number; title: string; text: string };
    expect(out.status).toBe(200);
    expect(out.title).toBe("Example & Co");
    expect(out.text).toContain("World text.");
  });
  it("blocks private destinations and private redirects (SSRF)", async () => {
    await expect(zorProxyTool.run!({ url: "http://127.0.0.1/admin" })).rejects.toThrow();
    await expect(zorProxyTool.run!({ url: "http://localhost:8787" })).rejects.toThrow();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data" } })));
    await expect(zorProxyTool.run!({ url: "https://example.com" })).rejects.toThrow(/Redirect blocked/);
  });
  it("rejects non-text content", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/png" } })));
    await expect(zorProxyTool.run!({ url: "https://example.com/x.png" })).rejects.toThrow(/text pages/);
  });
});
