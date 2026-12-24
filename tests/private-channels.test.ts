import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  channelConfigHash, channelCredits, channelCryptoVersion, channelFileCredits,
  channelIdentityChallenge, channelPage, cleanupPrivateChannels, clearChannelIdentity,
  createChannelPaymentLink,
  channelGateChallenge, createPrivateChannel, downloadChannelFile, joinPrivateChannel, listChannelMessages, parseChannelGate, verifyChannelGate,
  listChannelPayments, listPrivateChannels, postChannelMessage, quoteChannelFile,
  extendPrivateChannel, uploadChannelFile, verifyChannelIdentity,
} from "../src/private-channels";
import { webCatalog } from "../src/app-catalog";
import { appPage } from "../src/app-page";
import type { AuthContext, Env } from "../src/types";
// App/channel clients ship as KV assets (/assets/app.js, /assets/channel.js);
// surface assertions cover page HTML plus the client that runs on it.
const APP_CLIENT_JS = readFileSync(new URL("../src/app-client.js", import.meta.url), "utf8");
const CHANNEL_CLIENT_JS = readFileSync(new URL("../src/channel-client.js", import.meta.url), "utf8");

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
  scopes: ["tools:run", "balance:read", "topup:create"], spendingCapCredits: 10000, authMethod: "api_key",
};
function makeEnv(balance = 200) {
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
    .run("key_1", "acct_1", "hash", "ownerz_abcd", JSON.stringify(auth.scopes), 10000, ts + 30 * 86400, ts);
  return { env: { DB: new FakeD1(db) } as unknown as Env, db, ts };
}
async function shaHex(text: string, algorithm = "SHA-256") {
  const digest = await crypto.subtle.digest(algorithm, new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const sha512Hex = (text: string) => shaHex(text, "SHA-512");
// Access token + verifier exactly as a creator client derives them.
async function clientAccess(secret: string, version: 1 | 2) {
  const accessToken = version === 2
    ? await sha512Hex("ownerz-channel-access-v2:" + secret)
    : await shaHex("ownerz-channel-access-v1:" + secret);
  const verifier = version === 2 ? await sha512Hex(accessToken) : await shaHex(accessToken);
  return { accessToken, verifier };
}
// Client-side E2E exactly as the channel page does it.
async function clientCrypto(secret: string, channelId: string, version: 1 | 2 = 1) {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey("raw", enc.encode(secret), "HKDF", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    version === 2
      ? { name: "HKDF", hash: "SHA-512", salt: enc.encode(channelId), info: enc.encode("ownerz-channel-aes256gcm-v2") }
      : { name: "HKDF", hash: "SHA-256", salt: enc.encode(channelId), info: enc.encode("ownerz-channel-aes256gcm-v1") },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const b64 = (bytes: ArrayBuffer | Uint8Array) => Buffer.from(bytes as ArrayBuffer).toString("base64");
  return {
    async encrypt(value: unknown) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(value)));
      return { ciphertext: b64(data), iv: b64(iv) };
    },
    async encryptBytes(bytes: Uint8Array) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, bytes as BufferSource);
      return { ciphertext: b64(data), iv: b64(iv) };
    },
    async decryptBytes(ciphertext: string, iv: string) {
      const data = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: Buffer.from(iv, "base64") }, key, Buffer.from(ciphertext, "base64"));
      return new Uint8Array(data);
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

  it("encrypted files and in-chat payments: ciphertext only, priced, status updates", async () => {
    expect(channelFileCredits(1024, 3600)).toBe(3);
    expect(channelFileCredits(5 * 1024 * 1024, 7 * 86400)).toBe(37);
    expect(() => channelFileCredits(6 * 1024 * 1024, 3600)).toThrowError(/File size/);
    const { env, db } = makeEnv();
    const secret = "12".repeat(32);
    const accessToken = await shaHex("ownerz-channel-access-v1:" + secret);
    const verifier = await shaHex(accessToken);
    const created = await createPrivateChannel(env, auth, {
      access_verifier: verifier, expires_in_seconds: 86400, max_members: 3,
      allow_files: true, allow_payments: true,
    }, "https://ownerz.example") as any;
    expect(created.allow_files).toBe(true);
    expect(created.allow_payments).toBe(true);
    expect(created.config_hash).toMatch(/^[0-9a-f]{128}$/); // SHA-512 for new channels
    expect(created.config_immutable).toBe(true);
    const channelId = created.channel_id;
    const alice = await joinPrivateChannel(env, channelId, { access_token: accessToken }, "https://ownerz.example") as any;
    const bob = await joinPrivateChannel(env, channelId, { access_token: accessToken }, "https://ownerz.example") as any;
    const aliceCrypto = await clientCrypto(secret, channelId);
    const bobCrypto = await clientCrypto(secret, channelId);
    // 300 KB file -> 2 chunks, filename only inside encrypted metadata.
    const plain = new Uint8Array(300 * 1024);
    for (let i = 0; i < plain.length; i++) plain[i] = i % 251;
    const member = { access_token: accessToken, member_id: alice.member_id, member_token: alice.member_token };
    const quote = await quoteChannelFile(env, channelId, { ...member, plaintext_size: plain.length }) as any;
    expect(quote.chunk_count).toBe(2);
    expect(quote.credits).toBe(3); // 2 base + 1 MiB x 1 day
    const chunks = [
      await aliceCrypto.encryptBytes(plain.slice(0, 256 * 1024)),
      await aliceCrypto.encryptBytes(plain.slice(256 * 1024)),
    ];
    const meta = await aliceCrypto.encrypt({ name: "vault-secret.pdf", type: "application/pdf", size: plain.length });
    const uploaded = await uploadChannelFile(env, auth, channelId, {
      ...member, plaintext_size: plain.length,
      metadata_ciphertext: meta.ciphertext, metadata_iv: meta.iv,
      chunks, idempotency_key: "file-1",
    }) as any;
    expect(uploaded.credits_charged).toBe(3);
    expect(uploaded.balance_credits).toBe(192); // 200 - 5 channel - 3 file
    const replay = await uploadChannelFile(env, auth, channelId, {
      ...member, plaintext_size: plain.length,
      metadata_ciphertext: meta.ciphertext, metadata_iv: meta.iv,
      chunks, idempotency_key: "file-1",
    }) as any;
    expect(replay.already_uploaded).toBe(true);
    expect(replay.credits_charged).toBe(0);
    const rows = JSON.stringify(db.prepare("SELECT * FROM private_channel_files").all())
      + JSON.stringify(db.prepare("SELECT * FROM private_channel_file_chunks").all());
    expect(rows).not.toContain("vault-secret");
    expect(rows).not.toContain(secret);
    // Bob downloads ciphertext and decrypts metadata + chunks locally.
    const downloaded = await downloadChannelFile(env, channelId, uploaded.file_id, {
      access_token: accessToken, member_id: bob.member_id, member_token: bob.member_token,
    }) as any;
    const plainMeta = await bobCrypto.decrypt(downloaded.metadata_ciphertext, downloaded.metadata_iv);
    expect(plainMeta.name).toBe("vault-secret.pdf");
    const parts = [];
    for (const chunk of downloaded.chunks) parts.push(await bobCrypto.decryptBytes(chunk.ciphertext, chunk.iv));
    const joined = Buffer.concat(parts.map((part: Uint8Array) => Buffer.from(part)));
    expect(joined.equals(Buffer.from(plain))).toBe(true);
    await expect(downloadChannelFile(env, channelId, uploaded.file_id, {
      access_token: "wrong", member_id: bob.member_id, member_token: bob.member_token,
    })).rejects.toMatchObject({ code: "channel_access_denied" });

    // Payment request inside the chat, both modes, status readable.
    const link = await createChannelPaymentLink(env, auth, channelId, {
      ...member, amount_usd: 5, currency: "USDC", mode: "both",
    }, "https://ownerz.example") as any;
    expect(link.url).toContain("/pay/plink_");
    expect(link.allowed_modes).toBe("both");
    expect(link.status).toBe("active");
    const payments = await listChannelPayments(env, channelId, {
      access_token: accessToken, member_id: bob.member_id, member_token: bob.member_token,
    }, "https://ownerz.example") as any;
    expect(payments.count).toBe(1);
    expect(payments.payments[0]).toMatchObject({ payment_link_id: link.payment_link_id, status: "active" });
    db.prepare("UPDATE payment_links SET status = 'paid', paid_at = ? WHERE id = ?")
      .run(Math.floor(Date.now() / 1000), link.payment_link_id);
    const afterPaid = await listChannelPayments(env, channelId, {
      access_token: accessToken, member_id: bob.member_id, member_token: bob.member_token,
    }, "https://ownerz.example") as any;
    expect(afterPaid.payments[0].status).toBe("paid");
    // Private-only mode is enforced by the payment link itself.
    const privateLink = await createChannelPaymentLink(env, auth, channelId, {
      ...member, amount_usd: 2, currency: "STRK", mode: "private",
    }, "https://ownerz.example") as any;
    expect(privateLink.allowed_modes).toBe("private");
  });

  it("files/payments default off, immutable, config hash enforced", async () => {
    const { env, db } = makeEnv();
    const secret = "34".repeat(32);
    const accessToken = await shaHex("ownerz-channel-access-v1:" + secret);
    const verifier = await shaHex(accessToken);
    const created = await createPrivateChannel(env, auth, {
      access_verifier: verifier, expires_in_seconds: 3600, max_members: 2,
      idempotency_key: "cfg-1",
    }, "https://ownerz.example") as any;
    // Default off, chosen at creation.
    expect(created.allow_files).toBe(false);
    expect(created.allow_payments).toBe(false);
    expect(created.feature_config).toMatchObject({ allow_files: false, allow_payments: false, immutable: true });
    // Replay with different config under same idempotency key conflicts.
    await expect(createPrivateChannel(env, auth, {
      access_verifier: verifier, expires_in_seconds: 3600, max_members: 2,
      allow_files: true, idempotency_key: "cfg-1",
    }, "https://ownerz.example")).rejects.toMatchObject({ code: "idempotency_conflict" });
    const memberJoin = await joinPrivateChannel(env, created.channel_id, { access_token: accessToken }, "https://ownerz.example") as any;
    expect(memberJoin.allow_files).toBe(false);
    const member = { access_token: accessToken, member_id: memberJoin.member_id, member_token: memberJoin.member_token };
    await expect(quoteChannelFile(env, created.channel_id, { ...member, plaintext_size: 1024 }))
      .rejects.toMatchObject({ code: "channel_feature_disabled" });
    await expect(createChannelPaymentLink(env, auth, created.channel_id, {
      ...member, amount_usd: 5, currency: "USDC", mode: "both",
    }, "https://ownerz.example")).rejects.toMatchObject({ code: "channel_feature_disabled" });
    await expect(listChannelPayments(env, created.channel_id, member, "https://ownerz.example"))
      .rejects.toMatchObject({ code: "channel_feature_disabled" });
    // Tampering with the stored flags breaks the config hash: no entry.
    db.prepare("UPDATE private_channels SET allow_files = 1 WHERE id = ?").run(created.channel_id);
    await expect(joinPrivateChannel(env, created.channel_id, { access_token: accessToken }, "https://ownerz.example"))
      .rejects.toMatchObject({ code: "channel_config_tampered" });
    // Chat still works on a fresh default-off channel; UI shows disabled.
    const page = channelPage(created.channel_id) + CHANNEL_CLIENT_JS;
    expect(page).toContain('id="sendFile" type="button" disabled');
    expect(page).toContain('id="requestPay" type="button" disabled');
    expect(page).toContain("cannot be changed");
  });


  it("threads, ephemeral auto-delete, immutable TTL, paid-by management", async () => {
    const { env, db } = makeEnv();
    const secret = "34".repeat(32);
    const accessToken = await shaHex("ownerz-channel-access-v1:" + secret);
    const verifier = await shaHex(accessToken);
    await expect(createPrivateChannel(env, auth, {
      access_verifier: verifier, message_ttl_seconds: 60,
    }, "https://ownerz.example")).rejects.toMatchObject({ code: "invalid_input" });
    const created = await createPrivateChannel(env, auth, {
      access_verifier: verifier, expires_in_seconds: 86400, max_members: 5,
      allow_payments: true, message_ttl_seconds: 300,
    }, "https://ownerz.example") as any;
    expect(created.message_ttl_seconds).toBe(300);
    expect(created.feature_config).toMatchObject({ message_ttl_seconds: 300, immutable: true });
    const channelId = created.channel_id;
    const alice = await joinPrivateChannel(env, channelId, { access_token: accessToken }, "https://ownerz.example") as any;
    const member = { access_token: accessToken, member_id: alice.member_id, member_token: alice.member_token };
    const cryptoClient = await clientCrypto(secret, channelId);
    const parent = await postChannelMessage(env, channelId,
      { ...member, ...(await cryptoClient.encrypt({ alias: "alice", text: "parent topic" })) }) as any;
    expect(parent.expires_at).toBeGreaterThan(parent.created_at);
    expect(parent.expires_at - parent.created_at).toBe(300);
    const reply = await postChannelMessage(env, channelId,
      { ...member, parent_message_id: parent.message_id,
        ...(await cryptoClient.encrypt({ alias: "alice", text: "in thread", parent_message_id: parent.message_id })) }) as any;
    expect(reply.parent_message_id).toBe(parent.message_id);
    await postChannelMessage(env, channelId,
      { ...member, ...(await cryptoClient.encrypt({ alias: "alice", text: "other topic" })) });
    await expect(postChannelMessage(env, channelId,
      { ...member, parent_message_id: "msg_missing",
        ...(await cryptoClient.encrypt({ alias: "alice", text: "orphan" })) }))
      .rejects.toMatchObject({ code: "thread_parent_not_found" });
    const all = await listChannelMessages(env, channelId, member, "https://ownerz.example") as any;
    expect(all.message_ttl_seconds).toBe(300);
    expect(all.messages).toHaveLength(3);
    expect(all.messages.find((m: any) => m.message_id === parent.message_id).reply_count).toBe(1);
    const thread = await listChannelMessages(env, channelId,
      { ...member, thread_parent_id: parent.message_id }, "https://ownerz.example") as any;
    expect(thread.messages.map((m: any) => m.message_id)).toEqual([parent.message_id, reply.message_id]);
    // Ephemeral: once the TTL passes the ciphertext row is auto-deleted.
    db.prepare("UPDATE private_channel_messages SET expires_at = ? WHERE id = ?")
      .run(Math.floor(Date.now() / 1000) - 1, reply.message_id);
    const afterExpiry = await listChannelMessages(env, channelId, member, "https://ownerz.example") as any;
    expect(afterExpiry.messages.map((m: any) => m.message_id)).not.toContain(reply.message_id);
    expect(db.prepare("SELECT COUNT(*) AS n FROM private_channel_messages WHERE id = ?")
      .get(reply.message_id)).toMatchObject({ n: 0 });
    // TTL is immutable: tampering the stored config breaks the hash.
    db.prepare("UPDATE private_channels SET message_ttl_seconds = 3600 WHERE id = ?").run(channelId);
    await expect(joinPrivateChannel(env, channelId, { access_token: accessToken }, "https://ownerz.example"))
      .rejects.toMatchObject({ code: "channel_config_tampered" });
    db.prepare("UPDATE private_channels SET message_ttl_seconds = 300 WHERE id = ?").run(channelId);
    // Paid-by: public payer truncated, private STRK20 payer stays hidden.
    const ts = Math.floor(Date.now() / 1000);
    const payer = "0x" + "b".repeat(60) + "beef";
    for (const [mode, intentId] of [["public", "intent_pub"], ["private", "intent_priv"]] as const) {
      const link = await createChannelPaymentLink(env, auth, channelId,
        { ...member, amount_usd: 5, currency: "USDC", mode: "both" }, "https://ownerz.example") as any;
      db.prepare(`INSERT INTO payment_intents (id, account_id, credits, amount_micro_usdc, treasury_address,
                    token_address, chain_id, status, expires_at, created_at, payer_address, payment_mode, payment_link_id)
                  VALUES (?, 'acct_1', 500, 5000000, 'x', 'y', 'SN_SEPOLIA', 'credited', ?, ?, ?, ?, ?)`)
        .run(intentId, ts + 3600, ts, payer, mode, link.payment_link_id);
      db.prepare("UPDATE payment_links SET status = 'paid', paid_at = ?, paid_intent_id = ? WHERE id = ?")
        .run(ts, intentId, link.payment_link_id);
    }
    // Paid-by is creator-only, server-enforced: members without the
    // creator auth see status only, never who paid.
    const memberView = await listChannelPayments(env, channelId, member, "https://ownerz.example") as any;
    expect(memberView.payments.map((x: any) => x.paid_by)).toEqual([null, null]);
    expect(memberView.payments.map((x: any) => x.status)).toEqual(["paid", "paid"]);
    const otherView = await listChannelPayments(env, channelId, member, "https://ownerz.example",
      { ...auth, accountId: "acct_other" }) as any;
    expect(otherView.payments.map((x: any) => x.paid_by)).toEqual([null, null]);
    const payments = await listChannelPayments(env, channelId, member, "https://ownerz.example", auth) as any;
    expect(payments.payments.map((x: any) => x.paid_by)).toEqual([
      payer.slice(0, 10) + "...beef", "private STRK20 payer (hidden)"]);
    expect(JSON.stringify(payments)).not.toContain(payer);
    const mine = await listPrivateChannels(env, auth, "https://ownerz.example") as any;
    expect(mine.private_channels[0]).toMatchObject({
      message_ttl_seconds: 300, payments_total: 2, payments_paid: 2 });
    const page = channelPage(channelId) + CHANNEL_CLIENT_JS;
    expect(page).toContain("Reply in thread");
    expect(page).toContain("auto-delete");
    expect(page).toContain("paid by");
  });

  it("v2 derivation: HKDF-SHA-512, SHA-512 token/verifier/member/config, honest ML-KEM copy", async () => {
    const { env, db } = makeEnv();
    const secret = "56".repeat(32);
    const { accessToken, verifier } = await clientAccess(secret, 2);
    expect(accessToken).toMatch(/^[0-9a-f]{128}$/);
    expect(verifier).toMatch(/^[0-9a-f]{128}$/);
    expect(channelCryptoVersion(verifier)).toBe(2);
    expect(channelCryptoVersion("a".repeat(64))).toBe(1);
    const created = await createPrivateChannel(env, auth, {
      access_verifier: verifier, expires_in_seconds: 86400, max_members: 3,
      allow_files: true, message_ttl_seconds: 300,
    }, "https://ownerz.example") as any;
    expect(created.crypto_version).toBe(2);
    expect(created.config_hash).toMatch(/^[0-9a-f]{128}$/);
    expect(created.crypto).toContain("HKDF-SHA-512");
    expect(created.crypto).toContain("ML-KEM-768 wrap");
    expect(created.crypto).toContain("Bearer-link root");
    expect(created.crypto).toContain("Hybrid explicit interop only");
    expect(created.crypto).not.toContain("ML-KEM key establishment is the PQC-ready migration path");
    const channelId = created.channel_id;
    // A legacy v1 token for the same secret does not open a v2 channel.
    const legacy = await clientAccess(secret, 1);
    await expect(joinPrivateChannel(env, channelId, { access_token: legacy.accessToken }, "https://ownerz.example"))
      .rejects.toMatchObject({ code: "channel_access_denied" });
    const alice = await joinPrivateChannel(env, channelId, { access_token: accessToken }, "https://ownerz.example") as any;
    const bob = await joinPrivateChannel(env, channelId, { access_token: accessToken }, "https://ownerz.example") as any;
    expect(alice.crypto_version).toBe(2);
    expect(alice.crypto).toContain("HKDF-SHA-512");
    // Member token stored as SHA-512 only.
    const memberRow = db.prepare("SELECT member_token_hash FROM private_channel_members WHERE id = ?")
      .get(alice.member_id) as any;
    expect(memberRow.member_token_hash).toMatch(/^[0-9a-f]{128}$/);
    expect(memberRow.member_token_hash).toBe(await sha512Hex(alice.member_token));
    expect(JSON.stringify(memberRow)).not.toContain(alice.member_token);
    // v2 message key round-trips; the v1 key for the same secret cannot read it.
    const aliceCrypto = await clientCrypto(secret, channelId, 2);
    const bobCrypto = await clientCrypto(secret, channelId, 2);
    const sealed = await aliceCrypto.encrypt({ alias: "alice", text: "v2 vault note" });
    await postChannelMessage(env, channelId, {
      access_token: accessToken, member_id: alice.member_id, member_token: alice.member_token, ...sealed,
    });
    const listed = await listChannelMessages(env, channelId, {
      access_token: accessToken, member_id: bob.member_id, member_token: bob.member_token,
    }, "https://ownerz.example") as any;
    expect(listed.crypto_version).toBe(2);
    expect(await bobCrypto.decrypt(listed.messages[0].ciphertext, listed.messages[0].iv))
      .toMatchObject({ text: "v2 vault note" });
    const legacyCrypto = await clientCrypto(secret, channelId, 1);
    await expect(legacyCrypto.decrypt(listed.messages[0].ciphertext, listed.messages[0].iv)).rejects.toBeTruthy();
    // Tampering with the immutable config breaks the SHA-512 config hash.
    db.prepare("UPDATE private_channels SET allow_files = 0 WHERE id = ?").run(channelId);
    await expect(joinPrivateChannel(env, channelId, { access_token: accessToken }, "https://ownerz.example"))
      .rejects.toMatchObject({ code: "channel_config_tampered" });
    // Invalid verifier lengths are rejected with the v2 contract named.
    await expect(createPrivateChannel(env, auth, { access_verifier: "ab".repeat(20) }, "https://ownerz.example"))
      .rejects.toMatchObject({ code: "invalid_input" });
  });

  it("legacy v1 channels keep working: SHA-256 verifier, config hash and member hash", async () => {
    const { env, db } = makeEnv();
    const secret = "78".repeat(32);
    const { accessToken, verifier } = await clientAccess(secret, 1);
    const created = await createPrivateChannel(env, auth, {
      access_verifier: verifier, expires_in_seconds: 86400, max_members: 3, allow_files: true,
    }, "https://ownerz.example") as any;
    expect(created.crypto_version).toBe(1);
    expect(created.crypto).toContain("Legacy derivation v1");
    const channelId = created.channel_id;
    // Rewrite the row to the exact pre-migration state: legacy SHA-256
    // config hash, as channels created before this change carry.
    const row = db.prepare("SELECT * FROM private_channels WHERE id = ?").get(channelId) as any;
    const legacyHash = await channelConfigHash({
      channelId, allowFiles: true, allowPayments: false, maxMembers: 3,
      expiresAt: Number(row.expires_at), accessVerifier: verifier,
      messageTtlSeconds: 0, configHashVersion: 1,
    });
    expect(legacyHash).toMatch(/^[0-9a-f]{64}$/);
    const newHash = await channelConfigHash({
      channelId, allowFiles: true, allowPayments: false, maxMembers: 3,
      expiresAt: Number(row.expires_at), accessVerifier: verifier, messageTtlSeconds: 0,
    });
    expect(newHash).toMatch(/^[0-9a-f]{128}$/);
    expect(newHash).not.toBe(legacyHash);
    db.prepare("UPDATE private_channels SET config_hash = ? WHERE id = ?").run(legacyHash, channelId);
    // v2 token denied, v1 token joins and reports version 1.
    const v2 = await clientAccess(secret, 2);
    await expect(joinPrivateChannel(env, channelId, { access_token: v2.accessToken }, "https://ownerz.example"))
      .rejects.toMatchObject({ code: "channel_access_denied" });
    const alice = await joinPrivateChannel(env, channelId, { access_token: accessToken }, "https://ownerz.example") as any;
    expect(alice.crypto_version).toBe(1);
    // Simulate a member token issued before the migration (SHA-256 hash).
    db.prepare("UPDATE private_channel_members SET member_token_hash = ? WHERE id = ?")
      .run(await shaHex(alice.member_token), alice.member_id);
    const cryptoClient = await clientCrypto(secret, channelId, 1);
    const sealed = await cryptoClient.encrypt({ alias: "alice", text: "legacy still reads" });
    await postChannelMessage(env, channelId, {
      access_token: accessToken, member_id: alice.member_id, member_token: alice.member_token, ...sealed,
    });
    const listed = await listChannelMessages(env, channelId, {
      access_token: accessToken, member_id: alice.member_id, member_token: alice.member_token,
    }, "https://ownerz.example") as any;
    expect(listed.messages).toHaveLength(1);
    expect(await cryptoClient.decrypt(listed.messages[0].ciphertext, listed.messages[0].iv))
      .toMatchObject({ text: "legacy still reads" });
    // Legacy config tampering is still caught by the legacy hash.
    db.prepare("UPDATE private_channels SET allow_payments = 1 WHERE id = ?").run(channelId);
    await expect(joinPrivateChannel(env, channelId, { access_token: accessToken }, "https://ownerz.example"))
      .rejects.toMatchObject({ code: "channel_config_tampered" });
  });

  it("channel page tries v2 then v1 and states the PQC-first bearer-link layer honestly", () => {
    const page = channelPage("chan_abc123") + CHANNEL_CLIENT_JS;
    expect(page).toContain('sha512Hex("ownerz-channel-access-v2:" + secret)');
    expect(page).toContain('hash: "SHA-512"');
    expect(page).toContain("ownerz-channel-aes256gcm-v2");
    expect(page).toContain('sha512Hex("ownerz-channel-fingerprint-v2:" + secret)');
    expect(page).toContain('sha256Hex("ownerz-channel-access-v1:" + secret)');
    expect(page).toContain("ownerz-channel-aes256gcm-v1");
    // Fallback order: v2 join first, v1 only on channel_access_denied,
    // and the join response crypto_version is honoured.
    expect(page.indexOf("await derive(2)")).toBeLessThan(page.indexOf("await derive(1)"));
    expect(page).toContain('error.code !== "channel_access_denied"');
    expect(page).toContain("joined.crypto_version");
    expect(page).toContain("PQC · ML-KEM-768");
    expect(page).toContain("never a silent downgrade");
    expect(page).toContain("Anyone with the full link can read");
    expect(page).not.toContain("ML-KEM + X25519 wrap");
  });

  it("catalog card, panel wiring and channel page are honest about crypto and meet", () => {
    const card = webCatalog().find((t) => t.id === "private_channels") as any;
    expect(card.baseCredits).toBe(3); // lifetime + recovery storage
    expect(card.runMode).toBe("panel");
    expect(card.description).toContain("Falcon signs, it does not encrypt");
    expect(card.description).toContain("gated on Cloudflare Realtime SFU");
    const html = appPage("https://ownerz.example") + APP_CLIENT_JS;
    expect(html).toContain("/api/private-channels");
    expect(html).toMatch(/ownerz-channel-access-v[12]:/);
    expect(html).toContain("Copy link");
    const page = channelPage("chan_abc123") + CHANNEL_CLIENT_JS;
    expect(page).toContain("AES-GCM");
    expect(page).toContain("Recover with wallet");
    expect(page).toContain("ciphertext only");
    expect(page).toContain("Voice/video meet is gated");
    expect(page).toContain("Send encrypted file");
    expect(page).toContain("Request payment");
    expect(page).toContain("/files/quote");
    expect(page).toContain("data-payment-status");
    // Regression: polling must not overwrite action errors, and a created
    // payment link whose card post fails is kept for retry, not recreated.
    expect(page).toContain('id="notice"');
    expect(page).toContain("pendingPaymentCard");
    expect(page).toContain("Retry in about");
    expect(page).not.toContain("Falcon encrypt");
  });

  it("optional signed @username identity: anonymous default, verified + PQC badge snapshot, clear", async () => {
    const { env, db, ts } = makeEnv();
    const secret = "cd".repeat(32);
    const { accessToken, verifier } = await clientAccess(secret, 2);
    const created = await createPrivateChannel(env, auth, {
      access_verifier: verifier, expires_in_seconds: 86400, max_members: 5, idempotency_key: "id1",
    }, "https://ownerz.example") as any;
    const channelId = created.channel_id;
    const cryptoClient = await clientCrypto(secret, channelId, 2);
    const alice = await joinPrivateChannel(env, channelId, { access_token: accessToken }, "https://ownerz.example") as any;
    const bob = await joinPrivateChannel(env, channelId, { access_token: accessToken }, "https://ownerz.example") as any;
    expect(alice.identity.mode).toBe("anonymous");

    // Anonymous message: no sender identity, even with a spoofy alias.
    const anon = await cryptoClient.encrypt({ alias: "@dualfox", text: "anon hi", ts: Date.now() });
    await postChannelMessage(env, channelId, { access_token: accessToken, member_id: bob.member_id, member_token: bob.member_token, ...anon });

    // Register a dual ECDSA + ML-DSA-44 username row directly.
    const ecdsa = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const pub = await crypto.subtle.exportKey("jwk", ecdsa.publicKey);
    let pqcPair: CryptoKeyPair | null = null;
    let pqcSpkiB64: string | null = null;
    try {
      pqcPair = await (crypto.subtle.generateKey as (...a: unknown[]) => Promise<CryptoKeyPair>)(
        { name: "ML-DSA-44" }, true, ["sign", "verify"]);
      pqcSpkiB64 = Buffer.from(await crypto.subtle.exportKey("spki", pqcPair.publicKey)).toString("base64");
    } catch { /* runtime without ML-DSA: ECDSA-only path below */ }
    db.prepare(`INSERT INTO usernames (username, account_id, public_key_jwk, pqc_public_key_spki, display_name, payout_address, status, credits_charged, idempotency_key, created_at, updated_at)
                VALUES (?, ?, ?, ?, NULL, NULL, 'active', 500, NULL, ?, ?)`)
      .run("dualfox", "acct_other", JSON.stringify({ kty: "EC", crv: "P-256", x: pub.x, y: pub.y }), pqcSpkiB64, ts, ts);
    const signEcdsa = async (message: string) => Buffer.from(await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" }, ecdsa.privateKey, new TextEncoder().encode(message))).toString("base64");
    const signPqc = async (message: string) => Buffer.from(await crypto.subtle.sign(
      { name: "ML-DSA-44" } as unknown as AlgorithmIdentifier, pqcPair!.privateKey,
      new TextEncoder().encode(message) as BufferSource)).toString("base64");

    const challenge = await channelIdentityChallenge(env, channelId, {
      access_token: accessToken, member_id: alice.member_id, member_token: alice.member_token, username: "@dualfox",
    }) as any;
    expect(challenge.sign_this).toContain(`OWNERZ_CHANNEL_IDENTITY_V1:${channelId}:${alice.member_id}:dualfox:`);
    expect(challenge.pqc_required).toBe(Boolean(pqcPair));

    // Wrong signature and (for dual) missing ML-DSA are rejected, and
    // the challenge survives for retry.
    await expect(verifyChannelIdentity(env, channelId, {
      access_token: accessToken, member_id: alice.member_id, member_token: alice.member_token,
      username: "dualfox", challenge_id: challenge.challenge_id,
      signature_base64: await signEcdsa("not the challenge"),
    })).rejects.toMatchObject({ code: "invalid_signature" });
    if (pqcPair) {
      await expect(verifyChannelIdentity(env, channelId, {
        access_token: accessToken, member_id: alice.member_id, member_token: alice.member_token,
        username: "dualfox", challenge_id: challenge.challenge_id,
        signature_base64: await signEcdsa(challenge.sign_this),
      })).rejects.toMatchObject({ code: "pqc_signature_required" });
    }
    const verified = await verifyChannelIdentity(env, channelId, {
      access_token: accessToken, member_id: alice.member_id, member_token: alice.member_token,
      username: "dualfox", challenge_id: challenge.challenge_id,
      signature_base64: await signEcdsa(challenge.sign_this),
      ...(pqcPair ? { pqc_signature_base64: await signPqc(challenge.sign_this) } : {}),
    }) as any;
    expect(verified.identity).toMatchObject({ mode: "username", username: "@dualfox", pqc_signed: Boolean(pqcPair) });

    // Replay of the consumed challenge is rejected.
    await expect(verifyChannelIdentity(env, channelId, {
      access_token: accessToken, member_id: alice.member_id, member_token: alice.member_token,
      username: "dualfox", challenge_id: challenge.challenge_id,
      signature_base64: await signEcdsa(challenge.sign_this),
      ...(pqcPair ? { pqc_signature_base64: await signPqc(challenge.sign_this) } : {}),
    })).rejects.toMatchObject({ code: "challenge_expired" });

    // A second live seat cannot claim the same name.
    const bobChallenge = await channelIdentityChallenge(env, channelId, {
      access_token: accessToken, member_id: bob.member_id, member_token: bob.member_token, username: "dualfox",
    }) as any;
    await expect(verifyChannelIdentity(env, channelId, {
      access_token: accessToken, member_id: bob.member_id, member_token: bob.member_token,
      username: "dualfox", challenge_id: bobChallenge.challenge_id,
      signature_base64: await signEcdsa(bobChallenge.sign_this),
      ...(pqcPair ? { pqc_signature_base64: await signPqc(bobChallenge.sign_this) } : {}),
    })).rejects.toMatchObject({ code: "username_already_in_channel" });

    // Verified message carries the identity snapshot; alias is ignored.
    const sealed = await cryptoClient.encrypt({ alias: "whoever", text: "verified hi", ts: Date.now() });
    const posted = await postChannelMessage(env, channelId, {
      access_token: accessToken, member_id: alice.member_id, member_token: alice.member_token, ...sealed,
    }) as any;
    expect(posted.identity).toMatchObject({ username: "@dualfox", pqc_signed: Boolean(pqcPair) });

    // Clear: future messages anonymous again, history keeps the name.
    const cleared = await clearChannelIdentity(env, channelId, {
      access_token: accessToken, member_id: alice.member_id, member_token: alice.member_token,
    }) as any;
    expect(cleared.identity.mode).toBe("anonymous");
    const sealed2 = await cryptoClient.encrypt({ alias: "guest", text: "anon again", ts: Date.now() });
    await postChannelMessage(env, channelId, {
      access_token: accessToken, member_id: alice.member_id, member_token: alice.member_token, ...sealed2,
    });

    const listed = await listChannelMessages(env, channelId, {
      access_token: accessToken, member_id: bob.member_id, member_token: bob.member_token, after: 0,
    }, "https://ownerz.example") as any;
    expect(listed.messages).toHaveLength(3);
    expect(listed.messages[0].sender_username).toBeNull();
    expect(listed.messages[1].sender_username).toBe("@dualfox");
    expect(listed.messages[1].sender_pqc_signed).toBe(Boolean(pqcPair));
    expect(listed.messages[2].sender_username).toBeNull();
    expect(listed.identities).toHaveLength(0);
    // No wallet anywhere in identity surfaces.
    expect(JSON.stringify(listed)).not.toContain(auth.walletAddress);

    // Page: anonymous default, opt-in UI, butterfly badge, anti-spoof.
    const page = channelPage(channelId) + CHANNEL_CLIENT_JS;
    expect(page).toContain("You are anonymous in this channel");
    expect(page).toContain("Use @username");
    expect(page).toContain("PQC-signed");
    expect(page).toContain("ownerz-butterfly-favicon-32.png");
    expect(page).toContain("(unverified)");
    expect(page).toContain("never sent to Ownerz, and is cleared right after signing");
    expect(page).toContain("/identity/challenge");
  });
});

describe("token-gated channels (Sepolia clearing, gated when unconfigured)", () => {
  it("parses gate config and rejects per-message recheck", () => {
    expect(parseChannelGate({})).toEqual({ mode: "off", token: "STRK", threshold: "0",
      thresholdAtomic: "0", thresholdStrk: 0, recheckSeconds: 0 });
    expect(parseChannelGate({ token_gate_mode: "read_write", token_gate_threshold_strk: 200000 }))
      .toEqual({ mode: "read_write", token: "STRK", threshold: "200000",
        thresholdAtomic: (200000n * 10n ** 18n).toString(), thresholdStrk: 200000, recheckSeconds: 86400 });
    // Gate token is a parameter: USDC with an exact decimal threshold.
    expect(parseChannelGate({ token_gate_mode: "public_read_write", token_gate_token: "USDC",
      token_gate_threshold: "1000.50" }))
      .toEqual({ mode: "public_read_write", token: "USDC", threshold: "1000.5",
        thresholdAtomic: "1000500000", thresholdStrk: 0, recheckSeconds: 86400 });
    expect(() => parseChannelGate({ token_gate_mode: "read_write", token_gate_token: "DAI",
      token_gate_threshold: "5" })).toThrowError(/token_gate_token/);
    expect(() => parseChannelGate({ token_gate_mode: "read_write", token_gate_token: "USDC",
      token_gate_threshold: "1.0000001" })).toThrowError(/decimal/);
    expect(() => parseChannelGate({ token_gate_mode: "read_write", token_gate_token: "USDC",
      token_gate_threshold_strk: 5 })).toThrowError(/threshold/);
    expect(() => parseChannelGate({ token_gate_mode: "read_write", token_gate_threshold_strk: 0 })).toThrowError(/threshold/);
    expect(() => parseChannelGate({ token_gate_mode: "read_write", token_gate_threshold_strk: 5, token_gate_recheck_seconds: 1 }))
      .toThrowError(/per-message/);
  });

  it("enforces read_write vs public_read_write and gated verify", async () => {
    for (const mode of ["read_write", "public_read_write"] as const) {
      const { env, db } = makeEnv();
      const secret = "cd".repeat(32);
      const { accessToken, verifier } = await clientAccess(secret, 2);
      const created = await createPrivateChannel(env, auth, {
        access_verifier: verifier, expires_in_seconds: 86400, max_members: 5,
        token_gate_mode: mode, token_gate_threshold_strk: 200000, token_gate_recheck_seconds: 3600,
      }, "https://ownerz.example") as any;
      expect(created.token_gate.mode).toBe(mode);
      expect(created.token_gate.token).toBe("STRK");
      expect(created.token_gate.threshold).toBe("200000");
      expect(created.token_gate.threshold_strk).toBe(200000);
      expect(created.token_gate.status).toContain("gated");
      const joined = await joinPrivateChannel(env, created.channel_id, { access_token: accessToken }, "https://ownerz.example") as any;
      const member = { access_token: accessToken, member_id: joined.member_id, member_token: joined.member_token };
      const crypto2 = await clientCrypto(secret, created.channel_id, 2);
      const sealed = await crypto2.encrypt({ alias: "whale", text: "hi" });
      await expect(postChannelMessage(env, created.channel_id, { ...member, ...sealed }))
        .rejects.toMatchObject({ code: "token_gate_clearance_required" });
      if (mode === "read_write") {
        await expect(listChannelMessages(env, created.channel_id, member, "https://ownerz.example"))
          .rejects.toMatchObject({ code: "token_gate_clearance_required" });
      } else {
        const listed = await listChannelMessages(env, created.channel_id, member, "https://ownerz.example") as any;
        expect(listed.messages).toHaveLength(0);
      }
      const challenge = await channelGateChallenge(env, created.channel_id, member) as any;
      expect(challenge.status).toBe("gated_anonymizer_not_configured");
      expect(challenge.note).toContain("viewing key");
      await expect(verifyChannelGate(env, created.channel_id, { ...member, challenge_id: challenge.challenge_id, tx_hash: "0x123" }))
        .rejects.toMatchObject({ code: "token_gate_not_configured", status: 501 });
      // Simulated clearance expiry: live clearance allows write, expired blocks.
      db.prepare("UPDATE private_channel_members SET gate_cleared_until = ? WHERE id = ?")
        .run(Math.floor(Date.now() / 1000) + 3600, joined.member_id);
      const posted = await postChannelMessage(env, created.channel_id, { ...member, ...sealed }) as any;
      expect(posted.message_id).toBeTruthy();
      db.prepare("UPDATE private_channel_members SET gate_cleared_until = ? WHERE id = ?")
        .run(Math.floor(Date.now() / 1000) - 1, joined.member_id);
      await expect(postChannelMessage(env, created.channel_id, { ...member, ...sealed }))
        .rejects.toMatchObject({ code: "token_gate_clearance_required" });
      // Tampering with the threshold breaks the config hash.
      db.prepare("UPDATE private_channels SET gate_threshold_atomic = '1' WHERE id = ?").run(created.channel_id);
      await expect(listChannelMessages(env, created.channel_id, member, "https://ownerz.example"))
        .rejects.toMatchObject({ code: "channel_config_tampered" });
    }
  });
  it("challenge returns exact wallet_api_actions when configured, template placeholder without wallet", async () => {
    const { env } = makeEnv();
    const anonymizer = `0x${"0".repeat(61)}abc`;
    const wallet = `0x${"0".repeat(61)}def`;
    (env as any).TOKEN_GATE_ANONYMIZER_ADDRESS = anonymizer;
    const secret = "ef".repeat(32);
    const { accessToken, verifier } = await clientAccess(secret, 2);
    const created = await createPrivateChannel(env, auth, {
      access_verifier: verifier, expires_in_seconds: 86400, max_members: 5,
      token_gate_mode: "read_write", token_gate_threshold_strk: 5, token_gate_recheck_seconds: 3600,
    }, "https://ownerz.example") as any;
    expect(created.token_gate.status).toBe("live_sepolia");
    const joined = await joinPrivateChannel(env, created.channel_id, { access_token: accessToken }, "https://ownerz.example") as any;
    expect(joined.token_gate.status).toBe("live_sepolia");
    const member = { access_token: accessToken, member_id: joined.member_id, member_token: joined.member_token };

    const challenge = await channelGateChallenge(env, created.channel_id,
      { ...member, wallet_address: wallet }) as any;
    const thresholdAtomic = 5n * 10n ** 18n;
    const amountFelt = `0x${thresholdAtomic.toString(16)}`;
    // Canonical minimal felts: leading zeros dropped for the wallet API.
    const tokenCanon = "0x4718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";
    expect(challenge.status).toBe("live_sepolia");
    expect(challenge.token_gate.status).toBe("live_sepolia");
    expect(challenge.anonymizer_address).toBe(anonymizer);
    expect(challenge.token_address).toBe("0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d");
    expect(challenge.threshold_atomic).toBe(thresholdAtomic.toString());
    expect(challenge.pool_fee).toBe("2000000000000000000");
    expect(challenge.shielded_required_atomic).toBe((thresholdAtomic + 2n * 10n ** 18n).toString());
    expect(challenge.wallet_api_actions_template).toBe(false);
    expect(challenge.challenge_felt).toMatch(/^0x(0|[1-9a-f][0-9a-f]{0,62})$/);
    expect(challenge.wallet_api_actions).toEqual([
      { type: "withdraw", token: tokenCanon, amount: amountFelt, recipient: "0xabc" },
      { type: "transfer", token: tokenCanon, amount: "OPEN", recipient: "0xdef" },
      { type: "invoke", contract: "0xabc",
        calldata: [challenge.challenge_felt, tokenCanon, amountFelt, "${openNoteIds[0]}"] },
    ]);
    // Honest bearer copy.
    for (const phrase of ["exactly the threshold", "returns it to a shielded note in the same transaction",
      "pool fee is read live", "about 4.5 STRK on mainnet", "borrowed capital satisfies it", "clear seats sequentially",
      "threshold and timing are public", "never asks for a viewing key", "periodic"]) {
      expect(challenge.note).toContain(phrase);
    }

    // No wallet_address: explicit template with recipient placeholder.
    const template = await channelGateChallenge(env, created.channel_id, member) as any;
    expect(template.wallet_api_actions_template).toBe(true);
    expect(template.wallet_address).toBeNull();
    expect(template.wallet_api_actions[1]).toEqual(
      { type: "transfer", token: tokenCanon, amount: "OPEN", recipient: "${walletAddress}" });
    expect(template.wallet_instructions.join(" ")).toContain("placeholder ${walletAddress}");
    await expect(channelGateChallenge(env, created.channel_id, { ...member, wallet_address: "not-an-address" }))
      .rejects.toMatchObject({ code: "invalid_input" });

    // Channel page clearing client + catalog label (no longer gated).
    const page = channelPage(created.channel_id) + CHANNEL_CLIENT_JS;
    for (const phrase of ['id="gateSection"', 'id="clearGate"', "applyGateConfig(joined)",
      "/gate/challenge", "/gate/verify", "does not read your shielded balance", "strk20InvokeTransaction",
      '[{ type: "register" }]', "not shown to members", "You are anonymous in this channel",
      "token_gate_clearance_required"]) {
      expect(page).toContain(phrase);
    }
    const card = webCatalog().find((t) => t.id === "private_channels") as any;
    const gateParam = card.params.find((param: any) => param.name === "token_gate_mode");
    expect(gateParam.label).toBe("Shielded token gate");
    const tokenParam = card.params.find((param: any) => param.name === "token_gate_token");
    expect(tokenParam.options.map((o: any) => o.value)).toEqual(["STRK", "USDC"]);
    expect(card.description).toContain("returns it to a shielded note in the same transaction");
  });

  it("verify with mocked RPC GateCleared event clears, posting allowed, tx reuse rejected", async () => {
    const { env } = makeEnv();
    const anonymizer = `0x${"0".repeat(61)}abc`;
    (env as any).TOKEN_GATE_ANONYMIZER_ADDRESS = anonymizer;
    (env as any).STARKNET_RPC_URL = "https://rpc.example.invalid";
    const secret = "ab".repeat(32);
    const { accessToken, verifier } = await clientAccess(secret, 2);
    const created = await createPrivateChannel(env, auth, {
      access_verifier: verifier, expires_in_seconds: 86400, max_members: 5,
      token_gate_mode: "read_write", token_gate_threshold_strk: 5, token_gate_recheck_seconds: 3600,
    }, "https://ownerz.example") as any;
    const joined = await joinPrivateChannel(env, created.channel_id, { access_token: accessToken }, "https://ownerz.example") as any;
    const member = { access_token: accessToken, member_id: joined.member_id, member_token: joined.member_token };
    const crypto2 = await clientCrypto(secret, created.channel_id, 2);
    const sealed = await crypto2.encrypt({ alias: "whale", text: "cleared" });
    await expect(postChannelMessage(env, created.channel_id, { ...member, ...sealed }))
      .rejects.toMatchObject({ code: "token_gate_clearance_required" });

    const challenge = await channelGateChallenge(env, created.channel_id,
      { ...member, wallet_address: `0x${"0".repeat(61)}def` }) as any;
    const thresholdAtomic = 5n * 10n ** 18n;
    const fetchMock = vi.fn(async () => ({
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
    }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const txHash = "0x1234abcd";
      const verified = await verifyChannelGate(env, created.channel_id,
        { ...member, challenge_id: challenge.challenge_id, tx_hash: txHash }) as any;
      expect(verified.cleared).toBe(true);
      expect(verified.cleared_until).toBeGreaterThan(Math.floor(Date.now() / 1000));
      expect(verified.token_gate.status).toBe("live_sepolia");
      expect(fetchMock).toHaveBeenCalledWith("https://rpc.example.invalid", expect.anything());
      // Posting (and reading) allowed after clearance.
      const posted = await postChannelMessage(env, created.channel_id, { ...member, ...sealed }) as any;
      expect(posted.message_id).toBeTruthy();
      const listed = await listChannelMessages(env, created.channel_id, member, "https://ownerz.example") as any;
      expect(listed.messages).toHaveLength(1);
      expect(listed.token_gate.status).toBe("live_sepolia");
      // Same tx cannot clear a second challenge.
      const again = await channelGateChallenge(env, created.channel_id,
        { ...member, wallet_address: `0x${"0".repeat(61)}def` }) as any;
      await expect(verifyChannelGate(env, created.channel_id,
        { ...member, challenge_id: again.challenge_id, tx_hash: txHash }))
        .rejects.toMatchObject({ code: "gate_tx_reused" });
    } finally {
      vi.unstubAllGlobals();
    }
  });


  it("USDC gate: creator-chosen token clears through the USDC anonymizer only", async () => {
    const { env, db } = makeEnv();
    const strkAnonymizer = `0x${"0".repeat(61)}abc`;
    const usdcAnonymizer = `0x${"0".repeat(61)}123`;
    (env as any).TOKEN_GATE_ANONYMIZER_STRK_ADDRESS = strkAnonymizer;
    (env as any).STARKNET_RPC_URL = "https://rpc.example.invalid";
    const secret = "cd".repeat(32);
    const { accessToken, verifier } = await clientAccess(secret, 2);
    const created = await createPrivateChannel(env, auth, {
      access_verifier: verifier, expires_in_seconds: 86400, max_members: 5,
      token_gate_mode: "public_read_write", token_gate_token: "USDC",
      token_gate_threshold: "1000.50", token_gate_recheck_seconds: 86400,
    }, "https://ownerz.example") as any;
    expect(created.token_gate).toMatchObject({ token: "USDC", threshold: "1000.5",
      threshold_atomic: "1000500000", threshold_strk: 0, status: "gated_anonymizer_not_configured" });
    const joined = await joinPrivateChannel(env, created.channel_id, { access_token: accessToken }, "https://ownerz.example") as any;
    const member = { access_token: accessToken, member_id: joined.member_id, member_token: joined.member_token };
    // STRK anonymizer configured does not ungate a USDC channel.
    const gated = await channelGateChallenge(env, created.channel_id,
      { ...member, wallet_address: `0x${"0".repeat(61)}def` }) as any;
    expect(gated.status).toBe("gated_anonymizer_not_configured");
    expect(gated.token).toBe("USDC");
    await expect(verifyChannelGate(env, created.channel_id,
      { ...member, challenge_id: gated.challenge_id, tx_hash: "0x123" }))
      .rejects.toMatchObject({ code: "token_gate_not_configured", status: 501 });
    // Configure the USDC instance: actions pin USDC + USDC anonymizer,
    // pool fee stays shielded STRK, separate from the threshold.
    (env as any).TOKEN_GATE_ANONYMIZER_USDC_ADDRESS = usdcAnonymizer;
    const challenge = await channelGateChallenge(env, created.channel_id,
      { ...member, wallet_address: `0x${"0".repeat(61)}def` }) as any;
    const usdcCanon = "0x512feac6339ff7889822cb5aa2a86c848e9d392bb0e3e237c008674feed8343";
    const amountFelt = `0x${1000500000n.toString(16)}`;
    expect(challenge.status).toBe("live_sepolia");
    expect(challenge.anonymizer_address).toBe(usdcAnonymizer);
    expect(challenge.threshold_atomic).toBe("1000500000");
    expect(challenge.shielded_required_atomic).toBe("1000500000");
    expect(challenge.shielded_required).toMatchObject({ token: "USDC", pool_fee_token: "STRK" });
    expect(challenge.wallet_api_actions).toEqual([
      { type: "withdraw", token: usdcCanon, amount: amountFelt, recipient: "0x123" },
      { type: "transfer", token: usdcCanon, amount: "OPEN", recipient: "0xdef" },
      { type: "invoke", contract: "0x123",
        calldata: [challenge.challenge_felt, usdcCanon, amountFelt, "${openNoteIds[0]}"] },
    ]);
    const fetchMock = vi.fn(async () => ({ json: async () => ({ result: {
      execution_status: "SUCCEEDED",
      events: [{ from_address: usdcAnonymizer, keys: ["0x1", challenge.challenge_felt],
        data: [`0x${1000500000n.toString(16)}`, "0x0", "0x999"] }],
    } }) }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const verified = await verifyChannelGate(env, created.channel_id,
        { ...member, challenge_id: challenge.challenge_id, tx_hash: "0x5678abcd" }) as any;
      expect(verified.cleared).toBe(true);
      expect(verified.token_gate.token).toBe("USDC");
    } finally { vi.unstubAllGlobals(); }
    // Tampering with the gate token breaks the v5 config hash.
    db.prepare("UPDATE private_channels SET gate_token = 'STRK' WHERE id = ?").run(created.channel_id);
    await expect(listChannelMessages(env, created.channel_id, member, "https://ownerz.example"))
      .rejects.toMatchObject({ code: "channel_config_tampered" });
  });

  it("mainnet token gate: live_mainnet, SN_MAIN challenge, live 4.5 STRK fee, verify", async () => {
    const { env, db } = makeEnv();
    db.prepare("INSERT INTO account_balances (account_id, network, available_credits, reserved_credits, spent_credits) VALUES (?, 'starknet-mainnet', 200, 0, 0)")
      .run("acct_1");
    const mainnetStrk = `0x${"11".repeat(32)}`;
    const mainnetUsdc = `0x${"22".repeat(32)}`;
    (env as any).MAINNET_STRK_ADDRESS = mainnetStrk;
    (env as any).MAINNET_USDC_ADDRESS = mainnetUsdc;
    (env as any).STARKNET_MAINNET_RPC_URL = "https://rpc.example.invalid";
    const mainnetAuth: AuthContext = { ...auth, network: "starknet-mainnet" };
    const secret = "ab".repeat(32);
    const { accessToken, verifier } = await clientAccess(secret, 2);
    const created = await createPrivateChannel(env, mainnetAuth, {
      access_verifier: verifier, expires_in_seconds: 86400, max_members: 5,
      token_gate_mode: "read_write", token_gate_threshold_strk: 5,
      token_gate_recheck_seconds: 3600,
    }, "https://ownerz.example") as any;
    expect(created.network).toBe("starknet-mainnet");
    expect(created.token_gate.status).toBe("live_mainnet");
    expect(created.token_gate.network).toBe("Starknet mainnet");
    expect(created.token_gate.chain_id).toBe("SN_MAIN");
    expect(created.token_gate.chain_id_felt).toBe("0x534e5f4d41494e");
    expect(created.token_gate.rpc_url).toBe("https://rpc.example.invalid");
    expect(created.token_gate.token_address).toBe(mainnetStrk);
    expect(created.token_gate.anonymizer_address)
      .toBe("0x06816838a822a895ef1410d027b57bff3530dfeeb17cac0571ba89ad0d3c7f82");
    expect(created.token_gate.pool_address)
      .toBe("0x040337b1af3c663e86e333bab5a4b28da8d4652a15a69beee2b677776ffe812a");
    const joined = await joinPrivateChannel(env, created.channel_id,
      { access_token: accessToken }, "https://ownerz.example") as any;
    const member = { access_token: accessToken, member_id: joined.member_id,
      member_token: joined.member_token };
    const feeAtomic = 45n * 10n ** 17n; // 4.5 STRK live pool fee
    let challengeFelt = "";
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(String(init.body));
      if (body.method === "starknet_call") {
        return { ok: true, json: async () => ({ result: [`0x${feeAtomic.toString(16)}`, "0x0"] }) };
      }
      return { ok: true, json: async () => ({ result: {
        execution_status: "SUCCEEDED",
        events: [{
          from_address: created.token_gate.anonymizer_address,
          keys: ["0x1", challengeFelt],
          data: [`0x${(5n * 10n ** 18n).toString(16)}`, "0x0", "0x999"],
        }],
      } }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const challenge = await channelGateChallenge(env, created.channel_id,
        { ...member, wallet_address: `0x${"0".repeat(61)}def` }) as any;
      challengeFelt = challenge.challenge_felt;
      expect(challenge.status).toBe("live_mainnet");
      expect(challenge.network).toBe("Starknet mainnet");
      expect(challenge.network_id).toBe("starknet-mainnet");
      expect(challenge.chain_id).toBe("SN_MAIN");
      expect(challenge.pool_fee).toBe(feeAtomic.toString());
      expect(challenge.pool_fee_strk).toBe("4.5");
      expect(challenge.pool_fee_source).toBe("live_rpc");
      expect(challenge.shielded_required_atomic)
        .toBe((5n * 10n ** 18n + feeAtomic).toString());
      expect(challenge.wallet_instructions.join(" ")).toContain("SN_MAIN");
      expect(challenge.wallet_instructions.join(" ")).toContain("4.5 STRK");
      expect(challenge.wallet_api_actions[0].token)
        .toBe("0x" + "11".repeat(32));
      const verified = await verifyChannelGate(env, created.channel_id,
        { ...member, challenge_id: challenge.challenge_id, tx_hash: "0x1234abcd" }) as any;
      expect(verified.cleared).toBe(true);
      expect(verified.network_id).toBe("starknet-mainnet");
      expect(verified.token_gate.status).toBe("live_mainnet");
      // Receipt was read from the mainnet RPC, not Sepolia.
      expect(fetchMock.mock.calls.every((c: any[]) => c[0] === "https://rpc.example.invalid")).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
    const page = channelPage(created.channel_id) + CHANNEL_CLIENT_JS;
    expect(page).toContain("gateNetLabel()");
    expect(page).not.toContain("GATE_TOKENS[gateInfo.token]");
  });
});

describe("track D gate clearance for files/payments and repeat extend", () => {
  it("token-gated channel blocks file quote/download and payment create/list without clearance", async () => {
    const { env, db } = makeEnv(1000);
    const secret = "ab".repeat(32);
    const { accessToken, verifier } = await clientAccess(secret, 2);
    const created = await createPrivateChannel(env, auth, {
      access_verifier: verifier, expires_in_seconds: 86400, max_members: 5,
      token_gate_mode: "read_write", token_gate_threshold_strk: 5,
      token_gate_recheck_seconds: 3600, allow_files: true, allow_payments: true,
    }, "https://ownerz.example") as any;
    const joined = await joinPrivateChannel(env, created.channel_id,
      { access_token: accessToken }, "https://ownerz.example") as any;
    const member = { access_token: accessToken, member_id: joined.member_id,
      member_token: joined.member_token };
    await expect(quoteChannelFile(env, created.channel_id,
      { ...member, plaintext_size: 1024 }))
      .rejects.toMatchObject({ code: "token_gate_clearance_required" });
    await expect(downloadChannelFile(env, created.channel_id, "cfile_nope", member))
      .rejects.toMatchObject({ code: "token_gate_clearance_required" });
    await expect(createChannelPaymentLink(env, auth, created.channel_id,
      { ...member, amount_usd: 1, mode: "public" }, "https://ownerz.example"))
      .rejects.toMatchObject({ code: "token_gate_clearance_required" });
    await expect(listChannelPayments(env, created.channel_id, member, "https://ownerz.example"))
      .rejects.toMatchObject({ code: "token_gate_clearance_required" });
    // Cleared member passes the gate (quote succeeds).
    db.prepare("UPDATE private_channel_members SET gate_cleared_until = ? WHERE id = ?")
      .run(Math.floor(Date.now() / 1000) + 3600, joined.member_id);
    const quote = await quoteChannelFile(env, created.channel_id,
      { ...member, plaintext_size: 1024 }) as any;
    expect(quote.credits).toBeGreaterThan(0);
  });
  it("channel can be extended twice (unique operation ledger references)", async () => {
    const { env, db } = makeEnv(1000);
    const secret = "ef".repeat(32);
    const { verifier } = await clientAccess(secret, 2);
    const created = await createPrivateChannel(env, auth, {
      access_verifier: verifier, expires_in_seconds: 86400, max_members: 5,
    }, "https://ownerz.example") as any;
    const first = await extendPrivateChannel(env, auth, created.channel_id,
      { extend_seconds: 86400 }, "https://ownerz.example") as any;
    const second = await extendPrivateChannel(env, auth, created.channel_id,
      { extend_seconds: 86400 }, "https://ownerz.example") as any;
    expect(second.expires_at).toBe(first.expires_at + 86400);
    const refs = db.prepare(
      "SELECT reference_id FROM ledger_entries WHERE kind = 'private_channel_extend'").all() as any[];
    expect(refs).toHaveLength(2);
    expect(refs[0].reference_id).not.toBe(refs[1].reference_id);
  });
});
