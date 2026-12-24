import { describe, expect, it } from "vitest";
import { findTool, quoteCredits, runDeterministicTool } from "../src/tools/registry";
import { readFileSync } from "node:fs";
// App/channel clients ship as KV assets (/assets/app.js, /assets/channel.js);
// surface assertions cover page HTML plus the client that runs on it.
const APP_CLIENT_JS = readFileSync(new URL("../src/app-client.js", import.meta.url), "utf8");
const CHANNEL_CLIENT_JS = readFileSync(new URL("../src/channel-client.js", import.meta.url), "utf8");

describe("pdf_to_markdown / markdown_to_pdf round trip", () => {
  it("renders markdown to PDF and extracts markdown back", async () => {
    const md = "# Hello Ownerz\n\nSome **bold** text here.\n\n- first item\n- second item\n";
    const pdf = await runDeterministicTool("markdown_to_pdf", { text: md, title: "Test" }) as any;
    expect(pdf.pdf_base64.length).toBeGreaterThan(100);
    const back = await runDeterministicTool("pdf_to_markdown", { pdf_base64: pdf.pdf_base64 }) as any;
    expect(back.pages).toBe(1);
    expect(back.markdown).toContain("Hello Ownerz");
    expect(back.markdown).toContain("first item");
  });
  it("quotes like pdf_to_text", () => {
    const tool = findTool("pdf_to_markdown")!;
    expect(quoteCredits(tool, { pdf_base64: Buffer.from("%PDF" + "x".repeat(150_000)).toString("base64") })).toBe(10 + 2 * 2);
  });
});

describe("qr_generate", () => {
  it("is free and returns a PNG", async () => {
    const result = await runDeterministicTool("qr_generate", { text: "https://ownerz.pages.dev" }) as any;
    const bytes = Buffer.from(result.image_base64, "base64");
    expect(bytes.subarray(1, 4).toString()).toBe("PNG");
    expect(findTool("qr_generate")?.baseCredits).toBe(0);
  });
  it("rejects empty text", async () => {
    await expect(runDeterministicTool("qr_generate", { text: " " })).rejects.toThrow(/required/);
  });
});

describe("image_resize / ocr_image / website_screenshot gating", () => {
  it("image_resize refuses without the Images binding", async () => {
    await expect(runDeterministicTool("image_resize", { image_base64: "AAAA" }))
      .rejects.toMatchObject({ code: "provider_not_enabled", status: 503 });
    expect(findTool("image_resize")?.baseCredits).toBe(2);
  });
  it("ocr_image is live but refuses without binding with declared processor", async () => {
    const tool = findTool("ocr_image");
    expect(tool?.availability).toBe("live");
    expect(tool?.provider).toBe("cloudflare-workers-ai");
    await expect(runDeterministicTool("ocr_image", { image_base64: "AAAA" }))
      .rejects.toMatchObject({ code: "provider_not_enabled", status: 503 });
  });
  it("website_screenshot is live but refuses without binding and validates URLs when enabled", async () => {
    const tool = findTool("website_screenshot");
    expect(tool?.availability).toBe("live");
    await expect(runDeterministicTool("website_screenshot", { url: "https://example.com" }))
      .rejects.toMatchObject({ code: "provider_not_enabled", status: 503 });
    const env = { BROWSER: { quickAction: async () => new Response(new Uint8Array([1])) }, SCREENSHOT_ENABLED: "true", KV: { get: async () => "0", put: async () => {} } } as any;
    await expect(runDeterministicTool("website_screenshot", { url: "http://127.0.0.1/admin" }, env))
      .rejects.toThrow(/Private|Local/);
    const ok = await runDeterministicTool("website_screenshot", { url: "example.com", width: "390" }, env) as any;
    expect(ok.format).toBe("png");
    expect(ok.viewport.width).toBe(390);
  });
});

describe("/app result state regression (palette -> text_to_pdf)", () => {
  it("hidden wins over component display and result clears per run/tool", async () => {
    const { appPage } = await import("../src/app-page");
    const html = appPage("https://ownerz.example") + APP_CLIENT_JS;
    // Root cause: .swatches{display:grid} overrode the hidden attribute.
    expect(html).toContain("[hidden]{display:none!important}");
    expect(html).toContain('$("#swatches").innerHTML = ""');
    // Every run resets the previous tool result first.
    expect(html).toContain("resetResult();\n    if (tool.runMode ===");
    // Binary results show friendly metadata + download, never raw base64.
    expect(html).toContain("PDF ready:");
    expect(html).toContain("Image ready:");
    expect(html).toContain("resultPreview");
    // Palette swatches render after showResult clears them.
    const paletteRun = html.slice(html.indexOf("runLocalPalette"));
    expect(paletteRun.indexOf("showResult(")).toBeLessThan(paletteRun.indexOf("renderSwatches(palette, scope)"));
  });
  it("sticky navbar is not broken by overflow-x hidden", async () => {
    const { appPage } = await import("../src/app-page");
    const html = appPage("https://ownerz.example") + APP_CLIENT_JS;
    expect(html).toContain("overflow-x:clip");
    expect(html).not.toContain("overflow-x:hidden");
    expect(html).toContain("header.brand{position:sticky");
  });
});

describe("/app modal workspace", () => {
  it("opens as modal without scroll jump, deep link + Escape/back close", async () => {
    const { appPage } = await import("../src/app-page");
    const html = appPage("https://ownerz.example") + APP_CLIENT_JS;
    expect(html).toContain('id="modalBackdrop"');
    expect(html).toContain('id="modalClose"');
    expect(html).toContain('role="dialog"');
    expect(html).toContain("openModal()");
    // Modal opens without scroll jump; the only scrollIntoView is the gift
    // trial handler scrolling to the wallet panel after a network switch.
    expect(html.match(/scrollIntoView/g)?.length ?? 0).toBe(2); // + Connect wallet scroll (v0.32.78)
    expect(html).toContain("panel.scrollIntoView");
    expect(html).toContain('event.key === "Escape"');
    expect(html).toContain("popstate");
    expect(html).toContain("body.modal-open{overflow:hidden}");
  });
});

describe("shared navbar and long-address overflow", () => {
  it("renders identical navbar links on every route with only active state differing", async () => {
    const { navbarHtml, NAVBAR_LINKS } = await import("../src/navbar");
    for (const path of ["/", "/#catalog", "/marketplace", "/pricing", "/developers", "/status", "/support", "/terms", "/privacy"]) {
      const html = navbarHtml(path);
      for (const [href, label] of NAVBAR_LINKS) expect(html).toContain(`href="${href}"`);
      expect(html).toContain("ownerz_logotype");
      // v3 shell: top nav + sidebar (+ mobile bottom nav on its routes)
      // each mark the active route once.
      const expectedCurrent = ({ "/": 2, "/#catalog": 3, "/marketplace": 2, "/pricing": 3, "/developers": 2, "/status": 2, "/support": 2 } as Record<string, number>)[path] ?? 0;
      expect(html.match(/aria-current="page"/g)?.length ?? 0).toBe(expectedCurrent);
    }
  });
  it("keeps navbar to product navigation; payment links and badges are catalog tools", async () => {
    const { NAVBAR_LINKS, navbarHtml } = await import("../src/navbar");
    expect(NAVBAR_LINKS.map(([href]) => href)).toEqual(["/", "/#catalog", "/marketplace", "/pricing", "/developers", "/status", "/support"]);
    expect(navbarHtml("/links")).not.toContain("Pay links");
    expect(navbarHtml("/badges")).not.toContain(">Badges<");
    const { webCatalog } = await import("../src/app-catalog");
    const catalog = webCatalog();
    for (const id of ["payment_links", "soulbound_badges"]) {
      const tool = catalog.find((t) => t.id === id);
      expect(tool?.runMode).toBe("panel");
      expect(tool?.params.length).toBeGreaterThan(3);
    }
    const { appPage } = await import("../src/app-page");
    const html = appPage("https://ownerz.example") + APP_CLIENT_JS;
    expect(html).toContain("payment_links");
    expect(html).toContain("soulbound_badges");
    expect(html).toContain("runPanel");
    expect(html).toContain('id="panelList"');
    expect(html).not.toContain("Pay links</a>");
  });
  it("wraps contract addresses anywhere with a copy button", async () => {
    const { NAVBAR_CSS } = await import("../src/navbar");
    expect(NAVBAR_CSS).toContain("overflow-wrap:anywhere");
    expect(NAVBAR_CSS).toContain("word-break:break-all");
    // Navbar stays one row on desktop: logo left, links center, credits right.
    expect(NAVBAR_CSS).toContain('grid-template-areas:"logo nav credits"');
    expect(NAVBAR_CSS).toContain("flex-wrap:nowrap");
    expect(NAVBAR_CSS).not.toContain("flex-wrap:wrap;justify-content:flex-end");
    const { pricingPage } = await import("../src/pages");
    const html = pricingPage({ checkoutContractAddress: "0x07a61d5eedf531733ec4dee406c2b33b2f27b131d39efc60baee02878b3dff2d", paymentsEnabled: true });
    expect(html).toContain('class="contract-address"');
    expect(html).toContain("data-copy=");
    expect(html).toContain('href="/#catalog"');
  });
});
