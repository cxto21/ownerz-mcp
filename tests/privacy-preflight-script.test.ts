import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Offline privacy-rail preflight: config drift (mainnet flag flipped,
// money roles collapsed onto one address, a credential embedded in the
// RPC URL, config disagreeing with compiled constants) must fail in CI,
// not at a user's wallet prompt. The script sends nothing and reads no
// secret; what it cannot check offline is listed as skipped, never
// implied as covered.
const root = process.cwd();

function runPreflight(wranglerPath?: string): { status: number; json: any } {
  const args = ["scripts/privacy-preflight.mjs"];
  if (wranglerPath) args.push("--wrangler", wranglerPath);
  try {
    const stdout = execFileSync(process.execPath, args, { cwd: root, encoding: "utf8" });
    return { status: 0, json: JSON.parse(stdout) };
  } catch (error: any) {
    const stdout = String(error.stdout ?? "");
    return { status: error.status ?? 1, json: stdout ? JSON.parse(stdout) : null };
  }
}

function tamperedConfig(mutate: (vars: Record<string, string>) => void): string {
  const dir = mkdtempSync(join(tmpdir(), "ownerz-preflight-test-"));
  const config = JSON.parse(readFileSync(join(root, "wrangler.jsonc"), "utf8"));
  mutate(config.vars);
  const path = join(dir, "wrangler.jsonc");
  writeFileSync(path, JSON.stringify(config));
  return path;
}

describe("privacy preflight script (offline, no-send)", () => {
  it("passes on the shipped Sepolia configuration with explicit skips", () => {
    const { status, json } = runPreflight();
    expect(status).toBe(0);
    expect(json.ok).toBe(true);
    expect(json.offline).toBe(true);
    expect(json.sends_transactions).toBe(false);
    expect(json.network).toBe("SN_SEPOLIA");
    expect(Object.values(json.checks).every(Boolean)).toBe(true);
    expect(json.failures).toEqual([]);
    // Wallet/RPC-only checks are named as skipped, not silently passed.
    expect(json.skipped).toContain("shielded_balance_and_nonce:needs_wallet");
    expect(json.skipped).toContain("onchain_class_existence:needs_rpc");
  });

  it("fails closed if a mainnet approval flag flips on", () => {
    const path = tamperedConfig((vars) => {
      vars.PRIVACY_BRIDGE_MAINNET_APPROVED = "true";
    });
    try {
      const { status, json } = runPreflight(path);
      expect(status).toBe(1);
      expect(json.ok).toBe(false);
      expect(json.checks.privacy_bridge_mainnet_not_approved).toBe(false);
    } finally {
      rmSync(join(path, ".."), { recursive: true, force: true });
    }
  });

  it("fails if money roles collapse onto one address", () => {
    const path = tamperedConfig((vars) => {
      vars.STRK20_HELPER_ADDRESS = vars.CHECKOUT_CONTRACT_ADDRESS;
    });
    try {
      const { status, json } = runPreflight(path);
      expect(status).toBe(1);
      expect(json.failures).toContain("roles_collapsed:checkout=helper");
    } finally {
      rmSync(join(path, ".."), { recursive: true, force: true });
    }
  });

  it("fails if the RPC URL embeds a credential", () => {
    const path = tamperedConfig((vars) => {
      vars.STARKNET_RPC_URL =
        "https://starknet-sepolia.example.com/rpc/v0_10/AbCdEfGh1234567890IjKlMnOp";
    });
    try {
      const { status, json } = runPreflight(path);
      expect(status).toBe(1);
      expect(json.checks.rpc_has_no_embedded_credential).toBe(false);
    } finally {
      rmSync(join(path, ".."), { recursive: true, force: true });
    }
  });

  it("fails if config drifts from the compiled pool constant", () => {
    const path = tamperedConfig((vars) => {
      vars.STRK20_POOL_ADDRESS =
        "0x0111111111111111111111111111111111111111111111111111111111111111";
    });
    try {
      const { status, json } = runPreflight(path);
      expect(status).toBe(1);
      expect(json.checks.pool_config_matches_bridge_constant).toBe(false);
    } finally {
      rmSync(join(path, ".."), { recursive: true, force: true });
    }
  });
});
