/**
 * Butterfly reputation: bounded, anti-Sybil scoring from settled signed
 * receipts. Pure functions only — no I/O, no clock reads, no signature
 * verification.
 *
 * Trust boundary: the caller must verify each receipt's signature
 * (Ed25519 and, where present, ML-DSA-44) and its settlement before
 * setting `signatureVerified: true` and `status: "settled"`. This module
 * trusts those two flags exactly as far as the caller earned them; it
 * never claims a receipt was verified by scoring it.
 *
 * Anti-Sybil design (wash trading must stay expensive and unrewarding):
 * - Duplicate receipt ids count once. Conflicting copies of one id (same
 *   id, different facts) are all excluded, so replay cannot pick the
 *   most flattering version.
 * - Self-dealing (buyer == subject) never counts.
 * - Amount weight saturates: a receipt's weight grows with the square
 *   root of its amount and stops growing at the scoring amount cap, so
 *   one large wash payment cannot buy the score.
 * - Weight is capped per buyer, per buyer+tool pair, and per buyer per
 *   UTC day. Splitting volume across receipts from one buyer, or bursting
 *   it into one day, hits those caps instead of multiplying the score.
 * - Diversity counts "qualified buyer equivalents": each buyer contributes
 *   a saturating amount, so many one-cent Sybil buyers contribute far
 *   less than the same count of real buyers, and a single buyer cannot
 *   supply diversity at all.
 * - Longevity rewards activity spread over distinct days and calendar
 *   span; recency decay (configurable half-life) lets stale reputation
 *   fade instead of being banked forever.
 * - Refunded and disputed receipts subtract bounded penalty weight.
 * - The score is an integer in [0, 1000]. Tiers additionally require
 *   distinct-buyer, active-day, and confidence thresholds, so no single
 *   dimension can reach a high tier alone.
 *
 * Determinism: receipts are processed in (settledAtSeconds, receiptId)
 * order regardless of input order, and `nowSeconds` is supplied by the
 * caller. The same evidence always produces the same score.
 */

export const BUTTERFLY_REPUTATION_LIMITS = {
  maxScore: 1_000,
  /** Receipts beyond this bound make the whole input invalid (score 0),
   *  never silently truncated. */
  maxReceipts: 10_000,
  maxIdChars: 128,
  /** Amounts above this many cents add no further weight. */
  scoringAmountCapCents: 1_000,
  maxAmountCents: 100_000_000,
  /** Weight caps, in receipt-weight units (one full-weight receipt = 1). */
  maxWeightPerBuyer: 3,
  maxWeightPerBuyerTool: 2,
  maxWeightPerBuyerDay: 1,
  defaultHalfLifeDays: 180,
  minHalfLifeDays: 7,
  maxHalfLifeDays: 730,
  maxTimestampSeconds: 4_102_444_800,
} as const;

export type ButterflyReceiptStatus = "settled" | "refunded" | "disputed";

/** One receipt as evidence. Extra fields from a real signed payload are
 *  ignored; the fields below are the ones scoring depends on. */
export interface ButterflyReceiptEvidence {
  receiptId: string;
  /** The creator/agent being scored. */
  subjectId: string;
  buyerId: string;
  toolId?: string | null;
  amountCents: number;
  currency: string;
  settledAtSeconds: number;
  status: ButterflyReceiptStatus;
  /** Set only after the caller verified the receipt signature. */
  signatureVerified: boolean;
}

export interface ButterflyReputationOptions {
  subjectId: string;
  /** Scoring time, unix seconds. Supplied by the caller; never read here. */
  nowSeconds: number;
  currency?: string;
  halfLifeDays?: number;
}

export type ButterflyReputationTier =
  | "unrated" | "new" | "emerging" | "established" | "trusted";

export interface ButterflyReputation {
  subjectId: string | null;
  /** Integer in [0, 1000]. */
  score: number;
  tier: ButterflyReputationTier;
  /** Evidence strength in [0, 1], independent of whether it is positive. */
  confidence: number;
  components: {
    volume: number;
    diversity: number;
    longevity: number;
    repeatBuyers: number;
    /** Points subtracted for refunds/disputes, as a positive number. */
    penalty: number;
  };
  stats: {
    validReceipts: number;
    distinctBuyers: number;
    distinctTools: number;
    activeDays: number;
    firstSettledAtSeconds: number | null;
    lastSettledAtSeconds: number | null;
    grossSettledCents: number;
    refundedReceipts: number;
    disputedReceipts: number;
    /** Total capped, decayed receipt weight behind the score. */
    effectiveWeight: number;
    /** Saturating per-buyer diversity measure (see module header). */
    qualifiedBuyers: number;
    /** Herfindahl concentration of buyer weight in [0, 1]; 1 = one buyer. */
    buyerConcentration: number;
  };
  excluded: {
    invalid: number;
    duplicate: number;
    conflictingDuplicate: number;
    selfDealing: number;
    future: number;
    wrongSubject: number;
    wrongCurrency: number;
    unsigned: number;
  };
  /** Stable, content-free flags explaining a weak or capped score. */
  flags: string[];
}

const RESERVED_IDS = new Set(["__proto__", "constructor", "prototype"]);
const ID_PATTERN = /^[a-z0-9][a-z0-9._:@/-]*$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;

function normalizeId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const id = value.trim().toLowerCase();
  if (!id || id.length > BUTTERFLY_REPUTATION_LIMITS.maxIdChars) return null;
  if (RESERVED_IDS.has(id) || !ID_PATTERN.test(id)) return null;
  return id;
}

function validTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value)
    && value >= 0 && value <= BUTTERFLY_REPUTATION_LIMITS.maxTimestampSeconds;
}

const round2 = (value: number) => Math.round(value * 100) / 100;
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

interface ValidReceipt {
  receiptId: string;
  subjectId: string;
  buyerId: string;
  toolId: string | null;
  amountCents: number;
  currency: string;
  settledAtSeconds: number;
  status: ButterflyReceiptStatus;
}

function emptyResult(
  subjectId: string | null, flags: string[],
  excluded: ButterflyReputation["excluded"],
): ButterflyReputation {
  return {
    subjectId,
    score: 0,
    tier: "unrated",
    confidence: 0,
    components: { volume: 0, diversity: 0, longevity: 0, repeatBuyers: 0, penalty: 0 },
    stats: {
      validReceipts: 0, distinctBuyers: 0, distinctTools: 0, activeDays: 0,
      firstSettledAtSeconds: null, lastSettledAtSeconds: null,
      grossSettledCents: 0, refundedReceipts: 0, disputedReceipts: 0,
      effectiveWeight: 0, qualifiedBuyers: 0, buyerConcentration: 0,
    },
    excluded,
    flags,
  };
}

function zeroExcluded(): ButterflyReputation["excluded"] {
  return {
    invalid: 0, duplicate: 0, conflictingDuplicate: 0, selfDealing: 0,
    future: 0, wrongSubject: 0, wrongCurrency: 0, unsigned: 0,
  };
}

/**
 * Score one subject from receipt evidence. Total and pure: malformed
 * input yields score 0 / "unrated" with flags, never an exception and
 * never a positive score.
 */
export function computeButterflyReputation(
  receipts: unknown,
  options: ButterflyReputationOptions,
): ButterflyReputation {
  const excluded = zeroExcluded();
  const subjectId = isRecordLike(options) ? normalizeId(options.subjectId) : null;
  const nowSeconds = isRecordLike(options) ? options.nowSeconds : null;
  const currency = isRecordLike(options) && options.currency !== undefined
    ? options.currency : "USD";
  const halfLifeDays = isRecordLike(options) && options.halfLifeDays !== undefined
    ? options.halfLifeDays : BUTTERFLY_REPUTATION_LIMITS.defaultHalfLifeDays;

  if (!subjectId || !validTimestamp(nowSeconds)
      || typeof currency !== "string" || !CURRENCY_PATTERN.test(currency)
      || typeof halfLifeDays !== "number" || !Number.isFinite(halfLifeDays)
      || halfLifeDays < BUTTERFLY_REPUTATION_LIMITS.minHalfLifeDays
      || halfLifeDays > BUTTERFLY_REPUTATION_LIMITS.maxHalfLifeDays) {
    return emptyResult(subjectId, ["invalid_options"], excluded);
  }
  if (!Array.isArray(receipts)) {
    return emptyResult(subjectId, ["invalid_input"], excluded);
  }
  if (receipts.length > BUTTERFLY_REPUTATION_LIMITS.maxReceipts) {
    return emptyResult(subjectId, ["too_many_receipts"], excluded);
  }

  // Validate and classify each receipt. Exclusion reasons are checked in
  // a fixed order so counts are stable: shape, subject, currency,
  // signature, self-dealing, future.
  const candidates: ValidReceipt[] = [];
  for (const raw of receipts) {
    if (!isRecordLike(raw)) {
      excluded.invalid += 1;
      continue;
    }
    const receiptId = normalizeId(raw.receiptId);
    const receiptSubject = normalizeId(raw.subjectId);
    const buyerId = normalizeId(raw.buyerId);
    const toolId = raw.toolId === undefined || raw.toolId === null
      ? null : normalizeId(raw.toolId);
    const amount = raw.amountCents;
    const status = raw.status;
    if (!receiptId || !receiptSubject || !buyerId
        || (raw.toolId !== undefined && raw.toolId !== null && !toolId)
        || typeof amount !== "number" || !Number.isSafeInteger(amount)
        || amount <= 0 || amount > BUTTERFLY_REPUTATION_LIMITS.maxAmountCents
        || typeof raw.currency !== "string" || !CURRENCY_PATTERN.test(raw.currency)
        || !validTimestamp(raw.settledAtSeconds)
        || (status !== "settled" && status !== "refunded" && status !== "disputed")
        || typeof raw.signatureVerified !== "boolean") {
      excluded.invalid += 1;
      continue;
    }
    if (receiptSubject !== subjectId) {
      excluded.wrongSubject += 1;
      continue;
    }
    if (raw.currency !== currency) {
      excluded.wrongCurrency += 1;
      continue;
    }
    if (!raw.signatureVerified) {
      excluded.unsigned += 1;
      continue;
    }
    if (buyerId === subjectId) {
      excluded.selfDealing += 1;
      continue;
    }
    if (raw.settledAtSeconds > nowSeconds) {
      excluded.future += 1;
      continue;
    }
    candidates.push({
      receiptId,
      subjectId: receiptSubject,
      buyerId,
      toolId,
      amountCents: amount,
      currency: raw.currency,
      settledAtSeconds: raw.settledAtSeconds,
      status,
    });
  }

  // Dedupe by receipt id. Identical copies count once; conflicting
  // copies are all excluded so neither version can be cherry-picked.
  const byId = new Map<string, ValidReceipt[]>();
  for (const receipt of candidates) {
    const group = byId.get(receipt.receiptId);
    if (group) group.push(receipt);
    else byId.set(receipt.receiptId, [receipt]);
  }
  const unique: ValidReceipt[] = [];
  for (const group of byId.values()) {
    const first = group[0]!;
    const identical = group.every((r) =>
      r.subjectId === first.subjectId && r.buyerId === first.buyerId
      && r.toolId === first.toolId && r.amountCents === first.amountCents
      && r.currency === first.currency
      && r.settledAtSeconds === first.settledAtSeconds && r.status === first.status);
    if (!identical) {
      excluded.conflictingDuplicate += group.length;
      continue;
    }
    excluded.duplicate += group.length - 1;
    unique.push(first);
  }
  unique.sort((a, b) =>
    a.settledAtSeconds - b.settledAtSeconds
    || (a.receiptId < b.receiptId ? -1 : a.receiptId > b.receiptId ? 1 : 0));

  const settled = unique.filter((r) => r.status === "settled");
  const refunded = unique.filter((r) => r.status === "refunded");
  const disputed = unique.filter((r) => r.status === "disputed");
  if (!settled.length) {
    const result = emptyResult(subjectId, ["no_settled_receipts"], excluded);
    result.stats.refundedReceipts = refunded.length;
    result.stats.disputedReceipts = disputed.length;
    return result;
  }

  const halfLifeSeconds = halfLifeDays * 86_400;
  const rawWeight = (receipt: ValidReceipt) => {
    const amountFactor = 0.02 + 0.98 * Math.sqrt(
      Math.min(receipt.amountCents, BUTTERFLY_REPUTATION_LIMITS.scoringAmountCapCents)
        / BUTTERFLY_REPUTATION_LIMITS.scoringAmountCapCents,
    );
    const ageSeconds = nowSeconds - receipt.settledAtSeconds;
    return amountFactor * Math.pow(0.5, ageSeconds / halfLifeSeconds);
  };

  // Apply the anti-Sybil weight caps in deterministic chronological
  // order: per buyer, per buyer+tool, per buyer per UTC day.
  const buyerWeight = new Map<string, number>();
  const buyerToolWeight = new Map<string, number>();
  const buyerDayWeight = new Map<string, number>();
  const buyerDays = new Map<string, Set<number>>();
  const activeDaySet = new Set<number>();
  const toolSet = new Set<string>();
  let effectiveWeight = 0;
  let grossSettledCents = 0;
  for (const receipt of settled) {
    grossSettledCents += receipt.amountCents;
    if (receipt.toolId) toolSet.add(receipt.toolId);
    const day = Math.floor(receipt.settledAtSeconds / 86_400);
    activeDaySet.add(day);
    const days = buyerDays.get(receipt.buyerId) ?? new Set<number>();
    days.add(day);
    buyerDays.set(receipt.buyerId, days);

    const toolKey = receipt.toolId ? `${receipt.buyerId}\n${receipt.toolId}` : null;
    const dayKey = `${receipt.buyerId}\n${day}`;
    let weight = rawWeight(receipt);
    weight = Math.min(weight,
      BUTTERFLY_REPUTATION_LIMITS.maxWeightPerBuyer - (buyerWeight.get(receipt.buyerId) ?? 0));
    if (toolKey) {
      weight = Math.min(weight,
        BUTTERFLY_REPUTATION_LIMITS.maxWeightPerBuyerTool - (buyerToolWeight.get(toolKey) ?? 0));
    }
    weight = Math.min(weight,
      BUTTERFLY_REPUTATION_LIMITS.maxWeightPerBuyerDay - (buyerDayWeight.get(dayKey) ?? 0));
    weight = Math.max(0, weight);
    if (weight <= 0) continue;
    buyerWeight.set(receipt.buyerId, (buyerWeight.get(receipt.buyerId) ?? 0) + weight);
    if (toolKey) buyerToolWeight.set(toolKey, (buyerToolWeight.get(toolKey) ?? 0) + weight);
    buyerDayWeight.set(dayKey, (buyerDayWeight.get(dayKey) ?? 0) + weight);
    effectiveWeight += weight;
  }

  const buyerWeights = [...buyerWeight.values()];
  // Quadratic near zero: a buyer with only dust-weight receipts barely
  // counts toward diversity, while a buyer near the weight cap counts
  // almost fully. This is what makes cheap Sybil buyers unrewarding.
  const qualifiedBuyers = buyerWeights.reduce(
    (acc, weight) => acc + (weight * weight) / (weight + 0.5), 0);
  const buyerConcentration = effectiveWeight > 0
    ? buyerWeights.reduce((acc, weight) => {
        const share = weight / effectiveWeight;
        return acc + share * share;
      }, 0)
    : 0;
  const repeatWeight = [...buyerWeight.entries()]
    .filter(([buyerId]) => (buyerDays.get(buyerId)?.size ?? 0) >= 2)
    .reduce((acc, [, weight]) => acc + weight, 0);
  const firstSettledAtSeconds = settled[0]!.settledAtSeconds;
  const lastSettledAtSeconds = settled[settled.length - 1]!.settledAtSeconds;
  const spanDays = (lastSettledAtSeconds - firstSettledAtSeconds) / 86_400;

  // Concentration-adjusted diversity: a single buyer (concentration 1)
  // supplies no diversity, longevity, or repeat-buyer credit at all, no
  // matter how long or how often they buy. Breadth must be real.
  const adjustedQualifiedBuyers = qualifiedBuyers * (1 - buyerConcentration);
  const volume = 350 * (1 - Math.exp(-effectiveWeight / 20));
  const diversity = 300 * (1 - Math.exp(-adjustedQualifiedBuyers / 6));
  const longevity = 200 * (
    0.6 * (1 - Math.exp(-activeDaySet.size / 12))
    + 0.4 * Math.min(1, spanDays / 90)
  ) * (1 - Math.exp(-adjustedQualifiedBuyers / 3));
  const repeatBuyers = effectiveWeight > 0
    ? 150 * (repeatWeight / effectiveWeight)
      * (1 - Math.exp(-adjustedQualifiedBuyers / 4))
    : 0;

  // Refunds and disputes subtract bounded penalty weight. Disputes weigh
  // double; neither can subtract more than 300 points.
  const penaltyWeight = refunded.reduce((acc, r) => acc + rawWeight(r), 0)
    + 2 * disputed.reduce((acc, r) => acc + rawWeight(r), 0);
  const penalty = penaltyWeight > 0
    ? Math.min(300, 400 * (penaltyWeight / (effectiveWeight + penaltyWeight + 1)))
    : 0;

  const rawScore = volume + diversity + longevity + repeatBuyers - penalty;
  const score = Math.min(
    BUTTERFLY_REPUTATION_LIMITS.maxScore,
    Math.max(0, Math.round(rawScore)),
  );
  const confidence = round2(clamp01(
    1 - Math.exp(-(adjustedQualifiedBuyers / 5 + effectiveWeight / 30
      + (activeDaySet.size / 20) * (1 - buyerConcentration))),
  ));

  // Factual distinct-buyer count over settled receipts; the score and
  // tier gates still depend on capped weight, so dust buyers counted
  // here cannot lift a tier without real weight behind them.
  const distinctBuyers = new Set(settled.map((r) => r.buyerId)).size;
  let tier: ButterflyReputationTier = "new";
  if (score >= 700 && distinctBuyers >= 20 && activeDaySet.size >= 30 && confidence >= 0.7) {
    tier = "trusted";
  } else if (score >= 400 && distinctBuyers >= 8 && activeDaySet.size >= 7) {
    tier = "established";
  } else if (score >= 150 && distinctBuyers >= 3) {
    tier = "emerging";
  }

  const flags: string[] = [];
  if (distinctBuyers <= 1) flags.push("single_buyer");
  else if (buyerConcentration >= 0.5) flags.push("buyer_concentration");
  if (activeDaySet.size <= 1) flags.push("single_active_day");
  if (excluded.selfDealing > 0) flags.push("self_dealing_excluded");
  if (excluded.conflictingDuplicate > 0) flags.push("conflicting_duplicates_excluded");
  if (refunded.length > 0) flags.push("refunds_present");
  if (disputed.length > 0) flags.push("disputes_present");
  if (confidence < 0.3) flags.push("low_confidence");

  return {
    subjectId,
    score,
    tier,
    confidence,
    components: {
      volume: round2(volume),
      diversity: round2(diversity),
      longevity: round2(longevity),
      repeatBuyers: round2(repeatBuyers),
      penalty: round2(penalty),
    },
    stats: {
      validReceipts: settled.length,
      distinctBuyers,
      distinctTools: toolSet.size,
      activeDays: activeDaySet.size,
      firstSettledAtSeconds,
      lastSettledAtSeconds,
      grossSettledCents,
      refundedReceipts: refunded.length,
      disputedReceipts: disputed.length,
      effectiveWeight: round2(effectiveWeight),
      qualifiedBuyers: round2(qualifiedBuyers),
      buyerConcentration: round2(buyerConcentration),
    },
    excluded,
    flags,
  };
}

function isRecordLike(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
