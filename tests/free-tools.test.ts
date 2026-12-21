import { describe, expect, it } from "vitest";
import { base64Url, sha256Hex } from "../src/crypto";
import { cleanMetadataTool, executeCleanMetadata } from "../src/tools/clean-metadata";
import { detectPiiTool, executeDetectPii } from "../src/tools/detect-pii";
import { executeJsonValidateRepair, jsonValidateRepairTool } from "../src/tools/json-validate-repair";
import { executeSecretScan, secretScanTool } from "../src/tools/secret-scan";
import { executeVerifyReceipt, verifyReceiptTool } from "../src/tools/verify-receipt";

const ALL_TOOLS = [verifyReceiptTool, cleanMetadataTool, secretScanTool, detectPiiTool, jsonValidateRepairTool];

describe("free tool manifests", () => {
  it("are all zero-credit with declared limits and privacy", () => {
    for (const tool of ALL_TOOLS) {
      expect(tool.manifest.baseCredits).toBe(0);
      expect(tool.manifest.variableCredits).toBe(0);
      expect(tool.quote({ text: "x".repeat(10_000) })).toBe(0);
      expect(tool.manifest.privacyLevel).toBe("sandbox");
      expect(tool.manifest.contentAccess).toBe("ephemeral_plaintext");
      expect(Object.values(tool.manifest.input).join(" ")).toMatch(/maximum/i);
      expect(tool.run).toBe(tool.execute);
    }
    expect(ALL_TOOLS.map((t) => t.manifest.id)).toEqual([
      "verify_receipt",
      "clean_metadata",
      "secret_scan",
      "detect_pii",
      "json_validate_repair",
    ]);
  });

  it("enforce the free text limit", async () => {
    await expect(executeSecretScan({ text: "x".repeat(50_001) })).rejects.toMatchObject({
      code: "input_too_large",
    });
    await expect(executeDetectPii({ text: "  " })).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("verify_receipt", () => {
  const payload = {
    schema_version: "ownerz.receipt.v1",
    receipt_id: "rcpt_test123",
    kind: "job",
    reference_id: "job_test123",
    issued_at: 1_700_000_000,
    billing_status: "settled",
    tool_id: "redact_pii",
    credits: 5,
  };

  async function signedReceipt() {
    const keys = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
    const publicJwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
    const signature = await crypto.subtle.sign(
      "Ed25519",
      keys.privateKey,
      new TextEncoder().encode(JSON.stringify(payload)),
    );
    return {
      payload,
      signature: base64Url(new Uint8Array(signature)),
      algorithm: "Ed25519",
      public_key_jwk: publicJwk,
    };
  }

  it("verifies a genuine Ed25519 receipt without echoing payload or signature", async () => {
    const receipt = await signedReceipt();
    const result = (await executeVerifyReceipt({ receipt })) as Record<string, unknown>;
    expect(result.valid).toBe(true);
    expect(result.signature_valid).toBe(true);
    expect(result.receipt_id).toBe("rcpt_test123");
    expect(JSON.stringify(result)).not.toContain(receipt.signature);
    expect(JSON.stringify(result)).not.toContain("redact_pii");
  });

  it("rejects a tampered payload and a private key JWK", async () => {
    const receipt = await signedReceipt();
    const tampered = { ...receipt, payload: { ...payload, credits: 0 } };
    const result = (await executeVerifyReceipt(tampered)) as Record<string, unknown>;
    expect(result.valid).toBe(false);
    expect(result.signature_valid).toBe(false);

    const withPrivate = {
      ...receipt,
      public_key_jwk: { ...receipt.public_key_jwk, d: "should-not-be-sent" },
    };
    const rejected = (await executeVerifyReceipt(withPrivate)) as { valid: boolean; errors: string[] };
    expect(rejected.valid).toBe(false);
    expect(rejected.errors.join(" ")).toContain("private key material");
  });

  it("checks hash-only receipts with a warning, and reports bad shape", async () => {
    const signature = await sha256Hex(JSON.stringify(payload));
    const result = (await executeVerifyReceipt({
      payload,
      signature,
      algorithm: "sha256-hash-only",
    })) as { valid: boolean; warnings: string[] };
    expect(result.valid).toBe(true);
    expect(result.warnings.join(" ")).toContain("not a signature");

    const bad = (await executeVerifyReceipt({ payload: { schema_version: "nope" } })) as {
      valid: boolean;
      errors: string[];
    };
    expect(bad.valid).toBe(false);
    expect(bad.errors.length).toBeGreaterThan(2);
  });
});

describe("clean_metadata", () => {
  function jpegSegment(marker: number, body: string): number[] {
    const bytes = [...new TextEncoder().encode(body)];
    const length = bytes.length + 2;
    return [0xff, marker, length >> 8, length & 0xff, ...bytes];
  }

  it("strips JPEG EXIF/comment segments and keeps JFIF plus scan data", async () => {
    const jpeg = new Uint8Array([
      0xff, 0xd8,
      ...jpegSegment(0xe0, "JFIF\0\x01\x01"),
      ...jpegSegment(0xe1, "Exif\0\0GPS-DATA-HERE"),
      ...jpegSegment(0xfe, "a private comment"),
      ...jpegSegment(0xdb, "\x00\x10\x10"),
      0xff, 0xda, 0x00, 0x08, 1, 1, 0, 0, 0x3f, 0, 0xaa, 0xbb, 0xff, 0xd9,
    ]);
    const result = (await executeCleanMetadata({
      image_base64: Buffer.from(jpeg).toString("base64"),
    })) as { format: string; image_base64: string; removed: Record<string, number> };
    expect(result.format).toBe("jpeg");
    expect(result.removed).toEqual({ APP1: 1, COM: 1 });
    const cleaned = Buffer.from(result.image_base64, "base64");
    expect(cleaned.includes("GPS-DATA-HERE")).toBe(false);
    expect(cleaned.includes("private comment")).toBe(false);
    expect(cleaned.includes("JFIF")).toBe(true);
    expect(cleaned[0]).toBe(0xff);
    expect(cleaned[cleaned.length - 1]).toBe(0xd9);
  });

  it("strips PNG text/EXIF/time chunks and keeps image chunks", async () => {
    const chunk = (type: string, body: string): number[] => {
      const bytes = [...new TextEncoder().encode(body)];
      return [
        (bytes.length >> 24) & 0xff, (bytes.length >> 16) & 0xff,
        (bytes.length >> 8) & 0xff, bytes.length & 0xff,
        ...new TextEncoder().encode(type), ...bytes, 0, 0, 0, 0,
      ];
    };
    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ...chunk("IHDR", "\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00"),
      ...chunk("tEXt", "Author\0Jane Doe"),
      ...chunk("eXIf", "GPSDATA"),
      ...chunk("tIME", "\x07\xe8\x01\x01\x00\x00\x00"),
      ...chunk("IDAT", "imagedata"),
      ...chunk("IEND", ""),
    ]);
    const result = (await executeCleanMetadata({
      image_base64: Buffer.from(png).toString("base64"),
    })) as { format: string; image_base64: string; removed: Record<string, number> };
    expect(result.format).toBe("png");
    expect(result.removed).toEqual({ tEXt: 1, eXIf: 1, tIME: 1 });
    const cleaned = Buffer.from(result.image_base64, "base64");
    expect(cleaned.includes("Jane Doe")).toBe(false);
    expect(cleaned.includes("imagedata")).toBe(true);
    expect(cleaned.includes("IEND")).toBe(true);
  });

  it("strips text frontmatter and metadata header lines, rejects other formats", async () => {
    const result = (await executeCleanMetadata({
      text: "---\ntitle: Secret draft\nauthor: Jane\n---\nAuthor: Jane Doe\nCreated: 2026-01-01\n\nThe real body stays.\nAuthor: mentioned later stays too.",
    })) as { format: string; text: string; removed: Record<string, number> };
    expect(result.format).toBe("text");
    expect(result.removed.frontmatter).toBe(1);
    expect(result.removed.metadata_header_lines).toBe(2);
    expect(result.text).toContain("The real body stays.");
    expect(result.text).toContain("mentioned later stays");
    expect(result.text).not.toContain("Secret draft");

    await expect(
      executeCleanMetadata({ image_base64: Buffer.from("GIF89a....").toString("base64") }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(executeCleanMetadata({ text: "hi", image_base64: "AAAA" })).rejects.toMatchObject({
      code: "invalid_input",
    });
  });
});

describe("secret_scan", () => {
  it("finds common secrets by type and location without echoing values", async () => {
    const ghToken = `ghp_${"A".repeat(36)}`;
    const text = [
      "-----BEGIN PRIVATE KEY-----",
      `token = ${ghToken}`,
      "aws id AKIAIOSFODNN7EXAMPLE here",
      'api_key = "abcd1234efgh5678"',
      "Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345",
      'password = "your_password_here"',
      'api_key = "example-key-value"',
    ].join("\n");
    const result = (await executeSecretScan({ text })) as {
      clean: boolean;
      total: number;
      counts: Record<string, number>;
      findings: Array<{ type: string; line: number; column: number }>;
    };
    expect(result.clean).toBe(false);
    expect(result.counts.private_key_block).toBe(1);
    expect(result.counts.github_token).toBe(1);
    expect(result.counts.aws_access_key_id).toBe(1);
    expect(result.counts.secret_assignment).toBe(1);
    expect(result.counts.bearer_token).toBe(1);
    expect(result.total).toBe(5);
    expect(result.findings.find((f) => f.type === "github_token")?.line).toBe(2);
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(ghToken);
    expect(serialized).not.toContain("abcd1234efgh5678");
    expect(serialized).not.toContain("AKIAIOSFODNN7EXAMPLE");
  });

  it("reports clean text as clean", async () => {
    const result = (await executeSecretScan({ text: "Nothing sensitive in this note." })) as {
      clean: boolean;
      total: number;
    };
    expect(result).toMatchObject({ clean: true, total: 0 });
  });
});

describe("detect_pii", () => {
  it("reports types, counts, and locations without echoing values", async () => {
    const text = [
      "Email ana@example.com or call +54 351 555 1234.",
      "Card 4242 4242 4242 4242, IBAN GB29 NWBK 6016 1331 9268 19.",
      "SSN 123-45-6789, host 192.168.0.1, wallet 0x1234567890abcdef1234567890abcdef12345678.",
      "Not a card: 4242 4242 4242 4241. Not an IP: 999.1.1.1.",
    ].join("\n");
    const result = (await executeDetectPii({ text })) as {
      clean: boolean;
      total: number;
      counts: Record<string, number>;
      findings: Array<{ type: string; line: number }>;
    };
    expect(result.clean).toBe(false);
    expect(result.counts).toMatchObject({
      email: 1,
      phone: 1,
      credit_card: 1,
      iban: 1,
      us_ssn: 1,
      ipv4: 1,
      ethereum_address: 1,
    });
    expect(result.total).toBe(7);
    expect(result.findings.find((f) => f.type === "email")?.line).toBe(1);
    const serialized = JSON.stringify(result);
    for (const value of ["ana@example.com", "4242", "GB29", "123-45-6789", "192.168.0.1"]) {
      expect(serialized).not.toContain(value);
    }
  });

  it("classifies an Argentine mobile with country code as phone, not card", async () => {
    const result = (await executeDetectPii({
      text: "Email ana@example.com phone +54 9 351 555 1234",
    })) as { counts: Record<string, number> };
    expect(result.counts).toMatchObject({ email: 1, phone: 1 });
    expect(result.counts.credit_card).toBeUndefined();
  });
});

describe("json_validate_repair", () => {
  it("passes valid JSON through untouched", async () => {
    const result = (await executeJsonValidateRepair({ text: '{"a": [1, 2], "b": "x // not a comment"}' })) as {
      valid: boolean;
      repaired: boolean;
      repairs: string[];
      value: unknown;
    };
    expect(result.valid).toBe(true);
    expect(result.repaired).toBe(false);
    expect(result.repairs).toEqual([]);
    expect(result.value).toEqual({ a: [1, 2], b: "x // not a comment" });
  });

  it("repairs fences, comments, single quotes, unquoted keys, literals, trailing commas", async () => {
    const broken =
      "```json\n// config\n{name: 'Ana', active: True, note: None, tags: ['a', 'b',],}\n```";
    const result = (await executeJsonValidateRepair({ text: broken })) as {
      valid: boolean;
      repaired: boolean;
      repairs: string[];
      value: unknown;
    };
    expect(result.valid).toBe(true);
    expect(result.repaired).toBe(true);
    expect(result.value).toEqual({ name: "Ana", active: true, note: null, tags: ["a", "b"] });
    expect(result.repairs).toEqual(
      expect.arrayContaining([
        "strip_code_fence",
        "remove_comments",
        "single_to_double_quotes",
        "quote_unquoted_keys",
        "normalize_literals",
        "remove_trailing_commas",
      ]),
    );
  });

  it("closes truncated structures and drops trailing garbage", async () => {
    const truncated = (await executeJsonValidateRepair({ text: '{"a": {"b": [1, 2' })) as {
      valid: boolean;
      value: unknown;
      repairs: string[];
    };
    expect(truncated.valid).toBe(true);
    expect(truncated.value).toEqual({ a: { b: [1, 2] } });
    expect(truncated.repairs).toContain("balance_brackets");

    const garbage = (await executeJsonValidateRepair({ json: '{"a": 1} and then prose' })) as {
      valid: boolean;
      value: unknown;
    };
    expect(garbage.valid).toBe(true);
    expect(garbage.value).toEqual({ a: 1 });
  });

  it("reports unrepairable JSON as invalid instead of guessing", async () => {
    const result = (await executeJsonValidateRepair({ text: "{not json at all" })) as {
      valid: boolean;
      value: unknown;
      json: unknown;
      error: string;
    };
    expect(result.valid).toBe(false);
    expect(result.value).toBeNull();
    expect(result.json).toBeNull();
    expect(result.error).toContain("invalid JSON");
  });
});
