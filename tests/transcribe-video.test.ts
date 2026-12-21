import { describe, expect, it, vi } from "vitest";
import { findTool, quoteCredits, runDeterministicTool } from "../src/tools/registry";
import { dailyCapFor, validatedMedia } from "../src/tokenomics";
import { toBase64 } from "../src/crypto";

const mp3 = (bytes = 1024) => {
  const b = new Uint8Array(bytes);
  b.set([0x49, 0x44, 0x33]); // ID3
  return Buffer.from(b).toString("base64");
};
const env = (result: unknown) => ({
  AI: { run: vi.fn(async () => result) },
  TRANSCRIBE_ENABLED: "true",
}) as never;

describe("transcribe_video", () => {
  it("is a live processor catalog tool with declared Whisper provider", () => {
    const tool = findTool("transcribe_video")!;
    expect(tool.availability).toBe("live");
    expect(tool.provider).toBe("cloudflare-workers-ai");
    expect(tool.privacyLevel).toBe("processor");
    expect(tool.description).toContain("not end-to-end encrypted");
    expect(dailyCapFor(tool)).toEqual({ account: 10, global: 30 });
  });

  it("prices per billed minute: base first minute, size floor, duration", () => {
    const tool = findTool("transcribe_video")!;
    expect(quoteCredits(tool, { media_base64: mp3() })).toBe(5);
    expect(quoteCredits(tool, { media_base64: mp3(), duration_seconds: 61 })).toBe(7);
    expect(quoteCredits(tool, { media_base64: mp3(), duration_seconds: 600 })).toBe(23);
    // 4.5 MB floors to 3 billed minutes even with no declared duration.
    expect(quoteCredits(tool, { media_base64: mp3(4_500_000) })).toBe(9);
    expect(quoteCredits(tool, { url: "https://example.com/talk.mp4", duration_seconds: 180 })).toBe(9);
  });

  it("validates exactly one source, format, size, duration, language", () => {
    const tool = findTool("transcribe_video")!;
    expect(() => quoteCredits(tool, {})).toThrow(/exactly one/);
    expect(() => quoteCredits(tool, { media_base64: mp3(), url: "https://example.com/a.mp3" })).toThrow(/exactly one/);
    expect(() => quoteCredits(tool, { media_base64: toBase64(new Uint8Array([1, 2, 3, 4])) })).toThrow(/MP3/);
    expect(() => quoteCredits(tool, { media_base64: mp3(), duration_seconds: 601 })).toThrow(/duration_seconds/);
    expect(() => quoteCredits(tool, { media_base64: mp3(), duration_seconds: -5 })).toThrow(/duration_seconds/);
    expect(() => quoteCredits(tool, { media_base64: mp3(), language: "english!" })).toThrow(/language/);
    expect(validatedMedia({ url: "https://example.com/a.mp3" }).billedMinutes).toBe(1);
  });

  it("refuses without the provider flag, charging nothing", async () => {
    await expect(runDeterministicTool("transcribe_video", { media_base64: mp3() }))
      .rejects.toMatchObject({ code: "provider_not_enabled" });
  });

  it("transcribes an upload via Whisper and caps segments", async () => {
    const e = env({
      text: "Hola mundo",
      vtt: "WEBVTT\n\n00:00.000 --> 00:01.000\nHola mundo",
      segments: [{ start: 0, end: 1, text: "Hola mundo" }, { start: 1, end: 2, text: "" }],
      transcription_info: { language: "es", duration: 42 },
    });
    const out = await runDeterministicTool("transcribe_video",
      { media_base64: mp3(), duration_seconds: 42, language: "es" }, e) as Record<string, unknown>;
    expect(out.text).toBe("Hola mundo");
    expect(out.language).toBe("es");
    expect(out.billed_minutes).toBe(1);
    expect(out.segments).toHaveLength(1);
    expect(out.model).toBe("@cf/openai/whisper-large-v3-turbo");
  });

  it("rejects page URLs that are not direct media", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html></html>", {
      status: 200, headers: { "content-type": "text/html" },
    })));
    try {
      await expect(runDeterministicTool("transcribe_video",
        { url: "https://www.youtube.com/watch?v=abc" }, env({ text: "x" })))
        .rejects.toThrow(/direct audio\/video file/);
    } finally { vi.unstubAllGlobals(); }
  });

  it("fetches a direct media URL with the SSRF guard", async () => {
    const bytes = new Uint8Array(2048); bytes.set([0x49, 0x44, 0x33]);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(bytes, {
      status: 200, headers: { "content-type": "audio/mpeg" },
    })));
    try {
      const out = await runDeterministicTool("transcribe_video",
        { url: "https://example.com/talk.mp3" }, env({ text: "hello" })) as Record<string, unknown>;
      expect(out.text).toBe("hello");
      await expect(runDeterministicTool("transcribe_video",
        { url: "https://127.0.0.1/talk.mp3" }, env({ text: "x" }))).rejects.toThrow();
    } finally { vi.unstubAllGlobals(); }
  });
});
