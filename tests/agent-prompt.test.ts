import { describe, expect, it } from "vitest";
import { appPage } from "../src/app-page";
import { developersPage } from "../src/pages";
import { AGENT_INSTALL_MD, homePage } from "../src/web";
import { agentPromptJs } from "../src/agent-prompt";

describe("copy prompt to connect agent", () => {
  it("is prominent in the home hero before the wallet panel", () => {
    const html = homePage("https://ownerz.naiamstudio.com");
    const button = html.indexOf("Copy prompt to connect agent");
    expect(button).toBeGreaterThan(-1);
    expect(button).toBeLessThan(html.indexOf('class="wallet-panel"'));
    expect(html).toContain('id="copyAgentPrompt-home"');
    expect(html).toContain('fetch("/agent-install.md"');
    expect(html).toContain("navigator.clipboard.writeText");
    expect(html).toContain('href="/agent-install.md"');
  });

  it("is prominent in the /app hero before the account card", () => {
    const html = appPage("https://ownerz.naiamstudio.com");
    const button = html.indexOf("Copy prompt to connect agent");
    expect(button).toBeGreaterThan(-1);
    expect(button).toBeLessThan(html.indexOf('aria-label="Account"'));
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
      expect(html).toContain("Create new API key");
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

  it("copies the real install prompt text", () => {
    expect(AGENT_INSTALL_MD).toContain("OWNERZ_API_KEY");
    expect(AGENT_INSTALL_MD).toContain("https://ownerz.naiamstudio.com/mcp");
  });
});

describe("one-time API key popup clipboard", () => {
  class FakeEl {
    hidden = false; textContent = ""; value = ""; disabled = false;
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
  function harness(clipboardImpl: (text: string) => Promise<void>) {
    const els: Record<string, FakeEl> = {};
    const ids = ["copyAgentPrompt-t","copyAgentPromptStatus-t","agentKeyState-t","agentKeyList-t","agentKeyCreate-t","agentKeyConnect-t","agentKeyModal-t","agentKeyValue-t","agentKeyCopy-t","agentKeyHide-t","agentKeyCopyStatus-t"];
    for (const id of ids) els["#" + id] = new FakeEl();
    els["#agentKeyModal-t"].hidden = true;
    const documentFake: any = {
      querySelector: (sel: string) => els[sel] ?? null,
      createElement: () => new FakeEl(),
      createTextNode: (text: string) => ({ text }),
      addEventListener: () => {},
      body: new FakeEl(),
      execCommand: () => true,
    };
    const windowFake: any = { isSecureContext: true, addEventListener: () => {}, dispatchEvent: () => true, confirm: () => true };
    const navigatorFake = { clipboard: { writeText: clipboardImpl } };
    const fetchFake = async () => ({ ok: true, json: async () => ({ authenticated: false }) });
    const run = new Function("document", "window", "navigator", "fetch", "location", "Event", agentPromptJs("t"));
    run(documentFake, windowFake, navigatorFake, fetchFake, { pathname: "/" }, class {});
    return { els, windowFake };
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

  it("home developer details explain masked keys and cap the list", () => {
    const html = homePage("https://ownerz.naiamstudio.com");
    expect(html).toContain('id="agentKeyModal-home"');
    expect(html).toContain("shown once");
    expect(html).toContain("cannot be copied again");
    expect(html).toContain("Showing latest 5 of");
    expect(html).not.toContain('<pre id="apiKey">');
  });
});
