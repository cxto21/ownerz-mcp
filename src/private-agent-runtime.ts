// Private agent remote runtime: a bounded Lumo chat loop in the Worker
// with Ownerz tools preconnected (the same registry agents reach over
// MCP, called in-process with quote-before-charge and a credit cap).
//
// Key modes, stated plainly in the UI:
// 1. Session key (default today): the user pastes their own Lumo API
//    key in the chat tab; it lives in tab memory, is sent over TLS with
//    each message, used once to call Proton, and is never stored or
//    logged by Ownerz. The user pays Proton per token; Ownerz charges
//    no credits for inference. This is a deliberate, disclosed
//    trade-off: the key passes through the Worker in memory, which is
//    why the local agent remains the zero-custody path.
// 2. Ownerz key (mainnet): if the LUMO_API_KEY Worker secret is set,
//    users need no Proton plan and inference is billed in mainnet
//    credits, reserved at the bounded worst case and settled on
//    reported usage at a declared 2x markup, refunding the difference.
//    When the secret is unset this mode is simply not configured and
//    session-key mode is the path; status says so honestly.
//
// Bounds fail closed: malformed model, credit cap, key shape, history,
// tool calls, or provider payloads are rejected, never silently coerced
// into a spend or an unbounded allocation. Provider bodies are read as a
// capped stream under a per-step and an overall deadline, and every
// string that leaves this module (answer, trace, errors) is length-capped
// and secret-redacted. The key is never logged, echoed, or stored.

import { debitCredits, quote, refundCredits, runTool } from "./core";
import { authNetwork } from "./network";
import { assertToolAvailableOnNetwork } from "./tool-cost";
import { searchTools } from "./catalog";
import { OwnerzError, type AuthContext, type Env } from "./types";
import { redactSecrets } from "./secret-redaction";
import {
  AGENT_LOCAL_PROVIDERS, AGENT_PROVIDERS, DEFAULT_AGENT_PROVIDER, agentProvider,
  publicAgentProviders, validAgentModelId, type AgentProvider,
} from "./private-agent-providers";
import {
  buildProviderRequest, discoveryUrl, normalizeProviderReply, parseDiscoveredModels,
  providerHeaders, type WireMessage,
} from "./private-agent-adapters";

export const LUMO_BASE_URL = "https://lumo-api.proton.me/v1";
export const AGENT_MODELS = {
  "lumo-lite": { inputUsdPer1M: 0.25, outputUsdPer1M: 1.0, reserveCredits: 15 },
  "lumo-max": { inputUsdPer1M: 1.5, outputUsdPer1M: 5.0, reserveCredits: 75 },
} as const;
export type AgentModel = keyof typeof AGENT_MODELS;

export const AGENT_LIMITS = {
  maxMessages: 20,
  maxRawMessages: 100,
  maxMessageChars: 8_000,
  maxRawMessageChars: 32_768,
  maxTotalChars: 16_000,
  maxSteps: 6,
  maxToolCalls: 4,
  maxOutputTokens: 1_024,
  maxAnswerChars: 20_000,
  maxToolResultChars: 12_000,
  maxToolArgumentsChars: 24_576,
  maxToolTextChars: 20_000,
  maxToolCallIdChars: 128,
  maxProviderResponseBytes: 262_144,
  maxUsageTokensPerStep: 250_000,
  maxCreditsCap: 1_000,
  maxKeyChars: 512,
  timeoutMs: 60_000,
  overallTimeoutMs: 120_000,
};

const HOSTED_TOOL_ALLOWLIST = ["detect_pii", "secret_scan", "json_validate_repair", "redact_pii", "summarize"];

/** A key shape that can be sent as a bearer token; anything else fails closed. */
function validKeyShape(key: string): boolean {
  return key.length > 0
    && key.length <= AGENT_LIMITS.maxKeyChars
    && !/[\s\u0000-\u001f\u007f]/.test(key);
}

export function privateAgentStatus(env: Env) {
  // A malformed server secret does not switch hosted mode on.
  const central = validKeyShape(env.LUMO_API_KEY?.trim() ?? "");
  return {
    runtime: "browser_direct_or_thin_worker_proxy",
    central_key_configured: central,
    modes: central ? ["ownerz_key_credits_mainnet_only", "session_key"] : ["session_key"],
    ownerz_key_network: central
      ? "starknet-mainnet (Ownerz-key mode configured, billed in mainnet credits); session-key mode runs on Sepolia or mainnet, you pay Proton"
      : "starknet-mainnet when configured (Ownerz-key mode is not configured yet); session-key mode runs on Sepolia or mainnet, you pay Proton",
    session_key_custody: "tab_memory_only_direct_browser_where_cors_allows_thin_worker_proxy_otherwise_never_stored_or_logged",
    local_zero_custody_path: "context-agent/bin/ownerz-agent.mjs --chat",
    tools_preconnected: ["ownerz_catalog_search", ...HOSTED_TOOL_ALLOWLIST.map((t) => `ownerz_tool:${t}`)],
    limits: AGENT_LIMITS,
    models: Object.fromEntries(Object.entries(AGENT_MODELS).map(([id, m]) => [id, {
      input_usd_per_1m: m.inputUsdPer1M, output_usd_per_1m: m.outputUsdPer1M,
      central_reserve_credits: m.reserveCredits,
    }])),
    default_provider: DEFAULT_AGENT_PROVIDER,
    providers: publicAgentProviders(),
    local_providers: AGENT_LOCAL_PROVIDERS,
    provider_standard: "OpenAI Chat Completions wire format with native Anthropic/Gemini adapters; declarative registry, fixed allowlisted base URLs, no custom URL in hosted mode",
    honest_limits: "Every provider sees prompts in plaintext. Proton Lumo is recommended/private (declared processor, not end-to-end encrypted, no announced PQC layer); external providers are not private and not PQC. Direct-browser providers are called from your tab with your own key, so Ownerz never sees key or prompt; thin-proxy providers (Lumo, Xiaomi) pass through the existing Worker in memory only, never stored or logged. No new server exists. The local agent is the zero-custody path.",
  };
}

type ChatMessage = { role: "user" | "assistant"; content: string };

function cleanMessages(raw: unknown): ChatMessage[] {
  if (!Array.isArray(raw) || !raw.length) throw new OwnerzError("invalid_input", "Send at least one message.", 400);
  if (raw.length > AGENT_LIMITS.maxRawMessages) {
    throw new OwnerzError("invalid_input", `History exceeds ${AGENT_LIMITS.maxRawMessages} messages; start a new chat. Nothing was charged.`, 413);
  }
  const validated: ChatMessage[] = [];
  for (const entry of raw) {
    // Fail closed on injected roles (system/tool) or non-text content
    // instead of silently filtering them into a different conversation.
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new OwnerzError("invalid_input", "Each history entry must be a message object.", 400);
    }
    const { role, content } = entry as { role?: unknown; content?: unknown };
    if (role !== "user" && role !== "assistant") {
      throw new OwnerzError("invalid_input", "History roles must be user or assistant.", 400);
    }
    if (typeof content !== "string") {
      throw new OwnerzError("invalid_input", "History message content must be text.", 400);
    }
    if (content.length > AGENT_LIMITS.maxRawMessageChars) {
      throw new OwnerzError("invalid_input", `A history message exceeds ${AGENT_LIMITS.maxRawMessageChars} characters. Nothing was charged.`, 413);
    }
    if (content.trim().length > 0) validated.push({ role, content });
  }
  const messages = validated
    .slice(-AGENT_LIMITS.maxMessages)
    .map((m) => ({ role: m.role, content: m.content.slice(0, AGENT_LIMITS.maxMessageChars) }));
  if (!messages.length || messages[messages.length - 1].role !== "user") {
    throw new OwnerzError("invalid_input", "The last message must be from the user.", 400);
  }
  let total = messages.reduce((n, m) => n + m.content.length, 0);
  while (messages.length > 1 && total > AGENT_LIMITS.maxTotalChars) total -= messages.shift()!.content.length;
  return messages;
}

function parseProvider(raw: unknown): AgentProvider {
  if (raw === undefined) return agentProvider(DEFAULT_AGENT_PROVIDER)!;
  const provider = agentProvider(raw);
  if (!provider) {
    throw new OwnerzError("invalid_input", `Provider must be one of: ${AGENT_PROVIDERS.map((p) => p.id).join(", ")}. Custom base URLs are local-agent only. Nothing was charged.`, 400);
  }
  return provider;
}

function parseModel(raw: unknown, provider: AgentProvider): string {
  if (raw === undefined) return provider.models[0].id;
  if (!validAgentModelId(raw)) {
    throw new OwnerzError("invalid_input", "Model must be a provider model id (letters, digits, . _ ~ : / -). Nothing was charged.", 400);
  }
  // Worker-proxied providers (Lumo, Xiaomi) only run curated models:
  // an unknown id is rejected before the key or provider is touched,
  // never silently downgraded. Browser-direct BYOK providers may use
  // any shape-valid model id from live discovery.
  if (provider.transport === "thin_proxy" && !provider.models.some((m) => m.id === raw)) {
    throw new OwnerzError("invalid_input",
      `Model must be one of: ${provider.models.map((m) => m.id).join(", ")}. Nothing was charged.`, 400);
  }
  return raw;
}

function parseCreditsCap(raw: unknown): number {
  if (raw === undefined) return 0;
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0 || raw > AGENT_LIMITS.maxCreditsCap) {
    throw new OwnerzError(
      "invalid_input",
      `max_credits must be a whole number from 0 to ${AGENT_LIMITS.maxCreditsCap}. Nothing was charged.`,
      400,
    );
  }
  return raw;
}

/** Redact, then cap. Slack past the cap keeps a secret that straddles the
 *  boundary whole long enough to be redacted instead of half-echoed. */
function cleanBounded(clean: (text: string) => string, text: string, maxChars: number): string {
  return clean(text.slice(0, maxChars + AGENT_LIMITS.maxKeyChars + 64)).slice(0, maxChars);
}

/** Provider-reported usage is untrusted: clamp to a finite, sane range. */
function boundedTokens(value: unknown): number {
  const n = typeof value === "number" ? value : Number.NaN;
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(AGENT_LIMITS.maxUsageTokensPerStep, Math.floor(n));
}

/**
 * Read a provider JSON body under a hard byte cap. The real path streams
 * chunk by chunk and cancels past the cap, so a hostile or broken
 * provider cannot allocate an unbounded body in the Worker. A declared
 * content-length over the cap is refused before reading at all.
 * Unparseable bodies yield {} and the caller fails closed on shape.
 */
async function readProviderJson(response: Response): Promise<Record<string, any>> {
  const cap = AGENT_LIMITS.maxProviderResponseBytes;
  const declared = Number(response.headers?.get?.("content-length"));
  if (Number.isFinite(declared) && declared > cap) {
    await response.body?.cancel?.().catch(() => {});
    throw new OwnerzError("provider_error", "Provider returned an oversized response; the turn was stopped.", 502);
  }
  const parse = (text: string): Record<string, any> => {
    try {
      const data = JSON.parse(text) as unknown;
      return data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, any> : {};
    } catch {
      return {};
    }
  };
  const reader = response.body?.getReader?.();
  if (reader) {
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > cap) {
        await reader.cancel().catch(() => {});
        throw new OwnerzError("provider_error", "Provider returned an oversized response; the turn was stopped.", 502);
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return parse(new TextDecoder().decode(bytes));
  }
  if (typeof response.text === "function") {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > cap) {
      throw new OwnerzError("provider_error", "Provider returned an oversized response; the turn was stopped.", 502);
    }
    return parse(text);
  }
  // Test doubles without a body stream: still bound what they hand back.
  const data = await response.json().catch(() => ({})) as Record<string, any>;
  let serialized = "";
  try { serialized = JSON.stringify(data) ?? ""; } catch { return {}; }
  if (serialized.length > cap) {
    throw new OwnerzError("provider_error", "Provider returned an oversized response; the turn was stopped.", 502);
  }
  return data && typeof data === "object" && !Array.isArray(data) ? data : {};
}

export function agentToolDefinitions(allowPaidTools: boolean) { return toolDefinitions(allowPaidTools); }
function toolDefinitions(allowPaidTools: boolean) {
  const tools: Record<string, unknown>[] = [{
    type: "function",
    function: {
      name: "ownerz_catalog_search",
      description: "Search the Ownerz tool catalog (preconnected over the same registry as MCP). Free.",
      parameters: { type: "object", properties: { query: { type: "string", maxLength: 200 } }, required: ["query"] },
    },
  }];
  if (allowPaidTools) {
    tools.push({
      type: "function",
      function: {
        name: "ownerz_tool",
        description: `Run one allowlisted hosted Ownerz tool (${HOSTED_TOOL_ALLOWLIST.join(", ")}). Quoted first; refused over the credit cap.`,
        parameters: {
          type: "object",
          properties: {
            tool_id: { type: "string", enum: HOSTED_TOOL_ALLOWLIST },
            text: { type: "string", maxLength: AGENT_LIMITS.maxToolTextChars },
          },
          required: ["tool_id", "text"],
        },
      },
    });
  }
  return tools;
}

function assertCreditAmount(credits: number) {
  if (!Number.isInteger(credits) || credits <= 0 || credits > AGENT_LIMITS.maxCreditsCap + 100) {
    throw new OwnerzError("provider_error", "Credit amount out of bounds; nothing was charged.", 502);
  }
}

async function chargeCredits(env: Env, auth: AuthContext, credits: number, kind: string, reference: string) {
  assertCreditAmount(credits);
  await debitCredits(env, auth.accountId, authNetwork(auth), credits, {
    apiKeyId: auth.apiKeyId,
    ledger: {
      kind,
      reference,
      id: `led_${crypto.randomUUID()}`,
      timestamp: Math.floor(Date.now() / 1000),
    },
    insufficientDetails: false,
    insufficientMessage: `This chat reserves ${credits} credits in Ownerz-key mode. Top up or use your own Lumo session key.`,
    spendingCapMessage: "Spending cap exceeded for this session.",
  });
}

async function refundCreditsLocal(env: Env, auth: AuthContext, credits: number, kind: string, reference: string) {
  if (credits <= 0) return;
  assertCreditAmount(credits);
  await refundCredits(env, auth.accountId, authNetwork(auth), credits, {
    apiKeyId: auth.apiKeyId,
    ledger: {
      kind,
      reference,
      id: `led_${crypto.randomUUID()}`,
      timestamp: Math.floor(Date.now() / 1000),
    },
  });
}

export interface PrivateAgentChatInput {
  messages?: unknown;
  provider?: unknown;
  model?: unknown;
  max_credits?: unknown;
  api_key?: unknown;
  /** Legacy alias, accepted only for the Lumo provider. */
  lumo_api_key?: unknown;
  base_url?: unknown;
}

export interface PrivateAgentModelsInput {
  provider?: unknown;
  api_key?: unknown;
  lumo_api_key?: unknown;
  base_url?: unknown;
}

interface ValidatedToolCall {
  id: string;
  name: string;
  argumentsText: string;
  extraContent?: unknown;
}

/**
 * Validate the model's tool calls before any of them is echoed back to
 * the provider or executed: count against the remaining cap first, then
 * id/name/arguments shapes, each length-bounded. Extra provider fields
 * on the assistant message are dropped, never forwarded.
 */
function validateToolCalls(rawCalls: unknown, remaining: number, clean: (text: string) => string): ValidatedToolCall[] {
  if (!Array.isArray(rawCalls)) {
    throw new OwnerzError("provider_error", "Provider returned malformed tool calls; the turn was stopped.", 502);
  }
  if (rawCalls.length > remaining) {
    throw new OwnerzError("invalid_input", `Tool call cap reached (${AGENT_LIMITS.maxToolCalls}); chat turn stopped.`, 400);
  }
  const seenIds = new Set<string>();
  return rawCalls.map((call) => {
    if (!call || typeof call !== "object" || Array.isArray(call)) {
      throw new OwnerzError("provider_error", "Provider returned a malformed tool call; the turn was stopped.", 502);
    }
    const { id, function: fn, extra_content: extraContent } = call as { id?: unknown; function?: unknown; extra_content?: unknown };
    if (typeof id !== "string" || !id || id.length > AGENT_LIMITS.maxToolCallIdChars
      || /[\s\u0000-\u001f\u007f]/.test(id) || seenIds.has(id)) {
      throw new OwnerzError("provider_error", "Provider returned a malformed tool call id; the turn was stopped.", 502);
    }
    seenIds.add(id);
    if (!fn || typeof fn !== "object" || Array.isArray(fn)) {
      throw new OwnerzError("provider_error", "Provider returned a malformed tool call; the turn was stopped.", 502);
    }
    const { name, arguments: args } = fn as { name?: unknown; arguments?: unknown };
    if (typeof name !== "string" || !name || name.length > 64) {
      throw new OwnerzError("provider_error", "Lumo returned a malformed tool name; the turn was stopped.", 502);
    }
    if (args !== undefined && typeof args !== "string") {
      throw new OwnerzError("provider_error", "Lumo returned malformed tool arguments; the turn was stopped.", 502);
    }
    const argumentsText = typeof args === "string" ? args : "{}";
    if (argumentsText.length > AGENT_LIMITS.maxToolArgumentsChars) {
      throw new OwnerzError("invalid_input", "Tool arguments exceed the size cap; chat turn stopped.", 413);
    }
    let boundedExtra: unknown;
    if (extraContent !== undefined) {
      try {
        const serialized = JSON.stringify(extraContent) ?? "";
        if (serialized.length <= 8192 && !clean(serialized).includes("[redacted]")) boundedExtra = JSON.parse(serialized);
      } catch { boundedExtra = undefined; }
    }
    return { id, name, argumentsText: clean(argumentsText), extraContent: boundedExtra };
  });
}

function parseToolArguments(argumentsText: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(argumentsText);
  } catch {
    throw new OwnerzError("invalid_input", "Tool arguments were not valid JSON; chat turn stopped.", 400);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new OwnerzError("invalid_input", "Tool arguments must be a JSON object; chat turn stopped.", 400);
  }
  return parsed as Record<string, unknown>;
}


/** Extract and wipe the session key from an input object. The legacy
 *  lumo_api_key alias is accepted only for Lumo, so a key captured for
 *  one provider can never be replayed against another by field name. */
function takeSessionKey(input: { api_key?: unknown; lumo_api_key?: unknown; base_url?: unknown }, provider: AgentProvider): string {
  if (input.base_url !== undefined) {
    delete input.base_url;
    delete input.api_key;
    delete input.lumo_api_key;
    throw new OwnerzError("invalid_input", "Custom base URLs are not accepted in hosted mode (SSRF and key-exfiltration risk). Generic OpenAI-compatible endpoints run in the local agent only. Nothing was charged.", 400);
  }
  if (input.lumo_api_key !== undefined && provider.id !== "lumo") {
    delete input.lumo_api_key;
    delete input.api_key;
    throw new OwnerzError("invalid_input", "That key field belongs to Proton Lumo. Switch provider in Parameters and paste that provider's own key; keys are wiped on switch. Nothing was charged.", 400);
  }
  const raw = input.api_key !== undefined ? input.api_key : input.lumo_api_key;
  delete input.api_key;
  delete input.lumo_api_key;
  if (raw !== undefined && typeof raw !== "string") {
    throw new OwnerzError("invalid_input", `That ${provider.label} key shape is not valid. Paste the key exactly as the provider showed it; nothing was charged.`, 400);
  }
  const key = typeof raw === "string" ? raw.trim() : "";
  if (key && !validKeyShape(key)) {
    throw new OwnerzError("invalid_input", `That ${provider.label} key shape is not valid. Paste the key exactly as the provider showed it; nothing was charged.`, 400);
  }
  return key;
}

/** Dynamic model discovery against the provider's fixed /models URL.
 *  Failure falls back to the curated registry list, labeled as such. */
export async function privateAgentModels(
  input: PrivateAgentModelsInput,
  fetchImpl: typeof fetch = fetch,
) {
  const provider = parseProvider(input.provider);
  const sessionKey = takeSessionKey(input, provider);
  if (sessionKey && provider.transport === "direct_browser") {
    throw new OwnerzError("invalid_input",
      `${provider.label} model discovery runs directly from your browser; Ownerz does not accept that key. Nothing was charged.`, 400);
  }
  const clean = (text: string) => redactSecrets(text, [sessionKey].filter(Boolean));
  const curated = provider.models.map((m) => ({
    id: m.id, label: m.label, tool_calling: m.toolCalling,
    input_usd_per_1m: m.inputUsdPer1M, output_usd_per_1m: m.outputUsdPer1M,
  }));
  const url = discoveryUrl(provider);
  if (!url || (!sessionKey && !provider.discoveryPublic)) {
    return {
      provider: provider.id, source: "curated", models: curated,
      note: !url
        ? `${provider.label} has no model discovery endpoint; curated list shown.`
        : `Paste your ${provider.label} key to discover its live models; curated list shown.`,
    };
  }
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: providerHeaders(provider, sessionKey),
      signal: AbortSignal.timeout(15_000),
    });
    const data = await readProviderJson(response);
    if (!response.ok) throw new Error(`discovery returned ${response.status}`);
    const discovered = parseDiscoveredModels(provider, data);
    if (!discovered.length) throw new Error("discovery returned no models");
    return {
      provider: provider.id, source: "provider_discovery",
      models: discovered.map((m) => ({
        id: m.id, label: m.label, tool_calling: m.toolCalling,
        input_usd_per_1m: m.inputUsdPer1M, output_usd_per_1M: m.outputUsdPer1M,
      })),
      note: "Tool calling is labeled where the provider reports it; unknown is not a promise.",
    };
  } catch (error) {
    const detail = cleanBounded(clean, error instanceof Error ? error.message : "discovery failed", 160);
    return {
      provider: provider.id, source: "curated", models: curated,
      note: `Live model discovery failed (${detail}); curated list shown.`,
    };
  }
}

export async function privateAgentChat(
  env: Env,
  auth: AuthContext,
  input: PrivateAgentChatInput,
  fetchImpl: typeof fetch = fetch,
) {
  const provider = parseProvider(input.provider);
  const model = parseModel(input.model, provider);
  const rawMessages = cleanMessages(input.messages);
  const cap = parseCreditsCap(input.max_credits);
  // A present-but-malformed session key fails closed: it must never fall
  // back to the Ownerz server key and silently spend Ownerz credits.
  const sessionKey = takeSessionKey(input, provider);
  if (sessionKey && provider.transport === "direct_browser") {
    throw new OwnerzError("invalid_input",
      `${provider.label} is called directly from your browser with your own key; Ownerz does not accept or proxy that key. Use the chat page, which keeps the key in tab memory. Nothing was charged.`, 400);
  }
  // Central Ownerz-key mode exists only for Proton Lumo curated models.
  const rawCentralKey = provider.id === "lumo" ? (env.LUMO_API_KEY?.trim() ?? "") : "";
  const centralKey = validKeyShape(rawCentralKey) ? rawCentralKey : "";
  const key = sessionKey || centralKey;
  const secrets = [...new Set([sessionKey, rawCentralKey].filter(Boolean))];
  const clean = (text: string) => redactSecrets(text, secrets);
  const mode = sessionKey ? "session_key" : "ownerz_key";
  if (mode === "ownerz_key" && key && !(model in AGENT_MODELS)) {
    throw new OwnerzError("invalid_input", "Ownerz-hosted mode covers Lumo Lite and Lumo Max only. Paste your own key for other models. Nothing was charged.", 400);
  }
  // Ownerz-key inference is metered and mainnet-only; session-key mode
  // pays the chosen provider directly and runs on either network.
  if (key) assertToolAvailableOnNetwork("private_agent", authNetwork(auth), mode);
  if (!key) {
    throw new OwnerzError(
      "provider_not_enabled",
      provider.id === "lumo"
        ? "No Lumo key yet: paste your own Lumo API key in the chat (tab memory only, never stored), or the Ownerz-hosted mode switches on when its server key is configured. No credits were charged."
        : `No ${provider.label} key yet: paste your own ${provider.label} API key in Parameters (tab memory only, never stored or logged). You pay ${provider.label} directly; Ownerz charges no inference credits. No credits were charged.`,
      503,
    );
  }

  // A key pasted into the chat text itself is stripped before the prompt
  // reaches the provider, any tool, or any stored job result.
  const messages = rawMessages.map((m) => ({ role: m.role, content: clean(m.content) }));
  const reference = `agent_${crypto.randomUUID()}`;
  const reserve = mode === "ownerz_key" ? AGENT_MODELS[model as AgentModel].reserveCredits : 0;
  if (reserve > 0) await chargeCredits(env, auth, reserve, "private_agent_reserve", reference);

  const wire: WireMessage[] = [
    {
      role: "system",
      content: [
        "You are the Ownerz Private Agent, chatting with the user.",
        "Ownerz tools are preconnected: search the catalog freely; run hosted tools only when useful and within the credit cap.",
        "Be concise and direct. Never ask for passwords, private keys, viewing keys, or API keys.",
        "You have no shell, file-write, or arbitrary-network tool.",
      ].join("\n"),
    },
    ...messages,
  ];
  const tools = toolDefinitions(cap > 0);
  const trace: { tool: string; ok: boolean; credits?: number }[] = [];
  let toolCalls = 0;
  let creditsSpent = 0;
  const usage = { input_tokens: 0, output_tokens: 0 };
  const deadline = Date.now() + AGENT_LIMITS.overallTimeoutMs;
  let reserveSettled = false;

  try {
    for (let step = 1; step <= AGENT_LIMITS.maxSteps; step++) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        throw new OwnerzError("provider_error", "The private agent turn timed out. No key was stored; try again.", 504);
      }
      const request = buildProviderRequest(provider, model, wire, tools, AGENT_LIMITS.maxOutputTokens);
      const response = await fetchImpl(request.url, {
        method: "POST",
        headers: providerHeaders(provider, key),
        body: JSON.stringify(request.body),
        signal: AbortSignal.timeout(Math.min(AGENT_LIMITS.timeoutMs, remainingMs)),
      });
      const data = await readProviderJson(response);
      if (!response.ok) {
        // Never echo the key or the request back.
        const rawDetail = data?.error?.message ?? data?.error ?? "request failed";
        const detail = cleanBounded(clean, typeof rawDetail === "string" ? rawDetail : "request failed", 200);
        throw new OwnerzError("provider_error", `${provider.label} returned ${response.status}: ${detail}`, response.status === 401 ? 401 : 502);
      }
      const reply = normalizeProviderReply(provider, data);
      if (!reply) {
        throw new OwnerzError("provider_error", `${provider.label} returned a malformed message; the turn was stopped.`, 502);
      }
      usage.input_tokens += boundedTokens(reply.inputTokens);
      usage.output_tokens += boundedTokens(reply.outputTokens);
      const calls = reply.toolCalls === undefined ? [] : validateToolCalls(
        reply.toolCalls, AGENT_LIMITS.maxToolCalls - toolCalls, clean,
      );
      if (!calls.length) {
        const curated = provider.models.find((m) => m.id === model);
        const costUsd = curated?.inputUsdPer1M != null && curated?.outputUsdPer1M != null
          ? (usage.input_tokens * curated.inputUsdPer1M + usage.output_tokens * curated.outputUsdPer1M) / 1_000_000
          : null;
        let inferenceCredits = 0;
        if (reserve > 0) {
          inferenceCredits = Math.min(reserve, Math.max(1, Math.ceil((costUsd ?? 0) * 200))); // declared 2x markup
          await refundCreditsLocal(env, auth, reserve - inferenceCredits, "private_agent_refund", reference);
          reserveSettled = true;
        }
        return {
          answer: cleanBounded(clean, reply.content, AGENT_LIMITS.maxAnswerChars),
          provider: provider.id, provider_label: provider.label,
          privacy_tier: provider.privacyTier,
          model, mode, steps: step, tool_calls: toolCalls, trace,
          credits_spent: creditsSpent, inference_credits: inferenceCredits,
          usage, lumo_usage: usage,
          provider_cost_usd_estimate: costUsd === null ? null : Number(costUsd.toFixed(6)),
          lumo_cost_usd_estimate: provider.id === "lumo" ? Number((costUsd ?? 0).toFixed(6)) : null,
          key_custody: mode === "session_key" ? "tab_memory_only_never_stored_or_logged" : "ownerz_server_secret",
        };
      }
      // Rebuild the assistant turn from validated fields only: unknown
      // provider fields (reasoning traces, oversized blobs, echoes) are
      // never forwarded to the next provider request.
      wire.push({
        role: "assistant",
        content: reply.content
          ? cleanBounded(clean, reply.content, AGENT_LIMITS.maxMessageChars)
          : null,
        ...(reply.reasoningContent && provider.echoReasoningContent
          ? { reasoning_content: cleanBounded(clean, reply.reasoningContent, 8192) } : {}),
        tool_calls: calls.map((call) => ({
          id: call.id,
          type: "function" as const,
          function: { name: call.name, arguments: call.argumentsText },
          ...(call.extraContent !== undefined ? { extra_content: call.extraContent } : {}),
        })),
      });
      for (const call of calls) {
        toolCalls += 1;
        const args = parseToolArguments(call.argumentsText);
        let result: unknown;
        let charged = 0;
        if (call.name === "ownerz_catalog_search") {
          if (typeof args.query !== "string") {
            throw new OwnerzError("invalid_input", "Catalog search needs a text query; chat turn stopped.", 400);
          }
          result = searchTools(cleanBounded(clean, args.query, 200)).slice(0, 8)
            .map((t) => ({ id: t.id, title: t.title, price_credits: t.baseCredits, execution: t.execution ?? "hosted", marginal_cost: t.marginal_cost, networks: t.networks }));
        } else if (call.name === "ownerz_tool" && cap > 0) {
          const toolId = typeof args.tool_id === "string" ? args.tool_id : "";
          if (!HOSTED_TOOL_ALLOWLIST.includes(toolId)) {
            throw new OwnerzError("invalid_input", `Tool not allowlisted: ${cleanBounded(clean, toolId, 64)}`, 400);
          }
          if (typeof args.text !== "string") {
            throw new OwnerzError("invalid_input", "Hosted tool needs text input; chat turn stopped.", 400);
          }
          if (args.text.length > AGENT_LIMITS.maxToolTextChars) {
            // Refuse rather than truncate: a silently shortened scan or
            // redaction would report on text the model never sent.
            throw new OwnerzError("invalid_input", `Tool text exceeds ${AGENT_LIMITS.maxToolTextChars} characters; tool not run.`, 413);
          }
          const toolInput = { text: clean(args.text) };
          const quoted = Number(quote(toolId, toolInput, authNetwork(auth)).credits);
          if (!Number.isInteger(quoted) || quoted < 0 || creditsSpent + quoted > cap) {
            throw new OwnerzError("spending_cap_exceeded", `Quote ${Number.isFinite(quoted) ? quoted : "unknown"} credits would exceed your ${cap}-credit cap; tool not run.`, 402);
          }
          result = await runTool(env, auth, toolId, toolInput, `agent-${crypto.randomUUID()}`);
          charged = quoted;
          creditsSpent += quoted;
        } else {
          throw new OwnerzError("invalid_input", `Tool not available in this chat: ${cleanBounded(clean, call.name, 64)}`, 400);
        }
        trace.push({ tool: call.name, ok: true, ...(charged ? { credits: charged } : {}) });
        let serialized: string;
        try {
          serialized = JSON.stringify(result) ?? "null";
        } catch {
          serialized = JSON.stringify({ error: "tool result omitted: not serializable" });
        }
        wire.push({
          role: "tool", tool_call_id: call.id,
          content: cleanBounded(clean, serialized, AGENT_LIMITS.maxToolResultChars),
        });
      }
    }
    throw new OwnerzError("invalid_input", `Step cap reached (${AGENT_LIMITS.maxSteps}); chat turn stopped.`, 400);
  } catch (error) {
    if (reserve > 0 && !reserveSettled) await refundCreditsLocal(env, auth, reserve, "private_agent_refund", reference).catch(() => {});
    // Last line of defense: no error leaving this runtime may carry the
    // key, whatever layer produced it (provider, tool, network, D1).
    if (error instanceof OwnerzError) {
      let details: Record<string, unknown> = {};
      try {
        const serialized = JSON.stringify(error.details ?? {});
        if (serialized.length <= 8_192) details = JSON.parse(clean(serialized)) as Record<string, unknown>;
      } catch {
        details = {};
      }
      throw new OwnerzError(error.code, cleanBounded(clean, error.message, 500), error.status, details);
    }
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      throw new OwnerzError("provider_error", "The private agent turn timed out. No key was stored; try again.", 504);
    }
    throw new OwnerzError("provider_error", "The private agent turn failed before completing. No key was stored; try again.", 502);
  }
}

export interface PrivateAgentToolInput {
  name?: unknown;
  arguments?: unknown;
  max_credits?: unknown;
  credits_spent?: unknown;
}

/**
 * One Ownerz tool call for the browser-direct agent loop: the model
 * call happens in the user's tab, only the tool execution (quote, cap,
 * receipt) touches Ownerz. Same allowlist and caps as the proxy loop.
 */
export async function privateAgentToolCall(env: Env, auth: AuthContext, input: PrivateAgentToolInput) {
  const cap = parseCreditsCap(input.max_credits);
  const spentRaw = input.credits_spent;
  const creditsSpent = typeof spentRaw === "number" && Number.isInteger(spentRaw) && spentRaw >= 0 && spentRaw <= AGENT_LIMITS.maxCreditsCap
    ? spentRaw : 0;
  const name = typeof input.name === "string" ? input.name : "";
  const args = input.arguments && typeof input.arguments === "object" && !Array.isArray(input.arguments)
    ? input.arguments as Record<string, unknown> : null;
  if (!args) throw new OwnerzError("invalid_input", "Tool arguments must be a JSON object.", 400);
  if (JSON.stringify(args).length > AGENT_LIMITS.maxToolArgumentsChars) {
    throw new OwnerzError("invalid_input", "Tool arguments exceed the size cap; tool not run.", 413);
  }
  const clean = (text: string) => redactSecrets(text, []);
  if (name === "ownerz_catalog_search") {
    if (typeof args.query !== "string") throw new OwnerzError("invalid_input", "Catalog search needs a text query.", 400);
    const result = searchTools(cleanBounded(clean, args.query, 200)).slice(0, 8)
      .map((t) => ({ id: t.id, title: t.title, price_credits: t.baseCredits, execution: t.execution ?? "hosted", marginal_cost: t.marginal_cost, networks: t.networks }));
    return { tool: name, ok: true, credits_charged: 0, credits_spent: creditsSpent, result };
  }
  if (name === "ownerz_tool") {
    if (cap <= 0) throw new OwnerzError("spending_cap_exceeded", "Hosted tools need a credit cap above zero in Parameters; tool not run.", 402);
    const toolId = typeof args.tool_id === "string" ? args.tool_id : "";
    if (!HOSTED_TOOL_ALLOWLIST.includes(toolId)) {
      throw new OwnerzError("invalid_input", `Tool not allowlisted: ${cleanBounded(clean, toolId, 64)}`, 400);
    }
    if (typeof args.text !== "string") throw new OwnerzError("invalid_input", "Hosted tool needs text input.", 400);
    if (args.text.length > AGENT_LIMITS.maxToolTextChars) {
      throw new OwnerzError("invalid_input", `Tool text exceeds ${AGENT_LIMITS.maxToolTextChars} characters; tool not run.`, 413);
    }
    const toolInput = { text: clean(args.text) };
    const quoted = Number(quote(toolId, toolInput, authNetwork(auth)).credits);
    if (!Number.isInteger(quoted) || quoted < 0 || creditsSpent + quoted > cap) {
      throw new OwnerzError("spending_cap_exceeded", `Quote ${Number.isFinite(quoted) ? quoted : "unknown"} credits would exceed your ${cap}-credit cap; tool not run.`, 402);
    }
    const result = await runTool(env, auth, toolId, toolInput, `agent-${crypto.randomUUID()}`);
    return { tool: name, ok: true, credits_charged: quoted, credits_spent: creditsSpent + quoted, result };
  }
  throw new OwnerzError("invalid_input", `Tool not available in this chat: ${cleanBounded(clean, name, 64)}`, 400);
}
