import { OwnerzError } from "./types";
import type { Network } from "./network";

/**
 * Marginal-cost classification (Phase 0 slice 0.6).
 *
 * One table classifies every catalog tool by what one more run costs
 * Ownerz, and on which networks it may run:
 *
 * - `none`: local or deterministic hosted work with no provider bill.
 *   Paid deterministic tools stay on Sepolia with test credits.
 * - `external_free_capped`: a free third-party API behind hard caps and
 *   caching (crt.sh, Wikimedia, ERC-8004 registry reads, discovery).
 *   Stays on Sepolia while the cost is negligible; a kill switch applies
 *   if that stops being true.
 * - `storage`: retained bytes priced by size x time. Stays on Sepolia
 *   only inside the small declared testnet caps below; real tiers are
 *   mainnet work.
 * - `metered_provider`: Ownerz pays a provider per run (Cloudflare
 *   Images / Workers AI / Browser Rendering, hosted ZOR bandwidth,
 *   Lumo inference on the Ownerz key). These run on Starknet mainnet
 *   only, paid with mainnet credits. On Sepolia, quote and run reject
 *   before any reserve or provider call, with no charge.
 *
 * Two tools are mode-split: `private_agent` and `proton_translate` in
 * bring-your-own-key (session key) mode cost Ownerz nothing — the user
 * pays Proton — so that mode stays on Sepolia. Their Ownerz-key mode is
 * metered and mainnet-only (`mainnet_only_modes`). Hosted tools the
 * agent invokes still obey the credential's network.
 *
 * `image_resize` is local and free in the web app, but the hosted agent
 * path runs on Cloudflare Images (account-wide transform quota), so the
 * hosted tool is metered/mainnet-only; the local web resize is
 * unaffected and never reaches this gate.
 *
 * There is deliberately no internal-account exception: the roadmap's
 * optional owner-account testnet allowance is not implemented, so no
 * account can run metered tools on Sepolia.
 */
export type MarginalCost =
  | "none"
  | "metered_provider"
  | "storage"
  | "external_free_capped";

export interface ToolCostClassification {
  marginal_cost: MarginalCost;
  networks: Network[];
  /** Modes of this tool that are mainnet-only even though the tool
   *  itself also runs on Sepolia (bring-your-own-key modes). */
  mainnet_only_modes?: string[];
  /** Honest declaration shipped with the manifest (caps, mode split). */
  cost_note?: string;
}

const BOTH: Network[] = ["starknet-sepolia", "starknet-mainnet"];
const MAINNET_ONLY: Network[] = ["starknet-mainnet"];
const SEPOLIA_ONLY: Network[] = ["starknet-sepolia"];

const none = (): ToolCostClassification => ({ marginal_cost: "none", networks: [...BOTH] });
const externalFree = (note: string): ToolCostClassification => ({
  marginal_cost: "external_free_capped", networks: [...BOTH], cost_note: note,
});
const metered = (note: string): ToolCostClassification => ({
  marginal_cost: "metered_provider", networks: [...MAINNET_ONLY], cost_note: note,
});
const storage = (note: string): ToolCostClassification => ({
  marginal_cost: "storage", networks: [...BOTH], cost_note: note,
});

const METERED_NOTE =
  "Mainnet only: Ownerz pays a provider for every run, so this tool is paid with mainnet credits and does not run on Sepolia testnet. Mainnet is not open yet.";

export const TOOL_COST_CLASSIFICATION: Record<string, ToolCostClassification> = {
  // Deterministic hosted tools (no provider bill): Sepolia + mainnet.
  pdf_to_text: none(),
  pdf_to_markdown: none(),
  text_to_pdf: none(),
  markdown_to_pdf: none(),
  redact_pii: none(),
  summarize: none(),
  get_balance: none(),
  verify_receipt: none(),
  clean_metadata: none(),
  secret_scan: none(),
  detect_pii: none(),
  json_validate_repair: none(),
  extract_palette: none(),
  qr_generate: none(),
  // Local Private Brain tools: user device, user vault, no hosted cost.
  context_status: none(),
  context_search: none(),
  context_pack: none(),
  remember: none(),
  recall: none(),
  forget: none(),
  export_context: none(),
  // Web-only local tools.
  responsive_preview: none(),
  mp4_to_mp3: none(),
  local_node: none(),
  // Native account objects: no provider bill; the object carries its
  // own network (slice 0.7) and mainnet creation stays disabled until
  // mainnet opens.
  payment_links: none(),
  soulbound_badges: none(),
  usernames: none(),
  privacy_bridge: {
    marginal_cost: "none",
    networks: [...SEPOLIA_ONLY],
    cost_note:
      "Testnet only: Base/Ethereum Sepolia to Starknet Sepolia. Mainnet bridge is a separate gated rail and is refused.",
  },
  // Free external APIs behind hard caps + caching.
  cert_search: externalFree("Free crt.sh lookups, cached 1 hour, daily caps; stays on testnet while the provider cost is negligible."),
  wikipedia_search: externalFree("Free Wikimedia API via Ownerz proxy, cached 1 hour, daily caps; stays on testnet while the provider cost is negligible."),
  agent_discovery: externalFree("Free read-only ERC-8004 registry reads, cached and capped."),
  tool_discovery: externalFree("Free read-only discovery over Ownerz manifests; external registry reads are capped."),
  // Storage: retained bytes, small declared testnet caps, priced by
  // size x retention in test credits.
  hosted_memory: storage(
    "Storage priced by size x retention. Testnet caps: 100,000 characters per memory, 5 MB and 500 memories per account, retention up to 365 days.",
  ),
  private_channels: storage(
    "Storage priced by channel lifetime; encrypted files priced by size x remaining lifetime. Testnet caps: channel up to 7 days, files up to 5 MB each, 50 files / 25 MB per channel, ciphertext deleted at expiry.",
  ),
  paid_file_unlock: storage(
    "Storage listing fee priced by size x days listed. Testnet caps: file up to 5 MB, listing up to 30 days, ciphertext and wrapped key deleted after expiry/download window.",
  ),
  // Metered provider tools: mainnet only.
  ocr_image: metered(METERED_NOTE),
  remove_background: metered(METERED_NOTE),
  website_screenshot: metered(METERED_NOTE),
  transcribe_video: metered(METERED_NOTE),
  zor_proxy: metered(
    "Mainnet only: hosted ZOR fetches and session packs spend Ownerz bandwidth/CPU per request, so they are paid with mainnet credits and do not run on Sepolia testnet. Mainnet is not open yet.",
  ),
  image_resize: metered(
    "Hosted resize runs on Cloudflare Images and is mainnet only for agents. Resizing in the web app is local in your browser and stays free on any network.",
  ),
  // Mode-split metered tools: bring-your-own-key stays on Sepolia,
  // Ownerz-key mode is mainnet-only.
  private_agent: {
    marginal_cost: "metered_provider",
    networks: [...BOTH],
    mainnet_only_modes: ["ownerz_key"],
    cost_note:
      "Bring your own Lumo session key and you pay Proton: that mode runs on Sepolia. Ownerz-key mode bills inference to Ownerz and is mainnet only; mainnet is not open yet.",
  },
  proton_translate: {
    marginal_cost: "metered_provider",
    networks: [...BOTH],
    mainnet_only_modes: ["ownerz_key"],
    cost_note:
      "Bring your own Lumo session key and you pay Proton: that mode runs on Sepolia. Ownerz-key mode bills translation to Ownerz and is mainnet only; mainnet is not open yet.",
  },
};

/** Classification for a tool id; unknown ids fail closed. */
export function toolCostClassification(toolId: string): ToolCostClassification {
  const entry = TOOL_COST_CLASSIFICATION[toolId];
  if (!entry) {
    throw new OwnerzError(
      "invalid_tool_manifest",
      `tool ${toolId} has no marginal-cost classification; it cannot be quoted or run`,
      500,
    );
  }
  return entry;
}

export function isMainnetOnlyTool(toolId: string): boolean {
  const entry = TOOL_COST_CLASSIFICATION[toolId];
  return Boolean(entry) && entry.networks.length === 1
    && entry.networks[0] === "starknet-mainnet";
}

/** Catalog card badge for the classification, or null when unremarkable. */
export function toolNetworkBadge(toolId: string): string | null {
  const entry = TOOL_COST_CLASSIFICATION[toolId];
  if (!entry) return null;
  // image_resize is free/local in the web app; only the hosted path
  // is mainnet-only, and the badge must not claim otherwise.
  if (toolId === "image_resize") return "Hosted: Mainnet only";
  if (isMainnetOnlyTool(toolId)) return "Mainnet only";
  if (entry.mainnet_only_modes?.length) return "Ownerz-key: Mainnet only";
  return null;
}

/**
 * Gate quote/run (and every metered entry point) on the credential's
 * network, before any reserve, debit, or provider call. `mode` is the
 * tool mode when the tool is mode-split (e.g. "ownerz_key" vs
 * "session_key"); omitting it gates on the tool-level networks only.
 */
export function assertToolAvailableOnNetwork(
  toolId: string,
  network: Network,
  mode?: string,
): ToolCostClassification {
  const entry = toolCostClassification(toolId);
  const modeBlocked = Boolean(mode)
    && entry.mainnet_only_modes?.includes(mode!)
    && network !== "starknet-mainnet";
  if (modeBlocked || !entry.networks.includes(network)) {
    throw new OwnerzError(
      "tool_unavailable_on_network",
      "This tool runs on Mainnet because it has a real provider cost. No credits were charged.",
      403,
      {
        tool_id: toolId,
        network,
        networks: entry.networks,
        marginal_cost: entry.marginal_cost,
        ...(mode ? { mode } : {}),
        ...(entry.mainnet_only_modes
          ? { mainnet_only_modes: entry.mainnet_only_modes }
          : {}),
        mainnet_enabled: false,
      },
    );
  }
  return entry;
}
