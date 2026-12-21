import { describe, expect, it } from "vitest";
import { ALT_LANDING_NAMES, altLandingPage } from "../src/alt-landings";
import { webCatalog } from "../src/app-catalog";
import { appPage } from "../src/app-page";
import {
  developersPage,
  pricingPage,
  privacyPage,
  statusPage,
  supportPage,
  termsPage,
} from "../src/pages";
import { homePage } from "../src/web";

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
        expect(html).toContain(`/app?tool=${tool.id}`);
      }
      // Switcher reaches every alternative plus production.
      for (let alt = 1; alt <= 6; alt++) expect(html).toContain(`href="/alt${alt}"`);
      expect(html).toContain('href="/"');
      // Design review must not be blocked by the intro popup.
      expect(html).not.toContain('id="ownerzIntro"');
    });
  });
});
