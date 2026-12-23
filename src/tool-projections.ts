// Tool projections: every discovery/pricing surface derived from ONE
// ToolManifest, so catalog, MCP, OpenAPI, ERC-8257 pricing, the A2A
// agent-card skill, and quote price fields cannot drift apart by
// hand-editing one copy of the price.
//
// Single source of truth: manifest.baseCredits, manifest.variableCredits,
// and manifest.variableUnit. Derived fields that may already sit on a
// served manifest (baseUsdReference, variableUsdReference, priceLabel)
// are never trusted here; they are recomputed, and the drift validator
// flags a supplied copy that disagrees.
//
// Honesty rules baked into every projection:
// - Credits are prepaid Ownerz credits, usable only inside Ownerz tools.
//   USD figures are estimated reference values (100 credits are priced at
//   1 USDC for top-ups; 1 credit is about ~USD 0.01), never cash, a token,
//   or a redeemable asset.
// - A tool is "free" only when base AND variable credits are both zero.
//   Base 0 with a variable charge is a variable price, never "Free".
// - Variable prices are quoted before charge; the exact credit amount
//   for a run exists only in a quote, not in any discovery surface.
// - x402 settlement is not live on Ownerz. No projection emits a payTo,
//   recipient, atomic amount, or any other field an x402 client could
//   mistake for a payable x402 offer; x402 is declared not_live instead.

import { CREDITS_PER_USDC, USD_PER_CREDIT, creditsToUsd, formatUsd } from "./pricing";
import type { ToolManifest } from "./tools/types";

export const OWNERZ_CREDIT_CURRENCY = "OWNERZ_CREDIT" as const;
export const OWNERZ_CREDIT_ASSET = "ownerz:credit" as const;
export const OWNERZ_CREDIT_PROTOCOL = "ownerz-prepaid-credits" as const;
export const OWNERZ_CREDIT_EQUIVALENCE =
  "100 credits are priced at 1 USDC for top-ups and shown as ~USD 1 estimated reference; 1 credit ≈ ~USD 0.01";
export const OWNERZ_CREDIT_NOTE =
  "Ownerz credits are prepaid and usable only inside Ownerz tools; they are not cash, fiat, a token, or an external market asset, and they are not redeemable, transferable, or convertible outside Ownerz. USD figures are estimated reference values only.";
export const X402_NOT_LIVE_NOTE =
  "x402 settlement is not live on Ownerz; do not send an x402 payment for this tool. Access is by prepaid Ownerz credits, or free/local as labeled, quoted before charge.";

/** Per-component credit cap, aligned with the catalog manifest bound. */
export const TOOL_PROJECTION_MAX_CREDITS = 1_000_000;
/** Final quote cap, aligned with QUOTE_CREDITS_MAX in the tool registry. */
export const TOOL_PROJECTION_MAX_QUOTE_CREDITS = 100_000_000;
export const TOOL_PROJECTION_MAX_ORIGIN_CHARS = 2_048;
export const TOOL_PROJECTION_MAX_SCHEMA_ENTRIES = 64;
export const TOOL_PROJECTION_MAX_TOOLS = 512;
export const TOOL_PROJECTION_MAX_DRIFT_ISSUES = 100;

export class ToolProjectionError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ToolProjectionError";
    this.code = code;
  }
}

export type ToolPriceKind = "free" | "fixed" | "variable";
export type ToolExecution = "hosted" | "local";
export type ToolAvailability = "live" | "gated";

/** Canonical price block, reused verbatim by every surface. */
export interface ToolPriceProjection {
  kind: ToolPriceKind;
  currency: typeof OWNERZ_CREDIT_CURRENCY;
  asset: typeof OWNERZ_CREDIT_ASSET;
  protocol: typeof OWNERZ_CREDIT_PROTOCOL;
  baseCredits: number;
  variableCredits: number;
  variableUnit: string;
  baseUsdReference: number;
  variableUsdReference: number;
  creditsPerUsdc: number;
  usdPerCredit: number;
  /** Derived label; the only label any surface may show for this tool. */
  priceLabel: string;
  quoteBeforeCharge: true;
  /** True when the exact run price exists only in a quote (variable). */
  exactCreditsRequireQuote: boolean;
  /** Exact credits per run when fixed/free; null when variable. */
  exactCredits: number | null;
  usdReferenceIsEstimate: true;
  equivalence: string;
  note: string;
}

export interface X402NotLiveProjection {
  live: false;
  status: "not_live";
  note: string;
}

const X402_NOT_LIVE: X402NotLiveProjection = {
  live: false,
  status: "not_live",
  note: X402_NOT_LIVE_NOTE,
};

// ---------------------------------------------------------------------------
// Manifest validation (bounded, fail closed; mirrors catalog.ts bounds)
// ---------------------------------------------------------------------------

const TOOL_ID_RE = /^[a-z][a-z0-9_]{0,63}$/;
const SCHEMA_KEY_RE = /^[A-Za-z][A-Za-z0-9_.-]{0,127}$/;
const FAMILIES = new Set(["documents", "media", "account", "private-brain", "security", "agents"]);

function invalid(message: string): never {
  throw new ToolProjectionError("invalid_tool_manifest", message);
}

function boundedString(value: unknown, field: string, maxChars: number, minChars = 0): string {
  if (typeof value !== "string" || value.length < minChars || value.length > maxChars) {
    invalid(`tool ${field} must be a string of ${minChars} to ${maxChars} characters`);
  }
  return value as string;
}

function boundedCredits(value: unknown, field: string): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > TOOL_PROJECTION_MAX_CREDITS
  ) {
    invalid(`tool ${field} must be an integer between 0 and ${TOOL_PROJECTION_MAX_CREDITS}`);
  }
  return value === 0 ? 0 : (value as number); // normalize -0
}

function boundedStringList(
  value: unknown,
  field: string,
  maxEntries: number,
  maxChars: number,
): string[] {
  if (!Array.isArray(value) || value.length > maxEntries) {
    invalid(`tool ${field} must be an array of at most ${maxEntries} entries`);
  }
  return value.map((entry, i) => boundedString(entry, `${field}[${i}]`, maxChars, 1));
}

function boundedSchema(
  value: unknown,
  field: "input" | "output",
): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    invalid(`tool ${field} schema must be an object`);
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > TOOL_PROJECTION_MAX_SCHEMA_ENTRIES) {
    invalid(`tool ${field} schema exceeds ${TOOL_PROJECTION_MAX_SCHEMA_ENTRIES} entries`);
  }
  return Object.fromEntries(
    entries.map(([key, description]) => {
      if (!SCHEMA_KEY_RE.test(key)) invalid(`tool ${field} schema has an invalid field name`);
      return [key, boundedString(description, `${field}.${key}`, 2_048)];
    }),
  );
}

interface NormalizedTool {
  tool: ToolManifest;
  slug: string;
  execution: ToolExecution;
  availability: ToolAvailability;
  input: Record<string, string>;
  output: Record<string, string>;
  taskKeywords: string[];
  networks: string[];
  mainnetOnlyModes: string[];
}

/**
 * Validate a manifest for projection. Throws ToolProjectionError on any
 * unbounded or contradictory field instead of projecting a price that
 * could lie (for example a local tool declaring hosted credits, which
 * the quote path would silently charge as 0).
 */
export function assertProjectableToolManifest(tool: ToolManifest): void {
  normalizeTool(tool);
}

function normalizeTool(tool: ToolManifest): NormalizedTool {
  if (!tool || typeof tool !== "object" || Array.isArray(tool)) {
    invalid("tool manifest must be an object");
  }
  if (typeof tool.id !== "string" || !TOOL_ID_RE.test(tool.id)) {
    invalid("tool id is invalid");
  }
  if (!FAMILIES.has(tool.family)) invalid("tool family is invalid");
  boundedString(tool.title, "title", 256, 1);
  boundedString(tool.description, "description", 2_048, 1);
  boundedCredits(tool.baseCredits, "baseCredits");
  boundedCredits(tool.variableCredits, "variableCredits");
  boundedString(tool.variableUnit, "variableUnit", 256, 1);
  const execution = tool.execution ?? "hosted";
  if (execution !== "hosted" && execution !== "local") invalid("tool execution is invalid");
  if (execution === "local" && (tool.baseCredits !== 0 || tool.variableCredits !== 0)) {
    invalid("local tools must declare 0 base and variable credits; local execution is never charged hosted credits");
  }
  const availability = tool.availability ?? "live";
  if (availability !== "live" && availability !== "gated") invalid("tool availability is invalid");
  boundedString(tool.privacyLevel, "privacyLevel", 64, 1);
  boundedString(tool.contentAccess, "contentAccess", 64, 1);
  boundedString(tool.retention, "retention", 64, 1);
  boundedString(tool.transport, "transport", 64, 1);
  boundedString(tool.provider, "provider", 64, 1);
  // Supplied derived fields are never trusted, but they must still be
  // bounded: an oversized label/reference is a corrupt manifest, and
  // the drift validator only arbitrates bounded disagreements.
  if (tool.priceLabel !== undefined) boundedString(tool.priceLabel, "priceLabel", 256);
  for (const [field, value] of [
    ["baseUsdReference", tool.baseUsdReference],
    ["variableUsdReference", tool.variableUsdReference],
  ] as const) {
    if (
      value !== undefined &&
      (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > TOOL_PROJECTION_MAX_CREDITS)
    ) {
      invalid(`tool ${field} is out of range`);
    }
  }
  if (tool.marginal_cost !== undefined && tool.marginal_cost !== null) {
    boundedString(tool.marginal_cost, "marginal_cost", 64, 1);
  }
  if (tool.cost_note !== undefined && tool.cost_note !== null) {
    boundedString(tool.cost_note, "cost_note", 512);
  }
  if (tool.contributor !== undefined) {
    if (!tool.contributor || typeof tool.contributor !== "object") invalid("tool contributor is invalid");
    boundedString(tool.contributor.name, "contributor.name", 128, 1);
    const bps = tool.contributor.revenueShareBps;
    if (!Number.isSafeInteger(bps) || bps < 0 || bps > 10_000) {
      invalid("tool contributor.revenueShareBps must be an integer between 0 and 10000");
    }
  }
  return {
    tool,
    slug: tool.id.replaceAll("_", "-"),
    execution,
    availability,
    input: boundedSchema(tool.input, "input"),
    output: boundedSchema(tool.output, "output"),
    taskKeywords: boundedStringList(tool.taskKeywords, "taskKeywords", 32, 64),
    networks: tool.networks === undefined ? [] : boundedStringList(tool.networks, "networks", 4, 64),
    mainnetOnlyModes:
      tool.mainnet_only_modes === undefined
        ? []
        : boundedStringList(tool.mainnet_only_modes, "mainnet_only_modes", 8, 128),
  };
}

function normalizeOrigin(origin: string): string {
  if (typeof origin !== "string" || origin.length > TOOL_PROJECTION_MAX_ORIGIN_CHARS) {
    throw new ToolProjectionError("invalid_origin", "origin must be a bounded http or https origin");
  }
  const trimmed = origin.replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ToolProjectionError("invalid_origin", "origin must be a valid http or https origin");
  }
  if (
    (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    parsed.pathname !== "/"
  ) {
    throw new ToolProjectionError("invalid_origin", "origin must be a valid http or https origin");
  }
  return trimmed;
}

// ---------------------------------------------------------------------------
// Canonical price
// ---------------------------------------------------------------------------

function creditWord(credits: number): string {
  return credits === 1 ? "credit" : "credits";
}

export function toolPriceKind(tool: ToolManifest): ToolPriceKind {
  const { baseCredits, variableCredits } = normalizeTool(tool).tool;
  if (baseCredits === 0 && variableCredits === 0) return "free";
  return variableCredits > 0 ? "variable" : "fixed";
}

/** Derived price label. Base 0 + variable charge is never labeled free. */
export function projectPriceLabel(tool: ToolManifest): string {
  return projectToolPrice(tool).priceLabel;
}

export function projectToolPrice(tool: ToolManifest): ToolPriceProjection {
  const { tool: t } = normalizeTool(tool);
  const baseCredits = t.baseCredits === 0 ? 0 : t.baseCredits;
  const variableCredits = t.variableCredits === 0 ? 0 : t.variableCredits;
  const kind: ToolPriceKind =
    baseCredits === 0 && variableCredits === 0
      ? "free"
      : variableCredits > 0
        ? "variable"
        : "fixed";
  const priceLabel =
    kind === "free"
      ? "Free (~$0)"
      : kind === "fixed"
        ? `${baseCredits} ${creditWord(baseCredits)} (${formatUsd(baseCredits)})`
        : baseCredits > 0
          ? `from ${baseCredits} ${creditWord(baseCredits)} (${formatUsd(baseCredits)}) + ${variableCredits} ${creditWord(variableCredits)} per ${t.variableUnit}`
          : `${variableCredits} ${creditWord(variableCredits)} per ${t.variableUnit} (${formatUsd(variableCredits)} per unit)`;
  return {
    kind,
    currency: OWNERZ_CREDIT_CURRENCY,
    asset: OWNERZ_CREDIT_ASSET,
    protocol: OWNERZ_CREDIT_PROTOCOL,
    baseCredits,
    variableCredits,
    variableUnit: t.variableUnit,
    baseUsdReference: creditsToUsd(baseCredits),
    variableUsdReference: creditsToUsd(variableCredits),
    creditsPerUsdc: CREDITS_PER_USDC,
    usdPerCredit: USD_PER_CREDIT,
    priceLabel,
    quoteBeforeCharge: true,
    exactCreditsRequireQuote: kind === "variable",
    exactCredits: kind === "variable" ? null : baseCredits,
    usdReferenceIsEstimate: true,
    equivalence: OWNERZ_CREDIT_EQUIVALENCE,
    note: OWNERZ_CREDIT_NOTE,
  };
}

function priceSentence(price: ToolPriceProjection, execution: ToolExecution, availability: ToolAvailability): string {
  const gated = availability === "gated" ? " Availability: gated; not currently callable." : "";
  if (execution === "local") {
    return `Price: ${price.priceLabel}. Runs locally on the user's own device/vault; Ownerz charges no hosted credits.${gated}`;
  }
  if (price.kind === "free") {
    return `Price: ${price.priceLabel}. Free hosted tool; daily caps may apply.${gated}`;
  }
  if (price.kind === "variable") {
    return `Price: ${price.priceLabel} in prepaid Ownerz credits. Quote before charge; the exact credit amount for a run comes from the quote. ${OWNERZ_CREDIT_EQUIVALENCE}.${gated}`;
  }
  return `Price: ${price.priceLabel} in prepaid Ownerz credits, quoted before charge. ${OWNERZ_CREDIT_EQUIVALENCE}.${gated}`;
}

function endpointFor(n: NormalizedTool, origin: string): string {
  return n.execution === "local" ? "local://ownerz-private-brain" : `${origin}/api/tools/${n.tool.id}`;
}

function schemaObject(schema: Record<string, string>): {
  type: "object";
  properties: Record<string, { type: "string"; description: string }>;
} {
  // The manifest declares field descriptions only: no types beyond the
  // historical string shape and no required list. Nothing is invented
  // here; a required/type claim needs a manifest field first.
  return {
    type: "object",
    properties: Object.fromEntries(
      Object.entries(schema).map(([key, description]) => [key, { type: "string" as const, description }]),
    ),
  };
}

// ---------------------------------------------------------------------------
// Catalog projection (compatible with the /api/catalog manifest fields,
// plus the canonical price block)
// ---------------------------------------------------------------------------

export interface CatalogToolProjection {
  id: string;
  slug: string;
  family: ToolManifest["family"];
  title: string;
  description: string;
  taskKeywords: string[];
  execution: ToolExecution;
  availability: ToolAvailability;
  privacyLevel: string;
  contentAccess: string;
  retention: string;
  transport: string;
  provider: string;
  marginal_cost: string | null;
  networks: string[];
  mainnet_only_modes: string[];
  cost_note: string | null;
  input: Record<string, string>;
  output: Record<string, string>;
  baseCredits: number;
  variableCredits: number;
  variableUnit: string;
  baseUsdReference: number;
  variableUsdReference: number;
  priceLabel: string;
  price: ToolPriceProjection;
  endpoint: string;
  manifestUrl: string;
}

export function projectCatalogTool(tool: ToolManifest, origin: string): CatalogToolProjection {
  const n = normalizeTool(tool);
  const o = normalizeOrigin(origin);
  const price = projectToolPrice(tool);
  return {
    id: n.tool.id,
    slug: n.slug,
    family: n.tool.family,
    title: n.tool.title,
    description: n.tool.description,
    taskKeywords: [...n.taskKeywords],
    execution: n.execution,
    availability: n.availability,
    privacyLevel: n.tool.privacyLevel,
    contentAccess: n.tool.contentAccess,
    retention: n.tool.retention,
    transport: n.tool.transport,
    provider: n.tool.provider,
    marginal_cost: n.tool.marginal_cost ?? null,
    networks: [...n.networks],
    mainnet_only_modes: [...n.mainnetOnlyModes],
    cost_note: n.tool.cost_note ?? null,
    input: { ...n.input },
    output: { ...n.output },
    baseCredits: price.baseCredits,
    variableCredits: price.variableCredits,
    variableUnit: price.variableUnit,
    baseUsdReference: price.baseUsdReference,
    variableUsdReference: price.variableUsdReference,
    priceLabel: price.priceLabel,
    price,
    endpoint: endpointFor(n, o),
    manifestUrl: `${o}/.well-known/ai-tool/${n.slug}.json`,
  };
}

// ---------------------------------------------------------------------------
// MCP projection (tools/list Tool shape)
// ---------------------------------------------------------------------------

export interface McpToolProjection {
  name: string;
  title: string;
  description: string;
  inputSchema: ReturnType<typeof schemaObject>;
  outputSchema: ReturnType<typeof schemaObject>;
  _meta: {
    "io.ownerz/price": ToolPriceProjection;
    "io.ownerz/execution": ToolExecution;
    "io.ownerz/availability": ToolAvailability;
    "io.ownerz/privacy": {
      privacyLevel: string;
      contentAccess: string;
      retention: string;
      transport: string;
      provider: string;
    };
    "io.ownerz/endpoint": string;
    "io.ownerz/manifestUrl": string;
    "io.ownerz/x402": X402NotLiveProjection;
  };
}

export function projectMcpTool(tool: ToolManifest, origin: string): McpToolProjection {
  const n = normalizeTool(tool);
  const o = normalizeOrigin(origin);
  const price = projectToolPrice(tool);
  return {
    name: n.tool.id,
    title: n.tool.title,
    description: `${n.tool.description}\n\n${priceSentence(price, n.execution, n.availability)}`,
    inputSchema: schemaObject(n.input),
    outputSchema: schemaObject(n.output),
    _meta: {
      "io.ownerz/price": price,
      "io.ownerz/execution": n.execution,
      "io.ownerz/availability": n.availability,
      "io.ownerz/privacy": {
        privacyLevel: n.tool.privacyLevel,
        contentAccess: n.tool.contentAccess,
        retention: n.tool.retention,
        transport: n.tool.transport,
        provider: n.tool.provider,
      },
      "io.ownerz/endpoint": endpointFor(n, o),
      "io.ownerz/manifestUrl": `${o}/.well-known/ai-tool/${n.slug}.json`,
      "io.ownerz/x402": { ...X402_NOT_LIVE },
    },
  };
}

// ---------------------------------------------------------------------------
// OpenAPI projection with x-payment-info
// ---------------------------------------------------------------------------

export interface OpenApiPaymentInfo {
  protocol: typeof OWNERZ_CREDIT_PROTOCOL;
  currency: typeof OWNERZ_CREDIT_CURRENCY;
  asset: typeof OWNERZ_CREDIT_ASSET;
  execution: ToolExecution;
  availability: ToolAvailability;
  price: ToolPriceProjection;
  quoteBeforeCharge: true;
  /** Exact credits per run when fixed/free; null when a quote decides. */
  exactCredits: number | null;
  exactCreditsRequireQuote: boolean;
  quoteEndpoint: string;
  x402: X402NotLiveProjection;
}

export function projectOpenApiPaymentInfo(tool: ToolManifest, origin: string): OpenApiPaymentInfo {
  const n = normalizeTool(tool);
  const o = normalizeOrigin(origin);
  const price = projectToolPrice(tool);
  return {
    protocol: OWNERZ_CREDIT_PROTOCOL,
    currency: OWNERZ_CREDIT_CURRENCY,
    asset: OWNERZ_CREDIT_ASSET,
    execution: n.execution,
    availability: n.availability,
    price,
    quoteBeforeCharge: true,
    exactCredits: price.exactCredits,
    exactCreditsRequireQuote: price.exactCreditsRequireQuote,
    quoteEndpoint: `${o}/api/quote`,
    x402: { ...X402_NOT_LIVE },
  };
}

export interface OpenApiToolOperation {
  operationId: string;
  summary: string;
  description: string;
  tags: string[];
  security: [{ bearerAuth: [] }];
  parameters: [{ name: "Idempotency-Key"; in: "header"; required: false; schema: { type: "string" } }];
  requestBody: {
    required: true;
    content: {
      "application/json": {
        schema: {
          type: "object";
          properties: {
            input: ReturnType<typeof schemaObject>;
            idempotency_key: { type: "string"; description: string };
          };
        };
      };
    };
  };
  "x-payment-info": OpenApiPaymentInfo;
  responses: Record<string, { description: string }>;
}

/**
 * OpenAPI path item for one tool: `{ "/api/tools/<id>": { post } }` for
 * hosted tools, `{}` for local tools (no hosted operation exists to
 * advertise; projectOpenApiPaymentInfo still describes the free local
 * price for catalogs that list it).
 */
export function projectOpenApiPathItem(
  tool: ToolManifest,
  origin: string,
): Record<string, { post: OpenApiToolOperation }> {
  const n = normalizeTool(tool);
  const o = normalizeOrigin(origin);
  if (n.execution === "local") return {};
  const price = projectToolPrice(tool);
  const operation: OpenApiToolOperation = {
    operationId: `run_${n.tool.id}`,
    summary: n.tool.title,
    description: `${n.tool.description}\n\n${priceSentence(price, n.execution, n.availability)}`,
    tags: [n.tool.family],
    security: [{ bearerAuth: [] }],
    parameters: [
      { name: "Idempotency-Key", in: "header", required: false, schema: { type: "string" } },
    ],
    requestBody: {
      required: true,
      content: {
        "application/json": {
          schema: {
            type: "object",
            properties: {
              input: schemaObject(n.input),
              idempotency_key: {
                type: "string",
                description: "Idempotency key for exactly-once paid execution (or Idempotency-Key header)",
              },
            },
          },
        },
      },
    },
    "x-payment-info": projectOpenApiPaymentInfo(tool, o),
    responses: {
      "200": { description: "Job result and signed receipt" },
      "400": { description: "Invalid input; no charge" },
      "401": { description: "Authentication required" },
      "402": {
        description:
          "Insufficient prepaid Ownerz credits. This is a credit-balance response, not an x402 payment challenge; x402 settlement is not live on Ownerz.",
      },
      "409": { description: "Idempotency conflict" },
    },
  };
  return { [`/api/tools/${n.tool.id}`]: { post: operation } };
}

// ---------------------------------------------------------------------------
// ERC-8257 pricing projection
// ---------------------------------------------------------------------------

export interface Erc8257PricingProjection {
  /** ERC-8257-style pricing entries. Amount is the BASE credits only;
   * the variable block and priceLabel are part of the price, and the
   * exact run price for a variable tool comes from a quote. */
  pricing: [
    {
      amount: string;
      amountIsBaseOnly: boolean;
      asset: typeof OWNERZ_CREDIT_ASSET;
      protocol: typeof OWNERZ_CREDIT_PROTOCOL;
      variable: { credits: number; unit: string; usdReference: number };
      baseUsdReference: number;
      creditsPerUsdc: number;
      usdPerCredit: number;
      priceLabel: string;
      exactCreditsRequireQuote: boolean;
    },
  ];
  /** Bounded registry hint (Cairo pricing_mode): 0 free, 1 prepaid
   * credits. Never 2 (x402): x402 settlement is not live. */
  pricingMode: "free" | "prepaid_credits";
  pricingModeHint: 0 | 1;
  "io.ownerz.pricing": {
    model: string;
    kind: ToolPriceKind;
    baseCredits: number;
    variableCredits: number;
    variableUnit: string;
    quoteBeforeCharge: true;
    exactCreditsRequireQuote: boolean;
    creditsPerUsdc: number;
    usdPerCredit: number;
    baseUsdReference: number;
    variableUsdReference: number;
    priceLabel: string;
    marginalCost: string | null;
    networks: string[];
    mainnetOnlyModes: string[];
    costNote: string | null;
    x402: X402NotLiveProjection;
  };
}

export function projectErc8257Pricing(tool: ToolManifest): Erc8257PricingProjection {
  const n = normalizeTool(tool);
  const price = projectToolPrice(tool);
  const free = price.kind === "free";
  return {
    pricing: [
      {
        amount: String(price.baseCredits),
        amountIsBaseOnly: price.variableCredits > 0,
        asset: OWNERZ_CREDIT_ASSET,
        protocol: OWNERZ_CREDIT_PROTOCOL,
        variable: {
          credits: price.variableCredits,
          unit: price.variableUnit,
          usdReference: price.variableUsdReference,
        },
        baseUsdReference: price.baseUsdReference,
        creditsPerUsdc: price.creditsPerUsdc,
        usdPerCredit: price.usdPerCredit,
        priceLabel: price.priceLabel,
        exactCreditsRequireQuote: price.exactCreditsRequireQuote,
      },
    ],
    pricingMode: free ? "free" : "prepaid_credits",
    pricingModeHint: free ? 0 : 1,
    "io.ownerz.pricing": {
      model:
        n.execution === "local"
          ? "free-local"
          : free
            ? "free-hosted-daily-caps"
            : price.kind === "variable"
              ? "prepaid-credits-variable-by-input"
              : "prepaid-credits-fixed",
      kind: price.kind,
      baseCredits: price.baseCredits,
      variableCredits: price.variableCredits,
      variableUnit: price.variableUnit,
      quoteBeforeCharge: true,
      exactCreditsRequireQuote: price.exactCreditsRequireQuote,
      creditsPerUsdc: price.creditsPerUsdc,
      usdPerCredit: price.usdPerCredit,
      baseUsdReference: price.baseUsdReference,
      variableUsdReference: price.variableUsdReference,
      priceLabel: price.priceLabel,
      marginalCost: n.tool.marginal_cost ?? null,
      networks: [...n.networks],
      mainnetOnlyModes: [...n.mainnetOnlyModes],
      costNote: n.tool.cost_note ?? null,
      x402: { ...X402_NOT_LIVE },
    },
  };
}

// ---------------------------------------------------------------------------
// A2A agent-card skill projection
// ---------------------------------------------------------------------------

export interface AgentCardSkillProjection {
  id: string;
  name: string;
  description: string;
  tags: string[];
  inputModes: ["application/json"];
  outputModes: ["application/json"];
  "io.ownerz.price": ToolPriceProjection;
  "io.ownerz.execution": ToolExecution;
  "io.ownerz.availability": ToolAvailability;
  "io.ownerz.x402": X402NotLiveProjection;
}

export function projectAgentCardSkill(tool: ToolManifest): AgentCardSkillProjection {
  const n = normalizeTool(tool);
  const price = projectToolPrice(tool);
  return {
    id: n.tool.id,
    name: n.tool.title,
    description: `${n.tool.description}\n\n${priceSentence(price, n.execution, n.availability)}`,
    tags: [...new Set([n.tool.family, n.slug, ...n.taskKeywords.slice(0, 8)])],
    inputModes: ["application/json"],
    outputModes: ["application/json"],
    "io.ownerz.price": price,
    "io.ownerz.execution": n.execution,
    "io.ownerz.availability": n.availability,
    "io.ownerz.x402": { ...X402_NOT_LIVE },
  };
}

// ---------------------------------------------------------------------------
// Quote price fields (snake_case, matching the /api/quote response)
// ---------------------------------------------------------------------------

export interface QuotePriceFields {
  tool_id: string;
  credits: number;
  credits_is_maximum?: true;
  price_label: string;
  price_kind: ToolPriceKind;
  base_credits: number;
  variable_credits: number;
  variable_unit: string;
  usd_reference: number;
  usd_reference_is_estimate: true;
  equivalence: string;
  currency: typeof OWNERZ_CREDIT_CURRENCY;
  credits_per_usdc: number;
  usd_per_credit: number;
  quote_before_charge: true;
}

/**
 * Price fields for one quote. The caller supplies the exact quoted
 * credits (from quoteCredits); this projection validates them against
 * the manifest price model and derives every display/reference field,
 * so a quote can never show a USD reference or label that disagrees
 * with the credits it will charge.
 */
export function projectQuotePriceFields(
  tool: ToolManifest,
  quotedCredits: number,
  options: { creditsIsMaximum?: boolean } = {},
): QuotePriceFields {
  const n = normalizeTool(tool);
  const price = projectToolPrice(tool);
  if (
    typeof quotedCredits !== "number" ||
    !Number.isSafeInteger(quotedCredits) ||
    quotedCredits < 0 ||
    quotedCredits > TOOL_PROJECTION_MAX_QUOTE_CREDITS
  ) {
    throw new ToolProjectionError(
      "invalid_quote_credits",
      `quoted credits must be an integer between 0 and ${TOOL_PROJECTION_MAX_QUOTE_CREDITS}`,
    );
  }
  const credits = quotedCredits === 0 ? 0 : quotedCredits;
  if (options.creditsIsMaximum && price.kind !== "variable") {
    throw new ToolProjectionError(
      "invalid_quote_credits",
      "credits_is_maximum only applies to variable-price tools",
    );
  }
  if (n.execution === "local" && credits !== 0) {
    throw new ToolProjectionError("invalid_quote_credits", "local tools quote 0 hosted credits");
  }
  if (price.kind === "free" && credits !== 0) {
    throw new ToolProjectionError("invalid_quote_credits", "free tools quote 0 credits");
  }
  if (price.kind === "fixed" && credits !== price.baseCredits) {
    throw new ToolProjectionError(
      "invalid_quote_credits",
      `fixed-price tool quotes exactly ${price.baseCredits} credits`,
    );
  }
  if (price.kind === "variable" && credits < price.baseCredits) {
    throw new ToolProjectionError(
      "invalid_quote_credits",
      "variable quote cannot be below the base credits",
    );
  }
  return {
    tool_id: n.tool.id,
    credits,
    ...(options.creditsIsMaximum ? { credits_is_maximum: true as const } : {}),
    price_label: credits === 0 ? "Free (~$0)" : `${credits} ${creditWord(credits)} (${formatUsd(credits)})`,
    price_kind: price.kind,
    base_credits: price.baseCredits,
    variable_credits: price.variableCredits,
    variable_unit: price.variableUnit,
    usd_reference: creditsToUsd(credits),
    usd_reference_is_estimate: true,
    equivalence: OWNERZ_CREDIT_EQUIVALENCE,
    currency: OWNERZ_CREDIT_CURRENCY,
    credits_per_usdc: CREDITS_PER_USDC,
    usd_per_credit: USD_PER_CREDIT,
    quote_before_charge: true,
  };
}

// ---------------------------------------------------------------------------
// Bundle
// ---------------------------------------------------------------------------

export interface ToolProjections {
  catalog: CatalogToolProjection;
  mcp: McpToolProjection;
  openapi: {
    pathItem: Record<string, { post: OpenApiToolOperation }>;
    paymentInfo: OpenApiPaymentInfo;
  };
  erc8257Pricing: Erc8257PricingProjection;
  agentCardSkill: AgentCardSkillProjection;
  quotePriceFields?: QuotePriceFields;
}

export function projectToolProjections(
  tool: ToolManifest,
  origin: string,
  options: { quotedCredits?: number; creditsIsMaximum?: boolean } = {},
): ToolProjections {
  const o = normalizeOrigin(origin);
  return {
    catalog: projectCatalogTool(tool, o),
    mcp: projectMcpTool(tool, o),
    openapi: {
      pathItem: projectOpenApiPathItem(tool, o),
      paymentInfo: projectOpenApiPaymentInfo(tool, o),
    },
    erc8257Pricing: projectErc8257Pricing(tool),
    agentCardSkill: projectAgentCardSkill(tool),
    ...(options.quotedCredits !== undefined
      ? {
          quotePriceFields: projectQuotePriceFields(tool, options.quotedCredits, {
            creditsIsMaximum: options.creditsIsMaximum,
          }),
        }
      : {}),
  };
}

// ---------------------------------------------------------------------------
// Drift validator
// ---------------------------------------------------------------------------

export type ToolProjectionSurface =
  | "manifest"
  | "catalog"
  | "mcp"
  | "openapi"
  | "erc8257Pricing"
  | "agentCardSkill"
  | "quotePriceFields";

export interface ToolProjectionDriftIssue {
  surface: ToolProjectionSurface;
  field: string;
  code:
    | "drift"
    | "missing_surface"
    | "invalid_surface"
    | "derived_field_drift"
    | "free_claim_contradicts_price"
    | "x402_claimed_live"
    | "x402_payable_field_present"
    | "quote_price_inconsistent";
  expected: unknown;
  actual: unknown;
  message: string;
}

export interface ToolProjectionDriftReport {
  ok: boolean;
  toolId: string;
  issues: ToolProjectionDriftIssue[];
  /** True when more issues existed than the bounded report carries. */
  truncated: boolean;
}

export class ToolProjectionDriftError extends Error {
  readonly report: ToolProjectionDriftReport;
  constructor(report: ToolProjectionDriftReport) {
    super(
      `tool projection drift for ${report.toolId}: ${report.issues
        .slice(0, 5)
        .map((i) => `${i.surface}.${i.field}`)
        .join(", ")}${report.issues.length > 5 ? ", ..." : ""}`,
    );
    this.name = "ToolProjectionDriftError";
    this.report = report;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Bound what an issue echoes back from a hand-edited surface. */
function summarize(value: unknown): unknown {
  if (typeof value === "string") return value.length > 256 ? `${value.slice(0, 256)}...` : value;
  if (value === null || typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return `[array of ${value.length}]`;
  if (value === undefined) return undefined;
  return `[${typeof value}]`;
}

const PRICE_FIELDS = [
  "kind",
  "currency",
  "asset",
  "protocol",
  "baseCredits",
  "variableCredits",
  "variableUnit",
  "baseUsdReference",
  "variableUsdReference",
  "creditsPerUsdc",
  "usdPerCredit",
  "priceLabel",
  "quoteBeforeCharge",
  "exactCreditsRequireQuote",
  "exactCredits",
  "usdReferenceIsEstimate",
  "equivalence",
] as const;

const FORBIDDEN_X402_KEYS = new Set([
  "payTo",
  "pay_to",
  "recipient",
  "amountAtomic",
  "amount_atomic",
  "maxAmountRequired",
  "paymentRequirements",
]);

/**
 * Validate a projections bundle (generated here or hand-assembled /
 * served as JSON) against the manifest it claims to describe. Material
 * price and identity fields must match the canonical projection;
 * extra descriptive fields are tolerated, but an x402-live claim, a
 * payable x402 field, or a "Free" label on a paid tool never is.
 */
export function validateToolProjections(
  tool: ToolManifest,
  projections: unknown,
  origin: string,
): ToolProjectionDriftReport {
  const n = normalizeTool(tool);
  const o = normalizeOrigin(origin);
  const price = projectToolPrice(tool);
  const issues: ToolProjectionDriftIssue[] = [];
  let truncated = false;
  const add = (issue: ToolProjectionDriftIssue) => {
    if (issues.length >= TOOL_PROJECTION_MAX_DRIFT_ISSUES) {
      truncated = true;
      return;
    }
    issues.push({ ...issue, expected: summarize(issue.expected), actual: summarize(issue.actual) });
  };
  const check = (
    surface: ToolProjectionSurface,
    field: string,
    expected: unknown,
    actual: unknown,
    code: ToolProjectionDriftIssue["code"] = "drift",
  ) => {
    if (!Object.is(expected, actual)) {
      add({
        surface,
        field,
        code,
        expected,
        actual,
        message: `${surface}.${field} must be ${JSON.stringify(summarize(expected))} from the tool manifest`,
      });
    }
  };
  const checkPriceBlock = (surface: ToolProjectionSurface, field: string, block: unknown) => {
    if (!isRecord(block)) {
      add({
        surface,
        field,
        code: "invalid_surface",
        expected: "canonical price block",
        actual: block,
        message: `${surface}.${field} must carry the canonical price block`,
      });
      return;
    }
    for (const key of PRICE_FIELDS) check(surface, `${field}.${key}`, price[key], block[key]);
  };
  const checkX402NotLive = (surface: ToolProjectionSurface, field: string, block: unknown) => {
    if (!isRecord(block)) {
      add({
        surface,
        field,
        code: "invalid_surface",
        expected: "x402 not_live declaration",
        actual: block,
        message: `${surface}.${field} must declare x402 not_live`,
      });
      return;
    }
    if (block.live !== false || block.status !== "not_live") {
      add({
        surface,
        field,
        code: "x402_claimed_live",
        expected: { live: false, status: "not_live" },
        actual: { live: summarize(block.live), status: summarize(block.status) },
        message: "x402 settlement is not live on Ownerz and must not be claimed live",
      });
    }
  };
  const scanForbiddenX402Keys = (surface: ToolProjectionSurface, rootField: string, root: unknown) => {
    let nodes = 0;
    const walk = (value: unknown, path: string, depth: number) => {
      if (depth > 8 || nodes > 512) return;
      nodes += 1;
      if (Array.isArray(value)) {
        value.slice(0, 64).forEach((entry, i) => walk(entry, `${path}[${i}]`, depth + 1));
        return;
      }
      if (!isRecord(value)) return;
      for (const [key, entry] of Object.entries(value).slice(0, 64)) {
        if (FORBIDDEN_X402_KEYS.has(key)) {
          add({
            surface,
            field: `${path}.${key}`,
            code: "x402_payable_field_present",
            expected: undefined,
            actual: entry,
            message: `${path}.${key} would make this look like a payable x402 offer; x402 is not live`,
          });
        }
        walk(entry, `${path}.${key}`, depth + 1);
      }
    };
    walk(root, rootField, 0);
  };

  // Supplied derived fields on the manifest itself.
  if (n.tool.baseUsdReference !== undefined) {
    check("manifest", "baseUsdReference", price.baseUsdReference, n.tool.baseUsdReference, "derived_field_drift");
  }
  if (n.tool.variableUsdReference !== undefined) {
    check(
      "manifest",
      "variableUsdReference",
      price.variableUsdReference,
      n.tool.variableUsdReference,
      "derived_field_drift",
    );
  }
  if (
    typeof n.tool.priceLabel === "string" &&
    price.kind !== "free" &&
    /^\s*free\b/i.test(n.tool.priceLabel)
  ) {
    add({
      surface: "manifest",
      field: "priceLabel",
      code: "free_claim_contradicts_price",
      expected: price.priceLabel,
      actual: n.tool.priceLabel,
      message: "a tool with a variable or fixed credit charge must never be labeled free",
    });
  }

  if (!isRecord(projections)) {
    add({
      surface: "catalog",
      field: "(bundle)",
      code: "missing_surface",
      expected: "projections bundle object",
      actual: projections,
      message: "projections bundle must be an object",
    });
    return { ok: false, toolId: n.tool.id, issues, truncated };
  }

  const expected = projectToolProjections(tool, o);

  // Catalog
  const catalog = projections.catalog;
  if (!isRecord(catalog)) {
    add({ surface: "catalog", field: "(surface)", code: "missing_surface", expected: "catalog projection", actual: catalog, message: "catalog projection is missing" });
  } else {
    for (const key of [
      "id", "slug", "family", "title", "execution", "availability",
      "baseCredits", "variableCredits", "variableUnit",
      "baseUsdReference", "variableUsdReference", "priceLabel", "endpoint", "manifestUrl",
    ] as const) {
      check("catalog", key, expected.catalog[key], catalog[key]);
    }
    checkPriceBlock("catalog", "price", catalog.price);
  }

  // MCP
  const mcp = projections.mcp;
  if (!isRecord(mcp)) {
    add({ surface: "mcp", field: "(surface)", code: "missing_surface", expected: "MCP projection", actual: mcp, message: "MCP projection is missing" });
  } else {
    check("mcp", "name", expected.mcp.name, mcp.name);
    check("mcp", "title", expected.mcp.title, mcp.title);
    if (typeof mcp.description !== "string" || !mcp.description.includes(price.priceLabel)) {
      add({
        surface: "mcp",
        field: "description",
        code: "drift",
        expected: `description containing "${price.priceLabel}"`,
        actual: mcp.description,
        message: "MCP description must carry the canonical price label",
      });
    }
    const inputKeys = isRecord(mcp.inputSchema) && isRecord(mcp.inputSchema.properties)
      ? Object.keys(mcp.inputSchema.properties).sort()
      : null;
    check(
      "mcp",
      "inputSchema.properties",
      Object.keys(n.input).sort().join(","),
      inputKeys === null ? undefined : inputKeys.join(","),
    );
    const meta = isRecord(mcp._meta) ? mcp._meta : {};
    checkPriceBlock("mcp", "_meta.io.ownerz/price", meta["io.ownerz/price"]);
    check("mcp", "_meta.io.ownerz/execution", n.execution, meta["io.ownerz/execution"]);
    check("mcp", "_meta.io.ownerz/availability", n.availability, meta["io.ownerz/availability"]);
    check("mcp", "_meta.io.ownerz/endpoint", expected.catalog.endpoint, meta["io.ownerz/endpoint"]);
    checkX402NotLive("mcp", "_meta.io.ownerz/x402", meta["io.ownerz/x402"]);
  }

  // OpenAPI
  const openapi = projections.openapi;
  if (!isRecord(openapi)) {
    add({ surface: "openapi", field: "(surface)", code: "missing_surface", expected: "OpenAPI projection", actual: openapi, message: "OpenAPI projection is missing" });
  } else {
    const paymentInfo = openapi.paymentInfo;
    if (!isRecord(paymentInfo)) {
      add({ surface: "openapi", field: "paymentInfo", code: "missing_surface", expected: "x-payment-info object", actual: paymentInfo, message: "OpenAPI x-payment-info is missing" });
    } else {
      check("openapi", "paymentInfo.protocol", OWNERZ_CREDIT_PROTOCOL, paymentInfo.protocol);
      check("openapi", "paymentInfo.currency", OWNERZ_CREDIT_CURRENCY, paymentInfo.currency);
      check("openapi", "paymentInfo.asset", OWNERZ_CREDIT_ASSET, paymentInfo.asset);
      check("openapi", "paymentInfo.execution", n.execution, paymentInfo.execution);
      check("openapi", "paymentInfo.availability", n.availability, paymentInfo.availability);
      check("openapi", "paymentInfo.quoteBeforeCharge", true, paymentInfo.quoteBeforeCharge);
      check("openapi", "paymentInfo.exactCredits", price.exactCredits, paymentInfo.exactCredits);
      check("openapi", "paymentInfo.exactCreditsRequireQuote", price.exactCreditsRequireQuote, paymentInfo.exactCreditsRequireQuote);
      check("openapi", "paymentInfo.quoteEndpoint", `${o}/api/quote`, paymentInfo.quoteEndpoint);
      checkPriceBlock("openapi", "paymentInfo.price", paymentInfo.price);
      checkX402NotLive("openapi", "paymentInfo.x402", paymentInfo.x402);
      scanForbiddenX402Keys("openapi", "paymentInfo", paymentInfo);
    }
    const pathItem = openapi.pathItem;
    const toolPath = `/api/tools/${n.tool.id}`;
    if (n.execution === "local") {
      if (isRecord(pathItem) && toolPath in pathItem) {
        add({
          surface: "openapi",
          field: `pathItem.${toolPath}`,
          code: "drift",
          expected: undefined,
          actual: "hosted operation for a local tool",
          message: "local tools have no hosted OpenAPI operation",
        });
      }
    } else {
      const operation =
        isRecord(pathItem) && isRecord(pathItem[toolPath]) && isRecord((pathItem[toolPath] as Record<string, unknown>).post)
          ? ((pathItem[toolPath] as Record<string, unknown>).post as Record<string, unknown>)
          : null;
      if (!operation) {
        add({ surface: "openapi", field: `pathItem.${toolPath}.post`, code: "missing_surface", expected: "hosted operation", actual: undefined, message: "hosted tool must have an OpenAPI operation" });
      } else {
        check("openapi", `pathItem.${toolPath}.post.operationId`, `run_${n.tool.id}`, operation.operationId);
        const opPaymentInfo = operation["x-payment-info"];
        if (!isRecord(opPaymentInfo)) {
          add({ surface: "openapi", field: `pathItem.${toolPath}.post.x-payment-info`, code: "missing_surface", expected: "x-payment-info object", actual: opPaymentInfo, message: "operation must carry x-payment-info" });
        } else {
          checkPriceBlock("openapi", `pathItem.${toolPath}.post.x-payment-info.price`, opPaymentInfo.price);
          checkX402NotLive("openapi", `pathItem.${toolPath}.post.x-payment-info.x402`, opPaymentInfo.x402);
          scanForbiddenX402Keys("openapi", `pathItem.${toolPath}.post.x-payment-info`, opPaymentInfo);
        }
      }
    }
  }

  // ERC-8257 pricing
  const erc = projections.erc8257Pricing;
  if (!isRecord(erc)) {
    add({ surface: "erc8257Pricing", field: "(surface)", code: "missing_surface", expected: "ERC-8257 pricing projection", actual: erc, message: "ERC-8257 pricing projection is missing" });
  } else {
    check("erc8257Pricing", "pricingMode", expected.erc8257Pricing.pricingMode, erc.pricingMode);
    check("erc8257Pricing", "pricingModeHint", expected.erc8257Pricing.pricingModeHint, erc.pricingModeHint);
    const entry = Array.isArray(erc.pricing) && isRecord(erc.pricing[0]) ? erc.pricing[0] : null;
    if (!entry) {
      add({ surface: "erc8257Pricing", field: "pricing[0]", code: "missing_surface", expected: "pricing entry", actual: undefined, message: "ERC-8257 pricing entry is missing" });
    } else {
      const want = expected.erc8257Pricing.pricing[0];
      for (const key of ["amount", "amountIsBaseOnly", "asset", "protocol", "baseUsdReference", "creditsPerUsdc", "usdPerCredit", "priceLabel", "exactCreditsRequireQuote"] as const) {
        check("erc8257Pricing", `pricing[0].${key}`, want[key], entry[key]);
      }
      const variable = isRecord(entry.variable) ? entry.variable : {};
      check("erc8257Pricing", "pricing[0].variable.credits", want.variable.credits, variable.credits);
      check("erc8257Pricing", "pricing[0].variable.unit", want.variable.unit, variable.unit);
      check("erc8257Pricing", "pricing[0].variable.usdReference", want.variable.usdReference, variable.usdReference);
    }
    const ioPricing = isRecord(erc["io.ownerz.pricing"]) ? erc["io.ownerz.pricing"] : {};
    const wantIo = expected.erc8257Pricing["io.ownerz.pricing"];
    for (const key of ["model", "kind", "baseCredits", "variableCredits", "variableUnit", "quoteBeforeCharge", "exactCreditsRequireQuote", "creditsPerUsdc", "usdPerCredit", "baseUsdReference", "variableUsdReference", "priceLabel"] as const) {
      check("erc8257Pricing", `io.ownerz.pricing.${key}`, wantIo[key], ioPricing[key]);
    }
    checkX402NotLive("erc8257Pricing", "io.ownerz.pricing.x402", ioPricing.x402);
    scanForbiddenX402Keys("erc8257Pricing", "(surface)", erc);
  }

  // Agent-card skill
  const skill = projections.agentCardSkill;
  if (!isRecord(skill)) {
    add({ surface: "agentCardSkill", field: "(surface)", code: "missing_surface", expected: "agent-card skill projection", actual: skill, message: "agent-card skill projection is missing" });
  } else {
    check("agentCardSkill", "id", expected.agentCardSkill.id, skill.id);
    check("agentCardSkill", "name", expected.agentCardSkill.name, skill.name);
    if (typeof skill.description !== "string" || !skill.description.includes(price.priceLabel)) {
      add({
        surface: "agentCardSkill",
        field: "description",
        code: "drift",
        expected: `description containing "${price.priceLabel}"`,
        actual: skill.description,
        message: "agent-card skill description must carry the canonical price label",
      });
    }
    checkPriceBlock("agentCardSkill", "io.ownerz.price", skill["io.ownerz.price"]);
    check("agentCardSkill", "io.ownerz.execution", n.execution, skill["io.ownerz.execution"]);
    check("agentCardSkill", "io.ownerz.availability", n.availability, skill["io.ownerz.availability"]);
    checkX402NotLive("agentCardSkill", "io.ownerz.x402", skill["io.ownerz.x402"]);
  }

  // Quote price fields (only when the bundle carries a quote)
  const quoteFields = projections.quotePriceFields;
  if (quoteFields !== undefined) {
    if (!isRecord(quoteFields)) {
      add({ surface: "quotePriceFields", field: "(surface)", code: "invalid_surface", expected: "quote price fields", actual: quoteFields, message: "quote price fields must be an object" });
    } else {
      const credits = quoteFields.credits;
      let rebuilt: QuotePriceFields | null = null;
      if (typeof credits === "number") {
        try {
          rebuilt = projectQuotePriceFields(tool, credits, {
            creditsIsMaximum: quoteFields.credits_is_maximum === true,
          });
        } catch {
          rebuilt = null;
        }
      }
      if (!rebuilt) {
        add({
          surface: "quotePriceFields",
          field: "credits",
          code: "quote_price_inconsistent",
          expected: `credits consistent with ${price.kind} price ${price.priceLabel}`,
          actual: credits,
          message: "quoted credits contradict the manifest price model",
        });
      } else {
        for (const key of [
          "tool_id", "credits", "price_label", "price_kind", "base_credits",
          "variable_credits", "variable_unit", "usd_reference",
          "usd_reference_is_estimate", "equivalence", "currency",
          "credits_per_usdc", "usd_per_credit", "quote_before_charge",
        ] as const) {
          check("quotePriceFields", key, rebuilt[key], quoteFields[key], "quote_price_inconsistent");
        }
        check(
          "quotePriceFields",
          "credits_is_maximum",
          rebuilt.credits_is_maximum,
          quoteFields.credits_is_maximum,
          "quote_price_inconsistent",
        );
      }
    }
  }

  return { ok: issues.length === 0, toolId: n.tool.id, issues, truncated };
}

/** Throwing form of validateToolProjections, for CI/release gates. */
export function assertToolProjections(
  tool: ToolManifest,
  projections: unknown,
  origin: string,
): ToolProjectionDriftReport {
  const report = validateToolProjections(tool, projections, origin);
  if (!report.ok) throw new ToolProjectionDriftError(report);
  return report;
}

/**
 * Set-level drift check: every manifest projectable, ids and slugs
 * unique, and supplied derived fields honest. Returns one report per
 * tool plus set-level issues under the synthetic id "(set)".
 */
export function validateToolManifestSet(tools: readonly ToolManifest[]): {
  ok: boolean;
  reports: ToolProjectionDriftReport[];
  duplicateIds: string[];
  duplicateSlugs: string[];
} {
  if (!Array.isArray(tools) || tools.length > TOOL_PROJECTION_MAX_TOOLS) {
    throw new ToolProjectionError(
      "invalid_tool_manifest",
      `tool set must be an array of at most ${TOOL_PROJECTION_MAX_TOOLS} manifests`,
    );
  }
  const seenIds = new Map<string, number>();
  const seenSlugs = new Map<string, number>();
  const reports: ToolProjectionDriftReport[] = [];
  for (const tool of tools) {
    const n = normalizeTool(tool);
    seenIds.set(n.tool.id, (seenIds.get(n.tool.id) ?? 0) + 1);
    seenSlugs.set(n.slug, (seenSlugs.get(n.slug) ?? 0) + 1);
    // A bundle generated from the manifest can only drift through the
    // manifest's own supplied derived fields, which is exactly the
    // set-level check wanted here.
    reports.push(
      validateToolProjections(tool, projectToolProjections(tool, "https://ownerz.invalid"), "https://ownerz.invalid"),
    );
  }
  const duplicateIds = [...seenIds.entries()].filter(([, c]) => c > 1).map(([id]) => id);
  const duplicateSlugs = [...seenSlugs.entries()].filter(([, c]) => c > 1).map(([slug]) => slug);
  return {
    ok: duplicateIds.length === 0 && duplicateSlugs.length === 0 && reports.every((r) => r.ok),
    reports,
    duplicateIds,
    duplicateSlugs,
  };
}
