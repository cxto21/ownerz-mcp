// /tools explorer: ERC-8257-equivalent tool search for Starknet.
// ERC-8257 targets EVM chains and no Starknet registry was found as
// of 2026-12-21, so this page is labeled discovery over Ownerz
// manifests, never onchain registration. Same engine as
// /api/tools and the tool_discovery catalog tool.
import { TOOLS } from "./catalog";
import { buildErc8257Manifest } from "./distribution";
import { NAVBAR_CSS, navbarHtml } from "./navbar";
import { siteHeadHtml } from "./site-meta";
import { searchToolManifests, toolEntry, TOOL_DISCOVERY_STANDARD, type ToolDiscoveryQuery } from "./tool-discovery-core";

export { searchToolManifests };

export function listTools(origin: string, q: ToolDiscoveryQuery = {}) {
  return searchToolManifests(TOOLS, origin, q);
}

export function toolDetail(origin: string, id: string, version: string) {
  const tool = TOOLS.find((t) => t.id === id || t.id.replaceAll("_", "-") === id);
  if (!tool) return null;
  let previewHash: string | null = null;
  let blockers: string[] = [];
  try {
    const built = buildErc8257Manifest(tool, {
      origin, version, accessDecision: "open", pricingMode: "prepaid_credits",
      termsUrl: `${origin}/terms`, supportUrl: `${origin}/support`,
      imageUrl: `${origin}/public/ownerz-erc-icon.png`,
      featuredImageUrl: `${origin}/public/ownerz-erc-featured.png`,
    });
    previewHash = built.previewHash;
    blockers = built.blockers.slice(0, 8);
  } catch { /* hash is advisory in the explorer; manifest route is canonical */ }
  return {
    ...TOOL_DISCOVERY_STANDARD,
    tool: { ...toolEntry(tool, origin), input: tool.input, output: tool.output, manifestPreviewHash: previewHash, registrationBlockers: blockers },
  };
}

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export function toolsPage(origin: string, q: ToolDiscoveryQuery & { id?: string }, version: string): string {
  const data = listTools(origin, q);
  const detail = q.id ? toolDetail(origin, q.id, version) : null;
  const query = esc(String(q.query ?? "").slice(0, 128));
  const famLinks = ["", ...data.families].map((f) =>
    `<a class="tab${(q.family ?? "") === f ? " on" : ""}" href="/tools${f ? `?family=${encodeURIComponent(f)}` : ""}">${f || "All"}</a>`).join("");
  const cards = data.tools.map((t) => `<article class="card">
    <div class="top"><span class="tid">${esc(t.id)}</span><span class="badge ${t.baseCredits === 0 ? "free" : "paid"}">${esc(t.priceLabel)}</span></div>
    <h3>${esc(t.title)}</h3><p>${esc(t.description.slice(0, 180))}</p>
    <div class="chips"><span>${esc(t.family)}</span><span>${esc(t.execution)}</span><span>${esc(t.privacyLevel)}</span><span>not registered onchain</span></div>
    <div class="links"><a href="/tools?id=${esc(t.id)}">Details →</a><a href="${esc(t.manifestUrl)}">Manifest</a><a href="${esc(t.appUrl)}">Open in app</a></div>
  </article>`).join("");
  const d = detail?.tool;
  const detailHtml = d ? `<section class="detail"><a class="link" href="/tools">← All tools</a>
    <h2>${esc(d.title)} <span class="badge ${d.baseCredits === 0 ? "free" : "paid"}">${esc(d.priceLabel)}</span></h2>
    <p>${esc(d.description)}</p><dl>
    <dt>Tool ID</dt><dd><code>${esc(d.id)}</code> · ${esc(d.family)} · ${esc(d.execution)} · ${esc(d.availability)}</dd>
    <dt>Access</dt><dd>${esc(d.access)} · provider ${esc(d.provider)} · privacy ${esc(d.privacyLevel)}</dd>
    <dt>Endpoint</dt><dd><code>${esc(d.endpoint)}</code></dd>
    <dt>Manifest</dt><dd><a class="link" href="${esc(d.manifestUrl)}">${esc(d.manifestUrl)}</a></dd>
    <dt>Manifest preview hash</dt><dd><code>${esc(d.manifestPreviewHash ?? "unavailable")}</code></dd>
    <dt>Registration</dt><dd>Not registered onchain. ${esc(TOOL_DISCOVERY_STANDARD.note)}</dd>
    ${d.registrationBlockers.length ? `<dt>Blockers</dt><dd>${esc(d.registrationBlockers.join("; "))}</dd>` : ""}
    </dl></section>` : "";
  const pager = (label: string, page: number) => {
    const p = new URLSearchParams();
    if (q.query) p.set("q", String(q.query).slice(0, 128));
    if (q.family) p.set("family", String(q.family));
    if (q.price) p.set("price", String(q.price));
    p.set("page", String(page));
    return `<a href="/tools?${p.toString()}">${label}</a>`;
  };
  return `<!doctype html><html lang="en"><head>${siteHeadHtml({ page: "Tool Discovery", description: "ERC-8257-style tool discovery for Starknet agents, by Ownerz. Search manifests, prices and privacy labels. Not registered onchain.", origin, path: "/tools" })}
<style>
*{box-sizing:border-box}body{margin:0;font-family:Inter,system-ui,sans-serif;color:#eef2ff;background:#050716 url("/assets/ownerz_cosmic_background.png?v=0.32.25") center/cover fixed}
.wrap{max-width:1120px;margin:0 auto;padding:18px 18px 64px}${NAVBAR_CSS}
.hero{padding:44px 4px 10px}.eyebrow{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.22em;color:#8fd8ff;text-transform:uppercase}
h1{font-size:clamp(30px,6vw,54px);margin:10px 0 8px;line-height:1.05}.hero p{color:#b8c3e8;max-width:760px;line-height:1.6}
.search{display:flex;gap:8px;flex-wrap:wrap;margin:20px 0 12px}.search input,.search select{padding:12px 16px;border-radius:999px;border:1px solid rgba(143,216,255,.4);background:rgba(10,16,48,.7);color:#fff;font-size:14px;min-width:0}
.search input{flex:1 1 240px}.search button{padding:12px 22px;border-radius:999px;border:1px solid rgba(20,220,190,.6);background:linear-gradient(145deg,rgba(20,220,190,.3),rgba(120,90,255,.3));color:#fff;font-weight:700;cursor:pointer}
.tabs{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 20px}.tab{padding:8px 14px;border-radius:999px;border:1px solid rgba(143,216,255,.4);color:#dbe4ff;text-decoration:none;font-family:"IBM Plex Mono",monospace;font-size:12px;text-transform:capitalize}
.tab.on{background:linear-gradient(145deg,rgba(20,220,190,.3),rgba(120,90,255,.3));color:#fff}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px}
.card{border:1px solid rgba(143,216,255,.3);border-radius:18px;padding:18px;background:linear-gradient(160deg,rgba(18,26,72,.72),rgba(7,11,38,.72));min-width:0}
.top{display:flex;justify-content:space-between;gap:8px;align-items:center}.tid{font-family:"IBM Plex Mono",monospace;color:#8fd8ff;font-size:12px;overflow-wrap:anywhere}
.badge{font-family:"IBM Plex Mono",monospace;font-size:10px;text-transform:uppercase;padding:5px 10px;border-radius:999px;border:1px solid;white-space:nowrap}
.free{color:#7dffd4;border-color:rgba(20,220,190,.7);background:rgba(20,220,190,.14)}.paid{color:#cdb8ff;border-color:rgba(150,110,255,.7);background:rgba(120,90,255,.16)}
.card h3{margin:12px 0 6px;font-size:17px}.card p{color:#b8c3e8;font-size:13.5px;line-height:1.55;margin:0 0 12px}
.chips{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px}.chips span{font-size:11px;padding:4px 9px;border-radius:999px;background:rgba(143,216,255,.12);color:#cfe6ff}
.links{display:flex;gap:14px;flex-wrap:wrap}.links a,.link{color:#8fd8ff;text-decoration:none;font-size:13px;font-weight:600}
.detail{border:1px solid rgba(20,220,190,.45);border-radius:20px;padding:22px;background:rgba(8,14,44,.78);margin-bottom:22px}
.detail dl{display:grid;grid-template-columns:190px 1fr;gap:8px 16px;font-size:13.5px}.detail dt{color:#93a3cf}.detail dd{margin:0;overflow-wrap:anywhere}
.pager{display:flex;gap:10px;align-items:center;justify-content:center;margin:28px 0;color:#aebadd;font-size:13px}
.pager a{padding:9px 16px;border-radius:999px;border:1px solid rgba(143,216,255,.4);color:#fff;text-decoration:none}
.note{color:#93a3cf;font-size:12.5px;line-height:1.6;max-width:820px}
@media(max-width:640px){.detail dl{grid-template-columns:1fr}.grid{grid-template-columns:1fr}}
</style></head><body><div class="wrap">${navbarHtml("/tools")}
<section class="hero"><div class="eyebrow">// ERC-8257-style · Starknet · discovery</div>
<h1>Tools agents<br>can find.</h1>
<p>Search Ownerz tool manifests by task, family or price: endpoint, manifest, access and privacy label on every card.
ERC-8257 is an EVM draft and no Starknet registry exists yet, so these tools are <b>not registered onchain</b> —
this is the honest discovery layer, ready to anchor when a Starknet registry appears. Paid tools run on prepaid
credits bought publicly or privately via STRK20 on Sepolia; quote before charge.</p></section>
<form class="search" method="get" action="/tools">
<input name="q" value="${query}" placeholder="Search tools: ocr, redact, metadata, agents…" maxlength="128" aria-label="Search tools">
<select name="price" aria-label="Price"><option value="">Free + paid</option><option value="free"${q.price === "free" ? " selected" : ""}>Free</option><option value="paid"${q.price === "paid" ? " selected" : ""}>Paid</option></select>
<button type="submit">Search</button></form>
<div class="tabs">${famLinks}</div>
${detailHtml}
<p class="note">${data.total} tools · page ${data.page} of ${data.pages} · JSON: <a class="link" href="/api/tools">/api/tools</a> · Agents: <a class="link" href="/agents">/agents</a></p>
<div class="grid">${cards || "<p>No tools match. Try a shorter search.</p>"}</div>
<nav class="pager">${data.page > 1 ? pager("← Previous", data.page - 1) : ""}<span>Page ${data.page} of ${data.pages}</span>${data.page < data.pages ? pager("Next →", data.page + 1) : ""}</nav>
<p class="note">${esc(TOOL_DISCOVERY_STANDARD.note)} Manifest preview hashes commit to the served manifest JSON;
they are not an onchain commitment until a registry registration exists.</p>
</div></body></html>`;
}
