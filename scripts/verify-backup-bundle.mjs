#!/usr/bin/env node
/**
 * Verify an Ownerz backup-drill bundle produced by scripts/backup-drill.mjs.
 *
 * Checks manifest + SHA256SUMS checksums, scans for forbidden secret
 * patterns, and restores backup.sql into a fresh temporary SQLite database
 * to compare row counts, per-table hashes, and the ledger total.
 * Prints counts/hashes only. Exit 0 = verified, 1 = failed, 2 = usage.
 *
 * For a real D1 SQL export, use scripts/verify-backup.mjs instead; this
 * verifier expects the drill bundle layout (manifest.json, backup.json,
 * backup.sql, SHA256SUMS).
 */
import { verifyBundle } from "./backup-drill.mjs";

const bundleDir = process.argv[2];
if (!bundleDir || process.argv.length !== 3 || bundleDir.length > 512) {
  console.error("Usage: node scripts/verify-backup-bundle.mjs <bundle-dir>");
  process.exit(2);
}

const result = verifyBundle(bundleDir);
console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
