import { describe, expect, it } from "vitest";
import { checkMedia, detectMedia, mediaStorageQuote, sanitizeMediaFilename } from "../src/media-inspect";
import { inspectMediaHeader } from "../src/tools/media-inspect";
import { mediaStudioPage } from "../src/media-studio-page";
import { webCatalog } from "../src/app-catalog";
import { TOOLS } from "../src/tools/registry";
const { readFileSync } = (await import("node:fs" as any)) as any;
const { join } = (await import("node:path" as any)) as any;
declare const process: { cwd(): string };
const mediaClientJs = () => readFileSync(join(process.cwd(), "src", "media-studio-client.js"), "utf8");

const bytes = (...parts: (number[] | string)[]) => {
  const out: number[] = [];
  for (const p of parts) {
    if (typeof p === "string") for (const c of p) out.push(c.charCodeAt(0));
    else out.push(...p);
  }
  return new Uint8Array(out);
};
const pad = (b: Uint8Array, n = 256) => { const o = new Uint8Array(Math.max(n, b.length)); o.set(b); return o; };

const pdf = pad(bytes("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n"));
const mp3Frame = [0xff, 0xfb, 0x90, 0x00]; // MPEG1 Layer III 128kbps 44.1kHz
const mp3 = pad(bytes("ID3", [3, 0, 0, 0, 0, 0, 0], mp3Frame));
const png = pad(bytes([0x89], "PNG\r\n\x1a\n", [0, 0, 0, 13], "IHDR", [0, 0, 7, 0x80, 0, 0, 4, 0x38, 8, 2, 0, 0, 0]));
const jpeg = pad(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 16], "JFIF\0", [1, 1, 0, 0, 1, 0, 1, 0, 0],
  [0xff, 0xc0, 0, 17, 8, 4, 0x38, 7, 0x80, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]));
const gif = pad(bytes("GIF89a", [0x40, 1, 0xf0, 0]));
const webp = pad(bytes("RIFF", [100, 0, 0, 0], "WEBPVP8X", [10, 0, 0, 0, 0, 0, 0, 0,
  0x7f, 7, 0, 0x37, 4, 0])); // 1920x1080 canvas
const wav = pad(bytes("RIFF", [100, 0, 0, 0], "WAVEfmt ", [16, 0, 0, 0, 1, 0, 2, 0,
  0x44, 0xac, 0, 0, 0x10, 0xb1, 2, 0, 4, 0, 16, 0], "data", [0, 0, 10, 0]));
const flac = pad(bytes("fLaC", [0, 0, 0, 34], new Array(10).fill(0),
  [0x0a, 0xc4, 0x42, 0xf0, 0, 0x07, 0x38, 0x00])); // 44100 Hz
const ogg = pad(bytes("OggS", [0, 2], new Array(21).fill(0), "\x01vorbis", [0, 0, 0, 0, 2, 0x44, 0xac, 0, 0]));
const mp4 = pad(bytes([0, 0, 0, 24], "ftypisom", [0, 0, 2, 0], "isomiso2"));
const mov = pad(bytes([0, 0, 0, 20], "ftypqt  ", [0, 0, 2, 0], "qt  "));
const webm = pad(bytes([0x1a, 0x45, 0xdf, 0xa3], new Array(20).fill(0), "webm"));

describe("media type identification from real bytes", () => {
  it.each([
    ["jpeg", jpeg], ["png", png], ["webp", webp], ["gif", gif],
    ["mp4", mp4], ["mov", mov], ["webm", webm],
    ["mp3", mp3], ["wav", wav], ["ogg", ogg], ["flac", flac], ["pdf", pdf],
  ])("detects %s", (format, data) => {
    expect(detectMedia(data).format).toBe(format);
  });

  it("parses dimensions and audio metadata", () => {
    expect(detectMedia(png)).toMatchObject({ width: 1920, height: 1080 });
    expect(detectMedia(jpeg)).toMatchObject({ width: 1920, height: 1080 });
    expect(detectMedia(wav)).toMatchObject({ sample_rate: 44100, channels: 2 });
    expect(detectMedia(mp3)).toMatchObject({ sample_rate: 44100, bitrate_kbps: 128 });
  });

  it("rejects a PDF renamed .mp3", () => {
    expect(() => checkMedia(pdf, { filename: "song.mp3", declaredMime: "audio/mpeg", sizeBytes: 1000 }))
      .toThrow(/really a PDF document, not media/);
  });

  it("rejects an MP3 renamed .pdf", () => {
    expect(() => checkMedia(mp3, { filename: "doc.pdf", declaredMime: "application/pdf", sizeBytes: 1000 }))
      .toThrow(/really MP3 but is named ".pdf"/);
  });

  it("rejects a PDF hiding behind an ID3 tag", () => {
    const disguised = pad(bytes("ID3", [3, 0, 0, 0, 0, 0, 0], "%PDF-1.7"));
    expect(() => detectMedia(disguised)).toThrow(/PDF with an ID3 tag/);
  });

  it("rejects extension and MIME mismatches", () => {
    expect(() => checkMedia(png, { filename: "photo.jpg", sizeBytes: 1000 })).toThrow(/really PNG/);
    expect(() => checkMedia(png, { filename: "photo.png", declaredMime: "image/jpeg", sizeBytes: 1000 }))
      .toThrow(/does not match the real PNG/);
  });

  it("rejects truncated and unknown files", () => {
    expect(() => detectMedia(new Uint8Array([0xff, 0xd8]))).toThrow(/too small or truncated/);
    expect(() => detectMedia(pad(bytes("hello world, plain text here")))).toThrow(/unrecognized/);
    expect(() => detectMedia(pad(bytes([0xff, 0xd8, 0xff, 0xd9])))).toThrow(/no readable frame/);
  });

  it("rejects polyglot signatures", () => {
    const poly = pad(bytes([0x89], "PNG\r\n\x1a\n", [0, 0, 0, 13], "IHDR",
      [0, 0, 0, 16, 0, 0, 0, 16, 8, 2, 0, 0, 0], "%PDF-1.7"));
    expect(() => detectMedia(poly)).toThrow(/polyglot/);
  });

  it("enforces size, pixel, and duration caps", () => {
    expect(() => checkMedia(png, { filename: "a.png", sizeBytes: 11 * 1024 * 1024 })).toThrow(/10 MiB/);
    expect(() => checkMedia(png, { filename: "a.png", sizeBytes: 1000, width: 9000, height: 9000 }))
      .toThrow(/40 MP/);
    expect(() => checkMedia(mp4, { filename: "a.mp4", sizeBytes: 1000, durationSeconds: 301 }))
      .toThrow(/5 minute/);
    expect(() => checkMedia(mp3, { filename: "a.mp3", sizeBytes: 26 * 1024 * 1024 })).toThrow(/25 MiB/);
  });

  it("sanitizes filenames to the real extension", () => {
    expect(sanitizeMediaFilename("../../evil song.mp3", "wav")).toBe("evil-song.wav");
    expect(sanitizeMediaFilename("", "jpeg")).toBe("ownerz-media.jpg");
  });
});

describe("media storage pricing", () => {
  it("matches Paid File Unlock size x retention economics", () => {
    expect(mediaStorageQuote(1024, 7).storage_credits).toBe(2 + 7);
    expect(mediaStorageQuote(3 * 1024 * 1024, 30, "listed").storage_credits).toBe(2 + 90 + 60);
    expect(mediaStorageQuote(6 * 1024 * 1024, 7)).toMatchObject({ saveable: false, storage_credits: null });
    expect(() => mediaStorageQuote(1024, 14)).toThrow(/1, 7, or 30/);
  });

  it("hosted media_inspect verifies header and quotes", () => {
    const header = Buffer.from(mp3).toString("base64");
    const out = inspectMediaHeader({ header_base64: header, filename: "song.mp3",
      declared_mime: "audio/mpeg", size_bytes: 2 * 1024 * 1024, retention_days: 7 });
    expect(out.verdict).toBe("accepted");
    expect(out.detected.format).toBe("mp3");
    expect(out.storage_quote.storage_credits).toBe(2 + 14);
    expect(out.note).toMatch(/agents have no camera/);
    expect(() => inspectMediaHeader({ header_base64: Buffer.from(pdf).toString("base64"),
      filename: "song.mp3", size_bytes: 1000 })).toThrow(/PDF/);
  });
});

describe("Media Studio surface", () => {
  it("catalog has local Media Studio and hosted media_inspect", () => {
    const catalog = webCatalog();
    const studio = catalog.find((t: any) => t.id === "media_studio") as any;
    expect(studio).toMatchObject({ execution: "local", privacyLevel: "local", baseCredits: 0 });
    expect(studio.description).toMatch(/PDF renamed \.mp3 is rejected/);
    const inspect = TOOLS.find((t) => t.id === "media_inspect");
    expect(inspect).toMatchObject({ execution: "hosted", baseCredits: 0 });
    expect(inspect!.description).toMatch(/agents cannot access cameras/);
  });

  it("page is local-first, permission-gated, and honest about codecs", () => {
    const html = mediaStudioPage() + mediaClientJs();
    expect(html).toContain("Media Studio");
    expect(html).toContain("getUserMedia");
    expect(html).toContain("Camera and microphone start only when you tap");
    expect(html).toContain("no fake MP4");
    expect(html).toContain("no fake MP3");
    expect(html).toContain("size x retention");
    // Network names come only from the shared navbar selector; the
    // network-view purity suite guards visibility per selected network.
  });

  it("individual media tools are local catalog cards on the shared engine", () => {
    const catalog = webCatalog();
    const ids = ["image_filter", "image_crop", "image_resize_compress",
      "image_convert", "image_watermark", "image_blur_region",
      "audio_effects", "audio_trim", "audio_normalize", "audio_convert_wav",
      "video_trim", "video_mute", "video_speed", "video_poster",
      "video_extract_audio", "video_resize_compress"];
    for (const id of ids) {
      const tool = catalog.find((t: any) => t.id === id) as any;
      expect(tool, id).toMatchObject({
        execution: "local", privacyLevel: "local", baseCredits: 0, family: "media",
      });
    }
    // Metadata cleaning already exists as clean_metadata; no duplicate card.
    expect(catalog.find((t: any) => t.id === "image_metadata_strip")).toBeUndefined();
    expect(catalog.find((t: any) => t.id === "clean_metadata")).toBeTruthy();
    const html = mediaStudioPage() + mediaClientJs();
    expect(html).toContain("toolFocus");
    expect(html).toContain("image_filter");
    expect(html).toContain("audio_effects");
    expect(html).toContain("video_resize_compress");
    expect(html).toContain("Watermark text");
    expect(html).toContain("Blur region X %");
    expect(html).toContain("no face detection");
    expect(html).toContain("/?tool=clean_metadata#catalog");
  });
});
