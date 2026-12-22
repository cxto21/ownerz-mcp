import { describe, expect, it } from "vitest";
import {
  amountAtomicForCredits,
  amountMicroUsdcForCredits,
  canonicalFelt,
  computePrivateIntentCommitment,
  computePrivateIntentCommitmentV3,
  computeTopupIntentHash,
  formatAtomicAmount,
  getStrkRateQuote,
  normalizeTopupCurrency,
  parsePaymentReceivedEvent,
  PAYMENT_RECEIVED_SELECTOR,
  PAYMENT_TEST_FIXTURES,
  verifyPaymentReceivedReceipt,
  type StarknetTransactionReceipt,
} from "../src/payments";
import {
  completePrivacyBridgeIntent,
  createPrivacyBridgeIntent,
  getPrivacyBridgeIntent,
  planPrivacyBridge,
  recordPrivacyBridgeBurn,
} from "../src/privacy-bridge";
import type { AuthContext, Env } from "../src/types";

// Negative vectors for the payments + privacy-bridge PQC review slice:
// bounded inputs, fail-closed verification, CAS race guards, atomic caps.
// Fixtures/mocks only: no RPC, no funds, no mainnet.
const F = PAYMENT_TEST_FIXTURES;
const TX_HASH = `0x${"ab".repeat(32)}`;
const auth = { accountId: "acct_1" } as AuthContext;

describe("payments bounded inputs", () => {
  it("canonicalFelt accepts padded felts and rejects decimal/oversized/out-of-range", () => {
    expect(canonicalFelt("0x000abc")).toBe("0xabc");
    expect(canonicalFelt("0x0")).toBe("0x0");
    for (const bad of ["123", "-0x1", "0x", `0x${"f".repeat(65)}`, "0xzz", ""]) {
      expect(() => canonicalFelt(bad), bad).toThrowError();
    }
    expect(canonicalFelt(`0x8${"0".repeat(62)}`)).toBe(`0x8${"0".repeat(62)}`);
  });

  it("credit conversions reject negative, fractional, and non-finite credits", () => {
    for (const bad of [-100, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => amountMicroUsdcForCredits(bad)).toThrowError();
      expect(() => amountAtomicForCredits(bad, "USDC")).toThrowError();
    }
    expect(amountMicroUsdcForCredits(0)).toBe(0);
    expect(() => amountAtomicForCredits(0, "USDC")).toThrowError();
    expect(() => amountAtomicForCredits(100, "STRK", 0)).toThrowError(/rate unavailable/);
    expect(() => amountAtomicForCredits(100, "STRK", 0.0001)).toThrowError(/rate unavailable/);
    expect(() => amountAtomicForCredits(100, "STRK", Number.NaN)).toThrowError(/rate unavailable/);
    expect(amountAtomicForCredits(100, "STRK", 0.05)).toBe(20200000000000000000n);
  });

  it("currency and display formatting reject coercion tricks and negatives", () => {
    expect(normalizeTopupCurrency(" strk ")).toBe("STRK");
    expect(normalizeTopupCurrency(undefined)).toBe("USDC");
    for (const bad of [["USDC"], { toString: () => "USDC" }, 1, true]) {
      expect(() => normalizeTopupCurrency(bad)).toThrowError();
    }
    expect(() => formatAtomicAmount(-1n, "USDC")).toThrowError();
    expect(formatAtomicAmount(1_500_000n, "USDC")).toBe("1.5");
  });

  it("private intent secret must be a felt252", () => {
    expect(computePrivateIntentCommitment(`0x${"11".repeat(31)}`)).toMatch(/^0x[0-9a-f]{64}$/);
    expect(() => computePrivateIntentCommitment(`0x${"ff".repeat(32)}`)).toThrowError(/felt252/);
    expect(() => computePrivateIntentCommitment("0x0")).toThrowError();
  });

  it("helper v3 commitment matches the on-chain derive_commitment vector", () => {
    // Verified 2026-12-22 against mainnet helper v3 derive_commitment.
    expect(computePrivateIntentCommitmentV3(
      `0x${"11".repeat(31)}`,
      "0x05899825bd110a0a1ca7b64410b04d83209202fda54a406fbad0d9e115f1930a",
      "0x033068f6539f8e6e6b131e6b2b814e6c34a5224bc66947c47dab9dfee93b35fb",
      1_000_000n,
    )).toBe("0x02a635fcb3e32d9b9963ac072dafb38847454160e44d641dd6cc7ed4b62eea05");
    expect(() => computePrivateIntentCommitmentV3("0x0", "0x1", "0x2", 1n)).toThrowError();
  });
});

describe("intent commitment preimage hardening", () => {
  const base = {
    intentId: "pay_fixture",
    accountId: "acct_1",
    payerAddress: F.payerAddress,
    credits: 1000,
    amountMicroUsdc: 10_000_000,
    tokenAddress: F.tokenAddress,
    checkoutContractAddress: F.checkoutContractAddress,
    chainId: "SN_SEPOLIA",
    expiresAt: 2_000_000_000,
  };

  it("rejects newline injection into free-text fields", async () => {
    await expect(
      computeTopupIntentHash({ ...base, intentId: "pay_x\naccount_id=acct_2" }),
    ).rejects.toThrowError(/control characters/);
    await expect(
      computeTopupIntentHash({ ...base, accountId: "acct_1\r\ncredits=1" }),
    ).rejects.toThrowError(/control characters/);
    await expect(
      computeTopupIntentHash({ ...base, intentId: "x".repeat(129) }),
    ).rejects.toThrowError();
  });

  it("STRK intents must bind a positive u128 amount_atomic", async () => {
    await expect(
      computeTopupIntentHash({ ...base, currency: "STRK" }),
    ).rejects.toThrowError(/amount_atomic/);
    await expect(
      computeTopupIntentHash({ ...base, currency: "STRK", amountAtomic: "0" }),
    ).rejects.toThrowError(/amount_atomic/);
    const a = await computeTopupIntentHash({ ...base, currency: "STRK", amountAtomic: "123" });
    const b = await computeTopupIntentHash({ ...base, currency: "STRK", amountAtomic: "124" });
    expect(a).not.toBe(b);
  });

  it("rejects fractional or non-positive numeric fields", async () => {
    await expect(computeTopupIntentHash({ ...base, credits: 1.5 })).rejects.toThrowError();
    await expect(computeTopupIntentHash({ ...base, amountMicroUsdc: 0 })).rejects.toThrowError();
    await expect(computeTopupIntentHash({ ...base, expiresAt: -1 })).rejects.toThrowError();
  });
});

describe("receipt verification fails closed", () => {
  const expected = {
    checkoutContractAddress: F.checkoutContractAddress,
    intentHash: `0x${"12".repeat(32)}`,
    payerAddress: F.payerAddress,
    tokenAddress: F.tokenAddress,
    amountMicroUsdc: 10_000_000,
    expiresAt: 2_000_000_000,
    txHash: TX_HASH,
    nowSeconds: 1_900_000_000,
  };
  const good = (): StarknetTransactionReceipt => ({
    transaction_hash: TX_HASH,
    execution_status: "SUCCEEDED",
    finality_status: "ACCEPTED_ON_L2",
    events: [
      {
        from_address: F.checkoutContractAddress,
        keys: [PAYMENT_RECEIVED_SELECTOR, expected.intentHash, F.payerAddress],
        data: [F.tokenAddress, `0x${(10_000_000).toString(16)}`, "0x0", `0x${(2_000_000_000).toString(16)}`, "0x0"],
      },
    ],
  });

  it("a receipt without a transaction hash does not verify against a bound hash", () => {
    const receipt = good();
    delete receipt.transaction_hash;
    expect(verifyPaymentReceivedReceipt(receipt, expected)).toMatchObject({
      ok: false,
      code: "tx_hash_mismatch",
    });
    const garbage = { ...good(), transaction_hash: "not-a-hash" };
    expect(verifyPaymentReceivedReceipt(garbage, expected)).toMatchObject({
      ok: false,
      code: "tx_hash_mismatch",
    });
    expect(verifyPaymentReceivedReceipt(good(), expected).ok).toBe(true);
  });

  it("invalid stored expectations fail with a code instead of throwing", () => {
    expect(
      verifyPaymentReceivedReceipt(good(), { ...expected, amountMicroUsdc: 1.5 }),
    ).toMatchObject({ ok: false, code: "amount_mismatch" });
    expect(
      verifyPaymentReceivedReceipt(good(), { ...expected, amountMicroUsdc: -5 }),
    ).toMatchObject({ ok: false, code: "amount_mismatch" });
    expect(
      verifyPaymentReceivedReceipt(good(), { ...expected, expiresAt: Number.NaN }),
    ).toMatchObject({ ok: false, code: "expiry_mismatch" });
  });

  it("u128 limb overflow and oversized event lists are rejected", () => {
    const overflow = good();
    overflow.events![0].data![1] = `0x1${"0".repeat(32)}`; // 2^128 low limb
    expect(parsePaymentReceivedEvent(overflow.events![0])).toBeNull();
    expect(verifyPaymentReceivedReceipt(overflow, expected).ok).toBe(false);

    const many = good();
    many.events = Array.from({ length: 1025 }, () => many.events![0]);
    expect(verifyPaymentReceivedReceipt(many, expected)).toMatchObject({
      ok: false,
      code: "payment_event_not_found",
    });

    const hugeFelt = good();
    hugeFelt.events![0].data![1] = `0x${"f".repeat(5000)}`;
    expect(parsePaymentReceivedEvent(hugeFelt.events![0])).toBeNull();
  });
});

describe("STRK rate sources and cache", () => {
  it("boolean/array rate payloads never coerce into a price", async () => {
    const fetchFn = async () =>
      Response.json({
        price: true,
        data: { amount: ["0.05"], last: true },
        error: [],
        result: { STRKUSD: { c: [true] } },
        code: "0",
        starknet: { usd: true },
      });
    await expect(
      getStrkRateQuote({}, { fetchFn: fetchFn as typeof fetch, nowSeconds: 1000 }),
    ).rejects.toThrowError(/rate unavailable/);
  });

  it("a future-dated or malformed cache entry is discarded, not served fresh", async () => {
    const down = (async () => new Response("no", { status: 503 })) as typeof fetch;
    for (const entry of [
      { rateUsd: 0.05, source: "coinbase_exchange", fetchedAt: 999_999, expiresAt: 1_000_059, stale: false, bufferBps: 100 },
      { rateUsd: "0.05", source: "coinbase_exchange", fetchedAt: 1000, expiresAt: 1060, stale: false, bufferBps: 100 },
      { rateUsd: 999, source: "coinbase_exchange", fetchedAt: 1000, expiresAt: 1060, stale: false, bufferBps: 100 },
      { rateUsd: 0.05, source: "x".repeat(500), fetchedAt: 1000, expiresAt: 1060, stale: false, bufferBps: 100 },
    ]) {
      const kv = { get: async () => JSON.stringify(entry), put: async () => undefined };
      await expect(
        getStrkRateQuote({ KV: kv as never }, { fetchFn: down, nowSeconds: 1010 }),
      ).rejects.toThrowError(/rate unavailable/);
    }
  });

  it("single surviving source is still accepted and disclosed (policy unchanged)", async () => {
    const fetchFn = async (url: string) =>
      url.includes("coingecko")
        ? Response.json({ starknet: { usd: 0.04 } })
        : new Response("no", { status: 500 });
    const quote = await getStrkRateQuote({}, { fetchFn: fetchFn as typeof fetch, nowSeconds: 1000 });
    expect(quote).toMatchObject({ rateUsd: 0.04, sources: ["coingecko"], stale: false });
  });

  it("pragma feed with a future timestamp is rejected", async () => {
    const fetchFn = async (url: string) =>
      url.includes("publicnode")
        ? Response.json({
            result: [
              `0x${(4_660_000).toString(16)}`,
              "0x8",
              `0x${(1000 + 7200).toString(16)}`,
              "0x3",
              "0x0",
            ],
          })
        : new Response("no", { status: 500 });
    await expect(
      getStrkRateQuote({}, { fetchFn: fetchFn as typeof fetch, nowSeconds: 1000 }),
    ).rejects.toThrowError(/rate unavailable/);
  });
});

// --- Privacy Bridge fake D1 with explicit race hooks -----------------------

type Row = Record<string, unknown>;

function bridgeEnv(rows: Row[], hooks: {
  onInsert?: (sql: string) => { changes: number } | "throw-unique";
  onUpdate?: (sql: string, row: Row) => { changes: number } | undefined;
} = {}) {
  const seenSql: string[] = [];
  const DB = {
    prepare(sql: string) {
      seenSql.push(sql);
      return {
        bind(...args: unknown[]) {
          return {
            async first() {
              if (sql.includes("idempotency_key = ?")) {
                return rows.find((r) => r.account_id === args[0] && r.idempotency_key === args[1]) ?? null;
              }
              return rows.find((r) => r.id === args[0] && r.account_id === args[1]) ?? null;
            },
            async all() {
              return { results: rows };
            },
            async run() {
              if (sql.startsWith("INSERT")) {
                const outcome = hooks.onInsert?.(sql);
                if (outcome === "throw-unique") throw new Error("UNIQUE constraint failed");
                if (outcome && outcome.changes === 0) return { success: true, meta: { changes: 0 } };
                rows.push({
                  id: args[0], account_id: args[1], idempotency_key: args[2], direction: args[3],
                  evm_chain: args[4], amount_usd: args[5], amount_micro_usdc: args[6],
                  status: "created", burn_tx_hash: null, claim_tx_hash: null,
                  attestation_status: null, created_at: args[7], updated_at: args[8], network: args[9],
                });
                return { success: true, meta: { changes: 1 } };
              }
              const row = rows.find((r) => r.id === args[2] || r.id === args[3])!;
              const outcome = hooks.onUpdate?.(sql, row);
              if (outcome) return { success: true, meta: { changes: outcome.changes } };
              if (sql.includes("burn_tx_hash = ?")) {
                row.burn_tx_hash = args[0];
                row.status = "attestation_pending";
              } else if (sql.includes("claim_tx_hash = ?")) {
                row.claim_tx_hash = args[0];
                row.status = "completed";
              } else if (sql.includes("attestation_status = ?")) {
                row.attestation_status = args[0];
                row.status = args[1];
              }
              return { success: true, meta: { changes: 1 } };
            },
          };
        },
      };
    },
  };
  return { env: { PRIVACY_BRIDGE_ENABLED: "true", DB } as unknown as Env, seenSql };
}

const baseRow = (over: Row = {}): Row => ({
  id: "pb_test", account_id: "acct_1", idempotency_key: "k1",
  direction: "evm_to_pool", evm_chain: "base_sepolia",
  amount_usd: "5.00", amount_micro_usdc: "5000000", status: "created",
  burn_tx_hash: null, claim_tx_hash: null, attestation_status: null,
  created_at: 1000, updated_at: 1000, network: "starknet-sepolia", ...over,
});

describe("privacy bridge bounded inputs", () => {
  const enabled = { PRIVACY_BRIDGE_ENABLED: "true" } as Env;

  it("amount display is exact beyond two decimals", () => {
    const plan = planPrivacyBridge(enabled, { amount_usd: "25.505" });
    expect(plan.plan.amount_usd).toBe("25.505");
    expect(plan.plan.amount_micro_usdc).toBe("25505000");
    expect(planPrivacyBridge(enabled, { amount_usd: "25.50" }).plan.amount_usd).toBe("25.50");
    expect(planPrivacyBridge(enabled, { amount_usd: "007" }).plan.amount_usd).toBe("7.00");
    expect(() => planPrivacyBridge(enabled, { amount_usd: "9".repeat(5000) })).toThrowError();
  });

  it("idempotency keys are exact and bounded, never truncated or coerced", async () => {
    const { env } = bridgeEnv([]);
    await expect(
      createPrivacyBridgeIntent(env, auth, { amount_usd: "5", idempotency_key: "k".repeat(129) }),
    ).rejects.toThrowError(/idempotency_key/);
    await expect(
      createPrivacyBridgeIntent(env, auth, { amount_usd: "5", idempotency_key: 42 }),
    ).rejects.toThrowError(/idempotency_key/);
  });
});

describe("privacy bridge race guards", () => {
  it("per-account cap is enforced inside the INSERT", async () => {
    const { env, seenSql } = bridgeEnv([], { onInsert: () => ({ changes: 0 }) });
    await expect(
      createPrivacyBridgeIntent(env, auth, { amount_usd: "5", idempotency_key: "k1" }),
    ).rejects.toThrowError(/At most 100/);
    const insert = seenSql.find((sql) => sql.startsWith("INSERT"))!;
    expect(insert).toContain("SELECT COUNT(*)");
  });

  it("a lost idempotency race re-reads the winner instead of erroring", async () => {
    const winner = baseRow();
    const rows: Row[] = [];
    const { env } = bridgeEnv(rows, {
      onInsert: () => {
        rows.push(winner);
        return "throw-unique";
      },
    });
    const out = await createPrivacyBridgeIntent(env, auth, {
      direction: "evm_to_pool", evm_chain: "base_sepolia", amount_usd: "5", idempotency_key: "k1",
    });
    expect(out.duplicate).toBe(true);
    expect(out.intent.intent_id).toBe("pb_test");
  });

  it("burn CAS: a concurrent different burn wins and is never overwritten", async () => {
    const otherBurn = `0x${"cd".repeat(32)}`;
    const row = baseRow();
    const { env } = bridgeEnv([row], {
      onUpdate: (_sql, r) => {
        // Concurrent writer landed first.
        r.burn_tx_hash = otherBurn;
        r.status = "attestation_pending";
        return { changes: 0 };
      },
    });
    await expect(
      recordPrivacyBridgeBurn(env, auth, "pb_test", { burn_tx_hash: `0x${"ab".repeat(32)}` }),
    ).rejects.toThrowError(/never re-pay/);
    expect(row.burn_tx_hash).toBe(otherBurn);
  });

  it("re-recording the same burn in another case is an idempotent duplicate", async () => {
    const burn = `0x${"ab".repeat(32)}`;
    const row = baseRow({ burn_tx_hash: burn, status: "attestation_ready" });
    const { env } = bridgeEnv([row]);
    const out = await recordPrivacyBridgeBurn(env, auth, "pb_test", {
      burn_tx_hash: `0x${"AB".repeat(32)}`,
    });
    expect(out.duplicate).toBe(true);
    expect(out.intent.status).toBe("attestation_ready"); // never regresses
  });

  it("complete CAS: a concurrent different claim wins", async () => {
    const row = baseRow({ burn_tx_hash: `0x${"ab".repeat(32)}`, status: "attestation_ready" });
    const { env } = bridgeEnv([row], {
      onUpdate: (_sql, r) => {
        r.claim_tx_hash = `0x${"ef".repeat(32)}`;
        r.status = "completed";
        return { changes: 0 };
      },
    });
    await expect(
      completePrivacyBridgeIntent(env, auth, "pb_test", { claim_tx_hash: `0x${"99".repeat(32)}` }),
    ).rejects.toThrowError(/already completed/);
  });

  it("attestation poll cannot regress a completed intent and bounds upstream bytes", async () => {
    const burn = `0x${"ab".repeat(32)}`;
    const row = baseRow({ burn_tx_hash: burn, status: "attestation_pending" });
    const { env } = bridgeEnv([row], {
      onUpdate: (_sql, r) => {
        r.status = "completed";
        r.claim_tx_hash = `0x${"ef".repeat(32)}`;
        return { changes: 0 };
      },
    });
    let sawSignal = false;
    const out = await getPrivacyBridgeIntent(env, auth, "pb_test", {
      fetchFn: (async (_url: string, init?: RequestInit) => {
        sawSignal = init?.signal instanceof AbortSignal;
        return Response.json({
          messages: [{ status: "complete", message: "0x1234", attestation: "0xabcd" }],
        });
      }) as typeof fetch,
    });
    expect(sawSignal).toBe(true);
    expect(out.intent.status).toBe("completed");

    const row2 = baseRow({ burn_tx_hash: burn, status: "attestation_pending" });
    const second = bridgeEnv([row2]);
    const polled = await getPrivacyBridgeIntent(second.env, auth, "pb_test", {
      fetchFn: (async () =>
        Response.json({
          messages: [{
            status: "complete; DROP TABLE",
            message: `0x${"ab".repeat(9000)}`,
            attestation: "not-hex",
          }],
        })) as typeof fetch,
    });
    expect(polled.attestation).toEqual({ status: "pending", message: null, attestation: null });
    expect(polled.intent.status).toBe("attestation_pending");
  });
});
