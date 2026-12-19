import { extractText, getDocumentProxy } from "unpdf";
import { fromBase64 } from "../crypto";
import { OwnerzError } from "../types";
import type { ToolModule } from "./types";
import { LIMITS } from "../tokenomics";

const MAX_PDF_BYTES = 5_000_000;

// Heuristic structure recovery: short ALL-CAPS or numbered lines become
// headings, bullet glyphs become list items, pages are separated. This is
// deterministic text extraction, not layout AI; tables are not reconstructed.
function toMarkdown(pages: string[]): string {
  const out: string[] = [];
  pages.forEach((page, index) => {
    if (index > 0) out.push("", "---", "");
    for (const rawLine of page.split(/\n/)) {
      const line = rawLine.trim();
      if (!line) { out.push(""); continue; }
      const bullet = line.match(/^[•·▪◦*-]\s+(.*)$/);
      if (bullet) { out.push(`- ${bullet[1]}`); continue; }
      const numbered = line.match(/^(\d+(?:\.\d+)*)[.)]\s+(.{3,80})$/);
      const isCaps = line.length >= 3 && line.length <= 80 && line === line.toUpperCase() && /[A-Z]/.test(line);
      if (isCaps) out.push("", `## ${line.charAt(0)}${line.slice(1).toLowerCase()}`, "");
      else if (numbered && !/[.!?]$/.test(numbered[2])) out.push("", `### ${numbered[1]}. ${numbered[2]}`, "");
      else out.push(line);
    }
  });
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export const pdfToMarkdownTool: ToolModule = {
  manifest: {
    id: "pdf_to_markdown", family: "documents", title: "PDF to Markdown",
    description: "Extract a small PDF as Markdown with headings, lists, and page breaks recovered heuristically. Tables are not reconstructed.",
    taskKeywords: ["pdf", "markdown", "convert", "extract", "document", "md"],
    baseCredits: 10, variableUnit: "100 KB", variableCredits: 2,
    privacyLevel: "sandbox", contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry", transport: "hybrid_tls_where_negotiated",
    provider: "ownerz",
    input: { pdf_base64: "Base64 PDF, maximum 5 MB / 100 pages" },
    output: { markdown: "Markdown text", pages: "Page count" },
  },
  async run(input) {
    const bytes = fromBase64(String(input.pdf_base64 ?? ""));
    if (!bytes.length) throw new OwnerzError("invalid_input", "pdf_base64 is required");
    if (bytes.length > MAX_PDF_BYTES) throw new OwnerzError("input_too_large", "PDF exceeds 5 MB", 413);
    const pdf = await getDocumentProxy(bytes);
    if (pdf.numPages > 100) throw new OwnerzError("input_too_large", "PDF exceeds 100 pages", 413);
    const extracted = await extractText(pdf, { mergePages: false });
    const pages = Array.isArray(extracted.text) ? extracted.text : [extracted.text];
    const markdown = toMarkdown(pages);
    if (markdown.length > LIMITS.pdfOutputChars) throw new OwnerzError("output_too_large", "Extracted Markdown exceeds 1,000,000 characters; credits refunded", 413);
    return { markdown, pages: extracted.totalPages };
  },
};
