import { OwnerzError, type Env } from "./types";

// PDF text extraction runs in the internal ownerz-pdf Worker (service
// binding PDF_SERVICE, no public route) because the unpdf/pdf.js
// parser alone is ~1.4 MB and pushed the main Worker bundle past the
// deploy payload limit. Locally and in tests, where no service
// binding exists, the same parser is loaded directly; the main
// Worker bundle aliases "unpdf" to bundle/unpdf-stub.js so the
// parser ships only in ownerz-pdf. Parser failures fail closed with
// a fixed message: raw parser errors can echo document internals.

export interface PdfExtraction {
  text: string | string[];
  totalPages: number;
  numPages: number;
}

export async function extractPdfText(
  bytes: Uint8Array,
  mergePages: boolean,
  env?: Env,
): Promise<PdfExtraction> {
  if (env?.PDF_SERVICE) {
    let response: Response;
    try {
      response = await env.PDF_SERVICE.fetch(
        `https://ownerz-pdf.internal/extract?merge=${mergePages ? "1" : "0"}`,
        {
          method: "POST",
          headers: { "content-type": "application/pdf" },
          body: bytes as BodyInit,
        },
      );
    } catch {
      throw new OwnerzError("provider_failed", "PDF text extraction failed; credits refunded", 502);
    }
    const payload = (await response.json().catch(() => null)) as
      | { ok: true; text: string | string[]; totalPages: number; numPages: number }
      | { ok: false; code: string }
      | null;
    if (!payload) {
      throw new OwnerzError("provider_failed", "PDF text extraction failed; credits refunded", 502);
    }
    if (!payload.ok) {
      if (payload.code === "input_too_large") {
        throw new OwnerzError("input_too_large", "PDF exceeds 100 pages", 413);
      }
      throw new OwnerzError("invalid_input", "pdf_base64 is not a readable PDF");
    }
    return { text: payload.text, totalPages: payload.totalPages, numPages: payload.numPages };
  }

  const { extractText, getDocumentProxy } = await import("unpdf");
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
    extracted = await extractText(pdf, { mergePages });
  } catch {
    throw new OwnerzError("invalid_input", "pdf_base64 is not a readable PDF");
  }
  return { text: extracted.text, totalPages: extracted.totalPages, numPages: pdf.numPages };
}
