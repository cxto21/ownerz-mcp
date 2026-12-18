import { describe, expect, it } from "vitest";
import { findTool } from "../src/catalog";
import {
  assertNfcJson,
  buildErc8257Manifest,
  buildX402Challenge,
  canonicalizeJson,
  createStrk20TopupIntent,
  keccak256Hex,
  reconcileStrk20Note,
  transitionStrk20Topup,
  verifyX402Payload,
  WALLET_UX_REQUIREMENTS,
} from "../src/distribution";

const creator = "0xabcdef0123456789abcdef0123456789abcdef01";
const payTo = "0x1111111111111111111111111111111111111111";

describe("canonical manifest hashing", () => {
  it("canonicalizes object order, NFC strings, and negative zero", () => {
    expect(canonicalizeJson({ b: -0, a: "Cafe\u0301" })).toBe('{"a":"Café","b":0}');
    expect(() => assertNfcJson({ value: "Cafe\u0301" })).toThrow(/NFC/);
  });

  it("uses Ethereum Keccak-256 vectors", () => {
    expect(keccak256Hex("")).toBe(
      "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470",
    );
    expect(keccak256Hex("abc")).toBe(
      "0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45",
    );
  });
});

describe("ERC-8257 manifest builder", () => {
  it("keeps incomplete registration explicitly gated without a fake creator", () => {
    const build = buildErc8257Manifest(findTool("redact_pii")!, {
      origin: "https://ownerz.example.com",
    });
    expect(build.registrationReady).toBe(false);
    expect(build.manifest.creatorAddress).toBeUndefined();
    expect(build.blockers).toContain("creator_address_pending_ethan_approval");
    expect(build.blockers).toContain("pricing_model_decision_pending");
    expect(build.metadataUri).toBe(
      "https://ownerz.example.com/.well-known/ai-tool/redact-pii.json",
    );
    expect(build.manifestHash).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it("builds a registration-ready x402 manifest only after every gate is supplied", () => {
    const build = buildErc8257Manifest(findTool("redact_pii")!, {
      origin: "https://ownerz.example.com",
      creatorAddress: creator,
      imagesApproved: true,
      termsUrl: "https://ownerz.example.com/terms",
      supportUrl: "https://ownerz.example.com/support",
      accessDecision: "open",
      pricingMode: "x402_fixed",
      x402: {
        network: "base-sepolia",
        amountAtomic: "10000",
        payTo,
      },
    });
    expect(build.registrationReady).toBe(true);
    expect(build.blockers).toEqual([]);
    expect(build.manifest.creatorAddress).toBe(creator);
    expect(build.manifest.pricing).toEqual([
      {
        amount: "10000",
        asset: "eip155:84532/erc20:0x036cbd53842c5426634e7929541ec2318f3dcf7e",
        recipient: `eip155:84532:${payTo}`,
        protocol: "x402",
      },
    ]);
    expect(build.canonicalJson).toContain('"creatorAddress":"0xabcdef');
  });

  it("does not call prepaid credits registration-ready without registry verification", () => {
    const build = buildErc8257Manifest(findTool("summarize")!, {
      origin: "https://ownerz.example.com",
      creatorAddress: creator,
      imagesApproved: true,
      termsUrl: "https://ownerz.example.com/terms",
      supportUrl: "https://ownerz.example.com/support",
      accessDecision: "open",
      pricingMode: "prepaid_credits",
    });
    expect(build.registrationReady).toBe(false);
    expect(build.blockers).toEqual(["prepaid_credit_pricing_not_verified_with_registry"]);
    expect(build.manifest.pricing).toBeUndefined();
  });
});

describe("x402 adapter", () => {
  it("is disabled by default and mainnet is separately gated", () => {
    expect(() =>
      buildX402Challenge({
        enabled: false,
        network: "base-sepolia",
        amountAtomic: "10000",
        payTo,
        resourceUrl: "https://ownerz.example.com/api/tools/redact_pii",
        description: "Redact personal data",
      }),
    ).toThrow(/not enabled/);
    expect(() =>
      buildX402Challenge({
        enabled: true,
        network: "base",
        amountAtomic: "10000",
        payTo,
        resourceUrl: "https://ownerz.example.com/api/tools/redact_pii",
        description: "Redact personal data",
      }),
    ).toThrow(/explicit approval/);
  });

  it("builds a Base Sepolia v2 challenge and structurally verifies a payload without settlement", async () => {
    const challenge = buildX402Challenge({
      enabled: true,
      network: "base-sepolia",
      amountAtomic: "10000",
      payTo,
      resourceUrl: "https://ownerz.example.com/api/tools/redact_pii",
      description: "Redact personal data",
    });
    expect(challenge.accepts[0]).toMatchObject({
      scheme: "exact",
      network: "eip155:84532",
      amount: "10000",
      extra: { name: "USDC", version: "2" },
    });

    const result = await verifyX402Payload(
      challenge,
      {
        x402Version: 2,
        accepted: challenge.accepts[0],
        payload: {
          signature: `0x${"11".repeat(65)}`,
          authorization: {
            from: creator,
            to: payTo,
            value: "10000",
            validAfter: "900",
            validBefore: "1200",
            nonce: `0x${"22".repeat(32)}`,
          },
        },
      },
      { nowSeconds: 1000 },
    );
    expect(result.status).toBe("structurally_valid_not_settled");
    expect(result.settlement).toBe("not_attempted");
    expect(result.replayKey).toMatch(/^0x[0-9a-f]{64}$/);
  });
});

describe("STRK20 top-up model", () => {
  const baseIntent = (id: string, commitmentByte: string) =>
    createStrk20TopupIntent({
      id,
      accountId: "acct_test",
      credits: 1000,
      amountMicroUsdc: "10000001",
      tokenAddress: "0x512",
      checkoutContractAddress: "0xabc",
      orderCommitment: `0x${commitmentByte.repeat(32)}`,
      nowSeconds: 1000,
    });

  it("enforces state transitions", () => {
    const intent = baseIntent("pay_1", "aa");
    expect(transitionStrk20Topup(intent, "submitted").status).toBe("submitted");
    expect(() => transitionStrk20Topup(intent, "credited")).toThrow(/cannot move/);
  });

  it("matches by order commitment and returns an exactly-once credit reference", () => {
    const first = baseIntent("pay_1", "aa");
    const second = baseIntent("pay_2", "bb");
    const result = reconcileStrk20Note([first, second], {
      tokenAddress: "0x512",
      checkoutContractAddress: "0xabc",
      amountMicroUsdc: "10000001",
      orderCommitment: `0x${"bb".repeat(32)}`,
      detectedAt: 1100,
      noteReferenceHash: `0x${"cc".repeat(32)}`,
    });
    expect(result.outcome).toBe("matched");
    expect(result.intent?.id).toBe("pay_2");
    expect(result.creditReference).toContain("strk20:pay_2:");
  });

  it("sends amount-only ambiguity to manual review instead of guessing", () => {
    const result = reconcileStrk20Note(
      [baseIntent("pay_1", "aa"), baseIntent("pay_2", "bb")],
      {
        tokenAddress: "0x512",
        checkoutContractAddress: "0xabc",
        amountMicroUsdc: "10000001",
        detectedAt: 1100,
        noteReferenceHash: `0x${"cc".repeat(32)}`,
      },
    );
    expect(result.outcome).toBe("ambiguous");
    expect(result.candidateIntentIds).toEqual(["pay_1", "pay_2"]);
    expect(result.creditReference).toBeUndefined();
  });
});

describe("wallet UX checklist", () => {
  it("covers choice, network, recovery, payment status, and privacy", () => {
    expect(WALLET_UX_REQUIREMENTS.map((item) => item.id)).toEqual(
      expect.arrayContaining([
        "wallet-choice",
        "network-guard",
        "challenge-recovery",
        "payment-status",
        "disconnect-privacy",
      ]),
    );
  });
});
