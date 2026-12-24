import type { ToolManifest } from "./catalog";

/**
 * Wallet, payment, and distribution readiness primitives.
 *
 * This module is deliberately isolated from the live Worker routes. It can build
 * registration-ready artifacts and validate payment-shaped data, but it never
 * registers a tool, settles x402, submits a Starknet transaction, or credits a
 * balance. Coordinators must wire those effects explicitly after approval.
 */

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

export class DistributionError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

// Bounded JSON traversal: manifests are small documents, so canonicalization
// and NFC checks refuse deep, wide, or string-heavy values instead of
// recursing without limit (stack exhaustion, cyclic runtime objects, or a
// multi-megabyte canonical string feeding the pure-JS Keccak below).
export const DISTRIBUTION_JSON_MAX_DEPTH = 32;
export const DISTRIBUTION_JSON_MAX_NODES = 4_096;
export const DISTRIBUTION_JSON_MAX_STRING_CHARS = 65_536;
export const DISTRIBUTION_KECCAK_MAX_BYTES = 1_048_576;

interface JsonBudget {
  nodes: number;
  stringChars: number;
}

function chargeJsonNode(budget: JsonBudget, depth: number): void {
  if (depth > DISTRIBUTION_JSON_MAX_DEPTH) {
    throw new DistributionError("json_too_deep", "JSON nesting depth exceeds the distribution cap");
  }
  budget.nodes += 1;
  if (budget.nodes > DISTRIBUTION_JSON_MAX_NODES) {
    throw new DistributionError("json_too_large", "JSON node count exceeds the distribution cap");
  }
}

function chargeJsonString(budget: JsonBudget, value: string): void {
  budget.stringChars += value.length;
  if (budget.stringChars > DISTRIBUTION_JSON_MAX_STRING_CHARS) {
    throw new DistributionError("json_too_large", "JSON total string length exceeds the distribution cap");
  }
}

function assertJsonString(value: string): void {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        throw new DistributionError("invalid_unicode", "JSON strings must not contain lone surrogates");
      }
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      throw new DistributionError("invalid_unicode", "JSON strings must not contain lone surrogates");
    }
  }
}

/**
 * RFC 8785 JSON Canonicalization Scheme for JSON values.
 *
 * Object keys are sorted by UTF-16 code units, numbers use ECMAScript's
 * shortest round-trip serialization, and strings are NFC-normalized for
 * producer use. ERC-8257 consumers must reject non-NFC input instead of
 * silently normalizing it; `assertNfcJson` supports that verification path.
 */
export function canonicalizeJson(value: JsonValue): string {
  return canonicalizeJsonBounded(value, { nodes: 0, stringChars: 0 }, 0);
}

function canonicalizeJsonBounded(value: JsonValue, budget: JsonBudget, depth: number): string {
  chargeJsonNode(budget, depth);
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new DistributionError("invalid_number", "JCS cannot serialize non-finite numbers");
    }
    return Object.is(value, -0) ? "0" : JSON.stringify(value);
  }
  if (typeof value === "string") {
    chargeJsonString(budget, value);
    const normalized = value.normalize("NFC");
    assertJsonString(normalized);
    return JSON.stringify(normalized);
  }
  if (Array.isArray(value)) {
    if (value.length > DISTRIBUTION_JSON_MAX_NODES) {
      throw new DistributionError("json_too_large", "JSON node count exceeds the distribution cap");
    }
    return `[${value.map((entry) => canonicalizeJsonBounded(entry, budget, depth + 1)).join(",")}]`;
  }
  if (typeof value !== "object") {
    // Runtime values outside the JsonValue type (undefined, functions,
    // symbols, bigints) must fail closed, never serialize as "{}".
    throw new DistributionError("invalid_json_value", "JCS input must be a JSON value");
  }
  const keys = Object.keys(value);
  if (keys.length > DISTRIBUTION_JSON_MAX_NODES) {
    throw new DistributionError("json_too_large", "JSON node count exceeds the distribution cap");
  }
  const entries = keys
    .sort()
    .map((key) => {
      chargeJsonString(budget, key);
      const normalizedKey = key.normalize("NFC");
      assertJsonString(normalizedKey);
      return `${JSON.stringify(normalizedKey)}:${canonicalizeJsonBounded(value[key], budget, depth + 1)}`;
    });
  return `{${entries.join(",")}}`;
}

export function assertNfcJson(value: JsonValue): void {
  assertNfcJsonBounded(value, { nodes: 0, stringChars: 0 }, 0);
}

function assertNfcJsonBounded(value: JsonValue, budget: JsonBudget, depth: number): void {
  chargeJsonNode(budget, depth);
  if (value === null || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new DistributionError("invalid_number", "JSON numbers must be finite");
    }
    return;
  }
  if (typeof value === "string") {
    chargeJsonString(budget, value);
    assertJsonString(value);
    if (value !== value.normalize("NFC")) {
      throw new DistributionError("non_nfc_string", "ERC-8257 manifest strings must already be NFC-normalized");
    }
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > DISTRIBUTION_JSON_MAX_NODES) {
      throw new DistributionError("json_too_large", "JSON node count exceeds the distribution cap");
    }
    for (const entry of value) assertNfcJsonBounded(entry, budget, depth + 1);
    return;
  }
  if (typeof value !== "object") {
    throw new DistributionError("invalid_json_value", "JSON input must be a JSON value");
  }
  const entries = Object.entries(value);
  if (entries.length > DISTRIBUTION_JSON_MAX_NODES) {
    throw new DistributionError("json_too_large", "JSON node count exceeds the distribution cap");
  }
  for (const [key, entry] of entries) {
    assertNfcJsonBounded(key, budget, depth + 1);
    assertNfcJsonBounded(entry, budget, depth + 1);
  }
}

/**
 * Deep NFC-normalizes a JSON value so the object actually served is already
 * in the form the canonical hash commits to, instead of the hash silently
 * committing to a normalized variant of different served strings.
 */
function normalizeJsonValue(value: JsonValue): JsonValue {
  return normalizeJsonValueBounded(value, { nodes: 0, stringChars: 0 }, 0);
}

function normalizeJsonValueBounded(value: JsonValue, budget: JsonBudget, depth: number): JsonValue {
  chargeJsonNode(budget, depth);
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new DistributionError("invalid_number", "JSON numbers must be finite");
    }
    return value;
  }
  if (typeof value === "string") {
    chargeJsonString(budget, value);
    const normalized = value.normalize("NFC");
    assertJsonString(normalized);
    return normalized;
  }
  if (Array.isArray(value)) {
    if (value.length > DISTRIBUTION_JSON_MAX_NODES) {
      throw new DistributionError("json_too_large", "JSON node count exceeds the distribution cap");
    }
    return value.map((entry) => normalizeJsonValueBounded(entry, budget, depth + 1));
  }
  if (typeof value !== "object") {
    throw new DistributionError("invalid_json_value", "JSON input must be a JSON value");
  }
  const entries = Object.entries(value);
  if (entries.length > DISTRIBUTION_JSON_MAX_NODES) {
    throw new DistributionError("json_too_large", "JSON node count exceeds the distribution cap");
  }
  const normalized: Record<string, JsonValue> = {};
  for (const [key, entry] of entries) {
    chargeJsonString(budget, key);
    const normalizedKey = key.normalize("NFC");
    assertJsonString(normalizedKey);
    if (Object.hasOwn(normalized, normalizedKey)) {
      throw new DistributionError(
        "duplicate_normalized_key",
        `JSON object keys collide after NFC normalization: ${normalizedKey.slice(0, 128)}`,
      );
    }
    normalized[normalizedKey] = normalizeJsonValueBounded(entry, budget, depth + 1);
  }
  return normalized;
}

const KECCAK_ROUND_CONSTANTS = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an,
  0x8000000080008000n, 0x000000000000808bn, 0x0000000080000001n,
  0x8000000080008081n, 0x8000000000008009n, 0x000000000000008an,
  0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n,
  0x8000000000008003n, 0x8000000000008002n, 0x8000000000000080n,
  0x000000000000800an, 0x800000008000000an, 0x8000000080008081n,
  0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
] as const;

const KECCAK_ROTATION = [
  [0, 36, 3, 41, 18],
  [1, 44, 10, 45, 2],
  [62, 6, 43, 15, 61],
  [28, 55, 25, 21, 56],
  [27, 20, 39, 8, 14],
] as const;

const MASK_64 = (1n << 64n) - 1n;

function rotateLeft64(value: bigint, shift: number): bigint {
  if (shift === 0) return value & MASK_64;
  const amount = BigInt(shift);
  return ((value << amount) | (value >> (64n - amount))) & MASK_64;
}

function keccakF1600(state: bigint[]): void {
  for (const roundConstant of KECCAK_ROUND_CONSTANTS) {
    const column = Array.from({ length: 5 }, (_, x) =>
      state[x] ^ state[x + 5] ^ state[x + 10] ^ state[x + 15] ^ state[x + 20],
    );
    const delta = Array.from({ length: 5 }, (_, x) =>
      column[(x + 4) % 5] ^ rotateLeft64(column[(x + 1) % 5], 1),
    );
    for (let x = 0; x < 5; x += 1) {
      for (let y = 0; y < 5; y += 1) state[x + 5 * y] ^= delta[x];
    }

    const moved = new Array<bigint>(25).fill(0n);
    for (let x = 0; x < 5; x += 1) {
      for (let y = 0; y < 5; y += 1) {
        moved[y + 5 * ((2 * x + 3 * y) % 5)] = rotateLeft64(
          state[x + 5 * y],
          KECCAK_ROTATION[x][y],
        );
      }
    }

    for (let x = 0; x < 5; x += 1) {
      for (let y = 0; y < 5; y += 1) {
        state[x + 5 * y] =
          moved[x + 5 * y] ^
          (~moved[((x + 1) % 5) + 5 * y] & moved[((x + 2) % 5) + 5 * y]);
        state[x + 5 * y] &= MASK_64;
      }
    }
    state[0] ^= roundConstant;
  }
}

/** Ethereum Keccak-256, not NIST SHA3-256 and not Starknet's masked keccak. */
export function keccak256Hex(input: string | Uint8Array): string {
  // Pure-JS BigInt Keccak is for manifest-sized inputs only; refuse large
  // buffers before encoding or hashing them.
  if (typeof input === "string" && input.length > DISTRIBUTION_KECCAK_MAX_BYTES) {
    throw new DistributionError("input_too_large", "Keccak input exceeds the distribution cap");
  }
  if (input instanceof Uint8Array && input.length > DISTRIBUTION_KECCAK_MAX_BYTES) {
    throw new DistributionError("input_too_large", "Keccak input exceeds the distribution cap");
  }
  if (typeof input !== "string" && !(input instanceof Uint8Array)) {
    throw new DistributionError("invalid_input", "Keccak input must be a string or bytes");
  }
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  if (bytes.length > DISTRIBUTION_KECCAK_MAX_BYTES) {
    throw new DistributionError("input_too_large", "Keccak input exceeds the distribution cap");
  }
  const rate = 136;
  const paddedLength = Math.ceil((bytes.length + 1) / rate) * rate;
  const padded = new Uint8Array(paddedLength);
  padded.set(bytes);
  padded[bytes.length] ^= 0x01;
  padded[paddedLength - 1] ^= 0x80;

  const state = new Array<bigint>(25).fill(0n);
  for (let offset = 0; offset < padded.length; offset += rate) {
    for (let lane = 0; lane < rate / 8; lane += 1) {
      let value = 0n;
      for (let byte = 7; byte >= 0; byte -= 1) {
        value = (value << 8n) | BigInt(padded[offset + lane * 8 + byte]);
      }
      state[lane] ^= value;
    }
    keccakF1600(state);
  }

  let output = "0x";
  for (let lane = 0; lane < 4; lane += 1) {
    for (let byte = 0; byte < 8; byte += 1) {
      output += Number((state[lane] >> BigInt(byte * 8)) & 0xffn)
        .toString(16)
        .padStart(2, "0");
    }
  }
  return output;
}

export const ERC8257_PREVIEW_HASH_ALGORITHM =
  "keccak256(rfc8785-jcs, excluding io.ownerz.registration.previewHash)";

/**
 * Recomputes the preview hash from a served ERC-8257 manifest object.
 *
 * The hashed payload is the exact final served JSON — the complete
 * `io.ownerz.registration` block included — with only the `previewHash`
 * field itself removed, since a hash cannot contain itself. Non-NFC input
 * is rejected rather than normalized, per the ERC-8257 consumer rule.
 */
export function computeErc8257ManifestPreviewHash(servedManifest: JsonValue): string {
  if (!servedManifest || typeof servedManifest !== "object" || Array.isArray(servedManifest)) {
    throw new DistributionError("invalid_manifest", "ERC-8257 manifest must be a JSON object");
  }
  const registration = servedManifest["io.ownerz.registration"];
  if (!registration || typeof registration !== "object" || Array.isArray(registration)) {
    throw new DistributionError(
      "invalid_manifest",
      "ERC-8257 manifest must carry an io.ownerz.registration object",
    );
  }
  const { previewHash: _excluded, ...registrationWithoutHash } = registration;
  const hashedPayload: Record<string, JsonValue> = {
    ...servedManifest,
    "io.ownerz.registration": registrationWithoutHash,
  };
  assertNfcJson(hashedPayload);
  return keccak256Hex(canonicalizeJson(hashedPayload));
}

/** True when the embedded `previewHash` matches the exact served manifest. */
export function verifyErc8257ManifestPreviewHash(servedManifest: JsonValue): boolean {
  if (!servedManifest || typeof servedManifest !== "object" || Array.isArray(servedManifest)) {
    return false;
  }
  const registration = servedManifest["io.ownerz.registration"];
  if (!registration || typeof registration !== "object" || Array.isArray(registration)) {
    return false;
  }
  const embedded = registration.previewHash;
  if (typeof embedded !== "string" || !/^0x[0-9a-f]{64}$/.test(embedded)) return false;
  try {
    return computeErc8257ManifestPreviewHash(servedManifest) === embedded;
  } catch {
    return false;
  }
}

export function normalizeEvmAddress(address: string, field = "address"): string {
  const safeField = typeof field === "string" ? field.slice(0, 64) : "address";
  if (typeof address !== "string" || address.length > 256) {
    throw new DistributionError("invalid_evm_address", `${safeField} must be a non-zero EVM address`);
  }
  const normalized = address.trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(normalized) || /^0x0{40}$/.test(normalized)) {
    throw new DistributionError("invalid_evm_address", `${safeField} must be a non-zero EVM address`);
  }
  return normalized;
}

function normalizeHttpsOrigin(origin: string): string {
  if (typeof origin !== "string" || origin.length > 2_048) {
    throw new DistributionError("invalid_origin", "origin must be a valid HTTPS origin");
  }
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    throw new DistributionError("invalid_origin", "origin must be a valid HTTPS origin");
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) || url.username || url.password || url.search || url.hash) {
    throw new DistributionError("invalid_origin", "origin must be an HTTPS origin without credentials, query, or fragment");
  }
  if (url.pathname !== "/" && url.pathname !== "") {
    throw new DistributionError("invalid_origin", "origin must not contain a path");
  }
  return url.origin;
}

function normalizeHttpsUrl(value: string, field: string): string {
  const safeField = typeof field === "string" ? field.slice(0, 64) : "url";
  if (typeof value !== "string" || value.length > 4_096) {
    throw new DistributionError("url_too_long", `${safeField} exceeds the ERC-8257 2,048-byte URL cap`);
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new DistributionError("invalid_url", `${safeField} must be a valid HTTPS URL`);
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) || url.username || url.password) {
    throw new DistributionError("invalid_url", `${safeField} must be an HTTPS URL without credentials`);
  }
  const normalized = url.toString();
  if (normalized.length > 2048 || new TextEncoder().encode(normalized).length > 2048) {
    throw new DistributionError("url_too_long", `${safeField} exceeds the ERC-8257 2,048-byte URL cap`);
  }
  return normalized;
}

export const BASE_NETWORKS = {
  "base-sepolia": {
    key: "base-sepolia",
    chainId: 84532,
    caip2: "eip155:84532",
    legacyNetwork: "base-sepolia",
    usdcAddress: "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
    usdcName: "USDC",
    usdcVersion: "2",
    mainnet: false,
  },
  base: {
    key: "base",
    chainId: 8453,
    caip2: "eip155:8453",
    legacyNetwork: "base",
    usdcAddress: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    usdcName: "USD Coin",
    usdcVersion: "2",
    mainnet: true,
  },
} as const;

export type BaseNetworkKey = keyof typeof BASE_NETWORKS;

function baseNetwork(key: BaseNetworkKey) {
  if (typeof key !== "string" || !Object.hasOwn(BASE_NETWORKS, key)) {
    throw new DistributionError("invalid_network", "network must be a supported Base network");
  }
  return BASE_NETWORKS[key];
}

/** Tool-manifest field bounds shared by the ERC-8257 builders below. */
function assertBoundedTool(tool: ToolManifest): void {
  if (!tool || typeof tool !== "object") {
    throw new DistributionError("invalid_tool", "tool manifest must be an object");
  }
  if (typeof tool.id !== "string" || !/^[a-z][a-z0-9_]{0,63}$/.test(tool.id)) {
    throw new DistributionError("invalid_tool", "tool id is invalid");
  }
  const bounded = (value: unknown, field: string, maxChars: number) => {
    if (typeof value !== "string" || value.length > maxChars) {
      throw new DistributionError("invalid_tool", `tool ${field} exceeds its manifest cap`);
    }
  };
  bounded(tool.title, "title", 256);
  bounded(tool.description, "description", 2_048);
  bounded(tool.variableUnit, "variableUnit", 256);
  if (tool.priceLabel !== undefined) bounded(tool.priceLabel, "priceLabel", 256);
  bounded(tool.privacyLevel, "privacyLevel", 64);
  bounded(tool.contentAccess, "contentAccess", 64);
  bounded(tool.retention, "retention", 64);
  bounded(tool.transport, "transport", 64);
  for (const [field, value] of [
    ["baseCredits", tool.baseCredits],
    ["variableCredits", tool.variableCredits],
    ["baseUsdReference", tool.baseUsdReference],
    ["variableUsdReference", tool.variableUsdReference],
  ] as const) {
    if (value !== undefined && (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1_000_000)) {
      throw new DistributionError("invalid_tool", `tool ${field} is out of range`);
    }
  }
  for (const [field, schema] of [["input", tool.input], ["output", tool.output]] as const) {
    if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
      throw new DistributionError("invalid_tool", `tool ${field} schema must be an object`);
    }
    const entries = Object.entries(schema);
    if (entries.length > 64) {
      throw new DistributionError("invalid_tool", `tool ${field} schema exceeds 64 entries`);
    }
    for (const [key, description] of entries) {
      if (!/^[A-Za-z][A-Za-z0-9_.-]{0,127}$/.test(key)) {
        throw new DistributionError("invalid_tool", `tool ${field} schema has an invalid field name`);
      }
      bounded(description, `${field}.${key}`, 2_048);
    }
  }
}

export interface X402PricingConfig {
  network: BaseNetworkKey;
  /** Fixed atomic USDC amount per invocation, as a decimal string. */
  amountAtomic: string;
  payTo?: string;
  maxTimeoutSeconds?: number;
  /** Required before any mainnet challenge can be built. */
  mainnetApproved?: boolean;
}

export interface Erc8257ManifestConfig {
  origin: string;
  version?: string;
  creatorAddress?: string;
  imageUrl?: string;
  featuredImageUrl?: string;
  imagesApproved?: boolean;
  termsUrl?: string;
  supportUrl?: string;
  accessPredicate?: string;
  accessDecision?: "open" | "predicate";
  pricingMode?: "prepaid_credits" | "x402_fixed";
  /** Set only after verifying the target registry/indexer accepts this model. */
  registryAcceptsPrepaidCredits?: boolean;
  /** Starknet Cairo registry mode: creator/registry are Starknet
   * ContractAddresses (felt252), not EVM addresses. This is the
   * documented ERC-8257-to-Cairo deviation; no EVM creator is faked. */
  starknet?: {
    creators: { sepolia: string; mainnet: string };
    registries: { sepolia: string | null; mainnet: string | null };
    mainnetStatus: string;
  };
  x402?: X402PricingConfig;
}

export interface Erc8257ManifestBuild {
  /**
   * The exact final manifest object to serve as JSON, including the complete
   * `io.ownerz.registration` block and its `previewHash`. Routes must serve
   * this object verbatim; adding or replacing fields after the build would
   * invalidate the hash.
   */
  manifest: Record<string, JsonValue>;
  /**
   * RFC 8785 canonical JSON of the final served manifest with only
   * `io.ownerz.registration.previewHash` removed. A hash cannot contain
   * itself, so that single field is the defined exclusion; every other
   * served field, including the rest of the registration block, is hashed.
   */
  canonicalJson: string;
  /**
   * Keccak-256 of the JCS form of the FULL served manifest (previewHash
   * included): the value registerTool must commit onchain. It differs
   * from previewHash, which excludes itself; registering previewHash
   * would fail every consumer hash check.
   */
  manifestHash: string;
  /** Embedded self-excluding preview hash; NOT the onchain commitment. */
  previewHash: string;
  metadataUri: string;
  registrationReady: boolean;
  blockers: string[];
}

function toolSchemas(tool: ToolManifest): { inputs: Record<string, JsonValue>; outputs: Record<string, JsonValue> } {
  const stringProperty = (description: string): Record<string, JsonValue> => ({
    type: "string",
    description,
  });
  switch (tool.id) {
    case "pdf_to_text":
      return {
        inputs: {
          type: "object",
          additionalProperties: false,
          properties: { pdf_base64: stringProperty("Base64-encoded PDF, maximum 5 MB") },
          required: ["pdf_base64"],
        },
        outputs: {
          type: "object",
          properties: {
            text: stringProperty("Extracted text"),
            pages: { type: "integer", minimum: 0 },
          },
          required: ["text", "pages"],
        },
      };
    case "text_to_pdf":
      return {
        inputs: {
          type: "object",
          additionalProperties: false,
          properties: {
            text: stringProperty("Plain text, maximum 100,000 characters"),
            title: stringProperty("Optional PDF title"),
          },
          required: ["text"],
        },
        outputs: {
          type: "object",
          properties: { pdf_base64: stringProperty("Base64-encoded PDF") },
          required: ["pdf_base64"],
        },
      };
    case "redact_pii":
      return {
        inputs: {
          type: "object",
          additionalProperties: false,
          properties: { text: stringProperty("Plain text, maximum 100,000 characters") },
          required: ["text"],
        },
        outputs: {
          type: "object",
          properties: {
            text: stringProperty("Redacted text"),
            redactions: {
              type: "object",
              additionalProperties: { type: "integer", minimum: 0 },
            },
          },
          required: ["text", "redactions"],
        },
      };
    case "summarize":
      return {
        inputs: {
          type: "object",
          additionalProperties: false,
          properties: {
            text: stringProperty("Plain text, maximum 100,000 characters"),
            sentences: { type: "integer", minimum: 1, maximum: 12, default: 5 },
          },
          required: ["text"],
        },
        outputs: {
          type: "object",
          properties: { summary: stringProperty("Extractive summary") },
          required: ["summary"],
        },
      };
    case "get_balance":
      return {
        inputs: { type: "object", additionalProperties: false, properties: {} },
        outputs: {
          type: "object",
          properties: {
            network: { type: "string", enum: ["starknet-sepolia", "starknet-mainnet"] },
            available_credits: { type: "integer", minimum: 0 },
            reserved_credits: { type: "integer", minimum: 0 },
            spent_credits: { type: "integer", minimum: 0 },
          },
          required: ["network", "available_credits", "reserved_credits", "spent_credits"],
        },
      };
    default:
      return {
        inputs: {
          type: "object",
          properties: Object.fromEntries(
            Object.entries(tool.input).map(([key, description]) => [key, stringProperty(description)]),
          ),
        },
        outputs: {
          type: "object",
          properties: Object.fromEntries(
            Object.entries(tool.output).map(([key, description]) => [key, stringProperty(description)]),
          ),
        },
      };
  }
}

function validateAtomicAmount(amount: string): string {
  if (typeof amount !== "string" || amount.length > 78 || !/^(0|[1-9][0-9]*)$/.test(amount)) {
    throw new DistributionError("invalid_amount", "amount must be a canonical uint256 decimal string");
  }
  if (BigInt(amount) >= 1n << 256n) {
    throw new DistributionError("invalid_amount", "amount exceeds uint256");
  }
  return amount;
}

export function buildErc8257Manifest(
  tool: ToolManifest,
  config: Erc8257ManifestConfig,
): Erc8257ManifestBuild {
  assertBoundedTool(tool);
  if (!config || typeof config !== "object") {
    throw new DistributionError("invalid_config", "manifest config must be an object");
  }
  if (config.version !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/.test(config.version)) {
    throw new DistributionError("invalid_version", "version must be a bounded version string");
  }
  const origin = normalizeHttpsOrigin(config.origin);
  const slug = tool.id.replaceAll("_", "-");
  const metadataUri = `${origin}/.well-known/ai-tool/${slug}.json`;
  const blockers: string[] = [];
  if (origin.startsWith("http://")) blockers.push("public_https_origin_required_for_registration");
  if (tool.execution === "local" && !config.starknet) blockers.push("local_tool_not_hosted_for_registry_execution");
  const schemas = toolSchemas(tool);

  const manifest: Record<string, JsonValue> = {
    type: "https://ercs.ethereum.org/ERCS/erc-8257#tool-manifest-v1",
    name: `Ownerz ${tool.title}`.normalize("NFC"),
    description: tool.description.normalize("NFC"),
    endpoint: tool.execution === "local" ? "local://ownerz-private-brain" : `${origin}/api/tools/${tool.id}`,
    inputs: schemas.inputs,
    outputs: schemas.outputs,
    version: config.version ?? "0.6.2",
    tags: ["ai", "documents", "privacy", "security", slug],
    verifiability: {
      tier: "self-attested",
      execution: "standard",
      dataRetention: tool.execution === "local" ? "ephemeral" : "metadata-only",
      description: tool.execution === "local"
        ? "Local agent over a user-owned vault, including a Proton Drive folder downloaded or synced by the user under their own account. The hosted Ownerz service receives no Proton session, keys, or Drive access. Semantic embeddings and reranking are premium-gated and not live."
        : "Sandbox tools may process ephemeral plaintext on standard infrastructure. Results are encrypted at rest for up to one hour; content-free job metadata and signed receipts are retained. This is not end-to-end encrypted execution.",
    },
    "io.ownerz.access": tool.execution === "local" ? {
      type: "local",
      agent: "context-agent/bin/ownerz-context.mjs",
      protonDrive: "bring your own account via official Drive CLI or manual download",
      mcpCatalog: `${origin}/mcp`,
    } : {
      type: "bearer",
      trial: `${origin}/api/trial-key`, trial_requires: "wallet-verified account", initialGrants: "Sepolia 100 welcome + 25 trial = 125; mainnet 25 trial expiring 30 days after grant; purchased credits do not expire",
      fullKey: "Starknet wallet SNIP-12 challenge",
      mcpEndpoint: `${origin}/mcp`,
    },
    "io.ownerz.privacy": {
      privacyLevel: tool.privacyLevel,
      contentAccess: tool.contentAccess,
      retention: tool.retention,
      transport: tool.transport,
      receipt: tool.execution === "local" ? "local execution; no hosted receipt" : "Ed25519 signed and content-free",
      execution: tool.execution ?? "hosted",
      claim: "PQC-ready by layer; no full post-quantum claim",
    },
    "io.ownerz.pricing": {
      model: tool.execution === "local" ? "free-local-keyword-tier; premium-semantic-gated-not-live" : "prepaid-credits-variable-by-input",
      baseCredits: tool.baseCredits,
      variableCredits: tool.variableCredits,
      variableUnit: tool.variableUnit,
      quoteBeforeCharge: true,
      creditsPerUsdc: 100,
      usdPerCredit: 0.01,
      baseUsdReference: tool.baseUsdReference ?? tool.baseCredits / 100,
      variableUsdReference: tool.variableUsdReference ?? tool.variableCredits / 100,
      priceLabel: tool.priceLabel ?? "",
      marginalCost: tool.marginal_cost ?? null,
      networks: tool.networks ?? [],
      mainnetOnlyModes: tool.mainnet_only_modes ?? [],
      costNote: tool.cost_note ?? null,
      paymentDestination: "Ownerz Checkout escrow contract 0x07a61d5eedf531733ec4dee406c2b33b2f27b131d39efc60baee02878b3dff2d on Starknet Sepolia. Never pay a personal wallet; the escrow beneficiary is server-side only. ERC-8257 creator/payTo is a separate EVM address.",
    },
  };

  if (config.creatorAddress) {
    manifest.creatorAddress = normalizeEvmAddress(config.creatorAddress, "creatorAddress");
  } else if (!config.starknet) {
    blockers.push("creator_address_pending_ethan_approval");
  }

  const imageUrl = normalizeHttpsUrl(
    config.imageUrl ?? `${origin}/public/ownerz-erc-icon.png`,
    "imageUrl",
  );
  const featuredImageUrl = normalizeHttpsUrl(
    config.featuredImageUrl ?? `${origin}/public/ownerz-erc-featured.png`,
    "featuredImageUrl",
  );
  manifest.image = imageUrl;
  manifest.featuredImage = featuredImageUrl;
  if (!config.imagesApproved && !config.starknet) blockers.push("original_asset_images_pending_ethan_visual_approval");

  if (config.termsUrl) {
    manifest["io.ownerz.terms"] = normalizeHttpsUrl(config.termsUrl, "termsUrl");
  } else {
    blockers.push("public_terms_pending");
  }
  if (config.supportUrl) {
    manifest["io.ownerz.support"] = normalizeHttpsUrl(config.supportUrl, "supportUrl");
  } else {
    blockers.push("support_contact_pending");
  }

  if (!config.accessDecision) {
    blockers.push("access_predicate_decision_pending");
  } else if (config.accessDecision === "predicate") {
    if (!config.accessPredicate) {
      blockers.push("access_predicate_address_pending");
    } else {
      manifest["io.ownerz.accessPredicate"] = normalizeEvmAddress(
        config.accessPredicate,
        "accessPredicate",
      );
    }
  }

  if (config.pricingMode === "x402_fixed") {
    if (!config.x402) {
      blockers.push("x402_pricing_config_pending");
    } else {
      const network = baseNetwork(config.x402.network);
      const amount = validateAtomicAmount(config.x402.amountAtomic);
      if (amount === "0") blockers.push("x402_fixed_price_must_be_positive");
      if (network.mainnet && !config.x402.mainnetApproved) {
        blockers.push("x402_mainnet_not_approved");
      }
      if (!config.x402.payTo) {
        blockers.push("x402_pay_to_pending_ethan_approval");
      } else if (amount !== "0" && (!network.mainnet || config.x402.mainnetApproved)) {
        const payTo = normalizeEvmAddress(config.x402.payTo, "x402.payTo");
        manifest.pricing = [
          {
            amount,
            asset: `${network.caip2}/erc20:${network.usdcAddress}`,
            recipient: `${network.caip2}:${payTo}`,
            protocol: "x402",
          },
        ];
      }
    }
  } else if (config.pricingMode === "prepaid_credits") {
    if (!config.registryAcceptsPrepaidCredits) {
      blockers.push("prepaid_credit_pricing_not_verified_with_registry");
    }
  } else {
    blockers.push("pricing_model_decision_pending");
  }

  // The complete final registration block is part of the manifest before
  // hashing. Only `previewHash` itself is added afterwards, and it is the
  // single field excluded from its own hash (see
  // computeErc8257ManifestPreviewHash). Nothing may be added to or replaced
  // in the served JSON after this build.
  const registrationReady = blockers.length === 0;
  manifest["io.ownerz.registration"] = config.starknet ? {
    status: "starknet_cairo_registry",
    registrationReady: true,
    standardMapping: "ERC-8257 semantics mapped to Starknet Cairo: creator/accessPredicate are ContractAddress felt252, metadataUri/endpoint are ByteArray (2048-byte cap), manifestHash is the full keccak256 bytes32 stored as u256 low/high, pricingMode is a bounded hint and the manifest remains pricing source of truth. Deviation: ERC-8257 specifies EVM address/bytes32 types; no EVM creator address is claimed.",
    starknetCreators: { ...config.starknet.creators },
    starknetRegistries: { ...config.starknet.registries },
    mainnetStatus: config.starknet.mainnetStatus,
    pricingMode: tool.baseCredits === 0 ? "free" : "prepaid_credits",
    accessPredicate: "0x0000000000000000000000000000000000000000000000000000000000000000",
    blockers: [],
    metadataUri,
    previewHashAlgorithm: ERC8257_PREVIEW_HASH_ALGORITHM,
  } : {
    status: registrationReady ? "ready_not_registered" : "pre-registration",
    registrationReady,
    creatorAddress: config.creatorAddress
      ? normalizeEvmAddress(config.creatorAddress, "creatorAddress")
      : "PENDING_ETHAN_APPROVAL",
    blockers: [...blockers],
    metadataUri,
    previewHashAlgorithm: ERC8257_PREVIEW_HASH_ALGORITHM,
  };

  const servedManifest = normalizeJsonValue(manifest) as Record<string, JsonValue>;
  const canonicalJson = canonicalizeJson(servedManifest);
  const previewHash = keccak256Hex(canonicalJson);
  const registration = servedManifest["io.ownerz.registration"] as Record<string, JsonValue>;
  registration.previewHash = previewHash;
  const manifestHash = keccak256Hex(canonicalizeJson(servedManifest));

  return {
    manifest: servedManifest,
    canonicalJson,
    manifestHash,
    previewHash,
    metadataUri,
    registrationReady,
    blockers,
  };
}

export interface X402ChallengeConfig extends X402PricingConfig {
  enabled: boolean;
  resourceUrl: string;
  description: string;
  mimeType?: string;
}

export interface X402PaymentRequirements {
  scheme: "exact";
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra: { name: string; version: string };
}

export interface X402Challenge {
  x402Version: 2;
  error: string;
  resource: { url: string; description: string; mimeType: string };
  accepts: X402PaymentRequirements[];
}

export function buildX402Challenge(config: X402ChallengeConfig): X402Challenge {
  if (!config || typeof config !== "object") {
    throw new DistributionError("invalid_config", "x402 challenge config must be an object");
  }
  if (!config.enabled) {
    throw new DistributionError("x402_disabled", "x402 is not enabled for Ownerz");
  }
  const network = baseNetwork(config.network);
  if (network.mainnet && !config.mainnetApproved) {
    throw new DistributionError("x402_mainnet_not_approved", "Base mainnet x402 requires explicit approval");
  }
  if (typeof config.description !== "string" || config.description.length > 1_024) {
    throw new DistributionError("invalid_description", "description exceeds the x402 challenge cap");
  }
  if (
    config.mimeType !== undefined &&
    (typeof config.mimeType !== "string" ||
      config.mimeType.length > 128 ||
      !/^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+(?:;\s*[A-Za-z0-9!#$&^_.+-]+=[A-Za-z0-9!#$&^_.+-]+)?$/.test(config.mimeType))
  ) {
    throw new DistributionError("invalid_mime_type", "mimeType must be a bounded media type");
  }
  if (!config.payTo) {
    throw new DistributionError("x402_pay_to_missing", "x402 payTo address is not configured");
  }
  const amount = validateAtomicAmount(config.amountAtomic);
  if (amount === "0") {
    throw new DistributionError("invalid_amount", "x402 fixed price must be positive");
  }
  const timeout = config.maxTimeoutSeconds ?? 300;
  if (!Number.isInteger(timeout) || timeout < 30 || timeout > 3600) {
    throw new DistributionError("invalid_timeout", "maxTimeoutSeconds must be an integer from 30 to 3600");
  }
  return {
    x402Version: 2,
    error: "Payment required",
    resource: {
      url: normalizeHttpsUrl(config.resourceUrl, "resourceUrl"),
      description: config.description.normalize("NFC"),
      mimeType: config.mimeType ?? "application/json",
    },
    accepts: [
      {
        scheme: "exact",
        network: network.caip2,
        amount,
        asset: network.usdcAddress,
        payTo: normalizeEvmAddress(config.payTo, "payTo"),
        maxTimeoutSeconds: timeout,
        extra: { name: network.usdcName, version: network.usdcVersion },
      },
    ],
  };
}

export interface X402Authorization {
  from: string;
  to: string;
  value: string;
  validAfter: string;
  validBefore: string;
  nonce: string;
}

export interface X402PaymentPayload {
  x402Version: number;
  accepted?: Partial<X402PaymentRequirements>;
  payload?: {
    signature?: string;
    authorization?: Partial<X402Authorization>;
  };
}

export interface X402FacilitatorVerifier {
  verify(input: {
    paymentPayload: X402PaymentPayload;
    paymentRequirements: X402PaymentRequirements;
  }): Promise<{ isValid: boolean; payer?: string; invalidReason?: string }>;
}

export interface X402VerificationResult {
  status: "structurally_valid_not_settled" | "facilitator_verified_not_settled";
  payer: string;
  replayKey: string;
  settlement: "not_attempted";
}

/**
 * Structural x402 verification plus an optional injected facilitator check.
 * This function intentionally has no settlement method. A coordinator must add
 * settlement only after pricing, payTo, facilitator, replay storage, refunds,
 * and mainnet approval are settled.
 */
export async function verifyX402Payload(
  challenge: X402Challenge,
  payload: X402PaymentPayload,
  options: {
    nowSeconds?: number;
    facilitator?: X402FacilitatorVerifier;
  } = {},
): Promise<X402VerificationResult> {
  if (!challenge || typeof challenge !== "object" || !Array.isArray(challenge.accepts) || challenge.accepts.length > 16) {
    throw new DistributionError("x402_challenge_invalid", "x402 challenge has no accepted payment option");
  }
  const requirements = challenge.accepts[0];
  if (!requirements || typeof requirements !== "object") throw new DistributionError("x402_challenge_invalid", "x402 challenge has no accepted payment option");
  // The issued challenge is re-validated, not trusted: a tampered timeout
  // or recipient must not widen the authorization window checked below.
  if (
    requirements.scheme !== "exact" ||
    typeof requirements.network !== "string" || requirements.network.length > 64 ||
    !Number.isInteger(requirements.maxTimeoutSeconds) ||
    requirements.maxTimeoutSeconds < 30 || requirements.maxTimeoutSeconds > 3600
  ) {
    throw new DistributionError("x402_challenge_invalid", "x402 challenge requirements are out of range");
  }
  validateAtomicAmount(requirements.amount);
  if (requirements.amount === "0") {
    throw new DistributionError("x402_challenge_invalid", "x402 challenge amount must be positive");
  }
  const requiredAsset = normalizeEvmAddress(requirements.asset, "challenge.asset");
  const requiredPayTo = normalizeEvmAddress(requirements.payTo, "challenge.payTo");
  if (!payload || typeof payload !== "object" || payload.x402Version !== 2) {
    throw new DistributionError("x402_version_unsupported", "Only x402 version 2 payloads are accepted by this adapter");
  }
  const accepted = payload.accepted;
  const boundedLower = (value: unknown): string =>
    typeof value === "string" && value.length <= 256 ? value.toLowerCase() : "";
  if (
    !accepted || typeof accepted !== "object" ||
    accepted.scheme !== requirements.scheme ||
    accepted.network !== requirements.network ||
    accepted.amount !== requirements.amount ||
    boundedLower(accepted.asset) !== requiredAsset ||
    boundedLower(accepted.payTo) !== requiredPayTo
  ) {
    throw new DistributionError("x402_requirements_mismatch", "Payment payload does not match the issued challenge");
  }

  const authorization = payload.payload?.authorization;
  const signature = payload.payload?.signature;
  if (
    !authorization || typeof authorization !== "object" ||
    typeof signature !== "string" || signature.length !== 132 ||
    !/^0x[0-9a-fA-F]{130}$/.test(signature)
  ) {
    throw new DistributionError("x402_payload_invalid", "Payment payload must contain an EIP-3009 authorization and 65-byte signature");
  }
  const from = normalizeEvmAddress(authorization.from ?? "", "authorization.from");
  const to = normalizeEvmAddress(authorization.to ?? "", "authorization.to");
  const value = validateAtomicAmount(authorization.value ?? "");
  const validAfter = validateAtomicAmount(authorization.validAfter ?? "");
  const validBefore = validateAtomicAmount(authorization.validBefore ?? "");
  const nonce = typeof authorization.nonce === "string" && authorization.nonce.length === 66
    ? authorization.nonce.toLowerCase()
    : "";
  if (to !== requiredPayTo || value !== requirements.amount) {
    throw new DistributionError("x402_authorization_mismatch", "Authorization recipient or value does not match the challenge");
  }
  if (!/^0x[0-9a-f]{64}$/.test(nonce) || /^0x0{64}$/.test(nonce)) {
    throw new DistributionError("x402_nonce_invalid", "Authorization nonce must be a non-zero 32-byte value");
  }
  const nowInput = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (!Number.isInteger(nowInput) || nowInput < 0 || nowInput > 253_402_300_799) {
    throw new DistributionError("invalid_time", "nowSeconds must be a bounded Unix timestamp");
  }
  const nowSeconds = BigInt(nowInput);
  if (BigInt(validAfter) > nowSeconds || BigInt(validBefore) <= nowSeconds) {
    throw new DistributionError("x402_authorization_expired", "Authorization is not currently valid");
  }
  if (BigInt(validBefore) - nowSeconds > BigInt(requirements.maxTimeoutSeconds + 60)) {
    throw new DistributionError("x402_authorization_window_too_long", "Authorization validity window exceeds the challenge timeout");
  }

  const replayKey = keccak256Hex(
    canonicalizeJson({
      network: requirements.network,
      asset: requiredAsset,
      from,
      to,
      value,
      validAfter,
      validBefore,
      nonce,
    }),
  );

  if (!options.facilitator) {
    return {
      status: "structurally_valid_not_settled",
      payer: from,
      replayKey,
      settlement: "not_attempted",
    };
  }
  const verified = await options.facilitator.verify({
    paymentPayload: payload,
    paymentRequirements: requirements,
  });
  if (!verified || typeof verified !== "object" || !verified.isValid) {
    const reason = verified && typeof verified.invalidReason === "string" && verified.invalidReason
      ? verified.invalidReason.slice(0, 512)
      : "Facilitator rejected the payment payload";
    throw new DistributionError("x402_facilitator_rejected", reason);
  }
  if (verified.payer && boundedLower(verified.payer) !== from) {
    throw new DistributionError("x402_payer_mismatch", "Facilitator payer does not match authorization.from");
  }
  return {
    status: "facilitator_verified_not_settled",
    payer: from,
    replayKey,
    settlement: "not_attempted",
  };
}

export type Strk20TopupStatus =
  | "awaiting_wallet"
  | "submitted"
  | "note_detected"
  | "reconciling"
  | "credited"
  | "expired"
  | "failed"
  | "manual_review"
  | "refund_required";

export interface Strk20TopupIntent {
  id: string;
  accountId: string;
  credits: number;
  amountMicroUsdc: string;
  tokenAddress: string;
  checkoutContractAddress: string;
  /** Hash/commitment binding the private payment to this intent; never a viewing key. */
  orderCommitment: string;
  status: Strk20TopupStatus;
  createdAt: number;
  expiresAt: number;
  txHash?: string;
  noteReferenceHash?: string;
  creditedAt?: number;
}

export interface Strk20IncomingNote {
  tokenAddress: string;
  checkoutContractAddress: string;
  amountMicroUsdc: string;
  orderCommitment?: string;
  detectedAt: number;
  /** Hash of the checkout-side note reference. Raw viewing material must never be stored. */
  noteReferenceHash: string;
  txHash?: string;
}

const STRK20_TRANSITIONS: Record<Strk20TopupStatus, Strk20TopupStatus[]> = {
  awaiting_wallet: ["submitted", "note_detected", "expired", "failed", "manual_review"],
  submitted: ["note_detected", "expired", "failed", "manual_review"],
  note_detected: ["reconciling", "manual_review", "failed"],
  reconciling: ["credited", "manual_review", "refund_required", "failed"],
  credited: [],
  expired: ["manual_review", "refund_required"],
  failed: ["manual_review"],
  manual_review: ["reconciling", "credited", "refund_required", "failed"],
  refund_required: ["manual_review"],
};

export const DISTRIBUTION_MAX_STRK20_INTENTS = 1_000;

function boundedId(value: unknown, field: string): string {
  if (
    typeof value !== "string" || value.length < 1 || value.length > 128 ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    throw new DistributionError("invalid_id", `${field} must be a bounded identifier`);
  }
  return value;
}

function boundedTimestamp(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 253_402_300_799) {
    throw new DistributionError("invalid_time", `${field} must be a bounded Unix timestamp`);
  }
  return value;
}

function boundedHash32(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length !== 66 || !/^0x[0-9a-fA-F]{64}$/.test(value)) {
    throw new DistributionError("invalid_hash", `${field} must be a 32-byte hex hash`);
  }
  return value.toLowerCase();
}

function boundedTxHash(value: unknown, field: string): string {
  // Starknet transaction hashes are felts: leading zero nibbles may be
  // trimmed, so accept 1-64 hex digits and keep the value verbatim.
  if (typeof value !== "string" || value.length > 66 || !/^0x[0-9a-fA-F]{1,64}$/.test(value)) {
    throw new DistributionError("invalid_hash", `${field} must be a bounded hex transaction hash`);
  }
  return value;
}

export function transitionStrk20Topup(
  intent: Strk20TopupIntent,
  nextStatus: Strk20TopupStatus,
  patch: Partial<Pick<Strk20TopupIntent, "txHash" | "noteReferenceHash" | "creditedAt">> = {},
): Strk20TopupIntent {
  if (!intent || typeof intent !== "object" || !Object.hasOwn(STRK20_TRANSITIONS, intent.status)) {
    throw new DistributionError("invalid_strk20_transition", "STRK20 top-up status is invalid");
  }
  if (typeof nextStatus !== "string" || !Object.hasOwn(STRK20_TRANSITIONS, nextStatus)) {
    throw new DistributionError("invalid_strk20_transition", "STRK20 top-up next status is invalid");
  }
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    throw new DistributionError("invalid_strk20_patch", "STRK20 top-up patch must be an object");
  }
  // Only the three patchable fields are copied: a runtime patch carrying
  // id, accountId, amount, or status keys must never overwrite the intent.
  const boundedPatch: Partial<Pick<Strk20TopupIntent, "txHash" | "noteReferenceHash" | "creditedAt">> = {};
  if (patch.txHash !== undefined) boundedPatch.txHash = boundedTxHash(patch.txHash, "txHash");
  if (patch.noteReferenceHash !== undefined) {
    boundedPatch.noteReferenceHash = boundedHash32(patch.noteReferenceHash, "noteReferenceHash");
  }
  if (patch.creditedAt !== undefined) boundedPatch.creditedAt = boundedTimestamp(patch.creditedAt, "creditedAt");
  if (intent.status === nextStatus) return { ...intent, ...boundedPatch };
  if (!STRK20_TRANSITIONS[intent.status].includes(nextStatus)) {
    throw new DistributionError(
      "invalid_strk20_transition",
      `STRK20 top-up cannot move from ${intent.status} to ${nextStatus}`,
    );
  }
  return { ...intent, ...boundedPatch, status: nextStatus };
}

function normalizeStarknetAddress(address: string, field: string): string {
  const safeField = typeof field === "string" ? field.slice(0, 64) : "address";
  if (typeof address !== "string" || address.length > 256) {
    throw new DistributionError("invalid_starknet_address", `${safeField} must be a non-zero Starknet address`);
  }
  const normalized = address.trim().toLowerCase();
  if (!/^0x[0-9a-f]{1,64}$/.test(normalized) || /^0x0+$/.test(normalized)) {
    throw new DistributionError("invalid_starknet_address", `${safeField} must be a non-zero Starknet address`);
  }
  return `0x${normalized.slice(2).padStart(64, "0")}`;
}

export function createStrk20TopupIntent(input: {
  id: string;
  accountId: string;
  credits: number;
  amountMicroUsdc: string;
  tokenAddress: string;
  checkoutContractAddress: string;
  orderCommitment: string;
  nowSeconds: number;
  ttlSeconds?: number;
}): Strk20TopupIntent {
  if (!input || typeof input !== "object") {
    throw new DistributionError("invalid_intent", "STRK20 top-up intent must be an object");
  }
  const id = boundedId(input.id, "id");
  const accountId = boundedId(input.accountId, "accountId");
  const nowSeconds = boundedTimestamp(input.nowSeconds, "nowSeconds");
  if (!Number.isInteger(input.credits) || input.credits < 100 || input.credits > 100_000) {
    throw new DistributionError("invalid_credits", "credits must be an integer between 100 and 100,000");
  }
  const amount = validateAtomicAmount(input.amountMicroUsdc);
  if (amount === "0") throw new DistributionError("invalid_amount", "STRK20 top-up amount must be positive");
  const orderCommitment = boundedHash32(input.orderCommitment, "orderCommitment");
  const ttl = input.ttlSeconds ?? 1800;
  if (!Number.isInteger(ttl) || ttl < 300 || ttl > 86_400) {
    throw new DistributionError("invalid_ttl", "ttlSeconds must be an integer from 300 to 86400");
  }
  return {
    id,
    accountId,
    credits: input.credits,
    amountMicroUsdc: amount,
    tokenAddress: normalizeStarknetAddress(input.tokenAddress, "tokenAddress"),
    checkoutContractAddress: normalizeStarknetAddress(input.checkoutContractAddress, "checkoutContractAddress"),
    orderCommitment,
    status: "awaiting_wallet",
    createdAt: nowSeconds,
    expiresAt: nowSeconds + ttl,
  };
}

export interface Strk20Reconciliation {
  outcome: "matched" | "no_match" | "ambiguous" | "expired_match";
  intent?: Strk20TopupIntent;
  candidateIntentIds: string[];
  /** Stable exactly-once key for the ledger when outcome is matched. */
  creditReference?: string;
}

/**
 * Reconciles checkout-detected private notes to intents without requesting a
 * buyer's viewing key. Exact commitment matches win. Amount-only matches are
 * accepted only when unique; ambiguity always goes to manual review.
 */
export function reconcileStrk20Note(
  intents: Strk20TopupIntent[],
  note: Strk20IncomingNote,
): Strk20Reconciliation {
  // Fail closed past the cap instead of scanning a prefix and silently
  // missing the matching intent (or crediting an amount-only match).
  if (!Array.isArray(intents) || intents.length > DISTRIBUTION_MAX_STRK20_INTENTS) {
    throw new DistributionError("too_many_intents", "STRK20 reconciliation candidate set exceeds its cap");
  }
  if (!note || typeof note !== "object") {
    throw new DistributionError("invalid_note", "STRK20 incoming note must be an object");
  }
  const token = normalizeStarknetAddress(note.tokenAddress, "note.tokenAddress");
  const checkout = normalizeStarknetAddress(note.checkoutContractAddress, "note.checkoutContractAddress");
  const amount = validateAtomicAmount(note.amountMicroUsdc);
  const noteReferenceHash = boundedHash32(note.noteReferenceHash, "noteReferenceHash");
  const detectedAt = boundedTimestamp(note.detectedAt, "note.detectedAt");
  if (note.txHash !== undefined) boundedTxHash(note.txHash, "note.txHash");
  // A malformed commitment must not degrade into an amount-only match.
  const orderCommitment = note.orderCommitment === undefined
    ? undefined
    : boundedHash32(note.orderCommitment, "note.orderCommitment");
  for (const intent of intents) {
    if (
      !intent || typeof intent !== "object" ||
      typeof intent.id !== "string" || intent.id.length < 1 || intent.id.length > 128 ||
      !Object.hasOwn(STRK20_TRANSITIONS, intent.status) ||
      typeof intent.tokenAddress !== "string" || intent.tokenAddress.length > 256 ||
      typeof intent.checkoutContractAddress !== "string" || intent.checkoutContractAddress.length > 256 ||
      typeof intent.amountMicroUsdc !== "string" || intent.amountMicroUsdc.length > 78 ||
      typeof intent.orderCommitment !== "string" || intent.orderCommitment.length > 66 ||
      !Number.isFinite(intent.createdAt) || !Number.isFinite(intent.expiresAt)
    ) {
      throw new DistributionError("invalid_intent", "STRK20 reconciliation intent is malformed");
    }
  }

  const eligible = intents.filter(
    (intent) =>
      !["credited", "failed", "refund_required"].includes(intent.status) &&
      intent.tokenAddress === token &&
      intent.checkoutContractAddress === checkout &&
      intent.amountMicroUsdc === amount &&
      detectedAt >= intent.createdAt - 300,
  );
  const commitmentMatches = orderCommitment
    ? eligible.filter((intent) => intent.orderCommitment.toLowerCase() === orderCommitment)
    : [];
  const candidates = commitmentMatches.length ? commitmentMatches : eligible;

  if (!candidates.length) return { outcome: "no_match", candidateIntentIds: [] };
  if (candidates.length > 1) {
    return {
      outcome: "ambiguous",
      candidateIntentIds: candidates.map((intent) => intent.id),
    };
  }
  const intent = candidates[0];
  if (detectedAt > intent.expiresAt) {
    return {
      outcome: "expired_match",
      intent,
      candidateIntentIds: [intent.id],
    };
  }
  return {
    outcome: "matched",
    intent,
    candidateIntentIds: [intent.id],
    creditReference: `strk20:${intent.id}:${noteReferenceHash}`,
  };
}

export const WALLET_UX_REQUIREMENTS = [
  {
    id: "wallet-choice",
    requirement: "Let the user choose among detected Starknet wallets; never silently use the first wallet.",
    acceptance: "Ready, Xverse, and Braavos states are distinguishable, with STRK20 capability shown separately.",
  },
  {
    id: "network-guard",
    requirement: "Show the expected Starknet network before signing and block mismatched accounts.",
    acceptance: "Sepolia and mainnet states cannot be confused; mainnet remains disabled until explicit approval.",
  },
  {
    id: "challenge-explanation",
    requirement: "Explain that the SNIP-12 signature proves wallet ownership and does not move funds.",
    acceptance: "Purpose, domain, nonce expiry, and resulting API-key scope/cap are visible before signing.",
  },
  {
    id: "challenge-recovery",
    requirement: "Handle rejected, expired, reused, and unsupported-account signatures with retryable states.",
    acceptance: "Each failure names the next action and never asks for a seed phrase, private key, or viewing key.",
  },
  {
    id: "key-handoff",
    requirement: "Show the MCP API key once with copy controls, expiry, spending cap, and revocation guidance.",
    acceptance: "The key is not placed in URLs, logs, analytics, or persistent browser storage by default.",
  },
  {
    id: "topup-quote",
    requirement: "Show credits, exact USDC amount, token, Ownerz Checkout contract, intent hash, network, expiry, escrow release/refund, and privacy level before payment; never show a personal treasury/beneficiary address.",
    acceptance: "Public Sepolia, STRK20 private, and x402 Base options are never presented as interchangeable.",
  },
  {
    id: "payment-status",
    requirement: "Expose submitted, detected, reconciling, credited, expired, failed, and manual-review states.",
    acceptance: "Refresh and duplicate verification cannot double-credit; receipt appears after exactly-once credit.",
  },
  {
    id: "mobile-accessibility",
    requirement: "Support mobile wallet return/deep-link flows, keyboard use, visible focus, and readable contrast.",
    acceptance: "The full connect-sign-topup path is testable at 360px without horizontal scrolling.",
  },
  {
    id: "disconnect-privacy",
    requirement: "Provide disconnect and explain what Ownerz stores: wallet address, hashed keys, job metadata, and receipts.",
    acceptance: "Disconnect clears local wallet state and does not claim to revoke already-issued API keys unless it does.",
  },
] as const;
