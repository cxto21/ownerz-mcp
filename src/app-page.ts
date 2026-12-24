// Manual web runner: one central catalog for every Ownerz tool. The grid,
// filters, and workspace parameters are driven by catalog metadata (the
// same manifests agents see over MCP, plus web-only local tools), so every
// tool shares one card pattern and one workspace: parameters, quote,
// privacy, provider, run, download, and receipt. Hosted tools upload
// plaintext to the Worker (declared, never called end-to-end encrypted);
// local tools run in this tab and never upload the file.

import { seasonProgramEntry, webCatalog } from "./app-catalog";
import { NAVBAR_CSS, footerHtml, navbarHtml } from "./navbar";
import { siteHeadHtml } from "./site-meta";
import { AGENT_PROMPT_CSS, agentPromptHtml, agentPromptJs } from "./agent-prompt";
import { INTRO_CSS, INTRO_JS, introHtml } from "./intro";
import { AGENT_CHAT_CSS, AGENT_CHAT_HTML } from "./private-agent-chat";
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
    <p class="small">7-day session, shared with home. Local tools need no account. <span data-net-only="sepolia">100 welcome + 25 trial = 125 initial credits.</span><span data-net-only="mainnet">25 trial credits expiring 30 days after the grant; purchased credits do not expire.</span> Operated by Exponencial INC SAS.</p>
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
const EVERYDAY_TOOL_IDS = ["pdf_merge", "pdf_split", "pdf_compress", "pdf_rotate_pages", "pdf_organize_pages", "pdf_to_images", "images_to_pdf", "pdf_sign_fill", "pdf_password_protect", "pdf_to_word", "office_to_pdf", "ocr_searchable_pdf", "heic_to_jpg", "video_to_gif", "image_batch_convert", "image_compress_target", "image_social_crop", "favicon_generator", "svg_optimize", "png_to_svg", "image_upscale", "image_restore", "image_remove_object", "video_merge", "video_rotate_crop", "video_vertical_resize", "captions_editor", "captions_burn", "audio_silence_remover", "audio_noise_remover", "audio_join", "ringtone_maker", "text_to_speech", "screen_recorder", "teleprompter", "vocal_separator", "password_generator", "passphrase_generator", "zip_create_extract", "file_checksum", "short_link", "bio_page", "poll_maker", "form_builder", "booking_page", "cv_builder", "quote_generator", "receipt_generator", "contract_generator", "currency_converter", "unit_converter", "timezone_converter", "word_counter", "text_cleaner", "file_compare", "seo_meta_preview", "broken_link_checker", "email_auth_check", "email_header_analyzer", "wallet_history_csv", "token_market_brief", "address_risk_check", "signature_verify", "tax_history_export"];
const MEDIA_TOOL_IDS = ["image_filter","image_crop","image_resize_compress","image_convert","image_watermark","image_blur_region","audio_effects","audio_trim","audio_normalize","audio_convert_wav","video_trim","video_mute","video_speed","video_poster","video_extract_audio","video_resize_compress"];
const UX_COPY = ${JSON.stringify({ ladder: privatePreflightLadder(), consequences: { public: paymentModeConsequence("public"), private: paymentModeConsequence("private"), both: paymentModeConsequence("both") }, signing: { payment: signingSheet("payment"), gate: signingSheet("gate") } }).replaceAll("<", "\\u003c")};
</script>
<script src="/assets/app.js?v=0.32.99"></script>
${introHtml()}
<script>${INTRO_JS}</script>
${footerHtml()}
</body>
</html>`;
}
