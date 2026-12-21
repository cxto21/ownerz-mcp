#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";

const file = process.argv[2];
if (!file || process.argv.length !== 3 || file.length > 512) {
  console.error("Usage: node scripts/verify-backup.mjs <d1-export.sql>");
  process.exit(2);
}
// Bounded read: a D1 export for this schema is far below the cap; a
// larger file is the wrong artifact and is refused before parsing.
const MAX_BACKUP_BYTES = 512 * 1024 * 1024;

const requiredTables = [
  "accounts",
  "api_keys",
  "jobs",
  "ledger_entries",
  "payment_intents",
  "receipts",
];

const forbiddenPatterns = [
  { code: "ownerz_api_key_plaintext", pattern: /ownerz_(?:trial_)?[A-Za-z0-9_-]{24,}/ },
  { code: "bearer_token", pattern: /Bearer\s+[A-Za-z0-9._~+/-]{16,}/i },
  { code: "private_key_jwk", pattern: /"kty"\s*:\s*"OKP"[\s\S]{0,300}"d"\s*:\s*"[^"]+"/ },
  { code: "result_encryption_key_assignment", pattern: /RESULT_ENCRYPTION_KEY\s*=\s*[^\s]+/ },
  { code: "receipt_private_key_assignment", pattern: /RECEIPT_PRIVATE_KEY_JWK\s*=\s*[^\s]+/ },
  { code: "api_key_assignment", pattern: /(?:OWNERZ_API_KEY|LUMO_API_KEY)\s*=\s*[^\s]+/ },
  { code: "private_key_pem", pattern: /-----BEGIN (?:EC |RSA |OPENSSH )?PRIVATE KEY-----/ },
];

let content;
let bytes;
try {
  const info = statSync(file);
  if (!info.isFile() || info.size > MAX_BACKUP_BYTES) throw new Error("out_of_bounds");
  bytes = info.size;
  content = readFileSync(file, "utf8");
  if (Buffer.byteLength(content) !== bytes) throw new Error("changed_during_read");
} catch {
  console.error(JSON.stringify({ ok: false, error: "backup_file_unreadable_or_out_of_bounds" }));
  process.exit(1);
}

const sha256 = createHash("sha256").update(content).digest("hex");
// SHA-512 is the Ownerz fingerprint; SHA-256 kept for interop tooling.
const sha512 = createHash("sha512").update(content).digest("hex");
const tables = {};
const insertCounts = {};
for (const table of requiredTables) {
  const createPattern = new RegExp(`CREATE TABLE(?: IF NOT EXISTS)?\\s+["'\`]?${table}["'\`]?\\b`, "i");
  const insertPattern = new RegExp(`INSERT INTO\\s+["'\`]?${table}["'\`]?\\b`, "gi");
  tables[table] = createPattern.test(content);
  insertCounts[table] = [...content.matchAll(insertPattern)].length;
}

const forbidden = forbiddenPatterns
  .filter(({ pattern }) => pattern.test(content))
  .map(({ code }) => code);
const missingTables = requiredTables.filter((table) => !tables[table]);
const ok = bytes > 0 && missingTables.length === 0 && forbidden.length === 0;

console.log(JSON.stringify({
  ok,
  bytes,
  sha256,
  sha512,
  required_tables_present: tables,
  insert_statements: insertCounts,
  missing_tables: missingTables,
  forbidden_findings: forbidden,
}, null, 2));

process.exit(ok ? 0 : 1);
