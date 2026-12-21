// Ready mobile linking without StarknetKit/WalletConnect: Ethan declined
// the Reown/WalletConnect and Cartridge licenses, so Ownerz does not ship
// a WalletConnect pairing bundle. What remains, honestly labeled:
//
// - Inside the Ready app browser, Ready injects its Starknet provider
//   (window.starknet_argentX / starknet_ready). The "Ready mobile
//   (in-app browser)" selector entry wraps that injected provider with
//   the same wallet-standard shape as the desktop extension, so sign-in,
//   public payments, and the STRK20 capability check all run unchanged.
// - Outside the app browser there is no QR/deep-link pairing to offer:
//   selecting the entry explains to open Ownerz inside the Ready app
//   browser, or use the desktop Ready/Xverse extension.
//
// Real-device finding (2026-12-21): Ready X mobile approves
// wallet_requestAccounts in its in-app browser, then answers the next
// Wallet API call in the standard connect sequence,
// wallet_requestChainId, with "This feature is not implemented yet".
// The wallet-standard wrapper treats that as a fatal connect error, so
// the account the user just approved was thrown away. The request shim
// below therefore degrades only the calls a partial mobile provider is
// known to miss, and only on a not-implemented/unsupported error:
// chain id falls back to a provider-reported chain, or to Sepolia as a
// connect-shape placeholder when the wallet reports none (Ownerz then
// verifies the SNIP-12 signature on Sepolia, which is what decides);
// chain switch reports false instead of throwing. Signing and invoke
// cannot be faked: if the mobile provider does not implement them, the
// error says so plainly and points at the desktop extension. Invoke
// (any fund-moving call) additionally fails closed unless Sepolia is
// positively verified from the provider: the connect-shape placeholder
// above must never authorize a transaction on an unknown chain, where
// token contract addresses can match mainnet.
//
// STRK20 on mobile therefore depends on the injected provider exposing
// the Wallet API; the existing capability check decides and fails closed
// with the desktop-extension label when it does not.

export const READY_MOBILE_WALLET_NAME = "Ready mobile (in-app browser)";
export const READY_MOBILE_STRK20_LABEL =
  "Private STRK20 needs a wallet exposing the STRK20 Wallet API (desktop Ready/Xverse extension, or Ready in-app if it exposes it). No QR pairing is offered.";
export const READY_MOBILE_GUIDANCE =
  "Open ownerz.naiamstudio.com inside the Ready app browser, then choose Ready mobile (in-app browser). QR pairing is not offered; on desktop use the Ready/Xverse extension.";
export const READY_MOBILE_UNSUPPORTED_LABEL =
  "Ready X mobile does not implement this Wallet API call in its in-app browser yet. Sign in with the Ready/Xverse desktop extension on Starknet Sepolia instead. No funds moved.";

// Injected into page scripts (home + /app). Expects the wallet bundle
// module (StarknetInjectedWallet) and a status callback.
export const READY_MOBILE_CLIENT_JS = `
const OWNERZ_READY_MOBILE_NAME = ${JSON.stringify(READY_MOBILE_WALLET_NAME)};
const OWNERZ_READY_MOBILE_STRK20_LABEL = ${JSON.stringify(READY_MOBILE_STRK20_LABEL)};
const OWNERZ_READY_MOBILE_GUIDANCE = ${JSON.stringify(READY_MOBILE_GUIDANCE)};
const OWNERZ_READY_MOBILE_UNSUPPORTED = ${JSON.stringify(READY_MOBILE_UNSUPPORTED_LABEL)};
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
      /^data:image\\/(png|jpeg|webp|svg\\+xml);base64,[a-zA-Z0-9+/=]+$/.test(provider.icon)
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
`;
