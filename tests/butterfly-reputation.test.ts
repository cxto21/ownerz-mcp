import { describe, expect, it } from "vitest";
import {
  BUTTERFLY_REPUTATION_LIMITS,
  computeButterflyReputation,
  type ButterflyReceiptEvidence,
} from "../src/butterfly-reputation";

const DAY = 86_400;
const NOW = 1_767_225_600 + 200 * DAY; // a fixed scoring instant
const SUBJECT = "creator_a";

let sequence = 0;
function receipt(
  overrides: Partial<ButterflyReceiptEvidence> = {},
): ButterflyReceiptEvidence {
  sequence += 1;
  return {
    receiptId: `rcpt_${sequence}`,
    subjectId: SUBJECT,
    buyerId: `buyer_${sequence}`,
    toolId: "pdf_to_text",
    amountCents: 1_000,
    currency: "USD",
    settledAtSeconds: NOW - DAY,
    status: "settled",
    signatureVerified: true,
    ...overrides,
  };
}

function score(receipts: unknown, overrides = {}) {
  return computeButterflyReputation(receipts, {
    subjectId: SUBJECT, nowSeconds: NOW, ...overrides,
  });
}

/** Many distinct buyers, repeat purchases spread over ~90 days. */
function strongHistory(buyers = 40, perBuyer = 3): ButterflyReceiptEvidence[] {
  const receipts: ButterflyReceiptEvidence[] = [];
  for (let b = 0; b < buyers; b += 1) {
    for (let k = 0; k < perBuyer; k += 1) {
      const ageDays = 1 + ((b * perBuyer + k) % 90);
      receipts.push(receipt({
        buyerId: `buyer_${b}`,
        toolId: `tool_${k}`,
        settledAtSeconds: NOW - ageDays * DAY,
      }));
    }
  }
  return receipts;
}

describe("butterfly reputation basics", () => {
  it("scores empty and malformed input as unrated zero, never throws", () => {
    for (const bad of [null, undefined, 42, "x", {}, [null], [42], [{}]]) {
      const result = score(bad);
      expect(result.score).toBe(0);
      expect(result.tier).toBe("unrated");
      expect(result.confidence).toBe(0);
    }
    expect(score([]).flags).toContain("no_settled_receipts");
    const badOptions = computeButterflyReputation([], {
      subjectId: "bad id!", nowSeconds: NOW,
    });
    expect(badOptions.score).toBe(0);
    expect(badOptions.flags).toContain("invalid_options");
    expect(score([], { halfLifeDays: 1 }).flags).toContain("invalid_options");
    expect(score([], { currency: "usd" }).flags).toContain("invalid_options");
  });

  it("rejects oversize evidence instead of truncating it", () => {
    const many = Array.from(
      { length: BUTTERFLY_REPUTATION_LIMITS.maxReceipts + 1 },
      () => receipt(),
    );
    const result = score(many);
    expect(result.score).toBe(0);
    expect(result.flags).toContain("too_many_receipts");
  });

  it("gives a strong, diverse, sustained history a trusted score", () => {
    const result = score(strongHistory());
    expect(result.score).toBeGreaterThanOrEqual(700);
    expect(result.score).toBeLessThanOrEqual(BUTTERFLY_REPUTATION_LIMITS.maxScore);
    expect(result.tier).toBe("trusted");
    expect(result.confidence).toBeGreaterThanOrEqual(0.7);
    expect(result.stats.distinctBuyers).toBe(40);
    expect(result.stats.validReceipts).toBe(120);
    expect(result.stats.activeDays).toBeGreaterThanOrEqual(30);
    expect(result.stats.grossSettledCents).toBe(120_000);
    const componentSum = result.components.volume + result.components.diversity
      + result.components.longevity + result.components.repeatBuyers
      - result.components.penalty;
    expect(Math.abs(componentSum - result.score)).toBeLessThanOrEqual(1);
  });

  it("is deterministic and independent of input order", () => {
    const history = strongHistory(12, 2);
    const forward = score(history);
    const reversed = score([...history].reverse());
    expect(reversed).toEqual(forward);
    expect(score(history)).toEqual(forward);
  });

  it("does not mutate its input", () => {
    const history = strongHistory(5, 2);
    const snapshot = JSON.stringify(history);
    score(history);
    expect(JSON.stringify(history)).toBe(snapshot);
  });
});

describe("butterfly reputation anti-Sybil bounds", () => {
  it("one buyer bursting volume in one day stays near zero", () => {
    const wash = Array.from({ length: 500 }, () => receipt({
      buyerId: "wash_buyer",
      settledAtSeconds: NOW - DAY,
    }));
    const result = score(wash);
    // Per-buyer-day weight cap binds: 500 receipts weigh at most 1.
    expect(result.stats.effectiveWeight).toBeLessThanOrEqual(1);
    expect(result.stats.distinctBuyers).toBe(1);
    expect(result.stats.buyerConcentration).toBe(1);
    expect(result.score).toBeLessThan(100);
    expect(result.tier).toBe("new");
    expect(result.flags).toContain("single_buyer");
  });

  it("one buyer spread over many days is still capped per buyer", () => {
    const wash = Array.from({ length: 90 }, (_, i) => receipt({
      buyerId: "wash_buyer",
      toolId: `tool_${i % 5}`,
      settledAtSeconds: NOW - (i + 1) * DAY,
    }));
    const result = score(wash);
    expect(result.stats.effectiveWeight)
      .toBeLessThanOrEqual(BUTTERFLY_REPUTATION_LIMITS.maxWeightPerBuyer);
    expect(result.score).toBeLessThan(200);
    expect(result.tier).toBe("new");
  });

  it("many dust-amount Sybil buyers earn little", () => {
    const sybil = Array.from({ length: 50 }, (_, i) => receipt({
      buyerId: `sybil_${i}`,
      amountCents: 1,
      settledAtSeconds: NOW - DAY,
    }));
    const result = score(sybil);
    expect(result.stats.distinctBuyers).toBe(50);
    expect(result.score).toBeLessThan(100);
    expect(result.tier).toBe("new");
  });

  it("amount weight saturates at the scoring cap", () => {
    const atCap = score([receipt({ amountCents: 1_000 })]);
    const whale = score([receipt({
      amountCents: BUTTERFLY_REPUTATION_LIMITS.maxAmountCents,
    })]);
    expect(whale.score).toBe(atCap.score);
    expect(whale.stats.effectiveWeight).toBe(atCap.stats.effectiveWeight);
    const dust = score([receipt({ amountCents: 1 })]);
    expect(dust.score).toBeLessThan(atCap.score);
  });

  it("excludes self-dealing, unsigned, future, and foreign receipts", () => {
    const result = score([
      receipt({ buyerId: SUBJECT }),
      receipt({ buyerId: "CREATOR_A" }), // self after normalization
      receipt({ signatureVerified: false }),
      receipt({ settledAtSeconds: NOW + DAY }),
      receipt({ subjectId: "creator_b" }),
      receipt({ currency: "EUR" }),
      receipt({ amountCents: 0 }),
      receipt({ amountCents: 10.5 }),
      receipt({ status: "pending" as "settled" }),
      receipt({ buyerId: "real_buyer" }),
    ]);
    expect(result.stats.validReceipts).toBe(1);
    expect(result.excluded.selfDealing).toBe(2);
    expect(result.excluded.unsigned).toBe(1);
    expect(result.excluded.future).toBe(1);
    expect(result.excluded.wrongSubject).toBe(1);
    expect(result.excluded.wrongCurrency).toBe(1);
    expect(result.excluded.invalid).toBe(3);
    expect(result.flags).toContain("self_dealing_excluded");
  });

  it("counts duplicate receipt ids once and drops conflicting copies", () => {
    const original = receipt({ receiptId: "rcpt_dup", buyerId: "buyer_1" });
    const duplicates = score([original, { ...original }, { ...original }]);
    expect(duplicates.stats.validReceipts).toBe(1);
    expect(duplicates.excluded.duplicate).toBe(2);
    expect(duplicates.score).toBe(score([original]).score);

    const conflict = score([
      receipt({ receiptId: "rcpt_conflict", buyerId: "buyer_1", amountCents: 100 }),
      receipt({ receiptId: "rcpt_conflict", buyerId: "buyer_2", amountCents: 1_000 }),
      receipt({ receiptId: "rcpt_ok", buyerId: "buyer_3" }),
    ]);
    expect(conflict.stats.validReceipts).toBe(1);
    expect(conflict.excluded.conflictingDuplicate).toBe(2);
    expect(conflict.flags).toContain("conflicting_duplicates_excluded");
  });

  it("spread-out activity beats the same volume in a single-day burst", () => {
    const burst = Array.from({ length: 20 }, (_, i) => receipt({
      buyerId: `buyer_${i}`, settledAtSeconds: NOW - DAY,
    }));
    const spread = Array.from({ length: 20 }, (_, i) => receipt({
      buyerId: `buyer_${i}`, settledAtSeconds: NOW - (1 + i * 4) * DAY,
    }));
    expect(score(spread).score).toBeGreaterThan(score(burst).score);
    expect(score(burst).flags).toContain("single_active_day");
  });

  it("repeat buyers on distinct days beat one-time buyers", () => {
    const oneTime = Array.from({ length: 20 }, (_, i) => receipt({
      buyerId: `buyer_${i}`, settledAtSeconds: NOW - (1 + i) * DAY,
    }));
    const repeat = Array.from({ length: 10 }, (_, i) => [
      receipt({ buyerId: `buyer_${i}`, settledAtSeconds: NOW - (1 + i) * DAY }),
      receipt({
        buyerId: `buyer_${i}`, toolId: "ocr_image",
        settledAtSeconds: NOW - (30 + i) * DAY,
      }),
    ]).flat();
    expect(score(repeat).components.repeatBuyers).toBeGreaterThan(0);
    expect(score(oneTime).components.repeatBuyers).toBe(0);
  });
});

describe("butterfly reputation decay and penalties", () => {
  it("older evidence decays; a shorter half-life decays faster", () => {
    const recent = strongHistory(10, 2);
    const old = recent.map((r) => ({
      ...r, settledAtSeconds: r.settledAtSeconds - 360 * DAY,
    }));
    expect(score(old).score).toBeLessThan(score(recent).score);
    expect(score(recent, { halfLifeDays: 30 }).score)
      .toBeLessThan(score(recent, { halfLifeDays: 365 }).score);
  });

  it("refunds and disputes subtract bounded penalty", () => {
    const clean = score(strongHistory(10, 2));
    const withRefunds = score([
      ...strongHistory(10, 2),
      ...Array.from({ length: 5 }, (_, i) => receipt({
        buyerId: `refunder_${i}`, status: "refunded",
      })),
    ]);
    const withDisputes = score([
      ...strongHistory(10, 2),
      ...Array.from({ length: 5 }, (_, i) => receipt({
        buyerId: `disputer_${i}`, status: "disputed",
      })),
    ]);
    expect(withRefunds.score).toBeLessThan(clean.score);
    expect(withDisputes.score).toBeLessThan(withRefunds.score);
    expect(withRefunds.components.penalty).toBeGreaterThan(0);
    expect(withDisputes.components.penalty).toBeLessThanOrEqual(300);
    expect(withRefunds.stats.refundedReceipts).toBe(5);
    expect(withDisputes.flags).toContain("disputes_present");
  });

  it("penalties alone cannot drive the score below zero", () => {
    const result = score([
      receipt({ buyerId: "buyer_1" }),
      ...Array.from({ length: 50 }, (_, i) => receipt({
        buyerId: `disputer_${i}`, status: "disputed",
      })),
    ]);
    expect(result.score).toBeGreaterThanOrEqual(0);
    expect(result.components.penalty).toBeLessThanOrEqual(300);
  });

  it("only refunds/disputes score zero but are still reported", () => {
    const result = score([
      receipt({ status: "refunded" }),
      receipt({ status: "disputed" }),
    ]);
    expect(result.score).toBe(0);
    expect(result.tier).toBe("unrated");
    expect(result.stats.refundedReceipts).toBe(1);
    expect(result.stats.disputedReceipts).toBe(1);
  });

  it("tiers require distinct buyers, not just points", () => {
    // Two buyers with maximum sustained weight cannot pass "new".
    const twoBuyers = [0, 1].flatMap((b) =>
      Array.from({ length: 30 }, (_, i) => receipt({
        buyerId: `buyer_${b}`,
        toolId: `tool_${i % 4}`,
        settledAtSeconds: NOW - (1 + i * 3) * DAY,
      })));
    const result = score(twoBuyers);
    expect(result.stats.distinctBuyers).toBe(2);
    expect(result.tier).toBe("new");
  });
});
