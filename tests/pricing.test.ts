import { describe, expect, it } from "vitest";
import { findTool } from "../src/catalog";
import { paymentDestination, pricingEquivalence } from "../src/pricing";
import { PAYMENT_TEST_FIXTURES } from "../src/payments";
import { pricingPage, statusPage } from "../src/pages";
import { homePage, LLMS_TXT, SKILL_MD } from "../src/web";

const F = PAYMENT_TEST_FIXTURES;

describe("pricing equivalence", () => {
  it("sets USD equivalents and packs", () => {
    expect(pricingEquivalence()).toMatchObject({
      creditsPerUsdc: 100,
      usdPerCredit: 0.01,
      initialGrantUsdReference: 1.25,
    });
    expect(findTool("pdf_to_text")?.priceLabel).toContain("$0.10");
    expect(findTool("secret_scan")?.baseUsdReference).toBe(0);
    expect(pricingPage()).toContain("500 credits = $5");
    expect(pricingPage()).toContain("100 credits = 1 USDC");
  });

  it("never publishes a treasury/beneficiary and disables payments until checkout is configured", () => {
    const pending = paymentDestination({ BENEFICIARY_ADDRESS: F.beneficiaryAddress });
    expect(pending).toMatchObject({
      configured: false,
      status: "checkout_pending",
      checkoutContractAddress: null,
      payment_destination: null,
      paymentsEnabled: false,
      mainnetEnabled: false,
      testnetOnly: true,
      beneficiaryPublished: false,
    });
    expect(JSON.stringify(pending)).not.toContain(F.beneficiaryAddress);
    expect(pending).not.toHaveProperty("treasuryAddress");
    expect(pending).not.toHaveProperty("beneficiaryAddress");

    // Legacy treasury config alone must not enable or publish anything.
    const legacy = paymentDestination({ TREASURY_ADDRESS: F.beneficiaryAddress });
    expect(legacy.paymentsEnabled).toBe(false);
    expect(JSON.stringify(legacy)).not.toContain(F.beneficiaryAddress);

    const configured = paymentDestination({
      CHECKOUT_CONTRACT_ADDRESS: F.checkoutContractAddress,
      BENEFICIARY_ADDRESS: F.beneficiaryAddress,
    });
    expect(configured).toMatchObject({
      configured: true,
      status: "configured",
      checkoutContractAddress: F.checkoutContractAddress,
      payment_destination: F.checkoutContractAddress,
      paymentsEnabled: true,
      network: "SN_SEPOLIA",
      mainnetEnabled: false,
    });
    expect(JSON.stringify(configured)).not.toContain(F.beneficiaryAddress);
    expect(configured.message).toContain("escrow");
    expect(configured.message).toContain("Never pay a personal wallet");

    const mainnet = paymentDestination({
      CHECKOUT_CONTRACT_ADDRESS: F.checkoutContractAddress,
      BENEFICIARY_ADDRESS: F.beneficiaryAddress,
      STARKNET_CHAIN_ID: "SN_MAIN",
    });
    expect(mainnet.paymentsEnabled).toBe(false);
    expect(mainnet.status).toBe("mainnet_disabled");
  });

  it("keeps beneficiary out of home/pricing/status/llms surfaces", () => {
    const surfaces = [
      homePage("https://ownerz.example"),
      pricingPage(),
      statusPage(),
      LLMS_TXT,
      SKILL_MD,
    ].join("\n");
    expect(surfaces).not.toContain(F.beneficiaryAddress);
    expect(surfaces).not.toContain("treasury_address");
    expect(surfaces).toContain("Checkout contract");
    expect(surfaces).toContain("pending deployment");
    expect(statusPage()).toContain("no wallet receives funds");
    const configuredHome = homePage("https://ownerz.example", "", {
      checkoutContractAddress: F.checkoutContractAddress,
      paymentsEnabled: true,
    });
    expect(configuredHome).toContain(F.checkoutContractAddress);
    expect(configuredHome).not.toContain(F.beneficiaryAddress);
  });
});
