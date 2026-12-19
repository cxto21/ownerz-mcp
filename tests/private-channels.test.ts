import { describe, expect, it } from "vitest";
import {
  channelCredits, channelPage, cleanupPrivateChannels, createPrivateChannel,
  joinPrivateChannel, listChannelMessages, listPrivateChannels, postChannelMessage,
} from "../src/private-channels";
import { webCatalog } from "../src/app-catalog";
import { appPage } from "../src/app-page";
import type { AuthContext, Env } from "../src/types";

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
function makeEnv(balance = 200) {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const migration of ["0001_init.sql", "0005_security_ops.sql", "0016_private_channels.sql"]) {
    db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  }
  const ts = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, ?, 0, 0, ?)")
    .run("acct_1", auth.walletAddress, balance, ts);
  db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at)
              VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`)
    .run("key_1", "acct_1", "hash", "ownerz_abcd", JSON.stringify(auth.scopes), 10000, ts + 30 * 86400, ts);
  return { env: { DB: new FakeD1(db) } as unknown as Env, db, ts };
}
async function shaHex(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
// Client-side E2E exactly as the channel page does it.
async function clientCrypto(secret: string, channelId: string) {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey("raw", enc.encode(secret), "HKDF", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: enc.encode(channelId), info: enc.encode("ownerz-channel-aes256gcm-v1") },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const b64 = (bytes: ArrayBuffer | Uint8Array) => Buffer.from(bytes as ArrayBuffer).toString("base64");
  return {
    async encrypt(value: unknown) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(value)));
      return { ciphertext: b64(data), iv: b64(iv) };
    },
    async decrypt(ciphertext: string, iv: string) {
      const data = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: Buffer.from(iv, "base64") }, key, Buffer.from(ciphertext, "base64"));
      return JSON.parse(new TextDecoder().decode(data));
    },
  };
}

describe("private E2E channels", () => {
  it("prices by lifetime and rejects unknown TTL", () => {
    expect(channelCredits(3600)).toBe(2);
    expect(channelCredits(86400)).toBe(5);
    expect(channelCredits(604800)).toBe(15);
    expect(() => channelCredits(123)).toThrowError(/expires_in_seconds/);
  });

  it("group chat E2E: ciphertext only on server, link holders only, charged once", async () => {
    const { env, db } = makeEnv();
    const secret = "ab".repeat(32);
    const accessToken = await shaHex("ownerz-channel-access-v1:" + secret);
    const verifier = await shaHex(accessToken);
    const created = await createPrivateChannel(env, auth, {
      access_verifier: verifier, expires_in_seconds: 86400, max_members: 3, idempotency_key: "c1",
    }, "https://ownerz.example") as any;
    expect(created.credits_charged).toBe(5);
    expect(created.balance_credits).toBe(195);
    expect(created.channel_url).not.toContain(secret);
    expect(created.crypto).toContain("Falcon is a signature scheme");
    expect(created.meet).toContain("gated");
    const replay = await createPrivateChannel(env, auth, {
      access_verifier: verifier, expires_in_seconds: 86400, max_members: 3, idempotency_key: "c1",
    }, "https://ownerz.example") as any;
    expect(replay.already_created).toBe(true);
    expect(replay.credits_charged).toBe(0);

    const channelId = created.channel_id;
    // No link key, no entry.
    await expect(joinPrivateChannel(env, channelId, { access_token: "wrong" }, "https://ownerz.example"))
      .rejects.toMatchObject({ code: "channel_access_denied" });
    const alice = await joinPrivateChannel(env, channelId, { access_token: accessToken }, "https://ownerz.example") as any;
    const bob = await joinPrivateChannel(env, channelId, { access_token: accessToken }, "https://ownerz.example") as any;
    const aliceCrypto = await clientCrypto(secret, channelId);
    const bobCrypto = await clientCrypto(secret, channelId);
    const sealed = await aliceCrypto.encrypt({ alias: "alice", text: "meet at the vault at dawn" });
    await postChannelMessage(env, channelId, {
      access_token: accessToken, member_id: alice.member_id, member_token: alice.member_token, ...sealed,
    });
    // Server rows hold ciphertext only: no plaintext, no secret.
    const rows = JSON.stringify(db.prepare("SELECT * FROM private_channel_messages").all())
      + JSON.stringify(db.prepare("SELECT * FROM private_channels").all());
    expect(rows).not.toContain("meet at the vault");
    expect(rows).not.toContain(secret);
    expect(rows).not.toContain(accessToken);
    const listed = await listChannelMessages(env, channelId, {
      access_token: accessToken, member_id: bob.member_id, member_token: bob.member_token,
    }, "https://ownerz.example") as any;
    expect(listed.messages).toHaveLength(1);
    const plain = await bobCrypto.decrypt(listed.messages[0].ciphertext, listed.messages[0].iv);
    expect(plain).toMatchObject({ alias: "alice", text: "meet at the vault at dawn" });
    // Wrong secret cannot decrypt.
    const eveCrypto = await clientCrypto("cd".repeat(32), channelId);
    await expect(eveCrypto.decrypt(listed.messages[0].ciphertext, listed.messages[0].iv)).rejects.toBeTruthy();
    const mine = await listPrivateChannels(env, auth, "https://ownerz.example");
    expect(mine.count).toBe(1);
    expect(JSON.stringify(mine)).not.toContain(secret);
  });

  it("enforces max members, expiry deletes ciphertext, insufficient balance charges nothing", async () => {
    const { env, db, ts } = makeEnv(4);
    const secret = "ef".repeat(32);
    const accessToken = await shaHex("ownerz-channel-access-v1:" + secret);
    const verifier = await shaHex(accessToken);
    await expect(createPrivateChannel(env, auth, {
      access_verifier: verifier, expires_in_seconds: 86400, max_members: 2,
    }, "https://ownerz.example")).rejects.toMatchObject({ code: "insufficient_balance" });
    expect(db.prepare("SELECT COUNT(*) AS n FROM private_channels").get()).toMatchObject({ n: 0 });

    const { env: env2, db: db2, ts: ts2 } = makeEnv();
    const created = await createPrivateChannel(env2, auth, {
      access_verifier: verifier, expires_in_seconds: 3600, max_members: 2,
    }, "https://ownerz.example") as any;
    await joinPrivateChannel(env2, created.channel_id, { access_token: accessToken }, "https://ownerz.example");
    await joinPrivateChannel(env2, created.channel_id, { access_token: accessToken }, "https://ownerz.example");
    await expect(joinPrivateChannel(env2, created.channel_id, { access_token: accessToken }, "https://ownerz.example"))
      .rejects.toMatchObject({ code: "channel_full" });
    db2.prepare("UPDATE private_channels SET expires_at = ?").run(ts2 - 10);
    await expect(joinPrivateChannel(env2, created.channel_id, { access_token: accessToken }, "https://ownerz.example"))
      .rejects.toMatchObject({ code: "channel_expired" });
    expect(await cleanupPrivateChannels(env2)).toBe(0); // already cleaned on access
    expect(db2.prepare("SELECT COUNT(*) AS n FROM private_channels").get()).toMatchObject({ n: 0 });
    expect(ts).toBeGreaterThan(0);
  });

  it("catalog card, panel wiring and channel page are honest about crypto and meet", () => {
    const card = webCatalog().find((t) => t.id === "private_channels") as any;
    expect(card.baseCredits).toBe(2);
    expect(card.runMode).toBe("panel");
    expect(card.description).toContain("Falcon signs, it does not encrypt");
    expect(card.description).toContain("gated on Cloudflare Realtime SFU");
    const html = appPage("https://ownerz.example");
    expect(html).toContain("/api/private-channels");
    expect(html).toContain("ownerz-channel-access-v1:");
    expect(html).toContain("Copy link");
    const page = channelPage("chan_abc123");
    expect(page).toContain("AES-GCM");
    expect(page).toContain("never reaches Ownerz");
    expect(page).toContain("Voice/video meet is gated");
    expect(page).not.toContain("Falcon encrypt");
  });
});
