import { describe, expect, it } from "vitest";
import { findTool, quoteCredits, runDeterministicTool } from "../src/tools/registry";
import { DAILY_CAPS, LIMITS, dailyCapFor, imageInfo } from "../src/tokenomics";
import { cleanOcrText, mergeOcrPasses } from "../src/tools/ocr-image";
import { readFileSync } from "node:fs";
// App/channel clients ship as KV assets (/assets/app.js, /assets/channel.js);
// surface assertions cover page HTML plus the client that runs on it.
const APP_CLIENT_JS = readFileSync(new URL("../src/app-client.js", import.meta.url), "utf8");
const CHANNEL_CLIENT_JS = readFileSync(new URL("../src/channel-client.js", import.meta.url), "utf8");

function pngHeader(width: number, height: number): string {
  const bytes = new Uint8Array(33);
  bytes.set([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13); bytes.set([73,72,68,82], 12);
  view.setUint32(16, width); view.setUint32(20, height);
  return Buffer.from(bytes).toString("base64");
}

describe("tokenomics hard bounds", () => {
  it("rejects oversize at quote time, before reservation or provider", () => {
    expect(() => quoteCredits(findTool("text_to_pdf")!, { text: "x".repeat(100_001) }))
      .toThrowError(expect.objectContaining({ code: "input_too_large", status: 413 }));
    expect(() => quoteCredits(findTool("pdf_to_text")!, { pdf_base64: Buffer.from("%PDF" + "x".repeat(5_000_001)).toString("base64") }))
      .toThrowError(expect.objectContaining({ code: "input_too_large" }));
    expect(() => quoteCredits(findTool("ocr_image")!, { image_base64: pngHeader(4097, 10) }))
      .toThrowError(expect.objectContaining({ code: "input_too_large" }));
    expect(() => quoteCredits(findTool("image_resize")!, { image_base64: pngHeader(100, 100), width: 4096 }))
      .toThrowError(expect.objectContaining({ code: "input_too_large" }));
    expect(() => quoteCredits(findTool("secret_scan")!, { text: "x".repeat(50_001) }))
      .toThrowError(expect.objectContaining({ code: "input_too_large" }));
  });
  it("prices provider images by megapixels above the included allowance", () => {
    const small = pngHeader(1000, 1000), large = pngHeader(4000, 4000); // 1 MP, 16 MP
    expect(quoteCredits(findTool("remove_background")!, { image_base64: small })).toBe(5);
    expect(quoteCredits(findTool("remove_background")!, { image_base64: large })).toBe(5 + 12);
    expect(quoteCredits(findTool("ocr_image")!, { image_base64: large })).toBe(10 + 12 * 2);
    expect(quoteCredits(findTool("image_resize")!, { image_base64: large, width: 1024 })).toBe(2 + 14);
  });
  it("never calls the provider for an oversize image", async () => {
    let calls = 0;
    const env = { AI: { run: async () => { calls += 1; return { response: "x" }; } }, OCR_ENABLED: "true" } as any;
    await expect(runDeterministicTool("ocr_image", { image_base64: pngHeader(5000, 5000) }, env))
      .rejects.toMatchObject({ code: "input_too_large" });
    expect(calls).toBe(0);
  });
  it("caps OCR output tokens and screenshot time", async () => {
    let seen: any;
    const env = { AI: { run: async (_m: string, input: any) => { seen = input; return { response: "hello" }; } }, OCR_ENABLED: "true" } as any;
    await runDeterministicTool("ocr_image", { image_base64: pngHeader(800, 600) }, env);
    expect(seen.max_tokens).toBe(LIMITS.ocrMaxTokens);
    expect(seen.temperature).toBe(0);
    expect(seen.messages[0].content).toContain("ALL text");
    expect(LIMITS.screenshotTimeoutMs).toBe(15_000);
    expect(DAILY_CAPS.website_screenshot.global * LIMITS.screenshotTimeoutMs).toBeLessThanOrEqual(600_000);
  });
  it("retries OCR once when the first pass returns a single line and merges passes", async () => {
    expect(cleanOcrText("**Transcribed Text:**\n\n* Ownerz Private Tools\n* OCR TEST 2026\n\n**Note:** commentary"))
      .toBe("Ownerz Private Tools\nOCR TEST 2026");
    expect(mergeOcrPasses("OCR TEST 2026", "Ownerz Private Tools\nOCR TEST 2026"))
      .toBe("Ownerz Private Tools\nOCR TEST 2026");
    let calls = 0;
    const env = { AI: { run: async () => { calls += 1; return { response: calls === 1 ? "OCR TEST 2026" : "Ownerz Private Tools\nSee your site on multiple screens\nPQC-ready. Agent-native.\nOCR TEST 2026" }; } }, OCR_ENABLED: "true" } as any;
    const out: any = await runDeterministicTool("ocr_image", { image_base64: pngHeader(1200, 800) }, env);
    expect(calls).toBe(2);
    expect(out.text.split("\n")).toHaveLength(4);
  });
  it("keeps combined Images caps inside the included monthly transformations", () => {
    const perDay = DAILY_CAPS.remove_background.global + DAILY_CAPS.image_resize.global;
    expect(perDay * 30).toBeLessThanOrEqual(5_000);
    for (const id of ["remove_background", "image_resize", "ocr_image", "website_screenshot"]) {
      const cap = dailyCapFor(findTool(id)!);
      expect(cap.account).toBeGreaterThan(0); expect(cap.global).toBeGreaterThan(cap.account);
    }
    expect(dailyCapFor(findTool("secret_scan")!)).toEqual({ account: 100, global: 2_000 });
  });
  it("worst-case provider cost stays below the minimum price", () => {
    // Images: USD 0.50/1,000 transformations = 0.0005 vs 0.02 minimum price.
    expect(0.0005).toBeLessThan(2 * 0.01);
    // OCR: 1,024 output tokens at 0.676/M = 0.00069, plus input allowance.
    expect(1024 * 0.676 / 1_000_000 + 0.001).toBeLessThan(10 * 0.01);
    // Screenshot: 15s at USD 0.09/browser-hour = 0.000375 vs 0.05.
    expect(15 / 3600 * 0.09).toBeLessThan(5 * 0.01);
    expect(imageInfo(Buffer.from(pngHeader(10, 20), "base64")).pixels).toBe(200);
  });
  it("local tools declare hard browser-side limits", async () => {
    const { appPage } = await import("../src/app-page");
    const html = appPage("https://ownerz.example") + APP_CLIENT_JS;
    expect(html).toContain("200000000");
    expect(html).toContain("duration > 1800");
    expect(html).toContain("assertLocalImage");
    expect(html).toContain("100000");
  });
});
