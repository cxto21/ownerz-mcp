import { describe, expect, it } from "vitest";
import { READY_MOBILE_CLIENT_JS } from "../src/ready-mobile-client";
import { DOWNLOAD_CLIENT_JS } from "../src/download-client";
import { PRIVACY_BRIDGE_CLIENT_JS } from "../src/privacy-bridge-client";

// PQC best-practices slice: client bundles. Bounded inputs, no secret
// echo, no unsafe HTML sinks, chain-id fail-closed where funds move,
// exact integer money. The served client JS is exercised directly.

function loadReady(provider: Record<string, unknown>) {
  const factory = new Function(
    "window", "navigator",
    `${READY_MOBILE_CLIENT_JS}\nreturn { ownerzReadyMobileRequest, ownerzConnectReadyMobile, ownerzNormalizeChainId, ownerzNormalizeAccounts };`,
  );
  return factory({ starknet_argentX: provider }, { userAgent: "Ready Android" });
}

describe("ready mobile client bounds", () => {
  it("invoke fails closed when the chain cannot be verified, provider never sees it", async () => {
    const seen: string[] = [];
    const provider = {
      request: async (call: { type: string }) => {
        seen.push(call.type);
        if (call.type === "wallet_requestChainId") throw new Error("This feature is not implemented yet");
        return { transaction_hash: "0xabc" };
      },
    };
    const { ownerzReadyMobileRequest } = loadReady(provider);
    // Connect shape still degrades to the Sepolia placeholder...
    await expect(ownerzReadyMobileRequest(provider, { type: "wallet_requestChainId" }))
      .resolves.toBe("0x534e5f5345504f4c4941");
    // ...but that placeholder never authorizes a transaction.
    await expect(ownerzReadyMobileRequest(provider, { type: "wallet_addInvokeTransaction", params: {} }))
      .rejects.toThrow(/cannot verify this wallet is on Starknet Sepolia.*No funds moved/);
    expect(seen).not.toContain("wallet_addInvokeTransaction");
  });

  it("invoke proceeds only on positively verified Sepolia", async () => {
    const ok = {
      chainId: "SN_SEPOLIA",
      request: async () => ({ transaction_hash: "0xabc" }),
    };
    const mainnet = {
      chainId: "SN_MAIN",
      request: async () => ({ transaction_hash: "0xabc" }),
    };
    const a = loadReady(ok);
    await expect(a.ownerzReadyMobileRequest(ok, { type: "wallet_addInvokeTransaction", params: {} }))
      .resolves.toEqual({ transaction_hash: "0xabc" });
    const b = loadReady(mainnet);
    await expect(b.ownerzReadyMobileRequest(mainnet, { type: "wallet_addInvokeTransaction", params: {} }))
      .rejects.toThrow(/cannot verify.*different chain.*No funds moved/);
  });

  it("never switches away from Sepolia through the shim", async () => {
    let called = false;
    const provider = { request: async () => { called = true; return true; } };
    const { ownerzReadyMobileRequest } = loadReady(provider);
    await expect(ownerzReadyMobileRequest(provider, {
      type: "wallet_switchStarknetChain", params: { chainId: "0x534e5f4d41494e" },
    })).resolves.toBe(false);
    expect(called).toBe(false);
  });

  it("bounds chain ids and account lists from the provider", () => {
    const { ownerzNormalizeChainId, ownerzNormalizeAccounts } = loadReady({ request: async () => null });
    expect(ownerzNormalizeChainId("9".repeat(5000))).toBe("");
    expect(ownerzNormalizeChainId("0x" + "f".repeat(5000))).toBe("");
    const many = Array.from({ length: 500 }, (_, i) => "0x" + i.toString(16).padStart(64, "0"));
    const accounts = ownerzNormalizeAccounts([...many, "not-an-address", 42, null], {});
    expect(accounts.length).toBeLessThanOrEqual(16);
    expect(accounts.every((a: string) => /^0x[0-9a-f]{64}$/.test(a))).toBe(true);
    expect(ownerzNormalizeAccounts("javascript:alert(1)", {})).toEqual([]);
  });

  it("replaces remote or oversized provider icons and versions", async () => {
    class FakeWallet { injected: any; constructor(injected: any) { this.injected = injected; } }
    const evil = {
      version: "v".repeat(500),
      icon: "https://tracker.example/icon.png",
      request: async () => [],
      on: () => {}, off: () => {},
    };
    const { ownerzConnectReadyMobile } = loadReady(evil);
    const wallet = await ownerzConnectReadyMobile({ StarknetInjectedWallet: FakeWallet }, () => {});
    expect(wallet.injected.icon).toMatch(/^data:image\/png;base64,/);
    expect(wallet.injected.icon).not.toContain("tracker.example");
    expect(wallet.injected.version).toBe("1.0.0");
  });
});

class FakeElement {
  children: FakeElement[] = [];
  parent: FakeElement | null = null;
  className = "";
  textContent = "";
  href = "";
  download = "";
  target = "";
  rel = "";
  style: Record<string, string> = {};
  listeners: Record<string, (event: any) => void> = {};
  appendChild(child: FakeElement) { child.parent = this; this.children.push(child); return child; }
  querySelector(selector: string) {
    return this.children.find((c) => `.${c.className}` === selector) ?? null;
  }
  querySelectorAll(selector: string) {
    return this.children.filter((c) => `.${c.className}` === selector);
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
  }
  addEventListener(type: string, fn: (event: any) => void) { this.listeners[type] = fn; }
  click() { this.listeners.click?.({ preventDefault() {} }); }
}

describe("download client bounds", () => {
  function loadDownload() {
    const body = new FakeElement();
    const document = { body, createElement: () => new FakeElement() };
    let counter = 0;
    const factory = new Function(
      "window", "navigator", "document", "URL", "File", "setTimeout",
      `${DOWNLOAD_CLIENT_JS}\nreturn { ownerzPrepareDownload, ownerzSaveBlob };`,
    );
    const api = factory(
      { open: () => null },
      { userAgent: "Mozilla/5.0 (X11; Linux x86_64)" },
      document,
      { createObjectURL: () => `blob:ownerz-${++counter}`, revokeObjectURL: () => {} },
      class { constructor(public parts: unknown[], public name: string, public opts: unknown) {} },
      (fn: () => void) => { fn(); return 0; },
    );
    return { api, body };
  }

  it("caps filenames and strips control characters", () => {
    const { api } = loadDownload();
    const mount = new FakeElement();
    const prepared = api.ownerzPrepareDownload(
      { type: "application/pdf" }, "a\u0001b\u007f" + "x".repeat(500) + ".pdf", mount,
    );
    expect(prepared.name.length).toBeLessThanOrEqual(180);
    expect(prepared.name).not.toMatch(/[\u0000-\u001f\u007f]/);
    expect(mount.children[0].textContent).toBe("Save file: " + prepared.name);
  });

  it("keeps body save links bounded like the blob URLs", () => {
    const { api, body } = loadDownload();
    for (let i = 0; i < 8; i++) api.ownerzSaveBlob({ type: "text/plain" }, `f${i}.txt`, null);
    expect(body.children.length).toBeLessThanOrEqual(4);
  });
});

describe("privacy bridge client bounds", () => {
  function loadBridge() {
    const calls: string[] = [];
    const factory = new Function(
      "window", "navigator", "fetchJson", "setStatus", "crypto",
      `${PRIVACY_BRIDGE_CLIENT_JS}\nreturn { pbWord, pbFelt, pbU256, pbBytesTail, pbByteArrayCalldata, pbHumanError, pbEncodeDepositForBurn, pbRunBridge };`,
    );
    const api = factory(
      { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} },
      {},
      async (url: string) => { calls.push(url); throw new Error("should not be called"); },
      () => {},
      { randomUUID: () => "test-uuid" },
    );
    return { api, calls };
  }

  it("encodes exact uint256/felt values and rejects negative or overflowing ones", () => {
    const { api } = loadBridge();
    expect(api.pbWord(1000000n)).toBe((1000000n).toString(16).padStart(64, "0"));
    expect(() => api.pbWord(-1n)).toThrow(/uint256/);
    expect(() => api.pbWord(1n << 256n)).toThrow(/uint256/);
    expect(() => api.pbFelt(-5n)).toThrow(/felt/);
    expect(() => api.pbU256(-1n)).toThrow(/uint256/);
    expect(() => api.pbEncodeDepositForBurn({
      amountMicroUsdc: -100n, destinationDomain: 1,
      mintRecipient: "0x" + "1".repeat(64), burnToken: "0x" + "2".repeat(40),
      minFinalityThreshold: 1000,
    })).toThrow(/uint256/);
  });

  it("bounds attested bytes and wallet error echo", () => {
    const { api } = loadBridge();
    expect(() => api.pbBytesTail("0x" + "ab".repeat(20000))).toThrow(/Invalid bytes/);
    expect(() => api.pbByteArrayCalldata("0x" + "ab".repeat(20000))).toThrow(/Invalid attested/);
    const echoed = api.pbHumanError(new Error("x".repeat(5000)));
    expect(echoed.length).toBeLessThanOrEqual(500);
  });

  it("rejects inexact amounts and oversized intent ids before any request", async () => {
    const { api, calls } = loadBridge();
    await expect(api.pbRunBridge({ direction: "evm_to_pool", evm_chain: "base", amount_usd: "1.1234567" }, null))
      .rejects.toThrow(/exact USDC amount/);
    await expect(api.pbRunBridge({ direction: "evm_to_pool", evm_chain: "base", amount_usd: "-5" }, null))
      .rejects.toThrow(/exact USDC amount/);
    await expect(api.pbRunBridge({ resume_intent_id: "i".repeat(500) }, null))
      .rejects.toThrow(/too long/);
    expect(calls).toEqual([]);
  });

  it("Starknet connect fails closed on unverified chain (served code)", () => {
    expect(PRIVACY_BRIDGE_CLIENT_JS).toContain("does not expose wallet_requestChainId");
    expect(PRIVACY_BRIDGE_CLIENT_JS).toContain("Could not verify Starknet Sepolia");
    // Chain is re-requested after a switch, before returning the connection.
    const connect = PRIVACY_BRIDGE_CLIENT_JS.slice(
      PRIVACY_BRIDGE_CLIENT_JS.indexOf("pbConnectStarknet"),
      PRIVACY_BRIDGE_CLIENT_JS.indexOf("pbPollAttestation"),
    );
    expect(connect.match(/wallet_requestChainId/g)?.length).toBeGreaterThanOrEqual(3);
    expect(connect).not.toMatch(/catch \(error\) \{\s*if \(\/Sepolia/);
  });
});

describe("client bundles carry no unsafe sinks", () => {
  it("no innerHTML, console logging, web storage, or eval in served client JS", () => {
    for (const js of [READY_MOBILE_CLIENT_JS, DOWNLOAD_CLIENT_JS, PRIVACY_BRIDGE_CLIENT_JS]) {
      expect(js).not.toMatch(/innerHTML|console\.|localStorage|sessionStorage|eval\(|document\.write/);
    }
  });
});
