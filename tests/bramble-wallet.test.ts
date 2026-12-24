import { describe, expect, it } from "vitest";
import { homePage } from "../src/web";
import { appPage } from "../src/app-page";
import { BRAMBLE_CLIENT_JS, BRAMBLE_DESKTOP_LABEL } from "../src/bramble-client";
import { normalizeSignature } from "../src/wallet";
import { readFileSync } from "node:fs";
// Home/trade clients ship as KV assets (/assets/home.js, /assets/trade.js).
const HOME_CLIENT_JS = readFileSync(new URL("../src/home-client.js", import.meta.url), "utf8");
const TRADE_CLIENT_JS = readFileSync(new URL("../src/trade-client.js", import.meta.url), "utf8");
// App/channel clients ship as KV assets (/assets/app.js, /assets/channel.js);
// surface assertions cover page HTML plus the client that runs on it.
const APP_CLIENT_JS = readFileSync(new URL("../src/app-client.js", import.meta.url), "utf8");
const CHANNEL_CLIENT_JS = readFileSync(new URL("../src/channel-client.js", import.meta.url), "utf8");

function loadBramble(fakeWindow: any) {
  const factory = new Function(
    "window",
    `${BRAMBLE_CLIENT_JS}\nreturn { ownerzIsBramble, ownerzWalletDisplayName, ownerzSortWallets, ownerzBrambleRequest, ownerzWrapBrambleProvider, ownerzBrambleWallet, ownerzMergeBramble };`,
  );
  return factory(fakeWindow);
}

class FakeInjectedWallet {
  injected: any;
  constructor(injected: any) { this.injected = injected; }
  get name() { return this.injected.name; }
  get id() { return this.injected.id; }
}

describe("Bramble wallet compatibility (desktop, Ready stays primary)", () => {
  it("labels Bramble explicitly and keeps Ready first in the selector", () => {
    const api = loadBramble({});
    expect(api.ownerzIsBramble("starknet_bramble", {})).toBe(true);
    expect(api.ownerzIsBramble("starknet_argentX", { id: "bramble" })).toBe(true);
    expect(api.ownerzWalletDisplayName("starknet_bramble", {})).toBe(BRAMBLE_DESKTOP_LABEL);
    expect(api.ownerzWalletDisplayName("starknet_argentX", {})).toBe("Ready");
    const sorted = api.ownerzSortWallets([
      { name: "Bramble (desktop)" }, { name: "Xverse" }, { name: "Ready" },
    ]);
    expect(sorted.map((w: any) => w.name)).toEqual(["Ready", "Bramble (desktop)", "Xverse"]);
    const home = homePage("https://ownerz.example") + HOME_CLIENT_JS;
    expect(home).toContain("Bramble (desktop)");
    expect(home).toContain("starknet#initialized");
    expect(home).toContain("Desktop: Ready/Xverse extension (proven) or Bramble (desktop)");
    const app = appPage("https://ownerz.example") + APP_CLIENT_JS;
    expect(app).toContain("Bramble (desktop)");
    expect(app).toContain("starknet#initialized");
  });

  it("detects late injection without prompting during discovery", () => {
    const calls: string[] = [];
    const fakeWindow: any = {};
    const api = loadBramble(fakeWindow);
    expect(api.ownerzBrambleWallet({ StarknetInjectedWallet: FakeInjectedWallet })).toBeNull();
    // Bramble injects late and announces starknet#initialized.
    fakeWindow.starknet_bramble = {
      version: "1.0.0",
      request: async (call: any) => { calls.push(call.type); return ["0xabc"]; },
      on: () => {}, off: () => {},
    };
    const merged = api.ownerzMergeBramble(
      { StarknetInjectedWallet: FakeInjectedWallet },
      [{ name: "Ready", id: "argentX" }],
    );
    expect(merged.map((w: any) => w.name)).toEqual(["Ready", "Bramble (desktop)"]);
    expect(merged[1].__ownerzBramble).toBe(true);
    expect(calls).toEqual([]); // discovery never prompts
  });

  it("connects and signs with exact params; chain mismatch fails before the wallet", async () => {
    const seen: any[] = [];
    const provider = {
      request: async (call: any) => {
        seen.push(call);
        if (call.type === "wallet_requestAccounts") return ["0xABC"];
        if (call.type === "wallet_signTypedData") return ["0x1", "0x2"];
        throw new Error("unexpected");
      },
    };
    const api = loadBramble({});
    const wrapped = api.ownerzWrapBrambleProvider(provider);
    await expect(wrapped.request({ type: "wallet_requestAccounts", params: { silent_mode: false } }))
      .resolves.toEqual(["0xABC"]);
    const typedData = { domain: { name: "Ownerz", chainId: "SN_SEPOLIA" }, message: {} };
    await expect(wrapped.request({ type: "wallet_signTypedData", params: { typedData } }))
      .resolves.toEqual(["0x1", "0x2"]);
    expect(seen[1].params.typedData).toBe(typedData);
    await expect(wrapped.request({
      type: "wallet_signTypedData",
      params: { typedData: { domain: { chainId: "SN_MAIN" } } },
    })).rejects.toThrow(/not for Starknet Sepolia.*No funds moved/);
    expect(seen).toHaveLength(2); // mismatch never reached the wallet
  });

  it("sanitizes invoke: plain calldata, lowercase addresses, no fee/paymaster, batch cap", async () => {
    const seen: any[] = [];
    const provider = { request: async (call: any) => { seen.push(call); return { transaction_hash: "0x1" }; } };
    const api = loadBramble({});
    const wrapped = api.ownerzWrapBrambleProvider(provider);
    await wrapped.request({
      type: "wallet_addInvokeTransaction",
      params: {
        maxFee: "0x10",
        paymasterDetails: { sponsored: true },
        calls: [{
          contractAddress: "0xABCDEF",
          entrypoint: "approve",
          calldata: { __compiled__: true, 0: "0xDEF", 1: 5n, 2: ["0x1", 2] },
          fee: "0x1",
        }],
      },
    });
    // Wallet RPC Call shape is snake_case; camelCase raw is rejected
    // with INVALID_REQUEST_PAYLOAD.
    expect(seen[0].params).toEqual({
      calls: [{ contract_address: "0xabcdef", entry_point: "approve", calldata: ["0xdef", "0x5", "0x1", "0x2"] }],
    });
    // Snake_case input (what starknet.js execute sends) round-trips.
    await wrapped.request({
      type: "wallet_addInvokeTransaction",
      params: { calls: [{ contract_address: "0xABC", entry_point: "set_helper", calldata: ["0xDEF"] }] },
    });
    expect(seen[1].params).toEqual({
      calls: [{ contract_address: "0xabc", entry_point: "set_helper", calldata: ["0xdef"] }],
    });
    const big = Array.from({ length: 17 }, () => ({
      contractAddress: "0x1", entrypoint: "pay", calldata: [],
    }));
    await expect(wrapped.request({ type: "wallet_addInvokeTransaction", params: { calls: big } }))
      .rejects.toThrow(/at most 16 calls.*No funds moved/);
    expect(seen).toHaveLength(2);
  });

  it("never calls wallet_disconnect and caps pending requests at 5", async () => {
    const calls: string[] = [];
    let release: (() => void) | undefined;
    const provider = {
      request: (call: any) => {
        calls.push(call.type);
        return new Promise((resolve) => { release = () => resolve("ok"); });
      },
    };
    const api = loadBramble({});
    const wrapped = api.ownerzWrapBrambleProvider(provider);
    await expect(wrapped.request({ type: "wallet_disconnect" })).resolves.toBe(false);
    expect(calls).toEqual([]);
    const hanging = Array.from({ length: 5 }, () =>
      wrapped.request({ type: "wallet_requestChainId" }).catch(() => "err"));
    await expect(wrapped.request({ type: "wallet_requestChainId" }))
      .rejects.toThrow(/5 pending requests.*No funds moved/);
    expect(calls).toHaveLength(5);
    // Drain: each release resolves the most recent waiter; loop until settled.
    for (let i = 0; i < 10; i++) { release?.(); await Promise.resolve(); }
    await Promise.race([Promise.all(hanging), new Promise((r) => setTimeout(r, 200))]);
  });

  it("accepts Bramble/OZ [r,s] and Argent-prefixed SNIP-12 signatures server-side", () => {
    expect(normalizeSignature(["0x1", "0x2"])).toEqual(["0x1", "0x2"]);
    expect(normalizeSignature({ r: "0x1", s: "0x2" })).toEqual(["0x1", "0x2"]);
    // Argent/Ready smart-account shape: signer prefix plus nested parts.
    expect(normalizeSignature(["0x3", ["0x1", "0x2"]])).toEqual(["0x3", "0x1", "0x2"]);
    expect(normalizeSignature({ signature: ["0x1", "0x2"] })).toEqual(["0x1", "0x2"]);
  });
});
