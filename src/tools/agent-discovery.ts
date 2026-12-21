// agent_discovery: ERC-8004 Starknet agent discovery as a catalog
// tool, same engine as the /agents explorer and /api/agents. Free,
// read-only, bounded pagination; payment mode comes only from the
// agent's declared io.ownerz.payment extension, never guessed.
import { agentDetail, listAgents, type AgentNetwork } from "../agents-explorer";
import type { ToolModule } from "./types";

export const agentDiscoveryTool: ToolModule = {
  manifest: {
    id: "agent_discovery", family: "agents", title: "Discover Starknet agents",
    description: "Discover ERC-8004 agents registered on Starknet (Sepolia or mainnet): name, services, owner, agent wallet and declared payment mode (strict STRK20 private only, both, or public). Read-only registry reads through Ownerz; free with daily caps. Explorer: /agents.",
    taskKeywords: ["agent", "discovery", "erc-8004", "8004", "registry", "starknet", "a2a", "mcp", "strk20", "explorer"],
    baseCredits: 0, variableUnit: "call", variableCredits: 0,
    execution: "hosted", availability: "live",
    privacyLevel: "processor", contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry", transport: "hybrid_tls_where_negotiated",
    provider: "starknet-erc8004-registry",
    input: {
      network: "sepolia (default) or mainnet",
      page: "Page, 1-10000 (12 agents per page, newest first)",
      agent_id: "Optional single agent id to fetch instead of a page",
    },
    output: {
      total: "Agents registered on the network",
      agents: "Bounded page of agents with name, services and paymentMode",
      registry: "IdentityRegistry contract address read",
    },
  },
  async run(input) {
    const network: AgentNetwork = input.network === "mainnet" ? "mainnet" : "sepolia";
    const agentId = Number(input.agent_id ?? 0);
    if (Number.isInteger(agentId) && agentId > 0) {
      const agent = await agentDetail(network, agentId);
      return { network, agent, explorer: `/agents?network=${network}&id=${agentId}` };
    }
    const page = Math.min(10_000, Math.max(1, Math.floor(Number(input.page ?? 1)) || 1));
    const data = await listAgents(network, page);
    return { ...data, explorer: `/agents?network=${network}&page=${page}` };
  },
};
