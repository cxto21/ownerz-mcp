import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";

export const INDEX_DIR = ".ownerz-context";
export const MEMORY_FILE = "ownerz-memory.md";
const TEXT_EXTENSIONS = new Set([
  ".txt", ".md", ".markdown", ".json", ".jsonc", ".yaml", ".yml", ".toml", ".csv",
  ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".py", ".go", ".rs", ".java",
  ".c", ".h", ".cpp", ".hpp", ".cs", ".rb", ".php", ".sh", ".sql", ".html", ".css",
]);
const IGNORED_DIRS = new Set([".git", "node_modules", INDEX_DIR, ".wrangler", "dist", "dist-min", "coverage"]);
const MAX_FILE_BYTES = 1_000_000;
const CHUNK_LINES = 60;
const CHUNK_CHARS = 4_000;

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
export const estimateTokens = (text) => Math.ceil(String(text).length / 4);
export function tokenize(text) {
  return [...new Set(String(text).toLowerCase().match(/[\p{L}\p{N}_-]{2,}/gu) ?? [])];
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
    await writeFile(configPath, `${JSON.stringify({
      schema_version: "ownerz.context.v1",
      created_at: new Date().toISOString(),
      storage: "user_owned_folder",
      proton_drive: "bring_your_own_account_via_official_drive_cli_or_manual_download",
      ownerz_backend_access: "none",
      semantic_search: "premium_gated_not_live",
    }, null, 2)}\n`);
  }
  const memoryPath = path.join(vault, MEMORY_FILE);
  if (!(await exists(memoryPath))) {
    await writeFile(memoryPath, "# Ownerz memory\n\nUser-owned Ownerz Private Brain memory. Every entry carries provenance.\n");
  }
  const index = await buildIndex(vault);
  return { vault, memory_file: MEMORY_FILE, indexed_files: index.files.length, chunks: index.chunks.length };
}

async function walk(vault, dir = vault, out = []) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    assertInside(vault, full);
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) await walk(vault, full, out);
    } else if (entry.isFile() && TEXT_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      out.push(full);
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

function chunkText(text) {
  const lines = text.split("\n");
  const chunks = [];
  let start = 0;
  while (start < lines.length) {
    let end = start;
    let chars = 0;
    while (end < lines.length && end - start < CHUNK_LINES && chars + lines[end].length + 1 <= CHUNK_CHARS) {
      chars += lines[end].length + 1;
      end += 1;
    }
    if (end === start) end += 1;
    const body = lines.slice(start, end).join("\n").trim();
    if (body) chunks.push({ start_line: start + 1, end_line: end, text: body });
    start = end;
  }
  return chunks;
}

export async function buildIndex(vaultInput) {
  const vault = path.resolve(vaultInput);
  await mkdir(path.join(vault, INDEX_DIR), { recursive: true });
  const files = [];
  const chunks = [];
  for (const file of await walk(vault)) {
    const info = await stat(file);
    if (info.size > MAX_FILE_BYTES) continue;
    const text = await readFile(file, "utf8");
    if (text.includes("\0")) continue;
    const relative = rel(vault, file);
    const fileHash = sha256(text);
    const structure = structureOf(text);
    files.push({
      path: relative, sha256: fileHash, bytes: info.size,
      modified_at: info.mtime.toISOString(), ...structure,
    });
    for (const [i, chunk] of chunkText(text).entries()) {
      chunks.push({
        id: `${relative}#${i + 1}`,
        path: relative,
        start_line: chunk.start_line,
        end_line: chunk.end_line,
        sha256: sha256(chunk.text),
        file_sha256: fileHash,
        headings: structure.headings,
        symbols: structure.symbols,
        text: chunk.text,
      });
    }
  }
  const index = {
    schema_version: "ownerz.context.index.v1",
    generated_at: new Date().toISOString(),
    vault_storage: "user_owned_folder",
    ownerz_backend_access: "none",
    files,
    chunks,
  };
  await writeFile(path.join(vault, INDEX_DIR, "index.json"), `${JSON.stringify(index, null, 2)}\n`);
  return index;
}

export async function loadIndex(vaultInput) {
  const vault = path.resolve(vaultInput);
  try {
    return JSON.parse(await readFile(path.join(vault, INDEX_DIR, "index.json"), "utf8"));
  } catch {
    return buildIndex(vault);
  }
}

export async function contextStatus(vaultInput) {
  const vault = path.resolve(vaultInput);
  const index = await loadIndex(vault);
  const current = await walk(vault);
  const indexed = new Map(index.files.map((f) => [f.path, f]));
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
  for (const file of index.files) if (!seen.has(file.path)) missing += 1;
  return {
    vault,
    schema_version: index.schema_version,
    generated_at: index.generated_at,
    indexed_files: index.files.length,
    chunks: index.chunks.length,
    stale_files: stale,
    missing_files: missing,
    storage: "user_owned_folder",
    proton_drive: "bring_your_own_account",
    ownerz_backend_access: "none",
    semantic_search: "premium_gated_not_live",
  };
}

function scoreChunk(chunk, terms, phrase, documentFrequency, totalChunks) {
  const text = chunk.text.toLowerCase();
  const pathText = chunk.path.toLowerCase();
  const structure = [...chunk.headings, ...chunk.symbols].join(" ").toLowerCase();
  let score = 0;
  const matched = [];
  for (const term of terms) {
    const occurrences = text.split(term).length - 1;
    if (occurrences || pathText.includes(term) || structure.includes(term)) matched.push(term);
    const idf = Math.log(1 + totalChunks / (1 + (documentFrequency.get(term) ?? 0)));
    score += Math.min(occurrences, 8) * idf;
    if (pathText.includes(term)) score += 3 * idf;
    if (structure.includes(term)) score += 2.5 * idf;
  }
  if (phrase && text.includes(phrase)) score += 8;
  return { score, matched };
}

export async function contextSearch(vaultInput, query, { limit = 8 } = {}) {
  const index = await loadIndex(vaultInput);
  const terms = tokenize(query);
  if (!terms.length) throw new Error("query is required");
  const df = new Map(terms.map((term) => [term, 0]));
  for (const chunk of index.chunks) {
    const haystack = `${chunk.path} ${chunk.headings.join(" ")} ${chunk.symbols.join(" ")} ${chunk.text}`.toLowerCase();
    for (const term of terms) if (haystack.includes(term)) df.set(term, df.get(term) + 1);
  }
  const phrase = String(query).trim().toLowerCase();
  return index.chunks
    .map((chunk) => ({ chunk, ...scoreChunk(chunk, terms, phrase, df, index.chunks.length) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.chunk.path.localeCompare(b.chunk.path))
    .slice(0, Math.max(1, Math.min(50, limit)))
    .map(({ chunk, score, matched }) => ({
      citation: `${chunk.path}:${chunk.start_line}-${chunk.end_line}`,
      path: chunk.path,
      start_line: chunk.start_line,
      end_line: chunk.end_line,
      score: Number(score.toFixed(3)),
      matched_terms: matched,
      sha256: chunk.sha256,
      text: chunk.text,
    }));
}

export async function contextPack(vaultInput, query, { budgetTokens = 4000, limit = 20 } = {}) {
  const results = await contextSearch(vaultInput, query, { limit });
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
    note: "Local keyword and structure search. Semantic embeddings and reranking are premium-gated and not live.",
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
  try { return parseMemories(await readFile(memoryPath(vault), "utf8")); }
  catch { return []; }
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
  const memory = {
    id: `mem_${randomUUID().replaceAll("-", "").slice(0, 16)}`,
    created_at: new Date().toISOString(),
    source: String(source).replace(/\s+/g, " ").slice(0, 200),
    tags: tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 20),
    text: String(text).trim(),
  };
  const memories = await readMemories(vault);
  memories.push(memory);
  await writeFile(memoryPath(vault), renderMemories(memories));
  await buildIndex(vault);
  return memory;
}

export async function recall(vaultInput, query = "", { limit = 10 } = {}) {
  const memories = await readMemories(vaultInput);
  const terms = tokenize(query);
  return memories
    .map((memory) => {
      const haystack = `${memory.text} ${memory.source} ${memory.tags.join(" ")}`.toLowerCase();
      const score = terms.length ? terms.reduce((sum, term) => sum + (haystack.includes(term) ? 1 : 0), 0) : 1;
      return { ...memory, citation: `${MEMORY_FILE}#${memory.id}`, score };
    })
    .filter((m) => m.score > 0)
    .sort((a, b) => b.score - a.score || String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, Math.max(1, Math.min(100, limit)));
}

export async function forget(vaultInput, id) {
  const vault = path.resolve(vaultInput);
  const memories = await readMemories(vault);
  const next = memories.filter((m) => m.id !== id);
  if (next.length === memories.length) throw new Error(`Memory not found: ${id}`);
  await writeFile(memoryPath(vault), renderMemories(next));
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
    memories: await readMemories(vault),
    files: index.files,
    chunk_count: index.chunks.length,
  };
}
