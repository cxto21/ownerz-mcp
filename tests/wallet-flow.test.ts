import { describe, expect, it } from "vitest";
import { homePage } from "../src/web";
import { normalizeSignature } from "../src/wallet";

describe("wallet connect/sign flow", () => {
  const html = homePage("https://ownerz.example", "sitekey", { paymentsEnabled: true, checkoutContractAddress: "0x123", strk20HelperAddress: "0x456" });
  it("has valid inline script syntax", () => {
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts) expect(() => new Function(script)).not.toThrow();
  });
  it("does not let detection overwrite an in-progress approval", () => {
    expect(html).toContain("if (wallets.length && !flowBusy && !issuedKey)");
    expect(html).toContain("Wallet flow already in progress");
    expect(html).toContain("This approval only connects the site");
    expect(html).toContain("now sign the Ownerz challenge in Ready");
  });
  it("uses fresh single-use Turnstile tokens and visible diagnostics", () => {
    expect(html).toContain("freshTurnstileToken");
    expect(html).toContain("window.turnstile.reset()");
    expect(html).toContain("walletDiagnostics");
    expect(html).toContain("no seed, private key, signature, or API key");
  });
  it("checks Sepolia and times out wallet approvals", () => {
    expect(html).toContain("wallet_switchStarknetChain");
    expect(html).toContain("0x534e5f5345504f4c4941");
    expect(html).toContain("Signature timed out");
  });
});

describe("resilient connect after approval", () => {
  it("proceeds when standard connect hangs but approved address appears", async () => {
    const html = homePage("https://ownerz.example", "sitekey", {});
    const fn = html.match(/async function connectResilient[\s\S]*?\n}\n/)?.[0];
    expect(fn).toBeTruthy();
    const raw: any = { selectedAddress: "", request: async () => [] };
    setTimeout(() => { raw.selectedAddress = "0xabc123"; }, 300);
    class FakeAccount { address: string; constructor(opts: any) { this.address = opts.address; } }
    const starknet = { WalletAccountV6: Object.assign(FakeAccount, { connect: () => new Promise(() => {}) }) };
    const wallet: any = { name: "Ready", accounts: [], __ownerzRaw: raw, features: {} };
    const run = new Function("diag", "errorText", "status", fn + "; return connectResilient;")(
      () => {}, (e: any) => String(e?.message || e), { textContent: "" });
    const account = await run(wallet, starknet, {});
    expect(account.address).toBe("0xabc123");
  });
  it("keeps injected wallet identity stable and polls approved address", () => {
    const html = homePage("https://ownerz.example", "sitekey", {});
    expect(html).toContain("injectedWalletCache");
    expect(html).toContain("connect_address_seen");
    expect(html).toContain("connect_silent_probe");
    expect(html).toContain("polling for the approved account");
  });
});

describe("signature normalization", () => {
  it("accepts hex, decimal, bigint and number felt arrays", () => {
    expect(normalizeSignature(["0x0A", "11", 12n, 13])).toEqual(["0xa", "0xb", "0xc", "0xd"]);
  });
  it("accepts { r, s } and wrappers", () => {
    expect(normalizeSignature({ r: "0x1", s: "2" })).toEqual(["0x1", "0x2"]);
    expect(normalizeSignature({ signature: ["0x3", "4"] })).toEqual(["0x3", "0x4"]);
    expect(normalizeSignature({ result: { signature: [5n, "0x6"] } })).toEqual(["0x5", "0x6"]);
  });
  it("accepts a 9-part numeric-key object like Ready smart accounts", () => {
    const nine = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [String(i), String(i + 1)]));
    expect(normalizeSignature(nine)).toEqual(["0x1","0x2","0x3","0x4","0x5","0x6","0x7","0x8","0x9"]);
  });
  it("rejects garbage without echoing values", () => {
    expect(() => normalizeSignature(["not-a-felt"])).toThrow("array of Starknet felts");
    expect(() => normalizeSignature([])).toThrow("array of Starknet felts");
    expect(() => normalizeSignature({ foo: "bar" })).toThrow("array of Starknet felts");
  });
  it("client normalizes the same shapes and logs shape only", () => {
    const html = homePage("https://ownerz.example", "sitekey", {});
    expect(html).toContain("normalizeSignatureClient");
    expect(html).toContain("signed_shape");
    const fn = html.match(/function feltToHexClient[\s\S]*?\nfunction normalizeSignatureClient[\s\S]*?\n/)?.[0];
    expect(fn).toBeTruthy();
    const run = new Function(fn + "; return normalizeSignatureClient;")();
    expect(run({ 0: "10", 1: "0xb", 2: 12n })).toEqual(["0xa", "0xb", "0xc"]);
    expect(run({ r: "1", s: "0x2" })).toEqual(["0x1", "0x2"]);
  });
});

describe("API key rotation web UI", () => {
  it("shows rotate, list, revoke, copy, and exposure warning after verification", () => {
    const html = homePage("https://ownerz.example", "sitekey", {});
    expect(html).toContain('id="rotateKey"');
    expect(html).toContain("Rotate API key");
    expect(html).toContain("Replace revoked trial key");
    expect(html).toContain("Never share an API key in chat");
    expect(html).toContain("/api/keys/");
    expect(html).toContain("Old key revoked; save the new key now");
  });
});
