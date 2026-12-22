import { describe, expect, it } from "vitest";
import { canonicalStarknetFelt, evmAddressExplorerLink, starknetContractExplorerLinks, starknetTxExplorerLinks } from "../src/explorer-links";
import { STARKNET_TOOL_REGISTRY, starknetToolRegistryLinks } from "../src/starknet-tool-registry";

describe("explorer links", () => {
  it("canonicalizes Starknet felts and rejects zero/invalid", () => {
    expect(canonicalStarknetFelt("0x3365")).toBe("0x" + "0".repeat(60) + "3365");
    expect(canonicalStarknetFelt("0x0")).toBeNull();
    expect(canonicalStarknetFelt("not-an-address")).toBeNull();
  });
  it("builds Voyager and Starkscan links per network", () => {
    expect(starknetContractExplorerLinks("mainnet", "0x123")[0].url).toContain("https://voyager.online/contract/0x");
    expect(starknetContractExplorerLinks("sepolia", "0x123")[1].url).toContain("https://sepolia.starkscan.co/contract/0x");
    expect(starknetTxExplorerLinks("sepolia", "0xabc")[0].url).toContain("https://sepolia.voyager.online/tx/0x");
  });
  it("builds EVM explorer links only for valid addresses", () => {
    expect(evmAddressExplorerLink("base", "0x265BB2DBFC0A8165C9A1941Eb1372F349baD2cf1")?.url)
      .toBe("https://basescan.org/address/0x265BB2DBFC0A8165C9A1941Eb1372F349baD2cf1");
    expect(evmAddressExplorerLink("ethereum", "0x123")).toBeNull();
  });
  it("Sepolia and mainnet tool registries are real", () => {
    expect(STARKNET_TOOL_REGISTRY.sepolia.registeredToolCount).toBe(33);
    expect(STARKNET_TOOL_REGISTRY.mainnet.address).toBe("0x074fea5914e720b1c58d1fdfdd3fea13b50e55cf7f7ac35453002a0346ec582d");
    expect(STARKNET_TOOL_REGISTRY.mainnet.registeredToolCount).toBe(33);
    expect(starknetToolRegistryLinks().mainnet.explorerLinks[0].url).toContain("voyager.online/contract/0x074fea59");
    expect(starknetToolRegistryLinks().sepolia.explorerLinks[0].url)
      .toContain("sepolia.voyager.online/contract/0x075fb0f9");
  });
});
