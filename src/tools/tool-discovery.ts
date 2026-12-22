// tool_discovery: ERC-8257-equivalent tool search as a catalog tool,
// same engine as /tools and /api/tools. Free, read-only, bounded.
// Ownerz tools are registered in the Ownerz Starknet Cairo registry
// on Sepolia; mainnet registry deployment is deferred on budget.
import { searchToolManifests } from "../tool-discovery-core";
import { listExternalTools } from "../external-tools";
import type { ToolModule } from "./types";

export const toolDiscoveryTool: ToolModule = {
  manifest: {
    id: "tool_discovery", family: "agents", title: "Discover agent tools",
    description: "Search agent tools: Ownerz tools ERC-8257-style (manifest, endpoint, price, privacy) and, with source=external, third-party tools from the live ERC-8257 EVM registry on Base/Ethereum, explicitly NOT verified by Ownerz, not STRK20 and not payable here or with Ownerz credits (discovery only). Ownerz tools registered on Starknet Sepolia Cairo registry; mainnet deferred on budget. Free with daily caps. Explorer: /tools.",
    taskKeywords: ["tool", "discovery", "erc-8257", "8257", "registry", "search", "manifest", "catalog", "explorer", "starknet"],
    baseCredits: 0, variableUnit: "call", variableCredits: 0,
    execution: "hosted", availability: "live",
    privacyLevel: "processor", contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry", transport: "hybrid_tls_where_negotiated",
    provider: "ownerz",
    input: {
      query: "Task keywords, e.g. ocr or redact (max 512 chars)",
      family: "Optional family filter: documents, media, security, agents, private-brain, account",
      price: "Optional: free or paid (Ownerz tools)",
      source: "Optional: ownerz (default), external (ERC-8257 EVM registry on Base/Ethereum, not verified by Ownerz, not STRK20, not payable here), or all",
      chain: "Optional external chain: base (default) or ethereum",
      page: "Page, 1-10000",
    },
    output: {
      total: "Tools matching the search",
      tools: "Bounded page with manifestUrl, endpoint, priceLabel, access, registrationStatus",
      registrationStatus: "registered_starknet_sepolia_mainnet_deferred_budget",
    },
  },
  async run(input) {
    // Dynamic import avoids a registry <-> tool module cycle.
    const origin = "https://ownerz.naiamstudio.com";
    const source = String(input.source ?? "ownerz");
    if (source === "external") {
      return listExternalTools(origin, {
        query: String(input.query ?? ""), chain: String(input.chain ?? "base"),
        page: Number(input.page ?? 1), limit: 12,
      });
    }
    const { TOOLS } = await import("./registry");
    const ownerz = searchToolManifests(TOOLS, origin, {
      query: String(input.query ?? ""), family: String(input.family ?? ""),
      price: String(input.price ?? ""), page: Number(input.page ?? 1), limit: 24,
    });
    if (source === "all") {
      const external = await listExternalTools(origin, {
        query: String(input.query ?? ""), chain: String(input.chain ?? "base"),
        page: Number(input.page ?? 1), limit: 12,
      });
      return { source: "all", ownerz, external };
    }
    return ownerz;
  },
};
