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
// STRK20 on mobile therefore depends on the injected provider exposing
// the Wallet API; the existing capability check decides and fails closed
// with the desktop-extension label when it does not.

export const READY_MOBILE_WALLET_NAME = "Ready mobile (in-app browser)";
export const READY_MOBILE_STRK20_LABEL =
  "Private STRK20 needs a wallet exposing the STRK20 Wallet API (desktop Ready/Xverse extension, or Ready in-app if it exposes it). No QR pairing is offered.";
export const READY_MOBILE_GUIDANCE =
  "Open ownerz.naiamstudio.com inside the Ready app browser, then choose Ready mobile (in-app browser). QR pairing is not offered; on desktop use the Ready/Xverse extension.";

// Injected into page scripts (home + /app). Expects the wallet bundle
// module (StarknetInjectedWallet) and a status callback.
export const READY_MOBILE_CLIENT_JS = `
const OWNERZ_READY_MOBILE_NAME = ${JSON.stringify(READY_MOBILE_WALLET_NAME)};
const OWNERZ_READY_MOBILE_STRK20_LABEL = ${JSON.stringify(READY_MOBILE_STRK20_LABEL)};
const OWNERZ_READY_MOBILE_GUIDANCE = ${JSON.stringify(READY_MOBILE_GUIDANCE)};
function ownerzReadyMobileEntry() {
  return { id: "ready-mobile", name: OWNERZ_READY_MOBILE_NAME, __ownerzMobileEntry: true };
}
function ownerzIsReadyInAppBrowser() {
  const ua = navigator.userAgent || "";
  return /argent|ready/i.test(ua) || (/android|iphone|ipad|ipod/i.test(ua) && Boolean(window.starknet_argentX || window.starknet_ready));
}
async function ownerzConnectReadyMobile(mod, setStatusText) {
  const provider = window.starknet_argentX || window.starknet_ready || window.starknet;
  if (!provider || typeof provider.request !== "function") {
    throw new Error(OWNERZ_READY_MOBILE_GUIDANCE);
  }
  if (setStatusText) setStatusText("Connecting to Ready inside the app browser...");
  const wallet = new mod.StarknetInjectedWallet({
    id: "ready-mobile",
    name: OWNERZ_READY_MOBILE_NAME,
    version: provider.version || "1.0.0",
    icon: provider.icon || "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
    request: provider.request.bind(provider),
    on: typeof provider.on === "function" ? provider.on.bind(provider) : () => {},
    off: typeof provider.off === "function" ? provider.off.bind(provider) : () => {},
  });
  wallet.__ownerzRaw = provider;
  wallet.__ownerzMobile = true;
  wallet.__ownerzMobileInApp = ownerzIsReadyInAppBrowser();
  wallet.__ownerzAddress = provider.selectedAddress || provider.account?.address || "";
  return wallet;
}
`;
