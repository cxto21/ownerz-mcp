// Block-explorer links for onchain registries. Starknet felts are
// canonicalized to 64 hex digits (leading zeros are part of the
// displayed address/hash, e.g. the mainnet ERC-8004 registry).
// Invalid values produce no link instead of a guessed URL.

export type StarknetExplorerNetwork = "sepolia" | "mainnet";
export type EvmExplorerChain = "base" | "ethereum";

export interface ExplorerLink {
  name: string;
  url: string;
}

const FELT_RE = /^0x[0-9a-fA-F]{1,64}$/;
const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

export function canonicalStarknetFelt(value: string | null | undefined): string | null {
  if (!value || !FELT_RE.test(value)) return null;
  const hex = value.slice(2).toLowerCase().padStart(64, "0");
  return BigInt(`0x${hex}`) === 0n ? null : `0x${hex}`;
}

function starknetHosts(network: StarknetExplorerNetwork): { voyager: string; starkscan: string } {
  return network === "mainnet"
    ? { voyager: "https://voyager.online", starkscan: "https://starkscan.co" }
    : { voyager: "https://sepolia.voyager.online", starkscan: "https://sepolia.starkscan.co" };
}

export function starknetContractExplorerLinks(
  network: StarknetExplorerNetwork,
  address: string | null | undefined,
): ExplorerLink[] {
  const canonical = canonicalStarknetFelt(address);
  if (!canonical) return [];
  const hosts = starknetHosts(network);
  return [
    { name: "Voyager", url: `${hosts.voyager}/contract/${canonical}` },
    { name: "Starkscan", url: `${hosts.starkscan}/contract/${canonical}` },
  ];
}

export function starknetTxExplorerLinks(
  network: StarknetExplorerNetwork,
  txHash: string | null | undefined,
): ExplorerLink[] {
  const canonical = canonicalStarknetFelt(txHash);
  if (!canonical) return [];
  const hosts = starknetHosts(network);
  return [
    { name: "Voyager", url: `${hosts.voyager}/tx/${canonical}` },
    { name: "Starkscan", url: `${hosts.starkscan}/tx/${canonical}` },
  ];
}

export function evmAddressExplorerLink(
  chain: EvmExplorerChain,
  address: string | null | undefined,
): ExplorerLink | null {
  if (!address || !EVM_ADDRESS_RE.test(address)) return null;
  return chain === "base"
    ? { name: "Basescan", url: `https://basescan.org/address/${address}` }
    : { name: "Etherscan", url: `https://etherscan.io/address/${address}` };
}
