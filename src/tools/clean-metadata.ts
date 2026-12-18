import { fromBase64, toBase64 } from "../crypto";
import { OwnerzError } from "../types";
import {
  FREE_MAX_IMAGE_BYTES,
  freeManifest,
  freeQuote,
  makeFreeTool,
  requireFreeText,
} from "./free-shared";
import type { ToolManifest } from "./types";

// Deterministic metadata stripping, no re-encoding:
// - JPEG: drops APP1-APP15 segments (EXIF, XMP, IPTC, ICC, ...) and COM
//   comments, keeps the JFIF APP0 header and the compressed scan untouched.
// - PNG: drops tEXt/iTXt/zTXt (text), eXIf, and tIME chunks, keeps image
//   data and color chunks untouched.
// - Text: drops YAML/TOML frontmatter, leading HTML comments, and a leading
//   block of known metadata header lines (Author:, Created:, ...).
// It does not strip metadata from other formats (WebP, HEIC, PDF, ...).

export const cleanMetadataManifest: ToolManifest = freeManifest({
  id: "clean_metadata",
  family: "documents",
  title: "Clean metadata",
  description:
    "Free metadata stripping without re-encoding: removes EXIF/XMP/IPTC segments from a JPEG, text/EXIF/time chunks from a PNG, or frontmatter and metadata header lines from text. Other formats are rejected, not silently passed through.",
  taskKeywords: ["metadata", "exif", "strip", "clean", "jpeg", "png", "frontmatter", "privacy"],
  input: {
    image_base64: "Base64 JPEG or PNG, maximum 2 MB decoded (either this or text)",
    text: "Plain text, maximum 50,000 characters (either this or image_base64)",
  },
  output: {
    format: "jpeg, png, or text",
    image_base64: "Cleaned image (image input only)",
    text: "Cleaned text (text input only)",
    removed: "Counts of removed segments, chunks, or blocks by type",
    original_bytes: "Input size in bytes",
    cleaned_bytes: "Output size in bytes",
  },
});

const encoder = new TextEncoder();

function count(removed: Record<string, number>, key: string): void {
  removed[key] = (removed[key] ?? 0) + 1;
}

function cleanJpeg(bytes: Uint8Array): { bytes: Uint8Array; removed: Record<string, number> } {
  const removed: Record<string, number> = {};
  const parts: Uint8Array[] = [bytes.subarray(0, 2)]; // SOI
  let offset = 2;
  while (offset < bytes.length) {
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
  while (offset < bytes.length) {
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

  // Leading HTML comments (often generator/author notes).
  let comment = out.match(/^\s*<!--[\s\S]*?-->[ \t]*\r?\n?/);
  while (comment) {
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

export async function executeCleanMetadata(input: Record<string, unknown>): Promise<unknown> {
  const hasImage = typeof input.image_base64 === "string" && input.image_base64.trim().length > 0;
  const hasText = typeof input.text === "string" && input.text.trim().length > 0;
  if (hasImage === hasText) {
    throw new OwnerzError("invalid_input", "provide exactly one of image_base64 or text");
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

  const base64 = String(input.image_base64).replace(/\s/g, "");
  // Reject oversized payloads before decoding: base64 expands ~4/3.
  if (base64.length > Math.ceil(FREE_MAX_IMAGE_BYTES / 3) * 4 + 4) {
    throw new OwnerzError("input_too_large", "image exceeds 2 MB", 413);
  }
  let bytes: Uint8Array;
  try {
    bytes = fromBase64(base64);
  } catch {
    throw new OwnerzError("invalid_input", "image_base64 is not valid base64");
  }
  if (bytes.length > FREE_MAX_IMAGE_BYTES) {
    throw new OwnerzError("input_too_large", "image exceeds 2 MB", 413);
  }

  const isJpeg = bytes.length > 2 && bytes[0] === 0xff && bytes[1] === 0xd8;
  const isPng = bytes.length > 8 && PNG_SIGNATURE.every((byte, i) => bytes[i] === byte);
  if (!isJpeg && !isPng) {
    throw new OwnerzError("invalid_input", "only JPEG and PNG images are supported");
  }
  const cleaned = isJpeg ? cleanJpeg(bytes) : cleanPng(bytes);
  return {
    format: isJpeg ? "jpeg" : "png",
    image_base64: toBase64(cleaned.bytes),
    removed: cleaned.removed,
    original_bytes: bytes.length,
    cleaned_bytes: cleaned.bytes.length,
  };
}

export const quoteCleanMetadata = freeQuote;
export const cleanMetadataTool = makeFreeTool(cleanMetadataManifest, executeCleanMetadata);
export { cleanMetadataManifest as manifest, executeCleanMetadata as execute, quoteCleanMetadata as quote };
