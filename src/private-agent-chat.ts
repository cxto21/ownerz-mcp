// Private agent chat session UI for the /agent subroute (the old
// /app?tool=private_agent popup deep link redirects there).
//
// Chat shape, remote runtime: Ethan asked for a conversation usable
// from the browser, not a copy-a-command form. The loop runs in the
// Worker (src/private-agent-runtime.ts) with Ownerz tools preconnected.
// Multi-provider (registry in private-agent-providers.ts): Proton
// Lumo first and recommended; switching provider wipes the session
// key and starts a new chat so context never silently flows to a new
// processor. Session key: tab memory only, never stored/logged.
// Ownerz-hosted mode stays gated until its server secret is configured
// (a spend decision). The local agent remains zero-custody.

import { AGENT_PROVIDERS, publicAgentProviders } from "./private-agent-providers";

const providerOptions = AGENT_PROVIDERS.map((p) =>
  `<option value="${p.id}">${p.label}${p.recommended ? " · Recommended · private" : ""}</option>`).join("");
const modelOptions = AGENT_PROVIDERS[0].models.map((m) =>
  `<option value="${m.id}">${m.label}</option>`).join("");
const providersJson = JSON.stringify(publicAgentProviders()).replace(/</g, "\\u003c");

export const AGENT_CHAT_CSS = `
.agent-chat{margin-top:0;border:1px solid rgba(112,145,255,.22);border-radius:24px;background:linear-gradient(180deg,rgba(10,13,24,.92),rgba(5,7,14,.96));box-shadow:0 24px 70px rgba(0,0,0,.42);overflow:hidden}
.agent-chat-head{display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:14px 18px;border-bottom:1px solid rgba(112,145,255,.14);background:rgba(255,255,255,.02)}
.agent-chat-head .dot{width:9px;height:9px;border-radius:50%;background:#99b0ff;box-shadow:0 0 12px #99b0ff;flex:0 0 auto}
.agent-chat-head .who{font-family:Inter,sans-serif;font-size:15px;font-weight:650;letter-spacing:0;text-transform:none}
.agent-chat-head .where{font-size:13px;color:#93a5d8;margin-right:auto}
.agent-chat-head button{padding:9px 16px;min-height:40px;border-radius:999px;text-transform:none;letter-spacing:0;font-family:Inter,sans-serif;font-size:13px}
.agent-shell{display:grid;grid-template-columns:minmax(0,1fr) 288px;min-height:560px}
.agent-shell.params-collapsed{grid-template-columns:minmax(0,1fr)}
.agent-shell.params-collapsed .agent-params{display:none}
.agent-main{display:flex;flex-direction:column;min-width:0;min-height:0}
.agent-params{border-left:1px solid rgba(112,145,255,.14);background:rgba(255,255,255,.025);padding:18px;display:flex;flex-direction:column;gap:16px;overflow-y:auto;max-height:760px}
.agent-params h3{margin:0;font-size:13px;font-weight:650;color:#dbe5ff}
.agent-param{display:flex;flex-direction:column;gap:7px}
.agent-param label{font-size:12px;color:#93a5d8;font-weight:600}
.agent-param select,.agent-param input{width:100%;min-height:44px;padding:10px 12px;font-size:14px;border-radius:14px;background:#0c1220;border:1px solid rgba(112,145,255,.28);color:#eef3ff}
.agent-params .note{font-size:12px;color:#93a5d8;line-height:1.55}
.agent-params button{border-radius:999px;min-height:44px}.agent-provider-note{font-size:12px;line-height:1.55;color:#b9c8ff;border:1px solid rgba(112,145,255,.25);border-radius:2px;padding:10px 12px;background:rgba(112,145,255,.06)}.agent-params button{text-transform:none;letter-spacing:0;font-family:Inter,sans-serif}
.agent-msgs{display:flex;flex-direction:column;gap:14px;padding:26px 28px;flex:1;min-height:360px;max-height:min(62dvh,640px);overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin}
.agent-msg{max-width:min(78%,680px);padding:13px 17px;border-radius:22px;line-height:1.58;font-size:15.5px;overflow-wrap:anywhere;white-space:pre-wrap;box-shadow:0 8px 24px rgba(0,0,0,.18)}
.agent-msg.user{align-self:flex-end;background:linear-gradient(180deg,#2f7bff,#1763e8);color:#fff;border-bottom-right-radius:7px}
.agent-msg.assistant{align-self:flex-start;background:#1a1e28;border:1px solid rgba(255,255,255,.05);color:#eef3ff;border-bottom-left-radius:7px}
.agent-msg .who{display:block;font-size:11px;font-weight:650;color:#93a5d8;margin-bottom:5px}
.agent-msg.user .who{color:rgba(255,255,255,.78)}
.agent-msg pre{margin:10px 0;max-height:180px;font-size:12px;white-space:pre-wrap}
.agent-msg .row{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
.agent-tools{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.agent-tools span{border:1px solid rgba(112,145,255,.35);border-radius:999px;padding:3px 9px;font-size:11px;color:#b9c8ff}
.agent-typing{align-self:flex-start;color:#93a5d8;font-size:13px;padding:8px 14px;background:#1a1e28;border-radius:999px}
.agent-typing i{display:inline-block;width:6px;height:6px;border-radius:50%;background:#99b0ff;margin-right:4px;animation:agentPulse 1s infinite}
.agent-typing i:nth-child(2){animation-delay:.15s}.agent-typing i:nth-child(3){animation-delay:.3s}
@keyframes agentPulse{0%,100%{opacity:.25}50%{opacity:1}}
@media(prefers-reduced-motion:reduce){.agent-typing i{animation:none}}
.agent-composer-wrap{padding:10px 18px 16px;background:linear-gradient(180deg,transparent,rgba(5,7,14,.9) 28%)}
.agent-composer{display:flex;gap:8px;align-items:flex-end;padding:7px 7px 7px 18px;border:1px solid rgba(112,145,255,.22);border-radius:28px;background:#171b26;box-shadow:0 14px 36px rgba(0,0,0,.28)}
.agent-composer:focus-within{border-color:rgba(153,176,255,.65)}
.agent-composer textarea{flex:1;min-height:42px;max-height:140px;resize:none;border:0!important;background:transparent!important;padding:10px 0;font-size:16px;line-height:1.45;outline:none}
.agent-composer .col{display:flex}
.agent-composer button{width:44px;height:44px;min-height:44px;padding:0;border-radius:50%;font-size:20px;line-height:1;background:linear-gradient(180deg,#2f7bff,#1763e8);color:#fff}
.agent-hint{padding:8px 8px 0;font-size:12px;color:#7180a2;line-height:1.5;text-align:center}
.agent-connect{border-top:1px solid rgba(112,145,255,.14);padding:12px 18px}
.agent-connect summary{cursor:pointer;font-size:13px;font-weight:600;color:#b9c8ff;padding:6px 0}
.agent-connect .small{margin:8px 0}
@media(max-width:900px){.agent-shell{grid-template-columns:minmax(0,1fr);min-height:0}.agent-params{order:-1;border-left:0;border-bottom:1px solid rgba(112,145,255,.14);max-height:none}.agent-msgs{max-height:54dvh;padding:20px 14px}.agent-msg{max-width:90%}.agent-composer-wrap{padding:8px 10px 12px;position:sticky;bottom:0}}
`;

export const AGENT_CHAT_HTML = `
<div class="agent-chat" id="agentChat" hidden>
  <div class="agent-chat-head">
    <span class="dot" aria-hidden="true"></span>
    <span class="who">Private agent</span>
    <span class="where">Ownerz tools preconnected</span>
    <button id="agentParamsToggle" type="button" class="secondary" aria-expanded="true" aria-controls="agentParams">Parameters</button>
    <button id="agentNew" type="button" class="secondary">New chat</button>
  </div>
  <div class="agent-shell" id="agentShell">
   <div class="agent-main">
    <div class="agent-msgs" id="agentMsgs" aria-live="polite" aria-label="Chat with your private agent"></div>
    <div class="agent-composer-wrap">
     <div class="agent-composer">
      <textarea id="agentInput" rows="1" maxlength="8000" placeholder="Message your private agent…" aria-label="Message your private agent"></textarea>
      <div class="col"><button id="agentSend" type="button" aria-label="Send message">↑</button></div>
     </div>
     <p class="agent-hint">Enter sends · Shift+Enter new line · Sessions stay in this browser · Key in tab memory unless saved</p>
    </div>
   </div>
   <aside class="agent-params" id="agentParams" aria-label="Chat parameters">
    <h3>Parameters</h3>
    <div class="agent-param"><label for="agentProvider">Provider</label>
      <select id="agentProvider" aria-label="AI provider">${providerOptions}</select></div>
    <div class="agent-param"><label for="agentModel">Model</label>
      <select id="agentModel" aria-label="Model">${modelOptions}</select>
      <button id="agentModelsRefresh" type="button" class="secondary">Refresh models</button>
      <span class="note" id="agentModelsNote"></span></div>
    <p class="agent-provider-note" id="agentProviderNote">Recommended · private. Proton sees the prompt in plaintext; not end-to-end encrypted, no PQC claim.</p>
    <div class="agent-param"><label for="agentCap">Paid tools cap</label>
      <select id="agentCap" aria-label="Hosted-tool credit cap"><option value="0">Paid tools off</option><option value="10">Cap 10 credits</option><option value="25">Cap 25 credits</option><option value="50">Cap 50 credits</option><option value="100">Cap 100 credits</option></select></div>
    <div class="agent-param" id="agentKeybar"><label for="agentKey" id="agentKeyLabel">Proton Lumo key · this tab only</label>
      <input id="agentKey" type="password" maxlength="512" autocomplete="new-password" autocapitalize="none" spellcheck="false" data-1p-ignore data-lpignore="true" placeholder="Paste your Proton Lumo API key" aria-label="Your provider API key, this tab only">
      <button id="agentKeyClear" type="button" class="secondary" hidden>Forget key</button>
      <button id="agentKeySave" type="button" class="secondary">Save in Secret Storage</button>
      <button id="agentKeyUnlock" type="button" class="secondary">Unlock saved key</button>
      <span class="note" id="agentStorageNote">Optional: sealed in your browser to your ML-KEM-768 recovery key; ciphertext only, priced size x retention.</span>
      <span class="note" id="agentKeyNote">Tab memory only unless saved. Direct providers: called from your browser. Thin-proxy: Worker memory only, never stored. <a id="agentKeyLink" href="https://proton.me/lumo/api" target="_blank" rel="noopener">Get a key</a>.</span></div>
   </aside>
  </div>
  <details class="agent-connect" id="agentConnect">
    <summary>How this works · privacy · other ways to run it</summary>
    <p class="small">No new server: CORS providers are called directly from your browser with your key: Ownerz never sees key or prompt; only tool execution touches Ownerz. Lumo (recommended) and Xiaomi use the Worker as a thin stateless proxy, key in memory only. Every provider sees the prompt in plaintext; external providers are not private, not PQC. You pay the provider. Switching provider wipes the key and starts a new chat. No custom base URL here.</p>
    <p class="small">Bounds per turn: 8,000 characters, last 20 messages (16,000 total), 6 steps, 4 tool calls, 1,024 output tokens per step. Catalog search is free; hosted tools run only under your credit cap, quoted first.</p>
    <p class="small">Zero-custody: run the local agent (<code>node context-agent/bin/ownerz-agent.mjs --chat</code>), key never leaves your device. Lumo key: <a href="https://proton.me/lumo/api" target="_blank" rel="noopener">proton.me/lumo/api</a> (eligible plan + prepaid credits). Terminal: <code>fx provider lumo</code> then <code>/mcp add ownerz https://ownerz.naiamstudio.com/mcp</code>, or <code>lumo mcp add ownerz https://ownerz.naiamstudio.com/mcp</code>. Private repos: <a href="https://developer.proton.me/lumo-code/guides/private-repositories" target="_blank" rel="noopener">guide</a> (U2L encryption is a Lumo Code feature; raw API here is TLS only).</p>
    <p class="small">Secret Storage is opt-in: sealed in your browser to your ML-KEM-768 recovery key (AES-256-GCM + HKDF-SHA-512), ciphertext only, priced size x retention, deleted at expiry. Unlock only in your browser after wallet signature; key stays in tab memory. Envelope is PQC, wallet signature classical, TLS hybrid X25519MLKEM768 where negotiated. Seeds/wallet keys refused.</p>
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
const AGENT_PROVIDERS = ${providersJson};
let agentProviderId = "lumo";
function agentProvider() { return AGENT_PROVIDERS.find((p) => p.id === agentProviderId) || AGENT_PROVIDERS[0]; }
function agentModelLabel(m) {
  const tools = m.tool_calling === true ? " · tools" : m.tool_calling === false ? " · no tools" : " · tools unknown";
  return m.label + tools;
}
function agentSetModels(models, note) {
  const select = $("#agentModel");
  const current = select.value;
  select.innerHTML = "";
  for (const m of (Array.isArray(models) ? models.slice(0, 200) : [])) {
    const option = document.createElement("option");
    option.value = m.id;
    option.textContent = agentModelLabel(m);
    select.append(option);
  }
  if ([...select.options].some((o) => o.value === current)) select.value = current;
  select.dispatchEvent(new Event("change", { bubbles: true }));
  const noteNode = $("#agentModelsNote");
  if (noteNode) noteNode.textContent = note || "";
}
function agentApplyProvider() {
  const provider = agentProvider();
  $("#agentKeyLabel").textContent = provider.label + " key · this tab only";
  $("#agentKey").placeholder = "Paste your " + provider.label + " API key";
  $("#agentKeyLink").href = provider.key_url;
  $("#agentProviderNote").textContent = provider.recommended
    ? "Recommended · private. Thin proxy via Ownerz Worker (Proton is server-only); key never stored. Proton sees the prompt in plaintext; not end-to-end encrypted, no PQC claim."
    : provider.transport === "direct_browser"
      ? "Direct from your browser: Ownerz never sees your key or prompt. " + provider.label + " sees the prompt in plaintext. Not private, not PQC. You pay " + provider.label + " directly."
      : "Thin proxy via Ownerz Worker (browser calls blocked); key never stored or logged. " + provider.label + " sees the prompt in plaintext. Not private, not PQC.";
  agentSetModels(provider.models, provider.model_discovery ? "Curated list. Refresh loads live models." : "");
}
function agentRedact(text) {
  // Bounded before any pattern runs; mirrors the server redactor.
  let out = String(text == null ? "" : text).slice(0, 21024);
  if (agentSessionKey && agentSessionKey.length >= 4) out = out.split(agentSessionKey).join("[redacted]");
  return out
    .replace(/\b(Bearer|Basic)\s+["']?[A-Za-z0-9._~+/=-]{8,}["']?/gi, "$1 [redacted]")
    .replace(/("(?:lumo_api_key|api_key|access_token|refresh_token|authorization|client_secret|password)"\s*:\s*")[^"]*(")/gi, "$1[redacted]$2")
    .replace(/\b(lumo_api_key|provider_api_key|api_key|access_token|refresh_token|client_secret|password)=[^\s&"']+/gi, "$1=[redacted]");
}
function agentTimeoutSignal(ms) {
  return typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined;
}
function agentWipeKey() {
  agentSessionKey = "";
  const field = $("#agentKey");
  if (field) { field.value = ""; field.placeholder = "Paste your " + agentProvider().label + " API key for this tab"; }
  const clear = $("#agentKeyClear");
  if (clear) clear.hidden = true;
}
function agentCaptureKey() {
  const field = $("#agentKey");
  const value = field.value.trim();
  if (value && (value.length > 512 || /[\s\\u0000-\\u001f\\u007f]/.test(value))) {
    // Fail closed: a malformed paste is wiped, never stored or sent.
    field.value = "";
    setStatus("That key shape is not valid; paste the " + agentProvider().label + " key exactly as the provider showed it.");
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
  who.textContent = role === "user" ? "You" : "Private agent · " + agentProvider().label;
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
  agentBubble("assistant", "Hi — I'm your private agent. Talk to me here like a normal chat; I answer right here.\\n\\nOwnerz tools are preconnected: I can search the catalog for free, and run hosted tools only under the credit cap in Parameters.\\n\\nTo start, paste your Lumo API key in Parameters (this tab's memory only, never stored or logged; you pay Proton per token), connect your wallet, and send a message.");
  fetchJson("/api/private-agent/status", { signal: agentTimeoutSignal(10000) }).then((status) => {
    agentCentral = Boolean(status.central_key_configured);
    if (agentCentral) {
      if (agentProviderId === "lumo") {
        $("#agentKeyNote").textContent = "Ownerz-hosted Lumo mode is on: no key needed, inference billed in credits. Or paste your own key to pay Proton directly.";
        $("#agentKey").placeholder = "Optional: your own Proton Lumo API key";
      }
    }
  }).catch(() => {});
}

// Browser-direct provider adapters (AI SDK provider-spec shape,
// zero-dependency): the model call goes tab -> provider with the
// user's own key wherever CORS allows. Only Ownerz tool execution
// (quote/cap/receipt) touches Ownerz. Thin-proxy providers keep the
// Worker loop. dangerouslyAllowBrowser equivalent: acceptable here
// only because the key is the user's own, pasted per tab, never
// shipped in our bundle and wiped on switch/exit.
const AGENT_TOOL_DEFS = [
  { type: "function", function: { name: "ownerz_catalog_search", description: "Search the Ownerz tool catalog. Free.", parameters: { type: "object", properties: { query: { type: "string", maxLength: 200 } }, required: ["query"] } } },
  { type: "function", function: { name: "ownerz_tool", description: "Run one allowlisted hosted Ownerz tool (detect_pii, secret_scan, json_validate_repair, redact_pii, summarize). Quoted first; refused over the credit cap.", parameters: { type: "object", properties: { tool_id: { type: "string", enum: ["detect_pii", "secret_scan", "json_validate_repair", "redact_pii", "summarize"] }, text: { type: "string", maxLength: 8000 } }, required: ["tool_id", "text"] } } },
];
function agentProviderHeaders(provider) {
  const headers = { "content-type": "application/json" };
  if (provider.auth_header === "api-key") headers["api-key"] = agentSessionKey;
  else if (provider.auth_header === "x-api-key") headers["x-api-key"] = agentSessionKey;
  else if (provider.auth_header === "x-goog-api-key") headers["x-goog-api-key"] = agentSessionKey;
  else headers.authorization = "Bearer " + agentSessionKey;
  if (provider.adapter === "anthropic_messages") {
    headers["anthropic-version"] = "2023-06-01";
    headers["anthropic-dangerous-direct-browser-access"] = "true";
  }
  if (provider.id === "openrouter") { headers["http-referer"] = location.origin; headers["x-title"] = "Ownerz Private Agent"; }
  return headers;
}
function agentDirectRequest(provider, model, wire, tools) {
  if (provider.adapter === "anthropic_messages") {
    const system = wire.filter((m) => m.role === "system").map((m) => m.content).join("\\n");
    const messages = [];
    for (const m of wire) {
      if (m.role === "system") continue;
      if (m.role === "tool") {
        const block = { type: "tool_result", tool_use_id: m.tool_call_id, content: String(m.content || "") };
        const last = messages[messages.length - 1];
        if (last && last.role === "user" && Array.isArray(last.content) && last.content[0] && last.content[0].type === "tool_result") last.content.push(block);
        else messages.push({ role: "user", content: [block] });
      } else if (m.role === "assistant" && m.tool_calls && m.tool_calls.length) {
        const content = [];
        if (m.content) content.push({ type: "text", text: m.content });
        for (const call of m.tool_calls) {
          let input = {};
          try { input = JSON.parse(call.function.arguments || "{}"); } catch { input = {}; }
          content.push({ type: "tool_use", id: call.id, name: call.function.name, input });
        }
        messages.push({ role: "assistant", content });
      } else messages.push({ role: m.role, content: String(m.content || "") });
    }
    return { url: provider.base_url + "/messages", body: {
      model, max_tokens: 1024, system, messages,
      tools: tools.map((t) => ({ name: t.function.name, description: t.function.description, input_schema: t.function.parameters })),
    } };
  }
  if (provider.adapter === "gemini_generate_content") {
    const system = wire.filter((m) => m.role === "system").map((m) => m.content).join("\\n");
    const contents = [];
    const callNames = {};
    for (const m of wire) {
      if (m.role === "system") continue;
      if (m.role === "tool") {
        contents.push({ role: "user", parts: [{ functionResponse: { name: callNames[m.tool_call_id] || "ownerz_tool", response: { result: String(m.content || "").slice(0, 8000) } } }] });
      } else if (m.role === "assistant" && m.tool_calls && m.tool_calls.length) {
        const parts = [];
        if (m.content) parts.push({ text: m.content });
        for (const call of m.tool_calls) {
          callNames[call.id] = call.function.name;
          let args = {};
          try { args = JSON.parse(call.function.arguments || "{}"); } catch { args = {}; }
          const part = { functionCall: { name: call.function.name, args } };
          const sig = call.extra_content && call.extra_content.google && call.extra_content.google.thought_signature;
          if (sig) part.thoughtSignature = sig;
          parts.push(part);
        }
        contents.push({ role: "model", parts });
      } else contents.push({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: String(m.content || "") }] });
    }
    const cleanSchema = (schema) => {
      if (!schema || typeof schema !== "object") return schema;
      const out = {};
      for (const [k, v] of Object.entries(schema)) {
        if (k === "maxLength" || k === "additionalProperties" || k === "$schema") continue;
        out[k] = Array.isArray(v) ? v.map(cleanSchema) : cleanSchema(v);
      }
      return out;
    };
    return { url: provider.base_url + "/models/" + encodeURIComponent(model) + ":generateContent", body: {
      systemInstruction: { parts: [{ text: system }] }, contents,
      tools: [{ functionDeclarations: tools.map((t) => ({ name: t.function.name, description: t.function.description, parameters: cleanSchema(t.function.parameters) })) }],
      generationConfig: { maxOutputTokens: 1024 },
    } };
  }
  return { url: provider.base_url + "/chat/completions", body: {
    model, messages: wire, tools, tool_choice: "auto", max_tokens: 1024,
    ...(provider.id === "openrouter" ? { provider: { require_parameters: true } } : {}),
  } };
}
function agentDirectNormalize(provider, data) {
  if (provider.adapter === "anthropic_messages") {
    const blocks = Array.isArray(data.content) ? data.content : [];
    return {
      content: blocks.filter((b) => b.type === "text").map((b) => b.text || "").join(""),
      toolCalls: blocks.filter((b) => b.type === "tool_use").map((b) => ({
        id: String(b.id || ""), type: "function",
        function: { name: String(b.name || ""), arguments: JSON.stringify(b.input || {}) },
      })),
      usage: { input_tokens: Number(data.usage && data.usage.input_tokens) || 0, output_tokens: Number(data.usage && data.usage.output_tokens) || 0 },
    };
  }
  if (provider.adapter === "gemini_generate_content") {
    const parts = (((data.candidates || [])[0] || {}).content || {}).parts || [];
    let n = 0;
    return {
      content: parts.filter((part) => typeof part.text === "string").map((part) => part.text).join(""),
      toolCalls: parts.filter((part) => part.functionCall).map((part) => ({
        id: "gemini_call_" + (++n), type: "function",
        function: { name: String(part.functionCall.name || ""), arguments: JSON.stringify(part.functionCall.args || {}) },
        ...(part.thoughtSignature ? { extra_content: { google: { thought_signature: part.thoughtSignature } } } : {}),
      })),
      usage: { input_tokens: Number(data.usageMetadata && data.usageMetadata.promptTokenCount) || 0, output_tokens: Number(data.usageMetadata && data.usageMetadata.candidatesTokenCount) || 0 },
    };
  }
  const message = ((data.choices || [])[0] || {}).message || {};
  return {
    content: typeof message.content === "string" ? message.content : "",
    reasoning: typeof message.reasoning_content === "string" ? message.reasoning_content.slice(0, 8192) : "",
    toolCalls: Array.isArray(message.tool_calls) ? message.tool_calls : [],
    usage: {
      input_tokens: Number(data.usage && (data.usage.prompt_tokens ?? data.usage.input_tokens)) || 0,
      output_tokens: Number(data.usage && (data.usage.completion_tokens ?? data.usage.output_tokens)) || 0,
    },
  };
}
async function agentDirectChat(cap) {
  const provider = agentProvider();
  const model = $("#agentModel").value;
  const tools = cap > 0 ? AGENT_TOOL_DEFS : [AGENT_TOOL_DEFS[0]];
  const wire = [{
    role: "system",
    content: "You are the Ownerz Private Agent, chatting with the user.\\nOwnerz tools are preconnected: search the catalog freely; run hosted tools only when useful and within the credit cap.\\nBe concise and direct. Never ask for passwords, private keys, viewing keys, or API keys.\\nYou have no shell, file-write, or arbitrary-network tool.",
  }, ...agentMessages.slice(-20).map((m) => ({ role: m.role, content: agentRedact(m.content) }))];
  const trace = [];
  let toolCalls = 0;
  let creditsSpent = 0;
  const usage = { input_tokens: 0, output_tokens: 0 };
  const deadline = Date.now() + 120000;
  for (let step = 1; step <= 6; step++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error("The private agent turn timed out. No key was stored; try again.");
    const request = agentDirectRequest(provider, model, wire, tools);
    let response;
    try {
      response = await fetch(request.url, {
        method: "POST", headers: agentProviderHeaders(provider),
        body: JSON.stringify(request.body),
        signal: agentTimeoutSignal(Math.min(60000, remaining)),
        credentials: "omit", referrerPolicy: "no-referrer",
      });
    } catch {
      throw new Error(provider.label + " could not be reached directly from your browser (network or CORS). No key was sent to Ownerz.");
    }
    const text = await response.text();
    if (text.length > 262144) throw new Error(provider.label + " returned an oversized response; the turn was stopped.");
    let data = {};
    try { data = JSON.parse(text); } catch { data = {}; }
    if (!response.ok) {
      const detail = agentRedact(String((data.error && data.error.message) || data.error || "request failed")).slice(0, 200);
      throw new Error(provider.label + " returned " + response.status + ": " + detail);
    }
    const reply = agentDirectNormalize(provider, data);
    usage.input_tokens += Math.max(0, Math.min(1000000, reply.usage.input_tokens || 0));
    usage.output_tokens += Math.max(0, Math.min(1000000, reply.usage.output_tokens || 0));
    const calls = (reply.toolCalls || []).slice(0, 4 - toolCalls);
    if ((reply.toolCalls || []).length > 4 - toolCalls) throw new Error("Tool call cap reached (4); chat turn stopped.");
    if (!calls.length) {
      const curated = provider.models.find((m) => m.id === model);
      const cost = curated && curated.input_usd_per_1m != null && curated.output_usd_per_1m != null
        ? (usage.input_tokens * curated.input_usd_per_1m + usage.output_tokens * curated.output_usd_per_1m) / 1000000 : null;
      return { answer: agentRedact(reply.content).slice(0, 20000), trace, credits_spent: creditsSpent, inference_credits: 0, provider_cost_usd_estimate: cost };
    }
    wire.push({
      role: "assistant", content: reply.content ? agentRedact(reply.content).slice(0, 8000) : null,
      ...(reply.reasoning ? { reasoning_content: agentRedact(reply.reasoning) } : {}),
      tool_calls: calls.map((call) => ({
        id: String(call.id || ""), type: "function",
        function: { name: String(call.function && call.function.name || ""), arguments: agentRedact(String(call.function && call.function.arguments || "{}")).slice(0, 8000) },
        ...(call.extra_content ? { extra_content: call.extra_content } : {}),
      })),
    });
    for (const call of calls) {
      toolCalls += 1;
      let args = {};
      try { args = JSON.parse(call.function.arguments || "{}"); } catch { throw new Error("Tool arguments were not valid JSON; chat turn stopped."); }
      const result = await fetchJson("/api/private-agent/tool", {
        method: "POST", signal: agentTimeoutSignal(30000),
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: call.function.name, arguments: args, max_credits: cap, credits_spent: creditsSpent }),
      });
      creditsSpent = Number(result.credits_spent) || creditsSpent;
      trace.push({ tool: call.function.name, ok: true, ...(result.credits_charged ? { credits: result.credits_charged } : {}) });
      wire.push({ role: "tool", tool_call_id: String(call.id || ""), content: agentRedact(JSON.stringify(result.result ?? null)).slice(0, 8000) });
    }
  }
  throw new Error("Step cap reached (6); chat turn stopped.");
}
async function agentDirectModels(provider) {
  const url = provider.id === "openrouter"
    ? provider.base_url + "/models?supported_parameters=tools&output_modalities=text"
    : provider.base_url + "/models";
  const response = await fetch(url, {
    headers: agentProviderHeaders(provider), signal: agentTimeoutSignal(15000),
    credentials: "omit", referrerPolicy: "no-referrer",
  });
  const text = await response.text();
  if (text.length > 262144) throw new Error("model list too large");
  const data = JSON.parse(text);
  if (!response.ok) throw new Error("discovery returned " + response.status);
  const rows = Array.isArray(data.data) ? data.data : Array.isArray(data.models) ? data.models : [];
  const models = [];
  for (const row of rows.slice(0, 400)) {
    let id = String(row.id || row.name || "");
    if (id.startsWith("models/")) id = id.slice(7);
    if (!id || id.length > 160) continue;
    if (provider.adapter === "gemini_generate_content" && Array.isArray(row.supportedGenerationMethods)
      && !row.supportedGenerationMethods.includes("generateContent")) continue;
    const tools = Array.isArray(row.supported_parameters) ? row.supported_parameters.includes("tools") : null;
    models.push({ id, label: String(row.name || row.displayName || id).slice(0, 120), tool_calling: tools });
    if (models.length >= 200) break;
  }
  if (!models.length) throw new Error("discovery returned no models");
  models.sort((a, b) => (b.tool_calling === true) - (a.tool_calling === true));
  return models;
}
async function agentSend() {
  if (agentSending) return;
  const input = $("#agentInput");
  const text = input.value.trim();
  if (!text) { input.focus(); return; }
  if (text.length > 8000) { setStatus("Message exceeds 8,000 characters; narrow it to one precise ask."); return; }
  agentCaptureKey();
  if (!agentSessionKey && !(agentCentral && agentProviderId === "lumo")) {
    agentBubble("assistant", "I need a " + agentProvider().label + " key to answer: paste yours in Parameters (tab memory only, never stored or logged). Get one from the provider link in Parameters.");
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
    const cap = Number($("#agentCap").value) || 0;
    const data = agentProvider().transport === "direct_browser" && agentSessionKey
      ? await agentDirectChat(cap)
      : await fetchJson("/api/private-agent/chat", {
      method: "POST",
      signal: agentTimeoutSignal(135000),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        messages: agentMessages.slice(-20),
        provider: agentProviderId,
        model: $("#agentModel").value,
        max_credits: cap,
        ...(agentSessionKey ? { api_key: agentSessionKey } : {}),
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
    if (Number.isFinite(data.provider_cost_usd_estimate)) chips.push(agentProvider().label + " ≈ USD " + Number(data.provider_cost_usd_estimate).toFixed(4));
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

$("#agentKeySave").addEventListener("click", async () => {
  agentCaptureKey();
  if (!agentSessionKey) { setStatus("Paste your " + agentProvider().label + " key first, then save it in Secret Storage."); $("#agentKey").focus(); return; }
  if (!window.OwnerzChannelRecovery) { setStatus("Secret Storage client is not loaded on this page."); return; }
  try {
    const out = await window.OwnerzChannelRecovery.saveToSecretStorage({
      kind: "provider_key",
      label: agentProvider().label + " key",
      provider_id: agentProviderId,
      retention_days: 30,
      payload: { kind: "ownerz_provider_key_v1", provider_id: agentProviderId, model: $("#agentModel").value, api_key: agentSessionKey },
    });
    $("#agentStorageNote").textContent = out.saved
      ? "Saved in Secret Storage as ciphertext only. Extend or delete it in the Expiry Center."
      : "Not saved. The key stays in this tab only.";
    if (out.saved) refreshBalance();
  } catch (error) { setStatus(agentRedact(error.message).slice(0, 300)); }
});
$("#agentKeyUnlock").addEventListener("click", async () => {
  if (!window.OwnerzChannelRecovery) { setStatus("Secret Storage client is not loaded on this page."); return; }
  try {
    const list = await window.OwnerzChannelRecovery.listSecretStorage();
    const item = (list.items || []).find((i) => i.kind === "provider_key" && i.provider_id === agentProviderId);
    if (!item) { setStatus("No saved " + agentProvider().label + " key in Secret Storage on this account/network."); return; }
    const unlocked = await window.OwnerzChannelRecovery.unlockSecretStorageItem(item.id);
    const payload = unlocked.payload || {};
    if (payload.kind !== "ownerz_provider_key_v1" || payload.provider_id !== agentProviderId
      || typeof payload.api_key !== "string" || payload.api_key.length > 512 || /\s/.test(payload.api_key)) {
      throw new Error("Saved item did not contain a " + agentProvider().label + " key.");
    }
    agentSessionKey = payload.api_key;
    $("#agentKey").value = "";
    $("#agentKey").placeholder = "Key unlocked for this tab (hidden)";
    $("#agentKeyClear").hidden = false;
    if (payload.model && [...$("#agentModel").options].some((o) => o.value === payload.model)) {
      $("#agentModel").value = payload.model;
      $("#agentModel").dispatchEvent(new Event("change", { bubbles: true }));
    }
    $("#agentStorageNote").textContent = "Key unlocked into tab memory only. Forget key, switching provider, or leaving the page wipes it.";
  } catch (error) { setStatus(agentRedact(error.message).slice(0, 300)); }
});
$("#agentProvider").addEventListener("change", (event) => {
  const next = event.target.value;
  if (next === agentProviderId) return;
  // Switching provider wipes the key and starts a new chat: prior
  // context must not silently flow to a new processor.
  agentWipeKey();
  agentProviderId = next;
  agentMessages = [];
  $("#agentMsgs").innerHTML = "";
  agentSeeded = false;
  agentApplyProvider();
  agentNotify();
  agentSeed();
});
$("#agentModelsRefresh").addEventListener("click", async () => {
  agentCaptureKey();
  const button = $("#agentModelsRefresh");
  button.disabled = true;
  try {
    if (agentProvider().transport === "direct_browser" && agentSessionKey) {
      const models = await agentDirectModels(agentProvider());
      agentSetModels(models, "Live from " + agentProvider().label + ". Tool calling labeled where reported; unknown is not a promise.");
      return;
    }
    const data = await fetchJson("/api/private-agent/models", {
      method: "POST",
      signal: agentTimeoutSignal(20000),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider: agentProviderId, ...(agentSessionKey ? { api_key: agentSessionKey } : {}) }),
    });
    if (data.provider === agentProviderId && Array.isArray(data.models) && data.models.length) {
      agentSetModels(data.models, String(data.note || "").slice(0, 220));
    }
  } catch (error) {
    $("#agentModelsNote").textContent = agentRedact(error.message).slice(0, 220);
  } finally { button.disabled = false; }
});
agentApplyProvider();
$("#agentSend").addEventListener("click", agentSend);
const agentParamsToggle = $("#agentParamsToggle");
if (agentParamsToggle) agentParamsToggle.addEventListener("click", () => {
  const shell = $("#agentShell");
  const collapsed = shell.classList.toggle("params-collapsed");
  agentParamsToggle.setAttribute("aria-expanded", String(!collapsed));
});
if (window.matchMedia && window.matchMedia("(max-width: 900px)").matches) {
  $("#agentShell").classList.add("params-collapsed");
  if (agentParamsToggle) agentParamsToggle.setAttribute("aria-expanded", "false");
}
$("#agentInput").addEventListener("input", (event) => {
  event.target.style.height = "auto";
  event.target.style.height = Math.min(event.target.scrollHeight, 140) + "px";
});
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
