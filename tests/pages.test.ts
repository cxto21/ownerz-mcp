import { describe, expect, it } from "vitest";
import { TOOLS } from "../src/catalog";
import { homePage } from "../src/web";
import { readFileSync } from "node:fs";
// Home/trade clients ship as KV assets (/assets/home.js, /assets/trade.js).
const HOME_CLIENT_JS = readFileSync(new URL("../src/home-client.js", import.meta.url), "utf8");
const TRADE_CLIENT_JS = readFileSync(new URL("../src/trade-client.js", import.meta.url), "utf8");
import {
  OWNERZ_BACKGROUND_PATH,
  OWNERZ_LOGO_URL,
  OWNERZ_PAGE_ROUTES,
  developersPage,
  pricingPage,
  privacyPage,
  statusPage,
  supportPage,
  termsPage,
} from "../src/pages";

const options = {
  origin: "https://ownerz.example",
  backgroundUrl: "https://ownerz.example/assets/ownerz_cosmic_background.png",
  version: "0.4.1",
  updatedAt: "December 18, 2026",
};

describe("Ownerz product pages", () => {
  it("exports the complete route set", () => {
    expect(OWNERZ_PAGE_ROUTES.map((route) => route.path)).toEqual([
      "/status",
      "/pricing",
      "/developers",
      "/support",
      "/terms",
      "/privacy",
    ]);
  });

  it("uses original branding, shared navigation, and trial/wallet/MCP calls to action", () => {
    for (const route of OWNERZ_PAGE_ROUTES) {
      const html = route.render(options);
      expect(html).toContain(OWNERZ_LOGO_URL);
      expect(html).toContain(options.backgroundUrl);
      expect(html).toContain('href="https://ownerz.example/developers"');
      expect(html).toContain('href="https://ownerz.example/pricing"');
      expect(html).toContain('href="https://ownerz.example/status"');
      expect(html).toContain('href="https://ownerz.example/support"');
      expect(html).toContain("data-ownerz-trial-status");
      expect(html).toContain("Connect and verify a Starknet wallet first");
      expect(html).toContain("Connect MCP");
    }
  });

  it("defaults the background to the served original-asset path", () => {
    expect(statusPage({ origin: "https://ownerz.example" })).toContain(
      `https://ownerz.example${OWNERZ_BACKGROUND_PATH}`,
    );
  });

  it("keeps status honest about open integration loops", () => {
    const html = statusPage({
      ...options,
      status: { state: "operational", database: "ready", checkedAt: "2026-12-18T17:42:00Z" },
    });
    expect(html).toContain("Operational");
    expect(html).toContain("Manual Free flow");
    expect(html).toContain("Verification pending");
    expect(html).toContain("USDC/STRK top-up (Sepolia + mainnet)");
    expect(html).toContain("Mainnet public top-up is open");
    expect(html).toContain("caps of USD 10 per intent, USD 20 per account per day and USD 200 global per day");
    expect(html).toContain("Sepolia live; mainnet open (helper authorized on-chain)");
    expect(html).toContain("Operated by Exponencial INC SAS");
    expect(html).toContain("balances are separate and never convert");
    expect(html).not.toContain("not open yet");
    expect(html).not.toContain("read-only");
    expect(html).toContain("Registered; x402 not live");
    expect(html).toContain("not end-to-end encryption");
    expect(html).not.toContain("fully post-quantum security.</p>");
  });

  it("renders pricing from the live catalog and names per-network credit limits", () => {
    const html = pricingPage(options);
    for (const tool of TOOLS) {
      expect(html).toContain(tool.title);
      expect(html).toContain(`<code>${tool.id}</code>`);
      expect(html).toContain(`${tool.baseCredits} credits base`);
    }
    expect(html).toContain("25 credits");
    expect(html).toContain("100 credits");
    expect(html).toContain("Real money on mainnet, capped");
    expect(html).toContain("mainnet trial is 25 credits expiring 30 days after the grant");
    expect(html).toContain("purchased credits do not expire");
    expect(html).toContain("caps of USD 10 per intent, USD 20 per account per day and USD 200 global per day");
    expect(html).not.toContain("A mainnet balance starts at zero");
    expect(html).toContain("Operated by Exponencial INC SAS");
    expect(html).toContain("set_helper");
    expect(html).not.toContain("No real-money claim yet");
    expect(html).toContain("Unknown billing is not zero");
  });

  it("gives developers a safe MCP and HTTP sequence", () => {
    const html = developersPage(options);
    expect(html).toContain("https://ownerz.example/mcp");
    expect(html).toContain("catalog_search");
    expect(html).toContain("quote_tool");
    expect(html).toContain("idempotency_key");
    expect(html).toContain("/api/tools/redact_pii");
    expect(html).toContain("registered in the Starknet Cairo registry on mainnet and Sepolia");
    expect(html).toContain("Never request or transmit a user's STRK20 viewing key");
  });

  it("does not invent a support mailbox and warns against sending secrets", () => {
    const withoutEmail = supportPage(options);
    expect(withoutEmail).toContain("public support mailbox has not been published");
    expect(withoutEmail).toContain("Never send API keys");
    expect(withoutEmail).not.toContain("mailto:");

    const withEmail = supportPage({ ...options, supportEmail: "support@ownerz.example" });
    expect(withEmail).toContain('href="mailto:support@ownerz.example"');
  });

  it("keeps terms and privacy honest about open mainnet", () => {
    const terms = termsPage(options);
    expect(terms).toContain("Ownerz is operated by Exponencial INC SAS");
    expect(terms).toContain("Mainnet payments are real");
    expect(terms).toContain("not transferable");
    expect(terms).toContain("not redeemable for cash");
    expect(terms).toContain("Testnet and mainnet balances are separate and never convert");
    expect(terms).toContain("Sepolia welcome/trial credits total 125");
    expect(terms).toContain("mainnet trial is 25 credits once per wallet, expiring 30 days after the grant");
    expect(terms).toContain("Purchased credits do not expire");
    expect(terms).toContain("Caps: USD 10 per intent, USD 20 per account per day, USD 200 global per day");
    expect(terms).toContain("not end-to-end encrypted");

    const privacy = privacyPage(options);
    expect(privacy).toContain("one-hour expiry");
    expect(privacy).toContain("STRK20 viewing keys");
    expect(privacy).toContain("run on mainnet with mainnet credits");
    expect(privacy).toContain("Ownerz-key mode on mainnet");
    expect(privacy).toContain("not claimed as fully post-quantum");
  });

  it("escapes configurable text and rejects unsafe asset URLs", () => {
    const html = statusPage({
      origin: "https://ownerz.example",
      logoUrl: "javascript:alert(1)",
      backgroundUrl: "javascript:alert(2)",
      version: "<script>alert(3)</script>",
      status: { checkedAt: "<img src=x onerror=alert(4)>" },
    });
    expect(html).not.toContain("javascript:alert");
    expect(html).not.toContain("<script>alert(3)</script>");
    expect(html).not.toContain("<img src=x onerror=alert(4)>");
    expect(html).toContain("&lt;script&gt;alert(3)&lt;/script&gt;");
  });

  it("keeps the sticky navbar inside the tall page container on subroutes", () => {
    // Regression: the navbar used to sit in a short wrapper div, so
    // position:sticky had no travel room and scrolled away on every
    // subroute while home/app (navbar inside <main>) stuck correctly.
    for (const route of OWNERZ_PAGE_ROUTES) {
      const html = route.render(options);
      expect(html).toContain("header.brand{position:sticky;top:0");
      const mainAt = html.indexOf('<main class="shell"');
      const navAt = html.indexOf('<header class="brand">');
      const footerAt = html.indexOf("<footer>");
      expect(mainAt).toBeGreaterThan(-1);
      expect(navAt).toBeGreaterThan(mainAt);
      expect(navAt).toBeLessThan(footerAt);
    }
  });

  it("keeps the limited Proton Mail draft UI off the home page", () => {
    const html = homePage("https://ownerz.example") + HOME_CLIENT_JS;
    expect(html).not.toContain("Proton Mail orders, approved by you");
    expect(html).not.toContain('id="proton"');
    expect(html).not.toContain("protonDraft");
    expect(html).not.toContain("/api/proton/free-draft");
    expect(html).not.toContain("Explore channel");
    // Private Brain over a user-owned Proton Drive folder stays: a
    // different, local capability, not the hidden mail-order channel.
    expect(html).toContain("Ownerz Private Brain");
  });
});
