// Manual web runner: one central catalog for every Ownerz tool. The grid,
// filters, and workspace parameters are driven by catalog metadata (the
// same manifests agents see over MCP, plus web-only local tools), so every
// tool shares one card pattern and one workspace: parameters, quote,
// privacy, provider, run, download, and receipt. Hosted tools upload
// plaintext to the Worker (declared, never called end-to-end encrypted);
// local tools run in this tab and never upload the file.

import { seasonProgramEntry, webCatalog } from "./app-catalog";
import { NAVBAR_CSS, footerHtml, navbarHtml } from "./navbar";
import { APP_WALLET_CLIENT_JS } from "./app-wallet-client";
import { PRIVACY_BRIDGE_CLIENT_JS } from "./privacy-bridge-client";
import { DOWNLOAD_CLIENT_JS } from "./download-client";
import { siteHeadHtml } from "./site-meta";
import { AGENT_PROMPT_CSS, agentPromptHtml, agentPromptJs } from "./agent-prompt";
import { INTRO_CSS, INTRO_JS, introHtml } from "./intro";
import { AGENT_CHAT_CSS, AGENT_CHAT_HTML, AGENT_CHAT_JS } from "./private-agent-chat";
import { SIGNING_SHEET_CSS, paymentModeConsequence, privatePreflightLadder, signingSheet, signingSheetHtml } from "./ux-p0";
import { CHANNEL_LINK_STORE_JS } from "./channel-link-store";
import { CHANNEL_RECOVERY_CLIENT_JS } from "./channel-recovery-client";

export function appPage(origin: string): string { return ownerzAppPage(origin, false); }
export function seasonPage(origin: string): string { return ownerzAppPage(origin, true); }
function ownerzAppPage(origin: string, seasonMode: boolean): string {
  const catalogJson = JSON.stringify(seasonMode ? [seasonProgramEntry()] : webCatalog()).replaceAll("<", "\\u003c");
  return `<!doctype html>
<html lang="en">
<head>
${seasonMode ? siteHeadHtml({ page: "Season 1", origin, path: "/season-1", description: "Ownerz Season 1 launch program: points for real use, missions with caps, referrals and Telegram. Loyalty only, no token promise." }) : siteHeadHtml({ page: "App", origin, path: "/app", description: "Run private Ownerz tools directly in your browser: pick a tool, see the quote, pay with credits or run locally, download the result." })}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Orbitron:wght@600;700;800&family=Inter:wght@300;400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
:root{color-scheme:dark;--ink:#eef3ff;--muted:#d2ddf7;--line:#5b70a8;--panel:rgba(8,12,34,.82);--accent:#99b0ff}
*{box-sizing:border-box}[hidden]{display:none!important}html,body{overflow-x:clip}
body{margin:0;font-family:Inter,ui-sans-serif,system-ui,sans-serif;color:var(--ink);background:linear-gradient(90deg,rgba(3,5,20,.94),rgba(5,10,42,.78) 46%,rgba(5,7,22,.35)),linear-gradient(180deg,rgba(5,7,22,.18),rgba(5,7,22,.9) 78%,#02040a),url("/assets/ownerz_cosmic_background.png?v=0.32.25") center top/cover fixed no-repeat #02040a;min-height:100vh}
main{max-width:1120px;margin:auto;padding:28px 20px 64px}
.brand{display:flex;justify-content:space-between;align-items:center;gap:20px;flex-wrap:wrap}
.brand img{width:min(260px,62vw);height:auto}
.nav{display:flex;flex-wrap:wrap;gap:10px 16px}.nav a{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.2em;text-transform:uppercase;color:var(--muted);text-decoration:none;padding:10px 2px}
.tag{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.32em;text-transform:uppercase;color:var(--accent)}
h1,h2,h3{font-family:Orbitron,Inter,sans-serif;text-transform:uppercase}
h1{font-size:clamp(30px,6vw,54px);line-height:1.05;margin:8px 0 14px}
h2{font-size:16px;letter-spacing:.04em;margin:0 0 10px}
h3{font-size:13px;letter-spacing:.04em;margin:0 0 8px}
.hero{padding:20px 0 2px;max-width:860px}.hero p{color:#d2ddf7;line-height:1.5;font-size:16px;margin:6px 0}
.hero h1{font-size:clamp(28px,5vw,42px);margin:4px 0 6px}
.hero-cta{display:flex;flex-wrap:wrap;gap:10px;margin:14px 0 4px}.hero-cta a{display:inline-flex;align-items:center;min-height:48px;padding:12px 20px;border-radius:2px;font-family:"IBM Plex Mono",monospace;font-size:12px;letter-spacing:.12em;text-transform:uppercase;font-weight:700;text-decoration:none;background:#eef3ff;color:#050812}
.hero-cta a.secondary{background:transparent;color:var(--ink);border:1px solid var(--line)}
.hero-details{margin-top:8px;color:#a9b6d9;font-size:13px}.hero-details summary{cursor:pointer;min-height:36px;display:flex;align-items:center;font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#99b0ff}.hero-details p{max-width:64ch}
#workspaceActions{position:sticky;bottom:0;z-index:3;margin:18px -22px -22px;padding:14px 22px calc(14px + env(safe-area-inset-bottom));background:linear-gradient(180deg,rgba(2,4,10,.72),rgba(2,4,10,.94));backdrop-filter:blur(16px) saturate(1.4);border-top:1px solid rgba(112,145,255,.35);border-radius:0 0 18px 18px}
@media(max-width:640px){#workspaceActions{margin:18px -16px -40px;padding:12px 16px calc(12px + env(safe-area-inset-bottom));border-radius:0}}
#quoteNote{margin:14px 0 0;font-size:14px;line-height:1.55;color:#d2ddf7}
#quoteNote .topup-link{display:inline-flex;align-items:center;min-height:44px;margin-left:8px;font-weight:700}
.confirm-summary{border:1px solid rgba(255,196,143,.6);border-radius:2px;padding:12px 14px;margin:12px 0;background:rgba(255,196,143,.08)}
.confirm-summary strong{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:#ffc48f}
.confirm-summary ul{margin:8px 0 0;padding-left:18px;line-height:1.6;font-size:14px;color:#d2ddf7}
details.advanced-params{margin:16px 0 0;border:1px solid rgba(112,145,255,.3);border-radius:2px;padding:0 14px;background:rgba(10,16,48,.32)}
details.advanced-params>summary{display:flex;align-items:center;min-height:48px;cursor:pointer;font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:var(--accent)}
details.advanced-params[open]{padding-bottom:14px}
.mode-consequence{border:1px solid rgba(112,145,255,.35);border-radius:2px;padding:12px 14px;margin:12px 0;font-size:14px;line-height:1.6;color:#d2ddf7;background:rgba(10,16,48,.38)}
.card{background:var(--panel);border:1px solid var(--line);border-radius:2px;padding:22px;backdrop-filter:blur(14px);margin:16px 0}
@media(max-width:760px){main{padding:18px 12px 48px;width:100%}.card{padding:16px}}
label{display:block;font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:var(--muted);margin:16px 0 8px}
select,input,textarea{width:100%;background:#02040a;color:var(--ink);border:1px solid var(--line);border-radius:2px;padding:13px 15px;font-size:16px;min-height:48px;font-family:Inter,sans-serif}
textarea{min-height:150px;resize:vertical}
textarea.code{font-family:"IBM Plex Mono",monospace;font-size:13px;min-height:170px}
button{font-family:"IBM Plex Mono",monospace;text-transform:uppercase;letter-spacing:.14em;font-size:12px;background:#eef3ff;color:#050812;border:0;border-radius:2px;padding:14px 22px;font-weight:700;cursor:pointer;min-height:48px;touch-action:manipulation}
button.secondary{background:transparent;color:var(--ink);border:1px solid var(--line)}
button:disabled{opacity:.5;cursor:not-allowed}
.zor-browser{margin-top:18px;border:1px solid var(--line);border-radius:2px;overflow:hidden;background:#02040a}
.zor-toolbar{display:flex;gap:8px;align-items:center;padding:10px;background:rgba(5,8,18,.55);flex-wrap:wrap}
.zor-toolbar button{padding:10px 14px;min-height:44px}
.zor-toolbar input{flex:1;min-width:160px;width:auto}
.zor-meter{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--accent);padding:8px 12px;border-top:1px solid var(--line)}
.zor-meter.warn{color:#ffc48f}
.zor-frame{width:100%;height:520px;border:0;background:#fff;display:block}
@media(max-width:640px){.zor-frame{height:460px}}
.actions{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:18px 0 0}
@media(max-width:640px){.actions{display:grid;grid-template-columns:1fr}.actions button{width:100%}}
.small{font-size:13px;color:var(--muted);line-height:1.6;overflow-wrap:anywhere}
.status{color:var(--accent);line-height:1.6;overflow-wrap:anywhere}
pre{background:#02040a;border:1px solid #5b70a8;border-radius:2px;padding:14px;overflow:auto;white-space:pre-wrap;word-break:break-word;max-height:420px}
.badge{display:inline-block;border:1px solid rgba(112,145,255,.55);border-radius:2px;padding:4px 11px;font-family:"IBM Plex Mono",monospace;font-size:10px;letter-spacing:.16em;text-transform:uppercase;color:var(--accent);margin:0 6px 6px 0}
.badge.gated{border-color:rgba(255,196,143,.7);color:#ffc48f}
a{color:var(--accent)}
.catalog-tools{display:grid;grid-template-columns:1fr auto;gap:14px;align-items:end}
@media(max-width:760px){.catalog-tools{grid-template-columns:1fr}}
.filters{display:flex;flex-wrap:wrap;gap:8px}
.filters button{padding:10px 16px;min-height:44px;background:transparent;color:var(--muted);border:1px solid var(--line)}
.filters button[aria-pressed="true"]{background:#eef3ff;color:#050812;border-color:#eef3ff}
.tool-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-top:18px;min-width:0}
@media(max-width:900px){.tool-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:430px){.tool-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}}
.tool-card{min-width:0;max-width:100%;overflow:hidden;text-align:left;text-transform:none;letter-spacing:normal;font-family:Inter,sans-serif;font-weight:400;background:rgba(5,7,22,.72);color:var(--ink);border:1px solid var(--line);border-radius:2px;padding:16px;min-height:132px;display:flex;flex-direction:column;gap:7px}
.tool-card:hover{border-color:var(--accent)}
.tool-card[aria-pressed="true"]{border-color:var(--accent);background:rgba(20,34,92,.88);box-shadow:0 0 0 1px var(--accent) inset}
.tool-card .tool-title{font-family:Orbitron,Inter,sans-serif;font-size:13px;text-transform:uppercase;letter-spacing:.03em;line-height:1.35}
.tool-card .tool-desc{font-size:12.5px;color:var(--muted);line-height:1.45;flex:1;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;line-clamp:3;overflow:hidden}
.tool-card .tool-badges{margin-top:2px;display:flex;flex-wrap:wrap;min-width:0}.tool-card .badge{max-width:100%;overflow-wrap:anywhere;white-space:normal}
@media(max-width:640px){.tool-card{padding:11px 12px;min-height:0;gap:5px;border-radius:2px}.tool-card .tool-title{font-size:11.5px;line-height:1.3;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2;overflow:hidden}.tool-card .tool-desc{font-size:11.5px;line-height:1.4;-webkit-line-clamp:2;line-clamp:2}.tool-card .badge{padding:3px 7px;font-size:8.5px;margin:0 4px 4px 0}}
.meta-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:10px;margin:14px 0 4px}.meta-details{grid-column:1/-1}.meta-details summary{cursor:pointer;min-height:36px;display:flex;align-items:center;font-family:"IBM Plex Mono",monospace;font-size:10px;letter-spacing:.16em;text-transform:uppercase;color:var(--accent)}.meta-details .meta{margin-top:8px}
@media(max-width:760px){.meta-grid{grid-template-columns:repeat(2,1fr)}}
.meta{border:1px solid #5b70a8;border-radius:2px;padding:12px 14px;background:rgba(5,7,22,.6)}
.meta span{display:block;font-family:"IBM Plex Mono",monospace;font-size:10px;letter-spacing:.2em;text-transform:uppercase;color:var(--muted);margin-bottom:6px}
.meta strong{font-size:14px;line-height:1.45;overflow-wrap:anywhere}
.param-hint{margin:6px 0 0}
.result-preview{max-width:100%;max-height:420px;border:1px solid var(--line);border-radius:2px;margin:10px 0;background:repeating-conic-gradient(rgba(255,255,255,.14) 0 25%,transparent 0 50%) 0 0/24px 24px}
.swatches{display:grid;grid-template-columns:repeat(auto-fill,minmax(118px,1fr));gap:12px;margin:14px 0}
.swatch{border:1px solid var(--line);border-radius:2px;overflow:hidden;background:#02040a}
.swatch i{display:block;height:64px}.swatch span{display:block;padding:9px 11px;font-family:"IBM Plex Mono",monospace;font-size:12px}
.rp-devices{display:flex;flex-wrap:wrap;gap:8px;margin:6px 0 2px}
.rp-devices label{display:inline-flex;align-items:center;gap:7px;margin:0;border:1px solid var(--line);border-radius:2px;padding:10px 14px;min-height:44px;cursor:pointer;text-transform:none;letter-spacing:.04em;font-size:12px}
.rp-devices input{width:auto;min-height:0;accent-color:#99b0ff}
.rp-stage{display:flex;gap:22px;align-items:flex-start;overflow-x:auto;padding:18px 2px 10px}
.rp-frame{flex:0 0 auto}
.rp-frame-head{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:8px;font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}
.rp-frame-head button{padding:10px 14px;min-height:44px;font-size:10px}
.rp-viewport{position:relative;overflow:hidden;border:1px solid var(--line);border-radius:2px;background:#fff}
.rp-viewport iframe{position:absolute;top:0;left:0;border:0;transform-origin:0 0;background:#fff}
.rp-blocked{position:absolute;inset:0;display:flex;flex-direction:column;gap:10px;align-items:center;justify-content:center;text-align:center;padding:22px;background:#0c1220;color:var(--ink);font-size:14px;line-height:1.55}

.wiki-toolbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;margin:12px 0}
.wiki-toolbar .wiki-actions,.wiki-view-toggle{display:flex;flex-wrap:wrap;gap:8px}
.wiki-toolbar button,.wiki-card-actions button,.wiki-card-actions a{min-height:44px;padding:10px 14px}
.wiki-view-toggle button[aria-pressed="true"]{background:#eef3ff;color:#050812;border-color:#eef3ff}
.wiki-meta{font-size:14px;color:var(--muted);line-height:1.55;margin:8px 0 14px}
.wiki-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
@media(max-width:760px){.wiki-grid{grid-template-columns:1fr}}
.wiki-card{border:1px solid var(--line);border-radius:2px;padding:18px;background:rgba(5,8,18,.58);display:flex;flex-direction:column;gap:10px;min-width:0}
.wiki-card.read{grid-column:1/-1;padding:22px}
.wiki-rank{font-family:"IBM Plex Mono",monospace;font-size:12px;letter-spacing:.16em;text-transform:uppercase;color:var(--accent)}
.wiki-title{font-family:Orbitron,Inter,sans-serif;font-size:20px;line-height:1.3;margin:0;text-transform:none;overflow-wrap:anywhere}
.wiki-title a{color:var(--ink);text-decoration:none}.wiki-title a:hover{text-decoration:underline}
.wiki-extract{font-size:15px;line-height:1.65;color:#d2ddf7;margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
.wiki-url{font-family:"IBM Plex Mono",monospace;font-size:12px;line-height:1.5;overflow-wrap:anywhere}
.wiki-card-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:auto}
.wiki-card-actions a{display:inline-flex;align-items:center;border:1px solid var(--line);border-radius:2px;text-decoration:none;font-family:"IBM Plex Mono",monospace;font-size:12px;letter-spacing:.12em;text-transform:uppercase;font-weight:700}
.wiki-attribution{border-top:1px solid rgba(112,145,255,.35);margin-top:16px;padding-top:12px;font-size:13px;line-height:1.6;color:var(--muted)}

/* Glass navbar + components (Ownerz original site language) */
body{background:linear-gradient(90deg,rgba(3,5,20,.82) 0%,rgba(5,10,42,.55) 46%,rgba(5,7,22,.16) 100%),linear-gradient(180deg,rgba(5,7,22,.10),rgba(5,7,22,.72) 82%,#02040a),url("/assets/ownerz_cosmic_background.png?v=0.32.25") center top/cover fixed no-repeat #02040a}
header.brand{position:sticky;top:10px;z-index:60;padding:10px 16px;border:1px solid rgba(112,145,255,.38);border-radius:2px;background:linear-gradient(145deg,rgba(5,8,18,.52),rgba(2,4,10,.42));backdrop-filter:blur(18px) saturate(1.5);-webkit-backdrop-filter:blur(18px) saturate(1.5);box-shadow:0 18px 50px rgba(0,0,0,.35),inset 0 1px 0 rgba(238,243,255,.16)}
header.brand img{width:min(180px,42vw)}
.nav a{border-radius:2px;padding:9px 12px;transition:background .2s,color .2s,border-color .2s;border:1px solid transparent}
.nav a:hover{color:#fff;background:rgba(112,145,255,.14);border-color:rgba(112,145,255,.35)}
.card,.wallet-panel,.pay-panel,.announcement{background:linear-gradient(145deg,rgba(5,8,18,.48),rgba(2,4,10,.40));border-color:rgba(112,145,255,.30);backdrop-filter:blur(16px) saturate(1.45);-webkit-backdrop-filter:blur(16px) saturate(1.45);box-shadow:0 22px 60px rgba(0,0,0,.30),inset 0 1px 0 rgba(238,243,255,.12);transition:border-color .2s,transform .2s,background .2s}
.card:hover{border-color:rgba(112,145,255,.55);transform:translateY(-2px)}
select,input,textarea,code,pre{background:rgba(4,7,26,.55)!important;backdrop-filter:blur(10px)}
button{transition:transform .15s,box-shadow .15s,background .15s}button:hover:not(:disabled){transform:translateY(-1px);box-shadow:0 10px 28px rgba(112,145,255,.25)}
button.secondary{background:rgba(10,16,48,.38);backdrop-filter:blur(10px)}button.secondary:hover{background:rgba(112,145,255,.16)}
@media(max-width:640px){header.brand{top:8px;flex-direction:row;align-items:center;flex-wrap:nowrap;padding:8px 12px;border-radius:2px}header.brand img{width:118px}.nav{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch;margin-left:auto}.nav::-webkit-scrollbar{display:none}.nav a{white-space:nowrap;padding:8px 9px;font-size:10px}}

.tool-card,.meta,.swatch{background:linear-gradient(145deg,rgba(5,8,18,.46),rgba(2,4,10,.38));border-color:rgba(112,145,255,.28);backdrop-filter:blur(14px) saturate(1.4);-webkit-backdrop-filter:blur(14px) saturate(1.4);transition:border-color .2s,transform .2s,background .2s}
.tool-card:hover{transform:translateY(-2px);border-color:rgba(112,145,255,.6)}
.tool-card[aria-pressed="true"]{background:linear-gradient(145deg,rgba(28,44,110,.62),rgba(10,16,52,.52))}
.filters button,.badge,.rp-devices label{background:rgba(10,16,48,.38);backdrop-filter:blur(10px)}
.rp-blocked{background:rgba(8,14,44,.78);backdrop-filter:blur(12px)}
.modal-backdrop{position:fixed;inset:0;z-index:90;background:rgba(2,4,16,.66);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px)}
#workspace{position:fixed;z-index:91;top:50%;left:50%;transform:translate(-50%,-50%);width:min(920px,calc(100vw - 32px));max-height:calc(100dvh - 40px);overflow-y:auto;overscroll-behavior:contain;margin:0;box-shadow:0 34px 90px rgba(0,0,0,.55)}
#workspace .rp-stage{overflow-x:auto;max-width:100%}
.modal-close{position:sticky;top:0;float:right;z-index:2;width:44px;height:44px;min-height:44px;padding:0;border-radius:50%;font-size:18px;line-height:1}
body.modal-open{overflow:hidden}
@media(max-width:640px){#workspace{top:0;left:0;transform:none;width:100vw;height:100dvh;max-height:100dvh;border-radius:0;padding:18px 16px 40px}}
${seasonMode ? "#workspace{position:static;transform:none;width:auto;max-height:none;overflow:visible;margin:16px 0}.modal-close{display:none}body.modal-open{overflow:auto}" : ""}
${NAVBAR_CSS}
${AGENT_PROMPT_CSS}
${INTRO_CSS}
${AGENT_CHAT_CSS}
${SIGNING_SHEET_CSS}
</style>
</head>
<body>
<main>
  ${navbarHtml(seasonMode ? "/season-1" : "/app")}
  ${seasonMode ? `<section class="hero">
    <p class="tag">// Season 1 · Sepolia</p>
    <h1>Season 1 points.</h1>
    <p>Points for real use. Loyalty only, no token promise.</p>
    <div class="hero-cta"><a href="#workspace">Open missions</a><a class="secondary" href="/app">Browse tools</a></div>
  </section>` : `<section class="hero">
    <p class="tag">// Private tools · Mainnet + Sepolia</p>
    <h1>Run the tools yourself.</h1>
    <p>Free tools run free. Paid tools quote exact credits (~USD estimated) before you run.</p>
    <div class="hero-cta"><a href="#catalog">Browse tools</a><a class="secondary" href="/?filter=free#catalog">Free tools</a><a class="secondary" href="#connect-agent-app">Connect agent</a></div>
    <details class="hero-details"><summary>Network &amp; pricing</summary><p class="small">Sepolia = testnet. Mainnet = real money. ~ = ~USD estimated; exact token amount before signing. <a href="/pricing">Pricing</a></p></details>
  </section>`}

  <section class="card" aria-label="Tool catalog" id="catalog"${seasonMode ? " hidden" : ""}>
    <h2>Tools</h2>
    <div class="catalog-tools">
      <div>
        <label for="toolSearch" style="margin-top:0">Search tools</label>
        <input id="toolSearch" type="search" placeholder="pdf, palette, responsive, private..." autocomplete="off">
      </div>
      <div class="filters" role="group" aria-label="Filter tools" id="toolFilters">
        <button type="button" data-filter="all" aria-pressed="true">All</button>
        <button type="button" data-filter="free" aria-pressed="false">Free</button>
        <button type="button" data-filter="paid" aria-pressed="false">Paid</button>
        <button type="button" data-filter="local" aria-pressed="false">Local</button>
        <button type="button" data-filter="hosted" aria-pressed="false">Hosted</button>
      </div>
    </div>
    <p class="small" id="catalogCount" role="status" aria-live="polite"></p>
    <div class="tool-grid" id="toolGrid"></div>
    <p class="small" id="catalogEmpty" hidden>No matches.</p>
  </section>

  <section class="card" aria-label="Account">
    <h2>Account</h2>
    <p class="small" id="accountStatus">Checking this browser session...</p>
    <div id="memoryWarnings" hidden></div>
    <div class="actions">
      <select id="walletSelect" aria-label="Choose Starknet wallet" style="width:auto;flex:1 1 180px"><option value="">Detecting wallets...</option></select>
      <button id="connectWallet" type="button">Connect wallet</button>
      <a href="/?returnTo=/app"><button type="button" class="secondary">Add credits</button></a>
      <button id="refreshBalance" class="secondary" type="button">Refresh balance</button>
      <button id="disconnectWallet" class="secondary" type="button" hidden>Disconnect</button>
    </div>
    <p class="small">7-day session, shared with home. Local tools need no account. 100 welcome + 25 trial = 125 initial credits, Sepolia only; mainnet starts at 0. Operated by Exponencial INC SAS.</p>
    ${signingSheetHtml("session")}
    <details class="advanced-params"><summary>Use an API key instead</summary>
    <label for="apiKeyInput">Ownerz API key (tab memory only, never stored)</label>
    <input id="apiKeyInput" type="password" autocomplete="off" placeholder="ownerz_...">
    <div class="actions"><button id="useKey" class="secondary" type="button">Use this key</button></div></details>
  </section>

  <div class="modal-backdrop" id="modalBackdrop" hidden></div>
  <section class="card" aria-label="${seasonMode ? "Season 1 program" : "Tool workspace"}" id="workspace" ${seasonMode ? "" : 'role="dialog" aria-modal="true"'} aria-labelledby="workspaceTitle" hidden>
    <button class="modal-close secondary" id="modalClose" type="button" aria-label="Close tool">×</button>
    <p class="tag" id="workspaceFamily">${seasonMode ? "// Launch program" : "// Tool"}</p>
    <h2 id="workspaceTitle" style="font-size:22px;margin-top:6px">Choose a tool</h2>
    <p class="small" id="workspaceDescription"></p>
    <div id="workspaceBadges"></div>
    ${AGENT_CHAT_HTML}
    <div class="meta-grid" id="metaGrid">
      <div class="meta"><span>Quote</span><strong id="metaQuote">—</strong></div>
      <div class="meta"><span>Privacy</span><strong id="metaPrivacy">—</strong></div>
      <details class="meta-details"><summary>Provider &amp; retention</summary>
      <div class="meta"><span>Provider</span><strong id="metaProvider">—</strong></div>
      <div class="meta"><span>Retention</span><strong id="metaRetention">—</strong></div>
      </details>
    </div>
    <form id="paramForm" novalidate><div id="paramFields"></div></form>
    <div class="mode-consequence" id="modeConsequence" hidden></div>
    <div class="preflight-ladder" id="preflightBox" hidden></div>
    <div class="confirm-summary" id="confirmSummary" hidden></div>
    <p id="quoteNote" role="status" aria-live="polite"></p>
    <div class="zor-browser" id="zorBrowser" hidden>
      <div class="zor-toolbar">
        <button id="zorBack" class="secondary" type="button" aria-label="Back">←</button>
        <button id="zorForward" class="secondary" type="button" aria-label="Forward">→</button>
        <button id="zorReload" class="secondary" type="button">Reload</button>
        <input id="zorAddress" type="url" inputmode="url" autocomplete="off" placeholder="example.com" aria-label="Address">
        <button id="zorGo" type="button">Go</button>
      </div>
      <div class="zor-meter" id="zorMeter">ZOR: buy a time pack. Scripts/forms off in proxied view.</div>
      <iframe class="zor-frame" id="zorFrame" title="ZOR proxied browser" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe>
    </div>
    <div class="actions" id="workspaceActions">
      <button id="quoteButton" class="secondary" type="button">See quote</button>
      <button id="runButton" type="button">Run tool</button>
      <button id="rpRotate" class="secondary" type="button" hidden>Rotate phones/tablet</button>
      <button id="rpReload" class="secondary" type="button" hidden>Reload all</button>
      <button id="rpOpen" class="secondary" type="button" hidden>Open full site</button>
      <button id="panelList" class="secondary" type="button" hidden>List mine</button>
      <button id="zorExtend" class="secondary" type="button" hidden>Extend +10 min · 12 credits</button>
      <button id="memoryExtend" class="secondary" type="button" hidden>Extend expiring memories +30 days</button>
    </div>
    <p class="status" id="runStatus" role="status" aria-live="polite"></p>

    <div id="resultSection">
    <h3 style="margin-top:26px">Result</h3>
    <p class="small" id="resultEmpty">Result + signed receipt here. Hosted: encrypted 1 hour. Local: no upload, no charge.</p>
    <div id="resultBox" hidden>
      <div class="swatches" id="swatches" hidden></div>
      <img class="result-preview" id="resultPreview" alt="Result preview" hidden>
      <div class="rp-stage" id="rpStage" hidden></div>
      <div id="panelQr" hidden style="background:#fff;border-radius:2px;padding:12px;width:fit-content;margin:12px auto"></div>
      <div id="wikipediaResult" hidden>
        <div class="wiki-toolbar">
          <div class="wiki-actions">
            <button id="wikipediaBack" class="secondary" type="button" hidden>← Back</button>
            <button id="wikipediaRefine" class="secondary" type="button">Refine search</button>
          </div>
          <div class="wiki-view-toggle" role="group" aria-label="Wikipedia result view">
            <button id="wikipediaHumanView" class="secondary" type="button" aria-pressed="true">Human</button>
            <button id="wikipediaJsonView" class="secondary" type="button" aria-pressed="false">JSON · agents</button>
          </div>
        </div>
        <div id="wikipediaHuman"></div>
      </div>
      <pre id="resultText"></pre>
      <div class="actions">
        <button id="downloadButton" type="button" hidden>Download result</button>
        <span id="downloadMount"></span>
        <button id="copyButton" class="secondary" type="button" hidden>Copy result</button>
      </div>
      <p class="small" id="receiptInfo"></p>
      <details><summary class="small">Signed receipt (JSON)</summary><pre id="receiptJson"></pre></details>
    </div>
    </div>
  </section>

  <section class="card" id="connect-agent-app"${seasonMode ? " hidden" : ""}>
    ${agentPromptHtml("app")}
    <p class="small"><strong>Honest privacy:</strong> hosted = plaintext ephemerally in Worker memory, not stored, result encrypted 1 hour — not E2E. <strong>Local</strong> = stays in this tab. Private payment: STRK20 on home.</p>
    <p class="small">MCP <code>${origin}/mcp</code> · HTTP <code>/api/run</code> · <a href="/api/catalog">Catalog</a> · <a href="/llms.txt">/llms.txt</a></p>
  </section>
</main>
<script>${CHANNEL_LINK_STORE_JS}</script>
<script>${CHANNEL_RECOVERY_CLIENT_JS}</script>
<script>${agentPromptJs("app")}
const TOOLS = ${catalogJson};
const SEASON_MODE = ${seasonMode ? "true" : "false"};
const MEDIA_TOOL_IDS = ["image_filter","image_crop","image_resize_compress","image_convert","image_watermark","image_blur_region","audio_effects","audio_trim","audio_normalize","audio_convert_wav","video_trim","video_mute","video_speed","video_poster","video_extract_audio","video_resize_compress"];
const UX_COPY = ${JSON.stringify({ ladder: privatePreflightLadder(), consequences: { public: paymentModeConsequence("public"), private: paymentModeConsequence("private"), both: paymentModeConsequence("both") }, signing: { payment: signingSheet("payment"), gate: signingSheet("gate") } }).replaceAll("<", "\\u003c")};
const $ = (id) => document.querySelector(id);
const PRIVACY_LABELS = { sandbox: "Hosted · ephemeral plaintext", local: "Local · no upload", processor: "Processor · declared", account: "Account only" };
const PROVIDER_LABELS = { ownerz: "Ownerz Worker", "cloudflare-images": "Cloudflare Images", "ownerz-local-agent": "Your local agent", "your-browser": "Your browser", "proton-lumo": "Proton Lumo (your key, local agent)" };
const RETENTION_LABELS = { encrypted_until_expiry: "Result encrypted · 1 hour", none: "None", user_owned: "User-owned vault", account_record: "Link record on your account", ciphertext_until_expiry: "Ciphertext only · until expiry" };
let activeFilter = "all";
let searchQuery = new URLSearchParams(window.location.search).get("q") || "";
let selectedId = null;
const paramValues = {};
const paramFiles = {};
let download = null;
let copyOverride = null;
let previewObjectUrl = null;
// Cross-tool isolation: every async operation captures a scope
// (tool id + workspace epoch). Selecting another tool or closing the
// modal bumps the epoch, so a late completion, timer tick, or error
// from the previous tool can never write status/result into the tool
// now on screen (the ZOR-expired-message-in-payment-links bug).
let workspaceEpoch = 0;
function captureScope(toolId) { return { toolId: toolId || selectedId, epoch: workspaceEpoch }; }
function isCurrentScope(scope) {
  return !scope || (modalOpen && scope.epoch === workspaceEpoch && scope.toolId === selectedId);
}
function toolById(id) { return TOOLS.find((tool) => tool.id === id); }
function escHtml(value) { return String(value == null ? "" : value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function currentTool() { return toolById(selectedId); }
function priceBadge(tool) {
  if (tool.trulyFree) return "Free";
  if (tool.network_badge && tool.network_badge.includes("Mainnet only") && tool.id !== "image_resize") return "Mainnet only · from " + tool.baseCredits + " credits";
  if (tool.baseCredits === 0) return "No Ownerz credits";
  return "from " + tool.baseCredits + " credits (~$" + (tool.baseCredits / 100).toFixed(2) + ")";
}
function badgesHtml(tool) {
  let html = '<span class="badge">' + priceBadge(tool) + "</span>";
  html += '<span class="badge">' + (tool.execution === "local" ? "Local" : "Hosted") + "</span>";
  if (tool.availability === "gated") html += '<span class="badge gated">Gated</span>';
  if (tool.network_badge) html += '<span class="badge gated">' + escHtml(tool.network_badge) + "</span>";
  return html;
}
function networkViewName() { try { return localStorage.getItem("ownerz_network_view") === "mainnet" ? "starknet-mainnet" : "starknet-sepolia"; } catch { return "starknet-sepolia"; } }
function matchesFilter(tool) {
  if (Array.isArray(tool.networks) && tool.networks.length && !tool.networks.includes(networkViewName())) return false;
  if (activeFilter === "free") return tool.trulyFree === true;
  if (activeFilter === "paid") return tool.trulyFree !== true;
  if (activeFilter === "local") return tool.execution === "local";
  if (activeFilter === "hosted") return tool.execution !== "local";
  return true;
}
function matchesSearch(tool) {
  const terms = searchQuery.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (!terms.length) return true;
  const haystack = (tool.id + " " + tool.family + " " + tool.title + " " + tool.description + " " + tool.taskKeywords.join(" ")).toLowerCase();
  return terms.every((term) => haystack.includes(term));
}
function renderCatalog() {
  const grid = $("#toolGrid");
  grid.innerHTML = "";
  const visible = TOOLS.filter((tool) => matchesFilter(tool) && matchesSearch(tool));
  for (const tool of visible) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "tool-card";
    card.dataset.toolId = tool.id;
    card.setAttribute("aria-pressed", tool.id === selectedId ? "true" : "false");
    card.innerHTML = '<span class="tool-title"></span><span class="tool-desc"></span><span class="tool-badges">' + badgesHtml(tool) + "</span>";
    card.querySelector(".tool-title").textContent = tool.title;
    card.querySelector(".tool-desc").textContent = tool.description.length > 62 ? tool.description.slice(0, 61).trimEnd() + "…" : tool.description;
    card.addEventListener("click", () => selectTool(tool.id, true));
    grid.append(card);
  }
  $("#catalogEmpty").hidden = visible.length > 0;
  $("#catalogCount").textContent = visible.length + " of " + TOOLS.length + " tools";
}
$("#toolSearch").value = searchQuery;
$("#toolSearch").addEventListener("input", (event) => { searchQuery = event.target.value; renderCatalog(); });
$("#toolFilters").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-filter]");
  if (!button) return;
  activeFilter = button.dataset.filter;
  for (const item of document.querySelectorAll("#toolFilters button")) item.setAttribute("aria-pressed", item === button ? "true" : "false");
  renderCatalog();
});
function saveParamValues() {
  const tool = currentTool();
  if (!tool) return;
  const values = paramValues[tool.id] || {};
  for (const param of tool.params) {
    const field = document.querySelector("#param-" + param.name);
    if (!field) continue;
    if (param.type === "file") {
      if (field.files && field.files[0]) paramFiles[tool.id + ":" + param.name] = field.files[0];
    } else if (param.name === "lumo_api_key") {
      // Session keys are never kept in paramValues across tool switches.
      delete values[param.name];
    } else if (param.type === "devices") {
      values[param.name] = RP_DEVICES.filter((d) => d.on).map((d) => d.id);
    } else {
      values[param.name] = field.value;
    }
  }
  paramValues[tool.id] = values;
}
function paramFieldHtml(tool, param) {
  const value = (paramValues[tool.id] || {})[param.name] ?? param.defaultValue ?? "";
  const label = param.label + (param.optional ? " (optional)" : "");
  let field = "";
  if (param.type === "file") {
    const kept = paramFiles[tool.id + ":" + param.name];
    field = '<input id="param-' + param.name + '" type="file" accept="' + (param.accept || "") + '">'
      + (kept ? '<p class="small param-hint">Selected earlier: ' + escHtml(kept.name) + " (kept while you browse tools)</p>" : "");
  } else if (param.type === "text" || param.type === "code") {
    field = '<textarea id="param-' + param.name + '"' + (param.type === "code" ? ' class="code" spellcheck="false"' : "")
      + ' placeholder="' + (param.placeholder || "") + '"></textarea>';
  } else if (param.type === "select") {
    field = '<select id="param-' + param.name + '">'
      + param.options.map((option) => '<option value="' + option.value + '">' + option.label + "</option>").join("") + "</select>";
  } else if (param.type === "devices") {
    field = '<div class="rp-devices" id="param-devices" role="group" aria-label="Device widths"></div>';
  } else {
    const inputType = param.type === "url" ? "url" : param.type === "number" ? "number" : param.type === "password" ? "password" : "text";
    field = '<input id="param-' + param.name + '" type="' + inputType + '"'
      + (param.type === "url" ? ' inputmode="url" autocomplete="off"' : "")
      + (param.type === "password" ? ' autocomplete="new-password"' : "")
      + (param.type === "number" ? ' inputmode="decimal" min="' + (param.min ?? 0) + '"'
        + (param.max != null ? ' max="' + param.max + '"' : "")
        + ' step="' + (param.step ?? 1) + '"' : "")
      + ' placeholder="' + (param.placeholder || "") + '">';
  }
  return '<div data-param-wrap="' + param.name + '"><label data-param-label for="param-' + param.name + '">' + label + "</label>" + field
    + (param.hint ? '<p class="small param-hint">' + param.hint + "</p>" : "") + "</div>";
}
function updateConditionalParams() {
  const tool = currentTool();
  if (!tool) return;
  for (const param of tool.params) {
    const wrap = document.querySelector('[data-param-wrap="' + param.name + '"]');
    if (!wrap) continue;
    const field = document.querySelector("#param-" + param.name);
    if (param.showWhen) {
      const control = document.querySelector("#param-" + param.showWhen.param);
      const visible = !!control && (param.showWhen.equalsAny
        ? param.showWhen.equalsAny.includes(control.value)
        : param.showWhen.notEquals !== undefined
          ? control.value !== param.showWhen.notEquals
          : control.value === param.showWhen.equals);
      wrap.hidden = !visible;
      if (field && "disabled" in field) field.disabled = !visible;
      if (field && "required" in field) {
        field.required = visible && !param.optional;
        field.setAttribute("aria-required", String(field.required));
      }
    }
    if (param.labelByValue) {
      const control = document.querySelector("#param-" + param.labelByValue.param);
      const next = control ? param.labelByValue.labels[control.value] : null;
      const labelEl = wrap.querySelector("[data-param-label]");
      if (next && labelEl) labelEl.textContent = next + (param.optional ? " (optional)" : "");
    }
  }
}
function renderWorkspace() {
  const tool = currentTool();
  if (!tool) return;
  $("#workspaceFamily").textContent = "// " + tool.family.replaceAll("-", " ") + " · " + tool.id;
  $("#workspaceTitle").textContent = tool.title;
  $("#workspaceDescription").textContent = tool.description;
  $("#workspaceBadges").innerHTML = (tool.availability === "gated" ? '<span class="badge gated">Gated</span>' : "") + (tool.network_badge ? '<span class="badge gated">' + escHtml(tool.network_badge) + "</span>" : "");
  $("#metaQuote").textContent = tool.baseCredits === 0
    ? "Free (~$0)"
    : "from " + tool.baseCredits + " credits" + (tool.variableCredits ? " + " + tool.variableCredits + " / " + tool.variableUnit : "");
  $("#metaPrivacy").textContent = PRIVACY_LABELS[tool.privacyLevel] || tool.privacyLevel;
  $("#metaProvider").textContent = PROVIDER_LABELS[tool.provider] || tool.provider;
  $("#metaRetention").textContent = RETENTION_LABELS[tool.retention] || tool.retention;
  const basicParams = tool.params.filter((param) => !param.advanced);
  const advancedParams = tool.params.filter((param) => param.advanced);
  $("#paramFields").innerHTML = tool.params.length
    ? basicParams.map((param) => paramFieldHtml(tool, param)).join("")
      + (advancedParams.length
        ? '<details class="advanced-params" id="advancedParams"><summary>More options — immutable after creation</summary>'
          + advancedParams.map((param) => paramFieldHtml(tool, param)).join("") + "</details>"
        : "")
    : '<p class="small">No parameters.</p>';
  for (const param of tool.params) {
    if (param.type === "devices") { renderDeviceChoices(); continue; }
    if (param.type === "file") continue;
    const field = document.querySelector("#param-" + param.name);
    const value = (paramValues[tool.id] || {})[param.name] ?? param.defaultValue ?? "";
    if (field) field.value = value;
  }
  updateConditionalParams();
  const isResponsive = tool.id === "responsive_preview";
  $("#rpRotate").hidden = !isResponsive;
  $("#rpReload").hidden = !isResponsive;
  $("#rpOpen").hidden = !isResponsive;
  $("#panelList").hidden = tool.runMode !== "panel" || tool.id === "proton_translate";
  $("#zorExtend").hidden = !(tool.id === "zor_proxy" && zorSession.token);
  $("#zorBrowser").hidden = tool.id !== "zor_proxy";
  $("#panelList").textContent = tool.id === "payment_links" ? "List my links" : tool.id === "hosted_memory" ? "List my memories" : tool.id === "private_channels" ? "List my channels" : tool.id === "paid_file_unlock" ? "List my file unlocks" : tool.id === "usernames" ? "List my usernames" : tool.id === "privacy_bridge" ? "My bridge intents" : tool.id === "season_1" ? "My points history" : "List my badges";
  $("#memoryExtend").hidden = tool.id !== "hosted_memory";
  $("#quoteButton").textContent = "Exact quote";
  $("#runStatus").textContent = "";
  resetResult();
  agentChatToggle(tool);
  resetQuoteGate(tool);
  renderModeConsequence(tool);
  renderPreflight(tool);
}
function resetResult() {
  download = null;
  copyOverride = null;
  if (previewObjectUrl) { URL.revokeObjectURL(previewObjectUrl); previewObjectUrl = null; }
  $("#downloadButton").hidden = true;
  $("#downloadMount").innerHTML = "";
  $("#copyButton").hidden = true;
  $("#copyButton").textContent = "Copy result";
  $("#resultText").hidden = false;
  $("#resultEmpty").hidden = false;
  $("#resultBox").hidden = true;
  $("#swatches").hidden = true;
  $("#swatches").innerHTML = "";
  $("#resultPreview").hidden = true;
  $("#resultPreview").removeAttribute("src");
  $("#resultText").textContent = "";
  $("#receiptInfo").textContent = "";
  $("#receiptJson").textContent = "";
  $("#rpStage").hidden = true;
  $("#rpStage").innerHTML = "";
  $("#panelQr").hidden = true;
  $("#panelQr").innerHTML = "";
  $("#wikipediaResult").hidden = true;
  $("#wikipediaHuman").innerHTML = "";
  wikipediaHistory = [];
  wikipediaCurrent = null;
  rpCurrentUrl = "";
}
let modalOpen = false;
let lastFocused = null;
function openModal() {
  if (modalOpen) return;
  modalOpen = true;
  lastFocused = document.activeElement;
  $("#workspace").hidden = false;
  if (SEASON_MODE) return;
  $("#modalBackdrop").hidden = false;
  document.body.classList.add("modal-open");
  $("#workspace").scrollTop = 0;
  $("#modalClose").focus();
}
function closeModal(fromHistory) {
  if (SEASON_MODE || !modalOpen) return;
  modalOpen = false;
  workspaceEpoch += 1;
  saveParamValues();
  $("#runStatus").textContent = "";
  resetResult();
  $("#modalBackdrop").hidden = true;
  $("#workspace").hidden = true;
  document.body.classList.remove("modal-open");
  if (!fromHistory) {
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("tool");
      window.history.pushState(null, "", url);
    } catch {}
  }
  if (lastFocused && lastFocused.focus) lastFocused.focus();
}
function selectTool(id, open, push) {
  if (!toolById(id)) return;
  // Conversational workspaces have their own subroutes (past sessions
  // stay navigable there); catalog cards open those, not the popup.
  // Channel creation is the exception: ?create=1 keeps the quote-gated
  // creation form here.
  if (open && !SEASON_MODE && id === "private_agent") { window.location.href = "/agent"; return; }
  if (open && !SEASON_MODE && id === "secret_vault") { window.location.href = "/vault"; return; }
  if (open && !SEASON_MODE && id === "project_memory") { window.location.href = "/projects"; return; }
  if (open && !SEASON_MODE && id === "trade_room") { window.location.href = "/trade"; return; }
  if (open && !SEASON_MODE && id === "media_studio") { window.location.href = "/media-studio"; return; }
  if (open && !SEASON_MODE && id === "expiry_center") { window.location.href = "/expiring"; return; }
  if (open && !SEASON_MODE && MEDIA_TOOL_IDS.includes(id)) {
    window.location.href = "/media-studio?tool=" + id; return;
  }
  if (open && !SEASON_MODE && id === "private_channels"
      && new URLSearchParams(window.location.search).get("create") !== "1") {
    window.location.href = "/chats";
    return;
  }
  saveParamValues();
  if (id !== selectedId) workspaceEpoch += 1;
  selectedId = id;
  for (const buttonId of ["#quoteButton", "#panelList", "#zorExtend", "#memoryExtend"]) {
    const button = $(buttonId); if (button) button.disabled = false;
  }
  renderCatalog();
  renderWorkspace();
  if (open) {
    if (!SEASON_MODE && push !== false) try {
      const url = new URL(window.location.href);
      url.searchParams.set("tool", id);
      window.history.pushState(null, "", url);
    } catch {}
    openModal();
  }
}
$("#paramFields").addEventListener("change", () => { updateConditionalParams(); scheduleAutoQuote(); });
$("#paramFields").addEventListener("input", () => scheduleAutoQuote());
$("#modalClose").addEventListener("click", () => closeModal(false));
$("#modalBackdrop").addEventListener("click", () => closeModal(false));
document.addEventListener("keydown", (event) => {
  if (!modalOpen) return;
  if (event.key === "Escape") { closeModal(false); return; }
  if (event.key === "Tab") {
    const focusable = [...$("#workspace").querySelectorAll("button,input,select,textarea,a[href],[tabindex]")]
      .filter((el) => !el.disabled && el.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
});
window.addEventListener("popstate", () => {
  if (SEASON_MODE) return;
  const id = new URLSearchParams(window.location.search).get("tool");
  if (id && toolById(id)) selectTool(id, true, false);
  else closeModal(true);
});
function paramValue(name, ownerId) {
  // Async work for a tool the user has since left must read that tool's
  // saved parameters, never the fields of the tool now on screen
  // (several tools share field names like url, amount_usd, title).
  if (ownerId && ownerId !== selectedId) {
    const saved = (paramValues[ownerId] || {})[name];
    if (saved !== undefined) return saved;
    const owner = toolById(ownerId);
    const param = owner && owner.params.find((item) => item.name === name);
    return (param && param.defaultValue) || "";
  }
  const field = document.querySelector("#param-" + name);
  return field ? field.value : "";
}
function paramFile(name, ownerId) {
  const toolId = ownerId || selectedId;
  if (!ownerId || ownerId === selectedId) {
    const field = document.querySelector("#param-" + name);
    if (field && field.files && field.files[0]) return field.files[0];
  }
  return paramFiles[toolId + ":" + name] || null;
}
function setStatus(text, scope) {
  if (!isCurrentScope(scope)) return;
  $("#runStatus").textContent = text;
}
// Pasted keys live in memory only: never sessionStorage/localStorage.
// Legacy builds stored one in sessionStorage; drop it and never restore.
try { sessionStorage.removeItem("ownerz_session_key"); } catch {}
let pastedApiKey = "";
function apiKey() { return pastedApiKey; }
let sessionActive = false;
let knownBalance = null;
let sessionWallet = "";
function authHeaders(extra) { const key = sessionActive ? "" : apiKey(); return { "x-ownerz-csrf": "1", ...(key ? { authorization: "Bearer " + key } : {}), ...(extra || {}) }; }
function sameWallet(a, b) { try { return Boolean(a && b) && BigInt(a) === BigInt(b); } catch { return false; } }
async function fetchJson(url, options) {
  const response = await fetch(url, { ...options, headers: { ...authHeaders(), ...(options?.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.detail || data.title || ("Request failed (" + response.status + ")"));
  return data;
}

async function channelLinkScope() {
  try {
    const sess = await fetchJson("/api/session", { cache: "no-store" });
    return window.OwnerzChannelLinks.scopeFromSession(sess);
  } catch { return "guest"; }
}
async function loadMemoryWarnings() {
  const host = $("#memoryWarnings");
  try {
    const data = await fetchJson("/api/hosted-memory/notifications", {});
    if (!data.notifications || !data.notifications.length) { host.hidden = true; host.innerHTML = ""; return; }
    host.hidden = false;
    host.innerHTML = "";
    const box = document.createElement("div");
    box.className = "small";
    box.style.cssText = "border:1px solid #ffb454;border-radius:2px;padding:12px;margin:12px 0";
    const title = document.createElement("strong");
    title.textContent = "Hosted memories expiring soon";
    box.append(title);
    for (const note of data.notifications) {
      const line = document.createElement("p");
      line.textContent = note.message + " Extend +30 days for " + note.extend.credits + " credits.";
      const btn = document.createElement("button");
      btn.type = "button"; btn.className = "secondary";
      btn.textContent = "Extend +30 days · " + note.extend.credits + " credits";
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        try {
          await fetchJson("/api/hosted-memory/extend", { method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ memory_id: note.memory_id, days: 30 }) });
          await loadMemoryWarnings(); refreshBalance();
        } catch (error) { btn.textContent = error.message; }
        finally { btn.disabled = false; }
      });
      box.append(line, btn);
    }
    host.append(box);
  } catch { host.hidden = true; }
}
async function refreshBalance() {
  try {
    const sess = await fetchJson("/api/session", { cache: "no-store", headers: { authorization: "" } });
    if (sess.authenticated) {
      sessionActive = true; sessionWallet = sess.wallet_address || "";
      $("#disconnectWallet").hidden = false;
      $("#connectWallet").textContent = "Wallet session active";
      const viewNet = (() => { try { return localStorage.getItem("ownerz_network_view") === "mainnet" ? "starknet-mainnet" : "starknet-sepolia"; } catch { return "starknet-sepolia"; } })();
      const viewBal = sess.balances?.[viewNet]?.available_credits ?? sess.available_credits;
      $("#accountStatus").textContent = "Connected " + String(sessionWallet).slice(0, 10) + "… · " + viewBal + " credits on " + (viewNet === "starknet-mainnet" ? "mainnet" : "Sepolia testnet") + " (100 ≈ ~USD 1 estimated).";
      window.dispatchEvent(new Event("ownerz:session"));
      knownBalance = viewBal; loadMemoryWarnings(); refreshQuoteGateNote(); return viewBal;
    }
  } catch {}
  sessionActive = false; sessionWallet = "";
  const key = apiKey();
  if (!key) { $("#accountStatus").textContent = "Not connected. Connect wallet or paste an API key. Local tools need no account."; return null; }
  try {
    const data = await fetchJson("/api/balance", {});
    $("#disconnectWallet").hidden = false;
    $("#accountStatus").textContent = "API key connected (tab only) · " + data.available_credits + " credits (100 ≈ ~USD 1 estimated).";
    knownBalance = data.available_credits; loadMemoryWarnings(); refreshQuoteGateNote(); return data.available_credits;
  } catch (error) { $("#accountStatus").textContent = "API key not accepted: " + error.message + " Connect your wallet above instead."; return null; }
}
${APP_WALLET_CLIENT_JS}
${PRIVACY_BRIDGE_CLIENT_JS}
${DOWNLOAD_CLIENT_JS}
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(new Error("Could not read the file"));
    reader.readAsDataURL(file);
  });
}
async function buildInput(tool) {
  tool = tool || currentTool();
  const file = paramFile("file", tool.id);
  const text = paramValue("text", tool.id);
  if (tool.id === "pdf_to_text" || tool.id === "pdf_to_markdown") { if (!file) throw new Error("Choose a PDF file first."); return { pdf_base64: await fileToBase64(file) }; }
  if (tool.id === "remove_background" || tool.id === "ocr_image") { if (!file) throw new Error("Choose an image first."); return { image_base64: await fileToBase64(file) }; }
  if (tool.id === "transcribe_video") {
    const url = paramValue("url", tool.id).trim();
    if (!file && !url) throw new Error("Choose an audio/video file or paste a direct media URL first.");
    if (file && url) throw new Error("Use either a file or a URL, not both.");
    const out = {};
    if (file) out.media_base64 = await fileToBase64(file);
    if (url) out.url = url;
    const dur = paramValue("duration_seconds", tool.id).trim();
    if (dur) out.duration_seconds = Number(dur);
    const lang = paramValue("language", tool.id).trim();
    if (lang) out.language = lang;
    return out;
  }
  if (tool.id === "media_inspect") {
    if (!file) throw new Error("Choose a media file first.");
    if (file.size > 50 * 1024 * 1024) throw new Error("File exceeds the 50 MiB cap.");
    return { header_base64: await fileToBase64(file.slice(0, 256 * 1024)), filename: file.name,
      declared_mime: file.type || "", size_bytes: file.size,
      retention_days: Number(paramValue("retention_days", tool.id) || 7) };
  }
  if (tool.id === "zor_proxy") {
    if (!paramValue("url", tool.id).trim()) throw new Error("Enter a URL first.");
    return { url: paramValue("url", tool.id).trim(), max_chars: Number(paramValue("max_chars", tool.id) || 20000) };
  }
  if (tool.id === "website_screenshot") {
    let url = paramValue("url", tool.id).trim();
    if (!url) throw new Error("Enter a URL first.");
    if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = "https://" + url;
    return { url, width: paramValue("width", tool.id) || "390" };
  }
  if (tool.id === "clean_metadata") {
    if (file && /\\.(txt|md)$/i.test(file.name)) return { text: await file.text() };
    if (file) {
      if (file.size > 10000000) throw new Error("File exceeds the 10 MB limit.");
      return { file_base64: await fileToBase64(file), filename: file.name };
    }
    if (text.trim()) return { text };
    throw new Error("Choose a video, audio, PDF, or image file, or paste text first.");
  }
  if (tool.id === "verify_receipt") {
    try { return JSON.parse(text); } catch { throw new Error("Paste the receipt as JSON first."); }
  }
  if (tool.id === "cert_search") {
    const domain = paramValue("domain", tool.id).trim();
    if (!domain) throw new Error("Enter a domain first, for example example.com.");
    const limit = Number(paramValue("limit", tool.id) || 50);
    return { domain, limit: Number.isFinite(limit) ? Math.min(200, Math.max(1, Math.round(limit))) : 50 };
  }
  // Generic mapping for tools whose parameters are not pasted text
  // (domain, URL, or other single-line fields): build the input from the
  // declared parameters instead of falling through to the text check.
  const params = tool.params || [];
  if (!params.some((param) => param.name === "text")) {
    const generic = {};
    for (const param of params) {
      if (param.type === "file" || param.type === "devices") continue;
      const rawValue = paramValue(param.name, tool.id);
      const value = param.type === "text" || param.type === "code" ? rawValue : rawValue.trim();
      if (!value.trim()) {
        if (!param.optional) throw new Error("Enter " + param.label.toLowerCase() + " first.");
        continue;
      }
      generic[param.name] = param.type === "number" ? Number(value) : value;
    }
    return generic;
  }
  if (!text.trim()) throw new Error("Paste text first.");
  const input = { text };
  if ((tool.id === "text_to_pdf" || tool.id === "markdown_to_pdf") && paramValue("title", tool.id).trim()) input.title = paramValue("title", tool.id).trim();
  if (tool.id === "summarize") {
    const sentences = Number(paramValue("sentences", tool.id));
    if (Number.isFinite(sentences) && sentences > 0) input.sentences = Math.min(12, Math.max(1, Math.round(sentences)));
  }
  return input;
}

let wikipediaHistory = [];
let wikipediaCurrent = null;
let wikipediaView = "human";
function wikipediaSafeUrl(value, language) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" && url.hostname === language + ".wikipedia.org" ? url.href : "";
  } catch { return ""; }
}
function setWikipediaView(view) {
  wikipediaView = view === "json" ? "json" : "human";
  $("#wikipediaHuman").hidden = wikipediaView !== "human";
  $("#resultText").hidden = wikipediaView !== "json";
  $("#wikipediaHumanView").setAttribute("aria-pressed", wikipediaView === "human" ? "true" : "false");
  $("#wikipediaJsonView").setAttribute("aria-pressed", wikipediaView === "json" ? "true" : "false");
  $("#copyButton").textContent = wikipediaView === "json" ? "Copy JSON" : "Copy summary";
}
function wikipediaSummaryText(result) {
  const rows = Array.isArray(result.results) ? result.results : [];
  const nl = String.fromCharCode(10);
  return rows.map((item, index) => (index + 1) + ". " + item.title + nl + (item.extract || "") + nl + item.url).join(nl + nl) + nl + nl + (result.attribution || "");
}
function renderWikipediaResult(result, scope, pushHistory) {
  if (!isCurrentScope(scope)) return;
  if (pushHistory && wikipediaCurrent) wikipediaHistory.push(wikipediaCurrent);
  wikipediaCurrent = result;
  const host = $("#wikipediaHuman");
  host.innerHTML = "";
  const language = String(result.language || "en");
  const mode = result.mode === "read" ? "read" : "search";
  const meta = document.createElement("p");
  meta.className = "wiki-meta";
  meta.textContent = (mode === "read" ? "Article" : result.returned + " result" + (result.returned === 1 ? "" : "s"))
    + " for “" + result.query + "” · " + language + " Wikipedia"
    + (result.cached ? " · cached" : "") + " · free, no credits charged";
  host.append(meta);
  const grid = document.createElement("div");
  grid.className = "wiki-grid";
  const rows = Array.isArray(result.results) ? result.results : [];
  if (!rows.length) {
    const empty = document.createElement("p");
    empty.className = "wiki-meta";
    empty.textContent = mode === "read" ? "No article with that exact title. Go back or refine the search." : "No articles matched. Refine the search and try again.";
    grid.append(empty);
  }
  rows.forEach((item, index) => {
    const card = document.createElement("article");
    card.className = "wiki-card" + (mode === "read" ? " read" : "");
    const rank = document.createElement("div");
    rank.className = "wiki-rank";
    rank.textContent = mode === "read" ? "// Article" : "// Result " + (index + 1);
    const title = document.createElement("h4");
    title.className = "wiki-title";
    const safeUrl = wikipediaSafeUrl(item.url, language);
    if (safeUrl) {
      const link = document.createElement("a");
      link.href = safeUrl; link.target = "_blank"; link.rel = "noopener noreferrer";
      link.textContent = item.title;
      title.append(link);
    } else title.textContent = item.title;
    const extract = document.createElement("p");
    extract.className = "wiki-extract";
    extract.textContent = item.extract || "No extract returned for this article.";
    card.append(rank, title, extract);
    if (safeUrl) {
      const url = document.createElement("a");
      url.className = "wiki-url"; url.href = safeUrl; url.target = "_blank"; url.rel = "noopener noreferrer";
      url.textContent = safeUrl;
      card.append(url);
    }
    const actions = document.createElement("div");
    actions.className = "wiki-card-actions";
    if (mode !== "read") {
      const read = document.createElement("button");
      read.type = "button"; read.textContent = "Read article";
      read.addEventListener("click", () => runWikipediaNext({ query: item.title, mode: "read", language, limit: 1 }, scope));
      actions.append(read);
    }
    const search = document.createElement("button");
    search.type = "button"; search.className = "secondary"; search.textContent = "Search this title";
    search.addEventListener("click", () => runWikipediaNext({ query: item.title, mode: "search", language, limit: Number(paramValue("limit", "wikipedia_search") || 5) }, scope));
    actions.append(search);
    if (safeUrl) {
      const open = document.createElement("a");
      open.href = safeUrl; open.target = "_blank"; open.rel = "noopener noreferrer"; open.textContent = "Open Wikipedia ↗";
      actions.append(open);
    }
    card.append(actions);
    grid.append(card);
  });
  host.append(grid);
  const attribution = document.createElement("p");
  attribution.className = "wiki-attribution";
  attribution.append(document.createTextNode((result.attribution || "Article text from Wikipedia contributors.") + " "));
  const sourceUrl = wikipediaSafeUrl(result.source_url, language);
  if (sourceUrl) {
    const source = document.createElement("a");
    source.href = sourceUrl; source.target = "_blank"; source.rel = "noopener noreferrer"; source.textContent = "Source search";
    attribution.append(source, document.createTextNode(" · "));
  }
  if (result.license_url === "https://creativecommons.org/licenses/by-sa/4.0/") {
    const license = document.createElement("a");
    license.href = result.license_url; license.target = "_blank"; license.rel = "noopener noreferrer";
    license.textContent = result.license || "CC BY-SA 4.0";
    attribution.append(license);
  }
  host.append(attribution);
  $("#wikipediaBack").hidden = wikipediaHistory.length === 0;
  $("#wikipediaResult").hidden = false;
  copyOverride = wikipediaSummaryText(result);
  setWikipediaView("human");
}
async function runWikipediaNext(input, scope) {
  if (!isCurrentScope(scope)) return;
  const queryField = $("#param-query");
  const languageField = $("#param-language");
  if (queryField) queryField.value = input.query;
  if (languageField) languageField.value = input.language;
  saveParamValues();
  setStatus(input.mode === "read" ? "Reading article through Ownerz…" : "Searching Wikipedia through Ownerz…", scope);
  try {
    const data = await fetchJson("/api/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tool_id: "wikipedia_search", input, idempotency_key: "web-" + crypto.randomUUID() }),
    });
    const result = data.result || {};
    const text = JSON.stringify(result, null, 2);
    showResult(text, { name: "ownerz-wikipedia.json", text, type: "application/json" }, data.receipt,
      "Charged " + (data.credits ?? data.quote_credits ?? 0) + " credits.", null, scope);
    renderWikipediaResult(result, scope, true);
    setStatus("Done. Human view first; JSON stays available for agents.", scope);
    $("#workspace").scrollTop = $("#resultSection").offsetTop;
  } catch (error) {
    setStatus(error.message, scope);
  }
}
$("#wikipediaHumanView").addEventListener("click", () => setWikipediaView("human"));
$("#wikipediaJsonView").addEventListener("click", () => setWikipediaView("json"));
$("#wikipediaBack").addEventListener("click", () => {
  const previous = wikipediaHistory.pop();
  if (!previous) return;
  const scope = captureScope("wikipedia_search");
  const text = JSON.stringify(previous, null, 2);
  showResult(text, { name: "ownerz-wikipedia.json", text, type: "application/json" }, null,
    "Back to the previous Wikipedia result. No new query was sent.", null, scope);
  renderWikipediaResult(previous, scope, false);
});
$("#wikipediaRefine").addEventListener("click", () => {
  const field = $("#param-query");
  if (wikipediaCurrent && field) field.value = wikipediaCurrent.query || field.value;
  if (field) { field.focus(); field.select(); $("#workspace").scrollTop = Math.max(0, field.offsetTop - 120); }
});
function showResult(text, downloadSpec, receipt, balanceNote, copyText, scope) {
  if (!isCurrentScope(scope)) return;
  $("#resultEmpty").hidden = true;
  $("#resultBox").hidden = false;
  $("#wikipediaResult").hidden = true;
  $("#swatches").hidden = true;
  $("#swatches").innerHTML = "";
  const preview = $("#resultPreview");
  if (downloadSpec && downloadSpec.base64 && String(downloadSpec.type || "").startsWith("image/")) {
    preview.src = "data:" + downloadSpec.type + ";base64," + downloadSpec.base64;
    preview.hidden = false;
  } else if (downloadSpec && downloadSpec.blob && String(downloadSpec.blob.type || "").startsWith("image/")) {
    if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
    previewObjectUrl = URL.createObjectURL(downloadSpec.blob);
    preview.src = previewObjectUrl;
    preview.hidden = false;
  } else { preview.hidden = true; preview.removeAttribute("src"); }
  $("#resultText").hidden = !text;
  $("#resultText").textContent = text || "";
  download = downloadSpec;
  $("#downloadMount").innerHTML = "";
  $("#downloadButton").hidden = !downloadSpec;
  copyOverride = copyText || null;
  $("#copyButton").hidden = !text;
  $("#copyButton").textContent = copyOverride ? "Copy link" : "Copy result";
  $("#receiptInfo").textContent = balanceNote || "";
  $("#receiptJson").textContent = receipt ? JSON.stringify(receipt, null, 2) : "Local run: no charge and no receipt.";
}
$("#downloadButton").addEventListener("click", () => {
  if (!download) return;
  const blob = download.blob || new Blob([download.base64 ? Uint8Array.from(atob(download.base64), (c) => c.charCodeAt(0)) : download.text], { type: download.type });
  // Mobile/in-app browsers can silently drop blob downloads: this leaves
  // a visible Save file link (share sheet on tap) instead of only firing
  // a programmatic click. Desktop downloads immediately as before.
  ownerzSaveBlob(blob, download.name, $("#downloadMount"));
});
$("#copyButton").addEventListener("click", async () => {
  const scope = captureScope();
  const isWikipedia = currentTool() && currentTool().id === "wikipedia_search" && wikipediaCurrent;
  const text = isWikipedia && wikipediaView === "json" ? $("#resultText").textContent : (copyOverride || $("#resultText").textContent);
  const wasLink = Boolean(copyOverride) && !isWikipedia;
  await navigator.clipboard.writeText(text);
  setStatus(wasLink ? "Link copied." : isWikipedia ? (wikipediaView === "json" ? "JSON copied." : "Summary copied.") : "Result copied.", scope);
});
// Quote-gated Run (P0): a chargeable run stays disabled until an exact
// quote for the current input is on the button (credits + USD, 100 = ~$1).
// Any input change invalidates the quote and re-quotes automatically.
const PANEL_PAID = new Set(["private_channels", "hosted_memory", "paid_file_unlock", "usernames"]);
let quoteGateState = { state: "unquoted", credits: null, isMaximum: false, fingerprint: "", note: "" };
let quoteSeq = 0;
let quoteTimer = null;
let channelConfirmedFingerprint = "";
let poolFeeText = "2 STRK";
let poolFeeNote = "Pool fee: 2 STRK shielded (last verified on-chain; checking live…)";
function isChargeable(tool) {
  return tool.runMode === "hosted" || PANEL_PAID.has(tool.id);
}
function freeRunLabel(tool) {
  if (tool.id === "private_agent") return (tool.runLabel || "Open chat") + " · you pay Proton";
  if (tool.id === "privacy_bridge") return (tool.runLabel || "Start") + " · own funds + fees";
  if (tool.id === "proton_translate") return (tool.runLabel || "Translate") + " · your Lumo key pays Proton";
  return (tool.runLabel || "Run tool") + " · Free (~$0)";
}
function priceLabel(credits, isMaximum) {
  if (!credits) return "Free (~$0)";
  return (isMaximum ? "up to " : "") + credits + " credits (~$" + (credits / 100).toFixed(2) + ")";
}
function inputFingerprint(tool) {
  const parts = [tool.id];
  for (const param of tool.params) {
    if (param.type === "file") {
      const file = paramFile(param.name, tool.id);
      parts.push(param.name + "=" + (file ? file.name + ":" + file.size + ":" + file.lastModified : ""));
    } else if (param.name === "lumo_api_key") {
      parts.push(param.name + "=" + (paramValue(param.name, tool.id).trim() ? "set" : ""));
    } else {
      parts.push(param.name + "=" + paramValue(param.name, tool.id));
    }
  }
  return parts.join("|");
}
function applyQuoteGate(tool) {
  const run = $("#runButton");
  const note = $("#quoteNote");
  const label = tool.runLabel || "Run tool";
  if (!isChargeable(tool)) {
    const ownKey = tool.id === "proton_translate" && Boolean(paramValue("lumo_api_key", tool.id).trim());
    const onMainnet = (() => { try { return localStorage.getItem("ownerz_network_view") === "mainnet"; } catch { return false; } })();
    // Ownerz-key translation is mainnet-only and live when configured:
    // on mainnet without an own key the run stays enabled at the exact
    // declared price and the server rejects with no charge if the
    // Ownerz key is not configured. On Sepolia it needs an own key.
    const blocked = tool.id === "proton_translate" && !ownKey && !onMainnet;
    const ownerzKeyCredits = Math.max(1, Math.ceil(paramValue("text", tool.id).length / 5000));
    run.disabled = blocked;
    run.textContent = blocked ? label + " · add your Lumo key or switch to mainnet"
      : tool.id === "proton_translate" && !ownKey ? label + " · " + ownerzKeyCredits + " mainnet credit" + (ownerzKeyCredits === 1 ? "" : "s")
      : freeRunLabel(tool);
    note.textContent = blocked
      ? "Add your Lumo key (you pay Proton), or switch to mainnet for Ownerz-key mode (1 credit / 5,000 chars, when configured)."
      : tool.id === "proton_translate" && !ownKey ? "Ownerz-key mainnet: " + ownerzKeyCredits + " credit" + (ownerzKeyCredits === 1 ? "" : "s") + ", charged only on success; unconfigured = rejected, no charge."
      : tool.id === "private_agent" ? "Your Lumo key pays Proton; no Ownerz inference credits. Ownerz-key: mainnet, when configured."
      : tool.id === "privacy_bridge" ? "No Ownerz credits: your testnet USDC + network/pool fees. See preflight."
      : "No credits charged.";
    quoteGateState = { state: blocked ? "blocked" : "free", credits: 0, isMaximum: false, fingerprint: inputFingerprint(tool), note: note.textContent };
    return;
  }
  const gate = quoteGateState;
  if (gate.state === "blocked") {
    run.disabled = true;
    run.textContent = label + " · not on this network";
    note.textContent = gate.note;
    return;
  }
  if (gate.state === "quoting") {
    run.disabled = true;
    run.textContent = label + " · quoting…";
    note.textContent = "Getting the exact price for this input…";
    return;
  }
  if (gate.state !== "quoted" || gate.fingerprint !== inputFingerprint(tool)) {
    run.disabled = true;
    run.textContent = label + " · add input for exact price";
    note.textContent = gate.note || "Exact quote first. Nothing charged yet.";
    return;
  }
  const price = priceLabel(gate.credits, gate.isMaximum);
  if (knownBalance !== null && gate.credits > knownBalance) {
    run.disabled = true;
    run.textContent = label + " · " + price;
    note.innerHTML = "";
    note.append(document.createTextNode("Balance " + knownBalance + ", needs " + price + ". Nothing charged."));
    const link = document.createElement("a");
    link.href = "/?returnTo=/app#topupCredits";
    link.className = "topup-link";
    link.textContent = "Add credits";
    note.append(link);
    return;
  }
  run.disabled = false;
  run.textContent = label + " · " + price;
  note.textContent = "Exact: " + price + " (~USD estimated)."
    + (knownBalance !== null && gate.credits ? " Balance " + knownBalance + " → " + (knownBalance - gate.credits) + "." : "")
    + (gate.credits ? " Charged only on success." : " Sign-in only.")
    + (gate.note ? " " + gate.note : "");
}
function refreshQuoteGateNote() {
  const tool = currentTool();
  if (tool && modalOpen) applyQuoteGate(tool);
}
function panelQuote(tool) {
  if (tool.id === "private_channels") {
    const ttl = Number(paramValue("ttl", tool.id) || 86400);
    // Channel lifetime + wallet-recovery envelope storage (size x
    // time, 1 credit/day for a ~1.8 KiB sealed key), exact total.
    return (ttl <= 3600 ? 2 : ttl <= 86400 ? 5 : 15) + Math.max(1, Math.ceil(ttl / 86400));
  }
  if (tool.id === "hosted_memory") {
    const bytes = new TextEncoder().encode(paramValue("text", tool.id) || "").length;
    const days = Number(paramValue("retention_days", tool.id) || 30);
    return 3 + Math.ceil(Math.max(1, bytes) / 10240) * Math.ceil(Math.max(1, days) / 30);
  }
  if (tool.id === "paid_file_unlock") {
    const file = paramFile("file", tool.id);
    const days = Math.ceil(Number(paramValue("ttl", tool.id) || 604800) / 86400);
    return 2 + Math.ceil(Math.max(1, file ? file.size : 1) / (1024 * 1024)) * days;
  }
  if (tool.id === "usernames") {
    const length = paramValue("username", tool.id).trim().replace(/^@/, "").length;
    if (length < 3) return null;
    return length === 3 ? 5000 : length === 4 ? 2500 : length === 5 ? 1000 : length <= 7 ? 500 : 200;
  }
  return null;
}
async function requestQuote(tool, manual) {
  const seq = ++quoteSeq;
  const scope = captureScope(tool.id);
  if (!isChargeable(tool)) { applyQuoteGate(tool); return; }
  const fingerprint = inputFingerprint(tool);
  quoteGateState = { state: "quoting", credits: null, isMaximum: false, fingerprint, note: "" };
  applyQuoteGate(tool);
  try {
    saveParamValues(); validateNumberParams(tool);
    let credits, isMaximum = false, note = "";
    if (PANEL_PAID.has(tool.id)) {
      credits = panelQuote(tool);
      if (credits === null) throw new Error("Add the missing input to see the exact price.");
    } else {
      const input = await buildInput(tool);
      const quote = await fetchJson("/api/quote", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tool_id: tool.id, input }) });
      credits = quote.credits;
      isMaximum = Boolean(quote.credits_is_maximum);
      note = quote.quote_note || "";
      if (isCurrentScope(scope)) $("#metaQuote").textContent = priceLabel(credits, isMaximum);
    }
    if (seq !== quoteSeq || !isCurrentScope(scope)) return;
    quoteGateState = { state: "quoted", credits, isMaximum, fingerprint, note };
    applyQuoteGate(tool);
    if (manual) setStatus("Exact quote: " + priceLabel(credits, isMaximum) + ".", scope);
  } catch (error) {
    if (seq !== quoteSeq || !isCurrentScope(scope)) return;
    const message = String(error.message || error);
    const blocked = /mainnet|tool_unavailable_on_network/i.test(message);
    quoteGateState = { state: blocked ? "blocked" : "unquoted", credits: null, isMaximum: false, fingerprint, note: message };
    applyQuoteGate(tool);
    if (manual) setStatus(message, scope);
  }
}
function scheduleAutoQuote() {
  const tool = currentTool();
  if (!tool || !modalOpen) return;
  channelConfirmedFingerprint = "";
  $("#confirmSummary").hidden = true;
  if (!isChargeable(tool)) { applyQuoteGate(tool); renderModeConsequence(tool); return; }
  quoteGateState = { state: "unquoted", credits: null, isMaximum: false, fingerprint: "", note: "" };
  applyQuoteGate(tool);
  renderModeConsequence(tool);
  if (quoteTimer) clearTimeout(quoteTimer);
  quoteTimer = setTimeout(() => requestQuote(tool, false), 450);
}
function resetQuoteGate(tool) {
  quoteSeq += 1;
  channelConfirmedFingerprint = "";
  $("#confirmSummary").hidden = true;
  quoteGateState = { state: "unquoted", credits: null, isMaximum: false, fingerprint: "", note: "" };
  applyQuoteGate(tool);
  if (isChargeable(tool)) {
    if (quoteTimer) clearTimeout(quoteTimer);
    quoteTimer = setTimeout(() => { if (modalOpen && selectedId === tool.id) requestQuote(tool, false); }, 250);
  }
}
function renderModeConsequence(tool) {
  const box = $("#modeConsequence");
  if (tool.id === "payment_links" || tool.id === "paid_file_unlock") {
    const mode = paramValue("mode", tool.id) || "both";
    box.hidden = false;
    box.textContent = UX_COPY.consequences[mode].split("2 STRK").join(poolFeeText);
  } else {
    box.hidden = true;
  }
}
async function loadPoolFee() {
  try {
    const data = await fetchJson("/api/pool-fee?network=" + networkViewName(), {});
    poolFeeText = data.pool_fee_strk + " STRK";
    poolFeeNote = "Pool fee: " + poolFeeText + " shielded · " + (data.source === "live_rpc" ? "read live from the pool" : "last verified on-chain") + ". " + data.note;
  } catch { /* keep labeled fallback */ }
  const tool = currentTool();
  if (tool && modalOpen) { renderPreflight(tool); renderModeConsequence(tool); }
}
function renderPreflight(tool) {
  const box = $("#preflightBox");
  const relevant = ["payment_links", "paid_file_unlock", "private_channels", "privacy_bridge"].includes(tool.id);
  box.hidden = !relevant;
  if (!relevant) return;
  const sheet = tool.id === "private_channels" ? UX_COPY.signing.gate : UX_COPY.signing.payment;
  box.innerHTML = "";
  const title = document.createElement("strong");
  const onMainnet = (() => { try { return localStorage.getItem("ownerz_network_view") === "mainnet"; } catch { return false; } })();
  title.textContent = tool.id === "private_channels" || tool.id === "privacy_bridge"
    ? "Private preflight · Sepolia testnet"
    : onMainnet ? "Private preflight · Starknet mainnet (real money)" : "Private preflight · Sepolia testnet";
  const list = document.createElement("ol");
  for (const rung of UX_COPY.ladder) {
    const item = document.createElement("li");
    item.textContent = rung.replace(/^\d+ · /, "").split("2 STRK").join(poolFeeText);
    list.append(item);
  }
  const fee = document.createElement("p");
  fee.className = "small";
  fee.textContent = poolFeeNote;
  const signTitle = document.createElement("strong");
  signTitle.textContent = sheet.title;
  const signList = document.createElement("ul");
  for (const line of sheet.lines) {
    const item = document.createElement("li");
    item.textContent = line;
    signList.append(item);
  }
  box.append(title, list, fee, signTitle, signList);
}
loadPoolFee();
window.addEventListener("ownerz:network", () => { renderCatalog(); refreshBalance(); refreshQuoteGateNote(); const tool = currentTool(); if (tool && modalOpen) renderPreflight(tool); });
$("#quoteButton").addEventListener("click", async () => {
  const tool = currentTool();
  await requestQuote(tool, true);
});
function assertLocalImage(file, bitmap) {
  if (file.size > 25000000) throw new Error("Image exceeds 25 MB local limit.");
  if (bitmap.width > 8192 || bitmap.height > 8192 || bitmap.width * bitmap.height > 16000000) throw new Error("Image exceeds 8192px per side / 16 megapixels local limit.");
}
async function runLocalPalette(file, scope) {
  const colorsWanted = Math.min(12, Math.max(2, Math.round(Number(paramValue("colors", scope.toolId)) || 6)));
  const bitmap = await createImageBitmap(file); assertLocalImage(file, bitmap);
  const scale = Math.min(1, 160 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const buckets = new Map(); let sampled = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    sampled += 1;
    const key = ((pixels[i] >> 4) << 8) | ((pixels[i + 1] >> 4) << 4) | (pixels[i + 2] >> 4);
    const bucket = buckets.get(key) || { count: 0, r: 0, g: 0, b: 0 };
    bucket.count += 1; bucket.r += pixels[i]; bucket.g += pixels[i + 1]; bucket.b += pixels[i + 2];
    buckets.set(key, bucket);
  }
  const palette = [...buckets.values()].sort((a, b) => b.count - a.count).slice(0, colorsWanted).map((bucket) => {
    const rgb = [bucket.r, bucket.g, bucket.b].map((sum) => Math.round(sum / bucket.count));
    return { hex: "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join(""), rgb, share_percent: Math.round(bucket.count / sampled * 1000) / 10 };
  });
  const text = JSON.stringify({ format: "local-canvas", width: bitmap.width, height: bitmap.height, sampled_pixels: sampled, palette }, null, 2);
  showResult(text, { name: "ownerz-palette.json", text, type: "application/json" }, null, "Local run in this tab. No upload, no credits charged.", null, scope);
  renderSwatches(palette, scope);
}
function renderSwatches(palette, scope) {
  if (!isCurrentScope(scope)) return;
  const swatches = $("#swatches"); swatches.hidden = false; swatches.innerHTML = "";
  for (const color of palette) {
    const node = document.createElement("div"); node.className = "swatch";
    const hex = /^#[0-9a-fA-F]{6}$/.test(String(color.hex || "")) ? color.hex : "#000000";
    const share = Number.isFinite(Number(color.share_percent)) ? Number(color.share_percent) : 0;
    node.innerHTML = '<i style="background:' + hex + '"></i><span>' + hex + "<br>" + share + "%</span>";
    swatches.append(node);
  }
}
async function runLocalMp4(file, scope) {
  if (file.size > 200000000) throw new Error("Video exceeds 200 MB local limit.");
  const duration = await new Promise((resolve, reject) => { const v=document.createElement("video"); v.preload="metadata"; v.onloadedmetadata=()=>{const d=v.duration; URL.revokeObjectURL(v.src); resolve(d);}; v.onerror=()=>reject(new Error("Could not read video duration.")); v.src=URL.createObjectURL(file); });
  if (!Number.isFinite(duration) || duration > 1800) throw new Error("Video exceeds 30 minutes local limit.");
  setStatus("Loading the local converter (about 31 MB, first time only). Your video stays on this device...", scope);
  const [{ FFmpeg }, { fetchFile, toBlobURL }] = await Promise.all([
    import("https://unpkg.com/@ffmpeg/ffmpeg@0.12.10/dist/esm/index.js"),
    import("https://unpkg.com/@ffmpeg/util@0.12.1/dist/esm/index.js"),
  ]);
  const ffmpeg = new FFmpeg();
  const base = "https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm";
  await ffmpeg.load({
    coreURL: await toBlobURL(base + "/ffmpeg-core.js", "text/javascript"),
    wasmURL: await toBlobURL(base + "/ffmpeg-core.wasm", "application/wasm"),
  });
  setStatus("Extracting audio locally...", scope);
  await ffmpeg.writeFile("input.mp4", await fetchFile(file));
  await ffmpeg.exec(["-i", "input.mp4", "-t", "1800", "-vn", "-codec:a", "libmp3lame", "-q:a", "2", "output.mp3"]);
  const data = await ffmpeg.readFile("output.mp3");
  const blob = new Blob([data.buffer], { type: "audio/mpeg" });
  if (isCurrentScope(scope)) $("#swatches").hidden = true;
  showResult("MP3 ready: " + Math.round(blob.size / 1024) + " KB, converted locally. Download it below.",
    { name: file.name.replace(/\\.[^.]+$/, "") + ".mp3", blob }, null,
    "Local run in this tab. No upload, no credits charged.", null, scope);
}
async function runLocalNode(scope) {
  const code = paramValue("code", scope.toolId);
  if (code.length > 100000) throw new Error("Code exceeds 100,000 characters local limit.");
  setStatus("Running Ownerz Node locally in a sandbox. Your code stays on this device...", scope);
  // User code runs only inside an opaque-origin sandboxed iframe whose
  // own CSP allows eval for the local Node shim. The Ownerz page CSP
  // is unchanged and never gains unsafe-eval.
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.style.display = "none";
  const runner = "<!doctype html><meta charset=utf-8>"
    + "<meta http-equiv='Content-Security-Policy' content='default-src &#39;none&#39;; script-src &#39;unsafe-inline&#39; &#39;unsafe-eval&#39; https://esm.sh; connect-src https://esm.sh'>"
    + "<script type=module>"
    + "const lines=[];const log=(...a)=>lines.push(a.map(String).join(' '));"
    + "addEventListener('message',async(e)=>{try{"
    + "const mod=await import('https://esm.sh/almostnode@0.2.14');"
    + "const container=mod.createContainer();const original=console.log;console.log=log;"
    + "let result;try{result=container.execute(String(e.data&&e.data.code||''));}finally{console.log=original;}"
    + "if(result&&result.exports!==undefined)lines.push('exports: '+JSON.stringify(result.exports));"
    + "parent.postMessage({ownerzLocalNode:true,ok:true,text:lines.join('\\n')||'(no output)'},'*');"
    + "}catch(err){parent.postMessage({ownerzLocalNode:true,ok:false,error:String(err&&err.message||err||'Local code failed')},'*');}});"
    + "parent.postMessage({ownerzLocalNodeReady:true},'*');"
    + "<" + "/script>";
  const result = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error("Ownerz Node timed out locally. Simplify the code and retry; nothing was uploaded or charged.")); }, 20000);
    function cleanup() { clearTimeout(timer); removeEventListener("message", onMessage); frame.remove(); }
    function onMessage(event) {
      if (event.source !== frame.contentWindow || !event.data) return;
      if (event.data.ownerzLocalNodeReady) { frame.contentWindow.postMessage({ code }, "*"); return; }
      if (!event.data.ownerzLocalNode) return;
      cleanup();
      if (event.data.ok) resolve(String(event.data.text || "(no output)"));
      else reject(new Error("Local code error: " + String(event.data.error || "failed") + ". Nothing was uploaded or charged."));
    }
    addEventListener("message", onMessage);
    frame.srcdoc = runner;
    document.body.append(frame);
  });
  if (isCurrentScope(scope)) $("#swatches").hidden = true;
  showResult(result, { name: "ownerz-node-output.txt", text: result, type: "text/plain" }, null,
    "Local sandboxed run in this tab. Nothing uploaded, no credits charged. Only run code you trust.", null, scope);
}
async function runLocalResize(file, scope) {
  const width = Math.min(2048, Math.max(16, Math.round(Number(paramValue("width", scope.toolId)) || 1024)));
  const format = paramValue("format", scope.toolId) || "webp";
  const quality = Math.min(100, Math.max(1, Math.round(Number(paramValue("quality", scope.toolId)) || 82))) / 100;
  const bitmap = await createImageBitmap(file); assertLocalImage(file, bitmap);
  const scale = Math.min(1, width / bitmap.width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/" + format, quality));
  if (!blob) throw new Error("This browser could not encode " + format + ". Try PNG or JPEG.");
  const ext = format === "jpeg" ? "jpg" : format;
  showResult("Resized to " + canvas.width + "x" + canvas.height + " " + format.toUpperCase() + ": " + Math.round(file.size / 1024) + " KB -> " + Math.round(blob.size / 1024) + " KB, locally.",
    { name: file.name.replace(/\.[^.]+$/, "") + "-" + canvas.width + "w." + ext, blob }, null,
    "Local run in this tab. No upload, no credits charged.", null, scope);
}
async function runLocalQr(scope) {
  const text = paramValue("text", scope.toolId).trim();
  if (!text) throw new Error("Enter text or a URL first.");
  const size = Math.min(1024, Math.max(128, Math.round(Number(paramValue("size", scope.toolId)) || 512)));
  setStatus("Loading the local QR generator. Your text stays on this device...", scope);
  const mod = await import("https://esm.sh/qrcode@1.5.4");
  const QRCode = mod.default || mod;
  const dataUrl = await QRCode.toDataURL(text, { width: size, margin: 2, errorCorrectionLevel: "M" });
  const base64 = dataUrl.split(",")[1] || "";
  showResult("QR code ready (" + size + "px PNG) for: " + text,
    { name: "ownerz-qr.png", base64, type: "image/png" }, null,
    "Local run in this tab. No upload, no credits charged.", null, scope);
}
async function runHosted(tool, scope) {
  const key = apiKey();
  if (!key && !sessionActive) throw new Error("Connect your wallet above first, or paste an API key. Local free tools need no account.");
  setStatus("Running...", scope);
  if (tool.id === "wikipedia_search") { wikipediaHistory = []; wikipediaCurrent = null; }
  if (isCurrentScope(scope)) $("#swatches").hidden = true;
  const input = await buildInput(tool);
  const data = await fetchJson("/api/run", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tool_id: tool.id, input, idempotency_key: "web-" + crypto.randomUUID() }),
  });
  const result = data.result || {};
  let spec = null;
  let text = typeof result.markdown === "string" ? result.markdown
    : typeof result.text === "string" ? result.text
    : typeof result.summary === "string" ? result.summary
    : null;
  if (result.pdf_base64) {
    spec = { name: "ownerz-document.pdf", base64: result.pdf_base64, type: "application/pdf" };
    text = "PDF ready: " + Math.max(1, Math.round(result.pdf_base64.length * 0.75 / 1024)) + " KB. Use Download result below; the signed receipt is under the result.";
  } else if (result.file_base64 && !result.image_base64) {
    spec = { name: "ownerz-cleaned." + (result.extension || "bin"), base64: result.file_base64, type: result.mime_type || "application/octet-stream" };
    text = "Cleaned " + String(result.format || "file").toUpperCase() + " ready: " + Math.max(1, Math.round(result.file_base64.length * 0.75 / 1024)) + " KB. Removed: " + JSON.stringify(result.removed || {}) + ". Use Download result below.";
  } else if (result.image_base64) {
    spec = { name: "ownerz-image." + (result.format === "jpeg" ? "jpg" : result.format === "webp" ? "webp" : "png"), base64: result.image_base64, type: "image/" + (result.format || "png") };
    text = "Image ready: " + String(result.format || "png").toUpperCase() + ", " + Math.max(1, Math.round(result.image_base64.length * 0.75 / 1024)) + " KB. Preview above; use Download result for the full file.";
  } else if (text === null) {
    text = JSON.stringify(result, (k, v) => k.endsWith("_base64") ? "[binary, use Download]" : v, 2);
  }
  if (!spec && text) spec = tool.id === "wikipedia_search"
    ? { name: "ownerz-wikipedia.json", text, type: "application/json" }
    : { name: "ownerz-result.txt", text, type: "text/plain" };
  const balance = await fetchJson("/api/balance", {}).catch(() => null);
  showResult(text, spec, data.receipt,
    "Charged " + (data.credits ?? data.quote_credits ?? "?") + " credits." + (balance ? " Balance now: " + balance.available_credits + " credits." : ""), null, scope);
  if (tool.id === "wikipedia_search") renderWikipediaResult(result, scope, false);
  if (Array.isArray(result.palette)) renderSwatches(result.palette, scope);
  setStatus("Done. Receipt signed; result available for one hour.", scope);
  refreshBalance();
}


// ZOR time session: token kept in memory only (never localStorage, never
// in a URL). Countdown warns at <=2 minutes or <=20% left; Extend adds
// +10 minutes on the same token.
let zorSession = { token: null, expiresAt: 0, packMinutes: 0, timer: null };
function zorRemaining() { return Math.max(0, zorSession.expiresAt - Math.floor(Date.now() / 1000)); }
function zorTick() {
  const button = $("#zorExtend");
  if (!zorSession.token) { button.hidden = true; return; }
  const left = zorRemaining();
  const warn = left > 0 && (left <= 120 || left <= zorSession.packMinutes * 60 * 0.2);
  button.hidden = !(currentTool() && currentTool().id === "zor_proxy");
  button.textContent = "Extend +10 min · 12 credits (" + Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0") + " left)";
  // The countdown keeps running in the background, but its warnings
  // belong to ZOR only: never write them into another tool's status.
  if (modalOpen && selectedId === "zor_proxy") {
    if (warn) setStatus("Warning: ZOR session time running out, " + left + " seconds left. Extend +10 min for 12 credits without losing the session.");
    if (left <= 0) setStatus("ZOR session expired. Extend within 5 minutes to keep it, or buy a new pack.");
  }
  zorMeter(null);
}
function zorStartTimer(session) {
  zorSession.expiresAt = session.expires_at;
  zorSession.packMinutes = session.pack_minutes || zorSession.packMinutes;
  if (zorSession.timer) clearInterval(zorSession.timer);
  zorSession.timer = setInterval(zorTick, 1000);
  zorTick();
}
$("#zorExtend").addEventListener("click", async () => {
  const scope = captureScope("zor_proxy");
  const button = $("#zorExtend"); button.disabled = true;
  try {
    const data = await fetchJson("/api/zor/extend", { method: "POST", headers: { "content-type": "application/json", "x-zor-session": zorSession.token }, body: "{}" });
    if (data.session) zorStartTimer(data.session);
    setStatus("Extended +10 minutes on the same session. " + data.session.time_remaining_seconds + " seconds left.", scope);
    refreshBalance();
  } catch (error) { setStatus(error.message, scope); }
  finally { button.disabled = false; zorTick(); }
});


// ZOR live browser inside the modal: address bar, back/forward/reload,
// sandboxed iframe rendering proxied HTML (srcdoc). Links inside the
// frame postMessage back here and are fetched through the authenticated
// session endpoint, so navigation stays in the proxy and the token
// never appears in a URL. Page scripts/forms are stripped server-side;
// the only script in the frame is Ownerz's click interceptor.
let zorHistory = [];
let zorHistoryIndex = -1;
let zorBlobUrls = [];
function zorMeter(session) {
  const meter = $("#zorMeter");
  if (!zorSession.token) { meter.textContent = "ZOR session: buy a time pack to browse. Scripts and forms disabled in the proxied view."; meter.classList.remove("warn"); return; }
  const left = zorRemaining();
  const warn = left <= 120 || left <= zorSession.packMinutes * 60 * 0.2;
  meter.classList.toggle("warn", warn);
  meter.textContent = (warn ? "Warning: session time running out · " : "ZOR session · ")
    + Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0") + " left"
    + (session ? " · " + session.requests_remaining + " fetches · " + Math.round(session.bytes_remaining / 1000000) + " MB left" : "")
    + " · Extend +10 min · 12 credits";
}
async function zorEnsureSession(scope) {
  if (!apiKey() && !sessionActive) throw new Error("Connect your wallet above first, or paste an API key.");
  if (zorSession.token && zorRemaining() > 0) return;
  setStatus("Buying ZOR time pack...", scope);
  const bought = await fetchJson("/api/zor/sessions", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ minutes: Number(paramValue("pack", "zor_proxy") || 10), idempotency_key: "web-zor-" + crypto.randomUUID() }) });
  zorSession.token = bought.session_token;
  zorStartTimer(bought);
  zorMeter(bought);
  refreshBalance();
}
async function zorNavigate(rawUrl, push, scope) {
  scope = scope || captureScope("zor_proxy");
  let url = String(rawUrl || "").trim();
  if (!url) throw new Error("Enter a site URL first.");
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = "https://" + url;
  await zorEnsureSession(scope);
  setStatus("Loading through ZOR...", scope);
  const data = await fetchJson("/api/zor/browse", { method: "POST",
    headers: { "content-type": "application/json", "x-zor-session": zorSession.token },
    body: JSON.stringify({ url }) });
  let html = data.html;
  for (const blobUrl of zorBlobUrls) URL.revokeObjectURL(blobUrl);
  zorBlobUrls = [];
  for (const imageUrl of (data.images || []).slice(0, 12)) {
    try {
      const response = await fetch("/api/zor/asset", { method: "POST",
        headers: { ...authHeaders(), "content-type": "application/json", "x-zor-session": zorSession.token },
        body: JSON.stringify({ url: imageUrl }) });
      if (!response.ok) continue;
      const blobUrl = URL.createObjectURL(await response.blob());
      zorBlobUrls.push(blobUrl);
      html = html.split('data-zor-img="' + imageUrl + '"').join('src="' + blobUrl + '"');
    } catch {}
  }
  html = html.replace(/data-zor-img="[^"]*"/g, "");
  const frame = $("#zorFrame");
  frame.srcdoc = html;
  $("#zorAddress").value = data.final_url;
  // #param-url also exists in other tools (website_screenshot): only
  // mirror the address while ZOR is the tool on screen.
  if (isCurrentScope(scope)) {
    const urlField = document.querySelector("#param-url");
    if (urlField) urlField.value = data.final_url;
  }
  if (push !== false) {
    zorHistory = zorHistory.slice(0, zorHistoryIndex + 1);
    zorHistory.push(data.final_url);
    zorHistoryIndex = zorHistory.length - 1;
  }
  $("#zorBack").disabled = zorHistoryIndex <= 0;
  $("#zorForward").disabled = zorHistoryIndex >= zorHistory.length - 1;
  if (data.session) { zorStartTimer(data.session); zorMeter(data.session); }
  setStatus(data.session && data.session.warning ? data.session.warning_message
    : "Loaded through ZOR" + (data.title ? ": " + data.title : "") + ". Scripts and forms disabled.", scope);
}
window.addEventListener("message", (event) => {
  if (!modalOpen || selectedId !== "zor_proxy") return;
  if (!event.data || event.data.type !== "zor-navigate") return;
  const frame = $("#zorFrame");
  if (event.source !== frame.contentWindow) return;
  zorNavigate(event.data.url, true).catch((error) => setStatus(error.message, captureScope("zor_proxy")));
});
$("#zorGo").addEventListener("click", () => zorNavigate($("#zorAddress").value, true).catch((error) => setStatus(error.message, captureScope("zor_proxy"))));
$("#zorAddress").addEventListener("keydown", (event) => {
  if (event.key === "Enter") { event.preventDefault(); zorNavigate($("#zorAddress").value, true).catch((error) => setStatus(error.message, captureScope("zor_proxy"))); }
});
$("#zorBack").addEventListener("click", () => {
  if (zorHistoryIndex <= 0) return;
  zorHistoryIndex -= 1;
  zorNavigate(zorHistory[zorHistoryIndex], false).catch((error) => setStatus(error.message, captureScope("zor_proxy")));
});
$("#zorForward").addEventListener("click", () => {
  if (zorHistoryIndex >= zorHistory.length - 1) return;
  zorHistoryIndex += 1;
  zorNavigate(zorHistory[zorHistoryIndex], false).catch((error) => setStatus(error.message, captureScope("zor_proxy")));
});
$("#zorReload").addEventListener("click", () => {
  const current = zorHistory[zorHistoryIndex] || $("#zorAddress").value;
  zorNavigate(current, false).catch((error) => setStatus(error.message, captureScope("zor_proxy")));
});

async function runPanel(tool, scope) {
  if (!apiKey() && !sessionActive) throw new Error("Connect your wallet above first, or paste an API key. This tool is tied to your account.");
  setStatus(tool.id === "payment_links" ? "Creating payment link..." : tool.id === "hosted_memory" ? "Storing encrypted memory..." : tool.id === "private_channels" ? "Creating private channel..." : tool.id === "paid_file_unlock" ? "Encrypting file and creating unlock..." : tool.id === "usernames" ? "Generating your key in this tab and registering..." : tool.id === "privacy_bridge" ? "Starting testnet bridge in your wallets..." : tool.id === "season_1" ? "Loading Season 1..." : "Creating badge claim link...", scope);
  let data, url, headline;
  if (tool.id === "proton_translate") {
    if (!paramValue("text", tool.id).trim()) throw new Error("Paste text to translate first.");
    const keyField = document.querySelector("#param-lumo_api_key");
    const sessionKey = keyField ? keyField.value.trim() : "";
    if (keyField) keyField.value = "";
    data = await fetchJson("/api/proton-translate", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: paramValue("text", tool.id), target: paramValue("target", tool.id),
        formality: paramValue("formality", tool.id) || undefined,
        lumo_api_key: sessionKey || undefined }) });
    headline = data.translations.map((t) => t.text).join("\\n\\n") +
      "\\n\\n— Proton Translate (" + data.mode + ", " + data.characters + " characters" +
      (data.credits ? ", " + data.credits + " credits" : ", no Ownerz credits") + ")";
  } else if (tool.id === "payment_links") {
    data = await fetchJson("/api/payment-links", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ amount_usd: paramValue("amount_usd", tool.id).trim(), accepted_assets: paramValue("accepted_assets", tool.id).split(","),
        mode: paramValue("mode", tool.id), note: paramValue("note", tool.id) || undefined,
        expires_in_seconds: Number(paramValue("ttl", tool.id)) }) });
    url = data.url;
    headline = "Payment link ready: " + data.amount_display + " · " + data.allowed_modes + "\\n" + url +
      "\\n\\nShare the link or QR. The payout goes to your wallet address via escrow; no credits are issued.";
  } else if (tool.id === "hosted_memory") {
    if (!paramValue("text", tool.id).trim()) throw new Error("Write the memory text first.");
    data = await fetchJson("/api/hosted-memory", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: paramValue("text", tool.id), source: paramValue("source", tool.id) || undefined,
        tags: paramValue("tags", tool.id) || undefined, retention_days: Number(paramValue("retention_days", tool.id) || 30),
        idempotency_key: "web-mem-" + crypto.randomUUID() }) });
    headline = "Hosted memory stored encrypted: " + data.memory_id + "\\nExpires " +
      new Date(data.expires_at * 1000).toISOString() + " (" + data.retention_days + " days, " + data.byte_size + " bytes)" +
      "\\nCharged " + data.credits_charged + " credits. Balance: " + data.balance_credits + " credits." +
      "\\n\\nWarnings appear on your account before expiry; extend +30 days for " + data.extend.credits +
      " credits or it is deleted after the 7-day grace period. Local remember stays free.";
    refreshBalance();
  } else if (tool.id === "private_channels") {
    // Secret generated in this tab only; server gets verifier + ciphertext.
    const secretBytes = crypto.getRandomValues(new Uint8Array(32));
    const secret = [...secretBytes].map((b) => b.toString(16).padStart(2, "0")).join("");
    const enc = new TextEncoder();
    const shaHex = async (text) => [...new Uint8Array(await crypto.subtle.digest("SHA-512", enc.encode(text)))]
      .map((b) => b.toString(16).padStart(2, "0")).join("");
    const accessToken = await shaHex("ownerz-channel-access-v2:" + secret);
    const accessVerifier = await shaHex(accessToken);
    const channelName = paramValue("name", tool.id).trim();
    // Wallet recovery by default: seal the secret to the account
    // recovery key in this tab (setup signs once if needed) so the
    // chat reopens with the wallet on any browser, not only from a
    // link cached here. If the wallet cannot sign, say so plainly
    // and let the user choose link-only instead of failing silently.
    let recoveryEnvelope = null;
    const ttlSeconds = Number(paramValue("ttl", tool.id) || 86400);
    const lifetimeCredits = ttlSeconds <= 3600 ? 2 : ttlSeconds <= 86400 ? 5 : 15;
    const recoveryStorageCredits = Math.max(1, Math.ceil(ttlSeconds / 86400));
    try {
      setStatus("Sealing chat key to your wallet recovery key (check your wallet if it asks to sign)…", scope);
      recoveryEnvelope = await window.OwnerzChannelRecovery.sealSecret(secret, null);
    } catch (error) {
      if (!confirm("Wallet recovery could not be set up: " + error.message + "\\n\\nCreate a link-only chat instead for exactly " + lifetimeCredits + " credits? That is " + recoveryStorageCredits + " credit" + (recoveryStorageCredits === 1 ? "" : "s") + " less than the " + (lifetimeCredits + recoveryStorageCredits) + "-credit wallet-recovery quote because no sealed-key storage is saved. It will open only from the full link, on any browser that has it.")) {
        throw new Error("Chat not created. Set up wallet recovery in Private chats, then retry. Nothing was charged.");
      }
      setStatus("Exact link-only quote confirmed: " + lifetimeCredits + " credits. Creating chat…", scope);
    }
    data = await fetchJson("/api/private-channels", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ access_verifier: accessVerifier,
        recovery_envelope: recoveryEnvelope || undefined, max_members: Number(paramValue("max_members", tool.id) || 10),
        expires_in_seconds: Number(paramValue("ttl", tool.id) || 86400),
        allow_files: paramValue("allow_files", tool.id) === "true",
        allow_payments: paramValue("allow_payments", tool.id) === "true",
        message_ttl_seconds: Number(paramValue("message_ttl_seconds", tool.id) || 0),
        token_gate_mode: paramValue("token_gate_mode", tool.id) || "off",
        token_gate_token: paramValue("token_gate_token", tool.id) || "STRK",
        token_gate_threshold: paramValue("token_gate_threshold", tool.id) || "0",
        token_gate_recheck_seconds: Number(paramValue("token_gate_recheck_seconds", tool.id) || 86400),
        idempotency_key: "web-chan-" + crypto.randomUUID() }) });
    url = data.channel_url + "#k=" + secret;
    const savedScope = await channelLinkScope();
    const savedLink = window.OwnerzChannelLinks.save(savedScope, url);
    headline = "Private channel ready" + (channelName ? ": " + channelName : "") + " · up to " + data.max_members +
      " members · expires " + new Date(data.expires_at * 1000).toISOString() + "\\n" + url +
      "\\n\\nShare the full link only with invited people: the #k= fragment is the key and never reaches Ownerz. " +
      (data.recovery && data.recovery.saved
        ? "Wallet recovery saved: reopen it in Private chats on any browser by signing with your wallet; Ownerz stores the sealed key as ciphertext only and deletes it with the chat. "
        : "Link-only chat: no wallet recovery was sealed, so keep the full link somewhere safe. ") +
      (savedLink ? "A copy is also cached in this browser; remove it any time. " : "") +
      "Files: " + (data.allow_files ? "on" : "off") + " · Payments: " + (data.allow_payments ? "on" : "off") +
      " · Ephemeral: " + (data.message_ttl_seconds ? (data.message_ttl_seconds >= 3600 ? "1 hour" : "5 minutes") : "off") +
      " (immutable, chosen at creation). Charged " + data.credits_charged + " credits. Balance: " + data.balance_credits + " credits.";
    refreshBalance();
  } else if (tool.id === "paid_file_unlock") {
    const file = paramFile("file", tool.id);
    if (!file) throw new Error("Choose the file to sell first.");
    if (file.size < 1 || file.size > 5 * 1024 * 1024) throw new Error("File must be 1 byte to 5 MB.");
    if (!paramValue("title", tool.id).trim()) throw new Error("Give the listing a public title first.");
    // Encrypt in this tab with a random file key; Ownerz escrows the
    // wrapped key and releases it only after verified payment.
    const b64 = (bytes) => { let out = ""; const view = new Uint8Array(bytes);
      for (let i = 0; i < view.length; i += 0x8000) out += String.fromCharCode(...view.subarray(i, i + 0x8000));
      return btoa(out); };
    const rawKey = crypto.getRandomValues(new Uint8Array(32));
    const key = await crypto.subtle.importKey("raw", rawKey, { name: "AES-GCM" }, false, ["encrypt"]);
    const seal = async (bytes) => { const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, bytes);
      return { ciphertext: b64(data), iv: b64(iv) }; };
    const plain = new Uint8Array(await file.arrayBuffer());
    // Known-hash preflight before encryption/upload: only SHA-256 leaves.
    const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", plain))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const reputation = await fetchJson("/api/run", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ tool_id: "file_reputation", input: { sha256: digest }, idempotency_key: "web-reputation-" + crypto.randomUUID() }) })
      .then((d) => d.result || {}).catch(() => ({ verdict: "unavailable" }));
    if (reputation.verdict === "known_malware") throw new Error("Blocked: this file matches a known-malware hash. It was not encrypted or uploaded. Report a false positive via support with the hash only.");
    if (reputation.verdict === "unknown" || reputation.verdict === "unavailable") setStatus("Hash check: " + reputation.verdict + ". Unknown does not mean safe; continuing. Encrypting file...", scope);
    const chunks = [];
    for (let offset = 0; offset < plain.length; offset += 256 * 1024) {
      chunks.push(await seal(plain.slice(offset, offset + 256 * 1024)));
    }
    const meta = await seal(new TextEncoder().encode(JSON.stringify(
      { name: file.name, type: file.type || "application/octet-stream", size: file.size })));
    // Optional password gate: derive locally with PBKDF2-HMAC-SHA-512;
    // only salt + SHA-512 verifier are sent, never the password.
    let passwordGate = {};
    const unlockPassword = paramValue("password", tool.id);
    if (unlockPassword) {
      if (unlockPassword.length < 8) throw new Error("Use a password of at least 8 characters, or leave it empty.");
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const iterations = 310000;
      const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(unlockPassword), "PBKDF2", false, ["deriveBits"]);
      const derived = await crypto.subtle.deriveBits(
        { name: "PBKDF2", hash: "SHA-512", salt, iterations }, material, 256);
      const verifier = await crypto.subtle.digest("SHA-512", derived);
      const hex = [...new Uint8Array(verifier)].map((b) => b.toString(16).padStart(2, "0")).join("");
      passwordGate = { password_salt: b64(salt), password_verifier: hex, password_iterations: iterations };
    }
    data = await fetchJson("/api/paid-file-unlocks", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: paramValue("title", tool.id).trim(),
        description: paramValue("description", tool.id) || undefined,
        amount_usd: paramValue("amount_usd", tool.id).trim(), accepted_assets: paramValue("accepted_assets", tool.id).split(","),
        mode: paramValue("mode", tool.id), expires_in_seconds: Number(paramValue("ttl", tool.id) || 604800),
        plaintext_size: file.size, metadata_ciphertext: meta.ciphertext, metadata_iv: meta.iv,
        file_key_base64: b64(rawKey), chunks, ...passwordGate,
        idempotency_key: "web-unlock-" + crypto.randomUUID() }) });
    url = data.url;
    headline = "Paid file unlock ready: " + data.title + " · " + data.amount_display + " · " + data.allowed_modes + "\\n" + url +
      "\\n\\nShare the link or QR. The buyer downloads only after verified payment; payout goes to your wallet address via escrow, no credits issued for the sale." +
      "\\nStorage listing fee charged: " + data.credits_charged + " credits. Balance: " + data.balance_credits + " credits." +
      "\\n" + data.crypto;
    refreshBalance();
  } else if (tool.id === "usernames") {
    const username = paramValue("username", tool.id).trim().replace(/^@/, "").toLowerCase();
    if (!username) throw new Error("Type the username first.");
    const check = await fetchJson("/api/usernames/check/" + encodeURIComponent(username), {});
    if (!check.available) throw new Error(check.username + " is already registered.");
    // Keypair generated in this tab; only the public key is sent.
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
    const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
    // Dual PQC credential where the browser exposes ML-DSA-44 natively.
    let pqcPublicSpki = null, pqcPrivatePkcs8 = null, pqcPairRef = null;
    try {
      const pqcPair = await crypto.subtle.generateKey({ name: "ML-DSA-44" }, true, ["sign", "verify"]); pqcPairRef = pqcPair;
      const b64 = (buf) => { let out = ""; const v = new Uint8Array(buf);
        for (let i = 0; i < v.length; i += 0x8000) out += String.fromCharCode(...v.subarray(i, i + 0x8000));
        return btoa(out); };
      pqcPublicSpki = b64(await crypto.subtle.exportKey("spki", pqcPair.publicKey));
      pqcPrivatePkcs8 = b64(await crypto.subtle.exportKey("pkcs8", pqcPair.privateKey));
    } catch { /* browser without ML-DSA: classical-only, declared in result */ }
    const publicKeyJwk = { kty: "EC", crv: "P-256", x: publicJwk.x, y: publicJwk.y };
    const regChallenge = await fetchJson("/api/usernames/registration-challenge", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, public_key_jwk: publicKeyJwk, pqc_public_key_spki: pqcPublicSpki || undefined }) });
    const b64sig = (buf) => { let out = ""; const v = new Uint8Array(buf);
      for (let i = 0; i < v.length; i += 0x8000) out += String.fromCharCode(...v.subarray(i, i + 0x8000));
      return btoa(out); };
    const regBytes = new TextEncoder().encode(regChallenge.sign_this);
    const regSignature = b64sig(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, regBytes));
    let regPqcSignature;
    if (pqcPublicSpki) {
      // Re-import is avoided: pqcPair stays in scope from generation above.
      regPqcSignature = b64sig(await crypto.subtle.sign({ name: "ML-DSA-44" }, pqcPairRef.privateKey, regBytes));
    }
    data = await fetchJson("/api/usernames", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username,
        public_key_jwk: publicKeyJwk,
        pqc_public_key_spki: pqcPublicSpki || undefined,
        challenge_id: regChallenge.challenge_id, signature_base64: regSignature,
        pqc_signature_base64: regPqcSignature,
        idempotency_key: "web-user-" + crypto.randomUUID() }) });
    url = data.profile_url;
    headline = "Username registered: " + data.username + "\\n" + url +
      "\\nCharged " + data.credits_charged + " credits. Balance: " + data.balance_credits + " credits." +
      "\\n\\nBACK UP YOUR PRIVATE KEY NOW (shown once, never sent to Ownerz). Losing it loses the name; anyone holding it controls the name:\\n" +
      JSON.stringify(privateJwk) + (pqcPrivatePkcs8 ? "\\nML-DSA-44 private key (PKCS8 base64, also back up; both signatures required):\\n" + pqcPrivatePkcs8 : "\\n(This browser has no native ML-DSA-44, so this name is classical ECDSA-only.)") + "\\n\\n" + data.note;
    refreshBalance();
  } else if (tool.id === "season_1") {
    const action = paramValue("action", tool.id) || "status";
    if (action === "daily_share" || action === "weekly_post") {
      const proofUrl = paramValue("proof_url", tool.id).trim();
      if (!proofUrl) throw new Error("Public post URL is required. Paste the link to your post.");
      let parsedProof; try { parsedProof = new URL(proofUrl); } catch { throw new Error("That is not a valid URL. Paste the full public post link, starting with https://"); }
      if (parsedProof.protocol !== "https:") throw new Error("Use the full https:// link to your public post.");
      data = await fetchJson("/api/season/social-proof", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: action, url: paramValue("proof_url", tool.id).trim() }) });
      headline = "Social proof: " + data.status + " · +" + data.points_awarded + " points\\n\\n" + data.note;
    } else if (action === "claim_referral") {
      if (!paramValue("referral_code", tool.id).trim()) throw new Error("Paste the referral code first.");
      data = await fetchJson("/api/season/referrals/claim", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: paramValue("referral_code", tool.id).trim() }) });
      headline = "Referral claimed: " + data.status + "\\n\\n" + data.note;
    } else if (action === "telegram_link") {
      data = await fetchJson("/api/season/telegram/link-code", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      headline = data.status === "gated"
        ? "Telegram is gated for now.\\n\\n" + data.note
        : "Telegram link code (10 minutes): " + data.code + (data.deep_link ? "\\n" + data.deep_link : "") + "\\n\\n" + data.note;
      url = data.deep_link || null;
    } else if (action === "telegram_confirm") {
      data = await fetchJson("/api/season/telegram/confirm", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirm: true }) });
      headline = "Telegram: " + data.status + "\\n\\n" + data.note;
    } else {
      data = await fetchJson("/api/season/status", {});
      const missionLines = data.missions.map((m) =>
        (m.gated ? "[gated] " : "") + m.title + " · " + m.points + " pts · " + m.cadence +
        " · progress " + m.progress_points + " pts\\n  " + m.proof + " Cap: " + m.cap + ".").join("\\n");
      headline = "Season 1 · " + data.network_label + "\\nPoints: " + data.points_matured +
        " matured" + (data.points_pending ? " + " + data.points_pending + " pending" : "") +
        " of " + data.caps.total + " · social + community " + data.caps.social_community_used +
        "/" + data.caps.social_community + " (today " + data.caps.social_today_used + "/" + data.caps.social_daily +
        ", week " + data.caps.social_week_used + "/" + data.caps.social_weekly + ")" +
        "\\n\\nYour Season 1 code: " + data.share.code + "\\nTracked share link: " + data.share.tracked_link +
        "\\n" + data.share.note +
        "\\n\\nReferral code: " + data.referrals.code + "\\nReferral link: " + data.referrals.link +
        "\\nReferrals: " + data.referrals.verified + " verified, " + data.referrals.pending + " pending" +
        " (cap " + data.referrals.weekly_cap + "/week). " + data.referrals.note +
        "\\n\\nTelegram: " + data.telegram.status + " · link " + data.telegram.link_status + ". " + data.telegram.note +
        "\\n\\nMissions:\\n" + missionLines + "\\n\\n" + data.disclaimer;
      url = data.share.tracked_link;
    }
  } else if (tool.id === "privacy_bridge") {
    // Wallet execution in this popup: recovery intent first, then the
    // user's own EVM/Starknet wallets sign burn, claim, shield/unshield.
    headline = await pbRunBridge({
      direction: paramValue("direction", tool.id), evm_chain: paramValue("evm_chain", tool.id),
      amount_usd: paramValue("amount_usd", tool.id).trim(),
      evm_address: paramValue("evm_address", tool.id).trim(),
      resume_intent_id: paramValue("resume_intent_id", tool.id).trim(),
    }, scope);
    data = {};
  } else {
    if (!paramValue("name", tool.id).trim()) throw new Error("Give the badge a name first.");
    data = await fetchJson("/api/soulbound-badges", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: paramValue("name", tool.id).trim(), event_name: paramValue("event_name", tool.id) || undefined,
        description: paramValue("description", tool.id) || undefined, image_url: paramValue("image_url", tool.id) || undefined,
        max_claims: Number(paramValue("max_claims", tool.id)), expires_in_seconds: Number(paramValue("ttl", tool.id)) }) });
    url = data.claim_url;
    headline = "Badge claim link ready: " + data.name + " · up to " + data.max_claims + " claims\\n" + url +
      "\\n\\nShare the link or QR; each wallet claims one non-transferable badge.";
  }
  // Link/badge results are shareable URLs: Copy only, no file download.
  showResult(headline, url ? null : { name: tool.id + ".txt", text: headline, type: "text/plain" }, null,
    tool.id === "proton_translate" ? "Translated by Proton. Session key never stored or logged." : "Created on your account. Also available over MCP for your agent.", url || null, scope);
  if (data.qr_svg && isCurrentScope(scope)) { const qr = $("#panelQr"); qr.innerHTML = data.qr_svg; qr.hidden = false; }
  setStatus("Done.", scope);
}
async function listPanel(tool, scope) {
  if (!apiKey() && !sessionActive) throw new Error("Connect your wallet above first, or paste an API key.");
  setStatus("Loading...", scope);
  const data = await fetchJson(tool.id === "privacy_bridge" ? "/api/privacy-bridge/intents" : tool.id === "payment_links" ? "/api/payment-links" : tool.id === "hosted_memory" ? "/api/hosted-memory" : tool.id === "private_channels" ? "/api/private-channels" : tool.id === "paid_file_unlock" ? "/api/paid-file-unlocks" : tool.id === "usernames" ? "/api/usernames" : tool.id === "season_1" ? "/api/season/history?limit=20" : "/api/soulbound-badges", {});
  const savedScope = tool.id === "private_channels" ? await channelLinkScope() : "guest";
  const items = tool.id === "privacy_bridge" ? (data.privacy_bridge_intents || []) : tool.id === "payment_links" ? (data.payment_links || []) : tool.id === "hosted_memory" ? (data.memories || []) : tool.id === "private_channels" ? (data.private_channels || []) : tool.id === "paid_file_unlock" ? (data.paid_file_unlocks || []) : tool.id === "usernames" ? (data.usernames || []) : tool.id === "season_1" ? (data.events || []) : (data.soulbound_badges || []);
  const lines = items.slice(0, 20).map((item) => tool.id === "season_1"
    ? "+" + item.points + " pts · " + item.kind + " · " + item.category + " · " + item.state +
      " · " + item.period_day + (item.matures_at && item.state === "pending" ? " · matures " + new Date(item.matures_at * 1000).toISOString() : "")
    : tool.id === "privacy_bridge"
    ? item.intent_id + " \u00b7 " + item.amount_usd + " USDC \u00b7 " + item.direction + " \u00b7 " + item.evm_chain + " \u00b7 " + item.status +
      (item.burn_tx_hash ? "\\nBurn: " + item.burn_tx_hash : "") +
      (item.claim_tx_hash ? "\\nClaim: " + item.claim_tx_hash : "") +
      "\\n" + item.recovery + (item.status === "completed" ? "" : "\\nResume: paste " + item.intent_id + " in the Resume intent ID field and run again. Never re-pay.")
    : tool.id === "hosted_memory"
    ? item.memory_id + " · " + item.status + " · " + item.byte_size + " bytes · expires " +
      new Date(item.expires_at * 1000).toISOString() + " (" + item.days_remaining + " days left)" +
      (item.warning_message ? "\\nWarning: " + item.warning_message + " Extend +30 days for " + item.extend.credits + " credits." : "")
    : tool.id === "private_channels"
    ? item.channel_id + " · " + item.status + " · " + item.members_joined + "/" + item.max_members + " members · " +
      item.messages + " messages · files " + (item.allow_files ? "on" : "off") + " · payments " +
      (item.allow_payments ? (item.payments_paid || 0) + "/" + (item.payments_total || 0) + " paid" : "off") +
      " · ephemeral " + (item.message_ttl_seconds ? (item.message_ttl_seconds >= 3600 ? "1h" : "5m") : "off") +
      " · expires " + new Date(item.expires_at * 1000).toISOString() + "\\n" +
      ((item.recovery && item.recovery.saved ? "Wallet recovery saved: open in Private chats with your wallet on any browser. " : "No wallet recovery saved yet. ")
        + (window.OwnerzChannelLinks.get(savedScope, item.channel_id)
          || (item.channel_url + " (no link cached in this browser; wallet recovery or the original full link opens it)")))
    : tool.id === "paid_file_unlock"
    ? item.title + " · " + item.amount_display + " · " + item.allowed_modes + " · " + item.status +
      " · " + item.downloads + " downloads" + (item.paid_by ? " · paid by " + item.paid_by : "") +
      " · expires " + new Date(item.expires_at * 1000).toISOString() + "\\n" + item.url
    : tool.id === "payment_links"
    ? item.amount_display + " · " + item.allowed_modes + " · " + item.status + (item.note ? " · " + item.note : "") + "\\n" + item.url +
      (item.release ? "\\nRelease: " + item.release.status : "")
    : tool.id === "usernames"
    ? item.username + " · " + item.status + " · key " + item.public_key_fingerprint + "\\n" + item.profile_url
    : item.name + (item.event_name ? " · " + item.event_name : "") + " · " + item.status + " · " +
      (item.claims_recorded ?? 0) + "/" + item.max_claims + " claimed\\n" + item.claim_url);
  const text = lines.length ? lines.join("\\n\\n") + (items.length > 20 ? "\\n\\nShowing latest 20 of " + items.length + "." : "") : tool.id === "season_1" ? "No points yet." : "Nothing here yet.";
  showResult(text, tool.id === "hosted_memory" ? { name: tool.id + "-list.txt", text, type: "text/plain" } : null, null, items.length + " on your account.", null, scope);
  setStatus("Done.", scope);
}
$("#panelList").addEventListener("click", async () => {
  const tool = currentTool(); const scope = captureScope(tool.id);
  const button = $("#panelList"); button.disabled = true;
  try { resetResult(); await listPanel(tool, scope); } catch (error) { setStatus(error.message, scope); }
  finally { button.disabled = false; }
});

$("#memoryExtend").addEventListener("click", async () => {
  const scope = captureScope("hosted_memory");
  const button = $("#memoryExtend"); button.disabled = true;
  try {
    if (!apiKey() && !sessionActive) throw new Error("Connect your wallet above first, or paste an API key.");
    const data = await fetchJson("/api/hosted-memory/notifications", {});
    if (!data.notifications.length) { setStatus("No hosted memories expiring soon. Nothing to extend.", scope); return; }
    let total = 0;
    for (const note of data.notifications) {
      const out = await fetchJson("/api/hosted-memory/extend", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ memory_id: note.memory_id, days: 30 }) });
      total += out.credits_charged;
    }
    setStatus("Extended " + data.notifications.length + " expiring memor" + (data.notifications.length === 1 ? "y" : "ies") +
      " by 30 days for " + total + " credits.", scope);
    loadMemoryWarnings(); refreshBalance();
    if (isCurrentScope(scope)) { resetResult(); await listPanel(toolById("hosted_memory"), scope); }
  } catch (error) { setStatus(error.message, scope); }
  finally { button.disabled = false; }
});

function validateNumberParams(tool) {
  for (const param of tool.params || []) {
    if (param.type !== "number") continue;
    const raw = paramValue(param.name, tool.id).trim();
    if (!raw && param.optional) continue;
    const value = Number(raw);
    const min = param.min ?? 0;
    if (!Number.isFinite(value) || value < min || (param.max != null && value > param.max)) {
      throw new Error(param.label + " must be between " + min + " and " + (param.max ?? "no maximum") + ". Negative amounts are not accepted; nothing was charged.");
    }
  }
}
$("#runButton").addEventListener("click", async () => {
  const tool = currentTool();
  const scope = captureScope(tool.id);
  const button = $("#runButton");
  // Quote gate: never run chargeable work without a fresh exact quote
  // for this exact input, and never above a known insufficient balance.
  if (isChargeable(tool)) {
    const fresh = quoteGateState.state === "quoted" && quoteGateState.fingerprint === inputFingerprint(tool);
    if (!fresh) {
      setStatus("Exact quote first. Nothing charged.", scope);
      requestQuote(tool, true);
      return;
    }
    if (knownBalance !== null && quoteGateState.credits > knownBalance) {
      applyQuoteGate(tool);
      setStatus("Not enough credits. Nothing charged.", scope);
      return;
    }
  }
  if (tool.id === "private_channels" && channelConfirmedFingerprint !== inputFingerprint(tool)) {
    channelConfirmedFingerprint = inputFingerprint(tool);
    const box = $("#confirmSummary");
    const ttl = Number(paramValue("ttl", tool.id) || 86400);
    const gateMode = paramValue("token_gate_mode", tool.id) || "off";
    const lines = [
      "Lifetime: " + (ttl <= 3600 ? "1 hour" : ttl <= 86400 ? "24 hours" : "7 days") + " · up to " + (paramValue("max_members", tool.id) || 10) + " members",
      "Encrypted files: " + (paramValue("allow_files", tool.id) === "true" ? "on" : "off") + " · Payments in chat: " + (paramValue("allow_payments", tool.id) === "true" ? "on" : "off"),
      "Ephemeral messages: " + (Number(paramValue("message_ttl_seconds", tool.id) || 0) >= 3600 ? "auto-delete after 1 hour" : Number(paramValue("message_ttl_seconds", tool.id) || 0) > 0 ? "auto-delete after 5 minutes" : "off"),
      gateMode === "off" ? "Token gate: off" : "Token gate: " + (gateMode === "public_read_write" ? "link holders read, cleared members write" : "clearance to read and write") + " · " + (paramValue("token_gate_threshold", tool.id) || "10") + " shielded " + (paramValue("token_gate_token", tool.id) || "STRK") + " + " + poolFeeText + " pool fee",
      "These settings cannot change after creation. Anyone with the full link (including the #k= key) can enter.",
    ];
    box.innerHTML = "";
    const title = document.createElement("strong");
    title.textContent = "Confirm channel settings — cannot change later";
    const list = document.createElement("ul");
    for (const line of lines) { const item = document.createElement("li"); item.textContent = line; list.append(item); }
    box.append(title, list);
    box.hidden = false;
    button.textContent = "Confirm and create · " + priceLabel(quoteGateState.credits, false);
    setStatus("Confirm immutable settings. Nothing charged yet.", scope);
    return;
  }
  button.disabled = true;
  try {
    saveParamValues();
    validateNumberParams(tool);
    resetResult();
    if (tool.runMode === "panel") { await runPanel(tool, scope); return; }
    if (tool.id === "zor_proxy" && paramValue("billing", tool.id) === "session") { await zorNavigate(paramValue("url", tool.id), true, scope); return; }
    if (tool.id === "responsive_preview") { await rpLoad(scope); return; }
    if (tool.id === "local_node") { await runLocalNode(scope); setStatus("Done locally. Nothing uploaded, no credits charged.", scope); return; }
    if (tool.id === "qr_generate") { await runLocalQr(scope); setStatus("Done locally. Nothing uploaded, no credits charged.", scope); return; }
    if (tool.id === "extract_palette" || tool.id === "mp4_to_mp3" || tool.id === "image_resize") {
      const file = paramFile("file", tool.id);
      if (!file) throw new Error("Choose a file first.");
      if (tool.id === "extract_palette") await runLocalPalette(file, scope);
      else if (tool.id === "image_resize") await runLocalResize(file, scope);
      else await runLocalMp4(file, scope);
      setStatus("Done.", scope);
      return;
    }
    if (tool.runMode === "account") {
      const balance = await refreshBalance();
      if (balance === null) throw new Error("Connect your wallet above first, or paste an API key.");
      const text = JSON.stringify({ available_credits: balance, usd_reference: balance / 100 }, null, 2);
      showResult(text, { name: "ownerz-balance.json", text, type: "application/json" }, null, "Account read. No credits charged.", null, scope);
      setStatus("Done.", scope);
      return;
    }
    if (tool.runMode === "local-agent") {
      const text = "Private Brain runs on your device over your own vault. Ownerz never receives your Proton password or files.\\n\\nRun context-agent/ locally, or via MCP local://ownerz-private-brain. Nothing uploaded, no credits charged.";
      showResult(text, null, null, "Local agent tool. No upload, no credits charged.", null, scope);
      setStatus("Runs locally, not in the Worker.", scope);
      return;
    }
    await runHosted(tool, scope);
  } catch (error) { setStatus(error.message, scope); }
  finally { if (isCurrentScope(scope)) applyQuoteGate(tool); else button.disabled = false; }
});

// Responsive preview: plain local iframes at real CSS widths, scaled
// with transform so the site inside sees the true viewport size. It is a
// regular catalog tool: URL/zoom/devices are its workspace parameters and
// the frames render in the shared result area.
const RP_DEVICES = [
  { id: "phone-360", label: "Phone 360", width: 360, height: 740, on: true },
  { id: "phone-390", label: "Phone 390", width: 390, height: 844, on: true },
  { id: "tablet-768", label: "Tablet 768", width: 768, height: 1024, on: true },
  { id: "laptop-1280", label: "Laptop 1280", width: 1280, height: 800, on: false },
  { id: "desktop-1440", label: "Desktop 1440", width: 1440, height: 900, on: false },
];
let rpRotated = false;
let rpCurrentUrl = "";
function renderDeviceChoices() {
  const host = document.querySelector("#param-devices");
  if (!host) return;
  host.innerHTML = "";
  for (const device of RP_DEVICES) {
    const label = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox"; box.checked = device.on; box.dataset.device = device.id;
    box.addEventListener("change", () => { device.on = box.checked; rpRender(); });
    label.append(box, document.createTextNode(device.label + "px"));
    host.append(label);
  }
}
function rpScale(device) {
  const zoom = paramValue("zoom") || "fit";
  if (zoom !== "fit") return Number(zoom);
  const stageWidth = Math.max(280, $("#rpStage").clientWidth - 8);
  const width = rpRotated && device.width <= 768 ? device.height : device.width;
  return Math.min(1, stageWidth / width, device.width <= 390 ? 1 : 0.62);
}
function rpRender() {
  if (!modalOpen || selectedId !== "responsive_preview") return;
  const stage = $("#rpStage");
  stage.innerHTML = "";
  if (!rpCurrentUrl) { stage.hidden = true; return; }
  $("#resultEmpty").hidden = true;
  $("#resultBox").hidden = false;
  stage.hidden = false;
  for (const device of RP_DEVICES.filter((d) => d.on)) {
    const rotated = rpRotated && device.width <= 768;
    const width = rotated ? device.height : device.width;
    const height = rotated ? device.width : device.height;
    const scale = rpScale(device);
    const frame = document.createElement("div"); frame.className = "rp-frame";
    const head = document.createElement("div"); head.className = "rp-frame-head";
    head.innerHTML = "<span>" + device.label + " · " + width + "×" + height + " · " + Math.round(scale * 100) + "%</span>";
    const open = document.createElement("button"); open.type = "button"; open.className = "secondary"; open.textContent = "Open";
    open.addEventListener("click", () => window.open(rpCurrentUrl, "_blank", "noopener"));
    head.append(open);
    const viewport = document.createElement("div"); viewport.className = "rp-viewport";
    viewport.style.width = Math.round(width * scale) + "px";
    viewport.style.height = Math.round(height * scale) + "px";
    const iframe = document.createElement("iframe");
    iframe.src = rpCurrentUrl;
    iframe.width = width; iframe.height = height;
    iframe.style.transform = "scale(" + scale + ")";
    iframe.title = device.label + " preview";
    iframe.loading = "lazy";
    iframe.referrerPolicy = "no-referrer";
    iframe.setAttribute("sandbox", "allow-scripts allow-forms allow-popups"); // framed script must not reach this page (session keys live here)
    iframe.dataset.device = device.id;
    viewport.append(iframe);
    frame.append(head, viewport);
    stage.append(frame);
  }
}
function rpShowBlocked(reason) {
  for (const viewport of document.querySelectorAll(".rp-viewport")) {
    const overlay = document.createElement("div");
    overlay.className = "rp-blocked";
    overlay.innerHTML = "<strong>This site blocks embedding.</strong><span></span>";
    overlay.querySelector("span").textContent = reason + " Open it full-size instead; screenshot mode is gated pending a Browser Rendering binding. We never strip a site's framing policy.";
    const button = document.createElement("button"); button.type = "button"; button.textContent = "Open full site";
    button.addEventListener("click", () => window.open(rpCurrentUrl, "_blank", "noopener"));
    overlay.append(button);
    viewport.append(overlay);
  }
}
async function rpLoad(scope) {
  scope = scope || captureScope("responsive_preview");
  let raw = paramValue("url", "responsive_preview").trim();
  if (!raw) { setStatus("Enter a URL first, for example example.com.", scope); return; }
  if (!/^[a-z][a-z0-9+.-]*:/i.test(raw)) raw = "https://" + raw;
  let parsed;
  try { parsed = new URL(raw); } catch { setStatus("That does not look like a valid URL.", scope); return; }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") { setStatus("Only http and https URLs can be previewed.", scope); return; }
  rpCurrentUrl = parsed.toString();
  setStatus("Checking whether " + parsed.hostname + " allows embedding, then loading frames. Ownerz does not proxy the site...", scope);
  $("#resultText").hidden = true;
  $("#downloadButton").hidden = true;
  $("#copyButton").hidden = true;
  $("#receiptInfo").textContent = "Local preview in this tab. No upload, no credits charged.";
  $("#receiptJson").textContent = "Local run: no charge and no receipt.";
  rpRender();
  try {
    const check = await fetchJson("/api/responsive/frame-check?url=" + encodeURIComponent(rpCurrentUrl), {});
    if (!isCurrentScope(scope)) return;
    if (check.finalUrl && check.finalUrl !== rpCurrentUrl) { rpCurrentUrl = check.finalUrl; rpRender(); }
    if (check.frameable === false) {
      setStatus("Blocked by the site: " + check.reason, scope);
      if (isCurrentScope(scope)) rpShowBlocked(check.reason);
    } else if (check.frameable === true) {
      setStatus("Embedding allowed. " + check.reason + " Frames load directly from " + parsed.hostname + " in your browser.", scope);
    } else {
      setStatus(check.reason, scope);
    }
  } catch (error) {
    setStatus("Framing check failed (" + error.message + "). Frames were still loaded below; if they stay blank, the site likely blocks embedding.", scope);
  }
}
$("#paramForm").addEventListener("submit", (event) => { event.preventDefault(); $("#runButton").click(); });
// Enter in a single-line parameter runs the tool. Implicit form submission
// is blocked when a form has several fields and no submit button (the run
// button lives outside the form), so handle it explicitly. Textareas keep
// Enter for new lines.
$("#paramFields").addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  const tag = event.target && event.target.tagName;
  if (tag !== "INPUT" && tag !== "SELECT") return;
  if (event.target.type === "file") return;
  event.preventDefault();
  $("#runButton").click();
});
$("#paramFields").addEventListener("change", (event) => {
  if (event.target.id === "param-zoom" && selectedId === "responsive_preview") rpRender();
});
$("#rpRotate").addEventListener("click", () => { rpRotated = !rpRotated; rpRender(); });
$("#rpReload").addEventListener("click", () => { if (rpCurrentUrl) rpRender(); });
$("#rpOpen").addEventListener("click", () => { if (rpCurrentUrl) window.open(rpCurrentUrl, "_blank", "noopener"); });
window.addEventListener("resize", () => { if (modalOpen && selectedId === "responsive_preview" && rpCurrentUrl && (paramValue("zoom", "responsive_preview") || "fit") === "fit") rpRender(); });
${AGENT_CHAT_JS}
// Initial selection: Season program, deep link (?tool=), or first tool.
const initialTool = new URLSearchParams(window.location.search).get("tool");
selectTool(SEASON_MODE ? "season_1" : toolById(initialTool) ? initialTool : TOOLS[0].id, SEASON_MODE || Boolean(toolById(initialTool)), false);
if (SEASON_MODE) {
  const ref = new URLSearchParams(window.location.search).get("ref");
  if (ref) {
    const action = document.querySelector("#param-action");
    const code = document.querySelector("#param-referral_code");
    if (action) action.value = "claim_referral";
    if (code) code.value = ref.slice(0, 64);
  }
}
</script>
${introHtml()}
<script>${INTRO_JS}</script>
${footerHtml()}
</body>
</html>`;
}
