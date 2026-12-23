import { describe, expect, it } from "vitest";
import {
  channelGateChallenge, channelIdentityChallenge, createPrivateChannel,
  gateThresholdAtomic, joinPrivateChannel, listChannelMessages,
  normalizeGateToken, parseChannelGate, postChannelMessage,
  verifyChannelGate, verifyChannelIdentity,
} from "../src/private-channels";
import type { AuthContext, Env } from "../src/types";

// Negative vectors from the Starknet L1 PQC best-practices review,
// backlog E (channels): constant-time verifier/token/hash compares,
// bounded token/id/signature/challenge inputs validated before DB or
// crypto work, and challenge issuance caps. Legitimate sizes are
// unchanged: access tokens 64/128 hex, member tokens 64 hex,
// ciphertext cap 12,000 chars, ML-DSA-44 signatures 3,228 base64 chars.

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
function makeEnv(balance = 500) {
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
async function sha512Hex(text: string) {
  const digest = await crypto.subtle.digest("SHA-512", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function makeChannel(env: Env, extra: Record<string, unknown> = {}) {
  const accessToken = await sha512Hex("ownerz-channel-access-v2:test-secret");
  const verifier = await sha512Hex(accessToken);
  const created = await createPrivateChannel(env, auth, {
    access_verifier: verifier, expires_in_seconds: 86400, max_members: 5, ...extra,
  }, "https://ownerz.example") as any;
  const joined = await joinPrivateChannel(env, created.channel_id, { access_token: accessToken }, "https://ownerz.example") as any;
  const member = {
    access_token: accessToken, member_id: joined.member_id, member_token: joined.member_token,
  };
  return { accessToken, verifier, created, joined, member };
}

describe("channel gate input bounds", () => {
  it("rejects oversized threshold text before BigInt parsing, keeps legit max", () => {
    expect(gateThresholdAtomic("STRK", "10000000")).toBe(10_000_000n * 10n ** 18n);
    expect(gateThresholdAtomic("USDC", "0.000001")).toBe(1n);
    expect(() => gateThresholdAtomic("STRK", "9".repeat(10_000))).toThrowError(/token_gate_threshold/);
    expect(() => gateThresholdAtomic("STRK", ["1"])).toThrowError(/token_gate_threshold/);
    expect(() => normalizeGateToken("S".repeat(10_000))).toThrowError(/token_gate_token/);
    expect(() => parseChannelGate({ token_gate_mode: "x".repeat(10_000) }))
      .toThrowError(/token_gate_mode/);
    expect(() => parseChannelGate({
      token_gate_mode: "read_write", token_gate_token: "STRK",
      token_gate_threshold: "9".repeat(10_000),
    })).toThrowError(/token_gate_threshold/);
  });
});

describe("channel creation bounds", () => {
  it("rejects oversized verifier, non-string name ciphertext, oversized idempotency key without charging", async () => {
    const { env, db } = makeEnv();
    const verifier = await sha512Hex("x");
    await expect(createPrivateChannel(env, auth, {
      access_verifier: "a".repeat(10_000), expires_in_seconds: 86400,
    }, "https://ownerz.example")).rejects.toMatchObject({ code: "invalid_input" });
    await expect(createPrivateChannel(env, auth, {
      access_verifier: verifier, expires_in_seconds: 86400,
      name_ciphertext: ["AAAA"], name_iv: "AAAA",
    }, "https://ownerz.example")).rejects.toMatchObject({ code: "invalid_input" });
    await expect(createPrivateChannel(env, auth, {
      access_verifier: verifier, expires_in_seconds: 86400,
      idempotency_key: "k".repeat(129),
    }, "https://ownerz.example")).rejects.toMatchObject({ code: "invalid_input" });
    const balance = db.prepare("SELECT balance_credits FROM accounts WHERE id = 'acct_1'").get() as any;
    expect(Number(balance.balance_credits)).toBe(500);
    // A 128-char idempotency key is still accepted.
    const created = await createPrivateChannel(env, auth, {
      access_verifier: verifier, expires_in_seconds: 86400,
      idempotency_key: "k".repeat(128),
    }, "https://ownerz.example") as any;
    expect(created.channel_id).toBeTruthy();
  });
});

describe("access/member token bounds and constant-time compares", () => {
  it("rejects oversized and non-string tokens, wrong same-length tokens, tampered config hash", async () => {
    const { env, db } = makeEnv();
    const { accessToken, created, member } = await makeChannel(env);
    await expect(joinPrivateChannel(env, created.channel_id, {
      access_token: "a".repeat(257),
    }, "https://ownerz.example")).rejects.toMatchObject({ code: "channel_access_denied" });
    await expect(joinPrivateChannel(env, created.channel_id, {
      access_token: [accessToken],
    }, "https://ownerz.example")).rejects.toMatchObject({ code: "channel_access_denied" });
    await expect(joinPrivateChannel(env, "chan_" + "a".repeat(200), {
      access_token: accessToken,
    }, "https://ownerz.example")).rejects.toMatchObject({ code: "channel_not_found" });
    // Wrong token of exactly the legitimate length (constant-time path).
    const wrong = (accessToken[0] === "0" ? "1" : "0") + accessToken.slice(1);
    await expect(joinPrivateChannel(env, created.channel_id, { access_token: wrong }, "https://ownerz.example"))
      .rejects.toMatchObject({ code: "channel_access_denied" });
    // Oversized / wrong member tokens.
    const sealed = { ciphertext: "AAAA", iv: "AAAA" };
    await expect(postChannelMessage(env, created.channel_id, {
      ...member, member_token: "b".repeat(129), ...sealed,
    })).rejects.toMatchObject({ code: "channel_access_denied" });
    await expect(postChannelMessage(env, created.channel_id, {
      ...member, member_id: "m".repeat(129), ...sealed,
    })).rejects.toMatchObject({ code: "channel_access_denied" });
    const wrongMember = (member.member_token[0] === "0" ? "1" : "0") + member.member_token.slice(1);
    await expect(postChannelMessage(env, created.channel_id, {
      ...member, member_token: wrongMember, ...sealed,
    })).rejects.toMatchObject({ code: "channel_access_denied" });
    // Tampered stored config hash of the correct length is rejected.
    db.prepare("UPDATE private_channels SET config_hash = ? WHERE id = ?")
      .run("f".repeat(128), created.channel_id);
    await expect(listChannelMessages(env, created.channel_id, member, "https://ownerz.example"))
      .rejects.toMatchObject({ code: "channel_config_tampered" });
  });

  it("validates ciphertext and parent/thread ids before auth DB work, keeps the 16,000-char cap", async () => {
    const { env } = makeEnv();
    const { created, member } = await makeChannel(env);
    // Oversized ciphertext wins over a bad access token: bounds first.
    await expect(postChannelMessage(env, created.channel_id, {
      access_token: "wrong", member_id: "x", member_token: "y",
      ciphertext: "A".repeat(16_001), iv: "AAAA",
    })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(postChannelMessage(env, created.channel_id, {
      ...member, ciphertext: "AAAA", iv: "AAAA", parent_message_id: "p".repeat(129),
    })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(listChannelMessages(env, created.channel_id, {
      ...member, thread_parent_id: "p".repeat(129),
    }, "https://ownerz.example")).rejects.toMatchObject({ code: "invalid_input" });
    // Boundary: exactly 16,000 ciphertext chars still posts, and
    // non-finite cursors do not throw or bind NaN/Infinity.
    const posted = await postChannelMessage(env, created.channel_id, {
      ...member, ciphertext: "A".repeat(16_000), iv: "AAAA",
    }) as any;
    expect(posted.message_id).toBeTruthy();
    const listed = await listChannelMessages(env, created.channel_id, {
      ...member, after: "not-a-number",
    }, "https://ownerz.example") as any;
    expect(listed.messages).toHaveLength(1);
    const future = await listChannelMessages(env, created.channel_id, {
      ...member, after: Infinity,
    }, "https://ownerz.example") as any;
    expect(future.messages).toHaveLength(0);
  });
});

describe("identity challenge bounds and issuance cap", () => {
  it("caps challenges per seat and rejects oversized username/signature/challenge id", async () => {
    const { env, db, ts } = makeEnv();
    const { created, member } = await makeChannel(env);
    db.prepare(`INSERT INTO usernames (username, account_id, public_key_jwk, pqc_public_key_spki, display_name, payout_address, status, credits_charged, idempotency_key, created_at, updated_at)
                VALUES (?, ?, ?, NULL, NULL, NULL, 'active', 500, NULL, ?, ?)`)
      .run("boundedfox", "acct_other", JSON.stringify({ kty: "EC", crv: "P-256", x: "x", y: "y" }), ts, ts);
    await expect(channelIdentityChallenge(env, created.channel_id, {
      ...member, username: "a".repeat(10_000),
    })).rejects.toMatchObject({ code: "invalid_username" });
    for (let i = 0; i < 10; i++) {
      const challenge = await channelIdentityChallenge(env, created.channel_id, {
        ...member, username: "boundedfox",
      }) as any;
      expect(challenge.challenge_id).toBeTruthy();
    }
    await expect(channelIdentityChallenge(env, created.channel_id, {
      ...member, username: "boundedfox",
    })).rejects.toMatchObject({ code: "rate_limited", status: 429 });
    await expect(verifyChannelIdentity(env, created.channel_id, {
      ...member, username: "boundedfox", challenge_id: "c".repeat(129),
      signature_base64: "AAAA",
    })).rejects.toMatchObject({ code: "challenge_expired" });
    await expect(verifyChannelIdentity(env, created.channel_id, {
      ...member, username: "boundedfox", challenge_id: "cichal_x",
      signature_base64: "A".repeat(513),
    })).rejects.toMatchObject({ code: "invalid_signature" });
    await expect(verifyChannelIdentity(env, created.channel_id, {
      ...member, username: "boundedfox", challenge_id: "cichal_x",
      signature_base64: "AAAA", pqc_signature_base64: "A".repeat(8_193),
    })).rejects.toMatchObject({ code: "invalid_pqc_signature" });
  });
});

describe("gate challenge bounds and issuance cap", () => {
  it("caps gate challenges per seat and bounds wallet/challenge/tx inputs", async () => {
    const { env } = makeEnv();
    const { created, member } = await makeChannel(env, {
      token_gate_mode: "read_write", token_gate_token: "STRK",
      token_gate_threshold: "1", token_gate_recheck_seconds: 3600,
    });
    await expect(channelGateChallenge(env, created.channel_id, {
      ...member, wallet_address: "0x" + "a".repeat(10_000),
    })).rejects.toMatchObject({ code: "invalid_input" });
    for (let i = 0; i < 10; i++) {
      const challenge = await channelGateChallenge(env, created.channel_id, member) as any;
      expect(challenge.challenge_id).toBeTruthy();
    }
    await expect(channelGateChallenge(env, created.channel_id, member))
      .rejects.toMatchObject({ code: "rate_limited", status: 429 });
    // With an anonymizer configured, verify bounds run before DB/RPC.
    (env as any).TOKEN_GATE_ANONYMIZER_STRK_ADDRESS = `0x${"1".repeat(64)}`;
    await expect(verifyChannelGate(env, created.channel_id, {
      ...member, challenge_id: "c".repeat(129), tx_hash: "0x123",
    })).rejects.toMatchObject({ code: "challenge_expired" });
    await expect(verifyChannelGate(env, created.channel_id, {
      ...member, challenge_id: "gatechal_x", tx_hash: "0x" + "a".repeat(65),
    })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(verifyChannelGate(env, created.channel_id, {
      ...member, challenge_id: "gatechal_x", tx_hash: ["0x123"],
    })).rejects.toMatchObject({ code: "invalid_input" });
  });
});
