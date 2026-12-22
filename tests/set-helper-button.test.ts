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
    // Regression: raw wallet RPC Call must be snake_case
    // (contract_address/entry_point). CamelCase sent to
    // provider.request wallet_addInvokeTransaction is rejected by
    // Ready/Bramble/Xverse with INVALID_REQUEST_PAYLOAD; camelCase is
    // only starknet.js Account.execute input.
    expect(html).toContain("var rpcCall={contract_address:call.contractAddress,entry_point:'set_helper',calldata:call.calldata}");
    expect(html).toContain("params:{calls:[rpcCall]}");
    expect(html).not.toContain("params:{calls:[call]}");
    // Error names the wallet that rejected.
    expect(html).toContain("walletName=String(pr.name||chosen.key)");
    expect(html).toContain("'Stopped'+(walletName?' ('+walletName+')':'')");
    expect(html).toContain("is not the escrow owner");
    expect(html).toContain("No desktop Starknet wallet found");
    // Loads when the saved view is already mainnet, not only on switch.
    expect(html).toContain("if(view==='mainnet')loadOwnerAction()");
  });
});
