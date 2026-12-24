import { describe, expect, it } from "vitest";
import { checkFraming, evaluateFraming, RESPONSIVE_DEVICES, validatePreviewUrl } from "../src/responsive";
import { appPage } from "../src/app-page";
import { readFileSync } from "node:fs";
// App/channel clients ship as KV assets (/assets/app.js, /assets/channel.js);
// surface assertions cover page HTML plus the client that runs on it.
const APP_CLIENT_JS = readFileSync(new URL("../src/app-client.js", import.meta.url), "utf8");
const CHANNEL_CLIENT_JS = readFileSync(new URL("../src/channel-client.js", import.meta.url), "utf8");

describe("responsive preview devices", () => {
  it("starts with a small set of real widths", () => {
    expect(RESPONSIVE_DEVICES.map((d) => d.width)).toEqual([360, 390, 768, 1280, 1440]);
  });
});

describe("preview URL validation", () => {
  it("adds https and accepts public domains", () => {
    const result = validatePreviewUrl("example.com/path");
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.url.toString()).toBe("https://example.com/path");
  });
  it("rejects local, private, credentialed, and non-http URLs", () => {
    for (const bad of [
      "http://localhost:8787", "https://127.0.0.1/admin", "https://10.0.0.5",
      "https://192.168.1.1", "https://169.254.169.254/latest/meta-data",
      "https://[::1]/", "https://user:pass@example.com", "javascript:alert(1)",
      "https://intranet", "https://box.local",
    ]) {
      expect(validatePreviewUrl(bad).ok, bad).toBe(false);
    }
  });
});

describe("framing evaluation", () => {
  const origin = "https://ownerz-mcp.naiam-founders.workers.dev";
  it("detects X-Frame-Options DENY and SAMEORIGIN", () => {
    expect(evaluateFraming(new Headers({ "x-frame-options": "DENY" }), origin).frameable).toBe(false);
    expect(evaluateFraming(new Headers({ "x-frame-options": "SAMEORIGIN" }), origin).frameable).toBe(false);
  });
  it("CSP frame-ancestors wins over X-Frame-Options", () => {
    const headers = new Headers({
      "x-frame-options": "DENY",
      "content-security-policy": "default-src 'self'; frame-ancestors *",
    });
    expect(evaluateFraming(headers, origin).frameable).toBe(true);
    const none = new Headers({ "content-security-policy": "frame-ancestors 'none'" });
    expect(evaluateFraming(none, origin).frameable).toBe(false);
    const selfOnly = new Headers({ "content-security-policy": "frame-ancestors 'self'" });
    expect(evaluateFraming(selfOnly, origin).frameable).toBe(false);
  });
  it("no restriction means frameable", () => {
    expect(evaluateFraming(new Headers(), origin).frameable).toBe(true);
  });
});

describe("frame check", () => {
  it("follows redirects and revalidates each hop", async () => {
    const fetchFn = (async (url: string) => {
      if (String(url).includes("example.com")) {
        return new Response(null, { status: 302, headers: { location: "https://127.0.0.1/secret" } });
      }
      return new Response(null, { status: 200 });
    }) as typeof fetch;
    const result = await checkFraming("https://example.com", "https://ownerz.example", fetchFn);
    expect("error" in result && result.error).toContain("Redirect blocked");
  });
  it("reports blocked sites honestly from headers", async () => {
    const fetchFn = (async () => new Response(null, {
      status: 200, headers: { "x-frame-options": "SAMEORIGIN" },
    })) as typeof fetch;
    const result = await checkFraming("https://example.com", "https://ownerz.example", fetchFn);
    expect("frameable" in result && result.frameable).toBe(false);
  });
});

describe("/app responsive preview UI", () => {
  const html = appPage("https://ownerz.example") + APP_CLIENT_JS;
  it("offers URL entry, device widths, zoom, rotate, reload, open full", () => {
    for (const marker of ["responsive_preview", "param-", "rpRotate", "rpReload", "rpOpen", "rpStage", "360", "390", "768", "1280", "1440"]) {
      expect(html).toContain(marker);
    }
  });
  it("declares local loading and honest blocking, never proxy stripping", () => {
    expect(html).toContain("does not proxy");
    expect(html).toContain("never strip");
    expect(html).toContain("blocks embedding");
    expect(html).toContain("/api/responsive/frame-check");
    // No allow-same-origin: allow-scripts + allow-same-origin lets framed
    // script reach this page's DOM, where session keys live.
    expect(html).toContain('sandbox", "allow-scripts allow-forms allow-popups"');
    expect(html).not.toContain("allow-same-origin");
    expect(html).not.toContain("allow-top-navigation");
  });
});
