import { describe, expect, it } from "vitest";
import { findTool } from "../src/catalog";
import { paymentDestination, pricingEquivalence } from "../src/pricing";
import { PAYMENT_TEST_FIXTURES, publicPaymentDestination } from "../src/payments";
import { pricingPage, statusPage } from "../src/pages";
import { homePage, LLMS_TXT, SKILL_MD } from "../src/web";
import { readFileSync } from "node:fs";
// Home/trade clients ship as KV assets (/assets/home.js, /assets/trade.js).
const HOME_CLIENT_JS = readFileSync(new URL("../src/home-client.js", import.meta.url), "utf8");
const TRADE_CLIENT_JS = readFileSync(new URL("../src/trade-client.js", import.meta.url), "utf8");

const F = PAYMENT_TEST_FIXTURES;

describe("pricing equivalence", () => {
  it("sets USD equivalents and packs", () => {
    expect(pricingEquivalence()).toMatchObject({
      creditsPerUsdc: 100,
      usdPerCredit: 0.01,
      initialGrantUsdReference: 1.25,
    });
    expect(findTool("pdf_to_text")?.priceLabel).toContain("~$0.10");
    expect(findTool("secret_scan")?.baseUsdReference).toBe(0);
    expect(pricingPage()).toContain("500 credits = ~$5");
    expect(pricingPage()).toContain("100 credits are priced at 1 USDC");
    expect(pricingPage()).toContain("estimated reference values for Ownerz credits only");
    expect(pricingEquivalence().estimatedUsdNote).toContain("not redeemable");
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

    // The legacy Sepolia slot claiming SN_MAIN still fails closed:
    // mainnet is selected by credential/network, never by relabeling
    // the Sepolia configuration.
    const relabeled = paymentDestination({
      CHECKOUT_CONTRACT_ADDRESS: F.checkoutContractAddress,
      BENEFICIARY_ADDRESS: F.beneficiaryAddress,
      STARKNET_CHAIN_ID: "SN_MAIN",
    });
    expect(relabeled.paymentsEnabled).toBe(false);

    // Explicit mainnet destination: open when its own checkout +
    // beneficiary slots are configured, beneficiary still unpublished.
    const mainnet = publicPaymentDestination({
      MAINNET_CHECKOUT_CONTRACT_ADDRESS: F.checkoutContractAddress,
      MAINNET_BENEFICIARY_ADDRESS: F.beneficiaryAddress,
    }, "starknet-mainnet");
    expect(mainnet).toMatchObject({
      configured: true,
      status: "configured",
      network: "SN_MAIN",
      testnetOnly: false,
      mainnetEnabled: true,
      paymentsEnabled: true,
      checkoutContractAddress: F.checkoutContractAddress,
      beneficiaryPublished: false,
    });
    expect(JSON.stringify(mainnet)).not.toContain(F.beneficiaryAddress);
    expect(mainnet.message).toContain("Caps: USD 10 per intent, USD 20 per account per day, USD 200 global per day");
    expect(mainnet.message).toContain("Operated by Exponencial INC SAS");
    expect(mainnet.message).toContain("Never pay a personal wallet");
    // Unconfigured mainnet slots fail closed without publishing anything.
    const mainnetPending = publicPaymentDestination(
      { MAINNET_BENEFICIARY_ADDRESS: F.beneficiaryAddress }, "starknet-mainnet");
    expect(mainnetPending.paymentsEnabled).toBe(false);
    expect(mainnetPending.checkoutContractAddress).toBeNull();
    expect(JSON.stringify(mainnetPending)).not.toContain(F.beneficiaryAddress);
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
    expect(surfaces).toContain("Ownerz Checkout escrow contract");
    expect(surfaces).toContain("Mainnet is open");
    expect(surfaces).toContain("Exponencial INC SAS");
    expect(surfaces).toContain("set_helper");
    expect(surfaces).not.toContain("pending deployment");
    expect(surfaces).not.toContain("not open yet");
    expect(statusPage()).toContain("Mainnet public top-up is open");
    expect(statusPage()).toContain("no personal treasury address is published");
    const configuredHome = homePage("https://ownerz.example", "", {
      checkoutContractAddress: F.checkoutContractAddress,
      paymentsEnabled: true,
    }) + HOME_CLIENT_JS;
    expect(configuredHome).toContain(F.checkoutContractAddress);
    expect(configuredHome).not.toContain(F.beneficiaryAddress);
  });
  it("paginates tool pricing with bounded search and filters", () => {
    const html = pricingPage();
    expect(html).toContain('id="price-search"');
    expect(html).toContain('id="price-filter"');
    expect(html).toContain('id="price-prev"');
    expect(html).toContain('id="price-next"');
    expect(html).toContain("size=10");
    expect((html.match(/data-price-row/g) || []).length).toBeGreaterThan(10);
  });
});
