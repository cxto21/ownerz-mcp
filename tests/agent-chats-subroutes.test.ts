import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { agentPage, chatsPage } from "../src/agent-chats-page";
import { navbarHtml } from "../src/navbar";

const ORIGIN = "https://ownerz.naiamstudio.com";
const index = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
const appPage = readFileSync(new URL("../src/app-page.ts", import.meta.url), "utf8") + readFileSync(new URL("../src/app-client.js", import.meta.url), "utf8");

describe("/agent and /chats subroutes", () => {
  it("agent page is a workspace with a bounded on-device session list", () => {
    const html = agentPage(ORIGIN);
    expect(html).toContain("Your agent, in its own place.");
    expect(html).toContain('id="sessionList"');
    expect(html).toContain('id="sessionNew"');
    expect(html).toContain('id="sessionClear"');
    expect(html).toContain("ownerz_agent_sessions_v1");
    expect(html).toContain("SESSION_MAX = 20");
    expect(html).toContain("never on Ownerz servers");
    expect(html).toContain("Your Lumo key is never saved");
    expect(html).toContain("/api/private-agent/chat");
    expect(html).toContain('name="robots" content="noindex"');
    // The session key path stays storage-free: the chat closure itself
    // never touches web storage (asserted in the key-leak suite too).
    expect(html).not.toContain("localStorage.setItem(SESSION_KEY, JSON.stringify(agentSessionKey");
  });

  it("chats page lists created channels and opens joined chats by full link", () => {
    const html = chatsPage(ORIGIN);
    expect(html).toContain("Your private chats.");
    expect(html).toContain("/api/private-channels");
    expect(html).toContain("/app?tool=private_channels&amp;create=1");
    expect(html).toContain('id="chatLink"');
    expect(html).toContain("ownerz_channel_links_v1");
    expect(html).toContain("Wallet recovery");
    expect(html).toContain("Open with wallet");
    expect(html).toContain("Remove cached link");
    expect(html).toContain("Remove all saved links for this account");
    expect(html).toContain("No wallet recovery and no cached link in this browser");
    expect(html).toContain("Save & open");
    expect(html).not.toContain("Open channel page");
    expect(html).toContain('name="robots" content="noindex"');
  });

  it("sidebar and bottom nav carry both workspaces", () => {
    const nav = navbarHtml("/agent");
    expect(nav).toContain('href="/agent" aria-current="page">Private agent</a>');
    expect(nav).toContain('href="/chats">Private chats</a>');
    expect(nav).not.toContain("/app?tool=private_agent");
    const chatsNav = navbarHtml("/chats");
    expect(chatsNav).toContain('href="/chats" aria-current="page">Private chats</a>');
  });

  it("routes exist and old popup deep links redirect", () => {
    expect(index).toContain('app.get("/agent"');
    expect(index).toContain('app.get("/chats"');
    expect(index).toContain('url.searchParams.get("tool") === "private_agent"');
    expect(index).toContain("/agent?s=${encodeURIComponent(session)}");
    expect(index).toContain('url.searchParams.get("create") !== "1"');
    expect(index).toContain('return c.redirect("/chats", 302)');
    expect(index).toContain('app.get("/private-agent"');
    expect(index).toContain('app.get("/private-chats"');
  });

  it("catalog cards open the subroutes, not the popup", () => {
    expect(appPage).toContain('id === "private_agent") { window.location.href = "/agent"; return; }');
    expect(appPage).toContain('window.location.href = "/chats";');
  });
});
