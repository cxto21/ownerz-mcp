import { describe, expect, it } from "vitest";
import { hash } from "starknet";
import {
  marketplaceCheckoutV3Config, marketplaceConfirmHash,
  marketplaceEvidenceFelt, marketplaceOrderCommitment,
  marketplacePrivatePayActions, marketplacePublicPayCalls,
  MARKETPLACE_V3_SEPOLIA_ESCROW, MARKETPLACE_V3_SEPOLIA_HELPER,
} from "../src/marketplace-checkout-v3";
import { validateSignIntentInput } from "../src/sign-intents";
import type { Env } from "../src/types";

// Pure CheckoutV3 wiring checks: no RPC, no funds, no mainnet.
const SELLER = `0x${"cc".repeat(32)}`;
const TOKEN = "0x0512feac6339ff7889822cb5aa2a86c848e9d392bb0e3e237c008674feed8343";
const SECRET = "0x123456789abcdef";

describe("marketplace CheckoutV3 Sepolia wiring", () => {
  it("defaults to the deployed Sepolia pair, gated off, mainnet ignored", () => {
    const off = marketplaceCheckoutV3Config({
      MARKETPLACE_CHECKOUT_V3_MAINNET_ADDRESS: `0x${"a1".repeat(32)}`,
      MARKETPLACE_ORDERS_ENABLED: "false",
    } as unknown as Env);
    expect(off.enabled).toBe(false);
    expect(off.escrow_address).toBe(MARKETPLACE_V3_SEPOLIA_ESCROW);
    expect(off.helper_address).toBe(MARKETPLACE_V3_SEPOLIA_HELPER);
    expect(off.mainnet).toBe("not_configured_no_promise");
    const on = marketplaceCheckoutV3Config({
      MARKETPLACE_ORDERS_ENABLED: "true",
    } as unknown as Env);
    expect(on.enabled).toBe(true);
    expect(on.policy_by_currency).toEqual({ USDC: 1, STRK: 11 });
    expect(on.fee_bps).toBe(210);
    const bad = marketplaceCheckoutV3Config({
      MARKETPLACE_ORDERS_ENABLED: "true",
      MARKETPLACE_CHECKOUT_V3_SEPOLIA_ADDRESS: "not-an-address",
    } as unknown as Env);
    expect(bad.enabled).toBe(false);
    expect(bad.missing_env).toContain("MARKETPLACE_CHECKOUT_V3_SEPOLIA_ADDRESS");
  });

  it("commitment and confirm hash match Cairo poseidon tags", () => {
    const commitment = marketplaceOrderCommitment({
      secret: SECRET, seller: SELLER, token: TOKEN,
      amountAtomic: 1_000_000n, policyId: 1,
    });
    const expected = hash.computePoseidonHashOnElements([
      "0x4f574e45525a5f4d41524b45545f5631",
      SECRET, SELLER, TOKEN, "0xf4240", "0x1",
    ]);
    // Tag felt is the Cairo short-string packing, byte for byte.
    expect(BigInt("0x4f574e45525a5f4d41524b45545f5631")).toBe(
      BigInt(`0x${[...new TextEncoder().encode("OWNERZ_MARKET_V1")]
        .map((b) => b.toString(16).padStart(2, "0")).join("")}`));
    expect(BigInt(commitment)).toBe(BigInt(expected));
    const confirm = marketplaceConfirmHash(SECRET);
    const expectedConfirm = hash.computePoseidonHashOnElements([
      "0x4f574e45525a5f4d41524b45545f434f4e4649524d5f5631", SECRET,
    ]);
    expect(BigInt(confirm)).toBe(BigInt(expectedConfirm));
    // On-chain vector (Sepolia helper derive_commitment /
    // derive_confirm_hash reads, 2026-12-23): TS must match exactly.
    expect(marketplaceOrderCommitment({
      secret: SECRET,
      seller: "0x0727b250db4d293befed1d6b495e562faa13a90f4f4311d017ebdaae15998148",
      token: TOKEN, amountAtomic: 1_000_000n, policyId: 1,
    })).toBe("0x0491fd65b8e138252537651cf1f676be08715a47a85c51d88f2e3ffc6f11f3ee");
    expect(marketplaceConfirmHash(SECRET))
      .toBe("0x03b3c4b09cd085d7135598e58a485e7b40b4c1504d243fb76ec5d34287a421f7");
    // Terms are bound: changing seller or amount changes the hash.
    expect(marketplaceOrderCommitment({
      secret: SECRET, seller: `0x${"dd".repeat(32)}`, token: TOKEN,
      amountAtomic: 1_000_000n, policyId: 1,
    })).not.toBe(commitment);
  });

  it("public and private calldata follow the deployed ABI", () => {
    const config = marketplaceCheckoutV3Config({
      MARKETPLACE_ORDERS_ENABLED: "true",
    } as unknown as Env);
    const orderHash = marketplaceOrderCommitment({
      secret: SECRET, seller: SELLER, token: TOKEN,
      amountAtomic: 1_000_000n, policyId: 1,
    });
    const terms = {
      config, orderHash, policyId: 1, seller: SELLER, token: TOKEN,
      amountAtomic: 1_000_000n, escrowExpiry: 1_900_000_000,
    };
    const calls = marketplacePublicPayCalls(terms);
    expect(calls[0]).toMatchObject({ entrypoint: "approve" });
    expect(calls[0].calldata).toEqual([MARKETPLACE_V3_SEPOLIA_ESCROW, "0xf4240", "0x0"]);
    expect(calls[1]).toMatchObject({
      contract_address: MARKETPLACE_V3_SEPOLIA_ESCROW, entrypoint: "pay",
    });
    expect(calls[1].calldata.slice(1)).toEqual([
      "0x1", SELLER, TOKEN, "0xf4240", "0x0", "0x713fb300",
    ]);
    const actions = marketplacePrivatePayActions({
      ...terms, secret: SECRET, payer: `0x${"ee".repeat(32)}`,
    });
    expect(actions[0]).toMatchObject({ type: "withdraw", amount: "0xf4241" });
    expect(actions[2].calldata).toEqual([
      SECRET, `0x${BigInt(SELLER).toString(16)}`,
      `0x${BigInt(TOKEN).toString(16)}`, "0xf4240", "0x1", "${openNoteIds[0]}",
    ]);
    expect(marketplaceEvidenceFelt(null)).toBe("0x0");
    expect(marketplaceEvidenceFelt("ab".repeat(64))).toBe(`0x${"ab".repeat(31)}`);
  });

  it("sign intents target the order page without carrying secrets", () => {
    for (const action of [
      "marketplace_order_pay", "marketplace_order_confirm",
      "marketplace_order_dispute",
    ]) {
      const v = validateSignIntentInput({
        action, target_id: "order_0123456789abcdef0123456789abcdef",
      });
      expect(v.targetPath).toBe("/marketplace/orders/order_0123456789abcdef0123456789abcdef");
      expect(v.amountLabel).toContain("Sepolia");
    }
    expect(() => validateSignIntentInput({ action: "marketplace_order_pay" }))
      .toThrow(/target_id/);
  });
});
