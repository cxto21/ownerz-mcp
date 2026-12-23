import { describe, expect, it } from "vitest";
import {
  BUYER_POLICY_LIMITS,
  emptyBuyerSpendUsage,
  evaluateBuyerPolicy,
  normalizeBuyerPolicyId,
  recordBuyerSpend,
  utcDayStartSeconds,
  validateBuyerPolicy,
  type BuyerPolicy,
  type BuyerPurchaseRequest,
  type BuyerSpendUsage,
} from "../src/buyer-policy";

const DAY = 1_767_225_600; // 2026-01-01T00:00:00Z
const AT = DAY + 3_600;

function policy(overrides: Partial<BuyerPolicy> = {}): BuyerPolicy {
  return {
    schemaVersion: 1,
    currency: "USD",
    validFromSeconds: DAY - 86_400,
    validUntilSeconds: DAY + 30 * 86_400,
    dailyCapCents: 10_000,
    perPurchaseCapCents: 2_000,
    perToolDailyCapCents: 3_000,
    perCreatorDailyCapCents: 4_000,
    ...overrides,
  };
}

function request(overrides: Partial<BuyerPurchaseRequest> = {}): BuyerPurchaseRequest {
  return {
    toolId: "pdf_to_text",
    creatorId: "creator_a",
    amountCents: 500,
    currency: "USD",
    atSeconds: AT,
    ...overrides,
  };
}

function usage(overrides: Partial<BuyerSpendUsage> = {}): BuyerSpendUsage {
  return {
    currency: "USD",
    dayStartSeconds: DAY,
    asOfSeconds: AT - 60,
    totalSpentCents: 1_000,
    spentByToolCents: { pdf_to_text: 700 },
    spentByCreatorCents: { creator_a: 900 },
    ...overrides,
  };
}

describe("buyer policy validation", () => {
  it("normalizes ids, deduplicates and sorts lists and cap records", () => {
    const result = validateBuyerPolicy(policy({
      allowedToolIds: [" PDF_To_Text ", "ocr_image", "pdf_to_text"],
      deniedCreatorIds: ["Creator_B"],
      toolDailyCapsCents: { OCR_Image: 100, pdf_to_text: 200 },
    }));
    expect(result.valid).toBe(true);
    if (!result.valid) return;
    expect(result.policy.allowedToolIds).toEqual(["ocr_image", "pdf_to_text"]);
    expect(result.policy.deniedCreatorIds).toEqual(["creator_b"]);
    expect(Object.keys(result.policy.toolDailyCapsCents)).toEqual(["ocr_image", "pdf_to_text"]);
    expect(result.policy.perPurchaseCapCents).toBe(2_000);
  });

  it("rejects unknown fields so a typo cannot silently drop a cap", () => {
    const typo = { ...policy(), dailyCapCent: 5 } as unknown;
    const result = validateBuyerPolicy(typo);
    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toMatch(/unknown field/);
    const decision = evaluateBuyerPolicy(typo, request(), usage());
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe("invalid_policy");
  });

  it("rejects malformed policies of every shape without throwing", () => {
    const bad: unknown[] = [
      null, undefined, 42, "policy", [], {},
      policy({ schemaVersion: 2 as 1 }),
      policy({ currency: "usd" }),
      policy({ currency: "USDD" }),
      policy({ dailyCapCents: -1 }),
      policy({ dailyCapCents: 1.5 }),
      policy({ dailyCapCents: Number.NaN }),
      policy({ dailyCapCents: Number.POSITIVE_INFINITY }),
      policy({ dailyCapCents: BUYER_POLICY_LIMITS.maxAmountCents + 1 }),
      policy({ perToolDailyCapCents: -100 }),
      policy({ validFromSeconds: DAY, validUntilSeconds: DAY }),
      policy({ validFromSeconds: DAY + 10, validUntilSeconds: DAY }),
      policy({
        validFromSeconds: DAY,
        validUntilSeconds: DAY + BUYER_POLICY_LIMITS.maxWindowSeconds + 1,
      }),
      policy({ allowedToolIds: ["ok_tool", "bad id!"] }),
      policy({ allowedToolIds: Array.from({ length: 257 }, (_, i) => `tool_${i}`) }),
      policy({ toolDailyCapsCents: { "Bad Id": 100 } }),
      policy({ toolDailyCapsCents: { pdf_to_text: 100, PDF_TO_TEXT: 200 } }),
      policy({ creatorDailyCapsCents: { constructor: 100 } }),
    ];
    for (const candidate of bad) {
      expect(validateBuyerPolicy(candidate).valid).toBe(false);
      expect(evaluateBuyerPolicy(candidate, request(), usage()).allowed).toBe(false);
    }
  });

  it("accepts a zero cap as an explicit block", () => {
    expect(validateBuyerPolicy(policy({ dailyCapCents: 0 })).valid).toBe(true);
    const decision = evaluateBuyerPolicy(
      policy({ dailyCapCents: 0 }), request(),
      usage({ totalSpentCents: 0, spentByToolCents: {}, spentByCreatorCents: {} }),
    );
    expect(decision.allowed).toBe(false);
    expect(decision.reasons).toContain("daily_cap_exceeded");
  });

  it("normalizes ids case-insensitively and rejects unsafe ids", () => {
    expect(normalizeBuyerPolicyId(" 0xABC123 ")).toBe("0xabc123");
    expect(normalizeBuyerPolicyId("pdf_to_text")).toBe("pdf_to_text");
    for (const bad of ["", " ", "-x", "a b", "a/b/c d", "__proto__", "constructor",
      "x".repeat(BUYER_POLICY_LIMITS.maxIdChars + 1), 42, null]) {
      expect(normalizeBuyerPolicyId(bad)).toBeNull();
    }
  });
});

describe("buyer policy evaluation", () => {
  it("allows a purchase inside every cap and reports headroom", () => {
    const decision = evaluateBuyerPolicy(policy(), request(), usage());
    expect(decision.allowed).toBe(true);
    expect(decision.reason).toBe("allowed");
    expect(decision.reasons).toEqual([]);
    expect(decision.dayStartSeconds).toBe(DAY);
    expect(decision.resetsAtSeconds).toBe(DAY + 86_400);
    expect(decision.effectiveCapsCents).toEqual({
      perPurchase: 2_000, toolDaily: 3_000, creatorDaily: 4_000, totalDaily: 10_000,
    });
    expect(decision.usageBeforeCents).toEqual({ tool: 700, creator: 900, total: 1_000 });
    expect(decision.remainingAfterCents).toEqual({
      perPurchase: 1_500, toolDaily: 1_800, creatorDaily: 2_600, totalDaily: 8_500,
    });
  });

  it("allows spend exactly at a cap and denies one cent over", () => {
    const atCap = evaluateBuyerPolicy(policy(), request({ amountCents: 2_000 }), usage({
      totalSpentCents: 8_000,
      spentByToolCents: { pdf_to_text: 1_000 },
      spentByCreatorCents: { creator_a: 2_000 },
    }));
    expect(atCap.allowed).toBe(true);
    expect(atCap.remainingAfterCents.totalDaily).toBe(0);

    const over = evaluateBuyerPolicy(policy(), request({ amountCents: 2_001 }), usage());
    expect(over.allowed).toBe(false);
    expect(over.reasons).toContain("per_purchase_cap_exceeded");
  });

  it("enforces per-tool, per-creator, and total daily caps independently", () => {
    const tool = evaluateBuyerPolicy(policy(), request(), usage({
      totalSpentCents: 2_600,
      spentByToolCents: { pdf_to_text: 2_600 },
      spentByCreatorCents: { creator_a: 2_600 },
    }));
    expect(tool.reasons).toEqual(["tool_daily_cap_exceeded"]);

    const creator = evaluateBuyerPolicy(policy(), request(), usage({
      totalSpentCents: 3_600,
      spentByToolCents: { pdf_to_text: 100 },
      spentByCreatorCents: { creator_a: 3_600 },
    }));
    expect(creator.reasons).toEqual(["creator_daily_cap_exceeded"]);

    const total = evaluateBuyerPolicy(policy(), request(), usage({
      totalSpentCents: 9_600,
      spentByToolCents: { pdf_to_text: 100 },
      spentByCreatorCents: { creator_a: 100 },
    }));
    expect(total.reasons).toEqual(["daily_cap_exceeded"]);
    expect(total.remainingAfterCents.totalDaily).toBe(0);
  });

  it("specific tool/creator caps override the defaults, up or down", () => {
    const raised = evaluateBuyerPolicy(
      policy({ toolDailyCapsCents: { pdf_to_text: 9_000 } }),
      request({ amountCents: 2_000 }),
      usage({
        totalSpentCents: 2_900,
        spentByToolCents: { pdf_to_text: 2_900 },
        spentByCreatorCents: { creator_a: 100 },
      }),
    );
    expect(raised.allowed).toBe(true);
    expect(raised.effectiveCapsCents.toolDaily).toBe(9_000);

    const lowered = evaluateBuyerPolicy(
      policy({ creatorDailyCapsCents: { CREATOR_A: 1_000 } }),
      request(),
      usage(),
    );
    expect(lowered.allowed).toBe(false);
    expect(lowered.reasons).toEqual(["creator_daily_cap_exceeded"]);
    expect(lowered.effectiveCapsCents.creatorDaily).toBe(1_000);
  });

  it("deny lists win over allow lists; empty allow list denies all", () => {
    const both = evaluateBuyerPolicy(policy({
      allowedToolIds: ["pdf_to_text"],
      deniedToolIds: ["PDF_TO_TEXT"],
      allowedCreatorIds: ["creator_a"],
      deniedCreatorIds: ["creator_a"],
    }), request(), usage());
    expect(both.allowed).toBe(false);
    expect(both.reasons).toEqual(["tool_denied", "creator_denied"]);

    const emptyAllow = evaluateBuyerPolicy(
      policy({ allowedToolIds: [], allowedCreatorIds: [] }), request(), usage());
    expect(emptyAllow.reasons).toEqual(["tool_not_allowed", "creator_not_allowed"]);

    const notListed = evaluateBuyerPolicy(
      policy({ allowedToolIds: ["ocr_image"] }), request(), usage());
    expect(notListed.reasons).toEqual(["tool_not_allowed"]);
  });

  it("enforces the policy window as [from, until)", () => {
    const p = policy({ validFromSeconds: AT, validUntilSeconds: AT + 3_600 });
    expect(evaluateBuyerPolicy(p, request(), usage()).allowed).toBe(true);
    const before = evaluateBuyerPolicy(p, request({ atSeconds: AT - 1 }),
      usage({ asOfSeconds: AT - 1 }));
    expect(before.reasons).toContain("policy_not_yet_valid");
    const atEnd = evaluateBuyerPolicy(p, request({ atSeconds: AT + 3_600 }),
      usage({ asOfSeconds: AT + 3_600 }));
    expect(atEnd.reasons).toContain("policy_expired");
  });

  it("denies currency mismatches in request or usage", () => {
    expect(evaluateBuyerPolicy(policy(), request({ currency: "EUR" }), usage()).reasons)
      .toEqual(["currency_mismatch"]);
    expect(evaluateBuyerPolicy(policy(), request(), usage({ currency: "EUR" })).reasons)
      .toEqual(["currency_mismatch"]);
  });

  it("fails closed on malformed requests", () => {
    const bad: unknown[] = [
      null, [], {}, request({ amountCents: 0 }), request({ amountCents: -5 }),
      request({ amountCents: 10.5 }), request({ amountCents: Number.NaN }),
      request({ toolId: "bad id" }), request({ creatorId: "" }),
      request({ atSeconds: -1 }), request({ atSeconds: AT + 0.5 }),
      { ...request(), extra: true },
    ];
    for (const candidate of bad) {
      const decision = evaluateBuyerPolicy(policy(), candidate, usage());
      expect(decision.allowed).toBe(false);
      expect(decision.reasons).toContain("invalid_request");
    }
  });

  it("fails closed on stale, future, wrong-day, or inconsistent usage", () => {
    const cases: BuyerSpendUsage[] = [
      usage({ dayStartSeconds: DAY - 86_400 }),
      usage({ dayStartSeconds: DAY + 60 }), // not a UTC midnight
      usage({ asOfSeconds: AT + 1 }), // from the future
      usage({ asOfSeconds: AT - 301 }), // older than the default snapshot age
      usage({ asOfSeconds: DAY - 60 }),
      usage({ totalSpentCents: -1 }),
      usage({ totalSpentCents: 100, spentByToolCents: { pdf_to_text: 700 } }),
      usage({ totalSpentCents: 100, spentByCreatorCents: { creator_a: 900 } }),
      usage({ spentByToolCents: { pdf_to_text: 600, ocr_image: 600 } }),
    ];
    for (const candidate of cases) {
      const decision = evaluateBuyerPolicy(policy(), request(), candidate);
      expect(decision.allowed).toBe(false);
      expect(decision.reasons).toContain("invalid_usage");
    }
    // A caller may explicitly accept an older snapshot.
    const older = evaluateBuyerPolicy(policy(), request(),
      usage({ asOfSeconds: AT - 3_600 }), { maxUsageAgeSeconds: 7_200 });
    expect(older.allowed).toBe(true);
    // But not with an out-of-bounds age option.
    const badOption = evaluateBuyerPolicy(policy(), request(), usage(),
      { maxUsageAgeSeconds: 999_999 });
    expect(badOption.allowed).toBe(false);
    expect(badOption.reasons).toContain("invalid_usage");
  });

  it("collects every applicable denial reason in precedence order", () => {
    const decision = evaluateBuyerPolicy(policy({
      deniedToolIds: ["pdf_to_text"],
      dailyCapCents: 100,
    }), request({ amountCents: 5_000, currency: "EUR" }), usage());
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe("currency_mismatch");
    expect(decision.reasons).toEqual([
      "currency_mismatch", "tool_denied",
      "per_purchase_cap_exceeded", "tool_daily_cap_exceeded",
      "creator_daily_cap_exceeded", "daily_cap_exceeded",
    ]);
  });

  it("is pure: inputs are not mutated", () => {
    const p = policy({ allowedToolIds: ["pdf_to_text"] });
    const r = request();
    const u = usage();
    const snapshot = JSON.stringify({ p, r, u });
    evaluateBuyerPolicy(p, r, u);
    expect(JSON.stringify({ p, r, u })).toBe(snapshot);
  });
});

describe("buyer spend usage helpers", () => {
  it("computes UTC day starts", () => {
    expect(utcDayStartSeconds(DAY)).toBe(DAY);
    expect(utcDayStartSeconds(DAY + 86_399)).toBe(DAY);
    expect(utcDayStartSeconds(DAY + 86_400)).toBe(DAY + 86_400);
  });

  it("builds empty usage and folds purchases into it", () => {
    const empty = emptyBuyerSpendUsage("USD", AT);
    expect(empty).toEqual({
      currency: "USD", dayStartSeconds: DAY, asOfSeconds: AT,
      totalSpentCents: 0, spentByToolCents: {}, spentByCreatorCents: {},
    });
    expect(emptyBuyerSpendUsage("usd", AT)).toBeNull();
    expect(emptyBuyerSpendUsage("USD", -1)).toBeNull();

    const afterOne = recordBuyerSpend(empty, request());
    expect(afterOne?.totalSpentCents).toBe(500);
    expect(afterOne?.spentByToolCents).toEqual({ pdf_to_text: 500 });
    const afterTwo = recordBuyerSpend(afterOne, request({
      toolId: "ocr_image", creatorId: "creator_b", amountCents: 250, atSeconds: AT + 60,
    }));
    expect(afterTwo?.totalSpentCents).toBe(750);
    expect(afterTwo?.spentByCreatorCents).toEqual({ creator_a: 500, creator_b: 250 });
    // The folded snapshot evaluates as fresh usage for the next purchase.
    const decision = evaluateBuyerPolicy(policy(), request({ atSeconds: AT + 120 }), afterTwo);
    expect(decision.allowed).toBe(true);
    expect(decision.usageBeforeCents?.total).toBe(750);
  });

  it("recordBuyerSpend returns null instead of guessing", () => {
    const empty = emptyBuyerSpendUsage("USD", AT)!;
    expect(recordBuyerSpend(empty, request({ currency: "EUR" }))).toBeNull();
    expect(recordBuyerSpend(empty, request({ atSeconds: DAY + 86_400 }))).toBeNull();
    expect(recordBuyerSpend(empty, request({ atSeconds: AT - 1 }))).toBeNull();
    expect(recordBuyerSpend(null, request())).toBeNull();
    expect(recordBuyerSpend(empty, null)).toBeNull();
    expect(recordBuyerSpend(
      usage({ totalSpentCents: BUYER_POLICY_LIMITS.maxUsageCents }), request(),
    )).toBeNull();
  });
});
