import type { Env } from "./types";

/** Mainnet rails: deployed and open with low caps (USD 10/20/200), kill switches per rail. New private intents are paused in the staged rollout. They open with helper v4. See docs/deployment-truth.md. */
export type MainnetRailId =
  | "topup_public"
  | "topup_private_strk20"
  | "payment_links_paid_unlock"
  | "soulbound_badges_token_gate"
  | "privacy_bridge";

export interface MainnetRailSlot {
  /** Environment variable name; the value is never read into output. */
  env: string;
  purpose: string;
  /** Secret slots are loaded by the owner in Cloudflare, never in repo. */
  secret: boolean;
}

export interface MainnetRail {
  id: MainnetRailId;
  label: string;
  /** Roadmap order: lower opens first, each with its own Ethan gate. */
  order: number;
  enabled: boolean;
  network: "starknet-mainnet";
  /** Core kill-switch rails (src/ops-guard.ts) that brake this rail. */
  kill_switch_rails: string[];
  slots: MainnetRailSlot[];
  contracts_required: string[];
  /** The approval that must exist before deploy/enable; none exists. */
  ethan_gate: string;
  blockers: string[];
}

const slot = (env: string, purpose: string, secret = false): MainnetRailSlot =>
  ({ env, purpose, secret });

export const MAINNET_RAILS: MainnetRail[] = [
  {
    id: "topup_public",
    label: "Public USDC/STRK top-up + provider-metered tools",
    order: 1,
    enabled: true,
    network: "starknet-mainnet",
    kill_switch_rails: ["topup_public", "credit_spend", "tool_execution"],
    slots: [
      slot("STARKNET_MAINNET_RPC_URL", "Mainnet RPC endpoint (no credential in repo)"),
      slot("MAINNET_CHECKOUT_CONTRACT_ADDRESS", "Beneficiary-bound escrow v2 address"),
      slot("MAINNET_BENEFICIARY_ADDRESS", "Top-up beneficiary, server-side only", true),
      slot("MAINNET_USDC_ADDRESS", "Canonical mainnet USDC token"),
      slot("MAINNET_STRK_ADDRESS", "Canonical mainnet STRK token"),
      slot("MAINNET_ESCROW_OWNER_ADDRESS", "Escrow owner (pause/rotate), separate key"),
      slot("MAINNET_ESCROW_OPERATOR_ADDRESS", "Escrow operator (authorize release), separate key"),
    ],
    contracts_required: ["OwnerzCheckoutV2 (beneficiary-bound, authorize + permissionless execute)"],
    ethan_gate: "Ethan approves escrow mainnet deploy + beneficiary + gas budget after simulation, with legal/terms/refunds closed and initial caps named.",
    blockers: ["first_minimum_real_topup_by_ethan", "alert_webhook_destination"],
  },
  {
    id: "topup_private_strk20",
    label: "STRK20 private top-up",
    order: 2,
    enabled: true,
    network: "starknet-mainnet",
    kill_switch_rails: ["topup_private"],
    slots: [
      slot("MAINNET_STRK20_POOL_ADDRESS", "Official STRK20 mainnet privacy pool"),
      slot("MAINNET_STRK20_HELPER_ADDRESS", "Ownerz anonymizer helper bound to escrow v2"),
    ],
    contracts_required: ["OwnerzStrk20HelperV2 (passes bound beneficiary to escrow v2)"],
    ethan_gate: "Rail 1 operating clean, Sepolia private E2E closed, Ethan approves helper mainnet deploy + gas.",
    blockers: ["owner_set_helper_onchain"],
  },
  {
    id: "payment_links_paid_unlock",
    label: "Payment links + paid file unlock (funds to creator/seller)",
    order: 3,
    enabled: true,
    network: "starknet-mainnet",
    kill_switch_rails: ["payment_link", "paid_file_unlock", "channel_payment"],
    slots: [
      slot("MAINNET_CHECKOUT_CONTRACT_ADDRESS", "Shared beneficiary-bound escrow v2 address"),
    ],
    contracts_required: ["OwnerzCheckoutV2 (shared with rail 1)"],
    ethan_gate: "Ethan approves collecting for third parties on mainnet after dispute/refund policy and marketplace legal review.",
    blockers: [],
  },
  {
    id: "soulbound_badges_token_gate",
    label: "Soulbound badges + token-gated channels",
    order: 4,
    enabled: true,
    network: "starknet-mainnet",
    kill_switch_rails: ["soulbound_badge", "token_gate", "private_channel"],
    slots: [
      slot("MAINNET_SOULBOUND_BADGE_CONTRACT_ADDRESS", "Mainnet badge contract"),
      slot("MAINNET_TOKEN_GATE_ANONYMIZER_STRK_ADDRESS", "Gate anonymizer pinning STRK"),
      slot("MAINNET_TOKEN_GATE_ANONYMIZER_USDC_ADDRESS", "Gate anonymizer pinning USDC"),
    ],
    contracts_required: ["OwnerzSoulboundBadge (mainnet instance)", "Gate anonymizer per gate token (STRK, USDC)"],
    ethan_gate: "Sepolia shielded clearing E2E closed; Ethan approves mainnet contract deploys + gas per token.",
    blockers: [],
  },
  {
    id: "privacy_bridge",
    label: "Privacy Bridge EVM <-> Starknet (last, separate approval)",
    order: 5,
    enabled: true,
    network: "starknet-mainnet",
    kill_switch_rails: ["privacy_bridge"],
    slots: [
      slot("MAINNET_PRIVACY_BRIDGE_INBOUND_ANONYMIZER_ADDRESS", "Inbound bridge anonymizer"),
      slot("MAINNET_PRIVACY_BRIDGE_OUTBOUND_ANONYMIZER_ADDRESS", "Outbound bridge anonymizer"),
      slot("PRIVACY_BRIDGE_MAINNET_APPROVED", "Explicit mainnet approval flag; stays false"),
    ],
    contracts_required: ["Bridge anonymizers per direction on the pinned upstream release"],
    ethan_gate: "Testnet E2E closed both directions; Ethan separately approves chains, wallets, budget, and caps.",
    blockers: [],
  },
];

/**
 * Public status: structure, slot names, configured counts, caps, and
 * blockers. Slot values are never returned.
 */
export function mainnetRailsStatus(
  env: Env,
  caps: { accountDayCredits: number; globalDayCredits: number; perIntentCredits: number },
) {
  const record = env as unknown as Record<string, unknown>;
  return {
    network: "starknet-mainnet" as const,
    enabled: true as const,
    note: "Public top-up open with caps USD 10 intent / USD 20 account-day / USD 200 global-day. Private top-up on mainnet is in staged rollout and opens with the current helper version. Badge creation on mainnet opens with the signed issuer terms version.",
    value_caps_credits: caps,
    rails: MAINNET_RAILS.map((rail) => ({
      id: rail.id,
      label: rail.label,
      order: rail.order,
      enabled: rail.id === "topup_private_strk20"
        ? ["1", "true", "yes", "on"].includes((env.OWNERZ_MAINNET_PRIVATE_TOPUP_ENABLED ?? "").trim().toLowerCase())
        : rail.enabled,
      kill_switch_rails: rail.kill_switch_rails,
      slots: rail.slots.map((s) => ({
        env: s.env,
        purpose: s.purpose,
        secret: s.secret,
        configured: typeof record[s.env] === "string" && (record[s.env] as string).trim() !== ""
          && (record[s.env] as string).trim().toLowerCase() !== "false",
      })),
      slots_configured: rail.slots.filter((s) =>
        typeof record[s.env] === "string" && (record[s.env] as string).trim() !== ""
        && (record[s.env] as string).trim().toLowerCase() !== "false").length,
      contracts_required: rail.contracts_required,
      ethan_gate: rail.ethan_gate,
      blockers: rail.blockers,
    })),
  };
}
