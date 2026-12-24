import { describe, expect, it } from "vitest";
import { homePage } from "../src/web";
import { INTRO_JS, introHtml } from "../src/intro";
import { OWNERZ_BACKGROUND_HEIGHT, OWNERZ_BACKGROUND_KV_KEY, OWNERZ_BACKGROUND_WIDTH } from "../src/background";
import { OWNERZ_BUTTERFLY_BASE64 } from "../src/butterfly";
import { OWNERZ_LOGO_WEBP_BASE64 } from "../src/logo";
import { OWNERZ_FAVICONS_BASE64 } from "../src/favicon";
import { readFileSync } from "node:fs";
// Home/trade clients ship as KV assets (/assets/home.js, /assets/trade.js).
const HOME_CLIENT_JS = readFileSync(new URL("../src/home-client.js", import.meta.url), "utf8");
const TRADE_CLIENT_JS = readFileSync(new URL("../src/trade-client.js", import.meta.url), "utf8");

// PQC best-practices final slice: static/client assets. Escaping and
// XSS sinks, bounded inputs, and fail-closed config interpolation on
// the home page and intro; embedded assets stay inert base64.

const html = homePage("https://ownerz.example", "sitekey", {
  paymentsEnabled: true,
  checkoutContractAddress: "0x123",
  strk20HelperAddress: "0x456",
}) + HOME_CLIENT_JS;

function extract(pattern: RegExp): string {
  const fn = html.match(pattern)?.[0];
  expect(fn).toBeTruthy();
  return fn as string;
}

describe("homePage static config fails closed", () => {
  it("keeps valid origin, site key, and contract addresses", () => {
    expect(html).toContain("https://ownerz.example/mcp");
    expect(html).toContain('data-sitekey="sitekey"');
    expect(html).toContain("Checkout contract 0x123");
    expect(html).not.toContain('id="topup" type="button" disabled');
    expect(html).not.toContain('id="privateTopup" class="secondary" type="button" disabled');
  });

  it("neutralizes a hostile origin instead of interpolating it", () => {
    for (const origin of [
      'https://x.example/"><script>alert(1)</script>',
      "javascript:alert(1)",
      "https://user:pass@ownerz.example",
      "not a url",
      `https://${"a".repeat(300)}.example`,
    ]) {
      const page = homePage(origin) + HOME_CLIENT_JS;
      expect(page).not.toContain("<script>alert(1)</script>");
      expect(page).not.toContain("javascript:alert(1)");
      expect(page).not.toContain("user:pass");
      expect(page).toMatch(/https:\/\/[a-z0-9.-]+\/mcp/);
    }
  });

  it("drops a malformed Turnstile site key and its script", () => {
    const page = homePage("https://ownerz.example", 'x" onmouseover="alert(1)') + HOME_CLIENT_JS;
    expect(page).not.toContain("onmouseover");
    expect(page).not.toContain('class="cf-turnstile"');
    expect(page).not.toContain("challenges.cloudflare.com/turnstile");
  });

  it("disables payments for malformed or zero contract addresses", () => {
    const page = homePage("https://ownerz.example", "", {
      paymentsEnabled: true,
      checkoutContractAddress: '0x123"><svg onload=alert(1)>',
      strk20HelperAddress: "0x0000",
    }) + HOME_CLIENT_JS;
    expect(page).not.toContain("<svg onload");
    expect(page).toContain('id="topup" type="button" disabled');
    expect(page).toContain('id="privateTopup" class="secondary" type="button" disabled');
    // Malformed config never renders as a payable destination; the
    // generic copy still names the escrow-only rule and open mainnet.
    expect(page).not.toContain('0x123"><svg');
    expect(page).toContain("never to a personal wallet");
    expect(page).toContain("Mainnet is open");
  });
});

describe("client XSS sinks", () => {
  it("only clears innerHTML, never assigns data to it", () => {
    // Embedded modules outside this slice own their own sinks; the
    // home-page script itself only clears innerHTML.
    for (const sink of ["warning.innerHTML", "banner.innerHTML", "pub.innerHTML", "priv.innerHTML"]) {
      expect(html).not.toContain(sink);
    }
    expect(html).toContain('walletSelect.innerHTML = "";');
    expect(INTRO_JS).not.toContain("innerHTML");
    expect(html).not.toContain("eval(");
    expect(html).not.toContain("new Function");
    expect(html).not.toContain("document.write");
  });

  it("returnTo accepts same-site paths and rejects breakout payloads", () => {
    const fn = extract(/function returnToPath\(\) \{[\s\S]*?\n\}/);
    const run = (value: string) =>
      new Function("location", `${fn}; return returnToPath;`)({
        search: `?returnTo=${encodeURIComponent(value)}`,
      })();
    expect(run("/app")).toBe("/app");
    expect(run("/developers?tab=keys#top")).toBe("/developers?tab=keys#top");
    for (const evil of [
      '//evil.example',
      '/"><svg onload=alert(1)>',
      "/\\evil.example",
      "/app onclick=alert(1)",
      "javascript:alert(1)",
      `/${"a".repeat(600)}`,
      "/app`alert(1)`",
    ]) {
      expect(run(evil)).toBe("");
    }
  });

  it("cookie-only auth never replays a retained key", () => {
    expect(html).toContain('function authKey() { return ""; }');
  });
});

describe("client input bounds", () => {
  it("signature normalization caps felt length, nesting, and key count", () => {
    const fn = extract(/function feltToHexClient[\s\S]*?\nfunction normalizeSignatureClient[\s\S]*?\n/);
    const normalize = new Function(`${fn}; return normalizeSignatureClient;`)();
    expect(normalize(["0x1", "2"])).toEqual(["0x1", "0x2"]);
    expect(() => normalize([`0x${"f".repeat(5000)}`])).toThrow();
    expect(() => normalize([Array.from({ length: 100 }, () => "0x1")])).toThrow();
    const manyKeys = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [String(i), "0x1"]));
    expect(() => normalize(manyKeys)).toThrow();
  });

  it("public pay calls bound amount, addresses, and calldata", () => {
    const helper = extract(/function boundedAtomicClient[^\n]*/);
    const fn = extract(/function buildPublicPayCalls[\s\S]*?\n\}/);
    const build = new Function(`${helper}\n${fn}; return buildPublicPayCalls;`)();
    const intent = {
      token_address: "0xtoken",
      checkout_contract_address: "0xcheckout",
      amount_micro_usdc: 1000000,
      checkout_call: { calldata: ["0xhash"] },
    };
    expect(build(intent)).toHaveLength(2);
    expect(() => build({ ...intent, amount_micro_usdc: 0 })).toThrow(/malformed/);
    expect(() => build({ ...intent, amount_micro_usdc: -5 })).toThrow(/malformed/);
    expect(() => build({ ...intent, token_address: "x".repeat(500) })).toThrow(/malformed/);
    expect(() =>
      build({ ...intent, checkout_call: { calldata: Array.from({ length: 100 }, () => "0x1") } }),
    ).toThrow(/malformed/);
    expect(() => build(null)).toThrow(/malformed/);
  });

  it("pending payment from session storage is shape-validated", () => {
    const valid = extract(/function validPendingPayment[^\n]*/);
    const pending = extract(/function pendingPayment\(\)[^\n]*/);
    const run = (raw: string | null) =>
      new Function("sessionStorage", `${valid}\n${pending}; return pendingPayment;`)({
        getItem: () => raw,
      })();
    expect(run(JSON.stringify({ intent_id: "pay_abc123", tx_hash: "0xabc" }))).toEqual({
      intent_id: "pay_abc123",
      tx_hash: "0xabc",
    });
    expect(run(JSON.stringify({ intent_id: 'x"><svg>', tx_hash: "0xabc" }))).toBeNull();
    expect(run(JSON.stringify({ intent_id: "pay_abc", tx_hash: "not-a-hash" }))).toBeNull();
    expect(run("x".repeat(5000))).toBeNull();
    expect(run(null)).toBeNull();
  });

  it("fetchJson caps the response body and still parses small JSON", async () => {
    const fn = extract(/async function fetchJson[^\n]*/);
    const load = (fetchImpl: unknown) =>
      new Function("fetch", `${fn}; return fetchJson;`)(fetchImpl);
    const small = load(async () => ({
      body: {
        getReader: () => {
          let sent = false;
          return {
            read: async () => {
              if (sent) return { done: true };
              sent = true;
              return { done: false, value: new TextEncoder().encode('{"ok":true}') };
            },
            cancel: async () => {},
          };
        },
      },
    }));
    await expect(small("/api/session", {})).resolves.toMatchObject({ data: { ok: true } });

    const huge = load(async () => ({
      body: {
        getReader: () => ({
          read: async () => ({ done: false, value: new Uint8Array(600_000) }),
          cancel: async () => {},
        }),
      },
    }));
    await expect(huge("/api/session", {})).rejects.toThrow(/too large/);
  });
});

describe("embedded static assets stay inert", () => {
  it("image constants are bounded base64 with the expected magic", () => {
    const base64 = /^[A-Za-z0-9+/]+={0,2}$/;
    expect(OWNERZ_BACKGROUND_KV_KEY).toMatch(/^[a-z0-9.-]{1,64}$/);
    expect(OWNERZ_BACKGROUND_WIDTH).toBe(1920);
    expect(OWNERZ_BACKGROUND_HEIGHT).toBe(1440);
    expect(OWNERZ_BUTTERFLY_BASE64.startsWith("UklGR")).toBe(true);
    expect(OWNERZ_LOGO_WEBP_BASE64.startsWith("UklGR")).toBe(true);
    for (const asset of [OWNERZ_BUTTERFLY_BASE64, OWNERZ_LOGO_WEBP_BASE64]) {
      expect(asset).toMatch(base64);
      expect(asset.length).toBeLessThan(200_000);
    }
    expect(Object.keys(OWNERZ_FAVICONS_BASE64).sort()).toEqual(["16", "180", "192", "32", "48", "512"]);
    for (const icon of Object.values(OWNERZ_FAVICONS_BASE64)) {
      expect(icon.startsWith("iVBOR")).toBe(true);
      expect(icon).toMatch(base64);
    }
  });

  it("intro slides are static and navigation clamps non-finite input", () => {
    expect(introHtml().match(/data-intro-slide /g)).toHaveLength(4);
    expect(INTRO_JS).toContain("if(!isFinite(i))return;");
    expect(INTRO_JS).not.toContain("eval(");
  });
});
