import { describe, expect, it } from "vitest";
import { findTool } from "../src/catalog";
import { paymentDestination, pricingEquivalence } from "../src/pricing";
import { pricingPage, statusPage } from "../src/pages";
describe("pricing equivalence",()=>{
 it("sets USD equivalents and packs",()=>{expect(pricingEquivalence()).toMatchObject({creditsPerUsdc:100,usdPerCredit:0.01,initialGrantUsdReference:1.25});expect(findTool("pdf_to_text")?.priceLabel).toContain("$0.10");expect(findTool("secret_scan")?.baseUsdReference).toBe(0);expect(pricingPage()).toContain("500 credits = 5 USDC");});
 it("never invents a treasury",()=>{expect(paymentDestination({})).toMatchObject({configured:false,treasuryAddress:null,paymentsEnabled:false});expect(statusPage()).toContain("no wallet receives funds");});
});
