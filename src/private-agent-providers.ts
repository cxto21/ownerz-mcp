// Declarative provider registry for the Private Agent.
//
// Standard chosen: the OpenAI Chat Completions wire format is the de
// facto interchange format (the same surface Vercel AI SDK's
// createOpenAICompatible, LiteLLM, OpenRouter and AnythingLLM all
// normalize to), with native adapters only where the compatibility
// layer is explicitly not production-grade (Anthropic Messages,
// Gemini generateContent). The registry shape follows the models.dev
// pattern: provider descriptor + curated models + capability flags,
// resolved against each provider's own /models discovery where it
// exists. No server product is embedded: AnythingLLM (MIT) is a
// frontend+Express+collector+vector-DB monorepo that persists keys
// server-side, and LiteLLM is a Python SDK/proxy gateway; neither
// fits a Cloudflare Worker with tab-memory BYOK keys. Their picker /
// registry pattern is reimplemented original here, as a zero-dependency
// browser adapter layer in the AI SDK provider-spec shape: measured
// bundle cost of ai + one provider package is ~208 KB gzip and
// LangChain.js ~356-505 KB gzip, versus a few KB for the wire-format
// adapters here. No new server: direct browser calls wherever CORS
// allows, the existing Worker only as a thin stateless proxy for
// CORS-blocked providers.
//
// Hard rules: fixed allowlisted base URLs only (a free-form URL in
// hosted mode would be SSRF plus key/prompt exfiltration), generic
// OpenAI-compatible endpoints (Ollama, LM Studio) live in the local
// plane only, and every provider sees the prompt in plaintext.

export type AgentAdapter = "openai_compatible" | "anthropic_messages" | "gemini_generate_content";
/**
 * Transport per provider, measured against CORS behavior:
 * - direct_browser: the browser calls the provider with the user's own
 *   tab-memory key; Ownerz never sees key or prompt. This is the BYOK
 *   model the official SDKs gate behind dangerouslyAllowBrowser: safe
 *   only because the key is the user's own, pasted per tab, never
 *   shipped in our bundle.
 * - thin_proxy: CORS-blocked or provider guidance is server-only
 *   (Proton Lumo: "Never put an API key in client-side code. Call the
 *   API from your server"; Xiaomi MiMo: CORS unverified). The existing
 *   Worker forwards one stateless request; no new server, no key store.
 */
export type AgentTransport = "direct_browser" | "thin_proxy";
export type AgentPrivacyTier = "recommended_private" | "external_processor" | "local_only";

export interface AgentProviderModel {
  id: string;
  label: string;
  /** true = documented tool calling, false = documented none, null = unknown. */
  toolCalling: boolean | null;
  inputUsdPer1M: number | null;
  outputUsdPer1M: number | null;
}

export interface AgentProvider {
  id: string;
  label: string;
  recommended?: boolean;
  privacyTier: AgentPrivacyTier;
  adapter: AgentAdapter;
  transport: AgentTransport;
  /** Why this transport: CORS evidence or provider guidance. */
  transportNote: string;
  /** Fixed allowlisted base URL. Never user-supplied in hosted mode. */
  baseUrl: string;
  keyUrl: string;
  /** How the session key is presented to this provider. */
  authHeader: "bearer" | "api-key" | "x-api-key" | "x-goog-api-key";
  /** Provider /models discovery supported (fixed URL derived from baseUrl). */
  discovery: boolean;
  /** Discovery works without a key (public catalog). */
  discoveryPublic?: boolean;
  /** Provider requires reasoning_content echoed on tool-call turns
   *  (Xiaomi/DeepSeek). Every other provider: dropped, never forwarded. */
  echoReasoningContent?: boolean;
  models: AgentProviderModel[];
}

const model = (
  id: string,
  label: string,
  toolCalling: boolean | null,
  inputUsdPer1M: number | null = null,
  outputUsdPer1M: number | null = null,
): AgentProviderModel => ({ id, label, toolCalling, inputUsdPer1M, outputUsdPer1M });

export const AGENT_PROVIDERS: AgentProvider[] = [
  {
    id: "lumo",
    label: "Proton Lumo",
    recommended: true,
    privacyTier: "recommended_private",
    adapter: "openai_compatible",
    transport: "thin_proxy",
    transportNote: "Proton guidance is server-only; CORS not offered for third-party origins.",
    baseUrl: "https://lumo-api.proton.me/v1",
    keyUrl: "https://proton.me/lumo/api",
    authHeader: "bearer",
    discovery: false,
    models: [
      model("lumo-lite", "Lumo Lite", true, 0.25, 1.0),
      model("lumo-max", "Lumo Max", true, 1.5, 5.0),
    ],
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    privacyTier: "external_processor",
    adapter: "openai_compatible",
    transport: "direct_browser",
    transportNote: "CORS enabled for browser calls.",
    baseUrl: "https://openrouter.ai/api/v1",
    keyUrl: "https://openrouter.ai/settings/keys",
    authHeader: "bearer",
    discovery: true,
    discoveryPublic: true,
    models: [
      model("openrouter/auto", "Auto Router (tool support varies)", null),
      model("~anthropic/claude-sonnet-latest", "Claude Sonnet (latest)", true),
      model("~openai/gpt-latest", "GPT (latest)", true),
      model("~google/gemini-flash-latest", "Gemini Flash (latest)", true),
    ],
  },
  {
    id: "openai",
    label: "OpenAI",
    privacyTier: "external_processor",
    adapter: "openai_compatible",
    transport: "direct_browser",
    transportNote: "CORS permissive (undocumented); SDK browser gate is about shipped keys, not BYOK.",
    baseUrl: "https://api.openai.com/v1",
    keyUrl: "https://platform.openai.com/api-keys",
    authHeader: "bearer",
    discovery: true,
    models: [
      model("gpt-4.1-mini", "GPT-4.1 mini", true),
      model("gpt-4.1", "GPT-4.1", true),
    ],
  },
  {
    id: "anthropic",
    label: "Anthropic Claude",
    privacyTier: "external_processor",
    adapter: "anthropic_messages",
    transport: "direct_browser",
    transportNote: "CORS with anthropic-dangerous-direct-browser-access header (documented BYOK path).",
    baseUrl: "https://api.anthropic.com/v1",
    keyUrl: "https://console.anthropic.com/settings/keys",
    authHeader: "x-api-key",
    discovery: true,
    models: [
      model("claude-sonnet-4-5", "Claude Sonnet 4.5", true),
      model("claude-haiku-4-5", "Claude Haiku 4.5", true),
    ],
  },
  {
    id: "gemini",
    label: "Google Gemini",
    privacyTier: "external_processor",
    adapter: "gemini_generate_content",
    transport: "direct_browser",
    transportNote: "CORS echoes origin; x-goog-api-key header allowlisted.",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    keyUrl: "https://aistudio.google.com/apikey",
    authHeader: "x-goog-api-key",
    discovery: true,
    models: [
      model("gemini-2.5-flash", "Gemini 2.5 Flash", true),
      model("gemini-2.5-pro", "Gemini 2.5 Pro", true),
    ],
  },
  {
    id: "xiaomi",
    label: "Xiaomi MiMo",
    privacyTier: "external_processor",
    adapter: "openai_compatible",
    transport: "thin_proxy",
    transportNote: "CORS unverified on the official endpoint; thin proxy until proven direct.",
    baseUrl: "https://api.xiaomimimo.com/v1",
    keyUrl: "https://mimo.mi.com/platform/console/api-keys",
    authHeader: "api-key",
    discovery: true,
    echoReasoningContent: true,
    models: [
      model("mimo-v2.5-pro", "MiMo V2.5 Pro", true),
      model("mimo-v2.5", "MiMo V2.5", true),
    ],
  },
  {
    id: "groq",
    label: "Groq",
    privacyTier: "external_processor",
    adapter: "openai_compatible",
    transport: "direct_browser",
    transportNote: "CORS wildcard measured on api.groq.com.",
    baseUrl: "https://api.groq.com/openai/v1",
    keyUrl: "https://console.groq.com/keys",
    authHeader: "bearer",
    discovery: true,
    models: [
      model("llama-3.3-70b-versatile", "Llama 3.3 70B Versatile", true),
      model("openai/gpt-oss-120b", "GPT-OSS 120B", true),
    ],
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    privacyTier: "external_processor",
    adapter: "openai_compatible",
    transport: "direct_browser",
    transportNote: "CORS echoes origin (measured).",
    baseUrl: "https://api.deepseek.com",
    keyUrl: "https://platform.deepseek.com/api_keys",
    authHeader: "bearer",
    discovery: true,
    echoReasoningContent: true,
    models: [
      model("deepseek-chat", "DeepSeek Chat", true),
      model("deepseek-reasoner", "DeepSeek Reasoner (tools unknown)", null),
    ],
  },
  {
    id: "mistral",
    label: "Mistral",
    privacyTier: "external_processor",
    adapter: "openai_compatible",
    transport: "direct_browser",
    transportNote: "CORS wildcard (measured).",
    baseUrl: "https://api.mistral.ai/v1",
    keyUrl: "https://console.mistral.ai/api-keys",
    authHeader: "bearer",
    discovery: true,
    models: [
      model("mistral-large-latest", "Mistral Large (latest)", true),
      model("mistral-small-latest", "Mistral Small (latest)", true),
    ],
  },
  {
    id: "xai",
    label: "xAI",
    privacyTier: "external_processor",
    adapter: "openai_compatible",
    transport: "direct_browser",
    transportNote: "CORS wildcard (measured).",
    baseUrl: "https://api.x.ai/v1",
    keyUrl: "https://console.x.ai",
    authHeader: "bearer",
    discovery: true,
    models: [
      model("grok-4", "Grok 4", true),
      model("grok-3-mini", "Grok 3 mini", true),
    ],
  },
];

/** Local-plane only: never reachable from the hosted Worker chat. */
export const AGENT_LOCAL_PROVIDERS = [
  { id: "ollama", label: "Ollama (local agent only)", baseUrl: "http://localhost:11434/v1" },
  { id: "lm-studio", label: "LM Studio (local agent only)", baseUrl: "http://localhost:1234/v1" },
] as const;

export const DEFAULT_AGENT_PROVIDER = "lumo";

export function agentProvider(id: unknown): AgentProvider | undefined {
  return typeof id === "string" ? AGENT_PROVIDERS.find((p) => p.id === id) : undefined;
}

/** Model ids are opaque provider strings; bound the shape, never a URL. */
export function validAgentModelId(id: unknown): id is string {
  return typeof id === "string"
    && id.length >= 1
    && id.length <= 160
    && /^[A-Za-z0-9][A-Za-z0-9._~:/-]*$/.test(id)
    && !id.includes("..");
}

export function publicAgentProviders() {
  return AGENT_PROVIDERS.map((p) => ({
    id: p.id,
    label: p.label,
    recommended: Boolean(p.recommended),
    privacy_tier: p.privacyTier,
    adapter: p.adapter,
    transport: p.transport,
    transport_note: p.transportNote,
    auth_header: p.authHeader,
    base_url: p.baseUrl,
    key_url: p.keyUrl,
    model_discovery: p.discovery,
    models: p.models.map((m) => ({
      id: m.id,
      label: m.label,
      tool_calling: m.toolCalling,
      input_usd_per_1m: m.inputUsdPer1M,
      output_usd_per_1m: m.outputUsdPer1M,
    })),
  }));
}
