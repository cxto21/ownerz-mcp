import type { ToolManifest } from "./tools/registry";

export type { ToolManifest, ToolModule } from "./tools/registry";
export { TOOLS, TOOL_MODULES, findTool, searchTools, quoteCredits } from "./tools/registry";


// Bounded manifest construction: catalog entries are internal today, but a
// contributed or misconfigured manifest must not be able to amplify into an
// unbounded served document. Oversized fields fail closed instead of being
// truncated, because a truncated price, endpoint, or schema would lie.
export const CATALOG_MANIFEST_MAX_ORIGIN_CHARS = 2_048;
export const CATALOG_MANIFEST_MAX_SCHEMA_ENTRIES = 64;
export const CATALOG_MANIFEST_MAX_TITLE_CHARS = 256;
export const CATALOG_MANIFEST_MAX_DESCRIPTION_CHARS = 2_048;
export const CATALOG_MANIFEST_MAX_FIELD_CHARS = 256;
export const CATALOG_MANIFEST_MAX_CREDITS = 1_000_000;

function boundedField(value: unknown, field: string, maxChars: number): string {
  if (typeof value !== "string" || value.length > maxChars) {
    throw new Error(`catalog manifest ${field} must be a string of at most ${maxChars} characters`);
  }
  return value;
}

function boundedCredits(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > CATALOG_MANIFEST_MAX_CREDITS) {
    throw new Error(`catalog manifest ${field} must be a finite number from 0 to ${CATALOG_MANIFEST_MAX_CREDITS}`);
  }
  return value;
}

function schemaProperties(schema: Record<string, string>, field: string) {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
    throw new Error(`catalog manifest ${field} schema must be an object`);
  }
  const entries = Object.entries(schema);
  if (entries.length > CATALOG_MANIFEST_MAX_SCHEMA_ENTRIES) {
    throw new Error(
      `catalog manifest ${field} schema exceeds ${CATALOG_MANIFEST_MAX_SCHEMA_ENTRIES} entries`,
    );
  }
  return Object.fromEntries(
    entries.map(([key, description]) => {
      if (!/^[A-Za-z][A-Za-z0-9_.-]{0,127}$/.test(key)) {
        throw new Error(`catalog manifest ${field} schema has an invalid field name`);
      }
      return [
        key,
        {
          type: "string",
          description: boundedField(description, `${field}.${key}`, CATALOG_MANIFEST_MAX_DESCRIPTION_CHARS),
        },
      ];
    }),
  );
}

const DEVELOPER_PACK_REQUIRED: Record<string, string[]> = {
  jwt_decode: ["token"],
  regex_test: ["pattern", "sample"],
  text_diff: ["before", "after"],
  cron_explain: ["expression"],
  csv_json_convert: ["data"],
  url_safety_check: ["url"],
};

export function erc8257Manifest(tool: ToolManifest, origin: string) {
  if (!tool || typeof tool !== "object") {
    throw new Error("catalog manifest tool must be an object");
  }
  if (typeof tool.id !== "string" || !/^[a-z][a-z0-9_]{0,63}$/.test(tool.id)) {
    throw new Error("catalog manifest tool id is invalid");
  }
  if (tool.execution !== undefined && tool.execution !== "hosted" && tool.execution !== "local") {
    throw new Error("catalog manifest tool execution is invalid");
  }
  const boundedOrigin = boundedField(origin, "origin", CATALOG_MANIFEST_MAX_ORIGIN_CHARS).replace(/\/+$/, "");
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(boundedOrigin);
  } catch {
    throw new Error("catalog manifest origin must be a valid http or https origin");
  }
  if (
    (parsedOrigin.protocol !== "https:" && parsedOrigin.protocol !== "http:") ||
    parsedOrigin.username ||
    parsedOrigin.password ||
    parsedOrigin.search ||
    parsedOrigin.hash
  ) {
    throw new Error("catalog manifest origin must be a valid http or https origin");
  }
  const title = boundedField(tool.title, "title", CATALOG_MANIFEST_MAX_TITLE_CHARS);
  const description = boundedField(tool.description, "description", CATALOG_MANIFEST_MAX_DESCRIPTION_CHARS);
  const inputProperties = schemaProperties(tool.input, "input");
  const outputProperties = schemaProperties(tool.output, "output");
  const baseCredits = boundedCredits(tool.baseCredits, "baseCredits");
  const variableCredits = boundedCredits(tool.variableCredits, "variableCredits");
  const slug = tool.id.replaceAll("_", "-");
  return {
    type: "https://ercs.ethereum.org/ERCS/erc-8257#tool-manifest-v1",
    name: `Ownerz ${title}`,
    description,
    endpoint: tool.execution === "local" ? "local://ownerz-private-brain" : `${boundedOrigin}/api/tools/${tool.id}`,
    inputs: {
      type: "object",
      properties: inputProperties,
      // Legacy tools keep their historical required list; the developer
      // pack declares its real required fields (none of them is "text").
      required: tool.execution === "local"
        ? Object.keys(tool.input).slice(0, 1)
        : DEVELOPER_PACK_REQUIRED[tool.id]
          ?? (tool.id === "pdf_to_text" ? ["pdf_base64"] : tool.id === "get_balance" ? [] : ["text"]),
    },
    outputs: {
      type: "object",
      properties: outputProperties,
    },
    version: "0.6.2",
    image: "https://ownerz.pages.dev/images/ownerz_logotype.png",
    tags: ["ai", "security", "privacy", "documents", slug],
    pricing: [{
      amount: String(baseCredits),
      asset: "ownerz:credit",
      protocol: "ownerz-prepaid-credits",
      variable: {
        credits: variableCredits,
        unit: boundedField(tool.variableUnit, "variableUnit", CATALOG_MANIFEST_MAX_FIELD_CHARS),
        usdReference: tool.variableUsdReference === undefined
          ? undefined
          : boundedCredits(tool.variableUsdReference, "variableUsdReference"),
      },
      baseUsdReference: tool.baseUsdReference === undefined
        ? undefined
        : boundedCredits(tool.baseUsdReference, "baseUsdReference"),
      creditsPerUsdc: 100, usdPerCredit: 0.01,
      priceLabel: tool.priceLabel === undefined
        ? undefined
        : boundedField(tool.priceLabel, "priceLabel", CATALOG_MANIFEST_MAX_FIELD_CHARS),
    }],
    access: tool.execution === "local" ? { type: "local", agent: "context-agent/bin/ownerz-context.mjs", protonDrive: "bring your own account via official Drive CLI or manual download" } : { type: "bearer", trial: "POST /api/trial-key after wallet verification", initial_grants: "Sepolia 100 welcome + 25 trial = 125; mainnet 25 trial expiring 30 days after grant; purchased credits do not expire", trial_requires: "wallet-verified account", full: "Starknet wallet SNIP-12 challenge first" },
    verifiability: {
      privacyLevel: boundedField(tool.privacyLevel, "privacyLevel", 64),
      contentAccess: boundedField(tool.contentAccess, "contentAccess", 64),
      retention: boundedField(tool.retention, "retention", 64),
      transport: boundedField(tool.transport, "transport", 64),
      receipt: tool.execution === "local" ? "local execution; no hosted receipt" : "Ed25519 + ML-DSA-44 co-signed where supported, content-free",
      execution: tool.execution ?? "hosted",
    },
    "io.ownerz.networkCost": {
      marginal_cost: tool.marginal_cost ?? null,
      networks: tool.networks ?? [],
      mainnet_only_modes: tool.mainnet_only_modes ?? [],
      cost_note: tool.cost_note ?? null,
    },
    "io.ownerz.registrationStatus": "pre-registration; creatorAddress and onchain ERC-8257 registration pending",
    "io.ownerz.mcpEndpoint": `${boundedOrigin}/mcp`,
    "io.ownerz.manifestSlug": slug,
  };
}
