import { describe, expect, it } from "vitest";
import { homePage } from "../src/web";
import { normalizeSignature } from "../src/wallet";
import { readFileSync } from "node:fs";
// Home/trade clients ship as KV assets (/assets/home.js, /assets/trade.js).
const HOME_CLIENT_JS = readFileSync(new URL("../src/home-client.js", import.meta.url), "utf8");
const TRADE_CLIENT_JS = readFileSync(new URL("../src/trade-client.js", import.meta.url), "utf8");

describe("wallet connect/sign flow", () => {
  const html = homePage("https://ownerz.example", "sitekey", { paymentsEnabled: true, checkoutContractAddress: "0x123", strk20HelperAddress: "0x456" }) + HOME_CLIENT_JS;
  it("has valid inline script syntax", () => {
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts) expect(() => new Function(script)).not.toThrow();
  });
  it("does not let detection overwrite an in-progress approval", () => {
    expect(html).toContain("if (!flowBusy && !sessionActive) status.textContent = \"Detected: \"");
    expect(html).not.toContain("issuedKey");
    expect(html).toContain("Wallet flow already in progress");
    expect(html).toContain("This approval only connects the site");
    expect(html).toContain("now sign the Ownerz challenge in Ready");
  });
  it("renders no Turnstile widget or captcha script when no site key is passed (disabled)", () => {
    const bare = homePage("https://ownerz.example", "", {}) + HOME_CLIENT_JS;
    expect(bare).not.toContain('class="cf-turnstile"');
    expect(bare).not.toContain("challenges.cloudflare.com/turnstile");
    expect(bare).toContain("captchaOn");
  });
  it("uses fresh single-use Turnstile tokens and visible diagnostics", () => {
    expect(html).toContain("freshTurnstileToken");
    expect(html).toContain("window.turnstile.reset()");
    expect(html).toContain("walletDiagnostics");
    expect(html).toContain("no seed, private key, signature, or API key");
  });
  it("checks Sepolia and times out wallet approvals", () => {
    expect(html).toContain("wallet_switchStarknetChain");
    expect(html).toContain("0x534e5f5345504f4c4941");
    expect(html).toContain("Signature timed out");
  });
});

describe("resilient connect after approval", () => {
  it("proceeds when standard connect hangs but approved address appears", async () => {
    const html = homePage("https://ownerz.example", "sitekey", {}) + HOME_CLIENT_JS;
    const fn = html.match(/async function connectResilient[\s\S]*?\n}\n/)?.[0];
    expect(fn).toBeTruthy();
    const raw: any = { selectedAddress: "", request: async () => [] };
    setTimeout(() => { raw.selectedAddress = "0xabc123"; }, 300);
    class FakeAccount { address: string; constructor(opts: any) { this.address = opts.address; } }
    const starknet = { WalletAccountV6: Object.assign(FakeAccount, { connect: () => new Promise(() => {}) }) };
    const wallet: any = { name: "Ready", accounts: [], __ownerzRaw: raw, features: {} };
    const run = new Function("diag", "errorText", "status", fn + "; return connectResilient;")(
      () => {}, (e: any) => String(e?.message || e), { textContent: "" });
    const account = await run(wallet, starknet, {});
    expect(account.address).toBe("0xabc123");
  });
  it("keeps injected wallet identity stable and polls approved address", () => {
    const html = homePage("https://ownerz.example", "sitekey", {}) + HOME_CLIENT_JS;
    expect(html).toContain("injectedWalletCache");
    expect(html).toContain("connect_address_seen");
    expect(html).toContain("connect_silent_probe");
    expect(html).toContain("polling for the approved account");
  });
});

describe("signature normalization", () => {
  it("accepts hex, decimal, bigint and number felt arrays", () => {
    expect(normalizeSignature(["0x0A", "11", 12n, 13])).toEqual(["0xa", "0xb", "0xc", "0xd"]);
  });
  it("accepts { r, s } and wrappers", () => {
    expect(normalizeSignature({ r: "0x1", s: "2" })).toEqual(["0x1", "0x2"]);
    expect(normalizeSignature({ signature: ["0x3", "4"] })).toEqual(["0x3", "0x4"]);
    expect(normalizeSignature({ result: { signature: [5n, "0x6"] } })).toEqual(["0x5", "0x6"]);
  });
  it("accepts a 9-part numeric-key object like Ready smart accounts", () => {
    const nine = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [String(i), String(i + 1)]));
    expect(normalizeSignature(nine)).toEqual(["0x1","0x2","0x3","0x4","0x5","0x6","0x7","0x8","0x9"]);
  });
  it("rejects garbage without echoing values", () => {
    expect(() => normalizeSignature(["not-a-felt"])).toThrow("array of Starknet felts");
    expect(() => normalizeSignature([])).toThrow("array of Starknet felts");
    expect(() => normalizeSignature({ foo: "bar" })).toThrow("array of Starknet felts");
  });
  it("client normalizes the same shapes and logs shape only", () => {
    const html = homePage("https://ownerz.example", "sitekey", {}) + HOME_CLIENT_JS;
    expect(html).toContain("normalizeSignatureClient");
    expect(html).toContain("signed_shape");
    const fn = html.match(/function feltToHexClient[\s\S]*?\nfunction normalizeSignatureClient[\s\S]*?\n/)?.[0];
    expect(fn).toBeTruthy();
    const run = new Function(fn + "; return normalizeSignatureClient;")();
    expect(run({ 0: "10", 1: "0xb", 2: 12n })).toEqual(["0xa", "0xb", "0xc"]);
    expect(run({ r: "1", s: "0x2" })).toEqual(["0x1", "0x2"]);
  });
});

describe("API key rotation web UI", () => {
  it("one shared key panel only: no Developer-details manager, no retained plaintext", () => {
    const html = homePage("https://ownerz.example", "sitekey", {}) + HOME_CLIENT_JS;
    expect(html).not.toContain('id="rotateKey"');
    expect(html).not.toContain('id="keyList"');
    expect(html).not.toContain('id="copyKey"');
    expect(html).not.toContain('id="walletKeys"');
    expect(html.match(/id="agent-access-/g)).toHaveLength(1);
    expect(html.match(/data-key-modal id=/g)).toHaveLength(1);
    expect(html).toContain("Replace revoked trial key");
    expect(html).toContain("Never share an API key in chat");
    expect(html).toContain("/api/keys/");
    expect(html).not.toContain("issuedKey");
    expect(html).not.toContain("sessionKey");
  });
});

describe("one-click payments", () => {
  const html = homePage("https://ownerz.example", "sitekey", { paymentsEnabled: true, checkoutContractAddress: "0x123", strk20HelperAddress: "0x456" }) + HOME_CLIENT_JS;
  it("shows two big pay buttons and hides MCP endpoint in developer details", () => {
    expect(html).toContain("Pay 1 USDC · Public");
    expect(html).toContain("Pay 1 USDC · Private STRK20");
    expect(html).toContain('id="developerDetails"');
    expect(html.indexOf("Pay 1 USDC · Public")).toBeLessThan(html.indexOf("MCP endpoint"));
    expect(html).not.toContain("Create Sepolia top-up");
    expect(html).not.toContain("Create private STRK20 intent");
    expect(html).not.toContain("passing intent_hash");
  });
  it("cookie-only session restore; legacy stored key is dropped, never restored", () => {
    expect(html).toContain('sessionStorage.removeItem("ownerz_session_key")');
    expect(html).not.toContain('sessionStorage.getItem("ownerz_session_key")');
    expect(html).not.toContain('sessionStorage.setItem("ownerz_session_key"');
    expect(html).toContain("restoreSession");
    expect(html).toContain("ensurePaySession");
  });
  it("public pay is one multicall approve+pay with mocked intent", () => {
    const fn = html.match(/function buildPublicPayCalls[\s\S]*?\n}\n/)?.[0];
    expect(fn).toBeTruthy();
    const build = new Function(fn + "; return buildPublicPayCalls;")();
    const calls = build({ token_address: "0xtoken", checkout_contract_address: "0xcheckout", amount_micro_usdc: 1000000, checkout_call: { calldata: ["0xhash", "0xtoken", "0xf4240", "0x0", "0x123"] } });
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual({ contractAddress: "0xtoken", entrypoint: "approve", calldata: ["0xcheckout", "0xf4240", "0x0"] });
    expect(calls[1].entrypoint).toBe("pay");
    expect(html).toContain("connectedAccount.execute(buildPublicPayCalls(intent))");
  });
  it("preflights USDC Sepolia balance with faucet warning and human errors", () => {
    expect(html).toContain('id="usdcBalanceLabel"');
    expect(html).toContain('id="refreshUsdc"');
    expect(html).toContain("fetchTokenBalance");
    expect(html).toContain('id="topupCurrency"');
    expect(html).toContain("Pay with STRK");
    expect(html).toContain("/api/topup/quote");
    expect(html).toContain("starknet_call");
    expect(html).toContain("https://faucet.circle.com");
    expect(html).toContain("Not enough " + '"' + " + currency");
    expect(html).toContain("humanPayError");
    expect(html).toContain("Transfer amount exceeds balance");
    expect(html).toContain("pub.disabled = insufficient || !currentQuote");
    const cfg = html.match(/const TOKEN_CONFIG = \{[\s\S]*?\n\};/)?.[0];
    const fn = html.match(/function formatAtomic[\s\S]*?\n}\n/)?.[0];
    const format = new Function((cfg ?? "") + (fn ?? "") + "; return formatAtomic;")();
    expect(format(2000000n, "USDC")).toBe("2");
    expect(format(1500000n, "USDC")).toBe("1.5");
    expect(format(20200000000000000000n, "STRK")).toBe("20.2");
  });
  it("private pay uses register-if-needed then wallet actions, verify polling, no repay", () => {
    expect(html).toContain('strk20InvokeTransaction([{ type: "register" }])');
    expect(html).toContain("strk20InvokeTransaction(intent.wallet_api_actions)");
    expect(html).toContain("verifyWithPolling");
    expect(html).toContain("ownerz_pending_payment");
    expect(html).toContain("Check payment status");
    expect(html).toContain("Do not pay again");
    expect(html).toContain("INVALID_REQUEST_PAYLOAD");
    expect(html).toContain("No funds moved");
    expect(html).not.toContain("strk20Balances(");
    expect(html).toContain("never reads your shielded balance");
    expect(html).toContain("INSUFFICIENT_PRIVATE_BALANCE");
    expect(html).toContain("payStepsRender(steps, steps.length)");
    // No shielded-balance reveal: capability check, simulate dry-run,
    // separate register, error codes; wallet checks internally at signing.
    expect(html).toContain('id="strk20Register"');
    expect(html).not.toContain('id="strk20Shielded"');
    expect(html).toContain("app.avnu.fi");
    expect(html).toContain("app.ekubo.org");
    expect(html).toContain("wallet_supportedWalletApi");
    expect(html).toContain("strk20PrepareInvoke(intent.wallet_api_actions, true)");
    expect(html).toContain("walletErrorDetail");
    expect(html).toContain("2 STRK");
  });
  it("credits balance refresh reads available_credits and shows amount added", () => {
    // Regression: /api/balance returns available_credits; reading only
    // balance_credits left the label stale after a credited private payment.
    expect(html).toContain("data.available_credits ?? data.balance_credits");
    expect(html).toContain("data.credits_added ?? data.credits");
    expect(html).toContain("Promise.allSettled([refreshUsdcPreflight(), refreshBalance()])");
  });
});
