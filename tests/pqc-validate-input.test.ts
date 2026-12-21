import { describe, expect, it } from "vitest";
import { runTool } from "../src/core";
import { INPUT_BOUNDS, validateToolInput } from "../src/tokenomics";
import { findTool, quoteCredits, runDeterministicTool } from "../src/tools/registry";
import type { AuthContext, Env } from "../src/types";

// Negative vectors for validateToolInput hardening: unknown keys, total
// serialized size, depth/node/array caps, and non-finite numbers must
// fail closed before any hashing, database lookup, or charge, while the
// documented input shapes (including aliases) keep working.

const tool = (id: string) => findTool(id)!;
const invalid = expect.objectContaining({ code: "invalid_input" });
const tooLarge = expect.objectContaining({ code: "input_too_large", status: 413 });

function pngHeader(width: number, height: number): string {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13); bytes.set([73, 72, 68, 82], 12);
  view.setUint32(16, width); view.setUint32(20, height);
  return Buffer.from(bytes).toString("base64");
}

describe("validateToolInput allowlist", () => {
  it("rejects unknown keys, including metadata, on every surface", () => {
    expect(() => validateToolInput(tool("summarize"), { text: "hi", metadata: { a: 1 } }))
      .toThrowError(invalid);
    expect(() => validateToolInput(tool("summarize"), { text: "hi", bogus: 1 }))
      .toThrowError(/unknown input field: bogus/);
    expect(() => quoteCredits(tool("qr_generate"), { text: "hi", admin: true }))
      .toThrowError(invalid);
    expect(() => validateToolInput(tool("get_balance"), { verbose: true }))
      .toThrowError(invalid);
    // The undocumented `json` alias only exists for json_validate_repair.
    expect(() => validateToolInput(tool("secret_scan"), { json: "{}" })).toThrowError(invalid);
    // The undocumented verify_receipt `text` field is no longer accepted.
    expect(() => validateToolInput(tool("verify_receipt"), { text: "{}" })).toThrowError(invalid);
  });

  it("keeps documented shapes and aliases working", () => {
    expect(() => validateToolInput(tool("summarize"), { text: "hi", sentences: 3 })).not.toThrow();
    expect(() => validateToolInput(tool("json_validate_repair"), { json: "{}" })).not.toThrow();
    expect(() => validateToolInput(tool("json_validate_repair"), { text: "{}" })).not.toThrow();
    // verify_receipt: wrapped, top-level (as Ownerz itself returns it,
    // receipt_id included), and string forms.
    const receipt = {
      receipt_id: "rcpt_1",
      payload: { schema_version: "ownerz.receipt.v1", issued_at: 1 },
      signature: "AAAA", algorithm: "Ed25519",
      public_key_jwk: { kty: "OKP", crv: "Ed25519", x: "AAAA" },
      pqc: { algorithm: "ML-DSA-44", signature: "AAAA", public_key_spki: "AAAA" },
    };
    expect(() => validateToolInput(tool("verify_receipt"), { receipt })).not.toThrow();
    expect(() => validateToolInput(tool("verify_receipt"), receipt)).not.toThrow();
    expect(() => validateToolInput(tool("verify_receipt"),
      { payload_json: "{}", signature: "AAAA", algorithm: "Ed25519" })).not.toThrow();
    expect(() => validateToolInput(tool("verify_receipt"),
      { receipt: JSON.stringify(receipt) })).not.toThrow();
    // Flat-body POST /api/tools/:id carries idempotency_key inside input.
    expect(() => validateToolInput(tool("qr_generate"),
      { text: "hi", size: 512, idempotency_key: "web-123" })).not.toThrow();
    expect(() => validateToolInput(tool("qr_generate"),
      { text: "hi", idempotency_key: "x".repeat(129) })).toThrowError(invalid);
    // Null/undefined optional fields still mean "absent" (core's
    // transcribe runInput sets url: undefined after fetching media).
    expect(() => validateToolInput(tool("text_to_pdf"), { text: "hi", title: null })).not.toThrow();
    expect(() => validateToolInput(tool("get_balance"), {})).not.toThrow();
  });
});

describe("validateToolInput structural bounds", () => {
  it("rejects oversize serialized input before per-field decoding", () => {
    // Gross oversize hits the serialized cap, not the text decoder path.
    expect(() => validateToolInput(tool("summarize"), { text: "x".repeat(500_000) }))
      .toThrowError(/serialized characters/);
    expect(() => validateToolInput(tool("qr_generate"), { text: "x".repeat(100_000) }))
      .toThrowError(tooLarge);
    expect(() => validateToolInput(tool("verify_receipt"),
      { receipt: { payload: { blob: "x".repeat(60_000) } } })).toThrowError(tooLarge);
    // Marginal oversize still reports the specific per-field limit.
    expect(() => validateToolInput(tool("summarize"), { text: "x".repeat(100_001) }))
      .toThrowError(/text exceeds 100,000 characters/);
  });

  it("rejects deep nesting, huge arrays, and circular input", () => {
    let deep: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < INPUT_BOUNDS.maxDepth + 10; i++) deep = { payload: deep };
    expect(() => validateToolInput(tool("verify_receipt"), { receipt: deep }))
      .toThrowError(/nesting exceeds/);
    expect(() => validateToolInput(tool("verify_receipt"),
      { receipt: { payload: { items: Array.from({ length: 5_000 }, () => 1) } } }))
      .toThrowError(/entries/);
    // Nested objects/arrays are never legitimate for scalar-field tools.
    expect(() => validateToolInput(tool("summarize"), { text: ["a", "b"] }))
      .toThrowError(/must be a scalar value/);
    expect(() => validateToolInput(tool("summarize"), { text: { nested: true } }))
      .toThrowError(/must be a scalar value/);
    const circular: Record<string, unknown> = { payload: {} };
    (circular.payload as Record<string, unknown>).self = circular;
    expect(() => validateToolInput(tool("verify_receipt"), { receipt: circular }))
      .toThrowError(/circular/);
    expect(() => validateToolInput(tool("summarize"), [] as never)).toThrowError(invalid);
    expect(() => validateToolInput(tool("summarize"), null as never)).toThrowError(invalid);
  });

  it("rejects NaN and Infinity anywhere in the input", () => {
    expect(() => validateToolInput(tool("summarize"), { text: "hi", sentences: Number.NaN }))
      .toThrowError(/finite/);
    expect(() => validateToolInput(tool("summarize"), { text: "hi", sentences: Infinity }))
      .toThrowError(/finite/);
    expect(() => validateToolInput(tool("image_resize"),
      { image_base64: pngHeader(10, 10), width: Infinity })).toThrowError(/finite|width must be/);
    expect(() => validateToolInput(tool("verify_receipt"),
      { receipt: { payload: { issued_at: Number.NaN } } })).toThrowError(/finite/);
    expect(() => validateToolInput(tool("cert_search"),
      { domain: "example.com", limit: -Infinity })).toThrowError(/finite|limit must be/);
  });

  it("bounds the numeric fields the manifest declares", () => {
    expect(() => validateToolInput(tool("summarize"), { text: "hi", sentences: 13 }))
      .toThrowError(/sentences must be 1-12/);
    expect(() => validateToolInput(tool("extract_palette"),
      { image_base64: pngHeader(10, 10), colors: 99 })).toThrowError(/colors must be 1-12/);
    expect(() => validateToolInput(tool("image_resize"),
      { image_base64: pngHeader(10, 10), quality: 0 })).toThrowError(/quality must be 1-100/);
    expect(() => validateToolInput(tool("image_resize"),
      { image_base64: pngHeader(10, 10), format: "gif" })).toThrowError(/format must be/);
    expect(() => validateToolInput(tool("image_resize"),
      { image_base64: pngHeader(10, 10), width: 1024, format: "webp", quality: 82 })).not.toThrow();
  });
});

describe("validation runs before hashing, DB, fetch, and execution", () => {
  const auth: AuthContext = {
    accountId: "acct_1", apiKeyId: "key_1",
    walletAddress: `0x${"ab".repeat(32)}`,
    scopes: ["tools:run"], spendingCapCredits: 10_000,
  };
  const noDbEnv = {
    DB: { prepare: () => { throw new Error("DB must not be reached for invalid input"); } },
  } as unknown as Env;

  it("runTool rejects invalid input without touching the DB", async () => {
    await expect(runTool(noDbEnv, auth, "summarize", { text: "hi", bogus: 1 }, "idem-1"))
      .rejects.toMatchObject({ code: "invalid_input" });
    await expect(runTool(noDbEnv, auth, "summarize", { text: "x".repeat(500_000) }, "idem-2"))
      .rejects.toMatchObject({ code: "input_too_large" });
  });

  it("runTool rejects metered transcribe on Sepolia before DB/fetch/provider", async () => {
    // Slice 0.6 gate fires before validation, DB lookup, URL fetch, or
    // provider work; the no-DB env proves nothing downstream is reached.
    await expect(runTool(noDbEnv, auth, "transcribe_video",
      { url: "https://example.com/a.mp3", bogus: 1 }, "idem-3"))
      .rejects.toMatchObject({ code: "tool_unavailable_on_network" });
  });

  it("runDeterministicTool cannot bypass validation", async () => {
    await expect(runDeterministicTool("qr_generate", { text: "hi", bogus: 1 }))
      .rejects.toMatchObject({ code: "invalid_input" });
    await expect(runDeterministicTool("summarize", { text: "hi", sentences: Number.NaN }))
      .rejects.toMatchObject({ code: "invalid_input" });
    const ok = await runDeterministicTool("qr_generate", { text: "https://example.com" }) as { format: string };
    expect(ok.format).toBe("png");
  });
});
