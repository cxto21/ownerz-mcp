import { describe, expect, it } from "vitest";
import { appPage } from "../src/app-page";
import { homePage } from "../src/web";

const origin = "https://ownerz.naiamstudio.com";

describe("mobile tool cards stay compact", () => {
  it("clamps /app card descriptions to two lines on mobile and truncates to ~80 chars", () => {
    const html = appPage(origin);
    expect(html).toContain("@media(max-width:640px){.tool-card{padding:11px 12px;min-height:0");
    expect(html).toContain("-webkit-line-clamp:2;line-clamp:2");
    expect(html).toContain("grid-template-columns:repeat(2,minmax(0,1fr))");
    expect(html).not.toContain(".tool-grid{grid-template-columns:repeat(2,1fr)}");
    expect(html).toContain(".tool-card{min-width:0;max-width:100%;overflow:hidden");
    expect(html).toContain("tool.description.slice(0, 79)");
    // Full description still reaches the popup/workspace.
    expect(html).toContain('$("#workspaceDescription").textContent = tool.description');
  });

  it("clamps home river card descriptions to two lines on mobile", () => {
    const html = homePage(origin);
    expect(html).toContain(".rivers .track .tool{min-height:0");
    expect(html).toContain(".rivers .tool-desc{font-size:12.5px;line-height:1.4;-webkit-line-clamp:2;line-clamp:2}");
    const descs = [...html.matchAll(/<span class="tool-desc">([^<]*)<\/span>/g)].map((m) => m[1]);
    expect(descs.length).toBeGreaterThan(10);
    for (const desc of descs) expect(desc.length).toBeLessThanOrEqual(81);
  });
});
