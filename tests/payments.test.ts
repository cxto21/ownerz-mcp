import { describe, expect, it } from "vitest";
import { createPrivateTopup, createTopup, creditTopup } from "../src/core";
import { verifyTopup } from "../src/wallet";
import {
  amountAtomicForCredits,
  amountMicroUsdcForCredits,
  getStrkRateQuote,
  computeTopupIntentHash,
  PAYMENT_RECEIVED_SELECTOR,
  PAYMENT_TEST_FIXTURES,
  parsePaymentReceivedEvent,
  parsePrivatePaymentReceivedEvent,
  PRIVATE_PAYMENT_RECEIVED_SELECTOR,
  verifyPrivatePaymentReceipt,
  resolvePaymentConfig,
  verifyPaymentReceivedReceipt,
  type StarknetTransactionReceipt,
} from "../src/payments";
import type { AuthContext, Env } from "../src/types";

// Fixtures/mocks only: fake addresses, in-memory SQLite as a D1 double, and
// injected receipt fetchers. No RPC, no funds, no mainnet.
const F = PAYMENT_TEST_FIXTURES;
const TX_HASH = `0x${"ab".repeat(32)}`;

interface DatabaseSyncInstance {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...params: unknown[]): { changes: number | bigint };
    get(...params: unknown[]): Record<string, unknown> | undefined;
    all(...params: unknown[]): Record<string, unknown>[];
  };
}
type DatabaseSyncConstructor = new (path: string) => DatabaseSyncInstance;
declare const process: { cwd(): string };
const sqliteSpecifier = "node:sqlite";
const fsSpecifier = "node:fs";
const pathSpecifier = "node:path";
const { DatabaseSync } = (await import(sqliteSpecifier)) as {
  DatabaseSync: DatabaseSyncConstructor;
};
const { readFileSync } = (await import(fsSpecifier)) as {
  readFileSync(path: string, encoding: string): string;
};
const { join } = (await import(pathSpecifier)) as {
  join(...parts: string[]): string;
};

class FakeStatement {
  private params: unknown[] = [];
  constructor(
    private db: DatabaseSyncInstance,
    private sql: string,
  ) {}
  bind(...params: unknown[]) {
    this.params = params;
    return this;
  }
  async first<T>() {
    return (this.db.prepare(this.sql).get(...this.params) ?? null) as T | null;
  }
  async all<T>() {
    return { results: this.db.prepare(this.sql).all(...this.params) as T[] };
  }
  async run() {
    const result = this.db.prepare(this.sql).run(...this.params);
    return { meta: { changes: Number(result.changes) } };
  }
}

class FakeD1 {
  constructor(private db: DatabaseSyncInstance) {}
  prepare(sql: string) {
    return new FakeStatement(this.db, sql);
  }
  async batch(statements: FakeStatement[]) {
    this.db.exec("BEGIN");
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      this.db.exec("COMMIT");
      return results;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}

function makeEnv(overrides: Partial<Env> = {}) {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const migration of [
    "0001_init.sql", "0032_account_balances_by_network.sql", "0033_ledger_jobs_receipts_by_network.sql",
    "0002_proton.sql",
    "0003_trial_keys.sql",
    "0005_security_ops.sql",
    "0006_checkout_payments.sql",
    "0007_private_strk20_topups.sql",
    "0008_topup_currencies.sql",
    "0010_escrow_releases.sql",
    "0011_payment_links.sql", "0052_marketplace_accepted_assets.sql", "0035_payment_intents_by_network.sql",
  ]) {
    db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  }
  const timestamp = Math.floor(Date.now() / 1000);
  db.prepare(
    "INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run("acct_1", F.payerAddress, 100, 0, 0, timestamp);
  const env = {
    DB: new FakeD1(db),
    KV: { get: async () => null, put: async () => undefined },
    STARKNET_RPC_URL: "https://example.invalid/rpc",
    STARKNET_CHAIN_ID: "SN_SEPOLIA",
    USDC_ADDRESS: F.tokenAddress,
    CHECKOUT_CONTRACT_ADDRESS: F.checkoutContractAddress,
    BENEFICIARY_ADDRESS: F.beneficiaryAddress,
    STRK20_HELPER_ADDRESS: F.helperAddress,
    STRK20_POOL_ADDRESS: `0x${"55".repeat(32)}`,
    RESULT_ENCRYPTION_KEY: Buffer.from(new Uint8Array(32).fill(7)).toString("base64"),
    ...overrides,
  } as unknown as Env;
  const auth: AuthContext = {
    accountId: "acct_1",
    apiKeyId: "key_1",
    walletAddress: F.payerAddress,
    scopes: ["topup:create"],
    spendingCapCredits: 10_000,
  };
  return { env, db, auth };
}

function paymentReceivedReceipt(input: {
  intentHash: string;
  amountMicroUsdc: number | bigint;
  expiresAt: number;
  payerAddress?: string;
  tokenAddress?: string;
  isPrivate?: boolean;
  fromAddress?: string;
  executionStatus?: string;
  finalityStatus?: string;
  flat?: boolean;
}): StarknetTransactionReceipt {
  const amount = BigInt(input.amountMicroUsdc);
  const low = `0x${(amount & ((1n << 128n) - 1n)).toString(16)}`;
  const high = `0x${(amount >> 128n).toString(16)}`;
  const payer = input.payerAddress ?? F.payerAddress;
  // Canonical contract event: no beneficiary (release-time, server-side),
  // trailing is_private bool felt.
  const tail = [
    input.tokenAddress ?? F.tokenAddress,
    low,
    high,
    `0x${input.expiresAt.toString(16)}`,
    input.isPrivate ? "0x1" : "0x0",
  ];
  return {
    transaction_hash: TX_HASH,
    execution_status: input.executionStatus ?? "SUCCEEDED",
    finality_status: input.finalityStatus ?? "ACCEPTED_ON_L2",
    events: [
      input.flat
        ? {
            from_address: input.fromAddress ?? F.checkoutContractAddress,
            keys: [PAYMENT_RECEIVED_SELECTOR],
            data: [input.intentHash, payer, ...tail],
          }
        : {
            from_address: input.fromAddress ?? F.checkoutContractAddress,
            keys: [PAYMENT_RECEIVED_SELECTOR, input.intentHash, payer],
            data: tail,
          },
    ],
  };
}


function privatePaymentReceipt(input: {
  commitment: string;
  amountMicroUsdc: number;
  escrowExpiresAt: number;
  helperAmountMicroUsdc?: number;
  helperFromAddress?: string;
  includeHelperEvent?: boolean;
}): StarknetTransactionReceipt {
  const checkout = paymentReceivedReceipt({
    intentHash: input.commitment,
    amountMicroUsdc: input.amountMicroUsdc,
    expiresAt: input.escrowExpiresAt,
    payerAddress: F.helperAddress,
    isPrivate: true,
  });
  const events = [...(checkout.events ?? [])];
  if (input.includeHelperEvent !== false) {
    events.push({
      from_address: input.helperFromAddress ?? F.helperAddress,
      keys: [PRIVATE_PAYMENT_RECEIVED_SELECTOR, input.commitment],
      data: [
        F.tokenAddress,
        `0x${(input.helperAmountMicroUsdc ?? input.amountMicroUsdc).toString(16)}`,
      ],
    });
  }
  return { ...checkout, events };
}

describe("checkout payment config", () => {
  it("is disabled by default and only enabled with checkout + beneficiary on Sepolia", () => {
    expect(resolvePaymentConfig({}).paymentsEnabled).toBe(false);
    expect(resolvePaymentConfig({}).status).toBe("checkout_pending");
    expect(
      resolvePaymentConfig({ BENEFICIARY_ADDRESS: F.beneficiaryAddress })
        .paymentsEnabled,
    ).toBe(false);
    expect(
      resolvePaymentConfig({ CHECKOUT_CONTRACT_ADDRESS: F.checkoutContractAddress })
        .status,
    ).toBe("beneficiary_pending");
    expect(
      resolvePaymentConfig({
        CHECKOUT_CONTRACT_ADDRESS: F.checkoutContractAddress,
        BENEFICIARY_ADDRESS: F.beneficiaryAddress,
      }).paymentsEnabled,
    ).toBe(true);
    expect(
      resolvePaymentConfig({
        CHECKOUT_CONTRACT_ADDRESS: F.checkoutContractAddress,
        BENEFICIARY_ADDRESS: F.beneficiaryAddress,
        STARKNET_CHAIN_ID: "SN_MAIN",
      }).paymentsEnabled,
    ).toBe(false);
    expect(
      resolvePaymentConfig({
        CHECKOUT_CONTRACT_ADDRESS: "0x0",
        BENEFICIARY_ADDRESS: F.beneficiaryAddress,
      }).paymentsEnabled,
    ).toBe(false);
  });

  it("uses exact pack amounts with no micro-amount suffix", () => {
    expect(amountMicroUsdcForCredits(500)).toBe(5_000_000);
    expect(amountMicroUsdcForCredits(1000)).toBe(10_000_000);
    expect(amountMicroUsdcForCredits(100)).toBe(1_000_000);
  });
});

describe("intent hash commitment", () => {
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

  it("is deterministic, felt252-sized, and binds every payment field", async () => {
    const hash = await computeTopupIntentHash(base);
    expect(hash).toMatch(/^0x[0-7][0-9a-f]{63}$/);
    expect(await computeTopupIntentHash(base)).toBe(hash);
    for (const changed of [
      { ...base, intentId: "pay_other" },
      { ...base, accountId: "acct_2" },
      { ...base, payerAddress: F.beneficiaryAddress },
      { ...base, credits: 500 },
      { ...base, amountMicroUsdc: 10_000_001 },
      { ...base, tokenAddress: F.checkoutContractAddress },
      { ...base, checkoutContractAddress: F.tokenAddress },
      { ...base, chainId: "SN_MAIN" },
      { ...base, expiresAt: base.expiresAt + 1 },
    ]) {
      expect(await computeTopupIntentHash(changed)).not.toBe(hash);
    }
  });
});

describe("PaymentReceived verification (fixtures)", () => {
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
  const good = () =>
    paymentReceivedReceipt({
      intentHash: expected.intentHash,
      amountMicroUsdc: expected.amountMicroUsdc,
      expiresAt: expected.expiresAt,
    });

  it("accepts canonical keyed and flat event layouts from the checkout contract", () => {
    expect(verifyPaymentReceivedReceipt(good(), expected).ok).toBe(true);
    const flat = paymentReceivedReceipt({
      intentHash: expected.intentHash,
      amountMicroUsdc: expected.amountMicroUsdc,
      expiresAt: expected.expiresAt,
      flat: true,
    });
    expect(verifyPaymentReceivedReceipt(flat, expected).ok).toBe(true);
    expect(parsePaymentReceivedEvent(flat.events![0])?.amountMicroUsdc).toBe(
      10_000_000n,
    );
    expect(parsePaymentReceivedEvent(flat.events![0])?.isPrivate).toBe(false);
    // RPCs may drop leading zeros in the receipt tx hash; compare normalized.
    const paddedTx = `0x0${"ab".repeat(31)}a`;
    const unpadded = good();
    unpadded.transaction_hash = `0x${paddedTx.slice(3)}`;
    expect(
      verifyPaymentReceivedReceipt(unpadded, { ...expected, txHash: paddedTx }).ok,
    ).toBe(true);
  });

  it("rejects wrong emitter, hash, payer, token, amount, expiry, and private-path events", () => {
    const cases: Array<[StarknetTransactionReceipt, string]> = [
      [
        paymentReceivedReceipt({
          intentHash: expected.intentHash,
          amountMicroUsdc: expected.amountMicroUsdc,
          expiresAt: expected.expiresAt,
          fromAddress: F.payerAddress,
        }),
        "payment_event_not_found",
      ],
      [
        paymentReceivedReceipt({
          intentHash: `0x${"34".repeat(32)}`,
          amountMicroUsdc: expected.amountMicroUsdc,
          expiresAt: expected.expiresAt,
        }),
        "intent_hash_mismatch",
      ],
      [
        paymentReceivedReceipt({
          intentHash: expected.intentHash,
          amountMicroUsdc: expected.amountMicroUsdc,
          expiresAt: expected.expiresAt,
          payerAddress: F.beneficiaryAddress,
        }),
        "payer_mismatch",
      ],
      [
        paymentReceivedReceipt({
          intentHash: expected.intentHash,
          amountMicroUsdc: expected.amountMicroUsdc,
          expiresAt: expected.expiresAt,
          tokenAddress: F.checkoutContractAddress,
        }),
        "token_mismatch",
      ],
      [
        paymentReceivedReceipt({
          intentHash: expected.intentHash,
          amountMicroUsdc: expected.amountMicroUsdc + 1,
          expiresAt: expected.expiresAt,
        }),
        "amount_mismatch",
      ],
      [
        paymentReceivedReceipt({
          intentHash: expected.intentHash,
          amountMicroUsdc: expected.amountMicroUsdc,
          expiresAt: expected.expiresAt,
          isPrivate: true,
        }),
        "private_payment_gated",
      ],
      [
        paymentReceivedReceipt({
          intentHash: expected.intentHash,
          amountMicroUsdc: expected.amountMicroUsdc,
          expiresAt: expected.expiresAt + 60,
        }),
        "expiry_mismatch",
      ],
    ];
    for (const [receipt, code] of cases) {
      expect(verifyPaymentReceivedReceipt(receipt, expected)).toMatchObject({
        ok: false,
        code,
      });
    }
  });

  it("rejects failed, non-final, expired, and plain token-transfer receipts", () => {
    const failed = paymentReceivedReceipt({
      intentHash: expected.intentHash,
      amountMicroUsdc: expected.amountMicroUsdc,
      expiresAt: expected.expiresAt,
      executionStatus: "REVERTED",
    });
    expect(verifyPaymentReceivedReceipt(failed, expected)).toMatchObject({
      code: "payment_not_successful",
    });
    const pending = paymentReceivedReceipt({
      intentHash: expected.intentHash,
      amountMicroUsdc: expected.amountMicroUsdc,
      expiresAt: expected.expiresAt,
      finalityStatus: "PRE_CONFIRMED",
    });
    expect(verifyPaymentReceivedReceipt(pending, expected)).toMatchObject({
      code: "payment_not_final",
    });
    expect(
      verifyPaymentReceivedReceipt(good(), {
        ...expected,
        nowSeconds: expected.expiresAt,
      }),
    ).toMatchObject({ code: "intent_expired" });
    // A direct ERC20 Transfer to any wallet is not a checkout payment.
    const transferOnly: StarknetTransactionReceipt = {
      transaction_hash: TX_HASH,
      execution_status: "SUCCEEDED",
      finality_status: "ACCEPTED_ON_L2",
      events: [
        {
          from_address: F.tokenAddress,
          keys: ["0x1234", F.payerAddress, F.beneficiaryAddress],
          data: ["0x989680", "0x0"],
        },
      ],
    };
    expect(verifyPaymentReceivedReceipt(transferOnly, expected)).toMatchObject({
      code: "payment_event_not_found",
    });
  });
});

describe("top-up intent flow (mock D1 + mock receipt)", () => {
  it("refuses to create intents while checkout is pending deployment", async () => {
    const { env, auth } = makeEnv({ CHECKOUT_CONTRACT_ADDRESS: "" });
    await expect(createTopup(env, auth, 1000)).rejects.toMatchObject({
      code: "topup_not_configured",
      status: 503,
    });
  });

  it("creates a checkout-bound intent without publishing the beneficiary", async () => {
    const { env, db, auth } = makeEnv();
    const intent = await createTopup(env, auth, 1000);
    expect(intent.checkout_contract_address).toBe(F.checkoutContractAddress);
    expect(intent.payment_destination).toBe(F.checkoutContractAddress);
    expect(intent.amount_micro_usdc).toBe(10_000_000);
    expect(intent.intent_hash).toMatch(/^0x[0-7][0-9a-f]{63}$/);
    expect(JSON.stringify(intent)).not.toContain(F.beneficiaryAddress);
    expect(intent).not.toHaveProperty("treasury_address");
    expect(intent).not.toHaveProperty("beneficiary_address");
    expect(intent.next_step).toContain("not a personal wallet");
    const row = db
      .prepare("SELECT * FROM payment_intents WHERE id = ?")
      .get(intent.intent_id) as Record<string, unknown>;
    expect(row.intent_hash).toBe(intent.intent_hash);
    expect(row.checkout_contract_address).toBe(F.checkoutContractAddress);
    expect(row.beneficiary_address).toBe(F.beneficiaryAddress);
    expect(row).not.toHaveProperty("treasury_address");
  });

  it("verifies PaymentReceived and credits exactly once under duplicate verify", async () => {
    const { env, db, auth } = makeEnv();
    const intent = await createTopup(env, auth, 1000);
    const receipt = paymentReceivedReceipt({
      intentHash: intent.intent_hash,
      amountMicroUsdc: intent.amount_micro_usdc,
      expiresAt: intent.expires_at,
    });
    const fetchReceipt = async () => receipt;
    const first = await verifyTopup(
      env,
      auth.accountId,
      auth.walletAddress,
      intent.intent_id,
      TX_HASH,
      { fetchReceipt },
    );
    expect(first.status).toBe("credited");
    expect(JSON.stringify(first)).not.toContain(F.beneficiaryAddress);
    const second = await verifyTopup(
      env,
      auth.accountId,
      auth.walletAddress,
      intent.intent_id,
      TX_HASH,
      { fetchReceipt },
    );
    expect(second.status).toBe("credited");
    const account = db
      .prepare("SELECT balance_credits FROM accounts WHERE id = ?")
      .get("acct_1") as Record<string, unknown>;
    expect(Number(account.balance_credits)).toBe(1100);
    const ledger = db
      .prepare(
        "SELECT COUNT(*) AS count FROM ledger_entries WHERE kind = 'topup' AND reference_id = ?",
      )
      .get(intent.intent_id) as Record<string, unknown>;
    expect(Number(ledger.count)).toBe(1);
  });

  it("does not credit on mismatched event or tampered stored intent", async () => {
    const { env, db, auth } = makeEnv();
    const intent = await createTopup(env, auth, 500);
    const wrongAmount = paymentReceivedReceipt({
      intentHash: intent.intent_hash,
      amountMicroUsdc: intent.amount_micro_usdc + 1,
      expiresAt: intent.expires_at,
    });
    await expect(
      verifyTopup(env, auth.accountId, auth.walletAddress, intent.intent_id, TX_HASH, {
        fetchReceipt: async () => wrongAmount,
      }),
    ).rejects.toMatchObject({ code: "amount_mismatch" });

    db.prepare("UPDATE payment_intents SET amount_micro_usdc = amount_micro_usdc + 1 WHERE id = ?").run(
      intent.intent_id,
    );
    const receipt = paymentReceivedReceipt({
      intentHash: intent.intent_hash,
      amountMicroUsdc: intent.amount_micro_usdc,
      expiresAt: intent.expires_at,
    });
    await expect(
      verifyTopup(env, auth.accountId, auth.walletAddress, intent.intent_id, TX_HASH, {
        fetchReceipt: async () => receipt,
      }),
    ).rejects.toMatchObject({ code: "intent_hash_mismatch" });
    const account = db
      .prepare("SELECT balance_credits FROM accounts WHERE id = ?")
      .get("acct_1") as Record<string, unknown>;
    expect(Number(account.balance_credits)).toBe(100);
  });

  it("rejects expired and legacy wallet-transfer intents", async () => {
    const { env, db, auth } = makeEnv();
    const intent = await createTopup(env, auth, 500);
    await expect(
      verifyTopup(env, auth.accountId, auth.walletAddress, intent.intent_id, TX_HASH, {
        fetchReceipt: async () =>
          paymentReceivedReceipt({
            intentHash: intent.intent_hash,
            amountMicroUsdc: intent.amount_micro_usdc,
            expiresAt: intent.expires_at,
          }),
        nowSeconds: intent.expires_at,
        fetchEscrowStatus: async () => 3, // refunded: escrow no longer holds it
      }),
    ).rejects.toMatchObject({ code: "intent_expired" });

    // Paid before expiry, verified after: still creditable while HELD.
    const held = await verifyTopup(env, auth.accountId, auth.walletAddress, intent.intent_id, TX_HASH, {
      fetchReceipt: async () =>
        paymentReceivedReceipt({
          intentHash: intent.intent_hash,
          amountMicroUsdc: intent.amount_micro_usdc,
          expiresAt: intent.expires_at,
        }),
      nowSeconds: intent.expires_at + 3600,
      fetchEscrowStatus: async () => 1,
    });
    expect(held.status).toBe("credited");

    const timestamp = Math.floor(Date.now() / 1000);
    db.prepare(
      `INSERT INTO payment_intents
         (id, account_id, credits, amount_micro_usdc, token_address, chain_id, status, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    ).run(
      "pay_legacy",
      "acct_1",
      500,
      5_000_123,
      F.tokenAddress,
      "SN_SEPOLIA",
      timestamp + 1800,
      timestamp,
    );
    await expect(
      verifyTopup(env, auth.accountId, auth.walletAddress, "pay_legacy", "0x" + "cd".repeat(32), {
        fetchReceipt: async () => {
          throw new Error("RPC must not be called for legacy intents");
        },
      }),
    ).rejects.toMatchObject({ code: "intent_not_checkout_bound" });
  });

  it("creditTopup is idempotent even when called directly twice", async () => {
    const { env, db, auth } = makeEnv();
    const intent = await createTopup(env, auth, 500);
    const first = await creditTopup(env, auth.accountId, intent.intent_id, TX_HASH);
    expect(first).toMatchObject({ credits: 500, credits_added: 500, balance_credits: 600, available_credits: 600 });
    const duplicate = await creditTopup(env, auth.accountId, intent.intent_id, TX_HASH);
    expect(duplicate.balance_credits).toBe(600);
    const account = db
      .prepare("SELECT balance_credits FROM accounts WHERE id = ?")
      .get("acct_1") as Record<string, unknown>;
    expect(Number(account.balance_credits)).toBe(600);
  });
});

describe("private STRK20 top-up intent flow (mock D1 + mock receipt)", () => {
  it("creates a commitment-bound private intent without returning secret or beneficiary", async () => {
    const { env, db, auth } = makeEnv();
    const intent = await createPrivateTopup(env, auth, 100);
    expect(intent.payment_mode).toBe("private_strk20");
    expect(intent.intent_commitment).toMatch(/^0x[0-9a-f]{64}$/);
    expect(intent.expected_payer).toBe(F.helperAddress);
    expect(intent.amount_micro_usdc).toBe(1_000_000);
    expect(intent.expires_at).toBeGreaterThan(Math.floor(Date.now() / 1000) + 6 * 24 * 3600);
    // Wallet-facing felts are canonical minimal hex (wallet-api FELT
    // pattern: at most 63 digits, no leading zero), and the withdraw
    // carries amount + 1 atomic unit of open-note dust because the pool
    // rejects zero-amount open-note deposits.
    const felt = (v: string) => `0x${BigInt(v).toString(16)}`;
    expect(intent.wallet_api_actions).toEqual([
      { type: "withdraw", token: felt(F.tokenAddress), amount: "0xf4241", recipient: felt(F.helperAddress) },
      { type: "transfer", token: felt(F.tokenAddress), amount: "OPEN", recipient: felt(auth.walletAddress) },
      { type: "invoke", contract: felt(F.helperAddress), calldata: [felt(intent.intent_commitment), felt(F.tokenAddress), "0xf4240", "${openNoteIds[0]}"] },
    ]);
    expect(intent.open_note_dust_atomic).toBe("1");
    expect(intent.shielded_required_atomic).toBe("1000001");
    expect(intent.pool_fee_strk_atomic).toBe("2000000000000000000");
    for (const action of intent.wallet_api_actions) {
      for (const value of Object.values(action).flat()) {
        if (typeof value === "string" && value.startsWith("0x")) {
          expect(value).toMatch(/^0x(0|[1-9a-f][0-9a-f]*)$/);
        }
      }
    }
    const serialized = JSON.stringify(intent);
    expect(serialized).not.toContain(F.beneficiaryAddress);
    expect(serialized).not.toContain("secret_ciphertext");
    expect(intent).not.toHaveProperty("secret");
    const row = db.prepare("SELECT * FROM payment_intents WHERE id = ?").get(intent.intent_id) as Record<string, unknown>;
    expect(row.payment_mode).toBe("private_strk20");
    expect(row.helper_address).toBe(F.helperAddress);
    expect(row.intent_commitment).toBe(intent.intent_commitment);
    expect(String(row.secret_ciphertext).length).toBeGreaterThan(20);
    expect(String(row.secret_hash)).toMatch(/^[0-9a-f]{128}$/);
    expect(serialized).not.toContain(String(row.secret_ciphertext));
  });

  it("verifies helper + checkout events and credits exactly once under duplicate verify", async () => {
    const { env, db, auth } = makeEnv();
    const intent = await createPrivateTopup(env, auth, 100);
    const row = db.prepare("SELECT created_at FROM payment_intents WHERE id = ?").get(intent.intent_id) as Record<string, unknown>;
    const paidAt = Number(row.created_at) + 3600;
    const receipt = privatePaymentReceipt({
      commitment: intent.intent_commitment,
      amountMicroUsdc: intent.amount_micro_usdc,
      escrowExpiresAt: paidAt + 7 * 24 * 3600,
    });
    expect(parsePrivatePaymentReceivedEvent(receipt.events![1])?.amountMicroUsdc).toBe(1_000_000n);
    const fetchReceipt = async () => receipt;
    const first = await verifyTopup(env, auth.accountId, auth.walletAddress, intent.intent_id, TX_HASH, { fetchReceipt, nowSeconds: paidAt + 60 });
    expect(first.status).toBe("credited");
    expect(first.payment_mode).toBe("private_strk20");
    const second = await verifyTopup(env, auth.accountId, auth.walletAddress, intent.intent_id, TX_HASH, { fetchReceipt, nowSeconds: paidAt + 120 });
    expect(second.receipt?.receipt_id).toBe(first.receipt?.receipt_id);
    const account = db.prepare("SELECT balance_credits FROM accounts WHERE id = ?").get("acct_1") as Record<string, unknown>;
    expect(Number(account.balance_credits)).toBe(200);
    const ledger = db.prepare("SELECT COUNT(*) AS count FROM ledger_entries WHERE kind = 'topup' AND reference_id = ?").get(intent.intent_id) as Record<string, unknown>;
    expect(Number(ledger.count)).toBe(1);
  });

  it("rejects missing/mismatched helper event and payment outside intent window", async () => {
    const { env, db, auth } = makeEnv();
    const intent = await createPrivateTopup(env, auth, 100);
    const row = db.prepare("SELECT created_at FROM payment_intents WHERE id = ?").get(intent.intent_id) as Record<string, unknown>;
    const createdAt = Number(row.created_at);
    const base = {
      checkoutContractAddress: F.checkoutContractAddress,
      helperAddress: F.helperAddress,
      intentCommitment: intent.intent_commitment,
      tokenAddress: F.tokenAddress,
      amountMicroUsdc: intent.amount_micro_usdc,
      intentCreatedAt: createdAt,
      intentExpiresAt: intent.expires_at,
      txHash: TX_HASH,
      nowSeconds: createdAt + 7200,
    };
    expect(verifyPrivatePaymentReceipt(privatePaymentReceipt({
      commitment: intent.intent_commitment, amountMicroUsdc: intent.amount_micro_usdc,
      escrowExpiresAt: createdAt + 3600 + 7 * 24 * 3600, includeHelperEvent: false,
    }), base)).toMatchObject({ ok: false, code: "private_payment_event_not_found" });
    expect(verifyPrivatePaymentReceipt(privatePaymentReceipt({
      commitment: intent.intent_commitment, amountMicroUsdc: intent.amount_micro_usdc,
      escrowExpiresAt: createdAt + 3600 + 7 * 24 * 3600, helperAmountMicroUsdc: intent.amount_micro_usdc + 1,
    }), base)).toMatchObject({ ok: false, code: "private_payment_event_mismatch" });
    await expect(verifyTopup(env, auth.accountId, auth.walletAddress, intent.intent_id, TX_HASH, {
      fetchReceipt: async () => privatePaymentReceipt({
        commitment: intent.intent_commitment, amountMicroUsdc: intent.amount_micro_usdc,
        escrowExpiresAt: intent.expires_at + 7200 + 7 * 24 * 3600,
      }),
      nowSeconds: createdAt + 7200,
    })).rejects.toMatchObject({ code: "private_payment_outside_intent_window" });
    const account = db.prepare("SELECT balance_credits FROM accounts WHERE id = ?").get("acct_1") as Record<string, unknown>;
    expect(Number(account.balance_credits)).toBe(100);
  });
});

describe("STRK top-up currency", () => {
  it("prices STRK with disclosed 1% buffer, rounded up", () => {
    // 100 credits = ~$1; at ~$0.05/STRK spot is 20 STRK, +1% = 20.2 STRK.
    expect(amountAtomicForCredits(100, "STRK", 0.05)).toBe(20200000000000000000n);
    expect(amountAtomicForCredits(100, "USDC")).toBe(1000000n);
  });

  it("falls back to CoinGecko and never serves silently stale rates", async () => {
    const fetchFn = async (url: string) => url.includes("coinbase")
      ? new Response("no", { status: 500 })
      : Response.json({ starknet: { usd: 0.04 } });
    const quote = await getStrkRateQuote({}, { fetchFn: fetchFn as typeof fetch, nowSeconds: 1000 });
    expect(quote).toMatchObject({ rateUsd: 0.04, source: "coingecko", stale: false });
    const kv = { get: async () => JSON.stringify({ rateUsd: 0.04, source: "coinbase_exchange", fetchedAt: 1000, expiresAt: 1060, stale: false, bufferBps: 100 }), put: async () => undefined };
    const stale = await getStrkRateQuote({ KV: kv as never }, { fetchFn: (async () => new Response("no", { status: 500 })) as typeof fetch, nowSeconds: 1200 });
    expect(stale.stale).toBe(true);
    await expect(getStrkRateQuote({ KV: kv as never }, { fetchFn: (async () => new Response("no", { status: 500 })) as typeof fetch, nowSeconds: 1000 + 1801 })).rejects.toThrow(/rate unavailable/);
  });

  it("survives coinbase 400 + coingecko 403 via kraken/okx/pragma median, with User-Agent", async () => {
    const seenHeaders: Record<string, string>[] = [];
    const fetchFn = async (url: string, init?: RequestInit) => {
      seenHeaders.push((init?.headers ?? {}) as Record<string, string>);
      if (url.includes("exchange.coinbase")) return new Response("bad request", { status: 400 });
      if (url.includes("coingecko")) return new Response("forbidden", { status: 403 });
      if (url.includes("kraken")) return Response.json({ error: [], result: { STRKUSD: { c: ["0.0466", "1"] } } });
      if (url.includes("okx")) return Response.json({ code: "0", data: [{ last: "0.0468" }] });
      if (url.includes("binance")) return Response.json({ symbol: "STRKUSDT", price: "9.99" }); // outlier, dropped
      if (url.includes("publicnode")) return Response.json({ result: ["0x" + (4660000).toString(16), "0x8", "0x" + (1000).toString(16), "0x3", "0x0"] });
      return new Response("no", { status: 500 });
    };
    const quote = await getStrkRateQuote({}, { fetchFn: fetchFn as typeof fetch, nowSeconds: 1000 });
    expect(quote.stale).toBe(false);
    expect(quote.sources).toEqual(expect.arrayContaining(["kraken", "okx", "pragma_mainnet"]));
    expect(quote.sources).not.toContain("binance");
    expect(quote.rateUsd).toBeCloseTo(0.0466, 4);
    expect(seenHeaders.every((h) => String(h["user-agent"] ?? "").includes("ownerz-mcp"))).toBe(true);
  });

  it("serves last good rate stale up to 30 minutes, flagged, then refuses", async () => {
    const kv = { get: async () => JSON.stringify({ rateUsd: 0.0466, source: "median(kraken,okx)", sources: ["kraken", "okx"], fetchedAt: 1000, expiresAt: 1060, stale: false, bufferBps: 100 }), put: async () => undefined };
    const down = (async () => new Response("no", { status: 503 })) as typeof fetch;
    const stale = await getStrkRateQuote({ KV: kv as never }, { fetchFn: down, nowSeconds: 1000 + 20 * 60 });
    expect(stale).toMatchObject({ stale: true, rateUsd: 0.0466 });
    await expect(getStrkRateQuote({ KV: kv as never }, { fetchFn: down, nowSeconds: 1000 + 31 * 60 })).rejects.toThrow(/rate unavailable/);
  });

  it("creates and verifies a public STRK intent exactly once", async () => {
    const { env, db, auth } = makeEnv({ STRK_ADDRESS: F.tokenAddress });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => Response.json({ price: "0.05" })) as typeof fetch;
    try {
      const intent = await createTopup(env, auth, 100, "STRK");
      expect(intent.currency).toBe("STRK");
      expect(intent.amount_atomic).toBe("20200000000000000000");
      expect(intent.amount_display).toBe("20.2 STRK");
      expect(intent.rate?.source).toContain("coinbase_exchange");
      const receipt = paymentReceivedReceipt({
        intentHash: intent.intent_hash,
        amountMicroUsdc: BigInt(intent.amount_atomic),
        expiresAt: intent.expires_at,
      });
      const verified = await verifyTopup(env, auth.accountId, auth.walletAddress, intent.intent_id, TX_HASH, {
        fetchReceipt: async () => receipt,
      });
      expect(verified.status).toBe("credited");
      const account = db.prepare("SELECT balance_credits FROM accounts WHERE id = ?").get("acct_1") as Record<string, unknown>;
      expect(Number(account.balance_credits)).toBe(200);
    } finally { globalThis.fetch = originalFetch; }
  });
});
