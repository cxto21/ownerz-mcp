import { OwnerzError } from "../types";
import { certSearchTool } from "./cert-search";
import { fileReputationTool } from "./file-reputation";
import { invoicePdfTool } from "./invoice-pdf";
import { mediaInspectTool } from "./media-inspect";
import { everydayHostedTools } from "./everyday-hosted";
import { wikipediaSearchTool } from "./wikipedia-search";
import { agentDiscoveryTool } from "./agent-discovery";
import { toolDiscoveryTool } from "./tool-discovery";
import { zorProxyTool } from "./zor-proxy";
import { cleanMetadataTool } from "./clean-metadata";
import { detectPiiTool } from "./detect-pii";
import { extractPaletteTool } from "./extract-palette";
import { getBalanceTool } from "./get-balance";
import { jsonValidateRepairTool } from "./json-validate-repair";
import { developerPackTools } from "./developer-pack";
import { imageResizeTool } from "./image-resize";
import { markdownToPdfTool } from "./markdown-to-pdf";
import { ocrImageTool } from "./ocr-image";
import { pdfToMarkdownTool } from "./pdf-to-markdown";
import { pdfToTextTool } from "./pdf-to-text";
import { qrGenerateTool } from "./qr-generate";
import { websiteScreenshotTool } from "./website-screenshot";
import { privateBrainTools } from "./private-brain";
import { privateAgentTool } from "./private-agent";
import { protonTranslateTool } from "./proton-translate";
import { redactPiiTool } from "./redact-pii";
import { removeBackgroundTool } from "./remove-background";
import { secretScanTool } from "./secret-scan";
import { summarizeTool } from "./summarize";
import { transcribeVideoTool } from "./transcribe-video";
import { verifyReceiptTool } from "./verify-receipt";
import { textToPdfTool } from "./text-to-pdf";
import type { ToolManifest, ToolModule } from "./types";
import { creditsToUsd, formatUsd } from "../pricing";
import { toolCostClassification } from "../tool-cost";
import { projectPriceLabel } from "../tool-projections";
import { validateToolInput, validateToolInputStructure, validatedImage, validatedMedia } from "../tokenomics";

export type { ToolManifest, ToolModule } from "./types";

// The core imports only this registry. Each tool owns its manifest and, for
// hosted tools, its execution in its own module under src/tools/.
export const TOOL_MODULES: ToolModule[] = [
  pdfToTextTool, pdfToMarkdownTool, textToPdfTool, markdownToPdfTool, redactPiiTool, summarizeTool, getBalanceTool,
  verifyReceiptTool, cleanMetadataTool, secretScanTool, detectPiiTool, jsonValidateRepairTool, ...developerPackTools, extractPaletteTool, removeBackgroundTool,
  imageResizeTool, qrGenerateTool, ocrImageTool, transcribeVideoTool, websiteScreenshotTool, certSearchTool, fileReputationTool, invoicePdfTool, mediaInspectTool, wikipediaSearchTool, agentDiscoveryTool, toolDiscoveryTool, zorProxyTool,
  ...privateBrainTools, privateAgentTool, protonTranslateTool, ...everydayHostedTools,
];

// Normalize availability for every catalog entry: tools that do not declare
// it are live, so /api/catalog never mixes present and missing fields.
// Every served manifest carries its marginal-cost classification and
// allowed networks (slice 0.6). toolCostClassification fails closed on
// an unclassified tool, so a new tool cannot ship without declaring
// what one run costs Ownerz and where it may run.
export const TOOLS: ToolManifest[] = TOOL_MODULES.map(({manifest:m}) => {
  const cost = toolCostClassification(m.id);
  return {...m,availability:m.availability??"live",baseUsdReference:creditsToUsd(m.baseCredits),variableUsdReference:creditsToUsd(m.variableCredits),priceLabel:projectPriceLabel(m),
    marginal_cost:cost.marginal_cost,networks:[...cost.networks],
    ...(cost.mainnet_only_modes?{mainnet_only_modes:[...cost.mainnet_only_modes]}:{}),
    ...(cost.cost_note?{cost_note:cost.cost_note}:{})};
});

// Bounded registry surfaces (Starknet L1 PQC practice: bounded inputs,
// fail closed). A catalog query is a short task phrase, never a document:
// oversized queries and term lists are rejected instead of being scanned,
// and results are capped so the response cannot grow with the catalog.
export const SEARCH_QUERY_MAX_CHARS = 512;
export const SEARCH_QUERY_MAX_TERMS = 32;
export const SEARCH_RESULTS_MAX = 50;
// Per-component credit cap, aligned with the catalog manifest bound
// (CATALOG_MANIFEST_MAX_CREDITS in catalog.ts). Prices are whole credits:
// a fractional, negative, non-finite, or oversized component is a
// misconfigured manifest and must fail closed, never quote a price that
// undercharges (or mints credits) downstream.
export const TOOL_CREDITS_MAX = 1_000_000;
// Final quote invariant. With the component cap above and the input
// bounds in tokenomics.ts (at most ~56 variable units), a legitimate
// quote stays far below this; exceeding it means the pricing inputs
// cannot be trusted, so the quote is rejected rather than clamped down.
export const QUOTE_CREDITS_MAX = 100_000_000;
const TOOL_ID_MAX_CHARS = 64;

export function findTool(id: string): ToolManifest | undefined {
  if (typeof id !== "string" || id.length > TOOL_ID_MAX_CHARS) return undefined;
  return TOOLS.find((tool) => tool.id === id);
}

export function searchTools(query: string): ToolManifest[] {
  if (typeof query !== "string") {
    throw new OwnerzError("invalid_input", "query must be a string");
  }
  if (query.length > SEARCH_QUERY_MAX_CHARS) {
    throw new OwnerzError("input_too_large", `query exceeds ${SEARCH_QUERY_MAX_CHARS} characters`, 413);
  }
  const terms = query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (terms.length > SEARCH_QUERY_MAX_TERMS) {
    throw new OwnerzError("input_too_large", `query exceeds ${SEARCH_QUERY_MAX_TERMS} terms`, 413);
  }
  // A copy, never the catalog array itself: callers must not mutate TOOLS.
  if (!terms.length) return TOOLS.slice(0, SEARCH_RESULTS_MAX);
  return TOOLS.map((tool) => {
    const haystack = `${tool.id} ${tool.family} ${tool.title} ${tool.description} ${tool.taskKeywords.join(" ")}`.toLowerCase();
    return { tool, score: terms.reduce((sum, term) => sum + (haystack.includes(term) ? 1 : 0), 0) };
  }).filter(({ score }) => score > 0).sort((a, b) => b.score - a.score)
    .slice(0, SEARCH_RESULTS_MAX).map(({ tool }) => tool);
}

function boundedToolCredits(value: unknown, field: "baseCredits" | "variableCredits"): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > TOOL_CREDITS_MAX) {
    throw new OwnerzError(
      "invalid_tool_manifest",
      `tool ${field} must be an integer between 0 and ${TOOL_CREDITS_MAX.toLocaleString("en-US")}`,
      500,
    );
  }
  return value === 0 ? 0 : value; // normalize -0
}

function assertQuoteCredits(credits: number): number {
  if (!Number.isSafeInteger(credits) || credits < 0 || credits > QUOTE_CREDITS_MAX) {
    throw new OwnerzError("invalid_tool_manifest", "tool quote is outside the bounded credit range", 500);
  }
  return credits === 0 ? 0 : credits;
}

export function quoteCredits(tool: ToolManifest, input: Record<string, unknown>): number {
  // Manifest pricing is validated before any input decoding, and an
  // unknown execution scheme fails closed instead of guessing a price.
  // This runs even for free/local tools, so a corrupted manifest can
  // never silently quote 0 (or a negative amount) for paid work.
  if (!tool || typeof tool !== "object" || typeof tool.id !== "string"
    || !tool.id || tool.id.length > TOOL_ID_MAX_CHARS) {
    throw new OwnerzError("invalid_tool_manifest", "tool manifest id is invalid", 500);
  }
  if (tool.execution !== undefined && tool.execution !== "hosted" && tool.execution !== "local") {
    throw new OwnerzError("invalid_tool_manifest", "tool execution is invalid", 500);
  }
  const baseCredits = boundedToolCredits(tool.baseCredits, "baseCredits");
  const variableCredits = boundedToolCredits(tool.variableCredits, "variableCredits");
  validateToolInput(tool, input);
  if (baseCredits === 0 && variableCredits === 0) return 0;
  let credits: number;
  if (tool.id === "remove_background" || tool.id === "ocr_image" || tool.id === "image_resize") {
    const megapixels = Math.ceil(validatedImage(input).info.pixels / 1_000_000);
    const included = tool.id === "image_resize" ? 2 : 4;
    credits = baseCredits + Math.max(0, megapixels - included) * variableCredits;
  } else if (tool.id === "transcribe_video") {
    // Base covers the first billed minute; each extra started minute adds.
    credits = baseCredits + (validatedMedia(input).billedMinutes - 1) * variableCredits;
  } else if (tool.id === "get_balance" || tool.execution === "local") {
    return 0;
  } else if (tool.id === "pdf_to_text" || tool.id === "pdf_to_markdown") {
    const bytes = Math.ceil(String(input.pdf_base64 ?? "").length * 0.75);
    credits = baseCredits + Math.ceil(bytes / 100_000) * variableCredits;
  } else {
    const chars = String(input.text ?? "").length;
    credits = baseCredits + Math.ceil(chars / 5_000) * variableCredits;
  }
  return assertQuoteCredits(credits);
}

export async function runDeterministicTool(toolId: string, input: Record<string, unknown>, env?: import("../types").Env): Promise<unknown> {
  const tool = typeof toolId === "string" && toolId.length <= TOOL_ID_MAX_CHARS
    ? TOOL_MODULES.find((item) => item.manifest.id === toolId)
    : undefined;
  if (!tool?.run) {
    // Echo at most the bounded id, never an unbounded caller string.
    const shown = typeof toolId === "string" ? toolId.slice(0, TOOL_ID_MAX_CHARS) : "unknown";
    throw new OwnerzError("tool_not_executable", `Tool ${shown} cannot be executed through run_tool`, 400);
  }
  // Structural bounds before execution, so direct callers cannot bypass
  // the allowlist/size/finite checks by skipping quoteCredits. Per-field
  // semantic validation stays in quoteCredits/core and inside run(),
  // preserving each tool's existing error precedence (provider gating
  // before payload decoding).
  validateToolInputStructure(tool.manifest, input);
  return tool.run(input, env);
}
