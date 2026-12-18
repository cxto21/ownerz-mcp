import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, utimes, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { deflateSync } from "node:zlib";
import {
  buildIndex, contextPack, contextSearch, contextStatus, exportVault,
  extractPdfText, forget, initVault, recall, remember,
} from "../src/context.mjs";

const execFileAsync = promisify(execFile);
const CLI = fileURLToPath(new URL("../bin/ownerz-context.mjs", import.meta.url));

async function vault() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ownerz-context-"));
  await mkdir(path.join(dir, "notes"), { recursive: true });
  await writeFile(path.join(dir, "notes", "proton.md"), "# Proton Drive\n\nThe vault stays in the user account.\nOwnerz receives no Proton session.\n");
  await writeFile(path.join(dir, "code.ts"), "export function contextSearch() {\n  return 'keyword evidence';\n}\n");
  return dir;
}

test("init, status, search, and pack keep citations local", async () => {
  const dir = await vault();
  const init = await initVault(dir);
  assert.equal(init.indexed_files, 3);
  const status = await contextStatus(dir);
  assert.equal(status.ownerz_backend_access, "none");
  assert.equal(status.stale_files, 0);
  const results = await contextSearch(dir, "Proton session");
  assert.equal(results[0].path, "notes/proton.md");
  assert.match(results[0].citation, /^notes\/proton\.md:1-/);
  const pack = await contextPack(dir, "contextSearch keyword", { budgetTokens: 200 });
  assert.ok(pack.estimated_tokens <= 200);
  assert.ok(pack.citations.length >= 1);
});

test("Private Brain memory has provenance, recall, export, and forget", async () => {
  const dir = await vault();
  await initVault(dir);
  const memory = await remember(dir, "Prefer local context before hosted search.", {
    source: "user decision",
    tags: ["privacy", "context"],
  });
  assert.match(memory.id, /^mem_/);
  const found = await recall(dir, "local context");
  assert.equal(found[0].id, memory.id);
  assert.equal(found[0].source, "user decision");
  const exported = await exportVault(dir);
  assert.equal(exported.memories.length, 1);
  const removed = await forget(dir, memory.id);
  assert.equal(removed.remaining, 0);
  assert.equal((await recall(dir, "local")).length, 0);
  const raw = await readFile(path.join(dir, "ownerz-memory.md"), "utf8");
  assert.doesNotMatch(raw, /Prefer local context/);
});

test("local TF-IDF ranking prefers a focused chunk over a diluted one", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ownerz-tfidf-"));
  await writeFile(path.join(dir, "focused.md"),
    "# Refunds\n\nRefund settlement reserves then settles exactly once.\n");
  const filler = Array.from({ length: 40 }, (_, i) =>
    `General operations note ${i} about calendars, travel, meals, and office supplies.`).join("\n");
  await writeFile(path.join(dir, "diluted.md"),
    `# Operations\n\n${filler}\nRefund mentioned once in passing.\n${filler}\n`);
  await initVault(dir);
  const results = await contextSearch(dir, "refund settlement");
  assert.equal(results[0].path, "focused.md");
  assert.equal(results[0].ranking, "local_tfidf_cosine_stem_synonym_fuzzy_v1");
  assert.ok(results[0].score_components.tfidf_cosine > 0);
  assert.equal(results[0].score_components.term_coverage, 1);
});

test("stemming, synonyms, and fuzzy expansion are semantic-ish, local only", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ownerz-semantic-"));
  await writeFile(path.join(dir, "billing.md"),
    "# Invoices\n\nInvoice payment failure retries with a clear error.\n");
  await writeFile(path.join(dir, "garden.md"), "# Garden\n\nTomatoes need sunlight and water.\n");
  await initVault(dir);
  // billing -> payment/invoice group, errors -> failure/error group.
  const synonym = await contextSearch(dir, "billing errors");
  assert.equal(synonym[0].path, "billing.md");
  // Stemming: retries/retrying, payments/payment.
  const stemmed = await contextSearch(dir, "retrying payments");
  assert.equal(stemmed[0].path, "billing.md");
  // One-edit typo expands against the vocabulary.
  const fuzzy = await contextSearch(dir, "invoise");
  assert.equal(fuzzy[0].path, "billing.md");
});

test("incremental sync reuses unchanged and touched files, rebuilds changed, drops removed", async () => {
  const dir = await vault();
  await initVault(dir);

  const second = await buildIndex(dir);
  assert.equal(second.sync.mode, "incremental");
  assert.equal(second.sync.rebuilt_files, 0);
  assert.equal(second.sync.new_files, 0);
  assert.equal(second.sync.reused_files, second.files.length);
  assert.equal(second.sync.reused_chunks, second.chunks.length);

  // Touch one file (mtime only): hash match reuses its chunks.
  const touched = path.join(dir, "code.ts");
  const later = new Date(Date.now() + 60_000);
  await utimes(touched, later, later);
  const third = await buildIndex(dir);
  assert.equal(third.sync.rebuilt_files, 0);
  assert.equal(third.sync.reused_files, third.files.length);

  // Change one, add one, remove one.
  await writeFile(path.join(dir, "notes", "proton.md"),
    "# Proton Drive\n\nUpdated vault guidance about local ranking.\n");
  await writeFile(path.join(dir, "extra.md"), "# Extra\n\nBrand new note about refunds.\n");
  await rm(path.join(dir, "code.ts"));
  const fourth = await buildIndex(dir);
  assert.equal(fourth.sync.rebuilt_files, 1);
  assert.equal(fourth.sync.new_files, 1);
  assert.equal(fourth.sync.removed_files, 1);
  assert.ok(fourth.sync.reused_files >= 1);
  assert.equal((await contextSearch(dir, "local ranking"))[0].path, "notes/proton.md");
  assert.equal((await contextSearch(dir, "keyword evidence")).length, 0);

  const forced = await buildIndex(dir, { force: true });
  assert.equal(forced.sync.mode, "full");
  assert.equal(forced.sync.reused_files, 0);
});

test("unchanged chunks inside a changed file reuse their term vectors", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ownerz-chunks-"));
  const lines = Array.from({ length: 130 }, (_, i) => `Line ${i} about harbour logistics and tide tables.`);
  await writeFile(path.join(dir, "long.md"), `${lines.join("\n")}\n`);
  await initVault(dir);
  lines[129] = "Final line about quantum refunds instead.";
  await writeFile(path.join(dir, "long.md"), `${lines.join("\n")}\n`);
  const index = await buildIndex(dir);
  assert.equal(index.sync.rebuilt_files, 1);
  assert.ok(index.sync.reused_chunks >= 1, `expected chunk reuse, got ${index.sync.reused_chunks}`);
  assert.equal((await contextSearch(dir, "quantum refunds"))[0].path, "long.md");
});

/** Build a minimal one-page PDF; stream is raw or FlateDecode-compressed. */
function minimalPdf(contentStream, { compress = false, extraTrailer = "" } = {}) {
  const stream = compress ? deflateSync(Buffer.from(contentStream, "latin1")) : Buffer.from(contentStream, "latin1");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R "
      + "/Resources << /Font << /F1 5 0 R >> >> >>",
    null, // stream object, filled below
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    if (body === null) {
      const filter = compress ? " /Filter /FlateDecode" : "";
      pdf += `${index + 1} 0 obj\n<< /Length ${stream.length}${filter} >>\nstream\n`;
      pdf += stream.toString("latin1");
      pdf += "\nendstream\nendobj\n";
    } else {
      pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
    }
  });
  const xrefAt = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${extraTrailer} >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

test("PDF ingestion extracts uncompressed and FlateDecode text with page citations", async () => {
  const plain = minimalPdf("BT /F1 24 Tf 72 720 Td (Private Brain harbour notes) Tj ET");
  const extracted = extractPdfText(plain);
  assert.equal(extracted.status, "ok");
  assert.match(extracted.text, /Private Brain harbour notes/);

  const dir = await mkdtemp(path.join(os.tmpdir(), "ownerz-pdf-"));
  await writeFile(path.join(dir, "plain.pdf"), plain);
  await writeFile(path.join(dir, "compressed.pdf"), minimalPdf(
    "BT /F1 12 Tf 72 720 Td [(Refund) 120 (settlement) -250 (ledger)] TJ T* (second line) Tj ET",
    { compress: true },
  ));
  await initVault(dir);
  const results = await contextSearch(dir, "refund settlement ledger");
  assert.equal(results[0].path, "compressed.pdf");
  assert.equal(results[0].page, 1);
  assert.match(results[0].citation, /^compressed\.pdf:\d+-\d+$/);
  const status = await contextStatus(dir);
  assert.equal(status.indexed_files, 3); // two PDFs + memory file
  assert.equal(status.unsupported_files, 0);
  // Incremental: PDFs are reused by mtime/hash like text files.
  const again = await buildIndex(dir);
  assert.equal(again.sync.rebuilt_files, 0);
  assert.equal(again.sync.reused_files, again.files.length);
});

test("encrypted and text-free PDFs are unsupported with guidance, never a password prompt", async () => {
  const encrypted = minimalPdf("BT (secret) Tj ET", { extraTrailer: "/Encrypt 6 0 R" });
  assert.equal(extractPdfText(encrypted).reason, "encrypted_pdf");
  const scanned = minimalPdf("q 612 0 0 792 0 0 cm /Im1 Do Q");
  assert.equal(extractPdfText(scanned).reason, "no_extractable_text");
  assert.equal(extractPdfText(Buffer.from("not a pdf")).reason, "invalid_pdf");

  const dir = await mkdtemp(path.join(os.tmpdir(), "ownerz-pdf-skip-"));
  await writeFile(path.join(dir, "locked.pdf"), encrypted);
  await writeFile(path.join(dir, "scan.pdf"), scanned);
  await writeFile(path.join(dir, "ok.md"), "# Ok\n\nSearchable harbour note.\n");
  const index = await buildIndex(dir);
  assert.equal(index.skipped.length, 2);
  for (const entry of index.skipped) {
    assert.match(entry.guidance, /locally/);
    assert.match(entry.guidance, /Never share/);
  }
  const status = await contextStatus(dir);
  assert.equal(status.unsupported_files, 2);
  assert.equal(status.stale_files, 0);
  assert.equal((await contextSearch(dir, "harbour"))[0].path, "ok.md");
  // Skipped PDFs are remembered: a second sync reuses, not re-parses.
  const again = await buildIndex(dir);
  assert.equal(again.sync.rebuilt_files, 0);
  assert.equal(again.skipped.length, 2);
});

test("CLI commands stay compatible, including index --full", async () => {
  const dir = await vault();
  const run = async (...args) => JSON.parse(
    (await execFileAsync(process.execPath, [CLI, ...args, "--vault", dir])).stdout,
  );
  const init = await run("init");
  assert.equal(init.indexed_files, 3);
  const indexed = await run("index");
  assert.equal(indexed.sync.mode, "incremental");
  assert.equal(indexed.sync.rebuilt_files, 0);
  const forced = await run("index", "--full");
  assert.equal(forced.sync.mode, "full");
  const status = await run("status");
  assert.equal(status.semantic_search, "local_tfidf_no_external_api");
  const found = await run("search", "Proton session");
  assert.equal(found[0].path, "notes/proton.md");
});

test("a v1 index without term vectors stays searchable and migrates on sync", async () => {
  const dir = await vault();
  await initVault(dir);
  const indexPath = path.join(dir, ".ownerz-context", "index.json");
  const v2 = JSON.parse(await readFile(indexPath, "utf8"));
  const v1 = {
    schema_version: "ownerz.context.index.v1",
    generated_at: v2.generated_at,
    files: v2.files.map(({ kind, ...file }) => file),
    chunks: v2.chunks.map(({ terms, field_terms, ...chunk }) => chunk),
  };
  await writeFile(indexPath, JSON.stringify(v1));
  // Search derives vectors from stored chunk text.
  assert.equal((await contextSearch(dir, "Proton session"))[0].path, "notes/proton.md");
  // Sync reuses files by size+mtime and writes back a v2 index with vectors.
  const migrated = await buildIndex(dir);
  assert.equal(migrated.schema_version, "ownerz.context.index.v2");
  assert.equal(migrated.sync.rebuilt_files, 0);
  assert.ok(migrated.chunks.every((chunk) => chunk.terms && chunk.field_terms));
});
