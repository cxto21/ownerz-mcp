import { describe, expect, it } from "vitest";
import {
  consumeToolPaymentAccess,
  createToolPaymentQuote,
  validateToolPaymentQuoteInput,
} from "../src/external-tool-payments";
import { sha512Hex } from "../src/crypto";
import type { AuthContext, Env } from "../src/types";

const CREATOR = `0x${"cc".repeat(32)}`;
const OTHER = `0x${"ee".repeat(32)}`;

describe("tool payment quote validation", () => {
  it("accepts a bounded https quote", () => {
    const q = validateToolPaymentQuoteInput({
      registry_tool_id: 7, amount_usd: "0.25",
      endpoint: "https://tools.example/run", mode: "private",
    });
    expect(q).toMatchObject({ toolId: 7, amountCents: 25, mode: "private" });
  });
  it("rejects over-cap, non-https and private endpoints", () => {
    expect(() => validateToolPaymentQuoteInput({
      registry_tool_id: 7, amount_usd: "10.01", endpoint: "https://tools.example/run",
    })).toThrow();
    expect(() => validateToolPaymentQuoteInput({
      registry_tool_id: 7, amount_usd: "1.00", endpoint: "http://tools.example/run",
    })).toThrow();
    expect(() => validateToolPaymentQuoteInput({
      registry_tool_id: 7, amount_usd: "1.00", endpoint: "https://127.0.0.1/run",
    })).toThrow();
  });
  it("rejects private mode on mainnet before registry reads", async () => {
    const auth = { accountId: "acct_x", apiKeyId: "k", walletAddress: CREATOR,
      network: "starknet-mainnet", scopes: ["topup:create"], spendingCapCredits: 0 } as AuthContext;
    await expect(createToolPaymentQuote({} as Env, auth, {
      registry_tool_id: 7, amount_usd: "1.00", endpoint: "https://tools.example/run", mode: "both",
    }, "https://ownerz.example", {
      creatorOf: async () => { throw new Error("must not read"); }, isActive: async () => true,
    })).rejects.toThrow(/public-only/);
  });
  it("mainnet public quote still requires registry creator", async () => {
    const auth = { accountId: "acct_x", apiKeyId: "k", walletAddress: OTHER,
      network: "starknet-mainnet", scopes: ["topup:create"], spendingCapCredits: 0 } as AuthContext;
    await expect(createToolPaymentQuote({} as Env, auth, {
      registry_tool_id: 7, amount_usd: "1.00", endpoint: "https://tools.example/run", mode: "public",
    }, "https://ownerz.example", {
      creatorOf: async () => CREATOR, isActive: async () => true,
    })).rejects.toThrow(/Only the registry creator/);
  });
  it("rejects a quote from a non-creator wallet", async () => {
    const auth = { accountId: "acct_x", apiKeyId: "k", walletAddress: OTHER,
      scopes: ["topup:create"], spendingCapCredits: 0 } as AuthContext;
    await expect(createToolPaymentQuote({} as Env, auth, {
      registry_tool_id: 7, amount_usd: "1.00", endpoint: "https://tools.example/run",
    }, "https://ownerz.example", {
      creatorOf: async () => CREATOR, isActive: async () => true,
    })).rejects.toThrow(/Only the registry creator/);
  });
});

describe("access token consumption", () => {
  it("consumes exactly once and rejects replay", async () => {
    const token = `ownz_tool_${"ab".repeat(32)}`;
    const row: Record<string, unknown> = {
      id: "tquote_" + "1".repeat(32), registry_address: "0x123",
      registry_tool_id: 7, creator_address: CREATOR, amount_cents: 25,
      currency: "USDC", network: "starknet-sepolia", paid_tx_hash: "0xabc",
      access_expires_at: Math.floor(Date.now() / 1000) + 600, consumed_at: null,
    };
    const env = { DB: { prepare: (sql: string) => ({
      bind: (..._params: unknown[]) => ({
        first: async () => row,
        run: async () => {
          if (row.consumed_at) return { meta: { changes: 0 } };
          row.consumed_at = Math.floor(Date.now() / 1000);
          return { meta: { changes: 1 } };
        },
      }),
    }) } } as unknown as Env;
    expect(await sha512Hex(token)).toHaveLength(128);
    const ok = await consumeToolPaymentAccess(env, { access_token: token });
    expect(ok.authorized).toBe(true);
    await expect(consumeToolPaymentAccess(env, { access_token: token }))
      .rejects.toThrow(/already consumed/);
  });
});
