import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { toBase64 } from "../crypto";
import { requireText } from "./shared";
import type { ToolModule } from "./types";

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
    const text = requireText(input);
    const title = String(input.title ?? "Ownerz document").slice(0, 120);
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
      if (y < 55) { page = pdf.addPage([595, 842]); y = 790; }
      if (line) page.drawText(line, { x: 50, y, size: 11, font, color: rgb(0.08, 0.1, 0.14) });
      y -= 16;
    }
    return { pdf_base64: toBase64(await pdf.save()) };
  },
};
