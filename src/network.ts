import { OwnerzError, type Env } from "./types";

/**
 * Network abstraction (Phase 0, slices 0.1-0.5).
 *
 * `network` is server-side context for identity, balance, credential,
 * job, ledger, receipt, and payment rail. Starknet Sepolia is the only
 * enabled network. Starknet mainnet exists as a type, a chain constant,
 * an empty configuration slot, and a zero balance row shape — and is
 * hard-disabled: no environment flag, request field, or configuration
 * value can enable it in this phase. Enabling mainnet requires a
 * separate explicit approval, legal review, and a code change that
 * flips NETWORKS_ENABLED, per docs/evidence-and-truth-sheet.md.
 *
 * Testnet and mainnet credits are never converted or mixed.
 */
export type Network = "starknet-sepolia" | "starknet-mainnet";

export const DEFAULT_NETWORK: Network = "starknet-sepolia";

export interface NetworkInfo {
  network: Network;
  /** Starknet chain id string as reported by RPC / SNIP-12 domain. */
  chainId: string;
  label: string;
  testnet: boolean;
}

export const NETWORKS: Record<Network, NetworkInfo> = {
  "starknet-sepolia": {
    network: "starknet-sepolia",
    chainId: "SN_SEPOLIA",
    label: "Starknet Sepolia testnet",
    testnet: true,
  },
  "starknet-mainnet": {
    network: "starknet-mainnet",
    chainId: "SN_MAIN",
    label: "Starknet mainnet",
    testnet: false,
  },
};

/**
 * Hard enablement table. Mainnet is `false` in code, not behind an
 * environment flag: configuration alone must never turn real money on.
 */
export const NETWORKS_ENABLED: Record<Network, boolean> = {
  "starknet-sepolia": true,
  "starknet-mainnet": false,
};

export function isNetwork(value: unknown): value is Network {
  return value === "starknet-sepolia" || value === "starknet-mainnet";
}

/** Parse an untrusted network value; anything unknown fails closed. */
export function parseNetwork(value: unknown): Network {
  if (isNetwork(value)) return value;
  throw new OwnerzError(
    "invalid_network",
    "network must be starknet-sepolia or starknet-mainnet",
    400,
  );
}

export function networkForChainId(chainId: string | undefined | null): Network | null {
  const normalized = (chainId ?? "").trim();
  for (const info of Object.values(NETWORKS)) {
    if (info.chainId === normalized) return info.network;
  }
  return null;
}

export function chainIdForNetwork(network: Network): string {
  return NETWORKS[network].chainId;
}

export function isNetworkEnabled(network: Network): boolean {
  return NETWORKS_ENABLED[network] === true;
}

/**
 * Gate every entry point that could spend, credit, or create value on a
 * network. Mainnet is rejected with a human error before any balance,
 * intent, or provider work happens; no credits are charged.
 */
export function requireNetworkEnabled(network: Network): Network {
  if (!isNetworkEnabled(network)) {
    throw new OwnerzError(
      "network_not_enabled",
      "Starknet mainnet is not enabled on Ownerz yet. Mainnet credits cannot be bought, spent, or moved until mainnet is explicitly approved and opened. No credits were charged.",
      503,
      { network, mainnet_enabled: false },
    );
  }
  return network;
}

/** The network an authenticated context operates on (Sepolia default). */
export function authNetwork(auth: { network?: Network } | null | undefined): Network {
  return auth?.network && isNetwork(auth.network) ? auth.network : DEFAULT_NETWORK;
}

export interface NetworkConfig {
  network: Network;
  chainId: string;
  enabled: boolean;
  rpcUrl: string | null;
  checkoutContractAddress: string | null;
  beneficiaryAddress: string | null;
  usdcAddress: string | null;
  strkAddress: string | null;
  strk20PoolAddress: string | null;
  strk20HelperAddress: string | null;
}

function clean(value: string | undefined | null): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed ? trimmed : null;
}

/**
 * Per-network configuration read from Env. Sepolia reads the existing
 * variables unchanged. Mainnet reads MAINNET_* variables that are
 * deliberately unset in production, so mainnet is unconfigured by
 * construction as well as disabled by NETWORKS_ENABLED. Reading this
 * config never enables anything.
 */
export function resolveNetworkConfig(env: Env, network: Network): NetworkConfig {
  if (network === "starknet-mainnet") {
    return {
      network,
      chainId: NETWORKS[network].chainId,
      enabled: false,
      rpcUrl: clean(env.STARKNET_MAINNET_RPC_URL),
      checkoutContractAddress: clean(env.MAINNET_CHECKOUT_CONTRACT_ADDRESS),
      beneficiaryAddress: clean(env.MAINNET_BENEFICIARY_ADDRESS),
      usdcAddress: clean(env.MAINNET_USDC_ADDRESS),
      strkAddress: clean(env.MAINNET_STRK_ADDRESS),
      strk20PoolAddress: clean(env.MAINNET_STRK20_POOL_ADDRESS),
      strk20HelperAddress: clean(env.MAINNET_STRK20_HELPER_ADDRESS),
    };
  }
  return {
    network,
    chainId: NETWORKS[network].chainId,
    enabled: true,
    rpcUrl: clean(env.STARKNET_RPC_URL),
    checkoutContractAddress: clean(env.CHECKOUT_CONTRACT_ADDRESS),
    beneficiaryAddress: clean(env.BENEFICIARY_ADDRESS) ?? clean(env.TREASURY_ADDRESS),
    usdcAddress: clean(env.USDC_ADDRESS),
    strkAddress: clean(env.STRK_ADDRESS),
    strk20PoolAddress: clean(env.STRK20_POOL_ADDRESS),
    strk20HelperAddress: clean(env.STRK20_HELPER_ADDRESS),
  };
}

/**
 * Network stored on a credential/object row. Anything that is not a
 * known network fails closed (null): a corrupt row must never silently
 * become Sepolia and spend from the Sepolia balance.
 */
export function credentialNetwork(value: unknown): Network | null {
  return isNetwork(value) ? value : null;
}

/**
 * A loose `network` field in a request body is never trusted to select
 * a balance: the credential's network is the only network. If the body
 * names a different network the request is rejected before any debit,
 * intent, or provider work; naming the credential's own network is a
 * no-op. Absent field is fine (the credential decides).
 */
export function assertBodyNetworkMatchesAuth(
  auth: { network?: Network } | null | undefined,
  body: Record<string, unknown> | null | undefined,
): Network {
  const network = authNetwork(auth);
  if (body && Object.prototype.hasOwnProperty.call(body, "network")
      && body.network !== undefined && body.network !== null) {
    const requested = parseNetwork(body.network);
    if (requested !== network) {
      throw new OwnerzError(
        "network_mismatch",
        `This credential operates on ${network}; it cannot spend, credit, or create value on ${requested}. The network comes from the credential, never from the request body. No credits were charged.`,
        403,
        { network, requested_network: requested },
      );
    }
  }
  return network;
}

/**
 * Validate a stored (network, chain_id) pair for consistency. Returns
 * the network, or throws fail-closed on a corrupt/mismatched pair.
 */
export function assertNetworkMatchesChainId(
  networkValue: unknown,
  chainId: unknown,
): Network {
  const network = credentialNetwork(networkValue);
  const chainNetwork = networkForChainId(
    typeof chainId === "string" ? chainId : null,
  );
  if (!network || !chainNetwork || network !== chainNetwork) {
    throw new OwnerzError(
      "network_chain_mismatch",
      "Stored network and chain_id disagree; this record cannot be credited or spent from. No credits were charged.",
      409,
      { network: typeof networkValue === "string" ? networkValue : null },
    );
  }
  return network;
}

/**
 * Per-object network binding (Phase 0 slice 0.7).
 *
 * Payment links, paid file unlocks, soulbound badges/claims, private
 * channels (including their payment links and token-gate challenges),
 * and Privacy Bridge intents each store the network they were created
 * on (migration 0036, default starknet-sepolia for pre-existing rows).
 * Creation binds the creator credential's network and is rejected while
 * that network is disabled, so no mainnet object can be created today.
 * Paying, claiming, clearing, or completing an object from another
 * network is rejected before any intent, RPC, or provider work.
 */

/** Network a new object is created on: the credential's, enabled only. */
export function creationNetwork(
  auth: { network?: Network } | null | undefined,
): Network {
  return requireNetworkEnabled(authNetwork(auth));
}

/**
 * Stored network of an existing object row. A missing/corrupt value
 * fails closed: it must never silently become Sepolia and let a
 * mainnet (or unknown) object be paid or claimed on Sepolia.
 */
export function objectNetwork(row: Record<string, unknown>): Network {
  const network = credentialNetwork(row.network);
  if (!network) {
    throw new OwnerzError(
      "object_network_invalid",
      "This record has no valid network and cannot be paid, claimed, or completed. No credits were charged.",
      409,
    );
  }
  return network;
}

/**
 * Gate acting on an existing object: its network must be enabled, and
 * when the caller acts under a credential, the credential's network
 * must match the object's. Public pay/claim paths pass no credential;
 * the object's own network (plus the intent/claim binding) decides.
 */
export function assertObjectNetwork(
  row: Record<string, unknown>,
  auth?: { network?: Network } | null,
): Network {
  const network = objectNetwork(row);
  if (auth && authNetwork(auth) !== network) {
    throw new OwnerzError(
      "cross_network_object",
      `This record belongs to ${network}; a ${authNetwork(auth)} credential cannot pay, claim, or complete it. No credits were charged.`,
      403,
      { network, credential_network: authNetwork(auth) },
    );
  }
  requireNetworkEnabled(network);
  return network;
}

/** Two stored records (object + its intent/claim/challenge) must agree. */
export function assertSameObjectNetwork(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): Network {
  const networkA = objectNetwork(a);
  const networkB = objectNetwork(b);
  if (networkA !== networkB) {
    throw new OwnerzError(
      "cross_network_object",
      "These records belong to different networks and cannot be combined. No credits were charged.",
      409,
      { network: networkA, other_network: networkB },
    );
  }
  return networkA;
}
