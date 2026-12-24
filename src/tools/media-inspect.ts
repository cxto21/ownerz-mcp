import { OwnerzError } from "../types";
import { checkMedia, mediaStorageQuote, sanitizeMediaFilename, MEDIA_CAPS } from "../media-inspect";
import type { ToolModule } from "./types";

// Hosted parity for Media Studio: agents cannot access a camera, so the
// hosted tool only inspects a bounded header (magic bytes/container) and
// quotes encrypted storage. Capture/editing is local in /media-studio.
export function inspectMediaHeader(input: Record<string, unknown>) {
  const raw = String(input.header_base64 ?? "");
  if (!raw || raw.length > Math.ceil(MEDIA_CAPS.headerBytes * 4 / 3) + 8) {
    throw new OwnerzError("invalid_input", `header_base64 must be the first up to ${MEDIA_CAPS.headerBytes} bytes of the file, base64`);
  }
  let bytes: Uint8Array;
  try {
    const bin = atob(raw.replace(/-/g, "+").replace(/_/g, "/"));
    bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch { throw new OwnerzError("invalid_input", "header_base64 is not valid base64"); }
  const size = Number(input.size_bytes);
  const days = Number(input.retention_days ?? 7);
  const detected = checkMedia(bytes, {
    filename: typeof input.filename === "string" ? input.filename.slice(0, 255) : undefined,
    declaredMime: typeof input.declared_mime === "string" ? input.declared_mime.slice(0, 128) : undefined,
    sizeBytes: size,
    durationSeconds: input.duration_seconds === undefined ? undefined : Number(input.duration_seconds),
    width: input.width === undefined ? undefined : Number(input.width),
    height: input.height === undefined ? undefined : Number(input.height),
  });
  return {
    verdict: "accepted", detected,
    safe_filename: sanitizeMediaFilename(String(input.filename ?? "ownerz-media"), detected.format),
    storage_quote: mediaStorageQuote(size, days, String(input.visibility ?? "unlisted")),
    note: "Header/container inspection only; the full file was not uploaded or decoded here. Capture and editing run locally in Media Studio (/media-studio); agents have no camera or microphone access. Saving uses encrypted storage priced by size x retention, quoted before any charge.",
  };
}

export const mediaInspectTool: ToolModule = {
  manifest: { id: "media_inspect", family: "media", title: "Media inspect",
    description: "Verify a media file's real type from its header bytes (a PDF renamed .mp3 is rejected), check size/duration/resolution caps, and quote encrypted storage by size x retention. Header only, free. Capture/editing is local in Media Studio; agents cannot access cameras; use create_media_edit_link to prepare a unique Media Studio link for a human instead.",
    taskKeywords: ["media", "inspect", "file type", "magic bytes", "mp3", "mp4", "photo", "video", "audio", "storage quote"],
    baseCredits: 0, variableUnit: "call", variableCredits: 0, execution: "hosted", availability: "live",
    privacyLevel: "processor", contentAccess: "ephemeral_plaintext", retention: "none", transport: "hybrid_tls_where_negotiated", provider: "ownerz",
    input: { header_base64: "First up to 256 KiB of the file, base64", filename: "Declared filename (checked against real type)", declared_mime: "Declared MIME (checked against real type)", size_bytes: "Full file size in bytes", duration_seconds: "Optional decoded duration", width: "Optional decoded width", height: "Optional decoded height", retention_days: "1, 7, or 30 (default 7)", visibility: "listed | unlisted" },
    output: { verdict: "accepted (rejections are errors with a human reason)", detected: "Real format/kind/dimensions/duration", safe_filename: "Sanitized name with the real extension", storage_quote: "Size x retention credits, quoted before charge" } },
  run: async (input) => inspectMediaHeader(input),
};
