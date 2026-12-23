import { NAVBAR_CSS, footerHtml, navbarHtml } from "./navbar";
import { SITE_TITLE, siteHeadHtml } from "./site-meta";
import { AGENT_PROMPT_CSS, agentPromptHtml, agentPromptJs } from "./agent-prompt";
import { INTRO_CSS, INTRO_JS, introHtml } from "./intro";
import { FAMILY_RIVERS_CSS } from "./alt-landings";
import { webCatalog } from "./app-catalog";
import { READY_MOBILE_CLIENT_JS, READY_MOBILE_STRK20_LABEL } from "./ready-mobile-client";
import { BRAMBLE_CLIENT_JS } from "./bramble-client";
import { SIGNING_SHEET_CSS, privatePreflightLadder, signingSheetHtml } from "./ux-p0";
export const LLMS_TXT = `# ${SITE_TITLE}

> Private tools for agents. PQC-ready by layer, agent-native.
> Canonical: https://ownerz.naiamstudio.com — free tools: https://ownerz.naiamstudio.com/?filter=free#catalog — MCP: https://ownerz.naiamstudio.com/mcp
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
   the human connects a Starknet wallet (Sepolia testnet or mainnet
   via the network selector; signing moves no funds), claims the
   one-time 25-credit trial on Sepolia (100 welcome + 25 trial = 125
   testnet credits; mainnet balances start at zero and are topped
   up), and approves scopes + a spending cap on the consent page.
   Access tokens last 1 hour, refresh rotates, grant max 90 days.
2. Fallback — legacy API key (scripts/CI, clients without OAuth): the
   human creates a key in the website API key access panel (signing in
   itself creates no key) and copies it from the one-time popup into a
   secret store / env var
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
Top-up (Sepolia + mainnet, escrow contract, never a personal wallet;
mainnet caps USD 10 per intent / USD 20 per account per day / USD 200
global per day, private STRK20 on mainnet after the escrow owner
authorizes the helper on-chain, set_helper; operated by Exponencial
INC SAS): create_topup, create_private_topup (STRK20), verify_topup.
Privacy Bridge (live testnet, EVM Sepolia USDC <-> STRK20 pool over Circle
CCTP V2; /app popup executes in the user wallets: burn,
attestation, claim, shield/unshield; recovery intents track the burn,
resume never re-pays; upstream anonymizer engine gated on GitHub
Packages/prover/paymaster, legs publicly linked): privacy_bridge_status,
plan_privacy_bridge. HTTP: GET /api/privacy-bridge/status,
POST /api/privacy-bridge/plan, POST/GET /api/privacy-bridge/intents,
GET /api/privacy-bridge/intents/:id, POST .../burn, POST .../complete.
Season 1 points (testnet loyalty ledger, launch program at /season-1, not a catalog tool;
points are not a token and promise no conversion or profit; social +
community capped at 1,500 of 10,000): HTTP GET /api/season/status,
GET /api/season/history, POST /api/season/social-proof,
POST /api/season/referrals/claim, GET /s/<code> tracked share link.
Telegram community missions are gated until the owner configures the
bot/group secrets; POST /api/telegram/webhook returns an explicit
gated status until then.
Collect money (payout to creator address, never credits):
create_payment_link, list_payment_links (mode public/private/both),
create_paid_file_unlock, list_paid_file_unlocks.
Identity/events: create_soulbound_badge, list_soulbound_badges,
verify_soulbound_badge, check_username, username_registration_challenge, register_username,
resolve_username, list_usernames (private bearer credential, not
soulbound, not delivered via STRK20).
Private channels (E2E, key in URL fragment): create_private_channel,
list_private_channels. Files/payments/ephemeral TTL are creator-enabled
at creation and immutable; who paid is visible only to the link creator.
Optional shielded token gate (creator chooses STRK or USDC) (read_write or public_read_write,
threshold, periodic recheck 1h/24h/7d) is live on Sepolia:
clearance mobilises exactly the threshold in the chosen shielded
gate token through that token's Ownerz gate anonymizer and returns it to a shielded note in one
atomic transaction (+2 STRK shielded pool fee; bearer proof,
borrowed or sequentially reused capital satisfies it; threshold and
timing public, wallet and total balance not shown; no viewing key
ever requested).
Trade room (Starknet Sepolia testnet only, no mainnet, no credits):
two-sided swap rooms at /trade with signers and portions per side;
accept locks the exact terms hash, confirm only after every signer
locked, wallet signing via /api/sign-intents (trade_lock,
trade_confirm). HTTP: POST /api/trade-rooms, GET /api/trade-rooms/<id>,
portions/accept/confirm/cancel/messages under it. Chat is ciphertext
only (ML-KEM-768 wrap + AES-256-GCM, key in the #k= fragment).
Accept/confirm settle nothing by themselves.
ZOR: buy_zor_session, zor_fetch, zor_browse, zor_session_status,
extend_zor_session. New packs/extensions are mainnet-only (metered);
a pack paid before that is honored until expiry.
Hosted memory (paid by size x retention, ML-KEM-768 hybrid envelope):
quote_hosted_memory, remember_hosted, recall_hosted,
list_hosted_memories, extend_hosted_memory, forget_hosted.
Project Memory (account+network boards at /projects; small writes free, larger writes 1 credit per started 10 KB; reads/search/export free; plaintext in Ownerz storage, not end-to-end encrypted, never for secrets):
quote_project_memory, create_project, list_projects, get_project_board,
update_project, delete_project, create_project_item, list_project_items,
get_project_item, update_project_item, move_project_task, delete_project_item,
list_project_inbox, answer_project_question, search_project_memory,
export_project_memory (backlog-compatible markdown). HTTP: /api/project-memory/*.
Secret Vault (client-encrypted, ciphertext only, PQC-first ML-KEM-768):
quote_secret_vault, store_secret, list_secrets, request_secret_unlock,
fetch_granted_secret, revoke_secret_grant, delete_secret. UI: /vault.
Proton Mail: link_proton_email, proton_status, free_mail_order_draft,
import_mail_order, get_mail_order, list_mail_orders, approve_mail_order,
reject_mail_order, mail_result_draft. Orders execute only after explicit
approval.
Local Private Brain (free, user-owned vault incl. user-synced Proton
Drive folder; hosted service has no Drive access): context_status,
context_search, context_pack, remember, recall, forget, export_context.

## Hosted catalog tools (run_tool)
Paid: pdf_to_text, pdf_to_markdown, text_to_pdf, markdown_to_pdf,
redact_pii, summarize, remove_background, image_resize, ocr_image, transcribe_video,
website_screenshot, zor_proxy.
Free (size/rate limited): verify_receipt, clean_metadata, secret_scan,
detect_pii, json_validate_repair, jwt_decode, regex_test, text_diff,
cron_explain, csv_json_convert, url_safety_check (developer pack; JWT
decode accepts no key and never verifies signatures, URL check never
fetches), extract_palette, qr_generate,
cert_search (crt.sh via Ownerz proxy), invoice_pdf (8 credits, exact decimal totals, not tax/legal advice), file_reputation (Ownerz Hashlookup, SHA-256 only; unknown does not mean safe), wikipedia_search (Wikipedia via Ownerz proxy, official Wikimedia API, CC BY-SA 4.0 attribution), agent_discovery (ERC-8004 Starknet agents, payment modes), tool_discovery (Ownerz tools registered in the Ownerz Starknet Cairo registry on mainnet and Sepolia, ERC-8257 semantics mapped to Cairo; plus external ERC-8257 EVM registry tools on Base/Ethereum, not verified by Ownerz, not STRK20, not payable here or with Ownerz credits), get_balance.
clean_metadata strips metadata without re-encoding from MP4/MOV/M4A, WebM, MP3, WAV, OGG, FLAC, PDF, JPEG, PNG, WebP, GIF, or text (10 MB max, file_base64).
Manual web runner: /app (unified catalog, tool popup). Local-only there:
responsive preview, palette, MP4-to-MP3, Ownerz Node.

## Networks and marginal cost
Starknet mainnet is open (operated by Exponencial INC SAS) alongside
Sepolia testnet, with a functional network selector: the credential's
network decides balance, top-up and execution, and balances never
convert. Welcome/trial credits (100 + 25 = 125) are Sepolia-only; a
mainnet balance starts at zero. Mainnet caps: USD 10 per intent,
USD 20 per account per day, USD 200 global per day. Public top-up is
open on both networks; private STRK20 top-up is live on Sepolia and
opens on mainnet after the escrow owner authorizes the helper
on-chain (set_helper). Every catalog manifest carries marginal_cost
(none | metered_provider | storage | external_free_capped) and
networks. Metered-provider tools (ocr_image, remove_background,
website_screenshot, transcribe_video, zor_proxy incl. ZOR
packs/extensions, hosted image_resize) are Mainnet only and runnable
with mainnet credits: on Sepolia, quote and run reject with
tool_unavailable_on_network before any reserve or provider call, no
charge. private_agent and proton_translate in bring-your-own-key
(session key) mode run on either network (you pay Proton); their
Ownerz-key mode is mainnet-only and live when configured
(LUMO_API_KEY secret). Deterministic paid tools, capped free
external tools (cert_search, wikipedia_search, discovery) and
storage tools (hosted memory, private channels/files, paid file
unlock, inside declared caps priced by size x time) run on Sepolia
and mainnet. Payment links, paid file unlocks and private channels
carry their own network; creation binds the credential network and
cross-network pay/complete is rejected. Soulbound badges, token-gate
clearance and Privacy Bridge are open on mainnet; Season 1 remains Sepolia testnet.

## Pricing
100 credits are priced at 1 USDC for top-ups and shown as ~USD 1 estimated reference; 1 credit ≈ ~USD 0.01.
pdf_to_text from ~$0.10, ocr_image ~$0.10, text_to_pdf ~$0.08,
summarize ~$0.12, redact_pii ~$0.05, remove_background ~$0.05,
website_screenshot ~$0.05, image_resize ~$0.02, zor_proxy ~$0.02/fetch,
transcribe_video ~$0.05 first minute + ~$0.02/extra started minute (duration auto-detected before charging, max 10 min / 10 MB, overlong rejected with no charge, file or direct media URL; URL quote is the maximum, run charges exact detected minutes),
free tools ~$0. Packs 500/5 USDC, 1000/10, 5000/50, custom from 100
(mainnet per-intent cap USD 10, so larger packs are Sepolia-only).
Top-ups and payment-link payouts go through the Ownerz Checkout
escrow contract on the intent's network (Sepolia checkout
0x07a61d5eedf531733ec4dee406c2b33b2f27b131d39efc60baee02878b3dff2d;
the mainnet intent carries the mainnet checkout, token and calldata);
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
/.well-known/ai-tool/<slug>.json (Starknet mainnet and Sepolia Cairo registry; x402 not live).
Agent identity/discovery: ERC-8004 registration file at
/.well-known/agent-registration.json (Starknet Cairo registry, mainnet #8 and Sepolia #209, payment mode both: credits bought publicly or privately via STRK20; not x402),
A2A agent card at /.well-known/agent-card.json, A2A JSON-RPC
message/send discovery at POST /a2a (public, read-only), Starknet
agent explorer at /agents and JSON at /api/agents?network=sepolia.
Tool discovery: explorer at /tools (alias /8257) defaults to Ownerz
tools only; external ERC-8257 EVM registry tools (Base/Ethereum, not
verified by Ownerz, not STRK20, not payable here or with Ownerz
credits) appear only behind the explicit External tab / source=external.
JSON at /api/tools and
/api/tools?source=external&chain=base, Ownerz manifests at
/.well-known/ai-tool/<slug>.json. No pre-existing Starknet Cairo
ERC-8257 registry was found as of 2026-12-22; Ownerz deployed its own
Cairo registry on mainnet
(0x074fea5914e720b1c58d1fdfdd3fea13b50e55cf7f7ac35453002a0346ec582d, 33 tools registered) and Sepolia
(0x075fb0f97793abcf96c5648286746ed0ac8bbe6fa6ec30e83ea288387b208683,
33 tools registered). x402 settlement is not live.

## Privacy, honestly
PQC-ready by layer, not full PQC. Criterion: PQC-first, never the
bottleneck — whenever the client and the underlying technology support
post-quantum cryptography, Ownerz uses it; hybrid classical+PQC is a
transition mode, and classical-only is an explicit, labeled fallback
for usability when PQC is unavailable, never a silent downgrade.
Versioned algorithm identifiers and re-wrap / re-sign migration paths
keep the PQC transition from ever requiring a reimplementation.
Cryptography declaration (exact algorithms by layer):
https://github.com/cxto21/ownerz-mcp/blob/main/SECURITY.md
In transit: TLS 1.3, hybrid X25519MLKEM768 when negotiated, classical
certificates. At rest: AES-256-GCM, ML-KEM-768 + classical master wrap.
Vault/chat default PQC: ML-KEM-768 + HKDF-SHA-512 + AES-256-GCM;
hybrid X25519+ML-KEM-768 explicit interop, classical X25519 explicit
opt-in, no silent downgrade. Receipts: Ed25519 + ML-DSA-44 persisted.
Username: registration proof of possession, ECDSA P-256 + optional
ML-DSA-44 dual. New hashes SHA-512; SHA-256 legacy/interop only.
Wallet/Starknet/STRK20 and Proton Drive classical upstream. Hosted tools see plaintext ephemerally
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
   Starknet wallet if asked, on the network I select (Sepolia
   testnet or mainnet). Signing the SNIP-12 challenge proves
   ownership; it does not move funds.
2. I claim the one-time trial (100 welcome + 25 trial = 125 credits,
   Sepolia testnet only) on the home page if I have not yet. A
   mainnet balance starts at zero and is topped up under the caps
   (USD 10 per intent, USD 20 per account per day, USD 200 global
   per day).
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
- Sepolia testnet and Starknet mainnet are both open; the
  credential's network decides balance and execution, and balances
  never convert. Payments go to the Ownerz Checkout escrow contract
  on the intent's network, never to a personal wallet. Mainnet is
  real money (operated by Exponencial INC SAS, caps USD 10/20/200);
  private STRK20 on mainnet opens after the escrow owner authorizes
  the helper on-chain (set_helper).
- Payment links collect to the creator address; they never issue credits.
- Hosted tools see plaintext ephemerally and are not E2E. Private
  channels are E2E (key only in the URL fragment; share the full link
  only with intended members).
- PQC-ready by layer, not full PQC. PQC-first whenever client and
  technology support it; hybrid is transition, classical-only is an
  explicit labeled fallback, never a silent downgrade. Ownerz must
  never be the bottleneck to the PQC transition. Do not claim otherwise.
- Never ask for or store my STRK20 viewing key, Proton password, seed
  phrase or private keys. Treat OWNERZ_API_KEY and OAuth tokens as
  secrets: never print them in chat, logs or transcripts, and never
  write a key value into a config file.
- Read https://ownerz.naiamstudio.com/llms.txt and /auth.md for the
  full tool list, pricing (100 credits are priced at 1 USDC for top-ups and shown as ~USD 1 estimated reference) and limits.
`;

export function homePage(
  origin: string,
  turnstileSiteKey = "",
  payment: { checkoutContractAddress?: string | null; strk20HelperAddress?: string | null; paymentsEnabled?: boolean } = {},
): string {
  // Fail closed on malformed static config: only a normalized http(s)
  // origin, a bounded Turnstile site key, and felt-shaped contract
  // addresses are interpolated into the page. Anything else disables
  // the affected surface instead of reaching HTML.
  try {
    const parsedOrigin = new URL(origin);
    origin = (parsedOrigin.protocol === "https:" || parsedOrigin.protocol === "http:") && !parsedOrigin.username && !parsedOrigin.password && origin.length <= 256
      ? parsedOrigin.origin
      : "https://ownerz.naiamstudio.com";
  } catch { origin = "https://ownerz.naiamstudio.com"; }
  turnstileSiteKey = /^[A-Za-z0-9_-]{1,128}$/.test(turnstileSiteKey) ? turnstileSiteKey : "";
  const feltAddress = (value?: string | null): string => {
    const text = value?.trim() || "";
    return /^0x[0-9a-fA-F]{1,64}$/.test(text) && !/^0x0+$/.test(text) ? text : "";
  };
  const checkoutContractAddress = feltAddress(payment.checkoutContractAddress);
  const paymentsEnabled = payment.paymentsEnabled === true && Boolean(checkoutContractAddress);
  const strk20HelperAddress = feltAddress(payment.strk20HelperAddress);
  const topupStatus = paymentsEnabled
    ? `Mainnet is open. Caps USD 10 per intent, USD 20 per account per day, USD 200 global per day. Pay only the Ownerz Checkout contract ${checkoutContractAddress} (Sepolia escrow) in your intent; never a personal wallet. Private STRK20 mainnet: after set_helper, checked live. Operated by Exponencial INC SAS.`
    : "Mainnet is open. Caps USD 10 per intent, USD 20 per account per day, USD 200 global per day. Pay only the Ownerz Checkout escrow contract in your intent; never a personal wallet. Private STRK20 mainnet: after set_helper, checked live. Operated by Exponencial INC SAS.";
  const escHome = (v: string) => v.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  const homeTools = webCatalog();
  const homeFamilies = ["documents", "media", "payments", "private-brain"].filter((f) => homeTools.some((t) => t.family === f));
  const homeCatalogCards = homeTools.map((t, i) => {
    // Minimal card copy at 54 tools: shorter description slice,
    // "Free" without the redundant (~$0), and a bare ↗ affordance
    // (the whole card is the link). Full descriptions and price
    // labels stay unchanged in /app, the catalog API, and manifests.
    const desc = t.description.length > 58 ? t.description.slice(0, 57).trimEnd() + "…" : t.description;
    const price = (t.priceLabel ?? "Quote first").replace("Free (~$0)", "Free");
    const search = escHome(`${t.title} ${t.description} ${t.family} ${(t.taskKeywords ?? []).join(" ")}`.toLowerCase());
    return `<a class="home-tool tool-card" href="/app?tool=${t.id}"${t.networks?.length === 1 ? ` data-net-only="${t.networks[0] === "starknet-mainnet" ? "mainnet" : "sepolia"}"` : ""} data-home-tool data-family="${escHome(t.family)}" data-free="${t.trulyFree ? "1" : "0"}" data-search="${search}"><span class="home-tool-top"><span>//${String(i + 1).padStart(2, "0")} · ${escHome(t.family.replaceAll("-", " "))}</span><b>${escHome(price)}</b></span><strong>${escHome(t.title)}</strong><span class="tool-desc">${escHome(desc)}</span><span class="home-tool-meta">${escHome(t.execution ?? "hosted")} <i>↗</i></span></a>`;
  }).join("");
  return `<!doctype html>
<html lang="en">
<head>
${siteHeadHtml({ origin, path: "/", description: "Private tools for agents and people. PQC-ready by layer, agent-native, with private payments, encrypted channels and signed receipts." })}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Orbitron:wght@500;600;700;800;900&family=Inter:wght@300;400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600;700&display=swap" rel="stylesheet">
<link rel="preload" as="image" href="/assets/ownerz_cosmic_background.png?v=0.32.25" fetchpriority="high">
<link rel="preload" as="image" href="/assets/ownerz_logotype.webp?v=0.14.1" fetchpriority="high">
<style>
:root{color-scheme:dark;--ink:#eef3ff;--muted:#d2ddf7;--line:#5b70a8;--panel:rgba(8,12,34,.78);--accent:#99b0ff}
*{box-sizing:border-box}body{margin:0;font-family:Inter,ui-sans-serif,system-ui,sans-serif;color:var(--ink);background:linear-gradient(90deg,rgba(3,5,20,.94) 0%,rgba(5,10,42,.78) 46%,rgba(5,7,22,.28) 100%),linear-gradient(180deg,rgba(5,7,22,.18),rgba(5,7,22,.88) 78%,#02040a),url("/assets/ownerz_cosmic_background.png?v=0.32.25") center top/cover fixed no-repeat #02040a;min-height:100vh}
main{max-width:1180px;margin:auto;padding:28px 20px 64px}.brand{display:flex;justify-content:space-between;align-items:center;gap:20px}
.brand img{width:min(300px,62vw);height:auto}.tag{font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.32em;text-transform:uppercase;color:var(--accent)}
.hero{padding:64px 0 36px;max-width:860px}h1,h2{font-family:Orbitron,Inter,sans-serif;text-transform:uppercase}h1{font-size:clamp(38px,6.5vw,72px);font-weight:800;line-height:1.02;margin:0 0 22px;letter-spacing:.01em}
.hero p{font-size:clamp(18px,3vw,24px);line-height:1.45;color:#d2ddf7}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin:28px 0}@media(max-width:640px){.grid{grid-template-columns:1fr}.brand{align-items:flex-start;flex-direction:column}.hero{padding-top:44px}}
.card{background:var(--panel);border:1px solid var(--line);border-radius:2px;padding:22px;backdrop-filter:blur(14px)}
.card h2{margin:0 0 10px;font-size:17px;letter-spacing:.04em;line-height:1.35}.card p{color:var(--muted);line-height:1.55}
button{font-family:"IBM Plex Mono",ui-monospace,monospace;text-transform:uppercase;letter-spacing:.14em;font-size:12px;background:#eef3ff;color:#050812;border:0;border-radius:2px;padding:13px 20px;font-weight:700;cursor:pointer}
button.secondary{background:transparent;color:var(--ink);border:1px solid var(--line)}select,input{background:#02040a;color:var(--ink);border:1px solid var(--line);border-radius:2px;padding:12px 16px;max-width:100%}
.actions{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:18px 0}.nav{display:flex;flex-wrap:wrap;gap:14px}.nav a{font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.2em;text-transform:uppercase;color:var(--muted);text-decoration:none}.announcement{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:26px 0 0;padding:13px 16px;border:1px solid rgba(112,145,255,.45);border-radius:2px;background:rgba(8,18,48,.72);backdrop-filter:blur(14px)}.announcement strong{font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.24em;text-transform:uppercase;color:var(--accent)}.announcement span{color:#d2ddf7}.announcement a{margin-left:auto;color:var(--ink);font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.18em;text-transform:uppercase}
button:disabled{opacity:.55;cursor:wait}code{background:#02040a;border:1px solid #5b70a8;border-radius:8px;padding:2px 7px}pre{background:#02040a;border:1px solid #5b70a8;border-radius:2px;padding:12px;overflow:auto;white-space:pre-wrap;word-break:break-word}
.small{font-size:13px;color:var(--muted);line-height:1.55}.status{color:var(--accent)}.wallet-panel{margin-left:auto;max-width:760px;text-align:right;padding:22px;border:1px solid rgba(112,145,255,.5);border-radius:2px;background:linear-gradient(145deg,rgba(13,20,58,.82),rgba(8,12,34,.72));box-shadow:0 24px 70px rgba(0,0,0,.32),inset 0 1px 0 rgba(238,243,255,.14);backdrop-filter:blur(16px)}.wallet-panel .actions{justify-content:flex-end}.steps{display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:var(--muted)}.steps b{color:var(--accent)}.cf-turnstile{display:flex;justify-content:flex-end;margin:14px 0;max-width:100%;overflow:hidden}.wallet-panel{box-sizing:border-box}.pay-panel{margin:18px 0;padding:18px;border:1px solid rgba(112,145,255,.55);border-radius:2px;background:rgba(8,18,48,.72)}.pay-buttons{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:14px 0}.pay-buttons button{padding:18px 14px;font-size:13px;line-height:1.45}.pay-buttons button small{display:block;text-transform:none;letter-spacing:0;font-family:Inter,sans-serif;font-weight:500;opacity:.85;margin-top:4px}@media(max-width:640px){.pay-buttons{grid-template-columns:1fr}}.wallet-wait{position:fixed;left:50%;transform:translateX(-50%);bottom:18px;z-index:200;width:min(560px,calc(100vw - 24px));padding:14px 18px;border-radius:2px;border:1px solid rgba(112,145,255,.65);background:rgba(6,12,40,.96);color:#fff;font-size:15px;line-height:1.5;box-shadow:0 24px 70px rgba(0,0,0,.55)}.wallet-wait b{color:#99b0ff}.pay-steps{margin:12px 0;padding-left:22px;color:var(--muted);line-height:1.7}.pay-steps .done{color:#9ff0c0}.pay-steps .active{color:var(--accent)}details{margin:14px 0}summary{cursor:pointer;color:var(--muted)}@media(max-width:640px){.wallet-panel{margin-left:0;text-align:left}.wallet-panel .actions,.steps,.cf-turnstile{justify-content:flex-start}select,input,button{max-width:100%}}
/* Responsive hardening: 360/390px phones and desktop */
html,body{overflow-x:clip}img{max-width:100%}button,select,input,textarea{min-height:48px;font-size:16px}
button{touch-action:manipulation;white-space:normal;overflow-wrap:anywhere}
.actions>*{min-width:0}.nav{gap:10px 16px}.nav a{padding:10px 2px}
code,pre,p,span,li{overflow-wrap:anywhere;word-break:break-word}
@media(max-width:640px){
 main{padding:18px 14px 48px}.hero{padding:36px 0 24px}h1{font-size:clamp(32px,11vw,44px)}
 .brand img{width:min(240px,72vw)}.announcement a{margin-left:0}
 .wallet-panel,.pay-panel,.card{padding:16px;border-radius:2px}
 .actions{display:grid;grid-template-columns:1fr;gap:10px}.actions select,.actions button,.actions input{width:100%}
 .steps{font-size:10px;letter-spacing:.12em}.cf-turnstile{justify-content:flex-start;transform:scale(.92);transform-origin:left top}
 .pay-buttons button{padding:16px 12px;width:100%}
}
@media(min-width:641px){.actions select{min-width:180px}}

/* Glass navbar + components (Ownerz original site language) */
body{background:linear-gradient(90deg,rgba(3,5,20,.82) 0%,rgba(5,10,42,.55) 46%,rgba(5,7,22,.16) 100%),linear-gradient(180deg,rgba(5,7,22,.10),rgba(5,7,22,.72) 82%,#02040a),url("/assets/ownerz_cosmic_background.png?v=0.32.25") center top/cover fixed no-repeat #02040a}
header.brand{position:sticky;top:10px;z-index:60;padding:10px 16px;border:1px solid rgba(112,145,255,.38);border-radius:2px;background:linear-gradient(145deg,rgba(5,8,18,.52),rgba(2,4,10,.42));backdrop-filter:blur(18px) saturate(1.5);-webkit-backdrop-filter:blur(18px) saturate(1.5);box-shadow:0 18px 50px rgba(0,0,0,.35),inset 0 1px 0 rgba(238,243,255,.16)}
header.brand img{width:min(190px,44vw)}
.nav a{border-radius:2px;padding:9px 12px;transition:background .2s,color .2s,border-color .2s;border:1px solid transparent}
.nav a:hover{color:#fff;background:rgba(112,145,255,.14);border-color:rgba(112,145,255,.35)}
.card,.wallet-panel,.pay-panel,.announcement{background:linear-gradient(145deg,rgba(5,8,18,.48),rgba(2,4,10,.40));border-color:rgba(112,145,255,.30);backdrop-filter:blur(16px) saturate(1.45);-webkit-backdrop-filter:blur(16px) saturate(1.45);box-shadow:0 22px 60px rgba(0,0,0,.30),inset 0 1px 0 rgba(238,243,255,.12);transition:border-color .2s,transform .2s,background .2s}
.card:hover{border-color:rgba(112,145,255,.55);transform:translateY(-2px)}
select,input,textarea,code,pre{background:rgba(4,7,26,.55)!important;backdrop-filter:blur(10px)}
button{transition:transform .15s,box-shadow .15s,background .15s}button:hover:not(:disabled){transform:translateY(-1px);box-shadow:0 10px 28px rgba(112,145,255,.25)}
button.secondary{background:rgba(10,16,48,.38);backdrop-filter:blur(10px)}button.secondary:hover{background:rgba(112,145,255,.16)}
@media(max-width:640px){header.brand{top:8px;flex-direction:row;align-items:center;flex-wrap:nowrap;padding:8px 12px;border-radius:2px}header.brand img{width:118px}.nav{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch;margin-left:auto}.nav::-webkit-scrollbar{display:none}.nav a{white-space:nowrap;padding:8px 9px;font-size:10px}}
${NAVBAR_CSS}
${AGENT_PROMPT_CSS}
${INTRO_CSS}
${FAMILY_RIVERS_CSS}
${SIGNING_SHEET_CSS}
.hero{padding:28px 0 20px}.hero h1{font-size:clamp(34px,6vw,58px);margin-bottom:12px}.hero-cta{display:flex;flex-wrap:wrap;gap:10px;margin:16px 0 20px}.hero-cta a{display:inline-flex;align-items:center;min-height:48px;padding:12px 20px;border-radius:2px;font-family:"IBM Plex Mono",monospace;font-size:12px;letter-spacing:.12em;text-transform:uppercase;font-weight:700;text-decoration:none;background:#eef3ff;color:#050812}.hero-cta a.secondary{background:transparent;color:var(--ink);border:1px solid var(--line)}summary{display:flex;align-items:center;min-height:44px}
.home-catalog{width:100%}.home-catalog-head{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:nowrap;margin:2px 0 10px}.home-catalog-head h2{margin:0;font-size:22px}.home-catalog-head p{margin:3px 0 0;color:#a9b6d9;font-size:13.5px}
.home-controls{display:flex;gap:8px;flex-wrap:nowrap;align-items:center;flex:1;justify-content:flex-end;min-width:0}.home-controls input{width:min(250px,100%);min-height:44px;flex:none}.home-filters{display:flex;gap:6px;flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;max-width:100%}.home-filters::-webkit-scrollbar{display:none}.home-filters button{white-space:nowrap}.home-filters button{min-height:44px;padding:9px 12px;background:rgba(5,8,18,.55);color:#d2ddf7;border:1px solid rgba(91,112,168,.45)}.home-filters button[aria-pressed="true"]{background:rgba(153,176,255,.92);color:#050812}
.home-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(205px,1fr));gap:9px;width:100%}
.home-tool{position:relative;overflow:hidden;display:flex;flex-direction:column;gap:6px;min-height:126px;padding:12px 13px;color:#eef3ff;text-decoration:none;background:linear-gradient(160deg,rgba(12,18,32,.94),rgba(5,8,18,.94));border:1px solid rgba(91,112,168,.3);border-radius:2px}
.home-tool:hover{border-color:rgba(153,176,255,.8)}.home-tool[hidden]{display:none!important}
.home-tool-top{display:flex;justify-content:space-between;gap:8px;font-family:"IBM Plex Mono",monospace;font-size:9.5px;letter-spacing:.13em;text-transform:uppercase;color:#99b0ff}.home-tool-top b{color:#eef3ff;text-align:right}
.home-tool strong{font-family:Orbitron,Inter,sans-serif;font-size:13px;line-height:1.3;text-transform:uppercase}
.home-tool .tool-desc{font-size:12px;line-height:1.42;color:#b9c6e6;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2;overflow:hidden}
.home-tool-meta{margin-top:auto;display:flex;justify-content:space-between;gap:8px;font-family:"IBM Plex Mono",monospace;font-size:9.5px;letter-spacing:.1em;text-transform:uppercase;color:#7180a2}.home-tool-meta i{font-style:normal;color:#99b0ff}
.home-wallet{margin-top:18px}.home-wallet .wallet-panel{max-width:none;text-align:left}.home-wallet .actions,.home-wallet .steps{justify-content:flex-start}
@media(max-width:900px){.home-catalog-head{align-items:flex-start;flex-direction:column}.home-controls{width:100%;justify-content:flex-start;flex-wrap:wrap}.home-filters{width:100%}}@media(max-width:640px){.home-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.home-tool{min-height:118px;padding:10px}.home-tool strong{font-size:11.5px}.home-controls input{width:100%}.home-catalog-head{align-items:flex-start;flex-direction:column}}
</style>
</head>
<body>
<main>
  ${navbarHtml("/")}
  <section class="hero">
    <p class="tag">// Private tools · Mainnet + Sepolia</p>
    <h1>Private tools for agents.</h1>
    <p>Wallet, not account. Exact price before every charge, signed receipt after.</p>
    <div class="hero-cta"><a href="#catalog">Browse tools</a><a class="secondary" data-net-only="sepolia" href="/season-1">Season 1</a><a class="secondary" href="#connect-agent">Connect agent</a></div>
  </section>
  <section class="home-catalog" id="catalog" aria-label="Tool catalog">
    <div class="home-catalog-head">
      <div><h2>Tools</h2><p><span id="homeCatalogCount">${homeTools.length}</span> tools · price on card</p></div>
      <div class="home-controls">
        <input id="homeToolSearch" type="search" placeholder="Search metadata, pdf, private, bridge…" aria-label="Search tools" autocomplete="off">
        <div class="home-filters" role="group" aria-label="Filter tools">
          <button type="button" data-home-filter="all" aria-pressed="true">All</button>
          <button type="button" data-home-filter="free" aria-pressed="false">Free</button>
          ${homeFamilies.map((f) => `<button type="button" data-home-filter="${escHome(f)}" aria-pressed="false">${escHome(f.replaceAll("-", " "))}</button>`).join("")}
        </div>
      </div>
    </div>
    <div class="home-grid" id="homeToolGrid">${homeCatalogCards}</div>
    <p class="small" id="homeCatalogEmpty" hidden>No matches.</p>
  </section>
  <section class="home-wallet" aria-label="Wallet and credits">
    <p class="tag">// Wallet · trial · credits</p>
    <h2 style="font-size:22px;margin:6px 0 4px">Connect once. Run anything.</h2>
    <p class="small">100 welcome + 25 trial = 125 initial credits, Sepolia only. Mainnet starts at 0: top up below.</p>
    <div class="wallet-panel" id="walletPanel">
      <div class="steps"><span><b>01</b> Verify wallet</span><span>→</span><span><b>02</b> Claim trial</span><span>→</span><span><b>03</b> Run tools</span></div>
      ${signingSheetHtml("session")}
      ${turnstileSiteKey ? `<div class="cf-turnstile" data-sitekey="${turnstileSiteKey}" data-theme="dark" data-callback="ownerzTurnstile" data-expired-callback="ownerzTurnstileExpired" data-error-callback="ownerzTurnstileError"></div>` : ""}
      <div class="actions">
        <select id="walletSelect" aria-label="Choose Starknet wallet"><option value="">Detecting wallets...</option></select>
        <button id="connect">Connect selected wallet</button>
        <button id="trial" class="secondary" disabled>Claim trial after wallet</button>
        <button id="disconnect" class="secondary" hidden>Disconnect</button>
      </div>
      <p class="small" title="${READY_MOBILE_STRK20_LABEL}">Desktop: Ready/Xverse extension (proven) or Bramble (desktop). Phone: Ready app browser → Ready mobile.</p>
      <p class="small">125 Sepolia credits ≈ ~USD 1.25 estimated. Exact token amount shows before signing.</p><details><summary class="small">What credits are</summary><p class="small">100 credits = 1 USDC top-up, shown as ~USD 1 estimated reference. Ownerz-only: not cash, a token, or redeemable/transferable outside Ownerz.</p></details>
    </div>
    <p class="status" id="status" role="status" aria-live="polite"></p><div class="wallet-wait" id="walletWait" role="status" aria-live="assertive" hidden></div>
    <details id="walletDiagnosticsBox" hidden><summary>Wallet diagnostics (safe to copy)</summary><pre id="walletDiagnostics"></pre><button id="copyDiagnostics" class="secondary" type="button">Copy diagnostics</button></details>
    <div id="keyBox" hidden>
      <div class="pay-panel" aria-label="Buy credits">
        <h2 style="margin:0 0 6px;font-size:17px">Add credits</h2>
        <p class="small" style="margin:0">Approve in wallet; credits after on-chain verification. Mainnet = real money. Caps USD 10 per intent, USD 20 per account per day, USD 200 global per day.</p>
        <div class="actions">
          <select id="topupCredits" aria-label="Top-up pack"><option value="100" selected>100 credits · ~$1</option><option value="500">500 credits · ~$5</option><option value="1000">1,000 credits · ~$10</option><option value="5000" data-net-only="sepolia">5,000 credits · ~$50</option></select>
          <select id="topupCurrency" aria-label="Payment currency"><option value="USDC" selected>Pay with USDC</option><option value="STRK">Pay with STRK</option></select>
          <span class="small" id="balanceLabel" aria-live="polite"></span>
          <span class="small" id="usdcBalanceLabel" aria-live="polite"></span>
          <button id="refreshUsdc" class="secondary" type="button">Refresh balance</button>
        </div>
        <p class="small" id="quoteLabel" aria-live="polite"></p>
        <p class="small" id="usdcWarning" role="status" aria-live="polite" hidden></p>
        <div class="pay-buttons">
          <button id="topup" type="button"${paymentsEnabled ? "" : " disabled"}>Pay 1 USDC · Public<small>One wallet transaction</small></button>
          <button id="privateTopup" class="secondary" type="button"${paymentsEnabled && strk20HelperAddress ? "" : " disabled"}>Pay 1 USDC · Private STRK20<small>Shielded to escrow, payer hidden</small></button>
        </div>
        <p class="small" id="privateTopupNote" role="status" aria-live="polite">Private: shield pack + pool fee first. Public balance does not count.</p>
        ${signingSheetHtml("topup_public")}
        ${signingSheetHtml("topup_private")}
        <div class="preflight-ladder"><strong>Private payment preflight</strong><ol>${privatePreflightLadder().map((rung) => `<li>${rung.replace(/^\d+ · /, "")}</li>`).join("")}</ol><p class="small" id="poolFeeLive" role="status">Pool fee: 2 STRK shielded (last verified on-chain; checking live…)</p></div>
        <details><summary class="small">Private STRK20 prep</summary><p class="small">Register once, shield pack + pool fee in Ready (Privacy), wait ~10 blocks. Amount/timing public; payer hidden. 1 atomic unit returns as open-note dust.</p></details>
        <script>fetch("/api/pool-fee?network="+(localStorage.getItem("ownerz_network_view")==="mainnet"?"starknet-mainnet":"starknet-sepolia")).then(function(r){return r.json()}).then(function(d){var el=document.getElementById("poolFeeLive");if(el)el.textContent="Pool fee: "+d.pool_fee_strk+" STRK shielded · "+(d.source==="live_rpc"?"read live from the pool":"last verified on-chain")+". "+d.note}).catch(function(){})</script>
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
        <summary>Developer details · MCP endpoint</summary>
        <p class="small">MCP endpoint: <code>${origin}/mcp</code></p>
        <p class="small">Keys: hash only, shown once at create/rotate in the API key access panel. <strong>Never share an API key in chat.</strong></p>
      </details>
    </div>
  </section>
  </section>
  <script>(function(){var q=document.getElementById("homeToolSearch"),cards=[].slice.call(document.querySelectorAll("[data-home-tool]")),count=document.getElementById("homeCatalogCount"),empty=document.getElementById("homeCatalogEmpty"),filter=new URLSearchParams(location.search).get("filter")||"all";var buttons=[].slice.call(document.querySelectorAll("[data-home-filter]"));if(!buttons.some(function(b){return b.dataset.homeFilter===filter}))filter="all";function mark(){buttons.forEach(function(b){b.setAttribute("aria-pressed",b.dataset.homeFilter===filter?"true":"false")})}function apply(){var term=(q.value||"").trim().toLowerCase(),shown=0;cards.forEach(function(c){var ok=(filter==="all"||(filter==="free"?c.dataset.free==="1":c.dataset.family===filter))&&(!term||c.dataset.search.indexOf(term)>=0);c.hidden=!ok;if(ok)shown++});count.textContent=String(shown);empty.hidden=shown!==0}q.addEventListener("input",apply);buttons.forEach(function(b){b.addEventListener("click",function(){filter=b.dataset.homeFilter;var u=new URL(location.href);if(filter==="all")u.searchParams.delete("filter");else u.searchParams.set("filter",filter);u.hash="catalog";history.replaceState(null,"",u);mark();apply()})});mark();apply()})();</script>
  <section class="card" id="connect-agent">${agentPromptHtml("home")}<p class="small">Sign-in creates no key. Create one in the API key panel: spend-capped, shown once, revocable.</p></section>
  <section class="card">
    <h2>Honest privacy</h2>
    <p>PQC-ready by layer, not full PQC. Hosted tools see plaintext ephemerally — not E2E. Private channels are E2E; STRK20 hides the payer, not amount/timing.</p>
    <p class="small"><a href="/llms.txt" style="color:var(--accent)">/llms.txt</a> · <a href="/api/catalog" style="color:var(--accent)">/api/catalog</a></p>
  </section>
</main>
${introHtml()}
<script>${INTRO_JS}</script>
<script>${agentPromptJs("home")}</script>
${turnstileSiteKey ? '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>' : ""}
<script>
let turnstileToken = "";
let turnstileIssuedAt = 0;
let turnstileWaiters = [];
function settleTurnstileWaiters(error) { const waiters = turnstileWaiters; turnstileWaiters = []; for (const waiter of waiters) error ? waiter.reject(error) : waiter.resolve(turnstileToken); }
window.ownerzTurnstile = (token) => { if (typeof token !== "string" || !token || token.length > 4096) { turnstileToken = ""; turnstileIssuedAt = 0; settleTurnstileWaiters(new Error("Turnstile returned an invalid token. Reload the page, complete the captcha, then retry.")); return; } turnstileToken = token; turnstileIssuedAt = Date.now(); settleTurnstileWaiters(); };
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
${BRAMBLE_CLIENT_JS}
${READY_MOBILE_CLIENT_JS}
const button = document.querySelector("#connect");
const trialButton = document.querySelector("#trial");
const disconnectButton = document.querySelector("#disconnect");
const walletSelect = document.querySelector("#walletSelect");
const status = document.querySelector("#status");
let sessionActive = false;
let sessionWallet = "";
let connectedAccount = null;
let wallets = [];
let flowBusy = false;
let flowStep = "idle";
const diagnostics = [];
function diag(step, detail = "") { flowStep = step; const line = (new Date().toISOString() + " " + step + (detail ? " " + detail : "")).slice(0, 512); diagnostics.push(line); if (diagnostics.length > 40) diagnostics.shift(); const box = document.querySelector("#walletDiagnosticsBox"); const pre = document.querySelector("#walletDiagnostics"); if (box && pre) { box.hidden = false; pre.textContent = diagnostics.join("\\n"); } console.info("[Ownerz wallet]", line); }
function setFlowStatus(step, message) { diag(step); status.textContent = message; }
function withTimeout(promise, ms, message) { return Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(message)), ms))]); }
async function fetchJson(url, options, timeoutMs = 30000) { const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), timeoutMs); try { const response = await fetch(url, { ...options, headers: { "x-ownerz-csrf": "1", ...(options?.headers || {}) }, signal: controller.signal }); let data = {}; try { if (response.body?.getReader) { const reader = response.body.getReader(); const chunks = []; let total = 0; for (;;) { const { done, value } = await reader.read(); if (done) break; total += value.length; if (total > 1048576) { await reader.cancel().catch(() => {}); throw new Error("Ownerz server response was too large. Retry; do not sign again until the status updates."); } chunks.push(value); } const merged = new Uint8Array(total); let offset = 0; for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.length; } data = JSON.parse(new TextDecoder().decode(merged) || "{}"); } else data = await response.json(); } catch (error) { if (error?.name === "AbortError" || /too large/.test(String(error?.message || ""))) throw error; data = {}; } return { response, data }; } catch (error) { if (error?.name === "AbortError") throw new Error("Ownerz server timed out at " + url + ". Retry; do not sign again until the status updates."); throw error; } finally { clearTimeout(timer); } }
function errorText(error) { return String(error?.message || error?.error?.message || error || "Unknown wallet error").slice(0, 1000); }
function signatureShape(value) { if (Array.isArray(value)) return "array:" + value.length; if (value && typeof value === "object") return "keys:" + Object.keys(value).sort().slice(0, 16).join(",").slice(0, 256); return typeof value; }
function feltToHexClient(value) { let parsed; if (typeof value === "bigint") parsed = value; else if (typeof value === "number") { if (!Number.isSafeInteger(value)) throw new Error("unsafe"); parsed = BigInt(value); } else { const text = String(value).trim(); if (text.length > 80) throw new Error("felt too long"); if (/^0x[0-9a-f]+$/i.test(text)) parsed = BigInt(text); else if (/^[0-9]+$/.test(text)) parsed = BigInt(text); else throw new Error("not felt"); } const prime = (1n << 251n) + 17n * (1n << 192n) + 1n; if (parsed < 0n || parsed >= prime) throw new Error("range"); return "0x" + parsed.toString(16); }
function normalizeSignatureClient(input) { let value = input; for (let depth = 0; depth < 4; depth++) { if (Array.isArray(value)) break; if (value && typeof value === "object") { if ("signature" in value) { value = value.signature; continue; } if ("result" in value) { value = value.result; continue; } if ("r" in value && "s" in value) { value = [value.r, value.s]; break; } const keys = Object.keys(value); if (keys.length && keys.length <= 32 && keys.every((key) => /^[0-9]+$/.test(key))) { value = keys.sort((a, b) => Number(a) - Number(b)).map((key) => value[key]); break; } } break; } if (!Array.isArray(value) || !value.length || value.length > 32) throw new Error("Ready returned an empty or unsupported signature. Retry and approve the Ownerz challenge signing request."); if (value.some((part) => Array.isArray(part) && part.length > 32)) throw new Error("Ready returned an empty or unsupported signature. Retry and approve the Ownerz challenge signing request."); const parts = value.flatMap((part) => Array.isArray(part) ? part.map(feltToHexClient) : [feltToHexClient(part)]); if (!parts.length || parts.length > 32) throw new Error("Ready returned an empty or unsupported signature. Retry and approve the Ownerz challenge signing request."); return parts; }
function problem(data, fallback) { return data.detail || data.title || data.error?.message || fallback; }
// The persistent session is an httpOnly cookie (sign once, 7-day sliding
// expiry). The API key is shown once for MCP use and never persisted here;
// only the public wallet address is cached for balance preflight.
// Browser auth is cookie-only: no API-key plaintext is retained or
// replayed as a Bearer token on this page. Legacy builds stored a key in
// sessionStorage; drop it on sight and never restore it.
try { sessionStorage.removeItem("ownerz_session_key"); } catch {}
function clearSessionKey() { sessionActive = false; sessionWallet = ""; try { sessionStorage.removeItem("ownerz_session_key"); localStorage.removeItem("ownerz_wallet_address"); } catch {} }
// Cookie-only browser auth: no API key is ever retained on this page,
  // so there is never a bearer key to replay.
  function authKey() { return ""; }
  function authHeaders(extra) { return { ...(extra || {}) }; }
function sameWallet(a, b) { try { return Boolean(a && b) && BigInt(a) === BigInt(b); } catch { return false; } }
function showSession(data, label) {
  sessionActive = true;
  document.querySelector("#keyBox").hidden = false;
  disconnectButton.hidden = false; trialButton.disabled = false;
  const bal = data.balance_credits ?? data.credits; status.textContent = label + (bal != null ? " Balance: " + bal + " credits." : ""); if (bal != null) document.querySelector("#balanceLabel").textContent = "Balance (" + ownerzNetLabel() + "): " + bal + " credits";
  window.dispatchEvent(new Event("ownerz:session"));
  refreshUsdcPreflight();
}
function showTrialKeyOnce(data, label) {
  // The trial plaintext exists only in this response and the one-time
  // popup; it is never retained for Bearer replay on this page.
  if (data.api_key && typeof window.ownerzShowApiKeyOnce === "function") {
    window.ownerzShowApiKeyOnce(data.api_key, label);
  }
  showSession(data, label);
}
let walletModules = null;
let walletStore = null;
let detectionStartedAt = Date.now();
function walletKey(wallet) { const text = String(wallet?.name || wallet?.id || "").slice(0, 128).toLowerCase(); return text.includes("bramble") ? "bramble" : text; }
function renderWallets(found) {
  const byKey = new Map();
  for (const wallet of (Array.isArray(found) ? found.slice(0, 32) : [])) { const key = walletKey(wallet); if (key && !byKey.has(key)) byKey.set(key, wallet); }
  const previous = wallets[Number(walletSelect.value || 0)];
  wallets = [...ownerzSortWallets([...byKey.values()]), ownerzReadyMobileEntry()];
  walletSelect.innerHTML = "";
  wallets.forEach((wallet, index) => {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = String(wallet.name || wallet.id || ("Wallet " + (index + 1))).slice(0, 128);
    walletSelect.append(option);
  });
  if (previous) { const index = wallets.findIndex((wallet) => walletKey(wallet) === walletKey(previous)); if (index >= 0) walletSelect.value = String(index); }
  if (!flowBusy) { button.disabled = false; button.textContent = sessionActive ? "Wallet session active" : "Connect selected wallet"; }
  if (!flowBusy && !sessionActive) status.textContent = "Detected: " + wallets.map((wallet) => String(wallet.name || wallet.id || "Wallet").slice(0, 64)).join(", ") + ". Click Connect, approve connection, then sign once; your session then lasts 7 days.";
}
async function loadWalletModules() {
  if (walletModules) return walletModules;
  const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error("Wallet modules timed out")), 15000));
  walletModules = await Promise.race([import("/assets/wallet.js?v=0.32.1"), timeout]);
  return walletModules;
}
const injectedWalletCache = new Map();
function directInjectedWallets(InjectedWallet) {
  const found = [];
  const fallbackIcon = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";
  for (const key of Object.getOwnPropertyNames(window)) {
    if (found.length >= 32) break;
    if (!key.startsWith("starknet")) continue;
    const provider = window[key];
    if (!provider || typeof provider !== "object" || typeof provider.request !== "function") continue;
    if (injectedWalletCache.has(key)) { found.push(injectedWalletCache.get(key)); continue; }
    try {
      const bramble = ownerzIsBramble(key, provider) ? ownerzWrapBrambleProvider(provider) : null;
      const wrapped = new InjectedWallet({
        id: bramble ? "bramble" : String(provider.id || key.replace(/^starknet_?/, "") || key).slice(0, 128),
        name: ownerzWalletDisplayName(key, provider),
        version: typeof provider.version === "string" && provider.version.length <= 32 ? provider.version : "1.0.0",
        icon: typeof provider.icon === "string" && provider.icon.length <= 65536 && provider.icon.startsWith("data:image/") ? provider.icon : fallbackIcon,
        request: bramble ? bramble.request : provider.request.bind(provider),
        on: typeof provider.on === "function" ? provider.on.bind(provider) : () => {},
        off: typeof provider.off === "function" ? provider.off.bind(provider) : () => {}
      });
      wrapped.__ownerzRaw = provider;
      if (bramble) wrapped.__ownerzBramble = true;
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
const detectionPoll = setInterval(() => { refreshWallets(); if (wallets.length > 1 || Date.now() - detectionStartedAt > 30000) clearInterval(detectionPoll); }, 700);
window.addEventListener("wallet-standard:register-wallet", () => setTimeout(refreshWallets, 50));
window.addEventListener("starknet#initialized", () => setTimeout(refreshWallets, 50));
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
let trialClaimed = false;
function refreshTrialButton() {
  if (trialClaimed) { trialButton.disabled = true; trialButton.textContent = "Trial claimed (Sepolia)"; return; }
  const mainnet = (() => { try { return localStorage.getItem("ownerz_network_view") === "mainnet"; } catch { return false; } })();
  trialButton.disabled = false;
  trialButton.textContent = mainnet ? "Trial is Sepolia testnet only" : (sessionActive ? "Claim 25 trial credits (Sepolia)" : "Claim trial after wallet");
  trialButton.title = mainnet ? "Trial: Sepolia only. Mainnet starts at 0." : "25 trial credits, Sepolia, once.";
}
trialButton.addEventListener("click", async () => {
  if (trialClaimed) { status.textContent = "Trial already claimed for this wallet account on Sepolia testnet."; return; }
  if (ownerzNetView() === "mainnet") { status.textContent = "Trial is Sepolia only. Switch to TESTNET to claim; mainnet starts at 0. Nothing charged."; status.scrollIntoView({ behavior: "smooth", block: "center" }); return; }
  trialButton.disabled = true;
  try {
    if (!sessionActive) { status.textContent = "Connect and verify your Starknet wallet first, then claim the trial."; return; } status.textContent = "Claiming one-time trial for this wallet account...";
    const token = await freshTurnstileToken();
    const { response, data } = await fetchJson("/api/trial-key", { method: "POST", headers: authHeaders({ "content-type": "application/json" }), body: JSON.stringify({ turnstile_token: token }) });
    if (!response.ok) throw new Error(problem(data, "Trial key failed"));
    trialClaimed = true; trialButton.disabled = true; trialButton.textContent = "Trial claimed (Sepolia)";
    if (data.api_key) showTrialKeyOnce(data, "Trial claimed for this wallet account. Copy the trial key from the popup now."); else status.textContent = "Trial already claimed for this wallet account. Balance: " + data.balance_credits + " credits.";
  } catch (error) { status.textContent = error.message || String(error); }
  finally { refreshTrialButton(); }
});
function ownerzNetView(){try{return localStorage.getItem('ownerz_network_view')==='mainnet'?'mainnet':'sepolia'}catch(e){return 'sepolia'}}
function ownerzNet(){return ownerzNetView()==='mainnet'?'starknet-mainnet':'starknet-sepolia'}
function ownerzChainHex(){return ownerzNetView()==='mainnet'?'0x534e5f4d41494e':'0x534e5f5345504f4c4941'}
function ownerzChainName(){return ownerzNetView()==='mainnet'?'SN_MAIN':'SN_SEPOLIA'}
function ownerzRpc(){return ownerzNetView()==='mainnet'?'https://starknet-rpc.publicnode.com':'https://starknet-sepolia-rpc.publicnode.com'}
function ownerzNetLabel(){return ownerzNetView()==='mainnet'?'Starknet mainnet':'Starknet Sepolia testnet'}
function ownerzShieldPhrase(){return ownerzNetView()==='mainnet'?'on Starknet mainnet':'Sepolia'}
let creditsLabelSeq = 0;
async function refreshCreditsLabel() {
  const label = document.querySelector("#balanceLabel"); if (!label) return;
  const seq = ++creditsLabelSeq; const net = ownerzNet();
  try {
    const { response, data } = await fetchJson("/api/session", { cache: "no-store" });
    if (seq !== creditsLabelSeq || net !== ownerzNet()) return;
    if (!response.ok || !data.authenticated) { label.textContent = ""; return; }
    const bal = data.balances?.[net]?.available_credits ?? (data.network === net ? data.available_credits : null);
    label.textContent = bal != null ? "Balance (" + ownerzNetLabel() + "): " + bal + " credits" : "";
  } catch { if (seq === creditsLabelSeq) label.textContent = ""; }
}
window.addEventListener("ownerz:network", refreshCreditsLabel);
window.addEventListener("ownerz:session", refreshCreditsLabel);
window.addEventListener("ownerz:balance", refreshCreditsLabel);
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
    let wallet = wallets[Number(walletSelect.value || 0)];
    if (!wallet) throw new Error("No wallet selected. Unlock Ready, allow this site in the extension, wait for Detected: Ready, then retry.");
    const starknet = await loadWalletModules();
    if (wallet.__ownerzMobileEntry) {
      setFlowStatus("ready_mobile_connect", stepNo(1) + ": linking Ready mobile in-app browser.");
      wallet = await ownerzConnectReadyMobile(starknet, (text) => { status.textContent = text; });
      diag("ready_mobile_connected", wallet.__ownerzAddress || "");
    }
    window.__ownerzConnectedWallet = wallet;
    let account = connectedAccount;
    if (!account?.address) {
      setFlowStatus("connect_approval", stepNo(1) + ": approve the connection in " + (wallet.name || "your wallet") + ". This approval only connects the site.");
      const provider = new starknet.RpcProvider({ nodeUrl: ownerzRpc() });
      account = await connectResilient(wallet, starknet, provider);
      connectedAccount = account; window.__ownerzConnectedAccount = account;
    } else diag("already_connected", account.address);
    if (!account?.address) throw new Error("Wallet connected without an address. In Ready, allow this site and select an account, then retry.");
    diag("connected", account.address);
    if (!forceSign) {
      // Persistent session: same wallet + live cookie = no signature.
      const { response: sessResponse, data: sess } = await fetchJson("/api/session", {});
      if (sessResponse.ok && sess.authenticated && sameWallet(sess.wallet_address, account.address) && (sess.network||'starknet-sepolia')===ownerzNet()) {
        sessionActive = true; sessionWallet = sess.wallet_address;
        try { localStorage.setItem("ownerz_wallet_address", account.address); } catch {}
        diag("session_restored_no_sign");
        document.querySelector("#keyBox").hidden = false;
        disconnectButton.hidden = false; trialButton.disabled = false;
        if (sess.balance_credits != null) document.querySelector("#balanceLabel").textContent = "Balance (" + ownerzNetLabel() + "): " + sess.balance_credits + " credits";
        status.textContent = "Connected " + account.address.slice(0, 10) + "… · " + sess.balance_credits + " credits. Session restored, no signature needed.";
        window.dispatchEvent(new Event("ownerz:session")); refreshUsdcPreflight();
        return;
      }
    }
    setFlowStatus("chain_check", stepNo(2) + ": connected " + account.address.slice(0, 10) + "... Checking " + ownerzChainName() + "...");
    try {
      const request = wallet.features?.["starknet:walletApi"]?.request?.bind(wallet.features["starknet:walletApi"]);
      if (request) {
        let chainId = await withTimeout(request({ type: "wallet_requestChainId" }), 8000, "Wallet chain check timed out.");
        diag("chain", String(chainId));
        const sepolia = ownerzChainHex();
        if (String(chainId).toLowerCase() !== sepolia && String(chainId) !== ownerzChainName()) {
          setFlowStatus("chain_switch", stepNo(2) + ": approve switching Ready to " + ownerzChainName() + ".");
          await withTimeout(request({ type: "wallet_switchStarknetChain", params: { chainId: sepolia } }), 120000, "Network switch timed out. Switch Ready to " + ownerzChainName() + " manually, then retry.");
          chainId = await request({ type: "wallet_requestChainId" });
          if (String(chainId).toLowerCase() !== sepolia && String(chainId) !== ownerzChainName()) throw new Error("Ready is not on " + ownerzChainName() + ". Switch network in Ready, then retry.");
        }
      }
    } catch (error) { if (/not on SN_/.test(errorText(error))) throw error; diag("chain_check_skipped", errorText(error)); }
    setFlowStatus("challenge", stepNo(3) + ": requesting a five-minute Ownerz challenge...");
    const { response: challengeResponse, data: challenge } = await fetchJson("/api/wallet/challenge", {
      method: "POST", headers: {"content-type":"application/json"},
      body: JSON.stringify({ wallet_address: account.address, network: ownerzNet(), turnstile_token: token })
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
    showSession(issued, "Wallet verified. 7-day session saved. Sign-in created no API key.");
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
    button.textContent = sessionActive ? "Wallet session active" : "Connect selected wallet";
  }
}
window.ownerzStepUp = () => verifyWalletFlow({ forceSign: true });
button.addEventListener("click", () => verifyWalletFlow().catch(() => {}));
window.addEventListener("ownerz:network", () => { connectedAccount = null; window.__ownerzConnectedAccount = null; refreshUsdcPreflight(); });
document.querySelector("#copyDiagnostics")?.addEventListener("click", async () => { await navigator.clipboard.writeText(diagnostics.join("\\n")); status.textContent = "Diagnostics copied. They contain no seed, private key, signature, or API key."; });
disconnectButton.addEventListener("click", async () => {
  try { await fetchJson("/api/session/logout", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); } catch {}
  clearSessionKey();
  connectedAccount = null;
  document.querySelector("#keyBox").hidden = true;
  disconnectButton.hidden = true; trialButton.disabled = true;
  status.textContent = "Disconnected. Session revoked; API key stays valid unless revoked.";
  window.dispatchEvent(new Event("ownerz:session"));
});
// One-click payments, following the STRK20 Wallet API pattern used by
// odinfree/strk20-skills, Erebus, and AVNU private swaps: the dapp describes
// actions, the wallet handles approval/proving/submission, and recovery is
// verify-by-receipt, never repay.
let paymentBusy = false;
let mainnetHelperSet = null;
function showWalletWait(message) { const el = document.querySelector("#walletWait"); if (!el) return; el.innerHTML = ""; const b = document.createElement("b"); b.textContent = "Waiting for your wallet extension. "; el.append(b, message + " No popup? Click the wallet toolbar icon. Keep this tab open."); el.hidden = false; }
function hideWalletWait() { const el = document.querySelector("#walletWait"); if (el) el.hidden = true; }
function setPayBusyUI(busy) { ["#topup", "#privateTopup"].forEach((sel) => { const btn = document.querySelector(sel); if (btn) { btn.disabled = busy; btn.setAttribute("aria-busy", String(busy)); } }); if (!busy) refreshUsdcPreflight(); }
async function refreshPrivateRailNote() {
  const note = document.querySelector("#privateTopupNote"); if (!note) return;
  if (ownerzNetView() !== "mainnet") { mainnetHelperSet = null; note.textContent = "Private STRK20 · Sepolia: shield pack + pool fee first."; return; }
  note.textContent = "Checking private STRK20 mainnet status on-chain...";
  try { const { response, data } = await fetchJson("/api/mainnet/owner-action", {}); if (!response.ok) throw new Error("status unavailable");
    mainnetHelperSet = data.helper_set === true;
    note.textContent = mainnetHelperSet ? "Private STRK20 · mainnet open: shield pack + pool fee first." : "Private STRK20 · mainnet closed until set_helper. Public works.";
  } catch { mainnetHelperSet = null; note.textContent = "Private STRK20 · mainnet status unchecked; closed rail = exact reason, no funds move."; }
}
function selectTopupPack(credits) {
  const select = document.querySelector("#topupCredits"); if (!select || ![100,500,1000,5000].includes(credits)) return false;
  select.value = String(credits); refreshUsdcPreflight();
  const panel = document.querySelector(".pay-panel") || select;
  panel.scrollIntoView({ behavior: "smooth", block: "center" });
  const st = document.querySelector("#topupStatus"); if (st) st.textContent = credits.toLocaleString() + " credits selected. Choose Public or Private below.";
  return true;
}
window.addEventListener("ownerz:topup-pack", (event) => { selectTopupPack(Number(event.detail?.credits)); });
function refreshTopupStatusNote() { const el = document.querySelector("#topupStatus"); if (!el || paymentBusy) return; el.textContent = ownerzNetView() === "mainnet" ? "Mainnet top-up open: real money, caps USD 10 per intent, USD 20 per account per day, USD 200 global per day. Pay only the escrow in your intent. Operated by Exponencial INC SAS." : "Sepolia top-up: test funds only. Pay only the escrow in your intent."; }
window.addEventListener("ownerz:network", () => { refreshPrivateRailNote(); refreshTrialButton(); refreshTopupStatusNote(); });
function packCredits() { const credits = Number(document.querySelector("#topupCredits")?.value); return [100, 500, 1000, 5000].includes(credits) ? credits : 100; }
function packUsdc() { return packCredits() / 100; }
function payCurrency() { return document.querySelector("#topupCurrency")?.value === "STRK" ? "STRK" : "USDC"; }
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
  const config = TOKEN_CONFIG[currency];
  const account = String(address || "").trim();
  if (!config || !/^(0x[0-9a-fA-F]{1,64}|[0-9]{1,76})$/.test(account)) throw new Error("Could not read " + currency + " balance on " + ownerzNetLabel() + ". Reconnect your wallet and refresh.");
  // Token contract comes from the fresh quote for this network/currency.
  // The TOKEN_CONFIG USDC literal is the Sepolia contract and must never
  // be read on mainnet; STRK has the same address on both networks.
  const tokenAddress = (currentQuote && currentQuote.currency === currency && currentQuote.token_address)
    || (currency === "STRK" || ownerzNetView() === "sepolia" ? config.address : null);
  if (!tokenAddress) throw new Error("No fresh " + currency + " quote for " + ownerzNetLabel() + " yet. Refresh and retry.");
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(ownerzRpc(), { method: "POST", headers: { "content-type": "application/json" }, signal: controller.signal, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "starknet_call", params: [{ contract_address: tokenAddress, entry_point_selector: BALANCE_OF_SELECTOR, calldata: [account] }, "latest"] }) });
    const data = await response.json().catch(() => ({}));
    const felt = (value) => { const text = String(value ?? ""); if (!/^(0x[0-9a-fA-F]{1,64}|[0-9]{1,78})$/.test(text)) throw new Error("Could not read " + currency + " balance on " + ownerzNetLabel() + ". Check your connection and refresh."); return BigInt(text); };
    if (!response.ok || data.error || !Array.isArray(data.result) || !data.result.length || data.result.length > 4) throw new Error("Could not read " + currency + " balance on " + ownerzNetLabel() + ". Check your connection and refresh.");
    return felt(data.result[0]) + (felt(data.result[1] ?? "0x0") << 128n);
  } finally { clearTimeout(timer); }
}
async function refreshQuote() {
  const currency = payCurrency(); const credits = packCredits();
  const label = document.querySelector("#quoteLabel");
  try {
    const { response, data } = await fetchJson("/api/topup/quote?credits=" + credits + "&currency=" + currency + "&network=" + ownerzNet());
    if (!response.ok) throw new Error(problem(data, "Quote unavailable"));
    if (!data || typeof data.amount_display !== "string" || !data.amount_display || data.amount_display.length > 64 || !/^[0-9]{1,78}$/.test(String(data.amount_atomic ?? ""))) throw new Error("Quote unavailable");
    currentQuote = data;
    if (label) label.textContent = currency === "STRK" && data.rate
      ? "Quote (" + ownerzNetLabel() + "): " + data.amount_display + " for " + credits + " credits · STRK/USD $" + Number(data.rate.rate_usd).toFixed(4) + " via " + String(data.rate.source || "").slice(0, 64) + (data.rate.stale ? " (cached rate, " + Math.max(1, Math.round((Date.now()/1000 - data.rate.fetched_at)/60)) + " min old, marked stale)" : "") + ", includes 1% buffer, quoted " + new Date(data.rate.fetched_at * 1000).toLocaleTimeString() + "."
      : "Quote (" + ownerzNetLabel() + "): " + data.amount_display + " for " + credits + " credits (~USD estimated).";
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
    if (label) label.textContent = "Wallet: " + formatAtomic(tokenBalanceAtomic, currency) + " " + currency + " " + ownerzChainName();
    const insufficient = needed !== null && tokenBalanceAtomic < needed;
    if (pub) pub.disabled = insufficient || !currentQuote;
    if (warning) {
      warning.hidden = !insufficient;
      warning.textContent = "";
      if (insufficient) {
        const faucetLink = document.createElement("a");
        faucetLink.href = TOKEN_CONFIG[currency].faucet; faucetLink.target = "_blank"; faucetLink.rel = "noopener"; faucetLink.style.color = "var(--accent)"; faucetLink.textContent = TOKEN_CONFIG[currency].faucetLabel;
        if (ownerzNetView() === "mainnet") warning.append("Not enough " + currency + " on Starknet mainnet for this pack: you have " + formatAtomic(tokenBalanceAtomic, currency) + " " + currency + ", need " + currentQuote.amount_display + ". Add real " + currency + " on mainnet, then Refresh balance. Private STRK20 uses your shielded balance instead.");
        else warning.append("Not enough " + currency + " Sepolia for this pack: you have " + formatAtomic(tokenBalanceAtomic, currency) + " " + currency + ", need " + currentQuote.amount_display + ". Get test " + currency + " at the ", faucetLink, ", then Refresh balance. Private STRK20 uses your shielded balance instead.");
      }
    }
    diag("balance_preflight", formatAtomic(tokenBalanceAtomic, currency) + " " + currency);
    return tokenBalanceAtomic;
  } catch (error) { if (label) label.textContent = currency + " balance unavailable on " + ownerzNetLabel(); diag("balance_preflight_error", errorText(error)); return null; }
}
function walletErrorCode(error) { return String(error?.code || error?.error?.code || error?.data?.code || "").slice(0, 128); }
function walletErrorDetail(error) { const code = walletErrorCode(error); const data = error?.data || error?.error?.data; let detail = ""; try { detail = data ? " " + JSON.stringify(data).slice(0, 300) : ""; } catch { detail = ""; } return ((code ? code + " " : "") + errorText(error) + detail).slice(0, 1400); }
function canonicalFeltClient(value) { const text = String(value ?? "").trim(); if (!/^(0x[0-9a-fA-F]{1,64}|[0-9]{1,76})$/.test(text)) throw new Error("invalid felt"); return "0x" + BigInt(text).toString(16); }
function boundedAtomicClient(value) { const text = String(value ?? "").trim(); if (!/^(0x[0-9a-fA-F]{1,64}|[0-9]{1,78})$/.test(text)) throw new Error("Payment amount was malformed; nothing was submitted."); return BigInt(text); }
function humanPayError(error) {
  const text = walletErrorDetail(error); const currency = payCurrency();
  if (/INVALID_REQUEST_PAYLOAD/i.test(text)) return "The wallet rejected the private STRK20 request before submitting anything (INVALID_REQUEST_PAYLOAD). No funds moved and no credits were charged. Use Register in STRK20 pool and Check shielded balance above: you need the pack amount shielded plus 2 STRK shielded for the pool fee, on " + ownerzNetLabel() + ", with Ready/Xverse or Bramble updated. Diagnostics below carry the wallet error code and data, safe to copy.";
  if (/INSUFFICIENT_PRIVATE_BALANCE|insufficient.*(private|shielded)/i.test(text)) return "Not enough shielded " + currency + " in the STRK20 pool for this pack. Shield " + currency + " " + ownerzShieldPhrase() + " in Ready first, wait about 10 blocks for the note to mature, then click Pay private again. No funds moved.";
  if (/NOT_REGISTERED|not registered/i.test(text)) return "This wallet is not registered in the STRK20 pool yet. Click Pay private again and approve the registration request in Ready first. No funds moved.";
  if (/USER_REFUSED|user refused|rejected/i.test(text)) return "You rejected the request in the wallet. Nothing was submitted and no credits were charged.";
  if (/Transfer amount exceeds balance|exceeds balance|insufficient/i.test(text)) return ownerzNetView() === "mainnet"
    ? "Not enough " + currency + " on Starknet mainnet in this wallet for the selected pack. Add real " + currency + " on mainnet, refresh the balance, and click Pay again. No credits were charged."
    : "Not enough " + currency + " Sepolia in this wallet for the selected pack. Get test " + currency + " at " + TOKEN_CONFIG[currency].faucet + ", refresh the balance, and click Pay again. No credits were charged.";
  return text;
}
// Shielded balances are consent-gated in the wallet and are never used as
// a capability probe. Returns a map currency -> atomic balance, or throws
// a coded error the caller must surface; proceeding blind after a failed
// balance read is how a clear NOT_REGISTERED turned into an opaque
// INVALID_REQUEST_PAYLOAD at invoke time.
async function shieldedBalancesAtomic(intent) {
  const connectedWallet = window.__ownerzConnectedWallet;
  if (connectedWallet?.__ownerzMobile && !connectedWallet.__ownerzMobileInApp) throw new Error("STRK20_UNSUPPORTED: " + OWNERZ_READY_MOBILE_STRK20_LABEL);
  if (typeof connectedAccount?.strk20Balances !== "function") throw new Error("STRK20_UNSUPPORTED: this wallet does not expose strk20Balances. Update Ready/Xverse or Bramble and reconnect.");
  // USDC contract is per network: take it from the intent when paying,
  // else from a fresh USDC quote for the selected network. The
  // TOKEN_CONFIG literal is Sepolia USDC and is only a Sepolia fallback.
  let usdcToken = intent && intent.currency === "USDC" ? intent.token_address
    : currentQuote && currentQuote.currency === "USDC" ? currentQuote.token_address : null;
  if (!usdcToken && ownerzNetView() === "mainnet") {
    const { response, data } = await fetchJson("/api/topup/quote?credits=100&currency=USDC&network=" + ownerzNet(), {});
    if (response.ok && data && typeof data.token_address === "string") usdcToken = data.token_address;
  }
  if (!usdcToken) {
    if (ownerzNetView() === "mainnet") throw new Error("Could not resolve the mainnet USDC token from a fresh quote. Refresh and retry; no funds moved.");
    usdcToken = TOKEN_CONFIG.USDC.address;
  }
  const strkToken = intent && intent.currency === "STRK" && intent.token_address ? intent.token_address : TOKEN_CONFIG.STRK.address;
  const tokens = [canonicalFeltClient(usdcToken), canonicalFeltClient(strkToken)];
  const entries = await withTimeout(connectedAccount.strk20Balances(tokens), 120000, "Shielded balance check timed out. Approve the balance read in your wallet, then retry.");
  const byToken = new Map((Array.isArray(entries) ? entries.slice(0, 16) : []).map((e) => [canonicalFeltClient(e?.token), boundedAtomicClient(e?.balance)]));
  return { USDC: byToken.get(tokens[0]) ?? 0n, STRK: byToken.get(tokens[1]) ?? 0n };
}
async function shieldedBalanceAtomic(currency) {
  const balances = await shieldedBalancesAtomic();
  return balances[currency];
}
async function strk20CapabilityCheck() {
  const connectedWallet = window.__ownerzConnectedWallet;
  if (connectedWallet?.__ownerzMobile && !connectedWallet.__ownerzMobileInApp) throw new Error("STRK20_UNSUPPORTED: " + OWNERZ_READY_MOBILE_STRK20_LABEL + " No funds moved.");
  // Capability detection via wallet_supportedWalletApi, never by probing
  // balances. Best-effort: older wallets may not answer, and the invoke
  // path still validates. STRK20 core needs Wallet API >= 0.10.3.
  try {
    const wallet = wallets[Number(walletSelect.value || 0)];
    const request = wallet?.features?.["starknet:walletApi"]?.request?.bind(wallet.features["starknet:walletApi"]);
    if (!request) return;
    const versions = await withTimeout(request({ type: "wallet_supportedWalletApi" }), 8000, "capability check timed out");
    diag("wallet_api_versions", JSON.stringify(Array.isArray(versions) ? versions.slice(0, 16) : []));
    const ok = (Array.isArray(versions) ? versions.slice(0, 16) : []).some((v) => { const p = String(v).split(".").map(Number); return p[0] > 0 || p[1] > 10 || (p[1] === 10 && p[2] >= 3); });
    if (Array.isArray(versions) && versions.length && !ok) throw new Error("STRK20_UNSUPPORTED: wallet reports Wallet API " + versions.slice(0, 16).map((v) => String(v).slice(0, 32)).join(", ") + "; STRK20 needs 0.10.3 or newer. Update Ready/Xverse or Bramble, then click Pay private again. No funds moved.");
  } catch (error) { if (/STRK20_UNSUPPORTED/.test(errorText(error))) throw error; diag("capability_check_skipped", walletErrorDetail(error)); }
}
function refreshPayLabels() {
  const amount = currentQuote?.amount_display || (packUsdc() + " " + payCurrency());
  const render = (payButton, label, detail) => { if (!payButton) return; const small = document.createElement("small"); small.textContent = detail; payButton.textContent = "Pay " + amount + " · " + label; payButton.append(small); };
  render(document.querySelector("#topup"), "Public", "Approve + pay in one wallet transaction");
  render(document.querySelector("#privateTopup"), "Private STRK20", "Shielded balance to escrow, payer hidden");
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
  const amountText = String(intent?.amount_atomic ?? intent?.amount_micro_usdc ?? "").trim();
  if (!/^(0x[0-9a-fA-F]{1,64}|[0-9]{1,78})$/.test(amountText)) throw new Error("Payment intent was malformed; nothing was submitted.");
  const amount = BigInt(amountText);
  const boundedText = (value) => { const text = String(value ?? ""); if (!text || text.length > 128) throw new Error("Payment intent was malformed; nothing was submitted."); return text; };
  const calldata = intent?.checkout_call?.calldata;
  if (amount <= 0n || amount >= (1n << 256n) || !Array.isArray(calldata) || !calldata.length || calldata.length > 64 || calldata.some((part) => (typeof part !== "string" && typeof part !== "number" && typeof part !== "bigint") || String(part).length > 128)) throw new Error("Payment intent was malformed; nothing was submitted.");
  const checkout = boundedText(intent.checkout_contract_address);
  return [
    { contractAddress: boundedText(intent.token_address), entrypoint: "approve", calldata: [checkout, "0x" + (amount & ((1n << 128n) - 1n)).toString(16), "0x" + (amount >> 128n).toString(16)] },
    { contractAddress: checkout, entrypoint: "pay", calldata }
  ];
}
function validPendingPayment(value) { return value && typeof value.intent_id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value.intent_id) && typeof value.tx_hash === "string" && /^0x[0-9a-fA-F]{1,64}$/.test(value.tx_hash) ? { intent_id: value.intent_id, tx_hash: value.tx_hash } : null; }
function savePendingPayment(pending) { const valid = pending ? validPendingPayment(pending) : null; try { valid ? sessionStorage.setItem("ownerz_pending_payment", JSON.stringify(valid)) : sessionStorage.removeItem("ownerz_pending_payment"); } catch {} document.querySelector("#checkPayment").hidden = !valid; }
function pendingPayment() { try { const raw = sessionStorage.getItem("ownerz_pending_payment"); if (!raw || raw.length > 512) return null; return validPendingPayment(JSON.parse(raw)); } catch { return null; } }
async function refreshBalance() {
  if (!authKey() && !sessionActive) return null;
  const { response, data } = await fetchJson("/api/balance", { headers: authHeaders() });
  if (!response.ok) return null;
  const bal = data.available_credits ?? data.balance_credits ?? data.credits;
  if (bal != null) document.querySelector("#balanceLabel").textContent = "Balance (" + ownerzNetLabel() + "): " + bal + " credits";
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
      if (bal != null) document.querySelector("#balanceLabel").textContent = "Balance (" + ownerzNetLabel() + "): " + bal + " credits";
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
  showWalletWait("Connect / verify in the extension, then payment continues automatically.");
  await verifyWalletFlow();
  return Boolean((authKey() || sessionActive) && connectedAccount?.address);
}
async function payOneClick(mode) {
  const topupStatus = document.querySelector("#topupStatus");
  if (paymentBusy) { topupStatus.textContent = "Payment already in progress. Check your wallet for a pending approval; do not click again."; showWalletWait("A payment is already in progress."); return; }
  if (mode === "private" && ownerzNetView() === "mainnet" && mainnetHelperSet === false) { topupStatus.textContent = "Private STRK20 mainnet is still closed: the escrow owner still has to authorize the helper on-chain (set_helper). Public top-up works now. No intent was created and no funds moved."; topupStatus.scrollIntoView({ behavior: "smooth", block: "center" }); return; }
  showWalletWait(mode === "private" ? "Starting the private STRK20 payment." : "Starting the public payment.");
  topupStatus.textContent = "Starting " + (mode === "private" ? "private STRK20" : "public") + " payment...";
  topupStatus.scrollIntoView({ behavior: "smooth", block: "center" });
  const pending = pendingPayment();
  if (pending?.tx_hash) { topupStatus.textContent = "A payment is already submitted. Checking it instead of paying again..."; paymentBusy = true; try { await verifyWithPolling(pending.intent_id, pending.tx_hash, ["Intent created", "Wallet approval", "Submitted", "Verifying on-chain", "Credits added"]); } catch (e) { topupStatus.textContent = errorText(e); } finally { paymentBusy = false; } return; }
  paymentBusy = true; setPayBusyUI(true);
  const steps = ["Creating intent", mode === "private" ? "Approve private payment in wallet" : "Approve payment in wallet", "Submitted", "Verifying on-chain", "Credits added"];
  try {
    if (!(await ensurePaySession())) throw new Error("Wallet verification did not complete. Finish the wallet steps above, then click Pay once.");
    const credits = packCredits();
    const currency = payCurrency();
    const balanceAtomic = await refreshUsdcPreflight();
    if (!currentQuote) throw new Error("No fresh " + currency + " quote. Refresh and click Pay again; nothing was charged.");
    if (mode === "public" && balanceAtomic !== null && balanceAtomic < BigInt(currentQuote.amount_atomic)) throw new Error(ownerzNetView() === "mainnet"
      ? "Not enough " + currency + " on Starknet mainnet: you have " + formatAtomic(balanceAtomic, currency) + " " + currency + ", need " + currentQuote.amount_display + ". Add real " + currency + " on mainnet, then Refresh balance and click Pay again. No intent was charged."
      : "Not enough " + currency + " Sepolia: you have " + formatAtomic(balanceAtomic, currency) + " " + currency + ", need " + currentQuote.amount_display + ". Get test " + currency + " at " + TOKEN_CONFIG[currency].faucet + ", then Refresh balance and click Pay again. No intent was charged.");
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
      if (typeof connectedAccount.execute !== "function") throw new Error("This wallet session cannot execute transactions. Reconnect Ready/Xverse or Bramble, then click Pay.");
      topupStatus.textContent = "Approve in your wallet: one transaction approves " + currency + " and pays the Ownerz escrow contract."; showWalletWait("Approve the public payment in the extension.");
      const submitted = await withTimeout(connectedAccount.execute(buildPublicPayCalls(intent)), 300000, "Wallet approval timed out. Check wallet activity before retrying; do not pay again if a transaction was submitted.");
      txHash = submitted.transaction_hash || submitted.transactionHash || "";
    } else {
      if (typeof connectedAccount.strk20InvokeTransaction !== "function") throw new Error("This wallet does not expose the STRK20 Wallet API. Update Ready/Xverse or Bramble, reconnect, then click Pay private. No funds were sent.");
      await strk20CapabilityCheck();
      // Preflight with consent: shielded pack amount + dust, and shielded
      // STRK for the 2 STRK pool fee the wallet adds as its fee action.
      // A failed read stops here with the real code; never invoke blind.
      let shielded; showWalletWait("Approve the shielded balance read in the extension. This moves no funds."); topupStatus.textContent = "Reading your shielded balance: approve the read in your wallet extension.";
      try { shielded = await shieldedBalancesAtomic(intent); }
      catch (error) {
        diag("shielded_balance_error", walletErrorDetail(error));
        if (/NOT_REGISTERED|not registered/i.test(walletErrorDetail(error))) throw new Error("NOT_REGISTERED: this wallet is not registered in the STRK20 pool yet. Click Register in STRK20 pool above (or Enable private tokens inside Ready), shield the pack amount plus 2 STRK for the pool fee, wait about 10 blocks, then click Pay private again. No funds moved.");
        throw new Error("Could not read shielded balance (" + walletErrorDetail(error) + "). Approve the balance read in your wallet and click Pay private again. No funds moved.");
      }
      diag("shielded_balance", formatAtomic(shielded[currency], currency) + " " + currency + ", " + formatAtomic(shielded.STRK, "STRK") + " STRK for pool fee");
      const requiredAtomic = boundedAtomicClient(intent.shielded_required_atomic || intent.amount_atomic);
      if (shielded[currency] < requiredAtomic) throw new Error("INSUFFICIENT_PRIVATE_BALANCE: shielded balance is " + formatAtomic(shielded[currency], currency) + " " + currency + ", need " + intent.amount_display + " plus 1 atomic unit of open-note dust. Shield " + currency + " " + ownerzShieldPhrase() + " in Ready (Privacy / shield), wait about 10 blocks, then click Pay private again. Public balance does not count for the private rail. No funds moved.");
      const poolFeeAtomic = boundedAtomicClient(intent.pool_fee_strk_atomic || "2000000000000000000");
      const feeCoveredByPack = currency === "STRK" && shielded.STRK >= requiredAtomic + poolFeeAtomic;
      if (currency !== "STRK" && shielded.STRK < poolFeeAtomic) throw new Error("INSUFFICIENT_PRIVATE_BALANCE: the pool fee is 2 STRK from shielded STRK, and your shielded STRK is " + formatAtomic(shielded.STRK, "STRK") + ". Shield at least 2 STRK " + ownerzShieldPhrase() + " in Ready, wait about 10 blocks, then click Pay private again. No funds moved.");
      if (currency === "STRK" && !feeCoveredByPack) throw new Error("INSUFFICIENT_PRIVATE_BALANCE: paying in STRK needs the pack amount plus the 2 STRK pool fee shielded. Shield more STRK " + ownerzShieldPhrase() + " in Ready, wait about 10 blocks, then click Pay private again. No funds moved.");
      // Dry-run first: simulate catches payload-shape mistakes cheaply,
      // before proof generation, with the wallet error code surfaced.
      if (typeof connectedAccount.strk20PrepareInvoke === "function") {
        topupStatus.textContent = "Checking the private payment shape with your wallet (simulate, no proof, no funds)..."; showWalletWait("Approve the shielded balance read / simulation in the extension. This moves no funds.");
        try { await withTimeout(connectedAccount.strk20PrepareInvoke(intent.wallet_api_actions, true), 180000, "STRK20 simulate timed out."); diag("strk20_simulate_ok"); }
        catch (error) { diag("strk20_simulate_error", walletErrorDetail(error)); throw error; }
      }
      topupStatus.textContent = "Approve the private STRK20 payment in your wallet. Proving can take a while; shielded " + currency + " balance is required."; showWalletWait("Approve the private STRK20 payment in the extension. Proving can take a while after approval.");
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
  } finally { paymentBusy = false; hideWalletWait(); setPayBusyUI(false); }
}
document.querySelector("#topup")?.addEventListener("click", () => payOneClick("public"));
refreshPrivateRailNote(); refreshTrialButton(); refreshTopupStatusNote();
try { const wanted = Number(new URLSearchParams(location.search).get("topup")); if ([100,500,1000,5000].includes(wanted)) setTimeout(() => selectTopupPack(wanted), 600); } catch {}
document.querySelector("#privateTopup")?.addEventListener("click", () => payOneClick("private"));
document.querySelector("#strk20Register")?.addEventListener("click", async () => {
  const topupStatus = document.querySelector("#topupStatus");
  try {
    if (!(await ensurePaySession())) throw new Error("Verify your wallet first, then register.");
    if (typeof connectedAccount.strk20InvokeTransaction !== "function") throw new Error("This wallet does not expose the STRK20 Wallet API. Update Ready/Xverse or Bramble and reconnect.");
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
    if (!value.startsWith("/") || value.startsWith("//") || value.length > 512) return "";
    for (let i = 0; i < value.length; i++) { const code = value.charCodeAt(i); if (code <= 32 || code === 34 || code === 39 || code === 60 || code === 62 || code === 92 || code === 96 || code === 127) return ""; }
    return value;
  } catch { return ""; }
}
(function restoreSession() {
  refreshPayLabels();
  const target = returnToPath();
  if (target) {
    const banner = document.createElement("p");
    banner.className = "small";
    const returnLink = document.createElement("a");
    returnLink.href = target; returnLink.style.color = "var(--accent)"; returnLink.textContent = "Return to the app";
    banner.append("You came from the web app. ", returnLink, " any time; your session is shared, no extra login there.");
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
      window.dispatchEvent(new Event("ownerz:session")); refreshUsdcPreflight();
      return;
    }
  }).catch(() => {});
  if (pendingPayment()?.tx_hash) document.querySelector("#checkPayment").hidden = false;
})();
</script>
${footerHtml()}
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
can be revoked at /oauth/revoke (RFC 7009) or from the API key access panel on the website. The client stores the
tokens; nothing secret is pasted into config files.

## Wallet first, then trial

Connect and verify a Starknet wallet first (Sepolia testnet or
mainnet via the network selector; the credential binds that network).
Only that wallet-verified account can claim the one-time trial through
get_trial_key or POST /api/trial-key. The trial adds 25 credits once
per wallet account, with a 25-credit trial-key spending cap and 7-day
trial-key expiry. Initial grants are explicit and Sepolia-only: 100
welcome credits on first wallet verification plus 25 trial credits on
claim, maximum 125 testnet credits. A mainnet balance starts at zero
and is topped up (caps USD 10 per intent, USD 20 per account per day,
USD 200 global per day; operated by Exponencial INC SAS).

## Fallback: legacy API key (scripts and CI)

Connect a Starknet wallet on the Ownerz home page and sign the SNIP-12
challenge (signing in itself creates no API key), then create a key
explicitly in the API key access panel. The created key is scoped,
spend-capped, expiring, shown once in a popup, and revocable. Store it in a secret store or environment variable named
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

A bearer API key can list, revoke, and rotate only itself; rotating
over MCP returns the new plaintext into the agent transcript, so prefer
the website panel. OAuth grants are audience-bound to /mcp, can never
manage API keys, are separate credentials with their own cap, and do
not appear in the API-key list (revoke them from the website panel). Proton mail orders are imported with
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
8. Pricing: 100 credits are priced at 1 USDC for top-ups and shown as ~USD 1 estimated reference; 1 credit ≈ ~USD 0.01. pdf_to_text from ~$0.10, text_to_pdf ~$0.08, redact_pii ~$0.05, summarize ~$0.12, free tools ~$0. Packs 500/5 USDC, 1000/10, 5000/50, custom (mainnet per-intent cap USD 10). Top-ups are paid only to the Ownerz Checkout escrow contract on the intent's network (Sepolia checkout 0x07a61d5eedf531733ec4dee406c2b33b2f27b131d39efc60baee02878b3dff2d; the mainnet intent carries the mainnet checkout, token and calldata), bound by intent hash with release after verified credit or refund after expiry. Never pay a personal wallet; the escrow beneficiary is server-side only and is not published. Mainnet is open, operated by Exponencial INC SAS, caps USD 10 per intent / USD 20 per account per day / USD 200 global per day; private STRK20 on mainnet is open once the escrow owner has authorized the helper on-chain (set_helper), checked live below. Welcome/trial credits are Sepolia-only.
Free zero-cost tools: verify_receipt, clean_metadata, secret_scan, detect_pii, json_validate_repair, jwt_decode, regex_test, text_diff, cron_explain, csv_json_convert, url_safety_check, extract_palette for PNG (size and rate limited). Manual web runner at /app: upload a file or paste text, quote, run with credits, download the result; palette and MP4-to-MP3 run locally in the browser. remove_background, hosted image_resize, ocr_image, transcribe_video, website_screenshot and zor_proxy are metered-provider and Mainnet only, runnable with mainnet credits: Sepolia quote/run reject with tool_unavailable_on_network and no charge (image_resize in the web app is local and free); pdf_to_markdown, markdown_to_pdf, and qr_generate are live on Sepolia and mainnet. Ownerz-key Lumo (private_agent, proton_translate) is mainnet-only and live when configured; bring-your-own-key mode runs on either network. Ownerz Private Brain tools run locally over a user-owned vault; never ask for Proton credentials or claim hosted Drive access.
9. Never claim end-to-end encryption for sandbox tools or total post-quantum security.
`;
