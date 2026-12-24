import { describe, expect, it } from "vitest";
import { appPage } from "../src/app-page";
import { developersPage } from "../src/pages";
import { AGENT_INSTALL_MD, homePage } from "../src/web";
import { AGENT_PROMPT_CSS, agentPromptJs } from "../src/agent-prompt";
import { readFileSync } from "node:fs";
// Home/trade clients ship as KV assets (/assets/home.js, /assets/trade.js).
const HOME_CLIENT_JS = readFileSync(new URL("../src/home-client.js", import.meta.url), "utf8");
const TRADE_CLIENT_JS = readFileSync(new URL("../src/trade-client.js", import.meta.url), "utf8");

describe("copy prompt to connect agent", () => {
  it("is reachable from the home hero and below the fold (first-screen diet)", () => {
    const html = homePage("https://ownerz.naiamstudio.com") + HOME_CLIENT_JS;
    const button = html.indexOf("Copy prompt to connect agent");
    expect(button).toBeGreaterThan(-1);
    expect(html).toContain('href="#connect-agent"');
    expect(button).toBeGreaterThan(html.indexOf('class="wallet-panel"'));
    expect(html).toContain('id="copyAgentPrompt-home"');
    expect(html).toContain('fetch("/agent-install.md"');
    expect(html).toContain("navigator.clipboard.writeText");
    expect(html).toContain('href="/agent-install.md"');
  });

  it("is reachable from the /app hero, catalog first (first-screen diet)", () => {
    const html = appPage("https://ownerz.naiamstudio.com");
    const button = html.indexOf("Copy prompt to connect agent");
    expect(button).toBeGreaterThan(-1);
    expect(html).toContain('href="#connect-agent-app"');
    expect(html.indexOf('aria-label="Tool catalog"')).toBeLessThan(html.indexOf('aria-label="Account"'));
    expect(html).toContain('id="copyAgentPrompt-app"');
    expect(html).toContain('fetch("/agent-install.md"');
  });

  it("puts masked API-key access beside the prompt on home, app, and developers", () => {
    for (const html of [
      homePage("https://ownerz.naiamstudio.com"),
      appPage("https://ownerz.naiamstudio.com"),
      developersPage({ origin: "https://ownerz.naiamstudio.com" }),
    ]) {
      expect(html).toContain("API key access");
      expect(html).toContain("Create API key");
      expect(html).toContain("Delete");
      expect(html).toContain("Latest");
      expect(html).not.toContain("window.confirm");
      expect(html).toContain("Existing keys stay masked");
      expect(html).toContain('api("/api/keys", { method: "POST"');
      expect(html).toContain("/rotate");
      expect(html).toContain("shown once");
      expect(html).toContain("Copy API key");
    }
  });

  it("developers CTA reflects a connected wallet instead of restarting connect/claim", () => {
    const html = developersPage({ origin: "https://ownerz.naiamstudio.com" });
    expect(html).toContain("data-ownerz-trial-cta");
    expect(html).toContain('fetch("/api/session"');
    expect(html).toContain("Wallet connected · open app");
    expect(html).toContain("Trial already claimed for this wallet");
    expect(html).toContain("Manage API key");
    expect(html).toContain('id="copyAgentPrompt-developers"');
  });

  it("panel styling is self-contained so /developers matches home glass/buttons/type", () => {
    // /developers defines no global pill-button rule and Orbitron h3;
    // the shared panel must carry its own scoped styles on every route.
    for (const html of [
      homePage("https://ownerz.naiamstudio.com"),
      appPage("https://ownerz.naiamstudio.com"),
      developersPage({ origin: "https://ownerz.naiamstudio.com" }),
    ]) {
      expect(html).toContain(AGENT_PROMPT_CSS);
    }
    expect(AGENT_PROMPT_CSS).toContain(".agent-prompt button,.agent-key-dialog button{");
    expect(AGENT_PROMPT_CSS).toContain('font-family:"IBM Plex Mono"');
    expect(AGENT_PROMPT_CSS).toContain("background:#eef3ff;color:#050812");
    expect(AGENT_PROMPT_CSS).toContain("border-radius:2px");
    expect(AGENT_PROMPT_CSS).toContain(".agent-prompt button.secondary");
    expect(AGENT_PROMPT_CSS).toContain("backdrop-filter:blur(16px) saturate(1.45)");
    expect(AGENT_PROMPT_CSS).toContain(".agent-key-access h3{");
    expect(AGENT_PROMPT_CSS).toContain("text-transform:none");
    expect(AGENT_PROMPT_CSS).not.toContain("var(--muted");
  });

  it("copies the real install prompt text", () => {
    expect(AGENT_INSTALL_MD).toContain("OWNERZ_API_KEY");
    expect(AGENT_INSTALL_MD).toContain("https://ownerz.naiamstudio.com/mcp");
  });
});

describe("one-time API key popup clipboard", () => {
  class FakeEl {
    hidden = false; textContent = ""; value = ""; disabled = false; dataset: Record<string,string> = {}; className = "";
    selected = false; focused = false; children: unknown[] = [];
    handlers: Record<string, Function> = {};
    addEventListener(name: string, fn: Function) { this.handlers[name] = fn; }
    appendChild(child: unknown) { this.children.push(child); }
    append(...children: unknown[]) { this.children.push(...children); }
    setAttribute() {}
    focus() { this.focused = true; }
    select() { this.selected = true; }
    click() { return this.handlers.click?.({ target: this }); }
    scrollIntoView() {}
    remove() {}
    style: Record<string,string> = {};
  }
  function harness(clipboardImpl: (text: string) => Promise<void>, fetchImpl?: (url: string, opts?: any) => Promise<any>) {
    const els: Record<string, FakeEl> = {};
    const ids = ["copyAgentPrompt-t","copyAgentPromptStatus-t","agentKeyState-t","agentKeyList-t","agentKeyCreate-t","agentKeyConnect-t","agentKeyModal-t","agentKeyValue-t","agentKeyCopy-t","agentKeyHide-t","agentKeyCopyStatus-t"];
    for (const id of ids) els["#" + id] = new FakeEl();
    els["#agentKeyModal-t"].hidden = true;
    const grantList = new FakeEl();
    const scoped: Record<string, FakeEl> = {
      '[data-action="copy-prompt"]': els["#copyAgentPrompt-t"],
      '[data-action="create-key"]': els["#agentKeyCreate-t"],
      "[data-key-list]": els["#agentKeyList-t"],
      "[data-grant-list]": grantList,
      "[data-key-modal]": els["#agentKeyModal-t"],
      '[data-action="copy-key"]': els["#agentKeyCopy-t"],
      '[data-action="hide-key"]': els["#agentKeyHide-t"],
    };
    const root: any = new FakeEl();
    root.querySelector = (sel: string) => scoped[sel] ?? els[sel] ?? null;
    (els["#agentKeyModal-t"] as any).querySelector = root.querySelector;
    const documentFake: any = {
      querySelector: (sel: string) => sel.startsWith("[data-ownerz-key-panel") ? root : els[sel] ?? null,
      createElement: () => new FakeEl(),
      createTextNode: (text: string) => ({ text }),
      addEventListener: () => {},
      body: new FakeEl(),
      execCommand: () => true,
    };
    const windowFake: any = { isSecureContext: true, addEventListener: () => {}, dispatchEvent: () => true, confirm: () => true };
    const navigatorFake = { clipboard: { writeText: clipboardImpl } };
    const fetchFake = fetchImpl ?? (async () => ({ ok: true, json: async () => ({ authenticated: false }) }));
    const run = new Function("document", "window", "navigator", "fetch", "location", "Event", agentPromptJs("t"));
    run(documentFake, windowFake, navigatorFake, fetchFake, { pathname: "/" }, class {});
    return { els, windowFake, documentFake };
  }

  it("shows key selected in popup, copies exact key, close clears it", async () => {
    let copied = "";
    const { els, windowFake } = harness(async (text) => { copied = text; });
    await new Promise((r) => setTimeout(r, 0));
    expect(windowFake.ownerzShowApiKeyOnce("ownerz_e2e_secret_value", "rotated")).toBe(true);
    expect(els["#agentKeyModal-t"].hidden).toBe(false);
    expect(els["#agentKeyValue-t"].value).toBe("ownerz_e2e_secret_value");
    expect(els["#agentKeyValue-t"].selected).toBe(true);
    expect(windowFake.ownerzApiKeyRevealOpen()).toBe(true);
    await els["#agentKeyCopy-t"].click();
    expect(copied).toBe("ownerz_e2e_secret_value");
    expect(els["#agentKeyCopyStatus-t"].textContent).toContain("Copied");
    await els["#agentKeyHide-t"].click();
    expect(els["#agentKeyModal-t"].hidden).toBe(true);
    expect(els["#agentKeyValue-t"].value).toBe("");
    expect(windowFake.ownerzApiKeyRevealOpen()).toBe(false);
    await els["#agentKeyCopy-t"].click();
    expect(els["#agentKeyCopyStatus-t"].textContent).toContain("cannot be copied again");
  });

  it("falls back to selection copy when Clipboard API rejects", async () => {
    const { els, windowFake } = harness(async () => { throw new Error("denied"); });
    await new Promise((r) => setTimeout(r, 0));
    windowFake.ownerzShowApiKeyOnce("ownerz_fallback_value", "created");
    await els["#agentKeyCopy-t"].click();
    expect(els["#agentKeyCopyStatus-t"].textContent).toContain("Copied");
  });

  it("home has one masked key panel and developer details carry no key manager", () => {
    const html = homePage("https://ownerz.naiamstudio.com") + HOME_CLIENT_JS;
    expect(html).toContain('id="agentKeyModal-home"');
    expect(html).toContain("shown once");
    expect(html).toContain("cannot be copied again");
    expect(html).toContain("Showing latest ");
    expect(html).not.toContain('<pre id="apiKey">');
    expect(html).not.toContain('id="keyList"');
    expect(html).not.toContain('id="walletKeys"');
    expect(html.match(/id="agent-access-/g)).toHaveLength(1);
  });
  it("portals the popup to body so backdrop-filter cannot trap it off-screen", async () => {
    let copied = "";
    const { els, windowFake, documentFake } = harness(async (t) => { copied = t; });
    await new Promise((r) => setTimeout(r, 0));
    expect(documentFake.body.children).toContain(els["#agentKeyModal-t"]);
    windowFake.ownerzShowApiKeyOnce("ownerz_portal_value", "created");
    expect(els["#agentKeyModal-t"].hidden).toBe(false);
    await els["#agentKeyCopy-t"].click();
    expect(copied).toBe("ownerz_portal_value");
  });

  it("lists newest first with Latest, two-step rotate shows popup, delete revokes", async () => {
    const calls: string[] = [];
    const keys = [
      { key_id: "k_old", kind: "user", key_prefix: "ownerz_old1", status: "active", spending_cap_credits: 100, expires_at: 2000000000, created_at: 1000, current: true },
      { key_id: "k_new", kind: "user", key_prefix: "ownerz_new1", status: "active", spending_cap_credits: 100, expires_at: 2000000000, created_at: 2000, current: false },
    ];
    const fetchImpl = async (url: string, opts?: any) => {
      calls.push((opts?.method || "GET") + " " + url);
      const json = async () => url === "/api/session" ? { authenticated: true, step_up_fresh: true, wallet_address: "0x1234567890abcdef", available_credits: 10 }
        : url.endsWith("/rotate") ? { api_key: "ownerz_rotated_value" }
        : url.endsWith("/revoke") ? { status: "revoked" }
        : { api_keys: keys };
      return { ok: true, json };
    };
    const { els } = harness(async () => {}, fetchImpl);
    await new Promise((r) => setTimeout(r, 10));
    const rows = els["#agentKeyList-t"].children as any[];
    expect(rows).toHaveLength(2);
    const firstText = JSON.stringify(rows[0]);
    expect(firstText).toContain("ownerz_new1");
    expect(firstText).not.toContain("ownerz_new1234");
    // rotate needs two clicks, no confirm dialog
    const actions = rows[0].children[1];
    const rotateBtn = actions.children[0];
    const deleteBtn = actions.children[1];
    expect(deleteBtn.textContent).toBe("Delete");
    await rotateBtn.click();
    expect(calls.some((c) => c.includes("/rotate"))).toBe(false);
    expect(rotateBtn.textContent).toContain("Confirm rotate");
    await rotateBtn.click();
    await new Promise((r) => setTimeout(r, 10));
    expect(calls.some((c) => c === "POST /api/keys/k_new/rotate")).toBe(true);
    expect(els["#agentKeyModal-t"].hidden).toBe(false);
    expect(els["#agentKeyValue-t"].value).toBe("ownerz_rotated_value");
    expect(els["#agentKeyValue-t"].selected).toBe(true);
    // delete also two-step
    await deleteBtn.click();
    expect(calls.some((c) => c.includes("/revoke"))).toBe(false);
    await deleteBtn.click();
    await new Promise((r) => setTimeout(r, 10));
    expect(calls.some((c) => c === "POST /api/keys/k_new/revoke")).toBe(true);
  });
});

describe("step-up signature happens before any key change", () => {
  class FakeEl2 {
    hidden = false; textContent = ""; value = ""; disabled = false; dataset: Record<string,string> = {}; className = "";
    children: unknown[] = []; handlers: Record<string, Function> = {}; style: Record<string,string> = {};
    addEventListener(name: string, fn: Function) { this.handlers[name] = fn; }
    appendChild(child: unknown) { this.children.push(child); }
    append(...children: unknown[]) { this.children.push(...children); }
    setAttribute() {} focus() {} select() {}
    click() { return this.handlers.click?.({ target: this }); }
    remove() {}
  }
  function harness2(fetchImpl: (url: string, opts?: any) => Promise<any>, stepUp?: () => Promise<void>) {
    const els: Record<string, FakeEl2> = {};
    for (const id of ["copyAgentPrompt-t","copyAgentPromptStatus-t","agentKeyState-t","agentKeyList-t","agentKeyCreate-t","agentKeyConnect-t","agentKeyModal-t","agentKeyValue-t","agentKeyCopy-t","agentKeyHide-t","agentKeyCopyStatus-t"]) els["#" + id] = new FakeEl2();
    els["#agentKeyModal-t"].hidden = true;
    const scoped: Record<string, FakeEl2> = {
      '[data-action="copy-prompt"]': els["#copyAgentPrompt-t"],
      '[data-action="create-key"]': els["#agentKeyCreate-t"],
      "[data-key-list]": els["#agentKeyList-t"],
      "[data-grant-list]": new FakeEl2(),
      "[data-key-modal]": els["#agentKeyModal-t"],
      '[data-action="copy-key"]': els["#agentKeyCopy-t"],
      '[data-action="hide-key"]': els["#agentKeyHide-t"],
    };
    const root: any = new FakeEl2();
    root.querySelector = (sel: string) => scoped[sel] ?? els[sel] ?? null;
    (els["#agentKeyModal-t"] as any).querySelector = root.querySelector;
    const documentFake: any = { querySelector: (sel: string) => sel.startsWith("[data-ownerz-key-panel") ? root : els[sel] ?? null, createElement: () => new FakeEl2(), createTextNode: (text: string) => ({ text }), addEventListener: () => {}, body: new FakeEl2(), execCommand: () => true };
    const windowFake: any = { isSecureContext: true, addEventListener: () => {}, dispatchEvent: () => true, location: { href: "" } };
    if (stepUp) windowFake.ownerzStepUp = stepUp;
    const run = new Function("document", "window", "navigator", "fetch", "location", "Event", agentPromptJs("t"));
    run(documentFake, windowFake, { clipboard: { writeText: async () => {} } }, fetchImpl, { pathname: "/developers" }, class {});
    return { els, windowFake };
  }
  const tick = () => new Promise((r) => setTimeout(r, 10));

  it("signs first, then creates, then shows the popup with inline display", async () => {
    const order: string[] = [];
    let fresh = false;
    const fetchImpl = async (url: string, opts?: any) => {
      order.push((opts?.method || "GET") + " " + url);
      const json = async () => url === "/api/session"
        ? { authenticated: true, step_up_fresh: fresh, wallet_address: "0x1234567890abcdef", available_credits: 10 }
        : url === "/api/keys" && opts?.method === "POST" ? { api_key: "ownerz_created_after_sign" }
        : { api_keys: [] };
      return { ok: true, json };
    };
    const { els } = harness2(fetchImpl, async () => { order.push("STEP_UP_SIGN"); fresh = true; });
    await tick();
    expect(els["#agentKeyCreate-t"].textContent).toContain("Sign once");
    await els["#agentKeyCreate-t"].click();
    await tick();
    expect(order.indexOf("STEP_UP_SIGN")).toBeGreaterThan(-1);
    expect(order.indexOf("STEP_UP_SIGN")).toBeLessThan(order.indexOf("POST /api/keys"));
    expect(els["#agentKeyModal-t"].hidden).toBe(false);
    expect(els["#agentKeyModal-t"].style.display).toBe("grid");
    expect(els["#agentKeyModal-t"].style.zIndex).toBe("2147483647");
    expect(els["#agentKeyValue-t"].value).toBe("ownerz_created_after_sign");
  });

  it("creates nothing when the signature is rejected", async () => {
    const calls: string[] = [];
    const fetchImpl = async (url: string, opts?: any) => {
      calls.push((opts?.method || "GET") + " " + url);
      return { ok: true, json: async () => url === "/api/session"
        ? { authenticated: true, step_up_fresh: false, wallet_address: "0x1234567890abcdef", available_credits: 10 }
        : { api_keys: [] } };
    };
    const { els } = harness2(fetchImpl, async () => { throw new Error("User rejected the signature"); });
    await tick();
    await els["#agentKeyCreate-t"].click();
    await tick();
    expect(calls).not.toContain("POST /api/keys");
    expect(els["#agentKeyModal-t"].hidden).toBe(true);
    expect(els["#agentKeyState-t"].textContent).toContain("rejected");
  });

  it("without a wallet client (developers) it routes to sign first and changes nothing", async () => {
    const calls: string[] = [];
    const fetchImpl = async (url: string, opts?: any) => {
      calls.push((opts?.method || "GET") + " " + url);
      return { ok: true, json: async () => url === "/api/session"
        ? { authenticated: true, step_up_fresh: false, wallet_address: "0x1234567890abcdef", available_credits: 10 }
        : { api_keys: [] } };
    };
    const { els, windowFake } = harness2(fetchImpl);
    await tick();
    await els["#agentKeyCreate-t"].click();
    await tick();
    expect(calls).not.toContain("POST /api/keys");
    expect(windowFake.location.href).toContain("returnTo=%2Fdevelopers");
    expect(els["#agentKeyState-t"].textContent).toContain("No key was changed");
  });

  it("modal carries inline fixed positioning in served HTML on all three pages", () => {
    for (const html of [homePage("https://ownerz.naiamstudio.com"), appPage("https://ownerz.naiamstudio.com"), developersPage({ origin: "https://ownerz.naiamstudio.com" })]) {
      expect(html).toContain("z-index:2147483647");
      expect(html).toContain("ensureFreshSignature");
      expect(html).not.toContain('addEventListener("focus", refreshKeys)');
    }
  });
});
