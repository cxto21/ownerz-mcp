// Ownerz Starknet ERC-8004 explorer (read-only).
// Reads the Cairo IdentityRegistry via public RPC: total_agents,
// token_uri, owner_of, get_agent_wallet. No registration, no signing,
// no spend. Payment mode badges come from the agent registration file
// extension io.ownerz.payment.mode (private = strict STRK20, both,
// public); ERC-8004 itself does not define payments, so an undeclared
// mode is shown as such, never guessed.
import { NAVBAR_CSS, footerHtml, navbarHtml } from "./navbar";
import { siteHeadHtml } from "./site-meta";
import { canonicalStarknetFelt, starknetContractExplorerLinks, starknetTxExplorerLinks, type ExplorerLink } from "./explorer-links";

export type AgentNetwork = "sepolia" | "mainnet";

export const AGENT_REGISTRIES: Record<AgentNetwork, { rpcs: string[]; identity: string; label: string }> = {
  sepolia: {
    // Public RPCs rate-limit shared Worker egress; try independent
    // providers in order instead of showing an empty registry.
    rpcs: [
      "https://starknet-sepolia-rpc.publicnode.com",
      "https://sepolia.nodes.starknet.org/rpc/v0_10",
      "https://sepolia.starkscan.co/rpc/v0_10/SN_SEPOLIA",
      "https://starknet-sepolia.api.onfinality.io/public",
    ],
    identity: "0x0072eb37b0389e570bf8b158ce7f0e1e3489de85ba43ab3876a0594df7231631",
    label: "Starknet Sepolia",
  },
  mainnet: {
    rpcs: [
      "https://starknet-rpc.publicnode.com",
      "https://mainnet.nodes.starknet.org/rpc/v0_10",
      "https://starkscan.co/rpc/v0_10/SN_MAIN",
      "https://starknet.api.onfinality.io/public",
    ],
    identity: "0x033653298d42aca87f9c004c834c6830a08e8f1c0bd694faaa1412ec8fe77595",
    label: "Starknet Mainnet",
  },
};

// Starknet entry-point selectors (sn_keccak of the function name).
const SEL = {
  totalAgents: "0x2cd58ae79c3f2b191dfc9a07c623d4a97850ed6f42de0e3266f6c4dd0bcb698",
  tokenUri: "0x226ad7e84c1fe08eb4c525ed93cccadf9517670341304571e66f7c4f95cbe54",
  ownerOf: "0x3552df12bdc6089cf963c40c4cf56fbfd4bd14680c244d1c5494c2790f1ea5c",
  agentWallet: "0x12eb95f7c3462d09420bce440c6f5d79b9a94d6f9fcb65b06cd077b9c19d2d4",
  metadata: "0x1334620d7b5d5e2e7141779f6830d5c43a843d1f23553b90f3107dd86b7b6aa",
} as const;

export const AGENTS_PAGE_SIZE = 12;

// Ownerz's own ERC-8004 agent (Starknet Sepolia). The registration
// file is served from the canonical domain so any indexer can fetch
// it; agentId is filled after the on-chain registration confirms.
export const OWNERZ_AGENT = {
  name: "Ownerz Butterfly",
  description: "Private tools for agents: OCR, PII redaction, metadata cleaning, private channels and payment links over MCP, paid with prepaid credits bought publicly or privately via the STRK20 pool (both modes). PQC-ready by layer. Registered in the Starknet Cairo ERC-8004 IdentityRegistry on mainnet (#8) and Sepolia (#209).",
  network: "sepolia" as AgentNetwork,
  agentId: 209 as number | null,
  registrations: [
    {
      network: "sepolia" as AgentNetwork, agentId: 209,
      registry: "0x0072eb37b0389e570bf8b158ce7f0e1e3489de85ba43ab3876a0594df7231631",
      registrationTx: "0x01fad074398c7dd138f637f116df4b1ad1c8cef998b9d636352a2568e93034ab",
      metadataTx: "0x02c66d50cf1f8c5bd98d53c6e5c38e5f757268dc03c2d77d011ac3336fa563b3",
    },
    {
      network: "mainnet" as AgentNetwork, agentId: 8,
      registry: "0x033653298d42aca87f9c004c834c6830a08e8f1c0bd694faaa1412ec8fe77595",
      registrationTx: "0x04d7dde72ba1ac8ba753fdf2ffb24790eb78ed630165bfcc0df5692baaf38f16",
      metadataTx: null as string | null,
    },
  ],
  skills: [
    { id: "discover_agents", name: "Discover Starknet agents", description: "List ERC-8004 agents registered on Starknet (Sepolia/mainnet) with their declared payment mode: strict STRK20, both, or public.", tags: ["erc-8004", "discovery", "starknet"] },
    { id: "private_tools", name: "Private tools (MCP)", description: "Run sensitive-file tools (OCR, redact PII, clean metadata, summarize, PDF) with quote-before-charge and signed receipts.", tags: ["mcp", "privacy", "tools"] },
    { id: "private_channels", name: "Private channels", description: "End-to-end encrypted channels by URL, ciphertext-only storage, optional token gate.", tags: ["e2e", "channels"] },
    { id: "payment_links", name: "Payment links", description: "Collect payment via public, private STRK20, or both-mode links; funds go to the creator via escrow.", tags: ["strk20", "payments"] },
    { id: "private_agent", name: "Private agent (Lumo)", description: "Session chat with Proton Lumo and Ownerz tools preconnected; session key never stored.", tags: ["lumo", "agent"] },
  ],
} as const;

export function ownerzRegistrationFile(origin: string): Record<string, unknown> {
  const o = origin.replace(/\/$/, "");
  return {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: OWNERZ_AGENT.name,
    description: OWNERZ_AGENT.description,
    image: `${o}/public/ownerz-erc-icon.png`,
    services: [
      { name: "MCP", endpoint: `${o}/mcp`, version: "2025-06-18" },
      { name: "A2A", endpoint: `${o}/.well-known/agent-card.json`, version: "0.3.0" },
      { name: "web", endpoint: `${o}/agents` },
      { name: "llms.txt", endpoint: `${o}/llms.txt` },
    ],
    x402Support: false,
    active: true,
    registrations: OWNERZ_AGENT.registrations.map((r) => ({
      agentRegistry: `starknet:${r.network === "mainnet" ? "SN_MAIN" : "SN_SEPOLIA"}:${r.registry}`,
      agentId: r.agentId,
      registryExplorer: starknetContractExplorerLinks(r.network, r.registry),
      registrationTx: r.registrationTx,
      registrationTxExplorer: starknetTxExplorerLinks(r.network, r.registrationTx),
    })),
    supportedTrust: [],
    skills: OWNERZ_AGENT.skills.map((s) => ({ id: s.id, name: s.name, description: s.description, tags: [...s.tags] })),
    "io.ownerz.payment": {
      mode: "both", rail: "strk20-privacy-pool", networks: ["starknet-mainnet", "starknet-sepolia"],
      assets: ["USDC", "STRK"], poolFee: "2 STRK shielded",
      note: "Prepaid credits can be bought publicly or privately via STRK20; strict private-only is configurable per payment link. Private STRK20 is not x402.",
    },
    "io.ownerz.discovery": {
      explorer: `${o}/agents`,
      registries: {
        mainnet: { registry: AGENT_REGISTRIES.mainnet.identity, api: `${o}/api/agents?network=mainnet`, explorerLinks: starknetContractExplorerLinks("mainnet", AGENT_REGISTRIES.mainnet.identity) },
        sepolia: { registry: AGENT_REGISTRIES.sepolia.identity, api: `${o}/api/agents?network=sepolia`, explorerLinks: starknetContractExplorerLinks("sepolia", AGENT_REGISTRIES.sepolia.identity) },
      },
    },
  };
}

/** A2A agent card (served at /.well-known/agent-card.json). */
export function ownerzAgentCard(origin: string): Record<string, unknown> {
  const o = origin.replace(/\/$/, "");
  return {
    protocolVersion: "0.3.0",
    name: OWNERZ_AGENT.name,
    description: OWNERZ_AGENT.description,
    url: `${o}/a2a`,
    preferredTransport: "JSONRPC",
    additionalInterfaces: [{ url: `${o}/mcp`, transport: "MCP" }],
    provider: { organization: "Ownerz", url: o },
    version: "0.32.37",
    documentationUrl: `${o}/developers`,
    capabilities: { streaming: false, pushNotifications: false, stateTransitionHistory: false },
    defaultInputModes: ["text/plain", "application/json"],
    defaultOutputModes: ["text/plain", "application/json"],
    skills: OWNERZ_AGENT.skills.map((s) => ({
      id: s.id, name: s.name, description: s.description, tags: [...s.tags],
      examples: s.id === "discover_agents"
        ? ["List the newest Starknet Sepolia agents and their payment modes"]
        : undefined,
    })),
    securitySchemes: {
      bearer: { type: "http", scheme: "bearer", description: "Ownerz API key or MCP OAuth token; only needed for paid tools, discovery is public." },
    },
    security: [{ bearer: [] }],
    supportsAuthenticatedExtendedCard: false,
  };
}
const RPC_TIMEOUT_MS = 4_000;
const FILE_TIMEOUT_MS = 4_000;
const FILE_MAX_BYTES = 65_536;
const CACHE_TTL_MS = 300_000;
const STALE_CACHE_MS = 86_400_000;
// Bounds for everything the registry RPC or a registration file can
// make this surface allocate, parse, or render. Corrupt or oversized
// upstream data fails closed (empty/null), never truncated into a
// different value and never thrown into the page.
export const AGENT_LIMITS = {
  rpcMaxBytes: 524_288, rpcMaxFelts: 600, uriMaxChars: 2_048,
  fileMaxBytes: FILE_MAX_BYTES, maxTotal: 10_000_000, maxId: 1_000_000,
} as const;
const FELT_RE = /^0x[0-9a-fA-F]{1,64}$/;

export type PaymentMode = "private" | "both" | "public" | "undeclared";

export interface AgentCard {
  id: number;
  owner: string | null;
  agentWallet: string | null;
  uri: string;
  name: string | null;
  description: string | null;
  services: string[];
  paymentMode: PaymentMode;
  fileStatus: FileStatus;
  explorerLinks: {
    registry: ExplorerLink[];
    owner: ExplorerLink[];
    agentWallet: ExplorerLink[];
  };
}

export type FileStatus =
  | "ok" | "empty_uri" | "placeholder_uri" | "invalid_ipfs"
  | "unsupported_scheme" | "unreachable" | "invalid_json";

export interface AgentsPage {
  network: AgentNetwork;
  total: number;
  page: number;
  pageSize: number;
  agents: AgentCard[];
  registry: string;
  registryExplorerLinks: ExplorerLink[];
  fetchedAt: string;
  rpcDiagnostics?: string[];
}

// Workers fetch must stay bound to the global scope; a bare
// `= fetch` default passed around as a value can throw there.
const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

const cache = new Map<string, { at: number; value: AgentsPage }>();
const preferredRpc = new Map<AgentNetwork, string>();
const rpcDiagnostics = new Map<AgentNetwork, string[]>();

function felt(n: number): string {
  return "0x" + n.toString(16);
}

function normalizeNetwork(network: unknown): AgentNetwork {
  return network === "mainnet" ? "mainnet" : "sepolia";
}

/** Streaming byte cap: Content-Length fast fail, cancel on exceed. */
async function readBoundedBytes(res: Response, maxBytes: number): Promise<Uint8Array | null> {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => {});
    return null;
  }
  if (!res.body) return null;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) { await reader.cancel().catch(() => {}); return null; }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const buf = new Uint8Array(size);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.length; }
  return buf;
}

/**
 * One batched JSON-RPC fetch per agent: the free Worker plan allows
 * 50 subrequests per invocation, and 12 agents x 5 reads would
 * exceed it if each read were its own fetch. The response is read
 * with a streaming byte cap; rows are matched strictly by id (no
 * positional fallback, which could assign one read's data to
 * another), duplicates fail closed, and every result entry must be
 * a canonical felt.
 */
async function rpcBatchOnce(network: AgentNetwork, rpc: string, identity: string, calls: { selector: string; calldata: string[] }[], fetchImpl: typeof fetch): Promise<{ ok: boolean; results: (string[] | null)[] }> {
  const none = () => calls.map(() => null);
  const host = (() => { try { return new URL(rpc).hostname; } catch { return "rpc"; } })();
  const note = (m: string) => {
    const list = rpcDiagnostics.get(network) ?? [];
    list.push(`${host}:${m}`.slice(0, 160));
    rpcDiagnostics.set(network, list.slice(-8));
  };
  try {
    const payload = calls.map((c, i) => ({
      jsonrpc: "2.0", id: i + 1, method: "starknet_call",
      params: { request: { contract_address: identity, entry_point_selector: c.selector, calldata: c.calldata }, block_id: "latest" },
    }));
    const res = await fetchImpl(rpc, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      // Single reads go as a plain JSON-RPC object: some public
      // providers reject or stall on one-element batches.
      body: JSON.stringify(calls.length === 1 ? payload[0] : payload),
      signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
      redirect: "manual", // Workers rejects "error" without a compat flag; 3xx is rejected by the !ok check below
      credentials: "omit",
    });
    if (!res.ok) { note(`http_${res.status}`); await res.body?.cancel().catch(() => {}); return { ok: false, results: none() }; }
    const buf = await readBoundedBytes(res, AGENT_LIMITS.rpcMaxBytes);
    if (!buf) { note("oversize_or_empty_body"); return { ok: false, results: none() }; }
    const json = JSON.parse(new TextDecoder().decode(buf)) as unknown;
    const rows = Array.isArray(json) ? json
      : calls.length === 1 && json && typeof json === "object" ? [json] : null;
    if (!rows || rows.length > calls.length) { note(`bad_shape_${Array.isArray(json) ? "array" : typeof json}`); return { ok: false, results: none() }; }
    const byId = new Map<number, string[] | null>();
    for (const row of rows as { id?: unknown; result?: unknown; error?: unknown }[]) {
      if (!row || typeof row !== "object" || Array.isArray(row)) continue;
      const id = row.id === undefined && calls.length === 1 ? 1 : row.id;
      if (!Number.isInteger(id) || (id as number) < 1 || (id as number) > calls.length) continue;
      if (byId.has(id as number)) { byId.set(id as number, null); continue; }
      const valid = !row.error && Array.isArray(row.result)
        && row.result.length <= AGENT_LIMITS.rpcMaxFelts
        && row.result.every((x) => typeof x === "string" && FELT_RE.test(x));
      byId.set(id as number, valid ? (row.result as string[]) : null);
    }
    const results = calls.map((_, i) => byId.get(i + 1) ?? null);
    if (!results.some((r) => r !== null)) {
      const first = (rows as { error?: { code?: unknown; message?: unknown } }[])[0];
      note(`no_valid_rows_error_${String(first?.error?.code ?? "none")}_${String(first?.error?.message ?? "").slice(0, 80)}`);
    }
    return { ok: results.some((r) => r !== null), results };
  } catch (e) {
    note(`throw_${e instanceof Error ? `${e.name}:${e.message.slice(0, 100)}` : "unknown"}`);
    return { ok: false, results: none() };
  }
}

async function rpcBatch(network: AgentNetwork, calls: { selector: string; calldata: string[] }[], fetchImpl: typeof fetch = defaultFetch): Promise<(string[] | null)[]> {
  if (!calls.length || calls.length > 64) return calls.map(() => null);
  const net = normalizeNetwork(network);
  rpcDiagnostics.set(net, []);
  const { rpcs, identity } = AGENT_REGISTRIES[net];
  const preferred = preferredRpc.get(net);
  const ordered = preferred ? [preferred, ...rpcs.filter((r) => r !== preferred)] : rpcs;
  let last: (string[] | null)[] = calls.map(() => null);
  for (const rpc of ordered) {
    const attempt = await rpcBatchOnce(net, rpc, identity, calls, fetchImpl);
    last = attempt.results;
    if (attempt.ok) { preferredRpc.set(net, rpc); return attempt.results; }
  }
  return last;
}

export async function rpcCall(
  network: AgentNetwork, selector: string, calldata: string[], fetchImpl: typeof fetch = defaultFetch,
): Promise<string[] | null> {
  return (await rpcBatch(network, [{ selector, calldata }], fetchImpl))[0] ?? null;
}

/** Decode a Cairo ByteArray: [word_count, ...words, pending_word, pending_len]. */
export function decodeByteArray(felts: string[] | null): string {
  if (!felts || felts.length < 3 || felts.length > 515) return "";
  // Length-check every felt before BigInt so a giant hex string cannot
  // burn CPU, and require the exact canonical shape: extra felts, a
  // word wider than 31 bytes, or a pending word wider than its declared
  // length are corrupt data, not values to truncate into a URI.
  if (!felts.every((f) => typeof f === "string" && FELT_RE.test(f))) return "";
  try {
    const words = Number(BigInt(felts[0]));
    if (!Number.isInteger(words) || words < 0 || words > 512 || felts.length !== words + 3) return "";
    const bytes: number[] = [];
    for (let i = 0; i < words; i++) {
      let v = BigInt(felts[1 + i]);
      if (v >= 1n << 248n) return "";
      const chunk: number[] = [];
      for (let b = 0; b < 31; b++) { chunk.unshift(Number(v & 0xffn)); v >>= 8n; }
      bytes.push(...chunk);
    }
    const pendingLen = Number(BigInt(felts[words + 2]));
    if (!Number.isInteger(pendingLen) || pendingLen < 0 || pendingLen > 31) return "";
    let pending = BigInt(felts[words + 1]);
    if (pending >= 1n << BigInt(pendingLen * 8)) return "";
    const chunk: number[] = [];
    for (let b = 0; b < pendingLen; b++) { chunk.unshift(Number(pending & 0xffn)); pending >>= 8n; }
    bytes.push(...chunk);
    if (bytes.length > AGENT_LIMITS.uriMaxChars) return "";
    return new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes));
  } catch {
    return "";
  }
}

export function paymentModeFromFile(file: unknown): PaymentMode {
  const mode = (file as { "io.ownerz.payment"?: { mode?: unknown } } | null)?.["io.ownerz.payment"]?.mode;
  return mode === "private" || mode === "both" || mode === "public" ? mode : "undeclared";
}

/**
 * SSRF gate for agent-controlled registration URIs. The URL parser
 * already normalizes hex/decimal/octal IPv4 forms to dotted quad, so
 * the range checks below see the real address. Public http/https
 * hosts only (live mainnet agents host files on plain http/IP):
 * no localhost/private-use suffixes, no single-label or numeric-TLD
 * names, no IPv6 literals. Residual: a public name can still resolve
 * to a private address (DNS rebinding); Workers fetch offers no
 * resolve-time pinning, so fetches stay byte-capped, per-hop
 * revalidated, and credential-free.
 */
export function isPublicHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host || host.length > 253 || host.includes("_")) return false;
  if (host.includes(":")) return false; // IPv6 literals: not fetched (SSRF surface)
  const ip = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ip) {
    const [a, b, c] = [Number(ip[1]), Number(ip[2]), Number(ip[3])];
    if ([a, b, c, Number(ip[4])].some((o) => o > 255)) return false;
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && (b === 168 || b === 0)) return false;
    if (a === 169 && b === 254) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    if (a === 192 && b === 88 && c === 99) return false; // 6to4 relay anycast, deprecated
    if ((a === 192 && b === 0 && c === 2) || (a === 198 && b === 51 && c === 100)
      || (a === 203 && b === 0 && c === 113)) return false; // TEST-NET documentation ranges
    return true;
  }
  const labels = host.split(".");
  if (labels.length < 2) return false;
  if (labels.some((l) => !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) return false;
  if (/^\d+$/.test(labels[labels.length - 1])) return false;
  const blocked = [".localhost", ".local", ".internal", ".home.arpa", ".invalid", ".test", ".example", ".onion"];
  return host !== "localhost" && !blocked.some((s) => host.endsWith(s));
}

export function isFetchable(url: URL): boolean {
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  if (url.username || url.password) return false; // credentials never leave in a fetched URI
  // Agent files live on 80/443 or a high port; well-known service
  // ports below 1024 are never a registration file.
  const port = url.port === "" ? (url.protocol === "https:" ? 443 : 80) : Number(url.port);
  if (!Number.isInteger(port) || (port < 1024 && port !== 80 && port !== 443)) return false;
  // Known infrastructure service ports are never a registration file.
  if ([2375, 2376, 4243, 3306, 5432, 5984, 6379, 9200, 9300, 11211, 27017].includes(port)) return false;
  return isPublicHost(url.hostname);
}

export interface RegistrationResult {
  file: Record<string, unknown> | null;
  status: FileStatus;
}

function parseJsonBytes(bytes: Uint8Array): RegistrationResult {
  if (bytes.length > FILE_MAX_BYTES) return { file: null, status: "invalid_json" };
  try {
    const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? { file: parsed as Record<string, unknown>, status: "ok" }
      : { file: null, status: "invalid_json" };
  } catch {
    return { file: null, status: "invalid_json" };
  }
}

async function fetchBounded(url: URL, fetchImpl: typeof fetch = defaultFetch): Promise<RegistrationResult> {
  let current = url;
  for (let hop = 0; hop <= 3; hop++) {
    if (!isFetchable(current)) return { file: null, status: "unsupported_scheme" };
    let res: Response;
    try {
      res = await fetchImpl(current, {
        headers: { accept: "application/json" },
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(FILE_TIMEOUT_MS),
        redirect: "manual",
      });
    } catch {
      return { file: null, status: "unreachable" };
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      await res.body?.cancel().catch(() => {});
      if (!loc || loc.length > AGENT_LIMITS.uriMaxChars || hop === 3) return { file: null, status: "unreachable" };
      try { current = new URL(loc, current); } catch { return { file: null, status: "unreachable" }; }
      continue; // revalidated at the top of the loop (SSRF guard per hop)
    }
    if (!res.ok) { await res.body?.cancel().catch(() => {}); return { file: null, status: "unreachable" }; }
    let buf: Uint8Array | null;
    try {
      buf = await readBoundedBytes(res, FILE_MAX_BYTES);
    } catch {
      return { file: null, status: "unreachable" };
    }
    return buf ? parseJsonBytes(buf) : { file: null, status: "invalid_json" };
  }
  return { file: null, status: "unreachable" };
}

/**
 * Resolve a token URI to its registration file. Live registry reality
 * (verified 2026-12-21): most Sepolia URIs are example.com placeholders
 * or empty, a few are data: JSON or fake ipfs:// names, and the real
 * mainnet hosts are plain http/IP. Each case gets an honest status
 * instead of one generic "not readable".
 */
export async function registrationFile(
  uri: string, fetchImpl: typeof fetch = defaultFetch,
): Promise<RegistrationResult> {
  const trimmed = typeof uri === "string" ? uri.trim() : "";
  if (!trimmed) return { file: null, status: "empty_uri" };
  // A data: URI carries the file inline (bounded by the decode cap);
  // every fetched URI fits the on-chain ByteArray bound.
  if (trimmed.length > (trimmed.startsWith("data:") ? FILE_MAX_BYTES * 2 + 64 : AGENT_LIMITS.uriMaxChars)) {
    return { file: null, status: trimmed.startsWith("data:") ? "invalid_json" : "unsupported_scheme" };
  }
  if (trimmed.startsWith("data:")) {
    const m = trimmed.match(/^data:application\/json(;base64)?,([\s\S]*)$/);
    if (!m || m[2].length > FILE_MAX_BYTES * 2) return { file: null, status: "invalid_json" };
    try {
      const text = m[1] ? atob(m[2]) : decodeURIComponent(m[2]);
      return parseJsonBytes(new TextEncoder().encode(text));
    } catch {
      // Raw (non percent-encoded) JSON after the comma.
      return parseJsonBytes(new TextEncoder().encode(m[2]));
    }
  }
  if (trimmed.startsWith("ipfs://")) {
    const rest = trimmed.slice("ipfs://".length).replace(/^ipfs\//, "");
    const [cid, ...path] = rest.split("/");
    const validCid = /^Qm[1-9A-HJ-NP-Za-km-z]{44}$/.test(cid) || /^ba[a-z2-7]{30,110}$/.test(cid);
    if (!validCid || path.length > 8
      || path.some((seg) => seg.length > 128 || seg === "." || seg === ".." || !/^[A-Za-z0-9._~-]+$/.test(seg))) {
      return { file: null, status: "invalid_ipfs" };
    }
    return fetchBounded(new URL(`https://ipfs.io/ipfs/${rest}`), fetchImpl);
  }
  let url: URL;
  try { url = new URL(trimmed); } catch { return { file: null, status: "unsupported_scheme" }; }
  if (url.hostname === "example.com" || url.hostname.endsWith(".example.com")) {
    return { file: null, status: "placeholder_uri" };
  }
  if (!isFetchable(url)) return { file: null, status: "unsupported_scheme" };
  // A Worker cannot fetch itself (same-script subrequest loop on both
  // the canonical domain and workers.dev). Our own registration file
  // is generated by this same code, so serve it directly: identical
  // content to what the public URL returns to everyone else.
  if ((url.hostname === "ownerz.naiamstudio.com" || url.hostname === "ownerz-mcp.naiam-founders.workers.dev")
    && url.pathname === "/.well-known/agent-registration.json") {
    return { file: ownerzRegistrationFile("https://ownerz.naiamstudio.com"), status: "ok" };
  }
  return fetchBounded(url, fetchImpl);
}

export const FILE_STATUS_TEXT: Record<FileStatus, string> = {
  ok: "",
  empty_uri: "Registered without a token URI, so there is no registration file to read.",
  placeholder_uri: "Token URI is an example.com placeholder; no real registration file behind it.",
  invalid_ipfs: "Token URI is ipfs:// but not a valid content ID, so nothing can be fetched.",
  unsupported_scheme: "Token URI uses a scheme the explorer does not fetch.",
  unreachable: "Registration file host did not respond.",
  invalid_json: "Registration file was reachable but is not valid JSON.",
};

/** Encode a short string as a Cairo ByteArray calldata tail. */
export function encodeByteArray(text: string): string[] {
  if (typeof text !== "string" || text.length > 1_024) throw new RangeError("ByteArray text exceeds the explorer bound");
  const bytes = new TextEncoder().encode(text);
  const words: string[] = [];
  let i = 0;
  while (bytes.length - i >= 31) {
    let v = 0n;
    for (let j = 0; j < 31; j++) v = (v << 8n) | BigInt(bytes[i + j]);
    words.push("0x" + v.toString(16));
    i += 31;
  }
  let pending = 0n;
  for (let j = i; j < bytes.length; j++) pending = (pending << 8n) | BigInt(bytes[j]);
  return ["0x" + words.length.toString(16), ...words, "0x" + pending.toString(16), "0x" + (bytes.length - i).toString(16)];
}

function boundedString(v: unknown, max: number): string | null {
  return typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
}

function validAddress(felts: string[] | null): string | null {
  const v = felts?.[0];
  return v && FELT_RE.test(v) && BigInt(v) !== 0n ? v : null;
}

function agentCalls(id: number) {
  const cd = [felt(id), "0x0"];
  return [
    { selector: SEL.tokenUri, calldata: cd },
    { selector: SEL.ownerOf, calldata: cd },
    { selector: SEL.agentWallet, calldata: cd },
    { selector: SEL.metadata, calldata: [...cd, ...encodeByteArray("name")] },
    { selector: SEL.metadata, calldata: [...cd, ...encodeByteArray("description")] },
  ];
}

async function buildAgentCard(network: AgentNetwork, id: number, reads: (string[] | null)[], fetchImpl: typeof fetch): Promise<AgentCard> {
  const [uriFelts, ownerFelts, walletFelts, nameFelts, descFelts] = reads;
  const uri = decodeByteArray(uriFelts);
  const { file, status } = await registrationFile(uri, fetchImpl);
  const services = Array.isArray(file?.services)
    ? file.services.slice(0, 6)
      .map((s) => boundedString(typeof s === "string" ? s : (s as { name?: unknown } | null)?.name, 40))
      .filter((s): s is string => !!s)
    : [];
  const wallet = validAddress(walletFelts);
  const owner = validAddress(ownerFelts);
  return {
    id,
    owner,
    agentWallet: wallet,
    uri,
    name: boundedString(file?.name, 80) ?? boundedString(decodeByteArray(nameFelts), 80),
    description: boundedString(file?.description, 240) ?? boundedString(decodeByteArray(descFelts), 240),
    services,
    paymentMode: paymentModeFromFile(file),
    fileStatus: status,
    explorerLinks: {
      registry: starknetContractExplorerLinks(network, AGENT_REGISTRIES[network].identity),
      owner: starknetContractExplorerLinks(network, owner),
      agentWallet: starknetContractExplorerLinks(network, wallet),
    },
  };
}

async function agentCard(network: AgentNetwork, id: number, fetchImpl: typeof fetch = defaultFetch): Promise<AgentCard> {
  return buildAgentCard(network, id, await rpcBatch(network, agentCalls(id), fetchImpl), fetchImpl);
}

function parseTotal(totalFelts: string[] | null): number | null {
  if (!totalFelts?.length || !FELT_RE.test(totalFelts[0])) return null;
  const total = BigInt(totalFelts[0]);
  return total <= BigInt(AGENT_LIMITS.maxTotal) ? Number(total) : null;
}

export async function listAgents(
  networkInput: AgentNetwork, page: number, fetchImpl: typeof fetch = defaultFetch,
): Promise<AgentsPage> {
  const network = normalizeNetwork(networkInput);
  const safePage = Number.isFinite(page) ? Math.min(Math.max(1, Math.floor(page)), 10_000) : 1;
  const key = `${network}:${safePage}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
  const parsedTotal = parseTotal(await rpcCall(network, SEL.totalAgents, [], fetchImpl));
  if (parsedTotal === null && hit && Date.now() - hit.at < STALE_CACHE_MS) return hit.value;
  const total = parsedTotal ?? 0;
  // Agent ids start at 1; newest first.
  const start = total - (safePage - 1) * AGENTS_PAGE_SIZE;
  const ids: number[] = [];
  for (let id = start; id >= 1 && ids.length < AGENTS_PAGE_SIZE; id--) ids.push(id);
  // One batched RPC fetch per chunk of agents, not one parallel
  // request per agent: parallel bursts get rate-limited on shared
  // Worker egress and previously surfaced as an empty registry.
  const calls = ids.flatMap((id) => agentCalls(id));
  const reads: (string[] | null)[] = [];
  for (let i = 0; i < calls.length; i += 20) {
    reads.push(...await rpcBatch(network, calls.slice(i, i + 20), fetchImpl));
  }
  const agents: AgentCard[] = [];
  for (let i = 0; i < ids.length; i += 4) {
    agents.push(...await Promise.all(ids.slice(i, i + 4).map((id, j) =>
      buildAgentCard(network, id, reads.slice((i + j) * 5, (i + j) * 5 + 5), fetchImpl))));
  }
  const value: AgentsPage = {
    network, total, page: safePage, pageSize: AGENTS_PAGE_SIZE, agents,
    registry: AGENT_REGISTRIES[network].identity,
    registryExplorerLinks: starknetContractExplorerLinks(network, AGENT_REGISTRIES[network].identity),
    fetchedAt: new Date().toISOString(),
    ...(parsedTotal === null ? { rpcDiagnostics: rpcDiagnostics.get(network) ?? [] } : {}),
  };
  // A failed/corrupt total read is not cached: the next request retries
  // instead of serving an empty registry for the whole TTL.
  if (parsedTotal !== null) {
    if (cache.size >= 64) cache.delete(cache.keys().next().value as string);
    cache.set(key, { at: Date.now(), value });
  }
  return value;
}

export async function agentDetail(
  networkInput: AgentNetwork, id: number, fetchImpl: typeof fetch = defaultFetch,
): Promise<AgentCard | null> {
  if (!Number.isInteger(id) || id < 1 || id > AGENT_LIMITS.maxId) return null;
  const network = normalizeNetwork(networkInput);
  const total = parseTotal(await rpcCall(network, SEL.totalAgents, [], fetchImpl));
  if (total === null || id > total) return null;
  return agentCard(network, id, fetchImpl);
}

/**
 * Minimal A2A JSON-RPC endpoint (message/send only, bounded).
 * Discovery skill is public and read-only: it answers with the live
 * registry listing from the explorer API. Paid tools stay on MCP
 * with quote-before-charge; this endpoint never charges or signs.
 */
export async function a2aMessageSend(body: unknown, origin: string, fetchImpl: typeof fetch = defaultFetch): Promise<Record<string, unknown>> {
  const req = (body && typeof body === "object" && !Array.isArray(body)) ? body as Record<string, unknown> : {};
  const id = typeof req.id === "string" || typeof req.id === "number" ? req.id : null;
  const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });
  if (req.jsonrpc !== "2.0" || typeof req.method !== "string") return fail(-32600, "Invalid JSON-RPC request");
  if (req.method !== "message/send") return fail(-32601, `Method not supported: ${String(req.method).slice(0, 40)}. Supported: message/send. Paid tools run over MCP at ${origin}/mcp`);
  const params = (req.params && typeof req.params === "object") ? req.params as Record<string, unknown> : {};
  const message = (params.message && typeof params.message === "object") ? params.message as Record<string, unknown> : {};
  const parts = Array.isArray(message.parts) ? message.parts.slice(0, 8) : [];
  const text = parts.map((p) => {
    const part = p as { kind?: unknown; text?: unknown };
    return part?.kind === "text" && typeof part.text === "string" ? part.text.slice(0, 2_000) : "";
  }).join(" ").trim();
  if (!text) return fail(-32602, "message.parts must include a text part (max 2000 chars)");
  const network: AgentNetwork = /mainnet/i.test(text) ? "mainnet" : "sepolia";
  const page = await listAgents(network, 1, fetchImpl);
  const lines = page.agents.slice(0, AGENTS_PAGE_SIZE).map((a) =>
    `#${a.id} ${a.name ?? `Agent #${a.id}`} — payment: ${a.paymentMode}${a.services.length ? ` — services: ${a.services.join(", ")}` : ""}`);
  const reply = [
    `${page.total} ERC-8004 agents registered on Starknet ${network === "mainnet" ? "Mainnet" : "Sepolia"} (registry ${page.registry}). Newest ${lines.length}:`,
    ...lines,
    `Registry on Voyager: ${starknetContractExplorerLinks(network, page.registry)[0]?.url ?? page.registry}`,
    `Full explorer: ${origin}/agents?network=${network} · JSON: ${origin}/api/agents?network=${network}`,
    `Ownerz tools run over MCP at ${origin}/mcp with quote-before-charge; credits can be bought publicly or privately via STRK20 (both).`,
  ].join("\n");
  const taskId = typeof message.messageId === "string" && message.messageId.length <= 128 ? message.messageId : "ownerz-a2a-discovery";
  return {
    jsonrpc: "2.0", id,
    result: {
      kind: "task", id: taskId, contextId: taskId,
      status: { state: "completed", timestamp: new Date().toISOString() },
      artifacts: [{ artifactId: "agents", name: `Starknet ${network} agents`, parts: [{ kind: "text", text: reply }] }],
      history: [{ role: "agent", kind: "message", messageId: `${taskId}-reply`, parts: [{ kind: "text", text: reply }] }],
    },
  };
}

function esc(v: string): string {
  return String(v ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function modeBadge(mode: PaymentMode): [string, string] {
  return MODE_BADGE[mode] ?? MODE_BADGE.undeclared;
}

function statusText(status: FileStatus): string {
  return FILE_STATUS_TEXT[status] ?? FILE_STATUS_TEXT.unreachable;
}

function safeId(id: number): number {
  return Number.isInteger(id) && id >= 1 && id <= AGENT_LIMITS.maxId ? id : 0;
}

const MODE_BADGE: Record<PaymentMode, [string, string]> = {
  private: ["Strict STRK20", "mode-private"],
  both: ["STRK20 + public", "mode-both"],
  public: ["Public only", "mode-public"],
  undeclared: ["Payment not declared", "mode-none"],
};

function shortAddr(a: string | null): string {
  return a ? `${a.slice(0, 10)}…${a.slice(-6)}` : "—";
}

function explorerLinksHtml(links: ExplorerLink[] | undefined, label = ""): string {
  if (!links?.length) return "";
  return links.map((l) => `<a class="agent-link" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${label ? `${label} on ` : ""}${esc(l.name)} ↗</a>`).join(" · ");
}

function registryPanelHtml(): string {
  const row = (network: AgentNetwork) => {
    const reg = AGENT_REGISTRIES[network];
    return `<div class="stat"><b>${network === "mainnet" ? "Mainnet" : "Sepolia"}</b><span>Cairo ERC-8004 IdentityRegistry</span><br><code>${esc(reg.identity)}</code><br>${explorerLinksHtml(starknetContractExplorerLinks(network, reg.identity), "Registry")}</div>`;
  };
  return `<section class="detail"><div class="eyebrow">// Starknet Cairo · ERC-8004 · onchain</div>
<h2>Agents are registered onchain in Cairo.</h2>
<p>Yes: this explorer reads the Starknet Cairo ERC-8004 IdentityRegistry directly via RPC. Verify the registry contract itself on Voyager or Starkscan:</p>
<div class="stats">${row("mainnet")}${row("sepolia")}</div></section>`;
}

function butterflyPanelHtml(): string {
  const rows = OWNERZ_AGENT.registrations.map((r) => `<div class="stat"><b>${r.network === "mainnet" ? "Mainnet" : "Sepolia"} #${r.agentId}</b><span>Ownerz Butterfly</span><br>${explorerLinksHtml(starknetContractExplorerLinks(r.network, r.registry), "Registry")}<br>${explorerLinksHtml(starknetTxExplorerLinks(r.network, r.registrationTx), "Registration tx")}${r.metadataTx ? `<br>${explorerLinksHtml(starknetTxExplorerLinks(r.network, r.metadataTx), "Name metadata tx")}` : ""}<br><a class="agent-link" href="/agents?network=${r.network}&id=${r.agentId}">View agent #${r.agentId} →</a></div>`).join("");
  return `<section class="detail"><div class="eyebrow">// Ownerz agent · registered onchain</div>
<h2>Ownerz Butterfly <span class="badge mode-both">STRK20 + public</span> <span class="badge mode-private">Mainnet #8</span> <span class="badge mode-private">Sepolia #209</span></h2>
<p>Our own agent, registered in the Starknet Cairo ERC-8004 IdentityRegistry on mainnet and Sepolia, with a live registration file, MCP and A2A endpoints.</p>
<div class="stats">${rows}</div>
<div class="services"><span>Private tools (MCP)</span><span>OCR</span><span>Redact PII</span><span>Clean metadata</span><span>Private channels</span><span>Payment links</span><span>Private agent (Lumo)</span><span>Translate (Proton)</span></div>
<p class="note">Registration file: <a class="agent-link" href="/.well-known/agent-registration.json">/.well-known/agent-registration.json</a> · A2A card: <a class="agent-link" href="/.well-known/agent-card.json">/.well-known/agent-card.json</a></p></section>`;
}

function cardHtml(a: AgentCard, network: AgentNetwork): string {
  const [label, cls] = modeBadge(a.paymentMode);
  const id = safeId(a.id);
  const services = (Array.isArray(a.services) ? a.services : []).slice(0, 6);
  return `<article class="agent-card">
    <div class="agent-top"><span class="agent-id">#${id}</span><span class="badge ${cls}">${label}</span></div>
    <h3>${esc((a.name ?? `Agent #${id}`).slice(0, 80))}</h3>
    <p>${esc((a.description ?? statusText(a.fileStatus)).slice(0, 240))}</p>
    ${services.length ? `<div class="services">${services.map((s) => `<span>${esc(String(s).slice(0, 40))}</span>`).join("")}</div>` : ""}
    <div class="agent-meta"><span>Owner <code>${esc(shortAddr(a.owner))}</code></span><span>Wallet <code>${esc(shortAddr(a.agentWallet))}</code></span></div>
    <div>${explorerLinksHtml(a.explorerLinks?.owner, "Owner")}${a.explorerLinks?.agentWallet?.length ? ` · ${explorerLinksHtml(a.explorerLinks.agentWallet, "Wallet")}` : ""}</div>
    <a class="agent-link" href="/agents?network=${network}&id=${id}">View agent →</a>
  </article>`;
}

export function agentsPage(data: AgentsPage, origin: string, detail?: AgentCard | null): string {
  const network = normalizeNetwork(data.network);
  const total = Number.isInteger(data.total) && data.total >= 0
    ? Math.min(data.total, AGENT_LIMITS.maxTotal) : 0;
  const page = Number.isInteger(data.page) && data.page >= 1 ? Math.min(data.page, 10_000) : 1;
  const agents = (Array.isArray(data.agents) ? data.agents : []).slice(0, AGENTS_PAGE_SIZE);
  const pages = Math.max(1, Math.ceil(total / AGENTS_PAGE_SIZE));
  const netTab = (n: AgentNetwork, label: string) =>
    `<a class="net-tab${n === network ? " on" : ""}" href="/agents?network=${n}">${label}</a>`;
  const detailHtml = detail ? `<section class="detail">
      <a class="agent-link" href="/agents?network=${network}">← All agents</a>
      <h2>${esc((detail.name ?? `Agent #${safeId(detail.id)}`).slice(0, 80))} <span class="badge ${modeBadge(detail.paymentMode)[1]}">${modeBadge(detail.paymentMode)[0]}</span></h2>
      <p>${esc((detail.description ?? statusText(detail.fileStatus)).slice(0, 240))}</p>
      <dl>
        <dt>Agent ID</dt><dd>#${safeId(detail.id)} · ${AGENT_REGISTRIES[network].label}</dd>
        <dt>Registry</dt><dd><code>${esc(AGENT_REGISTRIES[network].identity)}</code><br>${explorerLinksHtml(detail.explorerLinks?.registry, "Registry")}</dd>
        <dt>Owner</dt><dd><code>${esc((detail.owner ?? "—").slice(0, 80))}</code><br>${explorerLinksHtml(detail.explorerLinks?.owner, "Owner")}</dd>
        <dt>Agent wallet</dt><dd><code>${esc((detail.agentWallet ?? "not set").slice(0, 80))}</code><br>${explorerLinksHtml(detail.explorerLinks?.agentWallet, "Wallet")}</dd>
        <dt>Registration URI</dt><dd><code>${esc((detail.uri || "—").slice(0, AGENT_LIMITS.uriMaxChars))}</code></dd>
        <dt>Services</dt><dd>${Array.isArray(detail.services) && detail.services.length ? esc(detail.services.slice(0, 6).map((s) => String(s).slice(0, 40)).join(", ")) : "—"}</dd>
        <dt>Payment mode</dt><dd>${modeBadge(detail.paymentMode)[0]}${detail.paymentMode === "undeclared" ? " (no io.ownerz.payment extension in the registration file)" : ""}</dd>
      </dl>
    </section>` : "";
  return `<!doctype html><html lang="en"><head>${siteHeadHtml({ page: "Starknet Agents", description: "Read-only ERC-8004 agent explorer for Starknet, by Ownerz. Strict STRK20, both, or public payment modes.", origin, path: "/agents" })}
<style>
*{box-sizing:border-box}body{margin:0;font-family:Inter,system-ui,sans-serif;color:#eef3ff;background:#02040a url("/assets/ownerz_cosmic_background.png?v=0.32.25") center/cover fixed}
.wrap{max-width:1120px;margin:0 auto;padding:18px 18px 64px}
${NAVBAR_CSS}
.hero{padding:44px 4px 10px}.eyebrow{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.22em;color:#99b0ff;text-transform:uppercase}
h1{font-family:Orbitron,Inter,sans-serif;font-size:clamp(30px,6vw,54px);margin:10px 0 8px;line-height:1.05}
.hero p{color:#a9b6d9;max-width:720px;line-height:1.6}
.net-tabs{display:flex;gap:8px;margin:22px 0}.net-tab{padding:9px 16px;border-radius:2px;border:1px solid rgba(112,145,255,.4);color:#d2ddf7;text-decoration:none;font-family:"IBM Plex Mono",monospace;font-size:12px}
.net-tab.on{background:linear-gradient(145deg,rgba(112,145,255,.3),rgba(112,145,255,.3));color:#fff;border-color:rgba(112,145,255,.6)}
.stats{display:flex;gap:12px;flex-wrap:wrap;margin:0 0 20px}.stat{border:1px solid rgba(112,145,255,.3);border-radius:2px;padding:12px 18px;background:rgba(10,16,48,.55)}
.stat b{font-size:22px;display:block}.stat span{color:#a9b6d9;font-size:12px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px}
.agent-card{border:1px solid rgba(112,145,255,.3);border-radius:2px;padding:18px;background:linear-gradient(160deg,rgba(5,8,18,.72),rgba(2,4,10,.72));min-width:0}
.agent-top{display:flex;justify-content:space-between;align-items:center;gap:8px}
.agent-id{font-family:"IBM Plex Mono",monospace;color:#99b0ff;font-size:12px}
.badge{font-family:"IBM Plex Mono",monospace;font-size:10px;letter-spacing:.08em;text-transform:uppercase;padding:5px 10px;border-radius:2px;border:1px solid}
.mode-private{color:#99b0ff;border-color:rgba(112,145,255,.7);background:rgba(112,145,255,.14)}
.mode-both{color:#99b0ff;border-color:rgba(150,110,255,.7);background:rgba(112,145,255,.16)}
.mode-public{color:#ffd98a;border-color:rgba(255,190,80,.6);background:rgba(255,190,80,.1)}
.mode-none{color:#7180a2;border-color:rgba(147,163,207,.45)}
.agent-card h3{margin:12px 0 6px;font-size:17px;overflow-wrap:anywhere}
.agent-card p{color:#a9b6d9;font-size:13.5px;line-height:1.55;margin:0 0 12px;overflow-wrap:anywhere}
.services{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px}.services span{font-size:11px;padding:4px 9px;border-radius:2px;background:rgba(112,145,255,.12);color:#eef3ff}
.agent-meta{display:flex;justify-content:space-between;gap:10px;font-size:11.5px;color:#7180a2;border-top:1px solid rgba(112,145,255,.16);padding-top:10px}
.agent-link{color:#99b0ff;text-decoration:none;font-size:13px;font-weight:600;display:inline-block;margin-top:12px}
.pager{display:flex;gap:10px;align-items:center;justify-content:center;margin:28px 0;color:#a9b6d9;font-size:13px}
.pager a{padding:9px 16px;border-radius:2px;border:1px solid rgba(112,145,255,.4);color:#fff;text-decoration:none}
.detail{border:1px solid rgba(112,145,255,.45);border-radius:2px;padding:22px;background:rgba(8,14,44,.78);margin-bottom:22px}
.detail dl{display:grid;grid-template-columns:170px 1fr;gap:8px 16px;font-size:13.5px}
.detail dt{color:#7180a2}.detail dd{margin:0;overflow-wrap:anywhere}
.note{color:#7180a2;font-size:12.5px;line-height:1.6;max-width:760px}
@media(max-width:640px){.detail dl{grid-template-columns:1fr}.grid{grid-template-columns:1fr}}
</style></head><body><div class="wrap">
${navbarHtml("/agents")}
<section class="hero"><div class="eyebrow">// Starknet Cairo · ERC-8004 IdentityRegistry · onchain</div>
<h1>Private agents,<br>discoverable.</h1>
<p>Yes, agents here are registered onchain: the Cairo ERC-8004 IdentityRegistry on Starknet mainnet and Sepolia, read directly via RPC and verifiable on Voyager/Starkscan below. Every agent declares how it gets paid:
<b style="color:#99b0ff">strict STRK20</b> (private pool only), <b style="color:#99b0ff">both</b>, or public.
ERC-8004 defines identity, not payments — the mode lives in the registration file and is enforced by the agent's endpoint.</p></section>
<div class="net-tabs">${netTab("sepolia", "Sepolia")}${netTab("mainnet", "Mainnet")}</div>
<div class="stats"><div class="stat"><b>${total}</b><span>agents registered · ${AGENT_REGISTRIES[network].label}</span></div>
<div class="stat"><b>${page} / ${pages}</b><span>page · ${AGENTS_PAGE_SIZE} per page, newest first</span></div></div>
${registryPanelHtml()}
${detailHtml}
${butterflyPanelHtml()}
<div class="grid">${agents.map((a) => cardHtml(a, network)).join("") || "<p>No agents readable right now. The registry RPC may be unavailable; nothing was charged or changed.</p>"}</div>
<nav class="pager">${page > 1 ? `<a href="/agents?network=${network}&page=${page - 1}">← Newer</a>` : ""}<span>Page ${page} of ${pages}</span>${page < pages ? `<a href="/agents?network=${network}&page=${page + 1}">Older →</a>` : ""}</nav>
<p class="note">Read-only explorer. IdentityRegistry <code>${esc(String(data.registry ?? "").slice(0, 80))}</code> ${explorerLinksHtml(data.registryExplorerLinks, "Registry")} read via public RPC at ${esc(String(data.fetchedAt ?? "").slice(0, 40))}.
Reputation is not shown as a trust signal: it is Sybil-farmable today. Strict STRK20 hides the payer inside the pool;
amount, timing and payout edge stay public. No registration or payment happens on this page.</p>
${footerHtml()}</div></body></html>`;
}
