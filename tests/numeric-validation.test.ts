import { describe, expect, it } from "vitest";
import { webCatalog } from "../src/app-catalog";
import { appPage } from "../src/app-page";
import { topupQuote } from "../src/core";
import { quoteHostedMemory } from "../src/hosted-memory";
import { paidFileUnlockCredits, quotePaidFileUnlock } from "../src/paid-file-unlock";
import { createPaymentLink, parseDecimalToAtomic, parseUsdAmountToCents } from "../src/payment-links";
import { channelCredits, channelFileCredits, createPrivateChannel } from "../src/private-channels";
import { createSoulboundBadge } from "../src/soulbound";
import { validateToolInput } from "../src/tokenomics";
import { zorPack } from "../src/zor-sessions";
import type { AuthContext, Env } from "../src/types";
import { readFileSync } from "node:fs";
// App/channel clients ship as KV assets (/assets/app.js, /assets/channel.js);
// surface assertions cover page HTML plus the client that runs on it.
const APP_CLIENT_JS = readFileSync(new URL("../src/app-client.js", import.meta.url), "utf8");
const CHANNEL_CLIENT_JS = readFileSync(new URL("../src/channel-client.js", import.meta.url), "utf8");

// Negative numbers are rejected everywhere: every numeric input is
// bounded client-side (min/max/step on the field, validated before
// submit) and server-side (the server never trusts the client).
const WALLET = `0x${"ab".repeat(32)}`;
const auth: AuthContext = {
  accountId: "acct_1", apiKeyId: "key_1", walletAddress: WALLET,
  scopes: ["tools:run", "topup:create"], spendingCapCredits: 10_000,
};
const env = {
  DB: { prepare: () => { throw new Error("DB must not be reached for invalid numbers"); } },
  SOULBOUND_BADGE_CONTRACT_ADDRESS: `0x${"cd".repeat(32)}`,
} as unknown as Env;
const ORIGIN = "https://ownerz.example";

describe("negative numeric inputs are rejected server-side", () => {
  it("paid file unlock size and ttl", async () => {
    expect(() => paidFileUnlockCredits(-1, 604_800)).toThrow(/File size must be 1-/);
    expect(() => paidFileUnlockCredits(1024, -604_800)).toThrow(/expires_in_seconds must be/);
    await expect(quotePaidFileUnlock({ plaintext_size: -5 })).rejects.toThrow(/File size/);
    await expect(quotePaidFileUnlock({ plaintext_size: 1024, expires_in_seconds: -1 }))
      .rejects.toThrow(/expires_in_seconds/);
  });

  it("payment link amount, token amount, and ttl", async () => {
    await expect(createPaymentLink(env, auth, { amount_usd: -5 }, ORIGIN)).rejects.toThrow(/positive decimal/);
    await expect(createPaymentLink(env, auth, { amount_usd: 0 }, ORIGIN)).rejects.toThrow(/positive decimal/);
    await expect(createPaymentLink(env, auth, { amount_token: -1, currency: "USDC" }, ORIGIN)).rejects.toThrow(/positive/);
    await expect(createPaymentLink(env, auth, { amount_usd: 5, expires_in_seconds: -3600 }, ORIGIN)).rejects.toThrow(/expires_in_seconds/);
    await expect(createPaymentLink(env, auth, { amount_usd: 10_000 }, ORIGIN)).rejects.toThrow(/between USD 0.01 and USD 100/);
  });

  it("decimal prices from USD 0.01 convert exactly, no float errors", async () => {
    expect(parseUsdAmountToCents("0.01")).toBe(1);
    expect(parseUsdAmountToCents(0.29)).toBe(29);
    expect(parseUsdAmountToCents("19.99")).toBe(1999);
    expect(parseUsdAmountToCents("100")).toBe(10_000);
    expect(() => parseUsdAmountToCents("0.001")).toThrow(/at most 2 decimal places/);
    expect(() => parseUsdAmountToCents("-0.01")).toThrow(/positive decimal/);
    expect(() => parseUsdAmountToCents("100.01")).toThrow(/between USD 0.01 and USD 100/);
    expect(parseDecimalToAtomic("0.29", 6, "amount_token")).toBe(290_000n);
    expect(parseDecimalToAtomic(0.1, 18, "amount_token")).toBe(100_000_000_000_000_000n);
    expect(parseDecimalToAtomic("6", 18, "amount_token")).toBe(6_000_000_000_000_000_000n);
    expect(() => parseDecimalToAtomic("0.0000001", 6, "amount_token")).toThrow(/at most 6 decimal places/);
    // A 1-cent link passes amount validation (fails later only on DB).
    await expect(createPaymentLink(env, auth, { amount_usd: "0.01", expires_in_seconds: -1 }, ORIGIN))
      .rejects.toThrow(/expires_in_seconds/);
  });

  it("channels, badges, zor, memory, topup", async () => {
    expect(() => channelCredits(-3600)).toThrow(/expires_in_seconds must be one of/);
    expect(() => channelFileCredits(-1, 3600)).toThrow(/File size must be 1-/);
    await expect(createPrivateChannel(env, auth, { expires_in_seconds: 3600, max_members: -5 }, ORIGIN))
      .rejects.toThrow(/max_members must be 2-50/);
    await expect(createSoulboundBadge(env, auth, { name: "x", max_claims: -1 }, ORIGIN))
      .rejects.toThrow(/max_claims must be between 1 and/);
    await expect(createSoulboundBadge(env, auth, { name: "x", expires_in_seconds: -1 }, ORIGIN))
      .rejects.toThrow(/expires_in_seconds must be between/);
    expect(() => zorPack(-10)).toThrow(/minutes must be 10, 30, or 60/);
    expect(() => quoteHostedMemory({ text: "hi", retention_days: -30 })).toThrow(/retention_days must be one of/);
    await expect(topupQuote(env, -100, "USDC")).rejects.toThrow(/credits must be an integer between 100/);
  });

  it("hosted tool numeric params", () => {
    const manifest = (id: string) => ({ id }) as never;
    expect(() => validateToolInput(manifest("image_resize"), { image_base64: "x", width: -5 })).toThrow();
    expect(() => validateToolInput(manifest("cert_search"), { domain: "example.com", limit: -1 })).toThrow(/limit must be 1-200/);
    expect(() => validateToolInput(manifest("zor_proxy"), { url: "https://example.com", max_chars: -1 })).toThrow(/max_chars must be 1000-20000/);
    expect(() => validateToolInput(manifest("qr_generate"), { text: "hi", size: -512 })).toThrow(/size must be 128-/);
  });
});

describe("negative numeric inputs are bounded client-side", () => {
  it("every catalog number param declares min/max/step with min > 0", () => {
    const numberParams = webCatalog().flatMap((tool) =>
      (tool.params ?? []).filter((param) => param.type === "number")
        .map((param) => ({ tool: tool.id, ...param })));
    expect(numberParams.length).toBeGreaterThanOrEqual(10);
    for (const param of numberParams) {
      expect(param.min, `${param.tool}.${param.name} min`).toBeGreaterThan(0);
      expect(param.max, `${param.tool}.${param.name} max`).toBeGreaterThan(param.min!);
      expect(param.step, `${param.tool}.${param.name} step`).toBeGreaterThan(0);
    }
    const unlockPrice = numberParams.find((p) => p.tool === "paid_file_unlock" && p.name === "amount_usd");
    expect(unlockPrice).toMatchObject({ min: 0.01, max: 100, step: 0.01 });
  });

  it("app page renders bounds and validates before run and quote", () => {
    const html = appPage(ORIGIN) + APP_CLIENT_JS;
    expect(html).toContain("validateNumberParams");
    expect(html).toContain("Negative amounts are not accepted");
    expect(html).toContain('inputmode="decimal"');
  });
});
