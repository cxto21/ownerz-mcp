// Tool discovery core: ERC-8257-equivalent search over Ownerz tool
// manifests. Honest scope: ERC-8257 is an EVM draft; no Starknet
// ERC-8257 registry was found as of 2026-12-21, so nothing here is
// registered onchain. This is the discovery/search layer over the
// same manifests served at /.well-known/ai-tool/<slug>.json, ready
// to anchor to a Starknet registry if one appears.
import type { ToolManifest } from "./tools/types";

export const TOOL_DISCOVERY_STANDARD = {
  standard: "ERC-8257-style tool manifests (EVM draft, eips.ethereum.org/EIPS/eip-8257)",
  starknetRegistry: "none_found_as_of_2026-12-21",
  registrationStatus: "not_registered_onchain",
  note: "Ownerz tools are not registered onchain yet: ERC-8257 is an EVM standard, no Starknet registry exists, and Ownerz has not registered in the EVM registry (Base/Ethereum, testnet on Base Sepolia) because the immutable EVM creator wallet, image approval, and pricing model are still owner decisions. External tools listed separately are third-party and not verified by Ownerz. No x402 settlement is live; Ownerz access is prepaid credits (bought publicly or privately via STRK20 on Sepolia or mainnet — mainnet private opens after the escrow owner authorizes the helper on-chain, set_helper; mainnet caps USD 10 per intent, USD 20 per account per day, USD 200 global per day) or free/local as labeled per tool.",
} as const;

export interface ToolDiscoveryQuery {
  query?: string;
  family?: string;
  execution?: string;
  price?: string; // free | paid
  page?: number;
  limit?: number;
}

export interface ToolDiscoveryEntry {
  id: string;
  slug: string;
  title: string;
  description: string;
  family: string;
  execution: string;
  availability: string;
  priceLabel: string;
  baseCredits: number;
  variableCredits: number;
  variableUnit: string;
  privacyLevel: string;
  provider: string;
  manifestUrl: string;
  endpoint: string;
  appUrl: string;
  access: string;
  registrationStatus: string;
  marginal_cost: string | null;
  networks: string[];
  mainnet_only_modes: string[];
  cost_note: string | null;
  keywords: string[];
}

const MAX_QUERY = 512;
const MAX_LIMIT = 50;

export function toolEntry(tool: ToolManifest, origin: string): ToolDiscoveryEntry {
  const slug = tool.id.replaceAll("_", "-");
  const local = tool.execution === "local";
  return {
    id: tool.id, slug, title: tool.title,
    description: tool.description.slice(0, 512),
    family: tool.family, execution: tool.execution ?? "hosted",
    availability: tool.availability ?? "live",
    priceLabel: tool.priceLabel ?? (tool.baseCredits === 0 ? "Free ($0)" : `${tool.baseCredits} credits`),
    baseCredits: tool.baseCredits, variableCredits: tool.variableCredits,
    variableUnit: tool.variableUnit, privacyLevel: tool.privacyLevel,
    provider: tool.provider,
    manifestUrl: `${origin}/.well-known/ai-tool/${slug}.json`,
    endpoint: local ? "local://ownerz-private-brain" : `${origin}/api/tools/${tool.id}`,
    appUrl: `${origin}/app?tool=${tool.id}`,
    access: local ? "local, bring your own vault" : tool.networks?.length === 1 && tool.networks[0] === "starknet-mainnet" ? "mainnet only, prepaid mainnet credits (top up on mainnet; trial credits are Sepolia-only)" : tool.mainnet_only_modes?.length ? "own Lumo key on Sepolia or mainnet, or Ownerz-key mainnet credits when configured" : tool.baseCredits === 0 ? "free, daily caps" : "prepaid credits, quote before charge",
    registrationStatus: TOOL_DISCOVERY_STANDARD.registrationStatus,
    marginal_cost: tool.marginal_cost ?? null,
    networks: tool.networks ?? [],
    mainnet_only_modes: tool.mainnet_only_modes ?? [],
    cost_note: tool.cost_note ?? null,
    keywords: tool.taskKeywords.slice(0, 16),
  };
}

export function searchToolManifests(tools: ToolManifest[], origin: string, q: ToolDiscoveryQuery = {}) {
  const query = String(q.query ?? "").slice(0, MAX_QUERY).toLowerCase();
  const terms = query.split(/[^a-z0-9]+/).filter(Boolean).slice(0, 32);
  const family = String(q.family ?? "").slice(0, 64);
  const execution = ["hosted", "local"].includes(String(q.execution)) ? String(q.execution) : "";
  const price = ["free", "paid"].includes(String(q.price)) ? String(q.price) : "";
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.floor(Number(q.limit ?? 24)) || 24));
  const page = Math.min(10_000, Math.max(1, Math.floor(Number(q.page ?? 1)) || 1));
  let scored = tools.map((tool) => {
    const hay = `${tool.id} ${tool.family} ${tool.title} ${tool.description} ${tool.taskKeywords.join(" ")}`.toLowerCase();
    return { tool, score: terms.reduce((s, t) => s + (hay.includes(t) ? 1 : 0), 0) };
  }).filter(({ tool, score }) =>
    (!terms.length || score > 0)
    && (!family || tool.family === family)
    && (!execution || (tool.execution ?? "hosted") === execution)
    && (!price || (price === "free" ? tool.baseCredits === 0 : tool.baseCredits > 0)));
  if (terms.length) scored.sort((a, b) => b.score - a.score || a.tool.id.localeCompare(b.tool.id));
  const total = scored.length;
  const start = (page - 1) * limit;
  return {
    ...TOOL_DISCOVERY_STANDARD,
    total, page, limit, pages: Math.max(1, Math.ceil(total / limit)),
    families: [...new Set(tools.map((t) => t.family))].sort(),
    explorer: `${origin}/tools`,
    tools: scored.slice(start, start + limit).map(({ tool }) => toolEntry(tool, origin)),
  };
}
