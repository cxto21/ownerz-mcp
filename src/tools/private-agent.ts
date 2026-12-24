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
    title: "Private agent (Lumo recommended, multi-provider BYOK)",
    description:
      "Chat with your private agent in the browser, Proton Lumo recommended and first, or bring your own key for OpenRouter, OpenAI, Anthropic Claude, Google Gemini, Xiaomi MiMo, Groq, DeepSeek, Mistral, or xAI. No new server: CORS-capable providers are called directly from your browser with your tab-memory key, so Ownerz never sees key or prompt; only Ownerz tool execution (catalog search free, hosted tools quoted under your credit cap) touches Ownerz. Proton Lumo (server-only guidance) and Xiaomi MiMo (CORS unverified) use the existing Worker as a thin stateless proxy, key in memory only, never stored or logged. Switching provider wipes the key and starts a new chat. Optional Secret Storage seals a provider key in your browser to your ML-KEM-768 recovery key, ciphertext only, priced size x retention. Bounded per turn: 8,000-character message, last 20 messages, 16,000 characters total, 6 steps, 4 tool calls, 1,024 output tokens per step; malformed model, key, cap, or history fail closed before any charge. Honest limits: every provider sees prompts in plaintext; Lumo is a declared processor (not end-to-end encrypted, no announced PQC layer), external providers are not private and not PQC, and a Lumo session key needs an eligible Proton plan plus prepaid credits.",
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
      provider: "lumo (default, recommended) | openrouter | openai | anthropic | gemini | xiaomi | groq | deepseek | mistral | xai",
      model: "Curated model id, or live /models discovery where supported; tool calling labeled, unknown is not a promise",
      max_credits: "Whole-number cap (0-1,000) for hosted Ownerz tools during the turn; 0 keeps paid tools off",
      lumo_api_key: "Optional session key (max 512 characters, no whitespace), memory only, never stored or logged; a malformed key never falls back to the Ownerz server key",
    },
    output: {
      answer: "Agent reply for this turn",
      trace: "Tool calls used, with credits charged",
      usage: "Provider token usage; cost estimate only where pricing is known, otherwise null",
    },
  },
};
