import { describe, expect, it } from "vitest";
import { navbarHtml } from "../src/navbar";

describe("set_helper owner button", () => {
  it("connects desktop provider itself and always shows status", () => {
    const html = navbarHtml("/");
    expect(html).toContain("Sign set_helper (owner only)");
    expect(html).toContain('id="setHelperStatus"');
    expect(html).toContain('role="status"');
    // Does not depend only on a prior home Connect account variable:
    // it discovers desktop extensions and invokes via the provider.
    expect(html).toContain("starknet_bramble");
    expect(html).toContain("starknet_argentX");
    expect(html).toContain("starknet_xverse");
    expect(html).toContain("wallet_requestAccounts");
    expect(html).toContain("wallet_switchStarknetChain");
    expect(html).toContain("wallet_addInvokeTransaction");
    expect(html).toContain("entrypoint:'set_helper'");
    expect(html).toContain("is not the escrow owner");
    expect(html).toContain("No desktop Starknet wallet found");
    // Loads when the saved view is already mainnet, not only on switch.
    expect(html).toContain("if(view==='mainnet')loadOwnerAction()");
  });
});
