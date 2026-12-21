import { describe, expect, it } from "vitest";
import {
  findTool,
  quoteCredits,
  runDeterministicTool,
  searchTools,
  QUOTE_CREDITS_MAX,
  SEARCH_QUERY_MAX_CHARS,
  SEARCH_QUERY_MAX_TERMS,
  SEARCH_RESULTS_MAX,
  TOOL_CREDITS_MAX,
  TOOLS,
  type ToolManifest,
} from "../src/tools/registry";

// PQC best-practices slice: registry caps. Catalog search and credit
// quoting take bounded inputs and fail closed; a misconfigured manifest
// must never quote a fractional, negative, non-finite, or oversized
// price that would undercharge downstream. Valid behavior is unchanged.

const tool = (id: string): ToolManifest => findTool(id)!;
const asTool = (value: unknown): ToolManifest => value as ToolManifest;
const invalidManifest = expect.objectContaining({ code: "invalid_tool_manifest", status: 500 });
const tooLarge = expect.objectContaining({ code: "input_too_large", status: 413 });

describe("searchTools bounds", () => {
  it("keeps existing ranking and empty-query catalog behavior", () => {
    expect(searchTools("redact email privacy")[0]?.id).toBe("redact_pii");
    expect(searchTools("private brain proton drive").map((t) => t.id)).toContain("context_search");
    expect(searchTools("")).toHaveLength(Math.min(TOOLS.length, SEARCH_RESULTS_MAX));
    expect(searchTools("   !!!   ")).toHaveLength(Math.min(TOOLS.length, SEARCH_RESULTS_MAX));
    expect(searchTools("zzzznotatool")).toEqual([]);
  });

  it("returns a copy for the empty query, never the catalog array", () => {
    const results = searchTools("");
    expect(results).not.toBe(TOOLS);
    results.pop();
    expect(TOOLS.length).toBeGreaterThan(results.length);
  });

  it("caps result count on broad queries", () => {
    expect(searchTools("a").length).toBeLessThanOrEqual(SEARCH_RESULTS_MAX);
    expect(searchTools("private").length).toBeLessThanOrEqual(SEARCH_RESULTS_MAX);
  });

  it("accepts queries at the caps and rejects beyond them", () => {
    const atCharCap = `pdf ${"x".repeat(SEARCH_QUERY_MAX_CHARS - 4)}`;
    expect(atCharCap).toHaveLength(SEARCH_QUERY_MAX_CHARS);
    expect(() => searchTools(atCharCap)).not.toThrow();
    expect(() => searchTools(`${atCharCap}x`)).toThrowError(tooLarge);
    expect(() => searchTools("x".repeat(100_000))).toThrowError(tooLarge);

    const atTermCap = Array(SEARCH_QUERY_MAX_TERMS).fill("pdf").join(" ");
    expect(searchTools(atTermCap)[0]?.id).toBe("pdf_to_text");
    expect(() => searchTools(`${atTermCap} pdf`)).toThrowError(tooLarge);
  });

  it("rejects non-string queries instead of crashing or coercing", () => {
    for (const bad of [null, undefined, 42, true, ["pdf"], { query: "pdf" }]) {
      expect(() => searchTools(bad as never))
        .toThrowError(expect.objectContaining({ code: "invalid_input" }));
    }
  });
});

describe("findTool bounds", () => {
  it("finds real tools and fails closed on unknown or oversized ids", () => {
    expect(findTool("redact_pii")?.id).toBe("redact_pii");
    expect(findTool("no_such_tool")).toBeUndefined();
    expect(findTool("x".repeat(65))).toBeUndefined();
    expect(findTool("x".repeat(100_000))).toBeUndefined();
    expect(findTool(null as never)).toBeUndefined();
    expect(findTool(42 as never)).toBeUndefined();
  });
});

describe("quoteCredits valid behavior", () => {
  it("quotes the same integer credits as before", () => {
    expect(quoteCredits(tool("summarize"), { text: "x".repeat(6_000) })).toBe(14);
    expect(quoteCredits(tool("pdf_to_text"), {
      pdf_base64: Buffer.from("%PDF-1.4 small").toString("base64"),
    })).toBe(12);
    expect(quoteCredits(tool("zor_proxy"), { url: "https://example.com" })).toBe(2);
    expect(quoteCredits(tool("website_screenshot"), { url: "https://example.com" })).toBe(5);
    expect(quoteCredits(tool("qr_generate"), { text: "hi" })).toBe(0);
    expect(quoteCredits(tool("cert_search"), { domain: "example.com" })).toBe(0);
    expect(quoteCredits(tool("context_search"), { query: "proton drive" })).toBe(0);
    expect(quoteCredits(tool("get_balance"), {})).toBe(0);
  });

  it("still quotes 0 for a local tool even with a priced manifest", () => {
    const local = { ...tool("context_search"), baseCredits: 5, variableCredits: 1 };
    expect(quoteCredits(local, { query: "proton drive" })).toBe(0);
  });

  it("accepts components at the cap and returns a bounded integer total", () => {
    const maxed = { ...tool("summarize"), baseCredits: TOOL_CREDITS_MAX, variableCredits: TOOL_CREDITS_MAX };
    const credits = quoteCredits(maxed, { text: "x".repeat(100_000) });
    expect(credits).toBe(TOOL_CREDITS_MAX + 20 * TOOL_CREDITS_MAX);
    expect(Number.isSafeInteger(credits)).toBe(true);
    expect(credits).toBeLessThanOrEqual(QUOTE_CREDITS_MAX);
  });

  it("normalizes -0 components to a plain 0 quote", () => {
    const free = { ...tool("qr_generate"), baseCredits: -0, variableCredits: -0 };
    expect(Object.is(quoteCredits(free, { text: "hi" }), 0)).toBe(true);
  });
});

describe("quoteCredits manifest negative vectors", () => {
  const badComponents: unknown[] = [
    Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY,
    -1, -100, 0.5, 1.5, TOOL_CREDITS_MAX + 1, Number.MAX_SAFE_INTEGER,
    "5", "", null, undefined, true, [5], { value: 5 },
  ];

  it("rejects non-finite, negative, fractional, oversized, or non-numeric baseCredits", () => {
    for (const baseCredits of badComponents) {
      expect(() => quoteCredits(asTool({ ...tool("summarize"), baseCredits }), { text: "hi" }))
        .toThrowError(invalidManifest);
    }
  });

  it("rejects the same vectors for variableCredits, including undercharge shapes", () => {
    for (const variableCredits of badComponents) {
      expect(() => quoteCredits(asTool({ ...tool("summarize"), variableCredits }), { text: "hi" }))
        .toThrowError(invalidManifest);
    }
    // A negative variable rate on a large input previously quoted below
    // the base price (and eventually negative): it must fail closed.
    expect(() => quoteCredits({ ...tool("summarize"), variableCredits: -1 }, { text: "x".repeat(100_000) }))
      .toThrowError(invalidManifest);
    expect(() => quoteCredits({ ...tool("summarize"), baseCredits: 0, variableCredits: -5 }, { text: "hi" }))
      .toThrowError(invalidManifest);
  });

  it("fails closed on a corrupted manifest even for free and local tools", () => {
    expect(() => quoteCredits(asTool({ ...tool("get_balance"), baseCredits: Number.NaN }), {}))
      .toThrowError(invalidManifest);
    expect(() => quoteCredits(asTool({ ...tool("context_search"), variableCredits: -1 }), { query: "x" }))
      .toThrowError(invalidManifest);
    expect(() => quoteCredits(asTool({ ...tool("qr_generate"), baseCredits: 0.5 }), { text: "hi" }))
      .toThrowError(invalidManifest);
  });

  it("rejects missing, oversized, or non-string manifest ids and unknown execution schemes", () => {
    for (const bad of [null, undefined, 42, "summarize", {}, { id: "" }, { id: "x".repeat(65) }, { id: 42 }]) {
      expect(() => quoteCredits(asTool(bad), { text: "hi" })).toThrowError(invalidManifest);
    }
    for (const execution of ["LOCAL", "remote", "", null, 1, true]) {
      expect(() => quoteCredits(asTool({ ...tool("summarize"), execution }), { text: "hi" }))
        .toThrowError(invalidManifest);
    }
  });
});

describe("quoteCredits input negative vectors", () => {
  it("rejects oversized input instead of clamping the quote down", () => {
    expect(() => quoteCredits(tool("summarize"), { text: "x".repeat(100_001) }))
      .toThrowError(tooLarge);
    expect(() => quoteCredits(tool("text_to_pdf"), { text: "x".repeat(1_000_000) }))
      .toThrowError(tooLarge);
  });

  it("rejects non-finite, negative, and oversized numeric input fields", () => {
    for (const sentences of [Number.NaN, Number.POSITIVE_INFINITY, -1, 0, 13, "abc"]) {
      expect(() => quoteCredits(tool("summarize"), { text: "hi", sentences }))
        .toThrowError(expect.objectContaining({ code: "invalid_input" }));
    }
    for (const duration_seconds of [Number.NaN, Number.POSITIVE_INFINITY, -5, 601, 1e9]) {
      expect(() => quoteCredits(tool("transcribe_video"), {
        url: "https://example.com/talk.mp4", duration_seconds,
      })).toThrow();
    }
  });

  it("rejects non-object input", () => {
    for (const bad of [null, undefined, 42, "text", []]) {
      expect(() => quoteCredits(tool("summarize"), bad as never))
        .toThrowError(expect.objectContaining({ code: "invalid_input" }));
    }
  });

  it("always returns a finite bounded integer for valid quotes", () => {
    const quotes = [
      quoteCredits(tool("summarize"), { text: "hello" }),
      quoteCredits(tool("redact_pii"), { text: "x".repeat(100_000) }),
      quoteCredits(tool("zor_proxy"), { url: "https://example.com" }),
      quoteCredits(tool("qr_generate"), { text: "hi" }),
    ];
    for (const credits of quotes) {
      expect(Number.isSafeInteger(credits)).toBe(true);
      expect(credits).toBeGreaterThanOrEqual(0);
      expect(credits).toBeLessThanOrEqual(QUOTE_CREDITS_MAX);
    }
  });
});

describe("runDeterministicTool id bounds", () => {
  it("rejects unknown, oversized, and non-string ids without echoing them unbounded", async () => {
    await expect(runDeterministicTool("no_such_tool", {}))
      .rejects.toMatchObject({ code: "tool_not_executable" });
    const longId = "x".repeat(100_000);
    const error = await runDeterministicTool(longId, {}).catch((e: Error) => e);
    expect(error).toMatchObject({ code: "tool_not_executable" });
    expect((error as Error).message).not.toContain(longId);
    expect((error as Error).message.length).toBeLessThan(200);
    await expect(runDeterministicTool(null as never, {}))
      .rejects.toMatchObject({ code: "tool_not_executable" });
  });
});
