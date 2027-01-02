import { NAVBAR_CSS, footerHtml, navbarHtml } from "./navbar";
import { SITE_TITLE, siteHeadHtml } from "./site-meta";
import { AGENT_PROMPT_CSS, agentPromptHtml, agentPromptJs } from "./agent-prompt";
import { INTRO_CSS, INTRO_JS, introHtml } from "./intro";
import { webCatalog } from "./app-catalog";
import { toolPath } from "./tool-routes";
import { READY_MOBILE_STRK20_LABEL } from "./ready-mobile-client";
import { SIGNING_SHEET_CSS, privatePreflightLadder, shieldedSwapHelperHtml, signingSheetHtml } from "./ux-p0";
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
   testnet credits; on mainnet the one-time trial is 25 credits
   expiring 30 days after the grant, non-metered runs only, and
   purchased credits do not expire), and approves scopes + a spending cap on the consent page.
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
create_paid_file_unlock, list_paid_file_unlocks, list_marketplace,
quote_extend_paid_file_unlock, extend_paid_file_unlock (extend before expiry
+1/+7/+30 days, size x time + listed premium, 90-day cap, original
listed_at/age reputation preserved).
Identity/events: create_soulbound_badge, list_soulbound_badges,
verify_soulbound_badge, check_username, username_registration_challenge, register_username,
resolve_username, list_usernames (private bearer credential, not
soulbound, not delivered via STRK20).
Private channels (E2E, key in URL fragment): create_private_channel,
list_private_channels, extend_private_channel, delete_private_channel,
get_channel_recovery_key, register_channel_recovery_key,
delete_channel_recovery_key, quote_channel_key_envelope,
save_channel_key_envelope, get_channel_key_envelope,
delete_channel_key_envelope. Private chats are wallet-recoverable by
default on the web: the chat secret is sealed client-side to the
account ML-KEM-768 recovery key and stored as ciphertext only
(storage priced size x time, included in creation/save/extend and
deleted with the channel), then reopened on any browser after wallet
sign-in plus one recovery signature. Ownerz cannot read the sealed
key. The full #k= link remains the guest invite; a browser-cached
link is only an optional cache. Files/payments/ephemeral TTL are
creator-enabled at creation and immutable; who paid is visible only
to the link creator.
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
Project Memory (account+network boards at /projects and focused /projects/<project_id>; stable PROJECT-n display id + direct_url for the owner, identifier not a credential, owner sign-in still required; first 256 KB free per account on each network, then size×time storage lots; reads/search/export free; plaintext in Ownerz storage, not end-to-end encrypted, never for secrets):
quote_project_memory, create_project, list_projects, get_project, get_project_board,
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
Free (size/rate limited): verify_receipt, clean_metadata, media_inspect (header-only real-type check + storage quote; capture/edit local at /media-studio, agents have no camera access and instead prepare a unique edit link with create_media_edit_link for the human, completion metadata only), list_expiring_items/quote_extend_item/extend_item (Expiry Center at /expiring: soonest-first account deadlines, metadata only, exact quote before extend; purchased credits do not expire, mainnet trial credits expire 30 days after the grant), secret_scan,
detect_pii, json_validate_repair, jwt_decode, regex_test, text_diff,
cron_explain, csv_json_convert, url_safety_check (developer pack; JWT
decode accepts no key and never verifies signatures, URL check never
fetches), extract_palette, qr_generate,
cert_search (crt.sh via Ownerz proxy), invoice_pdf (8 credits, exact decimal totals, not tax/legal advice), file_reputation (Ownerz Hashlookup, SHA-256 only; unknown does not mean safe), wikipedia_search (Wikipedia via Ownerz proxy, official Wikimedia API, CC BY-SA 4.0 attribution), agent_discovery (ERC-8004 Starknet agents, payment modes), tool_discovery (Ownerz tools registered in the Ownerz Starknet Cairo registry on mainnet and Sepolia, ERC-8257 semantics mapped to Cairo; plus external ERC-8257 EVM registry tools on Base/Ethereum, not verified by Ownerz, not STRK20, not payable here or with Ownerz credits), get_balance.
clean_metadata strips metadata without re-encoding from MP4/MOV/M4A, WebM, MP3, WAV, OGG, FLAC, PDF, JPEG, PNG, WebP, GIF, or text (10 MB max, file_base64).
Manual web runner: / (canonical catalog, tool popup; /app is a legacy alias). Local-only there:
responsive preview, palette, MP4-to-MP3, Ownerz Node.
Everyday tools: local PDF, image, video, audio, and daily tools run free
in the browser at /everyday/<tool_id> (real file type checked from bytes);
hosted everyday converters and lookups are normal free catalog tools;
stored short links, bio pages, polls, forms, and booking pages are quoted
by size x retention (2 credits + 1 per started 16 KB per day) and listed
in Expiry Center at /expiring; gated everyday tools state their gate and
produce no fake result. Individual Media Studio presets (image filter,
crop, convert, watermark, blur region; audio effects, trim, normalize,
WAV; video trim, mute, speed, poster, extract audio, resize) run free
and local at /media-studio?tool=<tool_id>. The home catalog at /#catalog
lists every tool with its direct destination; /app is a legacy alias.

## Networks and marginal cost
Mainnet and Sepolia are open with a functional selector; balances never convert. Mainnet caps: USD 10 intent, USD 20 account-day, USD 200 global-day. Metered-provider tools are mainnet-only; deterministic, capped-free and storage tools run on both networks inside declared caps. Payment links, paid unlocks and private channels bind the credential network. Season 1 remains Sepolia testnet.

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
/skills/ownerz/SKILL.md, /api/openapi.json, /api/catalog, /developers, /platform,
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
are E2E ciphertext-only; wallet recovery seals the chat secret to an
ML-KEM-768 account recovery key whose private key is wrapped under a
deterministic wallet-signature-derived key and unwrapped only in the
browser (classical Starknet signature layer, named honestly). Paid file unlock escrows the wrapped key
(declared, not E2E against Ownerz). Starknet/STRK20 and Proton Drive
remain classical. Never ask for a STRK20 viewing key, Proton password,
seed or private key.
Ownerz Platform + Connect (Starknet Sepolia testnet demo only, gated by PLATFORM_ENABLED): private tools for agents; the PQC-ready Swiss army knife for humans and agents (PQC-ready by layer, not full PQC). One wallet access, many products: build a mini-app inside Ownerz (@ownerz/miniapp SDK, developer preview) or connect your own product via the Platform HTTP API and Ownerz Connect. Console: https://ownerz.naiamstudio.com/platform (signed-out explanation, Sepolia session required, mainnet session explicitly blocked). Third-party products register against a developer wallet account, allowlist exact origins/redirects, get publishable + secret keys (secret shown once, SHA-512 hash + prefix stored, env-var reference only), and connect users via hosted PKCE authorization at /connect/authorize issuing one-hour scoped spend-capped sessions with opaque per-product subjects. Billing developer-pays, user-pays, or hybrid split, quoted first and capped per charge/day/key/session. API: GET /api/platform/health, /api/platform/products (keys, webhook rotate/deliveries, billing operations), POST /api/platform/connect/token, /api/platform/channels, /api/platform/payment-requests, /api/platform/unlocks, storage/entitlements/webhooks under /api/platform/*. Platform billing spends Sepolia testnet credits and never debits a mainnet balance in this phase. Docs: docs/platform/ in the repo; mini-app SDK packages/ownerz-miniapp (preview), server/browser SDK packages are client contracts shipping separately - build against /api/platform/*.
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
  // Cards render client-side from compact JSON: at 138 tools, server-
  // rendered card copy blew the home verbosity ceiling and page weight.
  // Home is the canonical catalog; modal tools open in its overlay workspace.
  const homeCatalogJson = JSON.stringify(homeTools.map((t, i) => ({
    id: t.id, href: toolPath(t.id), family: t.family, title: t.title,
    desc: t.description.length > 46 ? t.description.slice(0, 45).trimEnd() + "…" : t.description,
    price: (t.priceLabel ?? "Quote first").replace("Free (~$0)", "Free").split(" (")[0],
    free: t.trulyFree ? 1 : 0,
    net: t.networks?.length === 1 ? (t.networks[0] === "starknet-mainnet" ? "mainnet" : "sepolia") : "",
    search: `${t.title} ${t.description} ${t.family} ${(t.taskKeywords ?? []).join(" ")}`.toLowerCase(),
    n: String(i + 1).padStart(2, "0"),
  }))).replaceAll("<", "\\u003c");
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
    <div class="home-grid" id="homeToolGrid"></div><noscript><p class="small"><a href="#catalog">Open the full tool catalog</a></p></noscript>
    <p class="small" id="homeCatalogEmpty" hidden>No matches.</p>
  </section>
  <section class="home-wallet" aria-label="Wallet and credits">
    <p class="tag">// Wallet · trial · credits</p>
    <h2 style="font-size:22px;margin:6px 0 4px">Connect once. Run anything.</h2>
    <p class="small"><span data-net-only="sepolia">100 welcome + 25 trial = 125 initial credits.</span><span data-net-only="mainnet">25 trial credits, expiring 30 days after the grant. Purchased credits do not expire.</span></p>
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
        <p class="small" id="privateTopupNote" role="status" aria-live="polite">Private: shield pack + pool fee first. Public balance does not count. Ownerz never reads your shielded balance amount; your wallet checks internally only when you sign.</p>
        ${signingSheetHtml("topup_public")}
        ${signingSheetHtml("topup_private")}
        <div class="preflight-ladder"><strong>Private payment preflight</strong><ol>${privatePreflightLadder().map((rung) => `<li>${rung.replace(/^\d+ · /, "")}</li>`).join("")}</ol><p class="small" id="poolFeeLive" role="status">Pool fee: 2 STRK shielded (last verified on-chain; checking live…)</p></div>
        <details><summary class="small">Private STRK20 prep</summary><p class="small">Register once, shield pack + pool fee in Ready (Privacy), wait ~10 blocks. Amount/timing public; payer hidden. 1 atomic unit returns as open-note dust.</p></details>
        <script>fetch("/api/pool-fee?network="+(localStorage.getItem("ownerz_network_view")==="mainnet"?"starknet-mainnet":"starknet-sepolia")).then(function(r){return r.json()}).then(function(d){var el=document.getElementById("poolFeeLive");if(el)el.textContent="Pool fee: "+d.pool_fee_strk+" STRK shielded · "+(d.source==="live_rpc"?"read live from the pool":"last verified on-chain")+". "+d.note}).catch(function(){})</script>
        <div class="actions">
          <button id="strk20Register" class="secondary" type="button">Register in STRK20 pool</button>
          <span class="small">No shielded balance reveal: quoting is free of it, and your wallet checks internally at signing.</span>
        </div>
        ${shieldedSwapHelperHtml()}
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
  <script>(function(){var tools=${homeCatalogJson};var grid=document.getElementById("homeToolGrid");
  function esc(v){return String(v).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]})}
  grid.innerHTML=tools.map(function(t){return '<a class="home-tool tool-card" href="'+esc(t.href)+'" data-tool-id="'+esc(t.id)+'"'+(t.net?' data-net-only="'+t.net+'"':"")+' data-home-tool data-family="'+esc(t.family)+'" data-free="'+t.free+'" data-search="'+esc(t.search)+'"><span class="home-tool-top"><span>//'+t.n+" · "+esc(t.family.replaceAll("-"," "))+"</span><b>"+esc(t.price)+'</b></span><strong>'+esc(t.title)+'</strong><span class="tool-desc">'+esc(t.desc)+'</span><span class="home-tool-meta"><i>↗</i></span></a>'}).join("");
  var q=document.getElementById("homeToolSearch");q.value=new URLSearchParams(location.search).get("q")||"",cards=[].slice.call(document.querySelectorAll("[data-home-tool]")),count=document.getElementById("homeCatalogCount"),empty=document.getElementById("homeCatalogEmpty"),filter=new URLSearchParams(location.search).get("filter")||"all";var buttons=[].slice.call(document.querySelectorAll("[data-home-filter]"));if(!buttons.some(function(b){return b.dataset.homeFilter===filter}))filter="all";function mark(){buttons.forEach(function(b){b.setAttribute("aria-pressed",b.dataset.homeFilter===filter?"true":"false")})}function apply(){var term=(q.value||"").trim().toLowerCase(),shown=0;cards.forEach(function(c){var ok=(filter==="all"||(filter==="free"?c.dataset.free==="1":c.dataset.family===filter))&&(!term||c.dataset.search.indexOf(term)>=0);c.hidden=!ok;if(ok)shown++});count.textContent=String(shown);empty.hidden=shown!==0}q.addEventListener("input",apply);buttons.forEach(function(b){b.addEventListener("click",function(){filter=b.dataset.homeFilter;var u=new URL(location.href);if(filter==="all")u.searchParams.delete("filter");else u.searchParams.set("filter",filter);u.hash="catalog";history.replaceState(null,"",u);mark();apply()})});mark();apply();
  var overlay=null,frame=null,lastFocus=null;
  function modalTool(id){var t=tools.find(function(x){return x.id===id});return t&&t.href.indexOf("/?tool=")===0}
  function closeOverlay(push){if(!overlay)return;overlay.remove();overlay=null;frame=null;document.body.style.overflow="";if(push!==false){var u=new URL(location.href);u.searchParams.delete("tool");u.searchParams.delete("create");u.hash="catalog";history.pushState(null,"",u)}if(lastFocus&&lastFocus.focus)lastFocus.focus()}
  function openOverlay(id,push){if(!modalTool(id)&&!(id==="private_channels"&&new URLSearchParams(location.search).get("create")==="1"))return false;lastFocus=document.activeElement;if(!overlay){overlay=document.createElement("div");overlay.id="toolOverlay";overlay.setAttribute("role","dialog");overlay.setAttribute("aria-modal","true");overlay.setAttribute("aria-label","Tool workspace");overlay.style.cssText="position:fixed;inset:0;z-index:120;background:rgba(2,4,16,.72);backdrop-filter:blur(8px)";frame=document.createElement("iframe");frame.title="Ownerz tool workspace";frame.style.cssText="width:100%;height:100%;border:0;background:transparent";overlay.appendChild(frame);document.body.appendChild(overlay);document.body.style.overflow="hidden"}var src=new URL("/app",location.origin);src.searchParams.set("embed","1");src.searchParams.set("tool",id);new URLSearchParams(location.search).forEach(function(v,k){if(k!=="tool"&&k!=="embed")src.searchParams.append(k,v)});frame.src=src.pathname+src.search;if(push){var u=new URL(location.href);u.searchParams.set("tool",id);u.hash="catalog";history.pushState(null,"",u)}return true}
  grid.addEventListener("click",function(e){var a=e.target.closest&&e.target.closest("[data-home-tool]");if(!a)return;var id=a.getAttribute("data-tool-id");if(modalTool(id)){e.preventDefault();openOverlay(id,true)}});
  window.addEventListener("message",function(e){if(e.origin===location.origin&&e.data&&e.data.type==="ownerz:close-tool")closeOverlay(true)});
  window.addEventListener("popstate",function(){var id=new URLSearchParams(location.search).get("tool");if(id&&(modalTool(id)||id==="private_channels"))openOverlay(id,false);else closeOverlay(false)});
  document.addEventListener("keydown",function(e){if(e.key==="Escape"&&overlay)closeOverlay(true)});
  var initial=new URLSearchParams(location.search).get("tool");if(initial)openOverlay(initial,false);
  })();</script>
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
<script src="/assets/home.js?v=0.33.7"></script>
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
per wallet account, with a 25-credit trial-key spending cap. On
Sepolia the trial key expires in 7 days and initial grants are 100
welcome credits on first wallet verification plus 25 trial credits on
claim, maximum 125 testnet credits. On mainnet the trial is 25 credits
once per wallet, expiring 30 days after the grant, for non-metered
tool runs only (no metered tools, Ownerz-key Lumo/Translate, storage
objects, or payout). Purchased credits do not expire. Mainnet top-up
caps USD 10 per intent, USD 20 per account per day, USD 200 global
per day; operated by Exponencial INC SAS.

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
8. Pricing: 100 credits are priced at 1 USDC for top-ups and shown as ~USD 1 estimated reference; 1 credit ≈ ~USD 0.01. pdf_to_text from ~$0.10, text_to_pdf ~$0.08, redact_pii ~$0.05, summarize ~$0.12, free tools ~$0. Packs 500/5 USDC, 1000/10, 5000/50, custom (mainnet per-intent cap USD 10). Top-ups are paid only to the Ownerz Checkout escrow contract on the intent's network (Sepolia checkout 0x07a61d5eedf531733ec4dee406c2b33b2f27b131d39efc60baee02878b3dff2d; the mainnet intent carries the mainnet checkout, token and calldata), bound by intent hash with release after verified credit or refund after expiry. Never pay a personal wallet; the escrow beneficiary is server-side only and is not published. Mainnet is open, operated by Exponencial INC SAS, caps USD 10 per intent / USD 20 per account per day / USD 200 global per day; private STRK20 on mainnet is open once the escrow owner has authorized the helper on-chain (set_helper), checked live below. Sepolia welcome/trial is 100 + 25 = 125; mainnet trial is 25 credits expiring 30 days after the grant, non-metered runs only; purchased credits do not expire.
Free zero-cost tools: verify_receipt, clean_metadata, secret_scan, detect_pii, json_validate_repair, jwt_decode, regex_test, text_diff, cron_explain, csv_json_convert, url_safety_check, extract_palette for PNG (size and rate limited). Manual web runner at /app: upload a file or paste text, quote, run with credits, download the result; palette and MP4-to-MP3 run locally in the browser. remove_background, hosted image_resize, ocr_image, transcribe_video, website_screenshot and zor_proxy are metered-provider and Mainnet only, runnable with mainnet credits: Sepolia quote/run reject with tool_unavailable_on_network and no charge (image_resize in the web app is local and free); pdf_to_markdown, markdown_to_pdf, and qr_generate are live on Sepolia and mainnet. Ownerz-key Lumo (private_agent, proton_translate) is mainnet-only and live when configured; bring-your-own-key mode runs on either network. Ownerz Private Brain tools run locally over a user-owned vault; never ask for Proton credentials or claim hosted Drive access.
9. Before marketplace or external-tool purchases, evaluate_buyer_policy with caps/allowlists; check fee_snapshot gross/fee/net. Project journal entries are append-only hash-chained. Butterfly reputation comes only from settled signed receipts. Marketplace listings show original listed_at age badge/reputation; sellers quote_extend_paid_file_unlock then extend_paid_file_unlock before expiry (+1/+7/+30 days, size x time + listed premium).
10. Never claim end-to-end encryption for sandbox tools or total post-quantum security.
`;

