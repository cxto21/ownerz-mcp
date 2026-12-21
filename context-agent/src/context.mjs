import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { inflateSync } from "node:zlib";

export const INDEX_DIR = ".ownerz-context";
export const MEMORY_FILE = "ownerz-memory.md";
export const RANKING = "local_tfidf_cosine_stem_synonym_fuzzy_v1";
const TEXT_EXTENSIONS = new Set([
  ".txt", ".md", ".markdown", ".json", ".jsonc", ".yaml", ".yml", ".toml", ".csv",
  ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".py", ".go", ".rs", ".java",
  ".c", ".h", ".cpp", ".hpp", ".cs", ".rb", ".php", ".sh", ".sql", ".html", ".css",
]);
const PDF_EXTENSION = ".pdf";
const IGNORED_DIRS = new Set([".git", "node_modules", INDEX_DIR, ".wrangler", "dist", "dist-min", "coverage"]);
const MAX_FILE_BYTES = 1_000_000;
const MAX_PDF_BYTES = 5_000_000;
// Bounded everything (AGENTS.md): a vault, index, memory file, query, or
// PDF that exceeds these caps fails closed with a clear error instead of
// exhausting memory on the user's device.
export const CONTEXT_LIMITS = {
  maxFiles: 10_000,
  maxDepth: 32,
  maxIndexBytes: 64_000_000,
  maxChunks: 200_000,
  maxMemoryBytes: 8_000_000,
  maxMemories: 10_000,
  maxMemoryTextChars: 20_000,
  maxQueryChars: 2_000,
  maxPdfObjects: 10_000,
  maxPdfPages: 1_000,
  maxPdfStreamBytes: 8_000_000,
  maxPdfTextChars: 2_000_000,
};
const CHUNK_LINES = 60;
const CHUNK_CHARS = 4_000;
const FIELD_WEIGHT = 2.5;

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
// SHA-512 is the Ownerz fingerprint hash; SHA-256 fields stay for legacy
// index lookup compatibility (scheme agility: new records carry both,
// old indexes keep working and gain SHA-512 on re-index).
const sha512 = (value) => createHash("sha512").update(value).digest("hex");

function clampLimit(value, fallback, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(max, Math.floor(n)));
}
function assertQueryBounded(query) {
  if (String(query ?? "").length > CONTEXT_LIMITS.maxQueryChars) {
    throw new Error(`query exceeds ${CONTEXT_LIMITS.maxQueryChars} characters`);
  }
}
export const estimateTokens = (text) => Math.ceil(String(text).length / 4);
export function tokenize(text) {
  return [...new Set(String(text).toLowerCase().match(/[\p{L}\p{N}_-]{2,}/gu) ?? [])];
}

/* ------------------------------------------------------------------ */
/* Local TF-IDF / semantic-ish analysis (no external API, no deps)     */
/* ------------------------------------------------------------------ */

const STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
  "how", "what", "when", "where", "which", "who", "why", "does", "did", "can",
  "could", "should", "would", "into", "over", "under", "about", "there",
  "their", "they", "them", "then", "than", "but", "not", "all", "any", "its",
  "you", "your", "our", "has", "have", "had", "will", "one", "two", "per",
  "via", "use", "used", "using", "get", "set", "new", "more", "most",
]);

// Small hand-curated synonym groups give a semantic-ish lift without
// embeddings: every member canonicalises to the first term, on both the
// indexing and the query side, so "billing errors" can find a chunk about
// "invoice payment failure". Keep groups tight to protect precision.
const SYNONYM_GROUPS = [
  ["payment", "billing", "invoice", "charge", "checkout", "payout"],
  ["failure", "error", "fault", "bug", "crash", "exception"],
  ["privacy", "private", "confidential"],
  ["search", "find", "query", "retrieval", "lookup"],
  ["memory", "remember", "recall"],
  ["vault", "folder", "directory", "storage"],
  ["deploy", "deployment", "release", "publish", "launch"],
  ["document", "file", "note"],
  ["price", "pricing", "cost", "fee"],
  ["login", "signin", "authentication", "auth"],
  ["delete", "remove", "forget"],
  ["create", "add", "insert"],
  ["update", "edit", "modify", "change"],
  ["fast", "speed", "performance", "latency"],
  ["image", "photo", "picture"],
  ["buy", "purchase", "order"],
];

/** Light suffix stemmer: enough to fold plurals/verb forms, not Porter. */
export function stemTerm(term) {
  let t = String(term).toLowerCase();
  if (t.length <= 3) return t;
  if (t.endsWith("ies") && t.length > 4) t = `${t.slice(0, -3)}y`;
  else if (t.endsWith("ing") && t.length > 5) t = t.slice(0, -3).replace(/(.)\1$/, "$1");
  else if (t.endsWith("ed") && t.length > 4) t = t.slice(0, -2).replace(/(.)\1$/, "$1");
  else if (t.endsWith("es") && t.length > 4) t = t.slice(0, -2);
  else if (t.endsWith("s") && !t.endsWith("ss") && t.length > 3) t = t.slice(0, -1);
  return t;
}

const SYNONYM_CANONICAL = new Map();
for (const group of SYNONYM_GROUPS) {
  const canonical = stemTerm(group[0]);
  for (const member of group) SYNONYM_CANONICAL.set(stemTerm(member), canonical);
}
export function canonicalTerm(term) {
  const stemmed = stemTerm(term);
  return SYNONYM_CANONICAL.get(stemmed) ?? stemmed;
}

/**
 * Analyse text into canonical term counts. Splits camelCase and
 * snake/kebab identifiers so code symbols match natural-language queries.
 */
export function analyzeText(text) {
  const spaced = String(text)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
  const counts = {};
  for (const raw of spaced.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []) {
    if (STOPWORDS.has(raw)) continue;
    const term = canonicalTerm(raw);
    if (term.length < 2 || STOPWORDS.has(term)) continue;
    counts[term] = (counts[term] ?? 0) + 1;
  }
  return counts;
}

function editDistanceAtMostOne(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; let j = 0; let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i += 1; j += 1; continue; }
    edits += 1;
    if (edits > 1) return false;
    if (a.length > b.length) i += 1;
    else if (b.length > a.length) j += 1;
    else { i += 1; j += 1; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/**
 * Expand query terms against the index vocabulary: exact terms keep weight
 * 1; prefix and one-edit fuzzy neighbours (typos, unseen inflections) get
 * 0.5 so they help recall without outranking exact matches.
 */
function expandQueryTerms(queryCounts, vocabulary) {
  const expanded = new Map(); // index term -> { weight, from }
  for (const [term, count] of Object.entries(queryCounts)) {
    if (vocabulary.has(term)) {
      expanded.set(term, { weight: Math.max(expanded.get(term)?.weight ?? 0, count), from: term });
      continue;
    }
    let neighbours = 0;
    // Match against vocabulary terms and synonym surface forms alike:
    // canonicalisation hides "invoice" behind "payment", but a typo like
    // "invoise" should still reach the canonical term.
    const candidates = new Set([...vocabulary, ...SYNONYM_CANONICAL.keys()]);
    for (const candidate of candidates) {
      if (neighbours >= 8) break;
      const target = vocabulary.has(candidate) ? candidate : SYNONYM_CANONICAL.get(candidate);
      if (!target || !vocabulary.has(target)) continue;
      const prefix = term.length >= 4 && (candidate.startsWith(term) || term.startsWith(candidate));
      const fuzzy = term.length >= 5 && editDistanceAtMostOne(term, candidate);
      if (!prefix && !fuzzy) continue;
      neighbours += 1;
      const weight = 0.5 * count;
      if (weight > (expanded.get(target)?.weight ?? 0)) {
        expanded.set(target, { weight, from: term });
      }
    }
    // Keep the original term too: phrase/coverage accounting stays honest
    // even when nothing in the vocabulary is close.
    if (!expanded.has(term)) expanded.set(term, { weight: count, from: term });
  }
  return expanded;
}

function rel(vault, file) { return path.relative(vault, file).split(path.sep).join("/"); }
function assertInside(vault, target) {
  const resolvedVault = path.resolve(vault);
  const resolved = path.resolve(target);
  if (resolved !== resolvedVault && !resolved.startsWith(`${resolvedVault}${path.sep}`)) {
    throw new Error("Path escapes the vault");
  }
  return resolved;
}
async function exists(file) { try { await stat(file); return true; } catch { return false; } }

export async function initVault(vaultInput) {
  const vault = path.resolve(vaultInput);
  await mkdir(path.join(vault, INDEX_DIR), { recursive: true });
  const configPath = path.join(vault, INDEX_DIR, "config.json");
  if (!(await exists(configPath))) {
    // flag "wx": never overwrite an existing config/memory, even if a
    // concurrent init created it after the existence check.
    await writeFile(configPath, `${JSON.stringify({
      schema_version: "ownerz.context.v1",
      created_at: new Date().toISOString(),
      storage: "user_owned_folder",
      proton_drive: "bring_your_own_account_via_official_drive_cli_or_manual_download",
      ownerz_backend_access: "none",
      ranking: RANKING,
      semantic_search: "local_tfidf_no_external_api",
    }, null, 2)}\n`, { flag: "wx" }).catch((e) => { if (e.code !== "EEXIST") throw e; });
  }
  const memoryPath = path.join(vault, MEMORY_FILE);
  if (!(await exists(memoryPath))) {
    await writeFile(memoryPath, "# Ownerz memory\n\nUser-owned Ownerz Private Brain memory. Every entry carries provenance.\n", { flag: "wx" })
      .catch((e) => { if (e.code !== "EEXIST") throw e; });
  }
  const index = await buildIndex(vault);
  return {
    vault, memory_file: MEMORY_FILE,
    indexed_files: index.files.length, chunks: index.chunks.length,
    unsupported_files: index.skipped.length, sync: index.sync,
  };
}

async function walk(vault, dir = vault, out = [], depth = 0) {
  if (depth > CONTEXT_LIMITS.maxDepth) {
    throw new Error(`vault nesting exceeds ${CONTEXT_LIMITS.maxDepth} levels; split the vault`);
  }
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    assertInside(vault, full);
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) await walk(vault, full, out, depth + 1);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (TEXT_EXTENSIONS.has(ext) || ext === PDF_EXTENSION) {
        out.push(full);
        if (out.length > CONTEXT_LIMITS.maxFiles) {
          throw new Error(`vault exceeds ${CONTEXT_LIMITS.maxFiles} indexable files; split the vault`);
        }
      }
    }
  }
  return out;
}

function structureOf(text) {
  const headings = [];
  const symbols = [];
  for (const line of text.split("\n")) {
    const heading = line.match(/^#{1,6}\s+(.+)$/)?.[1]?.trim();
    if (heading) headings.push(heading);
    const symbol = line.match(/^\s*(?:export\s+)?(?:async\s+)?(?:function|class|interface|type|const|let|var|def)\s+([A-Za-z_$][\w$]*)/)?.[1];
    if (symbol) symbols.push(symbol);
  }
  return { headings: [...new Set(headings)].slice(0, 50), symbols: [...new Set(symbols)].slice(0, 100) };
}

function chunkText(text, lineOffset = 0) {
  // Split over-long lines (common in extracted PDF paragraphs) into
  // fixed-size units that keep the original line number.
  const units = [];
  text.split("\n").forEach((line, index) => {
    if (line.length <= CHUNK_CHARS) { units.push({ line: index + 1, text: line }); return; }
    for (let at = 0; at < line.length; at += CHUNK_CHARS) {
      units.push({ line: index + 1, text: line.slice(at, at + CHUNK_CHARS) });
    }
  });
  const chunks = [];
  let start = 0;
  while (start < units.length) {
    let end = start;
    let chars = 0;
    while (end < units.length && end - start < CHUNK_LINES && chars + units[end].text.length + 1 <= CHUNK_CHARS) {
      chars += units[end].text.length + 1;
      end += 1;
    }
    if (end === start) end += 1;
    const body = units.slice(start, end).map((u) => u.text).join("\n").trim();
    if (body) {
      chunks.push({
        start_line: lineOffset + units[start].line,
        end_line: lineOffset + units[end - 1].line,
        text: body,
      });
    }
    start = end;
  }
  return chunks;
}

/* ------------------------------------------------------------------ */
/* Zero-dependency PDF text extraction                                 */
/*                                                                     */
/* Handles uncompressed and FlateDecode content streams (node:zlib),   */
/* literal/hex strings, Tj/TJ/'/" operators, and page order via the   */
/* /Pages /Kids tree when present. It is deliberately not a full PDF   */
/* engine: encrypted files, scanned/image-only PDFs, and CID fonts    */
/* without a usable encoding yield a clear unsupported result with     */
/* guidance instead of garbled text. No password is ever requested.    */
/* ------------------------------------------------------------------ */

const PDF_GUIDANCE = "Export or OCR this PDF to .txt/.md locally (or decrypt your own copy locally), "
  + "then re-run index. Never share a Proton or PDF password with Ownerz.";

function decodePdfBytes(latin1) {
  const bytes = Buffer.from(latin1, "latin1");
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  }
  if (bytes.length >= 4) {
    let zeroOdd = 0;
    for (let i = 1; i < bytes.length; i += 2) if (bytes[i] === 0) zeroOdd += 1;
    if (zeroOdd / Math.ceil(bytes.length / 2) > 0.6) {
      return new TextDecoder("utf-16be").decode(bytes);
    }
  }
  return bytes.toString("latin1");
}

function parseLiteralString(source, start) {
  // source[start] === "("; returns { value: latin1 bytes, next }
  let depth = 1;
  let out = "";
  let i = start + 1;
  while (i < source.length && depth > 0) {
    const ch = source[i];
    if (ch === "\\") {
      const next = source[i + 1];
      if (next === "n") { out += "\n"; i += 2; }
      else if (next === "r") { out += "\r"; i += 2; }
      else if (next === "t") { out += "\t"; i += 2; }
      else if (next === "b" || next === "f") { out += " "; i += 2; }
      else if (next === "(" || next === ")" || next === "\\") { out += next; i += 2; }
      else if (next >= "0" && next <= "7") {
        let octal = "";
        let j = i + 1;
        while (j < source.length && octal.length < 3 && source[j] >= "0" && source[j] <= "7") {
          octal += source[j]; j += 1;
        }
        out += String.fromCharCode(parseInt(octal, 8) & 0xff);
        i = j;
      } else if (next === "\n") { i += 2; }
      else if (next === "\r") { i += source[i + 2] === "\n" ? 3 : 2; }
      else { out += next ?? ""; i += 2; }
    } else if (ch === "(") { depth += 1; out += ch; i += 1; }
    else if (ch === ")") { depth -= 1; if (depth > 0) out += ch; i += 1; }
    else { out += ch; i += 1; }
  }
  return { value: out, next: i };
}

function extractContentStreamText(content) {
  const source = content.toString("latin1");
  const stack = [];
  let out = "";
  let i = 0;
  const pushText = (value) => { out += decodePdfBytes(value); };
  while (i < source.length) {
    const ch = source[i];
    if (ch === "(") {
      const parsed = parseLiteralString(source, i);
      stack.push({ type: "string", value: parsed.value });
      i = parsed.next;
    } else if (ch === "<" && source[i + 1] !== "<") {
      const end = source.indexOf(">", i);
      if (end < 0) break;
      const hex = source.slice(i + 1, end).replace(/\s+/g, "");
      const padded = hex.length % 2 ? `${hex}0` : hex;
      let value = "";
      for (let at = 0; at < padded.length; at += 2) {
        value += String.fromCharCode(parseInt(padded.slice(at, at + 2), 16) || 0);
      }
      stack.push({ type: "string", value });
      i = end + 1;
    } else if (ch === "[") {
      const values = [];
      i += 1;
      while (i < source.length && source[i] !== "]") {
        if (source[i] === "(") {
          const parsed = parseLiteralString(source, i);
          values.push({ type: "string", value: parsed.value });
          i = parsed.next;
        } else if (source[i] === "<" && source[i + 1] !== "<") {
          const end = source.indexOf(">", i);
          if (end < 0) { i = source.length; break; }
          const hex = source.slice(i + 1, end).replace(/\s+/g, "");
          let value = "";
          for (let at = 0; at + 1 < hex.length; at += 2) {
            value += String.fromCharCode(parseInt(hex.slice(at, at + 2), 16) || 0);
          }
          values.push({ type: "string", value });
          i = end + 1;
        } else {
          const num = source.slice(i).match(/^[+-]?\d+(?:\.\d+)?/);
          if (num) { values.push({ type: "number", value: Number(num[0]) }); i += num[0].length; }
          else i += 1;
        }
      }
      i += 1; // skip ]
      stack.push({ type: "array", values });
    } else if (/[A-Za-z'"]/.test(ch)) {
      const word = source.slice(i).match(/^[A-Za-z'"]+/)[0];
      i += word.length;
      if (word === "Tj" || word === "'" || word === '"') {
        const operand = [...stack].reverse().find((o) => o.type === "string");
        if (word !== "Tj") out += "\n";
        if (operand) pushText(operand.value);
      } else if (word === "TJ") {
        const operand = [...stack].reverse().find((o) => o.type === "array");
        if (operand) {
          for (const part of operand.values) {
            if (part.type === "string") pushText(part.value);
            else if (part.type === "number" && part.value < -100) out += " ";
          }
        }
      } else if (word === "Td" || word === "TD" || word === "T" || word === "ET") {
        // "T*" arrives as T followed by *; treating bare T as a break is
        // harmless because no other text operator is a lone T.
        if (out && !out.endsWith("\n")) out += "\n";
      }
      stack.length = 0;
    } else {
      const num = source.slice(i).match(/^[+-]?\d+(?:\.\d+)?/);
      if (num && /[\s[\]<>()/%]/.test(source[i + num[0].length] ?? " ")) {
        stack.push({ type: "number", value: Number(num[0]) });
        i += num[0].length;
      } else {
        i += 1;
      }
    }
  }
  return out.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function parsePdfObjects(buffer) {
  const latin = buffer.toString("latin1");
  const objects = new Map();
  const pattern = /(\d+)\s+(\d+)\s+obj\b/g;
  let match;
  while ((match = pattern.exec(latin)) !== null) {
    const id = Number(match[1]);
    const bodyStart = pattern.lastIndex;
    const streamAt = latin.indexOf("stream", bodyStart);
    const endObjAt = latin.indexOf("endobj", bodyStart);
    if (endObjAt < 0) break;
    let stream = null;
    let dictEnd = endObjAt;
    if (streamAt >= 0 && streamAt < endObjAt) {
      dictEnd = streamAt;
      let dataStart = streamAt + "stream".length;
      if (latin.startsWith("\r\n", dataStart)) dataStart += 2;
      else if (latin[dataStart] === "\n" || latin[dataStart] === "\r") dataStart += 1;
      const dict = latin.slice(bodyStart, streamAt);
      const length = Number(dict.match(/\/Length\s+(\d+)/)?.[1]);
      if (Number.isFinite(length) && length > 0 && dataStart + length <= buffer.length) {
        stream = buffer.subarray(dataStart, dataStart + length);
        pattern.lastIndex = dataStart + length;
      } else {
        const endStreamAt = latin.indexOf("endstream", dataStart);
        if (endStreamAt >= 0) {
          let dataEnd = endStreamAt;
          if (latin[dataEnd - 1] === "\n") dataEnd -= 1;
          if (latin[dataEnd - 1] === "\r") dataEnd -= 1;
          stream = buffer.subarray(dataStart, dataEnd);
          pattern.lastIndex = endStreamAt + "endstream".length;
        }
      }
    } else {
      pattern.lastIndex = endObjAt + "endobj".length;
    }
    objects.set(id, { id, dict: latin.slice(bodyStart, dictEnd), stream });
  }
  return objects;
}

function decodePdfStream(object) {
  if (!object?.stream) return null;
  if (/\/FlateDecode\b/.test(object.dict)) {
    // maxOutputLength caps decompression bombs: a 5 MB PDF must not
    // expand into gigabytes of stream text.
    try {
      return inflateSync(object.stream, { maxOutputLength: CONTEXT_LIMITS.maxPdfStreamBytes });
    } catch { return null; }
  }
  if (/\/Filter\b/.test(object.dict)) return null; // image/other filters: no text
  return object.stream;
}

function orderedPageObjects(objects) {
  const pages = [...objects.values()].filter((o) => /\/Type\s*\/Page(?![A-Za-z])/.test(o.dict));
  if (!pages.length) return [];
  const byId = new Map(pages.map((p) => [p.id, p]));
  const ordered = [];
  const seen = new Set();
  const visitKids = (object, depth) => {
    if (!object || depth > 8) return;
    const kids = object.dict.match(/\/Kids\s*\[([^\]]*)\]/)?.[1];
    if (!kids) return;
    for (const ref of kids.matchAll(/(\d+)\s+\d+\s+R/g)) {
      const childId = Number(ref[1]);
      if (byId.has(childId) && !seen.has(childId)) {
        seen.add(childId);
        ordered.push(byId.get(childId));
      } else {
        visitKids(objects.get(childId), depth + 1);
      }
    }
  };
  for (const object of objects.values()) {
    if (/\/Type\s*\/Pages(?![A-Za-z])/.test(object.dict)) visitKids(object, 0);
  }
  for (const page of pages) if (!seen.has(page.id)) ordered.push(page);
  return ordered;
}

/**
 * Extract text from a PDF buffer with zero dependencies.
 * Returns { status: "ok", pages: [{ page, text }], text } or
 * { status: "unsupported", reason, guidance, pages: [], text: "" }.
 */
export function extractPdfText(buffer) {
  const unsupported = (reason) => ({ status: "unsupported", reason, guidance: PDF_GUIDANCE, pages: [], text: "" });
  if (!Buffer.isBuffer(buffer) || buffer.subarray(0, 5).toString("latin1") !== "%PDF-") {
    return unsupported("invalid_pdf");
  }
  const latin = buffer.toString("latin1");
  if (/\/Encrypt\s+\d+\s+\d+\s+R/.test(latin)) return unsupported("encrypted_pdf");

  const objects = parsePdfObjects(buffer);
  if (objects.size > CONTEXT_LIMITS.maxPdfObjects) return unsupported("too_many_pdf_objects");
  const pages = [];
  for (const [index, pageObject] of orderedPageObjects(objects).entries()) {
    const contents = pageObject.dict.match(/\/Contents\s*(\[[^\]]*\]|\d+\s+\d+\s+R)/)?.[1] ?? "";
    const refs = [...contents.matchAll(/(\d+)\s+\d+\s+R/g)].map((m) => Number(m[1]));
    const text = refs
      .map((ref) => decodePdfStream(objects.get(ref)))
      .filter(Boolean)
      .map((stream) => extractContentStreamText(stream))
      .filter(Boolean)
      .join("\n")
      .trim();
    if (text) pages.push({ page: index + 1, text });
  }
  if (!pages.length) {
    // Fallback: any decodable stream carrying text-showing operators.
    let page = 0;
    for (const object of objects.values()) {
      const stream = decodePdfStream(object);
      if (!stream) continue;
      const raw = stream.toString("latin1");
      if (!/\b(?:Tj|TJ)\b/.test(raw) && !raw.includes(")Tj")) continue;
      const text = extractContentStreamText(stream);
      if (text) { page += 1; pages.push({ page, text }); }
    }
  }
  if (!pages.length) return unsupported("no_extractable_text");
  if (pages.length > CONTEXT_LIMITS.maxPdfPages) return unsupported("too_many_pdf_pages");

  const text = pages.map((p) => p.text).join("\n\n");
  if (text.length > CONTEXT_LIMITS.maxPdfTextChars) return unsupported("extracted_text_too_large");
  const printable = [...text].filter((ch) => /[\p{L}\p{N}\s.,;:!?'"()\-/]/u.test(ch)).length;
  if (text.length < 8 || printable / text.length < 0.7) {
    return unsupported("unsupported_text_encoding");
  }
  return { status: "ok", pages, text };
}

/* ------------------------------------------------------------------ */
/* Incremental index sync                                              */
/*                                                                     */
/* Unchanged files (same size + mtime) are reused without being read.  */
/* Touched files (mtime changed, sha256 identical) reuse their chunks. */
/* Changed files are re-chunked, but chunks whose sha256 survives      */
/* reuse their stored term vectors. Removed files drop out. A corrupt  */
/* or missing previous index falls back to a full rebuild, and the new */
/* index is written via temp file + rename so a crash cannot leave a   */
/* half-written index behind.                                          */
/* ------------------------------------------------------------------ */

function fieldTermsOf(relative, headings, symbols) {
  return analyzeText(`${relative} ${headings.join(" ")} ${symbols.join(" ")}`);
}

function ensureChunkTerms(chunk) {
  // Migrate v1 chunks (no stored vectors) from their stored text so an
  // old index stays searchable and reusable without re-reading sources.
  if (!chunk.terms) chunk.terms = analyzeText(chunk.text ?? "");
  if (!chunk.field_terms) {
    chunk.field_terms = fieldTermsOf(chunk.path, chunk.headings ?? [], chunk.symbols ?? []);
  }
  return chunk;
}

async function readPreviousIndex(vault) {
  try {
    const indexPath = path.join(vault, INDEX_DIR, "index.json");
    const info = await stat(indexPath);
    if (!info.isFile() || info.size > CONTEXT_LIMITS.maxIndexBytes) return null;
    const parsed = JSON.parse(await readFile(indexPath, "utf8"));
    if (!Array.isArray(parsed.files) || !Array.isArray(parsed.chunks)) return null;
    if (parsed.files.length > CONTEXT_LIMITS.maxFiles) return null;
    if (parsed.chunks.length > CONTEXT_LIMITS.maxChunks) return null;
    if (!parsed.chunks.every((c) => c && typeof c.path === "string" && typeof c.text === "string"
      && c.text.length <= CHUNK_CHARS * 2)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function buildIndex(vaultInput, { force = false } = {}) {
  const vault = path.resolve(vaultInput);
  await mkdir(path.join(vault, INDEX_DIR), { recursive: true });
  const previous = force ? null : await readPreviousIndex(vault);
  const prevFiles = new Map((previous?.files ?? []).map((f) => [f.path, f]));
  const prevSkipped = new Map((previous?.skipped ?? []).map((f) => [f.path, f]));
  const prevChunksByPath = new Map();
  const prevChunkByHash = new Map();
  for (const chunk of previous?.chunks ?? []) {
    if (!prevChunksByPath.has(chunk.path)) prevChunksByPath.set(chunk.path, []);
    prevChunksByPath.get(chunk.path).push(chunk);
    if (chunk.sha256 && !prevChunkByHash.has(chunk.sha256)) prevChunkByHash.set(chunk.sha256, chunk);
  }

  const files = [];
  const chunks = [];
  const skipped = [];
  const seen = new Set();
  const sync = {
    mode: previous ? "incremental" : "full",
    reused_files: 0, reused_chunks: 0,
    rebuilt_files: 0, new_files: 0, removed_files: 0, skipped_files: 0,
  };

  const reuseFile = (prev, prevChunks, info) => {
    files.push({ ...prev, bytes: info.size, modified_at: info.mtime.toISOString() });
    for (const chunk of prevChunks) chunks.push(ensureChunkTerms({ ...chunk }));
    sync.reused_files += 1;
    sync.reused_chunks += prevChunks.length;
  };
  const reuseSkipped = (prev, info) => {
    skipped.push({ ...prev, bytes: info.size, modified_at: info.mtime.toISOString() });
    sync.reused_files += 1;
    sync.skipped_files += 1;
  };

  for (const file of await walk(vault)) {
    const relative = rel(vault, file);
    seen.add(relative);
    const info = await stat(file);
    const isPdf = path.extname(file).toLowerCase() === PDF_EXTENSION;
    const limit = isPdf ? MAX_PDF_BYTES : MAX_FILE_BYTES;
    const prevFile = prevFiles.get(relative);
    const prevSkip = prevSkipped.get(relative);
    const prevChunks = prevChunksByPath.get(relative) ?? [];
    const unchangedMeta = (prev) => prev
      && prev.bytes === info.size
      && prev.modified_at === info.mtime.toISOString();

    // Fast path: size + mtime unchanged -> reuse without reading the file.
    if (unchangedMeta(prevFile) && prevChunks.length) { reuseFile(prevFile, prevChunks, info); continue; }
    if (unchangedMeta(prevSkip)) { reuseSkipped(prevSkip, info); continue; }

    if (info.size > limit) {
      skipped.push({
        path: relative, bytes: info.size, modified_at: info.mtime.toISOString(),
        kind: isPdf ? "pdf" : "text", reason: "file_too_large",
        guidance: isPdf
          ? `PDFs over ${Math.round(MAX_PDF_BYTES / 1_000_000)} MB are skipped in this local tier. Split it or export text locally, then re-run index.`
          : `Text files over ${Math.round(MAX_FILE_BYTES / 1_000_000)} MB are skipped in this local tier. Split it, then re-run index.`,
      });
      sync.skipped_files += 1;
      continue;
    }

    const buffer = await readFile(file);
    const fileHash = sha256(buffer);
    const fileHash512 = sha512(buffer);

    // Touched but identical content -> reuse chunks, refresh metadata.
    if (prevFile?.sha256 === fileHash && prevChunks.length) { reuseFile(prevFile, prevChunks, info); continue; }
    if (prevSkip?.sha256 === fileHash) { reuseSkipped(prevSkip, info); continue; }

    if (prevFile || prevSkip) sync.rebuilt_files += 1;
    else sync.new_files += 1;

    let pages;
    let kind;
    if (isPdf) {
      kind = "pdf";
      const extracted = extractPdfText(buffer);
      if (extracted.status !== "ok") {
        skipped.push({
          path: relative, sha256: fileHash, sha512: fileHash512, bytes: info.size,
          modified_at: info.mtime.toISOString(), kind,
          reason: extracted.reason, guidance: extracted.guidance,
        });
        sync.skipped_files += 1;
        continue;
      }
      pages = extracted.pages;
    } else {
      kind = "text";
      const text = buffer.toString("utf8");
      if (text.includes("\0")) {
        skipped.push({
          path: relative, sha256: fileHash, sha512: fileHash512, bytes: info.size,
          modified_at: info.mtime.toISOString(), kind,
          reason: "binary_content",
          guidance: "This file contains binary data despite its extension. Export it as plain text locally, then re-run index.",
        });
        sync.skipped_files += 1;
        continue;
      }
      pages = [{ page: null, text }];
    }

    const fullText = pages.map((p) => p.text).join("\n\n");
    const structure = kind === "pdf" ? { headings: [], symbols: [] } : structureOf(fullText);
    const fieldTerms = fieldTermsOf(relative, structure.headings, structure.symbols);
    files.push({
      path: relative, sha256: fileHash, sha512: fileHash512, bytes: info.size,
      modified_at: info.mtime.toISOString(), kind,
      ...(kind === "pdf" ? { pages: pages.length, extraction: "local_zero_dependency" } : {}),
      ...structure,
    });

    let chunkIndex = 0;
    let lineOffset = 0;
    for (const page of pages) {
      for (const chunk of chunkText(page.text, lineOffset)) {
        chunkIndex += 1;
        const chunkHash = sha256(chunk.text);
        const chunkHash512 = sha512(chunk.text);
        const surviving = prevChunkByHash.get(chunkHash);
        let terms;
        let chunkFieldTerms;
        if (surviving?.terms) {
          // Unchanged chunk inside a changed file: reuse its vector.
          terms = surviving.terms;
          chunkFieldTerms = surviving.path === relative && surviving.field_terms
            ? surviving.field_terms
            : fieldTerms;
          sync.reused_chunks += 1;
        } else {
          terms = analyzeText(chunk.text);
          chunkFieldTerms = fieldTerms;
        }
        chunks.push({
          id: `${relative}#${chunkIndex}`,
          path: relative,
          ...(page.page ? { page: page.page } : {}),
          start_line: chunk.start_line,
          end_line: chunk.end_line,
          sha256: chunkHash,
          sha512: chunkHash512,
          file_sha256: fileHash,
          file_sha512: fileHash512,
          headings: structure.headings,
          symbols: structure.symbols,
          terms,
          field_terms: chunkFieldTerms,
          text: chunk.text,
        });
      }
      lineOffset += page.text.split("\n").length + 1;
    }
  }

  for (const known of [...prevFiles.keys(), ...prevSkipped.keys()]) {
    if (!seen.has(known)) sync.removed_files += 1;
  }

  if (chunks.length > CONTEXT_LIMITS.maxChunks) {
    throw new Error(`vault exceeds ${CONTEXT_LIMITS.maxChunks} chunks; split the vault`);
  }
  const vocabulary = new Set();
  for (const chunk of chunks) {
    for (const term of Object.keys(chunk.terms ?? {})) vocabulary.add(term);
    for (const term of Object.keys(chunk.field_terms ?? {})) vocabulary.add(term);
  }

  const index = {
    schema_version: "ownerz.context.index.v2",
    generated_at: new Date().toISOString(),
    vault_storage: "user_owned_folder",
    ownerz_backend_access: "none",
    ranking: RANKING,
    stats: { chunks: chunks.length, vocabulary_size: vocabulary.size },
    sync,
    files,
    skipped,
    chunks,
  };
  const indexPath = path.join(vault, INDEX_DIR, "index.json");
  // Unique temp name + rename: concurrent indexers cannot clobber each
  // other's temp file, and readers never see a half-written index.
  const tempPath = `${indexPath}.tmp-${process.pid}-${randomUUID()}`;
  try {
    await writeFile(tempPath, `${JSON.stringify(index, null, 2)}\n`);
    await rename(tempPath, indexPath);
  } catch (error) {
    await import("node:fs/promises").then(({ rm }) => rm(tempPath, { force: true })).catch(() => {});
    throw error;
  }
  return index;
}

export async function loadIndex(vaultInput) {
  const vault = path.resolve(vaultInput);
  const existing = await readPreviousIndex(vault);
  return existing ?? buildIndex(vault);
}

export async function contextStatus(vaultInput) {
  const vault = path.resolve(vaultInput);
  const index = await loadIndex(vault);
  const current = await walk(vault);
  const indexed = new Map([
    ...index.files.map((f) => [f.path, f]),
    ...(index.skipped ?? []).map((f) => [f.path, f]),
  ]);
  let stale = 0;
  let missing = 0;
  const seen = new Set();
  for (const file of current) {
    const relative = rel(vault, file);
    seen.add(relative);
    const info = await stat(file);
    const old = indexed.get(relative);
    if (!old || info.size !== old.bytes || info.mtime.toISOString() !== old.modified_at) stale += 1;
  }
  for (const known of indexed.keys()) if (!seen.has(known)) missing += 1;
  return {
    vault,
    schema_version: index.schema_version,
    generated_at: index.generated_at,
    indexed_files: index.files.length,
    chunks: index.chunks.length,
    unsupported_files: (index.skipped ?? []).length,
    stale_files: stale,
    missing_files: missing,
    storage: "user_owned_folder",
    proton_drive: "bring_your_own_account",
    ownerz_backend_access: "none",
    ranking: RANKING,
    semantic_search: "local_tfidf_no_external_api",
    last_sync: index.sync ?? null,
  };
}

/* ------------------------------------------------------------------ */
/* TF-IDF cosine search                                                */
/* ------------------------------------------------------------------ */

function combinedTerms(chunk) {
  ensureChunkTerms(chunk);
  const combined = { ...chunk.terms };
  for (const [term, count] of Object.entries(chunk.field_terms)) {
    combined[term] = (combined[term] ?? 0) + count * FIELD_WEIGHT;
  }
  return combined;
}

export async function contextSearch(vaultInput, query, { limit = 8 } = {}) {
  assertQueryBounded(query);
  const index = await loadIndex(vaultInput);
  const queryCounts = analyzeText(query);
  const queryTerms = Object.keys(queryCounts);
  if (!queryTerms.length) throw new Error("query is required");

  const chunkVectors = index.chunks.map((chunk) => ({ chunk, terms: combinedTerms(chunk) }));
  const vocabulary = new Set();
  const documentFrequency = new Map();
  for (const { terms } of chunkVectors) {
    for (const term of Object.keys(terms)) {
      vocabulary.add(term);
      documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
    }
  }
  const total = Math.max(1, chunkVectors.length);
  const idf = (term) => Math.log(1 + (total - (documentFrequency.get(term) ?? 0) + 0.5)
    / ((documentFrequency.get(term) ?? 0) + 0.5)) + 1;

  const expanded = expandQueryTerms(queryCounts, vocabulary);
  const queryVector = new Map();
  let queryNorm = 0;
  for (const [term, { weight }] of expanded) {
    const value = weight * idf(term);
    queryVector.set(term, value);
    queryNorm += value * value;
  }
  queryNorm = Math.sqrt(queryNorm) || 1;
  const phrase = String(query).trim().toLowerCase();

  return chunkVectors
    .map(({ chunk, terms }) => {
      let dot = 0;
      let norm = 0;
      const matched = new Set();
      for (const [term, count] of Object.entries(terms)) {
        const value = (1 + Math.log(count)) * idf(term);
        norm += value * value;
        const queryValue = queryVector.get(term);
        if (queryValue) {
          dot += queryValue * value;
          matched.add(expanded.get(term).from);
        }
      }
      const cosine = norm ? dot / (queryNorm * Math.sqrt(norm)) : 0;
      const coverage = matched.size / queryTerms.length;
      const phraseBonus = phrase.length > 2 && chunk.text.toLowerCase().includes(phrase) ? 0.15 : 0;
      const score = cosine * 10 + coverage * 2 + phraseBonus * 10;
      return { chunk, score, cosine, coverage, matched: [...matched] };
    })
    .filter((r) => r.score > 0 && r.matched.length > 0)
    .sort((a, b) => b.score - a.score
      || a.chunk.path.localeCompare(b.chunk.path)
      || a.chunk.start_line - b.chunk.start_line)
    .slice(0, clampLimit(limit, 8, 50))
    .map(({ chunk, score, cosine, coverage, matched }) => ({
      citation: `${chunk.path}:${chunk.start_line}-${chunk.end_line}`,
      path: chunk.path,
      ...(chunk.page ? { page: chunk.page } : {}),
      start_line: chunk.start_line,
      end_line: chunk.end_line,
      score: Number(score.toFixed(3)),
      score_components: {
        tfidf_cosine: Number(cosine.toFixed(4)),
        term_coverage: Number(coverage.toFixed(3)),
      },
      matched_terms: matched,
      ranking: RANKING,
      sha256: chunk.sha256,
      sha512: chunk.sha512 ?? sha512(chunk.text),
      text: chunk.text,
    }));
}

export async function contextPack(vaultInput, query, { budgetTokens = 4000, limit = 20 } = {}) {
  assertQueryBounded(query);
  budgetTokens = clampLimit(budgetTokens, 4000, 16_000);
  const results = await contextSearch(vaultInput, query, { limit: clampLimit(limit, 20, 50) });
  const selected = [];
  let used = 0;
  for (const result of results) {
    const tokens = estimateTokens(result.text) + estimateTokens(result.citation) + 8;
    if (selected.length && used + tokens > budgetTokens) continue;
    if (!selected.length && tokens > budgetTokens) {
      const maxChars = Math.max(200, (budgetTokens - 16) * 4);
      selected.push({ ...result, text: result.text.slice(0, maxChars), truncated: true });
      used = budgetTokens;
      break;
    }
    selected.push(result);
    used += tokens;
    if (used >= budgetTokens) break;
  }
  return {
    query,
    budget_tokens: budgetTokens,
    estimated_tokens: Math.min(used, budgetTokens),
    citations: selected.map((r) => r.citation),
    evidence: selected,
    ranking: RANKING,
    note: "Local TF-IDF ranking (stemming, synonyms, fuzzy expansion) on your device. "
      + "No external API and no embeddings; true semantic embeddings remain premium-gated and not live.",
  };
}

function memoryPath(vault) { return path.join(path.resolve(vault), MEMORY_FILE); }
export function parseMemories(markdown) {
  const blocks = String(markdown).split(/\n(?=## mem_)/).slice(1);
  return blocks.map((block) => {
    const lines = block.trim().split("\n");
    const id = lines[0].replace(/^##\s+/, "").trim();
    const meta = {};
    const body = [];
    let inBody = false;
    for (const line of lines.slice(1)) {
      if (!inBody && line.startsWith("- ")) {
        const at = line.indexOf(":");
        if (at > 2) meta[line.slice(2, at).trim()] = line.slice(at + 1).trim();
      } else {
        inBody = true;
        body.push(line);
      }
    }
    return {
      id,
      created_at: meta.created_at ?? null,
      source: meta.source ?? "unspecified",
      tags: (meta.tags ?? "").split(",").map((t) => t.trim()).filter(Boolean),
      text: body.join("\n").trim(),
    };
  }).filter((m) => m.id && m.text);
}
async function readMemories(vault) {
  try {
    const info = await stat(memoryPath(vault));
    if (!info.isFile() || info.size > CONTEXT_LIMITS.maxMemoryBytes) {
      throw new Error(`memory file exceeds ${CONTEXT_LIMITS.maxMemoryBytes} bytes; archive part of it`);
    }
    const memories = parseMemories(await readFile(memoryPath(vault), "utf8"));
    if (memories.length > CONTEXT_LIMITS.maxMemories) {
      throw new Error(`memory exceeds ${CONTEXT_LIMITS.maxMemories} entries; archive part of it`);
    }
    return memories;
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
}
async function writeMemoriesAtomic(vault, memories) {
  const target = memoryPath(vault);
  const tempPath = `${target}.tmp-${process.pid}-${randomUUID()}`;
  try {
    await writeFile(tempPath, renderMemories(memories));
    await rename(tempPath, target);
  } catch (error) {
    await import("node:fs/promises").then(({ rm }) => rm(tempPath, { force: true })).catch(() => {});
    throw error;
  }
}
function renderMemories(memories) {
  const blocks = memories.map((m) => [
    `## ${m.id}`,
    `- created_at: ${m.created_at}`,
    `- source: ${m.source}`,
    `- tags: ${m.tags.join(", ")}`,
    "",
    m.text,
  ].join("\n"));
  return `# Ownerz memory\n\nUser-owned Ownerz Private Brain memory. Every entry carries provenance.\n\n${blocks.join("\n\n")}${blocks.length ? "\n" : ""}`;
}

export async function remember(vaultInput, text, { source = "user", tags = [] } = {}) {
  const vault = path.resolve(vaultInput);
  await mkdir(vault, { recursive: true });
  if (!String(text).trim()) throw new Error("memory text is required");
  if (String(text).length > CONTEXT_LIMITS.maxMemoryTextChars) {
    throw new Error(`memory text exceeds ${CONTEXT_LIMITS.maxMemoryTextChars} characters`);
  }
  if (!Array.isArray(tags) || tags.length > 100) throw new Error("tags must be an array of at most 100 entries");
  const memory = {
    id: `mem_${randomUUID().replaceAll("-", "").slice(0, 16)}`,
    created_at: new Date().toISOString(),
    source: String(source).replace(/\s+/g, " ").slice(0, 200),
    tags: tags.map((t) => String(t).trim().slice(0, 64)).filter(Boolean).slice(0, 20),
    text: String(text).trim(),
  };
  const memories = await readMemories(vault);
  if (memories.length >= CONTEXT_LIMITS.maxMemories) {
    throw new Error(`memory exceeds ${CONTEXT_LIMITS.maxMemories} entries; archive part of it`);
  }
  memories.push(memory);
  await writeMemoriesAtomic(vault, memories);
  await buildIndex(vault);
  return memory;
}

export async function recall(vaultInput, query = "", { limit = 10 } = {}) {
  assertQueryBounded(query);
  const memories = await readMemories(vaultInput);
  const queryCounts = analyzeText(query);
  const queryTerms = Object.keys(queryCounts);
  const vectors = memories.map((memory) => ({
    memory,
    terms: analyzeText(`${memory.text} ${memory.source} ${memory.tags.join(" ")}`),
  }));
  const vocabulary = new Set(vectors.flatMap(({ terms }) => Object.keys(terms)));
  const expanded = queryTerms.length ? expandQueryTerms(queryCounts, vocabulary) : new Map();
  const df = new Map();
  for (const { terms } of vectors) {
    for (const term of Object.keys(terms)) df.set(term, (df.get(term) ?? 0) + 1);
  }
  const total = Math.max(1, vectors.length);
  const idf = (term) => Math.log(1 + (total - (df.get(term) ?? 0) + 0.5) / ((df.get(term) ?? 0) + 0.5)) + 1;

  return vectors
    .map(({ memory, terms }) => {
      if (!queryTerms.length) return { ...memory, citation: `${MEMORY_FILE}#${memory.id}`, score: 1 };
      let dot = 0;
      let norm = 0;
      let queryNorm = 0;
      const matched = new Set();
      for (const [term, { weight }] of expanded) queryNorm += (weight * idf(term)) ** 2;
      for (const [term, count] of Object.entries(terms)) {
        const value = (1 + Math.log(count)) * idf(term);
        norm += value * value;
        const expansion = expanded.get(term);
        if (expansion) {
          dot += expansion.weight * idf(term) * value;
          matched.add(expansion.from);
        }
      }
      const cosine = norm && queryNorm ? dot / (Math.sqrt(queryNorm) * Math.sqrt(norm)) : 0;
      const score = cosine * 10 + (matched.size / queryTerms.length) * 2;
      return {
        ...memory,
        citation: `${MEMORY_FILE}#${memory.id}`,
        score: Number(score.toFixed(3)),
        matched_terms: [...matched],
      };
    })
    .filter((m) => m.score > 0)
    .sort((a, b) => b.score - a.score || String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, clampLimit(limit, 10, 100));
}

export async function forget(vaultInput, id) {
  if (typeof id !== "string" || !/^mem_[0-9a-f]{16}$/.test(id)) throw new Error("invalid memory id");
  const vault = path.resolve(vaultInput);
  const memories = await readMemories(vault);
  const next = memories.filter((m) => m.id !== id);
  if (next.length === memories.length) throw new Error(`Memory not found: ${id}`);
  await writeMemoriesAtomic(vault, next);
  await buildIndex(vault);
  return { forgotten: id, remaining: next.length };
}

export async function exportVault(vaultInput) {
  const vault = path.resolve(vaultInput);
  const index = await loadIndex(vault);
  return {
    schema_version: "ownerz.context.export.v1",
    exported_at: new Date().toISOString(),
    storage: "user_owned_folder",
    ownerz_backend_access: "none",
    ranking: RANKING,
    memories: await readMemories(vault),
    files: index.files,
    unsupported_files: index.skipped ?? [],
    chunk_count: index.chunks.length,
  };
}
