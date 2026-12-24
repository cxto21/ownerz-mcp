import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { DROPDOWN_CSS, DROPDOWN_SCRIPT } from "../src/dropdown";
import { NAVBAR_CSS, navbarHtml } from "../src/navbar";
import { mediaStudioPage } from "../src/media-studio-page";
import { platformConsolePage } from "../src/platform/console";

const client = readFileSync(new URL("../src/dropdown-client.js", import.meta.url), "utf8");
const mediaClient = readFileSync(new URL("../src/media-studio-client.js", import.meta.url), "utf8");
const everydayClient = readFileSync(new URL("../src/everyday-client.js", import.meta.url), "utf8");

describe("shared Ownerz dropdown system", () => {
  it("ships one surface in navbar CSS and script", () => {
    expect(NAVBAR_CSS).toContain(".oz-dd-button");
    expect(NAVBAR_CSS).toContain(".oz-dd-menu");
    expect(NAVBAR_CSS).toContain(".gift-menu");
    expect(navbarHtml("/")).toContain("/assets/dropdown.js?v=0.33.5");
    expect(DROPDOWN_SCRIPT).toContain("defer");
    expect(DROPDOWN_CSS).toContain("border-radius:2px");
    expect(DROPDOWN_CSS).toContain("min-height:48px");
  });

  it("is an accessible progressive enhancement over the native select", () => {
    for (const token of [
      "aria-haspopup", "listbox", "aria-activedescendant", "aria-selected",
      "MutationObserver", "ArrowDown", "Home", "End", "Escape",
      'new Event("input"', 'new Event("change"',
      "data-ownerz-native-select", "OPTGROUP",
    ]) expect(client).toContain(token);
    // Native select stays in DOM as form/value source; hidden only after enhance.
    expect(client).toContain("oz-dd-native");
    expect(client).not.toContain("select.remove()");
  });

  it("covers representative surfaces through the shared navbar/connect shell", () => {
    const sources = [
      "../src/web.ts", "../src/marketplace.ts", "../src/expiry-page.ts",
      "../src/media-studio-page.ts", "../src/platform/connect.ts",
      "../src/platform/console.ts", "../src/pages.ts",
    ].map((p) => readFileSync(new URL(p, import.meta.url), "utf8")).join("\n");
    expect(sources).toContain("<select");
    expect(readFileSync(new URL("../src/platform/connect.ts", import.meta.url), "utf8"))
      .toContain("DROPDOWN_SCRIPT");
    // Platform console: shared navbar shell carries the enhancer, and
    // every console selector is a native select it enhances (no
    // generic unstyled select surface of its own).
    const consoleHtml = platformConsolePage({ sessionState: "sepolia" });
    expect(consoleHtml).toContain("/assets/dropdown.js?v=");
    expect(consoleHtml).toContain(".oz-dd-button");
    expect(consoleHtml.match(/<select/g)?.length).toBeGreaterThanOrEqual(6);
    expect(consoleHtml).toContain('<select id="pfBillingMode"');
    expect(consoleHtml).toContain('<select id="pfProductSelect"');
  });
});

describe("media aspect ratio", () => {
  it("preview uses contain with auto height, never forced stretch", () => {
    const page = mediaStudioPage();
    expect(page).toContain("object-fit:contain");
    expect(page).toContain("height:auto");
    expect(page).not.toContain(".ms video,.ms canvas,.ms audio{width:100%;max-height:52vh");
    // Owner-chosen combination: Studio Canvas rail/inspector, one open
    // selector/dropzone, filter filmstrip, trim timeline bars.
    expect(page).toContain('id="mediaDropzone"');
    expect(page).toContain('class="rail"');
    expect(page).toContain('id="presets"');
    expect(page).toContain('id="vFilmstrip"');
    expect(page).toContain('id="vTimelineFill"');
    expect(page.match(/type="file"/g)).toHaveLength(1);
    expect(page).not.toContain('id="openPhoto"');
  });

  it("photo preview/export dimensions derive proportionally from natural size", () => {
    expect(mediaClient).toContain("renderPhoto(960,640)");
    expect(mediaClient).toContain("Math.min(1,maxW/w,maxH?maxH/h:1)");
    expect(mediaClient).toContain("c.height=Math.max(2,Math.round(c.width*v.videoHeight/v.videoWidth))");
    expect(mediaClient).toContain("ctx.drawImage(v,0,0,c.width,c.height)");
    // Everyday cover/contain + merge letterbox preserve aspect.
    expect(everydayClient).toContain('fit==="cover"?Math.max(width/bmp.width,height/bmp.height):Math.min(width/bmp.width,height/bmp.height)');
    expect(everydayClient).toContain("const sc=Math.min(w/v.videoWidth,h/v.videoHeight)");
  });
});
