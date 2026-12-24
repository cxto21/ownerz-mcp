// Subroutes for the two conversational surfaces. The private agent and
// private chats used to live only inside the catalog popup, which made
// past sessions hard to navigate. They now have their own routes and
// sidebar entries; the catalog cards and old popup deep links redirect
// here (channel creation still opens the catalog form via ?create=1,
// because creation parameters are immutable and quote-gated there).
//
// Privacy, honestly: agent sessions are stored only in this browser
// (localStorage, bounded and deletable below), never on Ownerz servers.
// The Lumo session key is never stored anywhere. Private chats list
// own + joined-with-recovery channels. The way back in is wallet
// recovery: the channel secret sealed client-side to the account
// ML-KEM-768 recovery key, stored by Ownerz as ciphertext only
// (size x time, deleted with the channel), decrypted in the browser
// after one wallet signature. A full link saved in one browser is
// only an optional cache, removable per channel or clear-all.

import { NAVBAR_CSS, footerHtml, navbarHtml } from "./navbar";
import { siteHeadHtml } from "./site-meta";
import { AGENT_CHAT_CSS, AGENT_CHAT_HTML, AGENT_CHAT_JS } from "./private-agent-chat";
import { CHANNEL_LINK_STORE_JS } from "./channel-link-store";
import { CHANNEL_RECOVERY_CLIENT_JS } from "./channel-recovery-client";

const BASE_CSS = `
:root{color-scheme:dark;--ink:#eef3ff;--muted:#d2ddf7;--line:#5b70a8;--accent:#99b0ff}
*{box-sizing:border-box}[hidden]{display:none!important}html,body{overflow-x:clip}
body{margin:0;font-family:Inter,ui-sans-serif,system-ui,sans-serif;color:var(--ink);background:linear-gradient(90deg,rgba(3,5,20,.88),rgba(5,10,42,.62) 46%,rgba(5,7,22,.24)),linear-gradient(180deg,rgba(5,7,22,.12),rgba(5,7,22,.86) 82%,#02040a),url("/assets/ownerz_cosmic_background.png?v=0.32.25") center top/cover fixed no-repeat #02040a;min-height:100vh}
main{max-width:1320px;margin:auto;padding:22px 20px 56px}
.tag{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.3em;text-transform:uppercase;color:var(--accent);margin:0}
h1{font-family:Inter,sans-serif;font-size:clamp(26px,4vw,36px);font-weight:700;letter-spacing:-.02em;line-height:1.12;margin:8px 0 6px;text-transform:none}
.lede{color:#d2ddf7;font-size:16px;line-height:1.55;margin:0 0 18px;max-width:64ch}
.small{font-size:13px;color:var(--muted);line-height:1.6;overflow-wrap:anywhere}
a{color:var(--accent)}
button{font-family:Inter,sans-serif;font-size:14px;background:#eef3ff;color:#050812;border:0;border-radius:999px;padding:12px 18px;font-weight:650;cursor:pointer;min-height:44px;touch-action:manipulation}
button.secondary{background:transparent;color:var(--ink);border:1px solid var(--line)}
button:disabled{opacity:.5;cursor:not-allowed}
input,select,textarea{background:rgba(4,7,26,.62);color:var(--ink);border:1px solid rgba(112,145,255,.28);border-radius:16px;padding:13px 15px;font-size:16px;min-height:48px;font-family:Inter,sans-serif}
.layout{display:grid;grid-template-columns:272px minmax(0,1fr);gap:16px;align-items:start}
.panel{border:1px solid rgba(112,145,255,.20);border-radius:24px;background:rgba(10,13,24,.88);backdrop-filter:blur(16px);padding:18px}
.panel h2{font-family:Orbitron,Inter,sans-serif;text-transform:uppercase;font-size:14px;letter-spacing:.05em;margin:0 0 12px}
.session-list{display:flex;flex-direction:column;gap:8px;margin:14px 0;max-height:52dvh;overflow-y:auto;overscroll-behavior:contain}
.session-item{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px;align-items:stretch}
.session-open{text-align:left;font-family:Inter,sans-serif;font-weight:500;background:rgba(255,255,255,.035);color:var(--ink);border:1px solid transparent;border-radius:16px;padding:11px 14px;min-height:52px;overflow:hidden}
.session-open b{display:block;font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.session-open small{color:#a9b6d9;font-size:12px}
.session-item[aria-current="true"] .session-open{border-color:var(--accent);background:rgba(28,44,110,.55);box-shadow:inset 3px 0 0 var(--accent)}
.session-del{background:transparent;color:#a9b6d9;border:1px solid rgba(112,145,255,.3);padding:0 13px;min-height:52px}
.session-del:hover{color:#fff;border-color:rgba(255,180,171,.7)}
.wide{width:100%}
.chat-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin-top:14px}
.chat-card{border:1px solid rgba(112,145,255,.20);border-radius:20px;background:linear-gradient(145deg,rgba(5,8,18,.52),rgba(2,4,10,.42));backdrop-filter:blur(14px);padding:18px;display:flex;flex-direction:column;gap:8px;min-width:0}
.chat-card b{font-family:"IBM Plex Mono",monospace;font-size:13px;overflow-wrap:anywhere}
.chat-meta{font-size:13px;color:var(--muted);line-height:1.6}
.badge{display:inline-block;border:1px solid rgba(112,145,255,.55);border-radius:2px;padding:3px 9px;font-family:"IBM Plex Mono",monospace;font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:var(--accent);margin-right:6px}
.toolbar{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.toolbar input{flex:1 1 220px}
.toolbar a.btn{display:inline-flex;align-items:center;min-height:48px;padding:13px 20px;border-radius:2px;font-family:"IBM Plex Mono",monospace;font-size:12px;letter-spacing:.13em;text-transform:uppercase;font-weight:700;text-decoration:none;background:#eef3ff;color:#050812}
.status{color:var(--accent);line-height:1.6;overflow-wrap:anywhere}
.chat-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:2px}
.chat-actions a.btn{display:inline-flex;align-items:center;min-height:44px;padding:10px 16px;border-radius:999px;background:#eef3ff;color:#050812;font-weight:650;text-decoration:none}
.chat-actions button{padding:10px 16px}
.chat-actions input{flex:1 1 220px;min-width:0}
@media(max-width:760px){.chat-actions a.btn,.chat-actions button{flex:1 1 auto;justify-content:center}.chat-actions input{flex-basis:100%}}
main h1{text-transform:none;font-family:Inter,sans-serif}main button{border-radius:999px;text-transform:none;letter-spacing:0;font-family:Inter,sans-serif}main .panel,main .chat-card{border-radius:24px}
@media(max-width:900px){.layout{grid-template-columns:1fr}.session-list{max-height:24dvh}}
@media(max-width:760px){main{padding:18px 12px 48px}.chat-grid{grid-template-columns:1fr}.panel{padding:15px}}
`;

function shell(origin: string, path: string, page: string, description: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
${siteHeadHtml({ page, origin, path, description, noindex: true })}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Orbitron:wght@600;700;800&family=Inter:wght@300;400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>${BASE_CSS}${NAVBAR_CSS}${AGENT_CHAT_CSS}</style>
</head>
<body>
<main>
${navbarHtml(path)}
${body}
${footerHtml()}
</main>
</body>
</html>`;
}

export function agentPage(origin: string): string {
  const body = `
<section>
  <p class="tag">// Private agent</p>
  <h1>Your agent, in its own place.</h1>
  <p class="lede">Chat with Ownerz tools preconnected. Past sessions live in this browser only.</p>
  <p class="small" id="agentAccount">Checking this browser session…</p>
</section>
<div class="layout">
  <aside class="panel" aria-label="Past sessions">
    <h2>Sessions</h2>
    <button type="button" class="wide" id="sessionNew">New chat</button>
    <div class="session-list" id="sessionList"></div>
    <p class="small" id="sessionEmpty">No saved sessions yet. Send a message and it will appear here.</p>
    <button type="button" class="secondary wide" id="sessionClear">Delete all sessions</button>
    <p class="small">Saved only in this browser (max 20), never on Ownerz servers. Your Lumo key is never saved. Anyone using this browser profile can read these sessions.</p>
  </aside>
  <section aria-label="Private agent chat">
    ${AGENT_CHAT_HTML}
    <p class="status" id="agentStatus" role="status" aria-live="polite"></p>
  </section>
</div>
<script>
const $ = (s) => document.querySelector(s);
let modalOpen = true;
let sessionActive = false;
function apiKey() { return ""; }
async function fetchJson(url, opts) {
  const res = await fetch(url, Object.assign({ credentials: "same-origin" }, opts || {}));
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || data.title || ("Request failed (" + res.status + ")"));
  return data;
}
function captureScope() { return {}; }
function isCurrentScope() { return true; }
function setStatus(text) { const el = $("#agentStatus"); if (el) el.textContent = text || ""; }
function refreshBalance() { window.dispatchEvent(new CustomEvent("ownerz:balance")); }

// Bounded on-device session store. Messages arrive already redacted by
// the chat closure; the session key never reaches this code.
const SESSION_KEY = "ownerz_agent_sessions_v1";
const SESSION_MAX = 20;
const SESSION_MAX_CHARS = 600000;
function loadSessions() {
  try {
    const raw = JSON.parse(localStorage.getItem(SESSION_KEY) || "[]");
    if (!Array.isArray(raw)) return [];
    return raw.filter((s) => s && typeof s.id === "string" && Array.isArray(s.messages))
      .slice(0, SESSION_MAX)
      .map((s) => ({
        id: s.id.slice(0, 64),
        title: String(s.title || "Chat").slice(0, 80),
        updated: Number(s.updated) || 0,
        messages: s.messages.filter((m) => m && (m.role === "user" || m.role === "assistant"))
          .slice(-20)
          .map((m) => ({ role: m.role, content: String(m.content || "").slice(0, 20000) })),
      }));
  } catch { return []; }
}
let sessions = loadSessions();
let activeId = new URLSearchParams(location.search).get("s") || (sessions[0] && sessions[0].id) || "";
if (!sessions.some((s) => s.id === activeId)) activeId = (sessions[0] && sessions[0].id) || "";
function persistSessions() {
  sessions.sort((a, b) => b.updated - a.updated);
  while (sessions.length > SESSION_MAX) sessions.pop();
  while (sessions.length > 1 && JSON.stringify(sessions).length > SESSION_MAX_CHARS) {
    const idx = sessions.findIndex((s) => s.id !== activeId);
    if (idx < 0) break;
    sessions.splice(idx, 1);
  }
  try { localStorage.setItem(SESSION_KEY, JSON.stringify(sessions)); } catch {}
}
function sessionTitle(messages) {
  const first = messages.find((m) => m.role === "user");
  const text = first ? first.content.replace(/\\s+/g, " ").trim() : "";
  return (text || "Chat").slice(0, 64);
}
function renderSessions() {
  const list = $("#sessionList");
  list.innerHTML = "";
  $("#sessionEmpty").hidden = sessions.length > 0;
  for (const s of sessions) {
    const row = document.createElement("div");
    row.className = "session-item";
    if (s.id === activeId) row.setAttribute("aria-current", "true");
    const open = document.createElement("button");
    open.type = "button";
    open.className = "session-open";
    const title = document.createElement("b");
    title.textContent = s.title;
    const when = document.createElement("small");
    when.textContent = s.updated ? new Date(s.updated).toLocaleString() : "";
    open.append(title, when);
    open.addEventListener("click", () => switchSession(s.id));
    const del = document.createElement("button");
    del.type = "button";
    del.className = "session-del";
    del.textContent = "×";
    del.setAttribute("aria-label", "Delete session " + s.title);
    del.addEventListener("click", () => deleteSession(s.id));
    row.append(open, del);
    list.append(row);
  }
}
function setActiveUrl() {
  try {
    const url = new URL(location.href);
    if (activeId) url.searchParams.set("s", activeId); else url.searchParams.delete("s");
    history.replaceState(null, "", url);
  } catch {}
}
function saveSession(messages) {
  if (!Array.isArray(messages) || !messages.length) return;
  if (!activeId) activeId = "s_" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  const clean = messages.slice(-20).map((m) => ({ role: m.role, content: String(m.content || "").slice(0, 20000) }));
  const existing = sessions.find((s) => s.id === activeId);
  if (existing) {
    existing.messages = clean;
    existing.title = sessionTitle(clean);
    existing.updated = Date.now();
  } else {
    sessions.unshift({ id: activeId, title: sessionTitle(clean), updated: Date.now(), messages: clean });
  }
  persistSessions();
  renderSessions();
  setActiveUrl();
}
window.__ownerzAgentSession = { save: saveSession };
function switchSession(id) {
  const s = sessions.find((x) => x.id === id);
  if (!s) return;
  activeId = id;
  renderSessions();
  setActiveUrl();
  agentChatToggle.loadSession(s.messages);
}
function deleteSession(id) {
  sessions = sessions.filter((s) => s.id !== id);
  persistSessions();
  if (activeId === id) {
    activeId = (sessions[0] && sessions[0].id) || "";
    if (activeId) switchSession(activeId);
    else { renderSessions(); setActiveUrl(); agentChatToggle.newSession(); }
  } else renderSessions();
}
$("#sessionNew").addEventListener("click", () => {
  activeId = "";
  renderSessions();
  setActiveUrl();
  agentChatToggle.newSession();
});
$("#sessionClear").addEventListener("click", () => {
  if (!sessions.length) return;
  if (!confirm("Delete all saved agent sessions from this browser?")) return;
  sessions = [];
  activeId = "";
  persistSessions();
  renderSessions();
  setActiveUrl();
  agentChatToggle.newSession();
});
fetchJson("/api/session").then((d) => {
  sessionActive = Boolean(d.authenticated);
  $("#agentAccount").innerHTML = sessionActive
    ? "Wallet session active. Tool calls use your credits under the cap you pick."
    : 'Connect your wallet first so tool calls attach to your account. <a href="/?returnTo=/agent#walletPanel">Connect wallet</a>';
}).catch(() => { $("#agentAccount").textContent = "Session check unavailable. Reload and retry."; });
</script>
<script>${AGENT_CHAT_JS}</script>
<script>
renderSessions();
const initial = sessions.find((s) => s.id === activeId);
if (initial && initial.messages.length) agentChatToggle.loadSession(initial.messages);
else agentChatToggle({ id: "private_agent" });
</script>`;
  return shell(origin, "/agent", "Private agent",
    "Chat with your private Ownerz agent, tools preconnected, past sessions saved only in your browser.",
    body);
}

export function chatsPage(origin: string): string {
  const body = `
<section>
  <p class="tag">// Private chats</p>
  <h1>Your private chats.</h1>
  <p class="lede">End-to-end encrypted channels. Your way back in is your wallet: each chat key is sealed in your browser to your account recovery key and stored by Ownerz as ciphertext only, deleted when the chat expires. Ownerz cannot read it. The full link still invites guests; a copy in this browser is only an optional cache.</p>
</section>
<div class="toolbar">
  <input id="chatSearch" type="search" placeholder="Search your channels…" aria-label="Search your channels" autocomplete="off">
  <a class="btn" href="/?tool=private_channels&amp;create=1#catalog">New private chat</a>
</div>
<section class="panel" style="margin-bottom:16px" aria-label="Wallet recovery">
  <h2>Wallet recovery</h2>
  <p class="small" id="recoveryStatus">Checking recovery for this account…</p>
  <div class="toolbar"><button type="button" id="recoverySetup">Set up wallet recovery</button></div>
  <p class="small">Setup asks your wallet to sign one fixed Ownerz recovery message (twice, to prove it signs deterministically). That signature never reaches Ownerz; it unwraps your recovery key only in your browser, on any device. Never sign that message on another site. Envelope layer is PQC ML-KEM-768; the wallet signature layer is classical Starknet.</p>
</section>
<p class="status" id="chatsStatus" role="status" aria-live="polite">Loading your channels…</p>
<div class="chat-grid" id="chatGrid"></div>
<section class="panel" style="margin-top:16px" aria-label="Open a chat from its link">
  <h2>Joined a chat?</h2>
  <p class="small">Paste the full invite link (with its #k= secret) to open it. Then save wallet recovery from the channel page so this chat reopens with your wallet on any browser. A copy is also cached only in this browser; anyone using this browser profile could read that cache, so remove it from the card when you are done.</p>
  <div class="toolbar">
    <input id="chatLink" type="url" placeholder="https://ownerz.naiamstudio.com/channel/…#k=…" aria-label="Full private chat link" autocomplete="off">
    <button type="button" id="chatLinkOpen">Open chat</button>
  </div>
  <p class="small">Ownerz never stored the secret in plaintext. Cards with wallet recovery open after one wallet signature, no link needed. Cards without it need the original full link once; then save recovery so it never depends on this browser again.</p>
  <div class="toolbar"><button type="button" class="secondary" id="chatLinksClear">Remove all saved links for this account</button></div>
</section>
<script>${CHANNEL_LINK_STORE_JS}</script>
<script>${CHANNEL_RECOVERY_CLIENT_JS}</script>
<script>
const grid = document.getElementById("chatGrid");
const statusEl = document.getElementById("chatsStatus");
let channels = [];
let accountScope = "guest";
function fmtDate(sec) { return sec ? new Date(sec * 1000).toLocaleString() : "—"; }
function render() {
  const q = document.getElementById("chatSearch").value.trim().toLowerCase();
  grid.innerHTML = "";
  const viewNet = (() => { try { return localStorage.getItem("ownerz_network_view") === "mainnet" ? "starknet-mainnet" : "starknet-sepolia"; } catch { return "starknet-sepolia"; } })();
  const shown = channels.filter((c) => c.network === viewNet && (!q || JSON.stringify(c).toLowerCase().includes(q)));
  if (!shown.length) {
    statusEl.textContent = channels.length ? "No channels match that search." : "No channels yet. Create your first private chat.";
    return;
  }
  statusEl.textContent = shown.length + " chat" + (shown.length === 1 ? "" : "s") + " on this account.";
  for (const c of shown) {
    const card = document.createElement("article");
    card.className = "chat-card";
    const badges = document.createElement("div");
    for (const label of [c.status, c.network === "starknet-mainnet" ? "Mainnet" : "Sepolia testnet",
      c.allow_files ? "Files" : null, c.allow_payments ? "Payments" : null,
      c.token_gate && c.token_gate.mode !== "off" ? "Token gate" : null].filter(Boolean)) {
      const b = document.createElement("span");
      b.className = "badge";
      b.textContent = label;
      badges.append(b);
    }
    const id = document.createElement("b");
    id.textContent = c.channel_id;
    const meta = document.createElement("p");
    meta.className = "chat-meta";
    meta.textContent = (c.members_joined ?? 0) + "/" + c.max_members + " members · "
      + (c.messages ?? 0) + " messages · expires " + fmtDate(c.expires_at);
    const savedLink = window.OwnerzChannelLinks.get(accountScope, c.channel_id);
    const recoverySaved = Boolean(c.recovery && c.recovery.saved);
    const note = document.createElement("p");
    note.className = "small";
    const actions = document.createElement("div");
    actions.className = "chat-actions";
    const addBtn = (label, secondary, fn) => {
      const b = document.createElement("button");
      b.type = "button";
      if (secondary) b.className = "secondary";
      b.textContent = label;
      b.addEventListener("click", async () => {
        b.disabled = true;
        try { await fn(); } catch (error) { statusEl.textContent = error.message; }
        finally { b.disabled = false; }
      });
      actions.append(b);
      return b;
    };
    if (recoverySaved) {
      note.textContent = "Wallet recovery saved. Open on any browser: sign once with your wallet, the key decrypts here. Ownerz stores ciphertext only.";
      addBtn("Open with wallet ↗", false, async () => {
        statusEl.textContent = "Check your wallet to sign the Ownerz recovery message…";
        location.href = await window.OwnerzChannelRecovery.openWithWallet(c.channel_id);
      });
    }
    if (savedLink) {
      if (!recoverySaved) {
        note.textContent = "No wallet recovery yet for this chat; it opens from the link cached in this browser only. Save recovery so it never depends on this browser.";
        addBtn("Save wallet recovery", false, async () => {
          const parsed = window.OwnerzChannelLinks.parseFullLink(savedLink);
          const secret = new URLSearchParams(new URL(savedLink).hash.slice(1)).get("k");
          const out = await window.OwnerzChannelRecovery.saveForChannel(c.channel_id, secret);
          if (out.saved) { statusEl.textContent = "Wallet recovery saved. This chat now opens with your wallet on any browser."; loadChannels(); }
        });
      }
      const open = document.createElement("a");
      open.className = "btn";
      open.href = savedLink;
      open.textContent = recoverySaved ? "Open cached link ↗" : "Open chat ↗";
      actions.append(open);
      addBtn("Remove cached link", true, async () => {
        window.OwnerzChannelLinks.remove(accountScope, c.channel_id);
        statusEl.textContent = recoverySaved
          ? "Cached link removed. Wallet recovery still opens this chat."
          : "Cached link removed. Without wallet recovery you will need the original full link again.";
        render();
      });
    } else if (!recoverySaved) {
      note.textContent = "No wallet recovery and no cached link in this browser. Paste the original full link once, then save wallet recovery.";
      const input = document.createElement("input");
      input.type = "url";
      input.placeholder = "https://ownerz.naiamstudio.com/channel/…#k=…";
      input.setAttribute("aria-label", "Full link for channel " + c.channel_id);
      input.autocomplete = "off";
      actions.append(input);
      addBtn("Save & open", false, async () => {
        const parsed = window.OwnerzChannelLinks.parseFullLink(input.value.trim());
        if (!parsed || parsed.channelId !== c.channel_id) {
          statusEl.textContent = "That is not the full link for this channel. Paste this channel's link ending in #k=…";
          input.focus();
          return;
        }
        window.OwnerzChannelLinks.save(accountScope, parsed.url);
        location.href = parsed.url;
      });
    }
    if (c.is_owner) {
      addBtn("Extend +1 day", true, async () => {
        if (!confirm("Extend this chat by 1 day? Price includes sealed-key storage for the added day; exact charge is shown after. No refund for unused time.")) return;
        const res = await fetch("/api/private-channels/" + encodeURIComponent(c.channel_id) + "/extend", {
          method: "POST", credentials: "same-origin",
          headers: { "content-type": "application/json", "x-ownerz-csrf": "1" },
          body: JSON.stringify({ extend_seconds: 86400 }) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || data.title || res.status);
        statusEl.textContent = "Extended. Charged " + data.credits_charged + " credits (chat " + data.price_breakdown.channel_lifetime_credits + " + recovery storage " + data.price_breakdown.recovery_storage_credits + ").";
        loadChannels();
      });
      addBtn("Delete chat", true, async () => {
        if (!confirm("Delete this chat now? Messages, files, and every recovery envelope are hard-deleted. No refund for unused time.")) return;
        const res = await fetch("/api/private-channels/" + encodeURIComponent(c.channel_id), {
          method: "DELETE", credentials: "same-origin", headers: { "x-ownerz-csrf": "1" } });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || data.title || res.status);
        window.OwnerzChannelLinks.remove(accountScope, c.channel_id);
        statusEl.textContent = "Chat and its recovery envelope deleted.";
        loadChannels();
      });
    }
    card.append(badges, id, meta, note, actions);
    grid.append(card);
  }
}
document.getElementById("chatSearch").addEventListener("input", render);
window.addEventListener("ownerz:network", render);
document.getElementById("chatLinkOpen").addEventListener("click", () => {
  const parsed = window.OwnerzChannelLinks.parseFullLink(document.getElementById("chatLink").value.trim());
  if (!parsed) {
    statusEl.textContent = "That is not a full Ownerz channel link with its #k= secret.";
    return;
  }
  window.OwnerzChannelLinks.save(accountScope, parsed.url);
  location.href = parsed.url;
});
document.getElementById("chatLinksClear").addEventListener("click", () => {
  if (!window.OwnerzChannelLinks.count(accountScope)) {
    statusEl.textContent = "No saved channel links for this account in this browser.";
    return;
  }
  if (!confirm("Remove all saved channel links for this account from this browser? Channels themselves are not changed.")) return;
  window.OwnerzChannelLinks.clearScope(accountScope);
  statusEl.textContent = "All saved channel links for this account were removed from this browser.";
  render();
});
async function loadChannels() {
  const [scope, res] = await Promise.all([
    window.OwnerzChannelLinks.currentScope(),
    fetch("/api/private-channels", { credentials: "same-origin", cache: "no-store" }),
  ]);
  accountScope = scope;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || data.title || res.status);
  channels = Array.isArray(data.private_channels) ? data.private_channels.slice(0, 100) : [];
  render();
}
async function loadRecoveryStatus() {
  const el = document.getElementById("recoveryStatus");
  const btn = document.getElementById("recoverySetup");
  try {
    const status = await window.OwnerzChannelRecovery.keyStatus();
    if (status.registered) {
      el.textContent = "Recovery is set up on this account (" + (status.envelopes_saved || 0)
        + " chat key(s) sealed). New chats seal automatically; older chats can save recovery from their card.";
      btn.textContent = "Recovery set up ✓";
      btn.disabled = true;
    } else {
      el.textContent = "Recovery is not set up yet. Without it, chats open only from their full link. Set it up once and every new chat reopens with your wallet on any browser.";
      btn.disabled = false;
    }
  } catch {
    el.textContent = "Connect your wallet to set up recovery.";
    btn.disabled = true;
  }
}
document.getElementById("recoverySetup").addEventListener("click", async (event) => {
  const btn = event.currentTarget;
  btn.disabled = true;
  try {
    document.getElementById("recoveryStatus").textContent = "Check your wallet: sign the Ownerz recovery message twice (determinism check)…";
    await window.OwnerzChannelRecovery.ensureKey();
    await loadRecoveryStatus();
    statusEl.textContent = "Wallet recovery set up. Save recovery on older chats from their cards; new chats seal automatically.";
  } catch (error) {
    document.getElementById("recoveryStatus").textContent = error.message;
    btn.disabled = false;
  }
});
loadChannels().catch(() => {
  statusEl.innerHTML = 'Connect your wallet to list your chats. <a href="/?returnTo=/chats#walletPanel">Connect wallet</a>';
});
loadRecoveryStatus();
</script>`;
  return shell(origin, "/chats", "Private chats",
    "Your Ownerz private chats: end-to-end encrypted channels, ciphertext only on the server.",
    body);
}
