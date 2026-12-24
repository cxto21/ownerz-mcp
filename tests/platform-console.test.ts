import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { readFileSync } from "node:fs";
import {
  BASTION_PLATFORM_PRESET,
  mountPlatformConsole,
  platformConsolePage,
} from "../src/platform/console";
import { navbarHtml } from "../src/navbar";
import { developersPage, privacyPage } from "../src/pages";
import { LLMS_TXT } from "../src/web";
import type { Env } from "../src/types";

const llmsFile = readFileSync(new URL("../llms.txt", import.meta.url), "utf8");

async function requestConsole(env: Record<string, unknown>) {
  const app = new Hono<{ Bindings: Env }>();
  mountPlatformConsole(app);
  const response = await app.request(
    "https://ownerz.example/platform",
    {},
    env as unknown as Record<string, unknown>,
  );
  return { status: response.status, html: await response.text() };
}

describe("Ownerz Platform console (/platform)", () => {
  it("serves the signed-out explanation with a connect path", async () => {
    const { status, html } = await requestConsole({ PLATFORM_ENABLED: "true" });
    expect(status).toBe(200);
    expect(html).toContain('data-session-state="signed-out"');
    expect(html).toContain("Connect a Sepolia wallet to open the console");
    expect(html).toContain('id="pfConnectBtn"');
    expect(html).toContain("Connect wallet");
    // Console sections stay hidden until a Sepolia session exists.
    expect(html).toContain('id="pfConsole" hidden');
  });

  it("serves the PLATFORM_ENABLED gated state when disabled", async () => {
    const { status, html } = await requestConsole({});
    expect(status).toBe(200);
    expect(html).toContain('data-platform-enabled="false"');
    expect(html).toContain("Platform is gated on this deployment");
    expect(html).toContain("PLATFORM_ENABLED");
    expect(html).toContain("503 platform_not_enabled");
  });

  it("blocks a mainnet session explicitly and never claims a mainnet debit", () => {
    const html = platformConsolePage({ platformEnabled: true, sessionState: "mainnet" });
    expect(html).toContain("Mainnet session: Platform is blocked here");
    expect(html).toContain("explicitly blocked for this session");
    expect(html).toContain("Switch to Sepolia and sign");
    expect(html).toContain("Changing the network pill changes only your view");
    expect(html).toContain('id="pfConsole" hidden');
    // Truth strip: Sepolia testnet demo, no mainnet debit, anywhere.
    expect(html).toContain("Starknet Sepolia testnet demo only");
    expect(html).toContain("never debits a mainnet balance");
    expect(html).not.toContain("debits your mainnet");
    expect(html).not.toContain("mainnet billing is live");
    expect(html).not.toContain("spend mainnet credits");
  });

  it("shows the working console for a Sepolia session", () => {
    const html = platformConsolePage({ platformEnabled: true, sessionState: "sepolia" });
    expect(html).toContain("Sepolia session ready");
    expect(html).toContain('id="pfConsole">');
    expect(html).not.toContain('id="pfConsole" hidden');
  });

  it("carries the positioning honestly, with no unproven superlatives", () => {
    const html = platformConsolePage({});
    expect(html).toContain("Private tools for agents.");
    expect(html).toContain("The PQC-ready Swiss army knife for humans and agents");
    expect(html).toContain("PQC-ready by layer, not full PQC");
    expect(html).toContain("One wallet access, many products");
    expect(html).toContain("Build a mini-app inside Ownerz");
    expect(html).toContain("Developer-pays, user-pays, or hybrid billing");
    expect(html).toContain("quoted first and capped before any debit");
    for (const claim of ["fully post-quantum", "first known", "the only platform", "unbreakable", "anonymous by default"]) {
      expect(html.toLowerCase()).not.toContain(claim);
    }
  });

  it("maps console features to the real platform endpoints with the CSRF header", () => {
    const html = platformConsolePage({ sessionState: "sepolia" });
    for (const endpoint of [
      "/api/platform/health",
      "/api/platform/products",
      "/keys",
      "/rotate",
      "/revoke",
      "/webhook-secret/rotate",
      "/webhook-deliveries",
      "/billing/operations",
      "/connect/authorize",
      "/api/platform/connect/token",
    ]) expect(html).toContain(endpoint);
    expect(html).toContain('"x-ownerz-csrf":"1"');
    // Product form fields: name, slug, billing mode/share, origins,
    // redirects, webhook, caps, quota.
    for (const id of ["pfName", "pfSlug", "pfBillingMode", "pfShare", "pfOrigins",
      "pfRedirects", "pfWebhookUrl", "pfMaxCharge", "pfDailyCap", "pfStorageQuotaMb"]) {
      expect(html).toContain(`id="${id}"`);
    }
    // Billing meter + pagination, summaries with privacy labels.
    expect(html).toContain("pfBillingMeter");
    expect(html).toContain("pfOpsPrev");
    expect(html).toContain("Ciphertext-only");
    expect(html).toContain("not end-to-end encrypted");
    expect(html).toContain("opaque per-product subject");
  });

  it("ships the BASTION preset with conservative caps and no invented endpoint", () => {
    expect(BASTION_PLATFORM_PRESET.name).toBe("BASTION by Treazury");
    expect(BASTION_PLATFORM_PRESET.slug).toBe("bastion");
    expect(BASTION_PLATFORM_PRESET.billing_mode).toBe("developer");
    expect(BASTION_PLATFORM_PRESET.allowed_origins).toEqual(["https://bastion-treazury.pages.dev"]);
    expect(BASTION_PLATFORM_PRESET.webhook_url).toBe("");
    expect(BASTION_PLATFORM_PRESET.redirect_uris).toEqual([]);
    expect(BASTION_PLATFORM_PRESET.max_charge_credits).toBeLessThanOrEqual(100);
    expect(BASTION_PLATFORM_PRESET.daily_cap_credits).toBeLessThanOrEqual(500);
    const html = platformConsolePage({ sessionState: "sepolia" });
    expect(html).toContain("Load BASTION by Treazury preset");
    expect(html).toContain("https://bastion-treazury.pages.dev");
    expect(html).toContain("does not invent either");
  });

  it("shows secrets exactly once in a popup and never re-renders them", () => {
    const html = platformConsolePage({ sessionState: "sepolia" });
    expect(html).toContain('id="pfSecretBackdrop"');
    expect(html).toContain("Shown exactly once");
    // Close clears every secret input and the popup DOM.
    expect(html).toContain("function closeSecrets()");
    expect(html).toContain('input.value=""');
    expect(html).toContain('box.innerHTML=""');
    // Lists render prefixes only; no secret value is baked into the page.
    expect(html).toContain("key_prefix");
    expect(html).not.toMatch(/ow_sk_test_[A-Za-z0-9_-]{8,}/);
    expect(html).not.toMatch(/ow_pk_test_[A-Za-z0-9_-]{8,}/);
    // Secrets never touch browser storage; snippets use env vars only.
    expect(html).not.toContain("localStorage.setItem(\"ownerz_secret");
    expect(html).toContain("process.env.OWNERZ_SECRET_KEY");
    expect(html).toContain("process.env.OWNERZ_PUBLISHABLE_KEY");
    expect(html).toContain("environment variables only");
  });

  it("uses the shared navbar/sidebar/footer and enhanced dropdowns", () => {
    const html = platformConsolePage({ sessionState: "sepolia" });
    expect(html).toContain('class="brand"');
    expect(html).toContain("ownerz-sidebar");
    expect(html).toContain("ownerz-footer");
    expect(html).toContain("ownerz-bottomnav");
    // Dropdown system: CSS surface + enhancer script + native selects.
    expect(html).toContain(".oz-dd-button");
    expect(html).toContain("/assets/dropdown.js?v=");
    expect(html.match(/<select/g)?.length).toBeGreaterThanOrEqual(6);
    for (const id of ["pfProductSelect", "pfBillingMode", "pfKeyKind", "pfKeyExpiry",
      "pfRotateGrace", "pfConnectRedirect", "pfConnectCap"]) {
      expect(html).toContain(`<select id="${id}"`);
    }
    // Glass dark square periwinkle identity comes from the shared shell.
    expect(html).toContain("border-radius:2px");
    expect(html).toContain("#99b0ff");
    // Truth copy survives the network-view filter.
    expect(html).toContain("data-net-exempt");
  });

  it("links Platform from the sidebar as Sepolia-only and tells view from session", () => {
    const nav = navbarHtml("/platform");
    expect(nav).toContain('href="/platform" data-net-only="sepolia"');
    expect(nav).toContain("Network view");
    expect(nav).toContain("switching the view does not switch your signed session");
    expect(nav).toContain("walletSessionNet");
    expect(nav).toContain("view differs from session");
  });

  it("links /platform from developers, OAuth first, env-var keys only", () => {
    const html = developersPage({ origin: "https://ownerz.example" });
    expect(html).toContain("Private tools for agents.");
    expect(html).toContain("The PQC-ready Swiss army knife for humans and agents");
    expect(html).toContain('href="https://ownerz.example/platform"');
    expect(html).toContain("Open the Platform console");
    expect(html).toContain("Connect an agent: OAuth first");
    expect(html.indexOf("OAuth first")).toBeLessThan(html.indexOf("Ownerz Platform: one wallet"));
    expect(html).toContain("${OWNERZ_API_KEY}");
    expect(html).toContain("never debits a mainnet balance");
    expect(html).not.toContain("Bearer &lt;ownerz-api-key&gt;");
    expect(html).not.toContain("<wallet-account-api-key>");
  });

  it("links /platform from llms.txt in both the served text and the file", () => {
    for (const text of [LLMS_TXT, llmsFile]) {
      expect(text).toContain("https://ownerz.naiamstudio.com/platform");
      expect(text).toContain("/developers, /platform,");
      expect(text).toContain("never debits a mainnet balance");
      expect(text).toContain("mainnet session explicitly blocked");
    }
  });

  it("declares platform retention in privacy without provider brands", () => {
    const html = privacyPage({ origin: "https://ownerz.example" });
    expect(html).toContain("Platform products and keys (Sepolia testnet demo)");
    expect(html).toContain("Connect sessions and subjects");
    expect(html).toContain("Platform storage objects");
    expect(html).toContain("shown exactly once");
    expect(html).toContain("never debits a mainnet balance");
    expect(html).not.toContain("Cloudflare Images");
    expect(html).not.toContain("Workers AI");
    expect(html).not.toContain("Lumo");
    expect(html).toContain("provider brands are not named in the product interface");
  });
});
