import { afterEach, describe, expect, it, vi } from "vitest";
import { encryptResult, sha256Hex, sha512Hex } from "../src/crypto";
import {
  approveMailOrder, getMailOrder, importMailOrder, rejectMailOrder,
  MAX_MAIL_APPROVE_ATTEMPTS, MAX_PENDING_MAIL_ORDERS,
} from "../src/mail";
import { buyZorSession, extendZorSession, zorAsset, zorBrowse, zorFetch, zorPack, zorSessionStatus } from "../src/zor-sessions";
import { transformBrowseHtml, MAX_BROWSE_HTML_CHARS, MAX_BROWSE_TITLE_CHARS } from "../src/zor-browse";
import type { AuthContext, Env } from "../src/types";

// Negative vectors from the Starknet L1 PQC best-practices review,
// backlog B-rest (mail/ZOR bounds): bounded inputs before processing or
// charge, decode-after-cap for attachments, pending-import cap, ZOR
// atomic byte reserve under concurrency, constant-time hash compares,
// and a linear-time browse transform on pathological HTML.

interface DatabaseSyncInstance {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...params: unknown[]): { changes: number | bigint };
    get(...params: unknown[]): Record<string, unknown> | undefined;
    all(...params: unknown[]): Record<string, unknown>[];
  };
}
type DatabaseSyncConstructor = new (path: string) => DatabaseSyncInstance;
declare const process: { cwd(): string };
const { DatabaseSync } = await import("node:sqlite" as string) as { DatabaseSync: DatabaseSyncConstructor };
const { readFileSync } = await import("node:fs" as string) as { readFileSync(path: string, encoding: string): string };
const { join } = await import("node:path" as string) as { join(...parts: string[]): string };

class FakeStatement {
  private params: unknown[] = [];
  constructor(private db: DatabaseSyncInstance, private sql: string) {}
  bind(...params: unknown[]) { this.params = params; return this; }
  async first<T>() { return (this.db.prepare(this.sql).get(...this.params) ?? null) as T | null; }
  async all<T>() { return { results: this.db.prepare(this.sql).all(...this.params) as T[] }; }
  async run() { return { meta: { changes: Number(this.db.prepare(this.sql).run(...this.params).changes) } }; }
}
class FakeD1 {
  constructor(private db: DatabaseSyncInstance) {}
  prepare(sql: string) { return new FakeStatement(this.db, sql); }
  async batch(statements: FakeStatement[]) {
    const results = [];
    for (const statement of statements) results.push(await statement.run());
    return results;
  }
}

const auth: AuthContext = {
  accountId: "acct_1", apiKeyId: "key_1", walletAddress: `0x${"a".repeat(64)}`,
  scopes: ["tools:run", "balance:read"], spendingCapCredits: 10000, authMethod: "api_key",
};
const EMAIL = "owner@example.proton.me";

async function makeEnv(balance = 500) {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const migration of ["0001_init.sql", "0032_account_balances_by_network.sql", "0033_ledger_jobs_receipts_by_network.sql", "0035_payment_intents_by_network.sql", "0002_proton.sql", "0004_mail_loop.sql", "0005_security_ops.sql", "0014_zor_sessions.sql"]) {
    db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  }
  const ts = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, ?, 0, 0, ?)")
    .run("acct_1", auth.walletAddress, balance, ts);
  db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at)
              VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`)
    .run("key_1", "acct_1", "hash", "ownerz_abcd", JSON.stringify(auth.scopes), 10000, ts + 30 * 86400, ts);
  const env = {
    DB: new FakeD1(db),
    RESULT_ENCRYPTION_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
  } as unknown as Env;
  const encrypted = await encryptResult(env, { email: EMAIL });
  db.prepare(`INSERT INTO proton_links (account_id, email_hash, email_ciphertext, email_iv, status, created_at, updated_at)
              VALUES (?, ?, ?, ?, 'linked_unverified', ?, ?)`)
    .run("acct_1", await sha256Hex(EMAIL), encrypted.ciphertext, encrypted.iv, ts, ts);
  return { env, db, ts };
}

const orderBody = (key: string, tool = "redact_pii", content = "Contact ana@example.com") =>
  ["OWNERZ/1", `tool=${tool}`, `idempotency_key=${key}`, "", content].join("\n");
const mail = (key: string, extra: Record<string, unknown> = {}) => ({
  from: EMAIL, body: orderBody(key), source: "eml_import", ...extra,
}) as never;

describe("mail attachment bounds (decode-after-cap)", () => {
  it("rejects oversized PDF base64 and declared size before decoding, accepts a valid PDF", async () => {
    const { env } = await makeEnv();
    const pdfBody = orderBody("pdf-1", "pdf_to_text", "");
    // Encoded length beyond the 5 MB cap: rejected on length alone.
    await expect(importMailOrder(env, auth, mail("pdf-1", {
      body: pdfBody,
      attachments: [{
        filename: "a.pdf", content_type: "application/pdf", size_bytes: 10,
        pdf_base64: "A".repeat(6_666_672),
      }],
    }))).rejects.toMatchObject({ code: "invalid_attachment", status: 413 });
    // Declared size beyond the cap with a tiny payload: also pre-decode.
    await expect(importMailOrder(env, auth, mail("pdf-1", {
      body: pdfBody,
      attachments: [{
        filename: "a.pdf", content_type: "application/pdf", size_bytes: 5_000_001,
        pdf_base64: btoa("%PDF-1.4 tiny"),
      }],
    }))).rejects.toMatchObject({ code: "invalid_attachment", status: 413 });

    const bytes = new TextEncoder().encode("%PDF-1.4 hello");
    const digest = await sha256Hex(bytes);
    const ok = await importMailOrder(env, auth, mail("pdf-1", {
      body: pdfBody,
      attachments: [{
        filename: "a.pdf", content_type: "application/pdf", size_bytes: bytes.length,
        pdf_base64: btoa("%PDF-1.4 hello"), sha256: digest.toUpperCase(),
      }],
    }));
    expect(ok.status).toBe("awaiting_approval");
    // Malformed/oversized declared hash fails closed.
    await expect(importMailOrder(env, auth, mail("pdf-2", {
      body: orderBody("pdf-2", "pdf_to_text", ""),
      attachments: [{
        filename: "a.pdf", content_type: "application/pdf", size_bytes: bytes.length,
        pdf_base64: btoa("%PDF-1.4 hello"), sha256: "z".repeat(100_000),
      }],
    }))).rejects.toMatchObject({ code: "attachment_hash_mismatch" });
  });

  it("bounds text attachments per-file and cumulatively before hashing", async () => {
    const { env } = await makeEnv();
    const text = (chars: number) => ({
      filename: "a.txt", content_type: "text/plain",
      size_bytes: chars, text: "x".repeat(chars),
    });
    await expect(importMailOrder(env, auth, mail("txt-1", {
      attachments: [text(100_001)],
    }))).rejects.toMatchObject({ code: "invalid_attachment", status: 413 });
    // Each under the cap, together over it.
    await expect(importMailOrder(env, auth, mail("txt-2", {
      attachments: [text(60_000), { ...text(60_000), filename: "b.txt" }],
    }))).rejects.toMatchObject({ code: "invalid_attachment", status: 413 });
    const ok = await importMailOrder(env, auth, mail("txt-3", {
      body: orderBody("txt-3", "redact_pii", ""),
      attachments: [text(1_000)],
    }));
    expect(ok.status).toBe("awaiting_approval");
  });

  it("rejects malformed envelope fields without touching storage", async () => {
    const { env, db } = await makeEnv();
    await expect(importMailOrder(env, auth, mail("m-1", { from: "x".repeat(10_000) })))
      .rejects.toMatchObject({ code: "invalid_sender" });
    await expect(importMailOrder(env, auth, mail("m-2", { subject: "s".repeat(10_000) })))
      .rejects.toMatchObject({ code: "invalid_mail_order" });
    await expect(importMailOrder(env, auth, mail("m-3", { message_id: "i".repeat(10_000) })))
      .rejects.toMatchObject({ code: "invalid_message_id" });
    await expect(importMailOrder(env, auth, mail("m-4", { attachments: "nope" })))
      .rejects.toMatchObject({ code: "invalid_attachment" });
    await expect(importMailOrder(env, auth, mail("m-5", { attachments: ["nope"] })))
      .rejects.toMatchObject({ code: "invalid_attachment" });
    await expect(importMailOrder(env, auth, mail("m-6", {
      attachments: [{ filename: "f".repeat(10_000), content_type: "text/plain", size_bytes: 0, text: "" }],
    }))).rejects.toMatchObject({ code: "invalid_attachment" });
    await expect(importMailOrder(env, auth, mail("m-7", {
      attachments: [{ filename: "a.txt", content_type: "t".repeat(10_000), size_bytes: 0, text: "" }],
    }))).rejects.toMatchObject({ code: "invalid_attachment" });
    const count = db.prepare("SELECT COUNT(*) AS n FROM mail_orders").get() as Record<string, unknown>;
    expect(Number(count.n)).toBe(0);
  });
});

describe("mail pending-import and approval bounds", () => {
  it("caps pending imports atomically; replay at the cap still returns the existing order", async () => {
    const { env } = await makeEnv();
    let first: Awaited<ReturnType<typeof importMailOrder>> | null = null;
    for (let i = 0; i < MAX_PENDING_MAIL_ORDERS; i++) {
      const imported = await importMailOrder(env, auth, mail(`pending-${i}`));
      first ??= imported;
    }
    await expect(importMailOrder(env, auth, mail("pending-overflow")))
      .rejects.toMatchObject({ code: "mail_pending_limit", status: 429 });
    const replay = await importMailOrder(env, auth, mail("pending-0"));
    expect(replay.duplicate).toBe(true);
    expect(replay.mail_order_id).toBe(first!.mail_order_id);
    // Rejecting one frees a slot.
    await rejectMailOrder(env, auth, String(first!.mail_order_id));
    const after = await importMailOrder(env, auth, mail("pending-after-reject"));
    expect(after.status).toBe("awaiting_approval");
  });

  it("bounds approval attempts and oversized order ids", async () => {
    const { env, db } = await makeEnv();
    const imported = await importMailOrder(env, auth, mail("attempts-1"));
    db.prepare("UPDATE mail_orders SET attempt_count = ? WHERE id = ?")
      .run(MAX_MAIL_APPROVE_ATTEMPTS, String(imported.mail_order_id));
    let runnerCalls = 0;
    await expect(approveMailOrder(env, auth, String(imported.mail_order_id), async () => {
      runnerCalls++;
      return { job_id: "job_1", status: "delivered" };
    })).rejects.toMatchObject({ code: "mail_attempt_limit", status: 429 });
    expect(runnerCalls).toBe(0);
    await expect(getMailOrder(env, auth, "m".repeat(10_000)))
      .rejects.toMatchObject({ code: "mail_order_not_found" });
    await expect(rejectMailOrder(env, auth, "m".repeat(10_000)))
      .rejects.toMatchObject({ code: "mail_order_not_found" });
  });
});


// Slice 0.6: new ZOR packs/extensions are mainnet-only; Sepolia tests
// seed a session pack paid for before the slice (honored until expiry).
async function seedZorSession(db: any, ts: number) {
  const token = "zor_sess_seeded_prepaid_session_token";
  db.prepare(`INSERT INTO zor_sessions
      (id, account_id, api_key_id, token_hash, pack_minutes, credits, requests_cap, bytes_cap, starts_at, expires_at, created_at)
     VALUES (?, 'acct_1', 'key_1', ?, 10, 15, 60, 25000000, ?, ?, ?)`)
    .run("zor_seeded", await sha512Hex(token), ts, ts + 600, ts);
  return { session_token: token, session_id: "zor_seeded" };
}

describe("zor input bounds", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("rejects oversized idempotency keys and non-scalar packs without charging", async () => {
    const { env, db } = await makeEnv();
    // Slice 0.6 gate fires before pack/idempotency validation.
    await expect(buyZorSession(env, auth, { minutes: 10, idempotency_key: "k".repeat(129) }))
      .rejects.toMatchObject({ code: "tool_unavailable_on_network" });
    for (const bad of [true, [10], "1".repeat(10_000), { minutes: 10 }]) {
      expect(() => zorPack(bad)).toThrowError(expect.objectContaining({ code: "invalid_pack" }));
    }
    expect(zorPack("10").minutes).toBe(10);
    const balance = db.prepare("SELECT balance_credits FROM accounts WHERE id = 'acct_1'").get() as Record<string, unknown>;
    expect(Number(balance.balance_credits)).toBe(500);
  });

  it("validates token/url/max_chars before consuming any session slot", async () => {
    const { env, db, ts } = await makeEnv();
    const bought = await seedZorSession(db, ts);
    const token = bought.session_token!;
    await expect(zorFetch(env, auth, { session_token: "t".repeat(10_000), url: "https://example.com/" }))
      .rejects.toMatchObject({ code: "zor_session_not_found" });
    await expect(zorSessionStatus(env, auth, "t".repeat(10_000)))
      .rejects.toMatchObject({ code: "zor_session_not_found" });
    await expect(extendZorSession(env, auth, { session_token: "t".repeat(10_000) }))
      .rejects.toMatchObject({ code: "tool_unavailable_on_network" });
    await expect(zorFetch(env, auth, { session_token: token, url: `https://example.com/${"u".repeat(10_000)}` }))
      .rejects.toMatchObject({ code: "invalid_input" });
    await expect(zorBrowse(env, auth, { session_token: token, url: 42 }))
      .rejects.toMatchObject({ code: "invalid_input" });
    await expect(zorAsset(env, auth, { session_token: token, url: "" }))
      .rejects.toMatchObject({ code: "invalid_input" });
    await expect(zorFetch(env, auth, { session_token: token, url: "https://example.com/", max_chars: Number.NaN }))
      .rejects.toMatchObject({ code: "invalid_input" });
    await expect(zorFetch(env, auth, { session_token: token, url: "https://example.com/", max_chars: {} }))
      .rejects.toMatchObject({ code: "invalid_input" });
    const row = db.prepare("SELECT requests_used, bytes_used, rate_window_count FROM zor_sessions").get() as Record<string, unknown>;
    expect(Number(row.requests_used)).toBe(0);
    expect(Number(row.bytes_used)).toBe(0);
    expect(Number(row.rate_window_count)).toBe(0);
  });
});

describe("zor atomic byte reserve", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("concurrent fetches cannot exceed bytes_cap; settle refunds the unused reserve", async () => {
    const { env, db, ts } = await makeEnv();
    const bought = await seedZorSession(db, ts);
    db.prepare("UPDATE zor_sessions SET bytes_cap = 1500, bytes_used = 0").run();
    const body = `<html><head><title>T</title></head><body>${"x".repeat(1_000)}</body></html>`;
    // Delayed upstream so both consumes overlap while the first reserve
    // is still held; without the reserve both would fetch full bodies.
    vi.stubGlobal("fetch", vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return new Response(body, { status: 200, headers: { "content-type": "text/html" } });
    }));
    const results = await Promise.allSettled([
      zorFetch(env, auth, { session_token: bought.session_token, url: "https://example.com/a" }),
      zorFetch(env, auth, { session_token: bought.session_token, url: "https://example.com/b" }),
    ]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatchObject({ code: "zor_bandwidth_exhausted" });
    const row = db.prepare("SELECT requests_used, bytes_used, bytes_cap FROM zor_sessions").get() as Record<string, unknown>;
    expect(Number(row.requests_used)).toBe(1);
    expect(Number(row.bytes_used)).toBe(new TextEncoder().encode(body).length);
    expect(Number(row.bytes_used)).toBeLessThanOrEqual(Number(row.bytes_cap));
  });

  it("asset reserve settles to actual bytes and refunds fully on failure", async () => {
    const { env, db, ts } = await makeEnv();
    const bought = await seedZorSession(db, ts);
    const image = new Uint8Array(2_048).fill(9);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(image,
      { status: 200, headers: { "content-type": "image/png" } })));
    const asset = await zorAsset(env, auth, { session_token: bought.session_token, url: "https://example.com/i.png" });
    expect(asset.bytes_read).toBe(2_048);
    let row = db.prepare("SELECT bytes_used FROM zor_sessions").get() as Record<string, unknown>;
    expect(Number(row.bytes_used)).toBe(2_048);

    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope",
      { status: 200, headers: { "content-type": "text/html" } })));
    await expect(zorAsset(env, auth, { session_token: bought.session_token, url: "https://example.com/x" }))
      .rejects.toMatchObject({ code: "unsupported_content" });
    row = db.prepare("SELECT bytes_used FROM zor_sessions").get() as Record<string, unknown>;
    expect(Number(row.bytes_used)).toBe(2_048);
  });

  it("concurrent extends both reject on Sepolia (mainnet-only), nothing charged", async () => {
    const { env, db, ts } = await makeEnv();
    const bought = await seedZorSession(db, ts);
    const results = await Promise.allSettled([
      extendZorSession(env, auth, { session_token: bought.session_token }),
      extendZorSession(env, auth, { session_token: bought.session_token }),
    ]);
    expect(results.every((r) => r.status === "rejected"
      && (r as PromiseRejectedResult).reason?.code === "tool_unavailable_on_network")).toBe(true);
    const row = db.prepare("SELECT extensions_used FROM zor_sessions").get() as Record<string, unknown>;
    expect(Number(row.extensions_used)).toBe(0);
    const balance = db.prepare("SELECT balance_credits FROM accounts WHERE id = 'acct_1'").get() as Record<string, unknown>;
    expect(Number(balance.balance_credits)).toBe(500);
  });

  it("browse inlines CSS without network references", async () => {
    const { env, db, ts } = await makeEnv();
    const bought = await seedZorSession(db, ts);
    vi.stubGlobal("fetch", vi.fn(async (url: string) => String(url).endsWith(".css")
      ? new Response("@import url(https://evil.example/x.css); body{background:url(https://evil.example/i.png);color:red}",
        { status: 200, headers: { "content-type": "text/css" } })
      : new Response(`<html><head><title>P</title><link rel="stylesheet" href="/a.css"></head><body>Hi</body></html>`,
        { status: 200, headers: { "content-type": "text/html" } })));
    const out = await zorBrowse(env, auth, { session_token: bought.session_token, url: "https://example.com/" });
    expect(out.html).not.toContain("evil.example");
    expect(out.html).toContain("color:red");
  });
});

describe("browse transform bounds", () => {
  it("stays linear and bounded on pathological HTML", () => {
    const hostile = "<script>".repeat(50_000) + "<a ".repeat(50_000) + "<div onx=\"".repeat(20_000);
    const out = transformBrowseHtml(hostile, "https://example.com/");
    expect(out.html).not.toContain("<script>alert");
    expect(out.html.length).toBeLessThanOrEqual(MAX_BROWSE_HTML_CHARS + 2_000);
    const huge = transformBrowseHtml("x".repeat(2_000_000), "https://example.com/");
    expect(huge.html.length).toBeLessThanOrEqual(MAX_BROWSE_HTML_CHARS + 2_000);
    const titled = transformBrowseHtml(
      `<html><head><title>${"t".repeat(5_000)}</title></head><body>Hi</body></html>`,
      "https://example.com/");
    expect(titled.title).toHaveLength(MAX_BROWSE_TITLE_CHARS);
  });

  it("strips every network-loading surface, keeps layout CSS", () => {
    const out = transformBrowseHtml(
      `<html><head><title>Hi</title>
       <style>@import "https://evil.example/a.css"; body{background:url(https://evil.example/i.png);color:blue}</style></head>
       <body background="https://evil.example/bg.png">
       <div style="background-image:url('https://evil.example/d.png');color:green">x</div>
       <video src="https://evil.example/v.mp4" poster="https://evil.example/p.png"></video>
       <a href="/next" ping="https://evil.example/ping">Next</a>
       <input type="image" src="https://evil.example/b.png">
       <svg><use href="https://evil.example/s.svg#x"></use></svg>
       <img src="/i.png" alt="pic">
       </body></html>`,
      "https://example.com/page");
    expect(out.html).not.toContain("evil.example");
    expect(out.html).toContain("color:blue");
    expect(out.html).toContain("color:green");
    expect(out.html).toContain('data-zor-url="https://example.com/next"');
    expect(out.html).toContain('data-zor-img="https://example.com/i.png"');
    expect(out.title).toBe("Hi");
  });

  it("oversized tags lose attributes but stay inert; legit links still route", () => {
    const out = transformBrowseHtml(
      `<html><body><a href="/ok" title="${"y".repeat(9_000)}">x</a>` +
      `<div class="${"z".repeat(9_000)}">y</div>` +
      `<a href="https://example.com/${"u".repeat(9_000)}">long</a></body></html>`,
      "https://example.com/");
    expect(out.html).toContain('data-zor-url="https://example.com/ok"');
    expect(out.html).not.toContain("yyyy");
    expect(out.html).not.toContain("zzzz");
    expect(out.html).not.toContain("uuuu");
  });
});
