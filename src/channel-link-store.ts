// Browser-only store for full private-channel links.
//
// The #k= fragment is the channel key. It must never reach Ownerz
// servers, so this helper keeps the full link only in this browser's
// localStorage, scoped by the signed-in account (account_id from
// /api/session, falling back to the wallet address, then "guest" for
// an invited visitor who has not connected a wallet) and by channel
// id. Anyone who can use this browser profile can read localStorage,
// so the UI says so plainly and offers per-channel removal plus a
// clear-all for the current account. Bounded: at most 100 links per
// account scope, oldest pruned first; only same-origin
// /channel/<id>#k=<secret> URLs are accepted.

export const CHANNEL_LINK_STORE_JS = `
window.OwnerzChannelLinks = (() => {
  const KEY = "ownerz_channel_links_v1";
  const MAX_PER_SCOPE = 100;
  const MAX_URL_CHARS = 512;
  function cleanScope(scope) {
    const value = String(scope || "guest").trim().toLowerCase().slice(0, 160);
    return value || "guest";
  }
  function parseFullLink(raw) {
    try {
      const url = new URL(String(raw || ""), location.origin);
      if (url.origin !== location.origin) return null;
      const match = url.pathname.match(/^\\/channel\\/([A-Za-z0-9_]{1,128})$/);
      if (!match) return null;
      const secret = new URLSearchParams(url.hash.slice(1)).get("k") || "";
      if (!/^[A-Za-z0-9_-]{4,256}$/.test(secret)) return null;
      const clean = location.origin + "/channel/" + match[1] + "#k=" + secret;
      if (clean.length > MAX_URL_CHARS) return null;
      return { channelId: match[1], url: clean };
    } catch { return null; }
  }
  function load() {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || "{}");
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
      const store = {};
      for (const [scope, entries] of Object.entries(raw).slice(0, 20)) {
        if (!entries || typeof entries !== "object" || Array.isArray(entries)) continue;
        const clean = {};
        for (const [channelId, entry] of Object.entries(entries).slice(0, MAX_PER_SCOPE)) {
          const parsed = parseFullLink(entry && entry.url);
          if (parsed && parsed.channelId === channelId) {
            clean[channelId] = { url: parsed.url, saved_at: Number(entry.saved_at) || 0 };
          }
        }
        if (Object.keys(clean).length) store[cleanScope(scope)] = clean;
      }
      return store;
    } catch { return {}; }
  }
  function persist(store) {
    try {
      if (Object.keys(store).length) localStorage.setItem(KEY, JSON.stringify(store));
      else localStorage.removeItem(KEY);
      return true;
    } catch { return false; }
  }
  function scopeFromSession(session) {
    if (session && session.authenticated) {
      if (session.account_id) return cleanScope(session.account_id);
      if (session.wallet_address) return cleanScope(session.wallet_address);
    }
    return "guest";
  }
  async function currentScope() {
    try {
      const res = await fetch("/api/session", { credentials: "same-origin", cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      return scopeFromSession(data);
    } catch { return "guest"; }
  }
  function save(scope, rawUrl) {
    const parsed = parseFullLink(rawUrl);
    if (!parsed) return null;
    const store = load();
    const key = cleanScope(scope);
    const entries = store[key] || {};
    entries[parsed.channelId] = { url: parsed.url, saved_at: Date.now() };
    const ids = Object.keys(entries).sort((a, b) => (entries[a].saved_at || 0) - (entries[b].saved_at || 0));
    while (ids.length > MAX_PER_SCOPE) delete entries[ids.shift()];
    store[key] = entries;
    return persist(store) ? parsed : null;
  }
  function get(scope, channelId) {
    const entry = (load()[cleanScope(scope)] || {})[String(channelId || "")];
    const parsed = entry && parseFullLink(entry.url);
    return parsed && parsed.channelId === String(channelId || "") ? parsed.url : "";
  }
  function remove(scope, channelId) {
    const store = load();
    const key = cleanScope(scope);
    if (!store[key] || !store[key][String(channelId || "")]) return false;
    delete store[key][String(channelId || "")];
    if (!Object.keys(store[key]).length) delete store[key];
    return persist(store);
  }
  function clearScope(scope) {
    const store = load();
    const key = cleanScope(scope);
    if (!store[key]) return false;
    delete store[key];
    return persist(store);
  }
  function count(scope) {
    return Object.keys(load()[cleanScope(scope)] || {}).length;
  }
  return { KEY, MAX_PER_SCOPE, parseFullLink, scopeFromSession, currentScope, save, get, remove, clearScope, count };
})();
`;
