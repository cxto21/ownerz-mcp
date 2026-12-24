import { describe, expect, it } from "vitest";
import { ALT_LANDING_NAMES, altLandingPage } from "../src/alt-landings";
import { webCatalog } from "../src/app-catalog";
import { appPage } from "../src/app-page";
import { toolPath } from "../src/tool-routes";
import {
  developersPage,
  pricingPage,
  privacyPage,
  statusPage,
  supportPage,
  termsPage,
} from "../src/pages";
import { homePage } from "../src/web";
import { readFileSync } from "node:fs";
// Home/trade clients ship as KV assets (/assets/home.js, /assets/trade.js).
const HOME_CLIENT_JS = readFileSync(new URL("../src/home-client.js", import.meta.url), "utf8");
const TRADE_CLIENT_JS = readFileSync(new URL("../src/trade-client.js", import.meta.url), "utf8");

const origin = "https://ownerz.naiamstudio.com";

describe("intro on every visible route, shared once-only state", () => {
  const visible: [string, string][] = [
    ["/", homePage(origin)],
    ["/app", appPage(origin)],
    ["/pricing", pricingPage({ origin })],
    ["/developers", developersPage({ origin })],
    ["/status", statusPage({ origin })],
    ["/support", supportPage({ origin })],
  ];
  it("renders the same intro with the same seen key on all six", () => {
    for (const [path, html] of visible) {
      expect(html, path).toContain('id="ownerzIntro"');
      expect(html, path).toContain("ownerz_intro_seen_v1");
      expect(html, path).toContain("Skip intro");
      expect(html.match(/data-intro-slide /g), path).toHaveLength(4);
    }
  });
  it("keeps it off terms and privacy", () => {
    expect(termsPage({ origin })).not.toContain('id="ownerzIntro"');
    expect(privacyPage({ origin })).not.toContain('id="ownerzIntro"');
  });
});

describe("landing alternatives", () => {
  it("renders six distinct noindex alternatives with the full live catalog", () => {
    const catalog = webCatalog();
    const pages = ALT_LANDING_NAMES.map((_, i) => altLandingPage(i + 1, origin));
    expect(new Set(pages).size).toBe(6);
    pages.forEach((html, i) => {
      expect(html).toContain(ALT_LANDING_NAMES[i]);
      expect(html).toContain('content="noindex"');
      expect(html).toContain("/assets/ownerz_logotype.webp");
      expect(html).toContain("Orbitron");
      expect(html).toContain("backdrop-filter:blur(16px)");
      expect(html).toContain("data-search-input");
      expect(html).toContain(`${catalog.length}`);
      // Every live tool is present and deep-links into the app popup.
      for (const tool of catalog) {
        expect(html).toContain(toolPath(tool.id));
      }
      // Switcher reaches every alternative plus production.
      for (let alt = 1; alt <= 6; alt++) expect(html).toContain(`href="/alt${alt}"`);
      expect(html).toContain('href="/"');
      // Design review must not be blocked by the intro popup.
      expect(html).not.toContain('id="ownerzIntro"');
    });
  });
});

describe("Catalog promoted to home", () => {
  it("home shows every live tool in compact catalog, wallet/trial/intro intact", () => {
    const catalog = webCatalog();
    const html = homePage(origin, "sitekey", {
      paymentsEnabled: true,
      checkoutContractAddress: "0x123",
      strk20HelperAddress: "0x456",
    }) + HOME_CLIENT_JS;
    expect(html).toContain("home-catalog");
    expect(html).toContain("home-grid");
    expect(html).toContain("homeToolSearch");
    // Cards render client-side from embedded JSON (137 tools); every
    // catalog id must be present in that payload.
    for (const tool of catalog) expect(html).toContain(`"id":"${tool.id}"`);
    expect(html).toContain("/?tool=");
    // Wallet, trial, top-up and intro functionality stays on the home.
    for (const id of ["walletSelect", "connect", "trial", "topup", "privateTopup", "keyBox"]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('id="ownerzIntro"');
    expect(html).toContain("ownerz_intro_seen_v1");
    // The old six-card grid and the design-review switcher are gone.
    expect(html).not.toContain("Free safety tools");
    expect(html).not.toContain("alt-switch");
    expect(html).not.toContain('content="noindex"');
  });
});
