import { describe, expect, it } from "vitest";
import { appPage } from "../src/app-page";
import { homePage } from "../src/web";
import { readFileSync } from "node:fs";
// Home/trade clients ship as KV assets (/assets/home.js, /assets/trade.js).
const HOME_CLIENT_JS = readFileSync(new URL("../src/home-client.js", import.meta.url), "utf8");
const TRADE_CLIENT_JS = readFileSync(new URL("../src/trade-client.js", import.meta.url), "utf8");
// App/channel clients ship as KV assets (/assets/app.js, /assets/channel.js);
// surface assertions cover page HTML plus the client that runs on it.
const APP_CLIENT_JS = readFileSync(new URL("../src/app-client.js", import.meta.url), "utf8");
const CHANNEL_CLIENT_JS = readFileSync(new URL("../src/channel-client.js", import.meta.url), "utf8");

const origin = "https://ownerz.naiamstudio.com";

describe("mobile tool cards stay compact", () => {
  it("clamps /app card descriptions to two lines on mobile and truncates to ~62 chars", () => {
    const html = appPage(origin) + APP_CLIENT_JS;
    expect(html).toContain("@media(max-width:640px){.tool-card{padding:11px 12px;min-height:0");
    expect(html).toContain("-webkit-line-clamp:2;line-clamp:2");
    expect(html).toContain("grid-template-columns:repeat(2,minmax(0,1fr))");
    expect(html).not.toContain(".tool-grid{grid-template-columns:repeat(2,1fr)}");
    expect(html).toContain(".tool-card{min-width:0;max-width:100%;overflow:hidden");
    expect(html).toContain("tool.description.slice(0, 61)");
    // Full description still reaches the popup/workspace.
    expect(html).toContain('$("#workspaceDescription").textContent = tool.description');
  });

  it("clamps home catalog card descriptions to two lines on mobile", () => {
    const html = homePage(origin) + HOME_CLIENT_JS;
    expect(html).toContain(".home-grid{grid-template-columns:repeat(2,minmax(0,1fr))");
    expect(html).toContain("-webkit-line-clamp:2;line-clamp:2");
    const descs = [...html.matchAll(/"desc":"([^"]*)"/g)].map((m) => m[1]);
    expect(descs.length).toBeGreaterThan(10);
    for (const desc of descs) expect(desc.length).toBeLessThanOrEqual(63);
  });
});
