import type { ToolManifest, ToolModule } from "./types";

// Ownerz Private Brain: local tools over a user-owned vault (local folder or
// a Proton Drive folder the user synced under their own account). Tool IDs
// stay stable for compatibility; execution stays in the local agent and the
// hosted service never receives Proton credentials, sessions, or Drive access.
function privateBrainTool(partial: Pick<ToolManifest, "id" | "title" | "description" | "taskKeywords" | "input" | "output">): ToolModule {
  return {
    manifest: {
      ...partial,
      family: "private-brain",
      baseCredits: 0, variableUnit: "call", variableCredits: 0,
      execution: "local", privacyLevel: "local", contentAccess: "local_plaintext",
      retention: "user_owned", transport: "local_only", provider: "ownerz-local-agent",
    },
  };
}

export const privateBrainTools: ToolModule[] = [
  privateBrainTool({
    id: "context_status", title: "Private Brain status",
    description: "Report Ownerz Private Brain vault index status for a user-owned folder, including a Proton Drive folder synced by the user. Runs in the local Private Brain agent; the hosted service receives no Drive access.",
    taskKeywords: ["private brain", "context", "proton drive", "vault", "index", "status", "memory"],
    input: { vault: "Local folder path on the user's device" },
    output: { indexed_files: "Integer", chunks: "Integer", stale_files: "Integer" },
  }),
  privateBrainTool({
    id: "context_search", title: "Private Brain search",
    description: "Free local keyword and structure search in Ownerz Private Brain over a user-owned vault, with file and line citations. Semantic embeddings and reranking are premium-gated and not live.",
    taskKeywords: ["private brain", "context", "search", "proton drive", "vault", "code", "notes", "citations"],
    input: { query: "Search query", vault: "Local folder path on the user's device" },
    output: { citation: "Path and line range", text: "Matching chunk", score: "Ranking score" },
  }),
  privateBrainTool({
    id: "context_pack", title: "Private Brain pack",
    description: "Build a token-budgeted local evidence pack with citations from an Ownerz Private Brain vault. Free local keyword tier; hosted encrypted memories are paid by size and retention time (remember_hosted).",
    taskKeywords: ["private brain", "context", "pack", "evidence", "budget", "proton drive", "vault"],
    input: { query: "Search query", budget_tokens: "Approximate token budget" },
    output: { citations: "Citation list", evidence: "Ranked chunks within budget" },
  }),
  privateBrainTool({
    id: "remember", title: "Remember",
    description: "Store an Ownerz Private Brain memory with provenance in the user's own vault markdown file. Local and free; Ownerz does not host it. For hosted storage use remember_hosted, priced by size and retention time.",
    taskKeywords: ["remember", "memory", "private brain", "note", "provenance", "proton drive"],
    input: { text: "Memory text", source: "Provenance source", tags: "Comma-separated tags" },
    output: { id: "Memory ID", created_at: "Timestamp", source: "Provenance source" },
  }),
  privateBrainTool({
    id: "recall", title: "Recall",
    description: "Recall user-owned Ownerz Private Brain memories locally with provenance and citations.",
    taskKeywords: ["recall", "memory", "private brain", "remember", "notes"],
    input: { query: "Recall query" },
    output: { id: "Memory ID", text: "Memory text", citation: "Memory citation" },
  }),
  privateBrainTool({
    id: "forget", title: "Forget",
    description: "Delete one user-owned Ownerz Private Brain memory by ID from the local vault file.",
    taskKeywords: ["forget", "delete", "memory", "private brain", "erase"],
    input: { id: "Memory ID" },
    output: { forgotten: "Memory ID", remaining: "Integer" },
  }),
  privateBrainTool({
    id: "export_context", title: "Export Private Brain",
    description: "Export user-owned Ownerz Private Brain memories and vault file manifest locally. No Ownerz backend access and no Proton credentials.",
    taskKeywords: ["export", "private brain", "context", "memory", "backup", "proton drive"],
    input: { vault: "Local folder path on the user's device" },
    output: { memories: "Memory entries", files: "Indexed file manifest" },
  }),
];
