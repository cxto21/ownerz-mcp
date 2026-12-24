import { describe, expect, it } from "vitest";
import { AGENT_PROVIDERS, publicAgentProviders } from "../src/private-agent-providers";
import {
  buildProviderRequest, discoveryUrl, normalizeProviderReply,
  parseDiscoveredModels, providerHeaders,
} from "../src/private-agent-adapters";
import {
  privateAgentChat, privateAgentModels, privateAgentStatus, privateAgentToolCall,
} from "../src/private-agent-runtime";
import { AGENT_CHAT_HTML, AGENT_CHAT_JS } from "../src/private-agent-chat";

const auth = { accountId: "acc1", apiKeyId: "key1", walletAddress: "0x1", scopes: ["tools:run"], spendingCapCredits: 1000 } as any;
const jsonResponse = (data: unknown, ok = true, status = 200) =>
  ({ ok, status, json: async () => data, text: async () => JSON.stringify(data) }) as Response;
const provider = (id: string) => AGENT_PROVIDERS.find((p) => p.id === id)!;
const tools = [{ type: "function", function: { name: "ownerz_catalog_search", description: "Search", parameters: { type: "object", properties: { query: { type: "string", maxLength: 200 } }, required: ["query"] } } }];

describe("provider registry", () => {
  it("Lumo first/recommended, all required providers, fixed https endpoints", () => {
    expect(AGENT_PROVIDERS[0].id).toBe("lumo");
    expect(AGENT_PROVIDERS[0].recommended).toBe(true);
    expect(AGENT_PROVIDERS.map((p) => p.id)).toEqual([
      "lumo", "openrouter", "openai", "anthropic", "gemini",
      "xiaomi", "groq", "deepseek", "mistral", "xai",
    ]);
    for (const p of AGENT_PROVIDERS) {
      expect(p.baseUrl).toMatch(/^https:\/\//);
      expect(p.keyUrl).toMatch(/^https:\/\//);
      expect(p.models.length).toBeGreaterThan(0);
      expect(p.transportNote.length).toBeGreaterThan(10);
    }
  });

  it("transport: direct browser where CORS allows, thin proxy only Lumo/Xiaomi", () => {
    const byTransport = Object.fromEntries(AGENT_PROVIDERS.map((p) => [p.id, p.transport]));
    expect(byTransport).toEqual({
      lumo: "thin_proxy", openrouter: "direct_browser", openai: "direct_browser",
      anthropic: "direct_browser", gemini: "direct_browser", xiaomi: "thin_proxy",
      groq: "direct_browser", deepseek: "direct_browser", mistral: "direct_browser",
      xai: "direct_browser",
    });
    const status = privateAgentStatus({} as any);
    expect(status.runtime).toBe("browser_direct_or_thin_worker_proxy");
    expect(status.honest_limits).toMatch(/No new server/);
    expect(publicAgentProviders()[0]).toMatchObject({ id: "lumo", transport: "thin_proxy" });
  });

  it("pricing unknown stays null, never invented", () => {
    for (const p of AGENT_PROVIDERS.filter((x) => x.id !== "lumo")) {
      for (const m of p.models) expect(m.inputUsdPer1M).toBeNull();
    }
  });
});

describe("adapter fixtures", () => {
  it("openai-compatible request + tool reply + reasoning round-trip", () => {
    const req = buildProviderRequest(provider("xiaomi"), "mimo-v2.5-pro", [
      { role: "system", content: "sys" }, { role: "user", content: "hi" },
    ], tools, 1024);
    expect(req.url).toBe("https://api.xiaomimimo.com/v1/chat/completions");
    expect(providerHeaders(provider("xiaomi"), "k")["api-key"]).toBe("k");
    const reply = normalizeProviderReply(provider("xiaomi"), {
      choices: [{ message: { content: null, reasoning_content: "think", tool_calls: [
        { id: "c1", type: "function", function: { name: "ownerz_catalog_search", arguments: "{\"query\":\"pdf\"}" } },
      ] } }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    });
    expect(reply?.toolCalls).toHaveLength(1);
    expect(reply?.reasoningContent).toBe("think");
    expect(reply?.inputTokens).toBe(10);
  });

  it("anthropic native messages: system split, tool_use/tool_result grouped", () => {
    const req = buildProviderRequest(provider("anthropic"), "claude-sonnet-4-5", [
      { role: "system", content: "sys" },
      { role: "user", content: "hi" },
      { role: "assistant", content: null, tool_calls: [
        { id: "t1", type: "function", function: { name: "ownerz_catalog_search", arguments: "{\"query\":\"a\"}" } },
        { id: "t2", type: "function", function: { name: "ownerz_catalog_search", arguments: "{\"query\":\"b\"}" } },
      ] },
      { role: "tool", tool_call_id: "t1", content: "[]" },
      { role: "tool", tool_call_id: "t2", content: "[]" },
    ], tools, 1024);
    expect(req.url).toBe("https://api.anthropic.com/v1/messages");
    const body = req.body as any;
    expect(body.system).toBe("sys");
    expect(body.tools[0].input_schema).toBeTruthy();
    const results = body.messages.filter((m: any) => Array.isArray(m.content) && m.content[0]?.type === "tool_result");
    expect(results).toHaveLength(1);
    expect(results[0].content).toHaveLength(2);
    const reply = normalizeProviderReply(provider("anthropic"), {
      content: [{ type: "text", text: "ok" }, { type: "tool_use", id: "t3", name: "ownerz_catalog_search", input: { query: "x" } }],
      usage: { input_tokens: 3, output_tokens: 4 },
    });
    expect(reply?.content).toBe("ok");
    expect((reply?.toolCalls as any)?.[0].function.arguments).toContain("x");
  });

  it("gemini native: thoughtSignature round-trip, schema sanitized", () => {
    const req = buildProviderRequest(provider("gemini"), "gemini-2.5-flash", [
      { role: "system", content: "sys" },
      { role: "assistant", content: null, tool_calls: [
        { id: "gemini_call_1", type: "function", function: { name: "ownerz_catalog_search", arguments: "{\"query\":\"a\"}" },
          extra_content: { google: { thought_signature: "sig123" } } },
      ] },
      { role: "tool", tool_call_id: "gemini_call_1", content: "[]" },
    ], tools, 1024);
    expect(req.url).toContain(":generateContent");
    const body = req.body as any;
    const modelTurn = body.contents.find((c: any) => c.role === "model");
    expect(modelTurn.parts[0].thoughtSignature).toBe("sig123");
    expect(JSON.stringify(body.tools)).not.toContain("maxLength");
    const reply = normalizeProviderReply(provider("gemini"), {
      candidates: [{ content: { parts: [
        { functionCall: { name: "ownerz_catalog_search", args: { query: "y" } }, thoughtSignature: "sig9" },
      ] } }],
      usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 2 },
    });
    expect((reply?.toolCalls as any)?.[0].extra_content).toEqual({ google: { thought_signature: "sig9" } });
  });

  it("discovery: openrouter tools filter, parse labels/pricing, gemini filter", () => {
    expect(discoveryUrl(provider("openrouter"))).toContain("supported_parameters=tools");
    expect(discoveryUrl(provider("lumo"))).toBeNull();
    const models = parseDiscoveredModels(provider("openrouter"), { data: [
      { id: "a/b", name: "AB", supported_parameters: ["tools"], pricing: { prompt: "0.000001", completion: "0.000002" } },
      { id: "c/d", name: "CD", supported_parameters: [] },
    ] });
    expect(models[0]).toMatchObject({ id: "a/b", toolCalling: true, inputUsdPer1M: 1, outputUsdPer1M: 2 });
    const gemini = parseDiscoveredModels(provider("gemini"), { models: [
      { name: "models/gemini-x", displayName: "GX", supportedGenerationMethods: ["generateContent"] },
      { name: "models/embed", supportedGenerationMethods: ["embedContent"] },
    ] });
    expect(gemini.map((m) => m.id)).toEqual(["gemini-x"]);
  });
});

describe("worker thin-proxy boundary", () => {
  it("direct-browser provider key is refused at the Worker (never transits Ownerz)", async () => {
    await expect(privateAgentChat({} as any, auth, {
      provider: "openai", messages: [{ role: "user", content: "hi" }], api_key: "sk-test-key",
    }, (async () => { throw new Error("must not fetch"); }) as any))
      .rejects.toThrow(/directly from your browser/);
    await expect(privateAgentModels({ provider: "groq", api_key: "gsk-test" },
      (async () => { throw new Error("must not fetch"); }) as any))
      .rejects.toThrow(/directly from your browser/);
  });

  it("custom base_url is SSRF-refused and key wiped from input", async () => {
    const input: any = { provider: "xiaomi", messages: [{ role: "user", content: "hi" }],
      api_key: "mimo-key", base_url: "https://evil.example/v1" };
    await expect(privateAgentChat({} as any, auth, input,
      (async () => { throw new Error("must not fetch"); }) as any)).rejects.toThrow(/Custom base URLs/);
    expect(input.api_key).toBeUndefined();
    expect(input.base_url).toBeUndefined();
  });

  it("legacy lumo key field cannot replay against another provider", async () => {
    await expect(privateAgentChat({} as any, auth, {
      provider: "xiaomi", messages: [{ role: "user", content: "hi" }], lumo_api_key: "lumo-key",
    }, (async () => { throw new Error("must not fetch"); }) as any))
      .rejects.toThrow(/belongs to Proton Lumo/);
  });

  it("xiaomi thin-proxy chat: api-key header, fixed URL, cost unknown null", async () => {
    const seen: any[] = [];
    const fetchImpl = async (url: string, init: any) => {
      seen.push({ url, headers: init.headers });
      return jsonResponse({ choices: [{ message: { content: "MiMo hi" } }], usage: { prompt_tokens: 5, completion_tokens: 2 } });
    };
    const result = await privateAgentChat({} as any, auth, {
      provider: "xiaomi", messages: [{ role: "user", content: "hi" }], api_key: "mimo-secret-key",
    }, fetchImpl as any);
    expect(result.answer).toBe("MiMo hi");
    expect(result.provider).toBe("xiaomi");
    expect(result.provider_cost_usd_estimate).toBeNull();
    expect(seen[0].url).toBe("https://api.xiaomimimo.com/v1/chat/completions");
    expect(seen[0].headers["api-key"]).toBe("mimo-secret-key");
    expect(JSON.stringify(result)).not.toContain("mimo-secret-key");
  });

  it("provider error echoing the key is redacted", async () => {
    const fetchImpl = async () => jsonResponse(
      { error: { message: "bad key mimo-secret-key rejected" } }, false, 401);
    await expect(privateAgentChat({} as any, auth, {
      provider: "xiaomi", messages: [{ role: "user", content: "hi" }], api_key: "mimo-secret-key",
    }, fetchImpl as any)).rejects.toThrow(/\[redacted\]/);
  });

  it("model discovery failure falls back to curated, labeled", async () => {
    const out = await privateAgentModels({ provider: "xiaomi", api_key: "mimo-key" },
      (async () => { throw new Error("network down"); }) as any);
    expect(out.source).toBe("curated");
    expect(out.note).toMatch(/discovery failed/);
    expect(out.models.length).toBeGreaterThan(0);
  });

  it("browser-direct tool endpoint: catalog free, cap enforced, allowlist", async () => {
    const free = await privateAgentToolCall({} as any, auth, {
      name: "ownerz_catalog_search", arguments: { query: "pdf" }, max_credits: 0,
    });
    expect(free.credits_charged).toBe(0);
    await expect(privateAgentToolCall({} as any, auth, {
      name: "ownerz_tool", arguments: { tool_id: "summarize", text: "x" }, max_credits: 0,
    })).rejects.toThrow(/credit cap/);
    await expect(privateAgentToolCall({} as any, auth, {
      name: "shell", arguments: {}, max_credits: 10,
    })).rejects.toThrow(/not available/);
  });
});

describe("chat UI", () => {
  it("provider picker, privacy copy, switch wipe, secret storage opt-in", () => {
    expect(AGENT_CHAT_HTML).toContain("Recommended · private");
    expect(AGENT_CHAT_HTML).toContain("Save in Secret Storage");
    expect(AGENT_CHAT_HTML).toContain("Unlock saved key");
    expect(AGENT_CHAT_HTML).toMatch(/No new server/);
    expect(AGENT_CHAT_HTML).toMatch(/X25519MLKEM768/);
    expect(AGENT_CHAT_JS).toContain("agentWipeKey();");
    expect(AGENT_CHAT_JS).toContain("anthropic-dangerous-direct-browser-access");
    expect(AGENT_CHAT_JS).toContain("agentDirectChat");
    expect(AGENT_CHAT_JS).not.toMatch(/localStorage\.setItem\([^)]*key/i);
  });
});
