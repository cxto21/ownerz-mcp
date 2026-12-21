import { fromBase64, sha256Hex, sha512Hex, timingSafeEqual } from "../crypto";
import { OwnerzError } from "../types";
import { FREE_MAX_RECEIPT_CHARS, freeManifest, freeQuote, makeFreeTool } from "./free-shared";
import type { ToolManifest } from "./types";

// Verifies an Ownerz receipt exactly as src/crypto.ts signReceipt produces
// it: the signature covers JSON.stringify(payload). When the caller passes
// the original payload_json string, those exact bytes are verified instead,
// so key ordering can never change the result. The payload, signature, and
// key are never echoed back.

export const verifyReceiptManifest: ToolManifest = freeManifest({
  id: "verify_receipt",
  family: "account",
  title: "Verify receipt",
  description:
    "Free check of an Ownerz receipt: validates the ownerz.receipt.v2 payload shape (network-bound; legacy v1 Sepolia receipts still verify), verifies its Ed25519 signature, and verifies the optional ML-DSA-44 post-quantum co-signature when present.",
  taskKeywords: ["verify", "receipt", "signature", "ed25519", "proof", "audit"],
  input: {
    receipt: "Receipt object {payload, signature, algorithm, public_key_jwk}, or the same fields at top level; payload_json string accepted instead of payload. Maximum 32,768 characters total",
  },
  output: {
    valid: "Boolean: shape and signature both check out",
    signature_valid: "Boolean, or null when it could not be checked",
    checks: "Per-field shape checks",
    errors: "Problems found, without echoing payload or signature",
    warnings: "Caveats such as hash-only receipts",
  },
});

const encoder = new TextEncoder();

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parseJsonField(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

export async function executeVerifyReceipt(input: Record<string, unknown>): Promise<unknown> {
  const receipt = asRecord(input.receipt) ?? input;
  if (JSON.stringify(receipt).length > FREE_MAX_RECEIPT_CHARS) {
    throw new OwnerzError("input_too_large", "receipt exceeds 32,768 characters", 413);
  }

  const errors: string[] = [];
  const warnings: string[] = [];

  // Payload: prefer the exact signed bytes when payload_json is supplied.
  let payload: Record<string, unknown> | null = null;
  let signedBytes: Uint8Array | null = null;
  if (typeof receipt.payload_json === "string" && receipt.payload_json.trim()) {
    signedBytes = encoder.encode(receipt.payload_json);
    payload = asRecord(parseJsonField(receipt.payload_json));
    if (!payload) errors.push("payload_json is not a JSON object");
  } else if (receipt.payload !== undefined) {
    payload = asRecord(receipt.payload);
    if (!payload) errors.push("payload must be a JSON object");
    else signedBytes = encoder.encode(JSON.stringify(payload));
  } else {
    errors.push("payload or payload_json is required");
  }

  const signature = typeof receipt.signature === "string" ? receipt.signature.trim() : "";
  if (!signature) errors.push("signature is required");
  if (signature.length > 512) errors.push("signature is implausibly long");

  const algorithm = typeof receipt.algorithm === "string" ? receipt.algorithm.trim() : "";
  if (!algorithm) errors.push("algorithm is required");

  const isV2 = payload?.schema_version === "ownerz.receipt.v2";
  const checks: Record<string, boolean> = {
    payload_is_object: payload !== null,
    schema_version: payload?.schema_version === "ownerz.receipt.v1" || isV2,
    // v2 binds the network inside the signed payload; v1 predates the
    // network field and is Sepolia by construction.
    network: isV2
      ? (payload?.network === "starknet-sepolia" || payload?.network === "starknet-mainnet")
        && payload?.chain_id === (payload?.network === "starknet-mainnet" ? "SN_MAIN" : "SN_SEPOLIA")
      : payload?.network === undefined,
    receipt_id: typeof payload?.receipt_id === "string" && payload.receipt_id.length > 0,
    kind: typeof payload?.kind === "string" && payload.kind.length > 0,
    reference_id: typeof payload?.reference_id === "string" && payload.reference_id.length > 0,
    issued_at: typeof payload?.issued_at === "number" && Number.isFinite(payload.issued_at),
    billing_status: typeof payload?.billing_status === "string" && payload.billing_status.length > 0,
    signature_present: signature.length > 0 && signature.length <= 512,
    algorithm_known: algorithm === "Ed25519" || algorithm === "sha512-hash-only" || algorithm === "sha256-hash-only",
  };
  if (payload && !checks.schema_version) {
    errors.push("payload.schema_version is not ownerz.receipt.v1 or ownerz.receipt.v2");
  }
  if (payload && !checks.network) {
    errors.push(isV2
      ? "payload.network/chain_id are missing or inconsistent"
      : "legacy v1 receipt must not carry a network field");
  }
  for (const field of ["receipt_id", "kind", "reference_id", "issued_at", "billing_status"] as const) {
    if (payload && !checks[field]) errors.push(`payload.${field} is missing or has the wrong type`);
  }

  let signatureValid: boolean | null = null;
  if (signedBytes && signature && algorithm === "Ed25519") {
    const jwk = asRecord(parseJsonField(receipt.public_key_jwk));
    if (!jwk) {
      errors.push("public_key_jwk is required to verify an Ed25519 receipt");
    } else if (jwk.kty !== "OKP" || jwk.crv !== "Ed25519" || typeof jwk.x !== "string" || !jwk.x) {
      errors.push("public_key_jwk is not an Ed25519 public key");
    } else if (jwk.d !== undefined) {
      errors.push("public_key_jwk contains private key material; send only the public key");
    } else {
      try {
        const key = await crypto.subtle.importKey(
          "jwk",
          { kty: "OKP", crv: "Ed25519", x: jwk.x },
          { name: "Ed25519" },
          false,
          ["verify"],
        );
        const signatureBytes = fromBase64(signature);
        if (signatureBytes.length !== 64) {
          errors.push("Ed25519 signature must decode to 64 bytes");
          signatureValid = false;
        } else {
          signatureValid = await crypto.subtle.verify(
            "Ed25519",
            key,
            signatureBytes as BufferSource,
            signedBytes as BufferSource,
          );
          if (!signatureValid) errors.push("Ed25519 signature does not match the payload");
        }
      } catch {
        errors.push("Ed25519 verification failed: malformed key or signature encoding");
        signatureValid = false;
      }
    }
  } else if (signedBytes && signature && (algorithm === "sha512-hash-only" || algorithm === "sha256-hash-only")) {
    warnings.push("hash-only receipt: this checks payload integrity against the hash, it is not a signature and does not prove who issued it");
    const digest = algorithm === "sha512-hash-only" ? await sha512Hex(signedBytes) : await sha256Hex(signedBytes);
    signatureValid = timingSafeEqual(digest, signature.toLowerCase());
    if (!signatureValid) errors.push("hash does not match the payload");
  } else if (algorithm && algorithm !== "Ed25519" && algorithm !== "sha512-hash-only" && algorithm !== "sha256-hash-only") {
    errors.push(`unsupported algorithm: ${algorithm.slice(0, 40)}`);
  }

  const shapeValid = Object.values(checks).every(Boolean);
  let pqcValid: boolean | null = null;
  const pqc = asRecord(receipt.pqc);
  if (pqc && signedBytes) {
    try {
      if (pqc.algorithm !== "ML-DSA-44" || typeof pqc.signature !== "string" || pqc.signature.length > 6000 || typeof pqc.public_key_spki !== "string") {
        errors.push("pqc co-signature is malformed"); pqcValid = false;
      } else {
        const key = await (crypto.subtle.importKey as (...a: unknown[]) => Promise<CryptoKey>)("spki", fromBase64(pqc.public_key_spki), { name: "ML-DSA-44" }, false, ["verify"]);
        pqcValid = await crypto.subtle.verify({ name: "ML-DSA-44" } as unknown as AlgorithmIdentifier, key, fromBase64(pqc.signature) as BufferSource, signedBytes as BufferSource);
        if (!pqcValid) errors.push("ML-DSA-44 co-signature does not match the payload");
      }
    } catch { errors.push("ML-DSA-44 verification unavailable or malformed in this runtime"); pqcValid = false; }
  }
  checks.pqc_signature_valid = pqcValid !== false;

  return {
    valid: shapeValid && signatureValid === true && pqcValid !== false,
    pqc_signature_valid: pqcValid,
    signature_valid: signatureValid,
    algorithm: algorithm || null,
    schema_version: typeof payload?.schema_version === "string" ? payload.schema_version : null,
    receipt_id: checks.receipt_id ? payload?.receipt_id : null,
    kind: checks.kind ? payload?.kind : null,
    reference_id: checks.reference_id ? payload?.reference_id : null,
    issued_at: checks.issued_at ? payload?.issued_at : null,
    billing_status: checks.billing_status ? payload?.billing_status : null,
    network: checks.network
      ? (isV2 ? payload?.network : "starknet-sepolia")
      : null,
    checks,
    errors,
    warnings,
  };
}

export const quoteVerifyReceipt = freeQuote;
export const verifyReceiptTool = makeFreeTool(verifyReceiptManifest, executeVerifyReceipt);
export { verifyReceiptManifest as manifest, executeVerifyReceipt as execute, quoteVerifyReceipt as quote };
