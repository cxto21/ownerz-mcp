import { extractText, getDocumentProxy } from "unpdf";
import { decodeBase64Capped } from "./shared";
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
    // Encoded length is checked before decoding allocates anything.
    const bytes = decodeBase64Capped(input.pdf_base64, MAX_PDF_BYTES, "pdf_base64");
    // Parser failures fail closed with a fixed message: the raw parser
    // error can echo document internals and is never forwarded.
    let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
    try {
      pdf = await getDocumentProxy(bytes);
    } catch {
      throw new OwnerzError("invalid_input", "pdf_base64 is not a readable PDF");
    }
    if (!Number.isFinite(pdf.numPages) || pdf.numPages < 1) {
      throw new OwnerzError("invalid_input", "pdf_base64 is not a readable PDF");
    }
    if (pdf.numPages > 100) throw new OwnerzError("input_too_large", "PDF exceeds 100 pages", 413);
    let extracted: Awaited<ReturnType<typeof extractText>>;
    try {
      extracted = await extractText(pdf, { mergePages: true });
    } catch {
      throw new OwnerzError("invalid_input", "pdf_base64 is not a readable PDF");
    }
    if (typeof extracted.text !== "string") {
      throw new OwnerzError("provider_failed", "PDF text extraction failed; credits refunded", 502);
    }
    if (extracted.text.length > LIMITS.pdfOutputChars) throw new OwnerzError("output_too_large", "Extracted text exceeds 1,000,000 characters; credits refunded", 413);
    const pages = Number.isFinite(extracted.totalPages) && extracted.totalPages >= 1
      ? Math.min(extracted.totalPages, pdf.numPages)
      : pdf.numPages;
    return { text: extracted.text, pages };
  },
};
