// Host adapter: one API shape over three ways a mini-app can run.
//
// 1. Ownerz host bridge. When Ownerz embeds the mini-app it injects
//    `window.__OWNERZ_HOST__` with `request(method, params)`. This is
//    the only transport that can open channels or pay in place.
// 2. Injected wallet provider (Ready-style in-app browser). Wallet apps
//    such as Ready inject a Starknet provider into their in-app browser.
//    That provider can connect and sign; it knows nothing about Ownerz
//    channels or payment links, so those actions fall back to deep
//    links that open inside the same in-app browser, where the injected
//    wallet is still available on the Ownerz page.
// 3. postMessage to a parent frame, for hosts that embed the mini-app
//    in an iframe without injecting a bridge. Messages are accepted
//    only from an allowlisted host origin (Ownerz by default). A page
//    that merely frames the mini-app is not a trusted host until it
//    answers the handshake from an allowlisted origin.
// 4. Plain browser: no host. Wallet actions fail with a stable code;
//    pay/channel actions return a deep link to open.
//
// The adapter never holds keys and never signs for the user. Signing
// and paying always end in the user's own wallet, on a surface that
// shows network and amount first. Channel fragment secrets are never
// sent over any bridge: a full channel link is opened locally or not
// at all.

import { buildDeepLink, isFullChannelLink, OWNERZ_ORIGIN, OwnerzMiniAppError } from "./deep-links.mjs";

export const BRIDGE_METHODS = Object.freeze([
  "host.info",
  "wallet.connect",
  "wallet.signTypedData",
  "payments.pay",
  "channels.open",
  "channels.create",
  "identity.username",
  "host.close",
]);

const MAX_PARAMS_BYTES = 64 * 1024;
const DEFAULT_TIMEOUT_MS = 120_000; // wallet prompts wait for a human

function injectedProvider(env) {
  // get-starknet style discovery leaves named providers on window.
  const candidates = [
    env.starknet_ready,
    env.starknet_argentX, // Ready's former name; same in-app browser shape
    env.starknet,
  ];
  for (const provider of candidates) {
    if (provider && (typeof provider.request === "function" || typeof provider.enable === "function")) {
      return provider;
    }
  }
  return null;
}

function providerLooksLikeReady(provider) {
  const label = `${provider?.id ?? ""} ${provider?.name ?? ""}`.toLowerCase();
  return label.includes("ready") || label.includes("argent");
}

/**
 * Detect how this page is hosted. Pure and synchronous; safe to call
 * before any user gesture. Detection is a hint, not a trust decision:
 * an injected object can be spoofed by any script on the page, so the
 * host must still enforce consent and the wallet still shows what is
 * being signed.
 *
 * @returns {{ kind: "ownerz"|"ready-inapp"|"injected-wallet"|"iframe"|"browser",
 *             transport: "native-bridge"|"injected-provider"|"postmessage"|"none",
 *             capabilities: string[] }}
 */
export function detectHost(env = globalThis) {
  const bridge = env.__OWNERZ_HOST__ ?? env.OwnerzMiniApp;
  if (bridge && typeof bridge.request === "function") {
    return {
      kind: "ownerz",
      transport: "native-bridge",
      capabilities: ["wallet.connect", "wallet.sign", "payments.pay", "channels.open", "channels.create", "identity.username"],
    };
  }
  const provider = injectedProvider(env);
  if (provider) {
    const ua = env.navigator?.userAgent ?? "";
    const mobile = /Android|iPhone|iPad/i.test(ua);
    return {
      kind: providerLooksLikeReady(provider) && mobile ? "ready-inapp" : "injected-wallet",
      transport: "injected-provider",
      // A wallet provider cannot open Ownerz channels or pay a payment
      // link in place; those degrade to deep links (see adapter).
      capabilities: ["wallet.connect", "wallet.sign"],
    };
  }
  if (env.parent && env.parent !== env && typeof env.parent.postMessage === "function") {
    return {
      kind: "iframe",
      transport: "postmessage",
      capabilities: [], // unknown until the host answers host.info
    };
  }
  return { kind: "browser", transport: "none", capabilities: [] };
}

let requestCounter = 0;

export function createHostAdapter({
  env = globalThis,
  baseUrl = OWNERZ_ORIGIN,
  allowedHostOrigins = [OWNERZ_ORIGIN],
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const host = detectHost(env);
  const pending = new Map();
  let listening = false;

  function onMessage(event) {
    if (!allowedHostOrigins.includes(event.origin)) return;
    const data = event.data;
    if (!data || data.type !== "ownerz:response" || typeof data.id !== "string") return;
    const entry = pending.get(data.id);
    if (!entry) return;
    pending.delete(data.id);
    clearTimeout(entry.timer);
    if (data.ok) entry.resolve(data.result);
    else entry.reject(new OwnerzMiniAppError(data.error?.code ?? "host_error", data.error?.message ?? "The host rejected the request"));
  }

  function bridgeRequest(method, params = {}) {
    if (!BRIDGE_METHODS.includes(method)) {
      return Promise.reject(new OwnerzMiniAppError("unknown_method", `Bridge method ${method} is not part of the mini-app protocol`));
    }
    const size = JSON.stringify(params)?.length ?? 0;
    if (size > MAX_PARAMS_BYTES) {
      return Promise.reject(new OwnerzMiniAppError("params_too_large", `Bridge params exceed ${MAX_PARAMS_BYTES} bytes; upload large content through Ownerz storage instead`));
    }
    if (host.transport === "native-bridge") {
      const bridge = env.__OWNERZ_HOST__ ?? env.OwnerzMiniApp;
      return Promise.resolve()
        .then(() => bridge.request(method, params))
        .catch((err) => {
          throw err instanceof OwnerzMiniAppError
            ? err
            : new OwnerzMiniAppError(err?.code ?? "host_error", err?.message ?? "The host rejected the request");
        });
    }
    if (host.transport === "postmessage") {
      if (!listening) {
        env.addEventListener("message", onMessage);
        listening = true;
      }
      const id = `req_${++requestCounter}_${Math.random().toString(36).slice(2, 10)}`;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new OwnerzMiniAppError("host_timeout", "The host did not answer in time; nothing was signed or paid"));
        }, timeoutMs);
        pending.set(id, { resolve, reject, timer });
        // Target the first allowlisted origin explicitly; never "*",
        // which would hand the request to whatever framed the page.
        env.parent.postMessage({ type: "ownerz:request", id, method, params }, allowedHostOrigins[0]);
      });
    }
    return Promise.reject(new OwnerzMiniAppError("no_host_bridge", "No Ownerz host bridge is available in this context"));
  }

  async function providerRequest(type, params) {
    const provider = injectedProvider(env);
    if (!provider) throw new OwnerzMiniAppError("no_wallet", "No injected Starknet wallet provider was found");
    if (typeof provider.request !== "function") {
      throw new OwnerzMiniAppError("wallet_api_unsupported", "The injected wallet does not expose the request() Wallet API; open this mini-app in the Ready in-app browser or a desktop wallet");
    }
    try {
      return await provider.request({ type, params });
    } catch (err) {
      // Some in-app providers answer unimplemented methods with a plain
      // string. Normalize to a stable code; move no funds, fake nothing.
      const message = String(err?.message ?? err ?? "");
      if (/not implemented/i.test(message)) {
        throw new OwnerzMiniAppError("wallet_api_unsupported", "This wallet does not implement that call in its in-app browser; use the desktop wallet extension for this action. No funds moved.");
      }
      throw new OwnerzMiniAppError(err?.code ?? "wallet_rejected", message || "The wallet rejected the request");
    }
  }

  function redirect(url, navigate) {
    if (navigate && typeof env.location?.assign === "function") env.location.assign(url);
    return { status: "redirect_required", url };
  }

  return {
    host,

    /** Host handshake. Resolves with host-declared info, or the detected shape. */
    async ready() {
      if (host.transport === "native-bridge" || host.transport === "postmessage") {
        const info = await bridgeRequest("host.info", {});
        return { ...host, info: info ?? {} };
      }
      return { ...host, info: {} };
    },

    wallet: {
      /** Ask the user to connect. Resolves with { address, network? }. */
      async connect() {
        if (host.transport === "native-bridge" || host.transport === "postmessage") {
          return bridgeRequest("wallet.connect", {});
        }
        if (host.transport === "injected-provider") {
          const accounts = await providerRequest("wallet_requestAccounts", {});
          const address = Array.isArray(accounts) ? accounts[0] : accounts?.[0];
          if (!address) throw new OwnerzMiniAppError("no_account", "The wallet returned no account");
          // Chain id is best-effort: some in-app providers do not
          // implement it yet. Never guess a network for signing; the
          // surface that verifies the signature decides.
          let network;
          try {
            network = await providerRequest("wallet_requestChainId", {});
          } catch {
            network = undefined;
          }
          return { address, ...(network ? { network } : {}) };
        }
        throw new OwnerzMiniAppError("no_wallet", "Open this mini-app inside Ownerz or a wallet in-app browser (for example Ready) to connect a wallet");
      },

      /**
       * Ask the user to sign SNIP-12 typed data in their own wallet.
       * The mini-app supplies the typed data; the wallet shows it.
       * Wallet signatures are classical cryptography, not PQC.
       */
      async signTypedData(typedData) {
        if (!typedData || typeof typedData !== "object") {
          throw new OwnerzMiniAppError("invalid_params", "signTypedData requires a SNIP-12 typed-data object");
        }
        if (host.transport === "native-bridge" || host.transport === "postmessage") {
          return bridgeRequest("wallet.signTypedData", { typedData });
        }
        if (host.transport === "injected-provider") {
          const signature = await providerRequest("wallet_signTypedData", typedData);
          return { signature };
        }
        throw new OwnerzMiniAppError("no_wallet", "No wallet is available to sign in this context");
      },
    },

    payments: {
      /**
       * Pay an Ownerz payment link or complete a signing intent.
       * With a host bridge this opens in place; otherwise it returns a
       * deep link (and navigates when navigate is true). The Ownerz
       * page re-quotes amount and network before the wallet signs.
       * Payment-link payout goes to the creator address via escrow;
       * it never credits Ownerz credits.
       */
      async pay({ paymentLinkId, signIntentId, navigate = false } = {}) {
        if (!paymentLinkId && !signIntentId) {
          throw new OwnerzMiniAppError("invalid_params", "pay requires paymentLinkId or signIntentId");
        }
        if (host.transport === "native-bridge" || host.transport === "postmessage") {
          return bridgeRequest("payments.pay", { paymentLinkId, signIntentId });
        }
        const url = paymentLinkId
          ? buildDeepLink({ action: "pay", id: paymentLinkId, baseUrl })
          : buildDeepLink({ action: "sign", id: signIntentId, baseUrl });
        return redirect(url, navigate);
      },
    },

    channels: {
      /**
       * Open a private channel. With a host bridge, only the channel id
       * crosses the bridge; the host already holds the user's link.
       * Without a bridge, pass the full link the creator shared: it is
       * validated against the Ownerz origin and opened locally. The
       * fragment secret is never sent to a bridge or a server.
       */
      async open({ channelId, fullLink, navigate = false } = {}) {
        if (fullLink !== undefined) {
          if (!isFullChannelLink(fullLink, { baseUrl })) {
            throw new OwnerzMiniAppError("invalid_channel_link", "That is not a full Ownerz private-channel link (expected the Ownerz origin, /channel/<id>, and a #k= fragment)");
          }
          return redirect(fullLink, navigate);
        }
        if (!channelId) {
          throw new OwnerzMiniAppError("invalid_params", "channels.open requires channelId (host bridge) or fullLink (local open)");
        }
        if (host.transport === "native-bridge" || host.transport === "postmessage") {
          return bridgeRequest("channels.open", { channelId });
        }
        // A bare channel address cannot join: the link is the key.
        const url = buildDeepLink({ action: "channel", id: channelId, baseUrl });
        return { ...redirect(url, navigate), note: "Bare channel address: joining requires the full link with its #k= fragment, shared by the creator." };
      },
    },

    /** Ask the host to close the mini-app. No-op without a bridge. */
    async close() {
      if (host.transport === "native-bridge" || host.transport === "postmessage") {
        return bridgeRequest("host.close", {});
      }
      return { status: "no_host" };
    },
  };
}
