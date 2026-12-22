// Private agent chat session UI for the /agent subroute (the old
// /app?tool=private_agent popup deep link redirects there).
//
// Chat shape, remote runtime: Ethan asked for a conversation usable
// from the browser, not a copy-a-command form. The loop runs in the
// Worker (src/private-agent-runtime.ts) with Ownerz tools preconnected.
// Session key: tab memory only, sent per message, never stored/logged.
// Ownerz-hosted mode stays gated until its server secret is configured
// (a spend decision). The local agent remains zero-custody.

export const AGENT_CHAT_CSS = `
.agent-chat{margin-top:14px;border:1px solid rgba(112,145,255,.35);border-radius:2px;background:linear-gradient(145deg,rgba(5,8,18,.50),rgba(2,4,10,.42));backdrop-filter:blur(14px);overflow:hidden}
.agent-chat-head{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:12px 14px;border-bottom:1px solid rgba(112,145,255,.25)}
.agent-chat-head .dot{width:9px;height:9px;border-radius:50%;background:#99b0ff;box-shadow:0 0 10px #99b0ff;flex:0 0 auto}
.agent-chat-head .who{font-family:Orbitron,Inter,sans-serif;font-size:13px;text-transform:uppercase;letter-spacing:.04em}
.agent-chat-head .where{font-size:12px;color:var(--muted)}
.agent-chat-head select{width:auto;min-height:40px;padding:8px 10px;font-size:13px;border-radius:2px}
.agent-chat-head button{padding:9px 14px;min-height:40px}
.agent-msgs{display:flex;flex-direction:column;gap:12px;padding:16px 14px;max-height:min(52dvh,520px);overflow-y:auto;overscroll-behavior:contain}
.agent-msg{max-width:88%;padding:12px 14px;border-radius:2px;line-height:1.55;font-size:15px;overflow-wrap:anywhere;white-space:pre-wrap}
.agent-msg.user{align-self:flex-end;background:#eef3ff;color:#050812;border-bottom-right-radius:6px}
.agent-msg.assistant{align-self:flex-start;background:rgba(5,7,22,.66);border:1px solid rgba(112,145,255,.30);border-bottom-left-radius:6px}
.agent-msg .who{display:block;font-family:"IBM Plex Mono",monospace;font-size:10px;letter-spacing:.18em;text-transform:uppercase;opacity:.75;margin-bottom:6px}
.agent-msg pre{margin:10px 0;max-height:180px;font-size:12px}
.agent-msg .row{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
.agent-msg .row button{padding:9px 14px;min-height:40px}
.agent-tools{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.agent-tools span{border:1px solid rgba(112,145,255,.45);border-radius:2px;padding:3px 9px;font-family:"IBM Plex Mono",monospace;font-size:10px;letter-spacing:.08em;color:var(--accent)}
.agent-typing{align-self:flex-start;color:var(--muted);font-size:13px;padding:4px 6px}
.agent-typing i{display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--accent);margin-right:4px;animation:agentPulse 1s infinite}
.agent-typing i:nth-child(2){animation-delay:.15s}.agent-typing i:nth-child(3){animation-delay:.3s}
@keyframes agentPulse{0%,100%{opacity:.25}50%{opacity:1}}
@media(prefers-reduced-motion:reduce){.agent-typing i{animation:none}}
.agent-composer{display:flex;gap:8px;align-items:flex-end;padding:12px 14px;border-top:1px solid rgba(112,145,255,.25)}
.agent-composer textarea{flex:1;min-height:52px;max-height:140px;resize:vertical;border-radius:2px}
.agent-composer .col{display:flex;flex-direction:column;gap:8px}
.agent-composer button{padding:12px 18px}
.agent-hint{padding:0 14px 12px;font-size:12px;color:var(--muted);line-height:1.5}
.agent-connect{border-top:1px solid rgba(112,145,255,.25);padding:12px 14px}
.agent-connect summary{cursor:pointer;font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:var(--accent);padding:6px 0}
.agent-connect .small{margin:8px 0}
.agent-keybar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:12px 14px;border-bottom:1px solid rgba(112,145,255,.25)}
.agent-keybar input{flex:1 1 220px;min-height:44px;border-radius:2px}
.agent-keybar button{padding:10px 16px;min-height:44px}
.agent-keybar .note{flex:1 1 100%;font-size:12px;color:var(--muted);line-height:1.5}
@media(max-width:640px){.agent-msg{max-width:94%}.agent-msgs{max-height:46dvh;padding:12px 10px}.agent-composer{padding:10px}.agent-composer button{padding:12px 14px}.agent-chat-head select{flex:1 1 130px}}
`;

export const AGENT_CHAT_HTML = `
<div class="agent-chat" id="agentChat" hidden>
  <div class="agent-chat-head">
    <span class="dot" aria-hidden="true"></span>
    <span class="who">Private agent</span>
    <span class="where">chat session · Ownerz tools preconnected</span>
    <select id="agentModel" aria-label="Lumo model">
      <option value="lumo-lite">Lumo Lite</option>
      <option value="lumo-max">Lumo Max</option>
    </select>
    <select id="agentCap" aria-label="Hosted-tool credit cap">
      <option value="0">Paid tools off</option>
      <option value="10">Cap 10 credits</option>
      <option value="25">Cap 25 credits</option>
      <option value="50">Cap 50 credits</option>
      <option value="100">Cap 100 credits</option>
    </select>
    <button id="agentNew" type="button" class="secondary">New chat</button>
  </div>
  <div class="agent-keybar" id="agentKeybar">
    <input id="agentKey" type="password" maxlength="512" autocomplete="new-password" autocapitalize="none" spellcheck="false" data-1p-ignore data-lpignore="true" placeholder="Paste your Lumo API key for this tab" aria-label="Your Lumo API key, this tab only">
    <button id="agentKeyClear" type="button" class="secondary" hidden>Forget key</button>
    <span class="note" id="agentKeyNote">Your key stays in this tab's memory only (the field clears once captured), is sent with each message over TLS, is never stored or logged by Ownerz, and is wiped when you switch tools, close this, or leave the page. You pay Proton per token. No key yet? <a href="https://proton.me/lumo/api" target="_blank" rel="noopener">Get one at proton.me/lumo/api</a>.</span>
  </div>
  <div class="agent-msgs" id="agentMsgs" aria-live="polite" aria-label="Chat with your private agent"></div>
  <div class="agent-composer">
    <textarea id="agentInput" rows="2" maxlength="8000" placeholder="Message your private agent…" aria-label="Message your private agent"></textarea>
    <div class="col">
      <button id="agentSend" type="button">Send</button>
    </div>
  </div>
  <p class="agent-hint">Enter sends, Shift+Enter for a new line. The agent answers here. Past sessions are saved only in this browser; your key is never saved.</p>
  <details class="agent-connect" id="agentConnect">
    <summary>How this works · privacy · other ways to run it</summary>
    <p class="small">This chat runs in the Ownerz Worker with Ownerz tools preconnected. Paste your own Lumo key above: tab memory only, sent per message, never stored or logged; you pay Proton per token, Ownerz charges no credits for inference. An Ownerz-hosted mode (no Proton plan, inference in credits) switches on only when its server key is configured — it is not on yet, because that is a spend decision.</p>
    <p class="small">Bounds per turn: 8,000 characters, last 20 messages (16,000 characters of history), 6 steps, 4 tool calls, 1,024 output tokens per step, capped provider responses, and an overall turn timeout. Catalog search is free; hosted tools run only under your credit cap, quoted before each call.</p>
    <p class="small">Zero-custody path: run the same agent locally (<code>node context-agent/bin/ownerz-agent.mjs --chat</code>) where the key never leaves your device. Get a key at <a href="https://proton.me/lumo/api" target="_blank" rel="noopener">proton.me/lumo/api</a> (Lumo Ultra, Visionary, or business plan plus prepaid credits).</p>
    <p class="small">Prefer a full terminal chat? fx with Lumo as model and Ownerz MCP preconnected: add a lumo connection in ~/.fx/settings.json (protocol openai-chat-completions, base_url https://lumo-api.proton.me/v1, auth bearer from LUMO_API_KEY), run <code>fx provider lumo</code>, then <code>/mcp add ownerz https://ownerz.naiamstudio.com/mcp</code>. Or add Ownerz to Lumo Code: <code>lumo mcp add ownerz https://ownerz.naiamstudio.com/mcp</code> — Proton Mail is in its MCP catalog too (<code>lumo mcp add proton-mail</code>, via Bridge). There is no standalone official Proton MCP server.</p>
    <p class="small">Private repository? Lumo Code encrypts requests user-to-Lumo and can mask personal data; U2L encryption is a Lumo Code feature, the raw API here is TLS only. Guide: <a href="https://developer.proton.me/lumo-code/guides/private-repositories" target="_blank" rel="noopener">developer.proton.me/lumo-code/guides/private-repositories</a></p>
    <p class="small">Honest limits: Lumo sees the prompt plaintext at Proton (declared processor, not end-to-end encrypted, no announced PQC layer).</p>
  </details>
</div>`;

export const AGENT_CHAT_JS = `
// Closure-isolated: the session key lives only inside this IIFE. It is not
// a page global, not in local/session storage, not in the URL, and the DOM
// input is cleared as soon as the key is captured, so other tools running
// in this page (Ownerz Node, CDN imports, framed previews) and any stray
// script cannot read it from the DOM or from a global. Switching tools,
// closing the modal, or leaving the page wipes it.
const agentChatToggle = (() => {
let agentMessages = [];
let agentSeeded = false;
let agentSessionKey = "";
let agentCentral = false;
let agentSending = false;
function agentRedact(text) {
  // Bounded before any pattern runs; mirrors the server redactor.
  let out = String(text == null ? "" : text).slice(0, 21024);
  if (agentSessionKey && agentSessionKey.length >= 4) out = out.split(agentSessionKey).join("[redacted]");
  return out
    .replace(/\b(Bearer|Basic)\s+["']?[A-Za-z0-9._~+/=-]{8,}["']?/gi, "$1 [redacted]")
    .replace(/("(?:lumo_api_key|api_key|access_token|refresh_token|authorization|client_secret|password)"\s*:\s*")[^"]*(")/gi, "$1[redacted]$2")
    .replace(/\b(lumo_api_key|api_key|access_token|refresh_token|client_secret|password)=[^\s&"']+/gi, "$1=[redacted]");
}
function agentTimeoutSignal(ms) {
  return typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined;
}
function agentWipeKey() {
  agentSessionKey = "";
  const field = $("#agentKey");
  if (field) { field.value = ""; field.placeholder = "Paste your Lumo API key for this tab"; }
  const clear = $("#agentKeyClear");
  if (clear) clear.hidden = true;
}
function agentCaptureKey() {
  const field = $("#agentKey");
  const value = field.value.trim();
  if (value && (value.length > 512 || /[\s\\u0000-\\u001f\\u007f]/.test(value))) {
    // Fail closed: a malformed paste is wiped, never stored or sent.
    field.value = "";
    setStatus("That key shape is not valid; paste the Lumo key exactly as Proton showed it.");
    return agentSessionKey;
  }
  if (value) {
    agentSessionKey = value;
    // Clear the DOM immediately: the value now exists only in this closure.
    field.value = "";
    field.placeholder = "Key set for this tab (hidden)";
    $("#agentKeyClear").hidden = false;
  }
  return agentSessionKey;
}
function agentScroll() { const box = $("#agentMsgs"); box.scrollTop = box.scrollHeight; }
function agentNotify() {
  // Optional on-device session store (the /agent page). Messages are
  // already redacted; the session key never reaches this hook.
  try { if (window.__ownerzAgentSession) window.__ownerzAgentSession.save(agentMessages.slice(-20)); } catch {}
}
function agentBubble(role, text) {
  const node = document.createElement("div");
  node.className = "agent-msg " + role;
  const who = document.createElement("span");
  who.className = "who";
  who.textContent = role === "user" ? "You" : "Private agent · Lumo";
  node.append(who, document.createTextNode(agentRedact(text).slice(0, 20000)));
  const box = $("#agentMsgs");
  box.append(node);
  // Bounded DOM: a long session cannot grow the tab without limit.
  while (box.children.length > 42) box.firstElementChild.remove();
  agentScroll();
  return node;
}
function agentSeed() {
  if (agentSeeded) return;
  agentSeeded = true;
  agentBubble("assistant", "Hi — I'm your private agent. Talk to me here like a normal chat; I answer right here.\\n\\nOwnerz tools are preconnected: I can search the catalog for free, and run hosted tools only under the credit cap you pick above.\\n\\nTo start, paste your Lumo API key above (this tab's memory only, never stored or logged; you pay Proton per token), connect your wallet, and send a message.");
  fetchJson("/api/private-agent/status", { signal: agentTimeoutSignal(10000) }).then((status) => {
    agentCentral = Boolean(status.central_key_configured);
    if (agentCentral) {
      $("#agentKeyNote").textContent = "Ownerz-hosted mode is on: no key needed, inference is billed in credits (reserved, settled on usage). Or paste your own Lumo key to pay Proton directly instead.";
      $("#agentKey").placeholder = "Optional: your own Lumo API key for this tab";
    }
  }).catch(() => {});
}
async function agentSend() {
  if (agentSending) return;
  const input = $("#agentInput");
  const text = input.value.trim();
  if (!text) { input.focus(); return; }
  if (text.length > 8000) { setStatus("Message exceeds 8,000 characters; narrow it to one precise ask."); return; }
  agentCaptureKey();
  if (!agentSessionKey && !agentCentral) {
    agentBubble("assistant", "I need a Lumo key to answer: paste yours above (tab memory only, never stored or logged). Get one at proton.me/lumo/api — it needs Lumo Ultra, Visionary, or a business plan. The Ownerz-hosted mode is not switched on yet.");
    $("#agentKey").focus();
    return;
  }
  if (!apiKey() && !sessionActive) {
    agentBubble("assistant", "Connect your wallet first (Account section above) so tool calls and caps attach to your account, then send again.");
    return;
  }
  input.value = "";
  const safeText = agentRedact(text);
  agentMessages.push({ role: "user", content: safeText });
  agentMessages = agentMessages.slice(-20);
  agentNotify();
  agentBubble("user", safeText);
  const typing = document.createElement("div");
  typing.className = "agent-typing";
  typing.innerHTML = "<i></i><i></i><i></i> thinking…";
  $("#agentMsgs").append(typing);
  agentScroll();
  const scope = captureScope("private_agent");
  const sendButton = $("#agentSend");
  agentSending = true;
  sendButton.disabled = true;
  try {
    const data = await fetchJson("/api/private-agent/chat", {
      method: "POST",
      signal: agentTimeoutSignal(135000),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        messages: agentMessages.slice(-20),
        model: $("#agentModel").value,
        max_credits: Number($("#agentCap").value) || 0,
        ...(agentSessionKey ? { lumo_api_key: agentSessionKey } : {}),
      }),
    });
    typing.remove();
    if (!isCurrentScope(scope)) return;
    const answer = agentRedact(typeof data.answer === "string" ? data.answer : "").slice(0, 20000);
    agentMessages.push({ role: "assistant", content: answer });
    agentMessages = agentMessages.slice(-20);
    agentNotify();
    const node = agentBubble("assistant", answer || "(empty reply)");
    const chips = [];
    for (const step of (Array.isArray(data.trace) ? data.trace.slice(0, 8) : [])) {
      const credits = Number.isFinite(step.credits) ? step.credits : 0;
      chips.push(String(step.tool || "tool").slice(0, 64) + (credits ? " · " + credits + " credits" : " · free"));
    }
    if (Number.isFinite(data.inference_credits) && data.inference_credits) chips.push("inference · " + data.inference_credits + " credits");
    if (Number.isFinite(data.lumo_cost_usd_estimate)) chips.push("Lumo ≈ USD " + Number(data.lumo_cost_usd_estimate).toFixed(4));
    if (chips.length) {
      const tools = document.createElement("div");
      tools.className = "agent-tools";
      for (const label of chips) { const chip = document.createElement("span"); chip.textContent = label; tools.append(chip); }
      node.append(tools);
    }
    agentScroll();
    if (data.credits_spent || data.inference_credits) refreshBalance();
  } catch (error) {
    typing.remove();
    if (!isCurrentScope(scope)) return;
    agentMessages.pop();
    agentNotify();
    agentBubble("assistant", "That turn did not run: " + agentRedact(error.message).slice(0, 500));
  } finally {
    agentSending = false;
    sendButton.disabled = false;
    input.focus();
  }
}
function agentChatToggle(tool) {
  const isAgent = tool && tool.id === "private_agent";
  if (!isAgent) agentWipeKey();
  $("#agentChat").hidden = !isAgent;
  for (const id of ["#paramForm", "#metaGrid", "#workspaceActions", "#resultSection", "#workspaceDescription"]) {
    const node = $(id);
    if (node) node.hidden = isAgent;
  }
  if (isAgent) {
    agentSeed();
    setTimeout(() => { const input = $("#agentInput"); if (input && (typeof modalOpen === "undefined" || modalOpen)) input.focus(); }, 60);
  }
}
function agentLoadSession(messages) {
  agentMessages = (Array.isArray(messages) ? messages : [])
    .filter((m) => m && (m.role === "user" || m.role === "assistant"))
    .slice(-20)
    .map((m) => ({ role: m.role, content: agentRedact(String(m.content || "")).slice(0, 20000) }));
  $("#agentChat").hidden = false;
  $("#agentMsgs").innerHTML = "";
  agentSeeded = agentMessages.length > 0;
  if (!agentSeeded) { agentSeed(); return; }
  for (const m of agentMessages) agentBubble(m.role, m.content);
  agentScroll();
}
function agentNewSession() {
  agentMessages = [];
  $("#agentChat").hidden = false;
  $("#agentMsgs").innerHTML = "";
  agentSeeded = false;
  agentSeed();
  $("#agentInput").focus();
}
agentChatToggle.loadSession = agentLoadSession;
agentChatToggle.newSession = agentNewSession;
$("#agentSend").addEventListener("click", agentSend);
$("#agentKey").addEventListener("input", (event) => {
  $("#agentKeyClear").hidden = !(event.target.value.trim() || agentSessionKey);
});
$("#agentKey").addEventListener("change", agentCaptureKey);
$("#agentKey").addEventListener("blur", agentCaptureKey);
$("#agentKey").addEventListener("keydown", (event) => {
  if (event.key === "Enter") { event.preventDefault(); agentCaptureKey(); $("#agentInput").focus(); }
});
$("#agentKeyClear").addEventListener("click", () => {
  agentWipeKey();
  $("#agentKey").focus();
});
// Wipe on every exit path: modal close controls, Escape, navigation away.
for (const selector of ["#modalClose", "#modalBackdrop"]) {
  const node = $(selector);
  if (node) node.addEventListener("click", agentWipeKey);
}
document.addEventListener("keydown", (event) => { if (event.key === "Escape") agentWipeKey(); });
window.addEventListener("pagehide", agentWipeKey);
window.addEventListener("popstate", agentWipeKey);
$("#agentNew").addEventListener("click", () => {
  // On /agent the page owns the session list; start a fresh stored
  // session there instead of overwriting the current one.
  const pageNew = $("#sessionNew");
  if (pageNew) { pageNew.click(); return; }
  agentNewSession();
});
$("#agentInput").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); agentSend(); }
});
return agentChatToggle;
})();
`;
