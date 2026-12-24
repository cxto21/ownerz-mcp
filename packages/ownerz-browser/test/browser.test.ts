import { describe, expect, it, vi } from "vitest";
import { OwnerzBrowserClient, OwnerzMiniappClient } from "../src/index.ts";

const PK = `ow_pk_test_${"a".repeat(32)}`;
function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
    map,
  };
}
function client(fetchFn?: typeof fetch) {
  const storage = memoryStorage();
  const assigned: string[] = [];
  const browser = new OwnerzBrowserClient({
    publishableKey: PK,
    connectOrigin: "https://ownerz.example.com",
    redirectUri: "https://app.example.com/callback",
    storage,
    location: { href: "https://app.example.com/callback", assign: (url) => assigned.push(url) },
    fetch: fetchFn,
  });
  return { browser, storage, assigned };
}

describe("ownerz browser connect", () => {
  it("rejects secret keys and builds a real PKCE authorize URL", async () => {
    expect(() => new OwnerzBrowserClient({
      publishableKey: `ow_sk_test_${"b".repeat(32)}`,
      connectOrigin: "https://ownerz.example.com",
      redirectUri: "https://app.example.com/callback",
      storage: memoryStorage(), location: { href: "https://app.example.com/", assign: () => undefined },
    })).toThrow(/secret key/i);
    const { browser } = client();
    const url = new URL(await browser.buildAuthorizeUrl({
      scopes: ["platform:read", "billing:charge"], spendingCapCredits: 500, state: "state-12345678",
    }));
    expect(url.origin + url.pathname).toBe("https://ownerz.example.com/connect/authorize");
    expect(url.searchParams.get("publishable_key")).toBe(PK);
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(url.searchParams.get("state")).toBe("state-12345678");
    expect(url.searchParams.get("spending_cap_credits")).toBe("500");
    expect(url.searchParams.has("product_id")).toBe(false);
  });

  it("validates state, exchanges code once, and clears PKCE storage", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({
        access_token: `ow_sess_${"c".repeat(32)}`, token_type: "Bearer", expires_in: 3600,
        scope: "platform:read", subject: "sub_x", session_id: "psess_1",
        product_id: "pprod_1", network: "starknet-sepolia", spending_cap_credits: 0,
      }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const { browser, storage } = client(fetchFn);
    const authorize = new URL(await browser.buildAuthorizeUrl({ state: "state-abcdefgh" }));
    const code = `ow_code_${"d".repeat(32)}`;
    const session = await browser.handleCallback(
      `https://app.example.com/callback?code=${code}&state=${authorize.searchParams.get("state")}`);
    expect(session.session_id).toBe("psess_1");
    expect(calls[0].url).toBe("https://ownerz.example.com/api/platform/connect/token");
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.code).toBe(code);
    expect(body.code_verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    expect(storage.map.size).toBe(0);
    await expect(browser.handleCallback(
      `https://app.example.com/callback?code=${code}&state=state-abcdefgh`)).rejects.toMatchObject({ code: "state_mismatch" });
  });

  it("miniapp adapter is Connect-only and validates the publishable key", async () => {
    const adapter = {
      name: "host", isAvailable: () => true,
      connect: vi.fn(async () => ({ session_id: "psess_2" })),
    };
    const miniapp = new OwnerzMiniappClient(adapter as never, {
      publishableKey: PK, connectOrigin: "https://ownerz.example.com",
      redirectUri: "https://app.example.com/callback",
    });
    await miniapp.connect({ scopes: ["platform:read"] });
    expect(adapter.connect).toHaveBeenCalledWith(expect.objectContaining({ publishableKey: PK }));
    expect((miniapp as unknown as Record<string, unknown>).sign).toBeUndefined();
    expect((miniapp as unknown as Record<string, unknown>).pay).toBeUndefined();
  });
});
