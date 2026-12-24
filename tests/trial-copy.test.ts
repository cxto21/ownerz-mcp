import { describe, expect, it } from "vitest";
import { altLandingPage, familyRiversHtml } from "../src/alt-landings";
import { appPage } from "../src/app-page";
import { pricingPage } from "../src/pages";
import { pricingEquivalence } from "../src/pricing";
import { AUTH_MD, LLMS_TXT, homePage } from "../src/web";

const origin = "https://ownerz.naiamstudio.com";
const BREAKDOWN = "100 welcome + 25 trial = 125 initial credits";

describe("trial credit copy is one explicit breakdown everywhere", () => {
  it("never labels 125 as trial credits alone", () => {
    const surfaces = [
      homePage(origin),
      familyRiversHtml(),
      pricingPage({ origin }),
      appPage(origin),
      ...[1, 2, 3, 4, 5, 6].map((alt) => altLandingPage(alt, origin)),
    ];
    for (const html of surfaces) {
      expect(html).not.toContain("<b>125</b><span>Trial credits</span>");
      expect(html).not.toContain("125 trial credits");
    }
  });

  it("shows the breakdown on home, pricing, app, and discovery text", () => {
    expect(homePage(origin)).toContain(BREAKDOWN);
    expect(familyRiversHtml()).toContain(BREAKDOWN);
    expect(pricingPage({ origin })).toContain(BREAKDOWN);
    expect(appPage(origin)).toContain(BREAKDOWN);
    expect(LLMS_TXT).toContain("100 welcome + 25 trial");
    // AUTH_MD wraps lines; assert on whitespace-normalized text.
    const authMd = AUTH_MD.replace(/\s+/g, " ");
    expect(authMd).toContain("100 welcome credits on first wallet verification plus 25 trial credits");
    expect(authMd).toContain("maximum 125 testnet credits");
    // Sepolia welcome/trial is 125; mainnet trial is 25 credits
    // expiring 30 days after the grant; purchased credits never expire.
    expect(authMd).toContain("maximum 125 testnet credits");
    expect(authMd).toContain("expiring 30 days after the grant");
    expect(authMd).toContain("Purchased credits do not expire");
    expect(authMd).toContain("caps USD 10 per intent, USD 20 per account per day, USD 200 global per day");
    expect(authMd).toContain("operated by Exponencial INC SAS");
  });

  it("pricing API carries the same breakdown", () => {
    const pricing = pricingEquivalence();
    expect(pricing.welcomeCredits).toBe(100);
    expect(pricing.trialCredits).toBe(25);
    expect(pricing.initialGrantCredits).toBe(125);
    expect(pricing.initialGrantBreakdown).toBe(BREAKDOWN);
  });
});
