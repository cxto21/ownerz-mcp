import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  createPrivateChannel, joinPrivateChannel, listChannelMessages, postChannelMessage,
} from "../src/private-channels";
import {
  acceptChannelMemberInvite, createChannelMemberInvite, decideChannelMemberClaim,
  displayNameKey, enableChannelMemberAccess, enterChannelAsMember,
  listChannelApprovalQueue, listChannelMembers, revokeChannelMember,
  revokeChannelMemberInvite,
} from "../src/channel-member-access";
import {
  decryptVaultSecret, encryptVaultSecret, generateVaultRecipient, vaultFingerprint,
} from "../src/secret-vault-crypto";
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
    for (const s of statements) results.push(await s.run());
    return results;
  }
}
function authFor(accountId: string, walletChar: string, network?: AuthContext["network"]): AuthContext {
  return {
    accountId, apiKeyId: `key_${accountId}`, walletAddress: `0x${walletChar.repeat(64)}`,
    scopes: ["tools:run", "balance:read", "topup:create"],
    spendingCapCredits: 10000, authMethod: "api_key", network,
  };
}
const owner = authFor("acct_owner", "a");
const alice = authFor("acct_alice", "b");
const bob = authFor("acct_bob", "c");
const reader = authFor("acct_reader", "d");

async function sha512Hex(text: string) {
  const d = await crypto.subtle.digest("SHA-512", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function makeEnv() {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const m of [
    "0001_init.sql", "0032_account_balances_by_network.sql",
    "0033_ledger_jobs_receipts_by_network.sql", "0035_payment_intents_by_network.sql",
    "0005_security_ops.sql", "0011_payment_links.sql", "0012_payment_link_fixed_amount.sql",
    "0052_marketplace_accepted_assets.sql", "0016_private_channels.sql",
    "0017_private_channel_files_payments.sql", "0018_private_channel_feature_config.sql",
    "0007_private_strk20_topups.sql", "0019_private_channel_threads_ephemeral.sql",
    "0021_usernames.sql", "0022_username_pqc.sql", "0027_channel_username_identity.sql",
    "0028_channel_token_gate.sql", "0030_channel_gate_token.sql", "0013_soulbound_badges.sql",
    "0020_paid_file_unlocks.sql", "0029_privacy_bridge_intents.sql",
    "0036_objects_by_network.sql", "0055_channel_key_recovery.sql",
    "0062_secret_storage.sql", "0063_channel_member_access.sql",
  ]) db.exec(readFileSync(join(root, "migrations", m), "utf8"));
  db.exec("ALTER TABLE payment_intents ADD COLUMN payer_address TEXT");
  const ts = Math.floor(Date.now() / 1000);
  const recipients = new Map<string, Awaited<ReturnType<typeof generateVaultRecipient>>>();
  for (const auth of [owner, alice, bob, reader]) {
    db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, 1000, 0, 0, ?)")
      .run(auth.accountId, auth.walletAddress, ts);
    db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at)
                VALUES (?, ?, ?, 'ownerz_abcd', ?, 10000, 0, ?, ?)`)
      .run(auth.apiKeyId, auth.accountId, 'hash_' + auth.accountId, JSON.stringify(auth.scopes), ts + 30 * 86400, ts);
    const recipient = await generateVaultRecipient();
    recipients.set(auth.accountId, recipient);
    db.prepare(`INSERT INTO account_channel_recovery_keys
      (account_id, network, alg, public_key, wrapped_private_key, fingerprint, created_at, updated_at)
      VALUES (?, 'starknet-sepolia', 'ownerz.secret.v1.ml-kem-768+aes-256-gcm+hkdf-sha512', ?, '{}', ?, ?, ?)`)
      .run(auth.accountId, recipient.ml_kem_768_public_key,
        await vaultFingerprint({ ml_kem_768_public_key: recipient.ml_kem_768_public_key }), ts, ts);
  }
  return { env: { DB: new FakeD1(db) } as unknown as Env, db, ts, recipients };
}
async function sealEpoch(
  recipients: Map<string, Awaited<ReturnType<typeof generateVaultRecipient>>>,
  accountId: string, secret: string, channelId: string, epoch: number,
) {
  const r = recipients.get(accountId)!;
  return encryptVaultSecret(
    { kind: "ownerz_channel_epoch_v1", channel_id: channelId, epoch, secret },
    { ml_kem_768_public_key: r.ml_kem_768_public_key }, "pqc");
}
async function sealForPublicKey(publicKey: string, secret: string, channelId: string, epoch: number) {
  return encryptVaultSecret(
    { kind: "ownerz_channel_epoch_v1", channel_id: channelId, epoch, secret },
    { ml_kem_768_public_key: publicKey }, "pqc");
}
async function messageCrypto(secret: string, channelId: string) {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey("raw", enc.encode(secret), "HKDF", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-512", salt: enc.encode(channelId), info: enc.encode("ownerz-channel-aes256gcm-v2") },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  return {
    async encrypt(value: unknown) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(value)));
      return { ciphertext: Buffer.from(data).toString("base64"), iv: Buffer.from(iv).toString("base64") };
    },
  };
}

describe("per-member revocable channel access", () => {
  it("one room link claim -> approval queue -> personal entry; alias anti-spoof; revoke rotates", async () => {
    const { env, db, recipients } = await makeEnv();
    const legacySecret = "ab".repeat(32);
    const accessToken = await sha512Hex("ownerz-channel-access-v2:" + legacySecret);
    const created = await createPrivateChannel(env, owner, {
      access_verifier: await sha512Hex(accessToken), expires_in_seconds: 86400, max_members: 10,
    }, "https://ownerz.example") as any;
    const channelId = created.channel_id;
    // Legacy bearer works before enabling personal access.
    const guest = await joinPrivateChannel(env, channelId, { access_token: accessToken }, "https://ownerz.example") as any;
    expect(guest.access_label).toContain("not revocable per person");

    const epoch1 = "epoch-secret-one-0123456789abcdef";
    const enabled = await enableChannelMemberAccess(env, owner, channelId, {
      access_mode: "member",
      owner_epoch_envelope: await sealEpoch(recipients, owner.accountId, epoch1, channelId, 1),
    }) as any;
    expect(enabled.current_epoch).toBe(1);
    expect(enabled.credits_charged).toBeGreaterThan(0);
    // Bearer link now blocked server-side.
    await expect(joinPrivateChannel(env, channelId, { access_token: accessToken }, "https://ownerz.example"))
      .rejects.toMatchObject({ code: "channel_access_denied" });

    // ONE room invite for everyone, approval default.
    const invite = await createChannelMemberInvite(env, owner, channelId, {
      kind: "room", role: "member", max_claims: 10, approval_mode: "approval",
    }, "https://ownerz.example") as any;
    expect(invite.invite_url).toContain("#invite=");
    expect(invite.share.qr_svg).toContain("<svg");
    const credential = invite.invite_url.split("#invite=")[1];
    // Credential stored hashed only.
    expect(JSON.stringify(db.prepare("SELECT * FROM private_channel_member_invites").all()))
      .not.toContain(credential);

    // Alice claims anonymous alias: unverified, pending approval.
    const claim = await acceptChannelMemberInvite(env, alice, channelId, {
      credential, identity_mode: "anonymous_alias", display_name: "Alice",
    }) as any;
    expect(claim.member.status).toBe("pending_approval");
    expect(claim.member.identity_label).toContain("unverified");
    // Names may repeat/confuse: Bob's confusable alias is allowed and
    // reaches the owner with a similar-name warning, not a hard block.
    // Identity beside the name (fingerprint/unverified) distinguishes.
    const bobClaim = await acceptChannelMemberInvite(env, bob, channelId, {
      credential, identity_mode: "anonymous_alias", display_name: "A1ice",
    }) as any;
    expect(bobClaim.member.status).toBe("pending_approval");
    expect(bobClaim.similar_name_warnings.length).toBeGreaterThan(0);
    expect(displayNameKey("A1ice")).toBe(displayNameKey("Alice"));
    // Hard blocks only: @handle shape and reserved owner/admin labels.
    await expect(acceptChannelMemberInvite(env, reader, channelId, {
      credential, identity_mode: "anonymous_alias", display_name: "@alice",
    })).rejects.toMatchObject({ code: "invalid_display_name" });
    await expect(acceptChannelMemberInvite(env, reader, channelId, {
      credential, identity_mode: "anonymous_alias", display_name: "Admin",
    })).rejects.toMatchObject({ code: "invalid_display_name" });
    // Pending cannot enter.
    await expect(enterChannelAsMember(env, alice, channelId, "https://ownerz.example"))
      .rejects.toMatchObject({ code: "channel_access_denied" });

    const queue = await listChannelApprovalQueue(env, owner, channelId) as any;
    expect(queue.queue).toHaveLength(2);
    expect(queue.queue[0].approve_hint).toContain("unverified");

    // Approve Alice with locked name + epoch wrap in one call.
    const membersBefore = await listChannelMembers(env, owner, channelId) as any;
    const aliceRow = membersBefore.members.find((m: any) => m.account_id === alice.accountId);
    const decided = await decideChannelMemberClaim(env, owner, channelId, aliceRow.member_id, {
      decision: "approve", display_name: "Alice", lock_display_name: true,
      wrapped_epoch_envelope: await sealForPublicKey(aliceRow.public_key, epoch1, channelId, 1),
    }) as any;
    expect(decided.member.status).toBe("active");
    expect(decided.member.display_name_locked).toBe(true);

    // Alice enters with wallet, unwraps only with her key.
    const entered = await enterChannelAsMember(env, alice, channelId, "https://ownerz.example") as any;
    const wrap = entered.epoch_wraps.find((w: any) => w.epoch === 1);
    const plain = await decryptVaultSecret(wrap.envelope, recipients.get(alice.accountId)!);
    expect(plain.secret).toBe(epoch1);
    await expect(decryptVaultSecret(wrap.envelope, recipients.get(bob.accountId)!)).rejects.toBeTruthy();

    // Message stamped from ACL credential, alias spoof ignored.
    const crypto1 = await messageCrypto(epoch1, channelId);
    const sealed = await crypto1.encrypt({ alias: "Owner", text: "hello room" });
    const posted = await postChannelMessage(env, channelId, {
      access_mode: "member", epoch: 1, member_id: entered.member_id,
      member_token: entered.member_token, ...sealed,
    }, alice) as any;
    expect(posted.identity.display_name).toBe("Alice");
    expect(posted.identity.unverified).toBe(true);
    const listed = await listChannelMessages(env, channelId, {
      access_mode: "member", member_id: entered.member_id, member_token: entered.member_token,
    }, "https://ownerz.example", alice) as any;
    expect(listed.messages[0].sender_display_name).toBe("Alice");
    expect(listed.messages[0].sender_identity_label).toContain("unverified");
    expect(listed.messages[0].epoch).toBe(1);

    // Wrong wallet cannot use Alice seat.
    await expect(listChannelMessages(env, channelId, {
      access_mode: "member", member_id: entered.member_id, member_token: entered.member_token,
    }, "https://ownerz.example", bob)).rejects.toMatchObject({ code: "channel_access_denied" });

    // Revoke Alice + rotate epoch to remaining actives (owner only here).
    const membersNow = await listChannelMembers(env, owner, channelId) as any;
    const ownerRow = membersNow.members.find((m: any) => m.account_id === owner.accountId);
    const epoch2 = "epoch-secret-two-0123456789abcdef";
    const revoked = await revokeChannelMember(env, owner, channelId, aliceRow.member_id, {
      rotation_wraps: [{
        member_id: ownerRow.member_id,
        wrapped_epoch_envelope: await sealForPublicKey(ownerRow.public_key, epoch2, channelId, 2),
      }],
    }) as any;
    expect(revoked.current_epoch).toBe(2);
    expect(revoked.epoch_rotation_pending).toBe(false);
    expect(revoked.honest_limit).toContain("cannot erase");
    await expect(enterChannelAsMember(env, alice, channelId, "https://ownerz.example"))
      .rejects.toMatchObject({ code: "channel_access_denied" });
    expect(db.prepare("SELECT COUNT(*) AS n FROM private_channel_epoch_wraps WHERE acl_member_id = ?")
      .get(aliceRow.member_id)).toMatchObject({ n: 0 });
    // Owner enters epoch 2; Alice old epoch cannot be fetched.
    const ownerEntered = await enterChannelAsMember(env, owner, channelId, "https://ownerz.example") as any;
    expect(ownerEntered.current_epoch).toBe(2);
    expect(ownerEntered.epoch_wraps.some((w: any) => w.epoch === 2)).toBe(true);

    // Revoke invite stops new claims.
    await revokeChannelMemberInvite(env, owner, channelId, invite.invite_id);
    await expect(acceptChannelMemberInvite(env, reader, channelId, {
      credential, identity_mode: "wallet_pseudonym",
    })).rejects.toMatchObject({ code: "invite_invalid" });
  });

  it("read-only role, replay cap, wrong network, plaintext envelope rejected", async () => {
    const { env, recipients } = await makeEnv();
    const secret = "cd".repeat(32);
    const accessToken = await sha512Hex("ownerz-channel-access-v2:" + secret);
    const created = await createPrivateChannel(env, owner, {
      access_verifier: await sha512Hex(accessToken), expires_in_seconds: 86400, max_members: 10,
    }, "https://ownerz.example") as any;
    const channelId = created.channel_id;
    const epoch1 = "epoch-readonly-0123456789abcdef00";
    await enableChannelMemberAccess(env, owner, channelId, {
      access_mode: "mixed",
      owner_epoch_envelope: await sealEpoch(recipients, owner.accountId, epoch1, channelId, 1),
    });
    // Plaintext epoch envelope refused.
    await expect(enableChannelMemberAccess(env, owner, channelId, {
      access_mode: "member", owner_epoch_envelope: { secret: epoch1 },
    })).rejects.toBeTruthy();

    const invite = await createChannelMemberInvite(env, owner, channelId, {
      kind: "room", role: "read_only", max_claims: 1,
    }, "https://ownerz.example") as any;
    const credential = invite.invite_url.split("#invite=")[1];
    const claim = await acceptChannelMemberInvite(env, reader, channelId, {
      credential, identity_mode: "wallet_pseudonym",
    }) as any;
    // Replay: cap reached for next claimant.
    await expect(acceptChannelMemberInvite(env, bob, channelId, {
      credential, identity_mode: "wallet_pseudonym",
    })).rejects.toMatchObject({ code: "invite_invalid" });
    // Wrong network claim rejected.
    const invite2 = await createChannelMemberInvite(env, owner, channelId, {
      kind: "room", role: "member", max_claims: 5,
    }, "https://ownerz.example") as any;
    const mainnetBob = authFor(bob.accountId, "c", "starknet-mainnet");
    await expect(acceptChannelMemberInvite(env, mainnetBob, channelId, {
      credential: invite2.invite_url.split("#invite=")[1], identity_mode: "wallet_pseudonym",
    })).rejects.toBeTruthy();

    const members = await listChannelMembers(env, owner, channelId) as any;
    const readerRow = members.members.find((m: any) => m.account_id === reader.accountId);
    await decideChannelMemberClaim(env, owner, channelId, readerRow.member_id, {
      decision: "approve",
      wrapped_epoch_envelope: await sealForPublicKey(readerRow.public_key, epoch1, channelId, 1),
    });
    expect(claim.member.role).toBe("read_only");
    const entered = await enterChannelAsMember(env, reader, channelId, "https://ownerz.example") as any;
    const crypto1 = await messageCrypto(epoch1, channelId);
    const sealed = await crypto1.encrypt({ text: "cannot post" });
    await expect(postChannelMessage(env, channelId, {
      access_mode: "member", epoch: 1, member_id: entered.member_id,
      member_token: entered.member_token, ...sealed,
    }, reader)).rejects.toMatchObject({ code: "channel_read_only" });
    const listed = await listChannelMessages(env, channelId, {
      access_mode: "member", member_id: entered.member_id, member_token: entered.member_token,
    }, "https://ownerz.example", reader) as any;
    expect(listed.access_mode).toBe("mixed");
  });
});
