// Alias target for "unpdf" in the main Worker bundle. The parser
// ships only in the internal ownerz-pdf Worker (service binding
// PDF_SERVICE); see src/pdf-extract.ts. This stub keeps the exact
// export surface the main bundle imports and fails closed if the
// service binding is missing at runtime.
function unavailable() {
  throw new Error("PDF parser is not bundled in this Worker; use the PDF_SERVICE binding.");
}

export async function getDocumentProxy() {
  unavailable();
}

export async function extractText() {
  unavailable();
}
