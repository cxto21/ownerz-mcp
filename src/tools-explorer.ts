// /tools explorer: ERC-8257-equivalent tool search for Starknet.
// ERC-8257 targets EVM chains and no Starknet registry was found as
// of 2026-12-21, so this page is labeled discovery over Ownerz
// manifests, never onchain registration. Same engine as
// /api/tools and the tool_discovery catalog tool.
import { TOOLS } from "./catalog";
import { buildErc8257Manifest } from "./distribution";
import { NAVBAR_CSS, footerHtml, navbarHtml } from "./navbar";
import { siteHeadHtml } from "./site-meta";
import { searchToolManifests, toolEntry, TOOL_DISCOVERY_STANDARD, type ToolDiscoveryQuery } from "./tool-discovery-core";
import { externalToolDetail, listExternalTools } from "./external-tools";
import { ownerzStarknetManifestConfig, starknetToolRegistryLinks, STARKNET_TOOL_REGISTRY } from "./starknet-tool-registry";
import { evmAddressExplorerLink } from "./explorer-links";

export { searchToolManifests };

export function listTools(origin: string, q: ToolDiscoveryQuery = {}) {
  return searchToolManifests(TOOLS, origin, q);
}

export const BLOCKER_EXPLANATIONS: Record<string, string> = {
  creator_address_pending_ethan_approval: "No EVM creator wallet chosen yet. ERC-8257 requires creatorAddress in the manifest and the same address must send registerTool; it is immutable, so this is an owner custody decision. Without it the manifest is not yet a valid ERC-8257 manifest. It cannot be the Starknet wallet.",
  original_asset_images_pending_ethan_visual_approval: "Registry icon/featured images exist but still need the owner's visual approval before the manifest hash is frozen.",
  prepaid_credit_pricing_not_verified_with_registry: "Pricing model undecided for the registry: ERC-8257 pricing is a fixed amount per call (x402-style). Ownerz credits are variable prepaid balances, so pricing is omitted rather than faked; how indexers display omitted pricing must be verified, or a fixed x402 price approved for a pilot tool.",
  local_tool_not_hosted_for_registry_execution: "Local tool: endpoint is not HTTPS, so it cannot be registered; it runs on the user's device by design.",
  access_predicate_decision_pending: "Access predicate undecided (open address(0) vs a gating contract).",
  pricing_model_decision_pending: "Pricing model undecided for the registry.",
  public_terms_pending: "Public terms URL pending.",
  support_contact_pending: "Support contact pending.",
};

export function toolDetail(origin: string, id: string, version: string) {
  const tool = TOOLS.find((t) => t.id === id || t.id.replaceAll("_", "-") === id);
  if (!tool) return null;
  let previewHash: string | null = null;
  let manifestHash: string | null = null;
  let blockers: string[] = [];
  try {
    const built = buildErc8257Manifest(tool, ownerzStarknetManifestConfig(origin));
    previewHash = built.previewHash;
    manifestHash = built.manifestHash;
    blockers = built.blockers.slice(0, 8);
  } catch { /* hash is advisory in the explorer; manifest route is canonical */ }
  return {
    ...TOOL_DISCOVERY_STANDARD,
    tool: { ...toolEntry(tool, origin), input: tool.input, output: tool.output, manifestPreviewHash: previewHash, manifestHash, starknetRegistry: starknetToolRegistryLinks(), registrationBlockers: blockers, registrationBlockerExplanations: blockers.map((b) => BLOCKER_EXPLANATIONS[b] ?? b), registrationNextStep: "Registered in the Ownerz Starknet Cairo tool registry on mainnet and Sepolia (33 tools each)." },
  };
}

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export async function toolsPage(
  origin: string,
  q: ToolDiscoveryQuery & { id?: string; source?: string; chain?: string },
  version: string,
): Promise<string> {
  // Default is Ownerz tools only. External EVM tools appear only
  // behind the explicit External tab (source=external); a legacy
  // source=all link is normalized to Ownerz so external Base/Ethereum
  // listings never surprise a Starknet/STRK20 visitor.
  const source = q.source === "external" ? "external" : "ownerz";
  const chain = q.chain === "ethereum" ? "ethereum" : "base";
  const external = source === "external"
    ? await listExternalTools(origin, { query: q.query, chain, page: q.page, limit: 12 }) : null;
  const externalDetail = source === "external" && q.id && /^\d+$/.test(q.id)
    ? await externalToolDetail(origin, chain, Number(q.id)) : null;
  const data = listTools(origin, q);
  const detail = q.id && source === "ownerz" ? toolDetail(origin, q.id, version) : null;
  const query = esc(String(q.query ?? "").slice(0, 128));
  const famLinks = ["", ...data.families].map((f) =>
    `<a class="tab${(q.family ?? "") === f ? " on" : ""}" href="/tools${f ? `?family=${encodeURIComponent(f)}` : ""}">${f || "All"}</a>`).join("");
  const cards = data.tools.map((t) => `<article class="card">
    <div class="top"><span class="tid">${esc(t.id)}</span><span class="badge ${t.baseCredits === 0 ? "free" : "paid"}">${esc(t.priceLabel)}</span></div>
    <h3>${esc(t.title)}</h3><p>${esc(t.description.slice(0, 180))}</p>
    <div class="chips"><span>${esc(t.family)}</span><span>${esc(t.execution)}</span><span>${esc(t.privacyLevel)}</span><span>Starknet mainnet registered</span></div>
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
    <dt>Manifest hash (onchain)</dt><dd><code>${esc(d.manifestHash ?? "unavailable")}</code></dd>
    <dt>Starknet registry</dt><dd>Registered on Starknet mainnet Cairo registry <code>${esc(STARKNET_TOOL_REGISTRY.mainnet.address)}</code><br>${starknetToolRegistryLinks().mainnet.explorerLinks.map((l) => `<a class="link" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">Mainnet registry on ${esc(l.name)} ↗</a>`).join(" · ")} · ${starknetToolRegistryLinks().mainnet.registrationTxLinks.map((l) => `<a class="link" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">33 tools registration tx on ${esc(l.name)} ↗</a>`).join(" · ")}<br>Sepolia registry <code>${esc(STARKNET_TOOL_REGISTRY.sepolia.address)}</code> · ${starknetToolRegistryLinks().sepolia.explorerLinks.map((l) => `<a class="link" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">Sepolia registry on ${esc(l.name)} ↗</a>`).join(" · ")}</dd>
    <dt>Registration</dt><dd>${esc(TOOL_DISCOVERY_STANDARD.note)}</dd>
    ${d.registrationBlockers.length ? `<dt>Why not registered</dt><dd><ul>${d.registrationBlockerExplanations.map((b) => `<li>${esc(b)}</li>`).join("")}</ul><p>${esc(d.registrationNextStep)}</p></dd>` : ""}
    </dl></section>` : "";
  const extCards = external ? external.tools.map((t) => `<article class="card ext">
    <div class="top"><span class="tid">${esc(t.chain)} #${t.toolId}</span><span class="badge extb">not verified by Ownerz</span></div>
    <h3>${esc(t.title)}</h3><p>${esc(t.description.slice(0, 180))}</p>
    <div class="chips"><span>external</span><span>not STRK20 · not payable here</span><span>${esc(t.access)}</span><span>manifest ${esc(t.manifestStatus)}</span><span>hash ${t.manifestHashMatches === null ? "unchecked" : t.manifestHashMatches ? "matches" : "MISMATCH"}</span>${t.tags.slice(0, 4).map((tag) => `<span>${esc(tag)}</span>`).join("")}</div>
    <div class="links"><a href="/tools?source=external&chain=${esc(t.chain)}&id=${t.toolId}">Details →</a><a href="${esc(t.metadataURI)}" rel="nofollow noopener">Manifest</a>${t.endpoint ? `<a href="${esc(t.endpoint)}" rel="nofollow noopener">Endpoint</a>` : ""}${t.registryExplorerUrl ? `<a href="${esc(t.registryExplorerUrl)}" target="_blank" rel="nofollow noopener noreferrer">Registry on ${esc(t.registryExplorerName ?? "explorer")} ↗</a>` : ""}</div>
  </article>`).join("") : "";
  const ed = externalDetail?.tool;
  const externalDetailHtml = ed ? `<section class="detail extd"><a class="link" href="/tools?source=external&chain=${esc(ed.chain)}">← External tools</a>
    <h2>${esc(ed.title)} <span class="badge extb">not verified by Ownerz</span></h2>
    <p>${esc(ed.description)}</p><dl>
    <dt>Registry</dt><dd>${esc(ed.chain)} (chain ${ed.chainId}) · tool #${ed.toolId} · <code>${esc(ed.registry)}</code>${ed.registryExplorerUrl ? `<br><a class="link" href="${esc(ed.registryExplorerUrl)}" target="_blank" rel="nofollow noopener noreferrer">Registry on ${esc(ed.registryExplorerName ?? "explorer")} ↗</a>` : ""}</dd>
    <dt>Creator</dt><dd><code>${esc(ed.creator)}</code>${ed.creatorExplorerUrl ? ` · <a class="link" href="${esc(ed.creatorExplorerUrl)}" target="_blank" rel="nofollow noopener noreferrer">Creator on ${esc(ed.registryExplorerName ?? "explorer")} ↗</a>` : ""} · access ${esc(ed.access)}${ed.access === "gated" ? ` · predicate <code>${esc(ed.accessPredicate)}</code>${ed.accessPredicateExplorerUrl ? ` · <a class="link" href="${esc(ed.accessPredicateExplorerUrl)}" target="_blank" rel="nofollow noopener noreferrer">Predicate ↗</a>` : ""}` : ""}</dd>
    <dt>Manifest</dt><dd><a class="link" href="${esc(ed.metadataURI)}" rel="nofollow noopener">${esc(ed.metadataURI)}</a> · ${esc(ed.manifestStatus)} · hash ${ed.manifestHashMatches === null ? "unchecked" : ed.manifestHashMatches ? "matches onchain" : "MISMATCH with onchain"} · origin ${esc(ed.originBinding)}</dd>
    <dt>Manifest hash</dt><dd><code>${esc(ed.manifestHash)}</code></dd>
    <dt>Endpoint</dt><dd>${ed.endpoint ? `<code>${esc(ed.endpoint)}</code>` : "not readable from manifest"}</dd>
    ${ed.pricing ? `<dt>Pricing (manifest)</dt><dd><code>${esc(ed.pricing)}</code></dd>` : ""}
    <dt>Warning</dt><dd><b>Not STRK20 and not payable here.</b> External tool, not verified by Ownerz. Ownerz credits cannot pay for it and Ownerz does not invoke, proxy, or endorse it. Any payment would go directly to the third party under its own terms (typically x402 USDC on Base/Ethereum). Check creator, hash, and endpoint before any use or payment.</dd>
    </dl></section>` : "";
  const sourceTabs = [["ownerz", "Ownerz tools"], ["external", "External · not verified"]]
    .map(([v, label]) => `<a class="tab${source === v ? " on" : ""}" href="/tools?source=${v}${v === "external" ? `&chain=${chain}` : ""}">${label}</a>`).join("")
    + (source === "external" ? ["base", "ethereum"].map((c) =>
      `<a class="tab${chain === c ? " on" : ""}" href="/tools?source=${source}&chain=${c}">${c}</a>`).join("") : "");
  const pager = (label: string, page: number) => {
    const p = new URLSearchParams();
    if (q.query) p.set("q", String(q.query).slice(0, 128));
    if (q.family) p.set("family", String(q.family));
    if (q.price) p.set("price", String(q.price));
    p.set("source", source);
    if (source === "external") p.set("chain", chain);
    p.set("page", String(page));
    return `<a href="/tools?${p.toString()}">${label}</a>`;
  };
  const activePage = external ? external.page : data.page;
  const activePages = external ? external.pages : data.pages;
  return `<!doctype html><html lang="en"><head>${siteHeadHtml({ page: "Tool Discovery", description: "Starknet Cairo tool registry discovery for agents, by Ownerz. ERC-8257 semantics mapped to Cairo; registered on Starknet mainnet and Sepolia.", origin, path: "/tools" })}
<style>
*{box-sizing:border-box}body{margin:0;font-family:Inter,system-ui,sans-serif;color:#eef3ff;background:#02040a url("/assets/ownerz_cosmic_background.png?v=0.32.25") center/cover fixed}
.wrap{max-width:1120px;margin:0 auto;padding:18px 18px 64px}${NAVBAR_CSS}
.hero{padding:44px 4px 10px}.eyebrow{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.22em;color:#99b0ff;text-transform:uppercase}
h1{font-size:clamp(30px,6vw,54px);margin:10px 0 8px;line-height:1.05}.hero p{color:#a9b6d9;max-width:760px;line-height:1.6}
.search{display:flex;gap:8px;flex-wrap:wrap;margin:20px 0 12px}.search input,.search select{padding:12px 16px;border-radius:2px;border:1px solid rgba(112,145,255,.4);background:rgba(10,16,48,.7);color:#fff;font-size:14px;min-width:0}
.search input{flex:1 1 240px}.search button{padding:12px 22px;border-radius:2px;border:1px solid rgba(112,145,255,.6);background:linear-gradient(145deg,rgba(112,145,255,.3),rgba(112,145,255,.3));color:#fff;font-weight:700;cursor:pointer}
.tabs{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 20px}.tab{padding:8px 14px;border-radius:2px;border:1px solid rgba(112,145,255,.4);color:#d2ddf7;text-decoration:none;font-family:"IBM Plex Mono",monospace;font-size:12px;text-transform:capitalize}
.tab.on{background:linear-gradient(145deg,rgba(112,145,255,.3),rgba(112,145,255,.3));color:#fff}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px}
.card{border:1px solid rgba(112,145,255,.3);border-radius:2px;padding:18px;background:linear-gradient(160deg,rgba(5,8,18,.72),rgba(2,4,10,.72));min-width:0}
.top{display:flex;justify-content:space-between;gap:8px;align-items:center}.tid{font-family:"IBM Plex Mono",monospace;color:#99b0ff;font-size:12px;overflow-wrap:anywhere}
.badge{font-family:"IBM Plex Mono",monospace;font-size:10px;text-transform:uppercase;padding:5px 10px;border-radius:2px;border:1px solid;white-space:nowrap}
.extb{color:#ffd479;border-color:rgba(255,180,60,.7);background:rgba(255,160,40,.12)}.card.ext{border-color:rgba(255,180,60,.35)}.free{color:#99b0ff;border-color:rgba(112,145,255,.7);background:rgba(112,145,255,.14)}.paid{color:#99b0ff;border-color:rgba(150,110,255,.7);background:rgba(112,145,255,.16)}
.card h3{margin:12px 0 6px;font-size:17px}.card p{color:#a9b6d9;font-size:13.5px;line-height:1.55;margin:0 0 12px}
.chips{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px}.chips span{font-size:11px;padding:4px 9px;border-radius:2px;background:rgba(112,145,255,.12);color:#eef3ff}
.links{display:flex;gap:14px;flex-wrap:wrap}.links a,.link{color:#99b0ff;text-decoration:none;font-size:13px;font-weight:600}
.detail{border:1px solid rgba(112,145,255,.45);border-radius:2px;padding:22px;background:rgba(8,14,44,.78);margin-bottom:22px}
.detail dl{display:grid;grid-template-columns:190px 1fr;gap:8px 16px;font-size:13.5px}.detail dt{color:#7180a2}.detail dd{margin:0;overflow-wrap:anywhere}
.pager{display:flex;gap:10px;align-items:center;justify-content:center;margin:28px 0;color:#a9b6d9;font-size:13px}
.pager a{padding:9px 16px;border-radius:2px;border:1px solid rgba(112,145,255,.4);color:#fff;text-decoration:none}
.warn{border:1px solid rgba(255,180,60,.7);background:rgba(255,160,40,.12);color:#ffe1a8;border-radius:2px;padding:14px 18px;line-height:1.6;font-size:14px;max-width:900px}
.note{color:#7180a2;font-size:12.5px;line-height:1.6;max-width:820px}
@media(max-width:640px){.detail dl{grid-template-columns:1fr}.grid{grid-template-columns:1fr}}
</style></head><body><div class="wrap">${navbarHtml("/tools")}
<section class="hero"><div class="eyebrow">// Starknet Cairo · ERC-8257 semantics · onchain registry</div>
<h1>Tools agents<br>can find.</h1>
<p><b>Ownerz tools are registered on Starknet mainnet and Sepolia</b> in our Cairo tool registry
(ERC-8257 semantics mapped to Cairo: ContractAddress creator, ByteArray manifest URI/endpoint,
full keccak256 manifest hash as u256, bounded pricing-mode hint, zero predicate = open).
No pre-existing Starknet Cairo ERC-8257 registry was found as of 2026-12-22, so we built and deployed one.
Paid with prepaid credits, quote before charge.
Third-party EVM tools live only behind the <b>External · not verified</b> tab: not STRK20, not payable here and not payable with Ownerz credits.</p>
<p class="note"><b>Registered Starknet tools can charge per invocation:</b> the registry creator issues a quote, the payer pays the existing escrow (mainnet public or private STRK20 via helper v3 after owner set_helper; Sepolia public or private), and receives a one-time access token the creator endpoint consumes before serving. Payout is owed to the creator, never Ownerz credits. Cap ~USD 10 per invocation plus mainnet caps USD 10/20/200. API: <code>POST /api/tool-payments/quotes</code> with mode public, private or both; mainnet private uses helper v3 once the escrow owner authorizes it on-chain.</p>
<p class="note">Mainnet registry <code>${esc(STARKNET_TOOL_REGISTRY.mainnet.address)}</code><br>
${starknetToolRegistryLinks().mainnet.explorerLinks.map((l) => `<a class="link" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">Mainnet registry on ${esc(l.name)} ↗</a>`).join(" · ")}
· ${starknetToolRegistryLinks().mainnet.deployTxLinks.map((l) => `<a class="link" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">Deploy tx on ${esc(l.name)} ↗</a>`).join(" · ")} · ${starknetToolRegistryLinks().mainnet.registrationTxLinks.map((l) => `<a class="link" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">33 tools registration tx on ${esc(l.name)} ↗</a>`).join(" · ")}<br>
Sepolia registry <code>${esc(STARKNET_TOOL_REGISTRY.sepolia.address)}</code> · ${starknetToolRegistryLinks().sepolia.explorerLinks.map((l) => `<a class="link" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">Sepolia registry on ${esc(l.name)} ↗</a>`).join(" · ")}</p></section>
<form class="search" method="get" action="/tools"><input type="hidden" name="source" value="${source}">${source === "external" ? `<input type="hidden" name="chain" value="${chain}">` : ""}
<input name="q" value="${query}" placeholder="Search tools: ocr, redact, metadata, agents…" maxlength="128" aria-label="Search tools">
<select name="price" aria-label="Price"><option value="">Free + paid</option><option value="free"${q.price === "free" ? " selected" : ""}>Free</option><option value="paid"${q.price === "paid" ? " selected" : ""}>Paid</option></select>
<button type="submit">Search</button></form>
<div class="tabs">${sourceTabs}</div>${source === "ownerz" ? `<div class="tabs">${famLinks}</div>` : ""}
${detailHtml}${externalDetailHtml}
${source === "ownerz" ? `<h2>Ownerz tools</h2><p class="note">${data.total} tools · page ${data.page} of ${data.pages} · JSON: <a class="link" href="/api/tools">/api/tools</a> · Agents: <a class="link" href="/agents">/agents</a></p>
<div class="grid">${cards || "<p>No Ownerz tools match. Try a shorter search.</p>"}</div>` : ""}
${external ? `<h2>External tools · ${esc(external.chain)} · not verified by Ownerz</h2>
<p class="warn"><b>Not STRK20 · not payable here.</b> These are third-party tools from the ERC-8257 EVM
registry on ${esc(external.chain)}. Ownerz credits cannot pay for them, Ownerz does not invoke or proxy
them, and any payment would go directly to the third party under its own terms (typically x402 USDC on
Base/Ethereum). Listing here is discovery only, not verification or endorsement.</p>
<p class="note">${external.rpcOk ? `${external.total} matching · registry total ${external.registryTotal} · scanned ${external.scanned}${external.truncated ? " (newest only)" : ""}` : "Registry RPC did not respond; showing no external tools rather than inventing any."}
· JSON: <a class="link" href="/api/tools?source=external&chain=${chain}">/api/tools?source=external&chain=${chain}</a></p>
<p class="note">${esc(external.warning)} ${esc(external.searchScope)}</p>
<div class="grid">${extCards || "<p>No external tools match on this page.</p>"}</div>` : ""}
<nav class="pager">${activePage > 1 ? pager("← Previous", activePage - 1) : ""}<span>Page ${activePage} of ${activePages}</span>${activePage < activePages ? pager("Next →", activePage + 1) : ""}</nav>
<p class="note">${esc(TOOL_DISCOVERY_STANDARD.note)} Manifest preview hashes commit to the served manifest JSON;
the manifest hash is committed in the Starknet mainnet and Sepolia registries.</p>
${footerHtml()}</div></body></html>`;
}
