import { deflateSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SECURITY_HEADERS } from "../src/security";
import { appPage } from "../src/app-page";
import { TOOLS, findTool, runDeterministicTool } from "../src/tools/registry";

// Minimal PNG builder (CRC32 + zlib) so palette decoding is tested against
// a real encoded image, including scanline filters.
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
function makePng(width: number, height: number, rows: number[][]): string {
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const raw = new Uint8Array(rows.flat());
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", new Uint8Array()),
  ]);
  return png.toString("base64");
}

describe("extract_palette", () => {
  it("decodes a PNG and reports dominant colors with shares", async () => {
    // 2x2: three red pixels, one blue, filter 0 rows.
    const png = makePng(2, 2, [
      [0, 255, 0, 0, 255, 0, 0],
      [0, 255, 0, 0, 0, 0, 255],
    ]);
    const result = await runDeterministicTool("extract_palette", { image_base64: png }) as any;
    expect(result.width).toBe(2);
    expect(result.sampled_pixels).toBe(4);
    expect(result.palette[0]).toEqual({ hex: "#ff0000", rgb: [255, 0, 0], share_percent: 75 });
    expect(result.palette[1].hex).toBe("#0000ff");
  });

  it("unfilters Sub-filtered scanlines", async () => {
    // Row: filter 1, first pixel (10,20,30), second stored as delta (+5,+5,+5).
    const png = makePng(2, 1, [[1, 10, 20, 30, 5, 5, 5]]);
    const result = await runDeterministicTool("extract_palette", { image_base64: png, colors: 2 }) as any;
    const hexes = result.palette.map((color: any) => color.hex).sort();
    expect(hexes).toEqual(["#0a141e", "#0f1923"]);
  });

  it("rejects JPEG hosted with a pointer to the local runner", async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]).toString("base64");
    await expect(runDeterministicTool("extract_palette", { image_base64: jpeg }))
      .rejects.toThrow(/only PNG/);
  });

  it("is a free catalog tool", () => {
    const tool = findTool("extract_palette");
    expect(tool?.baseCredits).toBe(0);
    expect(tool?.family).toBe("media");
  });
});

describe("remove_background", () => {
  it("is live with a declared processor", () => {
    const tool = findTool("remove_background");
    expect(tool?.availability).toBe("live");
    expect(tool?.privacyLevel).toBe("processor");
    expect(tool?.provider).toBe("cloudflare-images");
    expect(tool?.baseCredits).toBe(5);
  });

  it("refuses to run without the provider binding instead of faking it", async () => {
    await expect(runDeterministicTool("remove_background", { image_base64: "AAAA" }))
      .rejects.toMatchObject({ code: "provider_not_enabled", status: 503 });
  });
});

describe("/app web runner", () => {
  const html = appPage("https://ownerz.example") + readFileSync(new URL("../src/app-client.js", import.meta.url), "utf8");
  it("offers manual upload, quote, run, download, balance, and receipt", () => {
    for (const marker of ["toolGrid", "toolSearch", "toolFilters", "workspace", "paramFields", "metaQuote", "metaPrivacy", "metaProvider", "quoteButton", "runButton", "downloadButton", "receiptJson", "refreshBalance"]) {
      expect(html).toContain(marker);
    }
  });
  it("declares hosted plaintext and local tools honestly", () => {
    expect(html).toContain("not end-to-end encryption");
    expect(html).toContain("never upload");
    expect(html).toContain("mp4_to_mp3");
    expect(html).toContain("extract_palette");
    expect(html).toContain("responsive_preview");
    expect(html).toContain("local_node");
    expect(html).toContain("Gated");
  });
  it("local_node runs in an opaque sandbox, global CSP has no unsafe-eval", () => {
    expect(html).toContain('frame.setAttribute("sandbox", "allow-scripts")');
    expect(html).toContain("ownerzLocalNodeReady");
    expect(html).not.toContain("new Function(\"return import('https://esm.sh/almostnode");
    expect(SECURITY_HEADERS["content-security-policy"]).not.toContain("unsafe-eval");
    expect(html).toContain("Hello from Ownerz Node. Nothing uploaded.");
    expect(html).toContain("module.exports = { ok: true }");
  });
  it("reuses the existing API and session key", () => {
    expect(html).toContain("/api/run");
    expect(html).toContain("/api/quote");
    expect(html).toContain("/api/balance");
    expect(html).toContain("ownerz_session_key");
  });
  it("catalog now lists media tools", () => {
    const ids = TOOLS.map((tool) => tool.id);
    expect(ids).toContain("extract_palette");
    expect(ids).toContain("remove_background");
  });
});

describe("/app unified catalog", () => {
  const html = appPage("https://ownerz.example") + readFileSync(new URL("../src/app-client.js", import.meta.url), "utf8");
  it("has one central grid with search and All/Free/Paid/Local/Hosted filters", () => {
    for (const marker of ["toolGrid", "toolSearch", 'data-filter="all"', 'data-filter="free"', 'data-filter="paid"', 'data-filter="local"', 'data-filter="hosted"']) {
      expect(html).toContain(marker);
    }
  });
  it("has no differentiated tool sections", () => {
    expect(html).not.toContain("Responsive preview · free · local");
    expect(html).not.toContain("Local Node runner · free · experimental");
    expect(html).not.toContain("toolSelect");
  });
  it("drives cards and workspace from catalog metadata for every tool", () => {
    for (const tool of TOOLS) expect(html).toContain(tool.id);
    for (const id of ["responsive_preview", "mp4_to_mp3", "local_node", "remove_background", "pdf_to_markdown", "markdown_to_pdf", "image_resize", "qr_generate", "ocr_image", "website_screenshot"]) {
      expect(html).toContain(id);
    }
    expect(html).toContain("paramFields");
    expect(html).toContain("?tool=");
  });
  it("link and badge results offer Copy link only, no download", () => {
    expect(html).toContain('"Copy link"');
    expect(html).toContain("url ? null :");
    expect(html).toContain("copyOverride ||");
  });
});
