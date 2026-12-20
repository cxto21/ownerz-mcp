import type { ToolManifest } from "./tools/registry";

export type { ToolManifest, ToolModule } from "./tools/registry";
export { TOOLS, TOOL_MODULES, findTool, searchTools, quoteCredits } from "./tools/registry";

export function erc8257Manifest(tool: ToolManifest, origin: string) {
  const slug = tool.id.replaceAll("_", "-");
  return {
    type: "https://ercs.ethereum.org/ERCS/erc-8257#tool-manifest-v1",
    name: `Ownerz ${tool.title}`,
    description: tool.description,
    endpoint: tool.execution === "local" ? "local://ownerz-private-brain" : `${origin}/api/tools/${tool.id}`,
    inputs: {
      type: "object",
      properties: Object.fromEntries(Object.entries(tool.input).map(([key, description]) => [key, { type: "string", description }])),
      required: tool.execution === "local" ? Object.keys(tool.input).slice(0, 1) : tool.id === "pdf_to_text" ? ["pdf_base64"] : tool.id === "get_balance" ? [] : ["text"],
    },
    outputs: {
      type: "object",
      properties: Object.fromEntries(Object.entries(tool.output).map(([key, description]) => [key, { type: "string", description }])),
    },
    version: "0.6.2",
    image: "https://ownerz.pages.dev/images/ownerz_logotype.png",
    tags: ["ai", "security", "privacy", "documents", slug],
    pricing: [{
      amount: String(tool.baseCredits),
      asset: "ownerz:credit",
      protocol: "ownerz-prepaid-credits",
      variable: { credits: tool.variableCredits, unit: tool.variableUnit, usdReference: tool.variableUsdReference },
      baseUsdReference: tool.baseUsdReference, creditsPerUsdc: 100, usdPerCredit: 0.01, priceLabel: tool.priceLabel,
    }],
    access: tool.execution === "local" ? { type: "local", agent: "context-agent/bin/ownerz-context.mjs", protonDrive: "bring your own account via official Drive CLI or manual download" } : { type: "bearer", trial: "POST /api/trial-key after wallet verification", trial_requires: "wallet-verified account", full: "Starknet wallet SNIP-12 challenge first" },
    verifiability: {
      privacyLevel: tool.privacyLevel,
      contentAccess: tool.contentAccess,
      retention: tool.retention,
      transport: tool.transport,
      receipt: tool.execution === "local" ? "local execution; no hosted receipt" : "Ed25519 + ML-DSA-44 co-signed where supported, content-free",
      execution: tool.execution ?? "hosted",
    },
    "io.ownerz.registrationStatus": "pre-registration; creatorAddress and onchain ERC-8257 registration pending",
    "io.ownerz.mcpEndpoint": `${origin}/mcp`,
    "io.ownerz.manifestSlug": slug,
  };
}
