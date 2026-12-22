import { describe, expect, it } from "vitest";
import { a2aMessageSend, agentsPage, decodeByteArray, encodeByteArray, listAgents, ownerzAgentCard, ownerzRegistrationFile, paymentModeFromFile, registrationFile } from "../src/agents-explorer";

describe("agents explorer", () => {
  it("decodes Cairo ByteArray token URIs", () => {
    // "ipfs://QmTest123/agent.json" as [0 words, pending, 27]
    expect(decodeByteArray(["0x0", "0x697066733a2f2f516d546573743132332f6167656e742e6a736f6e", "0x1b"]))
      .toBe("ipfs://QmTest123/agent.json");
    expect(decodeByteArray(null)).toBe("");
    expect(decodeByteArray(["0xzz"])).toBe("");
  });

  it("reads payment mode only from the declared extension", () => {
    expect(paymentModeFromFile({ "io.ownerz.payment": { mode: "private" } })).toBe("private");
    expect(paymentModeFromFile({ "io.ownerz.payment": { mode: "both" } })).toBe("both");
    expect(paymentModeFromFile({ x402Support: true })).toBe("undeclared");
    expect(paymentModeFromFile(null)).toBe("undeclared");
  });

  it("renders bounded page with strict/both badges and registered own agent", () => {
    const html = agentsPage({
      network: "sepolia", total: 208, page: 1, pageSize: 12, registry: "0x0072eb37b0389e570bf8b158ce7f0e1e3489de85ba43ab3876a0594df7231631", registryExplorerLinks: [], fetchedAt: "now",
      agents: [{ id: 208, owner: "0x1234567890abcdef1234", agentWallet: null, uri: "https://example.com/a.json", name: "<b>X</b>", description: "d", services: ["MCP"], paymentMode: "private", fileStatus: "ok", explorerLinks: { registry: [], owner: [], agentWallet: [] } }],
    }, "https://ownerz.naiamstudio.com");
    expect(html).toContain("Strict STRK20");
    expect(html).toContain("Sepolia #209");
    expect(html).toContain("Mainnet #8");
    expect(html).toContain("https://voyager.online/contract/0x033653298d42aca87f9c004c834c6830a08e8f1c0bd694faaa1412ec8fe77595");
    expect(html).toContain("https://sepolia.voyager.online/contract/0x0072eb37b0389e570bf8b158ce7f0e1e3489de85ba43ab3876a0594df7231631");
    expect(html).toContain("https://voyager.online/tx/0x04d7dde72ba1ac8ba753fdf2ffb24790eb78ed630165bfcc0df5692baaf38f16");
    expect(html).toContain("&lt;b&gt;X&lt;/b&gt;");
    expect(html).toContain("208");
    expect(html).toContain("/agents?network=mainnet");
    expect(html).toContain("<summary>Registry contracts · Voyager / Starkscan</summary>");
    expect(html).toContain("<summary>Verify · services · files</summary>");
    expect(html).toContain("Ownerz Butterfly");
    expect(html).toContain("ERC-8004 defines identity, not payments.");
    expect(html).not.toContain("Yes, agents here are registered onchain");
  });
  it("resolves data: registration files and names honest failure states", async () => {
    const data = await registrationFile('data:application/json,{"name":"BitsageAgent","description":"Autonomous prediction agent"}');
    expect(data.status).toBe("ok");
    expect(data.file?.name).toBe("BitsageAgent");
    const b64 = await registrationFile("data:application/json;base64," + Buffer.from('{"name":"B64"}').toString("base64"));
    expect(b64.file?.name).toBe("B64");
    expect((await registrationFile("")).status).toBe("empty_uri");
    expect((await registrationFile("https://example.com/agent/full-stack-swarm?agent=1")).status).toBe("placeholder_uri");
    expect((await registrationFile("ipfs://QmTest123/agent.json")).status).toBe("invalid_ipfs");
    expect((await registrationFile("ipfs://veillink-sepolia-agent-v21")).status).toBe("invalid_ipfs");
    expect((await registrationFile("starknet-agentic:demo:0xabc")).status).toBe("unsupported_scheme");
    expect((await registrationFile("http://127.0.0.1:8082/agent.json")).status).toBe("unsupported_scheme");
    expect((await registrationFile("http://10.0.0.5/agent.json")).status).toBe("unsupported_scheme");
  });

  it("encodes metadata keys as Cairo ByteArray calldata", () => {
    expect(encodeByteArray("name")).toEqual(["0x0", "0x6e616d65", "0x4"]);
    expect(decodeByteArray(encodeByteArray("description"))).toBe("description");
  });
});

describe("ownerz agent identity surfaces", () => {
  it("registration file declares reachable services, skills and both-mode payment", () => {
    const file = ownerzRegistrationFile("https://ownerz.naiamstudio.com") as any;
    expect(file.name).toBe("Ownerz Butterfly")
    expect(ownerzAgentCard("https://ownerz.naiamstudio.com").name).toBe("Ownerz Butterfly");
    expect(file.x402Support).toBe(false);
    expect(file["io.ownerz.payment"].mode).toBe("both");
    expect(paymentModeFromFile(file)).toBe("both");
    const endpoints = file.services.map((s: any) => s.endpoint);
    expect(endpoints).toContain("https://ownerz.naiamstudio.com/mcp");
    expect(endpoints).toContain("https://ownerz.naiamstudio.com/.well-known/agent-card.json");
    expect(file.skills.map((s: any) => s.id)).toContain("discover_agents");
  });
  it("A2A card points at the JSON-RPC endpoint with skills", () => {
    const card = ownerzAgentCard("https://ownerz.naiamstudio.com") as any;
    expect(card.url).toBe("https://ownerz.naiamstudio.com/a2a");
    expect(card.capabilities.streaming).toBe(false);
    expect(card.skills.length).toBeGreaterThanOrEqual(4);
  });
  it("A2A message/send answers discovery from the registry, bounded", async () => {
    const fetchImpl = (async (url: string, init: any) => {
      const parsed = JSON.parse(init.body) as any;
      const requests = Array.isArray(parsed) ? parsed : [parsed];
      const rows = requests.map((r: any) => {
        const selector = r.params.request.entry_point_selector as string;
        if (selector.startsWith("0x2cd5")) return { id: r.id, result: ["0x2", "0x0"] };
        return { id: r.id, result: ["0x0", "0x0", "0x0"] };
      });
      return new Response(JSON.stringify(Array.isArray(parsed) ? rows : rows[0]),
        { headers: { "content-type": "application/json" } });
    }) as any;
    const res = await a2aMessageSend({
      jsonrpc: "2.0", id: 1, method: "message/send",
      params: { message: { role: "user", kind: "message", messageId: "m1", parts: [{ kind: "text", text: "List Starknet Sepolia agents" }] } },
    }, "https://ownerz.naiamstudio.com", fetchImpl) as any;
    expect(res.result.status.state).toBe("completed");
    expect(res.result.artifacts[0].parts[0].text).toContain("2 ERC-8004 agents");
    const bad = await a2aMessageSend({ jsonrpc: "2.0", id: 2, method: "tasks/cancel" }, "https://ownerz.naiamstudio.com", fetchImpl) as any;
    expect(bad.error.code).toBe(-32601);
  });
});

describe("agents explorer RPC reliability", () => {
  it("falls back to the next RPC provider and batches a page", async () => {
    const urls: string[] = [];
    const fetchImpl = (async (url: string, init: any) => {
      urls.push(String(url));
      if (String(url).includes("publicnode")) return new Response("rate limited", { status: 429 });
      const parsed = JSON.parse(init.body) as any;
      const requests = Array.isArray(parsed) ? parsed : [parsed];
      const rows = requests.map((r: any) => {
        const selector = r.params.request.entry_point_selector as string;
        if (selector.startsWith("0x2cd5")) return { id: r.id, result: ["0xd0", "0x0"] };
        return { id: r.id, result: ["0x0", "0x0", "0x0"] };
      });
      return new Response(JSON.stringify(Array.isArray(parsed) ? rows : rows[0]),
        { headers: { "content-type": "application/json" } });
    }) as any;
    const page = await listAgents("sepolia", 3, fetchImpl);
    expect(page.total).toBe(208);
    expect(page.agents).toHaveLength(12);
    expect(urls.some((u) => u.includes("nodes.starknet.org"))).toBe(true);
    // total (2 attempts) + 60 reads in 3 chunks of 20, not 12 parallel bursts
    expect(urls.length).toBeLessThanOrEqual(6);
  });
});
