// tool_discovery: ERC-8257-equivalent tool search as a catalog tool,
// same engine as /tools and /api/tools. Free, read-only, bounded.
// Honest label: no Starknet ERC-8257 registry exists yet, so results
// are manifest discovery, never onchain registration.
import { searchToolManifests } from "../tool-discovery-core";
import type { ToolModule } from "./types";

export const toolDiscoveryTool: ToolModule = {
  manifest: {
    id: "tool_discovery", family: "agents", title: "Discover agent tools",
    description: "Search Ownerz agent tools ERC-8257-style: manifest URL, endpoint, price, access and privacy label per tool. No Starknet ERC-8257 registry exists yet, so tools are not registered onchain; this is manifest discovery, free with daily caps. Explorer: /tools.",
    taskKeywords: ["tool", "discovery", "erc-8257", "8257", "registry", "search", "manifest", "catalog", "explorer", "starknet"],
    baseCredits: 0, variableUnit: "call", variableCredits: 0,
    execution: "hosted", availability: "live",
    privacyLevel: "processor", contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry", transport: "hybrid_tls_where_negotiated",
    provider: "ownerz",
    input: {
      query: "Task keywords, e.g. ocr or redact (max 512 chars)",
      family: "Optional family filter: documents, media, security, agents, private-brain, account",
      price: "Optional: free or paid",
      page: "Page, 1-10000 (24 tools per page)",
    },
    output: {
      total: "Tools matching the search",
      tools: "Bounded page with manifestUrl, endpoint, priceLabel, access, registrationStatus",
      registrationStatus: "not_registered_onchain until a Starknet ERC-8257 registry exists",
    },
  },
  async run(input) {
    // Dynamic import avoids a registry <-> tool module cycle.
    const { TOOLS } = await import("./registry");
    return searchToolManifests(TOOLS, "https://ownerz.naiamstudio.com", {
      query: String(input.query ?? ""), family: String(input.family ?? ""),
      price: String(input.price ?? ""), page: Number(input.page ?? 1), limit: 24,
    });
  },
};
