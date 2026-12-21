import { afterEach, describe, expect, it, vi } from "vitest";
import {
  capProviderText, decodeBase64Capped, readResponseBytesCapped,
  readResponseBytesTruncated, requireText, withProviderTimeout,
} from "../src/tools/shared";
import { OwnerzError } from "../src/types";
import { imageResizeTool } from "../src/tools/image-resize";
import { removeBackgroundTool } from "../src/tools/remove-background";
import { websiteScreenshotTool } from "../src/tools/website-screenshot";
import { ocrImageTool } from "../src/tools/ocr-image";
import { pdfToTextTool } from "../src/tools/pdf-to-text";
import { pdfToMarkdownTool } from "../src/tools/pdf-to-markdown";
import { transcribeVideoTool, fetchTranscribeMedia } from "../src/tools/transcribe-video";
import { extractReadable, fetchZorProxy, fetchZorRaw } from "../src/tools/zor-proxy";
import { executeCleanMetadata } from "../src/tools/clean-metadata";
import { qrGenerateTool } from "../src/tools/qr-generate";
import { markdownToPdfTool } from "../src/tools/markdown-to-pdf";
import { textToPdfTool } from "../src/tools/text-to-pdf";

// Negative vectors from the Starknet L1 PQC best-practices review,
// provider/tool output bounds slice: provider and fetch response bodies
// are read with streaming caps (Content-Length fast fail, cancel on
// exceed), provider text/numbers are bounded before processing, base64
// is rejected from encoded length before decoding, and provider binding
// calls carry a timeout. Valid inputs keep their previous behavior.

const tooLarge = () => new OwnerzError("provider_output_too_large", "too large", 502);

/** Endless body: proves the reader cancels instead of buffering forever. */
function endlessResponse(chunkBytes = 1024, headers: Record<string, string> = {}) {
  const state = { cancelled: false, pulls: 0 };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      state.pulls += 1;
      controller.enqueue(new Uint8Array(chunkBytes).fill(7));
    },
    cancel() { state.cancelled = true; },
  });
  return { response: new Response(stream, { headers }), state };
}

function chunkedResponse(chunks: Uint8Array[], headers: Record<string, string> = {}) {
  const state = { cancelled: false };
  let index = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index < chunks.length) controller.enqueue(chunks[index++]);
      else controller.close();
    },
    cancel() { state.cancelled = true; },
  });
  return { response: new Response(stream, { headers }), state };
}

/** Minimal PNG header with readable 8x8 dimensions for validatedImage. */
function pngBase64(): string {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12); // IHDR
  view.setUint32(16, 8);
  view.setUint32(20, 8);
  return Buffer.from(bytes).toString("base64");
}

const imagesEnv = (response: Response) => ({
  IMAGES: {
    input: () => ({ transform: () => ({ output: async () => ({ response: () => response }) }) }),
  },
  REMOVE_BACKGROUND_ENABLED: "true",
}) as never;

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("readResponseBytesCapped", () => {
  it("returns a body within the cap unchanged", async () => {
    const { response } = chunkedResponse([new Uint8Array([1, 2]), new Uint8Array([3])]);
    await expect(readResponseBytesCapped(response, 10, tooLarge))
      .resolves.toEqual(new Uint8Array([1, 2, 3]));
  });

  it("fails fast on a declared Content-Length over the cap, without reading", async () => {
    const { response, state } = endlessResponse(1024, { "content-length": "999999" });
    await expect(readResponseBytesCapped(response, 100, tooLarge))
      .rejects.toMatchObject({ code: "provider_output_too_large", status: 502 });
    expect(state.pulls).toBeLessThanOrEqual(1);
    expect(state.cancelled).toBe(true);
  });

  it("cancels an endless body as soon as the streamed cap is exceeded", async () => {
    const { response, state } = endlessResponse(1024);
    await expect(readResponseBytesCapped(response, 4096, tooLarge))
      .rejects.toMatchObject({ code: "provider_output_too_large" });
    expect(state.cancelled).toBe(true);
    expect(state.pulls).toBeLessThan(20);
  });

  it("ignores a lying small Content-Length; the streamed count wins", async () => {
    const { response, state } = endlessResponse(512, { "content-length": "10" });
    await expect(readResponseBytesCapped(response, 1024, tooLarge)).rejects.toThrow("too large");
    expect(state.cancelled).toBe(true);
  });

  it("ignores a garbage Content-Length instead of trusting it", async () => {
    const { response } = chunkedResponse([new Uint8Array([9])], { "content-length": "1e9" });
    await expect(readResponseBytesCapped(response, 10, tooLarge))
      .resolves.toEqual(new Uint8Array([9]));
  });

  it("fails closed on a NaN cap instead of disabling the bound", async () => {
    const { response } = chunkedResponse([new Uint8Array([1])]);
    await expect(readResponseBytesCapped(response, Number.NaN, tooLarge)).rejects.toThrow("too large");
  });
});

describe("readResponseBytesTruncated", () => {
  it("returns the capped prefix and reports truncation", async () => {
    const { response, state } = endlessResponse(100);
    const out = await readResponseBytesTruncated(response, 250);
    expect(out.bytes).toBe(250);
    expect(out.data.length).toBe(250);
    expect(out.truncated).toBe(true);
    expect(state.cancelled).toBe(true);
  });

  it("a NaN cap reads zero bytes, never unbounded", async () => {
    const { response } = chunkedResponse([new Uint8Array([1, 2, 3])]);
    const out = await readResponseBytesTruncated(response, Number.NaN);
    expect(out.bytes).toBe(0);
    expect(out.truncated).toBe(true);
  });
});

describe("bounded input helpers", () => {
  it("decodeBase64Capped rejects from encoded length before decoding", () => {
    expect(() => decodeBase64Capped("A".repeat(10_000), 100, "pdf_base64"))
      .toThrowError(expect.objectContaining({ code: "input_too_large", status: 413 }));
    expect(() => decodeBase64Capped({ toString: () => "AAAA" }, 100, "pdf_base64"))
      .toThrowError(expect.objectContaining({ code: "invalid_input" }));
    expect(decodeBase64Capped(Buffer.from("hi").toString("base64"), 100, "pdf_base64"))
      .toEqual(new Uint8Array([104, 105]));
  });

  it("requireText fails closed on structured values, keeps plain coercion", () => {
    expect(() => requireText({ text: { toString: () => "x".repeat(200_000) } }))
      .toThrowError(expect.objectContaining({ code: "invalid_input" }));
    expect(() => requireText({ text: ["a"] })).toThrow(/must be a string/);
    expect(requireText({ text: 42 })).toBe("42");
  });

  it("capProviderText bounds strings and drops non-strings", () => {
    expect(capProviderText("abcdef", 3)).toBe("abc");
    expect(capProviderText({ evil: true }, 3)).toBe("");
    expect(capProviderText(undefined, 3)).toBe("");
  });

  it("withProviderTimeout rejects a hung provider call", async () => {
    vi.useFakeTimers();
    const pending = withProviderTimeout(new Promise(() => {}), 1_000, "Provider");
    const assertion = expect(pending).rejects.toMatchObject({ code: "provider_failed", status: 502 });
    await vi.advanceTimersByTimeAsync(1_001);
    await assertion;
  });
});

describe("provider image tools stream-cap their output", () => {
  it("remove_background cancels an oversized provider body", async () => {
    const { response, state } = endlessResponse(1_000_000);
    await expect(removeBackgroundTool.run!({ image_base64: pngBase64() }, imagesEnv(response)))
      .rejects.toMatchObject({ code: "provider_output_too_large", status: 502 });
    expect(state.cancelled).toBe(true);
  });

  it("image_resize fails fast on a declared oversized Content-Length", async () => {
    const { response, state } = endlessResponse(1024, { "content-length": "50000000" });
    await expect(imageResizeTool.run!({ image_base64: pngBase64() }, imagesEnv(response)))
      .rejects.toMatchObject({ code: "provider_output_too_large" });
    expect(state.pulls).toBeLessThanOrEqual(1);
  });

  it("website_screenshot caps the Quick Action body at the screenshot cap", async () => {
    const { response, state } = endlessResponse(1_000_000);
    const env = {
      BROWSER: { quickAction: async () => response },
      SCREENSHOT_ENABLED: "true",
    } as never;
    await expect(websiteScreenshotTool.run!({ url: "https://example.com" }, env))
      .rejects.toMatchObject({ code: "provider_output_too_large" });
    expect(state.cancelled).toBe(true);
  });

  it("website_screenshot cancels the body of a failed Quick Action", async () => {
    const { response, state } = chunkedResponse([new Uint8Array([1])]);
    const failed = new Response(response.body, { status: 500 });
    const env = {
      BROWSER: { quickAction: async () => failed },
      SCREENSHOT_ENABLED: "true",
    } as never;
    await expect(websiteScreenshotTool.run!({ url: "https://example.com" }, env))
      .rejects.toMatchObject({ code: "provider_failed" });
    expect(state.cancelled).toBe(true);
  });
});

describe("ocr_image bounds provider text", () => {
  it("caps an oversized model response before returning it", async () => {
    const env = {
      AI: { run: async () => ({ response: "line\n".repeat(60_000) }) },
      OCR_ENABLED: "true",
    } as never;
    const out = await ocrImageTool.run!({ image_base64: pngBase64() }, env) as { text: string };
    expect(out.text.length).toBeLessThanOrEqual(100_000);
  });

  it("a non-string model response fails closed as no text", async () => {
    const env = {
      AI: { run: async () => ({ response: { toString: () => "hello" } }) },
      OCR_ENABLED: "true",
    } as never;
    await expect(ocrImageTool.run!({ image_base64: pngBase64() }, env))
      .rejects.toMatchObject({ code: "provider_failed" });
  });
});

describe("pdf tools reject oversized base64 before decoding", () => {
  const oversized = "A".repeat(Math.ceil(5_000_000 / 3) * 4 + 100);
  it("pdf_to_text", async () => {
    await expect(pdfToTextTool.run!({ pdf_base64: oversized }))
      .rejects.toMatchObject({ code: "input_too_large", status: 413 });
  });
  it("pdf_to_markdown", async () => {
    await expect(pdfToMarkdownTool.run!({ pdf_base64: oversized }))
      .rejects.toMatchObject({ code: "input_too_large", status: 413 });
  });
  it("non-string pdf_base64 is invalid, not coerced", async () => {
    await expect(pdfToTextTool.run!({ pdf_base64: ["AAAA"] }))
      .rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("transcribe_video bounds", () => {
  function mp3Base64(seconds = 30): string {
    const frames = Math.ceil(seconds / (1152 / 44100));
    const bytes = new Uint8Array(frames * 417);
    for (let i = 0; i < frames; i++) bytes.set([0xff, 0xfb, 0x90, 0x00], i * 417);
    return Buffer.from(bytes).toString("base64");
  }

  it("sanitizes NaN/Infinity provider numbers and caps text fields", async () => {
    const env = {
      AI: {
        run: async () => ({
          text: "hello ".repeat(50_000),
          vtt: "WEBVTT ".repeat(50_000),
          segments: [
            { start: Number.NaN, end: Number.POSITIVE_INFINITY, text: "seg" },
            { start: -5, end: 999_999, text: "x".repeat(5_000) },
            null,
          ],
          transcription_info: { language: "e".repeat(500), duration: Number.NaN },
        }),
      },
      TRANSCRIBE_ENABLED: "true",
    } as never;
    const out = await transcribeVideoTool.run!({ media_base64: mp3Base64() }, env) as any;
    expect(out.text.length).toBeLessThanOrEqual(200_000);
    expect(out.vtt.length).toBeLessThanOrEqual(200_000);
    expect(out.segments[0]).toEqual({ start: 0, end: 0, text: "seg" });
    expect(out.segments[1].start).toBe(0);
    expect(out.segments[1].end).toBe(3_600);
    expect(out.segments[1].text.length).toBeLessThanOrEqual(2_000);
    expect(out.language.length).toBeLessThanOrEqual(35);
    expect(Number.isFinite(out.duration_seconds)).toBe(true);
  });

  it("media URL fetch fails fast on declared oversized Content-Length", async () => {
    const { response, state } = endlessResponse(1024, {
      "content-length": "20000000",
      "content-type": "audio/mpeg",
    });
    vi.stubGlobal("fetch", vi.fn(async () => response));
    await expect(fetchTranscribeMedia("https://example.com/talk.mp3"))
      .rejects.toMatchObject({ code: "input_too_large", status: 413 });
    expect(state.pulls).toBeLessThanOrEqual(1);
    expect(state.cancelled).toBe(true);
  });

  it("media URL fetch cancels redirect bodies", async () => {
    const redirect = chunkedResponse([new Uint8Array([1])]);
    const redirectResponse = new Response(redirect.response.body, {
      status: 302,
      headers: { location: "https://example.com/final.mp3" },
    });
    const media = new Uint8Array(417);
    media.set([0xff, 0xfb, 0x90, 0x00], 0);
    const finalResponse = new Response(media, { headers: { "content-type": "audio/mpeg" } });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(redirectResponse)
      .mockResolvedValueOnce(finalResponse);
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchTranscribeMedia("https://example.com/talk.mp3")).resolves.toHaveLength(417);
    expect(redirect.state.cancelled).toBe(true);
  });
});

describe("zor-proxy bounds", () => {
  it("extractReadable caps title, description, and link URLs", () => {
    const html = `<title>${"t".repeat(5_000)}</title>` +
      `<meta name="description" content="${"d".repeat(5_000)}">` +
      `<a href="https://example.com/${"a".repeat(5_000)}">long</a>` +
      `<a href="https://example.com/ok">ok</a><p>body</p>`;
    const out = extractReadable(html, "https://example.com/");
    expect(out.title!.length).toBeLessThanOrEqual(512);
    expect(out.description!.length).toBeLessThanOrEqual(1_024);
    expect(out.links).toEqual([{ text: "ok", url: "https://example.com/ok" }]);
  });

  it("a NaN session body budget reads zero bytes, never unbounded", async () => {
    vi.stubGlobal("fetch", vi.fn(async () =>
      new Response("<p>hello</p>", { headers: { "content-type": "text/html" } })));
    const out = await fetchZorProxy("https://example.com/", 20_000, Number.NaN);
    expect(out.bytes_read).toBe(0);
    expect(out.text_truncated).toBe(true);
  });

  it("fetchZorRaw truncates an endless body at the budget and cancels", async () => {
    const { response, state } = endlessResponse(100, { "content-type": "text/html" });
    vi.stubGlobal("fetch", vi.fn(async () => response));
    const out = await fetchZorRaw("https://example.com/", { maxBodyBytes: 250 });
    expect(out.bytes_read).toBe(250);
    expect(out.truncated).toBe(true);
    expect(state.cancelled).toBe(true);
  });
});

describe("clean_metadata / qr / pdf-render bounds", () => {
  it("rejects a PNG with an excessive chunk count", async () => {
    const chunk = new Uint8Array(12);
    chunk.set([0x74, 0x45, 0x58, 0x74], 4); // tEXt, length 0, CRC ignored
    const bytes = new Uint8Array(8 + chunk.length * 50_001);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    for (let i = 0; i < 50_001; i++) bytes.set(chunk, 8 + i * chunk.length);
    await expect(executeCleanMetadata({ image_base64: Buffer.from(bytes).toString("base64") }))
      .rejects.toThrow(/too many chunks/);
  });

  it("strips at most 100 leading HTML comments", async () => {
    const text = "<!-- note -->\n".repeat(150) + "real content";
    const out = await executeCleanMetadata({ text }) as { text: string; removed: Record<string, number> };
    expect(out.removed.html_comment).toBe(100);
    expect(out.text).toContain("real content");
  });

  it("qr_generate rejects structured text instead of coercing it", async () => {
    await expect(qrGenerateTool.run!({ text: { toString: () => "https://example.com" } }))
      .rejects.toMatchObject({ code: "invalid_input" });
    const ok = await qrGenerateTool.run!({ text: "https://example.com" }) as { format: string };
    expect(ok.format).toBe("png");
  });

  it("pdf renderers bound the title before regex/render work", async () => {
    const hugeTitle = "[x](https://example.com) ".repeat(10_000);
    const md = await markdownToPdfTool.run!({ text: "hello", title: hugeTitle }) as { pdf_base64: string };
    expect(md.pdf_base64.length).toBeGreaterThan(100);
    const txt = await textToPdfTool.run!({ text: "hello", title: { toString: () => "x" } }) as { pdf_base64: string };
    expect(txt.pdf_base64.length).toBeGreaterThan(100);
  });
});
