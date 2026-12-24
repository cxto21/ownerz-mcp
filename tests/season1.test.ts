import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  awardSeasonPoints, claimReferral, clawbackSeasonPoints,
  confirmTelegramLink, createTelegramLinkCode, matureSeasonPoints,
  recordShareClick, seasonDayKey, seasonHistory, seasonStatus,
  seasonWeekKey, submitSocialProof, syncReferrals, telegramGate,
  telegramSetupStatus, telegramWebhook, setupTelegramWebhook,
  TELEGRAM_WEBHOOK_URL, SEASON_DISCLAIMER,
} from "../src/season";
import { seasonProgramEntry, webCatalog } from "../src/app-catalog";
import { appPage, seasonPage } from "../src/app-page";
import type { AuthContext, Env } from "../src/types";
// App/channel clients ship as KV assets (/assets/app.js, /assets/channel.js);
// surface assertions cover page HTML plus the client that runs on it.
const APP_CLIENT_JS = readFileSync(new URL("../src/app-client.js", import.meta.url), "utf8");
const CHANNEL_CLIENT_JS = readFileSync(new URL("../src/channel-client.js", import.meta.url), "utf8");

// In-memory SQLite as a D1 double. No network, no Telegram, no funds.
const sqliteSpecifier = "node:sqlite";
const fsSpecifier = "node:fs";
const pathSpecifier = "node:path";
const { DatabaseSync } = (await import(sqliteSpecifier)) as any;
const { join } = (await import(pathSpecifier)) as any;
declare const process: { cwd(): string };

class FakeStatement {
  private params: unknown[] = [];
  constructor(private db: any, private sql: string) {}
  bind(...params: unknown[]) { this.params = params; return this; }
  async first<T>() { return (this.db.prepare(this.sql).get(...this.params) ?? null) as T | null; }
  async all<T>() { return { results: this.db.prepare(this.sql).all(...this.params) as T[] }; }
  async run() {
    const result = this.db.prepare(this.sql).run(...this.params);
    return { meta: { changes: Number(result.changes) } };
  }
}
class FakeD1 {
  constructor(private db: any) {}
  prepare(sql: string) { return new FakeStatement(this.db, sql); }
  async batch(statements: FakeStatement[]) {
    const results = [];
    for (const statement of statements) results.push(await statement.run());
    return results;
  }
}

const NOW = Math.floor(Date.UTC(2026, 11, 21, 12, 0, 0) / 1000); // Monday
const DAY = 86_400;

function makeEnv(extra: Record<string, unknown> = {}) {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const migration of [
    "0001_init.sql", "0032_account_balances_by_network.sql",
    "0033_ledger_jobs_receipts_by_network.sql", "0021_usernames.sql",
    "0037_season1_points.sql",
  ]) {
    db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  }
  const env = {
    DB: new FakeD1(db),
    KV: { get: async () => null, put: async () => undefined },
    STARKNET_RPC_URL: "https://example.invalid/rpc",
    STARKNET_CHAIN_ID: "SN_SEPOLIA",
    USDC_ADDRESS: `0x${"11".repeat(32)}`,
    ...extra,
  } as unknown as Env;
  return { db, env };
}

function addAccount(db: any, id: string, createdAt = NOW - 30 * DAY) {
  db.prepare(
    "INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, 0, 0, 0, ?)",
  ).run(id, `0x${id.padEnd(64, "0").slice(0, 64)}`, createdAt);
  db.prepare(
    "INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, expires_at, created_at) VALUES (?, ?, ?, 'test', '[]', 0, ?, ?)",
  ).run(`key_${id}`, id, `hash_${id}`, createdAt + 365 * DAY, createdAt);
}
function auth(accountId: string): AuthContext {
  return {
    accountId, apiKeyId: "key_test", walletAddress: "0x0",
    scopes: ["tools:run"], spendingCapCredits: 0, authMethod: "session",
  };
}
function addJob(db: any, accountId: string, toolId: string, credits: number, createdAt: number) {
  db.prepare(
    `INSERT INTO jobs (id, account_id, api_key_id, tool_id, quote_credits, status,
       idempotency_key, input_hash, created_at, updated_at, network)
     VALUES (?, ?, ?, ?, ?, 'delivered', ?, 'hash', ?, ?, 'starknet-sepolia')`,
  ).run(
    `job_${accountId}_${toolId}_${createdAt}_${credits}`, accountId, `key_${accountId}`, toolId, credits,
    `idem_${accountId}_${toolId}_${createdAt}`, createdAt, createdAt,
  );
}
const pointsTotal = (db: any, accountId: string) => Number(db.prepare(
  "SELECT COALESCE(SUM(points),0) AS n FROM season_points_events WHERE account_id=? AND state IN ('pending','matured')",
).get(accountId).n);

describe("season 1 ledger idempotency and caps", () => {
  it("awards once per idempotency key; replays return the first event", async () => {
    const { db, env } = makeEnv();
    addAccount(db, "acct_a");
    const input = {
      accountId: "acct_a", kind: "daily_share", category: "social" as const,
      points: 10, idempotencyKey: "acct_a|season1|daily_share|2026-12-21", now: NOW,
    };
    const first = await awardSeasonPoints(env, input);
    const replay = await awardSeasonPoints(env, input);
    expect(first.awarded).toBe(true);
    expect(replay.awarded).toBe(false);
    expect(replay.duplicate).toBe(true);
    expect(replay.event.id).toBe(first.event.id);
    expect(pointsTotal(db, "acct_a")).toBe(10);
  });

  it("enforces social+community caps: 30/day, 120/week, 1500/season of 10000", async () => {
    const { db, env } = makeEnv();
    addAccount(db, "acct_cap");
    // Daily cap: 30 in one day, the next point is refused atomically.
    await awardSeasonPoints(env, {
      accountId: "acct_cap", kind: "daily_share", category: "social", points: 30,
      idempotencyKey: "cap|day1", now: NOW,
    });
    await expect(awardSeasonPoints(env, {
      accountId: "acct_cap", kind: "telegram_checkin", category: "community", points: 2,
      idempotencyKey: "cap|day1-extra", now: NOW,
    })).rejects.toMatchObject({ code: "season_cap_reached" });
    expect(pointsTotal(db, "acct_cap")).toBe(30);
    // Weekly cap: 30/day Mon-Thu = 120, Friday social is refused.
    for (let d = 1; d <= 3; d++) {
      await awardSeasonPoints(env, {
        accountId: "acct_cap", kind: "daily_share", category: "social", points: 30,
        idempotencyKey: `cap|day${d + 1}`, now: NOW + d * DAY,
      });
    }
    await expect(awardSeasonPoints(env, {
      accountId: "acct_cap", kind: "daily_share", category: "social", points: 1,
      idempotencyKey: "cap|friday", now: NOW + 4 * DAY,
    })).rejects.toMatchObject({ code: "season_cap_reached" });
    // Product points are not blocked by the social caps.
    await awardSeasonPoints(env, {
      accountId: "acct_cap", kind: "discover_free_tool", category: "product", points: 2,
      idempotencyKey: "cap|product", now: NOW + 4 * DAY,
    });
    // Season social+community cap 1500: fill across weeks, then refuse.
    let week = 1;
    while (pointsTotal(db, "acct_cap") < 1502) {
      const base = NOW + week * 7 * DAY;
      for (let d = 0; d < 4 && pointsTotal(db, "acct_cap") < 1502; d++) {
        const remaining = 1500 - (pointsTotal(db, "acct_cap") - 2);
        await awardSeasonPoints(env, {
          accountId: "acct_cap", kind: "daily_share", category: "social",
          points: Math.min(30, remaining),
          idempotencyKey: `cap|w${week}d${d}`, now: base + d * DAY,
        });
      }
      week++;
      if (week > 20) throw new Error("cap fill loop did not converge");
    }
    const social = Number(db.prepare(
      `SELECT COALESCE(SUM(points),0) AS n FROM season_points_events
       WHERE account_id='acct_cap' AND category IN ('social','community')
         AND state IN ('pending','matured')`,
    ).get().n);
    expect(social).toBe(1500);
    await expect(awardSeasonPoints(env, {
      accountId: "acct_cap", kind: "daily_share", category: "social", points: 1,
      idempotencyKey: "cap|season-overflow", now: NOW + 200 * DAY,
    })).rejects.toMatchObject({ code: "season_cap_reached" });
  });

  it("pending matures on time; clawback removes it from the balance", async () => {
    const { db, env } = makeEnv();
    addAccount(db, "acct_m");
    await awardSeasonPoints(env, {
      accountId: "acct_m", kind: "referral_paid", category: "referral", points: 30,
      state: "pending", maturesAt: NOW + 14 * DAY,
      idempotencyKey: "acct_m|season1|paid", now: NOW,
    });
    expect(await matureSeasonPoints(env, NOW + 13 * DAY)).toBe(0);
    expect(await matureSeasonPoints(env, NOW + 14 * DAY)).toBe(1);
    expect(await clawbackSeasonPoints(env, "acct_m|season1|paid", "abuse_review", NOW + 15 * DAY)).toBe(true);
    expect(pointsTotal(db, "acct_m")).toBe(0);
  });

  it("mission windows reset by UTC day and ISO week", () => {
    expect(seasonDayKey(NOW)).toBe("2026-12-21");
    expect(seasonDayKey(NOW + DAY)).toBe("2026-12-22");
    expect(seasonWeekKey(NOW)).toBe(seasonWeekKey(NOW + 6 * DAY)); // Mon..Sun
    expect(seasonWeekKey(NOW + 7 * DAY)).not.toBe(seasonWeekKey(NOW));
  });
});

describe("season 1 product missions, share clicks, social proof", () => {
  it("discovery pays 2 per distinct free tool per day, idempotently, age-gated", async () => {
    const { db, env } = makeEnv();
    addAccount(db, "acct_old");
    addAccount(db, "acct_new", NOW - DAY);
    for (const tool of ["qr_generate", "summarize", "redact_pii", "detect_pii"]) {
      addJob(db, "acct_old", tool, 0, NOW - 3600);
      addJob(db, "acct_new", tool, 0, NOW - 3600);
    }
    const status = await seasonStatus(env, auth("acct_old"), "https://ownerz.example", NOW);
    expect(status.points_matured).toBe(6); // 3 tools/day cap
    const again = await seasonStatus(env, auth("acct_old"), "https://ownerz.example", NOW);
    expect(again.points_matured).toBe(6); // reading never farms
    const fresh = await seasonStatus(env, auth("acct_new"), "https://ownerz.example", NOW);
    expect(fresh.points_matured).toBe(0); // account younger than 7 days
    expect(status.disclaimer).toBe(SEASON_DISCLAIMER);
    expect(status.caps.social_community).toBe(1500);
    expect(status.caps.total).toBe(10000);
  });

  it("share clicks: unique visitors only, own/bot/duplicate excluded, 1 per 3, cap 5/day", async () => {
    const { db, env } = makeEnv();
    addAccount(db, "acct_share");
    const status = await seasonStatus(env, auth("acct_share"), "https://ownerz.example", NOW);
    const code = status.share.tracked_link.split("/s/")[1];
    const visitor = (n: number) => ({ ip: `203.0.113.${n}`, userAgent: "Mozilla/5.0" });
    expect((await recordShareClick(env, code, { ...visitor(1), accountId: "acct_share" }, NOW)).counted).toBe(false);
    expect((await recordShareClick(env, code, { ip: "203.0.113.2", userAgent: "Googlebot/2.1" }, NOW)).counted).toBe(false);
    for (let n = 10; n < 40; n++) await recordShareClick(env, code, visitor(n), NOW);
    expect((await recordShareClick(env, code, visitor(10), NOW)).counted).toBe(false);
    expect(pointsTotal(db, "acct_share")).toBe(5); // daily click cap
  });

  it("social proof needs the account code in a fetchable public post; one claim per URL", async () => {
    const { db, env } = makeEnv();
    addAccount(db, "acct_post");
    addAccount(db, "acct_thief");
    const status = await seasonStatus(env, auth("acct_post"), "https://ownerz.example", NOW);
    const fetcher = async () => ({ ok: true, text: `I built this with Ownerz ${status.share.code} #OwnerzSeason1` });
    const proof = await submitSocialProof(env, auth("acct_post"),
      { kind: "daily_share", url: "https://x.com/someone/status/123" },
      { now: NOW, fetcher });
    expect(proof.status).toBe("verified");
    expect(proof.points_awarded).toBe(10);
    // Same URL by another account: refused, no double award.
    await expect(submitSocialProof(env, auth("acct_thief"),
      { kind: "daily_share", url: "https://x.com/someone/status/123" },
      { now: NOW, fetcher })).rejects.toMatchObject({ code: "social_proof_already_claimed" });
    // Unfetchable / code missing: pending, zero points.
    const pending = await submitSocialProof(env, auth("acct_post"),
      { kind: "daily_share", url: "https://x.com/someone/status/456" },
      { now: NOW + DAY, fetcher: async () => ({ ok: false, text: "" }) });
    expect(pending.status).toBe("pending_verification");
    expect(pending.points_awarded).toBe(0);
    // WhatsApp and non-allowlisted hosts never verify.
    await expect(submitSocialProof(env, auth("acct_post"),
      { kind: "daily_share", url: "https://evil.example/post" },
      { now: NOW, fetcher })).rejects.toMatchObject({ code: "unsupported_social_proof" });
    expect(pointsTotal(db, "acct_post")).toBe(10);
  });
});

describe("season 1 referrals anti-sybil and caps", () => {
  it("self-referral blocked, one referrer ever, pays only after real use", async () => {
    const { db, env } = makeEnv();
    addAccount(db, "acct_ref");
    addAccount(db, "acct_friend", NOW - DAY);
    const status = await seasonStatus(env, auth("acct_ref"), "https://ownerz.example", NOW);
    const code = status.referrals.code;
    await expect(claimReferral(env, auth("acct_ref"), { code }, NOW))
      .rejects.toMatchObject({ code: "self_referral_blocked" });
    const claimed = await claimReferral(env, auth("acct_friend"), { code }, NOW);
    expect(claimed.status).toBe("pending"); // registration alone pays nothing
    expect(pointsTotal(db, "acct_ref")).toBe(0);
    await expect(claimReferral(env, auth("acct_friend"), { code }, NOW))
      .rejects.toMatchObject({ code: "referral_already_claimed" });
    addJob(db, "acct_friend", "qr_generate", 0, NOW + 60);
    await syncReferrals(env, NOW + 120);
    expect(pointsTotal(db, "acct_ref")).toBe(10);
    await syncReferrals(env, NOW + 180); // idempotent
    expect(pointsTotal(db, "acct_ref")).toBe(10);
    // Paid consumption: +30 pending, matures after 14 days.
    addJob(db, "acct_friend", "summarize", 5, NOW + 240);
    await syncReferrals(env, NOW + 300);
    const row = db.prepare(
      "SELECT state, points FROM season_points_events WHERE kind='referral_paid'",
    ).get();
    expect(row).toMatchObject({ state: "pending", points: 30 });
    await matureSeasonPoints(env, NOW + 300 + 14 * DAY);
    expect(db.prepare(
      "SELECT state FROM season_points_events WHERE kind='referral_paid'",
    ).get().state).toBe("matured");
  });

  it("weekly referral cap leaves excess pending for a later window", async () => {
    const { db, env } = makeEnv();
    addAccount(db, "acct_popular");
    const status = await seasonStatus(env, auth("acct_popular"), "https://ownerz.example", NOW);
    for (let n = 0; n < 7; n++) {
      addAccount(db, `acct_r${n}`, NOW - DAY);
      await claimReferral(env, auth(`acct_r${n}`), { code: status.referrals.code }, NOW);
      addJob(db, `acct_r${n}`, "qr_generate", 0, NOW + 60);
    }
    await syncReferrals(env, NOW + 120);
    expect(pointsTotal(db, "acct_popular")).toBe(50); // 5/week x 10
    const counts = db.prepare(
      "SELECT status, COUNT(*) AS n FROM season_referrals GROUP BY status",
    ).all();
    expect(counts).toContainEqual({ status: "verified", n: 5 });
    expect(counts).toContainEqual({ status: "pending", n: 2 });
    await syncReferrals(env, NOW + 7 * DAY); // next week verifies the rest
    expect(pointsTotal(db, "acct_popular")).toBe(70);
  });
});

describe("season 1 telegram gate and webhook", () => {
  it("gated by default: status, link code, and webhook say so, award nothing", async () => {
    const { db, env } = makeEnv();
    addAccount(db, "acct_tg");
    const gate = telegramGate(env);
    expect(gate.configured).toBe(false);
    expect(gate.missing).toEqual([
      "TELEGRAM_BOT_TOKEN", "TELEGRAM_WEBHOOK_SECRET", "TELEGRAM_GROUP_CHAT_ID",
    ]);
    const link = await createTelegramLinkCode(env, auth("acct_tg"), NOW);
    expect(link.status).toBe("gated");
    const webhook = await telegramWebhook(env, new Request("https://ownerz.example/api/telegram/webhook", { method: "POST" }),
      { update_id: 1, message: { from: { id: 42 }, chat: { id: 42 }, text: "/checkin" } }, { now: NOW });
    expect(webhook.status).toBe(503);
    expect(webhook.payload.status).toBe("gated");
    expect(pointsTotal(db, "acct_tg")).toBe(0);
    const status = await seasonStatus(env, auth("acct_tg"), "https://ownerz.example", NOW);
    expect(status.telegram.status).toBe("gated");
    expect(status.missions.find((m) => m.id === "telegram_join")?.gated).toBe(true);
  });

  it("configured: secret check, update dedupe, two-sided link, membership-gated points", async () => {
    const { db, env } = makeEnv({
      TELEGRAM_BOT_TOKEN: "test-token-not-real",
      TELEGRAM_WEBHOOK_SECRET: "test-webhook-secret",
      TELEGRAM_GROUP_CHAT_ID: "-100123",
      TELEGRAM_BOT_USERNAME: "ownerz_test_bot",
    });
    addAccount(db, "acct_tg2");
    const calls: string[] = [];
    const fetcher = async (method: string) => {
      calls.push(method);
      if (method === "getChatMember") return { ok: true, result: { status: "member" } };
      return { ok: true, result: {} };
    };
    const req = (secret: string) => new Request("https://ownerz.example/api/telegram/webhook", {
      method: "POST", headers: { "x-telegram-bot-api-secret-token": secret },
    });
    const bad = await telegramWebhook(env, req("wrong"),
      { update_id: 1, message: { from: { id: 7 }, chat: { id: 7 }, text: "/checkin" } },
      { now: NOW, fetcher });
    expect(bad.status).toBe(401);

    const link = await createTelegramLinkCode(env, auth("acct_tg2"), NOW) as any;
    expect(link.status).toBe("ready");
    const start = { update_id: 2, message: { from: { id: 7 }, chat: { id: 7 }, text: `/start link_${link.code}` } };
    const started = await telegramWebhook(env, req("test-webhook-secret"), start, { now: NOW, fetcher });
    expect(started.payload.status).toBe("link_pending_confirmation");
    const replay = await telegramWebhook(env, req("test-webhook-secret"), start, { now: NOW, fetcher });
    expect(replay.payload.status).toBe("duplicate_update");
    // Check-in before web confirmation earns nothing.
    const early = await telegramWebhook(env, req("test-webhook-secret"),
      { update_id: 3, message: { from: { id: 7 }, chat: { id: 7 }, text: "/checkin" } },
      { now: NOW, fetcher });
    expect(early.payload.status).toBe("not_linked");
    const confirmed = await confirmTelegramLink(env, auth("acct_tg2"), { confirm: true }, { now: NOW, fetcher }) as any;
    expect(confirmed.status).toBe("active");
    expect(confirmed.group_member).toBe(true);
    expect(confirmed.join_points_pending).toBe(25);
    const checkin = await telegramWebhook(env, req("test-webhook-secret"),
      { update_id: 4, message: { from: { id: 7 }, chat: { id: 7 }, text: "/checkin" } },
      { now: NOW, fetcher });
    expect(checkin.payload.status).toBe("checked_in");
    const again = await telegramWebhook(env, req("test-webhook-secret"),
      { update_id: 5, message: { from: { id: 7 }, chat: { id: 7 }, text: "/checkin" } },
      { now: NOW, fetcher });
    expect(again.payload.status).toBe("already_checked_in");
    expect(pointsTotal(db, "acct_tg2")).toBe(27); // 25 pending join + 2 check-in
    expect(calls).toContain("getChatMember");
    // Raw Telegram id is not stored in plaintext anywhere.
    const stored = db.prepare("SELECT subject_hash, subject_enc FROM season_social_links").get();
    expect(stored.subject_hash).toHaveLength(128); // SHA-512, not the raw id
    expect(stored.subject_enc).not.toBe("7");
  });
});

describe("season 1 telegram safe self-setup", () => {
  it("missing config: explicit 503 names, Telegram never called", async () => {
    const { env } = makeEnv({ TELEGRAM_BOT_TOKEN: "test-token-not-real" });
    let called = false;
    const fetcher = async () => { called = true; return { ok: true, result: {} }; };
    const setup = await setupTelegramWebhook(env, { fetcher });
    expect(setup.status).toBe(503);
    expect(setup.payload.missing).toEqual(["TELEGRAM_WEBHOOK_SECRET", "TELEGRAM_GROUP_CHAT_ID"]);
    const status = await telegramSetupStatus(env, { fetcher });
    expect(status.status).toBe(503);
    expect(called).toBe(false);
    expect(JSON.stringify(setup.payload)).not.toContain("test-token-not-real");
  });

  it("success: hardcoded URL, env secret only to Telegram, nothing secret returned", async () => {
    const { env } = makeEnv({
      TELEGRAM_BOT_TOKEN: "test-token-not-real",
      TELEGRAM_WEBHOOK_SECRET: "test-webhook-secret",
      TELEGRAM_GROUP_CHAT_ID: "-100123",
    });
    const calls: Array<[string, Record<string, unknown>]> = [];
    const fetcher = async (method: string, payload: Record<string, unknown>) => {
      calls.push([method, payload]);
      if (method === "getWebhookInfo") return { ok: true, result: {
        url: TELEGRAM_WEBHOOK_URL, pending_update_count: 0,
        allowed_updates: ["message", "chat_member"], last_error_message: "must not leak",
      } };
      return { ok: true, result: true };
    };
    // Caller-supplied redirect attempts are not part of the API and are ignored.
    const setup = await setupTelegramWebhook(env, { fetcher, url: "https://evil.example/hook",
      secret_token: "attacker" } as any);
    expect(setup.status).toBe(200);
    expect(setup.payload.status).toBe("webhook_registered");
    expect(setup.payload.webhook_url_matches).toBe(true);
    expect(calls[0][0]).toBe("setWebhook");
    expect(calls[0][1]).toEqual({
      url: "https://ownerz.naiamstudio.com/api/telegram/webhook",
      secret_token: "test-webhook-secret",
      allowed_updates: ["message", "chat_member"],
    });
    const serialized = JSON.stringify(setup.payload);
    expect(serialized).not.toContain("test-token-not-real");
    expect(serialized).not.toContain("test-webhook-secret");
    expect(serialized).not.toContain("must not leak");
    expect(serialized).not.toContain("evil.example");
    const status = await telegramSetupStatus(env, { fetcher });
    expect(status.status).toBe(200);
    expect(status.payload.webhook_url_matches).toBe(true);
    expect(JSON.stringify(status.payload)).not.toContain("test-webhook-secret");
  });

  it("telegram rejection: bounded error code, no description or secret echoed", async () => {
    const { env } = makeEnv({
      TELEGRAM_BOT_TOKEN: "test-token-not-real",
      TELEGRAM_WEBHOOK_SECRET: "test-webhook-secret",
      TELEGRAM_GROUP_CHAT_ID: "-100123",
    });
    const fetcher = async () => ({ ok: false, error_code: 401, description: "Unauthorized test-token-not-real" });
    const setup = await setupTelegramWebhook(env, { fetcher });
    expect(setup.status).toBe(502);
    expect(setup.payload.telegram_error_code).toBe(401);
    expect(JSON.stringify(setup.payload)).not.toContain("test-token-not-real");
    expect(JSON.stringify(setup.payload)).not.toContain("Unauthorized");
  });
});

describe("season 1 launch subroute and bounded history", () => {
  it("is not a catalog tool; dedicated page keeps honest copy; history is paginated and capped", async () => {
    const { db, env } = makeEnv();
    addAccount(db, "acct_hist");
    expect(webCatalog().find((t) => t.id === "season_1")).toBeUndefined();
    const tool = seasonProgramEntry();
    expect(tool).toBeTruthy();
    expect(tool?.runMode).toBe("panel");
    expect(tool?.description).toContain("not a token");
    expect(tool?.description).toContain("1,500 of the 10,000");
    expect(tool?.description).toContain("do not promise any future token, airdrop");
    const appHtml = appPage("https://ownerz.example") + APP_CLIENT_JS;
    expect(appHtml).not.toContain('"id":"season_1"');
    expect(appHtml).toContain('href="/season-1"');
    const html = seasonPage("https://ownerz.example") + APP_CLIENT_JS;
    expect(html).toContain("Season 1 points.");
    expect(html).toContain("season_1");
    expect(html).toContain("/api/season/status");
    expect(html).toContain('aria-label="Season 1 program"');
    const proof = tool.params.find((p) => p.name === "proof_url")!;
    const referral = tool.params.find((p) => p.name === "referral_code")!;
    expect(proof.optional).toBeUndefined();
    expect(proof.showWhen).toEqual({ param: "action", equalsAny: ["daily_share", "weekly_post"] });
    expect(referral.optional).toBeUndefined();
    expect(referral.showWhen).toEqual({ param: "action", equals: "claim_referral" });
    expect(html).toContain("equalsAny");
    expect(html).toContain("Public post URL is required");
    for (let n = 0; n < 3; n++) {
      await awardSeasonPoints(env, {
        accountId: "acct_hist", kind: "discover_free_tool", category: "product",
        points: 2, idempotencyKey: `acct_hist|season1|${n}`, now: NOW + n,
      });
    }
    const page = await seasonHistory(env, auth("acct_hist"), { limit: 9999, offset: 0 });
    expect(page.limit).toBe(50);
    expect(page.events).toHaveLength(3);
    const first = await seasonHistory(env, auth("acct_hist"), { limit: 2, offset: 0 });
    expect(first.has_more).toBe(true);
  });
});
