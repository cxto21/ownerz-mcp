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
// 2. Ownerz key (gated): if the LUMO_API_KEY Worker secret is set,
//    users need no Proton plan and inference is billed in Ownerz
//    credits, reserved at the bounded worst case and settled on
//    reported usage at a declared 2x markup, refunding the difference.
//    The secret is not set today and setting it is a spend decision.

import { quote, runTool } from "./core";
import { searchTools } from "./catalog";
import { OwnerzError, type AuthContext, type Env } from "./types";
import { redactSecrets } from "./secret-redaction";

export const LUMO_BASE_URL = "https://lumo-api.proton.me/v1";
export const AGENT_MODELS = {
  "lumo-lite": { inputUsdPer1M: 0.25, outputUsdPer1M: 1.0, reserveCredits: 15 },
  "lumo-max": { inputUsdPer1M: 1.5, outputUsdPer1M: 5.0, reserveCredits: 75 },
} as const;
export type AgentModel = keyof typeof AGENT_MODELS;

export const AGENT_LIMITS = {
  maxMessages: 20,
  maxMessageChars: 8_000,
  maxTotalChars: 16_000,
  maxSteps: 6,
  maxToolCalls: 4,
  maxOutputTokens: 1_024,
  maxToolResultChars: 12_000,
  timeoutMs: 60_000,
};

const HOSTED_TOOL_ALLOWLIST = ["detect_pii", "secret_scan", "json_validate_repair", "redact_pii", "summarize"];

export function privateAgentStatus(env: Env) {
  const central = Boolean(env.LUMO_API_KEY);
  return {
    runtime: "workers_remote_chat",
    central_key_configured: central,
    modes: central ? ["ownerz_key_credits", "session_key"] : ["session_key"],
    session_key_custody: "tab_memory_only_sent_per_message_never_stored_or_logged",
    local_zero_custody_path: "context-agent/bin/ownerz-agent.mjs --chat",
    tools_preconnected: ["ownerz_catalog_search", ...HOSTED_TOOL_ALLOWLIST.map((t) => `ownerz_tool:${t}`)],
    limits: AGENT_LIMITS,
    models: Object.fromEntries(Object.entries(AGENT_MODELS).map(([id, m]) => [id, {
      input_usd_per_1m: m.inputUsdPer1M, output_usd_per_1m: m.outputUsdPer1M,
      central_reserve_credits: m.reserveCredits,
    }])),
    honest_limits: "Lumo sees prompts plaintext at Proton (declared processor, not end-to-end encrypted, no announced PQC layer). Session keys pass through the Worker in memory; the local agent is the zero-custody path.",
  };
}

type ChatMessage = { role: "user" | "assistant"; content: string };

function cleanMessages(raw: unknown): ChatMessage[] {
  if (!Array.isArray(raw) || !raw.length) throw new OwnerzError("invalid_input", "Send at least one message.", 400);
  const messages = raw
    .filter((m): m is ChatMessage => Boolean(m) && typeof m === "object"
      && ((m as ChatMessage).role === "user" || (m as ChatMessage).role === "assistant")
      && typeof (m as ChatMessage).content === "string" && (m as ChatMessage).content.trim().length > 0)
    .slice(-AGENT_LIMITS.maxMessages)
    .map((m) => ({ role: m.role, content: m.content.slice(0, AGENT_LIMITS.maxMessageChars) }));
  if (!messages.length || messages[messages.length - 1].role !== "user") {
    throw new OwnerzError("invalid_input", "The last message must be from the user.", 400);
  }
  let total = messages.reduce((n, m) => n + m.content.length, 0);
  while (messages.length > 1 && total > AGENT_LIMITS.maxTotalChars) total -= messages.shift()!.content.length;
  return messages;
}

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
            text: { type: "string", maxLength: 20_000 },
          },
          required: ["tool_id", "text"],
        },
      },
    });
  }
  return tools;
}

async function chargeCredits(env: Env, auth: AuthContext, credits: number, kind: string, reference: string) {
  const debit = await env.DB.prepare(
    "UPDATE accounts SET balance_credits = balance_credits - ?, spent_credits = spent_credits + ? WHERE id = ? AND balance_credits >= ?",
  ).bind(credits, credits, auth.accountId, credits).run();
  if (!debit.meta.changes) {
    throw new OwnerzError("insufficient_balance", `This chat reserves ${credits} credits in Ownerz-key mode. Top up or use your own Lumo session key.`, 402);
  }
  const spendKey = await env.DB.prepare(
    `UPDATE api_keys SET spent_credits = spent_credits + ?
      WHERE id = ? AND revoked_at IS NULL AND expires_at > ? AND spent_credits + ? <= spending_cap_credits`,
  ).bind(credits, auth.apiKeyId, Math.floor(Date.now() / 1000), credits).run();
  if (!spendKey.meta.changes) {
    await env.DB.prepare(
      "UPDATE accounts SET balance_credits = balance_credits + ?, spent_credits = spent_credits - ? WHERE id = ?",
    ).bind(credits, credits, auth.accountId).run();
    throw new OwnerzError("spending_cap_exceeded", "Spending cap exceeded for this session.", 402);
  }
  await env.DB.prepare(
    "INSERT INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).bind(`led_${crypto.randomUUID()}`, auth.accountId, kind, -credits, reference, Math.floor(Date.now() / 1000)).run();
}

async function refundCredits(env: Env, auth: AuthContext, credits: number, kind: string, reference: string) {
  if (credits <= 0) return;
  await env.DB.batch([
    env.DB.prepare("UPDATE accounts SET balance_credits = balance_credits + ?, spent_credits = spent_credits - ? WHERE id = ?")
      .bind(credits, credits, auth.accountId),
    env.DB.prepare("UPDATE api_keys SET spent_credits = spent_credits - ? WHERE id = ?").bind(credits, auth.apiKeyId),
    env.DB.prepare("INSERT INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(`led_${crypto.randomUUID()}`, auth.accountId, kind, credits, reference, Math.floor(Date.now() / 1000)),
  ]);
}

export interface PrivateAgentChatInput {
  messages?: unknown;
  model?: unknown;
  max_credits?: unknown;
  lumo_api_key?: unknown;
}

export async function privateAgentChat(
  env: Env,
  auth: AuthContext,
  input: PrivateAgentChatInput,
  fetchImpl: typeof fetch = fetch,
) {
  const model: AgentModel = input.model === "lumo-max" ? "lumo-max" : "lumo-lite";
  const rawMessages = cleanMessages(input.messages);
  const cap = Math.max(0, Math.min(1000, Math.floor(Number(input.max_credits) || 0)));
  const rawSessionKey = typeof input.lumo_api_key === "string" ? input.lumo_api_key.trim() : "";
  // Isolated handling: take the key out of the input object immediately so
  // no later serialization of the request can carry it, and reject shapes
  // that cannot be a key instead of silently truncating them.
  delete input.lumo_api_key;
  if (rawSessionKey.length > 512 || /[\s\u0000-\u001f\u007f]/.test(rawSessionKey)) {
    throw new OwnerzError("invalid_input", "That Lumo key shape is not valid. Paste the key exactly as Proton showed it; nothing was charged.", 400);
  }
  const sessionKey = rawSessionKey;
  const centralKey = env.LUMO_API_KEY?.trim() ?? "";
  const key = sessionKey || centralKey;
  const secrets = [sessionKey, centralKey].filter(Boolean);
  const clean = (text: string) => redactSecrets(text, secrets);
  const mode = sessionKey ? "session_key" : "ownerz_key";
  if (!key) {
    throw new OwnerzError(
      "provider_not_enabled",
      "No Lumo key yet: paste your own Lumo API key in the chat (tab memory only, never stored), or the Ownerz-hosted mode switches on when its server key is configured. No credits were charged.",
      503,
    );
  }

  // A key pasted into the chat text itself is stripped before the prompt
  // reaches Proton, any tool, or any stored job result.
  const messages = rawMessages.map((m) => ({ role: m.role, content: clean(m.content) }));
  const reference = `agent_${crypto.randomUUID()}`;
  const reserve = mode === "ownerz_key" ? AGENT_MODELS[model].reserveCredits : 0;
  if (reserve > 0) await chargeCredits(env, auth, reserve, "private_agent_reserve", reference);

  const wire: Record<string, unknown>[] = [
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

  try {
    for (let step = 1; step <= AGENT_LIMITS.maxSteps; step++) {
      const response = await fetchImpl(`${LUMO_BASE_URL}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, messages: wire, tools, tool_choice: "auto", max_tokens: AGENT_LIMITS.maxOutputTokens, temperature: 0.2 }),
        signal: AbortSignal.timeout(AGENT_LIMITS.timeoutMs),
      });
      const data = await response.json().catch(() => ({})) as Record<string, any>;
      if (!response.ok) {
        // Never echo the key or the request back.
        const detail = clean(String(data?.error?.message ?? data?.error ?? "request failed")).slice(0, 200);
        throw new OwnerzError("provider_error", `Lumo returned ${response.status}: ${detail}`, response.status === 401 ? 401 : 502);
      }
      usage.input_tokens += Number(data.usage?.prompt_tokens ?? 0);
      usage.output_tokens += Number(data.usage?.completion_tokens ?? 0);
      const message = data.choices?.[0]?.message;
      if (!message) throw new OwnerzError("provider_error", "Lumo returned no message.", 502);
      const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
      if (!calls.length) {
        const price = AGENT_MODELS[model];
        const costUsd = (usage.input_tokens * price.inputUsdPer1M + usage.output_tokens * price.outputUsdPer1M) / 1_000_000;
        let inferenceCredits = 0;
        if (reserve > 0) {
          inferenceCredits = Math.min(reserve, Math.max(1, Math.ceil(costUsd * 200))); // declared 2x markup
          await refundCredits(env, auth, reserve - inferenceCredits, "private_agent_refund", reference);
        }
        return {
          answer: clean(String(message.content ?? "")).slice(0, 20_000),
          model, mode, steps: step, tool_calls: toolCalls, trace,
          credits_spent: creditsSpent, inference_credits: inferenceCredits,
          lumo_usage: usage, lumo_cost_usd_estimate: Number(costUsd.toFixed(6)),
          key_custody: mode === "session_key" ? "tab_memory_only_never_stored_or_logged" : "ownerz_server_secret",
        };
      }
      wire.push({ ...message, content: typeof message.content === "string" ? clean(message.content) : message.content,
        tool_calls: calls.map((call: any) => ({ ...call, function: { ...call.function,
          arguments: clean(String(call.function?.arguments ?? "")) } })) });
      for (const call of calls) {
        toolCalls += 1;
        if (toolCalls > AGENT_LIMITS.maxToolCalls) {
          throw new OwnerzError("invalid_input", `Tool call cap reached (${AGENT_LIMITS.maxToolCalls}); chat turn stopped.`, 400);
        }
        const name = String(call.function?.name ?? "");
        let args: Record<string, unknown> = {};
        try { args = JSON.parse(String(call.function?.arguments ?? "{}")); } catch { /* invalid args handled below */ }
        let result: unknown;
        let charged = 0;
        if (name === "ownerz_catalog_search") {
          result = searchTools(clean(String(args.query ?? "")).slice(0, 200)).slice(0, 8)
            .map((t) => ({ id: t.id, title: t.title, price_credits: t.baseCredits, execution: t.execution ?? "hosted" }));
        } else if (name === "ownerz_tool" && cap > 0) {
          const toolId = String(args.tool_id ?? "");
          if (!HOSTED_TOOL_ALLOWLIST.includes(toolId)) throw new OwnerzError("invalid_input", `Tool not allowlisted: ${clean(toolId).slice(0, 64)}`, 400);
          const toolInput = { text: clean(String(args.text ?? "")).slice(0, 20_000) };
          const quoted = Number(quote(toolId, toolInput).credits);
          if (!Number.isFinite(quoted) || creditsSpent + quoted > cap) {
            throw new OwnerzError("spending_cap_exceeded", `Quote ${quoted} credits would exceed your ${cap}-credit cap; tool not run.`, 402);
          }
          result = await runTool(env, auth, toolId, toolInput, `agent-${crypto.randomUUID()}`);
          charged = quoted;
          creditsSpent += quoted;
        } else {
          throw new OwnerzError("invalid_input", `Tool not available in this chat: ${clean(name).slice(0, 64)}`, 400);
        }
        trace.push({ tool: name, ok: true, ...(charged ? { credits: charged } : {}) });
        wire.push({
          role: "tool", tool_call_id: call.id,
          content: clean(JSON.stringify(result)).slice(0, AGENT_LIMITS.maxToolResultChars),
        });
      }
    }
    throw new OwnerzError("invalid_input", `Step cap reached (${AGENT_LIMITS.maxSteps}); chat turn stopped.`, 400);
  } catch (error) {
    if (reserve > 0) await refundCredits(env, auth, reserve, "private_agent_refund", reference).catch(() => {});
    // Last line of defense: no error leaving this runtime may carry the
    // key, whatever layer produced it (provider, tool, network, D1).
    if (error instanceof OwnerzError) {
      const details = JSON.parse(clean(JSON.stringify(error.details ?? {}))) as Record<string, unknown>;
      throw new OwnerzError(error.code, clean(error.message), error.status, details);
    }
    throw new OwnerzError("provider_error", "The private agent turn failed before completing. No key was stored; try again.", 502);
  }
}
