// Privacy Bridge (starkware-libs/privacy-bridge, Apache-2.0): moves USDC
// between EVM chains and the STRK20 pool over Circle CCTP, through its own
// Inbound/Outbound anonymizer contracts, so funding and withdrawal sides
// are not linked on-chain.
//
// Ownerz integration is gated by design: this module only reports status
// and builds a validated, non-executable plan. It never custodies funds,
// keys, or viewing keys, never signs, and never touches mainnet. Real
// execution requires the upstream bridge-core engine (early, 0.1.x via
// GitHub Packages), verified anonymizer addresses per network, a testnet
// end-to-end proof, legal review, and explicit mainnet approval.

import { OwnerzError, type Env } from "./types";

export const PRIVACY_BRIDGE_REPO = "https://github.com/starkware-libs/privacy-bridge";

const DIRECTIONS = ["evm_to_pool", "pool_to_evm"] as const;
const EVM_CHAINS = ["base_sepolia", "ethereum_sepolia", "base", "ethereum"] as const;

export type PrivacyBridgeDirection = (typeof DIRECTIONS)[number];
export type PrivacyBridgeChain = (typeof EVM_CHAINS)[number];

function flag(value: string | undefined): boolean {
  return value === "true" || value === "1";
}

export function privacyBridgeStatus(env: Env) {
  const enabled = flag(env.PRIVACY_BRIDGE_ENABLED);
  const mainnetApproved = flag(env.PRIVACY_BRIDGE_MAINNET_APPROVED);
  return {
    tool: "privacy_bridge",
    status: enabled ? "gated_plan_only" : "gated_not_enabled",
    execution_enabled: false,
    mainnet_enabled: false,
    mainnet_approved: mainnetApproved,
    network: "testnet_only",
    upstream: {
      repo: PRIVACY_BRIDGE_REPO,
      license: "Apache-2.0",
      maturity: "early_0_1_x_github_packages_not_a_pinned_dependency",
      parts: ["packages/bridge-anonymizers", "packages/bridge-core", "apps/bridge"],
      anonymizers: ["InboundAnonymizer", "OutboundAnonymizer"],
      rail: "Circle CCTP USDC",
    },
    honest_limits: [
      "Plan only: no funds move, nothing is signed, and no credits are charged.",
      "Ownerz never asks for or stores a wallet private key, seed, or STRK20 viewing key.",
      "Bridge amounts and timing on the EVM and CCTP legs are public; the pool note is private, this is not absolute anonymity.",
      "STRK20 wallet signatures and viewing keys remain classical, not PQC.",
      "Anonymizer addresses must be re-verified against the upstream bridge-core config per network before any execution.",
    ],
    gates_before_execution: [
      "PRIVACY_BRIDGE_ENABLED=true after a verified testnet end-to-end proof",
      "upstream bridge-core version pinned and audited for the exact flow",
      "legal review for cross-chain value movement",
      "explicit mainnet approval naming chain, wallet, and budget (PRIVACY_BRIDGE_MAINNET_APPROVED)",
    ],
  };
}

function parseAmountUsd(value: unknown): { display: string; microUsdc: string } {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  if (!/^\d+(\.\d{1,6})?$/.test(text)) {
    throw new OwnerzError("invalid_input", "amount_usd must be a decimal with at most 6 places, for example 25 or 25.50", 400);
  }
  const [whole, fraction = ""] = text.split(".");
  const micro = BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, "0"));
  if (micro < 1_000_000n || micro > 1_000_000_000n) {
    throw new OwnerzError("invalid_input", "amount_usd must be between 1 and 1000 for a gated bridge plan", 400);
  }
  return { display: `${whole}.${fraction.padEnd(2, "0").slice(0, 2)}`, microUsdc: micro.toString() };
}

export function planPrivacyBridge(env: Env, input: Record<string, unknown>) {
  const direction = input.direction ?? "evm_to_pool";
  if (!DIRECTIONS.includes(direction as PrivacyBridgeDirection)) {
    throw new OwnerzError("invalid_input", `direction must be one of: ${DIRECTIONS.join(", ")}`, 400);
  }
  const chain = input.evm_chain ?? "base_sepolia";
  if (!EVM_CHAINS.includes(chain as PrivacyBridgeChain)) {
    throw new OwnerzError("invalid_input", `evm_chain must be one of: ${EVM_CHAINS.join(", ")}`, 400);
  }
  const isMainnetChain = chain === "base" || chain === "ethereum";
  if (isMainnetChain && !flag(env.PRIVACY_BRIDGE_MAINNET_APPROVED)) {
    throw new OwnerzError(
      "privacy_bridge_mainnet_not_approved",
      "Mainnet Privacy Bridge plans are disabled. Use a Sepolia testnet chain; mainnet requires explicit approval and legal review.",
      403,
    );
  }
  const amount = parseAmountUsd(input.amount_usd ?? "25");
  const inbound = direction === "evm_to_pool";
  return {
    ...privacyBridgeStatus(env),
    plan: {
      direction,
      evm_chain: chain,
      starknet_network: isMainnetChain ? "mainnet_blocked" : "sepolia",
      asset: "USDC",
      amount_usd: amount.display,
      amount_micro_usdc: amount.microUsdc,
      credits_charged: 0,
      executable: false,
      steps: inbound
        ? [
            "User signs in their own EVM wallet; Ownerz never sees the key.",
            "USDC leaves the EVM wallet over Circle CCTP toward Starknet.",
            "InboundAnonymizer binds the attested CCTP message to a private STRK20 note in one transaction (privacy_invoke + privacy_compute).",
            "Shielded balance can then fund Ownerz credits through the existing private STRK20 top-up.",
          ]
        : [
            "User authorizes the pool withdrawal in their own Starknet wallet; viewing key never leaves the wallet.",
            "OutboundAnonymizer moves shielded USDC into the outbound CCTP flow.",
            "Circle CCTP delivers USDC to the destination EVM wallet.",
            "Funding and withdrawal sides are not linked on-chain by the anonymizer pair; amounts and timing remain public.",
          ],
      next_action: "No action taken. This is a gated plan; execution stays off until the gates in gates_before_execution are met.",
    },
  };
}
