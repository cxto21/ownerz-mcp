import { describe, expect, it } from "vitest";
import { privateAgentChat, privateAgentStatus } from "../src/private-agent-runtime";

const auth = { accountId: "acc1", apiKeyId: "key1", walletAddress: "0x1", scopes: ["tools:run"], spendingCapCredits: 1000 } as any;
const jsonResponse = (data: unknown) => ({ ok: true, status: 200, json: async () => data }) as Response;

describe("private agent remote runtime", () => {
  it("status is gated: no central key, session-key mode only", () => {
    const status = privateAgentStatus({} as any);
    expect(status.central_key_configured).toBe(false);
    expect(status.modes).toEqual(["session_key"]);
    expect(status.tools_preconnected).toContain("ownerz_catalog_search");
  });

  it("refuses without any key and never fetches", async () => {
    await expect(privateAgentChat({} as any, auth, { messages: [{ role: "user", content: "hi" }] },
      (async () => { throw new Error("must not fetch"); }) as any)).rejects.toThrow(/No Lumo key yet/);
  });

  it("session-key chat answers, key goes only to Proton, history bounded", async () => {
    const seen: { url: string; auth: string; body: any }[] = [];
    const fetchImpl = async (url: string, init: any) => {
      seen.push({ url, auth: init.headers.authorization, body: JSON.parse(init.body) });
      return jsonResponse({
        choices: [{ message: { role: "assistant", content: "Hello from Lumo." } }],
        usage: { prompt_tokens: 100, completion_tokens: 20 },
      });
    };
    const history = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `turn ${i}` }));
    const result = await privateAgentChat({} as any, auth, {
      messages: [...history, { role: "user", content: "and then?" }],
      lumo_api_key: "session-secret-test",
    }, fetchImpl as any);
    expect(result.answer).toBe("Hello from Lumo.");
    expect(result.mode).toBe("session_key");
    expect(result.inference_credits).toBe(0);
    expect(seen[0].url).toMatch(/^https:\/\/lumo-api\.proton\.me\//);
    expect(seen[0].auth).toBe("Bearer session-secret-test");
    expect(seen[0].body.messages.length).toBeLessThanOrEqual(21);
    expect(seen[0].body.tools.map((t: any) => t.function.name)).toContain("ownerz_catalog_search");
  });

  it("catalog search tool call is free and visible in trace", async () => {
    let turn = 0;
    const fetchImpl = async () => {
      turn += 1;
      if (turn === 1) return jsonResponse({
        choices: [{ message: { role: "assistant", tool_calls: [{ id: "c1", function: { name: "ownerz_catalog_search", arguments: JSON.stringify({ query: "pdf" }) } }] } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      });
      return jsonResponse({ choices: [{ message: { role: "assistant", content: "Found PDF tools." } }], usage: {} });
    };
    const result = await privateAgentChat({} as any, auth, {
      messages: [{ role: "user", content: "what pdf tools exist?" }], lumo_api_key: "k",
    }, fetchImpl as any);
    expect(result.answer).toBe("Found PDF tools.");
    expect(result.trace).toEqual([{ tool: "ownerz_catalog_search", ok: true }]);
    expect(result.credits_spent).toBe(0);
  });
});
