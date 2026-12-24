import { describe, expect, it } from "vitest";
import { navbarHtml, NAVBAR_CSS } from "../src/navbar";
import { NETWORK_VIEW_SCRIPT } from "../src/network-view";
import { pricingPage, privacyPage, termsPage } from "../src/pages";
import { readPoolFee } from "../src/payments";

// Owner criterion 2026-12-22: MAINNET selected => nothing Sepolia
// visible; Sepolia selected => nothing mainnet visible. The selector
// itself is the only exception.
describe("network view purity", () => {
  it("ships the global filter on every navbar route", () => {
    const html = navbarHtml("/");
    expect(html).toContain("__ownerzApplyNetworkView");
    expect(html).toContain("data-network-view");
    expect(NAVBAR_CSS).toContain('html[data-network-view="mainnet"] [data-net-only="sepolia"]');
    expect(NAVBAR_CSS).toContain('html[data-network-view="sepolia"] [data-net-only="mainnet"]');
  });

  it("filter script is syntactically valid JS", () => {
    const body = NETWORK_VIEW_SCRIPT.replace(/^<script>|<\/script>$/g, "");
    expect(() => new Function(body)).not.toThrow();
  });

  it("hides Sepolia-only surfaces in mainnet view", () => {
    const html = navbarHtml("/");
    expect(html).toContain('data-net-only="sepolia" href="/season-1"');
    expect(html).toContain('href="/trade" data-net-only="sepolia"');
    expect(html).toContain('href="/season-1" data-net-only="sepolia"');
    // Gift trial is network-scoped copy: mainnet names the 30-day trial.
    expect(html).toContain("25 credits · mainnet · 30 days · once per wallet");
    expect(html).not.toContain("Trial lives on Sepolia");
    expect(NETWORK_VIEW_SCRIPT).toContain('"/trade":"sepolia"');
    expect(NETWORK_VIEW_SCRIPT).toContain('"/season-1":"sepolia"');
  });

  it("hides mainnet-only surfaces in Sepolia view", () => {
    const html = navbarHtml("/");
    expect(html).toContain('side-sec" data-net-only="mainnet"');
    expect(html).toContain('net-balance mainnet" data-net-only="mainnet"');
    expect(html).toContain('net-balance" data-net-only="sepolia"');
  });

  it("pricing cards are network-scoped", () => {
    const html = pricingPage({ origin: "https://ownerz.naiamstudio.com" });
    expect(html).toContain('card" data-net-only="sepolia"><span class="badge">Start');
    expect(html).toContain('card" data-net-only="mainnet"><span class="badge">Mainnet');
  });


  it("legal pages are not exempt from network purity", () => {
    for (const html of [termsPage(), privacyPage()]) {
      expect(html).not.toContain(' data-net-exempt>');
      expect(html).toContain("__ownerzApplyNetworkView");
    }
  });

  it("pool fee reads the selected network, never Sepolia data in mainnet", async () => {
    const mainnet = await readPoolFee({}, "starknet-mainnet");
    expect(mainnet.network).toBe("starknet-mainnet");
    expect(mainnet.pool_fee_strk).toBe("4.5");
    const sepolia = await readPoolFee({}, "starknet-sepolia");
    expect(sepolia.network).toBe("starknet-sepolia");
    expect(sepolia.pool_fee_strk).toBe("2");
  });
});
