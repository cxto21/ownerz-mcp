import { describe, expect, it } from "vitest";
import {
  cleanupPrivateChannels, createPrivateChannel, deleteChannelKeyEnvelope,
  deletePrivateChannel, extendPrivateChannel, getChannelKeyEnvelope,
  joinPrivateChannel, listPrivateChannels, quoteChannelKeyEnvelope,
  saveChannelKeyEnvelope,
} from "../src/private-channels";
import {
  CHANNEL_RECOVERY_ALG, CHANNEL_RECOVERY_KEY_WRAP_ALG,
  deleteChannelRecoveryKey, getChannelRecoveryKey, recoveryStorageCredits,
  registerChannelRecoveryKey, validateRecoveryEnvelope,
} from "../src/channel-key-recovery";
import {
  decryptVaultSecret, encryptVaultSecret, generateVaultRecipient, vaultFingerprint,
} from "../src/secret-vault-crypto";
import { chatsPage } from "../src/agent-chats-page";
import { channelPage } from "../src/private-channels";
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
  scopes: ["tools:run", "balance:read", "topup:create"], spendingCapCredits: 10000, authMethod: "api_key",
};
const otherAuth: AuthContext = {
  ...auth, accountId: "acct_2", apiKeyId: "key_2", walletAddress: `0x${"b".repeat(64)}`,
};

function makeEnv(balance = 500) {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const migration of ["0001_init.sql", "0032_account_balances_by_network.sql", "0033_ledger_jobs_receipts_by_network.sql", "0035_payment_intents_by_network.sql", "0005_security_ops.sql", "0011_payment_links.sql", "0012_payment_link_fixed_amount.sql", "0052_marketplace_accepted_assets.sql", "0016_private_channels.sql", "0017_private_channel_files_payments.sql", "0018_private_channel_feature_config.sql", "0007_private_strk20_topups.sql", "0019_private_channel_threads_ephemeral.sql", "0021_usernames.sql", "0022_username_pqc.sql", "0027_channel_username_identity.sql", "0028_channel_token_gate.sql", "0030_channel_gate_token.sql", "0013_soulbound_badges.sql", "0020_paid_file_unlocks.sql", "0029_privacy_bridge_intents.sql", "0036_objects_by_network.sql", "0055_channel_key_recovery.sql"]) {
    db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  }
  db.exec("ALTER TABLE payment_intents ADD COLUMN payer_address TEXT");
  const ts = Math.floor(Date.now() / 1000);
  for (const [account, key, wallet] of [["acct_1", "key_1", auth.walletAddress], ["acct_2", "key_2", otherAuth.walletAddress]] as const) {
    db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, ?, 0, 0, ?)")
      .run(account, wallet, balance, ts);
    db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at)
                VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`)
      .run(key, account, "hash_" + key, "ownerz_abcd", JSON.stringify(auth.scopes), 10000, ts + 30 * 86400, ts);
  }
  return { env: { DB: new FakeD1(db) } as unknown as Env, db, ts };
}

async function sha512Hex(text: string) {
  const digest = await crypto.subtle.digest("SHA-512", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function clientAccess(secret: string) {
  const accessToken = await sha512Hex("ownerz-channel-access-v2:" + secret);
  return { accessToken, verifier: await sha512Hex(accessToken) };
}

/** Register a recovery key exactly like the browser client: ML-KEM
 *  keypair locally, private key wrapped under a wallet-signature-
 *  derived AES key (here a fixed stand-in signature), ciphertext only. */
async function setupRecovery(env: Env, who: AuthContext = auth) {
  const recipient = await generateVaultRecipient();
  const fingerprint = await vaultFingerprint({ ml_kem_768_public_key: recipient.ml_kem_768_public_key });
  const signature = "ab".repeat(64) + ":" + "cd".repeat(64);
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(signature), "HKDF", false, ["deriveKey"]);
  const wrapKey = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-512",
      salt: new TextEncoder().encode(`ownerz-channel-recovery:starknet-sepolia:${who.walletAddress}`),
      info: new TextEncoder().encode(CHANNEL_RECOVERY_KEY_WRAP_ALG) },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, wrapKey,
    new TextEncoder().encode(JSON.stringify({
      ml_kem_768_public_key: recipient.ml_kem_768_public_key,
      ml_kem_768_secret_key: recipient.ml_kem_768_secret_key,
    })));
  const b64 = (bytes: ArrayBuffer | Uint8Array) => Buffer.from(bytes as ArrayBuffer).toString("base64");
  const registered = await registerChannelRecoveryKey(env, who, {
    alg: CHANNEL_RECOVERY_ALG,
    public_key: recipient.ml_kem_768_public_key,
    fingerprint,
    wrapped_private_key: { v: 1, alg: CHANNEL_RECOVERY_KEY_WRAP_ALG, iv: b64(iv), ciphertext: b64(ciphertext) },
  });
  return { recipient, fingerprint, registered, wrapKey };
}

async function seal(recipient: Awaited<ReturnType<typeof generateVaultRecipient>>, secret: string, channelId: string | null = null) {
  return encryptVaultSecret(
    { kind: "ownerz_channel_secret_v1", channel_id: channelId, secret },
    { ml_kem_768_public_key: recipient.ml_kem_768_public_key }, "pqc");
}

describe("wallet-recoverable channel keys", () => {
  it("prices envelope storage size x time", () => {
    expect(recoveryStorageCredits(1800, 3600)).toBe(1);
    expect(recoveryStorageCredits(1800, 86400)).toBe(1);
    expect(recoveryStorageCredits(1800, 604800)).toBe(7);
    expect(recoveryStorageCredits(5000, 604800)).toBe(14);
    expect(() => recoveryStorageCredits(0, 86400)).toThrowError(/ciphertext/);
    expect(() => recoveryStorageCredits(99999, 86400)).toThrowError(/ciphertext/);
  });

  it("rejects plaintext, wrong alg, and oversized envelopes", async () => {
    const { recipient } = await setupRecovery(makeEnv().env);
    const good = await seal(recipient, "s3cret");
    expect(validateRecoveryEnvelope(good).alg).toBe(CHANNEL_RECOVERY_ALG);
    expect(() => validateRecoveryEnvelope({ ...good, secret: "s3cret" })).toThrowError(/plaintext/);
    expect(() => validateRecoveryEnvelope({ ...good, link: "https://x/channel/y#k=s3cret" })).toThrowError(/plaintext/);
    expect(() => validateRecoveryEnvelope({ ...good, alg: "ownerz.secret.v1.x25519+aes-256-gcm+hkdf-sha512", layer: "classical" }))
      .toThrowError(/PQC-first/);
    expect(() => validateRecoveryEnvelope({ ...good, ciphertext: "A".repeat(2000) })).toThrowError(/base64/);
    expect(() => validateRecoveryEnvelope("s3cret")).toThrowError(/Never send the channel secret/);
  });

  it("create with envelope: charged lifetime + storage, recoverable on a fresh client, ciphertext only stored", async () => {
    const { env, db } = makeEnv();
    const { recipient } = await setupRecovery(env);
    const secret = "f".repeat(64);
    const { accessToken, verifier } = await clientAccess(secret);
    const envelope = await seal(recipient, secret);
    const created = await createPrivateChannel(env, auth, {
      access_verifier: verifier, expires_in_seconds: 604800, max_members: 10,
      recovery_envelope: envelope, idempotency_key: "rec-1",
    }, "https://ownerz.naiamstudio.com");
    // 15 lifetime + 7 storage (1/day x 7 days).
    expect(created.credits_charged).toBe(22);
    expect((created as { price_breakdown: unknown }).price_breakdown).toMatchObject({
      channel_lifetime_credits: 15, recovery_storage_credits: 7 });
    expect((created as { recovery: unknown }).recovery).toMatchObject({ saved: true });
    // Server rows contain no secret anywhere.
    const stored = JSON.stringify(db.prepare("SELECT * FROM private_channel_key_envelopes").all())
      + JSON.stringify(db.prepare("SELECT * FROM account_channel_recovery_keys").all())
      + JSON.stringify(db.prepare("SELECT * FROM private_channels").all());
    expect(stored).not.toContain(secret);
    expect(stored).not.toContain(recipient.ml_kem_768_secret_key);
    // Fresh browser: fetch ciphertext, decrypt locally, get the secret.
    const fetched = await getChannelKeyEnvelope(env, auth, created.channel_id);
    const plain = await decryptVaultSecret(
      (fetched.recovery as unknown as { envelope: never }).envelope, recipient);
    expect(plain).toMatchObject({ kind: "ownerz_channel_secret_v1", secret });
    // And that secret really opens the channel.
    const joined = await joinPrivateChannel(env, created.channel_id,
      { access_token: accessToken }, "https://ownerz.naiamstudio.com");
    expect(joined.channel_id).toBe(created.channel_id);
    // List shows recovery status.
    const list = await listPrivateChannels(env, auth, "https://ownerz.naiamstudio.com");
    expect(list.private_channels[0].recovery).toMatchObject({ saved: true });
    expect(list.private_channels[0].is_owner).toBe(true);
    // Another account cannot fetch the envelope.
    await expect(getChannelKeyEnvelope(env, otherAuth, created.channel_id))
      .rejects.toThrowError(/No wallet recovery envelope/);
  });

  it("create without envelope stays link-only and says so; envelope to unregistered key is refused uncharged", async () => {
    const { env } = makeEnv();
    const secret = "e".repeat(64);
    const { verifier } = await clientAccess(secret);
    const recipient = await generateVaultRecipient();
    await expect(createPrivateChannel(env, auth, {
      access_verifier: verifier, expires_in_seconds: 86400,
      recovery_envelope: await seal(recipient, secret),
    }, "https://ownerz.naiamstudio.com")).rejects.toThrowError(/Register your wallet recovery key/);
    const created = await createPrivateChannel(env, auth, {
      access_verifier: verifier, expires_in_seconds: 86400,
    }, "https://ownerz.naiamstudio.com");
    expect(created.credits_charged).toBe(5);
    expect((created as { recovery: unknown }).recovery).toMatchObject({ saved: false });
    expect(String((created as unknown as { recovery: { note: string } }).recovery.note)).toContain("Link-only");
  });

  it("existing/joined chat: quote exact, save charged once, replay free, joined chat lists for the saver", async () => {
    const { env } = makeEnv();
    const secret = "d".repeat(64);
    const { accessToken, verifier } = await clientAccess(secret);
    const created = await createPrivateChannel(env, auth, {
      access_verifier: verifier, expires_in_seconds: 604800,
    }, "https://ownerz.naiamstudio.com");
    // A guest account that holds the link saves its own recovery.
    const { recipient } = await setupRecovery(env, otherAuth);
    const envelope = await seal(recipient, secret, created.channel_id);
    const quote = await quoteChannelKeyEnvelope(env, otherAuth, created.channel_id,
      { access_token: accessToken, recovery_envelope: envelope });
    expect(quote.credits).toBe(7);
    const saved = await saveChannelKeyEnvelope(env, otherAuth, created.channel_id,
      { access_token: accessToken, recovery_envelope: envelope });
    expect(saved.credits_charged).toBe(7);
    const replay = await saveChannelKeyEnvelope(env, otherAuth, created.channel_id,
      { access_token: accessToken, recovery_envelope: envelope });
    expect(replay).toMatchObject({ already_saved: true, credits_charged: 0 });
    // Wrong access token cannot save (no secret possession proof).
    await expect(saveChannelKeyEnvelope(env, otherAuth, created.channel_id,
      { access_token: "0".repeat(128), recovery_envelope: envelope, replace: true }))
      .rejects.toThrowError(/full channel link/);
    // Joined chat appears in the saver's list as non-owner with recovery.
    const list = await listPrivateChannels(env, otherAuth, "https://ownerz.naiamstudio.com");
    expect(list.private_channels).toHaveLength(1);
    expect(list.private_channels[0]).toMatchObject({ is_owner: false });
    expect(list.private_channels[0].recovery).toMatchObject({ saved: true });
    // Delete envelope removes recovery only.
    expect(await deleteChannelKeyEnvelope(env, otherAuth, created.channel_id))
      .toMatchObject({ deleted: true });
    await expect(getChannelKeyEnvelope(env, otherAuth, created.channel_id))
      .rejects.toThrowError(/No wallet recovery envelope/);
  });

  it("extend charges lifetime + envelope storage and moves envelope expiry; delete and expiry hard-delete envelopes", async () => {
    const { env, db, ts } = makeEnv();
    const { recipient } = await setupRecovery(env);
    const secret = "c".repeat(64);
    const { verifier } = await clientAccess(secret);
    const created = await createPrivateChannel(env, auth, {
      access_verifier: verifier, expires_in_seconds: 86400,
      recovery_envelope: await seal(recipient, secret),
    }, "https://ownerz.naiamstudio.com");
    expect(created.credits_charged).toBe(6); // 5 + 1 storage
    const extended = await extendPrivateChannel(env, auth, created.channel_id,
      { extend_seconds: 604800 }, "https://ownerz.naiamstudio.com");
    expect(extended.credits_charged).toBe(22); // 15 + 7 storage
    expect(extended.price_breakdown).toMatchObject({
      channel_lifetime_credits: 15, recovery_storage_credits: 7, recovery_envelopes: 1 });
    const envelopeRow = db.prepare("SELECT expires_at FROM private_channel_key_envelopes WHERE channel_id = ?")
      .get(created.channel_id) as { expires_at: number };
    expect(envelopeRow.expires_at).toBe((extended as { expires_at: number }).expires_at);
    // Non-owner cannot extend or delete.
    await expect(extendPrivateChannel(env, otherAuth, created.channel_id,
      { extend_seconds: 86400 }, "https://ownerz.naiamstudio.com"))
      .rejects.toThrowError(/not found for this account/);
    await expect(deletePrivateChannel(env, otherAuth, created.channel_id))
      .rejects.toThrowError(/not found for this account/);
    // Owner delete removes channel + envelope.
    expect(await deletePrivateChannel(env, auth, created.channel_id))
      .toMatchObject({ deleted: true });
    expect(db.prepare("SELECT COUNT(*) AS n FROM private_channel_key_envelopes").get())
      .toMatchObject({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM private_channels").get())
      .toMatchObject({ n: 0 });
    // Expiry cleanup removes envelopes with the channel.
    const secret2 = "b".repeat(64);
    const { verifier: verifier2 } = await clientAccess(secret2);
    const created2 = await createPrivateChannel(env, auth, {
      access_verifier: verifier2, expires_in_seconds: 3600,
      recovery_envelope: await seal(recipient, secret2),
    }, "https://ownerz.naiamstudio.com");
    db.prepare("UPDATE private_channels SET expires_at = ? WHERE id = ?")
      .run(ts - 10, created2.channel_id);
    db.prepare("UPDATE private_channel_key_envelopes SET expires_at = ? WHERE channel_id = ?")
      .run(ts - 10, created2.channel_id);
    await cleanupPrivateChannels(env);
    expect(db.prepare("SELECT COUNT(*) AS n FROM private_channel_key_envelopes").get())
      .toMatchObject({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM private_channels").get())
      .toMatchObject({ n: 0 });
  });

  it("rotation needs confirm while envelopes exist; deleting the key deletes envelopes", async () => {
    const { env } = makeEnv();
    const { recipient } = await setupRecovery(env);
    const secret = "a".repeat(64);
    const { verifier } = await clientAccess(secret);
    await createPrivateChannel(env, auth, {
      access_verifier: verifier, expires_in_seconds: 86400,
      recovery_envelope: await seal(recipient, secret),
    }, "https://ownerz.naiamstudio.com");
    const status = await getChannelRecoveryKey(env, auth);
    expect(status).toMatchObject({ registered: true, envelopes_saved: 1 });
    const next = await generateVaultRecipient();
    await expect(registerChannelRecoveryKey(env, auth, {
      alg: CHANNEL_RECOVERY_ALG,
      public_key: next.ml_kem_768_public_key,
      fingerprint: await vaultFingerprint({ ml_kem_768_public_key: next.ml_kem_768_public_key }),
      wrapped_private_key: { v: 1, alg: CHANNEL_RECOVERY_KEY_WRAP_ALG, iv: "AAAA", ciphertext: "AAAA" },
    })).rejects.toThrowError(/confirm_rotate/);
    expect(await deleteChannelRecoveryKey(env, auth))
      .toMatchObject({ deleted: true, envelopes_deleted: 1 });
    expect(await getChannelRecoveryKey(env, auth)).toMatchObject({ registered: false });
  });

  it("web surfaces carry wallet recovery, not browser-only access", () => {
    const chats = chatsPage("https://ownerz.naiamstudio.com");
    expect(chats).toContain("Wallet recovery");
    expect(chats).toContain("Open with wallet");
    expect(chats).toContain("OwnerzChannelRecovery");
    expect(chats).not.toContain("saved only in this browser for this account, so Private chats can open it");
    const page = channelPage("chan_test");
    expect(page).toContain("Recover with wallet");
    expect(page).toContain("Save wallet recovery");
    expect(page).toContain("OwnerzChannelRecovery");
    // Inline scripts must parse (a bad escape once broke /app).
    for (const html of [chats, page]) {
      const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
      expect(scripts.length).toBeGreaterThan(0);
      for (const script of scripts) expect(() => new Function(script)).not.toThrow();
    }
  });
});
