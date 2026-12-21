import { describe, expect, it } from "vitest";
import { protonTranslate, protonTranslateStatus } from "../src/proton-translate";
import { findTool } from "../src/tools/registry";
import { webCatalog } from "../src/app-catalog";

const auth = { accountId: "acc_test", apiKeyId: "key_test" } as any;
const env = {} as any;
const KEY = "test-session-key-1234567890";

describe("proton_translate (same key as Lumo)", () => {
  it("is a catalog tool, processor declared, session key param", () => {
    const tool = findTool("proton_translate");
    expect(tool?.provider).toBe("proton-translate");
    expect(tool?.description).toContain("same Lumo API key");
    expect(tool?.description).toContain("never stored or logged");
    const web = webCatalog().find((t) => t.id === "proton_translate") as any;
    expect(web.runMode).toBe("panel");
    expect(web.params.map((p: any) => p.name)).toContain("lumo_api_key");
    expect(protonTranslateStatus(env).same_key_as_lumo).toBe(true);
  });

  it("translates with session key, redacts key from output and errors", async () => {
    let seenAuth = "";
    const ok = async (_url: string, init: any) => {
      seenAuth = init.headers.authorization;
      return new Response(JSON.stringify({
        translations: [{ text: `Hola ${KEY}`, source: "en" }],
        usage: { input_tokens: 3, output_tokens: 2 },
      }), { status: 200, headers: { "content-type": "application/json" } });
    };
    const out: any = await protonTranslate(env, auth,
      { text: `Hello ${KEY}`, target: "es", lumo_api_key: KEY }, ok as any);
    expect(seenAuth).toBe(`Bearer ${KEY}`);
    expect(JSON.stringify(out)).not.toContain(KEY);
    expect(out.credits).toBe(0);
    expect(out.mode).toBe("session_key");

    const fail = async () => new Response(JSON.stringify({
      error: { message: `bad key ${KEY}` },
    }), { status: 401, headers: { "content-type": "application/json" } });
    await expect(protonTranslate(env, auth,
      { text: "Hello", target: "es", lumo_api_key: KEY }, fail as any),
    ).rejects.toThrow(/401/);
    await expect(protonTranslate(env, auth,
      { text: "Hello", target: "es", lumo_api_key: KEY }, fail as any),
    ).rejects.not.toThrow(KEY);
  });

  it("fails closed without any key and bounds input", async () => {
    await expect(protonTranslate(env, auth, { text: "Hello", target: "es" }))
      .rejects.toThrow(/No Lumo key/);
    await expect(protonTranslate(env, auth,
      { text: "x".repeat(20_001), target: "es", lumo_api_key: KEY }))
      .rejects.toThrow(/exceed/);
    await expect(protonTranslate(env, auth,
      { text: "Hello", target: "not a lang!", lumo_api_key: KEY }))
      .rejects.toThrow(/language code/);
  });
});
