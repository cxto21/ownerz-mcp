import { describe, expect, it } from "vitest";
import { appPage } from "../src/app-page";
import { OWNERZ_FAVICONS_BASE64 } from "../src/favicon";
import { pricingPage } from "../src/pages";
import { channelPage } from "../src/private-channels";
import { SITE_TITLE, pageTitle, siteHeadHtml, webManifest } from "../src/site-meta";
import { LLMS_TXT, homePage } from "../src/web";

describe("site identity", () => {
  it("uses Ownerz - Post Quantum Sovereign as the site title everywhere", () => {
    expect(SITE_TITLE).toBe("Ownerz - Post Quantum Sovereign");
    expect(pageTitle()).toBe(SITE_TITLE);
    expect(pageTitle("Pricing")).toBe(`Pricing · ${SITE_TITLE}`);
    const home = homePage("https://ownerz.naiamstudio.com");
    expect(home).toContain(`<title>${SITE_TITLE}</title>`);
    expect(home).toContain(`property="og:title" content="${SITE_TITLE}"`);
    expect(home).toContain(`name="twitter:title" content="${SITE_TITLE}"`);
    expect(home).not.toContain("Ownerz MCP</title>");
    expect(appPage("https://ownerz.naiamstudio.com")).toContain(
      `<title>App · ${SITE_TITLE}</title>`,
    );
    expect(pricingPage({ origin: "https://ownerz.naiamstudio.com" })).toContain(
      `<title>Pricing · ${SITE_TITLE}</title>`,
    );
    expect(channelPage("chan_test")).toContain(
      `<title>Private channel · ${SITE_TITLE}</title>`,
    );
    expect(LLMS_TXT.startsWith(`# ${SITE_TITLE}`)).toBe(true);
  });

  it("serves a transparent butterfly favicon set with crisp sizes", () => {
    for (const size of [16, 32, 48, 180, 192, 512]) {
      const png = Buffer.from(OWNERZ_FAVICONS_BASE64[size], "base64");
      expect(png.subarray(1, 4).toString()).toBe("PNG");
      expect(png.readUInt32BE(16)).toBe(size);
      expect(png.readUInt32BE(20)).toBe(size);
    }
    const head = siteHeadHtml({ origin: "https://ownerz.naiamstudio.com" });
    expect(head).toContain('sizes="32x32"');
    expect(head).toContain('rel="apple-touch-icon" sizes="180x180"');
    expect(head).toContain('rel="manifest" href="/manifest.webmanifest"');
    const manifest = webManifest("https://ownerz.naiamstudio.com");
    expect(manifest.name).toBe(SITE_TITLE);
    expect(manifest.short_name).toBe("Ownerz");
  });
});
