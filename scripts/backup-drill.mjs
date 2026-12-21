#!/usr/bin/env node
/**
 * Local backup / restore drill for Ownerz MCP.
 *
 * Fixture-only by design: this script creates a synthetic SQLite database in
 * a temporary directory, exports it as JSON + SQL, checksums the bundle,
 * restores the SQL into a second temporary database, and verifies row
 * counts, per-table canonical hashes, and the ledger total.
 *
 * It never reads production data, never connects to Cloudflare/D1, and never
 * prints row content — only counts, byte sizes, and SHA-256 hashes.
 *
 * Usage:
 *   node scripts/backup-drill.mjs [--out <dir>] [--keep]
 *   node scripts/verify-backup-bundle.mjs <bundle-dir>
 *
 * Without --out/--keep the temporary bundle is deleted after verification.
 * With --out the bundle is kept in that directory for inspection or for
 * scripts/verify-backup-bundle.mjs.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

export const REQUIRED_TABLES = [
  "accounts",
  "api_keys",
  "jobs",
  "ledger_entries",
  "payment_intents",
  "receipts",
];

// Simplified fixture schema. Table names match the production backup
// verifier (scripts/verify-backup.mjs); columns are a drill subset, NOT the
// production schema. The drill proves export/checksum/restore mechanics,
// not migration compatibility.
const FIXTURE_SCHEMA = {
  accounts: "CREATE TABLE accounts (id TEXT PRIMARY KEY, balance_credits INTEGER NOT NULL, created_at TEXT NOT NULL)",
  api_keys: "CREATE TABLE api_keys (id TEXT PRIMARY KEY, account_id TEXT NOT NULL, key_hash TEXT NOT NULL, prefix TEXT NOT NULL, status TEXT NOT NULL)",
  jobs: "CREATE TABLE jobs (id TEXT PRIMARY KEY, account_id TEXT NOT NULL, tool_id TEXT NOT NULL, status TEXT NOT NULL, credits INTEGER NOT NULL)",
  ledger_entries: "CREATE TABLE ledger_entries (id TEXT PRIMARY KEY, account_id TEXT NOT NULL, kind TEXT NOT NULL, amount_credits INTEGER NOT NULL, created_at TEXT NOT NULL)",
  payment_intents: "CREATE TABLE payment_intents (id TEXT PRIMARY KEY, account_id TEXT NOT NULL, status TEXT NOT NULL, amount_credits INTEGER NOT NULL)",
  receipts: "CREATE TABLE receipts (id TEXT PRIMARY KEY, job_id TEXT NOT NULL, signature TEXT NOT NULL, created_at TEXT NOT NULL)",
};

const FIXTURE_ROWS = {
  accounts: [
    ["acct_fixture_1", 120, "2026-01-01T00:00:00Z"],
    ["acct_fixture_2", 0, "2026-01-02T00:00:00Z"],
    ["acct_fixture_3", 45, "2026-01-03T00:00:00Z"],
  ],
  api_keys: [
    // Hash-shaped fixture values only. Never put a real key or key hash here.
    ["key_fixture_1", "acct_fixture_1", "a".repeat(64), "fixture", "active"],
    ["key_fixture_2", "acct_fixture_2", "b".repeat(64), "fixture", "revoked"],
    ["key_fixture_3", "acct_fixture_3", "c".repeat(64), "fixture", "active"],
  ],
  jobs: [
    ["job_fixture_1", "acct_fixture_1", "redact_pii", "settled", 5],
    ["job_fixture_2", "acct_fixture_1", "pdf_to_text", "settled", 9],
    ["job_fixture_3", "acct_fixture_3", "summarize", "refunded", 14],
    ["job_fixture_4", "acct_fixture_3", "get_balance", "settled", 0],
  ],
  ledger_entries: [
    ["led_fixture_1", "acct_fixture_1", "topup", 134, "2026-01-01T01:00:00Z"],
    ["led_fixture_2", "acct_fixture_1", "charge", -5, "2026-01-01T02:00:00Z"],
    ["led_fixture_3", "acct_fixture_1", "charge", -9, "2026-01-01T03:00:00Z"],
    ["led_fixture_4", "acct_fixture_3", "topup", 45, "2026-01-03T01:00:00Z"],
    ["led_fixture_5", "acct_fixture_3", "refund", 0, "2026-01-03T02:00:00Z"],
  ],
  payment_intents: [
    ["pay_fixture_1", "acct_fixture_1", "settled", 134],
    ["pay_fixture_2", "acct_fixture_3", "settled", 45],
  ],
  receipts: [
    ["rcpt_fixture_1", "job_fixture_1", "fixture-signature-1", "2026-01-01T02:00:01Z"],
    ["rcpt_fixture_2", "job_fixture_2", "fixture-signature-2", "2026-01-01T03:00:01Z"],
    ["rcpt_fixture_3", "job_fixture_4", "fixture-signature-3", "2026-01-03T03:00:01Z"],
  ],
};

const FORBIDDEN_PATTERNS = [
  { code: "ownerz_api_key_plaintext", pattern: /ownerz_(?:trial_)?[A-Za-z0-9_-]{24,}/ },
  { code: "bearer_token", pattern: /Bearer\s+[A-Za-z0-9._~+/-]{16,}/i },
  { code: "private_key_jwk", pattern: /"kty"\s*:\s*"OKP"[\s\S]{0,300}"d"\s*:\s*"[^"]+"/ },
  { code: "result_encryption_key_assignment", pattern: /RESULT_ENCRYPTION_KEY\s*=\s*[^\s]+/ },
  { code: "receipt_private_key_assignment", pattern: /RECEIPT_PRIVATE_KEY_JWK\s*=\s*[^\s]+/ },
];

export function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

// SHA-512 is the Ownerz fingerprint hash (AGENTS.md); SHA-256 stays only
// for the SHA256SUMS interop format and legacy bundle verification.
// New bundles carry both, verifiers check SHA-512 whenever present.
export function sha512(data) {
  return createHash("sha512").update(data).digest("hex");
}

// A fixture bundle is kilobytes. Anything near these caps is not a drill
// bundle, and the verifier refuses before parsing or executing SQL.
export const BUNDLE_LIMITS = {
  manifestBytes: 1_000_000,
  fileBytes: 16_000_000,
  rowsPerTable: 10_000,
};

function canonicalRow(row) {
  const sorted = {};
  for (const key of Object.keys(row).sort()) sorted[key] = row[key];
  return sorted;
}

/** Canonical per-table hash: rows ordered by id, keys sorted, stable JSON. */
export function tableHash(rows) {
  const canonical = rows.map(canonicalRow).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return sha256(JSON.stringify(canonical));
}

export function tableHash512(rows) {
  const canonical = rows.map(canonicalRow).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return sha512(JSON.stringify(canonical));
}

function sqlLiteral(value) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return String(value);
  return `'${String(value).replaceAll("'", "''")}'`;
}

function readTables(db) {
  const tables = {};
  for (const table of REQUIRED_TABLES) {
    tables[table] = db.prepare(`SELECT * FROM ${table} ORDER BY id`).all().map(canonicalRow);
  }
  return tables;
}

function summarize(tables) {
  const summary = {};
  for (const table of REQUIRED_TABLES) {
    summary[table] = {
      rows: tables[table].length,
      sha256: tableHash(tables[table]),
      sha512: tableHash512(tables[table]),
    };
  }
  return summary;
}

function ledgerTotal(tables) {
  return tables.ledger_entries.reduce((sum, row) => sum + row.amount_credits, 0);
}

function createFixtureDb(path) {
  const db = new DatabaseSync(path);
  try {
    for (const table of REQUIRED_TABLES) {
      db.exec(FIXTURE_SCHEMA[table]);
      const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
      const insert = db.prepare(
        `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
      );
      for (const row of FIXTURE_ROWS[table]) insert.run(...row);
    }
  } finally {
    db.close();
  }
}

function exportBundle(sourceDbPath, bundleDir) {
  const db = new DatabaseSync(sourceDbPath, { readOnly: true });
  let tables;
  try {
    tables = readTables(db);
  } finally {
    db.close();
  }

  const jsonExport = {
    schema_version: "ownerz.backup-drill.fixture.v1",
    fixture_only: true,
    tables,
  };
  const jsonText = `${JSON.stringify(jsonExport, null, 2)}\n`;

  const sqlLines = [
    "-- Ownerz backup drill fixture export. Synthetic data only; not a production backup.",
    "BEGIN TRANSACTION;",
  ];
  for (const table of REQUIRED_TABLES) {
    sqlLines.push(`${FIXTURE_SCHEMA[table]};`);
    for (const row of tables[table]) {
      const columns = Object.keys(row).sort();
      sqlLines.push(
        `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map((c) => sqlLiteral(row[c])).join(", ")});`,
      );
    }
  }
  sqlLines.push("COMMIT;", "");
  const sqlText = sqlLines.join("\n");

  writeFileSync(join(bundleDir, "backup.json"), jsonText);
  writeFileSync(join(bundleDir, "backup.sql"), sqlText);

  const manifest = {
    schema_version: "ownerz.backup-bundle.v1",
    fixture_only: true,
    production_data_touched: false,
    tables: summarize(tables),
    ledger_total_credits: ledgerTotal(tables),
    files: {
      "backup.json": { bytes: Buffer.byteLength(jsonText), sha256: sha256(jsonText), sha512: sha512(jsonText) },
      "backup.sql": { bytes: Buffer.byteLength(sqlText), sha256: sha256(sqlText), sha512: sha512(sqlText) },
    },
  };
  writeFileSync(join(bundleDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  const sums = Object.entries(manifest.files)
    .map(([name, info]) => `${info.sha256}  ${name}`)
    .join("\n");
  writeFileSync(join(bundleDir, "SHA256SUMS"), `${sums}\n`);
  return manifest;
}

/**
 * Verify a drill bundle directory: file checksums vs manifest + SHA256SUMS,
 * forbidden-secret scan, JSON counts/hashes, and a real restore of backup.sql
 * into a fresh temporary SQLite database with count/hash/ledger comparison.
 * Returns a result object; never prints row content.
 */
export function verifyBundle(bundleDir) {
  const checks = {
    manifest_readable: false,
    file_checksums_match: false,
    sha256sums_match: false,
    no_forbidden_secret_patterns: false,
    json_counts_and_hashes_match: false,
    sql_restore_counts_and_hashes_match: false,
    ledger_total_matches: false,
  };
  const failures = [];
  let manifest;
  const readBounded = (name, maxBytes) => {
    const path = join(bundleDir, name);
    const info = statSync(path);
    if (!info.isFile() || info.size > maxBytes) throw new Error("bundle_file_out_of_bounds");
    return readFileSync(path, "utf8");
  };
  try {
    if (typeof bundleDir !== "string" || bundleDir.length > 512) throw new Error("bad_bundle_dir");
    manifest = JSON.parse(readBounded("manifest.json", BUNDLE_LIMITS.manifestBytes));
    checks.manifest_readable = manifest?.schema_version === "ownerz.backup-bundle.v1";
    if (!checks.manifest_readable) failures.push("manifest_schema_unrecognized");
    // Manifest shape is validated before it is trusted for counts/hashes:
    // bounded row counts, hex hashes, integer ledger total.
    const shapeOk = REQUIRED_TABLES.every((table) => {
      const entry = manifest.tables?.[table];
      return entry
        && Number.isInteger(entry.rows) && entry.rows >= 0 && entry.rows <= BUNDLE_LIMITS.rowsPerTable
        && /^[0-9a-f]{64}$/.test(entry.sha256 ?? "")
        && (entry.sha512 === undefined || /^[0-9a-f]{128}$/.test(entry.sha512));
    }) && Number.isInteger(manifest.ledger_total_credits)
      && Math.abs(manifest.ledger_total_credits) <= 1_000_000_000;
    if (!shapeOk) failures.push("manifest_shape_invalid");
  } catch {
    return { ok: false, fixture_only: true, checks, failures: ["manifest_unreadable"] };
  }

  const fileTexts = {};
  let checksumsOk = true;
  for (const name of ["backup.json", "backup.sql"]) {
    try {
      const text = readBounded(name, BUNDLE_LIMITS.fileBytes);
      fileTexts[name] = text;
      const expected = manifest.files?.[name];
      if (!expected || expected.sha256 !== sha256(text)
        || (expected.sha512 !== undefined && expected.sha512 !== sha512(text))
        || expected.bytes !== statSync(join(bundleDir, name)).size) {
        checksumsOk = false;
        failures.push(`checksum_mismatch:${name}`);
      }
    } catch {
      checksumsOk = false;
      failures.push(`file_unreadable:${name}`);
    }
  }
  checks.file_checksums_match = checksumsOk;

  try {
    const sumsText = readBounded("SHA256SUMS", BUNDLE_LIMITS.manifestBytes);
    checks.sha256sums_match = ["backup.json", "backup.sql"].every((name) =>
      sumsText.includes(`${manifest.files[name].sha256}  ${name}`),
    );
    if (!checks.sha256sums_match) failures.push("sha256sums_mismatch");
  } catch {
    failures.push("sha256sums_unreadable");
  }

  const combined = `${fileTexts["backup.json"] ?? ""}\n${fileTexts["backup.sql"] ?? ""}`;
  const forbidden = FORBIDDEN_PATTERNS.filter(({ pattern }) => pattern.test(combined)).map(({ code }) => code);
  checks.no_forbidden_secret_patterns = forbidden.length === 0;
  if (forbidden.length) failures.push(...forbidden.map((code) => `forbidden:${code}`));

  const matchesManifest = (tables) =>
    REQUIRED_TABLES.every(
      (table) =>
        Array.isArray(tables?.[table]) &&
        tables[table].length === manifest.tables?.[table]?.rows &&
        tables[table].length <= BUNDLE_LIMITS.rowsPerTable &&
        tableHash(tables[table]) === manifest.tables?.[table]?.sha256 &&
        (manifest.tables?.[table]?.sha512 === undefined
          || tableHash512(tables[table]) === manifest.tables[table].sha512),
    );

  try {
    const parsed = JSON.parse(fileTexts["backup.json"]);
    checks.json_counts_and_hashes_match = matchesManifest(parsed.tables);
    if (!checks.json_counts_and_hashes_match) failures.push("json_counts_or_hashes_mismatch");
    checks.ledger_total_matches =
      Array.isArray(parsed.tables?.ledger_entries) &&
      ledgerTotal(parsed.tables) === manifest.ledger_total_credits;
    if (!checks.ledger_total_matches) failures.push("ledger_total_mismatch");
  } catch {
    failures.push("json_export_unparseable");
  }

  // The bundle SQL is executed for the restore proof, so it is allowlisted
  // line by line first: only the fixture export shape (comment, BEGIN,
  // CREATE/INSERT for required tables, COMMIT) may run. ATTACH, PRAGMA,
  // DROP, or any other statement fails closed instead of executing.
  const sqlAllowed = (fileTexts["backup.sql"] ?? "").split("\n").every((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("--")) return true;
    if (trimmed === "BEGIN TRANSACTION;" || trimmed === "COMMIT;") return true;
    const create = trimmed.match(/^CREATE TABLE ([a-z_]+) \(.*\);$/);
    if (create) return REQUIRED_TABLES.includes(create[1]);
    const insert = trimmed.match(/^INSERT INTO ([a-z_]+) \(.*\) VALUES \(.*\);$/);
    if (insert) return REQUIRED_TABLES.includes(insert[1]);
    return false;
  });
  if (!sqlAllowed) failures.push("sql_statement_not_allowlisted");

  const restoreDir = mkdtempSync(join(tmpdir(), "ownerz-restore-"));
  try {
    const restoredPath = join(restoreDir, "restored.sqlite");
    const db = new DatabaseSync(restoredPath);
    try {
      if (!sqlAllowed) throw new Error("sql_not_allowlisted");
      db.exec(fileTexts["backup.sql"] ?? "");
      const restored = readTables(db);
      checks.sql_restore_counts_and_hashes_match = matchesManifest(restored);
      if (!checks.sql_restore_counts_and_hashes_match) failures.push("sql_restore_counts_or_hashes_mismatch");
      if (ledgerTotal(restored) !== manifest.ledger_total_credits) {
        checks.ledger_total_matches = false;
        failures.push("restored_ledger_total_mismatch");
      }
    } finally {
      db.close();
    }
  } catch {
    failures.push("sql_restore_failed");
  } finally {
    rmSync(restoreDir, { recursive: true, force: true });
  }

  return {
    ok: Object.values(checks).every(Boolean),
    fixture_only: manifest.fixture_only === true,
    production_data_touched: false,
    tables: manifest.tables,
    ledger_total_credits: manifest.ledger_total_credits,
    files: manifest.files,
    checks,
    failures,
  };
}

/** Run the full drill. Returns the proof object (counts/hashes only). */
export function runDrill({ outDir = null, keep = false } = {}) {
  const workDir = outDir ? resolve(outDir) : mkdtempSync(join(tmpdir(), "ownerz-backup-drill-"));
  mkdirSync(workDir, { recursive: true });
  const keepBundle = Boolean(outDir || keep);
  try {
    const sourcePath = join(workDir, "source-fixture.sqlite");
    if (existsSync(sourcePath)) rmSync(sourcePath);
    createFixtureDb(sourcePath);
    exportBundle(sourcePath, workDir);
    const result = verifyBundle(workDir);
    return {
      ...result,
      mode: "fixture_backup_restore_drill",
      bundle_dir: keepBundle ? workDir : null,
      bundle_kept: keepBundle,
    };
  } finally {
    if (!keepBundle) rmSync(workDir, { recursive: true, force: true });
  }
}

function parseArgs(argv) {
  if (argv.length > 4) throw new Error("too_many_arguments");
  const args = { outDir: null, keep: false };
  const seen = new Set();
  for (let i = 0; i < argv.length; i += 1) {
    if (seen.has(argv[i])) throw new Error("duplicate_argument");
    seen.add(argv[i]);
    if (argv[i] === "--out") {
      args.outDir = argv[++i];
      if (!args.outDir || args.outDir.startsWith("--") || args.outDir.length > 512) {
        throw new Error("missing_value:--out");
      }
    } else if (argv[i] === "--keep") args.keep = true;
    else throw new Error("unknown_argument");
  }
  return args;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  try {
    const result = runDrill(parseArgs(process.argv.slice(2)));
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.ok ? 0 : 1);
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: String(error?.message ?? "drill_failed") }));
    process.exit(1);
  }
}
