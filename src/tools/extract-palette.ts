import { fromBase64 } from "../crypto";
import { OwnerzError } from "../types";
import { FREE_MAX_IMAGE_BYTES, freeManifest, freeQuote, makeFreeTool } from "./free-shared";

// Deterministic PNG color palette, decoded in the Worker with no image
// library: chunk parsing, zlib inflate via DecompressionStream, scanline
// unfiltering (including Paeth), then a 4-bit-per-channel histogram over a
// bounded pixel sample. JPEG/WebP are not decoded hosted (a JPEG decoder
// would bloat the Worker bundle); the /app web runner extracts palettes
// locally in the browser canvas for any image format, without uploading.

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MAX_PIXELS = 16_000_000;
const MAX_SAMPLES = 200_000;

export const extractPaletteManifest = freeManifest({
  id: "extract_palette",
  family: "media",
  title: "Extract color palette",
  description:
    "Free deterministic color palette from a PNG (non-interlaced, up to 2 MB): dominant colors with hex, RGB, and share of sampled pixels. JPEG and WebP palettes run locally in the /app web runner instead of uploading.",
  taskKeywords: ["palette", "colors", "image", "png", "dominant", "hex", "design"],
  input: {
    image_base64: "Base64 PNG, maximum 2 MB decoded, non-interlaced",
    colors: "Palette size, 1 to 12, default 6",
  },
  output: {
    format: "png",
    width: "Image width in pixels",
    height: "Image height in pixels",
    sampled_pixels: "Opaque pixels sampled for the histogram",
    palette: "Array of { hex, rgb, share_percent } sorted by share",
  },
});

interface PngHeader {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  interlace: number;
}

function channelsFor(colorType: number): number {
  switch (colorType) {
    case 0: return 1; // grayscale
    case 2: return 3; // RGB
    case 3: return 1; // palette index
    case 4: return 2; // grayscale + alpha
    case 6: return 4; // RGBA
    default: throw new OwnerzError("invalid_input", `unsupported PNG color type ${colorType}`);
  }
}

// Inflate with a hard output cap: a small PNG must never expand into
// unbounded memory (decompression bomb). The exact expected scanline
// size is known from IHDR before inflating, so abort past it.
async function inflate(bytes: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  const stream = new Blob([bytes.buffer as ArrayBuffer]).stream()
    .pipeThrough(new DecompressionStream("deflate"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new OwnerzError("input_too_large", "PNG image data expands beyond its declared dimensions", 413);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.length; }
  return out;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

export async function executeExtractPalette(input: Record<string, unknown>): Promise<unknown> {
  const base64 = String(input.image_base64 ?? "").replace(/\s/g, "");
  if (!base64) throw new OwnerzError("invalid_input", "image_base64 is required");
  if (base64.length > Math.ceil(FREE_MAX_IMAGE_BYTES / 3) * 4 + 4) {
    throw new OwnerzError("input_too_large", "image exceeds 2 MB", 413);
  }
  let bytes: Uint8Array;
  try { bytes = fromBase64(base64); } catch {
    throw new OwnerzError("invalid_input", "image_base64 is not valid base64");
  }
  if (bytes.length > FREE_MAX_IMAGE_BYTES) throw new OwnerzError("input_too_large", "image exceeds 2 MB", 413);
  if (bytes.length < 8 || !PNG_SIGNATURE.every((byte, i) => bytes[i] === byte)) {
    throw new OwnerzError("invalid_input", "only PNG images are supported hosted; JPEG/WebP palettes run locally in the /app web runner");
  }

  let header: PngHeader | null = null;
  let palette: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
    if (offset + 12 + length > bytes.length) throw new OwnerzError("invalid_input", "truncated PNG chunk");
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      header = {
        width: view.getUint32(0), height: view.getUint32(4),
        bitDepth: data[8], colorType: data[9], interlace: data[12],
      };
    } else if (type === "PLTE") palette = data;
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    offset += 12 + length;
  }
  if (!header || !idat.length) throw new OwnerzError("invalid_input", "malformed PNG: missing IHDR or IDAT");
  if (header.interlace !== 0) throw new OwnerzError("invalid_input", "interlaced PNG is not supported hosted; use the local palette in the /app web runner");
  if (![8, 16].includes(header.bitDepth) && !(header.colorType === 3 && [1, 2, 4, 8].includes(header.bitDepth))) {
    throw new OwnerzError("invalid_input", `unsupported PNG bit depth ${header.bitDepth} for color type ${header.colorType}`);
  }
  const pixels = header.width * header.height;
  if (!header.width || !header.height || pixels > MAX_PIXELS) {
    throw new OwnerzError("input_too_large", "image exceeds 16 megapixels", 413);
  }
  if (header.colorType === 3 && !palette) throw new OwnerzError("invalid_input", "palette PNG is missing its PLTE chunk");

  const channels = channelsFor(header.colorType);
  const bitsPerPixel = channels * header.bitDepth;
  const rowBytes = Math.ceil((header.width * bitsPerPixel) / 8);
  const filterBpp = Math.max(1, Math.floor(bitsPerPixel / 8));
  const expectedRaw = (rowBytes + 1) * header.height;
  const raw = await inflate(concat(idat), expectedRaw).catch((error) => {
    if (error instanceof OwnerzError) throw error;
    throw new OwnerzError("invalid_input", "malformed PNG: IDAT does not inflate");
  });
  if (raw.length < (rowBytes + 1) * header.height) throw new OwnerzError("invalid_input", "truncated PNG image data");

  // Unfilter scanlines in place into rows.
  const rows = new Uint8Array(rowBytes * header.height);
  for (let y = 0; y < header.height; y += 1) {
    const filter = raw[y * (rowBytes + 1)];
    const src = raw.subarray(y * (rowBytes + 1) + 1, (y + 1) * (rowBytes + 1));
    const row = rows.subarray(y * rowBytes, (y + 1) * rowBytes);
    const prev = y > 0 ? rows.subarray((y - 1) * rowBytes, y * rowBytes) : null;
    for (let x = 0; x < rowBytes; x += 1) {
      const left = x >= filterBpp ? row[x - filterBpp] : 0;
      const up = prev ? prev[x] : 0;
      const upLeft = prev && x >= filterBpp ? prev[x - filterBpp] : 0;
      const value = src[x];
      row[x] = filter === 0 ? value
        : filter === 1 ? (value + left) & 0xff
        : filter === 2 ? (value + up) & 0xff
        : filter === 3 ? (value + ((left + up) >> 1)) & 0xff
        : filter === 4 ? (value + paeth(left, up, upLeft)) & 0xff
        : (() => { throw new OwnerzError("invalid_input", `unsupported PNG filter ${filter}`); })();
    }
  }

  const sampleAt = (index: number): [number, number, number, number] => {
    const x = index % header!.width;
    const y = Math.floor(index / header!.width);
    const row = rows.subarray(y * rowBytes, (y + 1) * rowBytes);
    const depth = header!.bitDepth;
    if (header!.colorType === 3) {
      let paletteIndex: number;
      if (depth === 8) paletteIndex = row[x];
      else {
        const bit = x * depth;
        paletteIndex = (row[bit >> 3] >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
      }
      const at = paletteIndex * 3;
      if (at + 2 >= palette!.length) return [0, 0, 0, 0];
      return [palette![at], palette![at + 1], palette![at + 2], 255];
    }
    const step = depth === 16 ? 2 : 1;
    const at = x * channels * step;
    const read = (channel: number) => row[at + channel * step];
    if (header!.colorType === 0) { const g = read(0); return [g, g, g, 255]; }
    if (header!.colorType === 4) { const g = read(0); return [g, g, g, read(1)]; }
    if (header!.colorType === 2) return [read(0), read(1), read(2), 255];
    return [read(0), read(1), read(2), read(3)];
  };

  const stride = Math.max(1, Math.floor(pixels / MAX_SAMPLES));
  const buckets = new Map<number, { count: number; r: number; g: number; b: number }>();
  let sampled = 0;
  for (let index = 0; index < pixels; index += stride) {
    const [r, g, b, a] = sampleAt(index);
    if (a < 128) continue;
    sampled += 1;
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const bucket = buckets.get(key) ?? { count: 0, r: 0, g: 0, b: 0 };
    bucket.count += 1; bucket.r += r; bucket.g += g; bucket.b += b;
    buckets.set(key, bucket);
  }
  if (!sampled) throw new OwnerzError("invalid_input", "image has no opaque pixels to sample");

  const wanted = Math.min(12, Math.max(1, Number(input.colors ?? 6) || 6));
  const paletteOut = [...buckets.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, wanted)
    .map((bucket) => {
      const rgb = [bucket.r, bucket.g, bucket.b].map((sum) => Math.round(sum / bucket.count));
      return {
        hex: `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`,
        rgb,
        share_percent: Math.round((bucket.count / sampled) * 1000) / 10,
      };
    });
  return { format: "png", width: header.width, height: header.height, sampled_pixels: sampled, palette: paletteOut };
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

export const quoteExtractPalette = freeQuote;
export const extractPaletteTool = makeFreeTool(extractPaletteManifest, executeExtractPalette);
