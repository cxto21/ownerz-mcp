import { describe, expect, it } from "vitest";
import { ocrImageTool } from "../src/tools/ocr-image";

function pngBase64(): string {
  // Minimal valid PNG header with IHDR dimensions (1x1).
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, 1);
  view.setUint32(20, 1);
  return Buffer.from(bytes).toString("base64");
}

describe("ocr_image provider failures are human, never internal", () => {
  it("raw provider throw becomes provider_failed with guidance", async () => {
    const env = {
      AI: { run: async () => { throw new Error("AiError: 3001 internal"); } },
      OCR_ENABLED: "true",
    } as never;
    await expect(ocrImageTool.run!({ image_base64: pngBase64() }, env))
      .rejects.toMatchObject({ code: "provider_failed", status: 502 });
  });

  it("retries once on the normalized copy when the model rejects the original", async () => {
    let calls = 0;
    const env = {
      AI: {
        run: async () => {
          calls += 1;
          if (calls === 1) throw new Error("image too large");
          return { response: "HELLO\nWORLD" };
        },
      },
      IMAGES: {
        input: () => ({
          transform: () => ({
            output: async () => ({ response: () => new Response(new Uint8Array([0x89, 0x50])) }),
          }),
        }),
      },
      OCR_ENABLED: "true",
    } as never;
    const out = await ocrImageTool.run!({ image_base64: pngBase64() }, env) as { text: string };
    expect(out.text).toBe("HELLO\nWORLD");
    expect(calls).toBe(2);
  });

  it("failed second pass keeps first-pass text", async () => {
    let calls = 0;
    const env = {
      AI: {
        run: async () => {
          calls += 1;
          if (calls === 1) return { response: "ONLY LINE" };
          throw new Error("transient");
        },
      },
      OCR_ENABLED: "true",
    } as never;
    const out = await ocrImageTool.run!({ image_base64: pngBase64() }, env) as { text: string };
    expect(out.text).toBe("ONLY LINE");
  });
});
