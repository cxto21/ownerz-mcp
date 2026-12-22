// Privacy Bridge (starkware-libs/privacy-bridge, Apache-2.0): moves USDC
// between EVM chains and the STRK20 pool over Circle CCTP V2, through its
// Inbound/Outbound anonymizer contracts, so funding and withdrawal sides
// are not linked on-chain.
//
// Execution is live in the /app popup on testnet (Base/Ethereum Sepolia
// <-> Starknet Sepolia) and on mainnet (Base/Ethereum <-> Starknet
// mainnet, open when PRIVACY_BRIDGE_MAINNET_APPROVED=true), signing in
// the user's own EVM and Starknet wallets: CCTP V2 burn, Circle
// attestation, destination claim, then shield (inbound) or unshield
// first (outbound) through the STRK20 Wallet API. Mainnet moves real
// USDC. The upstream anonymizer engine (bridge-core moveIntoPool/
// cashOut) is NOT bundled yet: its package and privacy SDK need GitHub
// Packages auth, and its prover/indexer endpoints plus AVNU paymaster
// access are not available to Ownerz, so the popup legs are publicly
// linked (EVM address <-> Starknet address <-> shield deposit) and only
// the resulting pool note is private, on testnet and mainnet alike.
// Ownerz never custodies funds, keys, or viewing keys. Ownerz persists
// a recovery intent per transfer, bound to the creator credential's
// network, so a stalled CCTP attestation is resumed by verifying the
// recorded burn, never by re-paying.

import { OwnerzError, type AuthContext, type Env } from "./types";
import { assertObjectNetwork, creationNetwork, objectNetwork, type Network } from "./network";
import { normalizeStarknetAddressOrNull } from "./payments";
import { assertRailEnabled } from "./ops-guard";

export const PRIVACY_BRIDGE_REPO = "https://github.com/starkware-libs/privacy-bridge";

/** Pinned upstream release. Bump deliberately, never float. */
export const PRIVACY_BRIDGE_PIN = {
  package: "@starkware-libs/starknet-privacy-bridge",
  version: "0.1.24",
  commit: "80277215ce66fffa148d7cb33217cfcf3b439bec",
  configPath: "packages/bridge-core/src/core/config.ts",
  privacySdk: "@starkware-libs/starknet-privacy-sdk@0.14.3-rc.3",
} as const;

/** Starknet Sepolia deployments pinned from the upstream bridge-core
 * config at the pinned commit; class hashes verified on-chain. */
export const PRIVACY_BRIDGE_SEPOLIA = {
  pool: "0x0254a6b2997ef52e9f830ce1f543f6b29768295e8d17e2267d672c552cfe0d91",
  inboundAnonymizer: "0x00d2a07c657d8c70f6eeddb7c8125e39b0955a40a608f63ca8a88d3ebbf72117",
  inboundClassHash: "0x0533023c9011dc9ffe62f590e96f4077c8a48d499da43346893e3e58e6dbcdb8",
  outboundAnonymizer: "0x05b85f2ae4d47c1e661533d5832fe3e4afd4c6a9b52e54b7f873a00c9b285f4e",
  outboundClassHash: "0x016c16379538afa9e29ac32721e7c1588262e06c2d19fb9215e21e2a8a6c57e1",
  usdc: "0x0512feAc6339Ff7889822cb5aA2a86C848e9D392bB0E3E237C008674feeD8343",
  cctpTokenMessengerMinter: "0x04bDdE1E09a4B09a2F95d893D94a967b7717eB85A3f6dEcA8c080Ee01fBc3370",
  cctpMessageTransmitter: "0x04db7926C64f1f32a840F3Fa95cB551f3801a3600Bae87aF87807A54DCE12Fe8",
  cctpDomain: 25,
  returnDappName: "pmp-return",
} as const;

export const PRIVACY_BRIDGE_EVM_TESTNET = {
  base_sepolia: {
    chainId: 84532, cctpDomain: 6, chainName: "Base Sepolia",
    usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    tokenMessengerV2: "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA",
    messageTransmitterV2: "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275",
    rpcUrl: "https://sepolia.base.org",
    explorerTxUrl: "https://sepolia.basescan.org/tx/",
  },
  ethereum_sepolia: {
    chainId: 11155111, cctpDomain: 0, chainName: "Ethereum Sepolia",
    usdc: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
    tokenMessengerV2: "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA",
    messageTransmitterV2: "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275",
    rpcUrl: "https://ethereum-sepolia-rpc.publicnode.com",
    explorerTxUrl: "https://sepolia.etherscan.io/tx/",
  },
} as const;

/** Starknet mainnet deployments: anonymizers + pool from
 *  docs/evidence-and-truth-sheet.md (MAINNET_PRIVACY_BRIDGE_*_ANONYMIZER_ADDRESS
 *  and MAINNET_STRK20_POOL_ADDRESS Worker vars override them); CCTP V2
 *  contracts from Circle's Starknet contract reference (domain 25).
 *  Starknet mainnet USDC/STRK are read from MAINNET_USDC_ADDRESS /
 *  MAINNET_STRK_ADDRESS only, never invented here. */
export const PRIVACY_BRIDGE_MAINNET = {
  pool: "0x040337b1af3c663e86e333bab5a4b28da8d4652a15a69beee2b677776ffe812a",
  inboundAnonymizer: "0x03a7e7f34e530f8ec00b1ff7eaca90a136311d9da7cb17a73203f813b56c86cb",
  outboundAnonymizer: "0x009067f35d2cab3cb933f3d78793660402026f8fa31e041ca2cab4a8e9a49092",
  cctpTokenMessengerMinter: "0x07d421B9cA8aA32DF259965cDA8ACb93F7599F69209A41872AE84638B2A20F2a",
  cctpMessageTransmitter: "0x02EBB5777B6dD8B26ea11D68Fdf1D2c85cD2099335328Be845a28c77A8AEf183",
  cctpDomain: 25,
  rpcUrl: "https://starknet-rpc.publicnode.com",
  chainId: "SN_MAIN",
  chainIdFelt: "0x534e5f4d41494e",
} as const;

export const PRIVACY_BRIDGE_EVM_MAINNET = {
  base: {
    chainId: 8453, cctpDomain: 6, chainName: "Base",
    usdc: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    // Circle CCTP V2 mainnet contracts (same address on EVM mainnets).
    tokenMessengerV2: "0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d",
    messageTransmitterV2: "0x81D40F21F12A8F0E3252Bccb954D722d4c464B64",
    rpcUrl: "https://mainnet.base.org",
    explorerTxUrl: "https://basescan.org/tx/",
  },
  ethereum: {
    chainId: 1, cctpDomain: 0, chainName: "Ethereum",
    usdc: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
    tokenMessengerV2: "0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d",
    messageTransmitterV2: "0x81D40F21F12A8F0E3252Bccb954D722d4c464B64",
    rpcUrl: "https://ethereum-rpc.publicnode.com",
    explorerTxUrl: "https://etherscan.io/tx/",
  },
} as const;

const IRIS_SANDBOX = "https://iris-api-sandbox.circle.com";
const IRIS_MAINNET = "https://iris-api.circle.com";
const DIRECTIONS = ["evm_to_pool", "pool_to_evm"] as const;
const EVM_CHAINS = ["base_sepolia", "ethereum_sepolia", "base", "ethereum"] as const;
const MAX_INTENTS_PER_ACCOUNT = 100;

export type PrivacyBridgeDirection = (typeof DIRECTIONS)[number];
export type PrivacyBridgeChain = (typeof EVM_CHAINS)[number];

function flag(value: string | undefined): boolean {
  return value === "true" || value === "1";
}
const now = () => Math.floor(Date.now() / 1000);
const newId = () => `pb_${crypto.randomUUID().replaceAll("-", "")}`;

export function isPrivacyBridgeMainnetChain(chain: string): boolean {
  return chain === "base" || chain === "ethereum";
}
function evmConfig(chain: PrivacyBridgeChain) {
  return isPrivacyBridgeMainnetChain(chain)
    ? PRIVACY_BRIDGE_EVM_MAINNET[chain as keyof typeof PRIVACY_BRIDGE_EVM_MAINNET]
    : PRIVACY_BRIDGE_EVM_TESTNET[chain as keyof typeof PRIVACY_BRIDGE_EVM_TESTNET];
}
/** Starknet side resolved per network: contracts, RPC, Iris, pool fee
 *  fallback (exact fee is read live from the pool at signing). */
export function privacyBridgeStarknetConfig(env: Env, network: Network) {
  if (network === "starknet-mainnet") {
    return {
      network, label: "Starknet mainnet", isMainnet: true,
      chainId: PRIVACY_BRIDGE_MAINNET.chainId,
      chainIdFelt: PRIVACY_BRIDGE_MAINNET.chainIdFelt,
      rpcUrl: (env.STARKNET_MAINNET_RPC_URL ?? "").trim() || PRIVACY_BRIDGE_MAINNET.rpcUrl,
      irisApi: IRIS_MAINNET,
      pool: normalizeStarknetAddressOrNull(
        env.MAINNET_STRK20_POOL_ADDRESS ?? PRIVACY_BRIDGE_MAINNET.pool),
      inboundAnonymizer: normalizeStarknetAddressOrNull(
        env.MAINNET_PRIVACY_BRIDGE_INBOUND_ANONYMIZER_ADDRESS
        ?? PRIVACY_BRIDGE_MAINNET.inboundAnonymizer),
      outboundAnonymizer: normalizeStarknetAddressOrNull(
        env.MAINNET_PRIVACY_BRIDGE_OUTBOUND_ANONYMIZER_ADDRESS
        ?? PRIVACY_BRIDGE_MAINNET.outboundAnonymizer),
      usdc: normalizeStarknetAddressOrNull(env.MAINNET_USDC_ADDRESS),
      strk: normalizeStarknetAddressOrNull(env.MAINNET_STRK_ADDRESS),
      cctpTokenMessengerMinter: PRIVACY_BRIDGE_MAINNET.cctpTokenMessengerMinter,
      cctpMessageTransmitter: PRIVACY_BRIDGE_MAINNET.cctpMessageTransmitter,
      cctpDomain: PRIVACY_BRIDGE_MAINNET.cctpDomain,
      poolFeeStrk: "4.5",
      poolFeeStrkAtomic: "4500000000000000000",
    };
  }
  return {
    network, label: "Starknet Sepolia testnet", isMainnet: false,
    chainId: "SN_SEPOLIA",
    chainIdFelt: "0x534e5f5345504f4c4941",
    rpcUrl: (env.STARKNET_RPC_URL ?? "").trim()
      || "https://starknet-sepolia-rpc.publicnode.com",
    irisApi: IRIS_SANDBOX,
    pool: PRIVACY_BRIDGE_SEPOLIA.pool as string | null,
    inboundAnonymizer: PRIVACY_BRIDGE_SEPOLIA.inboundAnonymizer as string | null,
    outboundAnonymizer: PRIVACY_BRIDGE_SEPOLIA.outboundAnonymizer as string | null,
    usdc: PRIVACY_BRIDGE_SEPOLIA.usdc as string | null,
    strk: "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d" as string | null,
    cctpTokenMessengerMinter: PRIVACY_BRIDGE_SEPOLIA.cctpTokenMessengerMinter,
    cctpMessageTransmitter: PRIVACY_BRIDGE_SEPOLIA.cctpMessageTransmitter,
    cctpDomain: PRIVACY_BRIDGE_SEPOLIA.cctpDomain,
    poolFeeStrk: "2",
    poolFeeStrkAtomic: "2000000000000000000",
  };
}

export function privacyBridgeStatus(env: Env) {
  const enabled = flag(env.PRIVACY_BRIDGE_ENABLED);
  const mainnetApproved = flag(env.PRIVACY_BRIDGE_MAINNET_APPROVED);
  const mainnet = privacyBridgeStarknetConfig(env, "starknet-mainnet");
  return {
    tool: "privacy_bridge",
    status: enabled
      ? mainnetApproved ? "live_testnet_and_mainnet" : "live_testnet"
      : "gated_not_enabled",
    execution_enabled: enabled,
    execution_network: mainnetApproved ? "testnet_and_mainnet" : "testnet",
    execution_mode: "wallet_executed_cctp_plus_shield_unshield",
    anonymizer_engine: "gated_github_packages_auth_prover_indexer_avnu_paymaster",
    mainnet_enabled: enabled && mainnetApproved,
    mainnet_approved: mainnetApproved,
    network: mainnetApproved ? "testnet_and_mainnet" : "testnet",
    upstream: {
      repo: PRIVACY_BRIDGE_REPO,
      license: "Apache-2.0",
      pinned: PRIVACY_BRIDGE_PIN,
      parts: ["packages/bridge-anonymizers", "packages/bridge-core", "apps/bridge"],
      anonymizers: ["InboundAnonymizer", "OutboundAnonymizer"],
      rail: "Circle CCTP V2 USDC",
    },
    starknet_sepolia: PRIVACY_BRIDGE_SEPOLIA,
    starknet_mainnet: {
      pool: mainnet.pool,
      inboundAnonymizer: mainnet.inboundAnonymizer,
      outboundAnonymizer: mainnet.outboundAnonymizer,
      usdc: mainnet.usdc,
      strk: mainnet.strk,
      cctpTokenMessengerMinter: mainnet.cctpTokenMessengerMinter,
      cctpMessageTransmitter: mainnet.cctpMessageTransmitter,
      cctpDomain: mainnet.cctpDomain,
      rpcUrl: mainnet.rpcUrl,
      chainId: mainnet.chainId,
    },
    evm_testnet: PRIVACY_BRIDGE_EVM_TESTNET,
    evm_mainnet: PRIVACY_BRIDGE_EVM_MAINNET,
    iris_attestation_api: IRIS_SANDBOX,
    iris_mainnet_attestation_api: IRIS_MAINNET,
    recovery: "Record the burn transaction on the intent; Ownerz polls Circle Iris (sandbox on testnet, production on mainnet) for the attestation. A stalled transfer resumes from the recorded burn and is verified, never re-paid. The attested CCTP message stays replayable until claimed once.",
    honest_limits: [
      mainnetApproved
        ? "Open on testnet and mainnet: Base/Ethereum Sepolia <-> Starknet Sepolia, and Base/Ethereum mainnet <-> Starknet mainnet with real USDC. The intent network comes from your credential; testnet and mainnet never mix. Amounts are capped at 1-1000 USDC per transfer."
        : "Testnet execution is open (Base/Ethereum Sepolia <-> Starknet Sepolia). Mainnet (Base/Ethereum <-> Starknet mainnet, real USDC) opens when PRIVACY_BRIDGE_MAINNET_APPROVED=true in the Worker. Amounts are capped at 1-1000 USDC per transfer.",
      "Execution signs in your own EVM and Starknet wallets in the /app popup (CCTP V2 burn, attestation, claim, shield/unshield); Ownerz never asks for or stores a wallet private key, seed, or STRK20 viewing key.",
      "The upstream anonymizer engine is not bundled yet (GitHub Packages auth, prover/indexer endpoints, and AVNU paymaster access are unavailable to Ownerz), so the popup legs are publicly linked on testnet and mainnet alike: EVM address, Starknet address, amount, and timing are public, and only the resulting STRK20 pool note is private. This is not absolute anonymity and not the anonymizer unlinkability.",
      "The STRK20 pool fee is paid from shielded STRK on top of the amount and is read live from the pool for the transfer network before signing (about 2 STRK on Sepolia, about 4.5 STRK on mainnet at last verification).",
      "STRK20 wallet signatures and viewing keys remain classical, not PQC.",
      "Upstream bridge-core is early (0.1.x, GitHub Packages); the pinned version above is the reference config. Bundling it needs GitHub Packages access, StarkWare prover/indexer endpoints, an AVNU paymaster key with the pool whitelisted, and the confirmed OZ account class hash.",
    ],
    gates_before_mainnet: mainnetApproved
      ? []
      : ["PRIVACY_BRIDGE_MAINNET_APPROVED=true in the Worker (explicit mainnet approval flag)"],
  };
}

function parseAmountUsd(value: unknown): { display: string; microUsdc: string } {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  // Bounded length before BigInt(): a megabyte of digits is not an amount.
  if (text.length > 32 || !/^\d+(\.\d{1,6})?$/.test(text)) {
    throw new OwnerzError("invalid_input", "amount_usd must be a decimal with at most 6 places, for example 25 or 25.50", 400);
  }
  const [whole, fraction = ""] = text.split(".");
  const micro = BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, "0"));
  if (micro < 1_000_000n || micro > 1_000_000_000n) {
    throw new OwnerzError("invalid_input", "amount_usd must be between 1 and 1000 for a bridge transfer", 400);
  }
  // Display is exact, never truncated: 25.505 must not render (or be
  // stored) as 25.50 while microUsdc carries 25505000. Trailing zeros are
  // trimmed but at least two decimals are kept, so 25 -> "25.00" and
  // 25.50 -> "25.50" exactly as before.
  const exactFraction = fraction.replace(/0+$/, "").padEnd(2, "0");
  const wholeDisplay = whole.replace(/^0+(?=\d)/, "");
  return { display: `${wholeDisplay}.${exactFraction}`, microUsdc: micro.toString() };
}

function parsePlanInput(env: Env, input: Record<string, unknown>) {
  const direction = input.direction ?? "evm_to_pool";
  if (!DIRECTIONS.includes(direction as PrivacyBridgeDirection)) {
    throw new OwnerzError("invalid_input", `direction must be one of: ${DIRECTIONS.join(", ")}`, 400);
  }
  const chain = input.evm_chain ?? "base_sepolia";
  if (!EVM_CHAINS.includes(chain as PrivacyBridgeChain)) {
    throw new OwnerzError("invalid_input", `evm_chain must be one of: ${EVM_CHAINS.join(", ")}`, 400);
  }
  const isMainnet = isPrivacyBridgeMainnetChain(chain as string);
  const network: Network = isMainnet ? "starknet-mainnet" : "starknet-sepolia";
  const starknet = privacyBridgeStarknetConfig(env, network);
  if (isMainnet && !flag(env.PRIVACY_BRIDGE_MAINNET_APPROVED)) {
    throw new OwnerzError(
      "privacy_bridge_mainnet_not_approved",
      "Mainnet Privacy Bridge opens when PRIVACY_BRIDGE_MAINNET_APPROVED=true in the Worker. Use a Sepolia testnet chain until then; no funds moved.",
      403,
    );
  }
  if (isMainnet && (!starknet.usdc || !starknet.strk || !starknet.pool
    || !starknet.inboundAnonymizer || !starknet.outboundAnonymizer)) {
    throw new OwnerzError(
      "privacy_bridge_mainnet_not_configured",
      "Mainnet Privacy Bridge is not fully configured in the Worker (MAINNET_USDC_ADDRESS, MAINNET_STRK_ADDRESS, pool and anonymizer addresses). No funds moved.",
      503,
    );
  }
  return {
    direction: direction as PrivacyBridgeDirection,
    chain: chain as PrivacyBridgeChain,
    isMainnet,
    network,
    starknet,
    amount: parseAmountUsd(input.amount_usd ?? "25"),
    enabled: flag(env.PRIVACY_BRIDGE_ENABLED),
  };
}

export function planPrivacyBridge(env: Env, input: Record<string, unknown>) {
  const { direction, chain, amount, enabled, isMainnet, network, starknet } =
    parsePlanInput(env, input);
  const evm = evmConfig(chain);
  const inbound = direction === "evm_to_pool";
  const irisName = isMainnet ? "Circle Iris" : "Circle Iris sandbox";
  return {
    ...privacyBridgeStatus(env),
    plan: {
      direction,
      evm_chain: chain,
      evm_chain_id: evm.chainId,
      evm_cctp_domain: evm.cctpDomain,
      is_mainnet: isMainnet,
      network_id: network,
      starknet_network: isMainnet ? "mainnet" : "sepolia",
      starknet_network_label: starknet.label,
      starknet_chain_id: starknet.chainId,
      starknet_chain_id_felt: starknet.chainIdFelt,
      starknet_cctp_domain: starknet.cctpDomain,
      asset: "USDC",
      amount_usd: amount.display,
      amount_micro_usdc: amount.microUsdc,
      credits_charged: 0,
      executable: enabled,
      execution: enabled
        ? `Create a recovery intent, then execute in your own wallets from the /app popup on ${evm.chainName} <-> ${starknet.label}${isMainnet ? " with real USDC" : ""}: CCTP V2 burn, attestation polling, destination claim, shield/unshield. The burn tx is recorded on the intent immediately. The legs are publicly linked; only the pool note is private.`
        : "Execution is disabled by PRIVACY_BRIDGE_ENABLED; this is a plan only.",
      contracts: {
        evm_usdc: evm.usdc,
        evm_token_messenger_v2: evm.tokenMessengerV2,
        evm_message_transmitter_v2: evm.messageTransmitterV2,
        starknet_usdc: starknet.usdc,
        pool: starknet.pool,
        anonymizer: inbound ? starknet.inboundAnonymizer : starknet.outboundAnonymizer,
        starknet_token_messenger_minter: starknet.cctpTokenMessengerMinter,
        starknet_message_transmitter: starknet.cctpMessageTransmitter,
        starknet_strk: starknet.strk,
      },
      // Everything the /app popup needs to execute in the user's own
      // wallets without hardcoding a second copy of the pinned config.
      execution_descriptor: {
        evm_chain_name: evm.chainName,
        evm_rpc_url: evm.rpcUrl,
        evm_explorer_tx_url: evm.explorerTxUrl,
        is_mainnet: isMainnet,
        starknet_network: isMainnet ? "mainnet" : "sepolia",
        starknet_network_label: starknet.label,
        starknet_chain_id: starknet.chainId,
        starknet_chain_id_felt: starknet.chainIdFelt,
        starknet_rpc_url: starknet.rpcUrl,
        iris_attestation_api: starknet.irisApi,
        // Labeled last-verified fee; the popup reads get_fee_amount()
        // live from this network's pool before signing.
        pool_fee_strk: starknet.poolFeeStrk,
        pool_fee_strk_atomic: starknet.poolFeeStrkAtomic,
        pool_fee_source: "last_verified_read_live_at_signing",
        cctp: {
          version: 2,
          // Standard finality, zero max fee: the attestation waits for
          // finality instead of paying Circle's fast-transfer fee.
          min_finality_threshold: 2000,
          max_fee_micro_usdc: "0",
          destination_caller: "0x" + "0".repeat(64),
        },
      },
      steps: inbound
        ? [
            "Create the Ownerz recovery intent (idempotent) before signing anything.",
            `Connect your Starknet wallet (claim destination) on ${starknet.label} (${starknet.chainId}) and your EVM wallet on ${evm.chainName}; Ownerz never sees either key.${isMainnet ? " This moves real USDC." : ""}`,
            "Approve USDC if needed, then burn over Circle CCTP V2 (depositForBurn, standard finality, zero max fee) toward your Starknet address (domain 25).",
            `The popup records the burn tx hash on the intent immediately; Ownerz polls ${irisName} until the attestation is complete. If it stalls, resume from the same burn, never re-pay.`,
            `Claim the mint on ${starknet.label} (MessageTransmitter receive_message) in your Starknet wallet, then shield the USDC into the STRK20 pool through the Wallet API (pool fee read live, about ${starknet.poolFeeStrk} STRK shielded). The EVM/Starknet legs are publicly linked; only the pool note is private.`,
            "Shielded balance can then fund Ownerz credits through the existing private STRK20 top-up.",
          ]
        : [
            "Create the Ownerz recovery intent (idempotent) before signing anything.",
            `Unshield shielded USDC to your own Starknet address on ${starknet.label} through the Wallet API (plus the pool fee read live from the pool, about ${starknet.poolFeeStrk} STRK shielded; skipped if your public USDC already covers the amount). The viewing key never leaves the wallet.`,
            `Approve and burn on ${starknet.label} (TokenMessengerMinter deposit_for_burn, standard finality, zero max fee) toward the destination EVM address on ${evm.chainName}.${isMainnet ? " This moves real USDC." : ""}`,
            `The popup records the burn tx hash on the intent immediately; Ownerz polls ${irisName} until the attestation is complete. If it stalls, resume from the same burn, never re-pay.`,
            "Claim the mint in your EVM wallet (MessageTransmitterV2 receiveMessage); the intent completes with the mint tx.",
            "The unshield, burn, and mint legs are publicly linked; amounts and timing are public. The anonymizer engine that would unlink them is gated (see honest_limits).",
          ],
      next_action: enabled
        ? "POST /api/privacy-bridge/intents with an idempotency_key to start, then execute in your wallets."
        : "No action taken; execution is disabled.",
    },
  };
}

// --- Recovery intents -------------------------------------------------------

type IntentRow = Record<string, unknown>;

function intentView(row: IntentRow) {
  return {
    intent_id: row.id,
    direction: row.direction,
    evm_chain: row.evm_chain,
    amount_usd: row.amount_usd,
    amount_micro_usdc: row.amount_micro_usdc,
    status: row.status,
    network: row.network === undefined ? "starknet-sepolia" : objectNetwork(row),
    burn_tx_hash: row.burn_tx_hash ?? null,
    claim_tx_hash: row.claim_tx_hash ?? null,
    attestation_status: row.attestation_status ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    recovery: row.status === "completed"
      ? "Completed. The attested message was claimed once; do not replay it."
      : row.burn_tx_hash
        ? "Burn recorded. Poll this intent for the Circle attestation and resume the claim from the same burn; never re-pay."
        : "No burn recorded yet. Execute in your wallets, then record the burn tx hash on this intent.",
  };
}

/**
 * Rows changed by a D1 write. Real D1 always reports meta.changes; the
 * fallback only covers test doubles that omit it. CAS guards below rely
 * on an explicit 0 to detect a lost race.
 */
function changedRows(result: unknown): number {
  const changes = (result as { meta?: { changes?: unknown } } | null)?.meta?.changes;
  return typeof changes === "number" ? changes : 1;
}

async function getIntent(env: Env, auth: AuthContext, intentId: string): Promise<IntentRow> {
  if (typeof intentId !== "string" || intentId.length < 1 || intentId.length > 64) {
    throw new OwnerzError("not_found", "Privacy Bridge intent not found", 404);
  }
  const row = await env.DB.prepare(
    "SELECT * FROM privacy_bridge_intents WHERE id = ? AND account_id = ?",
  ).bind(intentId, auth.accountId).first<IntentRow>();
  if (!row) throw new OwnerzError("not_found", "Privacy Bridge intent not found", 404);
  assertObjectNetwork(row, auth);
  return row;
}

export async function createPrivacyBridgeIntent(env: Env, auth: AuthContext, input: Record<string, unknown>) {
  const network = creationNetwork(auth);
  await assertRailEnabled(env, "privacy_bridge", network, { accountId: auth.accountId });
  const { direction, chain, amount, enabled, network: chainNetwork } =
    parsePlanInput(env, input);
  if (chainNetwork !== network) {
    throw new OwnerzError(
      "cross_network_object",
      `This credential operates on ${network}; a ${chain} Privacy Bridge intent belongs to ${chainNetwork}. Sign in on that network to create it. No funds moved.`,
      403, { network, requested_network: chainNetwork },
    );
  }
  if (!enabled) {
    throw new OwnerzError("privacy_bridge_not_enabled", "Privacy Bridge execution is disabled (PRIVACY_BRIDGE_ENABLED).", 503);
  }
  // Bounded and exact: truncating a long key at 128 chars would make two
  // different keys collide into one intent, and String() coercion would
  // turn objects/numbers into keys the caller never chose.
  const rawKey = input.idempotency_key;
  if (
    rawKey !== undefined && rawKey !== null && rawKey !== "" &&
    (typeof rawKey !== "string" || rawKey.length > 128 || /[\u0000-\u001f\u007f]/.test(rawKey))
  ) {
    throw new OwnerzError("invalid_input", "idempotency_key must be a string of at most 128 characters", 400);
  }
  const idempotencyKey = typeof rawKey === "string" && rawKey !== "" ? rawKey : null;
  const duplicateResult = (existing: IntentRow) => {
    assertObjectNetwork(existing, auth);
    if (existing.direction !== direction || existing.evm_chain !== chain || existing.amount_micro_usdc !== amount.microUsdc) {
      throw new OwnerzError("idempotency_conflict", "Idempotency key was already used with different input", 409);
    }
    const status = privacyBridgeStatus(env);
    return { intent: intentView(existing), plan: planPrivacyBridge(env, input).plan, honest_limits: status.honest_limits, gates_before_mainnet: status.gates_before_mainnet, duplicate: true };
  };
  const findByKey = () => env.DB.prepare(
    "SELECT * FROM privacy_bridge_intents WHERE account_id = ? AND idempotency_key = ?",
  ).bind(auth.accountId, idempotencyKey).first<IntentRow>();
  if (idempotencyKey) {
    const existing = await findByKey();
    if (existing) return duplicateResult(existing);
  }
  const ts = now();
  const row: IntentRow = {
    id: newId(), direction, evm_chain: chain, amount_usd: amount.display, network,
    amount_micro_usdc: amount.microUsdc, status: "created",
    burn_tx_hash: null, claim_tx_hash: null, attestation_status: null,
    created_at: ts, updated_at: ts,
  };
  // Atomic cap: the per-account limit is enforced inside the INSERT, not
  // by a count-then-insert sequence two concurrent creates could both
  // pass. A lost idempotency race surfaces as the unique-index error and
  // is resolved by re-reading the winner, never by inserting a second row.
  let inserted: unknown;
  try {
    inserted = await env.DB.prepare(
      `INSERT INTO privacy_bridge_intents
         (id, account_id, idempotency_key, direction, evm_chain, amount_usd, amount_micro_usdc, status, created_at, updated_at, network)
       SELECT ?, ?, ?, ?, ?, ?, ?, 'created', ?, ?, ?
       WHERE (SELECT COUNT(*) FROM privacy_bridge_intents WHERE account_id = ?) < ${MAX_INTENTS_PER_ACCOUNT}`,
    ).bind(row.id, auth.accountId, idempotencyKey, direction, chain, amount.display, amount.microUsdc, ts, ts, network, auth.accountId).run();
  } catch (error) {
    if (idempotencyKey) {
      const existing = await findByKey();
      if (existing) return duplicateResult(existing);
    }
    throw error;
  }
  if (changedRows(inserted) === 0) {
    // Either the cap was hit, or a concurrent create with the same key
    // won between the pre-check and here (its row now counts too).
    if (idempotencyKey) {
      const existing = await findByKey();
      if (existing) return duplicateResult(existing);
    }
    throw new OwnerzError("limit_reached", `At most ${MAX_INTENTS_PER_ACCOUNT} Privacy Bridge intents per account`, 429);
  }
  const status = privacyBridgeStatus(env);
  return { intent: intentView(row), plan: planPrivacyBridge(env, input).plan, honest_limits: status.honest_limits, gates_before_mainnet: status.gates_before_mainnet, duplicate: false };
}

export async function listPrivacyBridgeIntents(env: Env, auth: AuthContext) {
  const { results } = await env.DB.prepare(
    "SELECT * FROM privacy_bridge_intents WHERE account_id = ? ORDER BY created_at DESC LIMIT 20",
  ).bind(auth.accountId).all<IntentRow>();
  return { privacy_bridge_intents: (results ?? []).map(intentView) };
}

const TX_HASH = /^0x[0-9a-fA-F]{64}$/;

export async function recordPrivacyBridgeBurn(env: Env, auth: AuthContext, intentId: string, input: Record<string, unknown>) {
  const rawHash = typeof input.burn_tx_hash === "string" ? input.burn_tx_hash : "";
  if (!TX_HASH.test(rawHash)) {
    throw new OwnerzError("invalid_input", "burn_tx_hash must be a 0x-prefixed 32-byte transaction hash", 400);
  }
  // Tx hashes are case-insensitive hex; store and compare one canonical
  // form so the same burn re-recorded in another case is a duplicate,
  // not a "different burn" conflict.
  const burnTxHash = rawHash.toLowerCase();
  const row = await getIntent(env, auth, intentId);
  if (row.status === "completed") {
    throw new OwnerzError("already_completed", "Intent is completed; the attested message must not be replayed.", 409);
  }
  if (row.burn_tx_hash) {
    if (String(row.burn_tx_hash).toLowerCase() === burnTxHash) {
      // Idempotent re-record: return current state untouched, so an
      // attestation_ready intent never regresses to attestation_pending.
      return { intent: intentView(row), duplicate: true };
    }
    throw new OwnerzError("burn_already_recorded", "A different burn is already recorded for this intent. Resume from that burn; never re-pay.", 409);
  }
  // Compare-and-swap: only the first writer may set the burn. Two
  // concurrent records of different burns previously both passed the
  // read check and the last UPDATE silently overwrote the first burn,
  // breaking the never-re-pay recovery guarantee.
  const updated = await env.DB.prepare(
    "UPDATE privacy_bridge_intents SET burn_tx_hash = ?, status = 'attestation_pending', updated_at = ? WHERE id = ? AND account_id = ? AND burn_tx_hash IS NULL AND status != 'completed'",
  ).bind(burnTxHash, now(), intentId, auth.accountId).run();
  if (changedRows(updated) === 0) {
    const fresh = await getIntent(env, auth, intentId);
    if (fresh.status === "completed") {
      throw new OwnerzError("already_completed", "Intent is completed; the attested message must not be replayed.", 409);
    }
    if (String(fresh.burn_tx_hash ?? "").toLowerCase() === burnTxHash) {
      return { intent: intentView(fresh), duplicate: true };
    }
    throw new OwnerzError("burn_already_recorded", "A different burn is already recorded for this intent. Resume from that burn; never re-pay.", 409);
  }
  return { intent: intentView({ ...row, burn_tx_hash: burnTxHash, status: "attestation_pending" }), duplicate: false };
}

export async function completePrivacyBridgeIntent(env: Env, auth: AuthContext, intentId: string, input: Record<string, unknown>) {
  const rawHash = typeof input.claim_tx_hash === "string" ? input.claim_tx_hash : "";
  if (!TX_HASH.test(rawHash)) {
    throw new OwnerzError("invalid_input", "claim_tx_hash must be a 0x-prefixed 32-byte transaction hash", 400);
  }
  const claimTxHash = rawHash.toLowerCase();
  const row = await getIntent(env, auth, intentId);
  if (row.status === "completed") {
    if (String(row.claim_tx_hash ?? "").toLowerCase() === claimTxHash) return { intent: intentView(row), duplicate: true };
    throw new OwnerzError("already_completed", "Intent is already completed with a different claim tx.", 409);
  }
  if (!row.burn_tx_hash) {
    throw new OwnerzError("burn_not_recorded", "Record the burn tx before completing; recovery verifies the burn, never re-pays.", 409);
  }
  // Compare-and-swap: completion is a one-way transition. A concurrent
  // complete with a different claim tx must lose, not overwrite.
  const updated = await env.DB.prepare(
    "UPDATE privacy_bridge_intents SET claim_tx_hash = ?, status = 'completed', updated_at = ? WHERE id = ? AND account_id = ? AND status != 'completed' AND burn_tx_hash IS NOT NULL",
  ).bind(claimTxHash, now(), intentId, auth.accountId).run();
  if (changedRows(updated) === 0) {
    const fresh = await getIntent(env, auth, intentId);
    if (fresh.status === "completed" && String(fresh.claim_tx_hash ?? "").toLowerCase() === claimTxHash) {
      return { intent: intentView(fresh), duplicate: true };
    }
    if (fresh.status === "completed") {
      throw new OwnerzError("already_completed", "Intent is already completed with a different claim tx.", 409);
    }
    throw new OwnerzError("burn_not_recorded", "Record the burn tx before completing; recovery verifies the burn, never re-pays.", 409);
  }
  return { intent: intentView({ ...row, claim_tx_hash: claimTxHash, status: "completed" }), duplicate: false };
}

/** Poll Circle Iris (sandbox testnet / production mainnet) for the recorded burn. Source domain is the
 * chain where the burn happened: EVM domain inbound, Starknet (25) outbound. */
export async function getPrivacyBridgeIntent(
  env: Env, auth: AuthContext, intentId: string,
  deps: { fetchFn?: typeof fetch } = {},
) {
  const row = await getIntent(env, auth, intentId);
  if (!row.burn_tx_hash || row.status === "completed") return { intent: intentView(row) };
  // Fail closed on a stored row that no longer matches a known shape
  // (corrupt or legacy data): never guess a CCTP domain for it. The
  // intent's stored network must agree with its EVM chain.
  const burnTxHash = String(row.burn_tx_hash);
  const chainName = String(row.evm_chain ?? "");
  const evmChain = EVM_CHAINS.includes(chainName as PrivacyBridgeChain)
    ? evmConfig(chainName as PrivacyBridgeChain) : null;
  const intentNetwork = objectNetwork(row);
  const chainNetwork: Network = isPrivacyBridgeMainnetChain(chainName)
    ? "starknet-mainnet" : "starknet-sepolia";
  if (!TX_HASH.test(burnTxHash) || (row.direction !== "evm_to_pool" && row.direction !== "pool_to_evm")
    || !evmChain || chainNetwork !== intentNetwork) {
    throw new OwnerzError("intent_state_invalid", "Privacy Bridge intent state is invalid; recovery is paused rather than guessed.", 409);
  }
  const starknet = privacyBridgeStarknetConfig(env, intentNetwork);
  const sourceDomain = row.direction === "evm_to_pool"
    ? evmChain.cctpDomain
    : starknet.cctpDomain;
  const fetchFn = deps.fetchFn ?? fetch;
  let attestationStatus = "pending";
  // The attested message + attestation bytes are what the destination
  // claim (receiveMessage / InboundAnonymizer) consumes, so the popup
  // needs them verbatim. They are public CCTP data, never stored.
  let attestation: { status: string; message: string | null; attestation: string | null } | null = null;
  // Bounded hex only: CCTP messages/attestations are a few hundred bytes.
  // Anything else from upstream is dropped, never relayed to the popup
  // as claim calldata or stored as a status string.
  const boundedHex = (value: unknown): string | null =>
    typeof value === "string" && /^0x[0-9a-fA-F]{2,8192}$/.test(value) && value.length % 2 === 0
      ? value
      : null;
  try {
    const res = await fetchFn(
      `${starknet.irisApi}/v2/messages/${sourceDomain}?transactionHash=${encodeURIComponent(burnTxHash)}`,
      { signal: AbortSignal.timeout(4000) },
    );
    if (res.ok) {
      const data = await res.json() as { messages?: Array<{ status?: string; message?: string; attestation?: string }> };
      const first = Array.isArray(data.messages) ? data.messages[0] : undefined;
      attestationStatus =
        typeof first?.status === "string" && /^[a-z_]{1,32}$/.test(first.status)
          ? first.status
          : "pending";
      attestation = {
        status: attestationStatus,
        message: boundedHex(first?.message),
        attestation: boundedHex(first?.attestation),
      };
    } else if (res.status === 404) {
      attestationStatus = "not_indexed_yet";
    } else {
      attestationStatus = `iris_http_${res.status}`;
    }
  } catch {
    attestationStatus = "iris_unreachable_retry";
  }
  // Monotonic: once ready, a later flaky poll must not regress the intent.
  const status =
    attestationStatus === "complete" || row.status === "attestation_ready"
      ? "attestation_ready"
      : "attestation_pending";
  // Compare-and-swap on the state this poll read: if the intent completed
  // (or its burn changed) while Iris was being polled, this update must
  // not regress a completed intent back to attestation_pending/ready.
  const updated = await env.DB.prepare(
    "UPDATE privacy_bridge_intents SET attestation_status = ?, status = ?, updated_at = ? WHERE id = ? AND account_id = ? AND status != 'completed' AND burn_tx_hash IN (?)",
  ).bind(attestationStatus, status, now(), intentId, auth.accountId, row.burn_tx_hash).run();
  if (changedRows(updated) === 0) {
    const fresh = await getIntent(env, auth, intentId);
    return { intent: intentView(fresh) };
  }
  return {
    intent: intentView({ ...row, attestation_status: attestationStatus, status }),
    attestation: attestation ?? { status: attestationStatus, message: null, attestation: null },
  };
}
