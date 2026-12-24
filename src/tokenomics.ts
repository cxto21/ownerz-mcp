import { fromBase64 } from "./crypto";
import { mediaDurationSeconds, type MediaFormat } from "./media-duration";
import { OwnerzError } from "./types";
import type { ToolManifest } from "./tools/types";

// Hard economic bounds. Validation runs at quote time and again before any
// credit reservation or provider call, so oversize work is never charged and
// never reaches a paid provider. Prices are in credits (100 credits ≈ ~USD 1 estimated reference; credits only, no external cash value).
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
  file_reputation: { account: 60, global: 1_000 },
  // Wikimedia is free upstream; caps + 1h KV cache keep Ownerz far inside
  // Wikimedia's unauthenticated rate budget and bound abuse.
  wikipedia_search: { account: 60, global: 1_000 },
  // Registry reads are cached 5 min in-Worker; caps bound RPC abuse.
  agent_discovery: { account: 60, global: 1_000 },
  // Manifest search is in-Worker only; caps bound abuse.
  tool_discovery: { account: 60, global: 1_000 },
  // ZOR proxy egress: paid per fetch, caps bound abuse of Ownerz egress IP.
  zor_proxy: { account: 50, global: 1_000 },
  // Free but up to 10 MB in/out per run: bound bandwidth abuse.
  clean_metadata: { account: 50, global: 500 },
  // Everyday external lookups: free upstream, hard courtesy/abuse caps.
  currency_converter: { account: 60, global: 1000 },
  seo_meta_preview: { account: 30, global: 500 },
  broken_link_checker: { account: 20, global: 300 },
  email_auth_check: { account: 30, global: 500 },
  wallet_history_csv: { account: 20, global: 300 },
  token_market_brief: { account: 30, global: 500 },
  address_risk_check: { account: 30, global: 500 },
  tax_history_export: { account: 20, global: 300 },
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

// Structural input bounds, checked before any hashing, database lookup,
// credit reservation, or provider call. The walk is iterative with early
// abort, so rejecting an oversize/deep/wide input never serializes or
// traverses all of it first. Caps sit just above each tool's per-field
// limits (plus headroom for base64 line breaks and JSON overhead), so a
// marginal oversize still fails with the specific per-field error below
// while gross abuse fails here, before any decoding.
export const INPUT_BOUNDS = {
  maxDepth: 16,
  maxNodes: 10_000,
  maxArrayLength: 1_000,
  maxObjectKeys: 64,
  nestedStringChars: LIMITS.paidTextChars,
} as const;

// Documented aliases that are accepted but are not manifest input keys:
// json_validate_repair accepts `json` for `text`, and verify_receipt
// accepts the receipt fields at top level instead of under `receipt`
// (including `receipt_id`, present on receipts Ownerz itself returns).
// `idempotency_key` is allowlisted for every tool because the flat-body
// form of POST /api/tools/:id passes the whole body as the tool input;
// everywhere else it travels as a sibling of `input`, never inside it.
// No caller passes a `metadata` field inside tool input.
const INPUT_ALIASES: Record<string, string[]> = {
  json_validate_repair: ["json"],
  verify_receipt: ["payload", "payload_json", "signature", "algorithm", "public_key_jwk", "pqc", "receipt_id"],
};

// Fallback allowlist mirroring the manifests, used only when a manifest
// object carries no input schema (unit-test stubs). Real manifests always
// declare `input`, and that declaration is the allowlist.
const FALLBACK_INPUT_KEYS: Record<string, string[]> = {
  pdf_to_text: ["pdf_base64"], pdf_to_markdown: ["pdf_base64"],
  text_to_pdf: ["text", "title"], invoice_pdf: ["seller","client","invoice_number","date","due_date","items","tax_percent","discount_percent","discount_amount","currency","notes","payment_link"], markdown_to_pdf: ["text", "title"],
  redact_pii: ["text"], summarize: ["text", "sentences"], get_balance: [],
  verify_receipt: ["receipt"], clean_metadata: ["file_base64", "image_base64", "filename", "text"],
  secret_scan: ["text"], detect_pii: ["text"], json_validate_repair: ["text"],
  extract_palette: ["image_base64", "colors"],
  remove_background: ["image_base64"], ocr_image: ["image_base64"],
  image_resize: ["image_base64", "width", "format", "quality"],
  qr_generate: ["text", "size"],
  transcribe_video: ["media_base64", "url", "duration_seconds", "language"],
  website_screenshot: ["url", "width"],
  cert_search: ["domain", "limit"], file_reputation: ["sha256"], media_inspect: ["header_base64","filename","declared_mime","size_bytes","duration_seconds","width","height","retention_days","visibility"], wikipedia_search: ["query", "mode", "language", "limit"], agent_discovery: ["network", "page", "agent_id"], tool_discovery: ["query", "family", "price", "page", "source", "chain"], zor_proxy: ["url", "max_chars"],
};

function serializedInputCap(toolId: string): number {
  const base64Cap = (bytes: number) => Math.ceil((Math.ceil(bytes / 3) * 4) * 1.1) + 8_192;
  switch (toolId) {
    case "transcribe_video": return base64Cap(LIMITS.transcribeBytes);
    case "pdf_to_text": case "pdf_to_markdown": return base64Cap(LIMITS.pdfBytes);
    case "remove_background": case "ocr_image": case "image_resize":
      return base64Cap(LIMITS.providerImageBytes);
    case "extract_palette": return base64Cap(LIMITS.freeImageBytes);
    case "clean_metadata": return base64Cap(10_000_000);
    case "media_inspect": return base64Cap(256 * 1024);
    case "verify_receipt": return LIMITS.receiptChars + 8_192;
    case "secret_scan": case "detect_pii": case "json_validate_repair":
      return LIMITS.freeTextChars + 8_192;
    // Developer pack serialized caps mirror src/tools/developer-pack.ts.
    case "jwt_decode": return 8_192 + 1_024;
    case "regex_test": return 512 + 5_000 + 1_024;
    case "text_diff": return 40_000 + 8_192;
    case "cron_explain": return 200 + 256;
    case "csv_json_convert": return LIMITS.freeTextChars + 8_192;
    case "url_safety_check": return LIMITS.urlChars + 1_024;
    case "qr_generate": return LIMITS.qrTextChars + 1_024;
    case "website_screenshot": case "zor_proxy": return LIMITS.urlChars + 1_024;
    case "cert_search": return 253 + 1_024;
    case "file_reputation": return 64 + 1_024;
    case "wikipedia_search": return 200 + 1_024;
    case "agent_discovery": return 1_024;
    case "tool_discovery": return 2_048;
    default: return LIMITS.paidTextChars + LIMITS.titleChars + 8_192;
  }
}

/** Structural bounds only (allowlist, serialized size, depth/nodes,
 *  finite numbers). Exported for the direct-execution path, where the
 *  per-field semantic checks keep their existing precedence inside each
 *  tool's run() (for example provider gating before image decoding). */
export function validateToolInputStructure(tool: ToolManifest, input: Record<string, unknown>): void {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new OwnerzError("invalid_input", "input must be an object");
  }
  const declared = tool.input && typeof tool.input === "object"
    ? Object.keys(tool.input)
    : (FALLBACK_INPUT_KEYS[tool.id] ?? []);
  const allowed = new Set([...declared, ...(INPUT_ALIASES[tool.id] ?? []), "idempotency_key"]);
  const cap = serializedInputCap(tool.id);
  // Approximate serialized size accumulated during the walk; aborting as
  // soon as it passes the cap bounds the work on hostile input.
  let nodes = 0;
  let size = 2;
  const seen = new Set<object>();
  const stack: { value: unknown; depth: number; field: string }[] =
    [{ value: input, depth: 0, field: "input" }];
  while (stack.length) {
    const { value, depth, field } = stack.pop()!;
    if (++nodes > INPUT_BOUNDS.maxNodes) throw tooLarge("input has too many values");
    if (value === null || value === undefined) { size += 4; continue; }
    if (typeof value === "number") {
      if (!Number.isFinite(value)) throw new OwnerzError("invalid_input", `${field} must be a finite number`);
      size += 24;
    } else if (typeof value === "string") {
      if (depth > 1 && value.length > INPUT_BOUNDS.nestedStringChars) {
        throw tooLarge(`${field} exceeds ${INPUT_BOUNDS.nestedStringChars.toLocaleString("en-US")} characters`);
      }
      size += value.length + 2;
    } else if (typeof value === "boolean") {
      size += 5;
    } else if (typeof value === "object") {
      if (seen.has(value)) throw new OwnerzError("invalid_input", "input must not contain circular references");
      seen.add(value);
      if (depth > INPUT_BOUNDS.maxDepth) throw tooLarge(`input nesting exceeds ${INPUT_BOUNDS.maxDepth} levels`);
      // Every manifest field is scalar except verify_receipt's receipt
      // object; a nested object/array anywhere else is never legitimate.
      if (depth === 1 && tool.id !== "verify_receipt") {
        throw new OwnerzError("invalid_input", `${field} must be a scalar value`);
      }
      if (Array.isArray(value)) {
        if (value.length > INPUT_BOUNDS.maxArrayLength) {
          throw tooLarge(`${field} exceeds ${INPUT_BOUNDS.maxArrayLength.toLocaleString("en-US")} entries`);
        }
        size += 2;
        for (const item of value) stack.push({ value: item, depth: depth + 1, field });
      } else {
        const keys = Object.keys(value);
        if (keys.length > INPUT_BOUNDS.maxObjectKeys) throw tooLarge("input has too many fields");
        size += 2;
        for (const key of keys) {
          if (depth === 0 && !allowed.has(key)) {
            throw new OwnerzError("invalid_input", `unknown input field: ${key.slice(0, 64)}`);
          }
          size += key.length + 3;
          stack.push({ value: (value as Record<string, unknown>)[key], depth: depth + 1, field: key });
        }
      }
    } else {
      throw new OwnerzError("invalid_input", `${field} must be a JSON value`);
    }
    if (size > cap) throw tooLarge(`input exceeds ${cap.toLocaleString("en-US")} serialized characters`);
  }
  const idempotencyKey = input.idempotency_key;
  if (idempotencyKey !== undefined && idempotencyKey !== null
    && (typeof idempotencyKey !== "string" || idempotencyKey.length > 128)) {
    throw new OwnerzError("invalid_input", "idempotency_key must be a string of at most 128 characters");
  }
}

function boundedNumber(value: unknown, field: string, min: number, max: number): void {
  if (value === undefined || value === null) return;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    throw new OwnerzError("invalid_input", `${field} must be ${min}-${max}`);
  }
}

/** Throws before quote/reservation/provider when input is out of bounds. */
export function validateToolInput(tool: ToolManifest, input: Record<string, unknown>): void {
  validateToolInputStructure(tool, input);
  switch (tool.id) {
    case "pdf_to_text": case "pdf_to_markdown": {
      const bytes = base64Bytes(input.pdf_base64, "pdf_base64", LIMITS.pdfBytes);
      if (!String.fromCharCode(...bytes.subarray(0,4)).startsWith("%PDF")) throw new OwnerzError("invalid_input", "pdf_base64 is not a PDF");
      return;
    }
    case "text_to_pdf": case "markdown_to_pdf":
      text(input.text, LIMITS.paidTextChars); text(input.title, LIMITS.titleChars, "title", false); return;
    case "redact_pii": text(input.text, LIMITS.paidTextChars); return;
    case "summarize":
      text(input.text, LIMITS.paidTextChars);
      boundedNumber(input.sentences, "sentences", 1, 12);
      return;
    case "remove_background": case "ocr_image": validatedImage(input); return;
    case "transcribe_video": validatedMedia(input); return;
    case "image_resize": {
      validatedImage(input);
      const width = Number(input.width ?? 1024);
      if (!Number.isFinite(width) || width < 16 || width > LIMITS.resizeOutputWidth) throw tooLarge(`width must be 16-${LIMITS.resizeOutputWidth}px`);
      if (input.format !== undefined && input.format !== null
        && !["jpeg", "png", "webp"].includes(String(input.format))) {
        throw new OwnerzError("invalid_input", "format must be jpeg, png, or webp");
      }
      boundedNumber(input.quality, "quality", 1, 100);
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
    case "media_inspect": {
      text(input.header_base64, 400_000, "header_base64");
      text(input.filename, 255, "filename", false);
      text(input.declared_mime, 128, "declared_mime", false);
      boundedNumber(input.size_bytes, "size_bytes", 1, 50 * 1024 * 1024);
      boundedNumber(input.duration_seconds, "duration_seconds", 0, 300);
      boundedNumber(input.width, "width", 0, 12000);
      boundedNumber(input.height, "height", 0, 12000);
      if (input.retention_days !== undefined && ![1,7,30].includes(Number(input.retention_days))) throw new OwnerzError("invalid_input", "retention_days must be 1, 7, or 30");
      return;
    }
    case "file_reputation": {
      if (!/^[0-9a-fA-F]{64}$/.test(String(input.sha256 ?? "").trim())) throw new OwnerzError("invalid_input", "sha256 must be 64 hexadecimal characters");
      return;
    }
    case "wikipedia_search": {
      text(input.query, 200, "query");
      if (input.language !== undefined && input.language !== null && input.language !== ""
        && !["en","es","pt","fr","de","it","nl","ja","zh","ru","ar","simple"].includes(String(input.language).toLowerCase())) {
        throw new OwnerzError("invalid_input", "language must be one of: en, es, pt, fr, de, it, nl, ja, zh, ru, ar, simple");
      }
      if (input.mode !== undefined && input.mode !== null && input.mode !== ""
        && !["search", "read"].includes(String(input.mode).toLowerCase())) {
        throw new OwnerzError("invalid_input", "mode must be search or read");
      }
      boundedNumber(input.limit, "limit", 1, 10);
      return;
    }
    case "agent_discovery": {
      if (input.network !== undefined && input.network !== null
        && !["sepolia", "mainnet"].includes(String(input.network))) {
        throw new OwnerzError("invalid_input", "network must be sepolia or mainnet");
      }
      boundedNumber(input.page, "page", 1, 10_000);
      boundedNumber(input.agent_id, "agent_id", 1, 1_000_000);
      return;
    }
    case "tool_discovery": {
      text(input.query, 512, "query", false);
      text(input.family, 64, "family", false);
      if (input.price !== undefined && input.price !== null && input.price !== ""
        && !["free", "paid"].includes(String(input.price))) {
        throw new OwnerzError("invalid_input", "price must be free or paid");
      }
      if (input.source !== undefined && input.source !== null && input.source !== ""
        && !["ownerz", "external", "all"].includes(String(input.source))) {
        throw new OwnerzError("invalid_input", "source must be ownerz, external, or all");
      }
      if (input.chain !== undefined && input.chain !== null && input.chain !== ""
        && !["base", "ethereum"].includes(String(input.chain))) {
        throw new OwnerzError("invalid_input", "chain must be base or ethereum");
      }
      boundedNumber(input.page, "page", 1, 10_000);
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
    case "extract_palette":
      validatedImage(input, LIMITS.freeImageBytes);
      boundedNumber(input.colors, "colors", 1, 12);
      return;
    case "clean_metadata": {
      const file = input.file_base64 ?? input.image_base64;
      if (file) base64Bytes(file, "file_base64", 10_000_000);
      else text(input.text, LIMITS.freeTextChars);
      text(input.filename, 128, "filename", false);
      return;
    }
    case "verify_receipt": {
      // Receipt object under `receipt`, the same fields at top level, or
      // a receipt JSON string. The structural walk already bounded the
      // total size; this keeps the documented 32,768-character receipt cap.
      if (input.receipt !== undefined && input.receipt !== null
        && typeof input.receipt !== "string"
        && (typeof input.receipt !== "object" || Array.isArray(input.receipt))) {
        throw new OwnerzError("invalid_input", "receipt must be an object or a JSON string");
      }
      const raw = typeof input.receipt === "string"
        ? input.receipt
        : JSON.stringify(input.receipt ?? input);
      if (raw.length > LIMITS.receiptChars) throw tooLarge("receipt exceeds 32,768 characters");
      return;
    }
    case "secret_scan": case "detect_pii":
      text(input.text, LIMITS.freeTextChars); return;
    case "json_validate_repair":
      text(input.text ?? input.json, LIMITS.freeTextChars); return;
    // Developer pack: per-field bounds at quote time, before any reserve.
    // Semantic checks (ReDoS screen, cron grammar, CSV shape) run in the
    // tool itself; these tools are free, so quote and run both reject
    // oversize input with no charge either way.
    case "jwt_decode":
      text(input.token, 8_192, "token");
      boundedNumber(input.now_seconds, "now_seconds", 0, 4_102_444_800);
      return;
    case "regex_test":
      text(input.pattern, 512, "pattern");
      text(input.sample, 5_000, "sample", false);
      text(input.flags, 8, "flags", false);
      return;
    case "text_diff":
      text(input.before, 20_000, "before", false);
      text(input.after, 20_000, "after", false);
      boundedNumber(input.context_lines, "context_lines", 0, 10);
      return;
    case "cron_explain":
      text(input.expression, 200, "expression");
      boundedNumber(input.count, "count", 1, 20);
      text(input.from, 64, "from", false);
      text(input.timezone, 64, "timezone", false);
      return;
    case "csv_json_convert":
      text(input.data, LIMITS.freeTextChars, "data");
      text(input.direction, 64, "direction", false);
      text(input.delimiter, 64, "delimiter", false);
      return;
    case "url_safety_check":
      text(input.url, LIMITS.urlChars, "url"); return;
    default: {
      // Tools without a dedicated case (get_balance, local Private Brain):
      // top-level strings stay within the paid-text bound.
      for (const [field, value] of Object.entries(input)) {
        if (typeof value === "string" && value.length > LIMITS.paidTextChars) {
          throw tooLarge(`${field} exceeds ${LIMITS.paidTextChars.toLocaleString("en-US")} characters`);
        }
      }
      return;
    }
  }
}
export function assertProviderOutput(bytes: number, max: number = LIMITS.providerOutputBytes): void {
  if (!bytes) throw new OwnerzError("provider_failed", "Provider returned an empty result; credits refunded", 502);
  if (bytes > max) throw new OwnerzError("provider_output_too_large", "Provider output exceeded the Ownerz size cap; credits refunded", 502);
}
