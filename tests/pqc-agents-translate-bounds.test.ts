import { describe, expect, it, vi } from "vitest";
import {
  agentsPage, decodeByteArray, encodeByteArray, isFetchable, isPublicHost,
  listAgents, registrationFile, rpcCall,
} from "../src/agents-explorer";
import { protonTranslate, protonTranslateStatus, TRANSLATE_LIMITS } from "../src/proton-translate";

// Negative vectors from the Starknet L1 PQC best-practices review,
// final slice 1 (new surfaces): agents explorer + Proton Translate.
// Upstream RPC/registration/provider data is bounded by streaming
// caps, corrupt shapes fail closed instead of truncating/coercing,
// agent-controlled URIs pass an SSRF gate per redirect hop, and no
// secret is echoed through output, errors, or provider fields.

const KEY = "test-session-key-1234567890";
const auth = { accountId: "acc_test", apiKeyId: "key_test" } as any;

function endlessResponse(chunkBytes = 8192, headers: Record<string, string> = {}, status = 200) {
  const state = { cancelled: false, pulls: 0 };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) { state.pulls += 1; controller.enqueue(new Uint8Array(chunkBytes).fill(7)); },
    cancel() { state.cancelled = true; },
  });
  return { response: new Response(stream, { status, headers }), state };
}

const jsonRes = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

describe("agents explorer SSRF gate", () => {
  it("blocks private, loopback, credentialed, and service-port URIs", () => {
    const blocked = [
      "http://127.0.0.1/agent.json", "http://2130706433/agent.json",
      "http://0x7f.1/agent.json", "http://10.0.0.5/agent.json",
      "http://172.16.0.9/agent.json", "http://192.168.1.1/agent.json",
      "http://169.254.169.254/latest/meta-data", "http://100.64.0.1/agent.json",
      "https://localhost/agent.json", "https://foo.localhost/agent.json",
      "https://localhost./agent.json", "https://host.internal/agent.json",
      "https://host.local/agent.json", "https://metadata.google.internal/",
      "https://[::1]/agent.json", "https://user:pass@agents.example.org/a.json",
      "https://agents.example.org:22/a.json", "http://agents.example.org:2375/a.json",
      "ftp://agents.example.org/a.json", "https://intranet/a.json",
      "https://bad_host.example.org/a.json",
    ];
    for (const uri of blocked) expect(isFetchable(new URL(uri)), uri).toBe(false);
    expect(isPublicHost("8.8.8.8")).toBe(true);
    expect(isFetchable(new URL("https://agents.example.org/a.json"))).toBe(true);
    expect(isFetchable(new URL("http://8.8.8.8:8080/a.json"))).toBe(true);
  });

  it("revalidates every redirect hop and caps the registration file", async () => {
    const seen: string[] = [];
    const toPrivate = (async (url: URL) => {
      seen.push(String(url));
      return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest" } });
    }) as any;
    const res = await registrationFile("https://agents.example.org/a.json", toPrivate);
    expect(res.status).toBe("unsupported_scheme");
    expect(seen).toHaveLength(1); // private hop never fetched

    const { response, state } = endlessResponse();
    const oversize = await registrationFile("https://agents.example.org/a.json", (async () => response) as any);
    expect(oversize.status).toBe("invalid_json");
    expect(state.cancelled).toBe(true);

    const arrayJson = await registrationFile("https://agents.example.org/a.json",
      (async () => jsonRes([{ name: "x" }])) as any);
    expect(arrayJson.status).toBe("invalid_json");

    const noFetch = vi.fn(async () => jsonRes({ name: "x" }));
    expect((await registrationFile("https://user:pass@agents.example.org/a.json", noFetch as any)).status)
      .toBe("unsupported_scheme");
    expect((await registrationFile("ipfs://Qm" + "1".repeat(44) + "/../secret", noFetch as any)).status)
      .toBe("invalid_ipfs");
    expect((await registrationFile("https://agents.example.org.123/a.json", noFetch as any)).status)
      .toBe("unsupported_scheme");
    expect((await registrationFile("data:application/json,[1,2]")).status).toBe("invalid_json");
    expect(noFetch).not.toHaveBeenCalled();
  });
});

describe("agents explorer corrupt upstream data", () => {
  it("decodeByteArray rejects non-canonical shapes instead of truncating", () => {
    expect(decodeByteArray(["0x0", "0x61", "0x1", "0x0"])).toBe(""); // extra felt
    expect(decodeByteArray(["0x1", "0x1" + "0".repeat(62), "0x0", "0x0"])).toBe(""); // word > 31 bytes
    expect(decodeByteArray(["0x0", "0x6162", "0x1"])).toBe(""); // pending wider than declared
    expect(decodeByteArray(["0x0", "0x61", "0x20"])).toBe(""); // pending_len 32
    expect(decodeByteArray(["0x0", "0xff", "0x1"])).toBe(""); // invalid UTF-8
    expect(decodeByteArray(["0x0", "0x" + "f".repeat(100_000), "0x1"])).toBe(""); // giant felt
    const word = "0x" + "61".repeat(31);
    expect(decodeByteArray(["0x43", ...Array(67).fill(word), "0x0", "0x0"])).toBe(""); // > 2048 bytes
    expect(decodeByteArray(["0x0", "0x61", "0x1"])).toBe("a");
    expect(() => encodeByteArray("x".repeat(1025))).toThrow(RangeError);
  });

  it("rpcCall caps the response stream and rejects malformed felts", async () => {
    const { response, state } = endlessResponse(65_536);
    let init: any;
    const capped = await rpcCall("sepolia", "0x1", [], (async (_u: string, i: any) => { init = i; return response; }) as any);
    expect(capped).toBeNull();
    expect(state.cancelled).toBe(true);
    expect(init.redirect).toBe("manual"); // Workers rejects "error" without a compat flag
    expect(init.credentials).toBe("omit");

    const declared = endlessResponse(16, { "content-length": "999999999" });
    expect(await rpcCall("sepolia", "0x1", [], (async () => declared.response) as any)).toBeNull();
    expect(declared.state.cancelled).toBe(true);

    for (const body of [
      { result: ["0xzz"] }, { result: ["<script>"] }, { result: "0x1" },
      { error: { code: -1 }, result: ["0x1"] }, { result: Array(601).fill("0x1") },
    ]) {
      expect(await rpcCall("sepolia", "0x1", [], (async () => jsonRes(body)) as any)).toBeNull();
    }
    expect(await rpcCall("sepolia", "0x1", [], (async () => jsonRes({ result: ["0x2a"] })) as any))
      .toEqual(["0x2a"]);
  });

  it("listAgents fails closed on a corrupt total and malformed addresses", async () => {
    const hugeTotal = (async () => jsonRes({ result: ["0xffffffffffffffff"] })) as any;
    const empty = await listAgents("sepolia", 9, hugeTotal);
    expect(empty.total).toBe(0);
    expect(empty.agents).toEqual([]);

    const bySelector = (async (_u: string, init: any) => {
      const parsed = JSON.parse(init.body) as any;
      const requests = (Array.isArray(parsed) ? parsed : [parsed]) as any[];
      const rows = requests.map((r) => {
        const selector = r.params.request.entry_point_selector as string;
        if (selector.startsWith("0x2cd5")) return { id: r.id, result: ["0x1"] }; // total_agents
        if (selector.startsWith("0x3552")) return { id: r.id, result: ["0xzz"] }; // owner_of malformed
        return { id: r.id, result: ["0x0", "0x0", "0x0"] }; // empty ByteArray / zero wallet
      });
      return jsonRes(Array.isArray(parsed) ? rows : rows[0]);
    }) as any;
    const page = await listAgents("mainnet", 1, bySelector);
    expect(page.agents).toHaveLength(1);
    expect(page.agents[0].owner).toBeNull();
    expect(page.agents[0].agentWallet).toBeNull();
  });

  it("rendering escapes addresses and bounds caller-supplied data", () => {
    const card = {
      id: 1, owner: "<script>alert(1)</script>", agentWallet: '"><svg onload=x>',
      uri: "https://agents.example.org/a.json", name: "n".repeat(500),
      description: null, services: Array(50).fill("s".repeat(100)),
      paymentMode: "bogus", fileStatus: "bogus",
    } as any;
    const html = agentsPage({
      network: "bogus", total: Number.POSITIVE_INFINITY, page: -3, pageSize: 12,
      registry: "0xabc", fetchedAt: "now", agents: Array(50).fill(card),
    } as any, "https://ownerz.naiamstudio.com", card);
    expect(html).not.toContain("<script>alert(1)");
    expect(html).not.toContain("<svg onload");
    expect(html.match(/<article class="agent-card">/g)).toHaveLength(12);
    expect(html).toContain("Payment not declared");
  });
});

describe("proton translate input bounds", () => {
  it("rejects instead of truncating, dropping, or coercing", async () => {
    const env = { LUMO_API_KEY: "central-test-key-123456" } as any;
    const noFetch = vi.fn(async () => jsonRes({ translations: [{ text: "x" }] }));
    const cases: any[] = [
      { texts: Array(33).fill("hola"), target: "en", lumo_api_key: KEY },
      { text: "hola", texts: ["hola"], target: "en", lumo_api_key: KEY },
      { texts: ["hola", "   "], target: "en", lumo_api_key: KEY },
      { texts: ["hola", 42], target: "en", lumo_api_key: KEY },
      { text: "hola", target: "en", context: "x".repeat(501), lumo_api_key: KEY },
      { text: "hola", target: "en", context: 42, lumo_api_key: KEY },
      { text: "hola", target: "en", formality: "casual", lumo_api_key: KEY },
      { text: "hola", target: "en", source: 42, lumo_api_key: KEY },
      { text: "hola", target: 42, lumo_api_key: KEY },
      { text: "hola", target: "en", lumo_api_key: 42 }, // must not fall back to central key
      { text: "hola", target: "en", lumo_api_key: "short" },
      { text: "hola", target: "en", lumo_api_key: "has space in key value" },
      null, ["hola"],
    ];
    for (const input of cases) {
      await expect(protonTranslate(env, auth, input, noFetch as any)).rejects.toThrow();
    }
    expect(noFetch).not.toHaveBeenCalled();
    expect(protonTranslateStatus({ LUMO_API_KEY: "   " } as any).central_key_configured).toBe(false);
    expect(protonTranslateStatus({ LUMO_API_KEY: "bad key with spaces" } as any).modes).toEqual(["session_key"]);
  });

  it("accepts a frozen input object in session mode", async () => {
    const ok = (async () => jsonRes({ translations: [{ text: "Hello", source: "es" }] })) as any;
    const out: any = await protonTranslate({} as any, auth,
      Object.freeze({ text: "Hola", target: "en", lumo_api_key: KEY }), ok);
    expect(out.translations[0].text).toBe("Hello");
    expect(out.credits).toBe(0);
  });
});

describe("proton translate provider bounds", () => {
  const call = (fetchImpl: any, input: any = { text: "Hola", target: "en", lumo_api_key: KEY }, env: any = {}) =>
    protonTranslate(env, auth, input, fetchImpl);

  it("caps the provider response stream and discards oversized output", async () => {
    const { response, state } = endlessResponse(65_536);
    let init: any;
    await expect(call(async (_u: string, i: any) => { init = i; return response; }))
      .rejects.toThrow(/oversized/);
    expect(state.cancelled).toBe(true);
    expect(init.redirect).toBe("manual"); // Workers rejects "error" without a compat flag
    expect(init.credentials).toBe("omit");

    const declared = endlessResponse(16, { "content-length": String(TRANSLATE_LIMITS.maxResponseBytes + 1) });
    await expect(call(async () => declared.response)).rejects.toThrow(/oversized/);
    expect(declared.state.cancelled).toBe(true);

    await expect(call(async () => jsonRes({ translations: [{ text: "x".repeat(100_001) }] })))
      .rejects.toThrow(/oversized/);
  });

  it("fails closed on corrupt provider data and never echoes the key", async () => {
    await expect(call(async () => jsonRes({ translations: [] }))).rejects.toThrow(/mismatched/);
    await expect(call(async () => jsonRes({ translations: [{ text: "a" }, { text: "b" }] })))
      .rejects.toThrow(/mismatched/);
    await expect(call(async () => jsonRes({ translations: [{ text: { nested: KEY } }] })))
      .rejects.toThrow(/malformed/);
    await expect(call(async () => new Response("not json", { status: 401 }))).rejects.toThrow(/401/);
    await expect(call(async () => jsonRes({ error: { message: `bad ${KEY}` } }, 429)))
      .rejects.not.toThrow(KEY);

    const out: any = await call(async () => jsonRes({
      translations: [{ text: "Hello", source: `en ${KEY} ${"x".repeat(500)}` }],
      usage: { input_tokens: 1e12, output_tokens: "9" },
    }));
    expect(out.translations[0].source).toBeNull();
    expect(JSON.stringify(out)).not.toContain(KEY);
    expect(out.usage).toEqual({ input_tokens: 10_000_000, output_tokens: 0 });
  });

  function fakeDb(failLedgerInsert = false) {
    const calls: string[] = [];
    const db = {
      prepare(sql: string) {
        return {
          bind: () => ({
            sql,
            first: async () => ({ id: "acct_1", available_credits: 100, reserved_credits: 0, spent_credits: 0 }),
            run: async () => {
              calls.push(sql);
              if (failLedgerInsert && sql.startsWith("INSERT INTO ledger_entries")) throw new Error("d1 down");
              return { meta: { changes: 1 } };
            },
          }),
        };
      },
      batch: async (stmts: any[]) => { calls.push(...stmts.map((s) => `batch:${s.sql}`)); },
    };
    return { db, calls };
  }

  it("Ownerz-key mode is mainnet-only: Sepolia rejects before debit or provider", async () => {
    const { db, calls } = fakeDb();
    const env = { LUMO_API_KEY: "central-key-123456", DB: db } as never;
    const noFetch = vi.fn(async () => jsonRes({ translations: [] }));
    await expect(call(noFetch, { text: "Hola", target: "en" }, env))
      .rejects.toMatchObject({ code: "tool_unavailable_on_network" });
    expect(noFetch).not.toHaveBeenCalled();
    expect(calls.some((s) => s.includes("available_credits = available_credits - ?"))).toBe(false);
  });

  it("Ownerz-key rejection needs no debit reversal: nothing was debited", async () => {
    const { db, calls } = fakeDb(true);
    const env = { LUMO_API_KEY: "central-key-123456", DB: db } as never;
    const noFetch = vi.fn(async () => jsonRes({ translations: [{ text: "Hello" }] }));
    await expect(call(noFetch, { text: "Hola", target: "en" }, env))
      .rejects.toMatchObject({ code: "tool_unavailable_on_network" });
    expect(noFetch).not.toHaveBeenCalled();
    expect(calls.some((s) => s.includes("available_credits"))).toBe(false);
  });
});
