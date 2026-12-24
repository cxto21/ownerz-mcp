import { describe, expect, it } from "vitest";
import { CHANNEL_LINK_STORE_JS } from "../src/channel-link-store";
import { channelPage } from "../src/private-channels";
import { appPage } from "../src/app-page";
import { readFileSync } from "node:fs";
// App/channel clients ship as KV assets (/assets/app.js, /assets/channel.js);
// surface assertions cover page HTML plus the client that runs on it.
const APP_CLIENT_JS = readFileSync(new URL("../src/app-client.js", import.meta.url), "utf8");
const CHANNEL_CLIENT_JS = readFileSync(new URL("../src/channel-client.js", import.meta.url), "utf8");

function makeStore() {
  const data = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  };
  const window: Record<string, unknown> = {};
  const location = { origin: "https://ownerz.naiamstudio.com" };
  const fetch = async () => ({ json: async () => ({ authenticated: true, account_id: "acct_1" }) });
  const factory = new Function(
    "window", "localStorage", "location", "fetch",
    `${CHANNEL_LINK_STORE_JS}; return window.OwnerzChannelLinks;`,
  );
  return { store: factory(window, localStorage, location, fetch), data };
}

const LINK = "https://ownerz.naiamstudio.com/channel/chan_abc123#k=secretvalue123";

describe("browser-only channel link store", () => {
  it("saves per account and channel, removes, and clears", async () => {
    const { store, data } = makeStore();
    expect(await store.currentScope()).toBe("acct_1");
    expect(store.save("acct_1", LINK)?.channelId).toBe("chan_abc123");
    expect(store.get("acct_1", "chan_abc123")).toBe(LINK);
    // Another account on the same browser does not inherit the link.
    expect(store.get("acct_2", "chan_abc123")).toBe("");
    expect(store.count("acct_1")).toBe(1);
    expect([...data.keys()]).toEqual(["ownerz_channel_links_v1"]);

    expect(store.remove("acct_1", "chan_abc123")).toBe(true);
    expect(store.get("acct_1", "chan_abc123")).toBe("");
    store.save("acct_1", LINK);
    expect(store.clearScope("acct_1")).toBe(true);
    expect(store.count("acct_1")).toBe(0);
    expect(data.size).toBe(0);
  });

  it("rejects bare, external, and malformed links", () => {
    const { store } = makeStore();
    expect(store.save("acct_1", "https://ownerz.naiamstudio.com/channel/chan_abc123")).toBeNull();
    expect(store.save("acct_1", "https://example.com/channel/chan_abc123#k=secretvalue123")).toBeNull();
    expect(store.save("acct_1", "not a link")).toBeNull();
    expect(store.count("acct_1")).toBe(0);
  });

  it("channel and app surfaces save on open/create and offer removal", () => {
    const channel = channelPage("chan_abc123") + CHANNEL_CLIENT_JS;
    expect(channel).toContain("ownerz_channel_links_v1");
    expect(channel).toContain("Remove cached link from this browser");
    expect(channel).toContain("Save wallet recovery");
    expect(channel).toContain("optional shortcut");
    const app = appPage("https://ownerz.naiamstudio.com") + APP_CLIENT_JS;
    expect(app).toContain("ownerz_channel_links_v1");
    expect(app).toContain("Wallet recovery saved");
    expect(app).toContain("no link cached in this browser");
  });
});
