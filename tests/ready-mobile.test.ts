import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { homePage } from "../src/web";
import { appPage } from "../src/app-page";
import {
  READY_MOBILE_CLIENT_JS,
  READY_MOBILE_GUIDANCE,
  READY_MOBILE_STRK20_LABEL,
  READY_MOBILE_WALLET_NAME,
} from "../src/ready-mobile-client";

describe("Ready mobile linking (no WalletConnect)", () => {
  it("offers Ready mobile in-app on home and /app, keeping desktop injected", () => {
    const home = homePage("https://ownerz.example");
    expect(home).toContain(READY_MOBILE_WALLET_NAME);
    expect(home).toContain("ownerzConnectReadyMobile");
    expect(home).toContain("Desktop: Ready/Xverse extension");
    expect(home).toContain("inside the Ready app browser");
    const app = appPage("https://ownerz.example");
    expect(app).toContain(READY_MOBILE_WALLET_NAME);
    expect(app).toContain("ownerzConnectReadyMobile");
  });

  it("wraps the injected in-app provider and guides honestly outside it", () => {
    expect(READY_MOBILE_CLIENT_JS).toContain("window.starknet_argentX");
    expect(READY_MOBILE_CLIENT_JS).toContain("ownerzIsReadyInAppBrowser");
    expect(READY_MOBILE_GUIDANCE).toContain("inside the Ready app browser");
    expect(READY_MOBILE_GUIDANCE).toContain("QR pairing is not offered");
  });

  it("labels the STRK20 boundary honestly and guards the private path", () => {
    expect(READY_MOBILE_STRK20_LABEL).toContain("STRK20 Wallet API");
    expect(READY_MOBILE_STRK20_LABEL).toContain("No QR pairing is offered");
    const home = homePage("https://ownerz.example");
    expect(home).toContain("__ownerzMobileInApp");
    expect(home).toContain("STRK20_UNSUPPORTED");
  });

  it("ships no starknetkit/Reown/WalletConnect/Cartridge dependency", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    for (const name of Object.keys(deps)) {
      expect(name).not.toMatch(/starknetkit|walletconnect|reown|cartridge/i);
    }
    const lock = readFileSync("package-lock.json", "utf8");
    expect(lock).not.toMatch(/node_modules\/(starknetkit|@walletconnect|@reown|@cartridge)\//);
    expect(READY_MOBILE_CLIENT_JS).not.toMatch(/walletconnect|starknetkit/i);
  });
});
