import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { toBase64 } from "../crypto";
import { boundedOptionalText, requireText } from "./shared";
import { OwnerzError } from "../types";
import type { ToolModule } from "./types";
import { LIMITS } from "../tokenomics";
import { MAX_RENDERED_PAGES } from "./markdown-to-pdf";

// Standard PDF fonts use WinAnsi encoding; pdf-lib throws on glyphs
// outside it (emoji, CJK, tabs). Replace those with "?" instead of
// crashing the job, keeping the full WinAnsi repertoire (euro sign,
// curly quotes, em dash, bullet, ellipsis) intact.
const WINANSI_EXTRA = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
const NON_WINANSI = new RegExp(`[^\\x20-\\x7E\\xA0-\\xFF${WINANSI_EXTRA}]`, "g");
const NON_WINANSI_BODY = new RegExp(`[^\\n\\x20-\\x7E\\xA0-\\xFF${WINANSI_EXTRA}]`, "g");
function sanitize(text: string, body = false): string {
  return text.replace(body ? NON_WINANSI_BODY : NON_WINANSI, "?");
}

export const textToPdfTool: ToolModule = {
  manifest: {
    id: "text_to_pdf", family: "documents", title: "Text to PDF",
    description: "Create a clean PDF from plain text.",
    taskKeywords: ["pdf", "create", "convert", "text", "document"],
    baseCredits: 8, variableUnit: "5,000 characters", variableCredits: 1,
    privacyLevel: "sandbox", contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry", transport: "hybrid_tls_where_negotiated",
    provider: "ownerz",
    input: { text: "Plain text, maximum 100,000 characters", title: "Optional title" },
    output: { pdf_base64: "Base64 PDF" },
  },
  async run(input) {
    const text = sanitize(requireText(input), true);
    const title = sanitize(boundedOptionalText(input.title, 120, "Ownerz document"));
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const lines: string[] = [];
    for (const paragraph of text.split(/\n{2,}/)) {
      let line = "";
      for (const word of paragraph.replace(/\s+/g, " ").split(" ")) {
        const candidate = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(candidate, 11) > 495 && line) { lines.push(line); line = word; }
        else line = candidate;
      }
      if (line) lines.push(line);
      lines.push("");
    }
    let page = pdf.addPage([595, 842]);
    let y = 790;
    page.drawText(title, { x: 50, y, size: 18, font: bold, color: rgb(0.05, 0.08, 0.16) });
    y -= 36;
    for (const line of lines) {
      if (y < 55) {
        // Same rendered-page bound as markdown_to_pdf: short-paragraph
        // input must not amplify into thousands of pages.
        if (pdf.getPageCount() >= MAX_RENDERED_PAGES) {
          throw new OwnerzError("output_too_large", `Rendered PDF exceeds ${MAX_RENDERED_PAGES} pages; credits refunded`, 413);
        }
        page = pdf.addPage([595, 842]); y = 790;
      }
      if (line) page.drawText(line, { x: 50, y, size: 11, font, color: rgb(0.08, 0.1, 0.14) });
      y -= 16;
    }
    const bytes = await pdf.save();
    if (bytes.length > LIMITS.providerOutputBytes) {
      throw new OwnerzError("output_too_large", "Rendered PDF exceeds the Ownerz size cap; credits refunded", 413);
    }
    return { pdf_base64: toBase64(bytes) };
  },
};
