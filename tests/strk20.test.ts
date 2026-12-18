import { describe, expect, it } from "vitest";
import {
  applyCreditDecision,
  atomicAmountToFelt,
  buildPrivateTopupActions,
  buildPrivateTransferAction,
  buildRegisterAction,
  buildShieldAction,
  buildUnshieldAction,
  createMockStrk20Wallet,
  createPrivateTopupIntent,
  createStrk20SepoliaClient,
  creditReferenceFor,
  decidePrivateTopupCredit,
  expirePrivateTopups,
  fixtureCheckoutObservation,
  fixturePrivateTopupIntent,
  resolveStrk20SepoliaConfig,
  STRK20_TEST_FIXTURES,
  Strk20Error,
  transitionPrivateTopup,
} from "../src/strk20";

const F = STRK20_TEST_FIXTURES;
const enabledConfig = {
  enabled: true,
  chainId: "SN_SEPOLIA",
  tokenAddress: F.tokenAddress,
  checkoutContractAddress: F.checkoutContractAddress,
};

describe("STRK20 Sepolia config gate", () => {
  it("is disabled by default and reports every missing piece", () => {
    const config = resolveStrk20SepoliaConfig();
    expect(config.enabled).toBe(false);
    expect(config.ready).toBe(false);
    expect(config.mainnetAllowed).toBe(false);
    expect(config.viewingKeyPolicy).toBe("never_requested");
    expect(config.blockers).toContain("strk20_disabled_by_default");
    expect(config.blockers).toContain("sepolia_token_address_missing");
    expect(config.blockers).toContain("sepolia_checkout_contract_missing");
    expect(config.externalBlockers).toContain(
      "checkout_note_reconciliation_proof_pending",
    );
  });

  it("rejects mainnet instead of coercing it", () => {
    const config = resolveStrk20SepoliaConfig({
      ...enabledConfig,
      chainId: "SN_MAIN",
    });
    expect(config.ready).toBe(false);
    expect(config.blockers).toContain(
      "chain_must_be_sn_sepolia_mainnet_not_allowed",
    );
  });

  it("accepts the Sepolia chain felt wallets report", () => {
    const config = resolveStrk20SepoliaConfig({
      ...enabledConfig,
      chainId: "0x534e5f5345504f4c4941",
    });
    expect(config.ready).toBe(true);
    expect(config.blockers).toEqual([]);
  });
});

describe("Wallet API action builders", () => {
  it("maps shield/transfer/unshield/register to Wallet API action shapes", () => {
    expect(buildRegisterAction()).toEqual({ type: "register" });
    expect(
      buildShieldAction({ tokenAddress: F.tokenAddress, amountAtomic: "1000000" }),
    ).toEqual({ type: "deposit", token: F.tokenAddress, amount: "0xf4240" });
    expect(
      buildPrivateTransferAction({
        tokenAddress: F.tokenAddress,
        amountAtomic: "255",
        recipientAddress: F.checkoutContractAddress,
      }),
    ).toEqual({
      type: "transfer",
      token: F.tokenAddress,
      amount: "0xff",
      recipient: F.checkoutContractAddress,
    });
    expect(
      buildUnshieldAction({
        tokenAddress: F.tokenAddress,
        amountAtomic: "255",
        recipientAddress: F.userAddress,
      }).type,
    ).toBe("withdraw");
    expect(atomicAmountToFelt("1")).toBe("0x1");
  });

  it("rejects zero, fractional, signed, and oversized amounts", () => {
    for (const bad of ["0", "1.5", "-1", "01", "1e6", (1n << 256n).toString()]) {
      expect(() => atomicAmountToFelt(bad)).toThrow(Strk20Error);
    }
  });

  it("rejects the zero address", () => {
    expect(() =>
      buildShieldAction({ tokenAddress: "0x0", amountAtomic: "1" }),
    ).toThrow(/non-zero/);
  });
});

describe("gated wallet client", () => {
  it("never touches the wallet while disabled", async () => {
    const wallet = createMockStrk20Wallet();
    const client = createStrk20SepoliaClient({ wallet });
    await expect(client.shield({ amountAtomic: "1000" })).rejects.toMatchObject({
      code: "strk20_not_ready",
    });
    await expect(
      client.privateTopup(fixturePrivateTopupIntent()),
    ).rejects.toMatchObject({ code: "strk20_not_ready" });
    expect(wallet.calls).toEqual([]);
  });

  it("submits shield, private transfer, unshield, and register via the mock", async () => {
    const wallet = createMockStrk20Wallet();
    const client = createStrk20SepoliaClient({ config: enabledConfig, wallet });
    const shield = await client.shield({ amountAtomic: "5000000" });
    expect(shield.network).toBe("SN_SEPOLIA");
    expect(shield.transactionHash).toBe(F.txHash);
    await client.privateTransfer({
      amountAtomic: "5000000",
      recipientAddress: F.checkoutContractAddress,
    });
    await client.unshield({
      amountAtomic: "1000",
      recipientAddress: F.userAddress,
    });
    await client.register();
    expect(wallet.calls.map((actions) => actions[0].type)).toEqual([
      "deposit",
      "transfer",
      "withdraw",
      "register",
    ]);
    const balances = await client.balances();
    expect(balances[0].token).toBe(F.tokenAddress);
    expect(wallet.balanceCalls).toEqual([[F.tokenAddress]]);
  });

  it("forces private top-ups to the configured checkout contract and token", async () => {
    const wallet = createMockStrk20Wallet();
    const client = createStrk20SepoliaClient({ config: enabledConfig, wallet });
    const intent = fixturePrivateTopupIntent();
    const submission = await client.privateTopup(intent);
    expect(submission.actions).toEqual(buildPrivateTopupActions(intent));

    const wrongCheckout = fixturePrivateTopupIntent({
      checkoutContractAddress: F.userAddress,
    });
    await expect(client.privateTopup(wrongCheckout)).rejects.toMatchObject({
      code: "intent_checkout_mismatch",
    });
    const alreadySubmitted = transitionPrivateTopup(intent, "submitted", {
      at: F.nowSeconds + 10,
      patch: { txHash: F.txHash },
    });
    await expect(client.privateTopup(alreadySubmitted)).rejects.toMatchObject({
      code: "intent_not_submittable",
    });
  });

  it("enforces the optional amount cap before calling the wallet", async () => {
    const wallet = createMockStrk20Wallet();
    const client = createStrk20SepoliaClient({
      config: { ...enabledConfig, maxAmountAtomic: "1000" },
      wallet,
    });
    await expect(client.shield({ amountAtomic: "1001" })).rejects.toMatchObject({
      code: "amount_above_cap",
    });
    expect(wallet.calls).toEqual([]);
  });

  it("reports wallets without STRK20 methods as unsupported", async () => {
    const client = createStrk20SepoliaClient({
      config: enabledConfig,
      wallet: {} as never,
    });
    await expect(client.register()).rejects.toMatchObject({
      code: "wallet_strk20_unsupported",
    });
  });
});

describe("private top-up intent state machine", () => {
  it("walks the happy path and records history", () => {
    let intent = fixturePrivateTopupIntent();
    intent = transitionPrivateTopup(intent, "awaiting_wallet", {
      at: F.nowSeconds + 1,
    });
    intent = transitionPrivateTopup(intent, "submitted", {
      at: F.nowSeconds + 2,
      patch: { txHash: F.txHash },
    });
    intent = transitionPrivateTopup(intent, "note_detected", {
      at: F.nowSeconds + 3,
      patch: { noteReferenceHash: F.noteReferenceHash },
    });
    intent = transitionPrivateTopup(intent, "reconciling", {
      at: F.nowSeconds + 4,
    });
    intent = transitionPrivateTopup(intent, "credited", {
      at: F.nowSeconds + 5,
      patch: {
        creditReference: creditReferenceFor(intent.id, F.noteReferenceHash),
      },
    });
    expect(intent.status).toBe("credited");
    expect(intent.creditedAt).toBe(F.nowSeconds + 5);
    expect(intent.history.map((h) => h.to)).toEqual([
      "awaiting_wallet",
      "submitted",
      "note_detected",
      "reconciling",
      "credited",
    ]);
    // credited is terminal; duplicate verification is an idempotent no-op.
    expect(transitionPrivateTopup(intent, "credited", { at: 1 })).toBe(intent);
    expect(() =>
      transitionPrivateTopup(intent, "manual_review", {
        at: 1,
        reason: "too_late",
      }),
    ).toThrow(/cannot move/);
  });

  it("rejects skipped states and missing proof fields", () => {
    const intent = fixturePrivateTopupIntent();
    expect(() =>
      transitionPrivateTopup(intent, "credited", { at: 1 }),
    ).toThrow(/cannot move/);
    expect(() =>
      transitionPrivateTopup(intent, "submitted", { at: 1 }),
    ).toThrow(/transaction hash/);
    expect(() =>
      transitionPrivateTopup(intent, "manual_review", { at: 1 }),
    ).toThrow(/requires a reason/);
  });

  it("validates intent creation inputs", () => {
    expect(() => fixturePrivateTopupIntent({ credits: 0 })).toThrow(/credits/);
    expect(() => fixturePrivateTopupIntent({ amountAtomic: "0" })).toThrow(
      /positive/,
    );
    expect(() =>
      createPrivateTopupIntent({
        id: "x",
        accountId: "a",
        credits: 10,
        amountAtomic: "10",
        tokenAddress: F.tokenAddress,
        checkoutContractAddress: F.checkoutContractAddress,
        orderCommitment: "0x1234",
        nowSeconds: F.nowSeconds,
      }),
    ).toThrow(/32-byte/);
  });

  it("expires unsubmitted intents but parks submitted ones in manual review", () => {
    const created = fixturePrivateTopupIntent({ id: "pay_created" });
    const submitted = transitionPrivateTopup(
      fixturePrivateTopupIntent({ id: "pay_submitted" }),
      "submitted",
      { at: F.nowSeconds + 10, patch: { txHash: F.txHash } },
    );
    const [a, b] = expirePrivateTopups(
      [created, submitted],
      created.expiresAt + 1,
    );
    expect(a.status).toBe("expired");
    expect(b.status).toBe("manual_review");
    expect(b.manualReviewReason).toBe("submitted_past_expiry_note_not_detected");
  });
});

describe("reconciliation and exactly-once credit decision", () => {
  const submittedIntent = (id: string, commitment: string = F.orderCommitment) =>
    transitionPrivateTopup(
      fixturePrivateTopupIntent({ id, orderCommitment: commitment }),
      "submitted",
      { at: F.nowSeconds + 10, patch: { txHash: F.txHash } },
    );

  it("credits a unique amount-only match exactly once, then deduplicates", () => {
    const intent = submittedIntent("pay_1");
    const observation = fixtureCheckoutObservation();
    const decision = decidePrivateTopupCredit({
      intents: [intent],
      observation,
    });
    expect(decision).toMatchObject({
      action: "credit_once",
      intentId: "pay_1",
      creditReference: creditReferenceFor("pay_1", F.noteReferenceHash),
    });
    const [credited] = applyCreditDecision([intent], decision, {
      at: F.nowSeconds + 200,
    });
    expect(credited.status).toBe("credited");
    expect(credited.history.map((h) => h.to)).toEqual([
      "submitted",
      "note_detected",
      "reconciling",
      "credited",
    ]);
    // Same observation again: already credited, no state change.
    const duplicate = decidePrivateTopupCredit({
      intents: [credited],
      observation,
    });
    expect(duplicate.action).toBe("already_credited");
    expect(applyCreditDecision([credited], duplicate, { at: 1 })[0]).toBe(
      credited,
    );
    // Ledger view alone (intent not in set) also deduplicates by reference.
    const byLedger = decidePrivateTopupCredit({
      intents: [intent],
      observation,
      ledger: {
        creditedCreditReferences: [
          creditReferenceFor("pay_1", F.noteReferenceHash),
        ],
      },
    });
    expect(byLedger.action).toBe("already_credited");
  });

  it("sends amount-only ambiguity to manual review for every candidate", () => {
    const intents = [submittedIntent("pay_1"), submittedIntent("pay_2")];
    const decision = decidePrivateTopupCredit({
      intents,
      observation: fixtureCheckoutObservation(),
    });
    expect(decision).toMatchObject({
      action: "manual_review",
      reason: "ambiguous_amount_only_match",
      candidateIntentIds: ["pay_1", "pay_2"],
    });
    const parked = applyCreditDecision(intents, decision, {
      at: F.nowSeconds + 200,
    });
    expect(parked.map((i) => i.status)).toEqual([
      "manual_review",
      "manual_review",
    ]);
    expect(parked[0].manualReviewReason).toBe("ambiguous_amount_only_match");
  });

  it("uses an exact order commitment to disambiguate", () => {
    const otherCommitment = `0x${"12".repeat(32)}`;
    const intents = [
      submittedIntent("pay_1"),
      submittedIntent("pay_2", otherCommitment),
    ];
    const decision = decidePrivateTopupCredit({
      intents,
      observation: fixtureCheckoutObservation({
        orderCommitment: otherCommitment,
      }),
    });
    expect(decision).toMatchObject({ action: "credit_once", intentId: "pay_2" });
  });

  it("never falls back to amount-only when a commitment does not match", () => {
    const decision = decidePrivateTopupCredit({
      intents: [submittedIntent("pay_1")],
      observation: fixtureCheckoutObservation({
        orderCommitment: `0x${"99".repeat(32)}`,
      }),
    });
    expect(decision).toMatchObject({
      action: "manual_review",
      reason: "commitment_unmatched",
    });
  });

  it("does not auto-credit an expired match", () => {
    const intent = submittedIntent("pay_1");
    const decision = decidePrivateTopupCredit({
      intents: [intent],
      observation: fixtureCheckoutObservation({
        detectedAt: intent.expiresAt + 1,
      }),
    });
    expect(decision).toMatchObject({
      action: "manual_review",
      reason: "expired_match",
    });
  });

  it("rejects observations with no matching intent", () => {
    const decision = decidePrivateTopupCredit({
      intents: [submittedIntent("pay_1")],
      observation: fixtureCheckoutObservation({ amountAtomic: "999" }),
    });
    expect(decision).toMatchObject({
      action: "reject",
      reason: "no_matching_intent",
    });
  });

  it("parks a note already credited to another intent as a replay conflict", () => {
    const decision = decidePrivateTopupCredit({
      intents: [submittedIntent("pay_2")],
      observation: fixtureCheckoutObservation(),
      ledger: {
        creditedNoteReferenceHashes: [F.noteReferenceHash],
        creditedNoteByIntentId: { pay_1: F.noteReferenceHash },
      },
    });
    // pay_1 is not in the supplied set, but the ledger proves the note was
    // already consumed, so pay_2 must not be credited from it.
    expect(decision.action).toBe("already_credited");
    if (decision.action === "already_credited") {
      expect(decision.intentId).toBe("pay_1");
    }
    const conflict = decidePrivateTopupCredit({
      intents: [submittedIntent("pay_2")],
      observation: fixtureCheckoutObservation(),
      ledger: { creditedNoteReferenceHashes: [F.noteReferenceHash] },
    });
    expect(conflict).toMatchObject({
      action: "manual_review",
      reason: "note_already_credited_to_other_intent",
    });
  });
});
