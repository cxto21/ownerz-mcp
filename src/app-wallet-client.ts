// Inline wallet connect client for /app: same sign-once session as the
// home page, no redirect. Injected into the page script; expects $, 
// fetchJson, refreshBalance, setStatus, and sameWallet from the host page.

import { READY_MOBILE_CLIENT_JS } from "./ready-mobile-client";
import { BRAMBLE_CLIENT_JS } from "./bramble-client";

export const APP_WALLET_CLIENT_JS = `
${BRAMBLE_CLIENT_JS}
${READY_MOBILE_CLIENT_JS}
// Inline wallet connect: same sign-once session as the home page, no
// redirect. If the shared cookie session already covers this wallet,
// connecting the wallet extension is enough and nothing is signed.
let appWallets = [];
let walletModulesPromise = null;
function loadWalletModules() {
  if (!walletModulesPromise) walletModulesPromise = import("/assets/wallet.js?v=0.32.1");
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
            && /^(data:image\\/|https:\\/\\/)/.test(provider.icon)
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
  if (key.length > 256 || /\\s/.test(key)) {
    $("#apiKeyInput").value = "";
    setStatus("That does not look like an Ownerz API key. Paste the full key once, with no spaces.");
    return;
  }
  pastedApiKey = key; // memory only; cleared on disconnect or reload
  $("#apiKeyInput").value = "";
  refreshBalance();
});
refreshBalance();
`;
