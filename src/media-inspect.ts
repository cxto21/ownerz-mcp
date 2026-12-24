// Secure media type identification from real container bytes, never from
// the filename extension or declared MIME alone. Shared by the hosted
// media_inspect tool and mirrored (compactly) in the Media Studio page,
// where the full file is also decoded before editing.
import { OwnerzError } from "./types";

export type MediaKind = "image" | "video" | "audio" | "document";
export interface DetectedMedia {
  format: string; kind: MediaKind; mime: string; extension: string;
  width?: number; height?: number; duration_seconds?: number;
  sample_rate?: number; channels?: number; bitrate_kbps?: number;
}

export const MEDIA_CAPS = {
  image: { maxBytes: 10 * 1024 * 1024, maxPixels: 40_000_000, maxSide: 12000 },
  video: { maxBytes: 50 * 1024 * 1024, maxSeconds: 300, recordSeconds: 60, maxPixels: 3840 * 2160, maxSide: 3840 },
  audio: { maxBytes: 25 * 1024 * 1024, maxSeconds: 300, maxSampleRate: 192000, maxBitrateKbps: 2000 },
  saveBytes: 5 * 1024 * 1024, // existing Paid File Unlock storage cap
  headerBytes: 256 * 1024,
} as const;

const EXT: Record<string, string[]> = {
  jpeg: ["jpg", "jpeg"], png: ["png"], webp: ["webp"], gif: ["gif"],
  mp4: ["mp4", "m4v"], mov: ["mov"], webm: ["webm"],
  mp3: ["mp3"], wav: ["wav"], ogg: ["ogg", "oga", "opus"], flac: ["flac"], pdf: ["pdf"],
};
const MIME: Record<string, string[]> = {
  jpeg: ["image/jpeg"], png: ["image/png"], webp: ["image/webp"], gif: ["image/gif"],
  mp4: ["video/mp4"], mov: ["video/quicktime"], webm: ["video/webm", "audio/webm"],
  mp3: ["audio/mpeg", "audio/mp3"], wav: ["audio/wav", "audio/x-wav", "audio/wave"],
  ogg: ["audio/ogg", "video/ogg", "application/ogg"], flac: ["audio/flac", "audio/x-flac"],
  pdf: ["application/pdf"],
};
const KIND: Record<string, MediaKind> = {
  jpeg: "image", png: "image", webp: "image", gif: "image",
  mp4: "video", mov: "video", webm: "video",
  mp3: "audio", wav: "audio", ogg: "audio", flac: "audio", pdf: "document",
};

const ascii = (b: Uint8Array, o: number, n: number) =>
  String.fromCharCode(...b.subarray(o, o + n));
const u16le = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u16be = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const u32le = (b: Uint8Array, o: number) =>
  (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const u32be = (b: Uint8Array, o: number) =>
  ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const starts = (b: Uint8Array, sig: number[], o = 0) =>
  sig.every((v, i) => b[o + i] === v);

function fail(msg: string): never { throw new OwnerzError("invalid_media", msg); }

/** Secondary signatures that must not appear inside another container head. */
function polyglotCheck(b: Uint8Array, primary: string): void {
  const head = b.subarray(0, Math.min(b.length, 4096));
  const text = ascii(head, 0, head.length);
  const markers: [string, string][] = [
    ["%PDF-", "pdf"], ["PK\x03\x04", "zip"], ["\x7fELF", "elf"],
    ["<script", "html"], ["<!doctype html", "html"], ["GIF8", "gif"],
  ];
  for (const [marker, name] of markers) {
    const at = text.indexOf(marker);
    if (at > 0 && name !== primary) {
      fail(`Rejected: file contains a second ${name.toUpperCase()} signature at offset ${at} (possible polyglot).`);
    }
    if (at === 0 && name !== primary && primary !== "gif") {
      fail(`Rejected: file starts with a ${name.toUpperCase()} signature, not ${primary.toUpperCase()}.`);
    }
  }
}

export function detectMedia(bytes: Uint8Array): DetectedMedia {
  const b = bytes;
  if (b.length < 16) fail("Rejected: file is too small or truncated to identify safely.");
  let d: DetectedMedia | null = null;
  const mk = (format: string, extra: Partial<DetectedMedia> = {}): DetectedMedia => ({
    format, kind: KIND[format], mime: MIME[format][0], extension: EXT[format][0], ...extra,
  });

  if (ascii(b, 0, 5) === "%PDF-") {
    if (!/^%PDF-\d\.\d/.test(ascii(b, 0, 8))) fail("Rejected: malformed PDF header.");
    d = mk("pdf");
  } else if (starts(b, [0xff, 0xd8, 0xff])) {
    let o = 2, width = 0, height = 0;
    while (o + 9 < b.length) {
      if (b[o] !== 0xff) break;
      const marker = b[o + 1];
      if (marker === 0xda) break; // start of scan
      const len = u16be(b, o + 2);
      if (len < 2 || o + 2 + len > b.length + 2) break;
      if ([0xc0, 0xc1, 0xc2].includes(marker)) {
        height = u16be(b, o + 5); width = u16be(b, o + 7); break;
      }
      o += 2 + len;
    }
    if (!width || !height) fail("Rejected: JPEG has no readable frame header (truncated or corrupt).");
    d = mk("jpeg", { width, height });
  } else if (starts(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    if (ascii(b, 12, 4) !== "IHDR") fail("Rejected: PNG is missing its IHDR chunk.");
    d = mk("png", { width: u32be(b, 16), height: u32be(b, 20) });
  } else if (ascii(b, 0, 4) === "GIF8" && ["7a", "9a"].includes(ascii(b, 4, 2))) {
    d = mk("gif", { width: u16le(b, 6), height: u16le(b, 8) });
  } else if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") {
    const chunk = ascii(b, 12, 4);
    let width = 0, height = 0;
    if (chunk === "VP8X") { width = 1 + (b[24] | (b[25] << 8) | (b[26] << 16)); height = 1 + (b[27] | (b[28] << 8) | (b[29] << 16)); }
    else if (chunk === "VP8L") { const v = u32le(b, 21); width = 1 + (v & 0x3fff); height = 1 + ((v >> 14) & 0x3fff); }
    else if (chunk === "VP8 ") { width = u16le(b, 26) & 0x3fff; height = u16le(b, 28) & 0x3fff; }
    else fail("Rejected: WebP has an unknown first chunk.");
    if (!width || !height) fail("Rejected: WebP dimensions are unreadable.");
    d = mk("webp", { width, height });
  } else if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WAVE") {
    let o = 12, sampleRate = 0, channels = 0, byteRate = 0, dataBytes = 0;
    while (o + 8 <= b.length) {
      const id = ascii(b, o, 4), size = u32le(b, o + 4);
      if (id === "fmt ") { channels = u16le(b, o + 10); sampleRate = u32le(b, o + 12); byteRate = u32le(b, o + 16); }
      if (id === "data") { dataBytes = size; break; }
      if (size > 0x7fffffff) break;
      o += 8 + size + (size % 2);
    }
    if (!sampleRate || !channels) fail("Rejected: WAV is missing a valid fmt chunk.");
    d = mk("wav", { sample_rate: sampleRate, channels,
      duration_seconds: byteRate ? dataBytes / byteRate : undefined,
      bitrate_kbps: byteRate ? Math.round(byteRate * 8 / 1000) : undefined });
  } else if (ascii(b, 4, 4) === "ftyp") {
    const brand = ascii(b, 8, 4);
    const boxSize = u32be(b, 0);
    if (boxSize < 16 || boxSize > b.length + 1024 * 1024) fail("Rejected: MP4/MOV box structure is invalid.");
    const isMov = brand.startsWith("qt");
    const known = ["isom", "iso2", "iso5", "iso6", "avc1", "mp41", "mp42", "M4V ", "M4A ", "dash", "qt  "];
    if (!known.some((k) => brand.startsWith(k.trim()) || brand === k)) {
      fail(`Rejected: unknown MP4/MOV brand "${brand.replace(/[^\x20-\x7e]/g, "?")}".`);
    }
    // Scan head for mvhd (duration) and tkhd (dimensions).
    let duration: number | undefined, width: number | undefined, height: number | undefined;
    const text = ascii(b, 0, Math.min(b.length, MEDIA_CAPS.headerBytes));
    const mv = text.indexOf("mvhd");
    if (mv > 0) {
      const ver = b[mv + 4];
      const ts = ver === 1 ? u32be(b, mv + 24) : u32be(b, mv + 16);
      const dur = ver === 1 ? u32be(b, mv + 32) : u32be(b, mv + 20);
      if (ts > 0 && dur > 0) duration = dur / ts;
    }
    const tk = text.lastIndexOf("tkhd");
    if (tk > 0) {
      const size = u32be(b, tk - 4);
      if (size >= 92 && tk - 4 + size <= b.length) {
        width = u32be(b, tk - 4 + size - 8) / 65536;
        height = u32be(b, tk - 4 + size - 4) / 65536;
        if (!width || !height) { width = undefined; height = undefined; }
      }
    }
    d = mk(isMov ? "mov" : "mp4", { duration_seconds: duration, width, height });
  } else if (starts(b, [0x1a, 0x45, 0xdf, 0xa3])) {
    const head = ascii(b, 0, Math.min(b.length, 4096));
    if (!head.includes("webm") && !head.includes("matroska")) {
      fail("Rejected: EBML container is not WebM/Matroska.");
    }
    if (head.includes("matroska") && !head.includes("webm")) {
      fail("Rejected: Matroska (MKV) is not accepted here; export WebM or MP4.");
    }
    d = mk("webm");
  } else if (ascii(b, 0, 4) === "fLaC") {
    // STREAMINFO: sample rate 20 bits at offset 18, channels 3 bits.
    const sr = (b[18] << 12) | (b[19] << 4) | (b[20] >> 4);
    const ch = ((b[20] >> 1) & 7) + 1;
    const total = ((b[21] & 0x0f) * 2 ** 32) + u32be(b, 22);
    if (!sr) fail("Rejected: FLAC stream info is invalid.");
    d = mk("flac", { sample_rate: sr, channels: ch,
      duration_seconds: total > 0 ? total / sr : undefined });
  } else if (ascii(b, 0, 4) === "OggS") {
    const head = ascii(b, 0, Math.min(b.length, 512));
    if (!head.includes("vorbis") && !head.includes("OpusHead")) {
      fail("Rejected: Ogg container holds neither Vorbis nor Opus audio.");
    }
    let sampleRate: number | undefined, channels: number | undefined;
    const opusAt = head.indexOf("OpusHead");
    if (opusAt >= 0) { channels = b[opusAt + 9]; sampleRate = u32le(b, opusAt + 12); }
    const vorAt = head.indexOf("\x01vorbis");
    if (vorAt >= 0) { channels = b[vorAt + 11]; sampleRate = u32le(b, vorAt + 12); }
    d = mk("ogg", { sample_rate: sampleRate, channels });
  } else if (ascii(b, 0, 3) === "ID3" || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) {
    let o = 0;
    if (ascii(b, 0, 3) === "ID3") {
      if (b.length < 10) fail("Rejected: truncated ID3 header.");
      const size = ((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f);
      o = 10 + size + ((b[5] & 0x10) ? 10 : 0);
      // A PDF (or anything else) hiding behind an ID3 tag is a polyglot.
      if (ascii(b, o, 5) === "%PDF-") fail("Rejected: this is a PDF with an ID3 tag, not an MP3.");
    }
    // Find a valid MPEG audio frame sync within a bounded window.
    let found = -1;
    for (let i = o; i + 4 <= Math.min(b.length, o + 8192); i++) {
      if (b[i] === 0xff && (b[i + 1] & 0xe0) === 0xe0 && (b[i + 1] & 0x18) !== 0x08 && (b[i + 2] & 0xf0) !== 0xf0 && (b[i + 2] & 0x0c) !== 0x0c) { found = i; break; }
    }
    if (found < 0) fail("Rejected: no valid MP3 audio frame found (this is not really an MP3).");
    const versionBits = (b[found + 1] >> 3) & 3, layerBits = (b[found + 1] >> 1) & 3;
    if (layerBits !== 1) fail("Rejected: MPEG audio is not Layer III (MP3).");
    const bitrates = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
    const rates = versionBits === 3 ? [44100, 48000, 32000] : versionBits === 2 ? [22050, 24000, 16000] : [11025, 12000, 8000];
    const br = bitrates[(b[found + 2] >> 4) & 15] * (versionBits === 3 ? 1 : 0.5);
    d = mk("mp3", { sample_rate: rates[(b[found + 2] >> 2) & 3], bitrate_kbps: br || undefined,
      channels: ((b[found + 3] >> 6) & 3) === 3 ? 1 : 2 });
  }
  if (!d) fail("Rejected: unrecognized file signature. Supported: JPEG, PNG, WebP, GIF, MP4, MOV, WebM, MP3, WAV, OGG, FLAC.");
  polyglotCheck(b, d.format);
  return d;
}

export interface MediaCheckInput {
  filename?: string; declaredMime?: string; sizeBytes: number;
  durationSeconds?: number; width?: number; height?: number;
}

/** Full gate: detected type vs extension/MIME, caps, bomb limits. */
export function checkMedia(bytes: Uint8Array, input: MediaCheckInput): DetectedMedia {
  const d = detectMedia(bytes);
  const size = input.sizeBytes;
  if (!Number.isInteger(size) || size < 1) fail("Rejected: invalid file size.");
  if (d.kind === "document") {
    fail(`Rejected: this file is really a ${d.format.toUpperCase()} document, not media. Media Studio accepts photo, video, and audio files only.`);
  }
  const name = String(input.filename ?? "");
  const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  if (ext && !EXT[d.format].includes(ext)) {
    fail(`Rejected: file is really ${d.format.toUpperCase()} but is named ".${ext}". Rename it to ".${d.extension}" or export it again; disguised extensions are not accepted.`);
  }
  const mime = String(input.declaredMime ?? "").split(";")[0].trim().toLowerCase();
  if (mime && mime !== "application/octet-stream" && !MIME[d.format].includes(mime)) {
    fail(`Rejected: declared type "${mime}" does not match the real ${d.format.toUpperCase()} content.`);
  }
  const width = input.width ?? d.width, height = input.height ?? d.height;
  const duration = input.durationSeconds ?? d.duration_seconds;
  if (d.kind === "image") {
    if (size > MEDIA_CAPS.image.maxBytes) fail("Rejected: photo exceeds the 10 MiB cap.");
    if (width && height) {
      if (width > MEDIA_CAPS.image.maxSide || height > MEDIA_CAPS.image.maxSide ||
          width * height > MEDIA_CAPS.image.maxPixels) {
        fail("Rejected: photo exceeds 40 MP / 12000px per side (decompression bomb guard).");
      }
    }
  } else if (d.kind === "video") {
    if (size > MEDIA_CAPS.video.maxBytes) fail("Rejected: video exceeds the 50 MiB cap.");
    if (duration !== undefined && (!Number.isFinite(duration) || duration <= 0 || duration > MEDIA_CAPS.video.maxSeconds)) {
      fail("Rejected: video duration exceeds the 5 minute cap.");
    }
    if (width && height && (width > MEDIA_CAPS.video.maxSide || height > MEDIA_CAPS.video.maxSide ||
        width * height > MEDIA_CAPS.video.maxPixels)) {
      fail("Rejected: video resolution exceeds 3840x2160.");
    }
  } else if (d.kind === "audio") {
    if (size > MEDIA_CAPS.audio.maxBytes) fail("Rejected: audio exceeds the 25 MiB cap.");
    if (duration !== undefined && (!Number.isFinite(duration) || duration <= 0 || duration > MEDIA_CAPS.audio.maxSeconds)) {
      fail("Rejected: audio duration exceeds the 5 minute cap.");
    }
    if (d.sample_rate && d.sample_rate > MEDIA_CAPS.audio.maxSampleRate) fail("Rejected: sample rate exceeds 192 kHz.");
    if (d.bitrate_kbps && d.bitrate_kbps > MEDIA_CAPS.audio.maxBitrateKbps) fail("Rejected: bitrate exceeds 2000 kbps.");
  }
  return { ...d, width, height, duration_seconds: duration };
}

/** Storage quote matching the existing Paid File Unlock economics exactly:
 * 2 credits base + 1 per started MiB per day (+2/day if listed). Local
 * capture/edit is free; only saving/sharing is charged, quoted first. */
export function mediaStorageQuote(sizeBytes: number, days: number, visibility = "unlisted") {
  if (!Number.isInteger(sizeBytes) || sizeBytes < 1) fail("size_bytes must be a positive integer");
  if (![1, 7, 30].includes(days)) fail("retention_days must be 1, 7, or 30");
  const saveable = sizeBytes <= MEDIA_CAPS.saveBytes;
  const credits = saveable
    ? 2 + Math.ceil(sizeBytes / (1024 * 1024)) * days + (visibility === "listed" ? 2 * days : 0)
    : null;
  return {
    saveable, size_bytes: sizeBytes, retention_days: days, visibility,
    storage_credits: credits, usd_reference: credits === null ? null : credits / 100,
    pricing: "Local capture and editing are free (your device does the work). Saving/sharing: 2 credits + 1 per started MiB per day retained (+2 per day if listed), deleted at expiry. Save cap 5 MiB (existing encrypted storage); larger exports download locally only.",
  };
}

export function sanitizeMediaFilename(name: string, format: string): string {
  const ext = EXT[format]?.[0] ?? "bin";
  const base = String(name ?? "ownerz-media").replace(/\.[a-z0-9]{1,8}$/i, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^[.-]+|[.-]+$/g, "").slice(0, 80) || "ownerz-media";
  return `${base}.${ext}`;
}
