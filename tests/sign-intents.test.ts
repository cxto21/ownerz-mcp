import { describe, expect, it } from "vitest";
import { validateSignIntentInput } from "../src/sign-intents";
import { assertToolAvailableOnNetwork, toolCostClassification } from "../src/tool-cost";

describe("signing deep links (on-chain actions only)", () => {
  it("prefills top-up, pay, claim, gate and bridge targets", () => {
    expect(validateSignIntentInput({ action: "topup", amount: 500 }).targetPath).toBe("/?topup=500#topupCredits");
    expect(validateSignIntentInput({ action: "payment_link_pay", target_id: "pay_abc123" }).targetPath).toBe("/pay/pay_abc123");
    expect(validateSignIntentInput({ action: "paid_file_unlock_pay", target_id: "unlock_abc123" }).targetPath).toBe("/unlock/unlock_abc123");
    expect(validateSignIntentInput({ action: "soulbound_claim", target_id: "badge_abc123" }).targetPath).toBe("/claim/badge_abc123");
    expect(validateSignIntentInput({ action: "token_gate_clear", target_id: "chan_abc123" }).targetPath).toBe("/channel/chan_abc123");
    expect(validateSignIntentInput({ action: "privacy_bridge", amount: 5 }).targetPath).toContain("tool=privacy_bridge");
  });
  it("rejects session/no-sign tools and bad targets", () => {
    expect(() => validateSignIntentInput({ action: "ocr_image" })).toThrow(/only for on-chain/);
    expect(() => validateSignIntentInput({ action: "payment_link_pay" })).toThrow(/target_id/);
    expect(() => validateSignIntentInput({ action: "payment_link_pay", target_id: "../etc" })).toThrow(/target_id/);
    expect(() => validateSignIntentInput({ action: "topup", amount: 1 })).toThrow(/100\.\.100000/);
  });
});

describe("privacy_bridge network classification", () => {
  it("runs on Sepolia and mainnet (mainnet bridge is live)", () => {
    expect(toolCostClassification("privacy_bridge").networks)
      .toEqual(["starknet-sepolia", "starknet-mainnet"]);
    expect(() => assertToolAvailableOnNetwork("privacy_bridge", "starknet-mainnet")).not.toThrow();
    expect(toolCostClassification("privacy_bridge").cost_note).toMatch(/mainnet/);
    expect(toolCostClassification("privacy_bridge").cost_note).not.toMatch(/does not run on mainnet/);
  });
});
