import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();

function runNode(args: string[], env: Record<string, string> = {}): { status: number; json: any } {
  try {
    const stdout = execFileSync(process.execPath, args, {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, ...env },
    });
    return { status: 0, json: JSON.parse(stdout) };
  } catch (error: any) {
    const stdout = String(error.stdout ?? "");
    return { status: error.status ?? 1, json: stdout ? JSON.parse(stdout) : null };
  }
}

describe("backup/restore drill (fixture only)", () => {
  it("exports, checksums, restores to temp, and verifies counts/hashes", () => {
    const { status, json } = runNode(["scripts/backup-drill.mjs"]);
    expect(status).toBe(0);
    expect(json.ok).toBe(true);
    expect(json.fixture_only).toBe(true);
    expect(json.production_data_touched).toBe(false);
    expect(json.bundle_kept).toBe(false);
    expect(json.tables.accounts.rows).toBe(3);
    expect(json.tables.jobs.rows).toBe(4);
    expect(json.tables.ledger_entries.rows).toBe(5);
    expect(json.tables.receipts.rows).toBe(3);
    expect(json.ledger_total_credits).toBe(165);
    for (const table of Object.values<any>(json.tables)) {
      expect(table.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(Object.values(json.checks).every(Boolean)).toBe(true);
    expect(json.failures).toEqual([]);
  });

  it("kept bundle verifies standalone and passes the D1 export verifier shape check", () => {
    const dir = mkdtempSync(join(tmpdir(), "ownerz-ops-test-"));
    try {
      const drill = runNode(["scripts/backup-drill.mjs", "--out", dir]);
      expect(drill.status).toBe(0);
      expect(drill.json.bundle_dir).toBe(dir);

      const verify = runNode(["scripts/verify-backup-bundle.mjs", dir]);
      expect(verify.status).toBe(0);
      expect(verify.json.ok).toBe(true);
      expect(verify.json.checks.sql_restore_counts_and_hashes_match).toBe(true);

      const shape = runNode(["scripts/verify-backup.mjs", join(dir, "backup.sql")]);
      expect(shape.status).toBe(0);
      expect(shape.json.ok).toBe(true);
      expect(shape.json.missing_tables).toEqual([]);
      expect(shape.json.forbidden_findings).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("detects a tampered backup file via checksum mismatch", () => {
    const dir = mkdtempSync(join(tmpdir(), "ownerz-ops-test-"));
    try {
      expect(runNode(["scripts/backup-drill.mjs", "--out", dir]).status).toBe(0);
      appendFileSync(join(dir, "backup.sql"), "-- tampered\n");
      const verify = runNode(["scripts/verify-backup-bundle.mjs", dir]);
      expect(verify.status).toBe(1);
      expect(verify.json.ok).toBe(false);
      expect(verify.json.checks.file_checksums_match).toBe(false);
      expect(verify.json.failures).toContain("checksum_mismatch:backup.sql");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("alert hook (env-gated, no external send by default)", () => {
  it("dry-runs without sending even when a webhook is configured", () => {
    const { status, json } = runNode(
      ["scripts/alert-hook.mjs", "--event", "health_failed", "--severity", "critical"],
      {
        OWNERZ_ALERTS_ENABLED: "true",
        OWNERZ_ALERT_WEBHOOK_URL: "https://example.invalid/hook",
        OWNERZ_ENVIRONMENT: "test",
      },
    );
    expect(status).toBe(0);
    expect(json.sent).toBe(false);
    expect(json.dry_run).toBe(true);
    expect(json.would_send).toBe(true);
    expect(json.payload).toMatchObject({
      schema_version: "ownerz.alert.v1",
      service: "ownerz-mcp",
      event: "health_failed",
      severity: "critical",
      environment: "test",
    });
    expect(JSON.stringify(json)).not.toContain("example.invalid");
  });

  it("--send still sends nothing when alerts are not enabled", () => {
    const { status, json } = runNode(
      ["scripts/alert-hook.mjs", "--event", "backup_verify_failed", "--severity", "high", "--send"],
      { OWNERZ_ALERTS_ENABLED: "", OWNERZ_ALERT_WEBHOOK_URL: "" },
    );
    expect(status).toBe(0);
    expect(json.sent).toBe(false);
    expect(json.skipped_reason).toBe("alerts_not_enabled");
  });

  it("rejects unknown events instead of sending free-form payloads", () => {
    const { status } = runNode(["scripts/alert-hook.mjs", "--event", "free_form_text"]);
    expect(status).toBe(1);
  });
});
