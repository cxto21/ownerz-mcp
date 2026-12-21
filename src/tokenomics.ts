import { fromBase64 } from "./crypto";
import { mediaDurationSeconds, type MediaFormat } from "./media-duration";
import { OwnerzError } from "./types";
import type { ToolManifest } from "./tools/types";

// Hard economic bounds. Validation runs at quote time and again before any
// credit reservation or provider call, so oversize work is never charged and
// never reaches a paid provider. Prices are in credits (100 = USD 1).
export const LIMITS = {
  paidTextChars: 100_000,
  freeTextChars: 50_000,
  pdfBytes: 5_000_000,
  pdfPages: 100,
  pdfOutputChars: 1_000_000,
  providerImageBytes: 5_000_000,
  freeImageBytes: 2_000_000,
  imageSide: 4_096,
  imagePixels: 16_000_000,
  providerOutputBytes: 10_000_000,
  screenshotOutputBytes: 5_000_000,
  ocrMaxTokens: 1_024,
  transcribeBytes: 10_000_000,
  transcribeSeconds: 600,
  screenshotTimeoutMs: 15_000,
  resizeOutputWidth: 2_048,
  qrTextChars: 2_000,
  qrSize: 1_024,
  receiptChars: 32_768,
  titleChars: 120,
  urlChars: 2_048,
} as const;

export interface DailyCap { account: number; global: number }
export const DAILY_CAPS: Record<string, DailyCap> = {
  // Combined Images tools max 160/day = 4,800/month, inside the 5,000
  // included unique transformations; beyond that each still costs only
  // USD 0.0005 against a minimum USD 0.02 price.
  remove_background: { account: 20, global: 80 },
  image_resize: { account: 30, global: 80 },
  // 100 OCR/day at <=1,024 output tokens stays far below the price even if
  // the whole 10,000-Neuron daily free allocation is exhausted.
  ocr_image: { account: 20, global: 100 },
  // 30 runs/day x 10 min max = 300 audio-minutes (~14k Neurons); price
  // per minute covers paid overage far beyond the free daily allocation.
  transcribe_video: { account: 10, global: 30 },
  // 40 x 15s timeout = 10 browser-minutes/day worst case, the free tier.
  website_screenshot: { account: 10, global: 40 },
  // crt.sh is free upstream; caps are courtesy + abuse bounds, KV cache 1h.
  cert_search: { account: 30, global: 500 },
  // ZOR proxy egress: paid per fetch, caps bound abuse of Ownerz egress IP.
  zor_proxy: { account: 50, global: 1_000 },
};
export const FREE_DAILY_CAP: DailyCap = { account: 100, global: 2_000 };
export const PAID_DAILY_CAP: DailyCap = { account: 500, global: 10_000 };
export function dailyCapFor(tool: ToolManifest): DailyCap {
  return DAILY_CAPS[tool.id] ?? (tool.baseCredits === 0 ? FREE_DAILY_CAP : PAID_DAILY_CAP);
}

const tooLarge = (message: string) => new OwnerzError("input_too_large", message, 413);
function base64Bytes(value: unknown, field: string, max: number): Uint8Array {
  const text = String(value ?? "").replace(/\s/g, "");
  if (!text) throw new OwnerzError("invalid_input", `${field} is required`);
  // Reject from encoded length before allocating the decoded buffer.
  if (text.length > Math.ceil(max / 3) * 4 + 4) throw tooLarge(`${field} exceeds ${max.toLocaleString("en-US")} bytes`);
  let bytes: Uint8Array;
  try { bytes = fromBase64(text); } catch { throw new OwnerzError("invalid_input", `${field} is not valid base64`); }
  if (bytes.length > max) throw tooLarge(`${field} exceeds ${max.toLocaleString("en-US")} bytes`);
  return bytes;
}
export interface ImageInfo { format: "png" | "jpeg" | "webp"; width: number; height: number; pixels: number; bytes: number }
export function imageInfo(bytes: Uint8Array): ImageInfo {
  let format: ImageInfo["format"] | null = null, width = 0, height = 0;
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50) {
    format = "png"; const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    width = v.getUint32(16); height = v.getUint32(20);
  } else if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    format = "jpeg"; let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) break;
      const marker = bytes[i + 1], len = (bytes[i + 2] << 8) | bytes[i + 3];
      if (len < 2) break;
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) {
        height = (bytes[i + 5] << 8) | bytes[i + 6]; width = (bytes[i + 7] << 8) | bytes[i + 8]; break;
      }
      i += 2 + len;
    }
  } else if (bytes.length >= 30 && String.fromCharCode(...bytes.subarray(0,4)) === "RIFF" && String.fromCharCode(...bytes.subarray(8,12)) === "WEBP") {
    format = "webp"; const kind = String.fromCharCode(...bytes.subarray(12,16));
    if (kind === "VP8X") { width = 1 + (bytes[24] | bytes[25] << 8 | bytes[26] << 16); height = 1 + (bytes[27] | bytes[28] << 8 | bytes[29] << 16); }
    else if (kind === "VP8L") { const b = bytes[21] | bytes[22] << 8 | bytes[23] << 16 | bytes[24] << 24; width = 1 + (b & 0x3fff); height = 1 + ((b >> 14) & 0x3fff); }
    else if (kind === "VP8 ") { width = (bytes[26] | bytes[27] << 8) & 0x3fff; height = (bytes[28] | bytes[29] << 8) & 0x3fff; }
  }
  if (!format || !width || !height) throw new OwnerzError("invalid_input", "image must be a valid JPEG, PNG, or WebP with readable dimensions");
  if (width > LIMITS.imageSide || height > LIMITS.imageSide || width * height > LIMITS.imagePixels) {
    throw tooLarge(`image exceeds ${LIMITS.imageSide}px per side / 16 megapixels`);
  }
  return { format, width, height, pixels: width * height, bytes: bytes.length };
}
export interface MediaInfo {
  bytes: Uint8Array | null; url: string | null;
  /** Declared duration from input (cross-check only, never trusted alone). */
  durationSeconds: number;
  /** Duration proven from container structure; null only for URL input
   *  before the pre-analysis fetch in the run path. */
  parsedDurationSeconds: number | null;
  format: MediaFormat | null;
  billedMinutes: number;
}
const MEDIA_MAGIC: [number[], MediaFormat][] = [
  [[0x49,0x44,0x33],"mp3"], [[0xff,0xfb],"mp3"], [[0xff,0xf3],"mp3"], [[0xff,0xf2],"mp3"],
  [[0x52,0x49,0x46,0x46],"wav"], [[0x4f,0x67,0x67,0x53],"ogg"], [[0x66,0x4c,0x61,0x43],"flac"],
  [[0x1a,0x45,0xdf,0xa3],"webm"],
];
export function mediaFormat(bytes: Uint8Array): MediaFormat | null {
  for (const [magic, name] of MEDIA_MAGIC) if (magic.every((b,i)=>bytes[i]===b)) return name;
  // ISO-BMFF (mp4/m4a/mov): ftyp box at offset 4.
  if (bytes.length>12 && String.fromCharCode(...bytes.subarray(4,8))==="ftyp") return "mp4";
  return null;
}
/** Pre-analysis of actual media bytes, run before any charge or provider
 *  call. Duration is proven from container structure (see
 *  media-duration.ts); declared duration and a size floor only ever raise
 *  the billed minutes, never lower them. Media longer than the hard cap,
 *  or whose duration cannot be proven, is rejected here so no provider
 *  spend happens on rejected or overlong media. */
export function validatedMediaBytes(bytes: Uint8Array, declaredSeconds = 0): MediaInfo {
  const format = mediaFormat(bytes);
  if (!format) throw new OwnerzError("invalid_input", "media must be MP3, WAV, OGG, FLAC, WebM, MP4, M4A, or MOV");
  const parsed = mediaDurationSeconds(bytes, format);
  if (parsed === null) {
    throw new OwnerzError("media_duration_unknown",
      "Could not verify the media duration from its file structure, so it was not transcribed and no credits were charged. Re-encode or remux the file (for example MP3, WAV, or MP4 with standard headers) and retry.", 422);
  }
  // 2s grace: frame/sample rounding can put an exactly-10-minute file a
  // fraction over; billed minutes still cap at 10.
  if (parsed > LIMITS.transcribeSeconds + 2) {
    throw new OwnerzError("input_too_large",
      `Media is ${Math.ceil(parsed)} seconds; the limit is ${LIMITS.transcribeSeconds} seconds (10 minutes). No credits were charged. Trim or split the media and retry.`, 413);
  }
  const sizeMinutes = Math.ceil(bytes.length / 2_000_000);
  const billedMinutes = Math.min(10, Math.max(1, Math.ceil(parsed / 60), Math.ceil(declaredSeconds / 60), sizeMinutes));
  return { bytes, url: null, durationSeconds: declaredSeconds, parsedDurationSeconds: parsed, format, billedMinutes };
}

/** Exactly one source: uploaded media_base64 or a direct media url.
 *  Uploads are pre-analyzed here, so their quote is exact. A URL cannot
 *  be analyzed at quote time without fetching it, so its quote is the
 *  maximum for the 10-minute cap; the run path fetches and pre-analyzes
 *  the media before reserving credits and charges the exact minutes. */
export function validatedMedia(input: Record<string, unknown>): MediaInfo {
  const hasFile = Boolean(String(input.media_base64 ?? "").trim());
  const url = String(input.url ?? "").trim();
  if (hasFile === Boolean(url)) throw new OwnerzError("invalid_input", "Provide exactly one of media_base64 or url");
  const duration = Number(input.duration_seconds ?? 0);
  if (!Number.isFinite(duration) || duration < 0 || duration > LIMITS.transcribeSeconds)
    throw tooLarge(`duration_seconds must be 0-${LIMITS.transcribeSeconds}`);
  const lang = String(input.language ?? "").trim();
  if (lang && !/^[a-z]{2,3}(-[A-Za-z]{2})?$/.test(lang)) throw new OwnerzError("invalid_input", "language must be an ISO code like en or es");
  if (hasFile) {
    const bytes = base64Bytes(input.media_base64, "media_base64", LIMITS.transcribeBytes);
    return validatedMediaBytes(bytes, duration);
  }
  if (url.length > LIMITS.urlChars) throw tooLarge("url is too long");
  return { bytes: null, url, durationSeconds: duration, parsedDurationSeconds: null, format: null, billedMinutes: 10 };
}
export function validatedImage(input: Record<string, unknown>, max: number = LIMITS.providerImageBytes): { bytes: Uint8Array; info: ImageInfo } {
  const bytes = base64Bytes(input.image_base64, "image_base64", max);
  return { bytes, info: imageInfo(bytes) };
}
function text(value: unknown, max: number, field = "text", required = true): string {
  const out = String(value ?? "");
  if (required && !out.trim()) throw new OwnerzError("invalid_input", `${field} is required`);
  if (out.length > max) throw tooLarge(`${field} exceeds ${max.toLocaleString("en-US")} characters`);
  return out;
}

/** Throws before quote/reservation/provider when input is out of bounds. */
export function validateToolInput(tool: ToolManifest, input: Record<string, unknown>): void {
  switch (tool.id) {
    case "pdf_to_text": case "pdf_to_markdown": {
      const bytes = base64Bytes(input.pdf_base64, "pdf_base64", LIMITS.pdfBytes);
      if (!String.fromCharCode(...bytes.subarray(0,4)).startsWith("%PDF")) throw new OwnerzError("invalid_input", "pdf_base64 is not a PDF");
      return;
    }
    case "text_to_pdf": case "markdown_to_pdf":
      text(input.text, LIMITS.paidTextChars); text(input.title, LIMITS.titleChars, "title", false); return;
    case "redact_pii": case "summarize": text(input.text, LIMITS.paidTextChars); return;
    case "remove_background": case "ocr_image": validatedImage(input); return;
    case "transcribe_video": validatedMedia(input); return;
    case "image_resize": {
      validatedImage(input);
      const width = Number(input.width ?? 1024);
      if (!Number.isFinite(width) || width < 16 || width > LIMITS.resizeOutputWidth) throw tooLarge(`width must be 16-${LIMITS.resizeOutputWidth}px`);
      return;
    }
    case "website_screenshot": {
      text(input.url, LIMITS.urlChars, "url");
      if (!["360","390","768","1280","1440"].includes(String(input.width ?? "390"))) throw new OwnerzError("invalid_input", "width must be 360, 390, 768, 1280, or 1440");
      return;
    }
    case "cert_search": {
      text(input.domain, 253, "domain");
      const limit = Number(input.limit ?? 50);
      if (!Number.isFinite(limit) || limit < 1 || limit > 200) throw new OwnerzError("invalid_input", "limit must be 1-200");
      return;
    }
    case "zor_proxy": {
      text(input.url, LIMITS.urlChars, "url");
      const maxChars = Number(input.max_chars ?? 20_000);
      if (!Number.isFinite(maxChars) || maxChars < 1_000 || maxChars > 20_000) throw new OwnerzError("invalid_input", "max_chars must be 1000-20000");
      return;
    }
    case "qr_generate": {
      text(input.text, LIMITS.qrTextChars);
      const size = Number(input.size ?? 512);
      if (!Number.isFinite(size) || size < 128 || size > LIMITS.qrSize) throw tooLarge(`size must be 128-${LIMITS.qrSize}px`);
      return;
    }
    case "extract_palette": validatedImage(input, LIMITS.freeImageBytes); return;
    case "clean_metadata":
      if (input.image_base64) validatedImage(input, LIMITS.freeImageBytes);
      else text(input.text, LIMITS.freeTextChars);
      return;
    case "verify_receipt": {
      const raw = typeof input.receipt === "string" ? input.receipt : JSON.stringify(input.receipt ?? input.text ?? "");
      if (raw.length > LIMITS.receiptChars) throw tooLarge("receipt exceeds 32,768 characters");
      return;
    }
    case "secret_scan": case "detect_pii": case "json_validate_repair":
      text(input.text ?? input.json, LIMITS.freeTextChars); return;
    default: return;
  }
}
export function assertProviderOutput(bytes: number, max: number = LIMITS.providerOutputBytes): void {
  if (!bytes) throw new OwnerzError("provider_failed", "Provider returned an empty result; credits refunded", 502);
  if (bytes > max) throw new OwnerzError("provider_output_too_large", "Provider output exceeded the Ownerz size cap; credits refunded", 502);
}
