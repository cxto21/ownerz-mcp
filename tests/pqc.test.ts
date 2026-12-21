import { describe, expect, it } from "vitest";
import { decryptEnvelope, encryptEnvelope, pqcStatus, signReceipt, toBase64 } from "../src/crypto";
import { applySecurityHeaders, SECURITY_HEADERS } from "../src/security";
import { executeVerifyReceipt } from "../src/tools/verify-receipt";

const env = { RESULT_ENCRYPTION_KEY: toBase64(new Uint8Array(32).fill(7)) } as never;

describe("PQC-ready layer", () => {
  it("envelope round-trips (v2 hybrid where ML-KEM exists, v1 fallback otherwise)", async () => {
    const envelope = await encryptEnvelope(env, { secret: "memory" });
    expect([1, 2]).toContain(envelope.v);
    if (envelope.v === 2) expect(envelope.wrap_alg).toContain("ML-KEM-768");
    expect(JSON.stringify(envelope)).not.toContain("memory");
    await expect(decryptEnvelope(env, envelope)).resolves.toEqual({ secret: "memory" });
  });
  it("pqcStatus is honest about layers", async () => {
    const status = await pqcStatus(env);
    expect(String(status.tls)).toContain("X25519MLKEM768");
    expect(String(status.honest_limit)).toContain("not full PQC");
    expect(String(status.falcon)).toContain("signature_only");
  });
  it("hash-only receipt still works without PQC keys", async () => {
    const signed = await signReceipt({} as never, { a: 1 });
    expect(signed.algorithm).toBe("sha512-hash-only"); // new issuance; sha256 is verify-only legacy
    expect(signed.pqc).toBeUndefined();
  });
  it("malformed PQC co-signature invalidates verify_receipt", async () => {
    const payload = { schema_version: "ownerz.receipt.v1", receipt_id: "r1", kind: "tool", reference_id: "j1", issued_at: 1, billing_status: "settled" };
    const { sha256Hex } = await import("../src/crypto");
    const result = await executeVerifyReceipt({ receipt: { payload, signature: await sha256Hex(JSON.stringify(payload)), algorithm: "sha256-hash-only", pqc: { algorithm: "ML-DSA-44", signature: "AAAA", public_key_spki: "AAAA" } } }) as { valid: boolean; pqc_signature_valid: boolean };
    expect(result.pqc_signature_valid).toBe(false);
    expect(result.valid).toBe(false);
  });
  it("security headers include HSTS, CSP frame-ancestors and nosniff", () => {
    const headers = new Headers(); applySecurityHeaders(headers);
    expect(headers.get("strict-transport-security")).toContain("max-age=");
    expect(headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(headers.get("x-content-type-options")).toBe("nosniff");
    expect(Object.keys(SECURITY_HEADERS).length).toBeGreaterThanOrEqual(8);
  });
});
