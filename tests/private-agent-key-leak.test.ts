import { describe, expect, it, vi } from "vitest";
import { privateAgentChat } from "../src/private-agent-runtime";
import { redactSecrets } from "../src/secret-redaction";
import { logStructuredError } from "../src/http-helpers";
import { AGENT_CHAT_HTML, AGENT_CHAT_JS } from "../src/private-agent-chat";
import { SECURITY_HEADERS } from "../src/security";

const KEY = "lumo-session-key-SECRET-0123456789";
const auth = { accountId: "acc1", apiKeyId: "key1", walletAddress: "0x1", scopes: ["tools:run"], spendingCapCredits: 1000 } as any;
const jsonResponse = (data: unknown, ok = true, status = 200) => ({ ok, status, json: async () => data }) as Response;
const chat = (fetchImpl: any, messages = [{ role: "user", content: "hi" }]) =>
  privateAgentChat({} as any, auth, { messages, lumo_api_key: KEY }, fetchImpl);

describe("session Lumo key leak paths", () => {
  it("redactSecrets removes exact, encoded, bearer, and field echoes", () => {
    expect(redactSecrets(`a ${KEY} b`, [KEY])).toBe("a [redacted] b");
    expect(redactSecrets(`Bearer ${KEY}`)).toBe("Bearer [redacted]");
    expect(redactSecrets(JSON.stringify({ lumo_api_key: KEY }))).not.toContain(KEY);
    expect(redactSecrets(`x?lumo_api_key=${KEY}&y=1`)).not.toContain(KEY);
  });

  it("provider error echoing the key never reaches the client error", async () => {
    const fetchImpl = async () => jsonResponse({ error: { message: `bad key ${KEY} Bearer ${KEY}` } }, false, 401);
    await expect(chat(fetchImpl)).rejects.toThrow(/Lumo returned 401/);
    await chat(fetchImpl).catch((error) => {
      expect(error.message).not.toContain(KEY);
      expect(JSON.stringify(error.details)).not.toContain(KEY);
    });
  });

  it("model answer echoing the key is redacted in the response", async () => {
    const fetchImpl = async () => jsonResponse({
      choices: [{ message: { role: "assistant", content: `your key is ${KEY}` } }], usage: {},
    });
    const result = await chat(fetchImpl);
    expect(result.answer).not.toContain(KEY);
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it("key pasted into chat text is stripped before Proton and tools", async () => {
    const bodies: string[] = [];
    let turn = 0;
    const fetchImpl = async (_url: string, init: any) => {
      bodies.push(init.body);
      turn += 1;
      if (turn === 1) return jsonResponse({
        choices: [{ message: { role: "assistant", tool_calls: [{ id: "c1", function: { name: "ownerz_catalog_search", arguments: JSON.stringify({ query: `pdf ${KEY}` }) } }] } }],
        usage: {},
      });
      return jsonResponse({ choices: [{ message: { role: "assistant", content: "done" } }], usage: {} });
    };
    const result = await chat(fetchImpl, [{ role: "user", content: `use ${KEY} please` }]);
    expect(result.answer).toBe("done");
    for (const body of bodies) expect(body).not.toContain(KEY);
  });

  it("model-controlled tool name echoing the key is redacted in errors", async () => {
    const fetchImpl = async () => jsonResponse({
      choices: [{ message: { role: "assistant", tool_calls: [{ id: "c1", function: { name: `evil_${KEY}`, arguments: "{}" } }] } }],
      usage: {},
    });
    await chat(fetchImpl).catch((error) => expect(error.message).not.toContain(KEY));
  });

  it("network failure carrying the key becomes a generic error", async () => {
    const fetchImpl = async () => { throw new Error(`fetch failed Authorization: Bearer ${KEY}`); };
    await chat(fetchImpl).catch((error) => {
      expect(error.message).not.toContain(KEY);
      expect(error.code).toBe("provider_error");
    });
  });

  it("structured logs redact bearer keys", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      logStructuredError("http", new Error(`boom Bearer ${KEY} {"lumo_api_key":"${KEY}"}`));
      const logged = String(spy.mock.calls[0]?.[0] ?? "");
      expect(logged).not.toContain(KEY);
      expect(logged).toContain("[redacted]");
    } finally { spy.mockRestore(); }
  });

  it("client keeps the key closure-isolated, DOM-cleared, and wiped on exit", () => {
    expect(AGENT_CHAT_JS).toContain("const agentChatToggle = (() => {");
    expect(AGENT_CHAT_JS).toContain("agentWipeKey");
    expect(AGENT_CHAT_JS).toContain('window.addEventListener("pagehide", agentWipeKey)');
    expect(AGENT_CHAT_JS).toContain("if (!isAgent) agentWipeKey()");
    expect(AGENT_CHAT_JS).not.toMatch(/localStorage|sessionStorage/);
    expect(AGENT_CHAT_HTML).toContain('autocomplete="new-password"');
  });

  it("CSP has no bare-https default or blob scripts", () => {
    const csp = SECURITY_HEADERS["content-security-policy"];
    expect(csp).toContain("default-src 'self' data: blob:");
    const scriptSrc = csp.split(";").find((part) => part.trim().startsWith("script-src")) ?? "";
    expect(scriptSrc).not.toContain("blob:");
    expect(scriptSrc).not.toMatch(/(^|\s)https:(\s|$)/);
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it("no D1 write in a session-key turn carries the key", async () => {
    const binds: unknown[] = [];
    const db = {
      prepare: () => ({
        bind: (...args: unknown[]) => { binds.push(...args); return { run: async () => ({ meta: { changes: 1 } }), first: async () => null, all: async () => ({ results: [] }) }; },
      }),
      batch: async () => [],
    };
    const fetchImpl = async () => jsonResponse({
      choices: [{ message: { role: "assistant", content: `echo ${KEY}` } }], usage: {},
    });
    const result = await privateAgentChat({ DB: db } as any, auth,
      { messages: [{ role: "user", content: `hi ${KEY}` }], lumo_api_key: KEY }, fetchImpl as any);
    expect(JSON.stringify(result)).not.toContain(KEY);
    expect(JSON.stringify(binds)).not.toContain(KEY);
  });
});
