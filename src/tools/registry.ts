import { OwnerzError } from "../types";
import { certSearchTool } from "./cert-search";
import { zorProxyTool } from "./zor-proxy";
import { cleanMetadataTool } from "./clean-metadata";
import { detectPiiTool } from "./detect-pii";
import { extractPaletteTool } from "./extract-palette";
import { getBalanceTool } from "./get-balance";
import { jsonValidateRepairTool } from "./json-validate-repair";
import { imageResizeTool } from "./image-resize";
import { markdownToPdfTool } from "./markdown-to-pdf";
import { ocrImageTool } from "./ocr-image";
import { pdfToMarkdownTool } from "./pdf-to-markdown";
import { pdfToTextTool } from "./pdf-to-text";
import { qrGenerateTool } from "./qr-generate";
import { websiteScreenshotTool } from "./website-screenshot";
import { privateBrainTools } from "./private-brain";
import { privateAgentTool } from "./private-agent";
import { redactPiiTool } from "./redact-pii";
import { removeBackgroundTool } from "./remove-background";
import { secretScanTool } from "./secret-scan";
import { summarizeTool } from "./summarize";
import { transcribeVideoTool } from "./transcribe-video";
import { verifyReceiptTool } from "./verify-receipt";
import { textToPdfTool } from "./text-to-pdf";
import type { ToolManifest, ToolModule } from "./types";
import { creditsToUsd, formatUsd } from "../pricing";
import { validateToolInput, validateToolInputStructure, validatedImage, validatedMedia } from "../tokenomics";

export type { ToolManifest, ToolModule } from "./types";

// The core imports only this registry. Each tool owns its manifest and, for
// hosted tools, its execution in its own module under src/tools/.
export const TOOL_MODULES: ToolModule[] = [
  pdfToTextTool, pdfToMarkdownTool, textToPdfTool, markdownToPdfTool, redactPiiTool, summarizeTool, getBalanceTool,
  verifyReceiptTool, cleanMetadataTool, secretScanTool, detectPiiTool, jsonValidateRepairTool, extractPaletteTool, removeBackgroundTool,
  imageResizeTool, qrGenerateTool, ocrImageTool, transcribeVideoTool, websiteScreenshotTool, certSearchTool, zorProxyTool,
  ...privateBrainTools, privateAgentTool,
];

// Normalize availability for every catalog entry: tools that do not declare
// it are live, so /api/catalog never mixes present and missing fields.
export const TOOLS: ToolManifest[] = TOOL_MODULES.map(({manifest:m}) => ({...m,availability:m.availability??"live",baseUsdReference:creditsToUsd(m.baseCredits),variableUsdReference:creditsToUsd(m.variableCredits),priceLabel:m.baseCredits===0?"Free ($0)":`from ${formatUsd(m.baseCredits)} (${m.baseCredits} credits)`}));

export function findTool(id: string): ToolManifest | undefined {
  return TOOLS.find((tool) => tool.id === id);
}

export function searchTools(query: string): ToolManifest[] {
  const terms = query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (!terms.length) return TOOLS;
  return TOOLS.map((tool) => {
    const haystack = `${tool.id} ${tool.family} ${tool.title} ${tool.description} ${tool.taskKeywords.join(" ")}`.toLowerCase();
    return { tool, score: terms.reduce((sum, term) => sum + (haystack.includes(term) ? 1 : 0), 0) };
  }).filter(({ score }) => score > 0).sort((a, b) => b.score - a.score).map(({ tool }) => tool);
}

export function quoteCredits(tool: ToolManifest, input: Record<string, unknown>): number {
  validateToolInput(tool, input);
  if (tool.baseCredits === 0 && tool.variableCredits === 0) return 0;
  if (tool.id === "remove_background" || tool.id === "ocr_image" || tool.id === "image_resize") {
    const megapixels = Math.ceil(validatedImage(input).info.pixels / 1_000_000);
    const included = tool.id === "image_resize" ? 2 : 4;
    return tool.baseCredits + Math.max(0, megapixels - included) * tool.variableCredits;
  }
  if (tool.id === "transcribe_video") {
    // Base covers the first billed minute; each extra started minute adds.
    return tool.baseCredits + (validatedMedia(input).billedMinutes - 1) * tool.variableCredits;
  }
  if (tool.id === "get_balance" || tool.execution === "local") return 0;
  if (tool.id === "pdf_to_text" || tool.id === "pdf_to_markdown") {
    const bytes = Math.ceil(String(input.pdf_base64 ?? "").length * 0.75);
    return tool.baseCredits + Math.ceil(bytes / 100_000) * tool.variableCredits;
  }
  const chars = String(input.text ?? "").length;
  return tool.baseCredits + Math.ceil(chars / 5_000) * tool.variableCredits;
}

export async function runDeterministicTool(toolId: string, input: Record<string, unknown>, env?: import("../types").Env): Promise<unknown> {
  const tool = TOOL_MODULES.find((item) => item.manifest.id === toolId);
  if (!tool?.run) throw new OwnerzError("tool_not_executable", `Tool ${toolId} cannot be executed through run_tool`, 400);
  // Structural bounds before execution, so direct callers cannot bypass
  // the allowlist/size/finite checks by skipping quoteCredits. Per-field
  // semantic validation stays in quoteCredits/core and inside run(),
  // preserving each tool's existing error precedence (provider gating
  // before payload decoding).
  validateToolInputStructure(tool.manifest, input);
  return tool.run(input, env);
}
