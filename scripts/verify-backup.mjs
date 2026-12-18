#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";

const file = process.argv[2];
if (!file) {
  console.error("Usage: node scripts/verify-backup.mjs <d1-export.sql>");
  process.exit(2);
}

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
];

let content;
try {
  content = readFileSync(file, "utf8");
} catch {
  console.error(JSON.stringify({ ok: false, error: "backup_file_unreadable" }));
  process.exit(1);
}

const bytes = statSync(file).size;
const sha256 = createHash("sha256").update(content).digest("hex");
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
  required_tables_present: tables,
  insert_statements: insertCounts,
  missing_tables: missingTables,
  forbidden_findings: forbidden,
}, null, 2));

process.exit(ok ? 0 : 1);
