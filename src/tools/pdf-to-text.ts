import { extractText, getDocumentProxy } from "unpdf";
import { fromBase64 } from "../crypto";
import { OwnerzError } from "../types";
import type { ToolModule } from "./types";
import { LIMITS } from "../tokenomics";

const MAX_PDF_BYTES = 5_000_000;

export const pdfToTextTool: ToolModule = {
  manifest: {
    id: "pdf_to_text", family: "documents", title: "PDF to text",
    description: "Extract text from a small PDF without retaining the document.",
    taskKeywords: ["pdf", "extract", "text", "document", "read"],
    baseCredits: 10, variableUnit: "100 KB", variableCredits: 2,
    privacyLevel: "sandbox", contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry", transport: "hybrid_tls_where_negotiated",
    provider: "ownerz",
    input: { pdf_base64: "Base64 PDF, maximum 5 MB" },
    output: { text: "Extracted text", pages: "Page count" },
  },
  async run(input) {
    const bytes = fromBase64(String(input.pdf_base64 ?? ""));
    if (!bytes.length) throw new OwnerzError("invalid_input", "pdf_base64 is required");
    if (bytes.length > MAX_PDF_BYTES) throw new OwnerzError("input_too_large", "PDF exceeds 5 MB", 413);
    const pdf = await getDocumentProxy(bytes);
    if (pdf.numPages > 100) throw new OwnerzError("input_too_large", "PDF exceeds 100 pages", 413);
    const extracted = await extractText(pdf, { mergePages: true });
    if (extracted.text.length > LIMITS.pdfOutputChars) throw new OwnerzError("output_too_large", "Extracted text exceeds 1,000,000 characters; credits refunded", 413);
    return { text: extracted.text, pages: extracted.totalPages };
  },
};
