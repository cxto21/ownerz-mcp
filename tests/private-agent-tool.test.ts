import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { findTool, quoteCredits } from "../src/tools/registry";
import { webCatalog } from "../src/app-catalog";

describe("private_agent (Lumo BYO key)", () => {
  it("is a local catalog tool, free from Ownerz, processor declared", () => {
    const tool = findTool("private_agent");
    expect(tool).toBeTruthy();
    expect(tool!.execution).toBe("local");
    expect(tool!.provider).toBe("proton-lumo");
    expect(tool!.privacyLevel).toBe("processor");
    expect(tool!.baseCredits).toBe(0);
    expect(quoteCredits(tool!, { task: "summarize" })).toBe(0);
    expect(tool!.description).toContain("never receives it");
    expect(tool!.description).toContain("not end-to-end encrypted");
  });

  it("web popup is a connect wizard that never asks for the key", () => {
    const web = webCatalog().find((t) => t.id === "private_agent") as any;
    expect(web).toBeTruthy();
    expect(web.runMode).toBe("local-agent");
    expect(web.runLabel).toBe("Connect Lumo");
    expect(web.params.map((p: any) => p.name)).toEqual(["task", "model", "max_credits"]);
    expect(web.params.some((p: any) => p.type === "password")).toBe(false);
    const page = readFileSync(new URL("../src/app-page.ts", import.meta.url), "utf8");
    expect(page).toContain("https://proton.me/lumo/api");
    expect(page).toContain("https://developer.proton.me/lumo-code/guides/private-repositories");
    expect(page).toContain("U2L encryption is a Lumo Code feature");
    expect(page).toContain("ownerz-agent.mjs");
    expect(page).toContain("/mcp add ownerz https://ownerz.naiamstudio.com/mcp");
    expect(page).toContain("fx provider lumo");
  });
});
