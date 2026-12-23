import type { MarginalCost } from "../tool-cost";
import type { Network } from "../network";

export interface ToolManifest {
  id: string;
  family: "documents" | "media" | "account" | "private-brain" | "security" | "agents";
  title: string;
  description: string;
  taskKeywords: string[];
  baseCredits: number;
  variableUnit: string;
  variableCredits: number;
  baseUsdReference?: number;
  variableUsdReference?: number;
  priceLabel?: string;
  execution?: "hosted" | "local";
  availability?: "live" | "gated";
  privacyLevel: "sandbox" | "account" | "local" | "processor";
  contentAccess: "ephemeral_plaintext" | "none" | "local_plaintext";
  retention: "encrypted_until_expiry" | "none" | "user_owned";
  transport: "hybrid_tls_where_negotiated" | "local_only";
  provider: "ownerz" | "ownerz-local-agent" | "cloudflare-images" | "cloudflare-workers-ai" | "cloudflare-browser-rendering" | "crt.sh" | "circl-hashlookup" | "wikimedia" | "proton-lumo" | "proton-translate" | "starknet-erc8004-registry";
  /** Third-party creator, present only for approved contributed tools. */
  contributor?: { name: string; revenueShareBps: number };
  /**
   * Marginal-cost classification (slice 0.6), merged from
   * src/tool-cost.ts into every served manifest by the registry.
   * Raw per-tool manifests omit it; TOOLS entries always carry it.
   */
  marginal_cost?: MarginalCost;
  networks?: Network[];
  mainnet_only_modes?: string[];
  cost_note?: string;
  input: Record<string, string>;
  output: Record<string, string>;
}

export interface ToolModule {
  manifest: ToolManifest;
  run?: (input: Record<string, unknown>, env?: import("../types").Env) => Promise<unknown>;
}
