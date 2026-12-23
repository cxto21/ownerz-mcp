import { describe, expect, it } from "vitest";
import { AGENT_CHAT_CSS, AGENT_CHAT_HTML, AGENT_CHAT_JS } from "../src/private-agent-chat";
import { channelPage } from "../src/private-channels";
import { agentPage } from "../src/agent-chats-page";

describe("modern chat UI", () => {
  it("agent chat has blue right bubbles, dark left, pill composer, side parameters", () => {
    expect(AGENT_CHAT_CSS).toContain(".agent-msg.user{align-self:flex-end;background:linear-gradient(180deg,#2f7bff,#1763e8)");
    expect(AGENT_CHAT_CSS).toContain(".agent-msg.assistant{align-self:flex-start;background:#1a1e28");
    expect(AGENT_CHAT_CSS).toContain("border-radius:28px");
    expect(AGENT_CHAT_HTML).toContain('id="agentParamsToggle"');
    expect(AGENT_CHAT_HTML).toContain('class="agent-params" id="agentParams"');
    expect(AGENT_CHAT_HTML.indexOf('id="agentModel"')).toBeGreaterThan(AGENT_CHAT_HTML.indexOf('id="agentParams"'));
    expect(AGENT_CHAT_HTML).toContain('aria-label="Send message">↑');
    expect(AGENT_CHAT_JS).toContain("params-collapsed");
    expect(agentPage("https://ownerz.naiamstudio.com")).toContain("agent-shell");
  });
  it("private channel has same modern shell and parameters panel", () => {
    const html = channelPage("chan_test");
    expect(html).toContain('class="chat-shell" id="chatShell"');
    expect(html).toContain('id="paramsToggle"');
    expect(html).toContain('class="composer"');
    expect(html).toContain(".msg.mine{align-self:flex-end;background:linear-gradient(180deg,#2f7bff,#1763e8)");
    expect(html.indexOf('id="alias"')).toBeGreaterThan(html.indexOf('id="chatParams"'));
    expect(html.indexOf('id="text"')).toBeLessThan(html.indexOf('id="chatParams"'));
  });
});
