import QRCodeCore from "qrcode/lib/core/qrcode.js";
import { toBase64 } from "../crypto";
import { OwnerzError } from "../types";
import type { ToolModule } from "./types";
import { readResponseBytesCapped } from "./shared";

// Deterministic QR generation, free. Only the QR core is bundled (the full
// qrcode package pulls a PNG library that bloats the Worker); the PNG is
// encoded here with CRC32 + CompressionStream deflate.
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
async function encodePng(
  modules: { size: number; data: Uint8Array },
  size: number,
): Promise<{ png: Uint8Array; dim: number }> {
  const margin = 2;
  const count = modules.size;
  const scale = Math.max(1, Math.floor(size / (count + margin * 2)));
  const dim = (count + margin * 2) * scale;
  const raw = new Uint8Array(dim * (dim + 1));
  for (let y = 0; y < dim; y += 1) {
    const rowStart = y * (dim + 1);
    raw[rowStart] = 0;
    const my = Math.floor(y / scale) - margin;
    for (let x = 0; x < dim; x += 1) {
      const mx = Math.floor(x / scale) - margin;
      const dark = mx >= 0 && my >= 0 && mx < count && my < count && modules.data[my * count + mx];
      raw[rowStart + 1 + x] = dark ? 0 : 255;
    }
  }
  // The raw raster is at most ~1 MB (size is capped at 1024px); read the
  // deflate stream with a matching hard cap instead of arrayBuffer().
  const compressed = await readResponseBytesCapped(
    new Response(new Blob([raw.buffer as ArrayBuffer]).stream().pipeThrough(new CompressionStream("deflate"))),
    raw.length + 65_536,
    () => new OwnerzError("provider_failed", "QR PNG encoding exceeded its size bound", 502),
  );
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, dim);
  view.setUint32(4, dim);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // grayscale
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", compressed),
    chunk("IEND", new Uint8Array()),
  ];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  // Integer module scaling means the actual PNG dimension can be smaller
  // than the requested size; report the real dimension, never the request.
  return { png: out, dim };
}

export const qrGenerateTool: ToolModule = {
  manifest: {
    id: "qr_generate", family: "media", title: "QR code generator",
    description: "Generate a QR code PNG from text or a URL. Free; also runs locally in the web app.",
    taskKeywords: ["qr", "code", "generate", "link", "payment", "scan"],
    baseCredits: 0, variableUnit: "call", variableCredits: 0,
    execution: "hosted", availability: "live",
    privacyLevel: "sandbox", contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry", transport: "hybrid_tls_where_negotiated",
    provider: "ownerz",
    input: { text: "Text or URL, maximum 2,000 characters", size: "PNG size in pixels, 128-1024 (default 512)" },
    output: { image_base64: "Base64 PNG QR code", format: "png", size: "Actual PNG width/height in pixels (integer module scaling, at most the requested size)" },
  },
  async run(input) {
    if (input.text !== null && input.text !== undefined && typeof input.text !== "string") {
      throw new OwnerzError("invalid_input", "text must be a string");
    }
    // Length is checked on the raw string before trim allocates a copy;
    // this matches the pre-charge bound, which counts raw characters.
    const rawText = String(input.text ?? "");
    if (rawText.length > 2000) throw new OwnerzError("input_too_large", "text exceeds 2,000 characters", 413);
    const text = rawText.trim();
    if (!text) throw new OwnerzError("invalid_input", "text is required");
    if (input.size !== null && input.size !== undefined
      && typeof input.size !== "number" && typeof input.size !== "string") {
      throw new OwnerzError("invalid_input", "size must be a number");
    }
    const sizeNumber = Number(input.size ?? 512);
    if (!Number.isFinite(sizeNumber)) throw new OwnerzError("invalid_input", "size must be a finite number");
    const size = Math.min(1024, Math.max(128, Math.round(sizeNumber) || 512));
    // 2,000 multibyte characters can exceed QR byte capacity at level M;
    // fail closed with a fixed message that never echoes the text.
    let qr: ReturnType<typeof QRCodeCore.create>;
    try {
      qr = QRCodeCore.create(text, { errorCorrectionLevel: "M" });
    } catch {
      throw new OwnerzError("invalid_input", "text is too long to encode as a QR code; shorten it and retry");
    }
    const { png, dim } = await encodePng(qr.modules, size);
    return { image_base64: toBase64(png), format: "png", size: dim, width: dim, height: dim, requested_size: size };
  },
};
