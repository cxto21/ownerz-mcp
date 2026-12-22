import { TOOLS } from "./catalog";
import { formatUsd, TOPUP_PACKS } from "./pricing";
import { COPY_SCRIPT, NAVBAR_CSS, footerHtml, navbarHtml } from "./navbar";
import { siteHeadHtml } from "./site-meta";
import { AGENT_PROMPT_CSS, agentPromptHtml, agentPromptJs } from "./agent-prompt";
import { INTRO_CSS, INTRO_JS, introHtml } from "./intro";

export const OWNERZ_LOGO_URL = "/assets/ownerz_logotype.webp";
export const OWNERZ_BACKGROUND_PATH = "/assets/ownerz_cosmic_background.png";

export interface OwnerzStatusSnapshot {
  state?: "operational" | "degraded" | "unavailable" | "unknown";
  database?: "ready" | "unavailable" | "unknown";
  version?: string;
  checkedAt?: string;
  /** Active operational blocks (flag keys + reason codes only). */
  operationalBlocks?: Array<{ flag_key: string; reason_code: string }>;
  killSwitch?: boolean;
  reconciliationAlert?: boolean;
}

export interface OwnerzPageOptions {
  origin?: string;
  logoUrl?: string;
  backgroundUrl?: string;
  supportEmail?: string;
  version?: string;
  updatedAt?: string;
  status?: OwnerzStatusSnapshot;
  /** Public Ownerz Checkout contract address; empty while pending deployment. */
  checkoutContractAddress?: string;
  strk20HelperAddress?: string;
  paymentsEnabled?: boolean;
}

interface ResolvedPageOptions {
  origin: string;
  logoUrl: string;
  backgroundUrl: string;
  supportEmail?: string;
  version: string;
  updatedAt: string;
  status: Required<OwnerzStatusSnapshot>;
  checkoutContractAddress?: string;
  strk20HelperAddress?: string;
  paymentsEnabled: boolean;
}

const NAV = [
  ["/developers", "Developers"],
  ["/pricing", "Pricing"],
  ["/status", "Status"],
  ["/support", "Support"],
] as const;

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

// Caller-supplied values (origin, env-configured email/addresses,
// asset URLs) are bounded and validated before interpolation, failing
// closed to the safe default instead of rendering unbounded or
// malformed markup. Valid values pass through byte-for-byte.
const UNSAFE_URL_CHARS = /[\s<>"'`\\\u0000-\u001f\u007f]/;

function safeAssetUrl(value: string | undefined, fallback: string): string {
  if (!value || value.length > 2048 || UNSAFE_URL_CHARS.test(value)) return fallback;
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : fallback;
  } catch {
    return fallback;
  }
}

function cssUrl(value: string): string {
  // "<" is escaped as a CSS hex escape so the value can never close
  // the surrounding <style> element, even if a future caller skips
  // safeAssetUrl. Valid asset URLs contain no "<".
  return `url("${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("<", "\\3C ")}")`;
}

function boundedText(value: string | undefined, fallback: string, max = 128): string {
  return value ? value.slice(0, max) : fallback;
}

function safeSupportEmail(value: string | undefined): string | undefined {
  const email = value?.trim();
  if (!email || email.length > 254) return undefined;
  return /^[^\s<>"'@]+@[^\s<>"'@]+\.[^\s<>"'@]+$/.test(email) ? email : undefined;
}

// Starknet contract/helper addresses are felts: 0x plus at most 64
// hex digits. Anything else is a misconfiguration; publishing it as
// a copyable payment destination would be worse than disabling it.
function safeStarknetAddress(value: string | undefined): string | undefined {
  const address = value?.trim();
  return address && /^0x[0-9a-fA-F]{1,64}$/.test(address) ? address : undefined;
}

function resolveOptions(options: OwnerzPageOptions = {}): ResolvedPageOptions {
  const rawOrigin = (options.origin ?? "").replace(/\/+$/, "");
  const origin =
    rawOrigin.length <= 2048 && !UNSAFE_URL_CHARS.test(rawOrigin) ? rawOrigin : "";
  const fallbackBackground = `${origin}${OWNERZ_BACKGROUND_PATH}`;
  const checkoutContractAddress = safeStarknetAddress(options.checkoutContractAddress);
  const states = ["operational", "degraded", "unavailable", "unknown"] as const;
  const databases = ["ready", "unavailable", "unknown"] as const;
  return {
    origin,
    logoUrl: safeAssetUrl(options.logoUrl, OWNERZ_LOGO_URL),
    backgroundUrl: safeAssetUrl(options.backgroundUrl, fallbackBackground),
    supportEmail: safeSupportEmail(options.supportEmail),
    version: boundedText(options.version, "0.7.2"),
    updatedAt: boundedText(options.updatedAt, "December 18, 2026"),
    status: {
      state: states.includes(options.status?.state as (typeof states)[number])
        ? (options.status?.state as (typeof states)[number])
        : "unknown",
      database: databases.includes(options.status?.database as (typeof databases)[number])
        ? (options.status?.database as (typeof databases)[number])
        : "unknown",
      version: boundedText(options.status?.version ?? options.version, "0.7.2"),
      checkedAt: boundedText(options.status?.checkedAt, "Not checked in this render"),
      operationalBlocks: Array.isArray(options.status?.operationalBlocks)
        ? options.status.operationalBlocks.slice(0, 20) : [],
      killSwitch: options.status?.killSwitch === true,
      reconciliationAlert: options.status?.reconciliationAlert === true,
    },
    checkoutContractAddress,
    strk20HelperAddress: safeStarknetAddress(options.strk20HelperAddress),
    paymentsEnabled: options.paymentsEnabled === true && Boolean(checkoutContractAddress),
  };
}

function href(options: ResolvedPageOptions, path: string): string {
  return escapeHtml(`${options.origin}${path}`);
}

function trialCta(options: ResolvedPageOptions, label = "Connect wallet, then claim trial"): string {
  return `<div data-ownerz-trial-cta>
  <div class="cta-row">
    <a class="button primary" data-ownerz-trial-primary href="${href(options, "/#walletPanel")}">${escapeHtml(label)}</a>
    <a class="button ghost" data-ownerz-trial-secondary href="${href(options, "/developers#agent-access-developers")}">Connect MCP</a>
  </div>
  <p class="fine-print" data-ownerz-trial-status>Connect and verify a Starknet wallet first. Only then can that wallet account claim the one-time 25-credit trial. Initial grants total at most 125 credits (100 welcome plus 25 trial) on Sepolia testnet only; mainnet balances start at zero and are topped up.</p>
  </div>`;
}

const TRIAL_CTA_JS = `
(function () {
  var blocks = document.querySelectorAll("[data-ownerz-trial-cta]");
  if (!blocks.length) return;
  fetch("/api/session", { credentials: "same-origin", headers: { "x-ownerz-csrf": "1" } })
    .then(function (response) { return response.json(); })
    .then(function (session) {
      if (!session || !session.authenticated) return;
      var wallet = String(session.wallet_address || "");
      var shortWallet = wallet.length > 14 ? wallet.slice(0, 10) + "…" + wallet.slice(-4) : wallet;
      var balance = session.available_credits != null ? session.available_credits : session.balance_credits;
      blocks.forEach(function (block) {
        var primary = block.querySelector("[data-ownerz-trial-primary]");
        var secondary = block.querySelector("[data-ownerz-trial-secondary]");
        var status = block.querySelector("[data-ownerz-trial-status]");
        if (primary) {
          if (session.trial_claimed) {
            primary.textContent = "Wallet connected · open app";
            primary.href = "/app";
          } else {
            primary.textContent = "Wallet connected · claim trial";
            primary.href = "/#walletPanel";
          }
        }
        if (secondary) {
          secondary.textContent = "Manage API key";
          secondary.href = "/developers#agent-access-developers";
        }
        if (status) {
          status.textContent = "Wallet connected " + shortWallet + (balance != null ? " · " + balance + " credits" : "") + (session.trial_claimed ? ". Trial already claimed for this wallet; no need to connect or claim again." : ". Claim the one-time 25-credit trial from the wallet panel (100 welcome + 25 trial = 125 initial credits on Sepolia testnet); no need to connect again.");
        }
      });
    })
    .catch(function () {});
})();
`;
function paymentDestination(o: ResolvedPageOptions): string {
  if (o.paymentsEnabled && o.checkoutContractAddress) {
    return `<p><strong>Payment destination:</strong> Ownerz Checkout escrow contract on the selected network — Sepolia testnet checkout <span class="contract-address"><code>${escapeHtml(o.checkoutContractAddress)}</code><button type="button" class="copy-btn" data-copy="${escapeHtml(o.checkoutContractAddress)}">Copy</button></span>; on mainnet the intent itself carries the mainnet checkout contract, token and exact calldata. Each top-up intent binds the exact amount, token, payer, expiry, and intent hash; the contract holds funds in escrow, releases to the configured beneficiary after verified credit, and refunds the payer after expiry if the intent was not credited. Never pay a personal wallet for Ownerz credits. Mainnet is open, operated by Exponencial INC SAS, with caps of USD 10 per intent, USD 20 per account per day and USD 200 global per day; private STRK20 top-up on mainnet opens after the escrow owner authorizes the helper on-chain (set_helper), public top-up is open.</p>`;
  }
  return `<p><strong>Payment destination: Ownerz Checkout escrow contract on the selected network.</strong> The Sepolia checkout address is not published on this page right now, and no personal treasury address is ever published: each intent carries its network's checkout contract, token, exact amount and calldata, and funds are held in escrow (release to the server-side configured beneficiary after verified credit, refund to the payer after expiry if not credited), never paid to a personal wallet. Mainnet is open, operated by Exponencial INC SAS, with caps of USD 10 per intent, USD 20 per account per day and USD 200 global per day; private STRK20 top-up on mainnet opens after the escrow owner authorizes the helper on-chain (set_helper), public top-up is open.</p>`;
}
function layout(
  options: ResolvedPageOptions,
  activePath: string,
  title: string,
  description: string,
  body: string,
): string {
  const nav = NAV.map(([path, label]) => {
    const active = path === activePath ? ' aria-current="page"' : "";
    return `<a href="${href(options, path)}"${active}>${label}</a>`;
  }).join("");

  return `<!doctype html>
<html lang="en">
<head>
${siteHeadHtml({ page: title, description, origin: options.origin, path: activePath })}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Orbitron:wght@500;600;700;800;900&family=Inter:wght@300;400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
:root{color-scheme:dark;--ink:#f2f5ff;--muted:#a9b6d9;--faint:#8f9cc9;--line:rgba(139,158,232,.42);--panel:rgba(7,11,34,.82);--panel-2:rgba(13,20,58,.76);--accent:#99b0ff;--violet:#99b0ff;--good:#7df0c2;--warn:#ffd38a;--bad:#ff9aaa}
*{box-sizing:border-box}html{scroll-behavior:smooth}html,body{overflow-x:clip}body{margin:0;min-height:100vh;font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:var(--ink);background:#02040a;line-height:1.6}
body::before{content:"";position:fixed;inset:0;z-index:-2;background-image:linear-gradient(90deg,rgba(3,5,20,.66) 0%,rgba(5,10,42,.34) 46%,rgba(5,7,22,.05) 100%),linear-gradient(180deg,rgba(5,7,22,.04),rgba(5,7,22,.48) 82%,rgba(2,4,10,.72)),${cssUrl(options.backgroundUrl)};background-size:cover;background-position:center top}
body::after{content:"";position:fixed;inset:0;z-index:-1;background:radial-gradient(circle at 78% 8%,rgba(65,92,255,.34),transparent 34rem),radial-gradient(circle at 8% 42%,rgba(116,75,255,.18),transparent 28rem);pointer-events:none}
a{color:var(--accent);text-underline-offset:3px}a:hover{color:#eef3ff}.shell{width:min(1120px,calc(100% - 40px));margin:auto}
header{position:sticky;top:0;z-index:10;backdrop-filter:blur(18px);background:rgba(5,7,22,.72);border-bottom:1px solid rgba(139,158,232,.22)}
.header-inner{display:flex;align-items:center;justify-content:space-between;gap:24px;padding:14px 0}.brand{display:flex;align-items:center;gap:16px;text-decoration:none;color:var(--ink)}
.brand img{width:250px;max-width:62vw;height:auto;object-fit:contain;object-position:left center}
nav{display:flex;align-items:center;gap:22px;flex-wrap:wrap;justify-content:flex-end}nav a{font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.2em;text-transform:uppercase;color:var(--muted);text-decoration:none;font-weight:600}nav a:hover,nav a[aria-current="page"]{color:var(--ink)}
main{padding:72px 0 84px}.eyebrow{font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.32em;text-transform:uppercase;color:var(--accent);font-weight:600;margin:0 0 16px}
h1,h2,h3{font-family:Orbitron,Inter,sans-serif;text-transform:uppercase}h1{font-size:clamp(36px,6vw,68px);font-weight:800;line-height:1.04;letter-spacing:.01em;margin:0 0 22px;max-width:900px}h2{font-size:clamp(22px,3.4vw,34px);font-weight:700;line-height:1.2;letter-spacing:.03em;margin:0 0 14px}
h3{font-size:19px;margin:0 0 8px}.lede{font-size:clamp(18px,2.6vw,23px);line-height:1.5;color:#d2ddf7;max-width:820px;margin:0 0 30px}
.section{margin-top:54px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(245px,1fr));gap:16px}.grid.two{grid-template-columns:repeat(auto-fit,minmax(310px,1fr))}
.card{background:linear-gradient(145deg,var(--panel-2),var(--panel));border:1px solid var(--line);border-radius:2px;padding:24px;box-shadow:0 24px 70px rgba(0,0,0,.28)}
.card p,.card li{color:var(--muted)}.card p:first-child{margin-top:0}.card p:last-child{margin-bottom:0}
.badge{display:inline-flex;align-items:center;gap:8px;border:1px solid var(--line);border-radius:2px;padding:5px 11px;color:var(--muted);font-size:12px;font-weight:750;letter-spacing:.08em;text-transform:uppercase}
.dot{width:9px;height:9px;border-radius:50%;background:var(--warn);box-shadow:0 0 18px currentColor}.dot.good{background:var(--good);color:var(--good)}.dot.bad{background:var(--bad);color:var(--bad)}
.cta-row{display:flex;gap:12px;flex-wrap:wrap;margin:28px 0 14px}.button{font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.16em;text-transform:uppercase;display:inline-flex;align-items:center;justify-content:center;min-height:46px;padding:11px 18px;border:1px solid var(--line);border-radius:2px;background:rgba(10,16,48,.82);color:var(--ink);font:inherit;font-weight:780;text-decoration:none;cursor:pointer}
.button:hover{border-color:var(--accent);color:var(--ink)}.button.primary{background:var(--ink);color:#050812;border-color:var(--ink)}.button.primary:hover{background:#eef3ff}.button.ghost{background:transparent}
button:disabled{opacity:.58;cursor:wait}.fine-print{font-size:13px;color:var(--faint);max-width:780px}.trial-result{margin:18px 0;padding:18px;border:1px solid rgba(125,240,194,.5);border-radius:2px;background:rgba(4,32,28,.72)}
pre{overflow:auto;white-space:pre;word-break:normal;background:rgba(3,5,18,.88);border:1px solid rgba(139,158,232,.34);border-radius:2px;padding:16px;color:#e8eeff;line-height:1.5}
code{font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:.92em;color:#eef3ff}table{width:100%;border-collapse:collapse;overflow:hidden}
th,td{text-align:left;vertical-align:top;padding:15px 14px;border-bottom:1px solid rgba(139,158,232,.24)}th{color:var(--ink);font-size:12px;letter-spacing:.12em;text-transform:uppercase}td{color:var(--muted)}
.table-wrap{overflow-x:auto;border:1px solid var(--line);border-radius:2px;background:var(--panel)}.price{font-size:30px;font-weight:850;color:var(--ink);letter-spacing:-.03em}
.callout{border-left:3px solid var(--accent);padding:4px 0 4px 20px;color:#d2ddf7}.warning{border-color:var(--warn)}ul,ol{padding-left:22px}li+li{margin-top:7px}
footer{border-top:1px solid rgba(139,158,232,.24);background:rgba(5,7,22,.78);padding:34px 0 46px;color:var(--faint);font-size:14px}
.footer-grid{display:flex;justify-content:space-between;gap:28px;flex-wrap:wrap}.footer-links{display:flex;gap:18px;flex-wrap:wrap}.footer-links a{color:var(--muted);text-decoration:none}
@media(max-width:760px){.shell{width:min(100% - 28px,1120px)}header{position:static}.header-inner{align-items:flex-start;flex-direction:column}.brand img{width:220px;height:auto}nav{justify-content:flex-start;gap:15px}main{padding-top:46px}th,td{padding:12px 10px}}

/* Glass navbar + components (Ownerz original site language) */
header{position:sticky;top:0;z-index:60;background:linear-gradient(180deg,rgba(10,16,52,.58),rgba(5,7,22,.44));backdrop-filter:blur(18px) saturate(1.5);-webkit-backdrop-filter:blur(18px) saturate(1.5);border-bottom:1px solid rgba(112,145,255,.30);box-shadow:0 14px 44px rgba(0,0,0,.30)}
.header-inner{padding:10px 0}.brand img{width:190px}
nav a{border-radius:2px;padding:9px 12px;border:1px solid transparent;transition:background .2s,color .2s,border-color .2s}
nav a:hover,nav a[aria-current="page"]{background:rgba(112,145,255,.14);border-color:rgba(112,145,255,.35);color:#fff}
.card,.table-wrap{background:linear-gradient(145deg,rgba(5,8,18,.48),rgba(2,4,10,.40));border-color:rgba(112,145,255,.30);backdrop-filter:blur(16px) saturate(1.45);-webkit-backdrop-filter:blur(16px) saturate(1.45);box-shadow:0 22px 60px rgba(0,0,0,.30),inset 0 1px 0 rgba(238,243,255,.12);transition:border-color .2s,transform .2s}
.card:hover{border-color:rgba(112,145,255,.55);transform:translateY(-2px)}
pre{background:rgba(3,5,18,.58);backdrop-filter:blur(10px)}
.button{background:rgba(10,16,48,.42);backdrop-filter:blur(10px);transition:transform .15s,background .15s,border-color .15s}.button:hover{transform:translateY(-1px);background:rgba(112,145,255,.16)}
.button.primary{background:rgba(238,243,255,.94)}
footer{background:rgba(5,7,22,.52);backdrop-filter:blur(14px)}
@media(max-width:760px){header{position:sticky}.header-inner{flex-direction:row;align-items:center;flex-wrap:nowrap;gap:12px}.brand img{width:118px}nav{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;justify-content:flex-start;margin-left:auto}nav::-webkit-scrollbar{display:none}nav a{white-space:nowrap;padding:8px 9px;font-size:10px}main{padding-top:40px}}
${NAVBAR_CSS}
${AGENT_PROMPT_CSS}
${["/pricing","/developers","/status","/support"].includes(activePath) ? INTRO_CSS : ""}
</style>
</head>
<body>
<main class="shell" style="padding-top:14px">${navbarHtml(activePath, options.logoUrl)}<div style="padding-top:58px">${body}</div>${footerHtml()}</main>
<footer><div class="shell footer-grid">
  <div>Ownerz lab preview · Version ${escapeHtml(options.version)} · Updated ${escapeHtml(options.updatedAt)}<br>PQC-ready by layer. Sandbox tools are not end-to-end encrypted.</div>
  <div class="footer-links">
    <a href="${href(options, "/developers")}">Developers</a><a href="${href(options, "/pricing")}">Pricing</a>
    <a href="${href(options, "/status")}">Status</a><a href="${href(options, "/support")}">Support</a>
    <a href="${href(options, "/terms")}">Terms</a><a href="${href(options, "/privacy")}">Privacy</a>
    <a href="${href(options, "/llms.txt")}">llms.txt</a>
  </div>
</div></footer>

<script>${TRIAL_CTA_JS}</script>
${body.includes("copyAgentPrompt-") ? `<script>${agentPromptJs("developers")}</script>` : ""}
${COPY_SCRIPT}
${["/pricing","/developers","/status","/support"].includes(activePath) ? `${introHtml()}<script>${INTRO_JS}</script>` : ""}
</body>
</html>`;
}

export function statusPage(options: OwnerzPageOptions = {}): string {
  const resolved = resolveOptions(options);
  const state = resolved.status.state;
  const dotClass = state === "operational" ? "good" : state === "unavailable" ? "bad" : "";
  const stateLabel = {
    operational: "Operational",
    degraded: "Degraded",
    unavailable: "Unavailable",
    unknown: "Check live health",
  }[state];

  return layout(resolved, "/status", "Status", "Current Ownerz lab status, component readiness, and honest integration boundaries.", `
    <p class="eyebrow">// System status</p>
    <h1>Working core. Open loops named.</h1>
    <p class="lede">Ownerz is a live lab preview, not a finished production service. This page separates verified capability from integrations still being proven.</p>
    <section class="grid two">
      <article class="card">
        <span class="badge"><span class="dot ${dotClass}"></span>${stateLabel}</span>
        <h2 style="margin-top:20px">Worker health</h2>
        <p>Version <code>${escapeHtml(resolved.status.version)}</code> · Database <code>${escapeHtml(resolved.status.database)}</code></p>
        <p>Snapshot: ${escapeHtml(resolved.status.checkedAt)}. For the current machine-readable state, open <a href="${href(resolved, "/health")}">/health</a>.</p>
        <p>Networks: <code>Starknet mainnet</code> open (functional selector, top-up and credit spend; caps USD 10 per intent, USD 20 per account per day, USD 200 global per day; private STRK20 after the escrow owner authorizes the helper on-chain, set_helper) · <code>Starknet Sepolia testnet</code> live (welcome/trial credits are Sepolia-only; balances are separate and never convert). Operated by Exponencial INC SAS.</p>
        <p>Operational blocks: ${resolved.status.killSwitch ? "<code>kill switch ON</code>" : (resolved.status.operationalBlocks.length ? resolved.status.operationalBlocks.map((b) => `<code>${escapeHtml(b.flag_key.slice(0, 80))}</code> (${escapeHtml(b.reason_code.slice(0, 80))})`).join(" ") : "none active")} · Reconciliation: <code>${resolved.status.reconciliationAlert ? "alert: invariant mismatch, see /health" : "no invariant mismatch"}</code></p>
      </article>
      <article class="card">
        <h2>Privacy boundary</h2>
        <p>Ownerz is PQC-ready by layer: hybrid post-quantum TLS where negotiated, encrypted short-lived results, and signed receipts. Sandbox tools process plaintext ephemerally. That is operational confidentiality, not end-to-end encryption or total post-quantum security.</p>
      </article>
    </section>
    <section class="section">
      <h2>Component readiness</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>Component</th><th>State</th><th>What it means</th></tr></thead>
        <tbody>
          <tr><td>MCP and HTTP core</td><td>Live lab</td><td>Catalog, quote, run, jobs, balance, history, export, wallet-gated trial claims, and per-tool endpoints.</td></tr>
          <tr><td>Deterministic file tools</td><td>Live lab</td><td>PDF extraction, text-to-PDF, PII redaction, and extractive summary with declared privacy levels.</td></tr>
          <tr><td>Proton Mail</td><td>Manual Free flow</td><td>Structured drafts and import are prepared. A completed distinct-account PQC loop and Bridge automation are not yet claimed.</td></tr>
          <tr><td>Starknet wallet keys</td><td>Verification pending</td><td>SNIP-12 challenge code is deployed; real-wallet acceptance remains a release gate.</td></tr>
          <tr><td>USDC/STRK top-up (Sepolia + mainnet)</td><td>${resolved.paymentsEnabled ? "Checkout escrow configured" : "Intent carries checkout"}</td><td>${resolved.paymentsEnabled && resolved.checkoutContractAddress ? `Sepolia testnet payments go to the Ownerz Checkout contract <span class="contract-address"><code>${escapeHtml(resolved.checkoutContractAddress)}</code><button type="button" class="copy-btn" data-copy="${escapeHtml(resolved.checkoutContractAddress)}">Copy</button></span> in escrow, bound by intent hash, with release after verified credit or refund after expiry.` : "Each intent carries its network's checkout contract; no personal treasury address is published."} Mainnet public top-up is open with caps of USD 10 per intent, USD 20 per account per day and USD 200 global per day. 100 credits are priced at 1 USDC for top-ups and shown as ~USD 1 estimated reference reference.</td></tr>
          <tr><td>STRK20 private top-up</td><td>Sepolia live; mainnet open (helper authorized on-chain)</td><td>Private intents bind a poseidon commitment, exact amount/token, helper as expected payer, and 7-day intent/escrow windows. Worker verifies helper + checkout events and credits exactly once. Private payment is proven live on Sepolia with a real wallet payment; on mainnet it opens after the escrow owner authorizes the helper on-chain (set_helper). Amount, timing, helper, checkout, and commitment are public, payer inside the pool is hidden. Ownerz never asks for a buyer viewing key.</td></tr>
          <tr><td>ERC-8257 and x402</td><td>Pre-registration</td><td>Manifests are published for compatibility. Onchain registration and x402 settlement are not live.</td></tr>
          <tr><td>Marketplace and Ownerz Pass</td><td>Deferred</td><td>They wait for repeat tool usage, payment proof, and credential transfer/revocation tests.</td></tr>
        </tbody>
      </table></div>
    </section>
    <section class="section card">
      <h2>Try the verified path</h2>
      <p>Connect and verify a wallet, claim the one-time trial, quote before execution, and keep the signed receipt. Do not send production secrets or irreplaceable files to a lab preview.</p>
      ${trialCta(resolved)}
    </section>`);
}

export function pricingPage(options: OwnerzPageOptions = {}): string {
  const resolved = resolveOptions(options);
  const rows = TOOLS.map((tool) => {
    const variable = tool.variableCredits
      ? `+ ${tool.variableCredits} credits (${formatUsd(tool.variableCredits)}) per ${escapeHtml(tool.variableUnit)}`
      : "No variable charge";
    return `<tr data-price-row data-search="${escapeHtml((tool.title+" "+tool.id+" "+tool.description).toLowerCase())}" data-kind="${tool.baseCredits===0?"free":"paid"}" data-network="${tool.networks?.length===1&&tool.networks[0]==="starknet-mainnet"?"mainnet":tool.networks?.length===1&&tool.networks[0]==="starknet-sepolia"?"sepolia":"both"}">
      <td><strong>${escapeHtml(tool.title)}</strong><br><code>${escapeHtml(tool.id)}</code></td>
      <td>${escapeHtml(tool.description)}</td>
      <td><span class="price">${tool.baseCredits===0?"~$0":formatUsd(tool.baseCredits)}</span><br>${tool.baseCredits} credits base<br>${variable}</td>
      <td>${escapeHtml(tool.privacyLevel)}<br>${escapeHtml(tool.contentAccess.replaceAll("_", " "))}<br>${tool.networks?.length === 1 && tool.networks[0] === "starknet-mainnet" ? "<strong>Mainnet only</strong> (runnable with mainnet credits; no Sepolia/test-credit execution)" : tool.mainnet_only_modes?.length ? "Your own Lumo key on Sepolia or mainnet; Ownerz-key mode mainnet only, when configured" : tool.networks?.length === 1 && tool.networks[0] === "starknet-sepolia" ? "Sepolia testnet only" : "Sepolia testnet + mainnet"}</td>
    </tr>`;
  }).join("");

  return layout(resolved, "/pricing", "Pricing", "Ownerz credit pricing on Sepolia and mainnet, trial limits, quote-before-charge rules, and payment caps.", `
    <p class="eyebrow">// Pricing</p>
    <h1>Quote first. Spend capped credits.</h1>
    <p class="lede"><strong>100 credits are priced at 1 USDC for top-ups and shown as ~USD 1 estimated reference; 1 credit ≈ ~USD 0.01.</strong> Credits are per network and never convert: welcome/trial credits live on Sepolia testnet, mainnet credits are topped up with real USDC/STRK under caps of USD 10 per intent, USD 20 per account per day and USD 200 global per day. Every paid run is quoted before execution, reserved idempotently, settled once on success, and refunded once on tool failure. Operated by Exponencial INC SAS.</p><p class="fine-print">Dollar figures marked with ~ are estimated reference values for Ownerz credits only. Credits are usable only inside Ownerz tools; they are not cash, fiat, a token, or an external market asset, and they are not redeemable, transferable, or convertible outside Ownerz. Actual top-up, payment-link, and paid-unlock amounts are shown separately as the exact token amount (for example USDC or STRK) before signing.</p>
    <section class="grid">
      <article class="card"><span class="badge">Wallet-gated trial · Sepolia only</span><p class="price">25 credits · ~$0.25</p><p>Claimed once per wallet-verified account after connecting a Starknet wallet. This is only the trial part: 100 welcome + 25 trial = 125 initial credits, on Sepolia testnet only. Seven-day trial key, 25-credit spending cap, no duplicate grant on repeat claims.</p></article>
      <article class="card"><span class="badge">Wallet account · Sepolia only</span><p class="price">100 credits · ~$1.00</p><p>Welcome grant after Starknet wallet ownership verification, credited on Sepolia testnet. With the later trial claim: 100 welcome + 25 trial = 125 initial credits (~$1.25 reference value). A mainnet balance starts at zero. The agent key remains scoped, capped, expiring, and revocable.</p></article>
      <article class="card"><span class="badge">Top-up packs</span><p class="price">500 / 1,000 / 5,000</p><p>500 credits = ~$5, 1,000 = ~$10, 5,000 = ~$50, or custom from 100 credits. On mainnet the per-intent cap is USD 10 (1,000 credits), with USD 20 per account per day and USD 200 global per day, so larger packs are Sepolia-only. Pay in USDC (100 credits = 1 USDC) or STRK at a live STRK/USD quote (median of Coinbase, Kraken, OKX, Binance, Pragma oracle and CoinGecko, 60-second cache, disclosed 1% buffer, exact amount bound to the intent), on the network selected in the selector. ${paymentDestination(resolved)}</p></article>
    </section>
    ${trialCta(resolved, "Connect wallet, then claim 25 trial credits (125 initial total)")}
    <section class="section">
      <h2>Tool prices</h2>
      <style>.price-controls{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:14px 0}.price-controls input,.price-controls select,.price-controls button{min-height:44px;background:rgba(5,8,18,.72);color:#eef3ff;border:1px solid rgba(91,112,168,.45);padding:10px 12px;font:inherit}.price-controls input{flex:1 1 220px}.price-controls button{cursor:pointer}.price-controls button:disabled{opacity:.4;cursor:default}.price-count{font-family:"IBM Plex Mono",monospace;color:#aebadd}@media(max-width:640px){.price-controls>*{flex:1 1 100%}.price-controls button{flex:1}}</style>
      <div class="price-controls" role="search" aria-label="Tool pricing controls">
        <input id="price-search" type="search" placeholder="Search tools by task…" aria-label="Search tool prices">
        <select id="price-filter" aria-label="Filter tool prices"><option value="all">All tools</option><option value="free">Free</option><option value="paid">Paid</option><option value="mainnet">Mainnet</option><option value="sepolia">Sepolia</option></select>
        <span class="price-count" id="price-count" aria-live="polite"></span>
        <button id="price-prev" type="button">← Prev</button><span class="price-count" id="price-page"></span><button id="price-next" type="button">Next →</button>
      </div>
      <div class="table-wrap"><table id="price-table">
        <thead><tr><th>Tool</th><th>Task</th><th>Price</th><th>Privacy · Network</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <script>(function(){var rows=[].slice.call(document.querySelectorAll('[data-price-row]')),q=document.getElementById('price-search'),f=document.getElementById('price-filter'),prev=document.getElementById('price-prev'),next=document.getElementById('price-next'),count=document.getElementById('price-count'),label=document.getElementById('price-page'),page=1,size=10;function render(){var term=q.value.trim().toLowerCase(),kind=f.value,visible=rows.filter(function(r){return(!term||r.dataset.search.indexOf(term)>-1)&&(kind==='all'||r.dataset.kind===kind||r.dataset.network===kind||(kind==='mainnet'||kind==='sepolia')&&r.dataset.network==='both')}),pages=Math.max(1,Math.ceil(visible.length/size));page=Math.min(page,pages);rows.forEach(function(r){r.hidden=true});visible.slice((page-1)*size,page*size).forEach(function(r){r.hidden=false});count.textContent=visible.length+' tools';label.textContent='Page '+page+' / '+pages;prev.disabled=page<=1;next.disabled=page>=pages}q.addEventListener('input',function(){page=1;render()});f.addEventListener('change',function(){page=1;render()});prev.addEventListener('click',function(){page--;render()});next.addEventListener('click',function(){page++;render()});render()})();</script>
      <p class="fine-print">Quotes are integer credits and may vary with input size. The quote returned by <code>quote_tool</code> or <code>POST /api/quote</code> is authoritative for that request. Dollar figures marked with ~ are estimated reference values for Ownerz credits only. Credits are usable only inside Ownerz tools; they are not cash, fiat, a token, or an external market asset, and they are not redeemable, transferable, or convertible outside Ownerz. Actual top-up, payment-link, and paid-unlock amounts are shown separately as the exact token amount (for example USDC or STRK) before signing.</p>
    </section>
    <section class="section grid two">
      <article class="card"><h2>Private STRK20 top-up</h2><p>Create an intent with <code>POST /api/topup/private</code> or MCP <code>create_private_topup</code> on your credential's network. In Ready/Xverse on that network (Sepolia testnet or mainnet): register if prompted, shield the exact USDC or STRK amount, wait for note maturity, approve the returned withdraw-to-helper + invoke actions, then verify only the tx hash. Sepolia helper ${resolved.strk20HelperAddress ? `<code>${escapeHtml(resolved.strk20HelperAddress)}</code>` : "pending configuration"}; on mainnet the private rail opens after the escrow owner authorizes the helper on-chain (set_helper), and the intent carries the mainnet helper. Never share a viewing key. Amount/timing/helper leg are public; payer inside the pool is hidden.</p></article>
      <article class="card"><h2>No silent retries</h2><p>Paid execution requires an idempotency key. Reusing it with changed input is rejected. Unknown billing is not zero: reopen the job or export evidence before retrying.</p></article>
      <article class="card"><h2>Real money on mainnet, capped</h2><p>Mainnet credits are bought with real USDC/STRK and spent on tools, operated by Exponencial INC SAS under caps of USD 10 per intent, USD 20 per account per day and USD 200 global per day. Metered-provider tools run on mainnet only; Ownerz-key Lumo runs on mainnet when configured. Private STRK20 on mainnet opens after the escrow owner authorizes the helper on-chain (set_helper). x402 settlement is not live. Check network, token and amount before signing: mainnet payments are irreversible once released from escrow.</p></article>
    </section>`);
}

export function developersPage(options: OwnerzPageOptions = {}): string {
  const resolved = resolveOptions(options);
  const origin = resolved.origin || "https://your-ownerz-origin.example";
  return layout(resolved, "/developers", "Developers", "Connect agents to Ownerz through MCP, HTTP, wallet-gated trial claims, discovery manifests, and signed receipts.", `
    <p class="eyebrow">// Developers and agents</p>
    <h1>One registry. Thin clients.</h1>
    <p class="lede">Discover tools by task, inspect price and privacy level, quote before execution, and retrieve encrypted results with signed receipts through MCP or HTTP.</p>
    ${trialCta(resolved)}
    ${agentPromptHtml("developers")}
    <section class="grid two">
      <article class="card">
        <h2>MCP endpoint</h2>
        <pre>${escapeHtml(origin)}/mcp</pre>
        <p>Connect and verify a Starknet wallet first, store the issued key as a secret, then claim the one-time trial with <code>get_trial_key</code> using that wallet account bearer header.</p>
        <pre>{
  "mcpServers": {
    "ownerz": {
      "url": "${escapeHtml(origin)}/mcp",
      "headers": {
        "Authorization": "Bearer &lt;ownerz-api-key&gt;"
      }
    }
  }
}</pre>
      </article>
      <article class="card">
        <h2>Safe call sequence</h2>
        <ol>
          <li><code>catalog_search</code> by task.</li>
          <li><code>catalog_get</code> for limits, price, and privacy.</li>
          <li><code>quote_tool</code> before spending.</li>
          <li><code>run_tool</code> with a unique <code>idempotency_key</code>.</li>
          <li><code>get_job</code> for result and receipt; never repay to retrieve them.</li>
        </ol>
        <p>Unknown billing is not zero. Do not automatically retry an ambiguous paid request.</p>
      </article>
    </section>
    <section class="section">
      <h2>HTTP quick start</h2>
      <div class="card"><pre># First connect and verify a Starknet wallet on the home page.
curl -X POST ${escapeHtml(origin)}/api/trial-key \\
  -H 'authorization: Bearer <wallet-account-api-key>'

curl -X POST ${escapeHtml(origin)}/api/quote \\
  -H 'authorization: Bearer &lt;ownerz-api-key&gt;' \\
  -H 'content-type: application/json' \\
  -d '{"tool_id":"redact_pii","input":{"text":"Email ana@example.com"}}'

curl -X POST ${escapeHtml(origin)}/api/tools/redact_pii \\
  -H 'authorization: Bearer &lt;ownerz-api-key&gt;' \\
  -H 'idempotency-key: replace-with-unique-key' \\
  -H 'content-type: application/json' \\
  -d '{"input":{"text":"Email ana@example.com"}}'</pre></div>
    </section>
    <section class="section grid">
      <article class="card"><h2>Discovery</h2><p><a href="${href(resolved, "/llms.txt")}">/llms.txt</a><br><a href="${href(resolved, "/auth.md")}">/auth.md</a><br><a href="${href(resolved, "/.well-known/ownerz.json")}">/.well-known/ownerz.json</a><br><a href="${href(resolved, "/api/openapi.json")}">OpenAPI 3.1</a></p></article>
      <article class="card"><h2>Agent skill</h2><p>Installable operating instructions are indexed at <a href="${href(resolved, "/.well-known/agent-skills/index.json")}">/.well-known/agent-skills/index.json</a>.</p></article>
      <article class="card"><h2>Tool manifests</h2><p>ERC-8257-style manifests live under <code>/.well-known/ai-tool/&lt;slug&gt;.json</code>. They are explicitly pre-registration until creator address, hash commitment, access predicate, and onchain registration are live.</p></article>
    </section>
    <section class="section card"><h2>Where payments go</h2><p>Reference rate: <strong>100 credits are priced at 1 USDC for top-ups and shown as ~USD 1 estimated reference; 1 credit ≈ ~USD 0.01</strong>. Packs: 500 credits / 5 USDC, 1,000 / 10, 5,000 / 50, custom available (mainnet per-intent cap USD 10). The credential's network decides where credits land; balances never convert and welcome/trial credits are Sepolia-only.</p>${paymentDestination(resolved)}<p>ERC-8257 creator and x402 payTo are separate EVM addresses, not the Starknet checkout contract or its server-side beneficiary. Future marketplace revenue splits are not live.</p></section>
    <section class="section card warning">
      <h2>Privacy contract for integrators</h2>
      <p>Declare the exact layer. Hybrid post-quantum TLS applies where negotiated. Sandbox tools see ephemeral plaintext and are not end-to-end encrypted. Results are encrypted at rest for one hour; receipts are content-free and Ed25519-signed. Never request or transmit a user's STRK20 viewing key.</p>
    </section>`);
}

export function supportPage(options: OwnerzPageOptions = {}): string {
  const resolved = resolveOptions(options);
  const contact = resolved.supportEmail
    ? `<p>Email <a href="mailto:${escapeHtml(resolved.supportEmail)}">${escapeHtml(resolved.supportEmail)}</a> with the request ID, job ID, tool ID, timestamp, and billing status.</p>`
    : `<p>A public support mailbox has not been published for this lab preview. Use the channel through which you received tester access, and include the request ID, job ID, tool ID, timestamp, and billing status.</p>`;

  return layout(resolved, "/support", "Support", "Ownerz lab support boundaries, safe diagnostics, billing recovery, and privacy guidance.", `
    <p class="eyebrow">// Support</p>
    <h1>Bring IDs, not secrets.</h1>
    <p class="lede">Ownerz support can diagnose jobs from request IDs, job IDs, hashes, and receipts. Never send API keys, wallet signatures, private keys, viewing keys, or the sensitive file itself.</p>
    <section class="grid two">
      <article class="card"><h2>Contact</h2>${contact}<p>Lab support is best-effort. There is no production SLA, emergency response commitment, or guaranteed recovery of expired results.</p></article>
      <article class="card"><h2>Before contacting support</h2><ul><li>Check <a href="${href(resolved, "/status")}">status</a> and <a href="${href(resolved, "/health")}">/health</a>.</li><li>Reopen the job with <code>get_job</code>.</li><li>Check balance and private job history.</li><li>Export credential-free evidence if billing is unclear.</li></ul></article>
    </section>
    <section class="section grid">
      <article class="card"><h2>Insufficient balance</h2><p>Quote first and compare the estimate with available credits. Trial keys cannot exceed their spending cap or expiry.</p></article>
      <article class="card"><h2>Duplicate request</h2><p>Reuse the same idempotency key only for the exact same input. A changed input with the same key is rejected to prevent accidental double execution.</p></article>
      <article class="card"><h2>Unknown billing</h2><p>Do not retry automatically. Unknown is distinct from zero. Reopen the job or export evidence first.</p></article>
      <article class="card"><h2>Expired result</h2><p>Encrypted results expire after one hour. Receipts and hashes remain evidence, but expired content is not recoverable from Ownerz.</p></article>
      <article class="card"><h2>Wallet will not connect</h2><p>Use a Starknet wallet such as Ready or Xverse, confirm the network, and sign only the Ownerz challenge. Ownerz never needs a seed phrase or private key.</p></article>
      <article class="card"><h2>Proton order</h2><p>The Free flow is manual: review the structured draft, send it yourself, and wait for explicit approval before execution. Bridge automation is not part of the Free tier.</p></article>
    </section>
    <section class="section card">
      <h2>Security reports</h2>
      <p>Report suspected key exposure, billing inconsistency, privacy leakage, or receipt verification failure through the tester channel. Include timestamps and IDs only. Rotate or stop using an exposed key immediately; do not paste it into a report.</p>
      ${trialCta(resolved, "Connect wallet, then claim trial")}
    </section>`);
}

export function termsPage(options: OwnerzPageOptions = {}): string {
  const resolved = resolveOptions(options);
  return layout(resolved, "/terms", "Terms", "Ownerz terms: operated by Exponencial INC SAS, mainnet credits, escrow, refunds, acceptable use and privacy boundaries.", `
    <p class="eyebrow">// Terms</p>
    <h1>Terms.</h1>
    <p class="lede">Effective ${escapeHtml(resolved.updatedAt)}. Ownerz is operated by Exponencial INC SAS. Ownerz never holds your wallet keys and never takes possession of funds outside the on-chain escrow contract described below. Mainnet payments are real: check network, token and amount before signing.</p>
    <section class="grid two">
      <article class="card"><h2>1. Lab status</h2><p>Features may change, fail, expire, or be withdrawn. Availability, tool output, wallet support, Proton flow, and payment rails are not guaranteed. Do not rely on Ownerz for irreplaceable files, regulated records, emergency work, or production deadlines.</p></article>
      <article class="card"><h2>2. Accounts and keys</h2><p>You are responsible for safeguarding API keys and wallet access. Keys may be capped, expired, rate-limited, or revoked for abuse or security. Never share a key in chat, logs, source code, or support messages.</p></article>
      <article class="card"><h2>3. Credits</h2><p>Credits are a prepaid balance for Ownerz tools (100 credits ≈ ~USD 1 estimated reference). Credits are not a token, not transferable, not redeemable for cash, and carry no promise of profit or conversion. Testnet and mainnet balances are separate and never convert; welcome and trial credits are granted on Sepolia testnet only and a mainnet balance starts at zero. Quotes precede execution: every paid run shows its exact price before it runs. Successful jobs settle once; a tool run that fails on our side is refunded in credits automatically, exactly once. Credits already consumed by a completed tool run are not refundable. Dollar figures marked with ~ are estimated reference values for Ownerz credits only. Credits are usable only inside Ownerz tools; they are not cash, fiat, a token, or an external market asset, and they are not redeemable, transferable, or convertible outside Ownerz. Actual top-up, payment-link, and paid-unlock amounts are shown separately as the exact token amount (for example USDC or STRK) before signing.</p></article>
      <article class="card"><h2>4. Your content</h2><p>You must have the right to submit content and instructions. You retain your rights in submitted content and outputs. You grant Ownerz only the limited permission needed to process the job, store the encrypted result until expiry, and maintain content-free operational evidence.</p></article>
      <article class="card"><h2>5. Acceptable use</h2><p>Do not submit malware, unlawful content, credentials belonging to others, or material intended to evade law or third-party rights. Do not probe, overload, scrape, bypass caps, create abusive trial accounts, or interfere with other users.</p></article>
      <article class="card"><h2>6. Privacy boundary</h2><p>Each tool declares its privacy level. Sandbox tools see plaintext ephemerally and are not end-to-end encrypted. Ownerz is PQC-ready by named layer, not fully post-quantum. Proton PQC applies only to eligible encrypted mail when enabled by both accounts.</p></article>
      <article class="card"><h2>7. Wallets, escrow and refunds</h2><p>Wallet signing proves control; it does not authorize Ownerz to move funds. Mainnet top-ups are paid in USDC or STRK on Starknet to the Ownerz checkout escrow contract, never to a personal wallet. The escrow binds the beneficiary on-chain at payment time; release can only pay that beneficiary, exactly once, after verification. Caps: USD 10 per intent, USD 20 per account per day, USD 200 global per day. If a top-up is not verified and credited before its expiry, the payer can refund from the escrow contract under its expiry rules; unused credits from a top-up that failed verification are refunded on-chain via that expiry path. Mainnet payments are irreversible once released from escrow. Ownerz will never ask for your private key, seed phrase, or viewing key. Private STRK20 top-up on mainnet opens only after the escrow owner authorizes the helper on-chain (set_helper); public top-up, payment links and paid file unlock are open on mainnet under the same caps. Soulbound badges, token-gated channels and the Privacy Bridge are open on mainnet too (bridge legs are publicly linked; only the pool note is private). Season 1 points remain a Sepolia testnet program.</p></article>
      <article class="card"><h2>8. Outputs and receipts</h2><p>Deterministic tools can still produce incomplete or incorrect output. Review results before relying on them. Signed receipts evidence job metadata and hashes; they do not certify legal ownership, authorship, or fitness for a particular purpose.</p></article>
      <article class="card"><h2>9. Suspension and changes</h2><p>Ownerz may suspend access, rotate keys, change prices, or retire tools to protect users and the service. Material production terms require a separate published version and approval path.</p></article>
      <article class="card"><h2>10. Liability</h2><p>To the maximum extent permitted by law, the lab preview is provided as-is without warranties. Ownerz is not liable for lost expired results, test-credit loss, wallet mistakes, third-party wallet or Proton behavior, or decisions made from unverified output.</p></article>
    </section>
    <section class="section callout warning">
      <p>Operated by Exponencial INC SAS. Support: use the support page. These terms may be updated; the version published here at payment time applies to that top-up.</p>
    </section>
    ${trialCta(resolved)}`);
}

export function privacyPage(options: OwnerzPageOptions = {}): string {
  const resolved = resolveOptions(options);
  return layout(resolved, "/privacy", "Privacy", "What Ownerz processes, encrypts, retains, and never asks for during the lab preview.", `
    <p class="eyebrow">// Privacy</p>
    <h1>Minimum data. Named boundaries.</h1>
    <p class="lede">Ownerz is designed to process sensitive file jobs with explicit privacy levels, short-lived encrypted results, content-free receipts, and no custody of private keys or viewing keys.</p>
    <section class="section">
      <div class="table-wrap"><table>
        <thead><tr><th>Data</th><th>Why it exists</th><th>Retention</th></tr></thead>
        <tbody>
          <tr><td>Submitted text or PDF</td><td>Execute the requested deterministic tool.</td><td>Ephemeral plaintext during sandbox execution; not written to job history as content.</td></tr>
          <tr><td>Encrypted result</td><td>Let the account retrieve output and receipt.</td><td>AES-GCM encrypted at rest with one-hour expiry.</td></tr>
          <tr><td>Job and ledger metadata</td><td>Billing, idempotency, refunds, history, and dispute evidence.</td><td>Account-scoped operational records; hashes instead of content.</td></tr>
          <tr><td>API key hash and prefix</td><td>Authenticate scoped agent access without storing the secret.</td><td>Until expiry or revocation, plus security records as needed.</td></tr>
          <tr><td>Wallet address and challenge state</td><td>Prove wallet control and bind a full key to an account.</td><td>Challenge is short-lived and single-use; address remains account metadata.</td></tr>
          <tr><td>Linked Proton address</td><td>Prepare receipt and mail-order flows.</td><td>Stored encrypted and marked unverified until ownership verification is completed.</td></tr>
          <tr><td>Trial claim signal</td><td>Prevent duplicate trial grants.</td><td>Wallet account identifier and ledger reference; trial requires prior wallet verification.</td></tr>
        </tbody>
      </table></div>
    </section>
    <section class="section grid two">
      <article class="card"><h2>What Ownerz never asks for</h2><ul><li>Seed phrases or private keys.</li><li>STRK20 viewing keys.</li><li>Proton passwords, 2FA codes, or recovery material.</li><li>Proton Drive session tokens or key password.</li><li>API keys in support messages or logs.</li></ul></article>
      <article class="card"><h2>PQC-ready, precisely</h2><p>Hybrid post-quantum TLS applies where negotiated. Proton Mail post-quantum protection applies only to eligible encrypted mail when enabled by both accounts. Receipts use Ed25519 plus an ML-DSA-44 co-signature where the runtime supports it. Sandbox processing and current STRK20 viewing-key channels are not claimed as fully post-quantum.</p></article>
      <article class="card"><h2>External processors</h2><p>Deterministic tools run in the Ownerz Worker. Metered tools use declared processors (for example Cloudflare Images / Workers AI) and run on mainnet with mainnet credits. Lumo inference runs with your own session key (you pay Proton) or, when configured, in Ownerz-key mode on mainnet; the catalog names the provider, privacy level, retention, and price before execution.</p></article>
      <article class="card"><h2>Your controls</h2><p>Use capped expiring keys, retrieve results before expiry, export credential-free evidence, and stop using exposed keys. Account deletion, key-management UI, and verified Proton unlinking remain production-readiness work.</p></article>
    </section>
    <section class="section callout warning">
      <p>Do not submit production secrets or irreplaceable regulated records to the lab preview. Sandbox confidentiality is operational, not mathematical end-to-end encryption.</p>
    </section>
    ${trialCta(resolved)}`);
}

export const OWNERZ_PAGE_ROUTES = [
  { path: "/status", render: statusPage },
  { path: "/pricing", render: pricingPage },
  { path: "/developers", render: developersPage },
  { path: "/support", render: supportPage },
  { path: "/terms", render: termsPage },
  { path: "/privacy", render: privacyPage },
] as const;
