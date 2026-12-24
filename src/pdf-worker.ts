import { extractText, getDocumentProxy } from "unpdf";

// Internal PDF extraction Worker (ownerz-pdf). Reachable only through
// the PDF_SERVICE service binding from the main Ownerz Worker; it has
// no public route and workers.dev is disabled. It receives raw PDF
// bytes (already size-capped by the caller, re-capped here), extracts
// text with unpdf/pdf.js, and returns it as JSON. Nothing is stored
// or logged. See src/pdf-extract.ts for why this is a separate
// Worker (main bundle deploy payload limit).

const MAX_PDF_BYTES = 5_000_000;
const MAX_PAGES = 100;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method !== "POST" || url.pathname !== "/extract") {
      return json({ ok: false, code: "not_found" }, 404);
    }
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(declared) && declared > MAX_PDF_BYTES) {
      return json({ ok: false, code: "input_too_large" }, 413);
    }
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength < 1 || bytes.byteLength > MAX_PDF_BYTES) {
      return json({ ok: false, code: "invalid_input" }, 400);
    }
    let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
    try {
      pdf = await getDocumentProxy(bytes);
    } catch {
      return json({ ok: false, code: "invalid_input" }, 400);
    }
    if (!Number.isFinite(pdf.numPages) || pdf.numPages < 1) {
      return json({ ok: false, code: "invalid_input" }, 400);
    }
    if (pdf.numPages > MAX_PAGES) {
      return json({ ok: false, code: "input_too_large" }, 413);
    }
    let extracted: Awaited<ReturnType<typeof extractText>>;
    try {
      extracted = await extractText(pdf, { mergePages: url.searchParams.get("merge") === "1" });
    } catch {
      return json({ ok: false, code: "invalid_input" }, 400);
    }
    return json({
      ok: true,
      text: extracted.text,
      totalPages: extracted.totalPages,
      numPages: pdf.numPages,
    });
  },
};
