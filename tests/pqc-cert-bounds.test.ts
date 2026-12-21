import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CERT_SEARCH_MAX_ENTRIES_PROCESSED,
  CERT_SEARCH_MAX_ISSUERS,
  CERT_SEARCH_MAX_LIMIT,
  CERT_SEARCH_MAX_NAMES_PER_ENTRY,
  CERT_SEARCH_MAX_RESPONSE_BYTES,
  CERT_SEARCH_MAX_UNIQUE_SUBDOMAINS,
  certSearchTool,
  readBoundedResponseText,
  selectNewestCertEntries,
  shapeCertResults,
} from "../src/tools/cert-search";

// PQC best-practices slice B2: cert_search must bound the crt.sh response
// body by streamed bytes (never buffer it unbounded), cap the entries it
// shapes, and cap every per-entry field / aggregate set it returns, while
// normal results keep their existing shape and values.

const entry = (i: number, overrides: Record<string, unknown> = {}) => ({
  id: i,
  issuer_name: "C=US, O=Let's Encrypt, CN=R3",
  common_name: "example.com",
  name_value: "example.com",
  not_before: new Date(Date.UTC(2020, 0, 1) + i * 60_000).toISOString(),
  not_after: "2999-01-01T00:00:00",
  serial_number: `serial-${i}`,
  ...overrides,
});

describe("cert_search bounded response body", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads a normal chunked body, including a split multi-byte character", async () => {
    const text = JSON.stringify([{ issuer_name: "C=FR, O=Société, CN=X" }]);
    const bytes = new TextEncoder().encode(text);
    const splitAt = bytes.indexOf(0xc3) + 1; // inside the two-byte "é"
    expect(splitAt).toBeGreaterThan(1);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, splitAt));
        controller.enqueue(bytes.slice(splitAt));
        controller.close();
      },
    });
    await expect(readBoundedResponseText(new Response(body), 1_000)).resolves.toBe(text);
  });

  it("cancels the stream as soon as the byte cap is exceeded", async () => {
    let pulls = 0;
    let cancelled = false;
    const chunk = new Uint8Array(10).fill(0x61);
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    });
    await expect(readBoundedResponseText(new Response(body), 25)).rejects.toMatchObject({
      code: "provider_output_too_large",
      status: 502,
    });
    expect(cancelled).toBe(true);
    // Stopped near the cap instead of draining the endless stream.
    expect(pulls).toBeLessThan(10);
  });

  it("rejects on an over-cap Content-Length without reading the body", async () => {
    let pulled = false;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled = true;
        controller.enqueue(new TextEncoder().encode("[]"));
        controller.close();
      },
      cancel() {
        cancelled = true;
      },
    });
    const response = new Response(body, {
      headers: { "content-length": String(CERT_SEARCH_MAX_RESPONSE_BYTES + 1) },
    });
    await expect(readBoundedResponseText(response)).rejects.toMatchObject({
      code: "provider_output_too_large",
      status: 502,
    });
    expect(pulled).toBe(false);
    expect(cancelled).toBe(true);
  });

  it("tool run: oversized streamed crt.sh body is rejected and cancelled, not retried", async () => {
    let cancelled = false;
    const oneMiB = new Uint8Array(1024 * 1024).fill(0x61);
    const fetchMock = vi.fn(async () => new Response(new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(oneMiB);
      },
      cancel() {
        cancelled = true;
      },
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(certSearchTool.run!({ domain: "example.com" }, {} as never))
      .rejects.toMatchObject({ code: "provider_output_too_large", status: 502 });
    expect(cancelled).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("tool run: normal mocked crt.sh result keeps its existing shape", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify([entry(2), entry(1)]), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await certSearchTool.run!({ domain: "example.com" }, {} as never) as {
      total_certificates: number; processed_certificates: number; truncated: boolean;
      returned: number; cached: boolean; certificates: Array<{ serial_number: string }>;
    };
    expect(result.total_certificates).toBe(2);
    expect(result.processed_certificates).toBe(2);
    expect(result.truncated).toBe(false);
    expect(result.returned).toBe(2);
    expect(result.cached).toBe(false);
    expect(result.certificates[0].serial_number).toBe("serial-2");
  });
});

describe("cert_search entry and output caps", () => {
  it("processes at most the entry cap, keeping the newest records", () => {
    const total = CERT_SEARCH_MAX_ENTRIES_PROCESSED + 5;
    const entries = Array.from({ length: total }, (_, i) => entry(i));
    const out = shapeCertResults("example.com", entries, CERT_SEARCH_MAX_LIMIT, Date.parse("2026-06-01"));
    expect(out.total_certificates).toBe(total);
    expect(out.processed_certificates).toBe(CERT_SEARCH_MAX_ENTRIES_PROCESSED);
    expect(out.truncated).toBe(true);
    expect(out.returned).toBe(CERT_SEARCH_MAX_LIMIT);
    expect(out.active_certificates).toBe(CERT_SEARCH_MAX_ENTRIES_PROCESSED);
    // Newest first, and the five oldest records were the ones dropped.
    expect(out.certificates[0].serial_number).toBe(`serial-${total - 1}`);
    expect(out.unique_subdomains).toEqual(["example.com"]);
  });

  it("heap selection matches a stable newest-first sort, ties included", () => {
    let seed = 42;
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2_147_483_648;
      return seed;
    };
    const entries = Array.from({ length: 500 }, (_, i) => entry(i, {
      // Few distinct dates, so ties are common.
      not_before: `2026-01-${String(1 + (next() % 5)).padStart(2, "0")}T00:00:00`,
    }));
    const cap = 25;
    const expected = entries
      .map((e, seq) => ({ seq, notBefore: e.not_before }))
      .sort((a, b) => (a.notBefore === b.notBefore ? a.seq - b.seq : a.notBefore < b.notBefore ? 1 : -1))
      .slice(0, cap)
      .map((e) => e.seq);
    expect(selectNewestCertEntries(entries, cap).map((e) => e.seq)).toEqual(expected);
  });

  it("drops non-object upstream elements instead of crashing", () => {
    const entries = [null, "junk", 7, entry(1)] as never[];
    const out = shapeCertResults("example.com", entries, 50, Date.parse("2026-06-01"));
    expect(out.total_certificates).toBe(4);
    expect(out.processed_certificates).toBe(1);
    expect(out.returned).toBe(1);
  });

  it("caps names per entry, unique subdomains and issuers", () => {
    const manyNames = Array.from(
      { length: CERT_SEARCH_MAX_NAMES_PER_ENTRY + 50 },
      (_, i) => `host${i}.example.com`,
    ).join("\n");
    const namesOut = shapeCertResults(
      "example.com",
      [entry(1, { name_value: manyNames })],
      50,
      Date.parse("2026-06-01"),
    );
    expect(namesOut.certificates[0].names).toHaveLength(CERT_SEARCH_MAX_NAMES_PER_ENTRY);
    expect(namesOut.truncated).toBe(true);

    const subdomainEntries = Array.from(
      { length: CERT_SEARCH_MAX_UNIQUE_SUBDOMAINS + 1_000 },
      (_, i) => entry(i, { name_value: `host${i}.example.com` }),
    );
    const subdomainsOut = shapeCertResults("example.com", subdomainEntries, 1, Date.parse("2026-06-01"));
    expect(subdomainsOut.unique_subdomains).toHaveLength(CERT_SEARCH_MAX_UNIQUE_SUBDOMAINS);
    expect(subdomainsOut.truncated).toBe(true);

    const issuerEntries = Array.from(
      { length: CERT_SEARCH_MAX_ISSUERS + 500 },
      (_, i) => entry(i, { issuer_name: `C=US, O=Issuer ${i}, CN=X` }),
    );
    const issuersOut = shapeCertResults("example.com", issuerEntries, 1, Date.parse("2026-06-01"));
    expect(issuersOut.issuers).toHaveLength(CERT_SEARCH_MAX_ISSUERS);
    expect(issuersOut.truncated).toBe(true);
  });

  it("bounds hostile field types and lengths", () => {
    const hostile = entry(1, {
      id: "not-a-number",
      common_name: { nested: "object" },
      name_value: "a".repeat(300_000),
      issuer_name: `C=US, O=${"B".repeat(100_000)}, CN=X`,
      serial_number: "c".repeat(10_000),
      not_after: "d".repeat(10_000),
    });
    const out = shapeCertResults("example.com", [hostile] as never[], 50, Date.parse("2026-06-01"));
    const cert = out.certificates[0];
    expect(cert.id).toBeNull();
    expect(cert.common_name).toBeNull();
    expect(cert.names).toEqual([]);
    expect(cert.issuer!.length).toBeLessThanOrEqual(512);
    expect(cert.issuer_name!.length).toBeLessThanOrEqual(1_024);
    expect(cert.serial_number!.length).toBeLessThanOrEqual(128);
    expect(cert.not_after!.length).toBeLessThanOrEqual(64);
    expect(out.truncated).toBe(true);
  });

  it("clamps an excessive limit to the manifest maximum", () => {
    const entries = Array.from({ length: 300 }, (_, i) => entry(i));
    const out = shapeCertResults("example.com", entries, 100_000, Date.parse("2026-06-01"));
    expect(out.returned).toBe(CERT_SEARCH_MAX_LIMIT);
    expect(out.truncated).toBe(false);
  });
});
