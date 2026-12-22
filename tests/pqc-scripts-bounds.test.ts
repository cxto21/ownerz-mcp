import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Slice 4 (scripts/context/contracts/migrations): bounded inputs,
// fail-closed gates, no secrets in outputs, and migration invariants.
// Historical migrations are never edited (D1 tracks them by name; an edit
// would diverge fresh installs from production), so their safety
// properties are pinned here as static invariants instead. Any schema
// hardening belongs in a NEW migration, decided separately.
const root = process.cwd();

function run(args: string[], env: Record<string, string> = {}): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(args[0], args.slice(1), {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, ...env },
    });
    return { status: 0, stdout, stderr: "" };
  } catch (error: any) {
    return {
      status: error.status ?? 1,
      stdout: String(error.stdout ?? ""),
      stderr: String(error.stderr ?? ""),
    };
  }
}
const runNode = (args: string[], env: Record<string, string> = {}) =>
  run([process.execPath, ...args], env);

describe("alert hook bounds", () => {
  it("rejects a webhook URL with embedded credentials", () => {
    const { status, stdout } = runNode(
      ["scripts/alert-hook.mjs", "--event", "health_failed", "--send"],
      {
        OWNERZ_ALERTS_ENABLED: "true",
        OWNERZ_ALERT_WEBHOOK_URL: "https://user:pass@example.invalid/hook",
      },
    );
    expect(status).toBe(0);
    const json = JSON.parse(stdout);
    expect(json.sent).toBe(false);
    expect(json.skipped_reason).toBe("webhook_url_invalid");
    expect(stdout).not.toContain("pass");
  });

  it("sanitizes a free-form environment label and rejects duplicate flags", () => {
    const { stdout } = runNode(["scripts/alert-hook.mjs", "--event", "health_failed"], {
      OWNERZ_ENVIRONMENT: "prod; secret=value with spaces",
    });
    expect(JSON.parse(stdout).payload.environment).toBe("unknown");
    const dup = runNode([
      "scripts/alert-hook.mjs", "--event", "health_failed", "--event", "health_failed",
    ]);
    expect(dup.status).toBe(1);
  });
});

describe("privacy preflight bounds", () => {
  it("rejects unknown arguments instead of ignoring them", () => {
    const { status, stdout } = runNode(["scripts/privacy-preflight.mjs", "--mainnet"]);
    expect(status).toBe(1);
    expect(JSON.parse(stdout).failures).toContain("invalid_arguments");
  });
});

describe("supply-chain gate", () => {
  it("passes on the shipped manifests (npm + context-agent + Scarb + Actions)", () => {
    const { status, stdout } = runNode(["scripts/supply-chain-check.mjs"]);
    expect(status).toBe(0);
    expect(stdout).toContain("supply-chain check ok");
  });
});

describe("backup verifier bounds", () => {
  it("refuses extra arguments and reports a SHA-512 fingerprint", () => {
    const dir = mkdtempSync(join(tmpdir(), "ownerz-bounds-test-"));
    try {
      expect(runNode(["scripts/backup-drill.mjs", "--out", dir]).status).toBe(0);
      const extra = runNode(["scripts/verify-backup.mjs", join(dir, "backup.sql"), "extra"]);
      expect(extra.status).toBe(2);
      const shape = runNode(["scripts/verify-backup.mjs", join(dir, "backup.sql")]);
      expect(shape.status).toBe(0);
      expect(JSON.parse(shape.stdout).sha512).toMatch(/^[0-9a-f]{128}$/);
      const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
      expect(manifest.files["backup.sql"].sha512).toMatch(/^[0-9a-f]{128}$/);
      expect(manifest.tables.accounts.sha512).toMatch(/^[0-9a-f]{128}$/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("never executes non-allowlisted SQL from a bundle", () => {
    const dir = mkdtempSync(join(tmpdir(), "ownerz-bounds-test-"));
    try {
      expect(runNode(["scripts/backup-drill.mjs", "--out", dir]).status).toBe(0);
      appendFileSync(join(dir, "backup.sql"), "ATTACH DATABASE '/tmp/evil.sqlite' AS evil;\n");
      const verify = runNode(["scripts/verify-backup-bundle.mjs", dir]);
      expect(verify.status).toBe(1);
      expect(JSON.parse(verify.stdout).failures).toContain("sql_statement_not_allowlisted");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("release-escrow input validation", () => {
  it("rejects invalid and duplicate intent hashes before any invoke", () => {
    const env = { BENEFICIARY: "0x123" };
    expect(run(["bash", "scripts/release-escrow.sh", "not-a-felt"], env).status).toBe(1);
    expect(run(["bash", "scripts/release-escrow.sh", "0x1", "0x1"], env).status).toBe(1);
    expect(run(["bash", "scripts/release-escrow.sh", "0x0"], env).status).toBe(1);
    expect(run(["bash", "scripts/release-escrow.sh"], env).status).toBe(2);
  });
});

describe("private agent credit-cap accounting", () => {
  it("a negative quote cannot refund the local cap", async () => {
    // @ts-ignore - plain .mjs module, exercised through its public API
    const { runPrivateAgent } = await import("../context-agent/src/private-agent.mjs");
    let turn = 0;
    const jsonResponse = (data: unknown) => ({ ok: true, status: 200, json: async () => data });
    const fetchImpl = async (url: string) => {
      if (url.includes("/api/quote")) return jsonResponse({ credits: -100 });
      if (url.includes("/api/tools/")) throw new Error("paid tool must not run");
      turn += 1;
      return jsonResponse({
        choices: [{
          message: {
            role: "assistant",
            tool_calls: [{
              id: "c1",
              function: {
                name: "ownerz_tool",
                arguments: JSON.stringify({ tool_id: "summarize", text: "hello" }),
              },
            }],
          },
        }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      });
    };
    await expect(runPrivateAgent({
      task: "Summarize hello",
      lumoApiKey: "lumo-test",
      ownerzApiKey: "ownerz-test",
      allowPaidTools: true,
      maxCredits: 10,
      fetchImpl,
    })).rejects.toThrow(/would exceed the 10-credit cap/);
    expect(turn).toBe(1);
  });
});

describe("context agent bounds", () => {
  it("rejects oversized memory/query and malformed forget ids", async () => {
    // @ts-ignore - plain .mjs module, exercised through its public API
    const ctx = await import("../context-agent/src/context.mjs");
    const dir = mkdtempSync(join(tmpdir(), "ownerz-context-bounds-"));
    try {
      await ctx.initVault(dir);
      await expect(ctx.remember(dir, "x".repeat(20_001))).rejects.toThrow(/exceeds/);
      await expect(ctx.forget(dir, "../../etc/passwd")).rejects.toThrow(/invalid memory id/);
      await expect(ctx.contextSearch(dir, "q".repeat(2_001))).rejects.toThrow(/exceeds/);
      const pack = await ctx.contextPack(dir, "memory", { budgetTokens: Number.NaN });
      expect(pack.budget_tokens).toBe(4000);
      const memory = await ctx.remember(dir, "bounded memory entry", { tags: ["a".repeat(200)] });
      expect(memory.tags[0].length).toBeLessThanOrEqual(64);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("migration invariants (historical files are immutable)", () => {
  const files = readdirSync(join(root, "migrations")).filter((f) => f.endsWith(".sql")).sort();
  const all = files.map((f) => readFileSync(join(root, "migrations", f), "utf8")).join("\n");

  it("numbering is contiguous from 0001", () => {
    files.forEach((file, i) => {
      expect(file.startsWith(String(i + 1).padStart(4, "0") + "_")).toBe(true);
    });
  });

  it("no seed inserts of secrets and no destructive drops outside reviewed rebuilds (0006/0033/0038)", () => {
    expect(all).not.toMatch(/INSERT INTO \w+ VALUES/i);
    const drops = files.filter((f) =>
      /DROP TABLE/i.test(readFileSync(join(root, "migrations", f), "utf8")));
    expect(drops).toEqual(["0006_checkout_payments.sql", "0033_ledger_jobs_receipts_by_network.sql", "0038_privacy_bridge_mainnet_chains.sql"]);
    // 0033 is a copy-preserving rebuild (per-network uniqueness), not a
    // data drop: every rebuilt table copies all rows before dropping.
    const rebuild = readFileSync(join(root, "migrations", "0033_ledger_jobs_receipts_by_network.sql"), "utf8");
    for (const table of ["ledger_entries", "jobs", "receipts"]) {
      expect(rebuild).toContain(`INSERT INTO ${table}_new`);
      expect(rebuild).toContain(`FROM ${table};`);
      expect(rebuild).toContain(`ALTER TABLE ${table}_new RENAME TO ${table};`);
    }
    expect(all).toMatch(/UNIQUE\(network, kind, reference_id\)/);
    expect(all).toMatch(/UNIQUE\(account_id, network, idempotency_key\)/);
    expect(all).not.toMatch(/ownerz_(?:trial_)?[A-Za-z0-9_-]{24,}/);
    expect(all).not.toMatch(/-----BEGIN (?:EC |RSA |OPENSSH )?PRIVATE KEY-----/);
  });

  it("exactly-once anchors exist: unique idempotency and tx-hash indexes", () => {
    expect(all).toMatch(/UNIQUE\(account_id, idempotency_key\)/);
    expect(all).toMatch(/tx_hash TEXT UNIQUE/);
    expect(all).toMatch(/UNIQUE\(kind, reference_id\)/);
    expect(all).toMatch(/private_channel_gate_tx_unique/);
    expect(all).toMatch(/privacy_bridge_intents_idempotency/);
  });

  it("credential columns store hashes, and money checks are present where added later", () => {
    for (const col of ["key_hash", "token_hash", "code_hash", "client_secret_hash", "claim_token_hash"]) {
      expect(all).toContain(col);
    }
    expect(all).toMatch(/CHECK \(balance_credits >= 0\)/);
    expect(all).toMatch(/CHECK \(revenue_share_bps BETWEEN 0 AND 10000\)/);
    expect(all).toMatch(/CHECK \(kind IN \('access', 'refresh'\)\)/);
  });
});

describe("contract bounds (source-pinned; snforge covers behavior)", () => {
  it("escrow caps expiry and checks the exact received delta", () => {
    const checkout = readFileSync(join(root, "contracts/ownerz-checkout/src/checkout.cairo"), "utf8");
    expect(checkout).toContain("expiry <= now + 2_592_000");
    expect(checkout).toContain("received amount mismatch");
    const helper = readFileSync(join(root, "contracts/ownerz-checkout/src/helper.cairo"), "utf8");
    expect(helper).toContain("window too large");
    const badge = readFileSync(join(root, "contracts/ownerz-soulbound/src/badge.cairo"), "utf8");
    expect(badge).toContain("BADGE_ISSUER_ZERO");
  });
});
