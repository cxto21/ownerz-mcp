// Ownerz Starknet Cairo tool registry (ERC-8257 semantics mapped to
// Cairo). Sepolia and mainnet are deployed and registered with the
// same 33 tools (mainnet funded and approved by Ethan 2026-12-22).
import { starknetContractExplorerLinks, starknetTxExplorerLinks } from "./explorer-links";

export const STARKNET_TOOL_REGISTRY = {
  standard: "ERC-8257 semantics mapped to Starknet Cairo (felt252/ByteArray/u256)",
  sepolia: {
    network: "starknet-sepolia",
    address: "0x075fb0f97793abcf96c5648286746ed0ac8bbe6fa6ec30e83ea288387b208683",
    classHash: "0x025416adcb810b7245ae08b0c77bfb10b2f38110250d730ac363387f1d2e7f74",
    creator: "0x0727b250db4d293befed1d6b495e562faa13a90f4f4311d017ebdaae15998148",
    owner: "0x074b985112a5a3a67b1f0719c92650695fd29858117a40b5dbda831fddbe3cb0",
    declareTx: "0x05ed391409f72dad636eb4dad8cd82f9323e92d4ae2b514bacad90b70d9e3c6a",
    deployTx: "0x064c25ac4715bb2a9320f194b0acec864a5413c1c98e0cc5413ccfc1aa47f7ad",
    registrationTx: "0x05f6a15d8fcd44a9bb2d829c88795b986b2596c3c488549a89f5731862d150c5",
    registeredToolCount: 33,
    batchRegisterEstimateStrk: 4.0417,
  },
  mainnet: {
    network: "starknet-mainnet",
    address: "0x074fea5914e720b1c58d1fdfdd3fea13b50e55cf7f7ac35453002a0346ec582d",
    classHash: "0x025416adcb810b7245ae08b0c77bfb10b2f38110250d730ac363387f1d2e7f74",
    creator: "0x00590615fdf3bdcb9ae318a70eb7833e0f98cb5bd73f075f012fe0ed797aba8d",
    owner: "0x05899825bd110a0a1ca7b64410b04d83209202fda54a406fbad0d9e115f1930a",
    status: "registered_starknet_mainnet",
    declareTx: "0x04a0d069160f8951952c8d00c49c7d13ca8dc763b61eefd9a3720a1b6a142f93",
    deployTx: "0x07e34f345f5620e257569866c2874e86f399702206511417df249eca793ada1",
    registrationTx: "0x32362e4dc20f1c662f88f25a6c1ce59fb523b977dae0bf94bc5782f93a07d0",
    registeredToolCount: 33,
    totalCostStrk: 15.420949199006397,
    operatorBalanceAfterStrk: 7.889190294349038,
  },
} as const;

export function starknetToolRegistryLinks() {
  return {
    sepolia: {
      ...STARKNET_TOOL_REGISTRY.sepolia,
      explorerLinks: starknetContractExplorerLinks("sepolia", STARKNET_TOOL_REGISTRY.sepolia.address),
      declareTxLinks: starknetTxExplorerLinks("sepolia", STARKNET_TOOL_REGISTRY.sepolia.declareTx),
      deployTxLinks: starknetTxExplorerLinks("sepolia", STARKNET_TOOL_REGISTRY.sepolia.deployTx),
      registrationTxLinks: starknetTxExplorerLinks("sepolia", STARKNET_TOOL_REGISTRY.sepolia.registrationTx),
    },
    mainnet: {
      ...STARKNET_TOOL_REGISTRY.mainnet,
      explorerLinks: starknetContractExplorerLinks("mainnet", STARKNET_TOOL_REGISTRY.mainnet.address),
      declareTxLinks: starknetTxExplorerLinks("mainnet", STARKNET_TOOL_REGISTRY.mainnet.declareTx),
      deployTxLinks: starknetTxExplorerLinks("mainnet", STARKNET_TOOL_REGISTRY.mainnet.deployTx),
      registrationTxLinks: starknetTxExplorerLinks("mainnet", STARKNET_TOOL_REGISTRY.mainnet.registrationTx),
    },
  };
}

/** Stable manifest version: bumping the Worker version must not
 * silently invalidate the onchain manifest hash. */
export const OWNERZ_TOOL_MANIFEST_VERSION = "1.0.0";

export function ownerzStarknetManifestConfig(origin: string) {
  return {
    origin,
    version: OWNERZ_TOOL_MANIFEST_VERSION,
    imageUrl: `${origin}/public/ownerz-erc-icon.png`,
    featuredImageUrl: `${origin}/public/ownerz-erc-featured.png`,
    imagesApproved: true,
    termsUrl: `${origin}/terms`,
    supportUrl: `${origin}/support`,
    accessDecision: "open" as const,
    pricingMode: "prepaid_credits" as const,
    registryAcceptsPrepaidCredits: true,
    starknet: {
      creators: {
        sepolia: STARKNET_TOOL_REGISTRY.sepolia.creator,
        mainnet: STARKNET_TOOL_REGISTRY.mainnet.creator,
      },
      registries: {
        sepolia: STARKNET_TOOL_REGISTRY.sepolia.address,
        mainnet: STARKNET_TOOL_REGISTRY.mainnet.address,
      },
      mainnetStatus: STARKNET_TOOL_REGISTRY.mainnet.status,
    },
  };
}
