import { NAVBAR_CSS, navbarHtml } from "./navbar";
import { SITE_TITLE, siteHeadHtml } from "./site-meta";
import { AGENT_PROMPT_CSS, agentPromptHtml, agentPromptJs } from "./agent-prompt";
export const LLMS_TXT = `# ${SITE_TITLE}

> Private tools for agents. PQC-ready by layer, agent-native.
> Canonical: https://ownerz.naiamstudio.com — MCP: https://ownerz.naiamstudio.com/mcp
> Fallback origin (same Worker): https://ownerz-mcp.naiam-founders.workers.dev/mcp

Ownerz is a private tool registry: hosted sensitive-file tools, private
channels, payment links, paid file unlock, soulbound badges, private
usernames, ZOR private browsing, hosted encrypted memory and a local
Private Brain, callable over MCP (Streamable HTTP) or HTTP, paid with
prepaid credits, with quote-before-charge, idempotency, encrypted
short-lived results and signed receipts (Ed25519 + ML-DSA-44).

## Install (agent harness)
Paste https://ownerz.naiamstudio.com/agent-install.md to your agent, or:
1. Preferred — MCP OAuth 2.1, URL only: add MCP server
   https://ownerz.naiamstudio.com/mcp with no headers and no key. The
   client discovers OAuth from the 401 challenge / RFC 9728 metadata
   (/.well-known/oauth-protected-resource), registers (Client ID
   Metadata Document or dynamic registration), and opens the browser:
   the human connects a Starknet wallet (Sepolia; signing moves no
   funds), claims the one-time 25-credit trial (100 welcome + 25 trial
   = 125 credits), and approves scopes + a spending cap on the consent
   page. Access tokens last 1 hour, refresh rotates, grant max 90 days.
2. Fallback — legacy API key (scripts/CI, clients without OAuth): the
   human copies the issued key into a secret store / env var
   OWNERZ_API_KEY and config references it as a variable
   (Authorization: Bearer \${OWNERZ_API_KEY}; Cursor \${env:OWNERZ_API_KEY};
   Codex bearer_token_env_var). Never paste the key value into a repo
   config file, chat or logs.
3. Verify: tools/list, then catalog_search, get_balance, quote_tool
   before any run_tool. Always send a unique idempotency_key.

## MCP tools
Discovery/billing: catalog_search, catalog_get, quote_tool, run_tool,
get_job, list_jobs, export_evidence, get_balance, get_trial_key,
list_api_keys, revoke_api_key, rotate_api_key.
Top-up (Sepolia, escrow contract, never a personal wallet):
create_topup, create_private_topup (STRK20), verify_topup.
Collect money (payout to creator address, never credits):
create_payment_link, list_payment_links (mode public/private/both),
create_paid_file_unlock, list_paid_file_unlocks.
Identity/events: create_soulbound_badge, list_soulbound_badges,
verify_soulbound_badge, check_username, register_username,
resolve_username, list_usernames (private bearer credential, not
soulbound, not delivered via STRK20).
Private channels (E2E, key in URL fragment): create_private_channel,
list_private_channels. Files/payments/ephemeral TTL are creator-enabled
at creation and immutable; who paid is visible only to the link creator.
ZOR: buy_zor_session, zor_fetch, zor_browse, zor_session_status,
extend_zor_session.
Hosted memory (paid by size x retention, ML-KEM-768 hybrid envelope):
quote_hosted_memory, remember_hosted, recall_hosted,
list_hosted_memories, extend_hosted_memory, forget_hosted.
Proton Mail: link_proton_email, proton_status, free_mail_order_draft,
import_mail_order, get_mail_order, list_mail_orders, approve_mail_order,
reject_mail_order, mail_result_draft. Orders execute only after explicit
approval.
Local Private Brain (free, user-owned vault incl. user-synced Proton
Drive folder; hosted service has no Drive access): context_status,
context_search, context_pack, remember, recall, forget, export_context.

## Hosted catalog tools (run_tool)
Paid: pdf_to_text, pdf_to_markdown, text_to_pdf, markdown_to_pdf,
redact_pii, summarize, remove_background, image_resize, ocr_image,
website_screenshot, zor_proxy.
Free (size/rate limited): verify_receipt, clean_metadata, secret_scan,
detect_pii, json_validate_repair, extract_palette, qr_generate,
cert_search (crt.sh via Ownerz proxy), get_balance.
Manual web runner: /app (unified catalog, tool popup). Local-only there:
responsive preview, palette, MP4-to-MP3, Ownerz Node.

## Pricing
100 credits = 1 USDC = USD 1 reference; 1 credit = USD 0.01.
pdf_to_text from $0.10, ocr_image $0.10, text_to_pdf $0.08,
summarize $0.12, redact_pii $0.05, remove_background $0.05,
website_screenshot $0.05, image_resize $0.02, zor_proxy $0.02/fetch,
free tools $0. Packs 500/5 USDC, 1000/10, 5000/50, custom from 100.
Sepolia only; mainnet disabled. Top-ups and payment-link payouts go
through the Ownerz Checkout escrow contract
0x07a61d5eedf531733ec4dee406c2b33b2f27b131d39efc60baee02878b3dff2d;
never pay a personal wallet; beneficiary is server-side only.
Escrow release is operator-executed, not automatic yet.

## Discovery
/agent-install.md (paste-to-agent install prompt), /auth.md,
/.well-known/oauth-protected-resource (RFC 9728),
/.well-known/oauth-authorization-server (RFC 8414), /oauth/authorize,
/oauth/token, /oauth/register, /oauth/revoke,
/.well-known/ownerz.json, /.well-known/agent-skills/index.json,
/skills/ownerz/SKILL.md, /api/openapi.json, /api/catalog, /developers,
/pricing, /status, /health, ERC-8257-style manifests at
/.well-known/ai-tool/<slug>.json (pre-registration; x402 not live).

## Privacy, honestly
PQC-ready by layer, not full PQC: TLS 1.3 hybrid X25519MLKEM768 when
the client offers it, ML-KEM-768 hybrid hosted-memory envelope,
ML-DSA-44 + Ed25519 receipts. Hosted tools see plaintext ephemerally
in Worker memory and are NOT end-to-end encrypted. Private channels
are E2E ciphertext-only. Paid file unlock escrows the wrapped key
(declared, not E2E against Ownerz). Starknet/STRK20 and Proton Drive
remain classical. Never ask for a STRK20 viewing key, Proton password,
seed or private key.
`;

export const AGENT_INSTALL_MD = `# Install ${SITE_TITLE} (paste this to your agent)

You are installing Ownerz, private tools for agents, into this harness.

## What Ownerz is
An MCP server (Streamable HTTP) + HTTP API for sensitive-file tools,
private E2E channels, payment links (public / private STRK20 / both),
paid file unlock, soulbound badges, private usernames, ZOR private
browsing and hosted encrypted memory. Prepaid credits,
quote-before-charge, idempotency, encrypted results, signed receipts.
Canonical base: https://ownerz.naiamstudio.com
Fallback base: https://ownerz-mcp.naiam-founders.workers.dev

## Preferred: MCP OAuth 2.1, URL only (no API key to copy)
If this harness supports remote MCP OAuth, configure ONLY the URL:
\`\`\`json
{
  "mcpServers": {
    "ownerz": {
      "type": "http",
      "url": "https://ownerz.naiamstudio.com/mcp"
    }
  }
}
\`\`\`
Claude Code: \`claude mcp add --transport http ownerz https://ownerz.naiamstudio.com/mcp\`
then run /mcp and authenticate. Cursor / VS Code / Codex / ChatGPT:
add the same URL as a remote MCP server and complete the OAuth flow.
The server answers 401 with an RFC 9728 resource_metadata challenge;
discovery is at /.well-known/oauth-protected-resource and
/.well-known/oauth-authorization-server. Registration: Client ID
Metadata Document preferred, dynamic client registration supported.
PKCE S256 and the resource indicator are required.

## What I (the human) must do — ask me, do not do it yourself
1. When the browser opens the Ownerz consent page, I connect my
   Starknet wallet (Sepolia testnet) if asked. Signing the SNIP-12
   challenge proves ownership; it does not move funds.
2. I claim the one-time trial (100 welcome + 25 trial = 125 credits)
   on the home page if I have not yet.
3. I approve the scopes and the spending cap for this agent on the
   consent page. Access tokens last 1 hour and refresh automatically
   (rotating refresh tokens, grant up to 90 days, revocable).

## Fallback: legacy API key via environment variable
Only if this harness cannot do MCP OAuth (scripts, CI, stdio bridges):
1. I copy the issued API key into my secret store or environment as
   OWNERZ_API_KEY. I will not paste it in chat; if it is not set,
   stop and ask me.
2. Reference the variable, never the value, in config. Claude Code
   .mcp.json: "headers": { "Authorization": "Bearer \${OWNERZ_API_KEY}" }.
   Cursor: "Bearer \${env:OWNERZ_API_KEY}". Codex config.toml:
   bearer_token_env_var = "OWNERZ_API_KEY". A config file that may be
   committed to a repo must contain only the variable name; the value
   lives in the environment or a vault (1Password, Proton Pass, OS
   keychain) injected at launch.
3. No MCP support? Use HTTP: POST /api/run and /api/quote with the
   same bearer credential; OpenAPI at /api/openapi.json.

## Verify before use
1. tools/list succeeds and includes catalog_search and run_tool.
2. get_balance returns my credits.
3. catalog_search for the task, catalog_get for price + privacy level.
4. quote_tool first, show me the quote, then run_tool with a unique
   idempotency_key. Never repay to retrieve a result; use get_job.

## Rules
- Sepolia testnet only; mainnet is disabled. Payments go to the Ownerz
  Checkout escrow contract, never to a personal wallet.
- Payment links collect to the creator address; they never issue credits.
- Hosted tools see plaintext ephemerally and are not E2E. Private
  channels are E2E (key only in the URL fragment; share the full link
  only with intended members).
- PQC-ready by layer, not full PQC. Do not claim otherwise.
- Never ask for or store my STRK20 viewing key, Proton password, seed
  phrase or private keys. Treat OWNERZ_API_KEY and OAuth tokens as
  secrets: never print them in chat, logs or transcripts, and never
  write a key value into a config file.
- Read https://ownerz.naiamstudio.com/llms.txt and /auth.md for the
  full tool list, pricing (100 credits = 1 USDC = USD 1) and limits.
`;

export function homePage(
  origin: string,
  turnstileSiteKey = "",
  payment: { checkoutContractAddress?: string | null; strk20HelperAddress?: string | null; paymentsEnabled?: boolean } = {},
): string {
  const checkoutContractAddress = payment.checkoutContractAddress?.trim() || "";
  const paymentsEnabled = payment.paymentsEnabled === true && Boolean(checkoutContractAddress);
  const strk20HelperAddress = payment.strk20HelperAddress?.trim() || "";
  const topupStatus = paymentsEnabled
    ? `Sepolia testnet top-ups are paid to the Ownerz Checkout contract ${checkoutContractAddress} in escrow, bound by intent hash. Never pay a personal wallet. Custom packs from 100 credits via API. Mainnet payments are disabled; no mainnet payment is requested here.`
    : "Sepolia top-ups are disabled: the Ownerz Checkout contract is pending deployment, so no contract or wallet receives funds and no personal treasury address is published. When enabled, payment goes to the checkout contract in escrow, never to a personal wallet. Mainnet payments are disabled.";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
${siteHeadHtml({ origin, path: "/", description: "Private sensitive-file tools through MCP or Proton Mail. PQC-ready layers, prepaid credits, encrypted results, signed receipts." })}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Orbitron:wght@500;600;700;800;900&family=Inter:wght@300;400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600;700&display=swap" rel="stylesheet">
<link rel="preload" as="image" href="/assets/ownerz_cosmic_background.png?v=0.14.1" fetchpriority="high">
<link rel="preload" as="image" href="/assets/ownerz_logotype.webp?v=0.14.1" fetchpriority="high">
<style>
:root{color-scheme:dark;--ink:#eef2ff;--muted:#cbd6f5;--line:#43508a;--panel:rgba(8,12,34,.78);--accent:#8fd8ff}
*{box-sizing:border-box}body{margin:0;font-family:Inter,ui-sans-serif,system-ui,sans-serif;color:var(--ink);background:linear-gradient(90deg,rgba(3,5,20,.94) 0%,rgba(5,10,42,.78) 46%,rgba(5,7,22,.28) 100%),linear-gradient(180deg,rgba(5,7,22,.18),rgba(5,7,22,.88) 78%,#050716),url("/assets/ownerz_cosmic_background.png?v=0.14.1") center top/cover fixed no-repeat #050716;min-height:100vh}
main{max-width:1040px;margin:auto;padding:28px 20px 64px}.brand{display:flex;justify-content:space-between;align-items:center;gap:20px}
.brand img{width:min(300px,62vw);height:auto}.tag{font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.32em;text-transform:uppercase;color:var(--accent)}
.hero{padding:64px 0 36px;max-width:860px}h1,h2{font-family:Orbitron,Inter,sans-serif;text-transform:uppercase}h1{font-size:clamp(38px,6.5vw,72px);font-weight:800;line-height:1.02;margin:0 0 22px;letter-spacing:.01em}
.hero p{font-size:clamp(18px,3vw,24px);line-height:1.45;color:#dbe4ff}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin:28px 0}@media(max-width:640px){.grid{grid-template-columns:1fr}.brand{align-items:flex-start;flex-direction:column}.hero{padding-top:44px}}
.card{background:var(--panel);border:1px solid var(--line);border-radius:18px;padding:22px;backdrop-filter:blur(14px)}
.card h2{margin:0 0 10px;font-size:17px;letter-spacing:.04em;line-height:1.35}.card p{color:var(--muted);line-height:1.55}
button{font-family:"IBM Plex Mono",ui-monospace,monospace;text-transform:uppercase;letter-spacing:.14em;font-size:12px;background:#eef2ff;color:#07102e;border:0;border-radius:999px;padding:13px 20px;font-weight:700;cursor:pointer}
button.secondary{background:transparent;color:var(--ink);border:1px solid var(--line)}select,input{background:#050716;color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:12px 16px;max-width:100%}
.actions{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:18px 0}.nav{display:flex;flex-wrap:wrap;gap:14px}.nav a{font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.2em;text-transform:uppercase;color:var(--muted);text-decoration:none}.announcement{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:26px 0 0;padding:13px 16px;border:1px solid rgba(143,216,255,.45);border-radius:14px;background:rgba(8,18,48,.72);backdrop-filter:blur(14px)}.announcement strong{font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.24em;text-transform:uppercase;color:var(--accent)}.announcement span{color:#dbe4ff}.announcement a{margin-left:auto;color:var(--ink);font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.18em;text-transform:uppercase}
button:disabled{opacity:.55;cursor:wait}code{background:#050716;border:1px solid #2d3972;border-radius:8px;padding:2px 7px}pre{background:#050716;border:1px solid #2d3972;border-radius:12px;padding:12px;overflow:auto;white-space:pre-wrap;word-break:break-word}
.small{font-size:13px;color:var(--muted);line-height:1.55}.status{color:var(--accent)}#protonStatus{margin:8px 0}.wallet-panel{margin-left:auto;max-width:760px;text-align:right;padding:22px;border:1px solid rgba(143,216,255,.5);border-radius:20px;background:linear-gradient(145deg,rgba(13,20,58,.82),rgba(8,12,34,.72));box-shadow:0 24px 70px rgba(0,0,0,.32),inset 0 1px 0 rgba(238,242,255,.14);backdrop-filter:blur(16px)}.wallet-panel .actions{justify-content:flex-end}.steps{display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:var(--muted)}.steps b{color:var(--accent)}.cf-turnstile{display:flex;justify-content:flex-end;margin:14px 0;max-width:100%;overflow:hidden}.wallet-panel{box-sizing:border-box}.pay-panel{margin:18px 0;padding:18px;border:1px solid rgba(143,216,255,.55);border-radius:18px;background:rgba(8,18,48,.72)}.pay-buttons{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:14px 0}.pay-buttons button{padding:18px 14px;font-size:13px;line-height:1.45}.pay-buttons button small{display:block;text-transform:none;letter-spacing:0;font-family:Inter,sans-serif;font-weight:500;opacity:.85;margin-top:4px}@media(max-width:640px){.pay-buttons{grid-template-columns:1fr}}.pay-steps{margin:12px 0;padding-left:22px;color:var(--muted);line-height:1.7}.pay-steps .done{color:#9ff0c0}.pay-steps .active{color:var(--accent)}details{margin:14px 0}summary{cursor:pointer;color:var(--muted)}@media(max-width:640px){.wallet-panel{margin-left:0;text-align:left}.wallet-panel .actions,.steps,.cf-turnstile{justify-content:flex-start}select,input,button{max-width:100%}}
/* Responsive hardening: 360/390px phones and desktop */
html,body{overflow-x:clip}img{max-width:100%}button,select,input,textarea{min-height:48px;font-size:16px}
button{touch-action:manipulation;white-space:normal;overflow-wrap:anywhere}
.actions>*{min-width:0}.nav{gap:10px 16px}.nav a{padding:10px 2px}
code,pre,p,span,li{overflow-wrap:anywhere;word-break:break-word}
@media(max-width:640px){
 main{padding:18px 14px 48px}.hero{padding:36px 0 24px}h1{font-size:clamp(32px,11vw,44px)}
 .brand img{width:min(240px,72vw)}.announcement a{margin-left:0}
 .wallet-panel,.pay-panel,.card{padding:16px;border-radius:16px}
 .actions{display:grid;grid-template-columns:1fr;gap:10px}.actions select,.actions button,.actions input{width:100%}
 .steps{font-size:10px;letter-spacing:.12em}.cf-turnstile{justify-content:flex-start;transform:scale(.92);transform-origin:left top}
 .pay-buttons button{padding:16px 12px;width:100%}
 #protonBody{font-size:16px}
}
@media(min-width:641px){.actions select{min-width:180px}}

/* Glass navbar + components (Ownerz original site language) */
body{background:linear-gradient(90deg,rgba(3,5,20,.82) 0%,rgba(5,10,42,.55) 46%,rgba(5,7,22,.16) 100%),linear-gradient(180deg,rgba(5,7,22,.10),rgba(5,7,22,.72) 82%,#050716),url("/assets/ownerz_cosmic_background.png?v=0.14.1") center top/cover fixed no-repeat #050716}
header.brand{position:sticky;top:10px;z-index:60;padding:10px 16px;border:1px solid rgba(143,216,255,.38);border-radius:18px;background:linear-gradient(145deg,rgba(16,24,68,.52),rgba(6,10,34,.42));backdrop-filter:blur(18px) saturate(1.5);-webkit-backdrop-filter:blur(18px) saturate(1.5);box-shadow:0 18px 50px rgba(0,0,0,.35),inset 0 1px 0 rgba(238,242,255,.16)}
header.brand img{width:min(190px,44vw)}
.nav a{border-radius:999px;padding:9px 12px;transition:background .2s,color .2s,border-color .2s;border:1px solid transparent}
.nav a:hover{color:#fff;background:rgba(143,216,255,.14);border-color:rgba(143,216,255,.35)}
.card,.wallet-panel,.pay-panel,.announcement{background:linear-gradient(145deg,rgba(16,24,68,.48),rgba(6,10,34,.40));border-color:rgba(143,216,255,.30);backdrop-filter:blur(16px) saturate(1.45);-webkit-backdrop-filter:blur(16px) saturate(1.45);box-shadow:0 22px 60px rgba(0,0,0,.30),inset 0 1px 0 rgba(238,242,255,.12);transition:border-color .2s,transform .2s,background .2s}
.card:hover{border-color:rgba(143,216,255,.55);transform:translateY(-2px)}
select,input,textarea,code,pre{background:rgba(4,7,26,.55)!important;backdrop-filter:blur(10px)}
button{transition:transform .15s,box-shadow .15s,background .15s}button:hover:not(:disabled){transform:translateY(-1px);box-shadow:0 10px 28px rgba(143,216,255,.25)}
button.secondary{background:rgba(10,16,48,.38);backdrop-filter:blur(10px)}button.secondary:hover{background:rgba(143,216,255,.16)}
@media(max-width:640px){header.brand{top:8px;flex-direction:row;align-items:center;flex-wrap:nowrap;padding:8px 12px;border-radius:16px}header.brand img{width:118px}.nav{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch;margin-left:auto}.nav::-webkit-scrollbar{display:none}.nav a{white-space:nowrap;padding:8px 9px;font-size:10px}}
${NAVBAR_CSS}
${AGENT_PROMPT_CSS}
</style>
</head>
<body>
<main>
  ${navbarHtml("/")}
  <aside class="announcement" aria-label="New integration">
    <strong>// New integration</strong>
    <span>Proton Mail is now an Ownerz channel for structured tool orders.</span>
    <a href="#proton">Explore channel ↗</a>
  </aside>
  <section class="hero">
    <p class="tag">// Private tool registry</p>
    <h1>Private tools for agents.</h1>
    <p>Connect a Starknet wallet, receive a capped MCP key, and run sensitive file tools with prepaid credits, encrypted results, and signed receipts.</p>
    <p class="small">Network: Starknet Sepolia. Sign once: the challenge proves wallet ownership, does not move funds, and starts a 7-day session on this browser so reconnecting does not ask you to sign again. The issued MCP key is spend-capped, expires in 30 days, and can be revoked or rotated.</p>
    ${agentPromptHtml("home")}
    <div class="wallet-panel" id="walletPanel">
      <div class="steps"><span><b>01</b> Verify wallet</span><span>→</span><span><b>02</b> Claim trial</span><span>→</span><span><b>03</b> Run tools</span></div>
      ${turnstileSiteKey ? `<div class="cf-turnstile" data-sitekey="${turnstileSiteKey}" data-theme="dark" data-callback="ownerzTurnstile" data-expired-callback="ownerzTurnstileExpired" data-error-callback="ownerzTurnstileError"></div>` : ""}
      <div class="actions">
        <select id="walletSelect" aria-label="Choose Starknet wallet"><option value="">Detecting wallets...</option></select>
        <button id="connect">Connect selected wallet</button>
        <button id="trial" class="secondary" disabled>Claim trial after wallet</button>
        <button id="disconnect" class="secondary" hidden>Disconnect</button>
      </div>
      <p class="small">100 welcome credits ($1.00) + 25 trial credits ($0.25) = $1.25 reference value. 100 credits = 1 USDC = USD 1. No trial before wallet.</p>
    </div>
    <p class="status" id="status" role="status" aria-live="polite"></p>
    <details id="walletDiagnosticsBox" hidden><summary>Wallet diagnostics (safe to copy)</summary><pre id="walletDiagnostics"></pre><button id="copyDiagnostics" class="secondary" type="button">Copy diagnostics</button></details>
    <div id="keyBox" hidden>
      <div class="pay-panel" aria-label="Buy credits">
        <h2 style="margin:0 0 6px;font-size:17px">Add credits</h2>
        <p class="small" style="margin:0">One click creates the intent, opens your wallet for approval, verifies on-chain, and updates your balance. No copying, no manual payment.</p>
        <div class="actions">
          <select id="topupCredits" aria-label="Top-up pack"><option value="100" selected>100 credits · $1</option><option value="500">500 credits · $5</option><option value="1000">1,000 credits · $10</option><option value="5000">5,000 credits · $50</option></select>
          <select id="topupCurrency" aria-label="Payment currency"><option value="USDC" selected>Pay with USDC</option><option value="STRK">Pay with STRK</option></select>
          <span class="small" id="balanceLabel" aria-live="polite"></span>
          <span class="small" id="usdcBalanceLabel" aria-live="polite"></span>
          <button id="refreshUsdc" class="secondary" type="button">Refresh balance</button>
        </div>
        <p class="small" id="quoteLabel" aria-live="polite"></p>
        <p class="small" id="usdcWarning" role="status" aria-live="polite" hidden></p>
        <div class="pay-buttons">
          <button id="topup" type="button"${paymentsEnabled ? "" : " disabled"}>Pay 1 USDC · Public<small>Approve + pay in one wallet transaction</small></button>
          <button id="privateTopup" class="secondary" type="button"${paymentsEnabled && strk20HelperAddress ? "" : " disabled"}>Pay 1 USDC · Private STRK20<small>Shielded balance to escrow, payer hidden</small></button>
        </div>
        <p class="small" style="margin:8px 0 0">Private STRK20 prep, once: register in the pool, then shield the pack amount plus <strong>2 STRK</strong> for the pool fee in Ready (Privacy), and wait about 10 blocks. Amount, token and timing stay public; only the payer inside the pool is hidden. 1 atomic unit returns to your shielded balance as open-note dust.</p>
        <div class="actions">
          <button id="strk20Register" class="secondary" type="button">Register in STRK20 pool</button>
          <button id="strk20Shielded" class="secondary" type="button">Check shielded balance</button>
          <span class="small" id="shieldedBalanceLabel" aria-live="polite"></span>
        </div>
        <ol class="pay-steps" id="paySteps" hidden></ol>
        <p class="small" id="topupStatus" role="status" aria-live="polite">${topupStatus}</p>
        <div class="actions"><button id="checkPayment" class="secondary" type="button" hidden>Check payment status</button></div>
      </div>
      <details id="developerDetails">
        <summary>Developer details · MCP endpoint and API key</summary>
        <p><strong>Your MCP API key</strong></p>
        <p class="small">Existing keys stay masked: Ownerz stores only each key's hash, so a key can be copied only in the one-time popup shown when it is created or rotated. Need to copy one now? Rotate it and copy the new key from the popup. <strong>Never share an API key in chat.</strong></p>
        <p class="small" id="keyStatus" role="status" aria-live="polite"></p>
        <div class="actions">
          <button id="copyKey" class="secondary" type="button">Copy API key</button>
          <button id="rotateKey" class="secondary" type="button">Rotate API key</button>
          <button id="refreshKeys" class="secondary" type="button">List API keys</button>
        </div>
        <div id="keyList" class="small" aria-live="polite"></div>
        <p class="small">MCP endpoint: <code>${origin}/mcp</code></p>
      </details>
    </div>
  </section>
  <section class="grid">
    <article class="card"><h2>PDF to text</h2><p>From $0.10 (10 credits). Extract text from small PDFs. Ephemeral plaintext, encrypted result for one hour.</p></article>
    <article class="card"><h2>Text to PDF</h2><p>From $0.08 (8 credits). Create a clean PDF from plain text without an external converter.</p></article>
    <article class="card"><h2>Redact PII</h2><p>From $0.05 (5 credits). Deterministic redaction for emails, cards, phone numbers, and URL tokens.</p></article>
    <article class="card"><h2>Extractive summary</h2><p>From $0.12 (12 credits). Summarize without sending content to an external AI provider.</p></article>
    <article class="card"><h2>Free safety tools</h2><p>Free ($0). Verify receipts, clean metadata, scan secrets, detect PII, and repair JSON. Zero credits within size and rate limits.</p></article>
    <article class="card"><h2>Ownerz Private Brain</h2><p>Local search and memory over your own vault or Proton Drive folder. Your files stay yours.</p></article>
  </section>
  <section class="card" id="proton" style="margin:28px 0">
    <p class="tag">// New channel · Proton Mail</p>
    <h2>Proton Mail orders, approved by you</h2>
    <p>Ownerz generates a structured <code>OWNERZ/1</code> draft for Proton Mail Free. You review and send it manually, so no Bridge or paid Proton plan is required. Eligible encrypted mail between Proton accounts can use Proton post-quantum protection when enabled by both accounts. The imported order waits for explicit approval before any tool runs or credit is charged.</p>
    <div class="actions">
      <input id="protonTo" type="email" placeholder="you@proton.me" aria-label="Your Proton email">
      <select id="protonTool" aria-label="Choose tool"><option value="redact_pii">Redact PII</option><option value="summarize">Summarize</option><option value="text_to_pdf">Text to PDF</option><option value="pdf_to_text">PDF to text</option></select>
      <button id="protonDraft" class="secondary">Create Proton draft</button>
    </div>
    <textarea id="protonBody" rows="4" style="width:100%;background:#050716;color:var(--ink);border:1px solid var(--line);border-radius:14px;padding:12px" aria-label="Order content" placeholder="Paste the text for this order"></textarea>
    <p class="status" id="protonStatus" role="status" aria-live="polite"></p>
    <div id="protonResult" hidden><pre id="protonDraftText"></pre><p><a id="protonMailto" href="#" style="color:var(--accent)">Open draft in your mail app</a></p></div>
    <p class="small">Bridge automation is an optional paid upgrade. Ownerz never asks for your Proton password, 2FA code, recovery material, Drive session, or STRK20 viewing key.</p>
  </section>
  <section class="card">
    <h2>Honest privacy boundary</h2>
    <p>Ownerz is PQC-ready by layer: hybrid post-quantum TLS where negotiated, encrypted short-lived results, and signed receipts. Sandbox tools see plaintext ephemerally; that is operational confidentiality, not end-to-end encryption. STRK20 private top-up intent and verification support is live on Sepolia; the first Ready/Xverse wallet payment proof is still pending. Payer inside the pool is hidden, while amount, timing, helper, checkout, and commitment are public.</p>
    <p class="small">Proton Mail orders require explicit approval before execution; Free manual sending is supported without Bridge. Agent entry point: <a href="/llms.txt" style="color:var(--accent)">/llms.txt</a> · Catalog: <a href="/api/catalog" style="color:var(--accent)">/api/catalog</a></p>
  </section>
</main>
<script>${agentPromptJs("home")}</script>
${turnstileSiteKey ? '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>' : ""}
<script>
let turnstileToken = "";
let turnstileIssuedAt = 0;
let turnstileWaiters = [];
function settleTurnstileWaiters(error) { const waiters = turnstileWaiters; turnstileWaiters = []; for (const waiter of waiters) error ? waiter.reject(error) : waiter.resolve(turnstileToken); }
window.ownerzTurnstile = (token) => { turnstileToken = token; turnstileIssuedAt = Date.now(); settleTurnstileWaiters(); };
window.ownerzTurnstileExpired = () => { turnstileToken = ""; turnstileIssuedAt = 0; };
window.ownerzTurnstileError = () => { turnstileToken = ""; turnstileIssuedAt = 0; settleTurnstileWaiters(new Error("Turnstile could not load. Reload the page, complete the captcha, then retry.")); };
async function freshTurnstileToken() {
  if (!document.querySelector(".cf-turnstile")) return "";
  if (turnstileToken && Date.now() - turnstileIssuedAt < 240000) { const token = turnstileToken; turnstileToken = ""; turnstileIssuedAt = 0; return token; }
  if (window.turnstile?.reset) window.turnstile.reset();
  turnstileToken = ""; turnstileIssuedAt = 0;
  const token = await Promise.race([
    new Promise((resolve, reject) => turnstileWaiters.push({ resolve, reject })),
    new Promise((_, reject) => setTimeout(() => reject(new Error("Complete the Turnstile captcha above, then click Connect again.")), 30000))
  ]);
  turnstileToken = ""; turnstileIssuedAt = 0;
  return token;
}
const button = document.querySelector("#connect");
const trialButton = document.querySelector("#trial");
const disconnectButton = document.querySelector("#disconnect");
const walletSelect = document.querySelector("#walletSelect");
const status = document.querySelector("#status");
let issuedKey = "";
let sessionKey = "";
let sessionActive = false;
let sessionWallet = "";
let connectedAccount = null;
let wallets = [];
let flowBusy = false;
let flowStep = "idle";
const diagnostics = [];
function diag(step, detail = "") { flowStep = step; const line = new Date().toISOString() + " " + step + (detail ? " " + detail : ""); diagnostics.push(line); if (diagnostics.length > 40) diagnostics.shift(); const box = document.querySelector("#walletDiagnosticsBox"); const pre = document.querySelector("#walletDiagnostics"); if (box && pre) { box.hidden = false; pre.textContent = diagnostics.join("\\n"); } console.info("[Ownerz wallet]", line); }
function setFlowStatus(step, message) { diag(step); status.textContent = message; }
function withTimeout(promise, ms, message) { return Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(message)), ms))]); }
async function fetchJson(url, options, timeoutMs = 30000) { const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), timeoutMs); try { const response = await fetch(url, { ...options, headers: { "x-ownerz-csrf": "1", ...(options?.headers || {}) }, signal: controller.signal }); const data = await response.json().catch(() => ({})); return { response, data }; } catch (error) { if (error?.name === "AbortError") throw new Error("Ownerz server timed out at " + url + ". Retry; do not sign again until the status updates."); throw error; } finally { clearTimeout(timer); } }
function errorText(error) { return String(error?.message || error?.error?.message || error || "Unknown wallet error"); }
function signatureShape(value) { if (Array.isArray(value)) return "array:" + value.length; if (value && typeof value === "object") return "keys:" + Object.keys(value).sort().join(","); return typeof value; }
function feltToHexClient(value) { let parsed; if (typeof value === "bigint") parsed = value; else if (typeof value === "number") { if (!Number.isSafeInteger(value)) throw new Error("unsafe"); parsed = BigInt(value); } else { const text = String(value).trim(); if (/^0x[0-9a-f]+$/i.test(text)) parsed = BigInt(text); else if (/^[0-9]+$/.test(text)) parsed = BigInt(text); else throw new Error("not felt"); } const prime = (1n << 251n) + 17n * (1n << 192n) + 1n; if (parsed < 0n || parsed >= prime) throw new Error("range"); return "0x" + parsed.toString(16); }
function normalizeSignatureClient(input) { let value = input; for (let depth = 0; depth < 4; depth++) { if (Array.isArray(value)) break; if (value && typeof value === "object") { if ("signature" in value) { value = value.signature; continue; } if ("result" in value) { value = value.result; continue; } if ("r" in value && "s" in value) { value = [value.r, value.s]; break; } const keys = Object.keys(value); if (keys.length && keys.every((key) => /^[0-9]+$/.test(key))) { value = keys.sort((a, b) => Number(a) - Number(b)).map((key) => value[key]); break; } } break; } if (!Array.isArray(value) || !value.length || value.length > 32) throw new Error("Ready returned an empty or unsupported signature. Retry and approve the Ownerz challenge signing request."); return value.flatMap((part) => Array.isArray(part) ? part.map(feltToHexClient) : [feltToHexClient(part)]); }
function problem(data, fallback) { return data.detail || data.title || data.error?.message || fallback; }
// The persistent session is an httpOnly cookie (sign once, 7-day sliding
// expiry). The API key is shown once for MCP use and never persisted here;
// only the public wallet address is cached for balance preflight.
function storeSessionKey(key, address) { sessionKey = key; try { if (address) localStorage.setItem("ownerz_wallet_address", address); } catch {} }
function clearSessionKey() { sessionKey = ""; sessionActive = false; sessionWallet = ""; try { sessionStorage.removeItem("ownerz_session_key"); localStorage.removeItem("ownerz_wallet_address"); } catch {} }
function authKey() { return sessionKey || issuedKey; }
function authHeaders(extra) { const key = authKey(); return { ...(key ? { authorization: "Bearer " + key } : {}), ...(extra || {}) }; }
function sameWallet(a, b) { try { return Boolean(a && b) && BigInt(a) === BigInt(b); } catch { return false; } }
function showKey(data, label) {
  issuedKey = data.api_key;
  sessionActive = true;
  // Always replace the in-memory key: keeping a previous (possibly just
  // revoked) key made later calls authenticate as that dead key and fail
  // silently, which looked like rotate/copy doing nothing.
  storeSessionKey(data.api_key, connectedAccount?.address || sessionWallet || "");
  if (data.api_key && !window.__ownerzSuppressKeyPopup && typeof window.ownerzShowApiKeyOnce === "function") {
    window.ownerzShowApiKeyOnce(data.api_key, label);
  }
  document.querySelector("#keyBox").hidden = false;
  disconnectButton.hidden = false; trialButton.disabled = false;
  const bal = data.balance_credits ?? data.credits; status.textContent = label + (bal != null ? " Balance: " + bal + " credits." : ""); if (bal != null) document.querySelector("#balanceLabel").textContent = "Balance: " + bal + " credits";
  loadApiKeys().catch(() => {}); refreshUsdcPreflight();
}
let currentKeyId = "";
async function loadApiKeys() {
  if (!issuedKey && !sessionActive) return;
  const { response, data } = await fetchJson("/api/keys", { headers: authHeaders() });
  if (!response.ok) throw new Error(problem(data, "Could not list API keys"));
  const list = document.querySelector("#keyList");
  list.innerHTML = "";
  const allKeys = [...(data.api_keys || [])].sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  let keyIndex = 0;
  for (const key of allKeys.slice(0, 5)) { keyIndex++;
    if (key.current) currentKeyId = key.key_id;
    const row = document.createElement("p");
    const isTrial = String(key.key_prefix || "").startsWith("ownerz_trial");
    row.textContent = (keyIndex === 1 ? "Latest · " : "") + (isTrial ? "Trial key" : "Wallet key") + " · " + String(key.key_prefix || "").slice(0, 11) + "… · " + key.status + " · created " + new Date(key.created_at * 1000).toLocaleString() + " · cap " + key.spending_cap_credits + " · spent " + key.spent_credits + " · expires " + new Date(key.expires_at * 1000).toLocaleDateString() + (key.current ? " · current session" : "") + " ";
    if (key.status === "active" || (isTrial && key.status === "revoked")) {
      const rotate = document.createElement("button");
      rotate.className = "secondary"; rotate.type = "button";
      rotate.textContent = key.status === "revoked" ? "Replace revoked trial key" : "Rotate";
      rotate.addEventListener("click", () => {
        if (rotate.dataset.armed !== "1") { rotate.dataset.armed = "1"; rotate.textContent = "Confirm rotate?"; setKeyStatus("Click Confirm rotate to replace this key. The old key stops working and the new key appears in a popup to copy."); setTimeout(() => { if (rotate.dataset.armed === "1") { rotate.dataset.armed = ""; rotate.textContent = key.status === "revoked" ? "Replace revoked trial key" : "Rotate"; } }, 8000); return; }
        rotate.dataset.armed = ""; rotateApiKeyById(key.key_id, key.status === "revoked", false, true);
      });
      row.append(rotate);
    }
    if (key.status === "active") {
      const revoke = document.createElement("button");
      revoke.className = "secondary"; revoke.type = "button"; revoke.textContent = "Delete";
      revoke.addEventListener("click", async () => {
        if (revoke.dataset.armed !== "1") { revoke.dataset.armed = "1"; revoke.textContent = key.current ? "Confirm delete? Disconnects you" : "Confirm delete?"; setKeyStatus("Click again to delete this key. It stops working immediately." + (key.current ? " This is your current session key, so you will be disconnected." : "")); setTimeout(() => { if (revoke.dataset.armed === "1") { revoke.dataset.armed = ""; revoke.textContent = "Delete"; } }, 8000); return; }
        revoke.dataset.armed = ""; revoke.disabled = true; revoke.textContent = "Deleting…";
        const body = JSON.stringify({ confirm_current: true });
        let result = await fetchJson("/api/keys/" + encodeURIComponent(key.key_id) + "/revoke", { method: "POST", headers: authHeaders({ "content-type": "application/json" }), body });
        if (result.data.code === "step_up_required") { status.textContent = "Sensitive action: sign once more to confirm, then the delete retries automatically."; window.__ownerzSuppressKeyPopup = true; try { await verifyWalletFlow({ forceSign: true }); } finally { window.__ownerzSuppressKeyPopup = false; } result = await fetchJson("/api/keys/" + encodeURIComponent(key.key_id) + "/revoke", { method: "POST", headers: authHeaders({ "content-type": "application/json" }), body }); }
        if (!result.response.ok) { setKeyStatus("Delete failed: " + problem(result.data, "unknown error")); revoke.disabled = false; revoke.textContent = "Delete"; return; }
        if (key.current) { issuedKey = ""; clearSessionKey(); document.querySelector("#keyBox").hidden = true; disconnectButton.hidden = true; setKeyStatus("API key deleted. You are disconnected; connect your wallet again to continue."); window.dispatchEvent(new Event("ownerz:session")); return; }
        setKeyStatus("API key deleted. It no longer works.");
        await loadApiKeys();
      });
      row.append(revoke);
    }
    list.append(row);
  }
  if (allKeys.length > 5) {
    const more = document.createElement("p");
    more.textContent = "Showing latest 5 of " + allKeys.length + " keys. Older keys stay masked.";
    list.append(more);
  }
}
function setKeyStatus(message) { status.textContent = message; const el = document.querySelector("#keyStatus"); if (el) el.textContent = message; }
let rotateBusy = false;
let rotateArmedFor = "";
async function rotateApiKeyById(keyId, replacingRevoked, retried, confirmed) {
  if (rotateBusy) return;
  if ((!issuedKey && !sessionActive) || !keyId) { setKeyStatus("Verify your wallet first, then rotate the key."); return; }
  if (!retried && !confirmed && rotateArmedFor !== keyId) { rotateArmedFor = keyId; const btn = document.querySelector("#rotateKey"); if (btn) btn.textContent = "Confirm rotate?"; setKeyStatus(replacingRevoked ? "Click Confirm rotate to issue a replacement trial key. No credits are granted again; the new key appears once in a popup." : "Click Confirm rotate to replace this key. The old key stops working and the new key appears in a popup to copy."); setTimeout(() => { if (rotateArmedFor === keyId) { rotateArmedFor = ""; const b = document.querySelector("#rotateKey"); if (b) b.textContent = "Rotate API key"; } }, 8000); return; }
  rotateArmedFor = ""; const rotateBtn = document.querySelector("#rotateKey"); if (rotateBtn) rotateBtn.textContent = "Rotate API key";
  rotateBusy = true;
  try {
    setKeyStatus("Rotating API key...");
    const { response, data } = await fetchJson("/api/keys/" + encodeURIComponent(keyId) + "/rotate", { method: "POST", headers: authHeaders({ "content-type": "application/json" }), body: JSON.stringify({ grace_seconds: 0 }) });
    if (data.code === "step_up_required" && !retried) {
      setKeyStatus("Sensitive action: sign once more in your wallet to confirm, then rotation retries automatically and the new key appears in a popup.");
      rotateBusy = false;
      // The step-up signature issues an intermediate session key; only the
      // rotated key gets the one-time popup, not both.
      window.__ownerzSuppressKeyPopup = true;
      try { await verifyWalletFlow({ forceSign: true }); } finally { window.__ownerzSuppressKeyPopup = false; }
      return rotateApiKeyById(keyId, replacingRevoked, true, true);
    }
    if (!response.ok) { setKeyStatus("Rotation failed: " + problem(data, "unknown error") + " Your current key was not replaced by this attempt."); return; }
    if (!data.api_key) { setKeyStatus("Rotation response carried no new key. Refresh the key list; do not assume the old key still works."); return; }
    currentKeyId = data.key_id || currentKeyId;
    showKey({ api_key: data.api_key, balance_credits: data.balance_credits }, "API key rotated. Old key revoked; copy the new key from the popup now and never share it in chat.");
    setKeyStatus("API key rotated. Copy the new key from the popup; it cannot be shown again after closing.");
  } catch (error) {
    setKeyStatus("Rotation failed: " + errorText(error));
  } finally { rotateBusy = false; }
}
let walletModules = null;
let walletStore = null;
let detectionStartedAt = Date.now();
function walletKey(wallet) { return String(wallet.name || wallet.id || "").toLowerCase(); }
function renderWallets(found) {
  const byKey = new Map();
  for (const wallet of found || []) { const key = walletKey(wallet); if (key && !byKey.has(key)) byKey.set(key, wallet); }
  const previous = wallets[Number(walletSelect.value || 0)];
  wallets = [...byKey.values()];
  walletSelect.innerHTML = wallets.length ? "" : '<option value="">Detecting wallets...</option>';
  wallets.forEach((wallet, index) => {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = wallet.name || wallet.id || ("Wallet " + (index + 1));
    walletSelect.append(option);
  });
  if (previous) { const index = wallets.findIndex((wallet) => walletKey(wallet) === walletKey(previous)); if (index >= 0) walletSelect.value = String(index); }
  if (!flowBusy) { button.disabled = false; button.textContent = sessionActive ? "Wallet session active" : wallets.length ? "Connect selected wallet" : "Retry wallet detection"; }
  if (wallets.length && !flowBusy && !issuedKey && !sessionActive) status.textContent = "Detected: " + wallets.map((wallet) => wallet.name || wallet.id).join(", ") + ". Click Connect, approve connection, then sign once; your session then lasts 7 days.";
  else if (!flowBusy && Date.now() - detectionStartedAt > 15000) {
    walletSelect.innerHTML = '<option value="">No Starknet wallet detected</option>';
    status.textContent = "No Starknet wallet detected yet. Unlock Ready/Xverse, allow this site in the extension, then retry detection.";
  }
}
async function loadWalletModules() {
  if (walletModules) return walletModules;
  const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error("Wallet modules timed out")), 15000));
  walletModules = await Promise.race([import("/assets/wallet.js?v=0.10.0"), timeout]);
  return walletModules;
}
const injectedWalletCache = new Map();
function directInjectedWallets(InjectedWallet) {
  const found = [];
  for (const key of Object.getOwnPropertyNames(window)) {
    if (!key.startsWith("starknet")) continue;
    const provider = window[key];
    if (!provider || typeof provider !== "object" || typeof provider.request !== "function") continue;
    if (injectedWalletCache.has(key)) { found.push(injectedWalletCache.get(key)); continue; }
    try {
      const wrapped = new InjectedWallet({
        id: provider.id || key.replace(/^starknet_?/, "") || key,
        name: provider.name || (key.includes("ready") || key.includes("argent") ? "Ready" : key.includes("xverse") ? "Xverse" : "Starknet wallet"),
        version: provider.version || "1.0.0",
        icon: provider.icon || "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
        request: provider.request.bind(provider),
        on: typeof provider.on === "function" ? provider.on.bind(provider) : () => {},
        off: typeof provider.off === "function" ? provider.off.bind(provider) : () => {}
      });
      wrapped.__ownerzRaw = provider;
      injectedWalletCache.set(key, wrapped);
      found.push(wrapped);
    } catch {}
  }
  return found;
}
async function refreshWallets() {
  try {
    const walletModule = await loadWalletModules(); const discovery = walletModule; const standard = walletModule;
    if (!walletStore) {
      walletStore = discovery.createStore();
      walletStore.subscribe((found) => renderWallets([...found, ...directInjectedWallets(standard.StarknetInjectedWallet)]));
    }
    walletStore._refreshInjectedWallets?.();
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    renderWallets([...walletStore.getWallets(), ...directInjectedWallets(standard.StarknetInjectedWallet)]);
  } catch (error) {
    renderWallets([]);
    if (Date.now() - detectionStartedAt > 15000) status.textContent = "Wallet detection could not load. Check connection/extensions, then retry. " + (error.message || "");
  }
}
detectionStartedAt = Date.now();
refreshWallets();
const detectionPoll = setInterval(() => { refreshWallets(); if (wallets.length || Date.now() - detectionStartedAt > 30000) clearInterval(detectionPoll); }, 700);
window.addEventListener("wallet-standard:register-wallet", () => setTimeout(refreshWallets, 50));
window.addEventListener("eip6963:announceProvider", () => setTimeout(refreshWallets, 50));
window.addEventListener("focus", refreshWallets);

async function connectResilient(wallet, starknet, provider) {
  const raw = wallet.__ownerzRaw || null;
  const addressSeen = () => wallet.accounts?.[0]?.address || raw?.selectedAddress || raw?.account?.address || raw?.address || "";
  let standardError = null;
  const standard = starknet.WalletAccountV6.connect(provider, wallet);
  standard.catch((error) => { standardError = error; });
  const startedAt = Date.now();
  const deadline = startedAt + 90000;
  let silentProbeAt = startedAt + 8000;
  let lastDiagAt = 0;
  while (Date.now() < deadline) {
    const address = addressSeen();
    if (address) {
      diag("connect_address_seen", String(address).slice(0, 10) + "...");
      const account = await Promise.race([
        standard.catch(() => null),
        new Promise((resolve) => setTimeout(() => resolve(null), 1500))
      ]);
      if (account?.address) return account;
      diag("connect_constructed_from_address", "standard connect still pending; using approved address");
      return new starknet.WalletAccountV6({ provider, walletProvider: wallet, address });
    }
    if (standardError) throw standardError;
    if (silentProbeAt && Date.now() >= silentProbeAt) {
      silentProbeAt = 0;
      diag("connect_silent_probe");
      const request = raw?.request?.bind(raw) || wallet.features?.["starknet:walletApi"]?.request?.bind(wallet.features["starknet:walletApi"]);
      if (request) {
        request({ type: "wallet_requestAccounts", params: { silent_mode: true } })
          .then((accounts) => { const first = Array.isArray(accounts) ? accounts[0] : null; if (first && raw && !raw.selectedAddress) raw.selectedAddress = first; })
          .catch((error) => diag("connect_silent_probe_failed", errorText(error)));
      }
    }
    if (Date.now() - lastDiagAt > 10000) {
      lastDiagAt = Date.now();
      diag("connect_waiting_approval", Math.round((Date.now() - startedAt) / 1000) + "s");
      status.textContent = "Step 2/5: waiting for Ready. If you already approved the connection, keep this tab open: Ownerz is polling for the approved account and will continue automatically.";
    }
    const winner = await Promise.race([
      standard.then((account) => ({ account })).catch((error) => ({ error })),
      new Promise((resolve) => setTimeout(() => resolve(null), 500))
    ]);
    if (winner?.account?.address) return winner.account;
    if (winner?.error) throw winner.error;
    if (winner?.account && !winner.account.address && !addressSeen()) {
      throw new Error("Ready returned no account. Allow this site in Ready, select an account, then retry Connect.");
    }
  }
  throw new Error("Wallet connection timed out after approval wait. Unlock Ready, check the site is allowed, then retry Connect.");
}
trialButton.addEventListener("click", async () => {
  trialButton.disabled = true;
  try {
    if (!issuedKey && !sessionActive) { status.textContent = "Connect and verify your Starknet wallet first, then claim the trial."; return; } status.textContent = "Claiming one-time trial for this wallet account...";
    const token = await freshTurnstileToken();
    const { response, data } = await fetchJson("/api/trial-key", { method: "POST", headers: authHeaders({ "content-type": "application/json" }), body: JSON.stringify({ turnstile_token: token }) });
    if (!response.ok) throw new Error(problem(data, "Trial key failed"));
    trialButton.disabled = true; trialButton.textContent = "Trial claimed";
    if (data.api_key) showKey(data, "Trial claimed for this wallet account."); else status.textContent = "Trial already claimed for this wallet account. Balance: " + data.balance_credits + " credits.";
  } catch (error) { status.textContent = error.message || String(error); }
  finally { trialButton.disabled = false; }
});
async function verifyWalletFlow(options) {
  const forceSign = Boolean(options?.forceSign);
  if (flowBusy) { status.textContent = "Wallet flow already in progress (" + flowStep + "). Check Ready for a pending approval; do not click again."; return; }
  flowBusy = true; button.disabled = true; button.textContent = "Wallet flow in progress...";
  try {
    const captchaOn = Boolean(document.querySelector(".cf-turnstile"));
    const totalSteps = captchaOn ? 5 : 4;
    const stepNo = (n) => "Step " + (captchaOn ? n + 1 : n) + "/" + totalSteps;
    let token = "";
    if (captchaOn) {
      setFlowStatus("captcha", stepNo(0) + ": checking captcha before opening Ready...");
      token = await freshTurnstileToken();
      diag("captcha_ready");
    }
    await refreshWallets();
    const wallet = wallets[Number(walletSelect.value || 0)];
    if (!wallet) throw new Error("No wallet selected. Unlock Ready, allow this site in the extension, wait for Detected: Ready, then retry.");
    const starknet = await loadWalletModules();
    let account = connectedAccount;
    if (!account?.address) {
      setFlowStatus("connect_approval", stepNo(1) + ": approve the connection in " + (wallet.name || "your wallet") + ". This approval only connects the site.");
      const provider = new starknet.RpcProvider({ nodeUrl: "https://starknet-sepolia-rpc.publicnode.com" });
      account = await connectResilient(wallet, starknet, provider);
      connectedAccount = account;
    } else diag("already_connected", account.address);
    if (!account?.address) throw new Error("Wallet connected without an address. In Ready, allow this site and select an account, then retry.");
    diag("connected", account.address);
    if (!forceSign) {
      // Persistent session: same wallet + live cookie = no signature.
      const { response: sessResponse, data: sess } = await fetchJson("/api/session", {});
      if (sessResponse.ok && sess.authenticated && sameWallet(sess.wallet_address, account.address)) {
        sessionActive = true; sessionWallet = sess.wallet_address;
        try { localStorage.setItem("ownerz_wallet_address", account.address); } catch {}
        diag("session_restored_no_sign");
        document.querySelector("#keyBox").hidden = false;
        disconnectButton.hidden = false; trialButton.disabled = false;
        if (sess.balance_credits != null) document.querySelector("#balanceLabel").textContent = "Balance: " + sess.balance_credits + " credits";
        status.textContent = "Wallet connected. Session restored for " + account.address.slice(0, 10) + "..., balance " + sess.balance_credits + " credits. No signature needed; signing is only asked again after 7 days, disconnect, or a sensitive action.";
        loadApiKeys().catch(() => {}); refreshUsdcPreflight();
        return;
      }
    }
    setFlowStatus("chain_check", stepNo(2) + ": connected " + account.address.slice(0, 10) + "... Checking Starknet Sepolia...");
    try {
      const request = wallet.features?.["starknet:walletApi"]?.request?.bind(wallet.features["starknet:walletApi"]);
      if (request) {
        let chainId = await withTimeout(request({ type: "wallet_requestChainId" }), 8000, "Wallet chain check timed out.");
        diag("chain", String(chainId));
        const sepolia = "0x534e5f5345504f4c4941";
        if (String(chainId).toLowerCase() !== sepolia && String(chainId) !== "SN_SEPOLIA") {
          setFlowStatus("chain_switch", stepNo(2) + ": approve switching Ready to Starknet Sepolia.");
          await withTimeout(request({ type: "wallet_switchStarknetChain", params: { chainId: sepolia } }), 120000, "Network switch timed out. Switch Ready to Starknet Sepolia manually, then retry.");
          chainId = await request({ type: "wallet_requestChainId" });
          if (String(chainId).toLowerCase() !== sepolia && String(chainId) !== "SN_SEPOLIA") throw new Error("Ready is not on Starknet Sepolia. Switch network in Ready, then retry.");
        }
      }
    } catch (error) { if (/not on Starknet Sepolia/.test(errorText(error))) throw error; diag("chain_check_skipped", errorText(error)); }
    setFlowStatus("challenge", stepNo(3) + ": requesting a five-minute Ownerz challenge...");
    const { response: challengeResponse, data: challenge } = await fetchJson("/api/wallet/challenge", {
      method: "POST", headers: {"content-type":"application/json"},
      body: JSON.stringify({ wallet_address: account.address, turnstile_token: token })
    });
    if (!challengeResponse.ok) throw new Error(problem(challenge, "Challenge failed") + (captchaOn ? " Complete a fresh captcha and retry." : ""));
    diag("challenge_ready", challenge.challenge_id || "");
    setFlowStatus("sign_approval", stepNo(4) + ": now sign the Ownerz challenge in Ready. This second approval proves ownership and does not move funds.");
    const rawSignature = await withTimeout(account.signMessage(challenge.typed_data), 120000, "Signature timed out. Check Ready for the pending Ownerz challenge; if none, retry Connect.");
    diag("signed_shape", signatureShape(rawSignature));
    const signature = normalizeSignatureClient(rawSignature);
    diag("signed", "parts=" + signature.length);
    setFlowStatus("verify", "Signature received. Verifying with Ownerz...");
    const { response: verifyResponse, data: issued } = await fetchJson("/api/wallet/verify", {
      method: "POST", headers: {"content-type":"application/json"},
      body: JSON.stringify({ challenge_id: challenge.challenge_id, wallet_address: account.address, signature })
    });
    if (!verifyResponse.ok) throw new Error(problem(issued, "Verification failed"));
    diag("verified");
    sessionWallet = account.address;
    try { localStorage.setItem("ownerz_wallet_address", account.address); } catch {}
    showKey(issued, "Wallet verified. Session saved for 7 days on this browser; reconnecting will not ask you to sign again. Welcome grant applied when eligible.");
    window.dispatchEvent(new Event("ownerz:session"));
    if (returnToPath()) status.textContent += " Use the Return to the app link above when you are done here; the session is shared.";
  } catch (error) {
    const message = errorText(error);
    diag("error", flowStep + ": " + message);
    status.textContent = "Wallet flow stopped at " + flowStep + ": " + message + " Retry with Connect; diagnostics below are safe to copy.";
    if (window.turnstile?.reset) window.turnstile.reset();
    throw error;
  } finally {
    flowBusy = false; button.disabled = false;
    button.textContent = sessionActive ? "Wallet session active" : issuedKey ? "Wallet verified" : wallets.length ? "Connect selected wallet" : "Retry wallet detection";
  }
}
window.ownerzStepUp = () => verifyWalletFlow({ forceSign: true });
button.addEventListener("click", () => verifyWalletFlow().catch(() => {}));
document.querySelector("#copyDiagnostics")?.addEventListener("click", async () => { await navigator.clipboard.writeText(diagnostics.join("\\n")); status.textContent = "Diagnostics copied. They contain no seed, private key, signature, or API key."; });
disconnectButton.addEventListener("click", async () => {
  try { await fetchJson("/api/session/logout", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); } catch {}
  issuedKey = ""; clearSessionKey();
  connectedAccount = null;
  document.querySelector("#keyBox").hidden = true;
  disconnectButton.hidden = true; trialButton.disabled = true;
  status.textContent = "Disconnected. The web session was revoked on the server; connecting again will ask for one signature. Your API key stays valid for MCP unless you revoke it.";
  window.dispatchEvent(new Event("ownerz:session"));
});
document.querySelector("#copyKey")?.addEventListener("click", () => {
  // Copy works only while the one-time popup is showing the key. After it
  // closes (or after a session restore) there is nothing to copy: Ownerz
  // keeps only the hash, so the honest path is rotate -> copy from popup.
  if (typeof window.ownerzApiKeyRevealOpen === "function" && window.ownerzApiKeyRevealOpen()) {
    document.querySelector("#agentKeyCopy-home")?.click();
    return;
  }
  setKeyStatus("This key cannot be copied again: it was shown once and Ownerz stores only its hash. Use Rotate API key and copy the new key from the popup.");
});
document.querySelector("#refreshKeys")?.addEventListener("click", () => loadApiKeys().then(() => setKeyStatus("Key list refreshed. Existing keys stay masked.")).catch((error) => { setKeyStatus("Could not list API keys: " + errorText(error)); }));
document.querySelector("#rotateKey")?.addEventListener("click", async () => { if (!currentKeyId) await loadApiKeys().catch(() => {}); rotateApiKeyById(currentKeyId, false); });
// One-click payments, following the STRK20 Wallet API pattern used by
// odinfree/strk20-skills, Erebus, and AVNU private swaps: the dapp describes
// actions, the wallet handles approval/proving/submission, and recovery is
// verify-by-receipt, never repay.
let paymentBusy = false;
function packUsdc() { return Number(document.querySelector("#topupCredits").value) / 100; }
function payCurrency() { return document.querySelector("#topupCurrency")?.value || "USDC"; }
const TOKEN_CONFIG = {
  USDC: { address: "0x0512feAc6339Ff7889822cb5aA2a86C848e9D392bB0E3E237C008674feeD8343", decimals: 6, faucet: "https://faucet.circle.com", faucetLabel: "Circle faucet (Starknet Sepolia)" },
  STRK: { address: "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d", decimals: 18, faucet: "https://faucet.starknet.io/", faucetLabel: "Starknet faucet" },
};
const BALANCE_OF_SELECTOR = "0x35a73cd311a05d46deda634c5ee045db92f811b4e74bca4437fcb5302b7af33";
let tokenBalanceAtomic = null;
let currentQuote = null;
function formatAtomic(amount, currency) {
  const decimals = TOKEN_CONFIG[currency].decimals; const base = 10n ** BigInt(decimals);
  const whole = amount / base; const frac = String(amount % base).padStart(decimals, "0").replace(/0+$/, "").slice(0, 6);
  return frac ? whole + "." + frac : String(whole);
}
async function fetchTokenBalance(address, currency) {
  const response = await fetch("https://starknet-sepolia-rpc.publicnode.com", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "starknet_call", params: [{ contract_address: TOKEN_CONFIG[currency].address, entry_point_selector: BALANCE_OF_SELECTOR, calldata: [address] }, "latest"] }) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.error || !Array.isArray(data.result) || !data.result.length) throw new Error("Could not read " + currency + " Sepolia balance. Check your connection and refresh.");
  return BigInt(data.result[0]) + (BigInt(data.result[1] || "0x0") << 128n);
}
async function refreshQuote() {
  const currency = payCurrency(); const credits = Number(document.querySelector("#topupCredits").value);
  const label = document.querySelector("#quoteLabel");
  try {
    const { response, data } = await fetchJson("/api/topup/quote?credits=" + credits + "&currency=" + currency);
    if (!response.ok) throw new Error(problem(data, "Quote unavailable"));
    currentQuote = data;
    if (label) label.textContent = currency === "STRK" && data.rate
      ? "Quote: " + data.amount_display + " for " + credits + " credits · STRK/USD $" + Number(data.rate.rate_usd).toFixed(4) + " via " + data.rate.source + (data.rate.stale ? " (cached rate, " + Math.max(1, Math.round((Date.now()/1000 - data.rate.fetched_at)/60)) + " min old, marked stale)" : "") + ", includes 1% buffer, quoted " + new Date(data.rate.fetched_at * 1000).toLocaleTimeString() + "."
      : "Quote: " + data.amount_display + " for " + credits + " credits (100 credits = 1 USDC = USD 1).";
    diag("quote", data.amount_display);
  } catch (error) {
    currentQuote = null;
    if (label) label.textContent = "Quote unavailable: " + errorText(error) + " Pay is disabled until a fresh quote loads.";
    diag("quote_error", errorText(error));
  }
  refreshPayLabels();
  return currentQuote;
}
async function refreshUsdcPreflight() {
  const currency = payCurrency();
  const label = document.querySelector("#usdcBalanceLabel"); const warning = document.querySelector("#usdcWarning");
  const pub = document.querySelector("#topup"); const address = connectedAccount?.address || sessionWallet || localStorage.getItem("ownerz_wallet_address") || "";
  await refreshQuote();
  if (!address) { if (label) label.textContent = ""; if (warning) warning.hidden = true; return null; }
  try {
    tokenBalanceAtomic = await fetchTokenBalance(address, currency);
    const needed = currentQuote ? BigInt(currentQuote.amount_atomic) : null;
    if (label) label.textContent = "Wallet: " + formatAtomic(tokenBalanceAtomic, currency) + " " + currency + " Sepolia";
    const insufficient = needed !== null && tokenBalanceAtomic < needed;
    if (pub) pub.disabled = insufficient || !currentQuote;
    if (warning) {
      warning.hidden = !insufficient;
      warning.innerHTML = insufficient ? "Not enough " + currency + " Sepolia for this pack: you have " + formatAtomic(tokenBalanceAtomic, currency) + " " + currency + ", need " + currentQuote.amount_display + ". Get test " + currency + " at the <a href=\\"" + TOKEN_CONFIG[currency].faucet + "\\" target=\\"_blank\\" rel=\\"noopener\\" style=\\"color:var(--accent)\\">" + TOKEN_CONFIG[currency].faucetLabel + "</a>, then Refresh balance. Private STRK20 uses your shielded balance instead." : "";
    }
    diag("balance_preflight", formatAtomic(tokenBalanceAtomic, currency) + " " + currency);
    return tokenBalanceAtomic;
  } catch (error) { if (label) label.textContent = currency + " Sepolia balance unavailable"; diag("balance_preflight_error", errorText(error)); return null; }
}
function walletErrorCode(error) { return String(error?.code || error?.error?.code || error?.data?.code || ""); }
function walletErrorDetail(error) { const code = walletErrorCode(error); const data = error?.data || error?.error?.data; return (code ? code + " " : "") + errorText(error) + (data ? " " + JSON.stringify(data).slice(0, 300) : ""); }
function canonicalFeltClient(value) { return "0x" + BigInt(value).toString(16); }
function humanPayError(error) {
  const text = walletErrorDetail(error); const currency = payCurrency();
  if (/INVALID_REQUEST_PAYLOAD/i.test(text)) return "The wallet rejected the private STRK20 request before submitting anything (INVALID_REQUEST_PAYLOAD). No funds moved and no credits were charged. Use Register in STRK20 pool and Check shielded balance above: you need the pack amount shielded plus 2 STRK shielded for the pool fee, on Starknet Sepolia, with Ready/Xverse updated. Diagnostics below carry the wallet error code and data, safe to copy.";
  if (/INSUFFICIENT_PRIVATE_BALANCE|insufficient.*(private|shielded)/i.test(text)) return "Not enough shielded " + currency + " in the STRK20 pool for this pack. Shield " + currency + " Sepolia in Ready first, wait about 10 blocks for the note to mature, then click Pay private again. No funds moved.";
  if (/NOT_REGISTERED|not registered/i.test(text)) return "This wallet is not registered in the STRK20 pool yet. Click Pay private again and approve the registration request in Ready first. No funds moved.";
  if (/USER_REFUSED|user refused|rejected/i.test(text)) return "You rejected the request in the wallet. Nothing was submitted and no credits were charged.";
  if (/Transfer amount exceeds balance|exceeds balance|insufficient/i.test(text)) return "Not enough " + currency + " Sepolia in this wallet for the selected pack. Get test " + currency + " at " + TOKEN_CONFIG[currency].faucet + ", refresh the balance, and click Pay again. No credits were charged.";
  return text;
}
// Shielded balances are consent-gated in the wallet and are never used as
// a capability probe. Returns a map currency -> atomic balance, or throws
// a coded error the caller must surface; proceeding blind after a failed
// balance read is how a clear NOT_REGISTERED turned into an opaque
// INVALID_REQUEST_PAYLOAD at invoke time.
async function shieldedBalancesAtomic() {
  if (typeof connectedAccount?.strk20Balances !== "function") throw new Error("STRK20_UNSUPPORTED: this wallet does not expose strk20Balances. Update Ready/Xverse and reconnect.");
  const tokens = [canonicalFeltClient(TOKEN_CONFIG.USDC.address), canonicalFeltClient(TOKEN_CONFIG.STRK.address)];
  const entries = await withTimeout(connectedAccount.strk20Balances(tokens), 120000, "Shielded balance check timed out. Approve the balance read in your wallet, then retry.");
  const byToken = new Map((entries || []).map((e) => [canonicalFeltClient(e.token), BigInt(e.balance)]));
  return { USDC: byToken.get(tokens[0]) ?? 0n, STRK: byToken.get(tokens[1]) ?? 0n };
}
async function shieldedBalanceAtomic(currency) {
  const balances = await shieldedBalancesAtomic();
  return balances[currency];
}
async function strk20CapabilityCheck() {
  // Capability detection via wallet_supportedWalletApi, never by probing
  // balances. Best-effort: older wallets may not answer, and the invoke
  // path still validates. STRK20 core needs Wallet API >= 0.10.3.
  try {
    const wallet = wallets[Number(walletSelect.value || 0)];
    const request = wallet?.features?.["starknet:walletApi"]?.request?.bind(wallet.features["starknet:walletApi"]);
    if (!request) return;
    const versions = await withTimeout(request({ type: "wallet_supportedWalletApi" }), 8000, "capability check timed out");
    diag("wallet_api_versions", JSON.stringify(versions));
    const ok = (versions || []).some((v) => { const p = String(v).split(".").map(Number); return p[0] > 0 || p[1] > 10 || (p[1] === 10 && p[2] >= 3); });
    if (Array.isArray(versions) && versions.length && !ok) throw new Error("STRK20_UNSUPPORTED: wallet reports Wallet API " + versions.join(", ") + "; STRK20 needs 0.10.3 or newer. Update Ready/Xverse, then click Pay private again. No funds moved.");
  } catch (error) { if (/STRK20_UNSUPPORTED/.test(errorText(error))) throw error; diag("capability_check_skipped", walletErrorDetail(error)); }
}
function refreshPayLabels() {
  const amount = currentQuote?.amount_display || (packUsdc() + " " + payCurrency());
  const pub = document.querySelector("#topup"); const priv = document.querySelector("#privateTopup");
  if (pub) pub.innerHTML = "Pay " + amount + " · Public<small>Approve + pay in one wallet transaction</small>";
  if (priv) priv.innerHTML = "Pay " + amount + " · Private STRK20<small>Shielded balance to escrow, payer hidden</small>";
}
document.querySelector("#topupCredits")?.addEventListener("change", () => refreshUsdcPreflight());
document.querySelector("#topupCurrency")?.addEventListener("change", () => refreshUsdcPreflight());
document.querySelector("#refreshUsdc")?.addEventListener("click", async () => { await Promise.allSettled([refreshUsdcPreflight(), refreshBalance()]); });
function payStepsRender(steps, activeIndex) {
  const list = document.querySelector("#paySteps"); if (!list) return;
  list.hidden = false; list.innerHTML = "";
  steps.forEach((label, i) => { const li = document.createElement("li"); li.textContent = (i < activeIndex ? "✓ " : i === activeIndex ? "… " : "○ ") + label; li.className = i < activeIndex ? "done" : i === activeIndex ? "active" : "pending"; list.append(li); });
}
function buildPublicPayCalls(intent) {
  const amount = BigInt(intent.amount_atomic ?? intent.amount_micro_usdc);
  return [
    { contractAddress: intent.token_address, entrypoint: "approve", calldata: [intent.checkout_contract_address, "0x" + (amount & ((1n << 128n) - 1n)).toString(16), "0x" + (amount >> 128n).toString(16)] },
    { contractAddress: intent.checkout_contract_address, entrypoint: "pay", calldata: intent.checkout_call.calldata }
  ];
}
function savePendingPayment(pending) { try { pending ? sessionStorage.setItem("ownerz_pending_payment", JSON.stringify(pending)) : sessionStorage.removeItem("ownerz_pending_payment"); } catch {} document.querySelector("#checkPayment").hidden = !pending; }
function pendingPayment() { try { return JSON.parse(sessionStorage.getItem("ownerz_pending_payment") || "null"); } catch { return null; } }
async function refreshBalance() {
  if (!authKey() && !sessionActive) return null;
  const { response, data } = await fetchJson("/api/balance", { headers: authHeaders() });
  if (!response.ok) return null;
  const bal = data.available_credits ?? data.balance_credits ?? data.credits;
  if (bal != null) document.querySelector("#balanceLabel").textContent = "Balance: " + bal + " credits";
  return bal;
}
async function verifyWithPolling(intentId, txHash, steps) {
  const topupStatus = document.querySelector("#topupStatus");
  savePendingPayment({ intent_id: intentId, tx_hash: txHash });
  for (let attempt = 0; attempt < 24; attempt++) {
    payStepsRender(steps, 3);
    topupStatus.textContent = "Payment submitted (" + txHash.slice(0, 14) + "...). Verifying on-chain" + (attempt ? " (retry " + attempt + ")" : "") + ". Do not pay again.";
    const { response, data } = await fetchJson("/api/topup/verify", { method: "POST", headers: authHeaders({ "content-type": "application/json" }), body: JSON.stringify({ intent_id: intentId, tx_hash: txHash }) });
    if (response.ok) {
      savePendingPayment(null);
      const added = data.credits_added ?? data.credits ?? data.receipt?.credits ?? "";
      let bal = data.balance_credits ?? data.available_credits ?? null;
      if (bal != null) document.querySelector("#balanceLabel").textContent = "Balance: " + bal + " credits";
      // Refetch until the ledger balance reflects the credit (guards any
      // read-after-write lag); the verify response balance is the floor.
      for (let i = 0; i < 5; i++) {
        const fresh = await refreshBalance();
        if (fresh != null && (bal == null || fresh >= bal)) { bal = fresh; break; }
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      refreshUsdcPreflight();
      payStepsRender(steps, steps.length);
      topupStatus.textContent = "Done. +" + added + " credits" + (bal != null ? ", balance " + bal + " credits" : "") + ". Receipt tx " + txHash + ".";
      diag("pay_credited", intentId);
      return data;
    }
    if (response.status === 401) { clearSessionKey(); throw new Error("Session expired. Click Pay again to re-verify your wallet; your payment is saved and will be checked, not repaid."); }
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  throw new Error("Verification is still pending for tx " + txHash + ". Use Check payment status; do not pay again.");
}
async function ensurePaySession() {
  if ((authKey() || sessionActive) && connectedAccount?.address) return true;
  const topupStatus = document.querySelector("#topupStatus");
  topupStatus.textContent = sessionActive
    ? "Reconnecting your wallet (no signature needed with your saved session), then payment continues automatically..."
    : "Verifying your wallet first, then payment continues automatically...";
  await verifyWalletFlow();
  return Boolean((authKey() || sessionActive) && connectedAccount?.address);
}
async function payOneClick(mode) {
  const topupStatus = document.querySelector("#topupStatus");
  if (paymentBusy) { topupStatus.textContent = "Payment already in progress. Check your wallet for a pending approval; do not click again."; return; }
  const pending = pendingPayment();
  if (pending?.tx_hash) { topupStatus.textContent = "A payment is already submitted. Checking it instead of paying again..."; paymentBusy = true; try { await verifyWithPolling(pending.intent_id, pending.tx_hash, ["Intent created", "Wallet approval", "Submitted", "Verifying on-chain", "Credits added"]); } catch (e) { topupStatus.textContent = errorText(e); } finally { paymentBusy = false; } return; }
  paymentBusy = true;
  const steps = ["Creating intent", mode === "private" ? "Approve private payment in wallet" : "Approve payment in wallet", "Submitted", "Verifying on-chain", "Credits added"];
  try {
    if (!(await ensurePaySession())) throw new Error("Wallet verification did not complete. Finish the wallet steps above, then click Pay once.");
    const credits = Number(document.querySelector("#topupCredits").value);
    const currency = payCurrency();
    const balanceAtomic = await refreshUsdcPreflight();
    if (!currentQuote) throw new Error("No fresh " + currency + " quote. Refresh and click Pay again; nothing was charged.");
    if (mode === "public" && balanceAtomic !== null && balanceAtomic < BigInt(currentQuote.amount_atomic)) throw new Error("Not enough " + currency + " Sepolia: you have " + formatAtomic(balanceAtomic, currency) + " " + currency + ", need " + currentQuote.amount_display + ". Get test " + currency + " at " + TOKEN_CONFIG[currency].faucet + ", then Refresh balance and click Pay again. No intent was charged.");
    payStepsRender(steps, 0);
    topupStatus.textContent = "Creating " + (mode === "private" ? "private STRK20" : "public") + " intent for " + credits + " credits...";
    const intentPath = mode === "private" ? "/api/topup/private" : "/api/topup";
    let { response, data: intent } = await fetchJson(intentPath, { method: "POST", headers: authHeaders({ "content-type": "application/json" }), body: JSON.stringify({ credits, currency }) });
    if (response.status === 401) {
      clearSessionKey();
      if (!(await ensurePaySession())) throw new Error("Session expired and wallet re-verification did not complete. Click Pay again.");
      ({ response, data: intent } = await fetchJson(intentPath, { method: "POST", headers: authHeaders({ "content-type": "application/json" }), body: JSON.stringify({ credits, currency }) }));
    }
    if (!response.ok) throw new Error(problem(intent, "Could not create payment intent"));
    diag("pay_intent_created", mode + " " + intent.intent_id);
    payStepsRender(steps, 1);
    let txHash = "";
    if (mode === "public") {
      if (typeof connectedAccount.execute !== "function") throw new Error("This wallet session cannot execute transactions. Reconnect Ready/Xverse, then click Pay.");
      topupStatus.textContent = "Approve in your wallet: one transaction approves " + currency + " and pays the Ownerz escrow contract.";
      const submitted = await withTimeout(connectedAccount.execute(buildPublicPayCalls(intent)), 300000, "Wallet approval timed out. Check wallet activity before retrying; do not pay again if a transaction was submitted.");
      txHash = submitted.transaction_hash || submitted.transactionHash || "";
    } else {
      if (typeof connectedAccount.strk20InvokeTransaction !== "function") throw new Error("This wallet does not expose the STRK20 Wallet API. Update Ready/Xverse, reconnect, then click Pay private. No funds were sent.");
      await strk20CapabilityCheck();
      // Preflight with consent: shielded pack amount + dust, and shielded
      // STRK for the 2 STRK pool fee the wallet adds as its fee action.
      // A failed read stops here with the real code; never invoke blind.
      let shielded;
      try { shielded = await shieldedBalancesAtomic(); }
      catch (error) {
        diag("shielded_balance_error", walletErrorDetail(error));
        if (/NOT_REGISTERED|not registered/i.test(walletErrorDetail(error))) throw new Error("NOT_REGISTERED: this wallet is not registered in the STRK20 pool yet. Click Register in STRK20 pool above (or Enable private tokens inside Ready), shield the pack amount plus 2 STRK for the pool fee, wait about 10 blocks, then click Pay private again. No funds moved.");
        throw new Error("Could not read shielded balance (" + walletErrorDetail(error) + "). Approve the balance read in your wallet and click Pay private again. No funds moved.");
      }
      diag("shielded_balance", formatAtomic(shielded[currency], currency) + " " + currency + ", " + formatAtomic(shielded.STRK, "STRK") + " STRK for pool fee");
      const requiredAtomic = BigInt(intent.shielded_required_atomic || intent.amount_atomic);
      if (shielded[currency] < requiredAtomic) throw new Error("INSUFFICIENT_PRIVATE_BALANCE: shielded balance is " + formatAtomic(shielded[currency], currency) + " " + currency + ", need " + intent.amount_display + " plus 1 atomic unit of open-note dust. Shield " + currency + " Sepolia in Ready (Privacy / shield), wait about 10 blocks, then click Pay private again. Public balance does not count for the private rail. No funds moved.");
      const poolFeeAtomic = BigInt(intent.pool_fee_strk_atomic || "2000000000000000000");
      const feeCoveredByPack = currency === "STRK" && shielded.STRK >= requiredAtomic + poolFeeAtomic;
      if (currency !== "STRK" && shielded.STRK < poolFeeAtomic) throw new Error("INSUFFICIENT_PRIVATE_BALANCE: the pool fee is 2 STRK from shielded STRK, and your shielded STRK is " + formatAtomic(shielded.STRK, "STRK") + ". Shield at least 2 STRK Sepolia in Ready, wait about 10 blocks, then click Pay private again. No funds moved.");
      if (currency === "STRK" && !feeCoveredByPack) throw new Error("INSUFFICIENT_PRIVATE_BALANCE: paying in STRK needs the pack amount plus the 2 STRK pool fee shielded. Shield more STRK Sepolia in Ready, wait about 10 blocks, then click Pay private again. No funds moved.");
      // Dry-run first: simulate catches payload-shape mistakes cheaply,
      // before proof generation, with the wallet error code surfaced.
      if (typeof connectedAccount.strk20PrepareInvoke === "function") {
        topupStatus.textContent = "Checking the private payment shape with your wallet (simulate, no proof, no funds)...";
        try { await withTimeout(connectedAccount.strk20PrepareInvoke(intent.wallet_api_actions, true), 180000, "STRK20 simulate timed out."); diag("strk20_simulate_ok"); }
        catch (error) { diag("strk20_simulate_error", walletErrorDetail(error)); throw error; }
      }
      topupStatus.textContent = "Approve the private STRK20 payment in your wallet. Proving can take a while; shielded " + currency + " balance is required.";
      let submitted;
      try { submitted = await withTimeout(connectedAccount.strk20InvokeTransaction(intent.wallet_api_actions), 600000, "STRK20 approval/proving timed out. Check wallet activity; do not pay again if submitted."); }
      catch (error) {
        diag("strk20_invoke_error", walletErrorDetail(error));
        if (!/NOT_REGISTERED|not registered/i.test(walletErrorDetail(error))) throw error;
        topupStatus.textContent = "Registering in the STRK20 pool first. Approve in your wallet.";
        await withTimeout(connectedAccount.strk20InvokeTransaction([{ type: "register" }]), 600000, "STRK20 registration timed out. Check wallet before retrying.");
        topupStatus.textContent = "Registered. Approve the private payment now.";
        submitted = await withTimeout(connectedAccount.strk20InvokeTransaction(intent.wallet_api_actions), 600000, "STRK20 approval/proving timed out after registration. Check wallet activity; do not pay again if submitted.");
      }
      txHash = submitted.transaction_hash || submitted.transactionHash || "";
    }
    if (!txHash) throw new Error("Wallet returned no transaction hash. Check wallet activity; do not pay again until status is clear.");
    payStepsRender(steps, 2);
    diag("pay_submitted", mode + " " + txHash.slice(0, 14));
    await verifyWithPolling(intent.intent_id, txHash, steps);
  } catch (error) {
    diag("pay_error", mode + ": " + humanPayError(error));
    topupStatus.textContent = humanPayError(error);
    refreshUsdcPreflight();
  } finally { paymentBusy = false; }
}
document.querySelector("#topup")?.addEventListener("click", () => payOneClick("public"));
document.querySelector("#privateTopup")?.addEventListener("click", () => payOneClick("private"));
document.querySelector("#strk20Register")?.addEventListener("click", async () => {
  const topupStatus = document.querySelector("#topupStatus");
  try {
    if (!(await ensurePaySession())) throw new Error("Verify your wallet first, then register.");
    if (typeof connectedAccount.strk20InvokeTransaction !== "function") throw new Error("This wallet does not expose the STRK20 Wallet API. Update Ready/Xverse and reconnect.");
    await strk20CapabilityCheck();
    topupStatus.textContent = "Approve STRK20 pool registration in your wallet. Registration is its own request and moves no pack funds.";
    const result = await withTimeout(connectedAccount.strk20InvokeTransaction([{ type: "register" }]), 600000, "Registration timed out. Check wallet activity before retrying.");
    diag("strk20_registered", String(result.transaction_hash || "").slice(0, 14));
    topupStatus.textContent = "Registered in the STRK20 pool. Now shield the pack amount plus 2 STRK for the pool fee in Ready (Privacy), wait about 10 blocks, then Pay private.";
  } catch (error) {
    diag("strk20_register_error", walletErrorDetail(error));
    topupStatus.textContent = /INVALID_REQUEST_PAYLOAD/i.test(walletErrorDetail(error))
      ? "Registration was rejected (INVALID_REQUEST_PAYLOAD), which usually means this account is already registered in the pool. Check shielded balance, shield the pack amount plus 2 STRK if needed, then Pay private. No funds moved."
      : humanPayError(error);
  }
});
document.querySelector("#strk20Shielded")?.addEventListener("click", async () => {
  const label = document.querySelector("#shieldedBalanceLabel");
  const topupStatus = document.querySelector("#topupStatus");
  try {
    if (!(await ensurePaySession())) throw new Error("Verify your wallet first, then check shielded balance.");
    label.textContent = "Approve the shielded balance read in your wallet...";
    const shielded = await shieldedBalancesAtomic();
    label.textContent = "Shielded: " + formatAtomic(shielded.USDC, "USDC") + " USDC · " + formatAtomic(shielded.STRK, "STRK") + " STRK (pool fee needs 2 STRK shielded)";
    diag("shielded_balance", label.textContent);
  } catch (error) {
    diag("shielded_balance_error", walletErrorDetail(error));
    label.textContent = "";
    topupStatus.textContent = /NOT_REGISTERED|not registered/i.test(walletErrorDetail(error))
      ? "Not registered in the STRK20 pool yet. Click Register in STRK20 pool, or Enable private tokens inside Ready, then shield."
      : "Shielded balance unavailable: " + walletErrorDetail(error);
  }
});
document.querySelector("#checkPayment")?.addEventListener("click", async () => {
  const pending = pendingPayment(); const topupStatus = document.querySelector("#topupStatus");
  if (!pending) { topupStatus.textContent = "No pending payment in this session."; return; }
  if (!(await ensurePaySession())) { topupStatus.textContent = "Verify your wallet to check this payment."; return; }
  try { await verifyWithPolling(pending.intent_id, pending.tx_hash, ["Intent created", "Wallet approval", "Submitted", "Verifying on-chain", "Credits added"]); }
  catch (error) { topupStatus.textContent = errorText(error); }
});
// Restore the persistent session after reload, shared with /app: the
// httpOnly cookie is checked server-side, so balance and keys come back
// with no signature and no key copy. Signing is asked again only after
// expiry, disconnect, a new device, or a sensitive action.
function returnToPath() {
  try {
    const value = new URLSearchParams(location.search).get("returnTo") || "";
    return value.startsWith("/") && !value.startsWith("//") ? value : "";
  } catch { return ""; }
}
(function restoreSession() {
  refreshPayLabels();
  const target = returnToPath();
  if (target) {
    const banner = document.createElement("p");
    banner.className = "small";
    banner.innerHTML = 'You came from the web app. <a href="' + target + '" style="color:var(--accent)">Return to the app</a> any time; your session is shared, no extra login there.';
    status.after(banner);
  }
  fetchJson("/api/session", {}).then(({ response, data }) => {
    if (response.ok && data.authenticated) {
      sessionActive = true; sessionWallet = data.wallet_address || "";
      document.querySelector("#keyBox").hidden = false;
      try { if (sessionWallet) localStorage.setItem("ownerz_wallet_address", sessionWallet); } catch {}
      disconnectButton.hidden = false;
      trialButton.disabled = Boolean(data.trial_claimed);
      trialButton.textContent = data.trial_claimed ? "Trial claimed" : "Claim trial";
      button.textContent = "Wallet session active";
      window.dispatchEvent(new Event("ownerz:session"));
      if (data.balance_credits != null) document.querySelector("#balanceLabel").textContent = "Balance: " + data.balance_credits + " credits";
      status.textContent = "Session restored for " + String(sessionWallet).slice(0, 10) + "..., balance " + data.balance_credits + " credits. No signature needed. Click Pay and approve the payment in your wallet, or Connect to reconnect the wallet for signing transactions.";
      diag("session_restored", String(sessionWallet).slice(0, 10));
      loadApiKeys().catch(() => {}); refreshUsdcPreflight();
      return;
    }
    // Legacy fallback: a key saved by an older build in this tab session.
    let key = ""; try { key = sessionStorage.getItem("ownerz_session_key") || ""; } catch {}
    if (key) {
      sessionKey = key; issuedKey = key;
      document.querySelector("#keyBox").hidden = false;
      disconnectButton.hidden = false; trialButton.disabled = false;
      button.textContent = "Wallet verified";
      status.textContent = "Session restored. Click Pay and approve in your wallet; no key copy needed.";
      refreshUsdcPreflight(); refreshBalance().then((bal) => { if (bal == null) { clearSessionKey(); status.textContent = "Saved session expired. Click Connect to verify your wallet again."; } }).catch(() => {});
    }
  }).catch(() => {});
  if (pendingPayment()?.tx_hash) document.querySelector("#checkPayment").hidden = false;
})();
document.querySelector("#protonDraft").addEventListener("click", async () => {
  const statusEl = document.querySelector("#protonStatus");
  try {
    statusEl.textContent = "Creating a Proton Free draft and quote...";
    const response = await fetch("/api/proton/free-draft", { method: "POST", headers: {"content-type":"application/json"}, body: JSON.stringify({ to: document.querySelector("#protonTo").value, tool_id: document.querySelector("#protonTool").value, body: document.querySelector("#protonBody").value, idempotency_key: "web-" + crypto.randomUUID() }) });
    const data = await response.json();
    if (!response.ok) throw new Error(problem(data, "Draft failed"));
    document.querySelector("#protonDraftText").textContent = data.subject + "\\n\\n" + data.body;
    document.querySelector("#protonMailto").href = data.mailto;
    document.querySelector("#protonResult").hidden = false;
    statusEl.textContent = "Draft ready. Quote: " + data.quote.credits + " credits. Nothing was sent or charged.";
  } catch (error) { statusEl.textContent = error.message || String(error); }
});
</script>
</body>
</html>`;
}


export const AUTH_MD = `# Ownerz auth.md

This document tells AI agents how to authenticate with Ownerz.

## Preferred: MCP OAuth 2.1 (URL only)

Add the MCP server by URL alone: https://ownerz.naiamstudio.com/mcp
No headers, no API key. Unauthenticated requests get a 401 challenge
pointing at RFC 9728 protected-resource metadata
(/.well-known/oauth-protected-resource); the authorization server
metadata is at /.well-known/oauth-authorization-server (RFC 8414).
Clients register with a Client ID Metadata Document (preferred) or
dynamic client registration (RFC 7591, /oauth/register), then run
authorization-code + PKCE S256 with the resource indicator
https://ownerz.naiamstudio.com/mcp. The human signs in with a Starknet
wallet session and approves scopes (catalog:read, tools:run,
balance:read, topup:create) and a spending cap on the consent page at
/oauth/authorize. Access tokens last 1 hour; refresh tokens rotate on
every use (reuse revokes the grant); grants last at most 90 days and
can be revoked at /oauth/revoke (RFC 7009). The client stores the
tokens; nothing secret is pasted into config files.

## Wallet first, then trial

Connect and verify a Starknet wallet first. Only that wallet-verified
account can claim the one-time trial through get_trial_key or
POST /api/trial-key. The trial adds 25 credits once per wallet account,
with a 25-credit trial-key spending cap and 7-day trial-key expiry.
Initial grants are explicit: 100 welcome credits on first wallet
verification plus 25 trial credits on claim, maximum 125 credits.

## Fallback: legacy API key (scripts and CI)

Connect a Starknet wallet on the Ownerz home page and sign the SNIP-12
challenge. The issued key is scoped, spend-capped, expiring, and
revocable. Store it in a secret store or environment variable named
OWNERZ_API_KEY and reference only the variable in client config
(Claude Code \${OWNERZ_API_KEY}, Cursor \${env:OWNERZ_API_KEY}, Codex
bearer_token_env_var = "OWNERZ_API_KEY"). Never write the key value
into a repo config file, chat, logs, or transcripts.
Send it as Authorization: Bearer <ownerz-api-key> to /mcp and /api/*.

## Web session (humans)

Signing the challenge once on the home page or /app also starts a 7-day
sliding web session behind an httpOnly cookie, shared across both pages
and used as the OAuth consent login. Reconnecting restores balance and
keys without signing again; signing is asked again only after expiry,
disconnect, a new device, or a sensitive action (rotate/revoke keys,
account deletion) older than 15 minutes. The cookie is a browser
convenience, not a credential to copy.

## Key lifecycle and Proton mail

Authenticated agents can list, revoke, and rotate API keys. OAuth
grants are separate credentials with their own cap and do not appear
in the API-key list. Proton mail orders are imported with
import_mail_order and execute only after approve_mail_order.

Treat keys and tokens as secrets. Store them in a credential store and
never print them in chat, logs, or transcripts.
`;

export const SKILL_MD = `---
name: ownerz
description: Run private sensitive-file tools through Ownerz with quote-before-charge, prepaid credits, encrypted results, and signed receipts.
---

# ${SITE_TITLE}

1. Read /llms.txt, /auth.md and /agent-install.md. Preferred auth: MCP OAuth 2.1, URL only (https://ownerz.naiamstudio.com/mcp, no key to copy; wallet-session consent with scopes + spending cap). Fallback: legacy API key in OWNERZ_API_KEY env/secret store, referenced as a variable in config, never the value in a repo file or chat.
2. If not connected, run the OAuth flow (or connect and verify a Starknet wallet first for the API-key fallback); only then claim the one-time trial with get_trial_key.
3. Use catalog_search by task, then catalog_get for price and privacy level.
4. Always quote_tool before run_tool.
5. Always send a unique idempotency_key for paid execution.
6. Reopen results with get_job; do not repay to retrieve a receipt.
7. For Proton mail, link the address, import the OWNERZ/1 order, show the quote, and approve only after explicit user approval.
8. Pricing: 100 credits = 1 USDC = USD 1 reference; 1 credit = USD 0.01. pdf_to_text from $0.10, text_to_pdf $0.08, redact_pii $0.05, summarize $0.12, free tools $0. Packs 500/5 USDC, 1000/10, 5000/50, custom. Sepolia testnet top-ups are paid only to the Ownerz Checkout contract 0x07a61d5eedf531733ec4dee406c2b33b2f27b131d39efc60baee02878b3dff2d in escrow, bound by intent hash with release after verified credit or refund after expiry. Never pay a personal wallet; the escrow beneficiary is server-side only and is not published. Mainnet payments are disabled pending explicit approval and legal review.
Free zero-cost tools: verify_receipt, clean_metadata, secret_scan, detect_pii, json_validate_repair, extract_palette for PNG (size and rate limited). Manual web runner at /app: upload a file or paste text, quote, run with credits, download the result; palette and MP4-to-MP3 run locally in the browser. remove_background, image_resize, ocr_image, and website_screenshot run on Cloudflare providers with daily caps; pdf_to_markdown, markdown_to_pdf, and qr_generate are live. Ownerz Private Brain tools run locally over a user-owned vault; never ask for Proton credentials or claim hosted Drive access.
9. Never claim end-to-end encryption for sandbox tools or total post-quantum security.
`;
