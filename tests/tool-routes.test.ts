import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { webCatalog } from "../src/app-catalog";
import { toolPath } from "../src/tool-routes";
import { seoLandingPage, seoTools, SEO_SLUG_ALIASES } from "../src/seo-landings";
import { homePage } from "../src/web";
import { appPage } from "../src/app-page";
import { NAVBAR_LINKS, navbarHtml } from "../src/navbar";

const ORIGIN = "https://ownerz.example";

describe("canonical catalog routing", () => {
  it("audits all 138 catalog tools to a direct destination", () => {
    const catalog = webCatalog();
    expect(catalog).toHaveLength(138);
    for (const tool of catalog) {
      const href = toolPath(tool.id);
      expect(href, tool.id).not.toBe("/app");
      expect(href, tool.id).not.toContain("/app?tool=");
      expect(href.startsWith("/"), tool.id).toBe(true);
    }
    expect(toolPath("image_crop")).toBe("/media-studio?tool=image_crop");
    expect(toolPath("clean_metadata")).toBe("/?tool=clean_metadata#catalog");
    expect(toolPath("pdf_merge")).toBe("/everyday/pdf_merge");
    expect(toolPath("chinchon_scorekeeper")).toBe("/chinchon");
    expect(toolPath("secret_vault")).toBe("/vault");
    expect(toolPath("private_channels")).toBe("/chats");
  });

  it("home cards carry direct hrefs and the overlay workspace", () => {
    const html = homePage({ origin: ORIGIN } as never);
    expect(html).toContain("/media-studio?tool=image_crop");
    expect(html).toContain("/?tool=clean_metadata#catalog");
    expect(html).not.toContain("/app?tool=");
    expect(html).toContain("ownerz:close-tool");
    expect(html).toContain('src.searchParams.set("embed","1")');
    expect(html).toContain("/assets/home.js?v=0.33.7");
  });

  it("SEO CTAs use the shared route map and image crop has an alias", () => {
    expect(SEO_SLUG_ALIASES["image-crop-online"]).toBe("crop-image-online");
    const crop = seoLandingPage(ORIGIN, "crop-image-online")!;
    expect(crop).toContain('href="/media-studio?tool=image_crop"');
    for (const tool of seoTools()) {
      const html = seoLandingPage(ORIGIN, tool.slug)!;
      expect(html, tool.id).toContain(`href="${toolPath(tool.id)}"`);
      expect(html, tool.id).not.toContain("/app?tool=");
    }
  });

  it("navbar, sidebar, search and bottom nav point at the home catalog", () => {
    expect(NAVBAR_LINKS.map(([href]) => href)).toContain("/#catalog");
    const nav = navbarHtml("/#catalog");
    expect(nav).toContain('action="/"');
    expect(nav).not.toContain('href="/app"');
  });

  it("workspace client is syntactically valid and session is independent", () => {
    const client = readFileSync(new URL("../src/app-client.js", import.meta.url), "utf8");
    expect(client.trimEnd().endsWith("</script>")).toBe(false);
    expect(client).toContain("const $ = (selector)");
    expect(client).toContain("timeoutMs: 8000");
    expect(client).toContain("Session check unavailable");
    expect(client).toContain("Wallet detection timed out");
    expect(client).toContain('event?.detail?.source !== "app-workspace"');
    const trade = readFileSync(new URL("../src/trade-client.js", import.meta.url), "utf8");
    expect(trade).toContain(String.raw`/^\/trade\/(trade_`);
    expect(appPage(ORIGIN, true)).toContain("/assets/app.js?v=0.33.7");
  });
});

import worker from "../src/index";

describe("legacy /app alias routes", () => {
  const env = { KV: { get: async () => null } } as never;
  const get = (path: string) => worker.fetch(new Request(`${ORIGIN}${path}`), env, {} as never);

  it("preserves tool, filter, returnTo and hash destination", async () => {
    const modal = await get("/app?tool=clean_metadata&filter=free&returnTo=%2Fprojects");
    expect(modal.status).toBe(302);
    expect(modal.headers.get("location")).toBe("/?tool=clean_metadata&filter=free&returnTo=%2Fprojects#catalog");

    const media = await get("/app?tool=image_crop");
    expect(media.headers.get("location")).toBe("/media-studio?tool=image_crop");

    const plain = await get("/app?filter=free&q=pdf&returnTo=%2Fprojects");
    expect(plain.headers.get("location")).toBe("/?filter=free&q=pdf&returnTo=%2Fprojects#catalog");

    const create = await get("/app?tool=private_channels&create=1");
    expect(create.headers.get("location")).toBe("/?tool=private_channels&create=1#catalog");
  });

  it("serves embed workspace and SEO alias", async () => {
    const embed = await get("/app?embed=1&tool=clean_metadata");
    expect(embed.status).toBe(200);
    expect(await embed.text()).toContain("/assets/app.js?v=0.33.7");
    expect(embed.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(embed.headers.get("content-security-policy")).toContain("frame-ancestors 'self'");

    const alias = await get("/image-crop-online");
    expect(alias.status).toBe(301);
    expect(alias.headers.get("location")).toBe("/crop-image-online");
  });
});
