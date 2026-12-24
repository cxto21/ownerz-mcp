import { Script } from "node:vm";
import { describe, expect, it } from "vitest";
import { appPage } from "../src/app-page";
import { readFileSync } from "node:fs";
// App/channel clients ship as KV assets (/assets/app.js, /assets/channel.js);
// surface assertions cover page HTML plus the client that runs on it.
const APP_CLIENT_JS = readFileSync(new URL("../src/app-client.js", import.meta.url), "utf8");
const CHANNEL_CLIENT_JS = readFileSync(new URL("../src/channel-client.js", import.meta.url), "utf8");

// Regression: the ZOR countdown timer wrote "ZOR session expired" into
// the shared status line while payment_links was on screen. Every async
// completion, timer, and error must be scoped to the tool that started
// it; switching tools or closing the modal invalidates the scope.
describe("app cross-tool state isolation", () => {
  const html = appPage("https://ownerz.example") + APP_CLIENT_JS;

  it("inline script parses", () => {
    const script = html.split("<script>")[1].split("</script>")[0];
    expect(() => new Script(script)).not.toThrow();
  });

  it("scope epoch bumps on tool switch and modal close", () => {
    expect(html).toContain("let workspaceEpoch = 0;");
    expect(html).toContain("if (id !== selectedId) workspaceEpoch += 1;");
    expect(html).toContain("modalOpen = false;\n  workspaceEpoch += 1;");
    expect(html).toContain("scope.epoch === workspaceEpoch && scope.toolId === selectedId");
  });

  it("ZOR timer only writes status while ZOR is on screen", () => {
    const tick = html.split("function zorTick()")[1].split("function zorStartTimer")[0];
    expect(tick).toContain('if (modalOpen && selectedId === "zor_proxy")');
    expect(tick.indexOf('selectedId === "zor_proxy"')).toBeLessThan(tick.indexOf("ZOR session expired"));
  });

  it("status and result writes are scope-guarded", () => {
    expect(html).toContain("function setStatus(text, scope) {\n  if (!isCurrentScope(scope)) return;");
    expect(html).toContain("copyText, scope) {\n  if (!isCurrentScope(scope)) return;");
    // No unscoped error status remains in async handlers.
    expect(html).not.toContain("setStatus(error.message);");
    expect(html).not.toContain("setStatus(error.message))");
  });

  it("reset clears copy/download state from the previous tool", () => {
    const reset = html.split("function resetResult()")[1].split("let modalOpen")[0];
    expect(reset).toContain("copyOverride = null;");
    expect(reset).toContain("download = null;");
    expect(reset).toContain('$("#downloadButton").hidden = true;');
    expect(reset).toContain('$("#copyButton").hidden = true;');
    expect(reset).toContain("URL.revokeObjectURL(previewObjectUrl)");
  });

  it("async work reads its own tool parameters, not the visible fields", () => {
    expect(html).toContain("function paramValue(name, ownerId)");
    expect(html).toContain("ownerId !== selectedId");
    expect(html).toContain('paramValue("amount_usd", tool.id)');
    expect(html).toContain('paramValue("pack", "zor_proxy")');
    expect(html).not.toContain('paramValue("amount_usd")');
  });

  it("responsive and ZOR frame handlers ignore other tools", () => {
    expect(html).toContain('function rpRender() {\n  if (!modalOpen || selectedId !== "responsive_preview") return;');
    expect(html).toContain('if (!modalOpen || selectedId !== "zor_proxy") return;');
    // ZOR navigation must not mirror its URL into another tool's field.
    expect(html).toContain("if (isCurrentScope(scope)) {\n    const urlField");
  });

  it("dead unscoped ZOR session runner is gone", () => {
    expect(html).not.toContain("runZorSession");
  });
});
