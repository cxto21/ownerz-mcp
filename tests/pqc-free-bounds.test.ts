import { describe, expect, it } from "vitest";
import { executeDetectPii } from "../src/tools/detect-pii";
import { dedupeSpans, FREE_MAX_FINDINGS, FREE_MAX_SPANS, type SpanMatch } from "../src/tools/free-shared";
import { redactPiiTool } from "../src/tools/redact-pii";
import { executeSecretScan } from "../src/tools/secret-scan";

// Bounded-input / negative vectors for the free PII and secret tools:
// many-match texts must stay exact in total/counts while the findings
// list stays capped, and adversarial long runs must not backtrack
// quadratically (these complete well inside the default test timeout;
// the previous unbounded email pattern needed >10s on 50,000 chars).

interface ScanResult {
  clean: boolean;
  total: number;
  counts: Record<string, number>;
  findings: Array<{ type: string; line: number; column: number; length: number }>;
  truncated: boolean;
}

describe("dedupeSpans bounds", () => {
  it("keeps priority semantics, including spans freed by a dropped overlap", () => {
    const spans: SpanMatch[] = [
      { type: "low", index: 0, length: 10, priority: 50 },
      { type: "high", index: 5, length: 10, priority: 95 },
      { type: "mid", index: 0, length: 4, priority: 40 },
    ];
    // Greedy by priority: high wins, low is dropped for overlapping high,
    // and mid survives because it only overlapped the dropped low span.
    expect(dedupeSpans(spans).map((span) => span.type)).toEqual(["mid", "high"]);
  });

  it("handles thousands of non-overlapping spans and caps candidate count", () => {
    const many: SpanMatch[] = Array.from({ length: 5_000 }, (_, i) => ({
      type: "email",
      index: (4_999 - i) * 10,
      length: 6,
      priority: 90,
    }));
    const kept = dedupeSpans(many);
    expect(kept).toHaveLength(5_000);
    expect(kept[0].index).toBe(0);
    expect(kept[kept.length - 1].index).toBe(49_990);

    const overCap: SpanMatch[] = Array.from({ length: FREE_MAX_SPANS + 5_000 }, (_, i) => ({
      type: "email",
      index: i * 10,
      length: 6,
      priority: 90,
    }));
    expect(dedupeSpans(overCap)).toHaveLength(FREE_MAX_SPANS);
  });

  it("drops invalid spans instead of keeping them", () => {
    const spans: SpanMatch[] = [
      { type: "zero", index: 0, length: 0, priority: 90 },
      { type: "negative", index: -5, length: 6, priority: 90 },
      { type: "nan", index: 10, length: Number.NaN, priority: 90 },
      { type: "infinite", index: Number.POSITIVE_INFINITY, length: 6, priority: 90 },
      { type: "valid", index: 20, length: 6, priority: 90 },
    ];
    expect(dedupeSpans(spans).map((span) => span.type)).toEqual(["valid"]);
  });
});

describe("detect_pii many matches", () => {
  it("keeps exact totals with a capped findings list", async () => {
    const result = (await executeDetectPii({ text: "a@b.co ".repeat(5_000) })) as ScanResult;
    expect(result.total).toBe(5_000);
    expect(result.counts).toEqual({ email: 5_000 });
    expect(result.findings).toHaveLength(FREE_MAX_FINDINGS);
    expect(result.truncated).toBe(true);
  });

  it("classifies thousands of country-code phones as phone, not card", async () => {
    const result = (await executeDetectPii({
      text: "+54 9 351 555 1234 ".repeat(1_000),
    })) as ScanResult;
    expect(result.counts).toEqual({ phone: 1_000 });
    expect(result.total).toBe(1_000);
    expect(result.findings).toHaveLength(FREE_MAX_FINDINGS);
    expect(result.truncated).toBe(true);
  });

  it("reports exact line/column after thousands of lines", async () => {
    const result = (await executeDetectPii({
      text: `${"x\n".repeat(1_000)}ana@example.com`,
    })) as ScanResult;
    expect(result.findings).toEqual([{ type: "email", line: 1_001, column: 1, length: 15 }]);
  });

  it("does not backtrack quadratically on long runs with no match", async () => {
    const noAt = (await executeDetectPii({ text: "a".repeat(50_000) })) as ScanResult;
    expect(noAt).toMatchObject({ clean: true, total: 0 });
    const noDot = (await executeDetectPii({ text: `a@${"b".repeat(49_998)}` })) as ScanResult;
    expect(noDot).toMatchObject({ clean: true, total: 0 });
  });
});

describe("secret_scan many matches", () => {
  it("keeps exact totals with a capped findings list", async () => {
    const result = (await executeSecretScan({
      text: "password=abcd1234 ".repeat(2_000),
    })) as ScanResult;
    expect(result.total).toBe(2_000);
    expect(result.counts).toEqual({ secret_assignment: 2_000 });
    expect(result.findings).toHaveLength(FREE_MAX_FINDINGS);
    expect(result.truncated).toBe(true);
    expect(JSON.stringify(result)).not.toContain("abcd1234");
  });

  it("still reports an overlapping higher-priority type once", async () => {
    const result = (await executeSecretScan({
      text: `Authorization: Bearer ghp_${"A".repeat(36)}`,
    })) as ScanResult;
    expect(result.total).toBe(1);
    expect(result.counts).toEqual({ github_token: 1 });
  });
});

describe("redact_pii bounds", () => {
  it("redacts thousands of emails and keeps counts exact", async () => {
    const result = (await redactPiiTool.run!({ text: "a@b.co ".repeat(5_000) })) as {
      text: string;
      redactions: Record<string, number>;
    };
    expect(result.redactions).toEqual({ email: 5_000 });
    expect(result.text).not.toContain("@");
  });

  it("does not backtrack quadratically on a long run with no match", async () => {
    const text = "a".repeat(100_000);
    const result = (await redactPiiTool.run!({ text })) as {
      text: string;
      redactions: Record<string, number>;
    };
    expect(result.text).toBe(text);
    expect(result.redactions).toEqual({});
  });

  it("preserves normal redaction output", async () => {
    const result = (await redactPiiTool.run!({
      text: "Email ana@example.com, card 4242 4242 4242 4242, link https://x.test/?token=abc123",
    })) as { text: string; redactions: Record<string, number> };
    expect(result.redactions).toEqual({ email: 1, card: 1, url_token: 1 });
    expect(result.text).toContain("[EMAIL]");
    expect(result.text).toContain("[CARD]");
    expect(result.text).toContain("token=[REDACTED]");
    expect(result.text).not.toContain("ana@example.com");
    expect(result.text).not.toContain("4242");
    expect(result.text).not.toContain("abc123");
  });

  it("enforces the existing 100,000-character input limit", async () => {
    await expect(redactPiiTool.run!({ text: "x".repeat(100_001) })).rejects.toMatchObject({
      code: "input_too_large",
    });
  });
});
