import { publicPaymentDestination, type PaymentEnv } from "./payments";

export const CREDITS_PER_USDC = 100;
export const USD_PER_CREDIT = 0.01;
export const TOPUP_PACKS = [
  { id: "starter", credits: 500, usdc: 5, usdReference: 5 },
  { id: "builder", credits: 1000, usdc: 10, usdReference: 10 },
  { id: "studio", credits: 5000, usdc: 50, usdReference: 50 },
] as const;
export const creditsToUsd = (credits: number) => Number((credits * USD_PER_CREDIT).toFixed(2));
export const formatUsd = (credits: number) => `$${creditsToUsd(credits).toFixed(2)}`;
export function pricingEquivalence() {
  return {
    creditsPerUsdc: 100,
    usdPerCredit: 0.01,
    reference: "100 credits = 1 USDC = USD 1 reference; 1 credit = USD 0.01",
    welcomeCredits: 100,
    welcomeUsdReference: 1,
    trialCredits: 25,
    trialUsdReference: 0.25,
    initialGrantCredits: 125,
    initialGrantUsdReference: 1.25,
    topupPacks: TOPUP_PACKS,
    customTopup: { minCredits: 100, creditsPerUsdc: 100 },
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
