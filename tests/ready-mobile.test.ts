import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { homePage } from "../src/web";
import { appPage } from "../src/app-page";
// Home/trade clients ship as KV assets (/assets/home.js, /assets/trade.js).
const HOME_CLIENT_JS = readFileSync(new URL("../src/home-client.js", import.meta.url), "utf8");
const TRADE_CLIENT_JS = readFileSync(new URL("../src/trade-client.js", import.meta.url), "utf8");
import {
  READY_MOBILE_CLIENT_JS,
  READY_MOBILE_GUIDANCE,
  READY_MOBILE_STRK20_LABEL,
  READY_MOBILE_WALLET_NAME,
} from "../src/ready-mobile-client";
// App/channel clients ship as KV assets (/assets/app.js, /assets/channel.js);
// surface assertions cover page HTML plus the client that runs on it.
const APP_CLIENT_JS = readFileSync(new URL("../src/app-client.js", import.meta.url), "utf8");
const CHANNEL_CLIENT_JS = readFileSync(new URL("../src/channel-client.js", import.meta.url), "utf8");


describe("Ready mobile linking (no WalletConnect)", () => {
  it("offers Ready mobile in-app on home and /app, keeping desktop injected", () => {
    const home = homePage("https://ownerz.example") + HOME_CLIENT_JS;
    expect(home).toContain(READY_MOBILE_WALLET_NAME);
    expect(home).toContain("ownerzConnectReadyMobile");
    expect(home).toContain("Desktop: Ready/Xverse extension");
    expect(home).toContain("inside the Ready app browser");
    const app = appPage("https://ownerz.example") + APP_CLIENT_JS;
    expect(app).toContain(READY_MOBILE_WALLET_NAME);
    expect(app).toContain("ownerzConnectReadyMobile");
  });

  it("wraps the injected in-app provider and guides honestly outside it", () => {
    expect(READY_MOBILE_CLIENT_JS).toContain("window.starknet_argentX");
    expect(READY_MOBILE_CLIENT_JS).toContain("ownerzIsReadyInAppBrowser");
    expect(READY_MOBILE_GUIDANCE).toContain("inside the Ready app browser");
    expect(READY_MOBILE_GUIDANCE).toContain("QR pairing is not offered");
  });

  it("labels the STRK20 boundary honestly and guards the private path", () => {
    expect(READY_MOBILE_STRK20_LABEL).toContain("STRK20 Wallet API");
    expect(READY_MOBILE_STRK20_LABEL).toContain("No QR pairing is offered");
    const home = homePage("https://ownerz.example") + HOME_CLIENT_JS;
    expect(home).toContain("__ownerzMobileInApp");
    expect(home).toContain("STRK20_UNSUPPORTED");
  });

  // Reproduces the 2026-12-21 real-device failure: Ready X mobile shows
  // the connect sheet and approves wallet_requestAccounts, then answers
  // wallet_requestChainId (the next call in the wallet-standard connect
  // sequence) with "This feature is not implemented yet". The approved
  // account must survive that instead of the connect dying.
  it("connects when the mobile provider does not implement wallet_requestChainId", async () => {
    const address = "0x05db7a0d559d01406df3a80a78d3c1d38119aad459880740f68d09aa67c1ed60";
    const calls: string[] = [];
    const provider = {
      version: "1.0.0",
      request: async (call: { type: string; params?: { silent_mode?: boolean } }) => {
        calls.push(call.type);
        if (call.type === "wallet_requestAccounts") return [address];
        throw new Error("This feature is not implemented yet");
      },
      on: () => { throw new Error("This feature is not implemented yet"); },
      off: () => {},
    };
    // Minimal stand-in for StarknetInjectedWallet's standard:connect:
    // requestAccounts, then requestChainId to build the account.
    class FakeInjectedWallet {
      injected: any;
      account: any = null;
      constructor(injected: any) {
        this.injected = injected;
        this.injected.on("accountsChanged", () => {});
        this.injected.on("networkChanged", () => {});
      }
      get name() { return this.injected.name; }
      get accounts() { return this.account ? [this.account] : []; }
      async connect() {
        const accounts = await this.injected.request({ type: "wallet_requestAccounts", params: { silent_mode: false } });
        const chainId = await this.injected.request({ type: "wallet_requestChainId" });
        if (!/^0x[0-9a-f]+$/i.test(chainId)) throw new Error(`Invalid Starknet chain id: ${chainId}`);
        this.account = { address: accounts[0], chain: `starknet:${chainId}` };
        return { accounts: this.accounts };
      }
    }
    const factory = new Function(
      "window", "navigator",
      `${READY_MOBILE_CLIENT_JS}\nreturn { ownerzConnectReadyMobile, ownerzReadyMobileRequest };`,
    );
    const fakeWindow: any = { starknet_argentX: provider };
    const { ownerzConnectReadyMobile, ownerzReadyMobileRequest } = factory(fakeWindow, { userAgent: "Ready Android" });
    const wallet = await ownerzConnectReadyMobile({ StarknetInjectedWallet: FakeInjectedWallet }, () => {});
    const { accounts } = await wallet.connect();
    expect(accounts[0].address).toBe(address);
    expect(accounts[0].chain).toBe("starknet:0x534e5f5345504f4c4941");
    expect(calls).toEqual(["wallet_requestAccounts", "wallet_requestChainId"]);
    // Chain switch degrades to false; silent account probe stays silent.
    await expect(ownerzReadyMobileRequest(provider, { type: "wallet_switchStarknetChain", params: { chainId: "0x534e5f5345504f4c4941" } })).resolves.toBe(false);
    await expect(ownerzReadyMobileRequest({ ...provider, selectedAddress: address, request: async () => { throw new Error("not implemented"); } }, { type: "wallet_requestAccounts", params: { silent_mode: true } })).resolves.toEqual([address]);
    // Signing cannot be faked: clear desktop-extension guidance.
    await expect(ownerzReadyMobileRequest(provider, { type: "wallet_signTypedData", params: {} }))
      .rejects.toThrow(/does not implement SNIP-12 signing.*desktop extension.*No funds moved/);
    // Fund-moving calls fail closed first when Sepolia cannot be verified.
    await expect(ownerzReadyMobileRequest(provider, { type: "wallet_addInvokeTransaction", params: {} }))
      .rejects.toThrow(/cannot verify this wallet is on Starknet Sepolia.*No funds moved/);
    // A provider-reported mainnet chain is preserved, never masked as Sepolia.
    const mainnetProvider = { chainId: "SN_MAIN", request: async () => { throw new Error("This feature is not implemented yet"); } };
    await expect(ownerzReadyMobileRequest(mainnetProvider, { type: "wallet_requestChainId" })).resolves.toBe("0x534e5f4d41494e");
    // Non-not-implemented errors still propagate untouched.
    const refusing = { request: async () => { throw new Error("USER_REFUSED"); } };
    await expect(ownerzReadyMobileRequest(refusing, { type: "wallet_requestChainId" })).rejects.toThrow("USER_REFUSED");
  });

  it("ships no starknetkit/Reown/WalletConnect/Cartridge dependency", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    for (const name of Object.keys(deps)) {
      expect(name).not.toMatch(/starknetkit|walletconnect|reown|cartridge/i);
    }
    const lock = readFileSync("package-lock.json", "utf8");
    expect(lock).not.toMatch(/node_modules\/(starknetkit|@walletconnect|@reown|@cartridge)\//);
    expect(READY_MOBILE_CLIENT_JS).not.toMatch(/walletconnect|starknetkit/i);
  });
});
