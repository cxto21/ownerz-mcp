// External ERC-8257 tool discovery: read-only indexing of the live
// EVM ToolRegistry (Ethereum + Base, same CREATE2 address) via
// public RPC. These are third-party tools: NOT verified by Ownerz,
// never proxied or invoked here, listed with an explicit unverified
// label. No Starknet ERC-8257 registry was found as of 2026-12-21.
// Manifests are fetched with the same SSRF gate as the agents
// explorer: public https hosts only, per-hop redirect revalidation,
// byte/time caps, no credentials.
import { isFetchable } from "./agents-explorer";
import { canonicalizeJson, keccak256Hex, type JsonValue } from "./distribution";
import { evmAddressExplorerLink } from "./explorer-links";

export type ExternalChain = "base" | "ethereum";

export const ERC8257_REGISTRY = "0x265BB2DBFC0A8165C9A1941Eb1372F349baD2cf1";

export const EXTERNAL_CHAINS: Record<ExternalChain, { chainId: number; label: string; rpcs: string[] }> = {
  base: {
    chainId: 8453, label: "Base",
    rpcs: ["https://base-rpc.publicnode.com", "https://mainnet.base.org", "https://base.llamarpc.com", "https://1rpc.io/base"],
  },
  ethereum: {
    chainId: 1, label: "Ethereum",
    rpcs: ["https://ethereum-rpc.publicnode.com", "https://eth.llamarpc.com", "https://1rpc.io/eth", "https://cloudflare-eth.com"],
  },
};

export const EXTERNAL_LIMITS = {
  pageSize: 12,
  maxScan: 300, // newest tool IDs whose configs are scanned per chain
  rpcBatch: 100,
  rpcMaxBytes: 2_000_000,
  manifestMaxBytes: 65_536,
  manifestTimeoutMs: 4_000,
  rpcTimeoutMs: 8_000,
  cacheMs: 5 * 60_000,
} as const;

// Function selectors: keccak256(signature)[0:4].
const SEL = { toolCount: "0xfaf23b23", getToolConfig: "0xa0178453" } as const;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

export interface ExternalToolConfig {
  toolId: number;
  creator: string;
  metadataURI: string;
  manifestHash: string;
  accessPredicate: string;
}

export interface ExternalToolEntry extends ExternalToolConfig {
  source: "external";
  verifiedByOwnerz: false;
  verification: "not_verified_by_ownerz";
  chain: ExternalChain;
  chainId: number;
  registry: string;
  access: "open" | "gated";
  title: string;
  description: string;
  endpoint: string | null;
  tags: string[];
  pricing: string | null;
  manifestStatus: "ok" | "unreachable" | "invalid" | "unsupported_uri" | "not_fetched";
  manifestHashMatches: boolean | null;
  originBinding: "same_origin" | "different_origin" | "unknown";
  detailUrl: string;
  registryExplorerName: string | null;
  registryExplorerUrl: string | null;
  creatorExplorerUrl: string | null;
  accessPredicateExplorerUrl: string | null;
}

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

async function readBounded(res: Response, maxBytes: number): Promise<Uint8Array | null> {
  const reader = res.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) { await reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.byteLength; }
  return out;
}

/** Decode getToolConfig(uint256) -> (address,string,bytes32,address). */
export function decodeToolConfig(toolId: number, hex: string): ExternalToolConfig | null {
  if (typeof hex !== "string" || !/^0x[0-9a-fA-F]+$/.test(hex)) return null;
  const data = hex.slice(2);
  if (data.length < 64 * 5 || data.length > 64 * 40) return null;
  const word = (i: number) => data.slice(i * 64, (i + 1) * 64);
  const address = (w: string) => "0x" + w.slice(24).toLowerCase();
  // Struct return may be wrapped in an offset word.
  const base = word(0) === "0".repeat(62) + "20" ? 1 : 0;
  const creator = address(word(base));
  const strOffset = Number(BigInt("0x" + word(base + 1)));
  const manifestHash = "0x" + word(base + 2).toLowerCase();
  const accessPredicate = address(word(base + 3));
  const strPos = base * 32 + strOffset;
  if (!Number.isSafeInteger(strPos) || strPos < 0 || (strPos + 32) * 2 > data.length) return null;
  const len = Number(BigInt("0x" + data.slice(strPos * 2, strPos * 2 + 64)));
  if (!Number.isSafeInteger(len) || len > 2_048) return null;
  const strHex = data.slice(strPos * 2 + 64, strPos * 2 + 64 + len * 2);
  if (strHex.length !== len * 2) return null;
  let metadataURI = "";
  try {
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = parseInt(strHex.slice(i * 2, i * 2 + 2), 16);
    metadataURI = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch { return null; }
  if (creator === ZERO_ADDRESS) return null;
  return { toolId, creator, metadataURI, manifestHash, accessPredicate };
}

export const rpcDiagnostics: string[] = [];
async function rpcBatch(
  chain: ExternalChain, calls: string[], fetchImpl: typeof fetch,
): Promise<(string | null)[]> {
  const payload = calls.map((data, i) => ({
    jsonrpc: "2.0", id: i, method: "eth_call",
    params: [{ to: ERC8257_REGISTRY, data }, "latest"],
  }));
  for (const rpc of EXTERNAL_CHAINS[chain].rpcs) {
    try {
      const res = await fetchImpl(rpc, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(calls.length === 1 ? payload[0] : payload),
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(EXTERNAL_LIMITS.rpcTimeoutMs),
        redirect: "manual",
      });
      if (!res.ok) { await res.body?.cancel().catch(() => {}); continue; }
      const buf = await readBounded(res, EXTERNAL_LIMITS.rpcMaxBytes);
      if (!buf) { continue; }
      const parsedRaw = JSON.parse(new TextDecoder().decode(buf)) as unknown;
      const parsed = Array.isArray(parsedRaw) ? parsedRaw : [parsedRaw];
      const out: (string | null)[] = calls.map(() => null);
      for (const item of parsed.slice(0, calls.length * 2)) {
        const r = item as { id?: unknown; result?: unknown };
        if (typeof r?.id === "number" && r.id >= 0 && r.id < calls.length
          && typeof r.result === "string" && /^0x[0-9a-fA-F]*$/.test(r.result)) {
          out[r.id] = r.result;
        }
      }
      if (out.some((v) => v !== null)) return out;
      } catch { }
  }
  return calls.map(() => null);
}


const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
const wordHex = (v: bigint | number) => BigInt(v).toString(16).padStart(64, "0");
/** Multicall3 aggregate3((address,bool,bytes)[]) calldata. */
export function encodeAggregate3(calls: string[]): string {
  const tuples = calls.map((data) => {
    const bytes = data.slice(2);
    const padded = bytes.padEnd(Math.ceil(bytes.length / 64) * 64, "0");
    return wordHex(BigInt(ERC8257_REGISTRY)) + wordHex(1) + wordHex(0x60)
      + wordHex(bytes.length / 2) + padded;
  });
  let offset = calls.length * 32;
  const offsets = tuples.map((t) => { const o = offset; offset += t.length / 2; return wordHex(o); });
  return "0x82ad56cb" + wordHex(0x20) + wordHex(calls.length) + offsets.join("") + tuples.join("");
}
/** Decode aggregate3 return (bool,bytes)[]. */
export function decodeAggregate3(hex: string, count: number): (string | null)[] {
  const out: (string | null)[] = Array.from({ length: count }, () => null);
  if (typeof hex !== "string" || !/^0x[0-9a-fA-F]+$/.test(hex)) return out;
  const data = hex.slice(2);
  const wordAt = (bytePos: number) => data.slice(bytePos * 2, bytePos * 2 + 64);
  try {
    const base = Number(BigInt("0x" + wordAt(0)));
    const len = Number(BigInt("0x" + wordAt(base)));
    if (len !== count) return out;
    for (let i = 0; i < count; i++) {
      const tuplePos = base + 32 + Number(BigInt("0x" + wordAt(base + 32 + i * 32)));
      const ok = BigInt("0x" + wordAt(tuplePos)) !== 0n;
      if (!ok) continue;
      const bytesPos = tuplePos + Number(BigInt("0x" + wordAt(tuplePos + 32)));
      const byteLen = Number(BigInt("0x" + wordAt(bytesPos)));
      if (byteLen > 100_000) continue;
      out[i] = "0x" + data.slice((bytesPos + 32) * 2, (bytesPos + 32) * 2 + byteLen * 2);
    }
  } catch { return out; }
  return out;
}
const stickyProvider = new Map<ExternalChain, number>();
async function rpcMulticall(
  chain: ExternalChain, calls: string[], fetchImpl: typeof fetch,
): Promise<(string | null)[]> {
  const rpcs = EXTERNAL_CHAINS[chain].rpcs;
  const start = stickyProvider.get(chain) ?? 0;
  for (let k = 0; k < rpcs.length; k++) {
    const rpc = rpcs[(start + k) % rpcs.length];
    try {
      const res = await fetchImpl(rpc, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 0, method: "eth_call",
          params: [{ to: MULTICALL3, data: encodeAggregate3(calls) }, "latest"] }),
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(EXTERNAL_LIMITS.rpcTimeoutMs),
        redirect: "manual",
      });
      if (!res.ok) { await res.body?.cancel().catch(() => {}); continue; }
      const buf = await readBounded(res, EXTERNAL_LIMITS.rpcMaxBytes);
      if (!buf) continue;
      const parsed = JSON.parse(new TextDecoder().decode(buf)) as { result?: unknown };
      if (typeof parsed?.result === "string") {
        const decoded = decodeAggregate3(parsed.result, calls.length);
        if (decoded.some((v) => v !== null)) { stickyProvider.set(chain, (start + k) % rpcs.length); return decoded; }
      }
      } catch { }
  }
  return calls.map(() => null);
}

interface ChainCache { at: number; total: number; configs: ExternalToolConfig[] }
const chainCache = new Map<ExternalChain, ChainCache>();
const manifestCache = new Map<string, { at: number; entry: Partial<ExternalToolEntry> }>();

export async function externalConfigs(
  chain: ExternalChain, fetchImpl: typeof fetch = defaultFetch,
): Promise<{ total: number; configs: ExternalToolConfig[]; truncated: boolean; rpcOk: boolean }> {
  const cached = chainCache.get(chain);
  if (cached && Date.now() - cached.at < EXTERNAL_LIMITS.cacheMs) {
    return { total: cached.total, configs: cached.configs, truncated: cached.total > cached.configs.length, rpcOk: true };
  }
  const [countHex] = await rpcBatch(chain, [SEL.toolCount], fetchImpl);
  if (!countHex) {
    if (cached) return { total: cached.total, configs: cached.configs, truncated: cached.total > cached.configs.length, rpcOk: false };
    return { total: 0, configs: [], truncated: false, rpcOk: false };
  }
  const total = Number(BigInt(countHex));
  if (!Number.isSafeInteger(total) || total < 0 || total > 1_000_000) {
    return { total: 0, configs: [], truncated: false, rpcOk: false };
  }
  const scan = Math.min(total, EXTERNAL_LIMITS.maxScan);
  const ids = Array.from({ length: scan }, (_, i) => total - i); // newest first, IDs are 1-based
  const chunks: number[][] = [];
  for (let i = 0; i < ids.length; i += EXTERNAL_LIMITS.rpcBatch) {
    chunks.push(ids.slice(i, i + EXTERNAL_LIMITS.rpcBatch));
  }
  const perChunk: ExternalToolConfig[][] = [];
  for (let i = 0; i < chunks.length; i += 2) {
    perChunk.push(...await Promise.all(chunks.slice(i, i + 2).map(async (slice) => {
    const results = await rpcMulticall(chain, slice.map((id) =>
      SEL.getToolConfig + id.toString(16).padStart(64, "0")), fetchImpl);
    const out: ExternalToolConfig[] = [];
    slice.forEach((id, j) => {
      const cfg = results[j] ? decodeToolConfig(id, results[j]!) : null;
      if (cfg) out.push(cfg); // deregistered IDs revert -> skipped, honestly absent
    });
    return out;
    })));
  }
  const configs = perChunk.flat();
  chainCache.set(chain, { at: Date.now(), total, configs });
  return { total, configs, truncated: total > scan, rpcOk: true };
}

const clean = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, max) : "";

async function fetchManifest(
  cfg: ExternalToolConfig, fetchImpl: typeof fetch,
): Promise<Partial<ExternalToolEntry>> {
  const key = `${cfg.metadataURI}|${cfg.manifestHash}`;
  const hit = manifestCache.get(key);
  if (hit && Date.now() - hit.at < EXTERNAL_LIMITS.cacheMs) return hit.entry;
  let entry: Partial<ExternalToolEntry> = { manifestStatus: "unreachable", manifestHashMatches: null, originBinding: "unknown" };
  let url: URL | null = null;
  try { url = new URL(cfg.metadataURI); } catch { /* unsupported */ }
  if (!url || url.protocol !== "https:" || !isFetchable(url)) {
    entry = { manifestStatus: "unsupported_uri", manifestHashMatches: null, originBinding: "unknown" };
  } else {
    let current = url;
    for (let hop = 0; hop <= 3; hop++) {
      if (current.protocol !== "https:" || !isFetchable(current)) { entry = { manifestStatus: "unsupported_uri", manifestHashMatches: null, originBinding: "unknown" }; break; }
      let res: Response;
      try {
        res = await fetchImpl(current, {
          headers: { accept: "application/json" }, referrerPolicy: "no-referrer",
          signal: AbortSignal.timeout(EXTERNAL_LIMITS.manifestTimeoutMs), redirect: "manual",
        });
      } catch { break; }
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        await res.body?.cancel().catch(() => {});
        if (!loc || loc.length > 2_048 || hop === 3) break;
        try { current = new URL(loc, current); } catch { break; }
        continue;
      }
      if (!res.ok) { await res.body?.cancel().catch(() => {}); break; }
      const buf = await readBounded(res, EXTERNAL_LIMITS.manifestMaxBytes).catch(() => null);
      if (!buf) { entry = { manifestStatus: "invalid", manifestHashMatches: null, originBinding: "unknown" }; break; }
      try {
        const manifest = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buf)) as Record<string, unknown>;
        if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) throw new Error("not object");
        let hashMatches: boolean | null = null;
        try {
          hashMatches = keccak256Hex(canonicalizeJson(manifest as JsonValue)).toLowerCase()
            === cfg.manifestHash.toLowerCase();
        } catch { hashMatches = null; }
        const endpointRaw = clean(manifest.endpoint, 2_048);
        let endpoint: string | null = null;
        let originBinding: ExternalToolEntry["originBinding"] = "unknown";
        try {
          const ep = new URL(endpointRaw);
          if (ep.protocol === "https:" && isFetchable(ep)) {
            endpoint = ep.toString();
            originBinding = ep.origin === url.origin ? "same_origin" : "different_origin";
          }
        } catch { /* endpoint stays null */ }
        const tags = Array.isArray(manifest.tags)
          ? manifest.tags.slice(0, 16).map((t) => clean(t, 32)).filter(Boolean) : [];
        const pricing = Array.isArray(manifest.pricing) && manifest.pricing.length
          ? clean(JSON.stringify(manifest.pricing.slice(0, 4)), 240) : null;
        entry = {
          manifestStatus: "ok", manifestHashMatches: hashMatches, originBinding,
          title: clean(manifest.name, 128), description: clean(manifest.description, 512),
          endpoint, tags, pricing,
        };
      } catch {
        entry = { manifestStatus: "invalid", manifestHashMatches: null, originBinding: "unknown" };
      }
      break;
    }
  }
  if (manifestCache.size > 500) manifestCache.clear();
  manifestCache.set(key, { at: Date.now(), entry });
  return entry;
}

export interface ExternalQuery { query?: string; chain?: string; page?: number; limit?: number }

function explorerFields(chain: ExternalChain, cfg: ExternalToolConfig) {
  const registry = evmAddressExplorerLink(chain, ERC8257_REGISTRY);
  return {
    registryExplorerName: registry?.name ?? null,
    registryExplorerUrl: registry?.url ?? null,
    creatorExplorerUrl: evmAddressExplorerLink(chain, cfg.creator)?.url ?? null,
    accessPredicateExplorerUrl: cfg.accessPredicate === ZERO_ADDRESS
      ? null : evmAddressExplorerLink(chain, cfg.accessPredicate)?.url ?? null,
  };
}

export async function listExternalTools(
  origin: string, q: ExternalQuery = {}, fetchImpl: typeof fetch = defaultFetch,
) {
  const chain: ExternalChain = q.chain === "ethereum" ? "ethereum" : "base";
  rpcDiagnostics.length = 0;
  const limit = Math.min(24, Math.max(1, Math.floor(Number(q.limit ?? EXTERNAL_LIMITS.pageSize)) || EXTERNAL_LIMITS.pageSize));
  const page = Math.min(10_000, Math.max(1, Math.floor(Number(q.page ?? 1)) || 1));
  const terms = String(q.query ?? "").slice(0, 512).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).slice(0, 32);
  const { total, configs, truncated, rpcOk } = await externalConfigs(chain, fetchImpl);
  const filtered = terms.length
    ? configs.filter((c) => {
        const hay = `${c.toolId} ${c.creator} ${c.metadataURI}`.toLowerCase();
        return terms.every((t) => hay.includes(t));
      })
    : configs;
  const start = (page - 1) * limit;
  const slice = filtered.slice(start, start + limit);
  const tools: ExternalToolEntry[] = await Promise.all(slice.map(async (cfg) => {
    const m = await fetchManifest(cfg, fetchImpl);
    return {
      ...cfg,
      source: "external", verifiedByOwnerz: false, verification: "not_verified_by_ownerz",
      chain, chainId: EXTERNAL_CHAINS[chain].chainId, registry: ERC8257_REGISTRY,
      access: cfg.accessPredicate === ZERO_ADDRESS ? "open" : "gated",
      title: m.title || `External tool #${cfg.toolId}`,
      description: m.description || "Manifest name/description not readable; registry record shown as-is.",
      endpoint: m.endpoint ?? null, tags: m.tags ?? [], pricing: m.pricing ?? null,
      manifestStatus: m.manifestStatus ?? "not_fetched",
      manifestHashMatches: m.manifestHashMatches ?? null,
      originBinding: m.originBinding ?? "unknown",
      detailUrl: `${origin}/tools?source=external&chain=${chain}&id=${cfg.toolId}`,
      ...explorerFields(chain, cfg),
    };
  }));
  return {
    source: "external", verifiedByOwnerz: false,
    warning: "External ERC-8257 tools are listed from the public EVM registry (Base/Ethereum) and are NOT verified by Ownerz. They are not STRK20 tools, are not payable here, and cannot be paid with Ownerz credits; any payment goes directly to the third party under its own terms (typically x402 USDC on Base/Ethereum). Ownerz does not invoke, proxy, or endorse them; check the creator, manifest hash, and endpoint before any use or payment.",
    chain, chainId: EXTERNAL_CHAINS[chain].chainId, registry: ERC8257_REGISTRY,
    registryExplorer: evmAddressExplorerLink(chain, ERC8257_REGISTRY),
    registryTotal: total, scanned: configs.length, truncated, rpcOk,
    rpcDiagnostics: rpcDiagnostics.slice(-8),
    searchScope: "Query matches tool ID, creator, and manifest URI across scanned registry records; names/descriptions load per page from each manifest.",
    total: filtered.length, page, limit, pages: Math.max(1, Math.ceil(filtered.length / limit)),
    tools,
  };
}

export async function externalToolDetail(
  origin: string, chainRaw: string, toolId: number, fetchImpl: typeof fetch = defaultFetch,
) {
  if (!Number.isSafeInteger(toolId) || toolId < 1 || toolId > 1_000_000) return null;
  const chain: ExternalChain = chainRaw === "ethereum" ? "ethereum" : "base";
  const [hex] = await rpcBatch(chain, [SEL.getToolConfig + toolId.toString(16).padStart(64, "0")], fetchImpl);
  const cfg = hex ? decodeToolConfig(toolId, hex) : null;
  if (!cfg) return null;
  const m = await fetchManifest(cfg, fetchImpl);
  return {
    source: "external", verifiedByOwnerz: false,
    warning: "Not verified by Ownerz. Listed from the public ERC-8257 EVM registry only. Not STRK20, not payable here, and not payable with Ownerz credits.",
    tool: {
      ...cfg, source: "external", verifiedByOwnerz: false, verification: "not_verified_by_ownerz",
      chain, chainId: EXTERNAL_CHAINS[chain].chainId, registry: ERC8257_REGISTRY,
      access: cfg.accessPredicate === ZERO_ADDRESS ? "open" : "gated",
      title: m.title || `External tool #${cfg.toolId}`,
      description: m.description || "Manifest name/description not readable; registry record shown as-is.",
      endpoint: m.endpoint ?? null, tags: m.tags ?? [], pricing: m.pricing ?? null,
      manifestStatus: m.manifestStatus ?? "not_fetched",
      manifestHashMatches: m.manifestHashMatches ?? null,
      originBinding: m.originBinding ?? "unknown",
      detailUrl: `${origin}/tools?source=external&chain=${chain}&id=${cfg.toolId}`,
      ...explorerFields(chain, cfg),
    } as ExternalToolEntry,
  };
}
