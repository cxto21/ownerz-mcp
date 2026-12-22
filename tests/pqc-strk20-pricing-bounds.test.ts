import { describe, expect, it } from "vitest";
import {
  atomicAmountToFelt,
  createMockStrk20Wallet,
  createStrk20SepoliaClient,
  creditReferenceFor,
  decidePrivateTopupCredit,
  expirePrivateTopups,
  fixtureCheckoutObservation,
  fixturePrivateTopupIntent,
  normalizeStrk20Address,
  normalizeStrk20Hash,
  normalizeStrk20TransactionHash,
  resolveStrk20SepoliaConfig,
  STRK20_FIELD_PRIME,
  STRK20_SEPOLIA_CHAIN_ID_FELT,
  STRK20_TEST_FIXTURES,
  Strk20Error,
  transitionPrivateTopup,
  validateAtomicAmount,
} from "../src/strk20";
import {
  creditsToUsd,
  formatUsd,
  MAX_PRICED_CREDITS,
  medianStrkRateUsd,
  TOPUP_PACKS,
  validateStrkRateUsd,
} from "../src/pricing";

const F = STRK20_TEST_FIXTURES;
const enabledConfig = {
  enabled: true,
  chainId: "SN_SEPOLIA",
  tokenAddress: F.tokenAddress,
  checkoutContractAddress: F.checkoutContractAddress,
};
const primeHex = `0x${STRK20_FIELD_PRIME.toString(16).padStart(64, "0")}`;
const primeMinusOneHex = `0x${(STRK20_FIELD_PRIME - 1n)
  .toString(16)
  .padStart(64, "0")}`;

describe("STRK20 felt bounds (negative vectors)", () => {
  it("accepts prime-1 and rejects the prime and above for addresses", () => {
    expect(normalizeStrk20Address(primeMinusOneHex, "a")).toBe(primeMinusOneHex);
    for (const bad of [
      primeHex,
      `0x${"ff".repeat(32)}`,
      `0x${"11".repeat(32)}`, // old fixture shape: above the prime
      "0x0",
      "0x",
      "1234",
      `0x${"1".repeat(65)}`,
      `0x${"g".repeat(64)}`,
      ` ${"0x1".padEnd(200, "0")} `,
      123 as never,
      null as never,
      undefined as never,
    ]) {
      expect(() => normalizeStrk20Address(bad as string, "a")).toThrow(Strk20Error);
    }
  });

  it("canonicalizes short/mixed-case addresses to padded lowercase", () => {
    expect(normalizeStrk20Address("0xABC", "a")).toBe(
      `0x${"0".repeat(61)}abc`,
    );
    expect(normalizeStrk20Address(F.tokenAddress.toUpperCase().replace("0X", "0x"), "a")).toBe(
      F.tokenAddress,
    );
  });

  it("requires canonical padded 32-byte offchain hashes; tx hashes are felts", () => {
    expect(normalizeStrk20Hash(F.txHash, "h")).toBe(F.txHash);
    // Order commitments / note references are offchain digests, not felts:
    // a full-entropy 32-byte value above the prime is valid there.
    expect(normalizeStrk20Hash(`0x${"ab".repeat(32)}`, "h")).toBe(
      `0x${"ab".repeat(32)}`,
    );
    for (const bad of [
      "0x1234", // not padded canonical form
      `0x${"0".repeat(64)}`,
      `0x${"1".repeat(63)}`,
      `0x${"1".repeat(65)}`,
      `0x${"z".repeat(64)}`,
    ]) {
      expect(() => normalizeStrk20Hash(bad, "h")).toThrow(/32-byte/);
    }
    // Transaction hashes are felt252: prime bound applies.
    expect(normalizeStrk20TransactionHash(primeMinusOneHex, "tx")).toBe(
      primeMinusOneHex,
    );
    for (const bad of [primeHex, `0x${"ab".repeat(32)}`]) {
      expect(() => normalizeStrk20TransactionHash(bad, "tx")).toThrow(
        /field prime/,
      );
    }
  });

  it("keeps uint256 amount validation but refuses felt encoding at/above prime", () => {
    expect(validateAtomicAmount((STRK20_FIELD_PRIME).toString())).toBe(
      STRK20_FIELD_PRIME.toString(),
    );
    expect(atomicAmountToFelt((STRK20_FIELD_PRIME - 1n).toString())).toBe(
      `0x${(STRK20_FIELD_PRIME - 1n).toString(16)}`,
    );
    expect(() => atomicAmountToFelt(STRK20_FIELD_PRIME.toString())).toThrow(
      /field prime/,
    );
    expect(() => atomicAmountToFelt("9".repeat(500))).toThrow(Strk20Error);
  });

  it("fixtures are valid felt252 values", () => {
    for (const value of [
      F.tokenAddress,
      F.checkoutContractAddress,
      F.userAddress,
    ]) {
      expect(normalizeStrk20Address(value, "fixture")).toBe(value);
    }
    for (const value of [F.txHash, F.noteReferenceHash, F.orderCommitment]) {
      expect(normalizeStrk20Hash(value, "fixture")).toBe(value);
    }
  });
});

describe("STRK20 chain-id enforcement (Sepolia fail-closed)", () => {
  it("accepts name, reported felt, and padded felt; rejects mainnet forms", () => {
    const paddedFelt = `0x${STRK20_SEPOLIA_CHAIN_ID_FELT.slice(2).padStart(64, "0")}`;
    for (const chainId of ["SN_SEPOLIA", STRK20_SEPOLIA_CHAIN_ID_FELT, paddedFelt]) {
      expect(
        resolveStrk20SepoliaConfig({ ...enabledConfig, chainId }).ready,
      ).toBe(true);
    }
    for (const chainId of [
      "SN_MAIN",
      "0x534e5f4d41494e", // SN_MAIN felt
      "",
      "sepolia",
      "SN_SEPOLIA ",
      " SN_SEPOLIA x",
      "x".repeat(500),
      123 as never,
      {} as never,
      null as never,
    ]) {
      const config = resolveStrk20SepoliaConfig({
        ...enabledConfig,
        chainId: chainId as string,
      });
      // "SN_SEPOLIA " trims to Sepolia; every other form must block.
      if (chainId === "SN_SEPOLIA ") {
        expect(config.ready).toBe(true);
      } else {
        expect(config.ready).toBe(false);
        expect(config.blockers).toContain(
          "chain_must_be_sn_sepolia_mainnet_not_allowed",
        );
      }
    }
  });

  it("blocks token == checkout contract and survives malformed config input", () => {
    const same = resolveStrk20SepoliaConfig({
      ...enabledConfig,
      checkoutContractAddress: F.tokenAddress,
    });
    expect(same.ready).toBe(false);
    expect(same.blockers).toContain("token_and_checkout_contract_must_differ");
    expect(resolveStrk20SepoliaConfig(null as never).ready).toBe(false);
  });
});

describe("STRK20 bounded wallet responses and inputs", () => {
  it("validates balance responses: exact token once, canonical balance", async () => {
    const ok = createStrk20SepoliaClient({
      config: enabledConfig,
      wallet: createMockStrk20Wallet({
        balances: [{ token: "0x101", balance: "0x0" }],
      }),
    });
    // Unpadded token for a different address is unrequested, not coerced.
    await expect(ok.balances()).rejects.toMatchObject({
      code: "wallet_balance_invalid",
    });

    const good = createStrk20SepoliaClient({
      config: enabledConfig,
      wallet: createMockStrk20Wallet({
        balances: [{ token: F.tokenAddress, balance: "12345" }],
      }),
    });
    await expect(good.balances()).resolves.toEqual([
      { token: F.tokenAddress, balance: "12345" },
    ]);

    for (const balances of [
      [],
      [
        { token: F.tokenAddress, balance: "1" },
        { token: F.tokenAddress, balance: "2" },
      ],
      [{ token: F.tokenAddress, balance: "-1" }],
      [{ token: F.tokenAddress, balance: "1.5" }],
      [{ token: F.tokenAddress, balance: "9".repeat(200) }],
      [{ token: F.tokenAddress, balance: (1n << 256n).toString() }],
      [{ token: F.userAddress, balance: "1" }],
      Array.from({ length: 17 }, () => ({
        token: F.tokenAddress,
        balance: "1",
      })),
      "nope" as never,
      [null] as never,
    ]) {
      const client = createStrk20SepoliaClient({
        config: enabledConfig,
        wallet: createMockStrk20Wallet({ balances: balances as never }),
      });
      await expect(client.balances()).rejects.toThrow(Strk20Error);
    }
  });

  it("bounds validUntil before touching the wallet", async () => {
    const wallet = createMockStrk20Wallet();
    const client = createStrk20SepoliaClient({ config: enabledConfig, wallet });
    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 9e15]) {
      await expect(client.balances(bad)).rejects.toMatchObject({
        code: "invalid_time",
      });
    }
    expect(wallet.balanceCalls).toEqual([]);
    await expect(client.balances(F.nowSeconds + 60)).resolves.toHaveLength(1);
  });

  it("rejects a wallet transaction hash at/above the prime", async () => {
    const client = createStrk20SepoliaClient({
      config: enabledConfig,
      wallet: createMockStrk20Wallet({ transactionHash: primeHex }),
    });
    await expect(client.register()).rejects.toMatchObject({
      code: "invalid_hash",
    });
  });

  it("canonicalizes private top-up intent addresses before comparing", async () => {
    const wallet = createMockStrk20Wallet();
    const client = createStrk20SepoliaClient({ config: enabledConfig, wallet });
    const intent = fixturePrivateTopupIntent();
    const unpadded = {
      ...intent,
      tokenAddress: `0x${BigInt(F.tokenAddress).toString(16)}`,
      checkoutContractAddress: `0x${BigInt(F.checkoutContractAddress).toString(16)}`,
    };
    await expect(client.privateTopup(unpadded)).resolves.toMatchObject({
      network: "SN_SEPOLIA",
    });
    await expect(
      client.privateTopup({ ...intent, amountAtomic: "not-a-number" }),
    ).rejects.toMatchObject({ code: "invalid_amount" });
  });

  it("bounds intent ids, timestamps, history, and transition patches", () => {
    expect(() =>
      fixturePrivateTopupIntent({ id: "x".repeat(129) }),
    ).toThrow(Strk20Error);
    expect(() => fixturePrivateTopupIntent({ id: "a:b" })).toThrow(/must not contain/);
    expect(() =>
      fixturePrivateTopupIntent({ idempotencyKey: "k".repeat(257) }),
    ).toThrow(Strk20Error);
    expect(() =>
      fixturePrivateTopupIntent({ nowSeconds: 9e15 }),
    ).toThrow(/nowSeconds/);
    expect(() =>
      fixturePrivateTopupIntent({ checkoutContractAddress: F.tokenAddress }),
    ).toThrow(/must differ/);

    const intent = fixturePrivateTopupIntent();
    for (const at of [Number.NaN, -1, 1.5, 9e15]) {
      expect(() =>
        transitionPrivateTopup(intent, "awaiting_wallet", { at }),
      ).toThrow(Strk20Error);
    }
    expect(() =>
      transitionPrivateTopup(intent, "manual_review", {
        at: F.nowSeconds,
        reason: "r".repeat(257),
      }),
    ).toThrow(Strk20Error);
    const exhausted = {
      ...intent,
      history: Array.from({ length: 128 }, () => ({
        from: "created" as const,
        to: "awaiting_wallet" as const,
        at: F.nowSeconds,
      })),
    };
    expect(() =>
      transitionPrivateTopup(exhausted, "awaiting_wallet", {
        at: F.nowSeconds,
      }),
    ).toThrow(/history/);
    expect(() => creditReferenceFor("a:b", F.noteReferenceHash)).toThrow(
      Strk20Error,
    );
  });

  it("bounds reconciliation collections and observation fields", () => {
    const intent = fixturePrivateTopupIntent();
    expect(() =>
      decidePrivateTopupCredit({
        intents: Array.from({ length: 5001 }, () => intent),
        observation: fixtureCheckoutObservation(),
      }),
    ).toThrow(/at most 5000/);
    expect(() =>
      decidePrivateTopupCredit({
        intents: [intent],
        observation: fixtureCheckoutObservation(),
        ledger: {
          creditedNoteReferenceHashes: Array.from(
            { length: 10001 },
            () => F.noteReferenceHash,
          ),
        },
      }),
    ).toThrow(/at most 10000/);
    for (const detectedAt of [Number.NaN, -1, 1.5, 9e15]) {
      expect(() =>
        decidePrivateTopupCredit({
          intents: [intent],
          observation: fixtureCheckoutObservation({ detectedAt }),
        }),
      ).toThrow(/detectedAt/);
    }
    expect(() =>
      decidePrivateTopupCredit({
        intents: [intent],
        observation: fixtureCheckoutObservation({ txHash: primeHex }),
      }),
    ).toThrow(/txHash/);
    expect(() => expirePrivateTopups([intent], Number.NaN)).toThrow(
      Strk20Error,
    );
    expect(() =>
      expirePrivateTopups(
        Array.from({ length: 5001 }, () => intent),
        F.nowSeconds,
      ),
    ).toThrow(/at most 5000/);
  });
});

describe("pricing bounds and STRK rate median guards", () => {
  it("converts known credits and keeps packs consistent (KAT)", () => {
    expect(creditsToUsd(0)).toBe(0);
    expect(creditsToUsd(100)).toBe(1);
    expect(formatUsd(125)).toBe("~$1.25");
    for (const pack of TOPUP_PACKS) {
      expect(pack.credits).toBe(pack.usdc * 100);
      expect(creditsToUsd(pack.credits)).toBe(pack.usdReference);
    }
  });

  it("fails closed on non-finite, negative, or oversized credits", () => {
    for (const bad of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -1,
      MAX_PRICED_CREDITS + 1,
      "100" as never,
      null as never,
    ]) {
      expect(() => creditsToUsd(bad as number)).toThrow(RangeError);
      expect(() => formatUsd(bad as number)).toThrow(RangeError);
    }
  });

  it("validates rate samples without Number() coercion smuggling", () => {
    expect(validateStrkRateUsd(0.05)).toBe(0.05);
    expect(validateStrkRateUsd("0.0466")).toBe(0.0466);
    expect(validateStrkRateUsd(0.001)).toBe(0.001);
    expect(validateStrkRateUsd(10)).toBe(10);
    for (const bad of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      0,
      -0.05,
      0.0009,
      10.01,
      true,
      ["0.05"],
      { rate: 0.05 },
      null,
      undefined,
      "",
      "  ",
      "1e-2",
      "-0.05",
      "0x1",
      "0.05 ".padEnd(100, "0"),
      "NaN",
      "Infinity",
    ]) {
      expect(() => validateStrkRateUsd(bad)).toThrow(RangeError);
    }
  });

  it("computes medians, flags single-source, and fails closed on bad input", () => {
    expect(medianStrkRateUsd([0.05])).toEqual({
      rateUsd: 0.05,
      sourceCount: 1,
      singleSource: true,
    });
    expect(medianStrkRateUsd([0.06, 0.04, 0.05])).toEqual({
      rateUsd: 0.05,
      sourceCount: 3,
      singleSource: false,
    });
    expect(medianStrkRateUsd(["0.04", 0.06]).rateUsd).toBeCloseTo(0.05);
    for (const bad of [
      [],
      [Number.NaN],
      [0.05, Number.POSITIVE_INFINITY],
      [0.05, "bogus"],
      Array.from({ length: 33 }, () => 0.05),
      "0.05" as never,
      null as never,
    ]) {
      expect(() => medianStrkRateUsd(bad as never)).toThrow(RangeError);
    }
  });

  it("enforces an explicit minSources only when the caller sets it", () => {
    // Default preserves current policy (one surviving source prices, flagged).
    expect(medianStrkRateUsd([0.05]).singleSource).toBe(true);
    expect(() => medianStrkRateUsd([0.05], { minSources: 2 })).toThrow(
      /at least 2/,
    );
    expect(medianStrkRateUsd([0.05, 0.051], { minSources: 2 }).sourceCount).toBe(2);
    for (const minSources of [0, -1, 1.5, Number.NaN, 33]) {
      expect(() => medianStrkRateUsd([0.05], { minSources })).toThrow(
        RangeError,
      );
    }
  });
});
