import { describe, expect, it } from "vitest";
import { gunzipSync } from "node:zlib";
import { homePage } from "../src/web";
import { appPage } from "../src/app-page";
import {
  READY_MOBILE_CLIENT_JS,
  READY_MOBILE_STRK20_LABEL,
  READY_MOBILE_WALLET_NAME,
} from "../src/ready-mobile-client";
import { OWNERZ_READY_MOBILE_JS_GZIP_BASE64 } from "../src/ready-mobile-bundle";

describe("Ready mobile linking", () => {
  it("offers Ready mobile on home and /app, keeping desktop injected", () => {
    const home = homePage("https://ownerz.example");
    expect(home).toContain(READY_MOBILE_WALLET_NAME);
    expect(home).toContain("ownerzConnectReadyMobile");
    expect(home).toContain("Desktop: Ready/Xverse extension");
    const app = appPage("https://ownerz.example");
    expect(app).toContain(READY_MOBILE_WALLET_NAME);
    expect(app).toContain("ownerzConnectReadyMobile");
  });

  it("lazy-loads the connector bundle only on mobile connect, Sepolia pinned", () => {
    expect(READY_MOBILE_CLIENT_JS).toContain('import("/assets/ready-mobile.js?v=');
    expect(READY_MOBILE_CLIENT_JS).toContain('chainId: "SN_SEPOLIA"');
    expect(READY_MOBILE_CLIENT_JS).toContain("ArgentMobileConnector.init");
    expect(READY_MOBILE_CLIENT_JS).toContain("isInArgentMobileAppBrowser");
    // The heavy bundle is not inlined into the page HTML.
    expect(homePage("https://ownerz.example").length).toBeLessThan(400_000);
  });

  it("labels the STRK20 boundary honestly and guards the private path", () => {
    expect(READY_MOBILE_STRK20_LABEL).toContain("desktop Ready/Xverse extension");
    expect(READY_MOBILE_STRK20_LABEL).toContain("does not expose the STRK20 Wallet API");
    const home = homePage("https://ownerz.example");
    expect(home).toContain("__ownerzMobileInApp");
    expect(home).toContain("STRK20_UNSUPPORTED");
  });

  it("ships a real StarknetKit WalletConnect bundle without Cartridge", () => {
    const js = gunzipSync(Buffer.from(OWNERZ_READY_MOBILE_JS_GZIP_BASE64, "base64")).toString("utf8");
    expect(js.length).toBeGreaterThan(500_000);
    expect(js).toContain("starknet_signTypedData");
    expect(js.toLowerCase()).not.toContain("cartridge");
  });
});
