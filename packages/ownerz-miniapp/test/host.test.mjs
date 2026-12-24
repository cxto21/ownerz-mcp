import { test } from "node:test";
import assert from "node:assert/strict";
import { detectHost, createHostAdapter } from "../src/host.mjs";
import { buildDeepLink, isFullChannelLink } from "../src/deep-links.mjs";

const MOBILE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15";

test("detectHost: Ownerz native bridge wins", () => {
  const env = { __OWNERZ_HOST__: { request: async () => ({}) }, starknet: { request: async () => [] } };
  const host = detectHost(env);
  assert.equal(host.kind, "ownerz");
  assert.equal(host.transport, "native-bridge");
  assert.ok(host.capabilities.includes("channels.open"));
});

test("detectHost: Ready provider on mobile is ready-inapp, wallet-only", () => {
  const env = {
    starknet_ready: { id: "ready", name: "Ready", request: async () => [] },
    navigator: { userAgent: MOBILE_UA },
  };
  const host = detectHost(env);
  assert.equal(host.kind, "ready-inapp");
  assert.deepEqual(host.capabilities, ["wallet.connect", "wallet.sign"]);
});

test("detectHost: desktop injected wallet, iframe, and plain browser", () => {
  assert.equal(
    detectHost({ starknet: { request: async () => [] }, navigator: { userAgent: "Mozilla/5.0 (Macintosh)" } }).kind,
    "injected-wallet",
  );
  const parent = { postMessage() {} };
  const framed = { parent, addEventListener() {} };
  assert.equal(detectHost(framed).kind, "iframe");
  assert.equal(detectHost({}).kind, "browser");
  assert.equal(detectHost({}).transport, "none");
});

test("native bridge: connect, sign, pay, and channel open go through request()", async () => {
  const calls = [];
  const env = {
    __OWNERZ_HOST__: {
      request: async (method, params) => {
        calls.push([method, params]);
        return method === "wallet.connect" ? { address: "0xabc" } : { ok: true };
      },
    },
  };
  const adapter = createHostAdapter({ env });
  assert.equal((await adapter.wallet.connect()).address, "0xabc");
  await adapter.wallet.signTypedData({ types: {}, primaryType: "X", domain: {}, message: {} });
  await adapter.payments.pay({ paymentLinkId: "plink_1234" });
  await adapter.channels.open({ channelId: "chan_1234" });
  assert.deepEqual(calls.map(([m]) => m), [
    "wallet.connect",
    "wallet.signTypedData",
    "payments.pay",
    "channels.open",
  ]);
  // Only the id crosses the bridge; no fragment secret exists here.
  assert.deepEqual(calls[3][1], { channelId: "chan_1234" });
});

test("injected provider: connect tolerates a missing chain id, never guesses", async () => {
  const env = {
    starknet_ready: {
      id: "ready",
      request: async ({ type }) => {
        if (type === "wallet_requestAccounts") return ["0x123"];
        throw new Error("This feature is not implemented yet");
      },
    },
    navigator: { userAgent: MOBILE_UA },
  };
  const adapter = createHostAdapter({ env });
  const account = await adapter.wallet.connect();
  assert.equal(account.address, "0x123");
  assert.equal("network" in account, false);
});

test("injected provider: unimplemented sign normalizes, no fake signature", async () => {
  const env = {
    starknet: { request: async () => { throw "This feature is not implemented yet"; } },
  };
  const adapter = createHostAdapter({ env });
  await assert.rejects(
    adapter.wallet.signTypedData({ types: {}, primaryType: "X", domain: {}, message: {} }),
    (err) => err.code === "wallet_api_unsupported",
  );
});

test("no bridge: pay and channel fall back to deep links", async () => {
  const adapter = createHostAdapter({ env: {} });
  const pay = await adapter.payments.pay({ paymentLinkId: "plink_1234" });
  assert.deepEqual(pay, { status: "redirect_required", url: "https://ownerz.naiamstudio.com/pay/plink_1234" });
  const sign = await adapter.payments.pay({ signIntentId: "intent_1234" });
  assert.equal(sign.url, "https://ownerz.naiamstudio.com/sign/intent_1234");
  const channel = await adapter.channels.open({ channelId: "chan_1234" });
  assert.equal(channel.url, "https://ownerz.naiamstudio.com/channel/chan_1234");
  assert.match(channel.note, /full link/);
  await assert.rejects(adapter.wallet.connect(), (err) => err.code === "no_wallet");
});

test("full channel link opens locally and is never bridged", async () => {
  let bridged = false;
  const env = { __OWNERZ_HOST__: { request: async () => { bridged = true; } } };
  const adapter = createHostAdapter({ env });
  const link = "https://ownerz.naiamstudio.com/channel/chan_1234#k=supersecret";
  const result = await adapter.channels.open({ fullLink: link });
  assert.equal(result.url, link);
  assert.equal(bridged, false);
  await assert.rejects(
    adapter.channels.open({ fullLink: "https://evil.example/channel/chan_1234#k=x" }),
    (err) => err.code === "invalid_channel_link",
  );
  assert.equal(isFullChannelLink("https://ownerz.naiamstudio.com/channel/chan_1234"), false);
});

test("postMessage: only allowlisted origins can answer", async () => {
  const listeners = [];
  const sent = [];
  const parent = { postMessage: (msg, origin) => sent.push([msg, origin]) };
  const env = {
    parent,
    addEventListener: (type, fn) => listeners.push(fn),
  };
  const adapter = createHostAdapter({ env, timeoutMs: 1000 });
  const promise = adapter.wallet.connect();
  const [msg, origin] = sent[0];
  assert.equal(origin, "https://ownerz.naiamstudio.com"); // never "*"
  assert.equal(msg.method, "wallet.connect");
  // A stranger frame answering first must be ignored.
  listeners[0]({ origin: "https://evil.example", data: { type: "ownerz:response", id: msg.id, ok: true, result: { address: "0xbad" } } });
  listeners[0]({ origin: "https://ownerz.naiamstudio.com", data: { type: "ownerz:response", id: msg.id, ok: true, result: { address: "0xgood" } } });
  assert.equal((await promise).address, "0xgood");
});

test("postMessage: silence times out with a stable code", async () => {
  const parent = { postMessage() {} };
  const env = { parent, addEventListener() {} };
  const adapter = createHostAdapter({ env, timeoutMs: 20 });
  await assert.rejects(adapter.ready(), (err) => err.code === "host_timeout");
});

test("deep links validate action, id, and base origin", () => {
  assert.equal(buildDeepLink({ action: "unlock", id: "file_1234" }), "https://ownerz.naiamstudio.com/unlock/file_1234");
  assert.throws(() => buildDeepLink({ action: "admin", id: "file_1234" }), (e) => e.code === "unknown_action");
  assert.throws(() => buildDeepLink({ action: "pay", id: "../etc" }), (e) => e.code === "invalid_id");
  assert.throws(
    () => buildDeepLink({ action: "pay", id: "plink_1234", baseUrl: "http://example.com" }),
    (e) => e.code === "insecure_base_url",
  );
});
