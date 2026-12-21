// Ready mobile connector bundle, lazy-loaded only when the user picks
// "Ready mobile (WalletConnect)". StarknetKit's Ready connector (package
// export argentMobile, pre-rebrand name) handles WalletConnect QR on
// desktop, deep link in a mobile browser, and the injected provider
// inside the Ready app browser. MIT licensed; see THIRD_PARTY_NOTICES.md.
export {
  ArgentMobileConnector,
  isInArgentMobileAppBrowser,
} from "starknetkit/argentMobile";
