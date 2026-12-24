import { describe, expect, it } from "vitest";
import { homePage } from "../src/web";
import { introHtml } from "../src/intro";
import { readFileSync } from "node:fs";
// Home/trade clients ship as KV assets (/assets/home.js, /assets/trade.js).
const HOME_CLIENT_JS = readFileSync(new URL("../src/home-client.js", import.meta.url), "utf8");
const TRADE_CLIENT_JS = readFileSync(new URL("../src/trade-client.js", import.meta.url), "utf8");

describe("intro carousel", () => {
  const page = homePage("https://ownerz.naiamstudio.com") + HOME_CLIENT_JS;
  it("tells the butterfly-to-PQC story in 4 English slides", () => {
    expect(page).toContain("One wingbeat changes everything.");
    expect(page).toContain("Quantum changes the rules.");
    expect(page).toContain("So we change form, not identity.");
    expect(page).toContain("Private tools for agents.");
    expect(page.match(/data-intro-slide /g)).toHaveLength(4);
    expect(page).toContain("PQC-ready by layer");
    expect(page).toContain("Still-classical layers named honestly.");
    expect(page).toContain("Your keys stay yours.");
    // Scoped to the intro: the home page honestly says "not full PQC".
    expect(introHtml()).not.toContain("full PQC");
  });
  it("is first-visit only with Skip always available", () => {
    expect(page).toContain("ownerz_intro_seen_v1");
    expect(page).toContain("Skip intro");
    expect(page).toContain("localStorage.setItem");
    expect(page).toContain("Watch the intro");
  });
  it("has dots, back/next, keyboard, swipe and reduced motion", () => {
    expect(page.match(/data-intro-dot=/g)).toHaveLength(4);
    expect(page).toContain("data-intro-back");
    expect(page).toContain("Enter Ownerz");
    expect(page).toContain("ArrowRight");
    expect(page).toContain("touchstart");
    expect(page).toContain("prefers-reduced-motion");
    expect(page).toContain('role="dialog"');
    expect(page).toContain('class="intro-logo" src="/assets/ownerz_logotype.webp"');
    expect(page).toContain('replayImg.src="/assets/ownerz_logotype.webp"');
    expect(page).not.toContain('replayImg.src="/assets/ownerz-butterfly-favicon-32.png"');
  });
});
