import { describe, expect, it, vi } from "vitest";
import {
  channelGateChallenge, channelIdentityChallenge, createPrivateChannel,
  joinPrivateChannel, postChannelMessage, uploadChannelFile,
  verifyChannelGate, verifyChannelIdentity, PRIVATE_CHANNEL,
} from "../src/private-channels";
import type { AuthContext, Env } from "../src/types";

// Atomic-cap tests for private channels. Same real-SQLite D1 fake as
// tests/private-channels.test.ts, so INSERT ... SELECT ... WHERE
// (SELECT COUNT ...) < cap and CAS updates run against actual SQL
// semantics, including under Promise.all concurrency interleavings.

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
  scopes: ["tools:run", "balance:read", "topup:create"], spendingCapCredits: 100000, authMethod: "api_key",
};
function makeEnv(balance = 1000) {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const migration of ["0001_init.sql", "0032_account_balances_by_network.sql", "0033_ledger_jobs_receipts_by_network.sql", "0035_payment_intents_by_network.sql", "0005_security_ops.sql", "0011_payment_links.sql", "0012_payment_link_fixed_amount.sql", "0052_marketplace_accepted_assets.sql", "0016_private_channels.sql", "0017_private_channel_files_payments.sql", "0018_private_channel_feature_config.sql", "0007_private_strk20_topups.sql", "0019_private_channel_threads_ephemeral.sql", "0021_usernames.sql", "0022_username_pqc.sql", "0027_channel_username_identity.sql", "0028_channel_token_gate.sql", "0030_channel_gate_token.sql", "0013_soulbound_badges.sql", "0020_paid_file_unlocks.sql", "0029_privacy_bridge_intents.sql", "0036_objects_by_network.sql"]) {
    db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  }
  db.exec("ALTER TABLE payment_intents ADD COLUMN payer_address TEXT");
  const ts = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, ?, 0, 0, ?)")
    .run("acct_1", auth.walletAddress, balance, ts);
  db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at)
              VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`)
    .run("key_1", "acct_1", "hash", "ownerz_abcd", JSON.stringify(auth.scopes), 100000, ts + 30 * 86400, ts);
  return { env: { DB: new FakeD1(db) } as unknown as Env, db, ts };
}
async function sha512Hex(text: string) {
  const digest = await crypto.subtle.digest("SHA-512", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function makeChannel(env: Env, extra: Record<string, unknown> = {}) {
  const secret = crypto.randomUUID().replaceAll("-", "") + crypto.randomUUID().replaceAll("-", "");
  const accessToken = await sha512Hex("ownerz-channel-access-v2:" + secret);
  const verifier = await sha512Hex(accessToken);
  const created = await createPrivateChannel(env, auth, {
    access_verifier: verifier, expires_in_seconds: 86400, max_members: 5, ...extra,
  }, "https://ownerz.example") as any;
  return { secret, accessToken, channelId: created.channel_id as string, created };
}
const count = (db: DatabaseSyncInstance, sql: string, ...params: unknown[]) =>
  Number((db.prepare(sql).get(...params) as any).n);
const balance = (db: DatabaseSyncInstance) =>
  Number((db.prepare("SELECT balance_credits AS n FROM accounts WHERE id = 'acct_1'").get() as any).n);

describe("private channel atomic caps", () => {
  it("member seats: concurrent joins fill exactly to max_members, never past", async () => {
    const { env, db } = makeEnv();
    const { accessToken, channelId } = await makeChannel(env, { max_members: 3 });
    const results = await Promise.allSettled(Array.from({ length: 7 }, () =>
      joinPrivateChannel(env, channelId, { access_token: accessToken }, "https://ownerz.example")));
    const joined = results.filter((r) => r.status === "fulfilled") as PromiseFulfilledResult<any>[];
    const refused = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(joined).toHaveLength(3);
    expect(refused).toHaveLength(4);
    for (const r of refused) expect(r.reason).toMatchObject({ code: "channel_full" });
    expect(count(db, "SELECT COUNT(*) AS n FROM private_channel_members WHERE channel_id = ?", channelId)).toBe(3);
    // members_joined reported by the last successful join is within cap.
    for (const r of joined) expect(r.value.members_joined).toBeLessThanOrEqual(3);
  });

  it("messages: concurrent posts stop exactly at the 500 cap", async () => {
    const { env, db, ts } = makeEnv();
    const { accessToken, channelId } = await makeChannel(env);
    const member = await joinPrivateChannel(env, channelId, { access_token: accessToken }, "https://ownerz.example") as any;
    const seed = db.prepare(
      "INSERT INTO private_channel_messages (id, channel_id, member_id, ciphertext, iv, byte_size, created_at) VALUES (?, ?, ?, 'AAAA', 'AAAA', 4, ?)");
    for (let i = 0; i < PRIVATE_CHANNEL.maxMessages - 2; i++) seed.run(`msg_seed_${i}`, channelId, member.member_id, ts);
    const post = () => postChannelMessage(env, channelId, {
      access_token: accessToken, member_id: member.member_id, member_token: member.member_token,
      ciphertext: Buffer.alloc(64, 7).toString("base64"), iv: Buffer.alloc(12, 1).toString("base64"),
    });
    const results = await Promise.allSettled([post(), post(), post(), post()]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    for (const r of results.filter((r) => r.status === "rejected") as PromiseRejectedResult[]) {
      expect(r.reason).toMatchObject({ code: "channel_message_cap" });
    }
    expect(count(db, "SELECT COUNT(*) AS n FROM private_channel_messages WHERE channel_id = ?", channelId))
      .toBe(PRIVATE_CHANNEL.maxMessages);
  });

  it("files: concurrent uploads claim the last slot once; loser refunded, no orphan chunks", async () => {
    const { env, db, ts } = makeEnv();
    const { accessToken, channelId } = await makeChannel(env, { allow_files: true });
    const member = await joinPrivateChannel(env, channelId, { access_token: accessToken }, "https://ownerz.example") as any;
    const seed = db.prepare(
      `INSERT INTO private_channel_files (id, channel_id, account_id, member_id, metadata_ciphertext, metadata_iv,
         plaintext_size, ciphertext_size, chunk_count, credits_paid, created_at, expires_at)
       VALUES (?, ?, 'acct_1', ?, 'AAAA', 'AAAA', 10, 10, 1, 3, ?, ?)`);
    for (let i = 0; i < PRIVATE_CHANNEL.maxFilesPerChannel - 1; i++) {
      seed.run(`cfile_seed_${i}`, channelId, member.member_id, ts, ts + 86400);
    }
    const before = balance(db);
    const upload = (key: string) => uploadChannelFile(env, auth, channelId, {
      access_token: accessToken, member_id: member.member_id, member_token: member.member_token,
      plaintext_size: 200, metadata_ciphertext: Buffer.alloc(32, 3).toString("base64"),
      metadata_iv: Buffer.alloc(12, 1).toString("base64"),
      chunks: [{ ciphertext: Buffer.alloc(216, 9).toString("base64"), iv: Buffer.alloc(12, 1).toString("base64") }],
      idempotency_key: key,
    });
    const results = await Promise.allSettled([upload("f-a"), upload("f-b")]);
    const ok = results.filter((r) => r.status === "fulfilled") as PromiseFulfilledResult<any>[];
    const refused = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    expect(refused).toHaveLength(1);
    expect(refused[0].reason).toMatchObject({ code: "channel_file_cap" });
    expect(count(db, "SELECT COUNT(*) AS n FROM private_channel_files WHERE channel_id = ?", channelId))
      .toBe(PRIVATE_CHANNEL.maxFilesPerChannel);
    // Only the winner's chunk exists; the capped insert left no orphans.
    expect(count(db, "SELECT COUNT(*) AS n FROM private_channel_file_chunks")).toBe(1);
    // Exactly one file charge stuck; the loser was refunded in full.
    expect(before - balance(db)).toBe(ok[0].value.credits_charged);
  });

  it("files: byte cap boundary admits exactly-at-cap, refuses one byte over, uncharged", async () => {
    const { env, db, ts } = makeEnv();
    const { accessToken, channelId } = await makeChannel(env, { allow_files: true });
    const member = await joinPrivateChannel(env, channelId, { access_token: accessToken }, "https://ownerz.example") as any;
    db.prepare(
      `INSERT INTO private_channel_files (id, channel_id, account_id, member_id, metadata_ciphertext, metadata_iv,
         plaintext_size, ciphertext_size, chunk_count, credits_paid, created_at, expires_at)
       VALUES ('cfile_big', ?, 'acct_1', ?, 'AAAA', 'AAAA', ?, ?, 1, 3, ?, ?)`)
      .run(channelId, member.member_id,
        PRIVATE_CHANNEL.maxFileBytesPerChannel - 200,
        PRIVATE_CHANNEL.maxFileBytesPerChannel - 200, ts, ts + 86400);
    const upload = (key: string) => uploadChannelFile(env, auth, channelId, {
      access_token: accessToken, member_id: member.member_id, member_token: member.member_token,
      plaintext_size: 200, metadata_ciphertext: Buffer.alloc(32, 3).toString("base64"),
      metadata_iv: Buffer.alloc(12, 1).toString("base64"),
      chunks: [{ ciphertext: Buffer.alloc(216, 9).toString("base64"), iv: Buffer.alloc(12, 1).toString("base64") }],
      idempotency_key: key,
    });
    const ok = await upload("bytes-exact") as any;
    expect(ok.plaintext_size).toBe(200);
    const before = balance(db);
    await expect(upload("bytes-over")).rejects.toMatchObject({ code: "channel_file_cap" });
    expect(balance(db)).toBe(before);
  });

  it("channel creation: daily account cap is exact under concurrency, refused creates uncharged", async () => {
    const { env, db } = makeEnv();
    const attempts = await Promise.allSettled(Array.from({ length: 25 }, async () => {
      const secret = crypto.randomUUID().replaceAll("-", "");
      const accessToken = await sha512Hex("ownerz-channel-access-v2:" + secret);
      return createPrivateChannel(env, auth, {
        access_verifier: await sha512Hex(accessToken), expires_in_seconds: 3600, max_members: 2,
      }, "https://ownerz.example");
    }));
    expect(attempts.filter((r) => r.status === "fulfilled")).toHaveLength(PRIVATE_CHANNEL.dailyCap.account);
    for (const r of attempts.filter((r) => r.status === "rejected") as PromiseRejectedResult[]) {
      expect(r.reason).toMatchObject({ code: "daily_cap_reached" });
    }
    expect(count(db, "SELECT COUNT(*) AS n FROM private_channels")).toBe(PRIVATE_CHANNEL.dailyCap.account);
    // 20 channels x 2 credits charged, nothing for the 5 refused.
    expect(balance(db)).toBe(1000 - PRIVATE_CHANNEL.dailyCap.account * 2);
  });

  it("identity challenges: live-row backstop caps issuance at 20 per seat", async () => {
    const { env, db, ts } = makeEnv();
    const { accessToken, channelId } = await makeChannel(env);
    const member = await joinPrivateChannel(env, channelId, { access_token: accessToken }, "https://ownerz.example") as any;
    db.prepare(`INSERT INTO usernames (username, account_id, public_key_jwk, pqc_public_key_spki, display_name, payout_address, status, credits_charged, idempotency_key, created_at, updated_at)
                VALUES ('atomicfox', 'acct_other', '{}', NULL, NULL, NULL, 'active', 500, NULL, ?, ?)`).run(ts, ts);
    const seed = db.prepare(
      "INSERT INTO private_channel_identity_challenges (id, channel_id, member_id, username, nonce, expires_at, created_at) VALUES (?, ?, ?, 'atomicfox', ?, ?, ?)");
    for (let i = 0; i < 19; i++) seed.run(`cichal_seed_${i}`, channelId, member.member_id, `nonce${i}`, ts + 300, ts);
    const input = {
      access_token: accessToken, member_id: member.member_id,
      member_token: member.member_token, username: "atomicfox",
    };
    // 19 live + 1 = 20 admitted; the 21st live row is refused.
    await expect(channelIdentityChallenge(env, channelId, input)).resolves.toMatchObject({ username: "@atomicfox" });
    await expect(channelIdentityChallenge(env, channelId, input))
      .rejects.toMatchObject({ code: "rate_limited" });
    expect(count(db,
      "SELECT COUNT(*) AS n FROM private_channel_identity_challenges WHERE channel_id = ? AND member_id = ?",
      channelId, member.member_id)).toBe(20);
  });

  it("identity verify: concurrent verifies of one challenge succeed exactly once (CAS)", async () => {
    const { env, db, ts } = makeEnv();
    const { accessToken, channelId } = await makeChannel(env);
    const member = await joinPrivateChannel(env, channelId, { access_token: accessToken }, "https://ownerz.example") as any;
    const ecdsa = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const pub = await crypto.subtle.exportKey("jwk", ecdsa.publicKey);
    db.prepare(`INSERT INTO usernames (username, account_id, public_key_jwk, pqc_public_key_spki, display_name, payout_address, status, credits_charged, idempotency_key, created_at, updated_at)
                VALUES ('casfox', 'acct_other', ?, NULL, NULL, NULL, 'active', 500, NULL, ?, ?)`)
      .run(JSON.stringify({ kty: "EC", crv: "P-256", x: pub.x, y: pub.y }), ts, ts);
    const base = {
      access_token: accessToken, member_id: member.member_id,
      member_token: member.member_token, username: "casfox",
    };
    const challenge = await channelIdentityChallenge(env, channelId, base) as any;
    const signature = Buffer.from(await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" }, ecdsa.privateKey,
      new TextEncoder().encode(challenge.sign_this))).toString("base64");
    const verify = () => verifyChannelIdentity(env, channelId, {
      ...base, challenge_id: challenge.challenge_id, signature_base64: signature,
    });
    const results = await Promise.allSettled([verify(), verify()]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const refused = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(refused).toHaveLength(1);
    expect(refused[0].reason).toMatchObject({ code: "challenge_expired" });
    const row = db.prepare("SELECT username FROM private_channel_members WHERE id = ?").get(member.member_id) as any;
    expect(row.username).toBe("casfox");
  });

  it("gate verify: concurrent verifies of one challenge clear exactly once (CAS)", async () => {
    const { env, db } = makeEnv();
    const anonymizer = `0x${"0".repeat(61)}abc`;
    (env as any).TOKEN_GATE_ANONYMIZER_ADDRESS = anonymizer;
    (env as any).STARKNET_RPC_URL = "https://rpc.example.invalid";
    const { accessToken, channelId } = await makeChannel(env, {
      token_gate_mode: "read_write", token_gate_threshold_strk: 5, token_gate_recheck_seconds: 3600,
    });
    const member = await joinPrivateChannel(env, channelId, { access_token: accessToken }, "https://ownerz.example") as any;
    const base = {
      access_token: accessToken, member_id: member.member_id, member_token: member.member_token,
    };
    const challenge = await channelGateChallenge(env, channelId,
      { ...base, wallet_address: `0x${"0".repeat(61)}def` }) as any;
    const thresholdAtomic = 5n * 10n ** 18n;
    vi.stubGlobal("fetch", vi.fn(async () => ({
      json: async () => ({ result: {
        execution_status: "SUCCEEDED",
        events: [{
          from_address: anonymizer,
          keys: ["0x1", challenge.challenge_felt],
          data: [
            `0x${(thresholdAtomic & ((1n << 128n) - 1n)).toString(16)}`,
            `0x${(thresholdAtomic >> 128n).toString(16)}`,
            "0x999",
          ],
        }],
      } }),
    })));
    try {
      const verify = () => verifyChannelGate(env, channelId,
        { ...base, challenge_id: challenge.challenge_id, tx_hash: "0x1234abcd" });
      const results = await Promise.allSettled([verify(), verify()]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const refused = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
      expect(refused).toHaveLength(1);
      expect(refused[0].reason).toMatchObject({ code: "challenge_expired" });
      expect(count(db,
        "SELECT COUNT(*) AS n FROM private_channel_gate_challenges WHERE tx_hash = '0x1234abcd'")).toBe(1);
      const row = db.prepare("SELECT gate_cleared_until FROM private_channel_members WHERE id = ?")
        .get(member.member_id) as any;
      expect(Number(row.gate_cleared_until)).toBeGreaterThan(Math.floor(Date.now() / 1000));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("gate challenges: live-row backstop caps issuance at 20 per seat", async () => {
    const { env, db, ts } = makeEnv();
    const { accessToken, channelId } = await makeChannel(env, {
      token_gate_mode: "read_write", token_gate_threshold_strk: 5, token_gate_recheck_seconds: 3600,
    });
    const member = await joinPrivateChannel(env, channelId, { access_token: accessToken }, "https://ownerz.example") as any;
    const seed = db.prepare(
      "INSERT INTO private_channel_gate_challenges (id, channel_id, member_id, nonce, threshold_strk, expires_at, created_at) VALUES (?, ?, ?, ?, 5, ?, ?)");
    for (let i = 0; i < 20; i++) seed.run(`gatechal_seed_${i}`, channelId, member.member_id, `nonce${i}`, ts + 900, ts);
    await expect(channelGateChallenge(env, channelId, {
      access_token: accessToken, member_id: member.member_id, member_token: member.member_token,
    })).rejects.toMatchObject({ code: "rate_limited" });
    expect(count(db,
      "SELECT COUNT(*) AS n FROM private_channel_gate_challenges WHERE channel_id = ? AND member_id = ?",
      channelId, member.member_id)).toBe(20);
  });
});
