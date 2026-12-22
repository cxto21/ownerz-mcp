import { describe, expect, it } from "vitest";
import { renderSignIntentPage, validateSignIntentInput } from "../src/sign-intents";
import { channelPage } from "../src/private-channels";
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
  it("token gate sign page asks for the full #k= channel link instead of a dead continue", () => {
    const v = validateSignIntentInput({ action: "token_gate_clear", target_id: "chan_abc123", amount: 1, currency: "STRK", mode: "private" });
    expect(v.amountLabel).toContain("1 STRK shielded threshold + shielded pool fee");
    const page = renderSignIntentPage({
      action: "token_gate_clear", network: "starknet-mainnet", amount_label: v.amountLabel,
      status: "pending", target_path: v.targetPath,
    });
    expect(page).toContain("One more link is needed");
    expect(page).toContain("Full private channel link");
    expect(page).toContain("Open channel and clear gate");
    expect(page).toContain("Clear token gate");
    expect(page).not.toContain(">Continue to sign<");
    const channel = channelPage("chan_abc123");
    expect(channel).toContain("This link is missing its channel key");
    expect(channel).toContain("No wallet prompt can appear until the channel opens");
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
