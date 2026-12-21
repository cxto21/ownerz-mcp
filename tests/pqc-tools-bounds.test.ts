import { afterEach, describe, expect, it, vi } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { imageResizeTool } from "../src/tools/image-resize";
import { markdownToPdfTool } from "../src/tools/markdown-to-pdf";
import { pdfToMarkdownTool } from "../src/tools/pdf-to-markdown";
import { pdfToTextTool } from "../src/tools/pdf-to-text";
import { qrGenerateTool } from "../src/tools/qr-generate";
import { summarizeTool } from "../src/tools/summarize";
import { textToPdfTool } from "../src/tools/text-to-pdf";
import { fetchTranscribeMedia, transcribeVideoTool } from "../src/tools/transcribe-video";
import { websiteScreenshotTool } from "../src/tools/website-screenshot";
import { extractReadable, fetchZorProxy, zorProxyTool } from "../src/tools/zor-proxy";

// Negative vectors from the Starknet L1 PQC best-practices review,
// remaining tool modules slice: bounded work before provider/charge,
// decode-after-cap, output caps, fail-closed malformed/non-finite
// fields, and no secret or provider echo in errors. Streaming provider
// caps and timeouts from the earlier provider-caps slice are covered
// in pqc-provider-caps.test.ts and are not duplicated here.

afterEach(() => { vi.unstubAllGlobals(); });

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

const imagesEnv = (onTransform: (options: unknown) => void) => ({
  IMAGES: {
    input: () => ({
      transform: (options: unknown) => {
        onTransform(options);
        return { output: async () => ({ response: () => new Response(new Uint8Array([1, 2, 3])) }) };
      },
    }),
  },
}) as never;

async function pdfBase64(lines: string[]): Promise<string> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([595, 842]);
  lines.forEach((line, index) => page.drawText(line, { x: 50, y: 790 - index * 20, size: 11, font }));
  return Buffer.from(await pdf.save()).toString("base64");
}

describe("markdown_to_pdf / text_to_pdf bounds", () => {
  it("renders normal markdown with links and emphasis", async () => {
    const out = await markdownToPdfTool.run!({
      text: "# Title\n\nSee [the docs](https://example.com/docs) and **bold** text.\n\n- one\n- two",
    }) as { pdf_base64: string };
    expect(Buffer.from(out.pdf_base64, "base64").subarray(0, 4).toString()).toBe("%PDF");
  });

  it("does not backtrack quadratically on bracket or link-marker floods", async () => {
    const brackets = await markdownToPdfTool.run!({ text: "[".repeat(100_000) }) as { pdf_base64: string };
    expect(brackets.pdf_base64.length).toBeGreaterThan(0);
    const markers = await markdownToPdfTool.run!({ text: "[a](".repeat(25_000) }) as { pdf_base64: string };
    expect(markers.pdf_base64.length).toBeGreaterThan(0);
  }, 30_000);

  it("caps rendered pages instead of amplifying short-line input", async () => {
    await expect(markdownToPdfTool.run!({ text: "a\n".repeat(30_000) }))
      .rejects.toMatchObject({ code: "output_too_large", status: 413 });
    await expect(textToPdfTool.run!({ text: "a\n\n".repeat(20_000) }))
      .rejects.toMatchObject({ code: "output_too_large", status: 413 });
  }, 60_000);

  it("replaces non-WinAnsi glyphs instead of crashing, keeps WinAnsi extras", async () => {
    const out = await textToPdfTool.run!({
      text: "Price 5 € — “quoted” • done 😀 你好",
      title: "Report 😀\ttab",
    }) as { pdf_base64: string };
    expect(Buffer.from(out.pdf_base64, "base64").subarray(0, 4).toString()).toBe("%PDF");
  });
});

describe("pdf_to_text / pdf_to_markdown bounds", () => {
  it("extracts a valid PDF and reports a bounded page count", async () => {
    const pdf_base64 = await pdfBase64(["HELLO WORLD", "Body line here."]);
    const text = await pdfToTextTool.run!({ pdf_base64 }) as { text: string; pages: number };
    expect(text.text).toContain("HELLO WORLD");
    expect(text.pages).toBe(1);
    const markdown = await pdfToMarkdownTool.run!({ pdf_base64 }) as { markdown: string; pages: number };
    expect(markdown.markdown).toContain("Hello world");
    expect(markdown.pages).toBe(1);
  });

  it("fails closed on malformed PDFs without echoing parser internals", async () => {
    const secret = "SECRET-MARKER-12345";
    const pdf_base64 = Buffer.from(`%PDF-1.4 ${secret} not really a pdf`).toString("base64");
    for (const tool of [pdfToTextTool, pdfToMarkdownTool]) {
      const error = await tool.run!({ pdf_base64 }).catch((e: unknown) => e) as Error & { code?: string };
      expect(error.code).toBe("invalid_input");
      expect(error.message).not.toContain(secret);
    }
  });

  it("rejects oversized base64 from encoded length before decoding", async () => {
    await expect(pdfToTextTool.run!({ pdf_base64: "A".repeat(7_000_000) }))
      .rejects.toMatchObject({ code: "input_too_large", status: 413 });
    await expect(pdfToMarkdownTool.run!({ pdf_base64: 42 }))
      .rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("qr_generate bounds", () => {
  it("generates a QR code for normal text", async () => {
    const out = await qrGenerateTool.run!({ text: "https://example.com", size: 256 }) as { format: string; size: number };
    expect(out.format).toBe("png");
    expect(out.size).toBeLessThanOrEqual(256);
  });

  it("fails closed when multibyte text exceeds QR byte capacity, without echo", async () => {
    const secret = "é".repeat(2_000);
    const error = await qrGenerateTool.run!({ text: secret }).catch((e: unknown) => e) as Error & { code?: string };
    expect(error.code).toBe("invalid_input");
    expect(error.message).not.toContain("ééé");
  });

  it("rejects raw text over the cap before trim and non-finite size", async () => {
    await expect(qrGenerateTool.run!({ text: `${" ".repeat(2_001)}x` }))
      .rejects.toMatchObject({ code: "input_too_large", status: 413 });
    await expect(qrGenerateTool.run!({ text: "hi", size: Number.POSITIVE_INFINITY }))
      .rejects.toMatchObject({ code: "invalid_input" });
    await expect(qrGenerateTool.run!({ text: "hi", size: {} }))
      .rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("image_resize / summarize / website_screenshot field bounds", () => {
  it("rejects malformed numeric fields before the provider call", async () => {
    let providerCalled = false;
    const env = imagesEnv(() => { providerCalled = true; });
    await expect(imageResizeTool.run!({ image_base64: pngBase64(), width: Number.NaN }, env))
      .rejects.toMatchObject({ code: "invalid_input" });
    await expect(imageResizeTool.run!({ image_base64: pngBase64(), quality: {} }, env))
      .rejects.toMatchObject({ code: "invalid_input" });
    expect(providerCalled).toBe(false);
  });

  it("keeps the finite clamp and format allowlist for valid-shaped input", async () => {
    let seen: { width?: number } = {};
    const out = await imageResizeTool.run!(
      { image_base64: pngBase64(), width: 99_999, format: "gif", quality: 500 },
      imagesEnv((options) => { seen = options as { width?: number }; }),
    ) as { format: string; width: number };
    expect(seen.width).toBe(2_048);
    expect(out.format).toBe("webp");
    expect(out.width).toBe(2_048);
  });

  it("summarize rejects non-finite sentences and floors fractional counts", async () => {
    const text = "Alpha bravo charlie delta. Echo foxtrot golf hotel. India juliet kilo lima. Mike november oscar papa.";
    await expect(summarizeTool.run!({ text, sentences: Number.POSITIVE_INFINITY }))
      .rejects.toMatchObject({ code: "invalid_input" });
    await expect(summarizeTool.run!({ text, sentences: [] }))
      .rejects.toMatchObject({ code: "invalid_input" });
    const out = await summarizeTool.run!({ text, sentences: 2.9 }) as { summary: string };
    expect(out.summary.split(". ").length).toBeLessThanOrEqual(2);
  });

  it("website_screenshot rejects non-string URLs before the provider call", async () => {
    let providerCalled = false;
    const env = {
      BROWSER: { quickAction: async () => { providerCalled = true; return new Response(new Uint8Array([1])); } },
      SCREENSHOT_ENABLED: "true",
    } as never;
    await expect(websiteScreenshotTool.run!({ url: { toString: () => "https://example.com" } }, env))
      .rejects.toMatchObject({ code: "invalid_input" });
    expect(providerCalled).toBe(false);
  });
});

describe("transcribe_video bounds", () => {
  // 1-second 8 kHz WAV: duration provable from structure.
  function wavBase64(): string {
    const rate = 8000, dataBytes = rate * 2;
    const bytes = new Uint8Array(44 + dataBytes);
    const view = new DataView(bytes.buffer);
    const tag = (offset: number, value: string) => {
      for (let i = 0; i < 4; i++) bytes[offset + i] = value.charCodeAt(i);
    };
    tag(0, "RIFF"); view.setUint32(4, 36 + dataBytes, true); tag(8, "WAVE");
    tag(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
    view.setUint16(22, 1, true); view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    tag(36, "data"); view.setUint32(40, dataBytes, true);
    return Buffer.from(bytes).toString("base64");
  }

  it("fails closed on a null provider result instead of crashing", async () => {
    const env = { AI: { run: async () => null }, TRANSCRIBE_ENABLED: "true" } as never;
    await expect(transcribeVideoTool.run!({ media_base64: wavBase64() }, env))
      .rejects.toMatchObject({ code: "provider_failed", status: 502 });
  });

  it("does not echo a malformed redirect Location header", async () => {
    const secret = "SECRET-MARKER-67890";
    vi.stubGlobal("fetch", vi.fn(async () =>
      new Response(null, { status: 302, headers: { location: `http://[::1/${secret}` } })));
    const error = await fetchTranscribeMedia("https://example.com/talk.mp3").catch((e: unknown) => e) as Error;
    expect(error.message).not.toContain(secret);
  });
});

describe("zor_proxy extraction bounds", () => {
  it("extracts title, description, links, and text from normal HTML", () => {
    const html = `<html><head><title>Example &amp; Co</title><meta content="A test page" name="description"></head>
<body><script>alert(1)</script><style>.x{}</style><!-- note --><h1>Hello</h1><p>World text.</p>
<a href="/about">About <b>us</b></a><a href="https://other.example/x">Other</a><a href="#frag">Skip</a></body></html>`;
    const out = extractReadable(html, "https://example.com/");
    expect(out.title).toBe("Example & Co");
    expect(out.description).toBe("A test page");
    expect(out.text).toContain("Hello");
    expect(out.text).toContain("World text.");
    expect(out.text).not.toContain("alert");
    expect(out.text).not.toContain("note");
    expect(out.links).toEqual([
      { text: "About us", url: "https://example.com/about" },
      { text: "Other", url: "https://other.example/x" },
    ]);
  });

  it("stays linear on unclosed-tag floods at the body cap", () => {
    for (const flood of [
      "<script".repeat(142_857),
      "<a ".repeat(333_333),
      "<meta ".repeat(166_666),
      "<".repeat(1_000_000),
      "<!--".repeat(250_000),
      "<title".repeat(166_666),
    ]) {
      const out = extractReadable(flood, "https://example.com/");
      expect(out.links.length).toBeLessThanOrEqual(100);
      expect((out.title ?? "").length).toBeLessThanOrEqual(512);
    }
  }, 30_000);

  it("rejects malformed run fields and bounds content-type echo in errors", async () => {
    await expect(zorProxyTool.run!({ url: 42 })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(zorProxyTool.run!({ url: "https://example.com", max_chars: {} }))
      .rejects.toMatchObject({ code: "invalid_input" });
    const secret = "SECRET-MARKER-abcde";
    vi.stubGlobal("fetch", vi.fn(async () =>
      new Response("x", { headers: { "content-type": `image/png; ${secret}${"x".repeat(5_000)}` } })));
    const error = await fetchZorProxy("https://example.com/x.png", 20_000).catch((e: unknown) => e) as Error;
    expect(error.message.length).toBeLessThan(400);
  });

  it("does not echo a malformed redirect Location header", async () => {
    const secret = "SECRET-MARKER-fghij";
    vi.stubGlobal("fetch", vi.fn(async () =>
      new Response(null, { status: 302, headers: { location: `http://[::1/${secret}` } })));
    const error = await fetchZorProxy("https://example.com/", 20_000).catch((e: unknown) => e) as Error;
    expect(error.message).not.toContain(secret);
  });

  it("non-finite max_chars falls back to the default cap", async () => {
    vi.stubGlobal("fetch", vi.fn(async () =>
      new Response(`<p>${"hello ".repeat(10_000)}</p>`, { headers: { "content-type": "text/html" } })));
    const out = await fetchZorProxy("https://example.com/", Number.NEGATIVE_INFINITY);
    expect(out.text.length).toBeLessThanOrEqual(20_000);
    expect(out.text.length).toBeGreaterThan(1_000);
  });
});
