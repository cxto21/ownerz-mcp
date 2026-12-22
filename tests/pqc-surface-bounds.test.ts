import { describe, expect, it } from "vitest";
import { altLandingPage, familyRiversHtml } from "../src/alt-landings";
import { navbarHtml } from "../src/navbar";
import {
  OWNERZ_BACKGROUND_PATH,
  OWNERZ_LOGO_URL,
  pricingPage,
  statusPage,
  supportPage,
} from "../src/pages";

// Bounded-input / escaping regressions for the static surface files
// (pages, navbar, alt-landings): caller-supplied values must never
// break out of an attribute or the <style> element, malformed payment
// destinations fail closed, and valid inputs render unchanged.
describe("static surface bounds", () => {
  it("navbar rejects a logo URL that would break out of the src attribute", () => {
    const html = navbarHtml("/", '/x.webp" onerror="alert(1)');
    expect(html).not.toContain("onerror");
    expect(html).toContain('src="/assets/ownerz_logotype.webp?v=0.16.0"');
    expect(navbarHtml("/", "javascript:alert(1)")).not.toContain("javascript:");
    expect(navbarHtml("/", `/${"a".repeat(3000)}.webp`)).toContain(
      'src="/assets/ownerz_logotype.webp?v=0.16.0"',
    );
  });

  it("navbar keeps valid logo URLs and escapes ampersands in the attribute", () => {
    expect(navbarHtml("/app", "/assets/ownerz_logotype.webp")).toContain(
      'src="/assets/ownerz_logotype.webp"',
    );
    expect(navbarHtml("/", "https://cdn.example/logo.webp?a=1&b=2")).toContain(
      'src="https://cdn.example/logo.webp?a=1&amp;b=2"',
    );
    expect(navbarHtml("/pricing")).toContain('aria-current="page"');
  });

  it("pages reject asset URLs containing markup, quotes, or controls", () => {
    const html = statusPage({
      origin: "https://ownerz.example",
      logoUrl: '/x.webp" onerror="alert(1)',
      backgroundUrl: "/x.png</style><script>alert(2)</script>",
    });
    expect(html).not.toContain("onerror");
    expect(html).not.toContain("<script>alert(2)</script>");
    expect(html).toContain(OWNERZ_LOGO_URL);
    expect(html).toContain(`https://ownerz.example${OWNERZ_BACKGROUND_PATH}`);
  });

  it("pages drop a hostile origin instead of interpolating it", () => {
    const html = statusPage({ origin: 'https://x.example"</style><script>alert(1)</script>' });
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain(OWNERZ_BACKGROUND_PATH);
  });

  it("pages bound long configurable text fields", () => {
    const html = statusPage({
      version: "v".repeat(500),
      status: { checkedAt: "c".repeat(500) },
    });
    expect(html).not.toContain("v".repeat(129));
    expect(html).not.toContain("c".repeat(129));
    expect(html).toContain("v".repeat(128));
  });

  it("pages fail closed on malformed payment addresses", () => {
    const bad = pricingPage({
      checkoutContractAddress: '0x123" onclick="alert(1)',
      strk20HelperAddress: "not-an-address",
      paymentsEnabled: true,
    });
    expect(bad).not.toContain("onclick");
    expect(bad).not.toContain("not-an-address");
    // Fail closed: a malformed checkout is not published as payable;
    // each intent carries its own network's contract instead.
    expect(bad).toContain("The Sepolia checkout address is not published on this page right now");
    expect(bad).toContain("no personal treasury address is ever published");
    expect(bad).toContain("Mainnet is open");
    expect(bad).toContain("Sepolia helper pending configuration");

    const oversized = pricingPage({
      checkoutContractAddress: `0x${"a".repeat(65)}`,
      paymentsEnabled: true,
    });
    expect(oversized).not.toContain(`0x${"a".repeat(65)}`);
    expect(oversized).toContain("The Sepolia checkout address is not published on this page right now");
  });

  it("pages keep a valid checkout address copyable and enabled", () => {
    const address = "0x07a61d5eedf531733ec4dee406c2b33b2f27b131d39efc60baee02878b3dff2d";
    const html = pricingPage({ checkoutContractAddress: address, paymentsEnabled: true });
    expect(html).toContain(`<code>${address}</code>`);
    expect(html).toContain(`data-copy="${address}"`);
  });

  it("support page only renders a well-formed bounded mailbox", () => {
    expect(supportPage({ supportEmail: 'x@y.example" onclick="alert(1)' })).not.toContain(
      "mailto:",
    );
    expect(supportPage({ supportEmail: `${"a".repeat(250)}@ownerz.example` })).not.toContain(
      "mailto:",
    );
    expect(supportPage({ supportEmail: "support@ownerz.example" })).toContain(
      'href="mailto:support@ownerz.example"',
    );
  });

  it("alt landings normalize an out-of-range alt index", () => {
    for (const alt of [0, 7, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const html = altLandingPage(alt, "https://ownerz.example");
      expect(html).toContain("Design alternative 1 of 6");
      expect(html).not.toContain(`Design alternative ${alt} of 6`);
    }
    expect(altLandingPage(5, "https://ownerz.example")).toContain(
      "Design alternative 5 of 6",
    );
  });

  it("catalog search input is bounded", () => {
    expect(familyRiversHtml()).toContain('maxlength="128"');
    expect(altLandingPage(1, "https://ownerz.example")).toContain('maxlength="128"');
  });
});
