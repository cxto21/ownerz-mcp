import { describe, expect, it } from "vitest";
import { OWNERZ_REPO_URL, footerHtml, navbarHtml } from "../src/navbar";

describe("prominent source repo link", () => {
  it("navbar carries a visible GitHub pill on every route", () => {
    for (const path of ["/", "/app", "/pricing", "/developers", "/status", "/support", "/tools", "/agents"]) {
      const html = navbarHtml(path);
      expect(html).toContain(`href="${OWNERZ_REPO_URL}"`);
      expect(html).toContain("GitHub ↗");
      expect(html).toContain("source-available, not MIT");
    }
  });
  it("footer states source-available, not MIT, with repo CTA", () => {
    const html = footerHtml();
    expect(html).toContain("Read the code.");
    expect(html).toContain("Ownerz Source-Available License 1.0, not MIT");
    expect(html).toContain(`href="${OWNERZ_REPO_URL}"`);
    expect(html).not.toContain("MIT License");
  });
});
