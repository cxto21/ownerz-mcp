export interface ToolManifest {
  id: string;
  title: string;
  description: string;
  taskKeywords: string[];
  baseCredits: number;
  variableUnit: string;
  variableCredits: number;
  execution?: "hosted" | "local";
  privacyLevel: "sandbox" | "account" | "local";
  contentAccess: "ephemeral_plaintext" | "none" | "local_plaintext";
  retention: "encrypted_until_expiry" | "none" | "user_owned";
  transport: "hybrid_tls_where_negotiated" | "local_only";
  provider: "ownerz" | "ownerz-local-agent";
  input: Record<string, string>;
  output: Record<string, string>;
}

export const TOOLS: ToolManifest[] = [
  {
    id: "pdf_to_text",
    title: "PDF to text",
    description: "Extract text from a small PDF without retaining the document.",
    taskKeywords: ["pdf", "extract", "text", "document", "read"],
    baseCredits: 10,
    variableUnit: "100 KB",
    variableCredits: 2,
    privacyLevel: "sandbox",
    contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry",
    transport: "hybrid_tls_where_negotiated",
    provider: "ownerz",
    input: { pdf_base64: "Base64 PDF, maximum 5 MB" },
    output: { text: "Extracted text", pages: "Page count" },
  },
  {
    id: "text_to_pdf",
    title: "Text to PDF",
    description: "Create a clean PDF from plain text.",
    taskKeywords: ["pdf", "create", "convert", "text", "document"],
    baseCredits: 8,
    variableUnit: "5,000 characters",
    variableCredits: 1,
    privacyLevel: "sandbox",
    contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry",
    transport: "hybrid_tls_where_negotiated",
    provider: "ownerz",
    input: { text: "Plain text, maximum 100,000 characters", title: "Optional title" },
    output: { pdf_base64: "Base64 PDF" },
  },
  {
    id: "redact_pii",
    title: "Redact personal data",
    description: "Deterministically redact common emails, phone numbers, cards, and identifiers from text.",
    taskKeywords: ["redact", "pii", "privacy", "email", "phone", "clean"],
    baseCredits: 5,
    variableUnit: "5,000 characters",
    variableCredits: 1,
    privacyLevel: "sandbox",
    contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry",
    transport: "hybrid_tls_where_negotiated",
    provider: "ownerz",
    input: { text: "Plain text, maximum 100,000 characters" },
    output: { text: "Redacted text", redactions: "Counts by type" },
  },
  {
    id: "summarize",
    title: "Extractive summary",
    description: "Summarize text deterministically without sending it to an external AI provider.",
    taskKeywords: ["summarize", "summary", "brief", "condense", "text"],
    baseCredits: 12,
    variableUnit: "5,000 characters",
    variableCredits: 1,
    privacyLevel: "sandbox",
    contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry",
    transport: "hybrid_tls_where_negotiated",
    provider: "ownerz",
    input: { text: "Plain text, maximum 100,000 characters", sentences: "1 to 12, default 5" },
    output: { summary: "Extractive summary" },
  },
  {
    id: "get_balance",
    title: "Get balance",
    description: "Read available, reserved, and spent Ownerz credits.",
    taskKeywords: ["balance", "credits", "account", "spend"],
    baseCredits: 0,
    variableUnit: "call",
    variableCredits: 0,
    privacyLevel: "account",
    contentAccess: "none",
    retention: "none",
    transport: "hybrid_tls_where_negotiated",
    provider: "ownerz",
    input: {},
    output: { available_credits: "Integer", reserved_credits: "Integer", spent_credits: "Integer" },
  },
  {
    id: "context_status",
    title: "Context status",
    description: "Report local vault index status for a user-owned folder, including a Proton Drive folder synced by the user. Runs in the local Ownerz Context agent; Ownerz hosted service receives no Drive access.",
    taskKeywords: ["context", "second brain", "proton drive", "vault", "index", "status", "memory"],
    baseCredits: 0,
    variableUnit: "call",
    variableCredits: 0,
    execution: "local",
    privacyLevel: "local",
    contentAccess: "local_plaintext",
    retention: "user_owned",
    transport: "local_only",
    provider: "ownerz-local-agent",
    input: { vault: "Local folder path on the user's device" },
    output: { indexed_files: "Integer", chunks: "Integer", stale_files: "Integer" },
  },
  {
    id: "context_search",
    title: "Context search",
    description: "Free local keyword and structure search over a user-owned vault with file and line citations. Semantic embeddings and reranking are premium-gated and not live.",
    taskKeywords: ["context", "search", "second brain", "proton drive", "vault", "code", "notes", "citations"],
    baseCredits: 0,
    variableUnit: "call",
    variableCredits: 0,
    execution: "local",
    privacyLevel: "local",
    contentAccess: "local_plaintext",
    retention: "user_owned",
    transport: "local_only",
    provider: "ownerz-local-agent",
    input: { query: "Search query", vault: "Local folder path on the user's device" },
    output: { citation: "Path and line range", text: "Matching chunk", score: "Ranking score" },
  },
  {
    id: "context_pack",
    title: "Context pack",
    description: "Build a token-budgeted local evidence pack with citations from a user-owned vault. Free keyword tier; premium semantic layer is gated and not live.",
    taskKeywords: ["context", "pack", "evidence", "budget", "second brain", "proton drive", "vault"],
    baseCredits: 0,
    variableUnit: "call",
    variableCredits: 0,
    execution: "local",
    privacyLevel: "local",
    contentAccess: "local_plaintext",
    retention: "user_owned",
    transport: "local_only",
    provider: "ownerz-local-agent",
    input: { query: "Search query", budget_tokens: "Approximate token budget" },
    output: { citations: "Citation list", evidence: "Ranked chunks within budget" },
  },
  {
    id: "remember",
    title: "Remember",
    description: "Store a second-brain memory with provenance in the user's own vault markdown file. Local only; Ownerz does not host the memory.",
    taskKeywords: ["remember", "memory", "second brain", "note", "provenance", "proton drive"],
    baseCredits: 0,
    variableUnit: "call",
    variableCredits: 0,
    execution: "local",
    privacyLevel: "local",
    contentAccess: "local_plaintext",
    retention: "user_owned",
    transport: "local_only",
    provider: "ownerz-local-agent",
    input: { text: "Memory text", source: "Provenance source", tags: "Comma-separated tags" },
    output: { id: "Memory ID", created_at: "Timestamp", source: "Provenance source" },
  },
  {
    id: "recall",
    title: "Recall",
    description: "Recall user-owned second-brain memories locally with provenance and citations.",
    taskKeywords: ["recall", "memory", "second brain", "remember", "notes"],
    baseCredits: 0,
    variableUnit: "call",
    variableCredits: 0,
    execution: "local",
    privacyLevel: "local",
    contentAccess: "local_plaintext",
    retention: "user_owned",
    transport: "local_only",
    provider: "ownerz-local-agent",
    input: { query: "Recall query" },
    output: { id: "Memory ID", text: "Memory text", citation: "Memory citation" },
  },
  {
    id: "forget",
    title: "Forget",
    description: "Delete one user-owned second-brain memory by ID from the local vault file.",
    taskKeywords: ["forget", "delete", "memory", "second brain", "erase"],
    baseCredits: 0,
    variableUnit: "call",
    variableCredits: 0,
    execution: "local",
    privacyLevel: "local",
    contentAccess: "local_plaintext",
    retention: "user_owned",
    transport: "local_only",
    provider: "ownerz-local-agent",
    input: { id: "Memory ID" },
    output: { forgotten: "Memory ID", remaining: "Integer" },
  },
  {
    id: "export_context",
    title: "Export context",
    description: "Export user-owned memories and vault file manifest locally. No Ownerz backend access and no Proton credentials.",
    taskKeywords: ["export", "context", "memory", "second brain", "backup", "proton drive"],
    baseCredits: 0,
    variableUnit: "call",
    variableCredits: 0,
    execution: "local",
    privacyLevel: "local",
    contentAccess: "local_plaintext",
    retention: "user_owned",
    transport: "local_only",
    provider: "ownerz-local-agent",
    input: { vault: "Local folder path on the user's device" },
    output: { memories: "Memory entries", files: "Indexed file manifest" },
  },
];

export function findTool(id: string): ToolManifest | undefined {
  return TOOLS.find((tool) => tool.id === id);
}

export function searchTools(query: string): ToolManifest[] {
  const terms = query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (!terms.length) return TOOLS;
  return TOOLS.map((tool) => {
    const haystack = `${tool.id} ${tool.title} ${tool.description} ${tool.taskKeywords.join(" ")}`.toLowerCase();
    return { tool, score: terms.reduce((sum, term) => sum + (haystack.includes(term) ? 1 : 0), 0) };
  })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ tool }) => tool);
}

export function quoteCredits(tool: ToolManifest, input: Record<string, unknown>): number {
  if (tool.id === "get_balance" || tool.execution === "local") return 0;
  if (tool.id === "pdf_to_text") {
    const bytes = Math.ceil(String(input.pdf_base64 ?? "").length * 0.75);
    return tool.baseCredits + Math.ceil(bytes / 100_000) * tool.variableCredits;
  }
  const chars = String(input.text ?? "").length;
  return tool.baseCredits + Math.ceil(chars / 5_000) * tool.variableCredits;
}


export function erc8257Manifest(tool: ToolManifest, origin: string) {
  const slug = tool.id.replaceAll("_", "-");
  return {
    type: "https://ercs.ethereum.org/ERCS/erc-8257#tool-manifest-v1",
    name: `Ownerz ${tool.title}`,
    description: tool.description,
    endpoint: tool.execution === "local" ? "local://ownerz-context" : `${origin}/api/tools/${tool.id}`,
    inputs: {
      type: "object",
      properties: Object.fromEntries(Object.entries(tool.input).map(([key, description]) => [key, { type: "string", description }])),
      required: tool.execution === "local" ? Object.keys(tool.input).slice(0, 1) : tool.id === "pdf_to_text" ? ["pdf_base64"] : tool.id === "get_balance" ? [] : ["text"],
    },
    outputs: {
      type: "object",
      properties: Object.fromEntries(Object.entries(tool.output).map(([key, description]) => [key, { type: "string", description }])),
    },
    version: "0.6.0",
    image: "https://ownerz.pages.dev/images/ownerz_logotype.png",
    tags: ["ai", "security", "privacy", "documents", slug],
    pricing: [{
      amount: String(tool.baseCredits),
      asset: "ownerz:credit",
      protocol: "ownerz-prepaid-credits",
      variable: { credits: tool.variableCredits, unit: tool.variableUnit },
    }],
    access: tool.execution === "local" ? { type: "local", agent: "context-agent/bin/ownerz-context.mjs", protonDrive: "bring your own account via official Drive CLI or manual download" } : { type: "bearer", trial: "POST /api/trial-key", full: "Starknet wallet SNIP-12 challenge" },
    verifiability: {
      privacyLevel: tool.privacyLevel,
      contentAccess: tool.contentAccess,
      retention: tool.retention,
      transport: tool.transport,
      receipt: tool.execution === "local" ? "local execution; no hosted receipt" : "Ed25519 signed, content-free",
      execution: tool.execution ?? "hosted",
    },
    "io.ownerz.registrationStatus": "pre-registration; creatorAddress and onchain ERC-8257 registration pending",
    "io.ownerz.mcpEndpoint": `${origin}/mcp`,
    "io.ownerz.manifestSlug": slug,
  };
}
