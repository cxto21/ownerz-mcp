// Provider adapters: one internal wire shape, three adapter families.
// OpenAI-compatible covers Lumo/OpenRouter/OpenAI/Xiaomi/Groq/
// DeepSeek/Mistral/xAI; Anthropic and Gemini use their native APIs
// because their OpenAI-compatibility layers are explicitly beta /
// not production-grade. All requests go to fixed registry URLs.

import type { AgentProvider } from "./private-agent-providers";

export interface WireToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
  /** Provider continuation data that must round-trip (Gemini thought
   *  signature, Xiaomi/DeepSeek reasoning_content). Bounded by caller. */
  extra_content?: unknown;
}

export type WireMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: WireToolCall[]; reasoning_content?: string }
  | { role: "tool"; tool_call_id: string; content: string };

export interface NormalizedReply {
  content: string;
  toolCalls: unknown;
  reasoningContent?: string;
  inputTokens: unknown;
  outputTokens: unknown;
}

export function providerHeaders(provider: AgentProvider, key: string): Record<string, string> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (!key) return headers;
  if (provider.authHeader === "bearer") headers.authorization = `Bearer ${key}`;
  else headers[provider.authHeader] = key;
  if (provider.adapter === "anthropic_messages") headers["anthropic-version"] = "2023-06-01";
  if (provider.id === "openrouter") {
    headers["http-referer"] = "https://ownerz.naiamstudio.com";
    headers["x-title"] = "Ownerz Private Agent";
  }
  return headers;
}

function sanitizeSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeSchema);
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    // Gemini functionDeclarations accept an OpenAPI subset only.
    if (k === "maxLength" || k === "additionalProperties" || k === "$schema") continue;
    out[k] = sanitizeSchema(v);
  }
  return out;
}

export function buildProviderRequest(
  provider: AgentProvider,
  model: string,
  wire: WireMessage[],
  tools: Record<string, unknown>[],
  maxOutputTokens: number,
): { url: string; body: Record<string, unknown> } {
  const system = wire.filter((m) => m.role === "system").map((m) => m.content).join("\n");
  const rest = wire.filter((m) => m.role !== "system");

  if (provider.adapter === "anthropic_messages") {
    const messages: { role: string; content: unknown }[] = [];
    for (const m of rest) {
      if (m.role === "tool") {
        // Anthropic expects all tool_result blocks for one assistant
        // turn in a single user message.
        const block = { type: "tool_result", tool_use_id: m.tool_call_id, content: m.content };
        const last = messages[messages.length - 1];
        if (last && last.role === "user" && Array.isArray(last.content)
          && (last.content[0] as any)?.type === "tool_result") {
          (last.content as unknown[]).push(block);
        } else messages.push({ role: "user", content: [block] });
        continue;
      }
      if (m.role === "assistant" && m.tool_calls?.length) {
        const content: Record<string, unknown>[] = [];
        if (m.content) content.push({ type: "text", text: m.content });
        for (const call of m.tool_calls) {
          let input: unknown = {};
          try { input = JSON.parse(call.function.arguments); } catch { input = {}; }
          content.push({ type: "tool_use", id: call.id, name: call.function.name, input });
        }
        messages.push({ role: "assistant", content });
        continue;
      }
      messages.push({ role: m.role, content: m.content ?? "" });
    }
    return {
      url: `${provider.baseUrl}/messages`,
      body: {
        model, system, messages, max_tokens: maxOutputTokens, temperature: 0.2,
        tools: tools.map((t) => {
          const fn = (t as any).function;
          return { name: fn.name, description: fn.description, input_schema: fn.parameters };
        }),
      },
    };
  }

  if (provider.adapter === "gemini_generate_content") {
    const toolNameById = new Map<string, string>();
    for (const m of rest) {
      if (m.role === "assistant") for (const c of m.tool_calls ?? []) toolNameById.set(c.id, c.function.name);
    }
    const contents = rest.map((m) => {
      if (m.role === "tool") {
        let response: unknown;
        try { response = JSON.parse(m.content); } catch { response = { result: m.content }; }
        if (!response || typeof response !== "object" || Array.isArray(response)) response = { result: response };
        return {
          role: "user",
          parts: [{ functionResponse: { name: toolNameById.get(m.tool_call_id) ?? "ownerz_tool", response } }],
        };
      }
      if (m.role === "assistant" && m.tool_calls?.length) {
        const parts: Record<string, unknown>[] = [];
        if (m.content) parts.push({ text: m.content });
        for (const call of m.tool_calls) {
          let args: unknown = {};
          try { args = JSON.parse(call.function.arguments); } catch { args = {}; }
          const part: Record<string, unknown> = { functionCall: { name: call.function.name, args } };
          const sig = (call.extra_content as any)?.google?.thought_signature
            ?? (call.extra_content as any)?.thoughtSignature;
          if (typeof sig === "string" && sig.length <= 8192) part.thoughtSignature = sig;
          parts.push(part);
        }
        return { role: "model", parts };
      }
      return { role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content ?? "" }] };
    });
    return {
      url: `${provider.baseUrl}/models/${encodeURIComponent(model)}:generateContent`,
      body: {
        systemInstruction: { parts: [{ text: system }] },
        contents,
        tools: [{
          functionDeclarations: tools.map((t) => {
            const fn = (t as any).function;
            return { name: fn.name, description: fn.description, parameters: sanitizeSchema(fn.parameters) };
          }),
        }],
        generationConfig: { maxOutputTokens, temperature: 0.2 },
      },
    };
  }

  return {
    url: `${provider.baseUrl}/chat/completions`,
    body: {
      model,
      messages: wire.map((m) => {
        if (m.role === "assistant" && m.tool_calls?.length) {
          return {
            role: "assistant",
            content: m.content,
            ...(m.reasoning_content ? { reasoning_content: m.reasoning_content } : {}),
            tool_calls: m.tool_calls.map((c) => ({
              id: c.id, type: "function",
              function: { name: c.function.name, arguments: c.function.arguments },
              ...(c.extra_content !== undefined ? { extra_content: c.extra_content } : {}),
            })),
          };
        }
        return m;
      }),
      tools,
      tool_choice: "auto",
      max_tokens: maxOutputTokens,
      temperature: 0.2,
    },
  };
}

/** Strict text extraction: a non-text answer shape is malformed and
 *  fails closed (null), never coerced to an empty answer. Null content
 *  is only valid alongside tool calls. */
function textFromContent(content: unknown, hasToolCalls: boolean): string | null {
  if (typeof content === "string") return content;
  if (content === null || content === undefined) return hasToolCalls ? "" : null;
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const part of content) {
      if (!part || typeof part !== "object" || Array.isArray(part)
        || typeof (part as any).text !== "string") return null;
      parts.push((part as any).text);
    }
    return parts.join("");
  }
  return null;
}

export function normalizeProviderReply(provider: AgentProvider, data: Record<string, any>): NormalizedReply | null {
  if (provider.adapter === "anthropic_messages") {
    if (!Array.isArray(data.content)) return null;
    const text = data.content.filter((b: any) => b?.type === "text").map((b: any) => b.text ?? "").join("");
    const calls = data.content.filter((b: any) => b?.type === "tool_use").map((b: any) => ({
      id: b.id,
      type: "function",
      function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) },
    }));
    return {
      content: text,
      toolCalls: calls.length ? calls : undefined,
      inputTokens: data.usage?.input_tokens,
      outputTokens: data.usage?.output_tokens,
    };
  }
  if (provider.adapter === "gemini_generate_content") {
    const parts = data.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return null;
    const text = parts.map((p: any) => (typeof p?.text === "string" ? p.text : "")).join("");
    const calls = parts.filter((p: any) => p?.functionCall).map((p: any, i: number) => ({
      id: `gemini_call_${i + 1}`,
      type: "function",
      function: {
        name: p.functionCall.name,
        arguments: JSON.stringify(p.functionCall.args ?? {}),
      },
      ...(typeof p.thoughtSignature === "string"
        ? { extra_content: { google: { thought_signature: p.thoughtSignature.slice(0, 8192) } } }
        : {}),
    }));
    return {
      content: text,
      toolCalls: calls.length ? calls : undefined,
      inputTokens: data.usageMetadata?.promptTokenCount,
      outputTokens: data.usageMetadata?.candidatesTokenCount,
    };
  }
  const message = Array.isArray(data.choices) ? data.choices[0]?.message : undefined;
  if (!message || typeof message !== "object" || Array.isArray(message)) return null;
  const content = textFromContent(message.content, Array.isArray(message.tool_calls));
  if (content === null) return null;
  return {
    content,
    toolCalls: message.tool_calls,
    reasoningContent: typeof message.reasoning_content === "string"
      ? message.reasoning_content.slice(0, 8192)
      : undefined,
    inputTokens: data.usage?.prompt_tokens ?? data.usage?.input_tokens,
    outputTokens: data.usage?.completion_tokens ?? data.usage?.output_tokens,
  };
}

/** Fixed discovery URL per provider; null when discovery is unsupported. */
export function discoveryUrl(provider: AgentProvider): string | null {
  if (!provider.discovery) return null;
  if (provider.id === "openrouter") {
    return `${provider.baseUrl}/models?supported_parameters=tools&output_modalities=text`;
  }
  return `${provider.baseUrl}/models`;
}

export interface DiscoveredModel {
  id: string;
  label: string;
  toolCalling: boolean | null;
  inputUsdPer1M: number | null;
  outputUsdPer1M: number | null;
}

const perMillion = (perToken: unknown): number | null => {
  const n = typeof perToken === "string" ? Number(perToken) : NaN;
  return Number.isFinite(n) && n >= 0 ? Number((n * 1_000_000).toFixed(6)) : null;
};

export function parseDiscoveredModels(provider: AgentProvider, data: Record<string, any>): DiscoveredModel[] {
  const curated = new Map(provider.models.map((m) => [m.id, m]));
  const out: DiscoveredModel[] = [];
  const push = (id: unknown, label: unknown, toolCalling: boolean | null,
    inputUsdPer1M: number | null = null, outputUsdPer1M: number | null = null) => {
    if (typeof id !== "string" || !id || id.length > 160 || out.some((m) => m.id === id)) return;
    const known = curated.get(id);
    out.push({
      id,
      label: typeof label === "string" && label ? label.slice(0, 120) : known?.label ?? id,
      toolCalling: known ? known.toolCalling : toolCalling,
      inputUsdPer1M: known?.inputUsdPer1M ?? inputUsdPer1M,
      outputUsdPer1M: known?.outputUsdPer1M ?? outputUsdPer1M,
    });
  };

  if (provider.adapter === "gemini_generate_content") {
    for (const m of Array.isArray(data.models) ? data.models : []) {
      const methods = Array.isArray(m?.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
      if (!methods.includes("generateContent")) continue;
      push(String(m?.name ?? "").replace(/^models\//, ""), m?.displayName, null);
    }
  } else {
    for (const m of Array.isArray(data.data) ? data.data : []) {
      const supported = Array.isArray(m?.supported_parameters) ? m.supported_parameters : null;
      push(
        m?.id,
        m?.name ?? m?.display_name,
        supported ? supported.includes("tools") : null,
        perMillion(m?.pricing?.prompt),
        perMillion(m?.pricing?.completion),
      );
    }
  }
  // Tool-capable first, then unknown, documented no-tools last; bounded.
  const rank = (m: DiscoveredModel) => (m.toolCalling === true ? 0 : m.toolCalling === null ? 1 : 2);
  return out.sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id)).slice(0, 200);
}
