import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { toBase64 } from "../crypto";
import { requireText } from "./shared";
import type { ToolModule } from "./types";

// Minimal Markdown renderer: headings, bold/italic markers stripped to
// styled runs by line, lists, blockquotes, code blocks, rules, links as
// "text (url)". Standard PDF fonts are Latin-1; unsupported glyphs are
// replaced rather than crashing the job.
function clean(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
}

export const markdownToPdfTool: ToolModule = {
  manifest: {
    id: "markdown_to_pdf", family: "documents", title: "Markdown to PDF",
    description: "Render Markdown (headings, lists, quotes, code) as a clean PDF.",
    taskKeywords: ["markdown", "pdf", "convert", "md", "document", "render"],
    baseCredits: 8, variableUnit: "5,000 characters", variableCredits: 1,
    privacyLevel: "sandbox", contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry", transport: "hybrid_tls_where_negotiated",
    provider: "ownerz",
    input: { text: "Markdown, maximum 100,000 characters", title: "Optional title" },
    output: { pdf_base64: "Base64 PDF" },
  },
  async run(input) {
    const text = requireText(input);
    const title = clean(String(input.title ?? "")).slice(0, 120);
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const mono = await pdf.embedFont(StandardFonts.Courier);
    let page = pdf.addPage([595, 842]);
    let y = 790;
    const ensure = (need: number) => { if (y < 55 + need) { page = pdf.addPage([595, 842]); y = 790; } };
    const drawWrapped = (line: string, size: number, f: typeof font, indent = 0, color = rgb(0.08, 0.1, 0.14)) => {
      const words = line.split(/\s+/).filter(Boolean);
      if (!words.length) { y -= size + 5; return; }
      let current = "";
      const flush = () => { ensure(size + 4); page.drawText(current, { x: 50 + indent, y, size, font: f, color }); y -= size + 5; };
      for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (f.widthOfTextAtSize(candidate, size) > 495 - indent && current) { flush(); current = word; }
        else current = candidate;
      }
      if (current) flush();
    };
    if (title) { drawWrapped(title, 18, bold); y -= 10; }
    let inCode = false;
    for (const raw of text.split(/\n/)) {
      const line = raw.replace(/\r$/, "");
      if (/^```/.test(line.trim())) { inCode = !inCode; y -= 4; continue; }
      if (inCode) { drawWrapped(clean(line) || " ", 9.5, mono, 12); continue; }
      const heading = line.match(/^(#{1,6})\s+(.*)$/);
      if (heading) {
        const level = heading[1].length;
        y -= 6;
        drawWrapped(clean(heading[2]), level === 1 ? 17 : level === 2 ? 14.5 : 12.5, bold, 0, rgb(0.05, 0.08, 0.16));
        y -= 2;
        continue;
      }
      if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
        ensure(10);
        page.drawLine({ start: { x: 50, y: y + 4 }, end: { x: 545, y: y + 4 }, thickness: 0.7, color: rgb(0.6, 0.65, 0.75) });
        y -= 12;
        continue;
      }
      const bullet = line.match(/^(\s*)[-*+]\s+(.*)$/);
      if (bullet) { drawWrapped(`- ${clean(bullet[2])}`, 11, font, 14 + bullet[1].length * 6); continue; }
      const numbered = line.match(/^(\s*)(\d+)[.)]\s+(.*)$/);
      if (numbered) { drawWrapped(`${numbered[2]}. ${clean(numbered[3])}`, 11, font, 14 + numbered[1].length * 6); continue; }
      const quote = line.match(/^>\s?(.*)$/);
      if (quote) { drawWrapped(clean(quote[1]), 11, font, 18, rgb(0.3, 0.35, 0.45)); continue; }
      if (!line.trim()) { y -= 7; continue; }
      drawWrapped(clean(line), 11, font);
    }
    return { pdf_base64: toBase64(await pdf.save()) };
  },
};
