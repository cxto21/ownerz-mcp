// Ownerz Starknet Cairo tool registry (ERC-8257 semantics mapped to
// Cairo). Sepolia is deployed and registered; mainnet declare was
// estimated at ~11.22 STRK on 2026-12-22, above the operator balance
// (~6.31 STRK) and Ethan's 1 STRK report-before-spend guard, so
// mainnet deployment is deferred pending explicit budget approval.
// No address is invented for mainnet.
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
    address: null as string | null,
    creator: "0x00590615fdf3bdcb9ae318a70eb7833e0f98cb5bd73f075f012fe0ed797aba8d",
    owner: "0x05899825bd110a0a1ca7b64410b04d83209202fda54a406fbad0d9e115f1930a",
    status: "deferred_budget_approval",
    declareEstimateStrk: 11.2176,
    batchRegisterEstimateStrk: 4.0417,
    estimatedTotalStrkExcludingDeploy: 15.2593,
    operatorBalanceStrkAtEstimate: 6.3101,
    estimatedAt: "2026-12-22",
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
      explorerLinks: [] as ReturnType<typeof starknetContractExplorerLinks>,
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
