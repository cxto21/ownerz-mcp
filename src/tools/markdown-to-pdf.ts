import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { toBase64 } from "../crypto";
import { boundedOptionalText, requireText } from "./shared";
import { OwnerzError } from "../types";
import type { ToolModule } from "./types";
import { LIMITS } from "../tokenomics";

// Rendered-page bound: 100,000 characters of normal prose is ~25 pages;
// without a cap, short-line input amplifies into thousands of pages of
// rendering work and megabytes of output for a fixed price.
export const MAX_RENDERED_PAGES = 500;

// Minimal Markdown renderer: headings, bold/italic markers stripped to
// styled runs by line, lists, blockquotes, code blocks, rules, links as
// "text (url)". Standard PDF fonts are Latin-1; unsupported glyphs are
// replaced rather than crashing the job. Every quantifier is bounded:
// unbounded link/emphasis patterns backtrack quadratically on a single
// 100,000-character line of brackets or markers, while real link text,
// URLs, and emphasis spans are far below these caps.
function clean(text: string): string {
  // A line with hundreds of link markers is marker flood, not prose:
  // skip link cleanup there so bounded quantifiers cannot multiply
  // into quadratic backtracking across attempts.
  let linkMarkers = 0;
  for (let at = text.indexOf("]("); at !== -1 && linkMarkers <= 200; at = text.indexOf("](", at + 2)) {
    linkMarkers += 1;
  }
  const linked = linkMarkers >= 1 && linkMarkers <= 200
    ? text
      .replace(/!\[([^\]]{0,512})\]\([^)]{0,2048}\)/g, "$1")
      .replace(/\[([^\]]{1,512})\]\(([^)]{1,2048})\)/g, "$1 ($2)")
    : text;
  return linked
    .replace(/(\*\*|__)(.{0,4096}?)\1/g, "$2")
    .replace(/(\*|_)(.{0,4096}?)\1/g, "$2")
    .replace(/`([^`]{1,4096})`/g, "$1")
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
    // Slice before the cleanup regexes run; valid titles are at most
    // 120 characters, so the wider pre-cap changes nothing for them.
    const title = clean(boundedOptionalText(input.title, 512)).slice(0, 120);
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const mono = await pdf.embedFont(StandardFonts.Courier);
    let page = pdf.addPage([595, 842]);
    let y = 790;
    const ensure = (need: number) => {
      if (y < 55 + need) {
        if (pdf.getPageCount() >= MAX_RENDERED_PAGES) {
          throw new OwnerzError("output_too_large", `Rendered PDF exceeds ${MAX_RENDERED_PAGES} pages; credits refunded`, 413);
        }
        page = pdf.addPage([595, 842]); y = 790;
      }
    };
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
      // Indent is capped: unbounded leading whitespace would push the
      // draw position arbitrarily far off the page.
      if (bullet) { drawWrapped(`- ${clean(bullet[2])}`, 11, font, 14 + Math.min(bullet[1].length, 12) * 6); continue; }
      const numbered = line.match(/^(\s*)(\d{1,9})[.)]\s+(.*)$/);
      if (numbered) { drawWrapped(`${numbered[2]}. ${clean(numbered[3])}`, 11, font, 14 + Math.min(numbered[1].length, 12) * 6); continue; }
      const quote = line.match(/^>\s?(.*)$/);
      if (quote) { drawWrapped(clean(quote[1]), 11, font, 18, rgb(0.3, 0.35, 0.45)); continue; }
      if (!line.trim()) { y -= 7; continue; }
      drawWrapped(clean(line), 11, font);
    }
    const bytes = await pdf.save();
    if (bytes.length > LIMITS.providerOutputBytes) {
      throw new OwnerzError("output_too_large", "Rendered PDF exceeds the Ownerz size cap; credits refunded", 413);
    }
    return { pdf_base64: toBase64(bytes) };
  },
};
