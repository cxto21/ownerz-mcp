import { PDFDocument, PDFName } from "pdf-lib";
import { fromBase64, toBase64 } from "../crypto";
import { OwnerzError } from "../types";
import {
  freeManifest,
  freeQuote,
  makeFreeTool,
  requireFreeText,
} from "./free-shared";
import type { ToolManifest } from "./types";

// Deterministic metadata stripping, no re-encoding:
// - JPEG/PNG/WebP/GIF: drops EXIF/XMP/text/comment segments and chunks,
//   keeps compressed image data untouched.
// - MP4/MOV/M4A (ISO-BMFF): meta/udta/uuid boxes are overwritten in place
//   as free boxes of the same size, so chunk offsets into mdat never move;
//   mvhd/tkhd/mdhd creation and modification times are zeroed.
// - WebM (EBML): Tags/Chapters and Info title/date/app elements become
//   Void elements of the same length, so SeekHead offsets never move.
// - MP3: ID3v2, ID3v1, and APEv2 tags are removed; audio frames untouched.
// - WAV: LIST/bext/iXML and other non-audio chunks are dropped.
// - OGG: Vorbis/Opus comment strings are zeroed in place and page CRCs
//   recomputed; audio packets untouched.
// - FLAC: comment, picture, application, and cuesheet blocks are dropped;
//   STREAMINFO and audio frames untouched.
// - PDF: document info fields and the XMP metadata stream are cleared
//   with pdf-lib; pages are preserved.
// - Text: drops YAML/TOML frontmatter, leading HTML comments, and a leading
//   block of known metadata header lines (Author:, Created:, ...).
// Unsupported formats are rejected, never silently passed through.

export const cleanMetadataManifest: ToolManifest = freeManifest({
  id: "clean_metadata",
  family: "documents",
  title: "Clean metadata",
  description:
    "Free metadata stripping without re-encoding: MP4/MOV/M4A, WebM, MP3, WAV, OGG, FLAC, PDF, JPEG, PNG, WebP, GIF, or text. Removes EXIF/XMP, tags, comments, titles, and creation times while preserving the media itself. Other formats are rejected, not silently passed through.",
  taskKeywords: ["metadata", "exif", "strip", "clean", "mp4", "mov", "webm", "mp3", "wav", "ogg", "flac", "pdf", "jpeg", "png", "webp", "privacy"],
  input: {
    file_base64: "Base64 MP4/MOV/M4A, WebM, MP3, WAV, OGG, FLAC, PDF, JPEG, PNG, WebP, or GIF, maximum 10 MB decoded (exactly one of file_base64, image_base64, or text)",
    image_base64: "Legacy alias for file_base64 with an image, maximum 10 MB decoded",
    filename: "Optional original filename, maximum 128 characters; only its extension is used to label MP4/MOV/M4A output",
    text: "Plain text, maximum 50,000 characters (exactly one of file_base64, image_base64, or text)",
  },
  output: {
    format: "Detected format: mp4, mov, m4a, webm, mp3, wav, ogg, flac, pdf, jpeg, png, webp, gif, or text",
    file_base64: "Cleaned file (file input only)",
    image_base64: "Cleaned image, same bytes as file_base64 (image input only)",
    mime_type: "MIME type of the cleaned file",
    extension: "File extension of the cleaned file",
    text: "Cleaned text (text input only)",
    removed: "Counts of removed segments, chunks, boxes, tags, or blocks by type",
    original_bytes: "Input size in bytes",
    cleaned_bytes: "Output size in bytes",
  },
});

const encoder = new TextEncoder();

function count(removed: Record<string, number>, key: string): void {
  removed[key] = (removed[key] ?? 0) + 1;
}

// Segment/chunk counts are bounded well above any real encoder output
// so a crafted file of minimal segments cannot grow the parts array
// without limit inside the 2 MB input cap.
const MAX_IMAGE_SEGMENTS = 50_000;

function cleanJpeg(bytes: Uint8Array): { bytes: Uint8Array; removed: Record<string, number> } {
  const removed: Record<string, number> = {};
  const parts: Uint8Array[] = [bytes.subarray(0, 2)]; // SOI
  let offset = 2;
  let segments = 0;
  while (offset < bytes.length) {
    if (++segments > MAX_IMAGE_SEGMENTS) {
      throw new OwnerzError("invalid_input", "malformed JPEG: too many segments");
    }
    if (bytes[offset] !== 0xff) {
      throw new OwnerzError("invalid_input", "malformed JPEG: expected a segment marker");
    }
    let marker = bytes[offset + 1];
    // Skip padding 0xFF bytes before the real marker.
    while (marker === 0xff && offset + 2 < bytes.length) {
      offset += 1;
      marker = bytes[offset + 1];
    }
    if (marker === undefined) throw new OwnerzError("invalid_input", "truncated JPEG");
    if (marker === 0xda) {
      // Start of scan: the rest is compressed data, copy verbatim.
      parts.push(bytes.subarray(offset));
      offset = bytes.length;
      break;
    }
    if (marker === 0xd9) {
      parts.push(bytes.subarray(offset, offset + 2));
      offset += 2;
      break;
    }
    if (marker >= 0xd0 && marker <= 0xd7) {
      parts.push(bytes.subarray(offset, offset + 2)); // standalone RSTn
      offset += 2;
      continue;
    }
    if (offset + 4 > bytes.length) throw new OwnerzError("invalid_input", "truncated JPEG segment");
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (length < 2 || offset + 2 + length > bytes.length) {
      throw new OwnerzError("invalid_input", "malformed JPEG segment length");
    }
    const segment = bytes.subarray(offset, offset + 2 + length);
    const isAppN = marker >= 0xe1 && marker <= 0xef; // APP1..APP15 (APP0 JFIF kept)
    if (isAppN || marker === 0xfe) {
      count(removed, marker === 0xfe ? "COM" : `APP${marker - 0xe0}`);
    } else {
      parts.push(segment);
    }
    offset += 2 + length;
  }
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of parts) {
    out.set(part, pos);
    pos += part.length;
  }
  return { bytes: out, removed };
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_METADATA_CHUNKS = new Set(["tEXt", "iTXt", "zTXt", "eXIf", "tIME"]);

function cleanPng(bytes: Uint8Array): { bytes: Uint8Array; removed: Record<string, number> } {
  const removed: Record<string, number> = {};
  const parts: Uint8Array[] = [bytes.subarray(0, 8)];
  let offset = 8;
  let sawIend = false;
  let chunks = 0;
  while (offset < bytes.length) {
    if (++chunks > MAX_IMAGE_SEGMENTS) {
      throw new OwnerzError("invalid_input", "malformed PNG: too many chunks");
    }
    if (offset + 12 > bytes.length) throw new OwnerzError("invalid_input", "truncated PNG chunk");
    const length =
      (bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (length < 0 || offset + 12 + length > bytes.length) {
      throw new OwnerzError("invalid_input", "malformed PNG chunk length");
    }
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    const chunk = bytes.subarray(offset, offset + 12 + length);
    if (PNG_METADATA_CHUNKS.has(type)) count(removed, type);
    else parts.push(chunk);
    offset += 12 + length;
    if (type === "IEND") {
      sawIend = true;
      break;
    }
  }
  if (!sawIend) throw new OwnerzError("invalid_input", "malformed PNG: missing IEND chunk");
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of parts) {
    out.set(part, pos);
    pos += part.length;
  }
  return { bytes: out, removed };
}

const METADATA_HEADER_KEYS =
  /^(author|creator|created|created_at|modified|modified_at|date|generator|software|source|owner|copyright|title|description|keywords|tags|version|revision|last_modified_by|company|location|gps)\s*:/i;

function cleanText(text: string): { text: string; removed: Record<string, number> } {
  const removed: Record<string, number> = {};
  let out = text.replace(/^\uFEFF/, "");

  // YAML (---) or TOML (+++) frontmatter at the very start.
  const frontmatter = out.match(/^(---|\+\+\+)[ \t]*\r?\n[\s\S]*?\r?\n\1[ \t]*\r?\n?/);
  if (frontmatter) {
    out = out.slice(frontmatter[0].length);
    count(removed, "frontmatter");
  }

  // Leading HTML comments (often generator/author notes). The loop is
  // capped: each pass copies the remaining text, so thousands of tiny
  // leading comments would otherwise make cleaning quadratic.
  let comment = out.match(/^\s*<!--[\s\S]*?-->[ \t]*\r?\n?/);
  for (let stripped = 0; comment && stripped < 100; stripped += 1) {
    out = out.slice(comment[0].length);
    count(removed, "html_comment");
    comment = out.match(/^\s*<!--[\s\S]*?-->[ \t]*\r?\n?/);
  }

  // A leading contiguous block of known metadata header lines.
  const lines = out.split("\n");
  let headerLines = 0;
  while (headerLines < lines.length && METADATA_HEADER_KEYS.test(lines[headerLines].trim())) {
    headerLines += 1;
  }
  // Only treat it as a header when real content follows; a document that is
  // only metadata lines is left alone rather than emptied.
  if (headerLines > 0 && lines.slice(headerLines).some((line) => line.trim())) {
    lines.splice(0, headerLines);
    removed.metadata_header_lines = headerLines;
    out = lines.join("\n").replace(/^\n+/, "");
  }

  return { text: out, removed };
}

// ---- Generic helpers -------------------------------------------------------

export const FREE_MAX_FILE_BYTES = 10_000_000;
const MAX_CONTAINER_ITEMS = 100_000;

function ascii(bytes: Uint8Array, start: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(start, start + length));
}
function startsWith(bytes: Uint8Array, prefix: string): boolean {
  return bytes.length >= prefix.length && ascii(bytes, 0, prefix.length) === prefix;
}
function concatParts(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let pos = 0;
  for (const part of parts) { out.set(part, pos); pos += part.length; }
  return out;
}
function u32be(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}
function u32le(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}

// ---- WebP / GIF ------------------------------------------------------------

function cleanWebp(bytes: Uint8Array): { bytes: Uint8Array; removed: Record<string, number> } {
  const removed: Record<string, number> = {};
  const parts: Uint8Array[] = [bytes.subarray(0, 12)];
  let offset = 12;
  let items = 0;
  while (offset + 8 <= bytes.length) {
    if (++items > MAX_CONTAINER_ITEMS) throw new OwnerzError("invalid_input", "malformed WebP: too many chunks");
    const type = ascii(bytes, offset, 4);
    const length = u32le(bytes, offset + 4);
    const total = 8 + length + (length % 2);
    if (offset + total > bytes.length) throw new OwnerzError("invalid_input", "truncated WebP chunk");
    if (type === "EXIF" || type === "XMP ") {
      count(removed, type.trim());
    } else {
      const chunk = new Uint8Array(bytes.subarray(offset, offset + total));
      if (type === "VP8X" && chunk.length >= 9) {
        // Clear the EXIF (0x08) and XMP (0x04) feature flags.
        chunk[8] &= ~0x0c;
      }
      parts.push(chunk);
    }
    offset += total;
  }
  if (offset !== bytes.length) throw new OwnerzError("invalid_input", "malformed WebP: trailing bytes");
  const out = concatParts(parts);
  const riffSize = out.length - 8;
  out[4] = riffSize & 0xff; out[5] = (riffSize >> 8) & 0xff;
  out[6] = (riffSize >> 16) & 0xff; out[7] = (riffSize >> 24) & 0xff;
  return { bytes: out, removed };
}

function cleanGif(bytes: Uint8Array): { bytes: Uint8Array; removed: Record<string, number> } {
  const removed: Record<string, number> = {};
  if (bytes.length < 13) throw new OwnerzError("invalid_input", "truncated GIF");
  let offset = 13;
  const packed = bytes[10];
  if (packed & 0x80) offset += 3 * (2 ** ((packed & 0x07) + 1));
  if (offset > bytes.length) throw new OwnerzError("invalid_input", "truncated GIF color table");
  const parts: Uint8Array[] = [bytes.subarray(0, offset)];
  const subBlocksEnd = (start: number): number => {
    let pos = start;
    for (;;) {
      if (pos >= bytes.length) throw new OwnerzError("invalid_input", "truncated GIF sub-blocks");
      const size = bytes[pos];
      pos += 1 + size;
      if (pos > bytes.length) throw new OwnerzError("invalid_input", "truncated GIF sub-blocks");
      if (size === 0) return pos;
    }
  };
  let items = 0;
  while (offset < bytes.length) {
    if (++items > MAX_CONTAINER_ITEMS) throw new OwnerzError("invalid_input", "malformed GIF: too many blocks");
    const marker = bytes[offset];
    if (marker === 0x3b) { parts.push(bytes.subarray(offset, offset + 1)); offset += 1; break; }
    if (marker === 0x21) {
      if (offset + 2 > bytes.length) throw new OwnerzError("invalid_input", "truncated GIF extension");
      const label = bytes[offset + 1];
      const end = subBlocksEnd(offset + 2);
      const appId = label === 0xff && end - offset >= 14 ? ascii(bytes, offset + 3, 11) : "";
      // Keep graphic control (0xF9, timing/transparency) and the NETSCAPE
      // looping extension; drop comments, plain text, XMP, other apps.
      if (label === 0xf9 || appId.startsWith("NETSCAPE")) parts.push(bytes.subarray(offset, end));
      else count(removed, label === 0xfe ? "comment" : label === 0x01 ? "plain_text" : "application");
      offset = end;
      continue;
    }
    if (marker === 0x2c) {
      if (offset + 10 > bytes.length) throw new OwnerzError("invalid_input", "truncated GIF image");
      let pos = offset + 10;
      const imagePacked = bytes[offset + 9];
      if (imagePacked & 0x80) pos += 3 * (2 ** ((imagePacked & 0x07) + 1));
      if (pos >= bytes.length) throw new OwnerzError("invalid_input", "truncated GIF image data");
      const end = subBlocksEnd(pos + 1); // +1: LZW minimum code size
      parts.push(bytes.subarray(offset, end));
      offset = end;
      continue;
    }
    throw new OwnerzError("invalid_input", "malformed GIF: unknown block");
  }
  return { bytes: concatParts(parts), removed };
}

// ---- ISO-BMFF (MP4 / MOV / M4A) ---------------------------------------------

const BMFF_METADATA_BOXES = new Set(["meta", "udta", "uuid"]);
const BMFF_CONTAINER_BOXES = new Set(["moov", "trak", "mdia", "minf", "stbl", "edts", "dinf"]);
const BMFF_TIME_BOXES = new Set(["mvhd", "tkhd", "mdhd"]);

function cleanBmff(bytes: Uint8Array): { bytes: Uint8Array; removed: Record<string, number> } {
  const removed: Record<string, number> = {};
  const out = new Uint8Array(bytes);
  let items = 0;
  const walk = (start: number, end: number, depth: number): void => {
    if (depth > 12) throw new OwnerzError("invalid_input", "malformed MP4: boxes nested too deep");
    let offset = start;
    while (offset < end) {
      if (++items > MAX_CONTAINER_ITEMS) throw new OwnerzError("invalid_input", "malformed MP4: too many boxes");
      if (offset + 8 > end) throw new OwnerzError("invalid_input", "truncated MP4 box header");
      let size = u32be(out, offset);
      const type = ascii(out, offset + 4, 4);
      let header = 8;
      if (size === 1) {
        if (offset + 16 > end) throw new OwnerzError("invalid_input", "truncated MP4 largesize box");
        const high = u32be(out, offset + 8);
        const low = u32be(out, offset + 12);
        if (high > 0) throw new OwnerzError("invalid_input", "MP4 box exceeds the 10 MB input cap");
        size = low;
        header = 16;
      } else if (size === 0) {
        size = end - offset; // box extends to the end of its parent
      }
      if (size < header || offset + size > end) {
        throw new OwnerzError("invalid_input", "malformed MP4 box size");
      }
      if (BMFF_METADATA_BOXES.has(type)) {
        // Overwrite in place as a free box of identical size: metadata is
        // gone and every chunk offset into mdat stays valid.
        out.set([0x66, 0x72, 0x65, 0x65], offset + 4); // "free"
        out.fill(0, offset + header, offset + size);
        count(removed, type);
      } else if (BMFF_TIME_BOXES.has(type)) {
        const version = out[offset + header];
        const timeBytes = version === 1 ? 16 : 8;
        const timeStart = offset + header + 4;
        if (timeStart + timeBytes <= offset + size) {
          if (out.subarray(timeStart, timeStart + timeBytes).some((b) => b !== 0)) {
            count(removed, `${type}_times`);
          }
          out.fill(0, timeStart, timeStart + timeBytes);
        }
      } else if (BMFF_CONTAINER_BOXES.has(type)) {
        walk(offset + header, offset + size, depth + 1);
      }
      offset += size;
    }
    if (offset !== end) throw new OwnerzError("invalid_input", "malformed MP4 box layout");
  };
  walk(0, out.length, 0);
  return { bytes: out, removed };
}

// ---- WebM (EBML) -------------------------------------------------------------

function ebmlIdLength(first: number): number {
  if (first & 0x80) return 1;
  if (first & 0x40) return 2;
  if (first & 0x20) return 3;
  if (first & 0x10) return 4;
  return 0;
}
function ebmlSizeLength(first: number): number {
  for (let i = 0; i < 8; i += 1) if (first & (0x80 >> i)) return i + 1;
  return 0;
}
interface EbmlElement { id: number; header: number; size: number; total: number; unknownSize: boolean }
function readEbml(bytes: Uint8Array, offset: number, end: number): EbmlElement {
  if (offset >= end) throw new OwnerzError("invalid_input", "truncated WebM element");
  const idLength = ebmlIdLength(bytes[offset]);
  if (!idLength || offset + idLength > end) throw new OwnerzError("invalid_input", "malformed WebM element id");
  let id = 0;
  for (let i = 0; i < idLength; i += 1) id = id * 256 + bytes[offset + i];
  const sizeOffset = offset + idLength;
  if (sizeOffset >= end) throw new OwnerzError("invalid_input", "truncated WebM element size");
  const sizeLength = ebmlSizeLength(bytes[sizeOffset]);
  if (!sizeLength || sizeOffset + sizeLength > end) {
    throw new OwnerzError("invalid_input", "malformed WebM element size");
  }
  let size = bytes[sizeOffset] & (0xff >> sizeLength);
  for (let i = 1; i < sizeLength; i += 1) size = size * 256 + bytes[sizeOffset + i];
  const unknownSize = size === 2 ** (7 * sizeLength) - 1;
  const header = idLength + sizeLength;
  const total = unknownSize ? end - offset : header + size;
  if (!unknownSize && offset + total > end) throw new OwnerzError("invalid_input", "truncated WebM element");
  return { id, header, size: unknownSize ? end - offset - header : size, total, unknownSize };
}
/** Overwrite an element with a Void element of exactly the same length. */
function voidEbml(out: Uint8Array, offset: number, total: number): void {
  if (total < 2) { out.fill(0, offset, offset + total); return; }
  // Void id is 0xEC (1 byte); pick a size-vint width that fills the rest.
  for (let width = 1; width <= 8; width += 1) {
    const payload = total - 1 - width;
    if (payload < 0) break;
    if (payload < 2 ** (7 * width) - 1) {
      out[offset] = 0xec;
      let value = payload | (0x80 >> (width - 1)) * 2 ** (8 * (width - 1));
      for (let i = width - 1; i >= 0; i -= 1) {
        out[offset + 1 + i] = value & 0xff;
        value = Math.floor(value / 256);
      }
      out.fill(0, offset + 1 + width, offset + total);
      return;
    }
  }
  out.fill(0, offset, offset + total);
}
const EBML_SEGMENT = 0x18538067;
const EBML_INFO = 0x1549a966;
const EBML_TAGS = 0x1254c367;
const EBML_CHAPTERS = 0x1043a770;
const EBML_INFO_METADATA = new Map<number, string>([
  [0x7ba9, "title"], [0x4461, "date_utc"], [0x4d80, "muxing_app"], [0x5741, "writing_app"],
]);

function cleanWebm(bytes: Uint8Array): { bytes: Uint8Array; removed: Record<string, number> } {
  const removed: Record<string, number> = {};
  const out = new Uint8Array(bytes);
  let items = 0;
  const walkInfo = (start: number, end: number): void => {
    let offset = start;
    while (offset < end) {
      if (++items > MAX_CONTAINER_ITEMS) throw new OwnerzError("invalid_input", "malformed WebM: too many elements");
      const element = readEbml(out, offset, end);
      const name = EBML_INFO_METADATA.get(element.id);
      if (name) {
        voidEbml(out, offset, element.total);
        count(removed, name);
      }
      offset += element.total;
    }
  };
  const walkSegment = (start: number, end: number): void => {
    let offset = start;
    while (offset < end) {
      if (++items > MAX_CONTAINER_ITEMS) throw new OwnerzError("invalid_input", "malformed WebM: too many elements");
      const element = readEbml(out, offset, end);
      if (element.id === EBML_TAGS || element.id === EBML_CHAPTERS) {
        voidEbml(out, offset, element.total);
        count(removed, element.id === EBML_TAGS ? "tags" : "chapters");
      } else if (element.id === EBML_INFO) {
        walkInfo(offset + element.header, offset + element.total);
      }
      offset += element.total;
    }
  };
  let offset = 0;
  let sawSegment = false;
  while (offset < out.length) {
    if (++items > MAX_CONTAINER_ITEMS) throw new OwnerzError("invalid_input", "malformed WebM: too many elements");
    const element = readEbml(out, offset, out.length);
    if (element.id === EBML_SEGMENT) {
      sawSegment = true;
      walkSegment(offset + element.header, offset + element.total);
    }
    offset += element.total;
  }
  if (!sawSegment) throw new OwnerzError("invalid_input", "malformed WebM: missing Segment");
  return { bytes: out, removed };
}

// ---- MP3 / WAV / FLAC / OGG --------------------------------------------------

function cleanMp3(bytes: Uint8Array): { bytes: Uint8Array; removed: Record<string, number> } {
  const removed: Record<string, number> = {};
  let start = 0;
  let end = bytes.length;
  if (startsWith(bytes, "ID3") && bytes.length >= 10) {
    const size = ((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14) |
      ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f);
    const footer = bytes[5] & 0x10 ? 10 : 0;
    if (10 + size + footer > bytes.length) throw new OwnerzError("invalid_input", "truncated ID3v2 tag");
    start = 10 + size + footer;
    count(removed, "id3v2");
  }
  // APEv2 footer (32 bytes, "APETAGEX") sits before an optional ID3v1 tag.
  const apeFooterAt = (pos: number): boolean => pos >= 32 && ascii(bytes, pos - 32, 8) === "APETAGEX";
  if (end - start >= 128 && ascii(bytes, end - 128, 3) === "TAG") {
    end -= 128;
    count(removed, "id3v1");
  }
  if (apeFooterAt(end)) {
    const tagSize = u32le(bytes, end - 32 + 12);
    const header = bytes[end - 32 + 23] & 0x80 ? 32 : 0;
    if (tagSize < 32 || end - tagSize - header < start) {
      throw new OwnerzError("invalid_input", "malformed APEv2 tag");
    }
    end -= tagSize + header;
    count(removed, "apev2");
  }
  if (end <= start) throw new OwnerzError("invalid_input", "MP3 contains no audio frames");
  return { bytes: bytes.subarray(start, end), removed };
}

const WAV_KEEP_CHUNKS = new Set(["fmt ", "data", "fact", "ds64"]);
function cleanWav(bytes: Uint8Array): { bytes: Uint8Array; removed: Record<string, number> } {
  const removed: Record<string, number> = {};
  const parts: Uint8Array[] = [bytes.subarray(0, 12)];
  let offset = 12;
  let sawData = false;
  let items = 0;
  while (offset + 8 <= bytes.length) {
    if (++items > MAX_CONTAINER_ITEMS) throw new OwnerzError("invalid_input", "malformed WAV: too many chunks");
    const type = ascii(bytes, offset, 4);
    const length = u32le(bytes, offset + 4);
    const total = 8 + length + (length % 2);
    if (offset + total > bytes.length) throw new OwnerzError("invalid_input", "truncated WAV chunk");
    if (WAV_KEEP_CHUNKS.has(type)) {
      if (type === "data") sawData = true;
      parts.push(bytes.subarray(offset, offset + total));
    } else {
      count(removed, type.trim() || "chunk");
    }
    offset += total;
  }
  if (!sawData) throw new OwnerzError("invalid_input", "malformed WAV: missing data chunk");
  const out = concatParts(parts);
  const riffSize = out.length - 8;
  out[4] = riffSize & 0xff; out[5] = (riffSize >> 8) & 0xff;
  out[6] = (riffSize >> 16) & 0xff; out[7] = (riffSize >> 24) & 0xff;
  return { bytes: out, removed };
}

const FLAC_DROP_BLOCKS = new Map<number, string>([
  [2, "application"], [4, "vorbis_comment"], [5, "cuesheet"], [6, "picture"],
]);
function cleanFlac(bytes: Uint8Array): { bytes: Uint8Array; removed: Record<string, number> } {
  const removed: Record<string, number> = {};
  let offset = 4;
  const kept: { type: number; block: Uint8Array }[] = [];
  let items = 0;
  for (;;) {
    if (++items > MAX_CONTAINER_ITEMS) throw new OwnerzError("invalid_input", "malformed FLAC: too many metadata blocks");
    if (offset + 4 > bytes.length) throw new OwnerzError("invalid_input", "truncated FLAC metadata block");
    const last = (bytes[offset] & 0x80) !== 0;
    const type = bytes[offset] & 0x7f;
    const length = (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (offset + 4 + length > bytes.length) throw new OwnerzError("invalid_input", "truncated FLAC metadata block");
    const dropName = FLAC_DROP_BLOCKS.get(type);
    if (dropName) count(removed, dropName);
    else kept.push({ type, block: new Uint8Array(bytes.subarray(offset, offset + 4 + length)) });
    offset += 4 + length;
    if (last) break;
  }
  if (!kept.length || kept[0].type !== 0) {
    throw new OwnerzError("invalid_input", "malformed FLAC: missing STREAMINFO");
  }
  kept.forEach((entry, index) => {
    entry.block[0] = (index === kept.length - 1 ? 0x80 : 0) | entry.type;
  });
  return {
    bytes: concatParts([bytes.subarray(0, 4), ...kept.map((entry) => entry.block), bytes.subarray(offset)]),
    removed,
  };
}

const OGG_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let crc = i << 24;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 0x80000000 ? (crc << 1) ^ 0x04c11db7 : crc << 1;
    table[i] = crc >>> 0;
  }
  return table;
})();
function oggCrc(bytes: Uint8Array, start: number, end: number): number {
  let crc = 0;
  for (let i = start; i < end; i += 1) {
    crc = ((crc << 8) ^ OGG_CRC_TABLE[((crc >>> 24) ^ bytes[i]) & 0xff]) >>> 0;
  }
  return crc;
}

function cleanOgg(bytes: Uint8Array): { bytes: Uint8Array; removed: Record<string, number> } {
  const removed: Record<string, number> = {};
  const out = new Uint8Array(bytes);
  let offset = 0;
  let pages = 0;
  while (offset < out.length) {
    if (++pages > MAX_CONTAINER_ITEMS) throw new OwnerzError("invalid_input", "malformed OGG: too many pages");
    if (offset + 27 > out.length || ascii(out, offset, 4) !== "OggS") {
      throw new OwnerzError("invalid_input", "malformed OGG page");
    }
    const segments = out[offset + 26];
    if (offset + 27 + segments > out.length) throw new OwnerzError("invalid_input", "truncated OGG page");
    let payload = 0;
    for (let i = 0; i < segments; i += 1) payload += out[offset + 27 + i];
    const pageEnd = offset + 27 + segments + payload;
    if (pageEnd > out.length) throw new OwnerzError("invalid_input", "truncated OGG page");
    const body = offset + 27 + segments;
    // Vorbis comment header: 0x03 "vorbis"; Opus tags: "OpusTags".
    const isVorbisComment = payload > 7 && out[body] === 0x03 && ascii(out, body + 1, 6) === "vorbis";
    const isOpusTags = payload > 8 && ascii(out, body, 8) === "OpusTags";
    if (isVorbisComment || isOpusTags) {
      let pos = body + (isVorbisComment ? 7 : 8);
      const readLength = (): number => {
        if (pos + 4 > pageEnd) throw new OwnerzError("invalid_input", "truncated OGG comment header");
        const value = u32le(out, pos);
        pos += 4;
        return value;
      };
      const zeroString = (): void => {
        const length = readLength();
        if (pos + length > pageEnd) throw new OwnerzError("invalid_input", "truncated OGG comment string");
        if (out.subarray(pos, pos + length).some((b) => b !== 0)) {
          count(removed, isVorbisComment ? "vorbis_comment" : "opus_tags");
        }
        out.fill(0, pos, pos + length);
        pos += length;
      };
      zeroString(); // vendor
      const comments = readLength();
      if (comments > 10_000) throw new OwnerzError("invalid_input", "malformed OGG comment count");
      for (let i = 0; i < comments; i += 1) zeroString();
      // Recompute the page CRC over the zeroed page (CRC field zeroed).
      out.fill(0, offset + 22, offset + 26);
      const crc = oggCrc(out, offset, pageEnd);
      out[offset + 22] = crc & 0xff; out[offset + 23] = (crc >> 8) & 0xff;
      out[offset + 24] = (crc >> 16) & 0xff; out[offset + 25] = (crc >> 24) & 0xff;
    }
    offset = pageEnd;
  }
  return { bytes: out, removed };
}

// ---- PDF ---------------------------------------------------------------------

async function cleanPdf(bytes: Uint8Array): Promise<{ bytes: Uint8Array; removed: Record<string, number> }> {
  const removed: Record<string, number> = {};
  let pdf: PDFDocument;
  try {
    pdf = await PDFDocument.load(bytes, { ignoreEncryption: false, updateMetadata: false });
  } catch {
    throw new OwnerzError("invalid_input", "PDF could not be parsed (encrypted or malformed PDFs are rejected)");
  }
  const epoch = new Date(0);
  const fields: [string, string | undefined, (value: string) => void][] = [
    ["title", pdf.getTitle(), (v) => pdf.setTitle(v)],
    ["author", pdf.getAuthor(), (v) => pdf.setAuthor(v)],
    ["subject", pdf.getSubject(), (v) => pdf.setSubject(v)],
    ["keywords", pdf.getKeywords(), (v) => pdf.setKeywords(v ? [v] : [])],
    ["producer", pdf.getProducer(), (v) => pdf.setProducer(v)],
    ["creator", pdf.getCreator(), (v) => pdf.setCreator(v)],
  ];
  for (const [name, value, set] of fields) {
    if (value) count(removed, name);
    set("");
  }
  if (pdf.getCreationDate()?.getTime()) count(removed, "creation_date");
  if (pdf.getModificationDate()?.getTime()) count(removed, "modification_date");
  pdf.setCreationDate(epoch);
  pdf.setModificationDate(epoch);
  const catalog = pdf.catalog;
  if (catalog.get(PDFName.of("Metadata"))) {
    catalog.delete(PDFName.of("Metadata"));
    count(removed, "xmp_metadata");
  }
  if (catalog.get(PDFName.of("PieceInfo"))) {
    catalog.delete(PDFName.of("PieceInfo"));
    count(removed, "piece_info");
  }
  return { bytes: await pdf.save({ useObjectStreams: false }), removed };
}

const FORMAT_INFO: Record<string, { mime: string; extension: string; image?: boolean }> = {
  mp4: { mime: "video/mp4", extension: "mp4" },
  mov: { mime: "video/quicktime", extension: "mov" },
  m4a: { mime: "audio/mp4", extension: "m4a" },
  webm: { mime: "video/webm", extension: "webm" },
  mp3: { mime: "audio/mpeg", extension: "mp3" },
  wav: { mime: "audio/wav", extension: "wav" },
  ogg: { mime: "audio/ogg", extension: "ogg" },
  flac: { mime: "audio/flac", extension: "flac" },
  pdf: { mime: "application/pdf", extension: "pdf" },
  jpeg: { mime: "image/jpeg", extension: "jpg", image: true },
  png: { mime: "image/png", extension: "png", image: true },
  webp: { mime: "image/webp", extension: "webp", image: true },
  gif: { mime: "image/gif", extension: "gif", image: true },
};

export async function executeCleanMetadata(input: Record<string, unknown>): Promise<unknown> {
  const fileValue = typeof input.file_base64 === "string" && input.file_base64.trim()
    ? input.file_base64
    : typeof input.image_base64 === "string" && input.image_base64.trim()
      ? input.image_base64
      : null;
  const hasText = typeof input.text === "string" && input.text.trim().length > 0;
  if (Boolean(fileValue) === hasText) {
    throw new OwnerzError("invalid_input", "provide exactly one of file_base64, image_base64, or text");
  }
  const filename = typeof input.filename === "string" ? input.filename : "";
  if (filename.length > 128) {
    throw new OwnerzError("invalid_input", "filename exceeds 128 characters");
  }

  if (hasText) {
    const text = requireFreeText(input);
    const cleaned = cleanText(text);
    return {
      format: "text",
      text: cleaned.text,
      removed: cleaned.removed,
      original_bytes: encoder.encode(text).length,
      cleaned_bytes: encoder.encode(cleaned.text).length,
    };
  }

  const base64 = String(fileValue).replace(/\s/g, "");
  // Reject oversized payloads before decoding: base64 expands ~4/3.
  if (base64.length > Math.ceil(FREE_MAX_FILE_BYTES / 3) * 4 + 4) {
    throw new OwnerzError("input_too_large", "file exceeds 10 MB", 413);
  }
  let bytes: Uint8Array;
  try {
    bytes = fromBase64(base64);
  } catch {
    throw new OwnerzError("invalid_input", "file_base64 is not valid base64");
  }
  if (bytes.length > FREE_MAX_FILE_BYTES) {
    throw new OwnerzError("input_too_large", "file exceeds 10 MB", 413);
  }
  if (!bytes.length) throw new OwnerzError("invalid_input", "file is empty");

  const extensionHint = filename.toLowerCase().match(/\.(mp4|mov|m4a)$/)?.[1];
  let format: string;
  let cleaned: { bytes: Uint8Array; removed: Record<string, number> };
  if (bytes.length > 2 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    format = "jpeg"; cleaned = cleanJpeg(bytes);
  } else if (bytes.length > 8 && PNG_SIGNATURE.every((byte, i) => bytes[i] === byte)) {
    format = "png"; cleaned = cleanPng(bytes);
  } else if (startsWith(bytes, "RIFF") && ascii(bytes, 8, 4) === "WEBP") {
    format = "webp"; cleaned = cleanWebp(bytes);
  } else if (startsWith(bytes, "GIF87a") || startsWith(bytes, "GIF89a")) {
    format = "gif"; cleaned = cleanGif(bytes);
  } else if (bytes.length > 12 && ascii(bytes, 4, 4) === "ftyp") {
    const brand = ascii(bytes, 8, 4);
    format = extensionHint ?? (brand.startsWith("qt") ? "mov" : brand.startsWith("M4A") ? "m4a" : "mp4");
    cleaned = cleanBmff(bytes);
  } else if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    format = "webm"; cleaned = cleanWebm(bytes);
  } else if (startsWith(bytes, "ID3") || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) {
    format = "mp3"; cleaned = cleanMp3(bytes);
  } else if (startsWith(bytes, "RIFF") && ascii(bytes, 8, 4) === "WAVE") {
    format = "wav"; cleaned = cleanWav(bytes);
  } else if (startsWith(bytes, "OggS")) {
    format = "ogg"; cleaned = cleanOgg(bytes);
  } else if (startsWith(bytes, "fLaC")) {
    format = "flac"; cleaned = cleanFlac(bytes);
  } else if (startsWith(bytes, "%PDF-")) {
    format = "pdf"; cleaned = await cleanPdf(bytes);
  } else {
    throw new OwnerzError(
      "invalid_input",
      "unsupported format: use MP4/MOV/M4A, WebM, MP3, WAV, OGG, FLAC, PDF, JPEG, PNG, WebP, GIF, or text",
    );
  }
  const info = FORMAT_INFO[format];
  const encoded = toBase64(cleaned.bytes);
  return {
    format,
    file_base64: encoded,
    ...(info.image ? { image_base64: encoded } : {}),
    mime_type: info.mime,
    extension: info.extension,
    removed: cleaned.removed,
    original_bytes: bytes.length,
    cleaned_bytes: cleaned.bytes.length,
  };
}

export const quoteCleanMetadata = freeQuote;
export const cleanMetadataTool = makeFreeTool(cleanMetadataManifest, executeCleanMetadata);
export { cleanMetadataManifest as manifest, executeCleanMetadata as execute, quoteCleanMetadata as quote };
