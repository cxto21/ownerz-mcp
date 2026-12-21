// Landing design alternatives for visual review (/alt1../alt6, noindex).
// Alt 5 "Family Rivers" was approved and promoted to the production
// home (familyRiversHtml below); the alternatives stay for review.
// Same original assets, glass transparency and typography as production;
// only component arrangement differs. The catalog is rendered from the
// live web catalog, grouped by family with search, so it stays visible
// and scalable as tools keep growing. Nothing here replaces the home
// page until a direction is approved.
import { webCatalog } from "./app-catalog";
import { NAVBAR_CSS, footerHtml, navbarHtml } from "./navbar";
import { siteHeadHtml } from "./site-meta";

export const ALT_LANDING_NAMES = [
  "Orbital Atlas",
  "Command Deck",
  "Bento Universe",
  "Agent Terminal",
  "Family Rivers",
  "Minimal Gallery",
] as const;

const FAMILY_LABELS: Record<string, string> = {
  documents: "Documents",
  privacy: "Privacy",
  media: "Media",
  payments: "Payments",
  credentials: "Credentials",
  communications: "Channels",
  "private-brain": "Private Brain",
  agents: "Agents",
  browsing: "Browsing",
  account: "Account",
  safety: "Safety",
};

type AltTool = ReturnType<typeof webCatalog>[number];

function esc(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function shortDescription(tool: AltTool): string {
  const first = tool.description.split(/(?<=[.!?])\s/)[0] ?? tool.description;
  return first.length > 80 ? `${first.slice(0, 79).trimEnd()}…` : first;
}

// Escaped length is what renders in markup; entity expansion (e.g. &#39;)
// must not push a truncated card description past the compact-card budget.
function shortDescriptionHtml(tool: AltTool): string {
  let text = shortDescription(tool);
  while (text.length > 0 && esc(text).length > 81) text = text.slice(0, -2).trimEnd() + "…";
  return esc(text);
}

function familyLabel(family: string): string {
  return FAMILY_LABELS[family] ?? family.replaceAll("-", " ");
}

const TOOL_CARD_VARIANTS = ["card", "row", "line", "chip"] as const;

function toolCard(tool: AltTool, variant: string): string {
  // Variant lands unescaped in a class attribute; allowlist it.
  const safeVariant = (TOOL_CARD_VARIANTS as readonly string[]).includes(variant)
    ? variant
    : "card";
  const search = esc(
    `${tool.title} ${tool.id} ${tool.family} ${(tool.taskKeywords ?? []).join(" ")}`
      .toLowerCase()
      .slice(0, 1024),
  );
  return `<a class="tool tool-${safeVariant}" href="/app?tool=${encodeURIComponent(tool.id)}" data-tool data-family="${esc(tool.family)}" data-search="${search}">
    <span class="tool-top"><span class="tool-family">${esc(familyLabel(tool.family))}</span><span class="tool-price">${esc(tool.priceLabel ?? "Free ($0)")}</span></span>
    <strong>${esc(tool.title)}</strong>
    <span class="tool-desc">${shortDescriptionHtml(tool)}</span>
    <span class="tool-meta">${tool.execution === "local" ? "Runs locally" : "Hosted"} · ${esc(tool.availability ?? "live")}</span>
  </a>`;
}

function grouped(tools: AltTool[]): [string, AltTool[]][] {
  const map = new Map<string, AltTool[]>();
  for (const tool of tools) {
    const list = map.get(tool.family) ?? [];
    list.push(tool);
    map.set(tool.family, list);
  }
  return [...map.entries()].sort((a, b) => b[1].length - a[1].length);
}

function switcher(active: number): string {
  const links = ALT_LANDING_NAMES.map(
    (name, i) =>
      `<a href="/alt${i + 1}"${i + 1 === active ? ' aria-current="page"' : ""}>Alt ${i + 1}<small>${name}</small></a>`,
  ).join("");
  return `<nav class="alt-switch" aria-label="Landing alternatives"><span>Design review</span>${links}<a href="/">Current<small>Production home</small></a></nav>`;
}

function catalogControls(tools: AltTool[], families: [string, AltTool[]][]): string {
  const chips = [
    `<button type="button" data-filter="all" aria-pressed="true">All ${tools.length}</button>`,
    ...families.map(
      ([family, list]) =>
        `<button type="button" data-filter="${esc(family)}" aria-pressed="false">${esc(familyLabel(family))} ${list.length}</button>`,
    ),
  ].join("");
  return `<div class="controls">
    <label class="search"><span>Search ${tools.length} tools</span><input type="search" data-search-input maxlength="128" placeholder="PDF, private payment, channel, OCR…" autocomplete="off"></label>
    <div class="chips" role="group" aria-label="Tool families">${chips}</div>
    <p class="count" data-count role="status" aria-live="polite"></p>
  </div>`;
}

const SHARED_CSS = `
:root{color-scheme:dark;--ink:#eef2ff;--muted:#cbd6f5;--faint:#93a3d4;--line:rgba(143,216,255,.34);--accent:#8fd8ff;--mint:#20dcbe;--violet:#b7a6ff}
*{box-sizing:border-box}html,body{overflow-x:clip}[hidden]{display:none!important}
body{margin:0;min-height:100vh;font-family:Inter,ui-sans-serif,system-ui,sans-serif;color:var(--ink);background:linear-gradient(90deg,rgba(3,5,20,.88),rgba(5,10,42,.62) 48%,rgba(5,7,22,.22)),linear-gradient(180deg,rgba(5,7,22,.12),rgba(5,7,22,.86) 82%,#050716),url("/assets/ownerz_cosmic_background.png?v=0.32.25") center top/cover fixed no-repeat #050716}
main{width:min(1180px,calc(100% - 40px));margin:auto;padding:22px 0 72px}
h1,h2,h3,.tool strong{font-family:Orbitron,Inter,sans-serif;text-transform:uppercase}
h1{font-size:clamp(38px,6.4vw,76px);line-height:1.02;margin:0 0 20px;font-weight:800}
h2{font-size:clamp(24px,3.6vw,40px);line-height:1.12;margin:0 0 12px}
p{color:#dbe4ff;line-height:1.6}.lede{font-size:clamp(18px,2.6vw,23px);max-width:62ch}
.tag,.eyebrow{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.32em;text-transform:uppercase;color:var(--accent)}
.glass{background:linear-gradient(145deg,rgba(16,24,68,.50),rgba(6,10,34,.42));border:1px solid var(--line);border-radius:22px;backdrop-filter:blur(16px) saturate(1.45);-webkit-backdrop-filter:blur(16px) saturate(1.45);box-shadow:0 22px 60px rgba(0,0,0,.30),inset 0 1px 0 rgba(238,242,255,.12)}
.cta{display:flex;flex-wrap:wrap;gap:12px;margin:26px 0}.cta a{font-family:"IBM Plex Mono",monospace;font-size:12px;letter-spacing:.14em;text-transform:uppercase;font-weight:700;text-decoration:none;border-radius:999px;padding:15px 22px;min-height:50px;display:inline-flex;align-items:center}
.cta .primary{background:#eef2ff;color:#07102e}.cta .ghost{color:var(--ink);border:1px solid var(--line);background:rgba(10,16,48,.42);backdrop-filter:blur(10px)}
.alt-switch{position:sticky;bottom:14px;z-index:70;display:flex;gap:8px;align-items:stretch;overflow-x:auto;padding:10px;margin-top:44px;border:1px solid var(--line);border-radius:18px;background:rgba(5,8,28,.78);backdrop-filter:blur(18px);scrollbar-width:none}
.alt-switch::-webkit-scrollbar{display:none}
.alt-switch>span{align-self:center;font-family:"IBM Plex Mono",monospace;font-size:10px;letter-spacing:.22em;text-transform:uppercase;color:var(--accent);padding:0 6px;white-space:nowrap}
.alt-switch a{flex:1 0 auto;text-align:center;color:var(--muted);text-decoration:none;font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.12em;text-transform:uppercase;padding:9px 12px;border-radius:12px;border:1px solid transparent}
.alt-switch a small{display:block;margin-top:3px;font-size:10px;letter-spacing:.04em;text-transform:none;color:var(--faint)}
.alt-switch a[aria-current="page"]{color:#fff;background:rgba(143,216,255,.16);border-color:var(--line)}
.controls{margin:26px 0 18px}.search{display:block}.search span{display:block;font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.24em;text-transform:uppercase;color:var(--accent);margin-bottom:9px}
.search input{width:100%;min-height:54px;border-radius:999px;border:1px solid var(--line);background:rgba(4,7,26,.62);backdrop-filter:blur(12px);color:var(--ink);font-size:16px;padding:14px 20px}
.chips{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}.chips button{min-height:42px;border-radius:999px;border:1px solid var(--line);background:rgba(10,16,48,.42);color:var(--muted);font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.1em;text-transform:uppercase;padding:10px 15px;cursor:pointer}
.chips button[aria-pressed="true"]{background:#eef2ff;color:#07102e;border-color:#eef2ff}
.count{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:var(--faint)}
.tool{display:flex;flex-direction:column;gap:8px;color:var(--ink);text-decoration:none;border:1px solid var(--line);border-radius:18px;padding:18px;background:linear-gradient(145deg,rgba(16,24,68,.50),rgba(6,10,34,.42));backdrop-filter:blur(16px) saturate(1.45);transition:transform .2s,border-color .2s;min-width:0}
.tool:hover{transform:translateY(-3px);border-color:rgba(143,216,255,.65)}
.tool-top{display:flex;justify-content:space-between;gap:10px;align-items:center}
.tool-family,.tool-meta{font-family:"IBM Plex Mono",monospace;font-size:10px;letter-spacing:.18em;text-transform:uppercase;color:var(--accent)}
.tool-price{font-family:"IBM Plex Mono",monospace;font-size:11px;color:#b8f5e8;white-space:nowrap}
.tool strong{font-size:15px;line-height:1.35;letter-spacing:.03em}
.tool-desc{color:var(--muted);font-size:14px;line-height:1.5;flex:1;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;line-clamp:3;overflow:hidden}
.tool-meta{color:var(--faint)}
.more{display:block;margin:22px auto 0;min-height:50px;padding:14px 24px;border-radius:999px;border:1px solid var(--line);background:rgba(10,16,48,.55);color:var(--ink);font-family:"IBM Plex Mono",monospace;font-size:12px;letter-spacing:.14em;text-transform:uppercase;cursor:pointer}
.stats{display:flex;flex-wrap:wrap;gap:10px}.stat{padding:14px 18px}.stat b{display:block;font-family:Orbitron,sans-serif;font-size:26px}.stat span{font-family:"IBM Plex Mono",monospace;font-size:10px;letter-spacing:.18em;text-transform:uppercase;color:var(--muted)}
footer{margin-top:54px;padding:26px;color:var(--muted)}footer img{width:150px;height:auto}
@media(max-width:760px){main{width:calc(100% - 28px);padding-top:14px}h1{font-size:clamp(34px,11vw,48px)}.cta{display:grid}.cta a{justify-content:center}.alt-switch{bottom:8px}.tool{padding:13px 14px;gap:6px;border-radius:15px}.tool strong{font-size:13px}.tool-desc{font-size:12.5px;line-height:1.4;-webkit-line-clamp:2;line-clamp:2}}
@media(prefers-reduced-motion:reduce){.tool{transition:none}}
${NAVBAR_CSS}
`;

const ALT_CSS: Record<number, string> = {
  1: `.hero{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(260px,.75fr);gap:28px;align-items:center;padding:58px 0 30px}
.orbit{position:relative;min-height:420px;display:grid;place-items:center}.orbit img{width:min(300px,72vw);filter:drop-shadow(0 24px 54px rgba(143,216,255,.45))}
.orbit::before,.orbit::after{content:"";position:absolute;border:1px solid rgba(143,216,255,.32);border-radius:50%;inset:8% 4%;transform:rotate(-12deg)}
.orbit::after{inset:20% -4%;transform:rotate(18deg);border-color:rgba(183,166,255,.30)}
.orbit .sat{position:absolute;padding:9px 13px;border-radius:999px;font-family:"IBM Plex Mono",monospace;font-size:10px;letter-spacing:.14em;text-transform:uppercase}
.sat:nth-child(2){top:8%;left:2%}.sat:nth-child(3){top:18%;right:0}.sat:nth-child(4){bottom:14%;left:6%}.sat:nth-child(5){bottom:4%;right:10%}
.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
@media(max-width:900px){.hero{grid-template-columns:1fr}.orbit{min-height:330px}.grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:560px){.grid{grid-template-columns:1fr}}`,
  2: `.deck{display:grid;grid-template-columns:250px minmax(0,1fr);gap:22px;align-items:start;padding-top:34px}
.rail{position:sticky;top:104px;padding:24px}.rail img{width:150px}.rail h1{font-size:38px;margin-top:22px}.rail .cta{display:grid}.rail .chips{display:grid}.rail .chips button{text-align:left}
.rows{display:grid;gap:10px}.tool-row{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:18px;align-items:center;border-radius:16px;padding:16px 18px}
.tool-row .tool-top{grid-column:2;grid-row:1/4;flex-direction:column;align-items:flex-end}.tool-row .tool-desc{font-size:13.5px}
@media(max-width:860px){.deck{grid-template-columns:1fr}.rail{position:static}.rail .chips{display:flex}.tool-row{grid-template-columns:1fr}.tool-row .tool-top{grid-column:1;grid-row:auto;flex-direction:row}}`,
  3: `.bento{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;padding-top:34px}
.bento .hero-cell{grid-column:span 3;padding:38px}.bento .butterfly-cell{display:grid;place-items:center;padding:24px}.butterfly-cell img{width:min(210px,60vw)}
.bento .stat{grid-column:span 1}.bento .wide{grid-column:span 2;padding:26px}.bento .cell{padding:24px}
.grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px}.grid .tool:nth-child(5n+1){grid-column:span 2}
@media(max-width:900px){.bento,.grid{grid-template-columns:repeat(2,minmax(0,1fr))}.bento .hero-cell{grid-column:span 2}}
@media(max-width:560px){.bento,.grid{grid-template-columns:1fr}.bento .hero-cell,.bento .wide,.grid .tool:nth-child(5n+1){grid-column:span 1}}`,
  4: `.terminal{margin-top:34px;padding:0;overflow:hidden}.term-bar{display:flex;gap:8px;align-items:center;padding:14px 18px;border-bottom:1px solid var(--line);font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:var(--muted)}
.term-bar i{width:11px;height:11px;border-radius:50%;background:var(--accent);opacity:.75}.term-bar i:nth-child(2){background:var(--violet)}.term-bar i:nth-child(3){background:var(--mint)}
.term-body{padding:34px}.prompt{font-family:"IBM Plex Mono",monospace;color:#b8f5e8}.prompt::before{content:"> ";color:var(--accent)}
.table{display:grid;border:1px solid var(--line);border-radius:18px;overflow:hidden;background:rgba(4,7,26,.45);backdrop-filter:blur(14px)}
.tool-line{display:grid;grid-template-columns:190px minmax(0,1fr) 150px;gap:16px;align-items:center;border:0;border-bottom:1px solid rgba(143,216,255,.16);border-radius:0;background:transparent;backdrop-filter:none;padding:15px 18px}
.tool-line:hover{transform:none;background:rgba(143,216,255,.08)}.tool-line .tool-top{display:none}.tool-line code{font-family:"IBM Plex Mono",monospace;color:var(--accent);font-size:12px;overflow-wrap:anywhere}
@media(max-width:760px){.term-body{padding:24px 18px}.tool-line{grid-template-columns:1fr;gap:5px}}`,
  5: `.hero{padding:56px 0 22px;max-width:900px}.river{margin-top:34px}.river-head{display:flex;justify-content:space-between;align-items:end;gap:16px;margin-bottom:14px}
.river-head h2{margin:0}.river-head span{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:var(--faint)}
.track{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(270px,330px);gap:14px;overflow-x:auto;padding:4px 2px 18px;scroll-snap-type:x mandatory;scrollbar-width:thin}
.track .tool{scroll-snap-align:start;min-height:210px}
@media(max-width:560px){.track{grid-auto-columns:84vw}}`,
  6: `.hero{text-align:center;padding:64px 0 30px}.hero img{width:min(360px,78vw);height:auto}.hero .lede{margin:auto}.hero .cta{justify-content:center}.hero .stats{justify-content:center;margin-top:8px}
details.family{margin-top:14px;padding:0;overflow:hidden}details.family summary{cursor:pointer;list-style:none;display:flex;justify-content:space-between;gap:16px;align-items:center;padding:22px 24px;font-family:Orbitron,sans-serif;text-transform:uppercase;letter-spacing:.04em}
details.family summary::-webkit-details-marker{display:none}details.family summary span{font-family:"IBM Plex Mono",monospace;font-size:11px;color:var(--accent);letter-spacing:.16em}
.chip-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;padding:0 18px 18px}.tool-chip{padding:16px;border-radius:16px}.tool-chip .tool-desc{display:none}
@media(max-width:900px){.chip-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:560px){.chip-grid{grid-template-columns:1fr}}`,
};

const FILTER_JS = `
(function(){
  var input=document.querySelector("[data-search-input]");
  var chips=[].slice.call(document.querySelectorAll("[data-filter]"));
  var tools=[].slice.call(document.querySelectorAll("[data-tool]"));
  var groups=[].slice.call(document.querySelectorAll("[data-group]"));
  var count=document.querySelector("[data-count]");
  var more=document.querySelector("[data-more]");
  var family="all",expanded=!more,limit=18;
  function apply(){
    var q=(input&&input.value||"").trim().toLowerCase(),shown=0,matched=0;
    tools.forEach(function(tool){
      var ok=(family==="all"||tool.getAttribute("data-family")===family)&&(!q||tool.getAttribute("data-search").indexOf(q)>-1);
      if(ok)matched++;
      var visible=ok&&(expanded||q||family!=="all"||shown<limit);
      tool.hidden=!visible;
      if(visible)shown++;
    });
    groups.forEach(function(group){
      group.hidden=![].slice.call(group.querySelectorAll("[data-tool]")).some(function(t){return !t.hidden;});
      if(q&&group.tagName==="DETAILS"&&!group.hidden)group.open=true;
    });
    if(count)count.textContent="Showing "+shown+" of "+matched+" matching tools";
    if(more)more.hidden=expanded||matched<=limit||Boolean(q)||family!=="all";
  }
  chips.forEach(function(chip){chip.addEventListener("click",function(){
    family=chip.getAttribute("data-filter");
    chips.forEach(function(c){c.setAttribute("aria-pressed",String(c===chip));});
    apply();
  });});
  if(input)input.addEventListener("input",apply);
  if(more)more.addEventListener("click",function(){expanded=true;apply();});
  apply();
})();
`;

function heroCopy(tools: AltTool[], families: [string, AltTool[]][]): string {
  return `<p class="tag">// Private tool registry</p>
  <h1>Private tools for agents.</h1>
  <p class="lede">One growing catalog for people and their agents: sensitive files, private payments, encrypted channels, credentials and memory. Quote before charge, signed receipts, PQC-ready by layer.</p>
  <div class="cta"><a class="primary" href="/app">Open the catalog</a><a class="ghost" href="/developers">Connect MCP</a></div>
  <div class="stats">
    <div class="stat glass"><b>${tools.length}</b><span>Tools live</span></div>
    <div class="stat glass"><b>${families.length}</b><span>Families</span></div>
    <div class="stat glass"><b>125</b><span>Initial credits · 100 welcome + 25 trial = 125 initial credits</span></div>
    <div class="stat glass"><b>Sepolia</b><span>Testnet</span></div>
  </div>`;
}

function bodyFor(
  alt: number,
  tools: AltTool[],
  families: [string, AltTool[]][],
): string {
  const controls = catalogControls(tools, families);
  if (alt === 1) {
    return `<section class="hero"><div>${heroCopy(tools, families)}</div>
      <div class="orbit" aria-hidden="true"><img src="/assets/ownerz-butterfly.webp" alt="">
      ${families.slice(0, 4).map(([f]) => `<span class="sat glass">${esc(familyLabel(f))}</span>`).join("")}</div></section>
      <section><p class="eyebrow">// Orbital Atlas</p><h2>Every tool, in one orbit.</h2>${controls}
      <div class="grid">${tools.map((t) => toolCard(t, "card")).join("")}</div>
      <button type="button" class="more" data-more>Show all ${tools.length} tools</button></section>`;
  }
  if (alt === 2) {
    return `<div class="deck"><aside class="rail glass">
      <img src="/assets/ownerz_logotype.webp" alt="Ownerz">
      <p class="tag">// Command Deck</p><h1>Private tools for agents.</h1>
      <p>${tools.length} tools across ${families.length} families. Pick a family, search, run.</p>
      <div class="cta"><a class="primary" href="/app">Open app</a><a class="ghost" href="/developers">MCP</a></div>
      ${controls}</aside>
      <section class="rows" aria-label="Tool catalog">${tools.map((t) => toolCard(t, "row")).join("")}
      <button type="button" class="more" data-more>Show all ${tools.length} tools</button></section></div>`;
  }
  if (alt === 3) {
    return `<section class="bento">
      <div class="hero-cell glass">${heroCopy(tools, families)}</div>
      <div class="butterfly-cell glass"><img src="/assets/ownerz-butterfly.webp" alt="Ownerz butterfly"></div>
      <div class="wide glass"><p class="eyebrow">// Bento Universe</p><h2>Built to keep growing.</h2><p>New tools land as new cells. Families, prices and privacy levels stay scannable at any catalog size.</p></div>
      <div class="cell glass"><p class="eyebrow">Payments</p><p>Public or private STRK20, payout to the creator. Never credits for a sale.</p></div>
      <div class="cell glass"><p class="eyebrow">Receipts</p><p>Ed25519 + ML-DSA-44, hashes only, never content.</p></div>
      </section>
      <section>${controls}<div class="grid">${tools.map((t) => toolCard(t, "card")).join("")}</div>
      <button type="button" class="more" data-more>Show all ${tools.length} tools</button></section>`;
  }
  if (alt === 4) {
    const lines = tools
      .map((t) => {
        const card = toolCard(t, "line");
        return card.replace(
          "<strong>",
          `<code>${esc(t.id)}</code><strong>`,
        );
      })
      .join("");
    return `<section class="terminal glass"><div class="term-bar"><i></i><i></i><i></i><span>ownerz · agent terminal</span></div>
      <div class="term-body"><p class="prompt">catalog_search --all</p>${heroCopy(tools, families)}
      <p class="prompt">quote before charge · idempotency required · receipts signed</p></div></section>
      <section>${controls}<div class="table">${lines}</div>
      <button type="button" class="more" data-more>Show all ${tools.length} tools</button></section>`;
  }
  if (alt === 5) {
    return `<section class="hero">${heroCopy(tools, families)}</section>
      ${controls}
      ${families
        .map(
          ([family, list]) => `<section class="river" data-group>
        <div class="river-head"><h2>${esc(familyLabel(family))}</h2><span>${list.length} tools · swipe</span></div>
        <div class="track">${list.map((t) => toolCard(t, "card")).join("")}</div></section>`,
        )
        .join("")}`;
  }
  return `<section class="hero">
    <img src="/assets/ownerz_logotype.webp" alt="Ownerz">
    <p class="tag">// Minimal Gallery</p><h1>Private tools for agents.</h1>
    <p class="lede">A quiet gallery of a loud catalog: ${tools.length} tools, grouped by family, searchable in one line.</p>
    <div class="cta"><a class="primary" href="/app">Open the catalog</a><a class="ghost" href="/pricing">Pricing</a></div>
    <div class="stats"><div class="stat glass"><b>${tools.length}</b><span>Tools</span></div>
    <div class="stat glass"><b>${families.length}</b><span>Families</span></div>
    <div class="stat glass"><b>PQC</b><span>Ready by layer</span></div></div></section>
    ${controls}
    ${families
      .map(
        ([family, list], i) => `<details class="family glass" data-group${i === 0 ? " open" : ""}>
      <summary>${esc(familyLabel(family))}<span>${list.length} tools</span></summary>
      <div class="chip-grid">${list.map((t) => toolCard(t, "chip")).join("")}</div></details>`,
      )
      .join("")}`;
}


// --- Family Rivers, promoted to the production home -------------------
// Catalog-only section (controls + one horizontal river per family) so
// the home keeps its wallet/trial panel in the hero above it. Rendered
// from the live catalog, so new tools appear without a design change.
export const FAMILY_RIVERS_CSS = `
.rivers{margin-top:18px}
.rivers .controls{margin:26px 0 18px}.rivers .search{display:block}
.rivers .search span{display:block;font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.24em;text-transform:uppercase;color:var(--accent);margin-bottom:9px}
.rivers .search input{width:100%;min-height:54px;border-radius:999px;border:1px solid rgba(143,216,255,.34);background:rgba(4,7,26,.62);backdrop-filter:blur(12px);color:var(--ink);font-size:16px;padding:14px 20px}
.rivers .chips{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}
.rivers .chips button{min-height:42px;border-radius:999px;border:1px solid rgba(143,216,255,.34);background:rgba(10,16,48,.42);color:var(--muted);font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.1em;text-transform:uppercase;padding:10px 15px;cursor:pointer}
.rivers .chips button[aria-pressed="true"]{background:#eef2ff;color:#07102e;border-color:#eef2ff}
.rivers .count{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:#93a3d4}
.rivers .tool{display:flex;flex-direction:column;gap:8px;color:var(--ink);text-decoration:none;border:1px solid rgba(143,216,255,.34);border-radius:18px;padding:18px;background:linear-gradient(145deg,rgba(16,24,68,.50),rgba(6,10,34,.42));backdrop-filter:blur(16px) saturate(1.45);transition:transform .2s,border-color .2s;min-width:0}
.rivers .tool:hover{transform:translateY(-3px);border-color:rgba(143,216,255,.65)}
.rivers .tool-top{display:flex;justify-content:space-between;gap:10px;align-items:center}
.rivers .tool-family,.rivers .tool-meta{font-family:"IBM Plex Mono",monospace;font-size:10px;letter-spacing:.18em;text-transform:uppercase;color:var(--accent)}
.rivers .tool-price{font-family:"IBM Plex Mono",monospace;font-size:11px;color:#b8f5e8;white-space:nowrap}
.rivers .tool strong{font-family:Orbitron,Inter,sans-serif;text-transform:uppercase;font-size:15px;line-height:1.35;letter-spacing:.03em}
.rivers .tool-desc{color:var(--muted);font-size:14px;line-height:1.5;flex:1;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;line-clamp:3;overflow:hidden}
.rivers .tool-meta{color:#93a3d4}
.rivers .river{margin-top:34px}
.rivers .river-head{display:flex;justify-content:space-between;align-items:end;gap:16px;margin-bottom:14px}
.rivers .river-head h2{margin:0;font-size:clamp(24px,3.6vw,40px);line-height:1.12}
.rivers .river-head span{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:#93a3d4;white-space:nowrap}
.rivers .track{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(270px,330px);gap:14px;overflow-x:auto;padding:4px 2px 18px;scroll-snap-type:x mandatory;scrollbar-width:thin}
.rivers .track .tool{scroll-snap-align:start;min-height:210px}
.rivers .stats{display:flex;flex-wrap:wrap;gap:10px;margin-top:22px}
.rivers .stat{padding:14px 18px;border:1px solid rgba(143,216,255,.34);border-radius:18px;background:linear-gradient(145deg,rgba(16,24,68,.50),rgba(6,10,34,.42));backdrop-filter:blur(16px) saturate(1.45)}
.rivers .stat b{display:block;font-family:Orbitron,sans-serif;font-size:26px}
.rivers .stat span{font-family:"IBM Plex Mono",monospace;font-size:10px;letter-spacing:.18em;text-transform:uppercase;color:var(--muted)}
@media(max-width:560px){.rivers .track{grid-auto-columns:78vw;gap:10px}.rivers .track .tool{min-height:0;padding:13px 14px;gap:6px}.rivers .tool strong{font-size:13px}.rivers .tool-desc{font-size:12.5px;line-height:1.4;-webkit-line-clamp:2;line-clamp:2}.rivers .river{margin-top:24px}}
@media(prefers-reduced-motion:reduce){.rivers .tool{transition:none}}
`;

export const FAMILY_RIVERS_JS = FILTER_JS;

export function familyRiversHtml(): string {
  const tools = webCatalog();
  const families = grouped(tools);
  return `<section class="rivers" aria-label="Tool catalog by family">
    <p class="tag">// Family Rivers · ${tools.length} tools</p>
    <h2 style="font-size:clamp(24px,3.6vw,40px);margin:10px 0 0">Every tool, by family.</h2>
    <div class="stats">
      <div class="stat"><b>${tools.length}</b><span>Tools live</span></div>
      <div class="stat"><b>${families.length}</b><span>Families</span></div>
      <div class="stat"><b>125</b><span>Initial credits · 100 welcome + 25 trial = 125 initial credits</span></div>
      <div class="stat"><b>Sepolia</b><span>Testnet</span></div>
    </div>
    ${catalogControls(tools, families)}
    ${families
      .map(
        ([family, list]) => `<section class="river" data-group>
      <div class="river-head"><h2>${esc(familyLabel(family))}</h2><span>${list.length} tools · swipe</span></div>
      <div class="track">${list.map((t) => toolCard(t, "card")).join("")}</div></section>`,
      )
      .join("")}
  </section>`;
}

export function altLandingPage(altInput: number, origin: string): string {
  const tools = webCatalog();
  const families = grouped(tools);
  // alt is interpolated into markup and URLs; only 1..6 are valid.
  const alt =
    Number.isInteger(altInput) && altInput >= 1 && altInput <= ALT_LANDING_NAMES.length
      ? altInput
      : 1;
  const name = ALT_LANDING_NAMES[alt - 1];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
${siteHeadHtml({ page: `Alt ${alt} ${name}`, origin, path: `/alt${alt}`, noindex: true, description: `Ownerz landing alternative ${alt}: ${name}. Design review only.` })}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Orbitron:wght@500;600;700;800;900&family=Inter:wght@300;400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>${SHARED_CSS}${ALT_CSS[alt] ?? ALT_CSS[1]}</style>
</head>
<body>
<main>
${navbarHtml("/")}
${bodyFor(alt, tools, families)}
<footer class="glass"><img src="/assets/ownerz_logotype.webp" alt="Ownerz">
<p>Design alternative ${alt} of 6 · ${name}. Production home unchanged until a direction is approved. PQC-ready by layer; hosted tools see plaintext ephemerally and are not end-to-end encrypted.</p></footer>${footerHtml()}
${switcher(alt)}
</main>
<script>${FILTER_JS}</script>
</body>
</html>`;
}
