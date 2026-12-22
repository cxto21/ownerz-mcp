// Bramble wallet compatibility (desktop extension, Starknet Foundation).
// Ready stays the proven primary wallet and the mobile path; Bramble is
// an additional desktop option. Bramble injects window.starknet_bramble
// (id "bramble"), possibly late with a starknet#initialized event, and is
// strict: prompts only from a user click, at most 5 pending requests per
// site, one account per site, exact params, typed-data chainId must match
// the wallet chain, no wallet_disconnect, paymaster/fee params rejected,
// invoke batches capped at 16, lowercase hex addresses, and plain-array
// calldata (a CallData.compile __compiled__ property breaks it).
// This shared client snippet enforces that shape before any request
// reaches the provider. Discovery never calls provider.request, so no
// prompt can appear without a click. No starknetkit, Reown,
// WalletConnect, or Cartridge code is involved.

export const BRAMBLE_WALLET_NAME = "Bramble";
export const BRAMBLE_DESKTOP_LABEL = "Bramble (desktop)";

export const BRAMBLE_CLIENT_JS = `
const OWNERZ_BRAMBLE_LABEL = "Bramble (desktop)";
const ownerzBramblePending = new WeakMap();
function ownerzIsBramble(key, provider) {
  return key === "starknet_bramble"
    || String(provider && provider.id || "").toLowerCase() === "bramble"
    || /bramble/i.test(String(provider && provider.name || ""));
}
function ownerzWalletDisplayName(key, provider) {
  if (ownerzIsBramble(key, provider)) return OWNERZ_BRAMBLE_LABEL;
  const name = typeof provider.name === "string" && provider.name ? provider.name.slice(0, 64) : "";
  if (name) return name;
  if (key.includes("xverse")) return "Xverse";
  if (key.includes("ready") || key.includes("argent")) return "Ready";
  return "Starknet wallet";
}
function ownerzWalletRank(wallet) {
  const text = String((wallet && wallet.name) || (wallet && wallet.id) || "").toLowerCase();
  if (text.includes("mobile")) return 9;
  if (text.includes("ready") || text.includes("argent")) return 0;
  if (text.includes("bramble")) return 1;
  if (text.includes("xverse")) return 2;
  return 3;
}
function ownerzSortWallets(list) {
  return (Array.isArray(list) ? list.slice(0, 32) : [])
    .map((wallet, index) => ({ wallet, index }))
    .sort((a, b) => ownerzWalletRank(a.wallet) - ownerzWalletRank(b.wallet) || a.index - b.index)
    .map((entry) => entry.wallet);
}
function ownerzPlainCalldata(value, depth) {
  const level = depth || 0;
  if (level > 8) throw new Error("Calldata is nested too deeply for Bramble. No funds moved.");
  let items = value;
  if (items && typeof items === "object" && !Array.isArray(items)) {
    // CallData.compile output carries __compiled__; Bramble rejects it.
    // Numeric-key objects are the same felt list in object shape.
    const keys = Object.keys(items).filter((k) => k !== "__compiled__");
    if (!keys.length || keys.length > 4096 || !keys.every((k) => /^[0-9]{1,4}$/.test(k))) {
      throw new Error("Unsupported calldata shape for Bramble. No funds moved.");
    }
    items = keys.sort((a, b) => Number(a) - Number(b)).map((k) => items[k]);
  }
  if (!Array.isArray(items) || items.length > 4096) {
    throw new Error("Unsupported calldata shape for Bramble. No funds moved.");
  }
  const out = [];
  for (const item of items) {
    if (Array.isArray(item) || (item && typeof item === "object")) {
      out.push(...ownerzPlainCalldata(item, level + 1));
    } else if (typeof item === "bigint" || typeof item === "number") {
      out.push("0x" + BigInt(item).toString(16));
    } else if (typeof item === "string" && item.length <= 80) {
      out.push(/^0x[0-9a-f]+$/i.test(item) ? item.toLowerCase() : item);
    } else {
      throw new Error("Unsupported calldata value for Bramble. No funds moved.");
    }
    if (out.length > 4096) throw new Error("Calldata is too large for Bramble. No funds moved.");
  }
  return out;
}
function ownerzLowerHex(value) {
  return typeof value === "string" && /^0x[0-9a-f]+$/i.test(value) ? value.toLowerCase() : value;
}
function ownerzSanitizeBrambleCall(call) {
  if (!call || typeof call !== "object") throw new Error("Unsupported call shape for Bramble. No funds moved.");
  const contractAddress = ownerzLowerHex(call.contractAddress || call.contract_address || call.address || "");
  const entrypoint = call.entrypoint || call.entry_point || call.entry_point_selector || "";
  if (!contractAddress || !entrypoint) throw new Error("Unsupported call shape for Bramble. No funds moved.");
  // Exact params only: no fee, paymaster, or extra fields reach Bramble.
  // Wallet RPC Call shape is snake_case (contract_address/entry_point);
  // camelCase is starknet.js Account.execute input and the wallet rejects
  // it raw with INVALID_REQUEST_PAYLOAD.
  return {
    contract_address: String(contractAddress).slice(0, 80),
    entry_point: String(entrypoint).slice(0, 128),
    calldata: ownerzPlainCalldata(call.calldata || []),
  };
}
function ownerzStripFeeFields(params) {
  if (!params || typeof params !== "object" || Array.isArray(params)) return params;
  const out = {};
  for (const key of Object.keys(params).slice(0, 32)) {
    if (/^(maxFee|max_fee|fee|paymaster|paymasterDetails|paymaster_details|sponsor|gas|resourceBounds|resource_bounds)$/i.test(key)) continue;
    out[key] = params[key];
  }
  return out;
}
function ownerzSanitizeBrambleParams(type, params) {
  if (type === "wallet_addInvokeTransaction") {
    const calls = Array.isArray(params) ? params : (params && (params.calls || params.call));
    if (!Array.isArray(calls) || !calls.length) throw new Error("No calls to submit through Bramble. No funds moved.");
    if (calls.length > 16) throw new Error("Bramble accepts at most 16 calls per transaction; this batch has " + calls.length + ". Split it and retry. No funds moved.");
    const sanitized = calls.map(ownerzSanitizeBrambleCall);
    if (Array.isArray(params)) return sanitized;
    const rest = ownerzStripFeeFields(params);
    delete rest.call;
    rest.calls = sanitized;
    return rest;
  }
  if (type === "wallet_signTypedData") {
    const typedData = params && params.typedData ? params.typedData : params;
    const chainId = typedData && typedData.domain ? typedData.domain.chainId : "";
    if (chainId && String(chainId) !== "SN_SEPOLIA"
        && String(chainId).toLowerCase() !== "0x534e5f5345504f4c4941") {
      throw new Error("This signing request is not for Starknet Sepolia, so Bramble would reject it. Switch Bramble to Starknet Sepolia and retry. No funds moved.");
    }
    return params;
  }
  return ownerzStripFeeFields(params);
}
async function ownerzBrambleRequest(provider, call) {
  const type = call && call.type;
  // Bramble has no wallet_disconnect; never call it. Ownerz disconnect
  // is a server-session revoke, so a local no-op is the honest shape.
  if (type === "wallet_disconnect") return false;
  const pending = ownerzBramblePending.get(provider) || 0;
  if (pending >= 5) {
    throw new Error("Bramble already has 5 pending requests for this site. Approve or reject them in Bramble, then retry. No funds moved.");
  }
  const params = ownerzSanitizeBrambleParams(type, call ? call.params : undefined);
  ownerzBramblePending.set(provider, pending + 1);
  try {
    return await provider.request(params === undefined ? { type } : { type, params });
  } finally {
    ownerzBramblePending.set(provider, Math.max(0, (ownerzBramblePending.get(provider) || 1) - 1));
  }
}
function ownerzWrapBrambleProvider(provider) {
  const fallbackIcon = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";
  return {
    id: "bramble",
    name: OWNERZ_BRAMBLE_LABEL,
    version: typeof provider.version === "string" && provider.version.length <= 32 ? provider.version : "1.0.0",
    icon: typeof provider.icon === "string" && provider.icon.length <= 65536
      && /^(data:image\\/|https:\\/\\/)/.test(provider.icon) ? provider.icon : fallbackIcon,
    request: (call) => ownerzBrambleRequest(provider, call),
    on: typeof provider.on === "function" ? provider.on.bind(provider) : () => {},
    off: typeof provider.off === "function" ? provider.off.bind(provider) : () => {},
    __ownerzBramble: true,
    __ownerzRaw: provider,
  };
}
function ownerzBrambleWallet(mod) {
  const provider = typeof window !== "undefined" ? window.starknet_bramble : null;
  if (!provider || typeof provider !== "object" || typeof provider.request !== "function") return null;
  try {
    const wallet = new mod.StarknetInjectedWallet(ownerzWrapBrambleProvider(provider));
    wallet.__ownerzBramble = true;
    wallet.__ownerzRaw = provider;
    return wallet;
  } catch { return null; }
}
function ownerzMergeBramble(mod, wallets) {
  const list = Array.isArray(wallets) ? wallets.slice(0, 32) : [];
  const hasBramble = list.some((w) => /bramble/i.test(String((w && w.name) || (w && w.id) || "")));
  if (!hasBramble) {
    const bramble = ownerzBrambleWallet(mod);
    if (bramble) list.push(bramble);
  }
  return ownerzSortWallets(list);
}
`;
