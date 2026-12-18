export interface ToolManifest {
  id: string;
  family: "documents" | "account" | "private-brain";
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
  privacyLevel: "sandbox" | "account" | "local";
  contentAccess: "ephemeral_plaintext" | "none" | "local_plaintext";
  retention: "encrypted_until_expiry" | "none" | "user_owned";
  transport: "hybrid_tls_where_negotiated" | "local_only";
  provider: "ownerz" | "ownerz-local-agent";
  input: Record<string, string>;
  output: Record<string, string>;
}

export interface ToolModule {
  manifest: ToolManifest;
  run?: (input: Record<string, unknown>) => Promise<unknown>;
}
