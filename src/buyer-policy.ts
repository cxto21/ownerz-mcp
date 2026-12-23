/**
 * Buyer policy: pure, fail-closed spending guard for agent purchases.
 *
 * A buyer (or an agent acting for one) declares caps and allow/deny lists
 * once; every purchase is evaluated against that policy plus a usage
 * snapshot for the current UTC day before any money moves. This module
 * performs no I/O and reads no clock: the caller supplies the request time
 * and a fresh usage snapshot, so decisions are deterministic and testable.
 *
 * Fail-closed rules:
 * - A missing, malformed, or partially understood policy denies. Unknown
 *   fields deny too, so a typo such as `dailyCapCent` can never silently
 *   drop a cap the buyer meant to set.
 * - Amounts and caps are integer cents. Floats, negatives, NaN, and
 *   unsafe integers deny. A cap of exactly 0 is valid and blocks.
 * - Deny lists win over allow lists. A present-but-empty allow list
 *   denies everything in that dimension; omit the field to leave the
 *   dimension unrestricted (caps still apply).
 * - The policy window is [validFromSeconds, validUntilSeconds). A request
 *   outside it denies, as does a usage snapshot for the wrong UTC day,
 *   from the future, or older than the allowed snapshot age.
 * - Usage must be internally consistent (per-tool and per-creator sums
 *   cannot exceed the reported total). Inconsistent usage denies rather
 *   than being trusted at face value.
 *
 * Cap semantics: `dailyCapCents` bounds total spend per UTC day.
 * `perToolDailyCapCents` / `perCreatorDailyCapCents` are defaults for any
 * single tool / creator per UTC day; an entry in `toolDailyCapsCents` /
 * `creatorDailyCapsCents` overrides the default for that id (it may raise
 * or lower it, so specific entries are explicit exceptions).
 * `perPurchaseCapCents` bounds any single purchase. Every configured cap
 * must pass; the tightest one binds.
 */

export const BUYER_POLICY_LIMITS = {
  /** Largest single amount or cap, in cents (USD 1,000,000). */
  maxAmountCents: 100_000_000,
  /** Largest reported daily usage total, in cents. */
  maxUsageCents: 1_000_000_000_000,
  maxListEntries: 256,
  maxCapEntries: 256,
  maxIdChars: 128,
  /** Longest policy window: five leap years. */
  maxWindowSeconds: 5 * 366 * 86_400,
  /** Latest accepted unix-second timestamp (2100-01-01T00:00:00Z). */
  maxTimestampSeconds: 4_102_444_800,
  defaultMaxUsageAgeSeconds: 300,
  maxUsageAgeSeconds: 86_400,
} as const;

export interface BuyerPolicy {
  schemaVersion: 1;
  /** ISO-4217-style code, uppercase, e.g. "USD". Amounts are its cents. */
  currency: string;
  validFromSeconds: number;
  validUntilSeconds: number;
  dailyCapCents: number;
  perPurchaseCapCents?: number;
  perToolDailyCapCents?: number;
  perCreatorDailyCapCents?: number;
  toolDailyCapsCents?: Readonly<Record<string, number>>;
  creatorDailyCapsCents?: Readonly<Record<string, number>>;
  allowedToolIds?: readonly string[];
  deniedToolIds?: readonly string[];
  allowedCreatorIds?: readonly string[];
  deniedCreatorIds?: readonly string[];
}

/** Policy after validation: ids normalized, lists deduplicated and sorted. */
export interface NormalizedBuyerPolicy {
  schemaVersion: 1;
  currency: string;
  validFromSeconds: number;
  validUntilSeconds: number;
  dailyCapCents: number;
  perPurchaseCapCents: number | null;
  perToolDailyCapCents: number | null;
  perCreatorDailyCapCents: number | null;
  toolDailyCapsCents: Readonly<Record<string, number>>;
  creatorDailyCapsCents: Readonly<Record<string, number>>;
  allowedToolIds: readonly string[] | null;
  deniedToolIds: readonly string[];
  allowedCreatorIds: readonly string[] | null;
  deniedCreatorIds: readonly string[];
}

export interface BuyerPurchaseRequest {
  toolId: string;
  creatorId: string;
  amountCents: number;
  currency: string;
  /** Request time, unix seconds. Supplied by the caller; never read here. */
  atSeconds: number;
}

/** Spend already settled or reserved in one UTC day. Maps are complete
 *  for the day, not top-N samples, so consistency can be checked. */
export interface BuyerSpendUsage {
  currency: string;
  dayStartSeconds: number;
  asOfSeconds: number;
  totalSpentCents: number;
  spentByToolCents?: Readonly<Record<string, number>>;
  spentByCreatorCents?: Readonly<Record<string, number>>;
}

export type BuyerPolicyReason =
  | "invalid_policy"
  | "invalid_request"
  | "invalid_usage"
  | "currency_mismatch"
  | "policy_not_yet_valid"
  | "policy_expired"
  | "tool_denied"
  | "creator_denied"
  | "tool_not_allowed"
  | "creator_not_allowed"
  | "per_purchase_cap_exceeded"
  | "tool_daily_cap_exceeded"
  | "creator_daily_cap_exceeded"
  | "daily_cap_exceeded";

export interface BuyerPolicyDecision {
  allowed: boolean;
  /** "allowed", or the first (highest-precedence) denial reason. */
  reason: BuyerPolicyReason | "allowed";
  /** Every denial reason that applies, in precedence order. */
  reasons: BuyerPolicyReason[];
  /** Bounded, content-free validation errors for invalid inputs. */
  errors: string[];
  dayStartSeconds: number | null;
  /** When the daily caps reset (next UTC midnight), if computable. */
  resetsAtSeconds: number | null;
  effectiveCapsCents: {
    perPurchase: number | null;
    toolDaily: number | null;
    creatorDaily: number | null;
    totalDaily: number | null;
  };
  usageBeforeCents: { tool: number; creator: number; total: number } | null;
  /** Headroom left after this purchase, clamped at 0 per dimension. */
  remainingAfterCents: {
    perPurchase: number | null;
    toolDaily: number | null;
    creatorDaily: number | null;
    totalDaily: number | null;
  };
}

export type BuyerPolicyValidation =
  | { valid: true; policy: NormalizedBuyerPolicy; errors: [] }
  | { valid: false; policy: null; errors: string[] };

const POLICY_KEYS = new Set([
  "schemaVersion", "currency", "validFromSeconds", "validUntilSeconds",
  "dailyCapCents", "perPurchaseCapCents", "perToolDailyCapCents",
  "perCreatorDailyCapCents", "toolDailyCapsCents", "creatorDailyCapsCents",
  "allowedToolIds", "deniedToolIds", "allowedCreatorIds", "deniedCreatorIds",
]);
const REQUEST_KEYS = new Set(["toolId", "creatorId", "amountCents", "currency", "atSeconds"]);
const USAGE_KEYS = new Set([
  "currency", "dayStartSeconds", "asOfSeconds", "totalSpentCents",
  "spentByToolCents", "spentByCreatorCents",
]);
const RESERVED_IDS = new Set(["__proto__", "constructor", "prototype"]);
const ID_PATTERN = /^[a-z0-9][a-z0-9._:@/-]*$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unknownKeys(
  value: Record<string, unknown>, allowed: Set<string>, label: string, errors: string[],
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) errors.push(`${label} has unknown field "${key.slice(0, 64)}"`);
    if (errors.length >= 16) return;
  }
}

/** Normalize an id (trim + lowercase) or return null when it is not a
 *  bounded, safe identifier. Tool ids, creator ids, and wallet addresses
 *  are all case-insensitive for policy purposes. */
export function normalizeBuyerPolicyId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const id = value.trim().toLowerCase();
  if (!id || id.length > BUYER_POLICY_LIMITS.maxIdChars) return null;
  if (RESERVED_IDS.has(id) || !ID_PATTERN.test(id)) return null;
  return id;
}

function validTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value)
    && value >= 0 && value <= BUYER_POLICY_LIMITS.maxTimestampSeconds;
}

function validCap(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value)
    && value >= 0 && value <= BUYER_POLICY_LIMITS.maxAmountCents;
}

function optionalCap(
  value: unknown, label: string, errors: string[],
): number | null {
  if (value === undefined) return null;
  if (!validCap(value)) {
    errors.push(`${label} must be an integer between 0 and ${BUYER_POLICY_LIMITS.maxAmountCents} cents`);
    return null;
  }
  return value;
}

function capRecord(
  value: unknown, label: string, errors: string[],
): Record<string, number> {
  const out: Record<string, number> = {};
  if (value === undefined) return out;
  if (!isRecord(value)) {
    errors.push(`${label} must be an object mapping ids to caps in cents`);
    return out;
  }
  const entries = Object.entries(value);
  if (entries.length > BUYER_POLICY_LIMITS.maxCapEntries) {
    errors.push(`${label} has more than ${BUYER_POLICY_LIMITS.maxCapEntries} entries`);
    return out;
  }
  for (const [rawId, cap] of entries) {
    const id = normalizeBuyerPolicyId(rawId);
    if (!id) {
      errors.push(`${label} has an invalid id`);
      continue;
    }
    if (Object.hasOwn(out, id)) {
      errors.push(`${label} repeats id "${id}" after normalization`);
      continue;
    }
    if (!validCap(cap)) {
      errors.push(`${label}["${id}"] must be an integer between 0 and ${BUYER_POLICY_LIMITS.maxAmountCents} cents`);
      continue;
    }
    out[id] = cap;
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
}

function idList(
  value: unknown, label: string, errors: string[], present: boolean,
): string[] | null {
  if (!present || value === undefined) return null;
  if (!Array.isArray(value)) {
    errors.push(`${label} must be an array of ids`);
    return null;
  }
  if (value.length > BUYER_POLICY_LIMITS.maxListEntries) {
    errors.push(`${label} has more than ${BUYER_POLICY_LIMITS.maxListEntries} entries`);
    return null;
  }
  const ids = new Set<string>();
  for (const entry of value) {
    const id = normalizeBuyerPolicyId(entry);
    if (!id) {
      errors.push(`${label} contains an invalid id`);
      continue;
    }
    ids.add(id);
  }
  return [...ids].sort();
}

/** UTC midnight at or before a unix-second timestamp. */
export function utcDayStartSeconds(atSeconds: number): number {
  return Math.floor(atSeconds / 86_400) * 86_400;
}

/** Validate and normalize a buyer policy. Never throws; an invalid policy
 *  is reported, and evaluation denies on it. */
export function validateBuyerPolicy(policy: unknown): BuyerPolicyValidation {
  const errors: string[] = [];
  if (!isRecord(policy)) return { valid: false, policy: null, errors: ["policy must be an object"] };
  unknownKeys(policy, POLICY_KEYS, "policy", errors);

  if (policy.schemaVersion !== 1) errors.push("policy.schemaVersion must be 1");
  const currency = typeof policy.currency === "string" ? policy.currency : "";
  if (!CURRENCY_PATTERN.test(currency)) errors.push("policy.currency must be a 3-letter uppercase code");

  const validFrom = policy.validFromSeconds;
  const validUntil = policy.validUntilSeconds;
  if (!validTimestamp(validFrom)) errors.push("policy.validFromSeconds must be a unix-second timestamp");
  if (!validTimestamp(validUntil)) errors.push("policy.validUntilSeconds must be a unix-second timestamp");
  if (validTimestamp(validFrom) && validTimestamp(validUntil)) {
    if (validUntil <= validFrom) errors.push("policy window must end after it starts");
    else if (validUntil - validFrom > BUYER_POLICY_LIMITS.maxWindowSeconds) {
      errors.push("policy window is longer than the maximum allowed window");
    }
  }

  if (!validCap(policy.dailyCapCents)) {
    errors.push(`policy.dailyCapCents must be an integer between 0 and ${BUYER_POLICY_LIMITS.maxAmountCents} cents`);
  }
  const normalized: NormalizedBuyerPolicy = {
    schemaVersion: 1,
    currency,
    validFromSeconds: validTimestamp(validFrom) ? validFrom : 0,
    validUntilSeconds: validTimestamp(validUntil) ? validUntil : 0,
    dailyCapCents: validCap(policy.dailyCapCents) ? policy.dailyCapCents : 0,
    perPurchaseCapCents: optionalCap(policy.perPurchaseCapCents, "policy.perPurchaseCapCents", errors),
    perToolDailyCapCents: optionalCap(policy.perToolDailyCapCents, "policy.perToolDailyCapCents", errors),
    perCreatorDailyCapCents: optionalCap(policy.perCreatorDailyCapCents, "policy.perCreatorDailyCapCents", errors),
    toolDailyCapsCents: capRecord(policy.toolDailyCapsCents, "policy.toolDailyCapsCents", errors),
    creatorDailyCapsCents: capRecord(policy.creatorDailyCapsCents, "policy.creatorDailyCapsCents", errors),
    allowedToolIds: idList(policy.allowedToolIds, "policy.allowedToolIds", errors, "allowedToolIds" in policy),
    deniedToolIds: idList(policy.deniedToolIds, "policy.deniedToolIds", errors, "deniedToolIds" in policy) ?? [],
    allowedCreatorIds: idList(policy.allowedCreatorIds, "policy.allowedCreatorIds", errors, "allowedCreatorIds" in policy),
    deniedCreatorIds: idList(policy.deniedCreatorIds, "policy.deniedCreatorIds", errors, "deniedCreatorIds" in policy) ?? [],
  };
  if (errors.length) return { valid: false, policy: null, errors: errors.slice(0, 16) };
  return { valid: true, policy: normalized, errors: [] };
}

interface NormalizedRequest {
  toolId: string;
  creatorId: string;
  amountCents: number;
  currency: string;
  atSeconds: number;
}

function validateRequest(request: unknown, errors: string[]): NormalizedRequest | null {
  if (!isRecord(request)) {
    errors.push("request must be an object");
    return null;
  }
  unknownKeys(request, REQUEST_KEYS, "request", errors);
  const toolId = normalizeBuyerPolicyId(request.toolId);
  const creatorId = normalizeBuyerPolicyId(request.creatorId);
  if (!toolId) errors.push("request.toolId is not a valid id");
  if (!creatorId) errors.push("request.creatorId is not a valid id");
  const amount = request.amountCents;
  if (typeof amount !== "number" || !Number.isSafeInteger(amount)
      || amount <= 0 || amount > BUYER_POLICY_LIMITS.maxAmountCents) {
    errors.push(`request.amountCents must be an integer between 1 and ${BUYER_POLICY_LIMITS.maxAmountCents} cents`);
  }
  const currency = typeof request.currency === "string" ? request.currency : "";
  if (!CURRENCY_PATTERN.test(currency)) errors.push("request.currency must be a 3-letter uppercase code");
  if (!validTimestamp(request.atSeconds)) errors.push("request.atSeconds must be a unix-second timestamp");
  if (errors.length || !toolId || !creatorId) return null;
  return {
    toolId,
    creatorId,
    amountCents: amount as number,
    currency,
    atSeconds: request.atSeconds as number,
  };
}

interface NormalizedUsage {
  currency: string;
  dayStartSeconds: number;
  asOfSeconds: number;
  totalSpentCents: number;
  spentByToolCents: Record<string, number>;
  spentByCreatorCents: Record<string, number>;
}

function usageRecord(
  value: unknown, label: string, errors: string[],
): Record<string, number> {
  const out: Record<string, number> = {};
  if (value === undefined) return out;
  if (!isRecord(value)) {
    errors.push(`${label} must be an object mapping ids to spent cents`);
    return out;
  }
  const entries = Object.entries(value);
  if (entries.length > BUYER_POLICY_LIMITS.maxCapEntries) {
    errors.push(`${label} has more than ${BUYER_POLICY_LIMITS.maxCapEntries} entries`);
    return out;
  }
  for (const [rawId, spent] of entries) {
    const id = normalizeBuyerPolicyId(rawId);
    if (!id) {
      errors.push(`${label} has an invalid id`);
      continue;
    }
    if (Object.hasOwn(out, id)) {
      errors.push(`${label} repeats id "${id}" after normalization`);
      continue;
    }
    if (typeof spent !== "number" || !Number.isSafeInteger(spent)
        || spent < 0 || spent > BUYER_POLICY_LIMITS.maxUsageCents) {
      errors.push(`${label}["${id}"] must be a non-negative integer amount of cents`);
      continue;
    }
    out[id] = spent;
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
}

function validateUsage(usage: unknown, errors: string[]): NormalizedUsage | null {
  if (!isRecord(usage)) {
    errors.push("usage must be an object");
    return null;
  }
  unknownKeys(usage, USAGE_KEYS, "usage", errors);
  const currency = typeof usage.currency === "string" ? usage.currency : "";
  if (!CURRENCY_PATTERN.test(currency)) errors.push("usage.currency must be a 3-letter uppercase code");
  if (!validTimestamp(usage.dayStartSeconds)
      || usage.dayStartSeconds !== utcDayStartSeconds(usage.dayStartSeconds as number)) {
    errors.push("usage.dayStartSeconds must be a UTC midnight timestamp");
  }
  if (!validTimestamp(usage.asOfSeconds)) errors.push("usage.asOfSeconds must be a unix-second timestamp");
  const total = usage.totalSpentCents;
  if (typeof total !== "number" || !Number.isSafeInteger(total)
      || total < 0 || total > BUYER_POLICY_LIMITS.maxUsageCents) {
    errors.push("usage.totalSpentCents must be a non-negative integer amount of cents");
  }
  const spentByToolCents = usageRecord(usage.spentByToolCents, "usage.spentByToolCents", errors);
  const spentByCreatorCents = usageRecord(usage.spentByCreatorCents, "usage.spentByCreatorCents", errors);
  if (errors.length) return null;
  const sum = (record: Record<string, number>) =>
    Object.values(record).reduce((acc, value) => acc + value, 0);
  // A breakdown that exceeds the total means the snapshot cannot be
  // trusted to bound spend, so it is invalid rather than partially used.
  if (sum(spentByToolCents) > (total as number)) {
    errors.push("usage.spentByToolCents exceeds usage.totalSpentCents");
  }
  if (sum(spentByCreatorCents) > (total as number)) {
    errors.push("usage.spentByCreatorCents exceeds usage.totalSpentCents");
  }
  if (errors.length) return null;
  return {
    currency,
    dayStartSeconds: usage.dayStartSeconds as number,
    asOfSeconds: usage.asOfSeconds as number,
    totalSpentCents: total as number,
    spentByToolCents,
    spentByCreatorCents,
  };
}

function deniedDecision(
  reasons: BuyerPolicyReason[], errors: string[],
  partial: Partial<BuyerPolicyDecision> = {},
): BuyerPolicyDecision {
  return {
    allowed: false,
    reason: reasons[0] ?? "invalid_policy",
    reasons,
    errors: errors.slice(0, 16),
    dayStartSeconds: partial.dayStartSeconds ?? null,
    resetsAtSeconds: partial.resetsAtSeconds ?? null,
    effectiveCapsCents: partial.effectiveCapsCents
      ?? { perPurchase: null, toolDaily: null, creatorDaily: null, totalDaily: null },
    usageBeforeCents: partial.usageBeforeCents ?? null,
    remainingAfterCents: partial.remainingAfterCents
      ?? { perPurchase: null, toolDaily: null, creatorDaily: null, totalDaily: null },
  };
}

/**
 * Evaluate one purchase against a buyer policy and today's usage.
 * Pure and total: malformed input of any shape returns a denial with
 * reasons, never an exception and never an allowance.
 */
export function evaluateBuyerPolicy(
  policy: unknown,
  request: unknown,
  usage: unknown,
  options: { maxUsageAgeSeconds?: number } = {},
): BuyerPolicyDecision {
  const policyResult = validateBuyerPolicy(policy);
  const requestErrors: string[] = [];
  const normalizedRequest = validateRequest(request, requestErrors);
  const usageErrors: string[] = [];
  const normalizedUsage = validateUsage(usage, usageErrors);

  const optionErrors: string[] = [];
  if (!isRecord(options)) optionErrors.push("options must be an object");
  else {
    unknownKeys(options, new Set(["maxUsageAgeSeconds"]), "options", optionErrors);
    const age = options.maxUsageAgeSeconds;
    if (age !== undefined && (typeof age !== "number" || !Number.isSafeInteger(age)
        || age < 0 || age > BUYER_POLICY_LIMITS.maxUsageAgeSeconds)) {
      optionErrors.push("options.maxUsageAgeSeconds is out of bounds");
    }
  }

  const invalidReasons: BuyerPolicyReason[] = [];
  const errors: string[] = [];
  if (!policyResult.valid) {
    invalidReasons.push("invalid_policy");
    errors.push(...policyResult.errors);
  }
  if (!normalizedRequest) {
    invalidReasons.push("invalid_request");
    errors.push(...requestErrors);
  }
  if (!normalizedUsage || optionErrors.length) {
    invalidReasons.push("invalid_usage");
    errors.push(...usageErrors, ...optionErrors);
  }
  if (invalidReasons.length || !policyResult.valid || !normalizedRequest || !normalizedUsage) {
    return deniedDecision(invalidReasons, errors);
  }

  const p = policyResult.policy;
  const r = normalizedRequest;
  const u = normalizedUsage;
  const dayStartSeconds = utcDayStartSeconds(r.atSeconds);
  const effectiveCapsCents = {
    perPurchase: p.perPurchaseCapCents,
    toolDaily: p.toolDailyCapsCents[r.toolId] ?? p.perToolDailyCapCents,
    creatorDaily: p.creatorDailyCapsCents[r.creatorId] ?? p.perCreatorDailyCapCents,
    totalDaily: p.dailyCapCents,
  };
  const usageBeforeCents = {
    tool: u.spentByToolCents[r.toolId] ?? 0,
    creator: u.spentByCreatorCents[r.creatorId] ?? 0,
    total: u.totalSpentCents,
  };
  const remaining = (cap: number | null, spentBefore: number) =>
    cap === null ? null : Math.max(0, cap - spentBefore - r.amountCents);
  const partial: Partial<BuyerPolicyDecision> = {
    dayStartSeconds,
    resetsAtSeconds: dayStartSeconds + 86_400,
    effectiveCapsCents,
    usageBeforeCents,
    remainingAfterCents: {
      perPurchase: remaining(effectiveCapsCents.perPurchase, 0),
      toolDaily: remaining(effectiveCapsCents.toolDaily, usageBeforeCents.tool),
      creatorDaily: remaining(effectiveCapsCents.creatorDaily, usageBeforeCents.creator),
      totalDaily: remaining(effectiveCapsCents.totalDaily, usageBeforeCents.total),
    },
  };

  const maxUsageAge = options.maxUsageAgeSeconds
    ?? BUYER_POLICY_LIMITS.defaultMaxUsageAgeSeconds;
  if (u.dayStartSeconds !== dayStartSeconds
      || u.asOfSeconds < dayStartSeconds
      || u.asOfSeconds > r.atSeconds
      || r.atSeconds - u.asOfSeconds > maxUsageAge) {
    return deniedDecision(["invalid_usage"],
      ["usage snapshot is not a fresh snapshot of the request UTC day"], partial);
  }

  const reasons: BuyerPolicyReason[] = [];
  if (r.currency !== p.currency || u.currency !== p.currency) reasons.push("currency_mismatch");
  if (r.atSeconds < p.validFromSeconds) reasons.push("policy_not_yet_valid");
  if (r.atSeconds >= p.validUntilSeconds) reasons.push("policy_expired");
  if (p.deniedToolIds.includes(r.toolId)) reasons.push("tool_denied");
  if (p.deniedCreatorIds.includes(r.creatorId)) reasons.push("creator_denied");
  if (p.allowedToolIds !== null && !p.allowedToolIds.includes(r.toolId)) {
    reasons.push("tool_not_allowed");
  }
  if (p.allowedCreatorIds !== null && !p.allowedCreatorIds.includes(r.creatorId)) {
    reasons.push("creator_not_allowed");
  }
  if (effectiveCapsCents.perPurchase !== null
      && r.amountCents > effectiveCapsCents.perPurchase) {
    reasons.push("per_purchase_cap_exceeded");
  }
  if (effectiveCapsCents.toolDaily !== null
      && usageBeforeCents.tool + r.amountCents > effectiveCapsCents.toolDaily) {
    reasons.push("tool_daily_cap_exceeded");
  }
  if (effectiveCapsCents.creatorDaily !== null
      && usageBeforeCents.creator + r.amountCents > effectiveCapsCents.creatorDaily) {
    reasons.push("creator_daily_cap_exceeded");
  }
  if (usageBeforeCents.total + r.amountCents > effectiveCapsCents.totalDaily) {
    reasons.push("daily_cap_exceeded");
  }

  if (reasons.length) return deniedDecision(reasons, [], partial);
  return {
    allowed: true,
    reason: "allowed",
    reasons: [],
    errors: [],
    dayStartSeconds,
    resetsAtSeconds: dayStartSeconds + 86_400,
    effectiveCapsCents,
    usageBeforeCents,
    remainingAfterCents: partial.remainingAfterCents!,
  };
}

/** An empty usage snapshot for the UTC day containing `atSeconds`. */
export function emptyBuyerSpendUsage(
  currency: string, atSeconds: number,
): BuyerSpendUsage | null {
  if (!CURRENCY_PATTERN.test(currency) || !validTimestamp(atSeconds)) return null;
  return {
    currency,
    dayStartSeconds: utcDayStartSeconds(atSeconds),
    asOfSeconds: atSeconds,
    totalSpentCents: 0,
    spentByToolCents: {},
    spentByCreatorCents: {},
  };
}

/**
 * Purely fold one settled/reserved purchase into a usage snapshot.
 * Returns a new snapshot, or null when either input is invalid, the
 * currencies or UTC days differ, or a total would overflow its bound.
 * Callers that need atomicity must persist the result transactionally;
 * this function only computes it.
 */
export function recordBuyerSpend(
  usage: unknown, request: unknown,
): BuyerSpendUsage | null {
  const usageErrors: string[] = [];
  const u = validateUsage(usage, usageErrors);
  const requestErrors: string[] = [];
  const r = validateRequest(request, requestErrors);
  if (!u || !r) return null;
  if (u.currency !== r.currency) return null;
  if (u.dayStartSeconds !== utcDayStartSeconds(r.atSeconds)) return null;
  if (r.atSeconds < u.asOfSeconds) return null;
  const totalSpentCents = u.totalSpentCents + r.amountCents;
  const toolSpent = (u.spentByToolCents[r.toolId] ?? 0) + r.amountCents;
  const creatorSpent = (u.spentByCreatorCents[r.creatorId] ?? 0) + r.amountCents;
  if (totalSpentCents > BUYER_POLICY_LIMITS.maxUsageCents
      || toolSpent > BUYER_POLICY_LIMITS.maxUsageCents
      || creatorSpent > BUYER_POLICY_LIMITS.maxUsageCents) return null;
  const withEntry = (record: Record<string, number>, id: string, value: number) =>
    Object.fromEntries(
      Object.entries({ ...record, [id]: value }).sort(([a], [b]) => (a < b ? -1 : 1)),
    );
  return {
    currency: u.currency,
    dayStartSeconds: u.dayStartSeconds,
    asOfSeconds: r.atSeconds,
    totalSpentCents,
    spentByToolCents: withEntry(u.spentByToolCents, r.toolId, toolSpent),
    spentByCreatorCents: withEntry(u.spentByCreatorCents, r.creatorId, creatorSpent),
  };
}
