import { describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import {
  BODY_CAP_LARGE_BYTES,
  BODY_CAP_SMALL_BYTES,
  BODY_CAP_TEXT_BYTES,
  logStructuredError,
  readBoundedBody,
  readBoundedJson,
  readBoundedJsonOrEmpty,
  readBoundedText,
} from "../src/http-helpers";
import { OwnerzError } from "../src/types";

// Bounded request bodies: every route reads through readBoundedBody with
// a tier sized to its largest legitimate payload. Oversize bodies must
// fail closed with input_too_large/413 (never charged), whether the size
// is declared up front or only discovered while streaming.

const post = (body: BodyInit, headers: Record<string, string> = {}) =>
  new Request("https://ownerz.example.com/api/quote", {
    method: "POST",
    body,
    headers,
    // Node's fetch requires duplex for stream bodies.
    ...(body instanceof ReadableStream ? { duplex: "half" } : {}),
  } as RequestInit);

const streamOf = (chunks: Uint8Array[], onCancel?: () => void) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
    cancel() { onCancel?.(); },
  });

async function expectTooLarge(promise: Promise<unknown>) {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(OwnerzError);
  expect((error as OwnerzError).code).toBe("input_too_large");
  expect((error as OwnerzError).status).toBe(413);
}

describe("body cap tiers", () => {
  it("sizes tiers to the largest legitimate downstream payloads", () => {
    expect(BODY_CAP_SMALL_BYTES).toBe(256 * 1024);
    expect(BODY_CAP_TEXT_BYTES).toBe(1024 * 1024);
    expect(BODY_CAP_LARGE_BYTES).toBe(16 * 1024 * 1024);
    // 10 MB transcribe input as base64 and 20 x 360k ciphertext chunks
    // must fit the large tier; a 5 MB file as base64 must too.
    expect(Math.ceil(10_000_000 / 3) * 4).toBeLessThan(BODY_CAP_LARGE_BYTES);
    expect(20 * 360_000).toBeLessThan(BODY_CAP_LARGE_BYTES);
    expect(Math.ceil(5 * 1024 * 1024 / 3) * 4).toBeLessThan(BODY_CAP_LARGE_BYTES);
    // 100,000 chars of text, worst-case JSON-escaped, fits the text tier.
    expect(100_000 * 6).toBeLessThan(BODY_CAP_TEXT_BYTES);
  });
});

describe("readBoundedBody", () => {
  it("accepts a body exactly at the cap", async () => {
    const bytes = await readBoundedBody(post("x".repeat(1024)), 1024);
    expect(bytes.byteLength).toBe(1024);
  });

  it("rejects one byte over the cap while streaming (no Content-Length)", async () => {
    await expectTooLarge(readBoundedBody(
      post(streamOf([new Uint8Array(600), new Uint8Array(425)])), 1024));
  });

  it("cancels the stream as soon as the cap is crossed", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) { controller.enqueue(new Uint8Array(512)); },
      cancel() { cancelled = true; },
    });
    await expectTooLarge(readBoundedBody(post(body), 1024));
    expect(cancelled).toBe(true);
  });

  it("fast-fails on an oversize declared Content-Length", async () => {
    await expectTooLarge(readBoundedBody(
      post("small", { "content-length": String(BODY_CAP_SMALL_BYTES + 1) }),
      BODY_CAP_SMALL_BYTES));
  });

  it("does not trust a lying small Content-Length", async () => {
    await expectTooLarge(readBoundedBody(
      post(streamOf([new Uint8Array(2048)]), { "content-length": "10" }), 1024));
  });

  it("ignores a malformed Content-Length and still enforces the stream cap", async () => {
    const bytes = await readBoundedBody(
      post("ok", { "content-length": "not-a-number" }), 1024);
    expect(new TextDecoder().decode(bytes)).toBe("ok");
    await expectTooLarge(readBoundedBody(
      post(streamOf([new Uint8Array(2048)]), { "content-length": "-5" }), 1024));
  });

  it("returns empty bytes for a bodyless request", async () => {
    const request = new Request("https://ownerz.example.com/mcp", { method: "POST" });
    expect((await readBoundedBody(request, 1024)).byteLength).toBe(0);
  });

  it("reassembles multi-chunk bodies byte for byte", async () => {
    const chunks = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5]), new Uint8Array([6])];
    expect([...await readBoundedBody(post(streamOf(chunks)), 1024)])
      .toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe("readBoundedJson / readBoundedText", () => {
  it("parses JSON within the cap and rejects oversize JSON", async () => {
    await expect(readBoundedJson(post('{"a":1}'), 1024)).resolves.toEqual({ a: 1 });
    await expectTooLarge(readBoundedJson(post(`{"a":"${"x".repeat(2048)}"}`), 1024));
  });

  it("preserves the parse error for malformed JSON within the cap", async () => {
    await expect(readBoundedJson(post("{nope"), 1024)).rejects.toBeInstanceOf(SyntaxError);
  });

  it("caps form/text bodies the same way", async () => {
    await expect(readBoundedText(post("grant_type=refresh_token"), 1024))
      .resolves.toBe("grant_type=refresh_token");
    await expectTooLarge(readBoundedText(post("x".repeat(2048)), 1024));
  });
});

describe("readBoundedJsonOrEmpty", () => {
  it("keeps the historical {} for missing or malformed bodies", async () => {
    await expect(readBoundedJsonOrEmpty(post(""), 1024)).resolves.toEqual({});
    await expect(readBoundedJsonOrEmpty(post("{nope"), 1024)).resolves.toEqual({});
    await expect(readBoundedJsonOrEmpty(post('{"a":1}'), 1024)).resolves.toEqual({ a: 1 });
  });

  it("fails closed on oversize instead of swallowing it into {}", async () => {
    await expectTooLarge(readBoundedJsonOrEmpty(post("x".repeat(2048)), 1024));
    await expectTooLarge(readBoundedJsonOrEmpty(
      post("small", { "content-length": "999999" }), 1024));
  });
});

describe("logStructuredError", () => {
  it("logs name plus truncated single-line message, never the raw object", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const error = new Error(`boom\nsecond line ${"y".repeat(500)}`);
      (error as unknown as Record<string, unknown>).secret_token = "do-not-log-me";
      logStructuredError("http", error);
      expect(spy).toHaveBeenCalledTimes(1);
      const line = String(spy.mock.calls[0][0]);
      expect(line).not.toContain("do-not-log-me");
      expect(line).not.toContain("\n");
      const parsed = JSON.parse(line) as Record<string, string>;
      expect(parsed.level).toBe("error");
      expect(parsed.scope).toBe("http");
      expect(parsed.error_name).toBe("Error");
      expect(parsed.message.length).toBeLessThanOrEqual(200);
      expect(parsed.message.startsWith("boom second line")).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  it("bounds non-Error throwables without stringifying them", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      logStructuredError("oauth", { token: "do-not-log-me" });
      const line = String(spy.mock.calls[0][0]);
      expect(line).not.toContain("do-not-log-me");
      const parsed = JSON.parse(line) as Record<string, string>;
      expect(parsed.error_name).toBe("object");
      expect(parsed.message).toBe("");
    } finally {
      spy.mockRestore();
    }
  });
});

describe("route-level body cap", () => {
  it("rejects an oversize small-tier route body with 413 problem JSON, not charged", async () => {
    const response = await worker.fetch(
      new Request("https://ownerz.example.com/api/paid-file-unlocks/quote", {
        method: "POST",
        body: JSON.stringify({ plaintext_size: 1, pad: "x".repeat(BODY_CAP_SMALL_BYTES) }),
        headers: { "content-type": "application/json" },
      }),
      {} as never,
      {} as never,
    );
    expect(response.status).toBe(413);
    const body = await response.json() as Record<string, unknown>;
    expect(body.code).toBe("input_too_large");
    expect(body.billing_status).toBe("not_charged");
  });

  it("still serves a within-cap body on the same route", async () => {
    const response = await worker.fetch(
      new Request("https://ownerz.example.com/api/paid-file-unlocks/quote", {
        method: "POST",
        body: JSON.stringify({ plaintext_size: 1024, expires_in_seconds: 86400 }),
        headers: { "content-type": "application/json" },
      }),
      {} as never,
      {} as never,
    );
    expect(response.status).toBe(200);
  });
});
