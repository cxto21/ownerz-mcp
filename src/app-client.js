// App catalog client: served from KV as /assets/app.js so the Worker
// bundle stays deployable through the Composio payload limit. Upload
// to KV key ownerz-app-v1.js before deploying a page that references
// it. Expects TOOLS, SEASON_MODE, EVERYDAY_TOOL_IDS, MEDIA_TOOL_IDS
// and UX_COPY globals from the inline data script in app-page.ts,
// plus CHANNEL_LINK_STORE_JS / CHANNEL_RECOVERY_CLIENT_JS /
// agentPromptJs loaded before it. Order below is the exact former
// inline order: catalog client, wallet client, privacy bridge
// client, download client, workspace client, agent chat, init.
const $ = (selector) => document.querySelector(selector);
const OWNERZ_EMBED = new URLSearchParams(window.location.search).get("embed") === "1";
if (OWNERZ_EMBED) document.documentElement.classList.add("ownerz-embed");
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
  if (OWNERZ_EMBED && window.parent !== window) {
    try { window.parent.postMessage({ type: "ownerz:close-tool" }, window.location.origin); } catch {}
  }
}
function selectTool(id, open, push) {
  if (!toolById(id)) return;
  // Conversational workspaces have their own subroutes (past sessions
  // stay navigable there); catalog cards open those, not the popup.
  // Channel creation is the exception: ?create=1 keeps the quote-gated
  // creation form here.
  if (open && !SEASON_MODE && id === "private_agent") { (window.top || window).location.href = "/agent"; return; }
  if (open && !SEASON_MODE && id === "secret_vault") { (window.top || window).location.href = "/vault"; return; }
  if (open && !SEASON_MODE && id === "project_memory") { (window.top || window).location.href = "/projects"; return; }
  if (open && !SEASON_MODE && id === "trade_room") { (window.top || window).location.href = "/trade"; return; }
  if (open && !SEASON_MODE && id === "media_studio") { (window.top || window).location.href = "/media-studio"; return; }
  if (open && !SEASON_MODE && id === "expiry_center") { (window.top || window).location.href = "/expiring"; return; }
  if (open && !SEASON_MODE && EVERYDAY_TOOL_IDS.includes(id)) {
    (window.top || window).location.href = "/everyday/" + id; return;
  }
  if (open && !SEASON_MODE && MEDIA_TOOL_IDS.includes(id)) {
    (window.top || window).location.href = "/media-studio?tool=" + id; return;
  }
  if (open && !SEASON_MODE && id === "private_channels"
      && new URLSearchParams(window.location.search).get("create") !== "1") {
    (window.top || window).location.href = "/chats";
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
  const { timeoutMs, ...fetchOptions } = options || {};
  const controller = timeoutMs ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  let response;
  try {
    response = await fetch(url, { ...fetchOptions, ...(controller ? { signal: controller.signal } : {}), headers: { ...authHeaders(), ...(fetchOptions.headers || {}) } });
  } catch (error) {
    if (controller?.signal.aborted) throw new Error("Request timed out. Check your connection and retry.");
    throw error;
  } finally { if (timer) clearTimeout(timer); }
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
let refreshBalanceSeq = 0;
async function refreshBalance() {
  const seq = ++refreshBalanceSeq;
  let sessionError = null;
  try {
    const sess = await fetchJson("/api/session", { cache: "no-store", timeoutMs: 8000, headers: { authorization: "" } });
    if (seq !== refreshBalanceSeq) return knownBalance;
    if (sess.authenticated) {
      sessionActive = true; sessionWallet = sess.wallet_address || "";
      $("#disconnectWallet").hidden = false;
      $("#connectWallet").textContent = "Wallet session active";
      const viewNet = (() => { try { return localStorage.getItem("ownerz_network_view") === "mainnet" ? "starknet-mainnet" : "starknet-sepolia"; } catch { return "starknet-sepolia"; } })();
      const viewBal = sess.balances?.[viewNet]?.available_credits ?? sess.available_credits;
      $("#accountStatus").textContent = "Connected " + String(sessionWallet).slice(0, 10) + "… · " + viewBal + " credits on " + (viewNet === "starknet-mainnet" ? "mainnet" : "Sepolia testnet") + " (100 ≈ ~USD 1 estimated).";
      knownBalance = viewBal;
      window.dispatchEvent(new CustomEvent("ownerz:session", { detail: { source: "app-workspace" } }));
      window.dispatchEvent(new CustomEvent("ownerz:balance", { detail: { source: "app-workspace" } }));
      loadMemoryWarnings(); refreshQuoteGateNote(); return viewBal;
    }
  } catch (error) { sessionError = error; }
  if (seq !== refreshBalanceSeq) return knownBalance;
  sessionActive = false; sessionWallet = "";
  const key = apiKey();
  if (!key) {
    $("#accountStatus").textContent = sessionError
      ? "Session check unavailable (" + sessionError.message + "). Local tools still work; use Refresh balance to retry."
      : "Not connected. Connect wallet or paste an API key. Local tools need no account.";
    refreshQuoteGateNote();
    return null;
  }
  try {
    const data = await fetchJson("/api/balance", { timeoutMs: 8000 });
    $("#disconnectWallet").hidden = false;
    $("#accountStatus").textContent = "API key connected (tab only) · " + data.available_credits + " credits (100 ≈ ~USD 1 estimated).";
    knownBalance = data.available_credits; loadMemoryWarnings(); refreshQuoteGateNote(); return data.available_credits;
  } catch (error) { $("#accountStatus").textContent = "API key not accepted: " + error.message + " Connect your wallet above instead."; return null; }
}


const OWNERZ_BRAMBLE_LABEL = "Bramble (desktop)";
const ownerzBramblePending = new WeakMap();
function ownerzIsBramble(key, provider) {
  return key === "starknet_bramble"
    || String(provider && provider.id || "").toLowerCase() === "bramble"
    || /bramble/i.test(String(provider && provider.name || ""));
}
function ownerzWalletDisplayName(key, provider) {
  if (ownerzIsBramble(key, provider)) return OWNERZ_BRAMBLE_LABEL;
  const name = typeof provider.name === "string" && provider.name ? provider.name.slice(0, 64) : "";
  if (name) return name;
  if (key.includes("xverse")) return "Xverse";
  if (key.includes("ready") || key.includes("argent")) return "Ready";
  return "Starknet wallet";
}
function ownerzWalletRank(wallet) {
  const text = String((wallet && wallet.name) || (wallet && wallet.id) || "").toLowerCase();
  if (text.includes("mobile")) return 9;
  if (text.includes("ready") || text.includes("argent")) return 0;
  if (text.includes("bramble")) return 1;
  if (text.includes("xverse")) return 2;
  return 3;
}
function ownerzSortWallets(list) {
  return (Array.isArray(list) ? list.slice(0, 32) : [])
    .map((wallet, index) => ({ wallet, index }))
    .sort((a, b) => ownerzWalletRank(a.wallet) - ownerzWalletRank(b.wallet) || a.index - b.index)
    .map((entry) => entry.wallet);
}
function ownerzPlainCalldata(value, depth) {
  const level = depth || 0;
  if (level > 8) throw new Error("Calldata is nested too deeply for Bramble. No funds moved.");
  let items = value;
  if (items && typeof items === "object" && !Array.isArray(items)) {
    // CallData.compile output carries __compiled__; Bramble rejects it.
    // Numeric-key objects are the same felt list in object shape.
    const keys = Object.keys(items).filter((k) => k !== "__compiled__");
    if (!keys.length || keys.length > 4096 || !keys.every((k) => /^[0-9]{1,4}$/.test(k))) {
      throw new Error("Unsupported calldata shape for Bramble. No funds moved.");
    }
    items = keys.sort((a, b) => Number(a) - Number(b)).map((k) => items[k]);
  }
  if (!Array.isArray(items) || items.length > 4096) {
    throw new Error("Unsupported calldata shape for Bramble. No funds moved.");
  }
  const out = [];
  for (const item of items) {
    if (Array.isArray(item) || (item && typeof item === "object")) {
      out.push(...ownerzPlainCalldata(item, level + 1));
    } else if (typeof item === "bigint" || typeof item === "number") {
      out.push("0x" + BigInt(item).toString(16));
    } else if (typeof item === "string" && item.length <= 80) {
      out.push(/^0x[0-9a-f]+$/i.test(item) ? item.toLowerCase() : item);
    } else {
      throw new Error("Unsupported calldata value for Bramble. No funds moved.");
    }
    if (out.length > 4096) throw new Error("Calldata is too large for Bramble. No funds moved.");
  }
  return out;
}
function ownerzLowerHex(value) {
  return typeof value === "string" && /^0x[0-9a-f]+$/i.test(value) ? value.toLowerCase() : value;
}
function ownerzSanitizeBrambleCall(call) {
  if (!call || typeof call !== "object") throw new Error("Unsupported call shape for Bramble. No funds moved.");
  const contractAddress = ownerzLowerHex(call.contractAddress || call.contract_address || call.address || "");
  const entrypoint = call.entrypoint || call.entry_point || call.entry_point_selector || "";
  if (!contractAddress || !entrypoint) throw new Error("Unsupported call shape for Bramble. No funds moved.");
  // Exact params only: no fee, paymaster, or extra fields reach Bramble.
  // Wallet RPC Call shape is snake_case (contract_address/entry_point);
  // camelCase is starknet.js Account.execute input and the wallet rejects
  // it raw with INVALID_REQUEST_PAYLOAD.
  return {
    contract_address: String(contractAddress).slice(0, 80),
    entry_point: String(entrypoint).slice(0, 128),
    calldata: ownerzPlainCalldata(call.calldata || []),
  };
}
function ownerzStripFeeFields(params) {
  if (!params || typeof params !== "object" || Array.isArray(params)) return params;
  const out = {};
  for (const key of Object.keys(params).slice(0, 32)) {
    if (/^(maxFee|max_fee|fee|paymaster|paymasterDetails|paymaster_details|sponsor|gas|resourceBounds|resource_bounds)$/i.test(key)) continue;
    out[key] = params[key];
  }
  return out;
}
function ownerzSanitizeBrambleParams(type, params) {
  if (type === "wallet_addInvokeTransaction") {
    const calls = Array.isArray(params) ? params : (params && (params.calls || params.call));
    if (!Array.isArray(calls) || !calls.length) throw new Error("No calls to submit through Bramble. No funds moved.");
    if (calls.length > 16) throw new Error("Bramble accepts at most 16 calls per transaction; this batch has " + calls.length + ". Split it and retry. No funds moved.");
    const sanitized = calls.map(ownerzSanitizeBrambleCall);
    if (Array.isArray(params)) return sanitized;
    const rest = ownerzStripFeeFields(params);
    delete rest.call;
    rest.calls = sanitized;
    return rest;
  }
  if (type === "wallet_signTypedData") {
    const typedData = params && params.typedData ? params.typedData : params;
    const chainId = typedData && typedData.domain ? typedData.domain.chainId : "";
    if (chainId && String(chainId) !== "SN_SEPOLIA"
        && String(chainId).toLowerCase() !== "0x534e5f5345504f4c4941") {
      throw new Error("This signing request is not for Starknet Sepolia, so Bramble would reject it. Switch Bramble to Starknet Sepolia and retry. No funds moved.");
    }
    return params;
  }
  return ownerzStripFeeFields(params);
}
async function ownerzBrambleRequest(provider, call) {
  const type = call && call.type;
  // Bramble has no wallet_disconnect; never call it. Ownerz disconnect
  // is a server-session revoke, so a local no-op is the honest shape.
  if (type === "wallet_disconnect") return false;
  const pending = ownerzBramblePending.get(provider) || 0;
  if (pending >= 5) {
    throw new Error("Bramble already has 5 pending requests for this site. Approve or reject them in Bramble, then retry. No funds moved.");
  }
  const params = ownerzSanitizeBrambleParams(type, call ? call.params : undefined);
  ownerzBramblePending.set(provider, pending + 1);
  try {
    return await provider.request(params === undefined ? { type } : { type, params });
  } finally {
    ownerzBramblePending.set(provider, Math.max(0, (ownerzBramblePending.get(provider) || 1) - 1));
  }
}
function ownerzWrapBrambleProvider(provider) {
  const fallbackIcon = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";
  return {
    id: "bramble",
    name: OWNERZ_BRAMBLE_LABEL,
    version: typeof provider.version === "string" && provider.version.length <= 32 ? provider.version : "1.0.0",
    icon: typeof provider.icon === "string" && provider.icon.length <= 65536
      && /^(data:image\/|https:\/\/)/.test(provider.icon) ? provider.icon : fallbackIcon,
    request: (call) => ownerzBrambleRequest(provider, call),
    on: typeof provider.on === "function" ? provider.on.bind(provider) : () => {},
    off: typeof provider.off === "function" ? provider.off.bind(provider) : () => {},
    __ownerzBramble: true,
    __ownerzRaw: provider,
  };
}
function ownerzBrambleWallet(mod) {
  const provider = typeof window !== "undefined" ? window.starknet_bramble : null;
  if (!provider || typeof provider !== "object" || typeof provider.request !== "function") return null;
  try {
    const wallet = new mod.StarknetInjectedWallet(ownerzWrapBrambleProvider(provider));
    wallet.__ownerzBramble = true;
    wallet.__ownerzRaw = provider;
    return wallet;
  } catch { return null; }
}
function ownerzMergeBramble(mod, wallets) {
  const list = Array.isArray(wallets) ? wallets.slice(0, 32) : [];
  const hasBramble = list.some((w) => /bramble/i.test(String((w && w.name) || (w && w.id) || "")));
  if (!hasBramble) {
    const bramble = ownerzBrambleWallet(mod);
    if (bramble) list.push(bramble);
  }
  return ownerzSortWallets(list);
}


const OWNERZ_READY_MOBILE_NAME = "Ready mobile (in-app browser)";
const OWNERZ_READY_MOBILE_STRK20_LABEL = "Private STRK20 needs a wallet exposing the STRK20 Wallet API (desktop Ready/Xverse extension, or Ready in-app if it exposes it). No QR pairing is offered.";
const OWNERZ_READY_MOBILE_GUIDANCE = "Open ownerz.naiamstudio.com inside the Ready app browser, then choose Ready mobile (in-app browser). QR pairing is not offered; on desktop use the Ready/Xverse extension.";
const OWNERZ_READY_MOBILE_UNSUPPORTED = "Ready X mobile does not implement this Wallet API call in its in-app browser yet. Sign in with the Ready/Xverse desktop extension on Starknet Sepolia instead. No funds moved.";
const OWNERZ_SEPOLIA_CHAIN_ID = "0x534e5f5345504f4c4941";
const OWNERZ_MAINNET_CHAIN_ID = "0x534e5f4d41494e";
function ownerzReadyMobileEntry() {
  return { id: "ready-mobile", name: OWNERZ_READY_MOBILE_NAME, __ownerzMobileEntry: true };
}
function ownerzIsReadyInAppBrowser() {
  const ua = navigator.userAgent || "";
  return /argent|ready/i.test(ua) || (/android|iphone|ipad|ipod/i.test(ua) && Boolean(window.starknet_argentX || window.starknet_ready));
}
function ownerzWalletNotImplemented(error) {
  const text = String(error?.message || error?.error?.message || error?.data || error || "").slice(0, 512);
  return /not implemented|unsupported|not supported|method not found|unknown method/i.test(text);
}
function ownerzNormalizeChainId(value) {
  if (value == null || value === "") return "";
  const text = String(value).trim();
  if (text.length > 80) return "";
  if (/^SN_SEPOLIA$/i.test(text)) return OWNERZ_SEPOLIA_CHAIN_ID;
  if (/^SN_MAIN$/i.test(text)) return OWNERZ_MAINNET_CHAIN_ID;
  if (/^0x[0-9a-f]{1,64}$/i.test(text)) return text.toLowerCase();
  if (/^[0-9]{1,78}$/.test(text)) return "0x" + BigInt(text).toString(16);
  return "";
}
function ownerzProviderChainId(provider) {
  return ownerzNormalizeChainId(provider.chainId || provider.network?.chainId);
}
// Providers whose chain id could not be verified (placeholder used for
// connect shape only). Fund-moving calls from these fail closed.
const ownerzChainUnverified = new WeakSet();
async function ownerzAssertSepoliaForInvoke(provider) {
  let chain = ownerzProviderChainId(provider);
  if (!chain && !ownerzChainUnverified.has(provider)) {
    try {
      chain = ownerzNormalizeChainId(await provider.request({ type: "wallet_requestChainId" }));
    } catch (error) {
      if (!ownerzWalletNotImplemented(error)) throw error;
    }
  }
  if (chain !== OWNERZ_SEPOLIA_CHAIN_ID) {
    throw new Error("Ownerz cannot verify this wallet is on Starknet Sepolia (" +
      (chain ? "it reports a different chain" : "it does not report its chain") +
      "), so no transaction was sent. Switch the wallet to Starknet Sepolia, or use the Ready/Xverse desktop extension. No funds moved.");
  }
}
function ownerzNormalizeAccounts(result, provider) {
  const valid = (value) => typeof value === "string" && /^0x[0-9a-fA-F]{1,64}$/.test(value) ? [value] : [];
  if (Array.isArray(result)) {
    return result.slice(0, 16)
      .flatMap((entry) => valid(typeof entry === "string" ? entry : entry?.address))
      .slice(0, 16);
  }
  if (typeof result === "string" && result) return valid(result);
  if (Array.isArray(result?.accounts)) return ownerzNormalizeAccounts(result.accounts, provider);
  if (result?.address) return valid(result.address);
  return valid(provider.selectedAddress || provider.account?.address || provider.address || "");
}
async function ownerzReadyMobileRequest(provider, call) {
  // Fund-moving calls fail closed on an unverified or non-Sepolia chain;
  // the connect placeholder never authorizes a transaction.
  if (call?.type && /invoke/i.test(String(call.type))) {
    await ownerzAssertSepoliaForInvoke(provider);
  }
  // The shim only ever switches toward Sepolia, never away from it.
  if (call?.type === "wallet_switchStarknetChain") {
    const target = ownerzNormalizeChainId(call?.params?.chainId);
    if (target && target !== OWNERZ_SEPOLIA_CHAIN_ID) return false;
  }
  try {
    const result = await provider.request(call);
    if (call?.type === "wallet_requestChainId") {
      // A partial mobile provider may answer with a shortstring name or
      // nothing at all; the wallet-standard wrapper requires hex.
      const reported = ownerzNormalizeChainId(result) || ownerzProviderChainId(provider);
      if (reported) { ownerzChainUnverified.delete(provider); return reported; }
      ownerzChainUnverified.add(provider);
      return OWNERZ_SEPOLIA_CHAIN_ID;
    }
    if (call?.type === "wallet_requestAccounts") return ownerzNormalizeAccounts(result, provider);
    if (call?.type === "wallet_switchStarknetChain") return result !== false;
    return result;
  } catch (error) {
    if (!ownerzWalletNotImplemented(error)) throw error;
    switch (call?.type) {
      case "wallet_requestChainId":
        // Connect-shape placeholder only: Ownerz verifies the signed
        // challenge on Sepolia, so a wallet that cannot report or switch
        // chains still has to prove ownership there. A provider-reported
        // mainnet chain is preserved above and blocks sign-in honestly.
        const reported = ownerzProviderChainId(provider);
        if (reported) { ownerzChainUnverified.delete(provider); return reported; }
        ownerzChainUnverified.add(provider);
        return OWNERZ_SEPOLIA_CHAIN_ID;
      case "wallet_switchStarknetChain":
        return false;
      case "wallet_requestAccounts":
        if (call?.params?.silent_mode) return ownerzNormalizeAccounts(null, provider);
        throw error;
      case "wallet_signTypedData":
        throw new Error("Ready X mobile does not implement SNIP-12 signing (wallet_signTypedData) in its in-app browser yet, so Ownerz cannot verify ownership there. Sign in with the Ready/Xverse desktop extension on Starknet Sepolia instead. No funds moved.");
      case "wallet_addInvokeTransaction":
        throw new Error("Ready X mobile does not implement sending transactions (wallet_addInvokeTransaction) in its in-app browser yet. Use the Ready/Xverse desktop extension on Starknet Sepolia instead. No funds moved.");
      default:
        throw error;
    }
  }
}
async function ownerzConnectReadyMobile(mod, setStatusText) {
  const provider = window.starknet_argentX || window.starknet_ready || window.starknet;
  if (!provider || typeof provider.request !== "function") {
    throw new Error(OWNERZ_READY_MOBILE_GUIDANCE);
  }
  if (setStatusText) setStatusText("Connecting to Ready inside the app browser...");
  const safeOn = (event, listener) => { try { if (typeof provider.on === "function") provider.on(event, listener); } catch {} };
  const safeOff = (event, listener) => { try { if (typeof provider.off === "function") provider.off(event, listener); } catch {} };
  const wallet = new mod.StarknetInjectedWallet({
    id: "ready-mobile",
    name: OWNERZ_READY_MOBILE_NAME,
    version: typeof provider.version === "string" && provider.version.length <= 32 ? provider.version : "1.0.0",
    // Provider-supplied icon: only a bounded inline image, never a remote
    // URL (tracking / unbounded payload) or another scheme.
    icon: typeof provider.icon === "string" && provider.icon.length <= 65536 &&
      /^data:image\/(png|jpeg|webp|svg\+xml);base64,[a-zA-Z0-9+/=]+$/.test(provider.icon)
      ? provider.icon
      : "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
    request: (call) => ownerzReadyMobileRequest(provider, call),
    on: safeOn,
    off: safeOff,
  });
  wallet.__ownerzRaw = provider;
  wallet.__ownerzMobile = true;
  wallet.__ownerzMobileInApp = ownerzIsReadyInAppBrowser();
  wallet.__ownerzAddress = ownerzNormalizeAccounts(null, provider)[0] || "";
  return wallet;
}

// Inline wallet connect: same sign-once session as the home page, no
// redirect. If the shared cookie session already covers this wallet,
// connecting the wallet extension is enough and nothing is signed.
let appWallets = [];
let walletModulesPromise = null;
function loadWalletModules() {
  if (!walletModulesPromise) {
    walletModulesPromise = Promise.race([
      import("/assets/wallet.js?v=0.32.1"),
      new Promise((_, reject) => setTimeout(() => reject(new Error("Wallet detection timed out")), 8000)),
    ]).catch((error) => { walletModulesPromise = null; throw error; });
  }
  return walletModulesPromise;
}
async function refreshAppWallets() {
  try {
    const mod = await loadWalletModules();
    const store = mod.createStore();
    // Bounded discovery: injected providers are untrusted input, so cap
    // the wallet list and every provider-supplied string before it
    // reaches the DOM or the wallet constructor.
    const found = [...store.getWallets()].slice(0, 16);
    const boundedText = (value, fallback) =>
      typeof value === "string" && value ? value.slice(0, 64) : fallback;
    let scanned = 0;
    for (const key of Object.getOwnPropertyNames(window)) {
      if (found.length >= 16 || ++scanned > 4096) break;
      if (!key.startsWith("starknet")) continue;
      const provider = window[key];
      if (!provider || typeof provider !== "object" || typeof provider.request !== "function") continue;
      const label = ownerzWalletDisplayName(key, provider);
      if (found.some((w) => String(w.name || "").toLowerCase() === label.toLowerCase()
        || (label.startsWith("Bramble") && /bramble/i.test(String(w.name || w.id || ""))))) continue;
      try {
        const wrapped = ownerzIsBramble(key, provider) ? ownerzWrapBrambleProvider(provider) : null;
        found.push(new mod.StarknetInjectedWallet({
          id: wrapped ? "bramble" : boundedText(provider.id, key.slice(0, 64)),
          name: label,
          version: boundedText(provider.version, "1.0.0"),
          icon: typeof provider.icon === "string" && provider.icon.length <= 8192
            && /^(data:image\/|https:\/\/)/.test(provider.icon)
            ? provider.icon
            : "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
          request: wrapped ? wrapped.request : provider.request.bind(provider),
          on: typeof provider.on === "function" ? provider.on.bind(provider) : () => {},
          off: typeof provider.off === "function" ? provider.off.bind(provider) : () => {},
        }));
      } catch {}
    }
    const previousName = appWallets[Number($("#walletSelect").value || 0)]?.name;
    appWallets = [...ownerzSortWallets(found), ownerzReadyMobileEntry()];
    const select = $("#walletSelect");
    select.innerHTML = "";
    appWallets.forEach((wallet, index) => {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = String(wallet.name || wallet.id || ("Wallet " + (index + 1))).slice(0, 64);
      select.append(option);
    });
    if (previousName) { const index = appWallets.findIndex((w) => w.name === previousName); if (index >= 0) select.value = String(index); }
  } catch { appWallets = [ownerzReadyMobileEntry()]; const select = $("#walletSelect"); select.innerHTML = ""; const option = document.createElement("option"); option.value = "0"; option.textContent = OWNERZ_READY_MOBILE_NAME; select.append(option); }
}
function normalizeSignatureApp(input) {
  let value = input;
  for (let depth = 0; depth < 4; depth++) {
    if (Array.isArray(value)) break;
    if (value && typeof value === "object") {
      if ("signature" in value) { value = value.signature; continue; }
      if ("result" in value) { value = value.result; continue; }
      if ("r" in value && "s" in value) { value = [value.r, value.s]; break; }
      const keys = Object.keys(value);
      if (keys.length && keys.length <= 32 && keys.every((k) => /^[0-9]{1,3}$/.test(k))) { value = keys.sort((a, b) => Number(a) - Number(b)).map((k) => value[k]); break; }
    }
    break;
  }
  if (!Array.isArray(value) || !value.length || value.length > 32) throw new Error("Wallet returned an unsupported signature. Retry Connect.");
  const parts = [];
  for (const part of value) {
    if (Array.isArray(part)) {
      if (parts.length + part.length > 32) throw new Error("Wallet returned an unsupported signature. Retry Connect.");
      parts.push(...part);
    } else parts.push(part);
  }
  if (!parts.length || parts.length > 32) throw new Error("Wallet returned an unsupported signature. Retry Connect.");
  return parts.map((part) => {
    // Bound before BigInt: a felt is at most 64 hex or 76 decimal digits.
    if (typeof part === "string" && part.length > 128) throw new Error("Wallet returned an unsupported signature. Retry Connect.");
    if (typeof part !== "string" && typeof part !== "bigint" && typeof part !== "number") throw new Error("Wallet returned an unsupported signature. Retry Connect.");
    const parsed = BigInt(part);
    if (parsed < 0n || parsed.toString(16).length > 64) throw new Error("Wallet returned an unsupported signature. Retry Connect.");
    return "0x" + parsed.toString(16);
  });
}
async function connectWalletInline(options) {
  const forceSign = Boolean(options && options.forceSign);
  const button = $("#connectWallet");
  button.disabled = true;
  try {
    await refreshAppWallets();
    let wallet = appWallets[Number($("#walletSelect").value || 0)];
    if (!wallet) throw new Error("No Starknet wallet detected. Unlock Ready, Bramble (desktop), or Xverse, allow this site, then retry.");
    const mod = await loadWalletModules();
    if (wallet.__ownerzMobileEntry) {
      wallet = await ownerzConnectReadyMobile(mod, (text) => { $("#accountStatus").textContent = text; });
    }
    window.__ownerzConnectedWallet = wallet;
    $("#accountStatus").textContent = "Approve the connection in " + (wallet.name || "your wallet") + "...";
    const netView = (()=>{try{return localStorage.getItem("ownerz_network_view")==="mainnet"?"mainnet":"sepolia"}catch(e){return "sepolia"}})(); const provider = new mod.RpcProvider({ nodeUrl: netView==="mainnet" ? "https://starknet-rpc.publicnode.com" : "https://starknet-sepolia-rpc.publicnode.com" });
    const account = await mod.WalletAccountV6.connect(provider, wallet);
    if (!account?.address) throw new Error("Wallet connected without an address. Allow this site in the wallet and retry."); window.__ownerzConnectedAccount = account;
    if (wallet.__ownerzMobile) {
      // Ready X mobile may not implement wallet_requestChainId or chain
      // switching; the shim reports a known chain honestly and uses
      // Sepolia only as a placeholder when the wallet reports none.
      // A known non-Sepolia chain must not sign the Sepolia challenge.
      try {
        const request = wallet.features?.["starknet:walletApi"]?.request?.bind(wallet.features["starknet:walletApi"]);
        const chainId = request ? await request({ type: "wallet_requestChainId" }) : "";
        if (chainId && String(chainId).toLowerCase() !== (netView==="mainnet"?"0x534e5f4d41494e":"0x534e5f5345504f4c4941") && String(chainId) !== (netView==="mainnet"?"SN_MAIN":"SN_SEPOLIA")) {
          throw new Error("Ready X mobile is not on Starknet Sepolia and cannot switch chains from Ownerz. Switch network in Ready X if it offers Sepolia, or sign in with the Ready/Xverse desktop extension. No funds moved.");
        }
      } catch (error) {
        if (/not on Starknet Sepolia/.test(error.message || "")) throw error;
      }
    }
    const sess = await fetchJson("/api/session", { headers: { authorization: "" } }).catch(() => null);
    if (!forceSign && sess?.authenticated && sameWallet(sess.wallet_address, account.address) && (sess.network||"starknet-sepolia")===(netView==="mainnet"?"starknet-mainnet":"starknet-sepolia")) {
      await refreshBalance();
      setStatus("Wallet connected. Your saved session covers this wallet, so no signature was needed.");
      return;
    }
    $("#accountStatus").textContent = "Connected " + account.address.slice(0, 10) + "... Sign the Ownerz challenge once; the session then lasts 7 days across home and app.";
    const challenge = await fetchJson("/api/wallet/challenge", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet_address: account.address, network: netView==="mainnet"?"starknet-mainnet":"starknet-sepolia" }) });
    const signature = normalizeSignatureApp(await account.signMessage(challenge.typed_data));
    const issued = await fetchJson("/api/wallet/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ challenge_id: challenge.challenge_id, wallet_address: account.address, signature }) });
    await refreshBalance();
    setStatus("Wallet verified. Balance: " + issued.balance_credits + " credits. Session saved; reconnecting will not ask you to sign again.");
  } catch (error) {
    $("#accountStatus").textContent = "Connect stopped: " + error.message;
    throw error;
  } finally { button.disabled = false; }
}
window.ownerzStepUp = () => connectWalletInline({ forceSign: true });
$("#connectWallet").addEventListener("click", () => connectWalletInline().catch(() => {}));
$("#disconnectWallet").addEventListener("click", async () => {
  try { await fetchJson("/api/session/logout", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); } catch {}
  sessionActive = false; sessionWallet = "";
  pastedApiKey = "";
  $("#apiKeyInput").value = "";
  $("#disconnectWallet").hidden = true;
  $("#connectWallet").textContent = "Connect wallet";
  $("#accountStatus").textContent = "Disconnected. The session was revoked on the server for both home and app; connecting again asks for one signature.";
  window.dispatchEvent(new Event("ownerz:session"));
});
refreshAppWallets();
// Bramble may inject late; discovery only, never a prompt without a click.
window.addEventListener("starknet#initialized", () => refreshAppWallets());
$("#refreshBalance").addEventListener("click", refreshBalance);
$("#useKey").addEventListener("click", () => {
  const key = $("#apiKeyInput").value.trim();
  if (!key) return;
  // Issued keys are well under 128 chars; never retain or send an
  // oversize paste as an Authorization header.
  if (key.length > 256 || /\s/.test(key)) {
    $("#apiKeyInput").value = "";
    setStatus("That does not look like an Ownerz API key. Paste the full key once, with no spaces.");
    return;
  }
  pastedApiKey = key; // memory only; cleared on disconnect or reload
  $("#apiKeyInput").value = "";
  refreshBalance();
});
refreshBalance();
window.addEventListener("ownerz:session", (event) => {
  if (event?.detail?.source !== "app-workspace") refreshBalance();
});
window.addEventListener("ownerz:balance", (event) => {
  if (event?.detail?.source !== "app-workspace") refreshBalance();
});
window.addEventListener("focus", () => refreshBalance());
document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshBalance(); });


const PB_EVM_CHAIN_IDS = { 84532: "Base Sepolia", 11155111: "Ethereum Sepolia", 8453: "Base", 1: "Ethereum" };
const PB_EVM_MAINNET_CHAIN_IDS = { 8453: "Base", 1: "Ethereum" };
// Set from the server plan at run start; drives honest copy only.
let pbCtx = { starknetLabel: "Starknet Sepolia testnet", isMainnet: false, poolFeeStrk: "2" };
const PB_SELECTORS = {
  approve: "0x095ea7b3", allowance: "0xdd62ed3e", balanceOf: "0x70a08231",
  depositForBurn: "0x8e0250ee", depositForBurnWithHook: "0x779b432d",
  receiveMessage: "0x57ecfd28",
};
function pbWord(value) {
  // Exact uint256 only: a negative or overflowing value would silently
  // shift every following calldata word.
  const v = BigInt(value);
  if (v < 0n || v >= (1n << 256n)) throw new Error("Value out of uint256 range.");
  return v.toString(16).padStart(64, "0");
}
function pbAddressWord(address) {
  const clean = String(address).toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]{40}$/.test(clean)) throw new Error("Invalid EVM address.");
  return clean.padStart(64, "0");
}
function pbBytes32Word(value) {
  const clean = String(value).toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]{1,64}$/.test(clean)) throw new Error("Invalid bytes32 value.");
  return clean.padStart(64, "0");
}
function pbBytesTail(hex) {
  const clean = String(hex).toLowerCase().replace(/^0x/, "");
  // CCTP messages/attestations are well under 8 KiB; bound the calldata.
  if (clean.length > 16384 || !/^[0-9a-f]*$/.test(clean) || clean.length % 2) throw new Error("Invalid bytes value.");
  const padded = clean.padEnd(Math.ceil(clean.length / 64) * 64 || 0, "0");
  return pbWord(clean.length / 2) + padded;
}
function pbEncodeDepositForBurn(args) {
  const head = pbWord(args.amountMicroUsdc) + pbWord(args.destinationDomain) +
    pbBytes32Word(args.mintRecipient) + pbAddressWord(args.burnToken) +
    pbBytes32Word(args.destinationCaller || "0x0") + pbWord(args.maxFee || 0) +
    pbWord(args.minFinalityThreshold);
  if (!args.hookData) return PB_SELECTORS.depositForBurn + head;
  return PB_SELECTORS.depositForBurnWithHook + head + pbWord(256) + pbBytesTail(args.hookData);
}
function pbEncodeReceiveMessage(message, attestation) {
  const messageTail = pbBytesTail(message);
  return PB_SELECTORS.receiveMessage + pbWord(64) + pbWord(64 + messageTail.length / 2) +
    messageTail + pbBytesTail(attestation);
}
function pbHumanError(error) {
  const code = error && (error.code || (error.error && error.error.code));
  // Bounded echo: wallet errors can carry unbounded provider text.
  const message = String((error && error.message) || error || "").slice(0, 500);
  if (code === 4001 || /user (rejected|refused|denied)/i.test(message)) {
    return "You rejected the request in your wallet. Nothing was submitted for that step.";
  }
  if (/INSUFFICIENT_PRIVATE_BALANCE|insufficient.*(private|shielded)/i.test(message)) {
    return "Not enough shielded USDC (plus " + pbCtx.poolFeeStrk + " STRK shielded pool fee). Shield USDC and STRK on " + pbCtx.starknetLabel + " in Ready, wait about 10 blocks for the note to mature, then retry. Public balance does not count.";
  }
  if (/insufficient funds/i.test(message)) {
    return pbCtx.isMainnet
      ? "Insufficient mainnet funds for gas or USDC on the selected chain. Fund the wallet with real ETH and USDC, then retry. No bridge transfer started."
      : "Insufficient testnet funds for gas or USDC on the selected Sepolia chain. Fund the wallet with testnet ETH and USDC, then retry.";
  }
  return message || "Wallet request failed.";
}
async function pbEvmProvider() {
  // EIP-6963 discovery first so a Starknet wallet injecting an EVM
  // provider cannot shadow MetaMask; fall back to window.ethereum.
  const announced = [];
  const listener = (event) => { if (event.detail && event.detail.provider && announced.length < 32) announced.push(event.detail); };
  window.addEventListener("eip6963:announceProvider", listener);
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  await new Promise((resolve) => setTimeout(resolve, 350));
  window.removeEventListener("eip6963:announceProvider", listener);
  const picked = announced.find((entry) => /metamask/i.test(String(entry.info && entry.info.name || ""))) || announced[0];
  const provider = (picked && picked.provider) || window.ethereum;
  if (!provider || typeof provider.request !== "function") {
    throw new Error("No EVM wallet detected. Install or unlock MetaMask (or another EVM wallet), allow this site, then retry. No funds moved.");
  }
  return provider;
}
async function pbConnectEvm(plan, scope, say) {
  const chainId = Number(plan.evm_chain_id);
  if (!PB_EVM_CHAIN_IDS[chainId]) {
    throw new Error("Refusing to sign: chain " + chainId + " is not a Privacy Bridge chain in the server plan. No funds moved.");
  }
  const isMainnet = !!PB_EVM_MAINNET_CHAIN_IDS[chainId];
  if (isMainnet && !plan.is_mainnet) {
    throw new Error("Refusing to sign on mainnet: the server plan is not a mainnet plan. No funds moved.");
  }
  const provider = await pbEvmProvider();
  say("Approve the EVM wallet connection on " + PB_EVM_CHAIN_IDS[chainId] +
    (isMainnet ? " (mainnet, real USDC)." : " (testnet)."));
  const accounts = await provider.request({ method: "eth_requestAccounts" });
  const account = accounts && accounts[0];
  if (!account || !/^0x[0-9a-fA-F]{40}$/.test(String(account))) throw new Error("EVM wallet connected without a valid account. Allow this site in the wallet and retry.");
  const current = Number(await provider.request({ method: "eth_chainId" }));
  if (current !== chainId) {
    say("Approve switching your EVM wallet to " + PB_EVM_CHAIN_IDS[chainId] + "...");
    try {
      await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x" + chainId.toString(16) }] });
    } catch (error) {
      if (error && error.code === 4902) {
        // Only a bounded https RPC from the pinned server plan is ever
        // offered to the wallet; anything else fails closed.
        const rpcUrl = String(plan.execution_descriptor.evm_rpc_url || "");
        if (rpcUrl.length > 512 || !/^https:\/\//.test(rpcUrl)) throw new Error("Refusing to add a chain with an invalid RPC URL. No funds moved.");
        await provider.request({ method: "wallet_addEthereumChain", params: [{
          chainId: "0x" + chainId.toString(16),
          chainName: PB_EVM_CHAIN_IDS[chainId],
          nativeCurrency: { name: isMainnet ? "ETH" : "Sepolia ETH", symbol: "ETH", decimals: 18 },
          rpcUrls: [rpcUrl],
        }] });
      } else throw error;
    }
  }
  const after = Number(await provider.request({ method: "eth_chainId" }));
  if (after !== chainId) throw new Error("EVM wallet is not on " + PB_EVM_CHAIN_IDS[chainId] + ". Switch network in the wallet and retry. No funds moved.");
  return { provider, account };
}
async function pbEvmCall(provider, to, data) {
  const result = await provider.request({ method: "eth_call", params: [{ to, data }, "latest"] });
  if (String(result || "0x0").length > 130) throw new Error("EVM wallet returned an oversized call result.");
  return BigInt(result || "0x0");
}
async function pbWaitEvmReceipt(provider, txHash, scope, say, label) {
  for (let i = 0; i < 90; i++) {
    const receipt = await provider.request({ method: "eth_getTransactionReceipt", params: [txHash] });
    if (receipt) {
      if (receipt.status === "0x0") throw new Error(label + " reverted on-chain (" + txHash + "). No bridge transfer started from that transaction.");
      return receipt;
    }
    say(label + " submitted (" + txHash.slice(0, 14) + "...). Waiting for confirmation. Do not submit again.");
    await new Promise((resolve) => setTimeout(resolve, 4000));
  }
  throw new Error(label + " is still pending (" + txHash + "). Check the wallet/explorer; do not submit again. Resume from the intent once it confirms.");
}
async function pbEvmSend(provider, account, to, data, scope, say, label, onHash) {
  say("Approve in your EVM wallet: " + label + ".");
  const txHash = await provider.request({ method: "eth_sendTransaction", params: [{ from: account, to, data }] });
  if (!/^0x[0-9a-fA-F]{64}$/.test(String(txHash))) throw new Error("EVM wallet returned no transaction hash for " + label + ". Check wallet activity before retrying.");
  if (onHash) await onHash(txHash);
  await pbWaitEvmReceipt(provider, txHash, scope, say, label);
  return txHash;
}
async function pbConnectStarknet(plan, scope, say) {
  say("Detecting your Starknet wallet...");
  const mod = await import("/assets/wallet.js?v=0.32.1");
  const store = mod.createStore();
  let wallets = store.getWallets().slice(0, 16);
  for (let i = 0; i < 20 && !wallets.length; i++) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (store._refreshInjectedWallets) store._refreshInjectedWallets();
    wallets = store.getWallets().slice(0, 16);
  }
  const wallet = wallets[0];
  if (!wallet) throw new Error("No Starknet wallet detected. Unlock Ready/Xverse, allow this site, then retry. No funds moved.");
  const descriptor = (plan && plan.execution_descriptor) || {};
  const rpcUrl = descriptor.starknet_rpc_url || "https://starknet-sepolia-rpc.publicnode.com";
  const label = descriptor.starknet_network_label || plan.starknet_network_label || "Starknet Sepolia testnet";
  const wantedFelt = descriptor.starknet_chain_id_felt || plan.starknet_chain_id_felt || "0x534e5f5345504f4c4941";
  const wantedName = descriptor.starknet_chain_id || plan.starknet_chain_id || "SN_SEPOLIA";
  const provider = new mod.RpcProvider({ nodeUrl: rpcUrl });
  say("Approve the Starknet wallet connection (" + label + "). Ownerz never asks for your viewing key.");
  const account = await mod.WalletAccountV6.connect(provider, wallet);
  if (!account || !account.address) throw new Error("Starknet wallet connected without an address. Allow this site and retry.");
  // Fail closed: every later step moves funds, so the plan network must
  // be positively verified (and re-verified after a switch) before
  // this connection is handed back. A wallet that cannot report its
  // chain, or a refused/failed switch, stops here with no funds moved.
  const feature = wallet.features && wallet.features["starknet:walletApi"];
  const request = feature && feature.request && feature.request.bind(feature);
  if (!request) {
    throw new Error("This Starknet wallet does not expose wallet_requestChainId, so Ownerz cannot verify it is on " + label + ". Update Ready/Xverse and reconnect. No funds moved.");
  }
  const onChain = (value) => String(value).toLowerCase() === wantedFelt || String(value) === wantedName;
  try {
    let chainId = await request({ type: "wallet_requestChainId" });
    if (!onChain(chainId)) {
      say("Approve switching your Starknet wallet to " + label + "...");
      await request({ type: "wallet_switchStarknetChain", params: { chainId: wantedFelt } });
      chainId = await request({ type: "wallet_requestChainId" });
      if (!onChain(chainId)) {
        throw new Error("Starknet wallet is not on " + label + ". Switch network in the wallet and retry. No funds moved.");
      }
    }
  } catch (error) {
    if (/not on /.test(String((error && error.message) || error))) throw error;
    throw new Error("Could not verify " + label + " in your wallet (" + pbHumanError(error) + "). No funds moved.");
  }
  return { account, provider };
}
async function pbPoolFee(conn, plan) {
  // Live get_fee_amount() on the plan network's pool, bounded and
  // fail-soft to the plan's labeled last-verified fee. The wallet
  // re-checks the exact fee before signing either way.
  const descriptor = (plan && plan.execution_descriptor) || {};
  const fallbackAtomic = BigInt(descriptor.pool_fee_strk_atomic ||
    (plan.is_mainnet ? "4500000000000000000" : "2000000000000000000"));
  const fmt = (atomic) => {
    const frac = String(atomic % (10n ** 18n)).padStart(18, "0").replace(/0+$/, "");
    return frac ? (atomic / (10n ** 18n)) + "." + frac : String(atomic / (10n ** 18n));
  };
  try {
    const result = await conn.provider.callContract({
      contractAddress: plan.contracts.pool, entrypoint: "get_fee_amount", calldata: [],
    });
    const parts = (result && (result.result || result)) || [];
    if (!Array.isArray(parts) || parts.length < 1 || parts.length > 2
      || parts.some((v) => String(v).length > 80)) throw new Error("bad fee");
    const atomic = BigInt(parts[0]) + (parts[1] ? BigInt(parts[1]) << 128n : 0n);
    if (atomic <= 0n || atomic > 1000n * (10n ** 18n)) throw new Error("fee out of range");
    return { atomic, display: fmt(atomic), source: "live_rpc" };
  } catch {
    return { atomic: fallbackAtomic, display: fmt(fallbackAtomic), source: "last_verified" };
  }
}
async function pbPollAttestation(intentId, scope, say) {
  // Bounded polling in the popup; the intent stays resumable after the
  // bound, from the same recorded burn, never by re-paying.
  for (let i = 0; i < 60; i++) {
    const data = await fetchJson("/api/privacy-bridge/intents/" + encodeURIComponent(intentId), {});
    const intent = data.intent || {};
    if (intent.status === "completed") return data;
    if (intent.status === "attestation_ready" && data.attestation && data.attestation.message && data.attestation.attestation) return data;
    say("Burn recorded on intent " + intentId + ". Waiting for the Circle attestation (status: " +
      (intent.attestation_status || intent.status || "pending") + "). Standard finality can take several minutes. " +
      "You can close this and resume with the intent ID; never re-pay.");
    await new Promise((resolve) => setTimeout(resolve, 10000));
  }
  throw new Error("Circle attestation is still pending for intent " + intentId +
    ". Nothing is lost: resume later with this intent ID in the Resume field. The recorded burn is verified, never re-paid.");
}

function pbFelt(value) {
  const v = BigInt(value);
  if (v < 0n || v >= (1n << 251n)) throw new Error("Value out of felt range.");
  return "0x" + v.toString(16);
}
function pbU256(value) {
  const v = BigInt(value);
  if (v < 0n || v >= (1n << 256n)) throw new Error("Value out of uint256 range.");
  return [pbFelt(v & ((1n << 128n) - 1n)), pbFelt(v >> 128n)];
}
function pbByteArrayCalldata(hex) {
  // Cairo ByteArray: [full 31-byte words count, words..., pending word, pending len]
  const clean = String(hex).toLowerCase().replace(/^0x/, "");
  if (clean.length > 16384 || !/^[0-9a-f]*$/.test(clean) || clean.length % 2) throw new Error("Invalid attested bytes from Circle.");
  const bytes = clean.length / 2;
  const full = Math.floor(bytes / 31);
  const out = [String(full)];
  for (let i = 0; i < full; i++) out.push("0x" + clean.slice(i * 62, (i + 1) * 62));
  const rest = clean.slice(full * 62);
  out.push(rest ? "0x" + rest : "0x0", String(rest.length / 2));
  return out;
}
async function pbWaitStarknet(provider, txHash, say, label) {
  for (let i = 0; i < 60; i++) {
    try {
      const receipt = await provider.getTransactionReceipt(txHash);
      const status = String((receipt && (receipt.execution_status || receipt.status)) || "");
      if (/SUCCEEDED|ACCEPTED/i.test(status)) return receipt;
      if (/REVERTED|REJECTED/i.test(status)) throw new Error(label + " reverted on " + pbCtx.starknetLabel + " (" + txHash + ").");
    } catch (error) {
      if (/reverted/i.test(String((error && error.message) || error))) throw error;
    }
    say(label + " submitted (" + txHash.slice(0, 14) + "...). Waiting for Starknet confirmation. Do not submit again.");
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  throw new Error(label + " is still pending (" + txHash + "). Check wallet activity; do not submit again. Resume from the intent once it confirms.");
}
async function pbStarknetExecute(conn, calls, say, label) {
  say("Approve in your Starknet wallet: " + label + ".");
  let submitted;
  try { submitted = await conn.account.execute(calls); }
  catch (error) { throw new Error(pbHumanError(error)); }
  const txHash = (submitted && (submitted.transaction_hash || submitted.transactionHash)) || "";
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) throw new Error("Starknet wallet returned no transaction hash for " + label + ". Check wallet activity before retrying.");
  await pbWaitStarknet(conn.provider, txHash, say, label);
  return txHash;
}
async function pbStrk20Invoke(conn, actions, say, label) {
  if (typeof conn.account.strk20InvokeTransaction !== "function") {
    throw new Error("This Starknet wallet does not expose the STRK20 Wallet API. Update Ready/Xverse and reconnect. No funds were sent by this step.");
  }
  say("Approve in your Starknet wallet: " + label + ". Proving can take a while.");
  let submitted;
  try { submitted = await conn.account.strk20InvokeTransaction(actions); }
  catch (error) {
    if (!/NOT_REGISTERED|not registered/i.test(String((error && error.message) || error))) throw new Error(pbHumanError(error));
    say("Registering in the STRK20 pool first. Approve in your wallet.");
    await conn.account.strk20InvokeTransaction([{ type: "register" }]);
    say("Registered. Approve now: " + label + ".");
    try { submitted = await conn.account.strk20InvokeTransaction(actions); }
    catch (error2) { throw new Error(pbHumanError(error2)); }
  }
  const txHash = (submitted && (submitted.transaction_hash || submitted.transactionHash)) || "";
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) throw new Error("Starknet wallet returned no transaction hash for " + label + ". Check wallet activity before retrying.");
  await pbWaitStarknet(conn.provider, txHash, say, label);
  return txHash;
}
async function pbPublicUsdcBalance(conn, usdcAddress) {
  try {
    const result = await conn.provider.callContract({
      contractAddress: usdcAddress, entrypoint: "balance_of", calldata: [conn.account.address],
    });
    const parts = (result && (result.result || result)) || [];
    if (String(parts[0] || 0).length > 80 || String(parts[1] || 0).length > 80) return null;
    return BigInt(parts[0] || 0) + (BigInt(parts[1] || 0) << 128n);
  } catch { return null; }
}
async function pbRecordBurn(intentId, burnTxHash) {
  await fetchJson("/api/privacy-bridge/intents/" + encodeURIComponent(intentId) + "/burn", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ burn_tx_hash: burnTxHash }),
  });
}
async function pbComplete(intentId, claimTxHash) {
  return fetchJson("/api/privacy-bridge/intents/" + encodeURIComponent(intentId) + "/complete", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ claim_tx_hash: claimTxHash }),
  });
}
async function pbRunBridge(params, scope) {
  const say = (text) => setStatus(text, scope);
  // Exact decimal money only (no float path): at most 6 decimal places,
  // matching micro-USDC. The server plan remains authoritative.
  const checkAmountUsd = (value) => {
    if (!/^\d{1,12}(\.\d{1,6})?$/.test(String(value)) || Number(value) <= 0) {
      throw new Error("Amount must be an exact USDC amount with at most 6 decimal places.");
    }
  };
  if (params.resume_intent_id && String(params.resume_intent_id).length > 128) {
    throw new Error("Intent ID is too long.");
  }
  if (!params.resume_intent_id) checkAmountUsd(params.amount_usd);
  let intent, plan;
  if (params.resume_intent_id) {
    say("Loading intent " + params.resume_intent_id + " and checking its recorded burn...");
    const data = await fetchJson("/api/privacy-bridge/intents/" + encodeURIComponent(params.resume_intent_id), {});
    intent = data.intent;
    if (intent.status === "completed") {
      return "Privacy Bridge intent " + intent.intent_id + " is already completed. Claim tx: " + intent.claim_tx_hash +
        ". The attested message was claimed once; do not replay it.";
    }
    const planned = await fetchJson("/api/privacy-bridge/plan", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ direction: intent.direction, evm_chain: intent.evm_chain, amount_usd: intent.amount_usd }),
    });
    plan = planned.plan;
  } else {
    say("Creating the recovery intent before anything is signed...");
    const data = await fetchJson("/api/privacy-bridge/intents", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ direction: params.direction, evm_chain: params.evm_chain,
        amount_usd: params.amount_usd, idempotency_key: "web-pb-" + crypto.randomUUID() }),
    });
    intent = data.intent; plan = data.plan;
  }
  checkAmountUsd(plan.amount_usd);
  if (typeof plan.amount_micro_usdc === "number" && !Number.isSafeInteger(plan.amount_micro_usdc)) {
    throw new Error("Plan amount is not an exact integer. No funds moved.");
  }
  const amount = BigInt(plan.amount_micro_usdc);
  if (amount <= 0n) throw new Error("Plan amount must be positive. No funds moved.");
  const contracts = plan.contracts;
  pbCtx = {
    starknetLabel: plan.starknet_network_label ||
      (plan.is_mainnet ? "Starknet mainnet" : "Starknet Sepolia testnet"),
    isMainnet: !!plan.is_mainnet,
    poolFeeStrk: (plan.execution_descriptor && plan.execution_descriptor.pool_fee_strk) ||
      (plan.is_mainnet ? "4.5" : "2"),
  };
  const head = "Privacy Bridge intent " + intent.intent_id + ": " + plan.amount_usd + " USDC, " +
    plan.direction + ", " + plan.evm_chain + " <-> " + pbCtx.starknetLabel +
    (plan.is_mainnet ? " (mainnet, real USDC)" : " (testnet)") + ".\n";
  const linked = "\nHonest limit: these wallet legs are publicly linked (EVM address, Starknet address, amount, timing). " +
    "Only the STRK20 pool note is private; the upstream anonymizer engine is gated on GitHub Packages/prover/paymaster access.";

  if (plan.direction === "evm_to_pool") {
    if (!intent.burn_tx_hash) {
      const sn = await pbConnectStarknet(plan, scope, say);
      const evm = await pbConnectEvm(plan, scope, say);
      const balance = await pbEvmCall(evm.provider, contracts.evm_usdc,
        PB_SELECTORS.balanceOf + pbAddressWord(evm.account));
      if (balance < amount) throw new Error("Not enough USDC on " + plan.execution_descriptor.evm_chain_name +
        ": wallet holds " + balance + " micro-USDC, need " + amount + ". " + (plan.is_mainnet ? "Fund real USDC and retry. Intent " : "Fund testnet USDC and retry. Intent ") +
        intent.intent_id + " has no burn recorded, so retrying is safe.");
      const allowance = await pbEvmCall(evm.provider, contracts.evm_usdc,
        PB_SELECTORS.allowance + pbAddressWord(evm.account) + pbAddressWord(contracts.evm_token_messenger_v2));
      if (allowance < amount) {
        await pbEvmSend(evm.provider, evm.account, contracts.evm_usdc,
          PB_SELECTORS.approve + pbAddressWord(contracts.evm_token_messenger_v2) + pbWord(amount),
          scope, say, "approve " + plan.amount_usd + " USDC to Circle TokenMessengerV2");
      }
      const burnData = pbEncodeDepositForBurn({
        amountMicroUsdc: amount, destinationDomain: plan.starknet_cctp_domain,
        mintRecipient: sn.account.address, burnToken: contracts.evm_usdc,
        destinationCaller: "0x0", maxFee: 0,
        minFinalityThreshold: plan.execution_descriptor.cctp.min_finality_threshold,
      });
      const burnTx = await pbEvmSend(evm.provider, evm.account, contracts.evm_token_messenger_v2, burnData,
        scope, say, "burn " + plan.amount_usd + " USDC over CCTP V2 toward " + pbCtx.starknetLabel,
        async (hash) => { await pbRecordBurn(intent.intent_id, hash); intent.burn_tx_hash = hash; });
      say("Burn confirmed and recorded on intent " + intent.intent_id + " (" + burnTx + "). Polling Circle attestation...");
    }
    const attested = await pbPollAttestation(intent.intent_id, scope, say);
    if (attested.intent.status === "completed") return head + "Already completed. Claim tx: " + attested.intent.claim_tx_hash + linked;
    const sn = await pbConnectStarknet(plan, scope, say);
    const claimTx = await pbStarknetExecute(sn, [{
      contractAddress: contracts.starknet_message_transmitter, entrypoint: "receive_message",
      calldata: [...pbByteArrayCalldata(attested.attestation.message), ...pbByteArrayCalldata(attested.attestation.attestation)],
    }], say, "claim the CCTP mint on " + pbCtx.starknetLabel + " (receive_message)");
    await pbComplete(intent.intent_id, claimTx);
    let shieldLine;
    try {
      const shieldTx = await pbStrk20Invoke(sn,
        [{ type: "deposit", token: contracts.starknet_usdc, amount: pbFelt(amount) }],
        say, "shield " + plan.amount_usd + " USDC into the STRK20 pool");
      shieldLine = "Shielded into the STRK20 pool. Shield tx: " + shieldTx +
        ". The note matures after about 10 blocks; shielded balance can then fund Ownerz credits privately.";
    } catch (error) {
      shieldLine = "Mint claimed but shielding did not complete (" + pbHumanError(error) +
        "). Your USDC is public in your Starknet wallet; shield it manually in Ready (Privacy / shield). Nothing is lost.";
    }
    return head + "Burn tx: " + intent.burn_tx_hash + "\nMint claim tx: " + claimTx + "\n" + shieldLine + linked;
  }

  // pool_to_evm
  if (!intent.burn_tx_hash) {
    const sn = await pbConnectStarknet(plan, scope, say);
    let destination = (params.evm_address || "").trim();
    if (!destination) {
      const evm = await pbConnectEvm(plan, scope, say);
      destination = evm.account;
    }
    if (!/^0x[0-9a-fA-F]{40}$/.test(destination)) throw new Error("Destination EVM address is invalid.");
    const publicBalance = await pbPublicUsdcBalance(sn, contracts.starknet_usdc);
    const poolFee = await pbPoolFee(sn, plan);
    pbCtx.poolFeeStrk = poolFee.display;
    if (publicBalance === null || publicBalance < amount) {
      say("Unshielding " + plan.amount_usd + " USDC plus " + poolFee.display + " STRK pool fee. Ownerz does not read your shielded balance; your wallet checks internally when you sign.");
      await pbStrk20Invoke(sn,
        [{ type: "withdraw", token: contracts.starknet_usdc, amount: pbFelt(amount), recipient: sn.account.address }],
        say, "unshield " + plan.amount_usd + " USDC to your Starknet address (plus " + poolFee.display + " STRK pool fee)");
    } else {
      say("Public Starknet USDC already covers " + plan.amount_usd + " USDC, so the unshield step is skipped.");
    }
    const burnTx = await pbStarknetExecute(sn, [
      { contractAddress: contracts.starknet_usdc, entrypoint: "approve",
        calldata: [contracts.starknet_token_messenger_minter, ...pbU256(amount)] },
      { contractAddress: contracts.starknet_token_messenger_minter, entrypoint: "deposit_for_burn",
        calldata: [...pbU256(amount), String(plan.evm_cctp_domain), ...pbU256(BigInt(destination)),
          contracts.starknet_usdc, ...pbU256(0), ...pbU256(0),
          String(plan.execution_descriptor.cctp.min_finality_threshold)] },
    ], say, "approve and burn " + plan.amount_usd + " USDC over CCTP V2 toward " + destination);
    await pbRecordBurn(intent.intent_id, burnTx);
    intent.burn_tx_hash = burnTx;
    say("Burn confirmed and recorded on intent " + intent.intent_id + " (" + burnTx + "). Polling Circle attestation...");
  }
  const attested = await pbPollAttestation(intent.intent_id, scope, say);
  if (attested.intent.status === "completed") return head + "Already completed. Mint tx: " + attested.intent.claim_tx_hash + linked;
  const evm = await pbConnectEvm(plan, scope, say);
  const mintTx = await pbEvmSend(evm.provider, evm.account, contracts.evm_message_transmitter_v2,
    pbEncodeReceiveMessage(attested.attestation.message, attested.attestation.attestation),
    scope, say, "claim the CCTP mint on " + plan.execution_descriptor.evm_chain_name + " (receiveMessage)");
  await pbComplete(intent.intent_id, mintTx);
  return head + "Burn tx: " + intent.burn_tx_hash + "\nMint tx: " + mintTx +
    " (" + plan.execution_descriptor.evm_explorer_tx_url + mintTx + ")\nUSDC minted to the destination EVM wallet." + linked;
}


function ownerzIsMobileOrInAppBrowser() {
  var ua = navigator.userAgent || "";
  return /android|iphone|ipad|ipod|mobile/i.test(ua)
    || /argent|ready/i.test(ua)
    || Boolean(window.starknet_argentX || window.starknet_ready);
}
var ownerzDownloadUrls = [];
function ownerzShareFile(blob, name, url) {
  try {
    var file = new File([blob], name, { type: blob.type || "application/octet-stream" });
    if (!navigator.canShare || !navigator.canShare({ files: [file] }) || !navigator.share) return Promise.resolve(false);
    return navigator.share({ files: [file], title: name }).then(
      function () { return true; },
      function (err) {
        if (err && err.name === "AbortError") return true;
        return false;
      }
    );
  } catch (e) { return Promise.resolve(false); }
}
function ownerzPrepareDownload(blob, name, mount) {
  // Bounded, control-char-free filename: it lands in link text, the
  // download attribute, and the share sheet title.
  var safe = String(name || "ownerz-file")
    .replace(/[\u0000-\u001f\u007f]/g, "_")
    .replace(/[\\/:*?"<>|]/g, "_")
    .trim().slice(0, 180) || "ownerz-file";
  var url = URL.createObjectURL(blob);
  ownerzDownloadUrls.push(url);
  while (ownerzDownloadUrls.length > 4) {
    // let, not var: each delayed revoke must capture its own URL.
    let old = ownerzDownloadUrls.shift();
    setTimeout(function () { URL.revokeObjectURL(old); }, 60000);
  }
  var link = document.createElement("a");
  link.href = url;
  link.download = safe;
  link.target = "_blank";
  link.rel = "noopener";
  link.className = "ownerz-save-link";
  link.textContent = "Save file: " + safe;
  link.style.cssText = "display:inline-block;margin:10px 0;padding:12px 18px;border:1px solid currentColor;border-radius:2px;font-weight:700;text-decoration:none";
  link.addEventListener("click", function (event) {
    if (!ownerzIsMobileOrInAppBrowser()) return;
    event.preventDefault();
    ownerzShareFile(blob, safe, url).then(function (shared) {
      if (!shared) window.open(url, "_blank", "noopener");
    });
  });
  if (mount) {
    var prev = mount.querySelector(".ownerz-save-link");
    if (prev) prev.remove();
    mount.appendChild(link);
  } else {
    // Bounded like the blob URLs above: no unbounded pile of save links
    // (older ones point at revoked URLs anyway).
    if (typeof document.body.querySelectorAll === "function") {
      var existing = document.body.querySelectorAll(".ownerz-save-link");
      for (var i = 0; i + 4 <= existing.length; i++) existing[i].remove();
    }
    document.body.appendChild(link);
  }
  return { link: link, url: url, name: safe, mobile: ownerzIsMobileOrInAppBrowser() };
}
function ownerzSaveBlob(blob, name, mount) {
  var prepared = ownerzPrepareDownload(blob, name, mount);
  if (!prepared.mobile) {
    prepared.link.click();
  } else {
    ownerzShareFile(blob, prepared.name, prepared.url);
  }
  return prepared;
}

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
const AGENT_PROVIDERS = [{"id":"lumo","label":"Proton Lumo","recommended":true,"privacy_tier":"recommended_private","adapter":"openai_compatible","transport":"thin_proxy","transport_note":"Proton guidance is server-only; CORS not offered for third-party origins.","auth_header":"bearer","base_url":"https://lumo-api.proton.me/v1","key_url":"https://proton.me/lumo/api","model_discovery":false,"models":[{"id":"lumo-lite","label":"Lumo Lite","tool_calling":true,"input_usd_per_1m":0.25,"output_usd_per_1m":1},{"id":"lumo-max","label":"Lumo Max","tool_calling":true,"input_usd_per_1m":1.5,"output_usd_per_1m":5}]},{"id":"openrouter","label":"OpenRouter","recommended":false,"privacy_tier":"external_processor","adapter":"openai_compatible","transport":"direct_browser","transport_note":"CORS enabled for browser calls.","auth_header":"bearer","base_url":"https://openrouter.ai/api/v1","key_url":"https://openrouter.ai/settings/keys","model_discovery":true,"models":[{"id":"openrouter/auto","label":"Auto Router (tool support varies)","tool_calling":null,"input_usd_per_1m":null,"output_usd_per_1m":null},{"id":"~anthropic/claude-sonnet-latest","label":"Claude Sonnet (latest)","tool_calling":true,"input_usd_per_1m":null,"output_usd_per_1m":null},{"id":"~openai/gpt-latest","label":"GPT (latest)","tool_calling":true,"input_usd_per_1m":null,"output_usd_per_1m":null},{"id":"~google/gemini-flash-latest","label":"Gemini Flash (latest)","tool_calling":true,"input_usd_per_1m":null,"output_usd_per_1m":null}]},{"id":"openai","label":"OpenAI","recommended":false,"privacy_tier":"external_processor","adapter":"openai_compatible","transport":"direct_browser","transport_note":"CORS permissive (undocumented); SDK browser gate is about shipped keys, not BYOK.","auth_header":"bearer","base_url":"https://api.openai.com/v1","key_url":"https://platform.openai.com/api-keys","model_discovery":true,"models":[{"id":"gpt-4.1-mini","label":"GPT-4.1 mini","tool_calling":true,"input_usd_per_1m":null,"output_usd_per_1m":null},{"id":"gpt-4.1","label":"GPT-4.1","tool_calling":true,"input_usd_per_1m":null,"output_usd_per_1m":null}]},{"id":"anthropic","label":"Anthropic Claude","recommended":false,"privacy_tier":"external_processor","adapter":"anthropic_messages","transport":"direct_browser","transport_note":"CORS with anthropic-dangerous-direct-browser-access header (documented BYOK path).","auth_header":"x-api-key","base_url":"https://api.anthropic.com/v1","key_url":"https://console.anthropic.com/settings/keys","model_discovery":true,"models":[{"id":"claude-sonnet-4-5","label":"Claude Sonnet 4.5","tool_calling":true,"input_usd_per_1m":null,"output_usd_per_1m":null},{"id":"claude-haiku-4-5","label":"Claude Haiku 4.5","tool_calling":true,"input_usd_per_1m":null,"output_usd_per_1m":null}]},{"id":"gemini","label":"Google Gemini","recommended":false,"privacy_tier":"external_processor","adapter":"gemini_generate_content","transport":"direct_browser","transport_note":"CORS echoes origin; x-goog-api-key header allowlisted.","auth_header":"x-goog-api-key","base_url":"https://generativelanguage.googleapis.com/v1beta","key_url":"https://aistudio.google.com/apikey","model_discovery":true,"models":[{"id":"gemini-2.5-flash","label":"Gemini 2.5 Flash","tool_calling":true,"input_usd_per_1m":null,"output_usd_per_1m":null},{"id":"gemini-2.5-pro","label":"Gemini 2.5 Pro","tool_calling":true,"input_usd_per_1m":null,"output_usd_per_1m":null}]},{"id":"xiaomi","label":"Xiaomi MiMo","recommended":false,"privacy_tier":"external_processor","adapter":"openai_compatible","transport":"thin_proxy","transport_note":"CORS unverified on the official endpoint; thin proxy until proven direct.","auth_header":"api-key","base_url":"https://api.xiaomimimo.com/v1","key_url":"https://mimo.mi.com/platform/console/api-keys","model_discovery":true,"models":[{"id":"mimo-v2.5-pro","label":"MiMo V2.5 Pro","tool_calling":true,"input_usd_per_1m":null,"output_usd_per_1m":null},{"id":"mimo-v2.5","label":"MiMo V2.5","tool_calling":true,"input_usd_per_1m":null,"output_usd_per_1m":null}]},{"id":"groq","label":"Groq","recommended":false,"privacy_tier":"external_processor","adapter":"openai_compatible","transport":"direct_browser","transport_note":"CORS wildcard measured on api.groq.com.","auth_header":"bearer","base_url":"https://api.groq.com/openai/v1","key_url":"https://console.groq.com/keys","model_discovery":true,"models":[{"id":"llama-3.3-70b-versatile","label":"Llama 3.3 70B Versatile","tool_calling":true,"input_usd_per_1m":null,"output_usd_per_1m":null},{"id":"openai/gpt-oss-120b","label":"GPT-OSS 120B","tool_calling":true,"input_usd_per_1m":null,"output_usd_per_1m":null}]},{"id":"deepseek","label":"DeepSeek","recommended":false,"privacy_tier":"external_processor","adapter":"openai_compatible","transport":"direct_browser","transport_note":"CORS echoes origin (measured).","auth_header":"bearer","base_url":"https://api.deepseek.com","key_url":"https://platform.deepseek.com/api_keys","model_discovery":true,"models":[{"id":"deepseek-chat","label":"DeepSeek Chat","tool_calling":true,"input_usd_per_1m":null,"output_usd_per_1m":null},{"id":"deepseek-reasoner","label":"DeepSeek Reasoner (tools unknown)","tool_calling":null,"input_usd_per_1m":null,"output_usd_per_1m":null}]},{"id":"mistral","label":"Mistral","recommended":false,"privacy_tier":"external_processor","adapter":"openai_compatible","transport":"direct_browser","transport_note":"CORS wildcard (measured).","auth_header":"bearer","base_url":"https://api.mistral.ai/v1","key_url":"https://console.mistral.ai/api-keys","model_discovery":true,"models":[{"id":"mistral-large-latest","label":"Mistral Large (latest)","tool_calling":true,"input_usd_per_1m":null,"output_usd_per_1m":null},{"id":"mistral-small-latest","label":"Mistral Small (latest)","tool_calling":true,"input_usd_per_1m":null,"output_usd_per_1m":null}]},{"id":"xai","label":"xAI","recommended":false,"privacy_tier":"external_processor","adapter":"openai_compatible","transport":"direct_browser","transport_note":"CORS wildcard (measured).","auth_header":"bearer","base_url":"https://api.x.ai/v1","key_url":"https://console.x.ai","model_discovery":true,"models":[{"id":"grok-4","label":"Grok 4","tool_calling":true,"input_usd_per_1m":null,"output_usd_per_1m":null},{"id":"grok-3-mini","label":"Grok 3 mini","tool_calling":true,"input_usd_per_1m":null,"output_usd_per_1m":null}]}];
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
    .replace(/(Bearer|Basic)s+["']?[A-Za-z0-9._~+/=-]{8,}["']?/gi, "$1 [redacted]")
    .replace(/("(?:lumo_api_key|api_key|access_token|refresh_token|authorization|client_secret|password)"s*:s*")[^"]*(")/gi, "$1[redacted]$2")
    .replace(/(lumo_api_key|provider_api_key|api_key|access_token|refresh_token|client_secret|password)=[^s&"']+/gi, "$1=[redacted]");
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
  if (value && (value.length > 512 || /[s\u0000-\u001f\u007f]/.test(value))) {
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
  agentBubble("assistant", "Hi — I'm your private agent. Talk to me here like a normal chat; I answer right here.\n\nOwnerz tools are preconnected: I can search the catalog for free, and run hosted tools only under the credit cap in Parameters.\n\nTo start, paste your Lumo API key in Parameters (this tab's memory only, never stored or logged; you pay Proton per token), connect your wallet, and send a message.");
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
    const system = wire.filter((m) => m.role === "system").map((m) => m.content).join("\n");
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
    const system = wire.filter((m) => m.role === "system").map((m) => m.content).join("\n");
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
    content: "You are the Ownerz Private Agent, chatting with the user.\nOwnerz tools are preconnected: search the catalog freely; run hosted tools only when useful and within the credit cap.\nBe concise and direct. Never ask for passwords, private keys, viewing keys, or API keys.\nYou have no shell, file-write, or arbitrary-network tool.",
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
      || typeof payload.api_key !== "string" || payload.api_key.length > 512 || /s/.test(payload.api_key)) {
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
