// Ownerz Private Agent (gated local MVP).
//
// Bring your own Lumo API key: the key is read from the local environment
// (for example injected by Proton Pass CLI) and sent only to Proton's Lumo
// API from this device. It is never sent to Ownerz, never stored by Ownerz,
// and never logged. There is no hosted mode: a server-side ML-KEM envelope
// would still require the server to decrypt the key to call Lumo, which
// would make Ownerz a custodian of a plaintext-equivalent secret.
//
// Precise tasks only: a fixed tool allowlist, bounded steps, bounded input,
// bounded output tokens, a hard Ownerz credit cap checked by quote before
// any paid tool runs, and no shell, file-write, or arbitrary-network tool.
import { randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { contextPack, contextSearch } from "./context.mjs";

export const LUMO_BASE_URL = "https://lumo-api.proton.me/v1";
export const OWNERZ_BASE_URL = "https://ownerz.naiamstudio.com";
export const MODELS = {
  "lumo-lite": { inputUsdPer1M: 0.25, outputUsdPer1M: 1.0 },
  "lumo-max": { inputUsdPer1M: 1.5, outputUsdPer1M: 5.0 },
};
export const LIMITS = {
  maxTaskChars: 8_000,
  maxSteps: 6,
  maxToolCalls: 4,
  maxOutputTokens: 1_024,
  maxSkills: 8,
  maxSkillBytes: 16_384,
  maxSkillsTotalBytes: 65_536,
  maxToolResultChars: 12_000,
  maxHistoryMessages: 20,
  maxHistoryChars: 12_000,
  timeoutMs: 60_000,
};
// Hosted Ownerz tools the agent may call. Paid ones run only when the user
// passes allowPaidTools and the pre-run quote fits the credit cap.
export const HOSTED_TOOL_ALLOWLIST = ["detect_pii", "secret_scan", "json_validate_repair", "redact_pii", "summarize"];

const clampInt = (value, fallback, min, max) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
};

export function estimateLumoCostUsd(model, inputTokens, outputTokens) {
  const price = MODELS[model];
  if (!price) throw new Error(`Unknown Lumo model: ${model}`);
  return (inputTokens * price.inputUsdPer1M + outputTokens * price.outputUsdPer1M) / 1_000_000;
}

/** Load local SKILL.md files with hard caps. Skills are instructions only:
 * they cannot grant tools, network access, or a larger budget. */
export async function loadSkills(paths = []) {
  if (!Array.isArray(paths) || paths.length > LIMITS.maxSkills) {
    throw new Error(`At most ${LIMITS.maxSkills} skills per run`);
  }
  const skills = [];
  let total = 0;
  for (const file of paths) {
    if (typeof file !== "string" || file.length > 512) throw new Error("invalid skill path");
    // Size is checked before reading: an oversized skill file is refused
    // without ever loading it into memory.
    const info = await stat(file);
    if (!info.isFile() || info.size > LIMITS.maxSkillBytes) {
      throw new Error(`Skill ${file} exceeds ${LIMITS.maxSkillBytes} bytes`);
    }
    const text = await readFile(file, "utf8");
    const bytes = Buffer.byteLength(text, "utf8");
    if (bytes > LIMITS.maxSkillBytes) throw new Error(`Skill ${file} exceeds ${LIMITS.maxSkillBytes} bytes`);
    total += bytes;
    if (total > LIMITS.maxSkillsTotalBytes) throw new Error(`Skills exceed ${LIMITS.maxSkillsTotalBytes} bytes in total`);
    const name = text.match(/^name:\s*(.+)$/m)?.[1]?.trim() || file.split("/").pop();
    skills.push({
      name: String(name).replace(/[^A-Za-z0-9._ -]/g, "").slice(0, 80) || "skill",
      instructions: text.slice(0, LIMITS.maxSkillBytes),
    });
  }
  return skills;
}

function assertSkillsBounded(skills) {
  if (!Array.isArray(skills) || skills.length > LIMITS.maxSkills) {
    throw new Error(`At most ${LIMITS.maxSkills} skills per run`);
  }
  let total = 0;
  for (const skill of skills) {
    total += String(skill?.instructions ?? "").length;
    if (total > LIMITS.maxSkillsTotalBytes) {
      throw new Error(`Skills exceed ${LIMITS.maxSkillsTotalBytes} bytes in total`);
    }
  }
}

function toolDefinitions(allowPaidTools) {
  const tools = [
    {
      type: "function",
      function: {
        name: "context_search",
        description: "Search the user's local Private Brain vault. Runs on this device; returns cited chunks.",
        parameters: { type: "object", properties: { query: { type: "string", maxLength: 500 } }, required: ["query"] },
      },
    },
    {
      type: "function",
      function: {
        name: "context_pack",
        description: "Build a token-budgeted evidence pack from the local vault with citations.",
        parameters: {
          type: "object",
          properties: { query: { type: "string", maxLength: 500 }, budget_tokens: { type: "integer", minimum: 256, maximum: 4000 } },
          required: ["query"],
        },
      },
    },
  ];
  if (allowPaidTools) {
    tools.push({
      type: "function",
      function: {
        name: "ownerz_tool",
        description: `Run one allowlisted hosted Ownerz tool (${HOSTED_TOOL_ALLOWLIST.join(", ")}). Quoted first; refused if it would exceed the credit cap.`,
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

const MAX_RESPONSE_BYTES = 1_000_000;
async function postJson(fetchImpl, url, { headers = {}, body, timeoutMs }) {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
    redirect: "error",
  });
  // Bounded response read: a provider (or a compromised endpoint) cannot
  // stream an unbounded body into this process.
  let data = {};
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    const chunks = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => {});
        throw new Error(`${new URL(url).host} response exceeds ${MAX_RESPONSE_BYTES} bytes`);
      }
      chunks.push(value);
    }
    const text = Buffer.concat(chunks).toString("utf8");
    try { data = JSON.parse(text); } catch { data = {}; }
  } else {
    data = await response.json().catch(() => ({}));
    if (JSON.stringify(data).length > MAX_RESPONSE_BYTES) {
      throw new Error(`${new URL(url).host} response exceeds ${MAX_RESPONSE_BYTES} bytes`);
    }
  }
  if (!response.ok) {
    // Never echo the request or any credential back in an error.
    throw new Error(`${new URL(url).host} returned ${response.status}: ${String(data?.error?.message ?? data?.error ?? "request failed").slice(0, 200)}`);
  }
  return data;
}

/**
 * Run one precise task. `fetchImpl` is injectable for tests; no real Lumo
 * or Ownerz call happens without the user's own keys in the environment.
 */
export async function runPrivateAgent({
  task,
  history = [],
  vault = process.cwd(),
  model = "lumo-lite",
  skills = [],
  allowPaidTools = false,
  maxCredits = 0,
  maxSteps = LIMITS.maxSteps,
  lumoApiKey = process.env.LUMO_API_KEY,
  ownerzApiKey = process.env.OWNERZ_API_KEY,
  fetchImpl = fetch,
} = {}) {
  if (!task || typeof task !== "string" || task.length > LIMITS.maxTaskChars) {
    throw new Error(`Task must be 1-${LIMITS.maxTaskChars} characters: precise tasks only`);
  }
  if (!MODELS[model]) throw new Error(`Model must be one of: ${Object.keys(MODELS).join(", ")}`);
  assertSkillsBounded(skills);
  if (!lumoApiKey) {
    throw new Error("LUMO_API_KEY is not set. Bring your own Lumo API key locally (for example via Proton Pass CLI); Ownerz never receives or stores it.");
  }
  if (allowPaidTools && !ownerzApiKey) throw new Error("OWNERZ_API_KEY is required for paid Ownerz tools");
  const steps = clampInt(maxSteps, LIMITS.maxSteps, 1, LIMITS.maxSteps);
  const creditCap = clampInt(maxCredits, 0, 0, 500);
  if (allowPaidTools && creditCap <= 0) throw new Error("Set a positive --max-credits cap before allowing paid tools");

  const instructions = [
    "You are the Ownerz Private Agent running on the user's device with their own Lumo API key.",
    "Do exactly the precise task asked. Use tools only when needed. Cite vault file paths when you use them.",
    "Never ask for passwords, private keys, viewing keys, or API keys. You have no shell or file-write tool.",
    ...skills.map((s) => `\nSkill ${s.name}:\n${s.instructions}`),
  ].join("\n");
  // Chat session history: bounded, roles allowlisted, never persisted by
  // Ownerz. The local CLI keeps it in memory for the session only.
  const cleanHistory = (Array.isArray(history) ? history.slice(-100) : [])
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-LIMITS.maxHistoryMessages)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));
  let historyChars = cleanHistory.reduce((n, m) => n + m.content.length, 0);
  while (cleanHistory.length && historyChars > LIMITS.maxHistoryChars) {
    historyChars -= cleanHistory.shift().content.length;
  }
  const messages = [
    { role: "system", content: instructions },
    ...cleanHistory,
    { role: "user", content: task },
  ];
  const tools = toolDefinitions(allowPaidTools);
  let toolCalls = 0;
  let creditsSpent = 0;
  let usage = { input_tokens: 0, output_tokens: 0 };
  const trace = [];

  for (let step = 1; step <= steps; step++) {
    const data = await postJson(fetchImpl, `${LUMO_BASE_URL}/chat/completions`, {
      headers: { authorization: `Bearer ${lumoApiKey}` },
      timeoutMs: LIMITS.timeoutMs,
      body: { model, messages, tools, tool_choice: "auto", max_tokens: LIMITS.maxOutputTokens, temperature: 0.2 },
    });
    // Usage is provider-reported: clamp it so a bogus value cannot
    // distort the cost estimate or overflow it.
    const clampUsage = (v) => {
      const n = Number(v ?? 0);
      return Number.isFinite(n) ? Math.min(10_000_000, Math.max(0, Math.floor(n))) : 0;
    };
    usage.input_tokens += clampUsage(data.usage?.prompt_tokens);
    usage.output_tokens += clampUsage(data.usage?.completion_tokens);
    const message = data.choices?.[0]?.message;
    if (!message) throw new Error("Lumo returned no message");
    const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    if (calls.length > LIMITS.maxToolCalls) {
      throw new Error(`Tool call cap reached (${LIMITS.maxToolCalls}); task stopped, no further spend`);
    }
    if (!calls.length) {
      return {
        answer: String(message.content ?? "").slice(0, 20_000),
        model, steps: step, tool_calls: toolCalls, credits_spent: creditsSpent,
        lumo_usage: usage,
        lumo_cost_usd_estimate: Number(estimateLumoCostUsd(model, usage.input_tokens, usage.output_tokens).toFixed(6)),
        trace,
        key_custody: "local_only_never_sent_to_ownerz",
      };
    }
    messages.push(message);
    for (const call of calls) {
      toolCalls += 1;
      if (toolCalls > LIMITS.maxToolCalls) throw new Error(`Tool call cap reached (${LIMITS.maxToolCalls}); task stopped, no further spend`);
      const name = call.function?.name;
      let args = {};
      const rawArgs = typeof call.function?.arguments === "string" ? call.function.arguments : "{}";
      if (rawArgs.length > 25_000) throw new Error("Tool arguments exceed the bounded input size");
      try { args = JSON.parse(rawArgs); } catch { /* handled below as invalid */ }
      if (!args || typeof args !== "object" || Array.isArray(args)) args = {};
      let result;
      if (name === "context_search") {
        result = await contextSearch(vault, String(args.query ?? "").slice(0, 500), { limit: 6 });
      } else if (name === "context_pack") {
        result = await contextPack(vault, String(args.query ?? "").slice(0, 500), {
          budgetTokens: clampInt(args.budget_tokens, 2000, 256, 4000),
        });
      } else if (name === "ownerz_tool" && allowPaidTools) {
        const toolId = String(args.tool_id ?? "");
        if (!HOSTED_TOOL_ALLOWLIST.includes(toolId)) throw new Error(`Tool not allowlisted: ${toolId}`);
        const input = { text: String(args.text ?? "").slice(0, 20_000) };
        const quote = await postJson(fetchImpl, `${OWNERZ_BASE_URL}/api/quote`, {
          headers: { authorization: `Bearer ${ownerzApiKey}` },
          timeoutMs: LIMITS.timeoutMs,
          body: { tool_id: toolId, input },
        });
        const quoted = Number(quote.credits ?? quote.quote_credits ?? quote.price_credits ?? NaN);
        // A quote must be a positive integer: a negative or fractional
        // quote would otherwise refund the local cap accounting and let
        // later tools spend past it.
        if (!Number.isInteger(quoted) || quoted <= 0 || creditsSpent + quoted > creditCap) {
          throw new Error(`Quote ${Number.isFinite(quoted) ? quoted : "unknown"} credits would exceed the ${creditCap}-credit cap; paid tool not run`);
        }
        result = await postJson(fetchImpl, `${OWNERZ_BASE_URL}/api/tools/${toolId}`, {
          headers: { authorization: `Bearer ${ownerzApiKey}` },
          timeoutMs: LIMITS.timeoutMs,
          body: { input, idempotency_key: `private-agent-${randomUUID()}` },
        });
        creditsSpent += quoted;
      } else {
        throw new Error(`Tool not available in this run: ${name}`);
      }
      trace.push({ tool: name, ok: true });
      messages.push({
        role: "tool",
        tool_call_id: call.id,
        content: JSON.stringify(result).slice(0, LIMITS.maxToolResultChars),
      });
    }
  }
  throw new Error(`Step cap reached (${steps}); task stopped without a final answer`);
}

/**
 * Optional libfx harness (Apache-2.0, experimental 0.0.x). Not bundled:
 * the user installs libfx locally, so Ownerz ships no native addon and
 * takes no supply-chain dependency on an experimental package. The Lumo
 * key is supplied through libfx's credentials callback from local env and,
 * per libfx docs, is added in JavaScript just before the request and never
 * written to a saved session.
 */
export async function runWithLibfx({ task, model = "lumo-lite", skills = [], lumoApiKey = process.env.LUMO_API_KEY } = {}) {
  if (!task || typeof task !== "string" || task.length > LIMITS.maxTaskChars) {
    throw new Error(`Task must be 1-${LIMITS.maxTaskChars} characters: precise tasks only`);
  }
  if (!MODELS[model]) throw new Error(`Model must be one of: ${Object.keys(MODELS).join(", ")}`);
  assertSkillsBounded(skills);
  if (!lumoApiKey) throw new Error("LUMO_API_KEY is not set (bring your own key, local only)");
  let libfx;
  try {
    libfx = await import("libfx");
  } catch {
    throw new Error("libfx is not installed locally. Install it yourself (npm install libfx@0.0.21, Apache-2.0) or use the built-in bounded loop.");
  }
  const agent = libfx.createFxAgent({
    provider: {
      name: "lumo",
      baseUrl: LUMO_BASE_URL,
      models: { [model]: { contextWindow: 128_000, maxOutputTokens: LIMITS.maxOutputTokens, supportsToolUse: true } },
    },
    model,
    credentials: async () => ({ apiKey: lumoApiKey }),
    instructions: skills.map((s) => `Skill ${s.name}:\n${s.instructions}`).join("\n\n") || undefined,
  });
  try {
    let answer = "";
    for await (const event of agent.session().prompt(task)) {
      if (event.type === "text_delta" && typeof event.delta === "string") {
        answer += event.delta.slice(0, 20_000);
      }
      if (answer.length >= 20_000) break;
    }
    return { answer: answer.slice(0, 20_000), model, harness: "libfx_local_optional", key_custody: "local_only_never_sent_to_ownerz" };
  } finally {
    await agent.close?.();
  }
}
