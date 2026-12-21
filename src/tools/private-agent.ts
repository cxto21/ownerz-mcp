import type { ToolModule } from "./types";

// Ownerz Private Agent: a bounded local agent loop over Proton Lumo with the
// user's own API key. The key lives only on the user's device (environment
// or Proton Pass CLI) and is sent only to Proton; Ownerz never receives,
// stores, or logs it, and Proton's own docs say never to put the key in
// client-side code, so the web app only guides the connection and builds
// the local command. Lumo inference sees the prompt plaintext at Proton:
// declared processor, not end-to-end encryption, no announced PQC layer.
export const privateAgentTool: ToolModule = {
  manifest: {
    id: "private_agent",
    family: "private-brain",
    title: "Private agent (Lumo)",
    description:
      "Run one precise task with Proton Lumo (lumo-lite or lumo-max) through the local Ownerz agent, using your own Lumo API key. The key stays on your device and goes only to Proton; Ownerz never receives it, and no Ownerz credits are charged for inference (you pay Proton per token). Bounded: 8,000-character task, 6 steps, 4 tool calls, 1,024 output tokens per step, local Private Brain search free, hosted Ownerz tools only under an explicit credit cap quoted before each call. Honest limits: Lumo sees the prompt plaintext at Proton (declared processor, not end-to-end encrypted, no announced PQC layer), and API access needs an eligible Proton plan (Lumo Ultra, Visionary, or a Lumo business plan) plus prepaid credits.",
    taskKeywords: ["lumo", "proton", "private ai", "agent", "llm", "chat", "byo key", "private agent"],
    baseCredits: 0,
    variableUnit: "call",
    variableCredits: 0,
    execution: "local",
    privacyLevel: "processor",
    contentAccess: "ephemeral_plaintext",
    retention: "user_owned",
    transport: "hybrid_tls_where_negotiated",
    provider: "proton-lumo",
    input: {
      task: "One precise task, maximum 8,000 characters",
      model: "lumo-lite (default) or lumo-max",
      max_credits: "Optional cap for hosted Ownerz tools during the run; 0 keeps paid tools off",
    },
    output: {
      answer: "Final agent answer",
      steps: "Steps and tool calls used, with bounds",
      usage: "Lumo token usage reported by Proton",
    },
  },
};
