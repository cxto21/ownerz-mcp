import { describe, expect, it } from "vitest";
import { RESERVED_SEO_SLUGS, robotsTxt, seoLandingPage, seoTools, sitemapXml } from "../src/seo-landings";
import { webCatalog } from "../src/app-catalog";
const O = "https://ownerz.naiamstudio.com";
describe("seo landings", () => {
  it("mp4 intent page is indexable, canonical, structured, CTA to tool", () => {
    const h = seoLandingPage(O, "convert-mp4-to-mp3")!;
    expect(h).toContain("<h1>Convert MP4 to MP3 online, free</h1>");
    expect(h).toContain(`rel="canonical" href="${O}/convert-mp4-to-mp3"`);
    expect(h).toContain("FAQPage"); expect(h).toContain("/?tool=mp4_to_mp3#catalog");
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
    expect(sitemapXml(O)).not.toContain("/free-tools"); expect(seoLandingPage(O,"convert-mp4-to-mp3")).toContain("/#catalog");
    expect(seoTools().length).toBe(webCatalog().length); // automatic: every tool, no gaps
  });
  it("slugs are unique and never collide with reserved routes or tool ids", () => {
    const tools = seoTools(), slugs = tools.map((t) => t.slug), ids = new Set(webCatalog().map((t) => t.id));
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const slug of slugs) {
      expect(RESERVED_SEO_SLUGS.has(slug)).toBe(false);
      expect(ids.has(slug)).toBe(false);
      expect(slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(seoLandingPage(O, slug)).toContain(`rel="canonical" href="${O}/${slug}"`);
      expect(sitemapXml(O)).toContain(`${O}/${slug}`);
    }
    // every catalog id covered exactly once
    expect(new Set(tools.map((t) => t.id))).toEqual(ids);
  });
});
