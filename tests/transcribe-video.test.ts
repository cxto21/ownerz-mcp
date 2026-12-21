import { describe, expect, it, vi } from "vitest";
import { findTool, quoteCredits, runDeterministicTool } from "../src/tools/registry";
import { dailyCapFor, validatedMedia } from "../src/tokenomics";
import { mediaDurationSeconds } from "../src/media-duration";
import { quote, runTool } from "../src/core";
import { toBase64 } from "../src/crypto";
import type { AuthContext, Env } from "../src/types";

// --- Real container fixtures: duration must be provable from structure. ---
// MPEG-1 Layer III, 128 kbps, 44.1 kHz: 417-byte frames, 1152 samples each.
function mp3Bytes(seconds: number): Uint8Array {
  const frames = Math.ceil(seconds / (1152 / 44100));
  const b = new Uint8Array(frames * 417);
  for (let i = 0; i < frames; i++) b.set([0xff, 0xfb, 0x90, 0x00], i * 417);
  return b;
}
// MPEG-2 Layer III, 8 kbps, 22.05 kHz: 26-byte frames, 576 samples each.
// Ten minutes compresses to ~600 KB: the undercharge case that must fail.
function mp3LowBitrateBytes(seconds: number): Uint8Array {
  const frames = Math.ceil(seconds / (576 / 22050));
  const b = new Uint8Array(frames * 26);
  for (let i = 0; i < frames; i++) b.set([0xff, 0xf3, 0x10, 0x00], i * 26);
  return b;
}
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const mp3 = (seconds = 30) => b64(mp3Bytes(seconds));

function wavBytes(seconds: number): Uint8Array {
  const rate = 8000, dataBytes = rate * 2 * seconds;
  const b = new Uint8Array(44 + dataBytes);
  const v = new DataView(b.buffer);
  const tag = (o: number, s: string) => { for (let i = 0; i < 4; i++) b[o + i] = s.charCodeAt(i); };
  tag(0, "RIFF"); v.setUint32(4, 36 + dataBytes, true); tag(8, "WAVE");
  tag(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
  v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  tag(36, "data"); v.setUint32(40, dataBytes, true);
  return b;
}
function flacBytes(seconds: number): Uint8Array {
  const rate = 44100, total = rate * seconds;
  const b = new Uint8Array(42 + 1024);
  b.set([0x66, 0x4c, 0x61, 0x43, 0x00, 0x00, 0x00, 34], 0); // fLaC + STREAMINFO
  const info = 8;
  b[info + 10] = rate >> 12; b[info + 11] = (rate >> 4) & 0xff; b[info + 12] = (rate & 0x0f) << 4;
  b[info + 13] = Math.floor(total / 2 ** 32) & 0x0f;
  new DataView(b.buffer).setUint32(info + 14, total >>> 0);
  return b;
}
function oggPage(granule: number, payload: Uint8Array): Uint8Array {
  const segments: number[] = [];
  let rest = payload.length;
  while (rest >= 255) { segments.push(255); rest -= 255; }
  segments.push(rest);
  const b = new Uint8Array(27 + segments.length + payload.length);
  b.set([0x4f, 0x67, 0x67, 0x53, 0, 0], 0); // OggS, version, flags
  new DataView(b.buffer).setBigUint64(6, BigInt(granule), true);
  b[26] = segments.length;
  b.set(segments, 27);
  b.set(payload, 27 + segments.length);
  return b;
}
function oggOpusBytes(seconds: number): Uint8Array {
  const head = new Uint8Array(19);
  head.set([... "OpusHead"].map((c) => c.charCodeAt(0)), 0);
  head[8] = 1; head[9] = 1; // version, channels
  new DataView(head.buffer).setUint16(10, 312, true); // preskip
  const first = oggPage(0, head);
  const last = oggPage(48000 * seconds + 312, new Uint8Array(100));
  const b = new Uint8Array(first.length + last.length);
  b.set(first, 0); b.set(last, first.length);
  return b;
}
function box(type: string, payload: Uint8Array): Uint8Array {
  const b = new Uint8Array(8 + payload.length);
  new DataView(b.buffer).setUint32(0, b.length);
  for (let i = 0; i < 4; i++) b[4 + i] = type.charCodeAt(i);
  b.set(payload, 8);
  return b;
}
const concat = (...parts: Uint8Array[]) => {
  const b = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0; for (const p of parts) { b.set(p, o); o += p.length; }
  return b;
};
function mp4Bytes(seconds: number, mvhdSeconds = seconds): Uint8Array {
  const header = (timescale: number, duration: number) => {
    const p = new Uint8Array(20);
    const v = new DataView(p.buffer);
    v.setUint32(12, timescale); v.setUint32(16, duration);
    return p;
  };
  const stts = new Uint8Array(16);
  const sv = new DataView(stts.buffer);
  sv.setUint32(4, 1); sv.setUint32(8, seconds * 100); sv.setUint32(12, 10); // samples*delta / 1000
  const moov = box("moov", concat(
    box("mvhd", header(1000, mvhdSeconds * 1000)),
    box("trak", box("mdia", concat(
      box("mdhd", header(1000, seconds * 1000)),
      box("minf", box("stbl", box("stts", stts))),
    ))),
  ));
  return concat(box("ftyp", new Uint8Array(16)), moov, box("mdat", new Uint8Array(2048)));
}
function ebml(id: number[], payload: Uint8Array): Uint8Array {
  // Size as 1-byte vint when it fits (<127), else 2-byte.
  const size = payload.length < 127
    ? new Uint8Array([0x80 | payload.length])
    : new Uint8Array([0x40 | (payload.length >> 8), payload.length & 0xff]);
  return concat(new Uint8Array(id), size, payload);
}
function webmBytes(seconds: number): Uint8Array {
  const duration = new Uint8Array(8);
  new DataView(duration.buffer).setFloat64(0, seconds * 1000); // ms at default scale
  const info = ebml([0x15, 0x49, 0xa9, 0x66], ebml([0x44, 0x89], duration));
  const segment = ebml([0x18, 0x53, 0x80, 0x67], info);
  return concat(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x84, 0x42, 0x86, 0x81, 0x01]), segment);
}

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
    expect(tool.description).toContain("auto-detected");
    expect(dailyCapFor(tool)).toEqual({ account: 10, global: 30 });
  });

  it("auto-detects duration from container structure for every format", () => {
    expect(mediaDurationSeconds(mp3Bytes(125), "mp3")).toBeCloseTo(125, 0);
    expect(mediaDurationSeconds(mp3LowBitrateBytes(540), "mp3")).toBeCloseTo(540, 0);
    expect(mediaDurationSeconds(wavBytes(95), "wav")).toBe(95);
    expect(mediaDurationSeconds(flacBytes(61), "flac")).toBe(61);
    expect(mediaDurationSeconds(oggOpusBytes(180), "ogg")).toBe(180);
    expect(mediaDurationSeconds(mp4Bytes(240), "mp4")).toBe(240);
    // A lying mvhd cannot shrink structural mdhd/stts signals.
    expect(mediaDurationSeconds(mp4Bytes(240, 5), "mp4")).toBe(240);
    expect(mediaDurationSeconds(webmBytes(75), "webm")).toBe(75);
  });

  it("prices per detected minute; declared duration only raises, never lowers", () => {
    const tool = findTool("transcribe_video")!;
    expect(quoteCredits(tool, { media_base64: mp3(30) })).toBe(5);
    expect(quoteCredits(tool, { media_base64: mp3(61) })).toBe(7);
    expect(quoteCredits(tool, { media_base64: mp3(600) })).toBe(23);
    // Compressed 9-minute audio (~540 KB) declared as 60s still bills 9.
    expect(quoteCredits(tool, { media_base64: b64(mp3LowBitrateBytes(535)), duration_seconds: 60 })).toBe(21);
    // Declared longer than detected raises the bill (cross-check).
    expect(quoteCredits(tool, { media_base64: mp3(30), duration_seconds: 180 })).toBe(9);
    // URL quote is the 10-minute maximum until pre-analysis at run time.
    expect(quoteCredits(tool, { url: "https://example.com/talk.mp4", duration_seconds: 180 })).toBe(23);
    const quoted = quote("transcribe_video", { url: "https://example.com/talk.mp4" });
    expect(quoted.credits).toBe(23);
    expect(quoted).toMatchObject({ credits_is_maximum: true });
  });

  it("rejects overlong media before charge or provider, however compressed", async () => {
    const tool = findTool("transcribe_video")!;
    const overlong = b64(mp3LowBitrateBytes(610)); // ~610 KB, 610 seconds
    expect(() => quoteCredits(tool, { media_base64: overlong })).toThrow(/limit is 600/);
    expect(() => quoteCredits(tool, { media_base64: b64(wavBytes(610)) })).toThrow(/limit is 600/);
    expect(() => quoteCredits(tool, { media_base64: b64(mp4Bytes(3600)) })).toThrow(/limit is 600/);
    const e = env({ text: "never" }) as { AI: { run: ReturnType<typeof vi.fn> } };
    await expect(runDeterministicTool("transcribe_video", { media_base64: overlong }, e as never))
      .rejects.toMatchObject({ code: "input_too_large" });
    expect(e.AI.run).not.toHaveBeenCalled();
  });

  it("fails closed when duration cannot be proven", async () => {
    const tool = findTool("transcribe_video")!;
    const fake = new Uint8Array(4096); fake.set([0x49, 0x44, 0x33]); // ID3 + zeros
    expect(() => quoteCredits(tool, { media_base64: b64(fake) })).toThrow(/Could not verify/);
    const e = env({ text: "never" }) as { AI: { run: ReturnType<typeof vi.fn> } };
    await expect(runDeterministicTool("transcribe_video", { media_base64: b64(fake) }, e as never))
      .rejects.toMatchObject({ code: "media_duration_unknown" });
    expect(e.AI.run).not.toHaveBeenCalled();
  });

  it("validates exactly one source, format, size, duration, language", () => {
    const tool = findTool("transcribe_video")!;
    expect(() => quoteCredits(tool, {})).toThrow(/exactly one/);
    expect(() => quoteCredits(tool, { media_base64: mp3(), url: "https://example.com/a.mp3" })).toThrow(/exactly one/);
    expect(() => quoteCredits(tool, { media_base64: toBase64(new Uint8Array([1, 2, 3, 4])) })).toThrow(/MP3/);
    expect(() => quoteCredits(tool, { media_base64: mp3(), duration_seconds: 601 })).toThrow(/duration_seconds/);
    expect(() => quoteCredits(tool, { media_base64: mp3(), duration_seconds: -5 })).toThrow(/duration_seconds/);
    expect(() => quoteCredits(tool, { media_base64: mp3(), language: "english!" })).toThrow(/language/);
    expect(validatedMedia({ url: "https://example.com/a.mp3" }).billedMinutes).toBe(10);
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
      { media_base64: mp3(42), language: "es" }, e) as Record<string, unknown>;
    expect(out.text).toBe("Hola mundo");
    expect(out.language).toBe("es");
    expect(out.billed_minutes).toBe(1);
    expect(out.detected_duration_seconds).toBeCloseTo(42, 0);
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

  it("fetches a direct media URL, pre-analyzes it, and bills detected minutes", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(Buffer.from(mp3Bytes(150)), {
      status: 200, headers: { "content-type": "audio/mpeg" },
    })));
    try {
      const out = await runDeterministicTool("transcribe_video",
        { url: "https://example.com/talk.mp3" }, env({ text: "hello" })) as Record<string, unknown>;
      expect(out.text).toBe("hello");
      expect(out.billed_minutes).toBe(3);
      await expect(runDeterministicTool("transcribe_video",
        { url: "https://127.0.0.1/talk.mp3" }, env({ text: "x" }))).rejects.toThrow();
    } finally { vi.unstubAllGlobals(); }
  });

  it("rejects an overlong URL before any provider call", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(Buffer.from(mp3LowBitrateBytes(7200)), {
      status: 200, headers: { "content-type": "audio/mpeg" },
    })));
    try {
      const e = env({ text: "never" }) as { AI: { run: ReturnType<typeof vi.fn> } };
      await expect(runDeterministicTool("transcribe_video",
        { url: "https://example.com/years.mp3" }, e as never))
        .rejects.toMatchObject({ code: "input_too_large" });
      expect(e.AI.run).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });
});

// Run-path integration: URL pre-analysis happens before reservation, so the
// exact detected minutes are charged and rejected media charges nothing.
describe("transcribe_video run path pre-analysis", () => {
  it("charges exact detected minutes for URL media and nothing when overlong", async () => {
    const { DatabaseSync } = await import("node:sqlite" as string) as never as {
      DatabaseSync: new (path: string) => {
        exec(sql: string): void;
        prepare(sql: string): {
          run(...p: unknown[]): { changes: number | bigint };
          get(...p: unknown[]): Record<string, unknown> | undefined;
          all(...p: unknown[]): Record<string, unknown>[];
        };
      };
    };
    const { readFileSync, readdirSync } = await import("node:fs" as string) as never as {
      readFileSync(path: string, encoding: string): string;
      readdirSync(path: string): string[];
    };
    const { join } = await import("node:path" as string) as never as { join(...p: string[]): string };
    const db = new DatabaseSync(":memory:");
    for (const file of readdirSync(join(process.cwd(), "migrations")).filter((f) => f.endsWith(".sql")).sort()) {
      db.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
    }
    const ts = Math.floor(Date.now() / 1000);
    db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, 125, 0, 0, ?)")
      .run("acct_tx", `0x${"c".repeat(64)}`, ts);
    db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at)
                VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`)
      .run("key_tx", "acct_tx", "hash", "ownerz_tx", JSON.stringify(["tools:run", "balance:read"]), 10000, ts + 86400, ts);
    class Stmt {
      private params: unknown[] = [];
      constructor(private sql: string) {}
      bind(...params: unknown[]) { this.params = params; return this; }
      async first() { return db.prepare(this.sql).get(...this.params) ?? null; }
      async all() { return { results: db.prepare(this.sql).all(...this.params) }; }
      async run() { return { meta: { changes: Number(db.prepare(this.sql).run(...this.params).changes) } }; }
    }
    const aiRun = vi.fn(async () => ({ text: "hello", transcription_info: { language: "en", duration: 150 } }));
    const runEnv = {
      DB: {
        prepare: (sql: string) => new Stmt(sql),
        batch: async (stmts: Stmt[]) => Promise.all(stmts.map((s) => s.run())),
      },
      KV: { get: async () => null, put: async () => undefined },
      AI: { run: aiRun },
      TRANSCRIBE_ENABLED: "true",
      STARKNET_CHAIN_ID: "SN_SEPOLIA",
      RESULT_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    } as unknown as Env;
    const auth = {
      accountId: "acct_tx", apiKeyId: "key_tx", walletAddress: `0x${"c".repeat(64)}`,
      scopes: ["tools:run", "balance:read"], spendingCapCredits: 10000,
    } as AuthContext;
    const balance = () => Number((db.prepare("SELECT balance_credits FROM accounts WHERE id = 'acct_tx'").get() as Record<string, unknown>).balance_credits);

    vi.stubGlobal("fetch", vi.fn(async () => new Response(Buffer.from(mp3Bytes(150)), {
      status: 200, headers: { "content-type": "audio/mpeg" },
    })));
    try {
      const job = await runTool(runEnv, auth, "transcribe_video", { url: "https://example.com/talk.mp3" }, "tx-url-1");
      expect(job.status).toBe("delivered");
      expect(job.credits).toBe(9); // 3 detected minutes, not the 23 maximum
      expect(balance()).toBe(116);
      expect(aiRun).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }

    vi.stubGlobal("fetch", vi.fn(async () => new Response(Buffer.from(mp3LowBitrateBytes(7200)), {
      status: 200, headers: { "content-type": "audio/mpeg" },
    })));
    try {
      await expect(runTool(runEnv, auth, "transcribe_video", { url: "https://example.com/years.mp3" }, "tx-url-2"))
        .rejects.toMatchObject({ code: "input_too_large" });
      expect(balance()).toBe(116); // nothing reserved or charged
      expect(aiRun).toHaveBeenCalledTimes(1); // no provider spend on rejection
      const jobs = db.prepare("SELECT COUNT(*) AS n FROM jobs").get() as Record<string, unknown>;
      expect(Number(jobs.n)).toBe(1); // rejection happens before job creation
    } finally { vi.unstubAllGlobals(); }
  });
});
