import { describe, expect, it } from "vitest";
import { payPage, PRIVATE_PAY_JS } from "../src/payment-links";
import { unlockPage } from "../src/paid-file-unlock";

// The private-pay client flow shared by /pay/<id> and /unlock/<id> must
// preflight shielded balance + pool fee and turn raw wallet codes such as
// INSUFFICIENT_PRIVATE_BALANCE into human shield guidance, exactly like
// the top-up flow. These tests execute the shipped client JS with a fake
// wallet account; no RPC, no funds.
const USDC = "0x0512feac6339ff7889822cb5aa2a86c848e9d392bb0e3e237c008674feed8343";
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

function fakeAccount(shieldedUsdc: bigint, shieldedStrk: bigint, invoke?: () => Promise<unknown>) {
  const calls: string[] = [];
  return {
    calls,
    async strk20Balances(tokens: string[]) {
      calls.push("balances");
      return tokens.map((token) => ({
        token,
        balance: (BigInt(token) === BigInt(USDC) ? shieldedUsdc : shieldedStrk).toString(),
      }));
    },
    async strk20InvokeTransaction(actions: unknown) {
      calls.push(`invoke:${JSON.stringify(actions)}`);
      if (invoke) return invoke();
      return { transaction_hash: "0xabc" };
    },
  };
}

describe("private pay preflight (pay link + paid file unlock)", () => {
  it("stops before invoke when shielded amount is insufficient, with shield guidance", async () => {
    const { invokePrivatePayment } = loadClient();
    const acct = fakeAccount(0n, 48n * 10n ** 18n);
    const said: string[] = [];
    await expect(invokePrivatePayment(acct, intent(), (t) => said.push(t)))
      .rejects.toThrow(/Not enough shielded USDC: you have 0 USDC shielded, need 5 USDC/);
    await expect(invokePrivatePayment(acct, intent(), () => {}))
      .rejects.toThrow(/Shield USDC Sepolia in Ready.*wait about 10 blocks.*Public balance does not count.*No funds moved/);
    expect(acct.calls.filter((c) => c.startsWith("invoke"))).toEqual([]);
  });

  it("stops before invoke when shielded STRK cannot cover the 2 STRK pool fee", async () => {
    const { invokePrivatePayment } = loadClient();
    const acct = fakeAccount(10_000_000n, 1n * 10n ** 18n);
    await expect(invokePrivatePayment(acct, intent(), () => {}))
      .rejects.toThrow(/pool fee.*2 STRK from shielded STRK.*Shield at least 2 STRK/);
    expect(acct.calls.filter((c) => c.startsWith("invoke"))).toEqual([]);
  });

  it("STRK payment needs amount plus pool fee shielded", async () => {
    const { invokePrivatePayment } = loadClient();
    const acct = fakeAccount(0n, 101n * 10n ** 18n);
    await expect(invokePrivatePayment(acct, intent("STRK"), () => {}))
      .rejects.toThrow(/needs that amount plus the 2 STRK pool fee shielded/);
    expect(acct.calls.filter((c) => c.startsWith("invoke"))).toEqual([]);
  });

  it("invokes only after preflight passes and returns the tx hash", async () => {
    const { invokePrivatePayment } = loadClient();
    const acct = fakeAccount(10_000_000n, 48n * 10n ** 18n);
    const said: string[] = [];
    const tx = await invokePrivatePayment(acct, intent(), (t) => said.push(t));
    expect(tx).toBe("0xabc");
    expect(acct.calls[0]).toBe("balances");
    expect(acct.calls.some((c) => c.startsWith("invoke"))).toBe(true);
    expect(said.join(" ")).toContain("Shielded balance OK");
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
    const unlock = unlockPage({
      unlock_id: `unlock_${"b".repeat(32)}`, url: "https://ownerz.example/unlock/x",
      title: "File", description: null, amount_display: "5 USDC", allowed_modes: "both",
      status: "active", plaintext_size: 1024, recipient: "0x1234...abcd",
      expires_at: Math.floor(Date.now() / 1000) + 3600, crypto: "crypto", escrow_note: "escrow",
    } as never);
    expect(unlock).toContain("preflightPrivatePayment");
    expect(unlock).toContain("invokePrivatePayment");
    expect(unlock).toContain("Reusing your pending");
    expect(STRK).toContain("4718f5a");
  });
});
