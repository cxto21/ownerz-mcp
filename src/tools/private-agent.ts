import type { ToolModule } from "./types";

// Ownerz Private Agent: a bounded Lumo chat session in the Worker with
// Ownerz tools preconnected. Two key modes, disclosed in the UI:
// session key (user pastes their own Lumo key in the tab; memory only,
// sent per message, never stored or logged; user pays Proton) and
// Ownerz key (gated on the LUMO_API_KEY Worker secret, not set today;
// inference billed in credits, reserve worst case, settle on usage).
// The local agent (context-agent --chat) remains the zero-custody path.
// Lumo inference sees prompts plaintext at Proton: declared processor,
// not end-to-end encryption, no announced PQC layer.
export const privateAgentTool: ToolModule = {
  manifest: {
    id: "private_agent",
    family: "private-brain",
    title: "Private agent (Lumo)",
    description:
      "Chat with your private agent in the browser: a session with Proton Lumo (lumo-lite or lumo-max) running in the Ownerz Worker with Ownerz tools preconnected (catalog search free, hosted tools only under your credit cap, quoted before each call). Bring your own Lumo API key for the session: it lives in tab memory only, is sent with each message over TLS, and is never stored or logged by Ownerz; you pay Proton per token and Ownerz charges no credits for inference. An Ownerz-hosted mode (no Proton plan needed, inference in credits) switches on only when its server key is configured. Bounded per turn: 8,000-character message, last 20 messages of history (16,000 characters total), 6 steps, 4 tool calls, 1,024 output tokens per step, a 20,000-character answer cap, capped provider responses read as a bounded stream, and per-step plus overall turn timeouts. Malformed model, credit cap, key shape, history, or tool calls fail closed before any charge. Honest limits: your session key passes through the Worker in memory (the local agent is the zero-custody path), Lumo sees prompts plaintext at Proton (declared processor, not end-to-end encrypted, no announced PQC layer), and a session key needs an eligible Proton plan (Lumo Ultra, Visionary, or a Lumo business plan) plus prepaid credits.",
    taskKeywords: ["lumo", "proton", "private ai", "agent", "llm", "chat", "byo key", "private agent"],
    baseCredits: 0,
    variableUnit: "call",
    variableCredits: 0,
    execution: "hosted",
    privacyLevel: "processor",
    contentAccess: "ephemeral_plaintext",
    retention: "user_owned",
    transport: "hybrid_tls_where_negotiated",
    provider: "proton-lumo",
    input: {
      messages: "Chat history, last 20 messages, 8,000 characters each, 16,000 total (POST /api/private-agent/chat)",
      model: "lumo-lite (default) or lumo-max",
      max_credits: "Whole-number cap (0-1,000) for hosted Ownerz tools during the turn; 0 keeps paid tools off",
      lumo_api_key: "Optional session key (max 512 characters, no whitespace), memory only, never stored or logged; a malformed key never falls back to the Ownerz server key",
    },
    output: {
      answer: "Agent reply for this turn",
      trace: "Tool calls used, with credits charged",
      usage: "Lumo token usage and estimated cost",
    },
  },
};
