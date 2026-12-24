import { describe, expect, it } from "vitest";
import { navbarHtml } from "../src/navbar";

// Regression: switching mainnet <-> testnet left stale credits in the
// pill/sidebar (sidebar copied the old pill text; the selector never
// refetched the session). Both directions must show that network's
// balance immediately after the switch.
describe("network switch balance refresh", () => {
  it("updates pill and sidebar credits in both directions", async () => {
    const html = navbarHtml("/");
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    const walletScript = scripts.find((s) => s.includes("creditsPill") && s.includes("setView"));
    expect(walletScript).toBeTruthy();
    expect(walletScript).toContain("cache:'no-store'");

    const elements = new Map<string, any>();
    const make = (id: string) => ({
      id, textContent: "", innerHTML: "", title: "", hidden: false, disabled: false,
      style: {} as Record<string, string>,
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      setAttribute() {}, getAttribute: () => null,
      addEventListener() {}, appendChild() {}, querySelectorAll: () => [],
    });
    const el = (id: string) => {
      if (!elements.has(id)) elements.set(id, make(id));
      return elements.get(id);
    };
    el("creditsBal").textContent = "125 cr";
    const listeners = new Map<string, Function[]>();
    const storage = new Map<string, string>();
    let fetches = 0;
    const windowStub: any = {
      addEventListener: (t: string, fn: Function) => listeners.set(t, [...(listeners.get(t) ?? []), fn]),
      dispatchEvent: (e: any) => { for (const fn of listeners.get(e.type) ?? []) fn(e); return true; },
      localStorage: undefined,
    };
    const documentStub: any = {
      body: { setAttribute() {}, appendChild() {} },
      getElementById: el,
      querySelectorAll: () => [],
      addEventListener() {},
      documentElement: { classList: { add() {}, toggle: () => false, contains: () => false } },
    };
    const session = {
      authenticated: true, available_credits: 125,
      balances: {
        "starknet-sepolia": { available_credits: 125, reserved_credits: 0, spent_credits: 0 },
        "starknet-mainnet": { available_credits: 100, reserved_credits: 0, spent_credits: 0 },
      },
    };
    const fetchStub = async (url: string, opts: any) => {
      fetches++;
      expect(opts?.cache).toBe("no-store");
      return { json: async () => (String(url).includes("owner-action") ? { helper_set: true } : session) };
    };
    const run = new Function(
      "window", "document", "localStorage", "fetch", "CustomEvent", "setInterval", "location",
      walletScript!,
    );
    run(
      windowStub, documentStub,
      { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v) },
      fetchStub,
      class { type: string; detail: any; constructor(type: string, init: any) { this.type = type; this.detail = init?.detail; } },
      () => 0,
      { pathname: "/" },
    );
    const tick = () => new Promise((r) => setTimeout(r, 0));
    await tick(); await tick();
    expect(el("creditsBal").textContent).toBe("125 cr");
    expect(el("sideCredits").textContent).toBe("125 cr");
    expect(el("netTag").textContent).toBe("TESTNET");

    const before = fetches;
    windowStub.__ownerzSetNetworkView("mainnet");
    await tick(); await tick();
    expect(fetches).toBeGreaterThan(before); // switch refetches, no stale cache
    expect(el("creditsBal").textContent).toBe("100 cr");
    expect(el("sideCredits").textContent).toBe("100 cr");
    expect(el("sideNet").textContent).toBe("MAINNET");
    expect(el("balMainnet").textContent).toBe("100 credits");
    expect(el("balSepolia").textContent).toBe("125 credits");

    windowStub.__ownerzSetNetworkView("sepolia");
    await tick(); await tick();
    expect(el("creditsBal").textContent).toBe("125 cr");
    expect(el("sideCredits").textContent).toBe("125 cr");
    expect(el("sideNet").textContent).toBe("TESTNET");
  });

  it("home, app and pricing surfaces refresh credits on network switch", async () => {
    const { readFileSync } = await import("node:fs");
    const web = readFileSync(new URL("../src/web.ts", import.meta.url), "utf8") + readFileSync(new URL("../src/home-client.js", import.meta.url), "utf8");
    const app = readFileSync(new URL("../src/app-page.ts", import.meta.url), "utf8") + readFileSync(new URL("../src/app-client.js", import.meta.url), "utf8");
    const pages = readFileSync(new URL("../src/pages.ts", import.meta.url), "utf8");
    expect(web).toContain('window.addEventListener("ownerz:network", refreshCreditsLabel)');
    expect(web).toContain("data.balances?.[net]?.available_credits");
    expect(app).toContain("refreshBalance(); refreshQuoteGateNote()");
    expect(app).toContain("sess.balances?.[viewNet]?.available_credits");
    expect(pages).toContain('window.addEventListener("ownerz:network", loadTrialCta)');
    expect(pages).toContain("session.balances[viewNet].available_credits");
  });
});
