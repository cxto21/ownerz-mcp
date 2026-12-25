import { OwnerzError } from "./types";
import type { Network } from "./network";

/**
 * Marginal-cost classification (Phase 0 slice 0.6).
 *
 * One table classifies every catalog tool by what one more run costs
 * Ownerz, and on which networks it may run:
 *
 * - `none`: local or deterministic hosted work with no provider bill.
 *   Runs on Sepolia (test credits) and mainnet (mainnet credits).
 * - `external_free_capped`: a free third-party API behind hard caps and
 *   caching (crt.sh, Wikimedia, ERC-8004 registry reads, discovery).
 *   Runs on both networks while the cost is negligible; a kill switch
 *   applies if that stops being true.
 * - `storage`: retained bytes priced by size x time, inside the small
 *   declared caps below, on Sepolia and mainnet.
 * - `metered_provider`: Ownerz pays a provider per run (Cloudflare
 *   Images / Workers AI / Browser Rendering, hosted ZOR bandwidth,
 *   Lumo inference on the Ownerz key). These run on Starknet mainnet
 *   only, paid with mainnet credits — mainnet is open, so they are
 *   runnable after a mainnet top-up. On Sepolia, quote and run reject
 *   before any reserve or provider call, with no charge.
 *
 * Two tools are mode-split: `private_agent` and `proton_translate` in
 * bring-your-own-key (session key) mode cost Ownerz nothing — the user
 * pays Proton — so that mode runs on either network. Their Ownerz-key
 * mode is metered and mainnet-only (`mainnet_only_modes`), live when
 * the LUMO_API_KEY secret is configured. Hosted tools the agent
 * invokes still obey the credential's network. Welcome credits are
 * Sepolia-only; the mainnet trial is 25 credits once per wallet with
 * a 30-day expiry, spendable only on non-metered tools (spend-wall
 * below). Mainnet top-ups run under the mainnet caps (USD 10 per
 * intent, USD 20 per account per day, USD 200 global per day).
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
  "Mainnet only: Ownerz pays a provider for every run, so this tool is paid with mainnet credits and does not run on Sepolia testnet. Mainnet is open: switch the network selector to mainnet and top up (caps USD 10 per intent, USD 20 per account per day, USD 200 global per day); Trial credits cannot pay for it; topped-up mainnet credits are required.";

export const TOOL_COST_CLASSIFICATION: Record<string, ToolCostClassification> = {
  // Deterministic hosted tools (no provider bill): Sepolia + mainnet.
  pdf_to_text: none(),
  pdf_to_markdown: none(),
  text_to_pdf: none(),
  invoice_pdf: none(),
  markdown_to_pdf: none(),
  redact_pii: none(),
  summarize: none(),
  get_balance: none(),
  verify_receipt: none(),
  clean_metadata: none(),
  media_inspect: none(),
  secret_scan: none(),
  detect_pii: none(),
  json_validate_repair: none(),
  // Developer pack: deterministic, no provider bill, no fetch, no secrets.
  jwt_decode: none(),
  regex_test: none(),
  text_diff: none(),
  cron_explain: none(),
  csv_json_convert: none(),
  url_safety_check: none(),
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
  media_studio: none(),
  image_filter: none(),
  image_crop: none(),
  image_resize_compress: none(),
  image_convert: none(),
  image_watermark: none(),
  image_blur_region: none(),
  audio_effects: none(),
  audio_trim: none(),
  audio_normalize: none(),
  audio_convert_wav: none(),
  video_trim: none(),
  video_mute: none(),
  video_speed: none(),
  video_poster: none(),
  video_extract_audio: none(),
  video_resize_compress: none(),
  expiry_center: none(),
  // Everyday tools batches A-E.
  pdf_merge: none(),
  pdf_split: none(),
  pdf_compress: none(),
  pdf_rotate_pages: none(),
  pdf_organize_pages: none(),
  pdf_to_images: none(),
  images_to_pdf: none(),
  pdf_sign_fill: none(),
  pdf_password_protect: none(),
  pdf_to_word: none(),
  office_to_pdf: none(),
  ocr_searchable_pdf: none(),
  heic_to_jpg: none(),
  video_to_gif: none(),
  image_batch_convert: none(),
  image_compress_target: none(),
  image_social_crop: none(),
  favicon_generator: none(),
  svg_optimize: none(),
  png_to_svg: none(),
  image_upscale: none(),
  image_restore: none(),
  image_remove_object: none(),
  video_merge: none(),
  video_rotate_crop: none(),
  video_vertical_resize: none(),
  captions_editor: none(),
  captions_burn: none(),
  audio_silence_remover: none(),
  audio_noise_remover: none(),
  audio_join: none(),
  ringtone_maker: none(),
  text_to_speech: none(),
  screen_recorder: none(),
  teleprompter: none(),
  chinchon_scorekeeper: none(),
  vocal_separator: none(),
  password_generator: none(),
  passphrase_generator: none(),
  zip_create_extract: none(),
  file_checksum: none(),
  short_link: storage("Stored object priced by size x retention. Caps: 16 KB config, 200 responses, 1/7/30/90 days, deleted at expiry."),
  bio_page: storage("Stored object priced by size x retention. Caps: 16 KB config, 200 responses, 1/7/30/90 days, deleted at expiry."),
  poll_maker: storage("Stored object priced by size x retention. Caps: 16 KB config, 200 responses, 1/7/30/90 days, deleted at expiry."),
  form_builder: storage("Stored object priced by size x retention. Caps: 16 KB config, 200 responses, 1/7/30/90 days, deleted at expiry."),
  booking_page: storage("Stored object priced by size x retention. Caps: 16 KB config, 200 responses, 1/7/30/90 days, deleted at expiry."),
  cv_builder: none(),
  quote_generator: none(),
  receipt_generator: none(),
  contract_generator: none(),
  currency_converter: externalFree("Free public-data lookup, cached where useful, bounded inputs and daily caps."),
  unit_converter: none(),
  timezone_converter: none(),
  word_counter: none(),
  text_cleaner: none(),
  file_compare: none(),
  seo_meta_preview: externalFree("Free public-data lookup, cached where useful, bounded inputs and daily caps."),
  broken_link_checker: externalFree("Free public-data lookup, cached where useful, bounded inputs and daily caps."),
  email_auth_check: externalFree("Free public-data lookup, cached where useful, bounded inputs and daily caps."),
  email_header_analyzer: none(),
  wallet_history_csv: externalFree("Free public-data lookup, cached where useful, bounded inputs and daily caps."),
  token_market_brief: externalFree("Free public-data lookup, cached where useful, bounded inputs and daily caps."),
  address_risk_check: externalFree("Free public-data lookup, cached where useful, bounded inputs and daily caps."),
  signature_verify: none(),
  tax_history_export: externalFree("Free public-data lookup, cached where useful, bounded inputs and daily caps."),
  mp4_to_mp3: none(),
  local_node: none(),
  // Native account objects: no provider bill; the object carries its
  // own network and is created on the credential's network (Sepolia
  // or mainnet).
  payment_links: none(),
  season_1: {
    marginal_cost: "none",
    networks: [...SEPOLIA_ONLY],
    cost_note:
      "Testnet only: Season 1 points are a Sepolia loyalty ledger, separate from credits. Telegram missions stay gated until the group/bot secrets are configured.",
  },
  soulbound_badges: none(),
  trade_room: {
    marginal_cost: "none",
    networks: [...SEPOLIA_ONLY],
    cost_note:
      "Sepolia testnet pilot only: no Ownerz credits and no mainnet. Portions lock via public escrow or private STRK20 intent records; accept/confirm settle nothing until the on-chain lock is verified and released. Caps: 5 signers and 10 portions per side, 20 open rooms per creator, 500 chat messages per room.",
  },
  usernames: none(),
  privacy_bridge: {
    marginal_cost: "none",
    networks: [...BOTH],
    cost_note:
      "Live on Sepolia (Base/Ethereum Sepolia to Starknet Sepolia) and mainnet (Base/Ethereum to Starknet mainnet, real USDC, low caps). Wallet signatures happen in the user's own EVM and Starknet wallets; Ownerz is non-custodial.",
  },
  // Free external APIs behind hard caps + caching.
  file_reputation: externalFree("Free. Cached 1 hour, daily caps."),
  cert_search: externalFree("Free crt.sh lookups, cached 1 hour, daily caps; runs on Sepolia and mainnet while the provider cost is negligible."),
  wikipedia_search: externalFree("Free Wikimedia API via Ownerz proxy, cached 1 hour, daily caps; runs on Sepolia and mainnet while the provider cost is negligible."),
  agent_discovery: externalFree("Free read-only ERC-8004 registry reads, cached and capped."),
  tool_discovery: externalFree("Free read-only discovery over Ownerz manifests; external registry reads are capped."),
  // Storage: retained bytes, small declared caps on both networks,
  // priced by size x retention in that network's credits.
  hosted_memory: storage(
    "Storage priced by size x retention. Caps: 100,000 characters per memory, 5 MB and 500 memories per account, retention up to 365 days.",
  ),
  secret_vault: storage(
    "Ciphertext-only storage priced by retention. Caps: 100 secrets / 1 MB ciphertext per account, 64 KB per envelope, retention up to 365 days. PQC first; classical only explicit labeled opt-in.",
  ),
  project_memory: storage(
    "Account-private project boards. Reads, search, export, moves, answers and deletes are free; first 256 KB free per account on each network, then size×time storage lots (365-day lots). Caps: 20 projects, 1,000 items per project, 2,000 items / 5 MB per account on each network. Plaintext in Ownerz storage, not end-to-end encrypted; never store secrets here.",
  ),
  private_channels: storage(
    "Storage priced by channel lifetime; encrypted files priced by size x remaining lifetime. Caps: channel up to 7 days, files up to 5 MB each, 50 files / 25 MB per channel, ciphertext deleted at expiry.",
  ),
  paid_file_unlock: storage(
    "Storage listing fee priced by size x days listed. Caps: file up to 5 MB, listing up to 30 days, ciphertext and wrapped key deleted after expiry/download window.",
  ),
  // Metered provider tools: mainnet only.
  ocr_image: metered(METERED_NOTE),
  remove_background: metered(METERED_NOTE),
  website_screenshot: metered(METERED_NOTE),
  transcribe_video: metered(METERED_NOTE),
  zor_proxy: metered(
    "Mainnet only: hosted ZOR fetches and session packs spend Ownerz bandwidth/CPU per request, so they are paid with mainnet credits and do not run on Sepolia testnet. Mainnet is open: top up mainnet credits to run it; trial credits cannot pay for it.",
  ),
  image_resize: metered(
    "Hosted resize runs on Cloudflare Images and is mainnet only for agents. Resizing in the web app is local in your browser and stays free on any network.",
  ),
  // Mode-split metered tools: bring-your-own-key runs on either
  // network (you pay Proton), Ownerz-key mode is mainnet-only.
  private_agent: {
    marginal_cost: "metered_provider",
    networks: [...BOTH],
    mainnet_only_modes: ["ownerz_key"],
    cost_note:
      "Bring your own Lumo session key and you pay Proton: that mode runs on Sepolia or mainnet. Ownerz-key mode bills inference to Ownerz, runs on mainnet with mainnet credits, and is live when configured (LUMO_API_KEY secret).",
  },
  proton_translate: {
    marginal_cost: "metered_provider",
    networks: [...BOTH],
    mainnet_only_modes: ["ownerz_key"],
    cost_note:
      "Bring your own Lumo session key and you pay Proton: that mode runs on Sepolia or mainnet. Ownerz-key mode bills translation to Ownerz, runs on mainnet with mainnet credits, and is live when configured (LUMO_API_KEY secret).",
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
    const mainnetOnly = modeBlocked
      || (entry.networks.length === 1 && entry.networks[0] === "starknet-mainnet");
    throw new OwnerzError(
      "tool_unavailable_on_network",
      mainnetOnly
        ? "This tool runs on Starknet mainnet because it has a real provider cost. Switch the network selector to mainnet and top up mainnet credits (trial credits cannot pay for it). No credits were charged."
        : "This tool runs on Starknet Sepolia testnet only. Switch the network selector to Sepolia to run it. No credits were charged.",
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
        mainnet_enabled: true,
      },
    );
  }
  return entry;
}

/**
 * Object-creating / payout-adjacent surfaces trial credits must never
 * fund, whatever their marginal-cost class: trial buys tool runs,
 * never objects, never anything transferable. Storage-class tools are
 * excluded by class below as well; this set also covers the `none`
 * class object tools.
 */
export const TRIAL_INELIGIBLE_TOOLS: ReadonlySet<string> = new Set([
  "payment_links",
  "paid_file_unlock",
  "private_channels",
  "hosted_memory",
  "secret_vault",
  "project_memory",
  "usernames",
  "soulbound_badges",
  "privacy_bridge",
  "season_1",
  "trade_room",
]);

/**
 * Whether trial-lot credits may fund a run of this tool (in this
 * mode). Fail-closed: unknown tools, metered tools, storage tools,
 * object tools and Ownerz-key modes are never trial-eligible.
 * Bring-your-own-key Lumo/Translate modes charge no Ownerz credits,
 * so they are eligible in the trivial sense (nothing to wall).
 */
export function trialEligibleForTool(toolId: string, mode?: string): boolean {
  if (TRIAL_INELIGIBLE_TOOLS.has(toolId)) return false;
  const entry = TOOL_COST_CLASSIFICATION[toolId];
  if (!entry) return false;
  if (mode && entry.mainnet_only_modes?.includes(mode)) return false;
  if (entry.mainnet_only_modes?.length && mode === "session_key") return true;
  return entry.marginal_cost === "none"
    || entry.marginal_cost === "external_free_capped";
}
