import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { billingStatusForError } from "../src/http-helpers";
import { TOOLS, findTool } from "../src/catalog";
import { runDeterministicTool } from "../src/tools/registry";
import { certSearchTool, issuerField, shapeCertResults } from "../src/tools/cert-search";
import { screenshotMode } from "../src/responsive";
import { OwnerzError } from "../src/types";

// Regression tests for the parallel E2E bugs found against live v0.21.0.

describe("redact_pii URL token", () => {
  it("keeps the ?token= prefix instead of emitting a literal $1", async () => {
    const result = await runDeterministicTool("redact_pii", {
      text: "Open https://example.com/x?token=abc123secret and https://example.com/y?a=1&key=zzz",
    }) as { text: string; redactions: Record<string, number> };
    expect(result.text).toContain("https://example.com/x?token=[REDACTED]");
    expect(result.text).toContain("https://example.com/y?a=1&key=[REDACTED]");
    expect(result.text).not.toContain("$1");
    expect(result.text).not.toContain("abc123secret");
    expect(result.redactions.url_token).toBe(2);
  });
});

describe("qr_generate size", () => {
  it("reports the actual PNG dimension, not the requested size", async () => {
    const result = await runDeterministicTool("qr_generate", {
      text: "https://example.com/x?token=abc",
      size: 512,
    }) as { image_base64: string; size: number; width: number; height: number; requested_size: number };
    const bytes = Buffer.from(result.image_base64, "base64");
    const ihdrWidth = bytes.readUInt32BE(16);
    const ihdrHeight = bytes.readUInt32BE(20);
    expect(result.size).toBe(ihdrWidth);
    expect(result.width).toBe(ihdrWidth);
    expect(result.height).toBe(ihdrHeight);
    expect(result.requested_size).toBe(512);
    expect(result.size).toBeLessThanOrEqual(512);
  });
});

describe("frame-check screenshot_mode", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("is live when the Browser binding and flag are on, gated otherwise", () => {
    expect(screenshotMode({ BROWSER: {}, SCREENSHOT_ENABLED: "true" })).toBe("live_browser_rendering");
    expect(screenshotMode({ SCREENSHOT_ENABLED: "true" })).toContain("gated");
    expect(screenshotMode({ BROWSER: {}, SCREENSHOT_ENABLED: "false" })).toContain("gated");
    expect(screenshotMode({})).toContain("gated");
  });
  it("frame-check route reports live mode with the binding enabled", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 200 })));
    const response = await worker.fetch(
      new Request("https://ownerz.example.com/api/responsive/frame-check?url=https://example.com"),
      { BROWSER: {}, SCREENSHOT_ENABLED: "true" } as never,
      {} as never,
    );
    const body = await response.json() as { screenshot_mode: string };
    expect(response.status).toBe(200);
    expect(body.screenshot_mode).toBe("live_browser_rendering");
  });
});

describe("cert_search issuer parsing", () => {
  it("parses quoted organization names containing commas", () => {
    expect(issuerField('C=US, O="CLOUDFLARE, INC.", CN=Cloudflare Inc ECC CA-3', "O"))
      .toBe("CLOUDFLARE, INC.");
    expect(issuerField('C=US, O="thawte, Inc.", CN=thawte SSL CA', "O")).toBe("thawte, Inc.");
    expect(issuerField("C=US, O=Foo\\, Inc., CN=Bar", "O")).toBe("Foo, Inc.");
    expect(issuerField("C=US, O=Let's Encrypt, CN=R3", "O")).toBe("Let's Encrypt");
    expect(issuerField("C=US, CN=Only CN", "O")).toBeNull();
  });
  it("shaped results carry the full issuer names", () => {
    const out = shapeCertResults("example.com", [
      { id: 1, issuer_name: 'C=US, O="CLOUDFLARE, INC.", CN=X', common_name: "example.com", name_value: "example.com", not_before: "2026-01-01", not_after: "2027-01-01" },
      { id: 2, issuer_name: 'C=US, O="thawte, Inc.", CN=Y', common_name: "example.com", name_value: "example.com", not_before: "2025-01-01", not_after: "2026-01-01" },
    ], 50, Date.parse("2026-06-01"));
    expect(out.issuers).toEqual(["CLOUDFLARE, INC.", "thawte, Inc."]);
    expect(out.certificates[0].issuer).toBe("CLOUDFLARE, INC.");
  });
});

describe("cert_search crt.sh retry", () => {
  afterEach(() => vi.unstubAllGlobals());
  const entry = [{ id: 1, issuer_name: "C=US, O=Let's Encrypt, CN=R3", common_name: "example.com", name_value: "example.com", not_before: "2026-01-01", not_after: "2027-01-01" }];
  it("retries once on upstream 5xx and then succeeds", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response("bad gateway", { status: 502 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(entry), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await certSearchTool.run!({ domain: "example.com" }, {} as never) as { returned: number };
    expect(result.returned).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("gives up after one retry on persistent 5xx, charging nothing", async () => {
    const fetchMock = vi.fn(async () => new Response("bad gateway", { status: 502 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(certSearchTool.run!({ domain: "example.com" }, {} as never))
      .rejects.toMatchObject({ code: "provider_failed", status: 502 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("does not retry upstream 4xx", async () => {
    const fetchMock = vi.fn(async () => new Response("nope", { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(certSearchTool.run!({ domain: "example.com" }, {} as never))
      .rejects.toMatchObject({ code: "provider_failed", status: 502 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("quote oversize billing_status", () => {
  it("maps pre-charge validation errors to not_charged", () => {
    expect(billingStatusForError(new OwnerzError("input_too_large", "too big", 413))).toBe("not_charged");
    expect(billingStatusForError(new OwnerzError("invalid_input", "bad"))).toBe("not_charged");
    expect(billingStatusForError(new OwnerzError("provider_failed", "down", 502))).toBe("unknown");
    expect(billingStatusForError(new Error("boom"))).toBe("unknown");
  });
  it("POST /api/quote oversize returns 413 with billing_status not_charged", async () => {
    const db = {
      prepare: (sql: string) => ({
        bind: () => ({
          all: async () => ({ results: [] }),
          first: async () => (sql.includes("rate_limit_buckets") ? { count: 1 } : null),
          run: async () => ({ meta: { changes: 1 } }),
        }),
      }),
    };
    const response = await worker.fetch(
      new Request("https://ownerz.example.com/api/quote", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tool_id: "redact_pii", input: { text: "x".repeat(100_001) } }),
      }),
      { DB: db } as never,
      {} as never,
    );
    const body = await response.json() as { code: string; billing_status: string };
    expect(response.status).toBe(413);
    expect(body.code).toBe("input_too_large");
    expect(body.billing_status).toBe("not_charged");
  });
});

describe("catalog availability normalization", () => {
  it("every tool declares availability, including clean_metadata and extract_palette", () => {
    for (const tool of TOOLS) {
      expect(tool.availability, tool.id).toBeDefined();
    }
    expect(findTool("clean_metadata")?.availability).toBe("live");
    expect(findTool("extract_palette")?.availability).toBe("live");
  });
  it("/api/catalog serves availability on every tool", async () => {
    const response = await worker.fetch(
      new Request("https://ownerz.example.com/api/catalog"),
      {} as never,
      {} as never,
    );
    const body = await response.json() as { tools: Array<{ id: string; availability?: string }> };
    expect(response.status).toBe(200);
    for (const tool of body.tools) expect(tool.availability, tool.id).toBeDefined();
    expect(body.tools.find((t) => t.id === "clean_metadata")?.availability).toBe("live");
    expect(body.tools.find((t) => t.id === "extract_palette")?.availability).toBe("live");
  });
});
