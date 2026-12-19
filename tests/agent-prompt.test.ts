import { describe, expect, it } from "vitest";
import { appPage } from "../src/app-page";
import { AGENT_INSTALL_MD, homePage } from "../src/web";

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

  it("copies the real install prompt text", () => {
    expect(AGENT_INSTALL_MD).toContain("OWNERZ_API_KEY");
    expect(AGENT_INSTALL_MD).toContain("https://ownerz.naiamstudio.com/mcp");
  });
});
