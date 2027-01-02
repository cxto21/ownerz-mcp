import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { MAINNET_RAILS, mainnetRailsStatus } from "../src/mainnet-rails";
import { NETWORKS_ENABLED } from "../src/network";
import { valueCapsFor } from "../src/ops-guard";
import type { Env } from "../src/types";

// USD 20 account-day / USD 200 global-day / USD 10 per intent.
const caps = { accountDayCredits: 2000, globalDayCredits: 20000, perIntentCredits: 1000 };

describe("mainnet rails (open)", () => {
  it("opens every roadmap rail, in order, each with kill switches", () => {
    expect(MAINNET_RAILS.map((r) => r.id)).toEqual([
      "topup_public",
      "topup_private_strk20",
      "payment_links_paid_unlock",
      "soulbound_badges_token_gate",
      "privacy_bridge",
    ]);
    for (const rail of MAINNET_RAILS) {
      expect(rail.enabled, rail.id).toBe(true);
      expect(rail.network).toBe("starknet-mainnet");
      expect(rail.ethan_gate.length).toBeGreaterThan(20);
      expect(rail.kill_switch_rails.length).toBeGreaterThan(0);
      expect(rail.slots.length).toBeGreaterThan(0);
    }
    expect(NETWORKS_ENABLED["starknet-mainnet"]).toBe(true);
    // Private STRK20 is gated only by the owner set_helper on-chain;
    // no other rail carries that blocker.
    const priv = MAINNET_RAILS.find((r) => r.id === "topup_private_strk20")!;
    expect(priv.blockers).toEqual(["owner_set_helper_onchain"]);
    for (const rail of MAINNET_RAILS.filter((r) => r.id !== "topup_private_strk20")) {
      expect(rail.blockers, rail.id).not.toContain("owner_set_helper_onchain");
    }
  });

  it("reports slot configuration and never leaks slot values", () => {
    const empty = mainnetRailsStatus({} as Env, caps);
    expect(empty.enabled).toBe(true);
    // Staged rollout: private top-up on mainnet reports paused until
    // the operator enables it; every other rail stays open.
    expect(empty.rails.find((r) => r.id === "topup_private_strk20")!.enabled).toBe(false);
    expect(empty.rails.filter((r) => r.id !== "topup_private_strk20")
      .every((r) => r.enabled === true)).toBe(true);
    expect(empty.rails.every((r) => r.slots_configured === 0)).toBe(true);
    expect(empty.note).toContain("USD 10 intent");
    expect(empty.note).toContain("staged rollout");
    expect(empty.value_caps_credits).toEqual(caps);

    const filled = mainnetRailsStatus({
      OWNERZ_MAINNET_PRIVATE_TOPUP_ENABLED: "true",
      MAINNET_CHECKOUT_CONTRACT_ADDRESS: "0x123",
      MAINNET_BENEFICIARY_ADDRESS: "0xsecret-beneficiary",
      PRIVACY_BRIDGE_MAINNET_APPROVED: "false",
    } as unknown as Env, caps);
    // Slot values never appear in output; only configured counts do.
    expect(filled.enabled).toBe(true);
    expect(filled.rails.every((r) => r.enabled === true)).toBe(true);
    expect(JSON.stringify(filled)).not.toContain("0xsecret-beneficiary");
    expect(JSON.stringify(filled)).not.toContain("0x123");
    const topup = filled.rails.find((r) => r.id === "topup_public")!;
    expect(topup.slots_configured).toBe(2);
    const bridge = filled.rails.find((r) => r.id === "privacy_bridge")!;
    expect(bridge.slots.find((s) => s.env === "PRIVACY_BRIDGE_MAINNET_APPROVED")!.configured).toBe(false);
  });

  it("keeps mainnet caps at USD 10 intent / 20 account-day / 200 global-day", () => {
    const mainnet = valueCapsFor({} as Env, "starknet-mainnet");
    expect(mainnet).toEqual(caps);
    expect(mainnet.perIntentCredits).toBe(1000);
    expect(mainnet.accountDayCredits).toBe(2000);
    expect(mainnet.globalDayCredits).toBe(20000);
  });
});

describe("mainnet escrow dry-run script", () => {
  const run = (args: string[]) => {
    try {
      return { code: 0, out: execFileSync("node", ["scripts/mainnet-escrow-dry-run.mjs", ...args], { encoding: "utf8" }) };
    } catch (error) {
      const e = error as { status: number; stdout?: string; stderr?: string };
      return { code: e.status, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
    }
  };

  it("prints a plan and sends nothing", () => {
    const { code, out } = run(["--network", "mainnet-plan", "--owner", "0x111", "--operator", "0x222"]);
    expect(code).toBe(0);
    const parsed = JSON.parse(out);
    expect(parsed.dry_run).toBe(true);
    expect(parsed.sent_anything).toBe(false);
    expect(parsed.contract).toBe("OwnerzCheckoutV2");
  });

  it("refuses mainnet execution and shared owner/operator keys", () => {
    expect(run(["--network", "mainnet", "--owner", "0x111", "--operator", "0x222"]).code).toBe(3);
    expect(run(["--owner", "0x111", "--operator", "0x0111"]).code).toBe(2);
    expect(run(["--owner", "0x0", "--operator", "0x222"]).code).toBe(2);
  });
});
