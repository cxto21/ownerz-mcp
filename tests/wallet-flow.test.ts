import { describe, expect, it } from "vitest";
import { homePage } from "../src/web";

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
