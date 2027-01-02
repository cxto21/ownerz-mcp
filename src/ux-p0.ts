// P0 dApp UX rules (2026-12-21 study): quote before charge, honest
// free/paid labels, sane defaults, plain-language signing and private
// preflight copy. Pure functions so the rules are unit-tested; the web
// client mirrors the same labels inline.

export const DEFAULT_GATE_THRESHOLD = "10";
export const CREDITS_PER_USD = 100;

export function creditsUsd(credits: number): string {
  const safe = Number.isFinite(credits) && credits > 0 ? credits : 0;
  return `~$${(safe / CREDITS_PER_USD).toFixed(2)}`;
}

/** Exact price text shown on the Run button and quote card. */
export function priceText(credits: number, isMaximum = false): string {
  if (!Number.isFinite(credits) || credits <= 0) return "Free (~$0)";
  return `${isMaximum ? "up to " : ""}${credits} credits (${creditsUsd(credits)})`;
}

export type QuoteGateState =
  | "free"        // no Ownerz charge: Run may proceed without a quote
  | "unquoted"    // chargeable, no fresh quote: Run disabled
  | "quoting"     // quote in flight: Run disabled
  | "quoted"      // fresh exact quote: Run enabled with price
  | "insufficient"// fresh quote above known balance: Run disabled, top up
  | "blocked";    // cannot run here (e.g. mainnet-only): Run disabled

export interface QuoteGate {
  state: QuoteGateState;
  runEnabled: boolean;
  runLabel: string;
  note: string;
}

/**
 * The quote gate: a chargeable run is never enabled before an exact
 * quote for the current input, and the button always carries the price.
 */
export function quoteGate(input: {
  runLabel: string;
  chargeable: boolean;
  quoting?: boolean;
  quoteCredits?: number | null;
  quoteIsMaximum?: boolean;
  balanceCredits?: number | null;
  blockedReason?: string | null;
}): QuoteGate {
  const label = input.runLabel || "Run tool";
  if (input.blockedReason) {
    return { state: "blocked", runEnabled: false, runLabel: label, note: input.blockedReason };
  }
  if (!input.chargeable) {
    return { state: "free", runEnabled: true, runLabel: `${label} · Free (~$0)`, note: "No Ownerz credits are charged for this run." };
  }
  if (input.quoting) {
    return { state: "quoting", runEnabled: false, runLabel: `${label} · quoting…`, note: "Getting the exact price for this input…" };
  }
  if (input.quoteCredits === null || input.quoteCredits === undefined) {
    return { state: "unquoted", runEnabled: false, runLabel: `${label} · add input for exact price`, note: "Run unlocks when the exact quote for this input is shown. Nothing is charged before that." };
  }
  const price = priceText(input.quoteCredits, input.quoteIsMaximum);
  if (input.balanceCredits !== null && input.balanceCredits !== undefined
    && input.balanceCredits < input.quoteCredits) {
    return {
      state: "insufficient", runEnabled: false,
      runLabel: `${label} · ${price}`,
      note: `Not enough credits: balance ${input.balanceCredits}, this run needs ${price}. Add credits, then run. Nothing was charged.`,
    };
  }
  const after = input.balanceCredits === null || input.balanceCredits === undefined
    ? ""
    : ` Balance ${input.balanceCredits} → ${input.balanceCredits - input.quoteCredits} credits.`;
  return {
    state: "quoted", runEnabled: true,
    runLabel: `${label} · ${price}`,
    note: `Exact quote: ${price} (100 credits ≈ ~$1 estimated reference).${after} Charged only if the run succeeds; failures refund.`,
  };
}

export interface FreeTruthTool {
  id: string;
  baseCredits: number;
  variableCredits: number;
  networks?: string[] | null;
  mainnet_only_modes?: string[] | null;
  execution?: string; availability?: string;
  runMode?: string;
  variableUnit?: string;
}

/**
 * "Truly free usable": zero Ownerz credits, runnable today,
 * and no third-party bill or own-funds requirement hiding behind the
 * word free. BYOK Proton tools (user pays Proton), the Privacy Bridge
 * (user moves own USDC and pays network/pool fees) and mainnet-only
 * tools are not free, however they are priced in credits. A gated
 * tool is not usable today, so it never counts as free either. */
const NOT_FREE_USABLE = new Set(["private_agent", "proton_translate", "privacy_bridge", "get_balance"]);

export function isTrulyFreeUsable(tool: FreeTruthTool): boolean {
  if (tool.baseCredits !== 0 || tool.variableCredits !== 0 || tool.availability === "gated") return false;
  if (NOT_FREE_USABLE.has(tool.id)) return false;
  const networks = tool.networks ?? [];
  if (networks.length === 1 && networks[0] === "starknet-mainnet") return false;
  return true;
}

export function freeTruthNote(tool: FreeTruthTool): string {
  if (isTrulyFreeUsable(tool)) {
    return tool.execution === "local"
      ? (tool.runMode === "local-agent" ? "Free · runs in the local agent on your device" : "Free · runs locally in your browser, no sign-in")
      : "Free · wallet sign-in only, no payment";
  }
  if (tool.id === "private_agent" || tool.id === "proton_translate") {
    return "No Ownerz credits with your own Lumo key — you pay Proton per token. Ownerz-key mode runs on Starknet mainnet with mainnet credits when configured.";
  }
  if (tool.id === "privacy_bridge") {
    return "No Ownerz credits, but you move your own testnet USDC and pay network + pool fees. Testnet only.";
  }
  const networks = tool.networks ?? [];
  if (networks.length === 1 && networks[0] === "starknet-mainnet") {
    return `Mainnet only · ${priceText(tool.baseCredits)} in mainnet credits. Switch the network selector to mainnet and top up; Sepolia trial credits cannot pay for it.`;
  }
  return tool.availability === "gated" ? "Gated · not available yet; no fake result is produced." : `Paid · from ${priceText(tool.baseCredits)}${tool.variableCredits ? ` + ${tool.variableCredits} per ${tool.variableUnit || "unit"}` : ""}, quoted exactly before any charge.`;
}

/** Panel-tool exact quotes, mirrored by the web client. */
export function panelQuoteCredits(toolId: string, params: Record<string, string>, fileSize = 0): number | null {
  if (toolId === "private_channels") {
    const ttl = Number(params.ttl || 86400);
    // Web creation seals wallet recovery by default: lifetime plus
    // sealed-key envelope storage (size x time; the ~1.8 KiB envelope
    // is 1 credit per started day). Link-only fallback is confirmed
    // separately at the lower lifetime-only price before any charge.
    return (ttl <= 3600 ? 2 : ttl <= 86400 ? 5 : 15) + Math.max(1, Math.ceil(ttl / 86400));
  }
  if (toolId === "hosted_memory") {
    const bytes = new TextEncoder().encode(params.text || "").length;
    const days = Number(params.retention_days || 30);
    return 3 + Math.ceil(Math.max(1, bytes) / 10240) * Math.ceil(Math.max(1, days) / 30);
  }
  if (toolId === "paid_file_unlock") {
    const days = Math.ceil(Number(params.ttl || 604800) / 86400);
    return 2 + Math.ceil(Math.max(1, fileSize) / (1024 * 1024)) * days;
  }
  if (toolId === "usernames") {
    const length = (params.username || "").replace(/^@/, "").trim().length;
    if (length < 3) return null;
    return length === 3 ? 5000 : length === 4 ? 2500 : length === 5 ? 1000 : length <= 7 ? 500 : 200;
  }
  return null;
}

/** Immutable channel summary shown before creation (confirm step). */
export function channelConfirmSummary(params: Record<string, string>): string[] {
  const ttl = Number(params.ttl || 86400);
  const lifetime = ttl <= 3600 ? "1 hour" : ttl <= 86400 ? "24 hours" : "7 days";
  const gate = params.token_gate_mode && params.token_gate_mode !== "off"
    ? `Token gate: ${params.token_gate_mode === "public_read_write" ? "link holders read, cleared members write" : "clearance to read and write"} · ${params.token_gate_threshold || DEFAULT_GATE_THRESHOLD} shielded ${params.token_gate_token || "STRK"} + pool fee, rechecked every ${Math.round(Number(params.token_gate_recheck_seconds || 86400) / 3600)}h`
    : "Token gate: off";
  return [
    `Lifetime: ${lifetime} · up to ${params.max_members || 10} members`,
    `Encrypted files: ${params.allow_files === "true" ? "on" : "off"} · Payments in chat: ${params.allow_payments === "true" ? "on" : "off"}`,
    `Ephemeral messages: ${Number(params.message_ttl_seconds || 0) >= 3600 ? "auto-delete after 1 hour" : Number(params.message_ttl_seconds || 0) > 0 ? "auto-delete after 5 minutes" : "off"}`,
    gate,
    "These settings cannot change after creation. Anyone with the full link (including the #k= key) can enter.",
  ];
}

/** Public / private / both consequence cards, in plain language. */
export function paymentModeConsequence(mode: string, poolFeeText = "2 STRK", networkLabel?: string): string {
  if (mode === "public") {
    return `Public: payer address, amount and timing are visible on ${networkLabel ?? "Starknet Sepolia testnet or Starknet mainnet, whichever network this object is on"}. Cheapest; no shielded balance or pool fee needed.`;
  }
  if (mode === "private") {
    return `Private STRK20: the payer is hidden inside the pool. The amount, token and timing of the shield/unshield legs stay public, and the payer needs shielded funds plus the ${poolFeeText} pool fee (shielded STRK), with notes matured about 10 blocks. Ownerz never reads or learns your shielded balance amount: quoting needs no reveal, and your wallet checks internally only when you sign.`;
  }
  return `Both: the payer chooses at checkout. Public shows payer, amount and timing; private STRK20 hides the payer inside the pool (shield/unshield amount and timing stay public) and needs shielded funds plus the ${poolFeeText} pool fee.`;
}

export interface SigningSheet {
  title: string;
  lines: string[];
}

/**
 * Plain-language signing sheet: what is signed, on which network, for
 * how much, and what it does not do. Shown before every wallet prompt.
 */
export function signingSheet(
  kind: "session" | "topup_public" | "topup_private" | "payment" | "gate",
  networkLabel?: string,
): SigningSheet {
  // The token gate clearance rail is Sepolia; everything else follows
  // the functional network selector / the object's own network.
  const network = kind === "gate" && !networkLabel
    ? "Network: Starknet Sepolia testnet — test funds, no real value."
    : networkLabel
      ? `Network: ${networkLabel}${networkLabel.includes("mainnet") ? " — real money: check network, token and amount before signing" : " — test funds, no real value"}.`
      : "Network: check the selector before signing — Starknet mainnet is real money; Starknet Sepolia testnet funds have no real value. Balances are separate and never convert.";
  if (kind === "session") {
    return {
      title: "Before you sign",
      lines: [
        "You sign a login challenge that proves this wallet is yours.",
        network,
        "Amount: none. This signature moves no funds, grants no spending approval, and creates no API key.",
        "It starts a 7-day session on this browser; disconnecting revokes it on the server.",
      ],
    };
  }
  if (kind === "topup_public") {
    return {
      title: "Before you sign",
      lines: [
        "You approve and pay the exact pack amount shown on the button, to the Ownerz Checkout escrow contract — never to a personal wallet.",
        network,
        "The payment is public: payer, amount and timing are visible on-chain. Credits arrive after on-chain verification, exactly once.",
      ],
    };
  }
  if (kind === "topup_private") {
    return {
      title: "Before you sign",
      lines: [
        "You pay the exact pack amount from your shielded STRK20 balance to the escrow helper; the payer is hidden inside the pool.",
        network,
        "Amount, token and timing of the public legs stay visible. You also pay the STRK20 pool fee from shielded STRK, shown live in the preflight below.",
        "Credits arrive after verification, exactly once. Ownerz never asks for your viewing key and never reads your shielded balance amount; your wallet checks internally at signing.",
      ],
    };
  }
  if (kind === "gate") {
    return {
      title: "Before you sign",
      lines: [
        "You mobilise exactly the gate threshold through the anonymizer; it returns to your shielded note in the same transaction. Only the pool fee is spent.",
        network,
        "Threshold and timing are public; your wallet and total shielded balance are not shown to members. Borrowed capital satisfies the gate (bearer proof).",
      ],
    };
  }
  return {
    title: "Before you sign",
    lines: [
      "You pay the exact amount shown on the button to the escrow contract; the payout goes to the creator's wallet address, never as Ownerz credits.",
      network,
      "Public payment shows payer, amount and timing. Private STRK20 hides the payer inside the pool; shield/unshield amount and timing stay public, plus the pool fee from shielded STRK.",
    ],
  };
}

/** Private-payment preflight ladder: every rung, with its fix. */
export function privatePreflightLadder(poolFeeText = "2 STRK", networkLabel?: string): string[] {
  return [
    `1 · Wallet connected on ${networkLabel ?? "the selected network — Starknet mainnet (real money) or Starknet Sepolia testnet"} (switch network in the wallet if it asks). On mainnet, private STRK20 opens after the escrow owner authorizes the helper on-chain (set_helper).`,
    "2 · Private tokens enabled: register in the STRK20 pool once (its own wallet prompt).",
    `3 · Your shielded balance covers the amount plus the ${poolFeeText} pool fee in shielded STRK. Public balance does not count. Ownerz does not read how much you hold shielded; your wallet checks internally only when you sign.`,
    "4 · Note matured: wait about 10 blocks after shielding before paying.",
    "5 · Recipient is the escrow/helper contract shown in the intent — never a personal wallet, never a viewing key.",
  ];
}

/** Shielded-to-shielded swap helper: quote needs no balance reveal. */
export function shieldedSwapHelperHtml(): string {
  return `<div class="preflight-ladder"><strong>Need a different shielded token?</strong><p class="small">Swap shielded to shielded (for example shielded STRK to shielded USDC) on <a href="https://app.avnu.fi" target="_blank" rel="noopener noreferrer" style="color:var(--accent)">AVNU</a> or <a href="https://app.ekubo.org" target="_blank" rel="noopener noreferrer" style="color:var(--accent)">Ekubo</a>: enable Privacy/Private there and confirm in your wallet. A quote only needs the amount you choose to swap, never your shielded balance, and Ownerz never learns how much you hold shielded.</p></div>`;
}

export function signingSheetHtml(kind: Parameters<typeof signingSheet>[0], networkLabel?: string): string {
  const sheet = signingSheet(kind, networkLabel);
  const items = sheet.lines.map((line) => `<li>${line}</li>`).join("");
  return `<div class="signing-sheet" role="note" aria-label="${sheet.title}"><strong>${sheet.title}</strong><ul>${items}</ul></div>`;
}

export const SIGNING_SHEET_CSS = `
.signing-sheet{border:1px solid rgba(112,145,255,.45);border-radius:2px;padding:12px 14px;margin:12px 0;background:linear-gradient(145deg,rgba(112,145,255,.10),rgba(112,145,255,.10));backdrop-filter:blur(10px);text-align:left}
.signing-sheet strong{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:#d2ddf7}
.signing-sheet ul{margin:8px 0 0;padding-left:18px;color:#d2ddf7;font-size:13.5px;line-height:1.6}
.preflight-ladder{border:1px solid rgba(112,145,255,.35);border-radius:2px;padding:12px 14px;margin:12px 0;background:rgba(10,16,48,.38);backdrop-filter:blur(10px);text-align:left}
.preflight-ladder strong{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:#99b0ff}
.preflight-ladder ol{margin:8px 0 0;padding-left:18px;color:#d2ddf7;font-size:13.5px;line-height:1.65}
`;

/** Signing sheet + mode consequence + preflight for pay/unlock pages. */
export function paymentSigningHtml(allowed: string, networkLabel?: string): string {
  const ladder = privatePreflightLadder("2 STRK", networkLabel)
    .map((rung) => `<li>${rung.replace(/^\d+ · /, "")}</li>`).join("");
  const preflight = allowed === "public" ? "" :
    `<div class="preflight-ladder"><strong>Private payment preflight</strong><ol>${ladder}</ol><p class="small" id="poolFeeLive" role="status">Pool fee: 2 STRK shielded (last verified on-chain; checking live…)</p></div>
<script>fetch("/api/pool-fee?network="+(localStorage.getItem("ownerz_network_view")==="mainnet"?"starknet-mainnet":"starknet-sepolia")).then(function(r){return r.json()}).then(function(d){var el=document.getElementById("poolFeeLive");if(el)el.textContent="Pool fee: "+d.pool_fee_strk+" STRK shielded · "+(d.source==="live_rpc"?"read live from the pool":"last verified on-chain")+". "+d.note}).catch(function(){})</script>`;
  return `${signingSheetHtml("payment", networkLabel)}
<div class="mode-consequence" style="border:1px solid rgba(112,145,255,.35);border-radius:2px;padding:12px 14px;margin:12px 0;font-size:14px;line-height:1.6;color:#d2ddf7;background:rgba(10,16,48,.38);text-align:left">${paymentModeConsequence(allowed, "2 STRK", networkLabel)}</div>
${preflight}${allowed === "public" ? "" : shieldedSwapHelperHtml()}`;
}
