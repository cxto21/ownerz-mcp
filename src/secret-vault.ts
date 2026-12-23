import { randomToken, sha512Hex, timingSafeEqual } from "./crypto";
import { availableCredits, debitCredits, refundCredits } from "./core";
import { authNetwork } from "./network";
import { VAULT_ALGORITHMS, vaultPolicyForAlg, type VaultEnvelope, type VaultPolicy } from "./secret-vault-algs";
import { OwnerzError, type AuthContext, type Env } from "./types";

// Secret Vault: API keys/tokens encrypted on the client, ciphertext
// only on Ownerz. Policy: PQC first, hybrid for interop, classical
// only explicit labeled opt-in; the server rejects any envelope whose
// alg does not match the requested policy (no silent downgrade).
// Seeds, mnemonics and wallet private keys are refused by policy and
// by input type; the server cannot inspect ciphertext, so the client
// attestation is explicit and audited.
export const SECRET_VAULT = {
  maxEnvelopeBytes: 65_536,
  maxAccountItems: 100,
  maxAccountBytes: 1_000_000,
  retentionOptionsDays: [30, 90, 365],
  // Size x retention pricing (unit economics in docs/secret-vault.md):
  // fixed record cost (audit, grants, support, abuse surface) plus
  // per-started-4K-ciphertext-characters per started 30 days.
  baseCredits: 6,
  charsPerBlock: 4096,
  creditsPerBlock30Days: 2,
  grantTtlMaxSeconds: 7 * 86_400,
  grantMaxUses: 100,
  // CFO P0: an approved grant duplicates the whole envelope, so live
  // grants are capped per account/network and per secret, and the
  // wrapped copy is cleared the moment a grant closes.
  maxLiveGrantsPerAccount: 20,
  maxLiveGrantsPerItem: 5,
  maxLiveGrantEnvelopeBytes: 1_000_000,
  // Audit rows are metadata, not an archive: 90-day TTL, pruned by
  // cleanupSecretVault (daily cron) and opportunistically on write.
  auditTtlSeconds: 90 * 86_400,
  // Soft-deleted/expired item rows (envelope already '{}') are dropped
  // after 30 days so churn cannot grow D1 forever.
  deletedItemRetentionSeconds: 30 * 86_400,
  types: ["api_key", "token", "password", "note"],
} as const;

const now = () => Math.floor(Date.now() / 1000);
const DAY = 86_400;
const id = (p: string) => `${p}_${randomToken(18)}`;

export function secretVaultCredits(retentionDays: number, ciphertextChars = 2048): number {
  if (!SECRET_VAULT.retentionOptionsDays.includes(retentionDays as never)) {
    throw new OwnerzError("invalid_retention", `retention_days must be one of ${SECRET_VAULT.retentionOptionsDays.join(", ")}`);
  }
  const chars = Math.min(SECRET_VAULT.maxEnvelopeBytes, Math.max(1, Math.floor(ciphertextChars) || 1));
  const blocks = Math.ceil(chars / SECRET_VAULT.charsPerBlock);
  const periods = Math.ceil(retentionDays / 30);
  return SECRET_VAULT.baseCredits + blocks * periods * SECRET_VAULT.creditsPerBlock30Days;
}

const B64 = /^[A-Za-z0-9+/=_-]+$/;
function b64Field(value: unknown, field: string, maxChars: number, exactBytes?: number): string {
  if (typeof value !== "string" || !value || value.length > maxChars || !B64.test(value)) {
    throw new OwnerzError("invalid_envelope", `${field} must be bounded base64`);
  }
  if (exactBytes !== undefined) {
    const bytes = Math.floor((value.replace(/=+$/, "").length * 3) / 4);
    if (Math.abs(bytes - exactBytes) > 2) throw new OwnerzError("invalid_envelope", `${field} must decode to ${exactBytes} bytes`);
  }
  return value;
}

/** Validate an envelope against the requested policy. This is the
 * no-silent-downgrade gate: alg, layer and key material must all match
 * the policy the user/agent asked for. */
export function validateVaultEnvelope(input: unknown, policy: VaultPolicy): VaultEnvelope {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new OwnerzError("invalid_envelope", "envelope object is required (encrypt on the client; never send plaintext)");
  }
  const e = input as Record<string, unknown>;
  for (const forbidden of ["plaintext", "secret", "value", "seed", "mnemonic", "private_key", "secret_key"]) {
    if (forbidden in e) throw new OwnerzError("plaintext_refused", `envelope must not contain ${forbidden}; encrypt on the client`, 400);
  }
  const spec = VAULT_ALGORITHMS[policy];
  if (e.alg !== spec.id || e.layer !== spec.layer || e.v !== 1 || e.alg_version !== 1) {
    throw new OwnerzError("alg_policy_mismatch",
      `envelope alg/layer does not match requested policy ${policy} (${spec.id}); refusing silent downgrade`, 400);
  }
  const envelope: VaultEnvelope = {
    v: 1, alg: spec.id, alg_version: 1, layer: spec.layer,
    ciphertext: b64Field(e.ciphertext, "ciphertext", 90_000),
    iv: b64Field(e.iv, "iv", 64, 12),
    wrapped_dek: b64Field(e.wrapped_dek, "wrapped_dek", 256),
    wrap_iv: b64Field(e.wrap_iv, "wrap_iv", 64, 12),
    salt: b64Field(e.salt, "salt", 128, 32),
    recipient_fingerprint: String(e.recipient_fingerprint ?? ""),
  };
  if (!/^[0-9a-f]{32}$/.test(envelope.recipient_fingerprint)) {
    throw new OwnerzError("invalid_envelope", "recipient_fingerprint must be 32 hex chars");
  }
  if (policy !== "classical") envelope.kem_ciphertext = b64Field(e.kem_ciphertext, "kem_ciphertext", 2_000, 1088);
  if (policy !== "pqc") envelope.ephemeral_x25519_public_key = b64Field(e.ephemeral_x25519_public_key, "ephemeral_x25519_public_key", 128, 32);
  if (JSON.stringify(envelope).length > SECRET_VAULT.maxEnvelopeBytes) {
    throw new OwnerzError("input_too_large", "envelope exceeds 64 KB cap", 413);
  }
  return envelope;
}

function policyOf(input: Record<string, unknown>): VaultPolicy {
  const policy = String(input.policy ?? "pqc") as VaultPolicy;
  if (!(policy in VAULT_ALGORITHMS)) throw new OwnerzError("invalid_policy", "policy must be pqc, hybrid or classical");
  if (policy === "classical" && input.allow_classical_explicit !== true) {
    throw new OwnerzError("classical_opt_in_required",
      "classical vault envelopes require allow_classical_explicit=true and are labeled Classical in the UI; PQC is the default", 400);
  }
  return policy;
}

async function audit(env: Env, auth: AuthContext, event: string, itemId: string | null, grantId: string | null, alg: string | null, layer: string | null) {
  await env.DB.prepare(
    "DELETE FROM secret_vault_audit WHERE account_id = ? AND created_at <= ?",
  ).bind(auth.accountId, now() - SECRET_VAULT.auditTtlSeconds).run().catch(() => undefined);
  await env.DB.prepare(
    "INSERT INTO secret_vault_audit (id, account_id, network, item_id, grant_id, event, alg, layer, actor, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).bind(id("sva"), auth.accountId, authNetwork(auth), itemId, grantId, event, alg, layer, auth.authMethod ?? "api_key", now()).run();
}

function itemView(row: Record<string, unknown>) {
  return {
    secret_id: String(row.id), display_name: String(row.display_name ?? ""),
    secret_type: String(row.secret_type), alg: String(row.alg), layer: String(row.layer),
    badge: VAULT_ALGORITHMS[vaultPolicyForAlg(String(row.alg)) ?? "pqc"].badge,
    byte_size: Number(row.byte_size), credits_paid: Number(row.credits_paid),
    retention_days: Number(row.retention_days), created_at: Number(row.created_at),
    expires_at: Number(row.expires_at),
    status: row.deleted_at ? "deleted" : Number(row.expires_at) <= now() ? "expired" : "active",
    recipient_fingerprint: String(row.recipient_fingerprint),
  };
}

export function quoteSecretVault(input: Record<string, unknown>) {
  const policy = policyOf(input);
  const days = Number(input.retention_days ?? 30);
  const chars = Number(input.ciphertext_chars ?? (input.envelope ? JSON.stringify(input.envelope).length : 2048));
  const credits = secretVaultCredits(days, chars);
  return {
    quote_credits: credits, usd_reference: credits / 100, retention_days: days, ciphertext_chars: chars,
    policy, alg: VAULT_ALGORITHMS[policy].id, layer: VAULT_ALGORITHMS[policy].layer,
    badge: VAULT_ALGORITHMS[policy].badge,
    pricing: "6 credits record + 2 credits per started 4,096 ciphertext characters per started 30 days; quote before charge, charged on actual envelope size; caps 100 secrets / 1 MB per account, 64 KB per envelope",
    custody: "Ciphertext only. Encrypt on the client; Ownerz never sees plaintext or private keys. Seeds and wallet private keys are refused.",
  };
}

export async function storeSecret(env: Env, auth: AuthContext, input: Record<string, unknown>) {
  if (!auth.scopes.includes("tools:run")) throw new OwnerzError("forbidden", "API key cannot run tools", 403);
  if (input.not_seed_or_wallet_key !== true) {
    throw new OwnerzError("attestation_required",
      "Set not_seed_or_wallet_key=true: Secret Vault stores API keys/tokens/passwords, never seeds, mnemonics or wallet private keys", 400);
  }
  const policy = policyOf(input);
  const envelope = validateVaultEnvelope(input.envelope, policy);
  const type = String(input.secret_type ?? "api_key");
  if (!SECRET_VAULT.types.includes(type as never)) {
    throw new OwnerzError("invalid_secret_type", `secret_type must be one of ${SECRET_VAULT.types.join(", ")}; seeds/wallet keys are refused`);
  }
  const displayName = String(input.display_name ?? "").slice(0, 80);
  if (/seed|mnemonic|private[_ ]?key/i.test(displayName)) {
    throw new OwnerzError("seed_refused", "display_name suggests a seed or wallet private key; Secret Vault refuses those", 400);
  }
  const days = Number(input.retention_days ?? 30);
  const envelopeJson = JSON.stringify(envelope);
  const byteSize = new TextEncoder().encode(envelopeJson).length;
  const credits = secretVaultCredits(days, envelopeJson.length);
  const idempotencyKey = input.idempotency_key ? String(input.idempotency_key).slice(0, 128) : null;
  const inputHash = await sha512Hex(JSON.stringify({ envelopeJson, type, days, policy }));
  if (idempotencyKey) {
    const existing = await env.DB.prepare(
      "SELECT * FROM secret_vault_items WHERE account_id = ? AND idempotency_key = ?",
    ).bind(auth.accountId, idempotencyKey).first<Record<string, unknown>>();
    if (existing) {
      if (!timingSafeEqual(String(existing.input_hash ?? ""), inputHash)) {
        throw new OwnerzError("idempotency_conflict", "Idempotency key was already used with different input", 409);
      }
      return { ...itemView(existing), already_stored: true, credits_charged: 0, balance_credits: await availableCredits(env, auth) };
    }
  }
  const totals = await env.DB.prepare(
    "SELECT COUNT(*) AS n, COALESCE(SUM(byte_size),0) AS bytes FROM secret_vault_items WHERE account_id = ? AND deleted_at IS NULL AND expires_at > ?",
  ).bind(auth.accountId, now()).first<{ n: number; bytes: number }>();
  if (Number(totals?.n ?? 0) >= SECRET_VAULT.maxAccountItems || Number(totals?.bytes ?? 0) + byteSize > SECRET_VAULT.maxAccountBytes) {
    throw new OwnerzError("vault_cap_reached", "Secret Vault cap reached: 100 secrets / 1 MB ciphertext per account", 429);
  }
  const secretId = id("sec");
  const timestamp = now();
  await debitCredits(env, auth.accountId, authNetwork(auth), credits, {
    apiKeyId: auth.apiKeyId, timestamp, ledger: { kind: "secret_vault", reference: secretId, timestamp },
  });
  try {
    // Atomic cap: count/bytes check and insert are one statement, so
    // concurrent stores cannot both pass the pre-check and overshoot
    // 100 secrets / 1 MB per account (both networks combined).
    const inserted = await env.DB.prepare(
      `INSERT INTO secret_vault_items (id, account_id, network, display_name, secret_type, alg, alg_version, layer, envelope_json, byte_size, credits_paid, retention_days, recipient_fingerprint, idempotency_key, input_hash, created_at, expires_at)
       SELECT ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE (SELECT COUNT(*) FROM secret_vault_items
                WHERE account_id = ? AND deleted_at IS NULL AND expires_at > ?) < ?
          AND (SELECT COALESCE(SUM(byte_size), 0) FROM secret_vault_items
                WHERE account_id = ? AND deleted_at IS NULL AND expires_at > ?) + ? <= ?`,
    ).bind(secretId, auth.accountId, authNetwork(auth), displayName, type, envelope.alg, envelope.layer,
      envelopeJson, byteSize, credits, days, envelope.recipient_fingerprint, idempotencyKey, inputHash,
      timestamp, timestamp + days * DAY,
      auth.accountId, timestamp, SECRET_VAULT.maxAccountItems,
      auth.accountId, timestamp, byteSize, SECRET_VAULT.maxAccountBytes).run();
    if (!inserted.meta.changes) {
      throw new OwnerzError("vault_cap_reached", "Secret Vault cap reached: 100 secrets / 1 MB ciphertext per account", 429);
    }
  } catch (error) {
    await refundCredits(env, auth.accountId, authNetwork(auth), credits, {
      apiKeyId: auth.apiKeyId, ledger: { kind: "secret_vault_refund", reference: secretId, timestamp: now() },
    }).catch(() => undefined);
    throw error;
  }
  await audit(env, auth, "stored", secretId, null, envelope.alg, envelope.layer);
  const row = await env.DB.prepare("SELECT * FROM secret_vault_items WHERE id = ?").bind(secretId).first<Record<string, unknown>>();
  return { ...itemView(row!), credits_charged: credits, balance_credits: await availableCredits(env, auth) };
}

async function loadItem(env: Env, auth: AuthContext, secretId: string) {
  const row = await env.DB.prepare(
    "SELECT * FROM secret_vault_items WHERE id = ? AND account_id = ? AND network = ? AND deleted_at IS NULL",
  ).bind(secretId, auth.accountId, authNetwork(auth)).first<Record<string, unknown>>();
  if (!row) throw new OwnerzError("secret_not_found", "Secret not found on this account/network", 404);
  if (Number(row.expires_at) <= now()) throw new OwnerzError("secret_expired", "Secret retention expired; ciphertext is deleted", 410);
  return row;
}

export async function listSecrets(env: Env, auth: AuthContext) {
  const rows = await env.DB.prepare(
    "SELECT * FROM secret_vault_items WHERE account_id = ? AND network = ? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 100",
  ).bind(auth.accountId, authNetwork(auth)).all<Record<string, unknown>>();
  return { secrets: rows.results.map(itemView), caps: { max_items: SECRET_VAULT.maxAccountItems, max_bytes: SECRET_VAULT.maxAccountBytes } };
}

/** Owner fetch of own envelope (decrypt locally). Audited. */
export async function fetchSecretEnvelope(env: Env, auth: AuthContext, secretId: string) {
  const row = await loadItem(env, auth, secretId);
  await audit(env, auth, "envelope_fetched", secretId, null, String(row.alg), String(row.layer));
  return { ...itemView(row), envelope: JSON.parse(String(row.envelope_json)) };
}

export async function deleteSecret(env: Env, auth: AuthContext, secretId: string) {
  const row = await loadItem(env, auth, secretId);
  await env.DB.prepare("UPDATE secret_vault_items SET deleted_at = ?, envelope_json = '{}' WHERE id = ?").bind(now(), secretId).run();
  await env.DB.prepare("UPDATE secret_vault_grants SET status = 'revoked', revoked_at = ?, wrapped_envelope_json = NULL, recipient_public_json = '{}' WHERE item_id = ? AND status IN ('pending','approved')").bind(now(), secretId).run();
  await audit(env, auth, "deleted", secretId, null, String(row.alg), String(row.layer));
  return { secret_id: secretId, status: "deleted" };
}

function recipientPublic(input: Record<string, unknown>, policy: VaultPolicy) {
  const r = (input.recipient_public ?? {}) as Record<string, unknown>;
  const out: Record<string, string> = {};
  if (policy !== "classical") out.ml_kem_768_public_key = b64Field(r.ml_kem_768_public_key, "ml_kem_768_public_key", 2_000, 1184);
  if (policy !== "pqc") out.x25519_public_key = b64Field(r.x25519_public_key, "x25519_public_key", 128, 32);
  return out;
}

/** Agent requests scoped unlock. Creates a pending grant + approve
 * URL; nothing is decryptable until the owner approves in the browser
 * (session, fresh) by rewrapping the DEK to the agent recipient. */
export async function requestSecretGrant(env: Env, auth: AuthContext, input: Record<string, unknown>, origin: string) {
  const secretId = String(input.secret_id ?? "");
  const row = await loadItem(env, auth, secretId);
  const policy = policyOf(input);
  // No downgrade relative to the stored envelope layer.
  const storedPolicy = vaultPolicyForAlg(String(row.alg));
  const rank = { pqc: 3, hybrid: 2, classical: 1 } as const;
  if (storedPolicy && rank[policy] < rank[storedPolicy] && input.allow_downgrade_explicit !== true) {
    throw new OwnerzError("downgrade_refused",
      `grant policy ${policy} is weaker than stored ${storedPolicy}; set allow_downgrade_explicit=true to label it, never silent`, 400);
  }
  const recipient = recipientPublic(input, policy);
  const ttl = Math.min(SECRET_VAULT.grantTtlMaxSeconds, Math.max(300, Math.floor(Number(input.ttl_seconds ?? 3600))));
  const maxUses = Math.min(SECRET_VAULT.grantMaxUses, Math.max(1, Math.floor(Number(input.max_uses ?? 1))));
  const grantId = id("grant");
  const fingerprint = (await sha512Hex(JSON.stringify(recipient))).slice(0, 32);
  const requestedAt = now();
  // Atomic live-grant caps: pending+approved grants duplicate recipient
  // keys now and the full envelope on approval, so they are bounded per
  // account/network, per secret, and by total wrapped-envelope bytes.
  const grantInserted = await env.DB.prepare(
    `INSERT INTO secret_vault_grants (id, item_id, account_id, network, agent_label, alg, layer, recipient_public_json, recipient_fingerprint, scope, max_uses, status, created_at, expires_at)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?
      WHERE (SELECT COUNT(*) FROM secret_vault_grants
              WHERE account_id = ? AND network = ? AND status IN ('pending','approved') AND expires_at > ?) < ?
        AND (SELECT COUNT(*) FROM secret_vault_grants
              WHERE item_id = ? AND status IN ('pending','approved') AND expires_at > ?) < ?
        AND (SELECT COALESCE(SUM(LENGTH(wrapped_envelope_json)), 0) FROM secret_vault_grants
              WHERE account_id = ? AND network = ? AND status IN ('pending','approved') AND expires_at > ?) < ?`,
  ).bind(grantId, secretId, auth.accountId, authNetwork(auth), String(input.agent_label ?? "").slice(0, 80),
    VAULT_ALGORITHMS[policy].id, VAULT_ALGORITHMS[policy].layer, JSON.stringify(recipient), fingerprint,
    maxUses === 1 ? "read_once" : "read_ttl", maxUses, requestedAt, requestedAt + ttl,
    auth.accountId, authNetwork(auth), requestedAt, SECRET_VAULT.maxLiveGrantsPerAccount,
    secretId, requestedAt, SECRET_VAULT.maxLiveGrantsPerItem,
    auth.accountId, authNetwork(auth), requestedAt, SECRET_VAULT.maxLiveGrantEnvelopeBytes).run();
  if (!grantInserted.meta.changes) {
    throw new OwnerzError("grant_cap_reached",
      `Live grant cap reached (${SECRET_VAULT.maxLiveGrantsPerAccount} per account/network, ${SECRET_VAULT.maxLiveGrantsPerItem} per secret). Revoke or let a grant expire first.`, 429);
  }
  await audit(env, auth, "grant_requested", secretId, grantId, VAULT_ALGORITHMS[policy].id, VAULT_ALGORITHMS[policy].layer);
  return {
    grant_id: grantId, secret_id: secretId, status: "pending", policy,
    alg: VAULT_ALGORITHMS[policy].id, layer: VAULT_ALGORITHMS[policy].layer,
    badge: VAULT_ALGORITHMS[policy].badge, max_uses: maxUses, expires_at: now() + ttl,
    approve_url: `${origin}/vault?grant=${grantId}`,
    next: "Send approve_url to the owner. They approve in their browser; Ownerz never sees plaintext.",
  };
}

export async function listSecretGrants(env: Env, auth: AuthContext) {
  const rows = await env.DB.prepare(
    "SELECT * FROM secret_vault_grants WHERE account_id = ? AND network = ? ORDER BY created_at DESC LIMIT 100",
  ).bind(auth.accountId, authNetwork(auth)).all<Record<string, unknown>>();
  return {
    grants: rows.results.map((r) => ({
      grant_id: String(r.id), secret_id: String(r.item_id), agent_label: String(r.agent_label ?? ""),
      alg: String(r.alg), layer: String(r.layer), scope: String(r.scope),
      max_uses: Number(r.max_uses), uses: Number(r.uses), status: String(r.status),
      recipient_public: JSON.parse(String(r.recipient_public_json)),
      created_at: Number(r.created_at), expires_at: Number(r.expires_at),
    })),
  };
}

/** Owner approval: browser rewrapped the DEK to the agent recipient.
 * Session auth + fresh authentication required (sign-link equivalent). */
export async function approveSecretGrant(env: Env, auth: AuthContext, grantId: string, input: Record<string, unknown>) {
  if (auth.authMethod !== "session") {
    throw new OwnerzError("session_required", "Grant approval requires the owner web session; agents cannot approve their own unlock", 403);
  }
  if (!auth.sessionAuthenticatedAt || now() - auth.sessionAuthenticatedAt > 15 * 60) {
    throw new OwnerzError("fresh_session_required", "Reconnect your wallet, then approve within 15 minutes", 403);
  }
  const grant = await env.DB.prepare(
    "SELECT * FROM secret_vault_grants WHERE id = ? AND account_id = ? AND network = ?",
  ).bind(grantId, auth.accountId, authNetwork(auth)).first<Record<string, unknown>>();
  if (!grant) throw new OwnerzError("grant_not_found", "Grant not found", 404);
  if (grant.status !== "pending" || Number(grant.expires_at) <= now()) {
    throw new OwnerzError("grant_not_pending", "Grant is no longer pending", 409);
  }
  const policy = vaultPolicyForAlg(String(grant.alg));
  if (!policy) throw new OwnerzError("unknown_alg", "Grant algorithm is not recognized; upgrade the client", 400);
  const envelope = validateVaultEnvelope(input.wrapped_envelope, policy);
  const item = await loadItem(env, auth, String(grant.item_id));
  const stored = JSON.parse(String(item.envelope_json)) as VaultEnvelope;
  if (envelope.ciphertext !== stored.ciphertext || envelope.iv !== stored.iv) {
    throw new OwnerzError("envelope_mismatch", "Approved envelope must rewrap the same ciphertext; only the DEK wrap may change", 400);
  }
  const wrappedJson = JSON.stringify(envelope);
  const updated = await env.DB.prepare(
    `UPDATE secret_vault_grants SET status = 'approved', wrapped_envelope_json = ?, approved_at = ?
      WHERE id = ? AND status = 'pending' AND expires_at > ?
        AND (SELECT COALESCE(SUM(LENGTH(wrapped_envelope_json)), 0) FROM secret_vault_grants
              WHERE account_id = ? AND network = ? AND status IN ('pending','approved') AND expires_at > ?) + ? <= ?`,
  ).bind(wrappedJson, now(), grantId, now(),
    auth.accountId, authNetwork(auth), now(), wrappedJson.length,
    SECRET_VAULT.maxLiveGrantEnvelopeBytes).run();
  if (!updated.meta.changes) throw new OwnerzError("grant_replay", "Grant was already decided, expired, or the live grant envelope byte cap is reached", 409);
  await audit(env, auth, "grant_approved", String(grant.item_id), grantId, envelope.alg, envelope.layer);
  return { grant_id: grantId, status: "approved", layer: envelope.layer, badge: VAULT_ALGORITHMS[policy].badge };
}

export async function revokeSecretGrant(env: Env, auth: AuthContext, grantId: string) {
  const updated = await env.DB.prepare(
    "UPDATE secret_vault_grants SET status = 'revoked', revoked_at = ?, wrapped_envelope_json = NULL, recipient_public_json = '{}' WHERE id = ? AND account_id = ? AND network = ? AND status IN ('pending','approved')",
  ).bind(now(), grantId, auth.accountId, authNetwork(auth)).run();
  if (!updated.meta.changes) throw new OwnerzError("grant_not_found", "Grant not found or already closed", 404);
  await audit(env, auth, "grant_revoked", null, grantId, null, null);
  return { grant_id: grantId, status: "revoked" };
}

/** Agent fetch under an approved grant: returns the rewrapped envelope
 * (decrypt locally with the agent private key). Use-counted atomically,
 * audited, expires. Ownerz never sees plaintext. */
export async function fetchGrantedSecret(env: Env, auth: AuthContext, grantId: string) {
  const grant = await env.DB.prepare(
    "SELECT * FROM secret_vault_grants WHERE id = ? AND account_id = ? AND network = ?",
  ).bind(grantId, auth.accountId, authNetwork(auth)).first<Record<string, unknown>>();
  if (!grant) throw new OwnerzError("grant_not_found", "Grant not found", 404);
  if (grant.status === "pending") throw new OwnerzError("grant_pending", "Owner has not approved this unlock yet", 409);
  if (grant.status !== "approved" || Number(grant.expires_at) <= now()) {
    throw new OwnerzError("grant_closed", "Grant is revoked, exhausted or expired", 410);
  }
  const consumed = await env.DB.prepare(
    "UPDATE secret_vault_grants SET uses = uses + 1, status = CASE WHEN uses + 1 >= max_uses THEN 'exhausted' ELSE status END, wrapped_envelope_json = CASE WHEN uses + 1 >= max_uses THEN NULL ELSE wrapped_envelope_json END, recipient_public_json = CASE WHEN uses + 1 >= max_uses THEN '{}' ELSE recipient_public_json END WHERE id = ? AND status = 'approved' AND uses < max_uses AND expires_at > ?",
  ).bind(grantId, now()).run();
  if (!consumed.meta.changes) throw new OwnerzError("grant_closed", "Grant is exhausted or expired", 410);
  await audit(env, auth, "grant_fetched", String(grant.item_id), grantId, String(grant.alg), String(grant.layer));
  return {
    grant_id: grantId, secret_id: String(grant.item_id), layer: String(grant.layer),
    uses_remaining: Number(grant.max_uses) - Number(grant.uses) - 1,
    envelope: JSON.parse(String(grant.wrapped_envelope_json)),
    decrypt: "Decrypt locally with the agent recipient private key. Ownerz never saw plaintext.",
  };
}

export async function secretVaultAudit(env: Env, auth: AuthContext) {
  const rows = await env.DB.prepare(
    "SELECT event, item_id, grant_id, alg, layer, actor, created_at FROM secret_vault_audit WHERE account_id = ? AND network = ? ORDER BY created_at DESC LIMIT 100",
  ).bind(auth.accountId, authNetwork(auth)).all<Record<string, unknown>>();
  return { audit: rows.results };
}

export async function cleanupSecretVault(env: Env): Promise<number> {
  const ts = now();
  const result = await env.DB.prepare(
    "UPDATE secret_vault_items SET deleted_at = ?, envelope_json = '{}' WHERE deleted_at IS NULL AND expires_at <= ?",
  ).bind(ts, ts).run();
  // Close expired grants and clear every duplicated wrapped envelope /
  // recipient key; closed grants keep only small metadata.
  await env.DB.prepare(
    `UPDATE secret_vault_grants
        SET status = CASE WHEN status IN ('pending','approved') THEN 'expired' ELSE status END,
            wrapped_envelope_json = NULL, recipient_public_json = '{}'
      WHERE expires_at <= ? AND (status IN ('pending','approved')
             OR wrapped_envelope_json IS NOT NULL OR recipient_public_json != '{}')`,
  ).bind(ts).run();
  await env.DB.prepare(
    `UPDATE secret_vault_grants SET wrapped_envelope_json = NULL, recipient_public_json = '{}'
      WHERE status IN ('revoked','exhausted','expired')
        AND (wrapped_envelope_json IS NOT NULL OR recipient_public_json != '{}')`,
  ).run();
  // Audit TTL and deleted-item row retention: neither grows forever.
  await env.DB.prepare("DELETE FROM secret_vault_audit WHERE created_at <= ?")
    .bind(ts - SECRET_VAULT.auditTtlSeconds).run();
  await env.DB.prepare(
    "DELETE FROM secret_vault_items WHERE deleted_at IS NOT NULL AND deleted_at <= ?",
  ).bind(ts - SECRET_VAULT.deletedItemRetentionSeconds).run();
  return Number(result.meta.changes ?? 0);
}
