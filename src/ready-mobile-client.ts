// Ready mobile linking via StarknetKit's Ready (ArgentMobile) connector:
// WalletConnect QR on desktop, deep link in a mobile browser, and the
// injected provider inside the Ready app browser. The connector bundle is
// lazy-loaded from /assets/ready-mobile.js only when the user picks the
// Ready mobile entry, so desktop injected wallets pay no download cost.
//
// Honest capability boundary, verified against starknetkit@3.4.3: the
// WalletConnect adapter exposes starknet_supportedSpecs,
// starknet_signTypedData, and starknet_requestAddInvokeTransaction only.
// It has no STRK20 Wallet API methods (no wallet_supportedWalletApi, no
// strk20 balances/invoke), so Ready mobile covers sign-in and public
// transactions; private STRK20 stays on the desktop Ready/Xverse
// extension until the mobile adapter exposes it. The UI labels this.

export const READY_MOBILE_WALLET_NAME = "Ready mobile (WalletConnect)";
export const READY_MOBILE_STRK20_LABEL =
  "Private STRK20 needs the desktop Ready/Xverse extension: the Ready mobile WalletConnect adapter does not expose the STRK20 Wallet API yet. Ready mobile covers sign-in and public payments.";

// Injected into page scripts (home + /app). Expects the wallet bundle
// module (StarknetInjectedWallet) and a status callback.
export const READY_MOBILE_CLIENT_JS = `
const OWNERZ_READY_MOBILE_NAME = ${JSON.stringify(READY_MOBILE_WALLET_NAME)};
const OWNERZ_READY_MOBILE_STRK20_LABEL = ${JSON.stringify(READY_MOBILE_STRK20_LABEL)};
function ownerzReadyMobileEntry() {
  return { id: "ready-mobile", name: OWNERZ_READY_MOBILE_NAME, __ownerzMobileEntry: true };
}
async function ownerzConnectReadyMobile(mod, setStatusText) {
  if (setStatusText) setStatusText("Loading Ready mobile linking (WalletConnect)...");
  const mobile = await import("/assets/ready-mobile.js?v=0.32.15");
  const connector = mobile.ArgentMobileConnector.init({
    options: {
      dappName: "Ownerz",
      description: "Private tools for agents. Post-quantum sovereign.",
      url: window.location.origin,
      icons: [window.location.origin + "/assets/ownerz-butterfly-favicon-192.png"],
      chainId: "SN_SEPOLIA",
      rpcUrl: "https://starknet-sepolia-rpc.publicnode.com",
    },
  });
  if (setStatusText) setStatusText(mobile.isInArgentMobileAppBrowser()
    ? "Connecting to Ready inside the app browser..."
    : "Scan the QR with Ready mobile, or approve the deep link in the Ready app. This only connects the site; signing comes next and moves no funds.");
  const data = await connector.connect();
  const raw = connector.wallet;
  if (!raw || typeof raw.request !== "function") throw new Error("Ready mobile connected without a wallet provider. Retry, or use the desktop Ready extension.");
  const wallet = new mod.StarknetInjectedWallet({
    id: "ready-mobile",
    name: OWNERZ_READY_MOBILE_NAME,
    version: raw.version || "1.0.0",
    icon: raw.icon || "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
    request: raw.request.bind(raw),
    on: typeof raw.on === "function" ? raw.on.bind(raw) : () => {},
    off: typeof raw.off === "function" ? raw.off.bind(raw) : () => {},
  });
  wallet.__ownerzRaw = raw;
  wallet.__ownerzMobile = true;
  wallet.__ownerzMobileInApp = Boolean(mobile.isInArgentMobileAppBrowser());
  wallet.__ownerzConnector = connector;
  wallet.__ownerzAddress = data?.account || raw.selectedAddress || "";
  return wallet;
}
`;
