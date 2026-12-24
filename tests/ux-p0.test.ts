import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  DEFAULT_GATE_THRESHOLD, channelConfirmSummary, freeTruthNote,
  isTrulyFreeUsable, panelQuoteCredits, paymentModeConsequence,
  priceText, privatePreflightLadder, quoteGate, signingSheet,
} from "../src/ux-p0";
import { webCatalog } from "../src/app-catalog";
import { navbarHtml, NAVBAR_CSS } from "../src/navbar";
import { appPage } from "../src/app-page";
// App/channel clients ship as KV assets (/assets/app.js, /assets/channel.js);
// surface assertions cover page HTML plus the client that runs on it.
const APP_CLIENT_JS = readFileSync(new URL("../src/app-client.js", import.meta.url), "utf8");
const CHANNEL_CLIENT_JS = readFileSync(new URL("../src/channel-client.js", import.meta.url), "utf8");

describe("quote-gated Run (P0-1)", () => {
  it("disables a chargeable run until an exact quote exists", () => {
    const unquoted = quoteGate({ runLabel: "Run tool", chargeable: true, quoteCredits: null });
    expect(unquoted.runEnabled).toBe(false);
    expect(unquoted.state).toBe("unquoted");
    const quoting = quoteGate({ runLabel: "Run tool", chargeable: true, quoting: true });
    expect(quoting.runEnabled).toBe(false);
  });

  it("shows exact credits and USD on the enabled button, with balance after", () => {
    const gate = quoteGate({ runLabel: "Run tool", chargeable: true, quoteCredits: 12, balanceCredits: 125 });
    expect(gate.runEnabled).toBe(true);
    expect(gate.runLabel).toBe("Run tool · 12 credits (~$0.12)");
    expect(gate.note).toContain("Balance 125 → 113 credits");
    expect(priceText(5, true)).toBe("up to 5 credits (~$0.05)");
  });

  it("blocks insufficient balance with a top-up path, never a silent charge", () => {
    const gate = quoteGate({ runLabel: "Run tool", chargeable: true, quoteCredits: 500, balanceCredits: 125 });
    expect(gate.runEnabled).toBe(false);
    expect(gate.state).toBe("insufficient");
    expect(gate.note).toContain("Add credits");
    expect(gate.note).toContain("Nothing was charged");
  });

  it("free runs stay enabled and say Free (~$0)", () => {
    const gate = quoteGate({ runLabel: "Run locally", chargeable: false });
    expect(gate.runEnabled).toBe(true);
    expect(gate.runLabel).toContain("Free (~$0)");
  });

  it("panel quotes are exact per formula", () => {
    expect(panelQuoteCredits("private_channels", { ttl: "3600" })).toBe(3);
    expect(panelQuoteCredits("private_channels", { ttl: "86400" })).toBe(6);
    expect(panelQuoteCredits("private_channels", { ttl: "604800" })).toBe(22);
    expect(panelQuoteCredits("hosted_memory", { text: "x".repeat(10241), retention_days: "60" })).toBe(3 + 2 * 2);
    expect(panelQuoteCredits("paid_file_unlock", { ttl: "604800" }, 2 * 1024 * 1024)).toBe(2 + 2 * 7);
    expect(panelQuoteCredits("usernames", { username: "abcd" })).toBe(2500);
    expect(panelQuoteCredits("usernames", { username: "ab" })).toBeNull();
  });

  it("/app ships the gate: auto-quote, stale invalidation, sticky run bar", () => {
    const html = appPage("https://ownerz.naiamstudio.com") + APP_CLIENT_JS;
    expect(html).toContain("quoteGateState");
    expect(html).toContain("scheduleAutoQuote");
    expect(html).toContain("Exact quote first. Nothing charged yet.");
    expect(html).toContain("position:sticky;bottom:0");
    expect(html).toContain('id="quoteNote"');
  });
});

describe("free filter truth (P0-5)", () => {
  it("only truly free usable tools count as free", () => {
    const catalog = webCatalog();
    const byId = new Map(catalog.map((t) => [t.id, t]));
    for (const id of ["private_agent", "proton_translate", "privacy_bridge", "get_balance"]) {
      expect(isTrulyFreeUsable(byId.get(id)!), id).toBe(false);
    }
    for (const tool of catalog) {
      if (tool.baseCredits > 0 || tool.variableCredits > 0) {
        expect(isTrulyFreeUsable(tool), tool.id).toBe(false);
      }
      const networks = (tool as { networks?: string[] }).networks ?? [];
      if (networks.length === 1 && networks[0] === "starknet-mainnet" && tool.id !== "image_resize") {
        expect(isTrulyFreeUsable(tool), tool.id).toBe(false);
        expect(freeTruthNote(tool)).toContain("Mainnet only");
      }
    }
    expect(isTrulyFreeUsable(byId.get("mp4_to_mp3")!)).toBe(true);
    expect(freeTruthNote(byId.get("private_agent")!)).toContain("you pay Proton");
  });

  it("free filter lives on home catalog, no /free-tools page", () => {
    const idx = readFileSync("src/index.ts", "utf8");
    expect(idx).toContain('c.redirect("/?filter=free#catalog", 301)');
    const web = readFileSync("src/web.ts", "utf8") + readFileSync("src/home-client.js", "utf8");
    expect(web).toContain('new URLSearchParams(location.search).get("filter")');
  });
});

describe("channels disclosure + threshold default (P0-4)", () => {
  it("threshold default is sane, not 200000", () => {
    expect(DEFAULT_GATE_THRESHOLD).toBe("10");
    const channel = webCatalog().find((t) => t.id === "private_channels")!;
    const threshold = channel.params.find((p) => p.name === "token_gate_threshold")!;
    expect(threshold.defaultValue).toBe("10");
    expect(threshold.showWhen?.notEquals).toBe("off");
    const advanced = channel.params.filter((p) => p.advanced).map((p) => p.name);
    expect(advanced).toContain("allow_files");
    expect(advanced).toContain("token_gate_mode");
  });

  it("immutable summary names what cannot change", () => {
    const lines = channelConfirmSummary({
      ttl: "86400", max_members: "10", allow_files: "true",
      token_gate_mode: "read_write", token_gate_threshold: "10",
      token_gate_token: "STRK", token_gate_recheck_seconds: "86400",
    });
    expect(lines.join(" ")).toContain("cannot change after creation");
    expect(lines.join(" ")).toContain("10 shielded STRK");
  });
});

describe("signing sheet + preflight (P0-7/P0-8)", () => {
  it("session signing says network, no amount, no funds moved", () => {
    const sheet = signingSheet("session");
    const text = sheet.lines.join(" ");
    expect(text).toContain("Starknet Sepolia testnet");
    expect(text).toContain("moves no funds");
    expect(text).toContain("creates no API key");
  });

  it("payment signing names escrow, creator payout and public legs", () => {
    const text = signingSheet("payment").lines.join(" ");
    expect(text).toContain("escrow");
    expect(text).toContain("never as Ownerz credits");
    expect(text).toContain("timing stay public");
  });

  it("preflight ladder covers register, shielded fee and maturity", () => {
    const ladder = privatePreflightLadder("2 STRK").join(" ");
    expect(ladder).toContain("register in the STRK20 pool");
    expect(ladder).toContain("2 STRK pool fee");
    expect(ladder).toContain("10 blocks");
    expect(ladder).toContain("Public balance does not count");
  });

  it("mode consequences are plain about what stays public", () => {
    expect(paymentModeConsequence("private")).toContain("amount, token and timing");
    expect(paymentModeConsequence("public")).toContain("visible on Starknet Sepolia");
    expect(paymentModeConsequence("both")).toContain("payer chooses");
  });
});

describe("network pill + mobile targets (P0-2/P0-6)", () => {
  it("pill is a compact network flag with compact balance, detail in title/modal only", () => {
    const html = navbarHtml("/app");
    expect(html).toContain("TESTNET");
    expect(html).toContain("net-dot");
    expect(html).toContain("125 cr");
    expect(html).toContain("never summed");
    expect(html).not.toContain("creditsUsd");
    expect(html).not.toContain("network-banner");
    expect(html).not.toContain("networkBanner");
    expect(NAVBAR_CSS).not.toContain(".network-banner");
    expect(NAVBAR_CSS).toContain("min-height:44px");
    expect(NAVBAR_CSS).toContain("tabular-nums");
  });
});
