import { describe, expect, it } from "vitest";
import { appPage } from "../src/app-page";
import { OWNERZ_FAVICONS_BASE64 } from "../src/favicon";
import { pricingPage } from "../src/pages";
import { channelPage } from "../src/private-channels";
import { readFileSync } from "node:fs";
import { SITE_TITLE, pageTitle, siteHeadHtml, webManifest } from "../src/site-meta";
import { LLMS_TXT, homePage } from "../src/web";
// Home/trade clients ship as KV assets (/assets/home.js, /assets/trade.js).
const HOME_CLIENT_JS = readFileSync(new URL("../src/home-client.js", import.meta.url), "utf8");
const TRADE_CLIENT_JS = readFileSync(new URL("../src/trade-client.js", import.meta.url), "utf8");

describe("site identity", () => {
  it("every shell carries exactly one viewport meta (no 980px phone shrink)", () => {
    const count = (html: string) => html.split('name="viewport"').length - 1;
    expect(count(siteHeadHtml({}))).toBe(1);
    expect(count(homePage("https://ownerz.naiamstudio.com"))).toBe(1);
    expect(count(appPage("https://ownerz.naiamstudio.com"))).toBe(1);
    expect(count(pricingPage({ origin: "https://ownerz.naiamstudio.com" }))).toBe(1);
    expect(count(channelPage("chan_test"))).toBe(1);
  });

  it("uses Ownerz - Post Quantum Sovereign as the site title everywhere", () => {
    expect(SITE_TITLE).toBe("Ownerz - Post Quantum Sovereign");
    expect(pageTitle()).toBe(SITE_TITLE);
    expect(pageTitle("Pricing")).toBe(`Pricing · ${SITE_TITLE}`);
    const home = homePage("https://ownerz.naiamstudio.com") + HOME_CLIENT_JS;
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

  it("states the PQC-first, never-the-bottleneck criterion in llms.txt", () => {
    expect(LLMS_TXT).toContain("PQC-first, never the");
    expect(LLMS_TXT).toContain("hybrid classical+PQC is a");
    expect(LLMS_TXT).toContain("classical-only is an explicit, labeled fallback");
    expect(LLMS_TXT).toContain("never a silent downgrade");
    expect(LLMS_TXT).toContain("Versioned algorithm identifiers");
    const agents = readFileSync(new URL("../AGENTS.md", import.meta.url), "utf8");
    const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
    const pqc = readFileSync(new URL("../docs/pqc.md", import.meta.url), "utf8");
    for (const text of [agents, readme, pqc]) {
      expect(text).toContain("never the bottleneck");
      expect(text).toContain("silent");
    }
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

  it("serves a 1200x630 large-image social card from original assets", () => {
    const head = siteHeadHtml({ origin: "https://ownerz.naiamstudio.com" });
    expect(head).toContain(
      'property="og:image" content="https://ownerz.naiamstudio.com/assets/ownerz-og.jpg?v=0.32.1"',
    );
    expect(head).toContain('property="og:image:width" content="1200"');
    expect(head).toContain('property="og:image:height" content="630"');
    expect(head).toContain('property="og:image:type" content="image/jpeg"');
    expect(head).toContain('name="twitter:card" content="summary_large_image"');
    expect(head).not.toContain("ownerz-butterfly-favicon-512.png?v=0.29.1\"");

    const jpeg = readFileSync(new URL("../public/ownerz-og.jpg", import.meta.url));
    expect(jpeg.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    // Walk JPEG markers to the start-of-frame segment carrying dimensions.
    let offset = 2;
    let width = 0;
    let height = 0;
    while (offset < jpeg.length - 9) {
      expect(jpeg[offset]).toBe(0xff);
      const marker = jpeg[offset + 1];
      const length = jpeg.readUInt16BE(offset + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        height = jpeg.readUInt16BE(offset + 5);
        width = jpeg.readUInt16BE(offset + 7);
        break;
      }
      offset += 2 + length;
    }
    expect({ width, height }).toEqual({ width: 1200, height: 630 });
  });
});
