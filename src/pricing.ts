import { publicPaymentDestination, type PaymentEnv } from "./payments";

export const CREDITS_PER_USDC = 100;
export const USD_PER_CREDIT = 0.01;
export const TOPUP_PACKS = [
  { id: "starter", credits: 500, usdc: 5, usdReference: 5 },
  { id: "builder", credits: 1000, usdc: 10, usdReference: 10 },
  { id: "studio", credits: 5000, usdc: 50, usdReference: 50 },
] as const;

/**
 * Hard bound for any credit amount converted to a USD reference. Far above
 * every pack/tool price, far below values where float cents lose meaning.
 * Non-finite or negative credits fail closed instead of rendering "$NaN"
 * or a negative price.
 */
export const MAX_PRICED_CREDITS = 1_000_000_000_000;

export function assertPricedCredits(credits: number): number {
  if (
    typeof credits !== "number" ||
    !Number.isFinite(credits) ||
    credits < 0 ||
    credits > MAX_PRICED_CREDITS
  ) {
    throw new RangeError(
      "credits must be a finite number between 0 and 1,000,000,000,000",
    );
  }
  return credits;
}

export const creditsToUsd = (credits: number) =>
  Number((assertPricedCredits(credits) * USD_PER_CREDIT).toFixed(2));
export const formatUsd = (credits: number) => `~$${creditsToUsd(credits).toFixed(2)}`;

// ---------------------------------------------------------------------------
// STRK/USD rate guards (pure)
//
// These mirror the sanity bounds the rate fetcher in payments.ts applies
// (USD 0.001..10) so a median can be validated the same way wherever it is
// computed. They do not change source policy: a single surviving source is
// still accepted by default, exactly as today, and is flagged via
// `singleSource` so callers can disclose it. Requiring a minimum number of
// independent sources is a product decision; pass `minSources` explicitly
// once that decision is made instead of silently tightening it here.
// ---------------------------------------------------------------------------

export const STRK_RATE_MIN_USD = 0.001;
export const STRK_RATE_MAX_USD = 10;
/** Bound on rate samples fed to the median; sources are a fixed small set. */
export const MAX_STRK_RATE_SAMPLES = 32;

const RATE_TEXT_RE = /^(0|[1-9][0-9]*)(\.[0-9]{1,18})?$/;

/**
 * Validate one STRK/USD rate sample. Accepts a finite number or a canonical
 * decimal string (bounded length, no exponent/sign/hex). Everything else —
 * NaN, Infinity, booleans, arrays, objects, null, empty or oversized
 * strings, and values outside the sanity bounds — fails closed. Unlike a
 * bare Number(value) coercion, Number(true) or Number(["0.05"]) can never
 * smuggle a rate in.
 */
export function validateStrkRateUsd(value: unknown): number {
  let rate: number;
  if (typeof value === "number") {
    rate = value;
  } else if (
    typeof value === "string" &&
    value.length <= 32 &&
    RATE_TEXT_RE.test(value.trim())
  ) {
    rate = Number(value.trim());
  } else {
    throw new RangeError("STRK/USD rate sample is not a valid decimal rate");
  }
  if (
    !Number.isFinite(rate) ||
    rate < STRK_RATE_MIN_USD ||
    rate > STRK_RATE_MAX_USD
  ) {
    throw new RangeError("STRK/USD rate sample is outside sanity bounds");
  }
  return rate;
}

export interface StrkRateMedian {
  rateUsd: number;
  sourceCount: number;
  /** True when the median rests on one source; disclose, do not hide. */
  singleSource: boolean;
}

/**
 * Median of validated STRK/USD samples. Empty/oversized input, any invalid
 * sample, or a non-finite median fails closed (throws) rather than pricing
 * on NaN. `minSources` defaults to 1, preserving current policy.
 */
export function medianStrkRateUsd(
  samples: readonly unknown[],
  options: { minSources?: number } = {},
): StrkRateMedian {
  const minSources = options.minSources ?? 1;
  if (
    !Number.isSafeInteger(minSources) ||
    minSources < 1 ||
    minSources > MAX_STRK_RATE_SAMPLES
  ) {
    throw new RangeError(
      `minSources must be an integer between 1 and ${MAX_STRK_RATE_SAMPLES}`,
    );
  }
  if (!Array.isArray(samples) || samples.length > MAX_STRK_RATE_SAMPLES) {
    throw new RangeError(
      `STRK/USD rate samples must be an array of at most ${MAX_STRK_RATE_SAMPLES} entries`,
    );
  }
  if (samples.length < minSources) {
    throw new RangeError(
      `STRK/USD rate requires at least ${minSources} source(s); got ${samples.length}`,
    );
  }
  const sorted = samples.map(validateStrkRateUsd).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const rateUsd =
    sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  // Defense in depth: validated inputs cannot produce this, but a median
  // that is not a sane finite rate must never reach pricing.
  validateStrkRateUsd(rateUsd);
  return {
    rateUsd,
    sourceCount: sorted.length,
    singleSource: sorted.length === 1,
  };
}

export function pricingEquivalence() {
  return {
    creditsPerUsdc: 100,
    usdPerCredit: 0.01,
    reference: "100 credits are priced at 1 USDC for top-ups and shown as ~USD 1 estimated reference; 1 credit ≈ ~USD 0.01",
    welcomeCredits: 100,
    welcomeUsdReference: 1,
    trialCredits: 25,
    trialUsdReference: 0.25,
    initialGrantCredits: 125,
    initialGrantBreakdown: "100 welcome + 25 trial = 125 initial credits",
    initialGrantUsdReference: 1.25,
    topupPacks: TOPUP_PACKS,
    customTopup: { minCredits: 100, creditsPerUsdc: 100 },
    estimatedUsdNote: "Dollar figures marked with ~ are estimated reference values for Ownerz credits only. Credits are usable only inside Ownerz tools; they are not cash, fiat, a token, or an external market asset, and they are not redeemable, transferable, or convertible outside Ownerz. Actual top-up, payment-link, and paid-unlock amounts are shown separately as the exact token amount (for example USDC or STRK) before signing.",
  };
}
/**
 * Public destination only: the Ownerz Checkout contract (pending deployment
 * by default). The escrow beneficiary/treasury is server-side configuration
 * and is never included here.
 */
export function paymentDestination(env: PaymentEnv) {
  return publicPaymentDestination(env);
}
