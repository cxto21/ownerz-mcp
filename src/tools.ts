import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { extractText, getDocumentProxy } from "unpdf";
import { fromBase64, toBase64 } from "./crypto";
import { OwnerzError } from "./types";

const MAX_TEXT = 100_000;
const MAX_PDF_BYTES = 5_000_000;

function requireText(input: Record<string, unknown>): string {
  const text = String(input.text ?? "");
  if (!text.trim()) throw new OwnerzError("invalid_input", "text is required");
  if (text.length > MAX_TEXT) throw new OwnerzError("input_too_large", "text exceeds 100,000 characters", 413);
  return text;
}

export async function runDeterministicTool(toolId: string, input: Record<string, unknown>): Promise<unknown> {
  switch (toolId) {
    case "pdf_to_text": {
      const bytes = fromBase64(String(input.pdf_base64 ?? ""));
      if (!bytes.length) throw new OwnerzError("invalid_input", "pdf_base64 is required");
      if (bytes.length > MAX_PDF_BYTES) throw new OwnerzError("input_too_large", "PDF exceeds 5 MB", 413);
      const pdf = await getDocumentProxy(bytes);
      if (pdf.numPages > 100) throw new OwnerzError("input_too_large", "PDF exceeds 100 pages", 413);
      const extracted = await extractText(pdf, { mergePages: true });
      return { text: extracted.text, pages: extracted.totalPages };
    }
    case "text_to_pdf": {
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
          if (font.widthOfTextAtSize(candidate, 11) > 495 && line) {
            lines.push(line);
            line = word;
          } else line = candidate;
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
          page = pdf.addPage([595, 842]);
          y = 790;
        }
        if (line) page.drawText(line, { x: 50, y, size: 11, font, color: rgb(0.08, 0.1, 0.14) });
        y -= 16;
      }
      return { pdf_base64: toBase64(await pdf.save()) };
    }
    case "redact_pii": {
      let text = requireText(input);
      const redactions: Record<string, number> = {};
      const apply = (name: string, pattern: RegExp, replacement: string) => {
        text = text.replace(pattern, () => {
          redactions[name] = (redactions[name] ?? 0) + 1;
          return replacement;
        });
      };
      apply("email", /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[EMAIL]");
      apply("phone", /\+\d[\d -]{7,}\d/g, "[PHONE]");
      apply("card", /\b(?:\d[ -]*?){13,19}\b/g, "[CARD]");
      apply("phone", /(?<!\w)(?:\+?\d{1,3}[ -]?)?(?:\(?\d{2,4}\)?[ -]?){2,4}\d{3,4}(?!\w)/g, "[PHONE]");
      apply("url_token", /([?&](?:token|key|secret|password)=)[^&\s]+/gi, "$1[REDACTED]");
      return { text, redactions };
    }
    case "summarize": {
      const text = requireText(input);
      const requested = Math.min(12, Math.max(1, Number(input.sentences ?? 5) || 5));
      const sentences = text.replace(/\s+/g, " ").match(/[^.!?]+[.!?]+|[^.!?]+$/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
      if (sentences.length <= requested) return { summary: sentences.join(" ") };
      const frequencies = new Map<string, number>();
      for (const word of text.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []) {
        frequencies.set(word, (frequencies.get(word) ?? 0) + 1);
      }
      const ranked = sentences
        .map((sentence, index) => ({
          sentence,
          index,
          score: (sentence.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []).reduce(
            (sum, word) => sum + (frequencies.get(word) ?? 0),
            0,
          ) / Math.max(1, sentence.split(/\s+/).length),
        }))
        .sort((a, b) => b.score - a.score)
        .slice(0, requested)
        .sort((a, b) => a.index - b.index);
      return { summary: ranked.map(({ sentence }) => sentence).join(" ") };
    }
    default:
      throw new OwnerzError("tool_not_executable", `Tool ${toolId} cannot be executed through run_tool`, 400);
  }
}
