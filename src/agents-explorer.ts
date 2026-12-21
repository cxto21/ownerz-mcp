// Ownerz Starknet ERC-8004 explorer (preview, read-only).
// Reads the Cairo IdentityRegistry via public RPC: total_agents,
// token_uri, owner_of, get_agent_wallet. No registration, no signing,
// no spend. Payment mode badges come from the agent registration file
// extension io.ownerz.payment.mode (private = strict STRK20, both,
// public); ERC-8004 itself does not define payments, so an undeclared
// mode is shown as such, never guessed.
import { NAVBAR_CSS, navbarHtml } from "./navbar";
import { siteHeadHtml } from "./site-meta";

export type AgentNetwork = "sepolia" | "mainnet";

export const AGENT_REGISTRIES: Record<AgentNetwork, { rpc: string; identity: string; label: string }> = {
  sepolia: {
    rpc: "https://starknet-sepolia-rpc.publicnode.com",
    identity: "0x72eb37b0389e570bf8b158ce7f0e1e3489de85ba43ab3876a0594df7231631",
    label: "Starknet Sepolia",
  },
  mainnet: {
    rpc: "https://starknet-rpc.publicnode.com",
    identity: "0x33653298d42aca87f9c004c834c6830a08e8f1c0bd694faaa1412ec8fe77595",
    label: "Starknet Mainnet",
  },
};

// Starknet entry-point selectors (sn_keccak of the function name).
const SEL = {
  totalAgents: "0x2cd58ae79c3f2b191dfc9a07c623d4a97850ed6f42de0e3266f6c4dd0bcb698",
  tokenUri: "0x226ad7e84c1fe08eb4c525ed93cccadf9517670341304571e66f7c4f95cbe54",
  ownerOf: "0x3552df12bdc6089cf963c40c4cf56fbfd4bd14680c244d1c5494c2790f1ea5c",
  agentWallet: "0x12eb95f7c3462d09420bce440c6f5d79b9a94d6f9fcb65b06cd077b9c19d2d4",
} as const;

export const AGENTS_PAGE_SIZE = 12;
const RPC_TIMEOUT_MS = 8_000;
const FILE_TIMEOUT_MS = 4_000;
const FILE_MAX_BYTES = 65_536;
const CACHE_TTL_MS = 60_000;

export type PaymentMode = "private" | "both" | "public" | "undeclared";

export interface AgentCard {
  id: number;
  owner: string | null;
  agentWallet: string | null;
  uri: string;
  name: string | null;
  description: string | null;
  services: string[];
  paymentMode: PaymentMode;
}

export interface AgentsPage {
  network: AgentNetwork;
  total: number;
  page: number;
  pageSize: number;
  agents: AgentCard[];
  registry: string;
  fetchedAt: string;
}

const cache = new Map<string, { at: number; value: AgentsPage }>();

function felt(n: number): string {
  return "0x" + n.toString(16);
}

async function rpcCall(network: AgentNetwork, selector: string, calldata: string[]): Promise<string[] | null> {
  const { rpc, identity } = AGENT_REGISTRIES[network];
  try {
    const res = await fetch(rpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0", id: 1, method: "starknet_call",
        params: { request: { contract_address: identity, entry_point_selector: selector, calldata }, block_id: "latest" },
      }),
      signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { result?: unknown };
    return Array.isArray(json.result) ? json.result.filter((x): x is string => typeof x === "string") : null;
  } catch {
    return null;
  }
}

/** Decode a Cairo ByteArray: [word_count, ...words, pending_word, pending_len]. */
export function decodeByteArray(felts: string[] | null): string {
  if (!felts || felts.length < 3) return "";
  try {
    const words = Number(BigInt(felts[0]));
    if (!Number.isInteger(words) || words < 0 || words > 512 || felts.length < words + 3) return "";
    const bytes: number[] = [];
    for (let i = 0; i < words; i++) {
      let v = BigInt(felts[1 + i]);
      const chunk: number[] = [];
      for (let b = 0; b < 31; b++) { chunk.unshift(Number(v & 0xffn)); v >>= 8n; }
      bytes.push(...chunk);
    }
    const pendingLen = Number(BigInt(felts[words + 2]));
    if (pendingLen > 0 && pendingLen <= 31) {
      let v = BigInt(felts[words + 1]);
      const chunk: number[] = [];
      for (let b = 0; b < pendingLen; b++) { chunk.unshift(Number(v & 0xffn)); v >>= 8n; }
      bytes.push(...chunk);
    }
    return new TextDecoder().decode(new Uint8Array(bytes)).slice(0, 2_048);
  } catch {
    return "";
  }
}

function isPublicHttps(url: URL): boolean {
  if (url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(":")) return false;
  return host.includes(".");
}

export function paymentModeFromFile(file: unknown): PaymentMode {
  const mode = (file as { "io.ownerz.payment"?: { mode?: unknown } } | null)?.["io.ownerz.payment"]?.mode;
  return mode === "private" || mode === "both" || mode === "public" ? mode : "undeclared";
}

async function registrationFile(uri: string): Promise<Record<string, unknown> | null> {
  let url: URL;
  try { url = new URL(uri); } catch { return null; }
  if (!isPublicHttps(url)) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(FILE_TIMEOUT_MS), redirect: "error" });
    if (!res.ok || !res.body) return null;
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > FILE_MAX_BYTES) { await reader.cancel(); return null; }
      chunks.push(value);
    }
    const buf = new Uint8Array(size);
    let off = 0;
    for (const c of chunks) { buf.set(c, off); off += c.length; }
    const parsed = JSON.parse(new TextDecoder().decode(buf)) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function boundedString(v: unknown, max: number): string | null {
  return typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
}

async function agentCard(network: AgentNetwork, id: number): Promise<AgentCard> {
  const cd = [felt(id), "0x0"];
  const [uriFelts, ownerFelts, walletFelts] = await Promise.all([
    rpcCall(network, SEL.tokenUri, cd),
    rpcCall(network, SEL.ownerOf, cd),
    rpcCall(network, SEL.agentWallet, cd),
  ]);
  const uri = decodeByteArray(uriFelts);
  const file = uri ? await registrationFile(uri) : null;
  const services = Array.isArray(file?.services)
    ? file.services.slice(0, 6).map((s) => boundedString((s as { name?: unknown })?.name ?? s, 40)).filter((s): s is string => !!s)
    : [];
  const wallet = walletFelts?.[0] && BigInt(walletFelts[0]) !== 0n ? walletFelts[0] : null;
  return {
    id,
    owner: ownerFelts?.[0] ?? null,
    agentWallet: wallet,
    uri,
    name: boundedString(file?.name, 80),
    description: boundedString(file?.description, 240),
    services,
    paymentMode: paymentModeFromFile(file),
  };
}

export async function listAgents(network: AgentNetwork, page: number): Promise<AgentsPage> {
  const safePage = Math.min(Math.max(1, Math.floor(page) || 1), 10_000);
  const key = `${network}:${safePage}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
  const totalFelts = await rpcCall(network, SEL.totalAgents, []);
  const total = totalFelts?.length ? Number(BigInt(totalFelts[0])) : 0;
  // Agent ids start at 1; newest first.
  const start = total - (safePage - 1) * AGENTS_PAGE_SIZE;
  const ids: number[] = [];
  for (let id = start; id >= 1 && ids.length < AGENTS_PAGE_SIZE; id--) ids.push(id);
  const agents = await Promise.all(ids.map((id) => agentCard(network, id)));
  const value: AgentsPage = {
    network, total, page: safePage, pageSize: AGENTS_PAGE_SIZE, agents,
    registry: AGENT_REGISTRIES[network].identity, fetchedAt: new Date().toISOString(),
  };
  if (cache.size > 64) cache.clear();
  cache.set(key, { at: Date.now(), value });
  return value;
}

export async function agentDetail(network: AgentNetwork, id: number): Promise<AgentCard | null> {
  if (!Number.isInteger(id) || id < 1 || id > 1_000_000) return null;
  const totalFelts = await rpcCall(network, SEL.totalAgents, []);
  const total = totalFelts?.length ? Number(BigInt(totalFelts[0])) : 0;
  if (id > total) return null;
  return agentCard(network, id);
}

function esc(v: string): string {
  return v.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

const MODE_BADGE: Record<PaymentMode, [string, string]> = {
  private: ["Strict STRK20", "mode-private"],
  both: ["STRK20 + public", "mode-both"],
  public: ["Public only", "mode-public"],
  undeclared: ["Payment not declared", "mode-none"],
};

function shortAddr(a: string | null): string {
  return a ? `${a.slice(0, 10)}…${a.slice(-6)}` : "—";
}

function cardHtml(a: AgentCard, network: AgentNetwork): string {
  const [label, cls] = MODE_BADGE[a.paymentMode];
  return `<article class="agent-card">
    <div class="agent-top"><span class="agent-id">#${a.id}</span><span class="badge ${cls}">${label}</span></div>
    <h3>${esc(a.name ?? `Agent #${a.id}`)}</h3>
    <p>${esc(a.description ?? "No registration file readable at the token URI.")}</p>
    ${a.services.length ? `<div class="services">${a.services.map((s) => `<span>${esc(s)}</span>`).join("")}</div>` : ""}
    <div class="agent-meta"><span>Owner <code>${shortAddr(a.owner)}</code></span><span>Wallet <code>${shortAddr(a.agentWallet)}</code></span></div>
    <a class="agent-link" href="/agents?network=${network}&id=${a.id}">View agent →</a>
  </article>`;
}

export function agentsPage(data: AgentsPage, origin: string, detail?: AgentCard | null): string {
  const { network, total, page } = data;
  const pages = Math.max(1, Math.ceil(total / AGENTS_PAGE_SIZE));
  const netTab = (n: AgentNetwork, label: string) =>
    `<a class="net-tab${n === network ? " on" : ""}" href="/agents?network=${n}">${label}</a>`;
  const detailHtml = detail ? `<section class="detail">
      <a class="agent-link" href="/agents?network=${network}">← All agents</a>
      <h2>${esc(detail.name ?? `Agent #${detail.id}`)} <span class="badge ${MODE_BADGE[detail.paymentMode][1]}">${MODE_BADGE[detail.paymentMode][0]}</span></h2>
      <p>${esc(detail.description ?? "No registration file readable at the token URI.")}</p>
      <dl>
        <dt>Agent ID</dt><dd>#${detail.id} · ${AGENT_REGISTRIES[network].label}</dd>
        <dt>Owner</dt><dd><code>${esc(detail.owner ?? "—")}</code></dd>
        <dt>Agent wallet</dt><dd><code>${esc(detail.agentWallet ?? "not set")}</code></dd>
        <dt>Registration URI</dt><dd><code>${esc(detail.uri || "—")}</code></dd>
        <dt>Services</dt><dd>${detail.services.length ? esc(detail.services.join(", ")) : "—"}</dd>
        <dt>Payment mode</dt><dd>${MODE_BADGE[detail.paymentMode][0]}${detail.paymentMode === "undeclared" ? " (no io.ownerz.payment extension in the registration file)" : ""}</dd>
      </dl>
    </section>` : "";
  return `<!doctype html><html lang="en"><head>${siteHeadHtml({ page: "Starknet Agents", description: "Read-only ERC-8004 agent explorer for Starknet, by Ownerz. Strict STRK20, both, or public payment modes.", origin, path: "/agents" })}
<style>
*{box-sizing:border-box}body{margin:0;font-family:Inter,system-ui,sans-serif;color:#eef2ff;background:#050716 url("/assets/ownerz_cosmic_background.png") center/cover fixed}
.wrap{max-width:1120px;margin:0 auto;padding:18px 18px 64px}
${NAVBAR_CSS}
.hero{padding:44px 4px 10px}.eyebrow{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.22em;color:#8fd8ff;text-transform:uppercase}
h1{font-family:Orbitron,Inter,sans-serif;font-size:clamp(30px,6vw,54px);margin:10px 0 8px;line-height:1.05}
.hero p{color:#b8c3e8;max-width:720px;line-height:1.6}
.net-tabs{display:flex;gap:8px;margin:22px 0}.net-tab{padding:9px 16px;border-radius:999px;border:1px solid rgba(143,216,255,.4);color:#dbe4ff;text-decoration:none;font-family:"IBM Plex Mono",monospace;font-size:12px}
.net-tab.on{background:linear-gradient(145deg,rgba(20,220,190,.3),rgba(120,90,255,.3));color:#fff;border-color:rgba(20,220,190,.6)}
.stats{display:flex;gap:12px;flex-wrap:wrap;margin:0 0 20px}.stat{border:1px solid rgba(143,216,255,.3);border-radius:16px;padding:12px 18px;background:rgba(10,16,48,.55)}
.stat b{font-size:22px;display:block}.stat span{color:#aebadd;font-size:12px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px}
.agent-card{border:1px solid rgba(143,216,255,.3);border-radius:18px;padding:18px;background:linear-gradient(160deg,rgba(18,26,72,.72),rgba(7,11,38,.72));min-width:0}
.agent-top{display:flex;justify-content:space-between;align-items:center;gap:8px}
.agent-id{font-family:"IBM Plex Mono",monospace;color:#8fd8ff;font-size:12px}
.badge{font-family:"IBM Plex Mono",monospace;font-size:10px;letter-spacing:.08em;text-transform:uppercase;padding:5px 10px;border-radius:999px;border:1px solid}
.mode-private{color:#7dffd4;border-color:rgba(20,220,190,.7);background:rgba(20,220,190,.14)}
.mode-both{color:#cdb8ff;border-color:rgba(150,110,255,.7);background:rgba(120,90,255,.16)}
.mode-public{color:#ffd98a;border-color:rgba(255,190,80,.6);background:rgba(255,190,80,.1)}
.mode-none{color:#93a3cf;border-color:rgba(147,163,207,.45)}
.agent-card h3{margin:12px 0 6px;font-size:17px;overflow-wrap:anywhere}
.agent-card p{color:#b8c3e8;font-size:13.5px;line-height:1.55;margin:0 0 12px;overflow-wrap:anywhere}
.services{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px}.services span{font-size:11px;padding:4px 9px;border-radius:999px;background:rgba(143,216,255,.12);color:#cfe6ff}
.agent-meta{display:flex;justify-content:space-between;gap:10px;font-size:11.5px;color:#93a3cf;border-top:1px solid rgba(143,216,255,.16);padding-top:10px}
.agent-link{color:#8fd8ff;text-decoration:none;font-size:13px;font-weight:600;display:inline-block;margin-top:12px}
.pager{display:flex;gap:10px;align-items:center;justify-content:center;margin:28px 0;color:#aebadd;font-size:13px}
.pager a{padding:9px 16px;border-radius:999px;border:1px solid rgba(143,216,255,.4);color:#fff;text-decoration:none}
.detail{border:1px solid rgba(20,220,190,.45);border-radius:20px;padding:22px;background:rgba(8,14,44,.78);margin-bottom:22px}
.detail dl{display:grid;grid-template-columns:170px 1fr;gap:8px 16px;font-size:13.5px}
.detail dt{color:#93a3cf}.detail dd{margin:0;overflow-wrap:anywhere}
.note{color:#93a3cf;font-size:12.5px;line-height:1.6;max-width:760px}
@media(max-width:640px){.detail dl{grid-template-columns:1fr}.grid{grid-template-columns:1fr}}
</style></head><body><div class="wrap">
${navbarHtml("/agents")}
<section class="hero"><div class="eyebrow">// ERC-8004 · Starknet · read-only preview</div>
<h1>Private agents,<br>discoverable.</h1>
<p>The Starknet agent registry, explored the Ownerz way. Every agent declares how it gets paid:
<b style="color:#7dffd4">strict STRK20</b> (private pool only), <b style="color:#cdb8ff">both</b>, or public.
ERC-8004 defines identity, not payments — the mode lives in the registration file and is enforced by the agent's endpoint.</p></section>
<div class="net-tabs">${netTab("sepolia", "Sepolia")}${netTab("mainnet", "Mainnet")}</div>
<div class="stats"><div class="stat"><b>${total}</b><span>agents registered · ${AGENT_REGISTRIES[network].label}</span></div>
<div class="stat"><b>${page} / ${pages}</b><span>page · ${AGENTS_PAGE_SIZE} per page, newest first</span></div></div>
${detailHtml}
<section class="detail"><div class="eyebrow">// Ownerz agents · preview</div>
<h2>Ownerz Private Tools <span class="badge mode-both">STRK20 + public</span> <span class="badge mode-none">Not registered yet</span></h2>
<p>Our own agent profile, shown exactly as it will appear once registration is approved. Skills are the live catalog capabilities; payment mode is configurable per listing: strict STRK20 only, or both.</p>
<div class="services"><span>Private tools (MCP)</span><span>OCR</span><span>Redact PII</span><span>Clean metadata</span><span>Private channels</span><span>Payment links</span><span>Private agent (Lumo)</span><span>Translate (Proton)</span></div>
<p class="note">Registration is gated: holder wallet, chain, gas budget and terms are owner decisions. Nothing is registered or paid from this preview.</p></section>
<div class="grid">${data.agents.map((a) => cardHtml(a, network)).join("") || "<p>No agents readable right now. The registry RPC may be unavailable; nothing was charged or changed.</p>"}</div>
<nav class="pager">${page > 1 ? `<a href="/agents?network=${network}&page=${page - 1}">← Newer</a>` : ""}<span>Page ${page} of ${pages}</span>${page < pages ? `<a href="/agents?network=${network}&page=${page + 1}">Older →</a>` : ""}</nav>
<p class="note">Read-only preview. IdentityRegistry <code>${esc(data.registry)}</code> read via public RPC at ${esc(data.fetchedAt)}.
Reputation is not shown as a trust signal: it is Sybil-farmable today. Strict STRK20 hides the payer inside the pool;
amount, timing and payout edge stay public. No registration or payment happens on this page.</p>
</div></body></html>`;
}
