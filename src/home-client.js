// Home client: served from KV as /assets/home.js so the Worker
// bundle stays deployable. Upload to KV key ownerz-home-v1.js
// before deploying a page that references it. Exact former inline
// order: turnstile/wallet client, bramble client, ready-mobile
// client, wallet/payment client.
let turnstileToken = "";
let turnstileIssuedAt = 0;
let turnstileWaiters = [];
function settleTurnstileWaiters(error) { const waiters = turnstileWaiters; turnstileWaiters = []; for (const waiter of waiters) error ? waiter.reject(error) : waiter.resolve(turnstileToken); }
window.ownerzTurnstile = (token) => { if (typeof token !== "string" || !token || token.length > 4096) { turnstileToken = ""; turnstileIssuedAt = 0; settleTurnstileWaiters(new Error("Turnstile returned an invalid token. Reload the page, complete the captcha, then retry.")); return; } turnstileToken = token; turnstileIssuedAt = Date.now(); settleTurnstileWaiters(); };
window.ownerzTurnstileExpired = () => { turnstileToken = ""; turnstileIssuedAt = 0; };
window.ownerzTurnstileError = () => { turnstileToken = ""; turnstileIssuedAt = 0; settleTurnstileWaiters(new Error("Turnstile could not load. Reload the page, complete the captcha, then retry.")); };
async function freshTurnstileToken() {
  if (!document.querySelector(".cf-turnstile")) return "";
  if (turnstileToken && Date.now() - turnstileIssuedAt < 240000) { const token = turnstileToken; turnstileToken = ""; turnstileIssuedAt = 0; return token; }
  if (window.turnstile?.reset) window.turnstile.reset();
  turnstileToken = ""; turnstileIssuedAt = 0;
  const token = await Promise.race([
    new Promise((resolve, reject) => turnstileWaiters.push({ resolve, reject })),
    new Promise((_, reject) => setTimeout(() => reject(new Error("Complete the Turnstile captcha above, then click Connect again.")), 30000))
  ]);
  turnstileToken = ""; turnstileIssuedAt = 0;
  return token;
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

const button = document.querySelector("#connect");
const trialButton = document.querySelector("#trial");
const disconnectButton = document.querySelector("#disconnect");
const walletSelect = document.querySelector("#walletSelect");
const status = document.querySelector("#status");
let sessionActive = false;
let sessionWallet = "";
let connectedAccount = null;
let wallets = [];
let flowBusy = false;
let flowStep = "idle";
const diagnostics = [];
function diag(step, detail = "") { flowStep = step; const line = (new Date().toISOString() + " " + step + (detail ? " " + detail : "")).slice(0, 512); diagnostics.push(line); if (diagnostics.length > 40) diagnostics.shift(); const box = document.querySelector("#walletDiagnosticsBox"); const pre = document.querySelector("#walletDiagnostics"); if (box && pre) { box.hidden = false; pre.textContent = diagnostics.join("\\n"); } console.info("[Ownerz wallet]", line); }
function setFlowStatus(step, message) { diag(step); status.textContent = message; }
function withTimeout(promise, ms, message) { return Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(message)), ms))]); }
async function fetchJson(url, options, timeoutMs = 30000) { const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), timeoutMs); try { const response = await fetch(url, { ...options, headers: { "x-ownerz-csrf": "1", ...(options?.headers || {}) }, signal: controller.signal }); let data = {}; try { if (response.body?.getReader) { const reader = response.body.getReader(); const chunks = []; let total = 0; for (;;) { const { done, value } = await reader.read(); if (done) break; total += value.length; if (total > 1048576) { await reader.cancel().catch(() => {}); throw new Error("Ownerz server response was too large. Retry; do not sign again until the status updates."); } chunks.push(value); } const merged = new Uint8Array(total); let offset = 0; for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.length; } data = JSON.parse(new TextDecoder().decode(merged) || "{}"); } else data = await response.json(); } catch (error) { if (error?.name === "AbortError" || /too large/.test(String(error?.message || ""))) throw error; data = {}; } return { response, data }; } catch (error) { if (error?.name === "AbortError") throw new Error("Ownerz server timed out at " + url + ". Retry; do not sign again until the status updates."); throw error; } finally { clearTimeout(timer); } }
function errorText(error) { return String(error?.message || error?.error?.message || error || "Unknown wallet error").slice(0, 1000); }
function signatureShape(value) { if (Array.isArray(value)) return "array:" + value.length; if (value && typeof value === "object") return "keys:" + Object.keys(value).sort().slice(0, 16).join(",").slice(0, 256); return typeof value; }
function feltToHexClient(value) { let parsed; if (typeof value === "bigint") parsed = value; else if (typeof value === "number") { if (!Number.isSafeInteger(value)) throw new Error("unsafe"); parsed = BigInt(value); } else { const text = String(value).trim(); if (text.length > 80) throw new Error("felt too long"); if (/^0x[0-9a-f]+$/i.test(text)) parsed = BigInt(text); else if (/^[0-9]+$/.test(text)) parsed = BigInt(text); else throw new Error("not felt"); } const prime = (1n << 251n) + 17n * (1n << 192n) + 1n; if (parsed < 0n || parsed >= prime) throw new Error("range"); return "0x" + parsed.toString(16); }
function normalizeSignatureClient(input) { let value = input; for (let depth = 0; depth < 4; depth++) { if (Array.isArray(value)) break; if (value && typeof value === "object") { if ("signature" in value) { value = value.signature; continue; } if ("result" in value) { value = value.result; continue; } if ("r" in value && "s" in value) { value = [value.r, value.s]; break; } const keys = Object.keys(value); if (keys.length && keys.length <= 32 && keys.every((key) => /^[0-9]+$/.test(key))) { value = keys.sort((a, b) => Number(a) - Number(b)).map((key) => value[key]); break; } } break; } if (!Array.isArray(value) || !value.length || value.length > 32) throw new Error("Ready returned an empty or unsupported signature. Retry and approve the Ownerz challenge signing request."); if (value.some((part) => Array.isArray(part) && part.length > 32)) throw new Error("Ready returned an empty or unsupported signature. Retry and approve the Ownerz challenge signing request."); const parts = value.flatMap((part) => Array.isArray(part) ? part.map(feltToHexClient) : [feltToHexClient(part)]); if (!parts.length || parts.length > 32) throw new Error("Ready returned an empty or unsupported signature. Retry and approve the Ownerz challenge signing request."); return parts; }
function problem(data, fallback) { return data.detail || data.title || data.error?.message || fallback; }
// The persistent session is an httpOnly cookie (sign once, 7-day sliding
// expiry). The API key is shown once for MCP use and never persisted here;
// only the public wallet address is cached for balance preflight.
// Browser auth is cookie-only: no API-key plaintext is retained or
// replayed as a Bearer token on this page. Legacy builds stored a key in
// sessionStorage; drop it on sight and never restore it.
try { sessionStorage.removeItem("ownerz_session_key"); } catch {}
function clearSessionKey() { sessionActive = false; sessionWallet = ""; try { sessionStorage.removeItem("ownerz_session_key"); localStorage.removeItem("ownerz_wallet_address"); } catch {} }
// Cookie-only browser auth: no API key is ever retained on this page,
  // so there is never a bearer key to replay.
  function authKey() { return ""; }
  function authHeaders(extra) { return { ...(extra || {}) }; }
function sameWallet(a, b) { try { return Boolean(a && b) && BigInt(a) === BigInt(b); } catch { return false; } }
function showSession(data, label) {
  sessionActive = true;
  document.querySelector("#keyBox").hidden = false;
  disconnectButton.hidden = false; trialButton.disabled = false;
  const bal = data.balance_credits ?? data.credits; status.textContent = label + (bal != null ? " Balance: " + bal + " credits." : ""); if (bal != null) document.querySelector("#balanceLabel").textContent = "Balance (" + ownerzNetLabel() + "): " + bal + " credits";
  window.dispatchEvent(new Event("ownerz:session"));
  refreshUsdcPreflight();
}
function showTrialKeyOnce(data, label) {
  // The trial plaintext exists only in this response and the one-time
  // popup; it is never retained for Bearer replay on this page.
  if (data.api_key && typeof window.ownerzShowApiKeyOnce === "function") {
    window.ownerzShowApiKeyOnce(data.api_key, label);
  }
  showSession(data, label);
}
let walletModules = null;
let walletStore = null;
let detectionStartedAt = Date.now();
function walletKey(wallet) { const text = String(wallet?.name || wallet?.id || "").slice(0, 128).toLowerCase(); return text.includes("bramble") ? "bramble" : text; }
function renderWallets(found) {
  const byKey = new Map();
  for (const wallet of (Array.isArray(found) ? found.slice(0, 32) : [])) { const key = walletKey(wallet); if (key && !byKey.has(key)) byKey.set(key, wallet); }
  const previous = wallets[Number(walletSelect.value || 0)];
  wallets = [...ownerzSortWallets([...byKey.values()]), ownerzReadyMobileEntry()];
  walletSelect.innerHTML = "";
  wallets.forEach((wallet, index) => {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = String(wallet.name || wallet.id || ("Wallet " + (index + 1))).slice(0, 128);
    walletSelect.append(option);
  });
  if (previous) { const index = wallets.findIndex((wallet) => walletKey(wallet) === walletKey(previous)); if (index >= 0) walletSelect.value = String(index); }
  if (!flowBusy) { button.disabled = false; button.textContent = sessionActive ? "Wallet session active" : "Connect selected wallet"; }
  if (!flowBusy && !sessionActive) status.textContent = "Detected: " + wallets.map((wallet) => String(wallet.name || wallet.id || "Wallet").slice(0, 64)).join(", ") + ". Click Connect, approve connection, then sign once; your session then lasts 7 days.";
}
async function loadWalletModules() {
  if (walletModules) return walletModules;
  const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error("Wallet modules timed out")), 15000));
  walletModules = await Promise.race([import("/assets/wallet.js?v=0.32.1"), timeout]);
  return walletModules;
}
const injectedWalletCache = new Map();
function directInjectedWallets(InjectedWallet) {
  const found = [];
  const fallbackIcon = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";
  for (const key of Object.getOwnPropertyNames(window)) {
    if (found.length >= 32) break;
    if (!key.startsWith("starknet")) continue;
    const provider = window[key];
    if (!provider || typeof provider !== "object" || typeof provider.request !== "function") continue;
    if (injectedWalletCache.has(key)) { found.push(injectedWalletCache.get(key)); continue; }
    try {
      const bramble = ownerzIsBramble(key, provider) ? ownerzWrapBrambleProvider(provider) : null;
      const wrapped = new InjectedWallet({
        id: bramble ? "bramble" : String(provider.id || key.replace(/^starknet_?/, "") || key).slice(0, 128),
        name: ownerzWalletDisplayName(key, provider),
        version: typeof provider.version === "string" && provider.version.length <= 32 ? provider.version : "1.0.0",
        icon: typeof provider.icon === "string" && provider.icon.length <= 65536 && provider.icon.startsWith("data:image/") ? provider.icon : fallbackIcon,
        request: bramble ? bramble.request : provider.request.bind(provider),
        on: typeof provider.on === "function" ? provider.on.bind(provider) : () => {},
        off: typeof provider.off === "function" ? provider.off.bind(provider) : () => {}
      });
      wrapped.__ownerzRaw = provider;
      if (bramble) wrapped.__ownerzBramble = true;
      injectedWalletCache.set(key, wrapped);
      found.push(wrapped);
    } catch {}
  }
  return found;
}
async function refreshWallets() {
  try {
    const walletModule = await loadWalletModules(); const discovery = walletModule; const standard = walletModule;
    if (!walletStore) {
      walletStore = discovery.createStore();
      walletStore.subscribe((found) => renderWallets([...found, ...directInjectedWallets(standard.StarknetInjectedWallet)]));
    }
    walletStore._refreshInjectedWallets?.();
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    renderWallets([...walletStore.getWallets(), ...directInjectedWallets(standard.StarknetInjectedWallet)]);
  } catch (error) {
    renderWallets([]);
    if (Date.now() - detectionStartedAt > 15000) status.textContent = "Wallet detection could not load. Check connection/extensions, then retry. " + (error.message || "");
  }
}
detectionStartedAt = Date.now();
refreshWallets();
const detectionPoll = setInterval(() => { refreshWallets(); if (wallets.length > 1 || Date.now() - detectionStartedAt > 30000) clearInterval(detectionPoll); }, 700);
window.addEventListener("wallet-standard:register-wallet", () => setTimeout(refreshWallets, 50));
window.addEventListener("starknet#initialized", () => setTimeout(refreshWallets, 50));
window.addEventListener("eip6963:announceProvider", () => setTimeout(refreshWallets, 50));
window.addEventListener("focus", refreshWallets);

async function connectResilient(wallet, starknet, provider) {
  const raw = wallet.__ownerzRaw || null;
  const addressSeen = () => wallet.accounts?.[0]?.address || raw?.selectedAddress || raw?.account?.address || raw?.address || "";
  let standardError = null;
  const standard = starknet.WalletAccountV6.connect(provider, wallet);
  standard.catch((error) => { standardError = error; });
  const startedAt = Date.now();
  const deadline = startedAt + 90000;
  let silentProbeAt = startedAt + 8000;
  let lastDiagAt = 0;
  while (Date.now() < deadline) {
    const address = addressSeen();
    if (address) {
      diag("connect_address_seen", String(address).slice(0, 10) + "...");
      const account = await Promise.race([
        standard.catch(() => null),
        new Promise((resolve) => setTimeout(() => resolve(null), 1500))
      ]);
      if (account?.address) return account;
      diag("connect_constructed_from_address", "standard connect still pending; using approved address");
      return new starknet.WalletAccountV6({ provider, walletProvider: wallet, address });
    }
    if (standardError) throw standardError;
    if (silentProbeAt && Date.now() >= silentProbeAt) {
      silentProbeAt = 0;
      diag("connect_silent_probe");
      const request = raw?.request?.bind(raw) || wallet.features?.["starknet:walletApi"]?.request?.bind(wallet.features["starknet:walletApi"]);
      if (request) {
        request({ type: "wallet_requestAccounts", params: { silent_mode: true } })
          .then((accounts) => { const first = Array.isArray(accounts) ? accounts[0] : null; if (first && raw && !raw.selectedAddress) raw.selectedAddress = first; })
          .catch((error) => diag("connect_silent_probe_failed", errorText(error)));
      }
    }
    if (Date.now() - lastDiagAt > 10000) {
      lastDiagAt = Date.now();
      diag("connect_waiting_approval", Math.round((Date.now() - startedAt) / 1000) + "s");
      status.textContent = "Step 2/5: waiting for Ready. If you already approved the connection, keep this tab open: Ownerz is polling for the approved account and will continue automatically.";
    }
    const winner = await Promise.race([
      standard.then((account) => ({ account })).catch((error) => ({ error })),
      new Promise((resolve) => setTimeout(() => resolve(null), 500))
    ]);
    if (winner?.account?.address) return winner.account;
    if (winner?.error) throw winner.error;
    if (winner?.account && !winner.account.address && !addressSeen()) {
      throw new Error("Ready returned no account. Allow this site in Ready, select an account, then retry Connect.");
    }
  }
  throw new Error("Wallet connection timed out after approval wait. Unlock Ready, check the site is allowed, then retry Connect.");
}
let trialClaimed = false;
function refreshTrialButton() {
  const mainnet = (() => { try { return localStorage.getItem("ownerz_network_view") === "mainnet"; } catch { return false; } })();
  if (trialClaimed) { trialButton.disabled = true; trialButton.textContent = mainnet ? "Trial claimed (mainnet)" : "Trial claimed (Sepolia)"; return; }
  trialButton.disabled = false;
  trialButton.textContent = sessionActive ? (mainnet ? "Claim 25 trial credits (mainnet, 30 days)" : "Claim 25 trial credits (Sepolia)") : "Claim trial after wallet";
  trialButton.title = mainnet ? "25 trial credits, mainnet, once per wallet, expiring 30 days after the grant." : "25 trial credits, Sepolia, once.";
}
trialButton.addEventListener("click", async () => {
  if (trialClaimed) { status.textContent = "Trial already claimed for this wallet account on the selected network."; return; }
  trialButton.disabled = true;
  try {
    if (!sessionActive) { status.textContent = "Connect and verify your Starknet wallet first, then claim the trial."; return; } status.textContent = "Claiming one-time trial for this wallet account...";
    const token = await freshTurnstileToken();
    const { response, data } = await fetchJson("/api/trial-key", { method: "POST", headers: authHeaders({ "content-type": "application/json" }), body: JSON.stringify({ turnstile_token: token }) });
    if (!response.ok) throw new Error(problem(data, "Trial key failed"));
    trialClaimed = true; trialButton.disabled = true; trialButton.textContent = ownerzNetView() === "mainnet" ? "Trial claimed (mainnet)" : "Trial claimed (Sepolia)";
    if (data.api_key) showTrialKeyOnce(data, "Trial claimed for this wallet account. Copy the trial key from the popup now."); else status.textContent = "Trial already claimed for this wallet account. Balance: " + data.balance_credits + " credits.";
  } catch (error) { status.textContent = error.message || String(error); }
  finally { refreshTrialButton(); }
});
function ownerzNetView(){try{return localStorage.getItem('ownerz_network_view')==='mainnet'?'mainnet':'sepolia'}catch(e){return 'sepolia'}}
function ownerzNet(){return ownerzNetView()==='mainnet'?'starknet-mainnet':'starknet-sepolia'}
function ownerzChainHex(){return ownerzNetView()==='mainnet'?'0x534e5f4d41494e':'0x534e5f5345504f4c4941'}
function ownerzChainName(){return ownerzNetView()==='mainnet'?'SN_MAIN':'SN_SEPOLIA'}
function ownerzRpc(){return ownerzNetView()==='mainnet'?'https://starknet-rpc.publicnode.com':'https://starknet-sepolia-rpc.publicnode.com'}
function ownerzNetLabel(){return ownerzNetView()==='mainnet'?'Starknet mainnet':'Starknet Sepolia testnet'}
function ownerzShieldPhrase(){return ownerzNetView()==='mainnet'?'on Starknet mainnet':'Sepolia'}
let creditsLabelSeq = 0;
async function refreshCreditsLabel() {
  const label = document.querySelector("#balanceLabel"); if (!label) return;
  const seq = ++creditsLabelSeq; const net = ownerzNet();
  try {
    const { response, data } = await fetchJson("/api/session", { cache: "no-store" });
    if (seq !== creditsLabelSeq || net !== ownerzNet()) return;
    if (!response.ok || !data.authenticated) { label.textContent = ""; return; }
    const bal = data.balances?.[net]?.available_credits ?? (data.network === net ? data.available_credits : null);
    label.textContent = bal != null ? "Balance (" + ownerzNetLabel() + "): " + bal + " credits" : "";
  } catch { if (seq === creditsLabelSeq) label.textContent = ""; }
}
window.addEventListener("ownerz:network", refreshCreditsLabel);
window.addEventListener("ownerz:session", refreshCreditsLabel);
window.addEventListener("ownerz:balance", refreshCreditsLabel);
async function verifyWalletFlow(options) {
  const forceSign = Boolean(options?.forceSign);
  if (flowBusy) { status.textContent = "Wallet flow already in progress (" + flowStep + "). Check Ready for a pending approval; do not click again."; return; }
  flowBusy = true; button.disabled = true; button.textContent = "Wallet flow in progress...";
  try {
    const captchaOn = Boolean(document.querySelector(".cf-turnstile"));
    const totalSteps = captchaOn ? 5 : 4;
    const stepNo = (n) => "Step " + (captchaOn ? n + 1 : n) + "/" + totalSteps;
    let token = "";
    if (captchaOn) {
      setFlowStatus("captcha", stepNo(0) + ": checking captcha before opening Ready...");
      token = await freshTurnstileToken();
      diag("captcha_ready");
    }
    await refreshWallets();
    let wallet = wallets[Number(walletSelect.value || 0)];
    if (!wallet) throw new Error("No wallet selected. Unlock Ready, allow this site in the extension, wait for Detected: Ready, then retry.");
    const starknet = await loadWalletModules();
    if (wallet.__ownerzMobileEntry) {
      setFlowStatus("ready_mobile_connect", stepNo(1) + ": linking Ready mobile in-app browser.");
      wallet = await ownerzConnectReadyMobile(starknet, (text) => { status.textContent = text; });
      diag("ready_mobile_connected", wallet.__ownerzAddress || "");
    }
    window.__ownerzConnectedWallet = wallet;
    let account = connectedAccount;
    if (!account?.address) {
      setFlowStatus("connect_approval", stepNo(1) + ": approve the connection in " + (wallet.name || "your wallet") + ". This approval only connects the site.");
      const provider = new starknet.RpcProvider({ nodeUrl: ownerzRpc() });
      account = await connectResilient(wallet, starknet, provider);
      connectedAccount = account; window.__ownerzConnectedAccount = account;
    } else diag("already_connected", account.address);
    if (!account?.address) throw new Error("Wallet connected without an address. In Ready, allow this site and select an account, then retry.");
    diag("connected", account.address);
    if (!forceSign) {
      // Persistent session: same wallet + live cookie = no signature.
      const { response: sessResponse, data: sess } = await fetchJson("/api/session", {});
      if (sessResponse.ok && sess.authenticated && sameWallet(sess.wallet_address, account.address) && (sess.network||'starknet-sepolia')===ownerzNet()) {
        sessionActive = true; sessionWallet = sess.wallet_address;
        try { localStorage.setItem("ownerz_wallet_address", account.address); } catch {}
        diag("session_restored_no_sign");
        document.querySelector("#keyBox").hidden = false;
        disconnectButton.hidden = false; trialButton.disabled = false;
        if (sess.balance_credits != null) document.querySelector("#balanceLabel").textContent = "Balance (" + ownerzNetLabel() + "): " + sess.balance_credits + " credits";
        status.textContent = "Connected " + account.address.slice(0, 10) + "… · " + sess.balance_credits + " credits. Session restored, no signature needed.";
        window.dispatchEvent(new Event("ownerz:session")); refreshUsdcPreflight();
        return;
      }
    }
    setFlowStatus("chain_check", stepNo(2) + ": connected " + account.address.slice(0, 10) + "... Checking " + ownerzChainName() + "...");
    try {
      const request = wallet.features?.["starknet:walletApi"]?.request?.bind(wallet.features["starknet:walletApi"]);
      if (request) {
        let chainId = await withTimeout(request({ type: "wallet_requestChainId" }), 8000, "Wallet chain check timed out.");
        diag("chain", String(chainId));
        const sepolia = ownerzChainHex();
        if (String(chainId).toLowerCase() !== sepolia && String(chainId) !== ownerzChainName()) {
          setFlowStatus("chain_switch", stepNo(2) + ": approve switching Ready to " + ownerzChainName() + ".");
          await withTimeout(request({ type: "wallet_switchStarknetChain", params: { chainId: sepolia } }), 120000, "Network switch timed out. Switch Ready to " + ownerzChainName() + " manually, then retry.");
          chainId = await request({ type: "wallet_requestChainId" });
          if (String(chainId).toLowerCase() !== sepolia && String(chainId) !== ownerzChainName()) throw new Error("Ready is not on " + ownerzChainName() + ". Switch network in Ready, then retry.");
        }
      }
    } catch (error) { if (/not on SN_/.test(errorText(error))) throw error; diag("chain_check_skipped", errorText(error)); }
    setFlowStatus("challenge", stepNo(3) + ": requesting a five-minute Ownerz challenge...");
    const { response: challengeResponse, data: challenge } = await fetchJson("/api/wallet/challenge", {
      method: "POST", headers: {"content-type":"application/json"},
      body: JSON.stringify({ wallet_address: account.address, network: ownerzNet(), turnstile_token: token })
    });
    if (!challengeResponse.ok) throw new Error(problem(challenge, "Challenge failed") + (captchaOn ? " Complete a fresh captcha and retry." : ""));
    diag("challenge_ready", challenge.challenge_id || "");
    setFlowStatus("sign_approval", stepNo(4) + ": now sign the Ownerz challenge in Ready. This second approval proves ownership and does not move funds.");
    const rawSignature = await withTimeout(account.signMessage(challenge.typed_data), 120000, "Signature timed out. Check Ready for the pending Ownerz challenge; if none, retry Connect.");
    diag("signed_shape", signatureShape(rawSignature));
    const signature = normalizeSignatureClient(rawSignature);
    diag("signed", "parts=" + signature.length);
    setFlowStatus("verify", "Signature received. Verifying with Ownerz...");
    const { response: verifyResponse, data: issued } = await fetchJson("/api/wallet/verify", {
      method: "POST", headers: {"content-type":"application/json"},
      body: JSON.stringify({ challenge_id: challenge.challenge_id, wallet_address: account.address, signature })
    });
    if (!verifyResponse.ok) throw new Error(problem(issued, "Verification failed"));
    diag("verified");
    sessionWallet = account.address;
    try { localStorage.setItem("ownerz_wallet_address", account.address); } catch {}
    showSession(issued, "Wallet verified. 7-day session saved. Sign-in created no API key.");
    window.dispatchEvent(new Event("ownerz:session"));
    if (returnToPath()) status.textContent += " Use the Return to the app link above when you are done here; the session is shared.";
  } catch (error) {
    const message = errorText(error);
    diag("error", flowStep + ": " + message);
    status.textContent = "Wallet flow stopped at " + flowStep + ": " + message + " Retry with Connect; diagnostics below are safe to copy.";
    if (window.turnstile?.reset) window.turnstile.reset();
    throw error;
  } finally {
    flowBusy = false; button.disabled = false;
    button.textContent = sessionActive ? "Wallet session active" : "Connect selected wallet";
  }
}
window.ownerzStepUp = () => verifyWalletFlow({ forceSign: true });
button.addEventListener("click", () => verifyWalletFlow().catch(() => {}));
window.addEventListener("ownerz:network", () => { connectedAccount = null; window.__ownerzConnectedAccount = null; refreshUsdcPreflight(); });
document.querySelector("#copyDiagnostics")?.addEventListener("click", async () => { await navigator.clipboard.writeText(diagnostics.join("\\n")); status.textContent = "Diagnostics copied. They contain no seed, private key, signature, or API key."; });
disconnectButton.addEventListener("click", async () => {
  try { await fetchJson("/api/session/logout", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); } catch {}
  clearSessionKey();
  connectedAccount = null;
  document.querySelector("#keyBox").hidden = true;
  disconnectButton.hidden = true; trialButton.disabled = true;
  status.textContent = "Disconnected. Session revoked; API key stays valid unless revoked.";
  window.dispatchEvent(new Event("ownerz:session"));
});
// One-click payments, following the STRK20 Wallet API pattern used by
// odinfree/strk20-skills, Erebus, and AVNU private swaps: the dapp describes
// actions, the wallet handles approval/proving/submission, and recovery is
// verify-by-receipt, never repay.
let paymentBusy = false;
let mainnetHelperSet = null;
function showWalletWait(message) { const el = document.querySelector("#walletWait"); if (!el) return; el.innerHTML = ""; const b = document.createElement("b"); b.textContent = "Waiting for your wallet extension. "; el.append(b, message + " No popup? Click the wallet toolbar icon. Keep this tab open."); el.hidden = false; }
function hideWalletWait() { const el = document.querySelector("#walletWait"); if (el) el.hidden = true; }
function setPayBusyUI(busy) { ["#topup", "#privateTopup"].forEach((sel) => { const btn = document.querySelector(sel); if (btn) { btn.disabled = busy; btn.setAttribute("aria-busy", String(busy)); } }); if (!busy) refreshUsdcPreflight(); }
async function refreshPrivateRailNote() {
  const note = document.querySelector("#privateTopupNote"); if (!note) return;
  if (ownerzNetView() !== "mainnet") { mainnetHelperSet = null; note.textContent = "Private STRK20 · Sepolia: shield pack + pool fee first."; return; }
  note.textContent = "Checking private STRK20 mainnet status on-chain...";
  try { const { response, data } = await fetchJson("/api/mainnet/owner-action", {}); if (!response.ok) throw new Error("status unavailable");
    mainnetHelperSet = data.helper_set === true;
    note.textContent = mainnetHelperSet ? "Private STRK20 · mainnet open: shield pack + pool fee first." : "Private STRK20 · mainnet closed until set_helper. Public works.";
  } catch { mainnetHelperSet = null; note.textContent = "Private STRK20 · mainnet status unchecked; closed rail = exact reason, no funds move."; }
}
function selectTopupPack(credits) {
  const select = document.querySelector("#topupCredits"); if (!select || ![100,500,1000,5000].includes(credits)) return false;
  select.value = String(credits); refreshUsdcPreflight();
  const panel = document.querySelector(".pay-panel") || select;
  panel.scrollIntoView({ behavior: "smooth", block: "center" });
  const st = document.querySelector("#topupStatus"); if (st) st.textContent = credits.toLocaleString() + " credits selected. Choose Public or Private below.";
  return true;
}
window.addEventListener("ownerz:topup-pack", (event) => { selectTopupPack(Number(event.detail?.credits)); });
function refreshTopupStatusNote() { const el = document.querySelector("#topupStatus"); if (!el || paymentBusy) return; el.textContent = ownerzNetView() === "mainnet" ? "Mainnet top-up open: real money, caps USD 10 per intent, USD 20 per account per day, USD 200 global per day. Pay only the escrow in your intent. Operated by Exponencial INC SAS." : "Sepolia top-up: test funds only. Pay only the escrow in your intent."; }
window.addEventListener("ownerz:network", () => { refreshPrivateRailNote(); refreshTrialButton(); refreshTopupStatusNote(); });
function packCredits() { const credits = Number(document.querySelector("#topupCredits")?.value); return [100, 500, 1000, 5000].includes(credits) ? credits : 100; }
function packUsdc() { return packCredits() / 100; }
function payCurrency() { return document.querySelector("#topupCurrency")?.value === "STRK" ? "STRK" : "USDC"; }
const TOKEN_CONFIG = {
  USDC: { address: "0x0512feAc6339Ff7889822cb5aA2a86C848e9D392bB0E3E237C008674feeD8343", decimals: 6, faucet: "https://faucet.circle.com", faucetLabel: "Circle faucet (Starknet Sepolia)" },
  STRK: { address: "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d", decimals: 18, faucet: "https://faucet.starknet.io/", faucetLabel: "Starknet faucet" },
};
const BALANCE_OF_SELECTOR = "0x35a73cd311a05d46deda634c5ee045db92f811b4e74bca4437fcb5302b7af33";
let tokenBalanceAtomic = null;
let currentQuote = null;
function formatAtomic(amount, currency) {
  const decimals = TOKEN_CONFIG[currency].decimals; const base = 10n ** BigInt(decimals);
  const whole = amount / base; const frac = String(amount % base).padStart(decimals, "0").replace(/0+$/, "").slice(0, 6);
  return frac ? whole + "." + frac : String(whole);
}
async function fetchTokenBalance(address, currency) {
  const config = TOKEN_CONFIG[currency];
  const account = String(address || "").trim();
  if (!config || !/^(0x[0-9a-fA-F]{1,64}|[0-9]{1,76})$/.test(account)) throw new Error("Could not read " + currency + " balance on " + ownerzNetLabel() + ". Reconnect your wallet and refresh.");
  // Token contract comes from the fresh quote for this network/currency.
  // The TOKEN_CONFIG USDC literal is the Sepolia contract and must never
  // be read on mainnet; STRK has the same address on both networks.
  const tokenAddress = (currentQuote && currentQuote.currency === currency && currentQuote.token_address)
    || (currency === "STRK" || ownerzNetView() === "sepolia" ? config.address : null);
  if (!tokenAddress) throw new Error("No fresh " + currency + " quote for " + ownerzNetLabel() + " yet. Refresh and retry.");
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(ownerzRpc(), { method: "POST", headers: { "content-type": "application/json" }, signal: controller.signal, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "starknet_call", params: [{ contract_address: tokenAddress, entry_point_selector: BALANCE_OF_SELECTOR, calldata: [account] }, "latest"] }) });
    const data = await response.json().catch(() => ({}));
    const felt = (value) => { const text = String(value ?? ""); if (!/^(0x[0-9a-fA-F]{1,64}|[0-9]{1,78})$/.test(text)) throw new Error("Could not read " + currency + " balance on " + ownerzNetLabel() + ". Check your connection and refresh."); return BigInt(text); };
    if (!response.ok || data.error || !Array.isArray(data.result) || !data.result.length || data.result.length > 4) throw new Error("Could not read " + currency + " balance on " + ownerzNetLabel() + ". Check your connection and refresh.");
    return felt(data.result[0]) + (felt(data.result[1] ?? "0x0") << 128n);
  } finally { clearTimeout(timer); }
}
async function refreshQuote() {
  const currency = payCurrency(); const credits = packCredits();
  const label = document.querySelector("#quoteLabel");
  try {
    const { response, data } = await fetchJson("/api/topup/quote?credits=" + credits + "&currency=" + currency + "&network=" + ownerzNet());
    if (!response.ok) throw new Error(problem(data, "Quote unavailable"));
    if (!data || typeof data.amount_display !== "string" || !data.amount_display || data.amount_display.length > 64 || !/^[0-9]{1,78}$/.test(String(data.amount_atomic ?? ""))) throw new Error("Quote unavailable");
    currentQuote = data;
    if (label) label.textContent = currency === "STRK" && data.rate
      ? "Quote (" + ownerzNetLabel() + "): " + data.amount_display + " for " + credits + " credits · STRK/USD $" + Number(data.rate.rate_usd).toFixed(4) + " via " + String(data.rate.source || "").slice(0, 64) + (data.rate.stale ? " (cached rate, " + Math.max(1, Math.round((Date.now()/1000 - data.rate.fetched_at)/60)) + " min old, marked stale)" : "") + ", includes 1% buffer, quoted " + new Date(data.rate.fetched_at * 1000).toLocaleTimeString() + "."
      : "Quote (" + ownerzNetLabel() + "): " + data.amount_display + " for " + credits + " credits (~USD estimated).";
    diag("quote", data.amount_display);
  } catch (error) {
    currentQuote = null;
    if (label) label.textContent = "Quote unavailable: " + errorText(error) + " Pay is disabled until a fresh quote loads.";
    diag("quote_error", errorText(error));
  }
  refreshPayLabels();
  return currentQuote;
}
async function refreshUsdcPreflight() {
  const currency = payCurrency();
  const label = document.querySelector("#usdcBalanceLabel"); const warning = document.querySelector("#usdcWarning");
  const pub = document.querySelector("#topup"); const address = connectedAccount?.address || sessionWallet || localStorage.getItem("ownerz_wallet_address") || "";
  await refreshQuote();
  if (!address) { if (label) label.textContent = ""; if (warning) warning.hidden = true; return null; }
  try {
    tokenBalanceAtomic = await fetchTokenBalance(address, currency);
    const needed = currentQuote ? BigInt(currentQuote.amount_atomic) : null;
    if (label) label.textContent = "Wallet: " + formatAtomic(tokenBalanceAtomic, currency) + " " + currency + " " + ownerzChainName();
    const insufficient = needed !== null && tokenBalanceAtomic < needed;
    if (pub) pub.disabled = insufficient || !currentQuote;
    if (warning) {
      warning.hidden = !insufficient;
      warning.textContent = "";
      if (insufficient) {
        const faucetLink = document.createElement("a");
        faucetLink.href = TOKEN_CONFIG[currency].faucet; faucetLink.target = "_blank"; faucetLink.rel = "noopener"; faucetLink.style.color = "var(--accent)"; faucetLink.textContent = TOKEN_CONFIG[currency].faucetLabel;
        if (ownerzNetView() === "mainnet") warning.append("Not enough " + currency + " on Starknet mainnet for this pack: you have " + formatAtomic(tokenBalanceAtomic, currency) + " " + currency + ", need " + currentQuote.amount_display + ". Add real " + currency + " on mainnet, then Refresh balance. Private STRK20 uses your shielded balance instead.");
        else warning.append("Not enough " + currency + " Sepolia for this pack: you have " + formatAtomic(tokenBalanceAtomic, currency) + " " + currency + ", need " + currentQuote.amount_display + ". Get test " + currency + " at the ", faucetLink, ", then Refresh balance. Private STRK20 uses your shielded balance instead.");
      }
    }
    diag("balance_preflight", formatAtomic(tokenBalanceAtomic, currency) + " " + currency);
    return tokenBalanceAtomic;
  } catch (error) { if (label) label.textContent = currency + " balance unavailable on " + ownerzNetLabel(); diag("balance_preflight_error", errorText(error)); return null; }
}
function walletErrorCode(error) { return String(error?.code || error?.error?.code || error?.data?.code || "").slice(0, 128); }
function walletErrorDetail(error) { const code = walletErrorCode(error); const data = error?.data || error?.error?.data; let detail = ""; try { detail = data ? " " + JSON.stringify(data).slice(0, 300) : ""; } catch { detail = ""; } return ((code ? code + " " : "") + errorText(error) + detail).slice(0, 1400); }
function canonicalFeltClient(value) { const text = String(value ?? "").trim(); if (!/^(0x[0-9a-fA-F]{1,64}|[0-9]{1,76})$/.test(text)) throw new Error("invalid felt"); return "0x" + BigInt(text).toString(16); }
function boundedAtomicClient(value) { const text = String(value ?? "").trim(); if (!/^(0x[0-9a-fA-F]{1,64}|[0-9]{1,78})$/.test(text)) throw new Error("Payment amount was malformed; nothing was submitted."); return BigInt(text); }
function humanPayError(error) {
  const text = walletErrorDetail(error); const currency = payCurrency();
  if (/INVALID_REQUEST_PAYLOAD/i.test(text)) return "The wallet rejected the private STRK20 request before submitting anything (INVALID_REQUEST_PAYLOAD). No funds moved and no credits were charged. Use Register in STRK20 pool above: you need the pack amount shielded plus 2 STRK shielded for the pool fee, on " + ownerzNetLabel() + ", with Ready/Xverse or Bramble updated. Diagnostics below carry the wallet error code and data, safe to copy.";
  if (/INSUFFICIENT_PRIVATE_BALANCE|insufficient.*(private|shielded)/i.test(text)) return "Not enough shielded " + currency + " in the STRK20 pool for this pack. Shield " + currency + " " + ownerzShieldPhrase() + " in Ready first, wait about 10 blocks for the note to mature, then click Pay private again. No funds moved.";
  if (/NOT_REGISTERED|not registered/i.test(text)) return "This wallet is not registered in the STRK20 pool yet. Click Pay private again and approve the registration request in Ready first. No funds moved.";
  if (/USER_REFUSED|user refused|rejected/i.test(text)) return "You rejected the request in the wallet. Nothing was submitted and no credits were charged.";
  if (/Transfer amount exceeds balance|exceeds balance|insufficient/i.test(text)) return ownerzNetView() === "mainnet"
    ? "Not enough " + currency + " on Starknet mainnet in this wallet for the selected pack. Add real " + currency + " on mainnet, refresh the balance, and click Pay again. No credits were charged."
    : "Not enough " + currency + " Sepolia in this wallet for the selected pack. Get test " + currency + " at " + TOKEN_CONFIG[currency].faucet + ", refresh the balance, and click Pay again. No credits were charged.";
  return text;
}
// No shielded-balance reveal: Ownerz never calls strk20Balances. Quoting
// needs no reveal; the wallet checks shielded funds internally only when
// the user signs the private payment, and insufficiency surfaces as a
// human wallet error without the dapp ever learning the amount held.
async function strk20CapabilityCheck() {
  const connectedWallet = window.__ownerzConnectedWallet;
  if (connectedWallet?.__ownerzMobile && !connectedWallet.__ownerzMobileInApp) throw new Error("STRK20_UNSUPPORTED: " + OWNERZ_READY_MOBILE_STRK20_LABEL + " No funds moved.");
  // Capability detection via wallet_supportedWalletApi, never by probing
  // balances. Best-effort: older wallets may not answer, and the invoke
  // path still validates. STRK20 core needs Wallet API >= 0.10.3.
  try {
    const wallet = wallets[Number(walletSelect.value || 0)];
    const request = wallet?.features?.["starknet:walletApi"]?.request?.bind(wallet.features["starknet:walletApi"]);
    if (!request) return;
    const versions = await withTimeout(request({ type: "wallet_supportedWalletApi" }), 8000, "capability check timed out");
    diag("wallet_api_versions", JSON.stringify(Array.isArray(versions) ? versions.slice(0, 16) : []));
    const ok = (Array.isArray(versions) ? versions.slice(0, 16) : []).some((v) => { const p = String(v).split(".").map(Number); return p[0] > 0 || p[1] > 10 || (p[1] === 10 && p[2] >= 3); });
    if (Array.isArray(versions) && versions.length && !ok) throw new Error("STRK20_UNSUPPORTED: wallet reports Wallet API " + versions.slice(0, 16).map((v) => String(v).slice(0, 32)).join(", ") + "; STRK20 needs 0.10.3 or newer. Update Ready/Xverse or Bramble, then click Pay private again. No funds moved.");
  } catch (error) { if (/STRK20_UNSUPPORTED/.test(errorText(error))) throw error; diag("capability_check_skipped", walletErrorDetail(error)); }
}
function refreshPayLabels() {
  const amount = currentQuote?.amount_display || (packUsdc() + " " + payCurrency());
  const render = (payButton, label, detail) => { if (!payButton) return; const small = document.createElement("small"); small.textContent = detail; payButton.textContent = "Pay " + amount + " · " + label; payButton.append(small); };
  render(document.querySelector("#topup"), "Public", "Approve + pay in one wallet transaction");
  render(document.querySelector("#privateTopup"), "Private STRK20", "Shielded balance to escrow, payer hidden");
}
document.querySelector("#topupCredits")?.addEventListener("change", () => refreshUsdcPreflight());
document.querySelector("#topupCurrency")?.addEventListener("change", () => refreshUsdcPreflight());
document.querySelector("#refreshUsdc")?.addEventListener("click", async () => { await Promise.allSettled([refreshUsdcPreflight(), refreshBalance()]); });
function payStepsRender(steps, activeIndex) {
  const list = document.querySelector("#paySteps"); if (!list) return;
  list.hidden = false; list.innerHTML = "";
  steps.forEach((label, i) => { const li = document.createElement("li"); li.textContent = (i < activeIndex ? "✓ " : i === activeIndex ? "… " : "○ ") + label; li.className = i < activeIndex ? "done" : i === activeIndex ? "active" : "pending"; list.append(li); });
}
function buildPublicPayCalls(intent) {
  const amountText = String(intent?.amount_atomic ?? intent?.amount_micro_usdc ?? "").trim();
  if (!/^(0x[0-9a-fA-F]{1,64}|[0-9]{1,78})$/.test(amountText)) throw new Error("Payment intent was malformed; nothing was submitted.");
  const amount = BigInt(amountText);
  const boundedText = (value) => { const text = String(value ?? ""); if (!text || text.length > 128) throw new Error("Payment intent was malformed; nothing was submitted."); return text; };
  const calldata = intent?.checkout_call?.calldata;
  if (amount <= 0n || amount >= (1n << 256n) || !Array.isArray(calldata) || !calldata.length || calldata.length > 64 || calldata.some((part) => (typeof part !== "string" && typeof part !== "number" && typeof part !== "bigint") || String(part).length > 128)) throw new Error("Payment intent was malformed; nothing was submitted.");
  const checkout = boundedText(intent.checkout_contract_address);
  return [
    { contractAddress: boundedText(intent.token_address), entrypoint: "approve", calldata: [checkout, "0x" + (amount & ((1n << 128n) - 1n)).toString(16), "0x" + (amount >> 128n).toString(16)] },
    { contractAddress: checkout, entrypoint: "pay", calldata }
  ];
}
function validPendingPayment(value) { return value && typeof value.intent_id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value.intent_id) && typeof value.tx_hash === "string" && /^0x[0-9a-fA-F]{1,64}$/.test(value.tx_hash) ? { intent_id: value.intent_id, tx_hash: value.tx_hash } : null; }
function savePendingPayment(pending) { const valid = pending ? validPendingPayment(pending) : null; try { valid ? sessionStorage.setItem("ownerz_pending_payment", JSON.stringify(valid)) : sessionStorage.removeItem("ownerz_pending_payment"); } catch {} document.querySelector("#checkPayment").hidden = !valid; }
function pendingPayment() { try { const raw = sessionStorage.getItem("ownerz_pending_payment"); if (!raw || raw.length > 512) return null; return validPendingPayment(JSON.parse(raw)); } catch { return null; } }
async function refreshBalance() {
  if (!authKey() && !sessionActive) return null;
  const { response, data } = await fetchJson("/api/balance", { headers: authHeaders() });
  if (!response.ok) return null;
  const bal = data.available_credits ?? data.balance_credits ?? data.credits;
  if (bal != null) document.querySelector("#balanceLabel").textContent = "Balance (" + ownerzNetLabel() + "): " + bal + " credits";
  return bal;
}
async function verifyWithPolling(intentId, txHash, steps) {
  const topupStatus = document.querySelector("#topupStatus");
  savePendingPayment({ intent_id: intentId, tx_hash: txHash });
  for (let attempt = 0; attempt < 24; attempt++) {
    payStepsRender(steps, 3);
    topupStatus.textContent = "Payment submitted (" + txHash.slice(0, 14) + "...). Verifying on-chain" + (attempt ? " (retry " + attempt + ")" : "") + ". Do not pay again.";
    const { response, data } = await fetchJson("/api/topup/verify", { method: "POST", headers: authHeaders({ "content-type": "application/json" }), body: JSON.stringify({ intent_id: intentId, tx_hash: txHash }) });
    if (response.ok) {
      savePendingPayment(null);
      const added = data.credits_added ?? data.credits ?? data.receipt?.credits ?? "";
      let bal = data.balance_credits ?? data.available_credits ?? null;
      if (bal != null) document.querySelector("#balanceLabel").textContent = "Balance (" + ownerzNetLabel() + "): " + bal + " credits";
      // Refetch until the ledger balance reflects the credit (guards any
      // read-after-write lag); the verify response balance is the floor.
      for (let i = 0; i < 5; i++) {
        const fresh = await refreshBalance();
        if (fresh != null && (bal == null || fresh >= bal)) { bal = fresh; break; }
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      refreshUsdcPreflight();
      payStepsRender(steps, steps.length);
      topupStatus.textContent = "Done. +" + added + " credits" + (bal != null ? ", balance " + bal + " credits" : "") + ". Receipt tx " + txHash + ".";
      diag("pay_credited", intentId);
      return data;
    }
    if (response.status === 401) { clearSessionKey(); throw new Error("Session expired. Click Pay again to re-verify your wallet; your payment is saved and will be checked, not repaid."); }
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  throw new Error("Verification is still pending for tx " + txHash + ". Use Check payment status; do not pay again.");
}
async function ensurePaySession() {
  if ((authKey() || sessionActive) && connectedAccount?.address) return true;
  const topupStatus = document.querySelector("#topupStatus");
  topupStatus.textContent = sessionActive
    ? "Reconnecting your wallet (no signature needed with your saved session), then payment continues automatically..."
    : "Verifying your wallet first, then payment continues automatically...";
  showWalletWait("Connect / verify in the extension, then payment continues automatically.");
  await verifyWalletFlow();
  return Boolean((authKey() || sessionActive) && connectedAccount?.address);
}
async function payOneClick(mode) {
  const topupStatus = document.querySelector("#topupStatus");
  if (paymentBusy) { topupStatus.textContent = "Payment already in progress. Check your wallet for a pending approval; do not click again."; showWalletWait("A payment is already in progress."); return; }
  if (mode === "private" && ownerzNetView() === "mainnet" && mainnetHelperSet === false) { topupStatus.textContent = "Private STRK20 mainnet is still closed: the escrow owner still has to authorize the helper on-chain (set_helper). Public top-up works now. No intent was created and no funds moved."; topupStatus.scrollIntoView({ behavior: "smooth", block: "center" }); return; }
  showWalletWait(mode === "private" ? "Starting the private STRK20 payment." : "Starting the public payment.");
  topupStatus.textContent = "Starting " + (mode === "private" ? "private STRK20" : "public") + " payment...";
  topupStatus.scrollIntoView({ behavior: "smooth", block: "center" });
  const pending = pendingPayment();
  if (pending?.tx_hash) { topupStatus.textContent = "A payment is already submitted. Checking it instead of paying again..."; paymentBusy = true; try { await verifyWithPolling(pending.intent_id, pending.tx_hash, ["Intent created", "Wallet approval", "Submitted", "Verifying on-chain", "Credits added"]); } catch (e) { topupStatus.textContent = errorText(e); } finally { paymentBusy = false; } return; }
  paymentBusy = true; setPayBusyUI(true);
  const steps = ["Creating intent", mode === "private" ? "Approve private payment in wallet" : "Approve payment in wallet", "Submitted", "Verifying on-chain", "Credits added"];
  try {
    if (!(await ensurePaySession())) throw new Error("Wallet verification did not complete. Finish the wallet steps above, then click Pay once.");
    const credits = packCredits();
    const currency = payCurrency();
    const balanceAtomic = await refreshUsdcPreflight();
    if (!currentQuote) throw new Error("No fresh " + currency + " quote. Refresh and click Pay again; nothing was charged.");
    if (mode === "public" && balanceAtomic !== null && balanceAtomic < BigInt(currentQuote.amount_atomic)) throw new Error(ownerzNetView() === "mainnet"
      ? "Not enough " + currency + " on Starknet mainnet: you have " + formatAtomic(balanceAtomic, currency) + " " + currency + ", need " + currentQuote.amount_display + ". Add real " + currency + " on mainnet, then Refresh balance and click Pay again. No intent was charged."
      : "Not enough " + currency + " Sepolia: you have " + formatAtomic(balanceAtomic, currency) + " " + currency + ", need " + currentQuote.amount_display + ". Get test " + currency + " at " + TOKEN_CONFIG[currency].faucet + ", then Refresh balance and click Pay again. No intent was charged.");
    payStepsRender(steps, 0);
    topupStatus.textContent = "Creating " + (mode === "private" ? "private STRK20" : "public") + " intent for " + credits + " credits...";
    const intentPath = mode === "private" ? "/api/topup/private" : "/api/topup";
    let { response, data: intent } = await fetchJson(intentPath, { method: "POST", headers: authHeaders({ "content-type": "application/json" }), body: JSON.stringify({ credits, currency }) });
    if (response.status === 401) {
      clearSessionKey();
      if (!(await ensurePaySession())) throw new Error("Session expired and wallet re-verification did not complete. Click Pay again.");
      ({ response, data: intent } = await fetchJson(intentPath, { method: "POST", headers: authHeaders({ "content-type": "application/json" }), body: JSON.stringify({ credits, currency }) }));
    }
    if (!response.ok) throw new Error(problem(intent, "Could not create payment intent"));
    diag("pay_intent_created", mode + " " + intent.intent_id);
    payStepsRender(steps, 1);
    let txHash = "";
    if (mode === "public") {
      if (typeof connectedAccount.execute !== "function") throw new Error("This wallet session cannot execute transactions. Reconnect Ready/Xverse or Bramble, then click Pay.");
      topupStatus.textContent = "Approve in your wallet: one transaction approves " + currency + " and pays the Ownerz escrow contract."; showWalletWait("Approve the public payment in the extension.");
      const submitted = await withTimeout(connectedAccount.execute(buildPublicPayCalls(intent)), 300000, "Wallet approval timed out. Check wallet activity before retrying; do not pay again if a transaction was submitted.");
      txHash = submitted.transaction_hash || submitted.transactionHash || "";
    } else {
      if (typeof connectedAccount.strk20InvokeTransaction !== "function") throw new Error("This wallet does not expose the STRK20 Wallet API. Update Ready/Xverse or Bramble, reconnect, then click Pay private. No funds were sent.");
      await strk20CapabilityCheck();
      // No balance reveal before payment: the wallet checks shielded
      // funds internally at signing. Simulate only validates payload shape.
      // Dry-run first: simulate catches payload-shape mistakes cheaply,
      // before proof generation, with the wallet error code surfaced.
      if (typeof connectedAccount.strk20PrepareInvoke === "function") {
        topupStatus.textContent = "Checking the private payment shape with your wallet (simulate, no proof, no funds)..."; showWalletWait("Approve the simulation in the extension. This moves no funds and reveals no shielded balance.");
        try { await withTimeout(connectedAccount.strk20PrepareInvoke(intent.wallet_api_actions, true), 180000, "STRK20 simulate timed out."); diag("strk20_simulate_ok"); }
        catch (error) { diag("strk20_simulate_error", walletErrorDetail(error)); throw error; }
      }
      topupStatus.textContent = "Approve the private STRK20 payment in your wallet. Proving can take a while; shielded " + currency + " balance is required."; showWalletWait("Approve the private STRK20 payment in the extension. Proving can take a while after approval.");
      let submitted;
      try { submitted = await withTimeout(connectedAccount.strk20InvokeTransaction(intent.wallet_api_actions), 600000, "STRK20 approval/proving timed out. Check wallet activity; do not pay again if submitted."); }
      catch (error) {
        diag("strk20_invoke_error", walletErrorDetail(error));
        if (!/NOT_REGISTERED|not registered/i.test(walletErrorDetail(error))) throw error;
        topupStatus.textContent = "Registering in the STRK20 pool first. Approve in your wallet.";
        await withTimeout(connectedAccount.strk20InvokeTransaction([{ type: "register" }]), 600000, "STRK20 registration timed out. Check wallet before retrying.");
        topupStatus.textContent = "Registered. Approve the private payment now.";
        submitted = await withTimeout(connectedAccount.strk20InvokeTransaction(intent.wallet_api_actions), 600000, "STRK20 approval/proving timed out after registration. Check wallet activity; do not pay again if submitted.");
      }
      txHash = submitted.transaction_hash || submitted.transactionHash || "";
    }
    if (!txHash) throw new Error("Wallet returned no transaction hash. Check wallet activity; do not pay again until status is clear.");
    payStepsRender(steps, 2);
    diag("pay_submitted", mode + " " + txHash.slice(0, 14));
    await verifyWithPolling(intent.intent_id, txHash, steps);
  } catch (error) {
    diag("pay_error", mode + ": " + humanPayError(error));
    topupStatus.textContent = humanPayError(error);
    refreshUsdcPreflight();
  } finally { paymentBusy = false; hideWalletWait(); setPayBusyUI(false); }
}
document.querySelector("#topup")?.addEventListener("click", () => payOneClick("public"));
refreshPrivateRailNote(); refreshTrialButton(); refreshTopupStatusNote();
try { const wanted = Number(new URLSearchParams(location.search).get("topup")); if ([100,500,1000,5000].includes(wanted)) setTimeout(() => selectTopupPack(wanted), 600); } catch {}
document.querySelector("#privateTopup")?.addEventListener("click", () => payOneClick("private"));
document.querySelector("#strk20Register")?.addEventListener("click", async () => {
  const topupStatus = document.querySelector("#topupStatus");
  try {
    if (!(await ensurePaySession())) throw new Error("Verify your wallet first, then register.");
    if (typeof connectedAccount.strk20InvokeTransaction !== "function") throw new Error("This wallet does not expose the STRK20 Wallet API. Update Ready/Xverse or Bramble and reconnect.");
    await strk20CapabilityCheck();
    topupStatus.textContent = "Approve STRK20 pool registration in your wallet. Registration is its own request and moves no pack funds.";
    const result = await withTimeout(connectedAccount.strk20InvokeTransaction([{ type: "register" }]), 600000, "Registration timed out. Check wallet activity before retrying.");
    diag("strk20_registered", String(result.transaction_hash || "").slice(0, 14));
    topupStatus.textContent = "Registered in the STRK20 pool. Now shield the pack amount plus 2 STRK for the pool fee in Ready (Privacy), wait about 10 blocks, then Pay private.";
  } catch (error) {
    diag("strk20_register_error", walletErrorDetail(error));
    topupStatus.textContent = /INVALID_REQUEST_PAYLOAD/i.test(walletErrorDetail(error))
      ? "Registration was rejected (INVALID_REQUEST_PAYLOAD), which usually means this account is already registered in the pool. Shield the pack amount plus 2 STRK if needed, then Pay private. No funds moved."
      : humanPayError(error);
  }
});
document.querySelector("#checkPayment")?.addEventListener("click", async () => {
  const pending = pendingPayment(); const topupStatus = document.querySelector("#topupStatus");
  if (!pending) { topupStatus.textContent = "No pending payment in this session."; return; }
  if (!(await ensurePaySession())) { topupStatus.textContent = "Verify your wallet to check this payment."; return; }
  try { await verifyWithPolling(pending.intent_id, pending.tx_hash, ["Intent created", "Wallet approval", "Submitted", "Verifying on-chain", "Credits added"]); }
  catch (error) { topupStatus.textContent = errorText(error); }
});
// Restore the persistent session after reload, shared with /app: the
// httpOnly cookie is checked server-side, so balance and keys come back
// with no signature and no key copy. Signing is asked again only after
// expiry, disconnect, a new device, or a sensitive action.
function returnToPath() {
  try {
    const value = new URLSearchParams(location.search).get("returnTo") || "";
    if (!value.startsWith("/") || value.startsWith("//") || value.length > 512) return "";
    for (let i = 0; i < value.length; i++) { const code = value.charCodeAt(i); if (code <= 32 || code === 34 || code === 39 || code === 60 || code === 62 || code === 92 || code === 96 || code === 127) return ""; }
    return value;
  } catch { return ""; }
}
(function restoreSession() {
  refreshPayLabels();
  const target = returnToPath();
  if (target) {
    const banner = document.createElement("p");
    banner.className = "small";
    const returnLink = document.createElement("a");
    returnLink.href = target; returnLink.style.color = "var(--accent)"; returnLink.textContent = "Return to the app";
    banner.append("You came from the web app. ", returnLink, " any time; your session is shared, no extra login there.");
    status.after(banner);
  }
  fetchJson("/api/session", {}).then(({ response, data }) => {
    if (response.ok && data.authenticated) {
      sessionActive = true; sessionWallet = data.wallet_address || "";
      document.querySelector("#keyBox").hidden = false;
      try { if (sessionWallet) localStorage.setItem("ownerz_wallet_address", sessionWallet); } catch {}
      disconnectButton.hidden = false;
      trialClaimed = Boolean(data.trial_claimed_by_network ? data.trial_claimed_by_network[ownerzNet()] : data.trial_claimed);
      refreshTrialButton();
      button.textContent = "Wallet session active";
      window.dispatchEvent(new Event("ownerz:session"));
      if (data.balance_credits != null) document.querySelector("#balanceLabel").textContent = "Balance: " + data.balance_credits + " credits";
      status.textContent = "Session restored for " + String(sessionWallet).slice(0, 10) + "..., balance " + data.balance_credits + " credits. No signature needed. Click Pay and approve the payment in your wallet, or Connect to reconnect the wallet for signing transactions.";
      diag("session_restored", String(sessionWallet).slice(0, 10));
      window.dispatchEvent(new Event("ownerz:session")); refreshUsdcPreflight();
      return;
    }
  }).catch(() => {});
  if (pendingPayment()?.tx_hash) document.querySelector("#checkPayment").hidden = false;
})();
