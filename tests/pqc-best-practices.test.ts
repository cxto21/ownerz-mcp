import { describe, expect, it } from "vitest";
import {
  decryptEnvelope, encryptEnvelope, masterKeyBytes, sha512Hex, signReceipt,
  timingSafeEqual, toBase64,
} from "../src/crypto";
import { validatePreviewUrl } from "../src/responsive";
import { executeExtractPalette } from "../src/tools/extract-palette";
import { executeVerifyReceipt } from "../src/tools/verify-receipt";

// Negative vectors from the Starknet L1 PQC best-practices review:
// scheme agility per surface, constant-time compares, bounded inputs.
const env = { RESULT_ENCRYPTION_KEY: toBase64(new Uint8Array(32).fill(7)) } as never;

describe("constant-time equality", () => {
  it("matches only exact strings", () => {
    expect(timingSafeEqual("abc", "abc")).toBe(true);
    expect(timingSafeEqual("abc", "abd")).toBe(false);
    expect(timingSafeEqual("abc", "abcd")).toBe(false);
    expect(timingSafeEqual("", "")).toBe(true);
  });
});

describe("master key fails closed", () => {
  it("rejects a 16-byte key instead of downgrading to AES-128", async () => {
    const short = { RESULT_ENCRYPTION_KEY: toBase64(new Uint8Array(16).fill(7)) } as never;
    expect(() => masterKeyBytes(short)).toThrow(/exactly 32 bytes/);
    await expect(encryptEnvelope(short, { a: 1 })).rejects.toThrow(/exactly 32 bytes/);
  });
});

describe("envelope scheme agility is an explicit accepting set", () => {
  it("rejects a wrap label that does not match the envelope version", async () => {
    const envelope = await encryptEnvelope(env, { secret: 1 });
    const lying = { ...envelope, wrap_alg: envelope.v === 2 ? "AES-256-GCM" : "ML-KEM-768+AES-256-GCM-HKDF" } as never;
    await expect(decryptEnvelope(env, lying)).rejects.toThrow(/wrap algorithm/);
  });
  it("rejects truncated fixed-size fields", async () => {
    const envelope = await encryptEnvelope(env, { secret: 1 });
    await expect(decryptEnvelope(env, { ...envelope, iv: toBase64(new Uint8Array(4)) })).rejects.toThrow(/malformed/);
    await expect(decryptEnvelope(env, { ...envelope, wrapped_dek: toBase64(new Uint8Array(16)) })).rejects.toThrow(/malformed/);
  });
});

describe("hash-only receipts are SHA-512 for new issuance", () => {
  it("signReceipt fallback emits sha512-hash-only and it verifies", async () => {
    const payload = { schema_version: "ownerz.receipt.v1", receipt_id: "r1", kind: "tool", reference_id: "j1", issued_at: 1, billing_status: "settled" };
    const signed = await signReceipt({} as never, payload);
    expect(signed.algorithm).toBe("sha512-hash-only");
    expect(signed.signature).toBe(await sha512Hex(JSON.stringify(payload)));
    const result = await executeVerifyReceipt({ receipt: { payload, ...signed } }) as { valid: boolean };
    expect(result.valid).toBe(true);
  });
});

describe("SSRF guard: IPv6 forms are checked numerically", () => {
  it("rejects IPv4-mapped and compatible private addresses", () => {
    for (const bad of [
      "https://[::ffff:127.0.0.1]/", "https://[::ffff:7f00:1]/",
      "https://[::ffff:a00:1]/", "https://[::ffff:c0a8:101]/",
      "https://[::ffff:a9fe:a9fe]/latest/meta-data", "https://[::7f00:1]/",
      "https://[fe80::1]/", "https://[fd00::1]/", "https://192.0.0.1/",
      "https://198.18.0.1/", "https://224.0.0.1/",
    ]) {
      expect(validatePreviewUrl(bad).ok, bad).toBe(false);
    }
  });
  it("still accepts public IPv6 and caps URL length", () => {
    expect(validatePreviewUrl("https://[2606:4700:4700::1111]/").ok).toBe(true);
    expect(validatePreviewUrl(`https://example.com/${"a".repeat(2048)}`).ok).toBe(false);
  });
});

describe("extract_palette inflate is capped (decompression bomb)", () => {
  it("rejects IDAT that expands beyond declared dimensions", async () => {
    const chunk = (type: string, data: Uint8Array) => {
      const out = new Uint8Array(12 + data.length);
      new DataView(out.buffer).setUint32(0, data.length);
      out.set(new TextEncoder().encode(type), 4);
      out.set(data, 8);
      return out;
    };
    const ihdr = new Uint8Array(13);
    const view = new DataView(ihdr.buffer);
    view.setUint32(0, 1); view.setUint32(4, 1); // 1x1
    ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA -> expected raw = 5 bytes
    const compressed = new Uint8Array(await new Response(
      new Blob([new Uint8Array(1_000_000)]).stream().pipeThrough(new CompressionStream("deflate")),
    ).arrayBuffer());
    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ...chunk("IHDR", ihdr), ...chunk("IDAT", compressed), ...chunk("IEND", new Uint8Array()),
    ]);
    await expect(executeExtractPalette({ image_base64: toBase64(png) }))
      .rejects.toMatchObject({ code: "input_too_large" });
  });
});
