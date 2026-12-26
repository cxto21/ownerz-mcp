import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

function run(args: string[]): string {
  return execFileSync("node", ["scripts/audit-bundle.mjs", ...args], { encoding: "utf8" });
}
function bundle(tool: string) {
  return JSON.parse(run(["--tool", tool, "--format", "json"]));
}

describe("audit modularity", () => {
  it("boundary check passes with only declared known debt", () => {
    const out = run(["--check"]);
    expect(out).toContain("Audit boundaries OK");
    expect(out).toContain("known debt local-tool-reaches-money-or-core");
    expect(out).toContain("known debt core-imports-tool-directly");
  });

  it("lists representative local, hosted and critical units", () => {
    const out = run(["--list"]);
    for (const id of ["chinchon_scorekeeper", "pdf_to_text", "transcribe_video", "private_channels", "payment_links"]) {
      expect(out).toContain(id);
    }
  });

  it("chinchon bundle is honest about payment-shell debt", () => {
    const b = bundle("chinchon_scorekeeper");
    expect(b.kind).toBe("local-tool");
    expect(b.capabilities).toEqual(["browser-local-storage"]);
    expect(b.knownDebt[0].rule).toBe("local-tool-reaches-money-or-core");
    expect(b.auditSlice.transitiveFilesByLayer.money).toContain("src/payments.ts");
    expect(b.files.find((f: { path: string }) => f.path === "src/scorekeeper.ts")?.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("hosted tool slice stays small and declares provider boundary", () => {
    const pdf = bundle("pdf_to_text");
    expect(pdf.auditSlice.transitiveFileCount).toBeLessThanOrEqual(15);
    expect(pdf.externalDependencies.map((d: { name: string }) => d.name)).toContain("unpdf");
    const transcribe = bundle("transcribe_video");
    expect(transcribe.risk).toBe("high");
    expect(transcribe.capabilities).toContain("network-egress");
    expect(transcribe.capabilities).toContain("provider-plaintext");
  });

  it("critical surfaces declare migrations and unit dependencies", () => {
    const channels = bundle("private_channels");
    expect(channels.risk).toBe("critical");
    expect(channels.dependsOn).toContain("payment_links");
    expect(channels.auditSlice.migrations.length).toBeGreaterThan(0);
    const payments = bundle("payment_links");
    expect(payments.capabilities).toContain("money-move");
    expect(payments.auditSlice.migrations).toContain("migrations/0011_payment_links.sql");
  });

  it("metrics expose slice budgets, isolation targets and PQC profiles", () => {
    const rows = JSON.parse(run(["--metrics", "--format", "json"]));
    const chinchon = rows.find((r: { unit: string }) => r.unit === "chinchon_scorekeeper");
    expect(chinchon.targetDeploymentDomain).toBe("browser-local");
    expect(chinchon.budget.targetTransitiveFiles).toBeLessThanOrEqual(15);
    const payments = rows.find((r: { unit: string }) => r.unit === "payment_links");
    expect(payments.targetDeploymentDomain).toBe("money-worker");
    expect(payments.targetIsolationTier).toBe("service-binding");
    const channels = bundle("private_channels");
    expect(channels.pqc.layers).toContainEqual(expect.objectContaining({ layer: "envelope", mode: "pqc" }));
    expect(channels.pqc.downgradePolicy).toBe("explicit-opt-in-only");
  });

  it("bundles never contain secret values", () => {
    for (const tool of ["chinchon_scorekeeper", "transcribe_video", "private_channels"]) {
      const text = run(["--tool", tool, "--format", "json"]);
      expect(text).not.toMatch(/RESULT_ENCRYPTION_KEY\s*[:=]\s*[^"\s]/);
      expect(text).not.toMatch(/RECEIPT_PRIVATE_KEY_JWK\s*[:=]\s*\{/);
      expect(text).not.toContain("-----BEGIN");
    }
  });
});
