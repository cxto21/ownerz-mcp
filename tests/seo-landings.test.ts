import { describe, expect, it } from "vitest";
import { freeToolsPage, robotsTxt, seoLandingPage, seoTools, sitemapXml } from "../src/seo-landings";
const O = "https://ownerz.naiamstudio.com";
describe("seo landings", () => {
  it("mp4 intent page is indexable, canonical, structured, CTA to tool", () => {
    const h = seoLandingPage(O, "convert-mp4-to-mp3")!;
    expect(h).toContain("<h1>Convert MP4 to MP3 online, free</h1>");
    expect(h).toContain(`rel="canonical" href="${O}/convert-mp4-to-mp3"`);
    expect(h).toContain("FAQPage"); expect(h).toContain("/app?tool=mp4_to_mp3");
    expect(h).toContain("No payment and no sign-in");
  });
  it("paid tool landing is indexable but execution gated", () => {
    const paid = seoTools().find((t) => t.baseCredits > 0)!;
    const h = seoLandingPage(O, paid.slug)!;
    expect(h).toContain("Paid tool"); expect(h).toContain("wallet sign-in and Ownerz credits");
    expect(h).toContain("execution is not free"); expect(h).not.toContain("noindex");
  });
  it("sitemap robots index cover landings, private routes disallowed", () => {
    expect(sitemapXml(O)).toContain(`${O}/convert-mp4-to-mp3`);
    expect(robotsTxt(O)).toContain("Disallow: /api/"); expect(robotsTxt(O)).toContain(`${O}/sitemap.xml`);
    expect(freeToolsPage(O)).toContain("/convert-mp4-to-mp3");
    expect(seoTools().length).toBeGreaterThanOrEqual(20);
  });
});
