// Prominent "Copy prompt to connect agent" call to action, shared by the
// home hero, /app, and /developers so the paste-to-agent install prompt is
// visible immediately instead of buried in discovery files. The API-key
// access panel beside the prompt is the ONE key-management surface on
// every route (no Developer-details manager, no navbar key list): when
// the wallet session is connected it lists masked keys and agent grants,
// can create/rotate/revoke, and reveals plaintext exactly once in a
// single popup portaled to <body> (Ownerz stores only its hash). Browser
// auth is cookie-only; plaintext is cleared when the popup closes.

// Self-contained panel styling: every route (home, /app, /developers)
// renders the identical glass panel, typography, and buttons even
// though host pages define different global button/heading styles
// (/developers has no global pill-button rule, so unscoped buttons
// there fell back to browser defaults and looked like another site).
export const AGENT_PROMPT_CSS = `
.agent-prompt{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin:22px 0 6px;padding:16px 18px;border:1px solid rgba(143,216,255,.65);border-radius:18px;background:linear-gradient(145deg,rgba(20,34,92,.66),rgba(6,10,34,.5));backdrop-filter:blur(16px) saturate(1.45);-webkit-backdrop-filter:blur(16px) saturate(1.45);box-shadow:0 18px 50px rgba(0,0,0,.35),inset 0 1px 0 rgba(238,242,255,.16);font-family:Inter,ui-sans-serif,system-ui,sans-serif;color:#eef2ff;text-align:left;line-height:1.5}
.agent-prompt-copy{flex:1 1 260px;min-width:0}
.agent-prompt-copy strong{display:block;font-family:Orbitron,Inter,sans-serif;text-transform:uppercase;letter-spacing:.04em;font-size:15px;line-height:1.35;color:#eef2ff}
.agent-prompt-copy span{display:block;color:#cbd6f5;font-size:13px;line-height:1.55;margin-top:4px}
.agent-prompt button,.agent-key-dialog button{font-family:"IBM Plex Mono",ui-monospace,monospace;text-transform:uppercase;letter-spacing:.14em;font-size:12px;background:#eef2ff;color:#07102e;border:1px solid transparent;border-radius:999px;padding:13px 20px;font-weight:700;cursor:pointer;min-height:48px;touch-action:manipulation;white-space:normal;overflow-wrap:anywhere;transition:transform .15s,box-shadow .15s,background .15s}
.agent-prompt button:hover:not(:disabled),.agent-key-dialog button:hover:not(:disabled){transform:translateY(-1px);box-shadow:0 10px 28px rgba(143,216,255,.25)}
.agent-prompt button:disabled,.agent-key-dialog button:disabled{opacity:.55;cursor:wait}
.agent-prompt button.secondary,.agent-key-dialog button.secondary{background:rgba(10,16,48,.38);color:#eef2ff;border-color:#43508a;backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);box-shadow:none}
.agent-prompt button.secondary:hover:not(:disabled),.agent-key-dialog button.secondary:hover:not(:disabled){background:rgba(143,216,255,.16)}
.agent-prompt>button{flex:0 1 auto;font-size:13px;padding:16px 24px;box-shadow:0 10px 28px rgba(143,216,255,.28)}
.agent-prompt .agent-prompt-status{flex-basis:100%;margin:0;color:#8fd8ff;font-size:13px;line-height:1.5}
.agent-prompt .agent-prompt-status:empty{display:none}
.agent-prompt a{color:#8fd8ff;font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.16em;text-transform:uppercase}
.agent-key-access{flex-basis:100%;border-top:1px solid rgba(143,216,255,.28);padding-top:14px;margin-top:2px}
.agent-key-access h3{margin:0 0 4px;font-family:Inter,ui-sans-serif,system-ui,sans-serif;font-size:13px;font-weight:700;letter-spacing:.08em;text-transform:none;line-height:1.4;color:#eef2ff}
.agent-key-access .agent-key-state{margin:0;color:#cbd6f5;font-size:13px;line-height:1.55}
.agent-key-access .agent-key-actions{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:10px}
.agent-key-access .agent-key-actions button{padding:11px 18px;font-size:12px}
.agent-key-list{display:grid;gap:8px;margin-top:10px}
.agent-key-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;border:1px solid rgba(143,216,255,.24);border-radius:12px;padding:9px 12px;background:rgba(3,5,18,.42);font-size:12px;line-height:1.5;color:#cbd6f5}
.agent-key-row code{font-family:"IBM Plex Mono",ui-monospace,monospace;color:#d9f4ff;background:rgba(4,7,26,.55);border:1px solid #2d3972;border-radius:8px;padding:2px 7px;overflow-wrap:anywhere}
.agent-key-row button{padding:8px 14px;font-size:11px}.agent-key-row .agent-key-row-actions{display:flex;flex-wrap:wrap;gap:8px}.agent-key-row button.danger{border-color:rgba(255,150,150,.65);color:#ffd7d7}.agent-key-latest{display:inline-block;padding:2px 8px;border-radius:999px;background:rgba(125,240,194,.18);color:#8ff5c8;font-weight:700}
.agent-key-modal{position:fixed;inset:0;z-index:9999;display:grid;place-items:center;padding:18px;background:rgba(2,4,16,.72);backdrop-filter:blur(8px)}
.agent-key-modal[hidden]{display:none!important}
.agent-key-dialog{width:min(560px,100%);max-height:calc(100dvh - 36px);overflow:auto;border:1px solid rgba(125,240,194,.65);border-radius:18px;padding:22px;background:linear-gradient(145deg,rgba(10,34,52,.97),rgba(5,10,34,.97));box-shadow:0 28px 80px rgba(0,0,0,.55);font-family:Inter,ui-sans-serif,system-ui,sans-serif;color:#eef2ff;text-align:left}
.agent-key-dialog h3{margin:0 0 8px;font-family:Inter,ui-sans-serif,system-ui,sans-serif;font-size:18px;font-weight:700;letter-spacing:normal;text-transform:none;line-height:1.35;color:#eef2ff}
.agent-key-dialog p{margin:0 0 12px;font-size:13px;line-height:1.55;color:#cbd6f5}
.agent-key-dialog input{width:100%;box-sizing:border-box;margin:0 0 14px;padding:14px;border-radius:12px;border:1px solid rgba(125,240,194,.45);background:rgba(3,5,18,.85);color:#eafff5;font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:13px}
.agent-key-dialog .agent-key-actions{display:flex;flex-wrap:wrap;gap:10px}
.agent-key-dialog .agent-key-actions button{padding:13px 20px;font-size:12px}
.agent-key-dialog .agent-key-copy-status{min-height:20px;margin:12px 0 0;color:#8ff5c8}
@media(max-width:640px){.agent-prompt{display:grid;grid-template-columns:1fr;padding:16px;border-radius:16px}.agent-prompt button{width:100%}.agent-key-row button{width:auto}.agent-key-dialog{padding:18px}.agent-key-dialog .agent-key-actions button{flex:1 1 100%}}
`;

// The suffix is interpolated into HTML ids and JS selectors, so it is a
// bounded identifier, never free text: anything else fails closed instead
// of breaking out of an attribute or selector.
export const AGENT_PROMPT_MAX_ID_SUFFIX_CHARS = 32;

function boundedIdSuffix(idSuffix: string): string {
  if (
    typeof idSuffix !== "string" ||
    idSuffix.length > AGENT_PROMPT_MAX_ID_SUFFIX_CHARS ||
    !/^[a-z][a-z0-9-]*$/.test(idSuffix)
  ) {
    throw new Error("agent prompt id suffix must be a bounded lowercase identifier");
  }
  return idSuffix;
}

export function agentPromptHtml(rawIdSuffix: string): string {
  const idSuffix = boundedIdSuffix(rawIdSuffix);
  return `<div class="agent-prompt" id="agent-access-${idSuffix}" data-ownerz-key-panel="${idSuffix}">
      <div class="agent-prompt-copy">
        <strong>Connect your agent in one paste</strong>
        <span>Copy the install prompt and paste it into Claude Code, Cursor, Codex or any MCP harness. It configures Ownerz and tells the agent exactly what to ask you for.</span>
      </div>
      <button id="copyAgentPrompt-${idSuffix}" data-action="copy-prompt" type="button">Copy prompt to connect agent</button>
      <a href="/agent-install.md" target="_blank" rel="noopener">View prompt ↗</a>
      <p class="agent-prompt-status" id="copyAgentPromptStatus-${idSuffix}" role="status" aria-live="polite"></p>
      <div class="agent-key-access" aria-label="API key access">
        <h3>API key access</h3>
        <p class="agent-key-state" id="agentKeyState-${idSuffix}" role="status" aria-live="polite">Checking wallet session…</p>
        <div class="agent-key-list" id="agentKeyList-${idSuffix}" data-key-list></div>
        <div class="agent-key-list" data-grant-list aria-label="Agent grants"></div>
        <div class="agent-key-actions">
          <button id="agentKeyCreate-${idSuffix}" data-action="create-key" type="button" hidden>Create API key</button>
          <a id="agentKeyConnect-${idSuffix}" href="/#walletPanel" hidden>Connect wallet</a>
        </div>
        <div class="agent-key-modal" data-key-modal id="agentKeyModal-${idSuffix}" hidden style="display:none;position:fixed;inset:0;z-index:2147483647;place-items:center;padding:18px;background:rgba(2,4,16,.78)">
          <div class="agent-key-dialog" role="dialog" aria-modal="true" aria-labelledby="agentKeyModalTitle-${idSuffix}">
            <h3 id="agentKeyModalTitle-${idSuffix}">Your new API key — shown once</h3>
            <p><strong>Copy and save it now</strong> in your agent secret store as OWNERZ_API_KEY. Ownerz stores only its hash and cannot show or copy it again after you close this popup. Never paste it in chat.</p>
            <input id="agentKeyValue-${idSuffix}" type="text" readonly autocomplete="off" spellcheck="false" aria-label="New API key, shown once">
            <div class="agent-key-actions">
              <button id="agentKeyCopy-${idSuffix}" data-action="copy-key" type="button">Copy API key</button>
              <button id="agentKeyHide-${idSuffix}" data-action="hide-key" class="secondary" type="button">I saved it · close</button>
            </div>
            <p class="agent-key-copy-status" id="agentKeyCopyStatus-${idSuffix}" role="status" aria-live="polite"></p>
          </div>
        </div>
      </div>
    </div>`;
}

export function agentPromptJs(rawIdSuffix: string): string {
  const idSuffix = boundedIdSuffix(rawIdSuffix);
  return `
(function () {
  var root = document.querySelector('[data-ownerz-key-panel="${idSuffix}"]');
  if (!root) return;
  var button = root.querySelector('[data-action="copy-prompt"]');
  var statusEl = root.querySelector("#copyAgentPromptStatus-${idSuffix}");
  var keyState = root.querySelector("#agentKeyState-${idSuffix}");
  var keyList = root.querySelector("[data-key-list]");
  var grantList = root.querySelector("[data-grant-list]");
  var createButton = root.querySelector('[data-action="create-key"]');
  var connectLink = root.querySelector("#agentKeyConnect-${idSuffix}");
  var reveal = root.querySelector("[data-key-modal]");
  var copyStatus = reveal ? reveal.querySelector("#agentKeyCopyStatus-${idSuffix}") : null;
  var revealValue = reveal ? reveal.querySelector("#agentKeyValue-${idSuffix}") : null;
  var copyKeyButton = reveal ? reveal.querySelector('[data-action="copy-key"]') : null;
  var hideKeyButton = reveal ? reveal.querySelector('[data-action="hide-key"]') : null;
  if (!button) return;
  // Portal the popup to <body>: the prompt panel uses backdrop-filter,
  // which makes it the containing block for position:fixed descendants,
  // so an in-place modal renders over the panel (often off-screen when
  // the user clicked Rotate far below it) instead of over the viewport.
  if (reveal && document.body && document.body.appendChild) document.body.appendChild(reveal);
  var revealedKey = "";
  var lastStepUpFresh = false;
  function boundText(value, maxChars) {
    var text = value == null ? "" : String(value);
    return text.length > maxChars ? text.slice(0, maxChars) : text;
  }
  function errorText(error) {
    return boundText(error && error.message ? error.message : String(error), 512);
  }
  function setStatus(message) { if (statusEl) statusEl.textContent = boundText(message, 512); }
  function setKeyState(message) { if (keyState) keyState.textContent = boundText(message, 512); }
  async function copyText(text) {
    if (typeof text !== "string" || text.length > 65536) throw new Error("text too large to copy");
    // Clipboard API can reject (permissions/focus) even on secure origins;
    // fall through to the legacy selection copy instead of failing silently.
    if (navigator.clipboard && window.isSecureContext) {
      try { await navigator.clipboard.writeText(text); return; } catch (error) { /* fall through */ }
    }
    var area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    try {
      if (!document.execCommand("copy")) throw new Error("copy failed");
    } finally {
      if (area.remove) area.remove();
    }
  }
  async function api(path, options) {
    var response = await fetch(path, Object.assign({}, options || {}, {
      credentials: "same-origin",
      headers: Object.assign({ "x-ownerz-csrf": "1", "content-type": "application/json" }, (options && options.headers) || {})
    }));
    var data = {};
    if (typeof response.text === "function") {
      var raw = await response.text().catch(function () { return ""; });
      if (raw.length > 262144) throw new Error("Ownerz response was too large to process safely. Reload the page; your keys are unchanged.");
      try { data = raw ? JSON.parse(raw) : {}; } catch (error) { data = {}; }
    } else {
      data = await response.json().catch(function () { return {}; });
    }
    if (!data || typeof data !== "object") data = {};
    return { response: response, data: data };
  }
  function shortWallet(address) {
    var value = boundText(address || "", 128);
    return value.length > 14 ? value.slice(0, 10) + "…" + value.slice(-4) : value;
  }
  function showRevealedKey(key, message) {
    revealedKey = typeof key === "string" ? key : "";
    if (revealedKey.length > 512) {
      // Never display a truncated key: an oversized value is not a key
      // this panel issued, so refuse it whole.
      revealedKey = "";
      setKeyState("The server returned an oversized API key value, so nothing was shown or copied. Rotate again to issue a key.");
      return false;
    }
    if (!revealedKey || !reveal || !revealValue) {
      setKeyState("The server did not return a new API key. Nothing was copied; rotate again to issue one.");
      return false;
    }
    revealValue.value = revealedKey;
    if (copyStatus) copyStatus.textContent = "";
    if (copyKeyButton) copyKeyButton.textContent = "Copy API key";
    if (document.body && document.body.appendChild) document.body.appendChild(reveal);
    reveal.hidden = false;
    // Inline display/position: no stylesheet, cache, or ancestor
    // backdrop-filter can keep this one-time popup off-screen.
    reveal.style.display = "grid";
    reveal.style.position = "fixed";
    reveal.style.inset = "0";
    reveal.style.zIndex = "2147483647";
    if (document.body && document.body.style) document.body.style.overflow = "hidden";
    window.__ownerzKeyRevealOpen = true;
    setKeyState(message);
    // Pre-select the key so Ctrl/Cmd+C works immediately, and focus Copy.
    revealValue.focus();
    revealValue.select();
    return true;
  }
  function hideRevealedKey() {
    revealedKey = "";
    window.__ownerzKeyRevealOpen = false;
    if (revealValue) revealValue.value = "";
    if (copyStatus) copyStatus.textContent = "";
    if (reveal) { reveal.hidden = true; reveal.style.display = "none"; }
    if (document.body && document.body.style) document.body.style.overflow = "";
  }
  // Shared one-time popup for the home wallet panel (verify/trial/rotate).
  window.ownerzShowApiKeyOnce = showRevealedKey;
  window.ownerzApiKeyRevealOpen = function () { return Boolean(revealedKey) && !reveal.hidden; };
  async function refreshKeys() {
    if (!keyState) return;
    try {
      var sessionResult = await api("/api/session", { method: "GET" });
      var session = sessionResult.data;
      if (!sessionResult.response.ok || !session.authenticated) {
        setKeyState("Connect and verify your wallet first. Then create or rotate the API key your agent will use, right here beside the prompt.");
        if (createButton) createButton.hidden = true;
        if (connectLink) connectLink.hidden = false;
        if (keyList) keyList.innerHTML = "";
        if (grantList) grantList.innerHTML = "";
        return;
      }
      if (connectLink) connectLink.hidden = true;
      if (createButton) { createButton.hidden = false; lastStepUpFresh = Boolean(session.step_up_fresh); createButton.textContent = lastStepUpFresh ? "Create API key" : "Sign once, then create API key"; }
      var balance = session.available_credits != null ? session.available_credits : session.balance_credits;
      if (!revealedKey) setKeyState("Wallet connected " + shortWallet(session.wallet_address) + (balance != null ? " · " + boundText(balance, 32) + " credits" : "") + ". Existing keys stay masked (only a short prefix is ever listed); a new or rotated key is shown once in a popup." + (session.step_up_fresh ? "" : " Creating or rotating first asks for one fresh wallet signature, then the popup appears."));
      refreshGrants();
      var keysResult = await api("/api/keys", { method: "GET" });
      if (!keysResult.response.ok || !keyList) return;
      keyList.innerHTML = "";
      // Newest first, always: the key just created must be the first row.
      var rawKeys = Array.isArray(keysResult.data.api_keys) ? keysResult.data.api_keys : [];
      var keysTruncated = rawKeys.length > 100;
      var allKeys = rawKeys.slice(0, 100).sort(function (a, b) { return ((b && b.created_at) || 0) - ((a && a.created_at) || 0); });
      var keys = allKeys.slice(0, 5);
      if (!keys.length) {
        var empty = document.createElement("p");
        empty.className = "agent-key-state";
        empty.textContent = "No API keys yet. Create one for your agent.";
        keyList.appendChild(empty);
        return;
      }
      keys.forEach(function (rawKey, index) {
        var key = rawKey && typeof rawKey === "object" ? rawKey : {};
        var row = document.createElement("div");
        row.className = "agent-key-row";
        var label = document.createElement("span");
        var code = document.createElement("code");
        code.textContent = boundText(key.key_prefix || "ownerz_", 64) + "…";
        label.appendChild(code);
        if (index === 0) { var latest = document.createElement("span"); latest.className = "agent-key-latest"; latest.textContent = "Latest"; label.appendChild(latest); label.appendChild(document.createTextNode(" ")); }
        label.appendChild(document.createTextNode(" · " + (key.kind === "trial" ? "Trial key" : "API key") + " · " + boundText(key.network || "starknet-sepolia", 32) + " · " + boundText(key.status, 32) + " · created " + new Date(key.created_at * 1000).toLocaleString() + " · cap " + boundText(key.spending_cap_credits, 32) + " · expires " + new Date(key.expires_at * 1000).toLocaleDateString()));
        row.appendChild(label);
        var replacingRevokedTrial = key.kind === "trial" && key.status === "revoked" && key.expires_at * 1000 > Date.now();
        var keyIdValid = typeof key.key_id === "string" && key.key_id.length >= 1 && key.key_id.length <= 128;
        if (keyIdValid && (key.status === "active" || replacingRevokedTrial)) {
          var actions = document.createElement("span");
          actions.className = "agent-key-row-actions";
          var rotate = document.createElement("button");
          rotate.type = "button";
          rotate.className = "secondary";
          rotate.dataset.action = "rotate-key";
          rotate.dataset.keyId = key.key_id;
          rotate.textContent = replacingRevokedTrial ? "Replace revoked trial key" : "Rotate";
          rotate.addEventListener("click", function () {
            if (rotate.dataset.armed !== "1") { rotate.dataset.armed = "1"; rotate.textContent = "Confirm rotate?"; setKeyState(replacingRevokedTrial ? "Click Confirm rotate to issue a replacement trial key. No credits are granted again; the new key appears once in a popup." : "Click Confirm rotate to replace " + boundText(key.key_prefix || "this key", 64) + "… The old key stops working and the new key appears in a popup to copy."); setTimeout(function () { if (rotate.dataset.armed === "1") { rotate.dataset.armed = ""; rotate.textContent = replacingRevokedTrial ? "Replace revoked trial key" : "Rotate"; } }, 8000); return; }
            rotate.dataset.armed = ""; rotateKey(key.key_id, rotate, replacingRevokedTrial);
          });
          actions.appendChild(rotate);
          if (key.status === "active") { var del = document.createElement("button");
          del.type = "button";
          del.className = "secondary danger";
          del.textContent = "Delete";
          del.addEventListener("click", function () {
            if (del.dataset.armed !== "1") { del.dataset.armed = "1"; del.textContent = "Confirm delete?"; setKeyState("Click again to delete " + boundText(key.key_prefix || "this key", 64) + "… It stops working immediately."); setTimeout(function () { if (del.dataset.armed === "1") { del.dataset.armed = ""; del.textContent = "Delete"; } }, 8000); return; }
            del.dataset.armed = ""; deleteKey(key.key_id, del, key.current);
          });
          del.dataset.action = "delete-key";
          del.dataset.keyId = key.key_id;
          actions.appendChild(del); }
          row.appendChild(actions);
        }
        keyList.appendChild(row);
      });
      if (allKeys.length > keys.length) {
        var more = document.createElement("p");
        more.className = "agent-key-state";
        more.textContent = "Showing latest " + keys.length + " of " + (keysTruncated ? "100+" : allKeys.length) + " keys. Older keys stay masked; revoke or rotate from the current key.";
        keyList.appendChild(more);
      }
    } catch (error) {
      setKeyState("Could not check the wallet session. Reload the page; your keys are unchanged.");
    }
  }
  async function refreshGrants() {
    if (!grantList) return;
    try {
      var result = await api("/api/oauth/grants", { method: "GET" });
      if (!result.response.ok) { grantList.innerHTML = ""; return; }
      var rawGrants = Array.isArray(result.data.grants) ? result.data.grants.slice(0, 100) : [];
      var grants = rawGrants.filter(function (g) { return g && typeof g === "object" && g.status === "active"; }).slice(0, 10);
      grantList.innerHTML = "";
      if (!grants.length) return;
      var heading = document.createElement("p");
      heading.className = "agent-key-state";
      heading.textContent = "Agent grants (OAuth): " + grants.length + " active. Grants can run tools within their cap and can never manage API keys.";
      grantList.appendChild(heading);
      grants.forEach(function (grant) {
        var row = document.createElement("div");
        row.className = "agent-key-row";
        var label = document.createElement("span");
        var scopes = Array.isArray(grant.scopes) ? grant.scopes.slice(0, 16).map(function (scope) { return boundText(scope, 64); }).join(" ") : "";
        label.textContent = boundText(grant.client_name || "MCP client", 128) + " · " + scopes + " · cap " + boundText(grant.spending_cap_credits, 32) + " · expires " + new Date(grant.expires_at * 1000).toLocaleDateString();
        row.appendChild(label);
        var revoke = document.createElement("button");
        revoke.type = "button";
        revoke.className = "secondary danger";
        revoke.dataset.action = "revoke-grant";
        revoke.dataset.grantId = grant.grant_id;
        revoke.textContent = "Revoke grant";
        if (typeof grant.grant_id !== "string" || grant.grant_id.length < 1 || grant.grant_id.length > 128) revoke.disabled = true;
        revoke.addEventListener("click", async function () {
          if (revoke.dataset.armed !== "1") { revoke.dataset.armed = "1"; revoke.textContent = "Confirm revoke?"; setKeyState("Click again to revoke this agent grant. Its tokens stop working immediately."); setTimeout(function () { if (revoke.dataset.armed === "1") { revoke.dataset.armed = ""; revoke.textContent = "Revoke grant"; } }, 8000); return; }
          revoke.disabled = true;
          try {
            await ensureFreshSignature("the grant revoke");
            var res = await api("/api/oauth/grants/" + encodeURIComponent(grant.grant_id) + "/revoke", { method: "POST", body: "{}" });
            if (!res.response.ok) throw new Error(boundText(res.data.detail || res.data.title || "Could not revoke grant", 512));
            setKeyState("Agent grant revoked. Its tokens no longer work.");
            refreshGrants();
          } catch (error) {
            setKeyState(errorText(error));
            revoke.disabled = false;
            revoke.textContent = "Revoke grant";
          }
        });
        row.appendChild(revoke);
        grantList.appendChild(row);
      });
    } catch (error) { /* grants are supplementary; key list already rendered */ }
  }
  // Sign BEFORE minting: a key must never be created/rotated while the
  // user is away in the wallet app (page reload there would lose the
  // one-time plaintext). No fresh signature, no key change at all.
  async function ensureFreshSignature(actionLabel) {
    var sessionResult = await api("/api/session", { method: "GET" });
    if (sessionResult.response.ok && sessionResult.data.authenticated && sessionResult.data.step_up_fresh) return;
    if (typeof window.ownerzStepUp !== "function") {
      setKeyState("One fresh wallet signature is needed first. Opening the home wallet panel; no key was changed yet. After signing, come back here and click again: the new key will appear in a popup to copy.");
      window.location.href = "/?returnTo=" + encodeURIComponent(location.pathname) + "#walletPanel";
      throw new Error("Opening the home wallet panel to sign once. No key was changed yet.");
    }
    setKeyState("Sign the Ownerz challenge once in your wallet to confirm, then " + actionLabel + " runs and the new key appears in a popup to copy. Nothing is created before you sign.");
    await window.ownerzStepUp();
    var after = await api("/api/session", { method: "GET" });
    if (!after.response.ok || !after.data.authenticated || !after.data.step_up_fresh) {
      throw new Error("Signature not completed, so nothing was created or rotated. Click again and approve the Ownerz challenge in your wallet; the popup appears right after.");
    }
  }
  async function createKey() {
    if (!createButton) return;
    createButton.disabled = true;
    createButton.textContent = "Creating…";
    var created = false;
    setKeyState("Creating your API key…");
    try {
      await ensureFreshSignature("key creation");
      var result = await api("/api/keys", { method: "POST", body: "{}", headers: { "idempotency-key": "web-" + crypto.randomUUID() } });
      if (!result.response.ok) throw new Error(boundText(result.data.detail || result.data.title || "Could not create API key", 512));
      if (!result.data.api_key) throw new Error("Server created no key in the response. Refresh the key list before retrying.");
      // Popup first: the plaintext exists only in this response, so never
      // let a slow list refresh delay or swallow it.
      created = true;
      showRevealedKey(result.data.api_key, "New API key created — it is the Latest row below. Copy it into your agent secret store as OWNERZ_API_KEY.");
      refreshKeys().then(function () { if (revealedKey) setKeyState("New API key created — it is the Latest row below. Copy it from the popup now."); });
    } catch (error) {
      setKeyState(errorText(error));
    } finally {
      createButton.disabled = false;
      // Refresh only on success: refreshing after an error overwrote the
      // error message with the generic connected state (silent failure).
      if (created) refreshKeys();
      else createButton.textContent = lastStepUpFresh ? "Create API key" : "Sign once, then create API key";
    }
  }
  async function deleteKey(keyId, deleteButton, wasCurrent) {
    deleteButton.disabled = true;
    deleteButton.textContent = "Deleting…";
    try {
      await ensureFreshSignature("the delete");
      var result = await api("/api/keys/" + encodeURIComponent(keyId) + "/revoke", { method: "POST", body: JSON.stringify({ confirm_current: true }) });
      if (!result.response.ok) throw new Error(boundText(result.data.detail || result.data.title || "Could not delete API key", 512));
      setKeyState(wasCurrent ? "API key deleted. You are disconnected; connect your wallet again to continue." : "API key deleted. It no longer works.");
      window.dispatchEvent(new Event("ownerz:session"));
      await refreshKeys();
      if (!wasCurrent) setKeyState("API key deleted. It no longer works.");
    } catch (error) {
      setKeyState(errorText(error));
      deleteButton.disabled = false;
      deleteButton.textContent = "Delete";
    }
  }
  async function rotateKey(keyId, rotateButton, replacingRevokedTrial) {
    rotateButton.disabled = true;
    rotateButton.textContent = "Rotating…";
    setKeyState("Rotating your API key…");
    try {
      await ensureFreshSignature("rotation");
      var result = await api("/api/keys/" + encodeURIComponent(keyId) + "/rotate", { method: "POST", body: JSON.stringify({ grace_seconds: 0 }), headers: { "idempotency-key": "web-" + crypto.randomUUID() } });
      if (!result.response.ok) throw new Error(boundText(result.data.detail || result.data.title || "Could not rotate API key", 512));
      if (!result.data.api_key) throw new Error("Rotation response carried no new key. Refresh the key list; do not assume the old key still works.");
      window.dispatchEvent(new Event("ownerz:balance"));
      showRevealedKey(result.data.api_key, "API key rotated — the new key is the Latest row below. Copy it from the popup and update OWNERZ_API_KEY.");
      refreshKeys().then(function () { if (revealedKey) setKeyState("API key rotated — the new key is the Latest row below. Copy it from the popup now."); });
    } catch (error) {
      setKeyState(errorText(error));
      rotateButton.disabled = false;
      rotateButton.textContent = replacingRevokedTrial ? "Replace revoked trial key" : "Rotate";
    }
  }
  var originalLabel = button.textContent;
  var resetTimer = null;
  button.addEventListener("click", async function () {
    button.disabled = true;
    button.textContent = "Copying prompt...";
    try {
      var response = await fetch("/agent-install.md", { headers: { accept: "text/markdown,text/plain" } });
      if (!response.ok) throw new Error("prompt fetch failed: " + response.status);
      var prompt = await response.text();
      if (prompt.length > 65536) throw new Error("prompt was too large");
      if (!prompt.trim()) throw new Error("prompt was empty");
      await copyText(prompt);
      button.textContent = "Prompt copied ✓";
      setStatus("Copied. Paste it into your agent harness; it will ask you for the wallet step and your OWNERZ_API_KEY (never paste the key in chat).");
    } catch (error) {
      button.textContent = originalLabel;
      setStatus("Could not copy automatically. Open View prompt, select all, and copy it manually.");
    } finally {
      button.disabled = false;
      if (resetTimer) clearTimeout(resetTimer);
      resetTimer = setTimeout(function () { button.textContent = originalLabel; }, 4000);
    }
  });
  if (createButton) createButton.addEventListener("click", createKey);
  if (copyKeyButton) copyKeyButton.addEventListener("click", async function () {
    if (!revealedKey) {
      if (copyStatus) copyStatus.textContent = "No key is being shown. Existing keys cannot be copied again; rotate to issue a new one.";
      return;
    }
    try {
      await copyText(revealedKey);
      copyKeyButton.textContent = "API key copied ✓";
      if (copyStatus) copyStatus.textContent = "Copied. Paste it into your agent secret store as OWNERZ_API_KEY, then close this popup.";
    } catch (error) {
      revealValue.focus();
      revealValue.select();
      if (copyStatus) copyStatus.textContent = "Automatic copy was blocked. The key is selected: press Ctrl+C (or Cmd+C) now, before closing.";
    }
  });
  if (hideKeyButton) hideKeyButton.addEventListener("click", hideRevealedKey);
  if (reveal) reveal.addEventListener("click", function (event) { if (event.target === reveal) hideRevealedKey(); });
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && reveal && !reveal.hidden) hideRevealedKey();
  });
  window.addEventListener("ownerz:session", refreshKeys);
  // No focus refresh: returning from the wallet app must not overwrite
  // the create/rotate status or the one-time popup state.
  refreshKeys();
})();
`;
}
