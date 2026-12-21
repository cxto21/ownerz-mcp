import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { findTool, quoteCredits } from "../src/tools/registry";
import { webCatalog } from "../src/app-catalog";

describe("private_agent (Lumo BYO key)", () => {
  it("is a hosted chat catalog tool, processor declared", () => {
    const tool = findTool("private_agent");
    expect(tool).toBeTruthy();
    expect(tool!.execution).toBe("hosted");
    expect(tool!.provider).toBe("proton-lumo");
    expect(tool!.privacyLevel).toBe("processor");
    expect(tool!.baseCredits).toBe(0);
    expect(quoteCredits(tool!, { messages: "hi" })).toBe(0);
    expect(tool!.description).toContain("never stored or logged");
    expect(tool!.description).toContain("not end-to-end encrypted");
  });

  it("web popup is a browser chat with session key, no copy command", () => {
    const web = webCatalog().find((t) => t.id === "private_agent") as any;
    expect(web).toBeTruthy();
    expect(web.runMode).toBe("chat");
    expect(web.runLabel).toBe("Open chat");
    expect(web.params.map((p: any) => p.name)).toEqual(["task", "model", "max_credits"]);
    const page = readFileSync(new URL("../src/app-page.ts", import.meta.url), "utf8")
      + readFileSync(new URL("../src/private-agent-chat.ts", import.meta.url), "utf8");
    expect(page).toContain("https://proton.me/lumo/api");
    expect(page).toContain("https://developer.proton.me/lumo-code/guides/private-repositories");
    expect(page).toContain("U2L encryption is a Lumo Code feature");
    expect(page).toContain("ownerz-agent.mjs");
    expect(page).toContain("agentChat");
    expect(page).toContain("agentMsgs");
    expect(page).toContain("agentKey");
    expect(page).toContain("/api/private-agent/chat");
    expect(page).not.toContain("Copy session command");
    expect(page).not.toContain("Add reply");
    expect(page).toContain("/mcp add ownerz https://ownerz.naiamstudio.com/mcp");
    expect(page).toContain("fx provider lumo");
  });
});
