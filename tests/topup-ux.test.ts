import { describe, expect, it } from "vitest";
import { homePage } from "../src/web";
import { navbarHtml } from "../src/navbar";
import { readFileSync } from "node:fs";
// Home/trade clients ship as KV assets (/assets/home.js, /assets/trade.js).
const HOME_CLIENT_JS = readFileSync(new URL("../src/home-client.js", import.meta.url), "utf8");
const TRADE_CLIENT_JS = readFileSync(new URL("../src/trade-client.js", import.meta.url), "utf8");

const html = homePage("https://ownerz.example", "", {
  paymentsEnabled: true,
  checkoutContractAddress: "0x" + "11".repeat(32),
  strk20HelperAddress: "0x" + "22".repeat(32),
}) + HOME_CLIENT_JS;

describe("topup wallet UX (no dead clicks)", () => {
  it("shows a prominent waiting-for-wallet banner with extension guidance", () => {
    expect(html).toContain('id="walletWait"');
    expect(html).toContain("Waiting for your wallet extension");
    expect(html).toContain("Click the wallet toolbar icon");
    expect(html).toContain("showWalletWait");
    expect(html).toContain("setPayBusyUI(true)");
  });
  it("private button enabled with live helper status note", () => {
    expect(html).toContain('id="privateTopupNote"');
    expect(html).toContain("refreshPrivateRailNote");
    expect(html).toContain("/api/mainnet/owner-action");
    expect(html).toContain("Private STRK20 · mainnet open: shield pack + pool fee first");
    expect(html).not.toMatch(/id="privateTopup"[^>]*disabled/);
  });
  it("pack selection works from modal event and ?topup= param", () => {
    expect(html).toContain("ownerz:topup-pack");
    expect(html).toContain('get("topup")');
    const nav = navbarHtml("/");
    expect(nav).toContain("wallet-packs a");
    expect(nav).toContain("modal.classList.remove('open')");
    expect(nav).toContain("ownerz:topup-pack");
  });
  it("trial explains Sepolia-only on mainnet instead of dying", () => {
    expect(html).toContain("Claim 25 trial credits (mainnet, 30 days)");
    expect(html).toContain("Purchased credits do not expire");
    expect(html).not.toContain("Trial is Sepolia testnet only");
    expect(html).toContain("refreshTrialButton");
  });
  it("private intent creation reuses an unpaid pending intent", () => {
    const core = readFileSync("src/core.ts", "utf8");
    expect(core).toContain("reused_pending_intent");
    expect(core).toContain("status = 'pending' AND tx_hash IS NULL");
  });
});

describe("network labels derive from selector", () => {
  it("balance and quote labels carry the selected network", () => {
    expect(html).toContain('Balance (" + ownerzNetLabel() + ")');
    expect(html).toContain('Quote (" + ownerzNetLabel() + ")');
    expect(html).toContain("refreshTopupStatusNote");
    expect(html).toContain("Mainnet top-up open: real money");
  });
  it("catalog surfaces are not hardcoded Sepolia", () => {
    const catalog = readFileSync("src/app-catalog.ts", "utf8");
    expect(catalog).toContain("Created on your selected network: Sepolia testnet or mainnet");
    expect(catalog).toContain('value: "base", label: "Base (mainnet, real USDC)"');
    expect(catalog).not.toContain("Mainnet chains are blocked");
    const core = readFileSync("src/core.ts", "utf8");
    expect(core).not.toContain("on Starknet Sepolia with STRK20");
    expect(core).toContain("NETWORKS[network].label} with STRK20 Wallet API");
  });
});
