import { describe, expect, it } from "vitest";
import {
  OWNERZ_PREVIEW_BACKGROUND_PATH,
  OWNERZ_PREVIEW_FAVICON_PATH,
  OWNERZ_PREVIEW_LOGO_PATH,
  OWNERZ_PREVIEW_ROUTES,
  previewButterflyPage,
  previewOrbitalPage,
  previewScrollPage,
} from "../src/previews";

describe("Ownerz modern previews", () => {
  it("exports the three preview routes in order", () => {
    expect(OWNERZ_PREVIEW_ROUTES.map((route) => route.path)).toEqual([
      "/preview-butterfly",
      "/preview-orbital",
      "/preview-scroll",
    ]);
    expect(OWNERZ_PREVIEW_ROUTES.map((route) => route.id)).toEqual(["butterfly", "orbital", "scroll"]);
  });

  it("uses original assets, original typography, noindex, and Proton as an announcement", () => {
    for (const route of OWNERZ_PREVIEW_ROUTES) {
      const html = route.render({ origin: "https://ownerz.example" });
      expect(html).toContain('<meta name="robots" content="noindex,nofollow">');
      expect(html).toContain(OWNERZ_PREVIEW_BACKGROUND_PATH);
      expect(html).toContain(OWNERZ_PREVIEW_LOGO_PATH);
      expect(html).toContain(`href="${OWNERZ_PREVIEW_FAVICON_PATH}"`);
      expect(html).toContain("family=Orbitron");
      expect(html).toContain("family=Inter");
      expect(html).toContain("IBM+Plex+Mono");
      expect(html).toContain("// New integration");
      expect(html).toContain("Proton Mail is now an Ownerz channel.");
      expect(html).not.toContain("Private tools for agents and Proton Mail");
      expect(html).toContain('href="https://ownerz.example/developers"');
    }
  });

  it("pins a full-viewport stage and drives panels from scroll progress", () => {
    for (const html of [previewButterflyPage(), previewOrbitalPage(), previewScrollPage()]) {
      expect(html).toContain("height:430svh");
      expect(html).toContain("position:fixed");
      expect(html).toContain("height:100svh");
      expect(html).toContain('root.style.setProperty("--p"');
      expect(html).toContain('root.style.setProperty("--wing"');
      expect(html).toContain('data-panel="3"');
      expect(html).toContain("@media(prefers-reduced-motion:reduce)");
      expect(html).toContain('window.matchMedia("(prefers-reduced-motion: reduce)")');
    }
  });

  it("gives each direction its distinct scroll mechanic", () => {
    expect(previewButterflyPage()).toContain('body data-preview="butterfly"');
    expect(previewButterflyPage()).toContain("wing-left");
    expect(previewOrbitalPage()).toContain('body data-preview="orbital"');
    expect(previewOrbitalPage()).toContain("tool-orbit");
    expect(previewOrbitalPage()).toContain("Redact PII");
    expect(previewScrollPage()).toContain('body data-preview="scroll"');
    expect(previewScrollPage()).toContain("Scroll. Quote. Run. Verify.");
  });

  it("loads no external imagery beyond Google Fonts", () => {
    for (const route of OWNERZ_PREVIEW_ROUTES) {
      const html = route.render();
      const external = [...html.matchAll(/(?:src|href)="(https?:\/\/[^"]+)"/g)].map((match) => match[1]);
      expect(external.every((url) => url.startsWith("https://fonts.g"))).toBe(true);
      expect(html).not.toContain("three");
    }
  });
});
