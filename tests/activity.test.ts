import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const core = readFileSync(new URL("../src/core.ts", import.meta.url), "utf8");
const navbar = readFileSync(new URL("../src/navbar.ts", import.meta.url), "utf8");
const appPage = readFileSync(new URL("../src/app-page.ts", import.meta.url), "utf8") + readFileSync(new URL("../src/app-client.js", import.meta.url), "utf8");

describe("recent activity", () => {
  it("is ledger-based so panel spends and top-ups are not invisible", () => {
    expect(core).toContain("FROM ledger_entries l");
    expect(core).toContain("LEFT JOIN jobs j ON j.id = l.reference_id");
    expect(navbar).toContain("/api/activity?limit=8");
    expect(navbar).not.toContain("/api/jobs?limit=8");
  });
  it("is cursor-paginated and bounded in the wallet UI", () => {
    expect(core).toContain("next_cursor");
    expect(core).toContain("Math.min(50");
    expect(navbar).toContain("actShown<40");
    expect(navbar).toContain("wallet-history{max-height:264px;overflow:auto}");
  });
  it("caps long panel lists in /app", () => {
    expect(appPage).toContain("items.slice(0, 20)");
    expect(appPage).toContain("Showing latest 20 of");
  });
});
