import { describe, expect, it } from "vitest";
import { payPage, PRIVATE_PAY_JS } from "../src/payment-links";
import { unlockPage } from "../src/paid-file-unlock";

// The private-pay client flow shared by /pay/<id> and /unlock/<id> must
// never read the shielded balance. Where the wallet supports it, a
// simulate dry-run checks the payment shape (amount plus pool fee)
// before proving, and raw wallet codes such as
// INSUFFICIENT_PRIVATE_BALANCE become human shield guidance, exactly
// like the top-up flow. These tests execute the shipped client JS with
// a fake wallet account; no RPC, no funds.
const STRK = "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";

function loadClient() {
  const factory = new Function(
    `${PRIVATE_PAY_JS}; return { preflightPrivatePayment, invokePrivatePayment, humanPrivatePayError };`,
  );
  return factory() as {
    preflightPrivatePayment: (acct: unknown, intent: unknown, say: (t: string) => void) => Promise<void>;
    invokePrivatePayment: (acct: unknown, intent: unknown, say: (t: string) => void) => Promise<string>;
    humanPrivatePayError: (e: unknown, intent?: unknown) => string;
  };
}

function intent(currency: "USDC" | "STRK" = "USDC") {
  return {
    currency,
    amount_display: currency === "USDC" ? "5 USDC" : "100 STRK",
    amount_atomic: currency === "USDC" ? "5000000" : "100000000000000000000",
    shielded_required_atomic: currency === "USDC" ? "5000001" : "100000000000000000001",
    pool_fee_strk_atomic: "2000000000000000000",
    wallet_api_actions: [{ type: "withdraw" }],
    expires_at: Math.floor(Date.now() / 1000) + 3600,
  };
}

const insufficient = () => Object.assign(
  new Error("An error occurred (INSUFFICIENT_PRIVATE_BALANCE)"),
  { code: "INSUFFICIENT_PRIVATE_BALANCE" },
);

// Fake wallet: the simulate dry-run is the only preflight read. A
// shielded-balance read records a call so tests can prove it never
// happens, and invoke records the actions it was asked to submit.
function fakeAccount(options: { prepareError?: unknown; withPrepare?: boolean } = {}) {
  const calls: string[] = [];
  const account: Record<string, unknown> = {
    calls,
    async strk20Balances() {
      calls.push("balances");
      throw new Error("shielded balance must never be read");
    },
    async strk20InvokeTransaction(actions: unknown) {
      calls.push(`invoke:${JSON.stringify(actions)}`);
      return { transaction_hash: "0xabc" };
    },
  };
  if (options.withPrepare !== false) {
    account.strk20PrepareInvoke = async (actions: unknown, simulate: unknown) => {
      calls.push(`prepare:${String(simulate)}:${JSON.stringify(actions)}`);
      if (options.prepareError) throw options.prepareError;
      return {};
    };
  }
  return account as typeof account & { calls: string[] };
}

describe("private pay preflight (pay link + paid file unlock)", () => {
  it("stops before invoke when shielded amount is insufficient, with shield guidance", async () => {
    const { invokePrivatePayment } = loadClient();
    const acct = fakeAccount({ prepareError: insufficient() });
    const said: string[] = [];
    await expect(invokePrivatePayment(acct, intent(), (t) => said.push(t)))
      .rejects.toThrow(/Not enough shielded USDC.*5 USDC/);
    await expect(invokePrivatePayment(acct, intent(), () => {}))
      .rejects.toThrow(/Shield USDC Sepolia in Ready.*wait about 10 blocks.*Public balance does not count.*No funds moved/);
    expect(said.join(" ")).toContain("does not read your shielded balance");
    expect(acct.calls.filter((c) => c.startsWith("prepare:true"))).toHaveLength(2);
    expect(acct.calls.filter((c) => c.startsWith("invoke"))).toEqual([]);
    expect(acct.calls).not.toContain("balances");
  });

  it("stops before invoke when shielded STRK cannot cover the 2 STRK pool fee", async () => {
    const { invokePrivatePayment } = loadClient();
    // The wallet reports one insufficiency code for amount and fee, so
    // the guidance must name both legs: shield the amount, plus the
    // 2 STRK pool fee from shielded STRK.
    const acct = fakeAccount({ prepareError: insufficient() });
    await expect(invokePrivatePayment(acct, intent(), () => {}))
      .rejects.toThrow(/Shield USDC Sepolia in Ready.*plus 2 STRK shielded for the pool fee/);
    expect(acct.calls.filter((c) => c.startsWith("invoke"))).toEqual([]);
    expect(acct.calls).not.toContain("balances");
  });

  it("STRK payment needs amount plus pool fee shielded", async () => {
    const { invokePrivatePayment } = loadClient();
    const acct = fakeAccount({ prepareError: insufficient() });
    await expect(invokePrivatePayment(acct, intent("STRK"), () => {}))
      .rejects.toThrow(/Not enough shielded STRK.*100 STRK.*plus 2 STRK shielded for the pool fee/);
    expect(acct.calls.filter((c) => c.startsWith("invoke"))).toEqual([]);
    expect(acct.calls).not.toContain("balances");
  });

  it("invokes only after preflight passes and returns the tx hash", async () => {
    const { invokePrivatePayment } = loadClient();
    const acct = fakeAccount();
    const said: string[] = [];
    const tx = await invokePrivatePayment(acct, intent(), (t) => said.push(t));
    expect(tx).toBe("0xabc");
    expect(acct.calls[0]).toBe('prepare:true:[{"type":"withdraw"}]');
    expect(acct.calls[1]).toBe('invoke:[{"type":"withdraw"}]');
    expect(acct.calls).not.toContain("balances");
    expect(said.join(" ")).toContain("does not read your shielded balance");
    expect(said.join(" ")).toContain("Checking the private payment shape");
    // A wallet without the simulate dry-run still gets the shield
    // guidance up front, and the wallet checks funds at signing.
    const bare = fakeAccount({ withPrepare: false });
    const bareSaid: string[] = [];
    expect(await invokePrivatePayment(bare, intent(), (t) => bareSaid.push(t))).toBe("0xabc");
    expect(bareSaid.join(" ")).toContain("shielded plus the pool fee in shielded STRK");
    expect(bare.calls).not.toContain("balances");
  });

  it("humanizes a raw INSUFFICIENT_PRIVATE_BALANCE wallet error", () => {
    const { humanPrivatePayError } = loadClient();
    const text = humanPrivatePayError(
      { code: "INSUFFICIENT_PRIVATE_BALANCE", message: "An error occurred (INSUFFICIENT_PRIVATE_BALANCE)" },
      intent(),
    );
    expect(text).toContain("Not enough shielded USDC");
    expect(text).toContain("Shield USDC Sepolia in Ready");
    expect(text).toContain("No funds moved");
    expect(text).not.toContain("An error occurred");
  });

  it("both pages ship the shared preflight and reuse a pending intent on retry", () => {
    const link = {
      payment_link_id: `plink_${"a".repeat(32)}`, url: "https://ownerz.example/pay/x",
      amount_display: "5 USDC", allowed_modes: "both", note: null, status: "active",
      recipient: "0x1234...abcd", expires_at: Math.floor(Date.now() / 1000) + 3600,
      escrow_note: "escrow",
    };
    const pay = payPage(link as never, "https://ownerz.example");
    expect(pay).toContain("preflightPrivatePayment");
    expect(pay).toContain("invokePrivatePayment");
    expect(pay).toContain("Reusing your pending");
    expect(pay).not.toContain("strk20Balances");
    const unlock = unlockPage({
      unlock_id: `unlock_${"b".repeat(32)}`, url: "https://ownerz.example/unlock/x",
      title: "File", description: null, amount_display: "5 USDC", allowed_modes: "both",
      status: "active", plaintext_size: 1024, recipient: "0x1234...abcd",
      expires_at: Math.floor(Date.now() / 1000) + 3600, crypto: "crypto", escrow_note: "escrow",
    } as never);
    expect(unlock).toContain("preflightPrivatePayment");
    expect(unlock).toContain("invokePrivatePayment");
    expect(unlock).toContain("Reusing your pending");
    expect(unlock).not.toContain("strk20Balances");
    expect(STRK).toContain("4718f5a");
  });
});
