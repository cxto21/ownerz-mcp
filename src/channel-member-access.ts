// Per-member revocable private-channel access.
//
// Recommendation implemented (owner question 2026-12-24): wallet-bound
// personal ACL is the access credential; soulbound is optional public
// proof/entitlement only, never the key. Legacy bearer links remain an
// explicit shared mode. In member/mixed mode the room epoch key is
// generated client-side and wrapped individually to each active
// member's registered ML-KEM-768 recovery public key
// (ML-KEM-768 + AES-256-GCM + HKDF-SHA-512). Ownerz stores ACL
// metadata + ciphertext envelopes only: no epoch key, no invite
// credential (SHA-512 hash only), no wallet signature.
//
// Revocation is immediate at the ACL/seat layer and deletes the
// member's wraps. Future content needs a rotated epoch: revoke either
// carries client-wrapped new-epoch envelopes for every remaining
// active member in the same call, or sets epoch_rotation_pending and
// writes stay blocked until an owner/admin completes rotation.
// Honest limit: revocation cannot erase plaintext or an old epoch key
// a member already retained; it protects future epochs only.
//
// Layers: envelope PQC ML-KEM-768; wallet session/signature classical
// Starknet; TLS hybrid X25519MLKEM768 where negotiated. Not full PQC.
import { randomToken, sha512Hex, timingSafeEqual } from "./crypto";
import { availableCredits, debitCredits, refundCredits } from "./core";
import { assertObjectNetwork, authNetwork } from "./network";
import {
  recoveryStorageCredits, validateRecoveryEnvelope,
  type ValidatedRecoveryEnvelope,
} from "./channel-key-recovery";
import { OwnerzError, type AuthContext, type Env } from "./types";
import { activeUsernameRow, normalizeUsername, verifyUsernameProof } from "./usernames";
import { qrSvg } from "./payment-links";

export const CHANNEL_MEMBER_ACCESS_NOTE =
  "Personal access: entry requires your wallet session plus an active per-member ACL; the room epoch key is wrapped individually to your ML-KEM-768 recovery key and unwrapped only in your browser. Revoking a member blocks entry immediately, deletes their wraps, and rotates the epoch for future messages/files. It cannot erase plaintext or an old epoch key already retained. A soulbound badge is optional public proof only, never the access credential, and linking it publicly ties that wallet to this room. The legacy #k= link is a shared bearer key: anyone with it can enter and it cannot revoke one person.";
export const CHANNEL_MEMBER_ROLES = ["owner", "admin", "member", "read_only"] as const;
export const CHANNEL_IDENTITY_MODES = ["anonymous_alias", "wallet_pseudonym", "verified_username"] as const;
export type ChannelIdentityMode = typeof CHANNEL_IDENTITY_MODES[number];
export const CHANNEL_IDENTITY_NOTE =
  "Identity modes: anonymous alias is explicitly unverified; wallet pseudonym is a stable member fingerprint/short ID bound to the wallet account; verified @username requires the registered username proof (ML-DSA-44 too for dual credentials). Display names may repeat: identity is the credential, fingerprint, or verified @username shown beside the name. Only impersonating a verified @username or owner/admin reserved labels is blocked; similar names warn at approval. The owner can assign/lock a name optionally, and every message is server-stamped from the member credential.";
export type ChannelMemberRole = typeof CHANNEL_MEMBER_ROLES[number];
const MAX_MEMBERS = 50;
const MAX_INVITES_ACTIVE = 50;
const MAX_AUDIT = 200;
const now = () => Math.floor(Date.now() / 1000);
const id = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;

function bounded(value: unknown, max: number): string {
  return typeof value === "string" && value.length <= max ? value : "";
}
function parseRole(value: unknown, allowOwner = false): ChannelMemberRole {
  const role = typeof value === "string" ? value : "member";
  if (!CHANNEL_MEMBER_ROLES.includes(role as never) || (role === "owner" && !allowOwner)) {
    throw new OwnerzError("invalid_input", "role must be admin, member, or read_only");
  }
  return role as ChannelMemberRole;
}
async function tablesReady(env: Env): Promise<boolean> {
  try {
    const row = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('private_channel_acl_members','private_channel_member_invites','private_channel_epoch_wraps','private_channel_access_audit')",
    ).first<Record<string, unknown>>();
    return Number(row?.n ?? 0) === 4;
  } catch { return false; }
}
async function requireTables(env: Env) {
  if (!await tablesReady(env)) {
    throw new OwnerzError("member_access_unavailable",
      "Per-member channel access is not migrated yet on this deployment; no credits were charged. Legacy links keep working.", 503);
  }
}
async function channelRow(env: Env, channelId: string) {
  if (!bounded(channelId, 128)) throw new OwnerzError("channel_not_found", "Private channel not found", 404);
  const row = await env.DB.prepare("SELECT * FROM private_channels WHERE id = ?")
    .bind(channelId).first<Record<string, unknown>>();
  if (!row) throw new OwnerzError("channel_not_found", "Private channel not found (it may have expired and been deleted)", 404);
  if (Number(row.expires_at) <= now()) throw new OwnerzError("channel_expired", "This private channel expired; its ciphertext was deleted", 410);
  return row;
}
async function aclFor(env: Env, channelId: string, accountId: string) {
  return env.DB.prepare(
    "SELECT * FROM private_channel_acl_members WHERE channel_id = ? AND account_id = ?",
  ).bind(channelId, accountId).first<Record<string, unknown>>();
}
function isChannelOwner(row: Record<string, unknown>, auth: AuthContext) {
  return String(row.account_id) === auth.accountId;
}
async function requireManager(env: Env, row: Record<string, unknown>, auth: AuthContext) {
  assertObjectNetwork(row, auth);
  if (isChannelOwner(row, auth)) return { role: "owner" as ChannelMemberRole, acl: await aclFor(env, String(row.id), auth.accountId) };
  const acl = await aclFor(env, String(row.id), auth.accountId);
  if (!acl || acl.status !== "active" || !["owner", "admin"].includes(String(acl.role))
    || (acl.expires_at && Number(acl.expires_at) <= now())) {
    throw new OwnerzError("channel_access_denied", "Only the channel owner or an active admin can manage member access", 403);
  }
  return { role: String(acl.role) as ChannelMemberRole, acl };
}
async function audit(env: Env, channelId: string, actor: string, action: string,
  target: string | null, metadata: Record<string, unknown> = {}) {
  await env.DB.prepare(
    "INSERT INTO private_channel_access_audit (id, channel_id, actor_account_id, action, target_member_id, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).bind(id("audit"), channelId, actor, action, target, JSON.stringify(metadata).slice(0, 1000), now()).run()
    .catch(() => undefined);
}
async function recoveryKey(env: Env, auth: AuthContext, network: string) {
  const row = await env.DB.prepare(
    "SELECT * FROM account_channel_recovery_keys WHERE account_id = ? AND network = ?",
  ).bind(auth.accountId, network).first<Record<string, unknown>>().catch(() => null);
  if (!row) {
    throw new OwnerzError("recovery_key_not_registered",
      "Register your ML-KEM-768 wallet recovery key first; personal access wraps the room epoch key to it. No credits were charged.", 409);
  }
  return row;
}
function validateWrap(input: unknown, fingerprint: string): ValidatedRecoveryEnvelope {
  const validated = validateRecoveryEnvelope(input);
  if (validated.recipientFingerprint !== fingerprint) {
    throw new OwnerzError("epoch_wrap_key_mismatch",
      "Epoch envelope is sealed to a different ML-KEM-768 key than this member registered; re-wrap it client-side. No credits were charged.", 409);
  }
  return validated;
}
async function charge(env: Env, auth: AuthContext, credits: number, ref: string, ts: number) {
  if (credits <= 0) return;
  await debitCredits(env, auth.accountId, authNetwork(auth), credits, {
    apiKeyId: auth.apiKeyId, timestamp: ts,
    ledger: { kind: "private_channel_member_access", reference: ref, timestamp: ts },
  });
}
async function refund(env: Env, auth: AuthContext, credits: number, ref: string) {
  if (credits <= 0) return;
  await refundCredits(env, auth.accountId, authNetwork(auth), credits, {
    apiKeyId: auth.apiKeyId,
    ledger: { kind: "private_channel_member_access_refund", reference: ref, timestamp: now() },
  }).catch(() => undefined);
}

export function displayNameKey(name: string): string {
  const map: Record<string,string> = {"0":"o","1":"l","3":"e","4":"a","5":"s","7":"t","8":"b","@":"a","$":"s","!":"i","|":"l"};
  return name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .split("").map((c) => map[c] ?? c).join("").replace(/[^a-z0-9]/g, "");
}
function cleanDisplayName(value: unknown): string {
  if (typeof value !== "string") throw new OwnerzError("invalid_display_name", "display_name is required for an anonymous alias");
  const name = value.trim().replace(/\s+/g, " ");
  // Hard blocks only: reserved role labels and @handle shape (that is
  // reserved for verified @username identity). Ordinary names may
  // repeat; similar names only warn at approval.
  if (name.length < 2 || name.length > 32 || /[\u0000-\u001f\u007f<>]/.test(name)
      || name.startsWith("@")
      || ["owner", "admin", "support", "system", "official", "moderator", "ownerz"]
        .includes(displayNameKey(name))) {
    throw new OwnerzError("invalid_display_name", "Display name must be 2-32 characters and cannot impersonate a verified @username or owner/admin reserved labels");
  }
  return name;
}

/** Block exact impersonation of a verified @username or an owner/admin
 *  member's name in this room. Repeats/similar names are allowed and
 *  surface as approval warnings instead. */
async function assertNotImpersonating(
  env: Env, channelId: string, nameKey: string, exceptAccountId = "", exceptId = "",
) {
  const rows = await env.DB.prepare(
    `SELECT id, account_id, role, display_name, display_name_key, username, identity_mode
       FROM private_channel_acl_members
      WHERE channel_id=? AND status NOT IN ('revoked','rejected') LIMIT 50`,
  ).bind(channelId).all<Record<string, unknown>>();
  for (const r of rows.results) {
    if (String(r.id) === exceptId || (exceptAccountId && String(r.account_id) === exceptAccountId)) continue;
    const verifiedKey = r.identity_mode === "verified_username" && r.username
      ? displayNameKey(`@${String(r.username)}`) : null;
    const privileged = r.role === "owner" || r.role === "admin";
    if ((verifiedKey && verifiedKey === nameKey)
        || (privileged && String(r.display_name_key ?? "") === nameKey)) {
      throw new OwnerzError("display_name_impersonation",
        "That name impersonates a verified @username or owner/admin identity in this room; choose another.", 409);
    }
  }
}
function editDistance(a: string, b: string): number {
  const dp = Array.from({length: b.length + 1}, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]; dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j-1] + 1, prev + (a[i-1] === b[j-1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}
async function similarNameWarnings(env: Env, channelId: string, key: string, exceptId = "") {
  const rows = await env.DB.prepare(
    "SELECT id, display_name, display_name_key, identity_mode, status FROM private_channel_acl_members WHERE channel_id=? AND display_name_key IS NOT NULL AND status NOT IN ('revoked','rejected') LIMIT 50",
  ).bind(channelId).all<Record<string, unknown>>();
  return rows.results.filter((r) => String(r.id) !== exceptId)
    .filter((r) => editDistance(key, String(r.display_name_key)) <= 2
      || String(r.display_name_key).startsWith(key) || key.startsWith(String(r.display_name_key)))
    .map((r) => ({ member_id: String(r.id), display_name: String(r.display_name),
      identity_mode: String(r.identity_mode), status: String(r.status),
      warning: "Similar/confusable display name already in this room; verify fingerprint/@username before approving." }));
}
function shortId(fingerprint: string) { return fingerprint.slice(0, 8).toUpperCase(); }
function memberView(row: Record<string, unknown>, includePublicKey = false) {
  return {
    member_id: String(row.id),
    account_id: String(row.account_id),
    role: String(row.role),
    status: row.expires_at && Number(row.expires_at) <= now() && row.status === "active"
      ? "expired" : String(row.status),
    fingerprint: String(row.fingerprint),
    member_short_id: shortId(String(row.fingerprint)),
    identity_mode: String(row.identity_mode ?? "wallet_pseudonym"),
    identity_label: row.identity_mode === "anonymous_alias"
      ? "Anonymous alias · unverified"
      : row.identity_mode === "verified_username"
        ? `@${String(row.username ?? "")}${Number(row.identity_pqc ?? 0) === 1 ? " · verified · ML-DSA-44 PQC-signed" : " · verified"}`
        : `Wallet pseudonym · ${shortId(String(row.fingerprint))}`,
    display_name: row.display_name ? String(row.display_name) : null,
    display_name_locked: Number(row.display_name_locked ?? 0) === 1,
    username: row.username ? `@${String(row.username)}` : null,
    identity_pqc: Number(row.identity_pqc ?? 0) === 1,
    ...(includePublicKey ? { public_key: String(row.public_key) } : {}),
    soulbound_badge_id: row.soulbound_badge_id ? String(row.soulbound_badge_id) : null,
    soulbound_note: row.soulbound_badge_id
      ? "Optional public proof only; not an access credential. It publicly ties this wallet to the room."
      : null,
    joined_at: Number(row.joined_at),
    expires_at: row.expires_at ? Number(row.expires_at) : null,
    revoked_at: row.revoked_at ? Number(row.revoked_at) : null,
    last_seen_at: Number(row.last_seen_at),
  };
}
async function insertWrap(env: Env, channelId: string, memberId: string, epoch: number,
  validated: ValidatedRecoveryEnvelope, credits: number, expiresAt: number) {
  await env.DB.prepare(
    `INSERT INTO private_channel_epoch_wraps
       (channel_id, acl_member_id, epoch, alg, envelope, size_bytes, credits_paid, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(channel_id, acl_member_id, epoch) DO UPDATE SET
       alg=excluded.alg, envelope=excluded.envelope, size_bytes=excluded.size_bytes,
       credits_paid=private_channel_epoch_wraps.credits_paid+excluded.credits_paid,
       expires_at=excluded.expires_at`,
  ).bind(channelId, memberId, epoch, validated.alg, validated.envelopeJson,
    validated.sizeBytes, credits, now(), expiresAt).run();
}

/** Enable member/mixed mode. Owner client generates a fresh epoch key
 *  locally and sends only its own wrapped envelope. For a legacy room
 *  this is a rotation: future content uses the new epoch; disabling
 *  bearer also blocks the shared #k= path server-side. */
export async function enableChannelMemberAccess(
  env: Env, auth: AuthContext, channelId: string, input: Record<string, unknown>,
) {
  await requireTables(env);
  const row = await channelRow(env, channelId);
  assertObjectNetwork(row, auth);
  if (!isChannelOwner(row, auth)) throw new OwnerzError("channel_access_denied", "Only the channel owner can enable personal access", 403);
  const mode = input.access_mode === "mixed" ? "mixed" : "member";
  const key = await recoveryKey(env, auth, authNetwork(auth));
  const validated = validateWrap(input.owner_epoch_envelope, String(key.fingerprint));
  const epoch = Math.max(1, Number(row.current_epoch ?? 0) + (row.access_mode === "bearer" || !row.access_mode ? 0 : 1));
  const remaining = Math.max(1, Number(row.expires_at) - now());
  const credits = recoveryStorageCredits(validated.sizeBytes, remaining);
  const memberId = id("aclmem");
  const ts = now();
  const ref = `${channelId}:${id("op")}`;
  await charge(env, auth, credits, ref, ts);
  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO private_channel_acl_members
           (id, channel_id, account_id, network, role, status, public_key, fingerprint, joined_at, last_seen_at)
         VALUES (?, ?, ?, ?, 'owner', 'active', ?, ?, ?, ?)
         ON CONFLICT(channel_id, account_id) DO UPDATE SET
           role='owner', status='active', public_key=excluded.public_key,
           fingerprint=excluded.fingerprint, revoked_at=NULL, last_seen_at=excluded.last_seen_at`,
      ).bind(memberId, channelId, auth.accountId, authNetwork(auth),
        String(key.public_key), String(key.fingerprint), ts, ts),
      env.DB.prepare(
        "UPDATE private_channels SET access_mode = ?, current_epoch = ?, epoch_rotation_pending = 0 WHERE id = ?",
      ).bind(mode, epoch, channelId),
    ]);
    const ownerAcl = await aclFor(env, channelId, auth.accountId);
    await insertWrap(env, channelId, String(ownerAcl!.id), epoch, validated, credits, Number(row.expires_at));
  } catch (error) { await refund(env, auth, credits, ref); throw error; }
  await audit(env, channelId, auth.accountId, "member_access_enabled", null, { access_mode: mode, epoch });
  return {
    channel_id: channelId, access_mode: mode, current_epoch: epoch,
    credits_charged: credits, balance_credits: await availableCredits(env, auth),
    bearer_link: mode === "mixed"
      ? "Shared bearer link still works and cannot revoke one person."
      : "Shared bearer link is disabled server-side; wallet + ACL entry only.",
    note: CHANNEL_MEMBER_ACCESS_NOTE,
  };
}

export async function createChannelMemberInvite(
  env: Env, auth: AuthContext, channelId: string, input: Record<string, unknown>, origin: string,
) {
  await requireTables(env);
  const row = await channelRow(env, channelId);
  const manager = await requireManager(env, row, auth);
  if (!row.access_mode || row.access_mode === "bearer") {
    throw new OwnerzError("member_access_not_enabled", "Enable personal member access first; legacy bearer rooms have no per-person revocation.", 409);
  }
  const role = parseRole(input.role);
  if (role === "admin" && manager.role !== "owner") {
    throw new OwnerzError("channel_access_denied", "Only the owner can invite an admin", 403);
  }
  // Default UX: ONE room link/QR everyone shares; each guest claims
  // personal revocable access at join. Direct invite (wallet account
  // or @username) is the sensitive-room option.
  const kind = input.kind === "direct" ? "direct" : "room";
  const maxClaimsRaw = input.max_claims ?? input.max_uses ?? (kind === "room" ? 20 : 1);
  const maxUses = Math.floor(Number(maxClaimsRaw));
  if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 50) {
    throw new OwnerzError("invalid_input", "max_claims must be 1-50");
  }
  const approvalMode = input.approval_mode === "auto" ? "auto" : "approval";
  const autoCap = approvalMode === "auto"
    ? Math.min(maxUses, Math.max(1, Math.floor(Number(input.auto_approve_cap ?? maxUses)))) : 0;
  const directUsername = kind === "direct" && input.direct_username
    ? normalizeUsername(input.direct_username) : null;
  const directAccountId = kind === "direct" ? bounded(input.direct_account_id, 128) || null : null;
  if (kind === "direct" && !directUsername && !directAccountId && !input.recipient_fingerprint) {
    throw new OwnerzError("invalid_input", "Direct invite needs direct_username, direct_account_id, or recipient_fingerprint");
  }
  const ttl = Math.floor(Number(input.expires_in_seconds ?? 7 * 86_400));
  if (!Number.isInteger(ttl) || ttl < 300 || ttl > 30 * 86_400) {
    throw new OwnerzError("invalid_input", "expires_in_seconds must be 300 to 2592000");
  }
  const expiresAt = Math.min(now() + ttl, Number(row.expires_at));
  let validated: ValidatedRecoveryEnvelope | null = null;
  let recipientFingerprint: string | null = null;
  if (input.wrapped_epoch_envelope !== undefined && input.wrapped_epoch_envelope !== null) {
    if (kind !== "direct" || maxUses !== 1) throw new OwnerzError("invalid_input", "A pre-wrapped epoch envelope requires a single-claim direct invite");
    recipientFingerprint = bounded(input.recipient_fingerprint, 32).toLowerCase();
    if (!/^[0-9a-f]{32}$/.test(recipientFingerprint)) {
      throw new OwnerzError("invalid_input", "recipient_fingerprint must be the invitee ML-KEM-768 recovery fingerprint");
    }
    validated = validateWrap(input.wrapped_epoch_envelope, recipientFingerprint);
  }
  const active = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM private_channel_member_invites WHERE channel_id = ? AND status='active' AND expires_at > ?",
  ).bind(channelId, now()).first<Record<string, unknown>>();
  if (Number(active?.n ?? 0) >= MAX_INVITES_ACTIVE) throw new OwnerzError("invite_cap_reached", "Active invite cap reached; revoke one first", 429);
  const credits = validated ? recoveryStorageCredits(validated.sizeBytes, Math.max(1, Number(row.expires_at) - now())) : 0;
  const credential = randomToken(32);
  const inviteId = id("cinvite");
  const ts = now();
  await charge(env, auth, credits, inviteId, ts);
  try {
    await env.DB.prepare(
      `INSERT INTO private_channel_member_invites
         (id, channel_id, created_by, role, credential_hash, max_uses, uses, status,
          recipient_fingerprint, kind, approval_mode, auto_approve_cap, direct_account_id,
          direct_username, wrapped_epoch_envelope, envelope_size_bytes, credits_paid, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(inviteId, channelId, auth.accountId, role, await sha512Hex(credential), maxUses,
      recipientFingerprint, kind, approvalMode, autoCap, directAccountId, directUsername,
      validated?.envelopeJson ?? null, validated?.sizeBytes ?? 0,
      credits, ts, expiresAt).run();
  } catch (error) { await refund(env, auth, credits, inviteId); throw error; }
  await audit(env, channelId, auth.accountId, "invite_created", null,
    { invite_id: inviteId, kind, role, max_claims: maxUses, approval_mode: approvalMode });
  const inviteUrl = `${origin}/channel/${channelId}#invite=${credential}`;
  return {
    invite_id: inviteId, channel_id: channelId, kind, role,
    max_claims: maxUses, approval_mode: approvalMode, auto_approve_cap: autoCap,
    expires_at: expiresAt, credits_charged: credits,
    invite_url: inviteUrl, credential_shown_once: true,
    share: { copy_url: inviteUrl, qr_payload: inviteUrl, qr_svg: qrSvg(inviteUrl),
      instruction: kind === "room"
        ? "Share this ONE room link/QR. Each person connects wallet, binds their ML-KEM key, and claims personal revocable access in two taps; you approve from the queue (anonymous aliases always need approval)."
        : "Direct invite for one wallet/@username; share privately." },
    key_delivery: validated
      ? "Epoch key pre-wrapped to the invitee ML-KEM-768 key; active on claim."
      : "After approval, an owner/admin wraps the epoch key to the member (one tap in the queue).",
    note: CHANNEL_IDENTITY_NOTE,
  };
}

export async function revokeChannelMemberInvite(
  env: Env, auth: AuthContext, channelId: string, inviteId: string,
) {
  await requireTables(env);
  const row = await channelRow(env, channelId);
  await requireManager(env, row, auth);
  const result = await env.DB.prepare(
    "UPDATE private_channel_member_invites SET status='revoked', wrapped_epoch_envelope=NULL WHERE id=? AND channel_id=? AND status='active'",
  ).bind(bounded(inviteId, 128), channelId).run();
  await audit(env, channelId, auth.accountId, "invite_revoked", null, { invite_id: inviteId });
  return { invite_id: inviteId, revoked: Boolean(result.meta.changes) };
}

export async function acceptChannelMemberInvite(
  env: Env, auth: AuthContext, channelId: string, input: Record<string, unknown>,
) {
  await requireTables(env);
  const row = await channelRow(env, channelId);
  const network = assertObjectNetwork(row, auth);
  const credential = bounded(input.credential, 256);
  if (!credential) throw new OwnerzError("invite_invalid", "Room invite link is invalid or expired", 403);
  const key = await recoveryKey(env, auth, network);
  const invite = await env.DB.prepare(
    "SELECT * FROM private_channel_member_invites WHERE channel_id=? AND credential_hash=?",
  ).bind(channelId, await sha512Hex(credential)).first<Record<string, unknown>>();
  if (!invite || invite.status !== "active" || Number(invite.expires_at) <= now()
    || Number(invite.uses) >= Number(invite.max_uses)) {
    throw new OwnerzError("invite_invalid", "Room invite is invalid, expired, revoked, or its claim cap is reached", 403);
  }
  if (invite.direct_account_id && String(invite.direct_account_id) !== auth.accountId) {
    throw new OwnerzError("invite_wrong_wallet", "This direct invite is for a different wallet account", 403);
  }
  if (invite.recipient_fingerprint && String(invite.recipient_fingerprint) !== String(key.fingerprint)) {
    throw new OwnerzError("invite_wrong_wallet",
      "This direct invite was wrapped to a different ML-KEM-768 recovery key. Sign in with the invited wallet/account.", 403);
  }
  const existing = await aclFor(env, channelId, auth.accountId);
  if (existing?.status === "active" || existing?.status === "pending_key"
      || existing?.status === "pending_approval") {
    return { channel_id: channelId, member: memberView(existing), already_claimed: true,
      note: CHANNEL_IDENTITY_NOTE };
  }
  // Identity choice at claim. Anonymous alias is unverified and
  // always owner-approved. Wallet pseudonym is stable fingerprint.
  // Verified @username starts pending proof (challenge bound to the
  // new member id), then may auto-approve if owner chose that.
  const modeRaw = typeof input.identity_mode === "string" ? input.identity_mode : "wallet_pseudonym";
  if (!CHANNEL_IDENTITY_MODES.includes(modeRaw as never)) {
    throw new OwnerzError("invalid_input", "identity_mode must be anonymous_alias, wallet_pseudonym, or verified_username");
  }
  const identityMode = modeRaw as ChannelIdentityMode;
  let displayName: string;
  let username: string | null = null;
  if (identityMode === "anonymous_alias") displayName = cleanDisplayName(input.display_name);
  else if (identityMode === "verified_username") {
    username = normalizeUsername(input.username);
    if (invite.direct_username && String(invite.direct_username) !== username) {
      throw new OwnerzError("invite_wrong_wallet", "This direct invite is for a different @username", 403);
    }
    displayName = `@${username}`;
  } else displayName = `Wallet ${shortId(String(key.fingerprint))}`;
  const nameKey = displayNameKey(displayName);
  const warnings = await similarNameWarnings(env, channelId, nameKey, existing ? String(existing.id) : "");
  // Names may repeat. Only exact impersonation of a verified
  // @username / owner/admin identity is blocked; repeats and similar
  // names reach the owner as approval warnings.
  if (identityMode !== "verified_username") {
    await assertNotImpersonating(env, channelId, nameKey, auth.accountId);
  }
  const count = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM private_channel_acl_members WHERE channel_id=? AND status IN ('active','pending_key','pending_approval')",
  ).bind(channelId).first<Record<string, unknown>>();
  if (!existing && Number(count?.n ?? 0) >= Math.min(MAX_MEMBERS, Number(row.max_members))) {
    throw new OwnerzError("channel_full", "This channel member cap is reached", 429);
  }
  const consumed = await env.DB.prepare(
    `UPDATE private_channel_member_invites
        SET uses=uses+1, status=CASE WHEN uses+1>=max_uses THEN 'used' ELSE status END
      WHERE id=? AND status='active' AND uses<max_uses AND expires_at>?`,
  ).bind(String(invite.id), now()).run();
  if (!consumed.meta.changes) throw new OwnerzError("invite_invalid", "Room invite claim cap was just reached", 403);
  // Auto-approve policy: never anonymous aliases; only verified
  // @username (after proof, so not yet) or direct invites, and only
  // when owner chose auto with cap remaining.
  let autoApproved = false;
  if (invite.approval_mode === "auto" && identityMode !== "anonymous_alias"
      && invite.kind === "direct" && Number(invite.auto_approved ?? 0) < Number(invite.auto_approve_cap ?? 0)) {
    const bumped = await env.DB.prepare(
      "UPDATE private_channel_member_invites SET auto_approved=auto_approved+1 WHERE id=? AND auto_approved<auto_approve_cap",
    ).bind(String(invite.id)).run();
    autoApproved = Boolean(bumped.meta.changes);
  }
  const memberId = existing ? String(existing.id) : id("aclmem");
  const status = invite.wrapped_epoch_envelope && autoApproved ? "active"
    : autoApproved ? "pending_key" : "pending_approval";
  const ts = now();
  {
    await env.DB.prepare(
      `INSERT INTO private_channel_acl_members
         (id, channel_id, account_id, network, role, status, public_key, fingerprint,
          identity_mode, display_name, display_name_key, username, invite_id,
          requested_at, joined_at, expires_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(channel_id, account_id) DO UPDATE SET
         role=excluded.role, status=excluded.status, public_key=excluded.public_key,
         fingerprint=excluded.fingerprint, identity_mode=excluded.identity_mode,
         display_name=excluded.display_name, display_name_key=excluded.display_name_key,
         display_name_locked=0, username=excluded.username, identity_pqc=0,
         invite_id=excluded.invite_id, requested_at=excluded.requested_at,
         revoked_at=NULL, expires_at=excluded.expires_at, last_seen_at=excluded.last_seen_at`,
    ).bind(memberId, channelId, auth.accountId, network, String(invite.role), status,
      String(key.public_key), String(key.fingerprint), identityMode, displayName, nameKey,
      username, String(invite.id), ts, ts,
      input.member_expires_at ? Math.min(Number(input.member_expires_at), Number(row.expires_at)) : null, ts).run();
  }
  if (status === "active" && invite.wrapped_epoch_envelope) {
    const validated = validateWrap(JSON.parse(String(invite.wrapped_epoch_envelope)), String(key.fingerprint));
    await insertWrap(env, channelId, memberId, Number(row.current_epoch), validated,
      Number(invite.credits_paid ?? 0), Number(row.expires_at));
    await env.DB.prepare("UPDATE private_channel_member_invites SET wrapped_epoch_envelope=NULL WHERE id=?")
      .bind(String(invite.id)).run();
  }
  await audit(env, channelId, auth.accountId, "access_claimed", memberId,
    { role: String(invite.role), status, identity_mode: identityMode, auto_approved: autoApproved });
  const acl = await aclFor(env, channelId, auth.accountId);
  return {
    channel_id: channelId, member: memberView(acl!), already_claimed: false,
    similar_name_warnings: warnings,
    next_step: status === "pending_approval"
      ? identityMode === "verified_username"
        ? "Prove @username ownership (identity challenge), then owner approval unless auto-approve applies."
        : "Claim sent. Owner approves in one tap; then the epoch key is wrapped to you."
      : status === "pending_key"
        ? "Approved. Owner/admin wraps the epoch key to you in one tap."
        : "Enter with wallet session; unwrap the epoch key in your browser.",
    secret_storage: "Optionally save this personal access in Secret Storage (kind=channel_access), sealed client-side to your recovery key.",
    note: CHANNEL_IDENTITY_NOTE,
  };
}

export async function listChannelMembers(env: Env, auth: AuthContext, channelId: string) {
  await requireTables(env);
  const row = await channelRow(env, channelId);
  const manager = await requireManager(env, row, auth).catch(() => null);
  if (!manager) {
    const acl = await aclFor(env, channelId, auth.accountId);
    if (!acl || acl.status !== "active") throw new OwnerzError("channel_access_denied", "Active member access required", 403);
  }
  const rows = await env.DB.prepare(
    "SELECT * FROM private_channel_acl_members WHERE channel_id=? ORDER BY joined_at ASC LIMIT ?",
  ).bind(channelId, MAX_MEMBERS).all<Record<string, unknown>>();
  const invites = manager ? await env.DB.prepare(
    "SELECT id, role, max_uses, uses, status, recipient_fingerprint, created_at, expires_at FROM private_channel_member_invites WHERE channel_id=? ORDER BY created_at DESC LIMIT ?",
  ).bind(channelId, MAX_INVITES_ACTIVE).all<Record<string, unknown>>() : { results: [] };
  const auditRows = manager ? await env.DB.prepare(
    "SELECT id, actor_account_id, action, target_member_id, metadata_json, created_at FROM private_channel_access_audit WHERE channel_id=? ORDER BY created_at DESC LIMIT ?",
  ).bind(channelId, MAX_AUDIT).all<Record<string, unknown>>() : { results: [] };
  return {
    channel_id: channelId, access_mode: String(row.access_mode ?? "bearer"),
    current_epoch: Number(row.current_epoch ?? 0),
    epoch_rotation_pending: Number(row.epoch_rotation_pending ?? 0) === 1,
    members: rows.results.map((r) => memberView(r, Boolean(manager))),
    invites: invites.results.map((r) => ({ ...r, id: String(r.id) })),
    audit: auditRows.results.map((r) => ({ ...r, metadata: JSON.parse(String(r.metadata_json || "{}")) })),
    note: CHANNEL_MEMBER_ACCESS_NOTE,
  };
}

export async function wrapChannelEpochForMember(
  env: Env, auth: AuthContext, channelId: string, memberId: string, input: Record<string, unknown>,
) {
  await requireTables(env);
  const row = await channelRow(env, channelId);
  await requireManager(env, row, auth);
  const target = await env.DB.prepare(
    "SELECT * FROM private_channel_acl_members WHERE id=? AND channel_id=?",
  ).bind(bounded(memberId, 128), channelId).first<Record<string, unknown>>();
  if (!target || target.status === "revoked") throw new OwnerzError("member_not_found", "Member not found or revoked", 404);
  const epoch = Number(input.epoch ?? row.current_epoch);
  if (epoch !== Number(row.current_epoch)) throw new OwnerzError("epoch_mismatch", "Wrap the current epoch only", 409);
  const validated = validateWrap(input.wrapped_epoch_envelope, String(target.fingerprint));
  const credits = recoveryStorageCredits(validated.sizeBytes, Math.max(1, Number(row.expires_at) - now()));
  const ref = `${channelId}:${id("op")}`;
  await charge(env, auth, credits, ref, now());
  try {
    await insertWrap(env, channelId, String(target.id), epoch, validated, credits, Number(row.expires_at));
    await env.DB.prepare("UPDATE private_channel_acl_members SET status='active' WHERE id=? AND status='pending_key'")
      .bind(String(target.id)).run();
  } catch (error) { await refund(env, auth, credits, ref); throw error; }
  await audit(env, channelId, auth.accountId, "epoch_wrapped", String(target.id), { epoch });
  return { channel_id: channelId, member_id: String(target.id), epoch, credits_charged: credits,
    balance_credits: await availableCredits(env, auth) };
}

async function applyRotation(env: Env, auth: AuthContext, row: Record<string, unknown>,
  wrapsInput: unknown, excludeMemberId: string | null) {
  const channelId = String(row.id);
  const active = await env.DB.prepare(
    "SELECT * FROM private_channel_acl_members WHERE channel_id=? AND status='active' AND (expires_at IS NULL OR expires_at>?) LIMIT ?",
  ).bind(channelId, now(), MAX_MEMBERS).all<Record<string, unknown>>();
  const remaining = active.results.filter((r) => String(r.id) !== excludeMemberId);
  if (!Array.isArray(wrapsInput)) return { rotated: false, credits: 0, epoch: Number(row.current_epoch) };
  const byMember = new Map<string, ValidatedRecoveryEnvelope>();
  for (const item of wrapsInput as Record<string, unknown>[]) {
    const memberId = bounded(item?.member_id, 128);
    const target = remaining.find((r) => String(r.id) === memberId);
    if (!target || byMember.has(memberId)) {
      throw new OwnerzError("rotation_wraps_invalid", "Rotation wraps must cover each remaining active member exactly once", 409);
    }
    byMember.set(memberId, validateWrap(item.wrapped_epoch_envelope, String(target.fingerprint)));
  }
  if (byMember.size !== remaining.length) {
    throw new OwnerzError("rotation_wraps_incomplete",
      `Rotation needs wrapped new-epoch envelopes for all ${remaining.length} remaining active members; writes stay blocked until complete.`, 409);
  }
  const epoch = Number(row.current_epoch) + 1;
  const remainingSeconds = Math.max(1, Number(row.expires_at) - now());
  const credits = [...byMember.values()].reduce(
    (sum, v) => sum + recoveryStorageCredits(v.sizeBytes, remainingSeconds), 0);
  const ref = `${channelId}:${id("op")}`;
  await charge(env, auth, credits, ref, now());
  try {
    for (const [memberId, validated] of byMember) {
      await insertWrap(env, channelId, memberId, epoch, validated,
        recoveryStorageCredits(validated.sizeBytes, remainingSeconds), Number(row.expires_at));
    }
    await env.DB.prepare(
      "UPDATE private_channels SET current_epoch=?, epoch_rotation_pending=0 WHERE id=? AND current_epoch=?",
    ).bind(epoch, channelId, Number(row.current_epoch)).run();
  } catch (error) { await refund(env, auth, credits, ref); throw error; }
  return { rotated: true, credits, epoch };
}

export async function rotateChannelEpoch(
  env: Env, auth: AuthContext, channelId: string, input: Record<string, unknown>,
) {
  await requireTables(env);
  const row = await channelRow(env, channelId);
  await requireManager(env, row, auth);
  const result = await applyRotation(env, auth, row, input.rotation_wraps, null);
  if (!result.rotated) throw new OwnerzError("rotation_wraps_incomplete", "Provide rotation_wraps for every active member", 409);
  await audit(env, channelId, auth.accountId, "epoch_rotated", null, { epoch: result.epoch });
  return { channel_id: channelId, current_epoch: result.epoch, credits_charged: result.credits,
    balance_credits: await availableCredits(env, auth), note: CHANNEL_MEMBER_ACCESS_NOTE };
}

export async function revokeChannelMember(
  env: Env, auth: AuthContext, channelId: string, memberId: string, input: Record<string, unknown> = {},
) {
  await requireTables(env);
  const row = await channelRow(env, channelId);
  const manager = await requireManager(env, row, auth);
  const target = await env.DB.prepare(
    "SELECT * FROM private_channel_acl_members WHERE id=? AND channel_id=?",
  ).bind(bounded(memberId, 128), channelId).first<Record<string, unknown>>();
  if (!target) throw new OwnerzError("member_not_found", "Member not found", 404);
  if (target.role === "owner" || String(target.account_id) === String(row.account_id)) {
    throw new OwnerzError("cannot_revoke_owner", "The channel owner cannot be revoked; delete the channel instead", 409);
  }
  if (manager.role === "admin" && target.role === "admin") {
    throw new OwnerzError("channel_access_denied", "Admins cannot revoke other admins; owner only", 403);
  }
  // Validate rotation wraps before revoking when supplied, so a bad
  // wrap set does not strand the room; without wraps revoke now and
  // block writes until rotation completes.
  let rotation = { rotated: false, credits: 0, epoch: Number(row.current_epoch) };
  const ts = now();
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE private_channel_acl_members SET status='revoked', revoked_at=? WHERE id=?",
    ).bind(ts, String(target.id)),
    env.DB.prepare("DELETE FROM private_channel_epoch_wraps WHERE channel_id=? AND acl_member_id=?")
      .bind(channelId, String(target.id)),
    env.DB.prepare(
      "UPDATE private_channel_members SET member_token_hash=? WHERE channel_id=? AND acl_member_id=?",
    ).bind(await sha512Hex(randomToken(32)), channelId, String(target.id)),
    env.DB.prepare("UPDATE private_channels SET epoch_rotation_pending=1 WHERE id=?").bind(channelId),
  ]);
  try {
    rotation = await applyRotation(env, auth, row, input.rotation_wraps, String(target.id));
  } catch (error) {
    await audit(env, channelId, auth.accountId, "member_revoked_rotation_pending", String(target.id), {});
    throw error;
  }
  await audit(env, channelId, auth.accountId, "member_revoked", String(target.id),
    { rotated: rotation.rotated, epoch: rotation.epoch });
  return {
    channel_id: channelId, member_id: String(target.id), status: "revoked",
    current_epoch: rotation.epoch, epoch_rotation_pending: !rotation.rotated,
    credits_charged: rotation.credits,
    next_step: rotation.rotated
      ? "Future messages/files use the rotated epoch; revoked member has no wrap for it."
      : "Revoked immediately. Writes are blocked until an owner/admin rotates the epoch with wraps for remaining active members.",
    honest_limit: "Revocation cannot erase plaintext or an old epoch key already retained; it protects future epochs.",
  };
}

export async function updateChannelMember(
  env: Env, auth: AuthContext, channelId: string, memberId: string, input: Record<string, unknown>,
) {
  await requireTables(env);
  const row = await channelRow(env, channelId);
  const manager = await requireManager(env, row, auth);
  const target = await env.DB.prepare(
    "SELECT * FROM private_channel_acl_members WHERE id=? AND channel_id=?",
  ).bind(bounded(memberId, 128), channelId).first<Record<string, unknown>>();
  if (!target || target.role === "owner") throw new OwnerzError("member_not_found", "Member not found or owner role is immutable", 404);
  const role = input.role === undefined ? String(target.role) : parseRole(input.role);
  if ((role === "admin" || target.role === "admin") && manager.role !== "owner") {
    throw new OwnerzError("channel_access_denied", "Only the owner can change admin roles", 403);
  }
  const expiresAt: number | null = input.expires_at === undefined
    ? (target.expires_at ? Number(target.expires_at) : null)
    : input.expires_at === null ? null : Math.min(Number(input.expires_at), Number(row.expires_at));
  if (expiresAt !== null && (!Number.isInteger(expiresAt) || expiresAt <= now())) {
    throw new OwnerzError("invalid_input", "expires_at must be a future epoch second within channel lifetime, or null");
  }
  await env.DB.prepare("UPDATE private_channel_acl_members SET role=?, expires_at=? WHERE id=?")
    .bind(role, expiresAt, String(target.id)).run();
  await audit(env, channelId, auth.accountId, "member_updated", String(target.id), { role, expires_at: expiresAt });
  const fresh = await env.DB.prepare("SELECT * FROM private_channel_acl_members WHERE id=?")
    .bind(String(target.id)).first<Record<string, unknown>>();
  return { channel_id: channelId, member: memberView(fresh!) };
}

/** Optional soulbound proof metadata. Verified claim row must belong
 *  to the member wallet; it grants nothing and is never checked for
 *  entry. Public link warning is part of the response/UI copy. */
export async function linkChannelSoulboundProof(
  env: Env, auth: AuthContext, channelId: string, input: Record<string, unknown>,
) {
  await requireTables(env);
  const row = await channelRow(env, channelId);
  assertObjectNetwork(row, auth);
  const acl = await aclFor(env, channelId, auth.accountId);
  if (!acl || acl.status !== "active") throw new OwnerzError("channel_access_denied", "Active member access required", 403);
  const badgeId = bounded(input.soulbound_badge_id, 128);
  if (!badgeId) throw new OwnerzError("invalid_input", "soulbound_badge_id is required");
  const claim = await env.DB.prepare(
    "SELECT * FROM soulbound_claims WHERE badge_link_id=? AND lower(claimer_address)=lower(?)",
  ).bind(badgeId, auth.walletAddress).first<Record<string, unknown>>().catch(() => null);
  if (!claim) throw new OwnerzError("soulbound_proof_not_found", "No claimed soulbound badge for this wallet and badge id", 404);
  await env.DB.prepare("UPDATE private_channel_acl_members SET soulbound_badge_id=? WHERE id=?")
    .bind(badgeId, String(acl.id)).run();
  return { channel_id: channelId, member_id: String(acl.id), soulbound_badge_id: badgeId,
    warning: "Optional public proof only. It grants no access and publicly ties this wallet to the room." };
}

export async function enterChannelAsMember(
  env: Env, auth: AuthContext, channelId: string, origin: string,
) {
  await requireTables(env);
  const row = await channelRow(env, channelId);
  assertObjectNetwork(row, auth);
  const acl = await aclFor(env, channelId, auth.accountId);
  if (!acl || acl.status !== "active" || (acl.expires_at && Number(acl.expires_at) <= now())) {
    throw new OwnerzError("channel_access_denied",
      acl?.status === "pending_key"
        ? "Wallet bound, but an owner/admin has not wrapped the epoch key to you yet"
        : "Wallet session plus active personal ACL required; legacy link alone does not grant member entry", 403);
  }
  const wraps = await env.DB.prepare(
    "SELECT epoch, alg, envelope, size_bytes, expires_at FROM private_channel_epoch_wraps WHERE channel_id=? AND acl_member_id=? ORDER BY epoch ASC LIMIT 100",
  ).bind(channelId, String(acl.id)).all<Record<string, unknown>>();
  if (!wraps.results.some((w) => Number(w.epoch) === Number(row.current_epoch))) {
    throw new OwnerzError("epoch_wrap_missing", "No wrapped current-epoch key for this member; ask an owner/admin to wrap it", 409);
  }
  const ts = now();
  const memberToken = randomToken(32);
  const seat = await env.DB.prepare(
    "SELECT * FROM private_channel_members WHERE channel_id=? AND acl_member_id=?",
  ).bind(channelId, String(acl.id)).first<Record<string, unknown>>();
  const seatId = seat ? String(seat.id) : id("mem");
  if (seat) {
    await env.DB.prepare(
      "UPDATE private_channel_members SET member_token_hash=?, last_seen_at=? WHERE id=?",
    ).bind(await sha512Hex(memberToken), ts, seatId).run();
  } else {
    await env.DB.prepare(
      "INSERT INTO private_channel_members (id, channel_id, member_token_hash, joined_at, last_seen_at, acl_member_id) VALUES (?, ?, ?, ?, ?, ?)",
    ).bind(seatId, channelId, await sha512Hex(memberToken), ts, ts, String(acl.id)).run();
  }
  await env.DB.prepare("UPDATE private_channel_acl_members SET last_seen_at=? WHERE id=?")
    .bind(ts, String(acl.id)).run();
  return {
    channel_id: channelId, channel_url: `${origin}/channel/${channelId}`,
    access_mode: String(row.access_mode ?? "bearer"),
    current_epoch: Number(row.current_epoch ?? 0),
    epoch_rotation_pending: Number(row.epoch_rotation_pending ?? 0) === 1,
    member: memberView(acl), member_id: seatId, member_token: memberToken,
    epoch_wraps: wraps.results.map((w) => ({
      epoch: Number(w.epoch), alg: String(w.alg),
      envelope: JSON.parse(String(w.envelope)) as unknown,
      size_bytes: Number(w.size_bytes), expires_at: Number(w.expires_at),
    })),
    client_instruction: "Unwrap the current epoch envelope in your browser after the wallet recovery signature; use that epoch secret locally for message/file encryption. Never send it to Ownerz.",
    secret_storage: "Optionally save this personal access in Secret Storage (kind=channel_access), sealed client-side; ACL revocation still applies server-side.",
    note: CHANNEL_MEMBER_ACCESS_NOTE,
  };
}

/** Authorization for message/file/payment actions in member mode.
 *  Called by private-channels when input.access_mode='member'. */
export async function authorizeMemberChannelAction(
  env: Env, auth: AuthContext | null | undefined, channelId: string,
  input: Record<string, unknown>, action: "read" | "write",
) {
  await requireTables(env);
  const row = await channelRow(env, channelId);
  if (!auth) throw new OwnerzError("channel_access_denied", "Wallet session plus active personal ACL required", 403);
  assertObjectNetwork(row, auth);
  const acl = await aclFor(env, channelId, auth.accountId);
  if (!acl || acl.status !== "active" || (acl.expires_at && Number(acl.expires_at) <= now())) {
    throw new OwnerzError("channel_access_denied", "Active personal ACL required; revoked/expired members cannot enter", 403);
  }
  if (action === "write" && acl.role === "read_only") {
    throw new OwnerzError("channel_read_only", "This personal access is read-only", 403);
  }
  if (action === "write" && Number(row.epoch_rotation_pending ?? 0) === 1) {
    throw new OwnerzError("epoch_rotation_pending",
      "A member was revoked and the epoch must rotate before new messages/files. Owner/admin: rotate with wraps for remaining active members.", 409);
  }
  const seatId = bounded(input.member_id, 128);
  const seatToken = bounded(input.member_token, 256);
  const seat = await env.DB.prepare(
    "SELECT * FROM private_channel_members WHERE id=? AND channel_id=? AND acl_member_id=?",
  ).bind(seatId, channelId, String(acl.id)).first<Record<string, unknown>>();
  if (!seat || !timingSafeEqual(await sha512Hex(seatToken), String(seat.member_token_hash))) {
    throw new OwnerzError("channel_access_denied", "Enter as a member first to get a personal seat token", 403);
  }
  const epoch = Number(input.epoch ?? row.current_epoch);
  if (action === "write" && epoch !== Number(row.current_epoch)) {
    throw new OwnerzError("epoch_mismatch", "New content must use the current epoch", 409);
  }
  await env.DB.prepare("UPDATE private_channel_members SET last_seen_at=? WHERE id=?")
    .bind(now(), seatId).run();
  return { row, acl, seat, epoch: Number(row.current_epoch ?? 0) };
}

export async function cleanupChannelMemberAccess(env: Env): Promise<number> {
  if (!await tablesReady(env)) return 0;
  const ts = now();
  const expired = await env.DB.prepare(
    "SELECT id FROM private_channels WHERE expires_at<=? LIMIT 200",
  ).bind(ts).all<Record<string, unknown>>().catch(() => ({ results: [] as Record<string, unknown>[] }));
  for (const row of expired.results) {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM private_channel_epoch_wraps WHERE channel_id=?").bind(String(row.id)),
      env.DB.prepare("DELETE FROM private_channel_member_invites WHERE channel_id=?").bind(String(row.id)),
      env.DB.prepare("DELETE FROM private_channel_acl_members WHERE channel_id=?").bind(String(row.id)),
      env.DB.prepare("DELETE FROM private_channel_access_audit WHERE channel_id=?").bind(String(row.id)),
    ]);
  }
  await env.DB.prepare("DELETE FROM private_channel_epoch_wraps WHERE expires_at<=?").bind(ts).run();
  await env.DB.prepare(
    "UPDATE private_channel_member_invites SET status='expired', wrapped_epoch_envelope=NULL WHERE expires_at<=? AND status='active'",
  ).bind(ts).run();
  return expired.results.length;
}

/** One-tap owner decision. Approve optionally assigns/locks display
 *  name and carries the client-wrapped epoch envelope in same call. */
export async function decideChannelMemberClaim(
  env: Env, auth: AuthContext, channelId: string, memberId: string,
  input: Record<string, unknown>,
) {
  await requireTables(env);
  const row = await channelRow(env, channelId);
  const manager = await requireManager(env, row, auth);
  const target = await env.DB.prepare(
    "SELECT * FROM private_channel_acl_members WHERE id=? AND channel_id=?",
  ).bind(bounded(memberId, 128), channelId).first<Record<string, unknown>>();
  if (!target) throw new OwnerzError("member_not_found", "Claim not found", 404);
  if (target.role === "admin" && manager.role !== "owner") {
    throw new OwnerzError("channel_access_denied", "Only owner decides admin claims", 403);
  }
  const decision = input.decision === "reject" ? "reject" : "approve";
  const ts = now();
  if (decision === "reject") {
    await env.DB.prepare(
      "UPDATE private_channel_acl_members SET status='rejected', decided_at=?, decided_by=? WHERE id=? AND status='pending_approval'",
    ).bind(ts, auth.accountId, String(target.id)).run();
    await audit(env, channelId, auth.accountId, "claim_rejected", String(target.id), {});
    return { channel_id: channelId, member_id: String(target.id), status: "rejected" };
  }
  if (target.status !== "pending_approval" && target.status !== "pending_key") {
    throw new OwnerzError("claim_not_pending", "Claim is not waiting for approval/key", 409);
  }
  let displayName = target.display_name ? String(target.display_name) : null;
  let locked = Number(target.display_name_locked ?? 0) === 1;
  if (input.display_name !== undefined) {
    displayName = cleanDisplayName(input.display_name);
    locked = input.lock_display_name !== false;
    const key = displayNameKey(displayName);
    // Owner may assign/lock any ordinary name, repeats included; only
    // impersonating a verified @username / owner/admin identity blocks.
    if (target.identity_mode !== "verified_username") {
      await assertNotImpersonating(env, channelId, key, "", String(target.id));
    }
    await env.DB.prepare(
      "UPDATE private_channel_acl_members SET display_name=?, display_name_key=?, display_name_locked=? WHERE id=?",
    ).bind(displayName, key, locked ? 1 : 0, String(target.id)).run();
  }
  let credits = 0;
  let status = "pending_key";
  if (input.wrapped_epoch_envelope !== undefined && input.wrapped_epoch_envelope !== null) {
    const validated = validateWrap(input.wrapped_epoch_envelope, String(target.fingerprint));
    credits = recoveryStorageCredits(validated.sizeBytes, Math.max(1, Number(row.expires_at) - now()));
    const ref = `${channelId}:${id("op")}`;
    await charge(env, auth, credits, ref, ts);
    try {
      await insertWrap(env, channelId, String(target.id), Number(row.current_epoch),
        validated, credits, Number(row.expires_at));
    } catch (error) { await refund(env, auth, credits, ref); throw error; }
    status = "active";
  }
  await env.DB.prepare(
    "UPDATE private_channel_acl_members SET status=?, decided_at=?, decided_by=? WHERE id=?",
  ).bind(status, ts, auth.accountId, String(target.id)).run();
  await audit(env, channelId, auth.accountId, "claim_approved", String(target.id),
    { status, display_name_locked: locked });
  const fresh = await env.DB.prepare("SELECT * FROM private_channel_acl_members WHERE id=?")
    .bind(String(target.id)).first<Record<string, unknown>>();
  return { channel_id: channelId, member: memberView(fresh!), credits_charged: credits,
    balance_credits: await availableCredits(env, auth),
    next_step: status === "active" ? "Member can enter with wallet." :
      "Approved; wrap epoch key to activate (one tap with your epoch key unlocked)." };
}

/** Verified @username proof bound to this ACL member (anti-spoof:
 *  challenge names channel + member + username, single-use). Dual
 *  credentials require ML-DSA-44 via verifyUsernameProof. */
export async function channelMemberIdentityChallenge(
  env: Env, auth: AuthContext, channelId: string, input: Record<string, unknown>,
) {
  await requireTables(env);
  const row = await channelRow(env, channelId);
  assertObjectNetwork(row, auth);
  const acl = await aclFor(env, channelId, auth.accountId);
  if (!acl) throw new OwnerzError("channel_access_denied", "Claim personal access first", 403);
  const username = normalizeUsername(input.username ?? acl.username);
  const userRow = await activeUsernameRow(env, username);
  if (!userRow) throw new OwnerzError("username_not_found", `@${username} is not registered`, 404);
  const challengeId = id("cidchal");
  const nonce = randomToken(24);
  const ts = now();
  await env.DB.prepare(
    `INSERT INTO private_channel_identity_challenges (id, channel_id, member_id, username, nonce, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).bind(challengeId, channelId, String(acl.id), username, nonce, ts + 300, ts).run();
  const pqcRequired = Boolean(userRow.pqc_public_key_spki);
  return { channel_id: channelId, member_id: String(acl.id), username: `@${username}`,
    challenge_id: challengeId, expires_at: ts + 300,
    sign_this: `OWNERZ_CHANNEL_MEMBER_IDENTITY_V1:${channelId}:${String(acl.id)}:${username}:${nonce}`,
    required_signatures: pqcRequired ? ["ecdsa_p256", "ml_dsa_44"] : ["ecdsa_p256"],
    note: "Sign in your browser; private keys never leave the device. ML-DSA-44 required for dual @username credentials." };
}

export async function verifyChannelMemberIdentity(
  env: Env, auth: AuthContext, channelId: string, input: Record<string, unknown>,
) {
  await requireTables(env);
  const row = await channelRow(env, channelId);
  assertObjectNetwork(row, auth);
  const acl = await aclFor(env, channelId, auth.accountId);
  if (!acl) throw new OwnerzError("channel_access_denied", "Claim personal access first", 403);
  const username = normalizeUsername(input.username ?? acl.username);
  const challenge = await env.DB.prepare(
    "SELECT * FROM private_channel_identity_challenges WHERE id=? AND channel_id=? AND member_id=? AND username=?",
  ).bind(bounded(input.challenge_id, 128), channelId, String(acl.id), username)
    .first<Record<string, unknown>>();
  if (!challenge || Number(challenge.expires_at) <= now()) {
    throw new OwnerzError("identity_challenge_expired", "Identity challenge expired; request a new one", 409);
  }
  const userRow = await activeUsernameRow(env, username);
  if (!userRow) throw new OwnerzError("username_not_found", `@${username} is not registered`, 404);
  const message = `OWNERZ_CHANNEL_MEMBER_IDENTITY_V1:${channelId}:${String(acl.id)}:${username}:${String(challenge.nonce)}`;
  const proof = await verifyUsernameProof(userRow, message, input);
  const displayName = `@${username}`;
  const key = displayNameKey(displayName);
  // A repeat/similar unverified name does not block the verified
  // identity; identity_label beside the name distinguishes them and
  // approval warnings surface the similarity.
  await env.DB.batch([
    env.DB.prepare("DELETE FROM private_channel_identity_challenges WHERE id=?").bind(String(challenge.id)),
    env.DB.prepare(
      `UPDATE private_channel_acl_members
          SET identity_mode='verified_username', username=?, identity_pqc=?,
              display_name=CASE WHEN display_name_locked=1 THEN display_name ELSE ? END,
              display_name_key=CASE WHEN display_name_locked=1 THEN display_name_key ELSE ? END
        WHERE id=?`,
    ).bind(username, proof.pqc_required ? 1 : 0, displayName, key, String(acl.id)),
  ]);
  // Auto-approve verified claims only when the invite owner chose it.
  let autoApproved = false;
  if (acl.status === "pending_approval" && acl.invite_id) {
    const invite = await env.DB.prepare(
      "SELECT * FROM private_channel_member_invites WHERE id=?",
    ).bind(String(acl.invite_id)).first<Record<string, unknown>>();
    if (invite?.approval_mode === "auto"
        && Number(invite.auto_approved ?? 0) < Number(invite.auto_approve_cap ?? 0)) {
      const bumped = await env.DB.prepare(
        "UPDATE private_channel_member_invites SET auto_approved=auto_approved+1 WHERE id=? AND auto_approved<auto_approve_cap",
      ).bind(String(invite.id)).run();
      if (bumped.meta.changes) {
        autoApproved = true;
        await env.DB.prepare(
          "UPDATE private_channel_acl_members SET status='pending_key', decided_at=?, decided_by='auto_verified' WHERE id=? AND status='pending_approval'",
        ).bind(now(), String(acl.id)).run();
      }
    }
  }
  await audit(env, channelId, auth.accountId, "identity_verified", String(acl.id),
    { username, pqc: proof.pqc_required, auto_approved: autoApproved });
  const fresh = await aclFor(env, channelId, auth.accountId);
  return { channel_id: channelId, member: memberView(fresh!), auto_approved: autoApproved,
    identity_label: `@${username} · verified${proof.pqc_required ? " · ML-DSA-44 PQC-signed" : ""}` };
}

/** Approval queue: identity mode, wallet short/fingerprint, username,
 *  similar-name warnings, and prior member history in this room. */
export async function listChannelApprovalQueue(env: Env, auth: AuthContext, channelId: string) {
  await requireTables(env);
  const row = await channelRow(env, channelId);
  await requireManager(env, row, auth);
  const rows = await env.DB.prepare(
    "SELECT * FROM private_channel_acl_members WHERE channel_id=? AND status IN ('pending_approval','pending_key') ORDER BY requested_at ASC LIMIT 50",
  ).bind(channelId).all<Record<string, unknown>>();
  const queue = [];
  for (const r of rows.results) {
    const history = await env.DB.prepare(
      "SELECT action, created_at FROM private_channel_access_audit WHERE channel_id=? AND target_member_id=? ORDER BY created_at DESC LIMIT 10",
    ).bind(channelId, String(r.id)).all<Record<string, unknown>>();
    queue.push({
      ...memberView(r, true),
      wallet_short: `${String(r.account_id).slice(0, 10)}…`,
      similar_name_warnings: r.display_name_key
        ? await similarNameWarnings(env, channelId, String(r.display_name_key), String(r.id)) : [],
      history: history.results,
      approve_hint: r.identity_mode === "anonymous_alias"
        ? "Anonymous alias, unverified. Approval always required; consider assigning/locking a display name."
        : r.identity_mode === "verified_username"
          ? "Check verified @username / ML-DSA-44 badge before approving."
          : "Wallet pseudonym: stable fingerprint/short ID, no real-world identity claim.",
    });
  }
  return { channel_id: channelId, queue, note: CHANNEL_IDENTITY_NOTE };
}
