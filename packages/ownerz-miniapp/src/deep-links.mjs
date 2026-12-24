// Deep links into Ownerz surfaces. These are the fallback whenever no
// host bridge can perform an action in place: the user lands on the
// Ownerz page that re-quotes and re-checks everything before a wallet
// signs. A deep link carries only an unguessable object id. It never
// carries a secret, a signature, a trusted amount, or a channel key:
// private-channel secrets travel in the URL fragment of the full link
// the creator shares, and that link must never be sent to a host bridge,
// logged, or rebuilt from parts.

export const OWNERZ_ORIGIN = "https://ownerz.naiamstudio.com";

const ACTIONS = Object.freeze({
  pay: "/pay/", // payment link checkout; payout goes to the creator address
  unlock: "/unlock/", // paid file unlock
  claim: "/claim/", // soulbound badge claim
  sign: "/sign/", // signing intent created by an agent (15-minute expiry)
  channel: "/channel/", // bare channel address; joining needs the full #k= link
  marketplaceOrder: "/marketplace/orders/",
});

const ID = /^[A-Za-z0-9_-]{4,128}$/;

export class OwnerzMiniAppError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.name = "OwnerzMiniAppError";
    this.code = code;
    Object.assign(this, extra);
  }
}

/**
 * Build a deep link to an Ownerz object page.
 * @param {{ action: keyof typeof ACTIONS, id: string, baseUrl?: string }} input
 * @returns {string} absolute URL
 */
export function buildDeepLink({ action, id, baseUrl = OWNERZ_ORIGIN } = {}) {
  const prefix = ACTIONS[action];
  if (!prefix) {
    throw new OwnerzMiniAppError("unknown_action", `Unknown deep-link action ${JSON.stringify(action)}; allowed: ${Object.keys(ACTIONS).join(", ")}`);
  }
  if (typeof id !== "string" || !ID.test(id)) {
    throw new OwnerzMiniAppError("invalid_id", "Deep-link id must be 4-128 characters of A-Z, a-z, 0-9, hyphen, or underscore");
  }
  let base;
  try {
    base = new URL(baseUrl);
  } catch {
    throw new OwnerzMiniAppError("invalid_base_url", "baseUrl must be a valid URL");
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
  if (base.protocol !== "https:" && !(base.protocol === "http:" && loopback)) {
    throw new OwnerzMiniAppError("insecure_base_url", "baseUrl must use https (http only on loopback for development)");
  }
  return `${base.origin}${prefix}${encodeURIComponent(id)}`;
}

/**
 * Check that a full private-channel link really points at the expected
 * Ownerz origin and carries its fragment secret, before navigating to
 * it locally. Returns true/false; never logs or returns the secret.
 */
export function isFullChannelLink(link, { baseUrl = OWNERZ_ORIGIN } = {}) {
  try {
    const url = new URL(link);
    const base = new URL(baseUrl);
    return (
      url.origin === base.origin &&
      /^\/channel\/[A-Za-z0-9_-]{4,128}$/.test(url.pathname) &&
      url.hash.startsWith("#k=") &&
      url.hash.length > 3
    );
  } catch {
    return false;
  }
}
