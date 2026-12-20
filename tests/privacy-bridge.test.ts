import { describe, expect, it } from "vitest";
import { planPrivacyBridge, privacyBridgeStatus } from "../src/privacy-bridge";
import { webCatalog } from "../src/app-catalog";
import type { Env } from "../src/types";

const env = {} as Env;

describe("privacy bridge gated plan", () => {
  it("status is gated, execution and mainnet off", () => {
    const status = privacyBridgeStatus(env);
    expect(status.status).toBe("gated_not_enabled");
    expect(status.execution_enabled).toBe(false);
    expect(status.mainnet_enabled).toBe(false);
    expect(status.upstream.license).toBe("Apache-2.0");
  });

  it("builds a testnet inbound plan with exact micro-USDC and no charge", () => {
    const out = planPrivacyBridge(env, { direction: "evm_to_pool", evm_chain: "base_sepolia", amount_usd: "25.50" });
    expect(out.plan.executable).toBe(false);
    expect(out.plan.credits_charged).toBe(0);
    expect(out.plan.amount_micro_usdc).toBe("25500000");
    expect(out.plan.steps.join(" ")).toContain("InboundAnonymizer");
  });

  it("rejects mainnet chains without approval", () => {
    expect(() => planPrivacyBridge(env, { evm_chain: "base", amount_usd: 25 }))
      .toThrowError(/Mainnet Privacy Bridge plans are disabled/);
  });

  it("rejects negative, oversized, and over-precise amounts", () => {
    for (const amount_usd of ["-5", "0.50", "1000.01", "1.1234567", "abc"]) {
      expect(() => planPrivacyBridge(env, { amount_usd }), amount_usd).toThrowError();
    }
  });

  it("catalog card is gated and never a navbar item", () => {
    const tool = webCatalog().find((item) => item.id === "privacy_bridge");
    expect(tool?.availability).toBe("gated");
    expect(tool?.runMode).toBe("panel");
    expect(tool?.description).toContain("mainnet is off");
  });
});
