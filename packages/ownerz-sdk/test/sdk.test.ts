import { describe, expect, it, vi } from "vitest";
import {
  OwnerzPublicClient, OwnerzServerClient, OwnerzSessionClient,
  parseOwnerzKey, redactOwnerzCredentials, signWebhookPayload, verifyWebhookSignature,
} from "../src/index.ts";

const PK = `ow_pk_test_${"a".repeat(32)}`;
const SK = `ow_sk_test_${"b".repeat(32)}`;
const SESS = `ow_sess_${"c".repeat(32)}`;
const WHSEC = `ow_whsec_${"d".repeat(32)}`;

function fakeFetch(responses: Array<{ status?: number; body: unknown }>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  let index = 0;
  const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses[Math.min(index++, responses.length - 1)];
    return new Response(JSON.stringify(next.body), {
      status: next.status ?? 200, headers: { "content-type": "application/json" },
    });
  });
  return { fetchFn: fetchFn as unknown as typeof fetch, calls };
}

describe("ownerz sdk real wire shapes", () => {
  it("parses only ow_* test credentials", () => {
    expect(parseOwnerzKey(PK).kind).toBe("publishable");
    expect(parseOwnerzKey(SK).network).toBe("starknet-sepolia");
    expect(() => parseOwnerzKey("sk_test_1234567890123456")).toThrow();
    expect(() => new OwnerzServerClient({ baseUrl: "https://example.com" }, PK)).toThrow();
    expect(() => new OwnerzPublicClient({ baseUrl: "https://example.com" }, SK)).toThrow();
  });

  it("uses real routes and body idempotency_key, with no key-management surface", async () => {
    const { fetchFn, calls } = fakeFetch([{ body: { operation_id: "pop_1", status: "settled" } }]);
    const client = new OwnerzServerClient({ baseUrl: "https://ownerz.example.com", fetch: fetchFn }, SK);
    await client.charge({ credits: 10, subject: "sub_x" }, { idempotencyKey: "charge-1" });
    expect(calls[0].url).toBe("https://ownerz.example.com/api/platform/billing/charge");
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({ credits: 10, idempotency_key: "charge-1" });
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe(`Bearer ${SK}`);
    expect((client as unknown as Record<string, unknown>).productKeys).toBeUndefined();
    expect((client as unknown as Record<string, unknown>).keys).toBeUndefined();
  });

  it("retries idempotent mutations but never code exchange", async () => {
    const retry = fakeFetch([
      { status: 503, body: { code: "unavailable", detail: "retry", retryable: true } },
      { body: { channel_id: "chan_1", platform_billing: {} } },
    ]);
    const server = new OwnerzServerClient({ baseUrl: "https://ownerz.example.com", fetch: retry.fetchFn, maxRetries: 2 }, SK);
    await server.channels.create({ expires_in_seconds: 86400 }, { idempotencyKey: "chan-1" });
    expect(retry.calls).toHaveLength(2);
    expect(JSON.parse(String(retry.calls[1].init.body)).idempotency_key).toBe("chan-1");

    const exchange = fakeFetch([{ status: 503, body: { code: "unavailable", detail: "retry", retryable: true } }]);
    const server2 = new OwnerzServerClient({ baseUrl: "https://ownerz.example.com", fetch: exchange.fetchFn, maxRetries: 2 }, SK);
    await expect(server2.connectExchange({
      code: `ow_code_${"e".repeat(32)}`, code_verifier: "v".repeat(43),
      redirect_uri: "https://app.example.com/callback",
    })).rejects.toMatchObject({ code: "unavailable" });
    expect(exchange.calls).toHaveLength(1);
  });

  it("session and public clients hit real routes", async () => {
    const session = fakeFetch([{ body: { session_id: "psess_1" } }]);
    const client = new OwnerzSessionClient({ baseUrl: "https://ownerz.example.com", fetch: session.fetchFn }, SESS);
    await client.sessionInfo();
    expect(session.calls[0].url).toContain("/api/platform/connect/session");

    const pub = fakeFetch([{ body: { credits: 3 } }]);
    const publicClient = new OwnerzPublicClient(
      { baseUrl: "https://ownerz.example.com", fetch: pub.fetchFn, origin: "https://app.example.com" }, PK);
    await publicClient.storageQuote({ size_bytes: 10 });
    expect(pub.calls[0].url).toContain("/api/platform/storage/quote");
  });

  it("redacts ow_* shapes and verifies webhook signatures", async () => {
    expect(redactOwnerzCredentials(`leaked ${SK} ${SESS} ${WHSEC}`)).not.toContain("ow_");
    const body = JSON.stringify({ type: "billing.charged" });
    const header = await signWebhookPayload(WHSEC, body, 1_700_000_000);
    expect(await verifyWebhookSignature(WHSEC, body, header, 300, 1_700_000_100)).toBe(true);
    expect(await verifyWebhookSignature(WHSEC, `${body} `, header, 300, 1_700_000_100)).toBe(false);
  });
});
