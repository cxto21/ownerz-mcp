import { describe, expect, it } from "vitest";
import { agentsPage, decodeByteArray, encodeByteArray, paymentModeFromFile, registrationFile } from "../src/agents-explorer";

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

  it("renders bounded page with strict/both badges and gated own-agent preview", () => {
    const html = agentsPage({
      network: "sepolia", total: 208, page: 1, pageSize: 12, registry: "0xabc", fetchedAt: "now",
      agents: [{ id: 208, owner: "0x1234567890abcdef1234", agentWallet: null, uri: "https://example.com/a.json", name: "<b>X</b>", description: "d", services: ["MCP"], paymentMode: "private", fileStatus: "ok" }],
    }, "https://ownerz.naiamstudio.com");
    expect(html).toContain("Strict STRK20");
    expect(html).toContain("Not registered yet");
    expect(html).toContain("&lt;b&gt;X&lt;/b&gt;");
    expect(html).toContain("208");
    expect(html).toContain("/agents?network=mainnet");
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
