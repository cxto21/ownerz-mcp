import { describe, expect, it } from "vitest";
import { quoteCredits, searchTools, findTool } from "../src/catalog";
import { runDeterministicTool } from "../src/tools";

describe("catalog", () => {
  it("finds redaction by task", () => {
    expect(searchTools("redact email privacy")[0]?.id).toBe("redact_pii");
  });
  it("declares Private Brain local tools as free and user-owned", () => {
    const tool = findTool("context_search")!;
    expect(tool.execution).toBe("local");
    expect(tool.privacyLevel).toBe("local");
    expect(tool.retention).toBe("user_owned");
    expect(tool.provider).toBe("ownerz-local-agent");
    expect(tool.family).toBe("private-brain");
    expect(tool.title).toContain("Private Brain");
    expect(quoteCredits(tool, { query: "proton drive" })).toBe(0);
    expect(searchTools("private brain proton drive").map((t) => t.id)).toContain("context_search");
  });
  it("quotes integer credits", () => {
    expect(quoteCredits(findTool("summarize")!, { text: "x".repeat(6000) })).toBe(14);
  });
});

describe("tools", () => {
  it("redacts common personal data", async () => {
    const result = await runDeterministicTool("redact_pii", {
      text: "Email ana@example.com or call +54 351 555 1234.",
    }) as { text: string };
    expect(result.text).not.toContain("ana@example.com");
    expect(result.text).toContain("[EMAIL]");
    expect(result.text).toContain("[PHONE]");
    expect(result.text).not.toContain("[CARD]");
  });
  it("creates and reads a PDF", async () => {
    const created = await runDeterministicTool("text_to_pdf", {
      title: "Ownerz test",
      text: "Private tools for agents. Signed receipts included.",
    }) as { pdf_base64: string };
    const read = await runDeterministicTool("pdf_to_text", { pdf_base64: created.pdf_base64 }) as { text: string };
    expect(read.text).toContain("Private tools for agents");
  });
});
