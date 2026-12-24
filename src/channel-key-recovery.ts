// Wallet-recoverable private channel keys.
//
// Owner correction (2026-12-23): entering your chats must not depend
// only on one browser's localStorage. The account registers an
// ML-KEM-768 recovery public key; the matching private key is wrapped
// client-side under a key derived from a deterministic wallet
// signature over a fixed, domain-separated SNIP-12 message, and only
// that ciphertext is stored here. Each channel secret the account
// wants back is sealed client-side to the recovery public key
// (ML-KEM-768 + AES-256-GCM + HKDF-SHA-512, the Secret Vault envelope)
// and stored as ciphertext only. On any browser: wallet sign-in, sign
// the recovery message once, unwrap the private key locally, decrypt
// the channel envelope locally. Ownerz cannot read the private key,
// the channel secret, or messages: it never receives the wallet
// signature, the unwrapped key, or the #k= fragment. The full link
// stays the guest invite; a browser-local copy is an optional cache.
//
// Honest limits, named in the UI: the wallet signature layer is
// classical Starknet (the envelope layer is PQC-first ML-KEM-768).
// Recovery needs the same wallet producing the same deterministic
// signature for the fixed message; the client signs twice at
// registration and refuses to register a nondeterministic wallet
// instead of silently orphaning chats. Anyone who can make the wallet
// sign that exact recovery message can unwrap, so the message text
// says what it is for and it must never be signed on other sites.
//
// Pricing: envelope storage is size x time, included in the channel
// creation charge when the envelope is sent at creation, charged at
// save time for an existing/joined channel (remaining lifetime), and
// included in extend. 1 credit per started 4 KiB per started day
// (a real envelope is ~1.8 KiB, so 1 credit/day; D1 list storage for
// that is a fraction of a cent, margin stays above 99%). Envelopes
// are hard-deleted with the channel at expiry or owner delete; the
// account recovery key itself stays until the account deletes/rotates
// it, because future channels seal to it.
import { OwnerzError, type AuthContext, type Env } from "./types";
import { authNetwork, type Network } from "./network";
import { VAULT_ALGORITHMS } from "./secret-vault-algs";

export const CHANNEL_RECOVERY_ALG = VAULT_ALGORITHMS.pqc.id;
export const CHANNEL_RECOVERY_KEY_WRAP_ALG =
  "ownerz.channel-recovery-key.v1.wallet-signature+aes-256-gcm+hkdf-sha512";
export const CHANNEL_RECOVERY_NOTE =
  "Wallet recovery: your channel key is sealed in your browser to your account ML-KEM-768 recovery key and stored by Ownerz as ciphertext only, priced by size x time with the channel and deleted when the channel expires or is deleted. Ownerz cannot read it: the recovery private key is wrapped under a key derived from your wallet signature and is only unwrapped in your browser after you sign. The full #k= link still invites guests; a copy saved in one browser is only an optional cache, not the way back in.";
export const CHANNEL_RECOVERY_LIMITS =
  "The envelope layer is PQC-first ML-KEM-768; the wallet signature that wraps the recovery private key is classical Starknet. Recovery needs the same wallet signing the same fixed Ownerz recovery message deterministically (checked at setup). Never sign that message on another site: whoever holds that signature can unwrap your recovery key.";

const now = () => Math.floor(Date.now() / 1000);
const MAX_ENVELOPE_CHARS = 8_192;
const MAX_PUBLIC_KEY_CHARS = 2_048; // ML-KEM-768 public key: 1184 bytes, base64 ~1580
const MAX_WRAPPED_KEY_CHARS = 8_192; // wrapped ML-KEM-768 secret key JSON

/** Size x time storage price for one recovery envelope. */
export function recoveryStorageCredits(sizeBytes: number, seconds: number): number {
  if (!Number.isInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > MAX_ENVELOPE_CHARS) {
    throw new OwnerzError("invalid_input", `Recovery envelope must be 1-${MAX_ENVELOPE_CHARS} bytes of ciphertext`);
  }
  const days = Math.max(1, Math.ceil(Math.max(1, seconds) / 86_400));
  return Math.ceil(sizeBytes / 4_096) * days;
}

function isBase64(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max
    && /^[A-Za-z0-9+/=_-]+$/.test(value);
}

export interface ValidatedRecoveryEnvelope {
  envelopeJson: string;
  sizeBytes: number;
  alg: string;
  recipientFingerprint: string;
}

/** Validate a client-sealed channel-secret envelope. Ciphertext only:
 *  the exact Secret Vault PQC envelope shape, bounded base64 fields,
 *  no plaintext/secret/link field can ride along. */
export function validateRecoveryEnvelope(input: unknown): ValidatedRecoveryEnvelope {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new OwnerzError("invalid_input",
      "recovery_envelope must be the ML-KEM-768 envelope object sealed in your browser to your registered recovery key. Never send the channel secret or full link.");
  }
  const env = input as Record<string, unknown>;
  const allowed = new Set(["v", "alg", "alg_version", "layer", "ciphertext", "iv",
    "wrapped_dek", "wrap_iv", "kem_ciphertext", "salt", "recipient_fingerprint",
    // Present-but-undefined in the client envelope object; a real
    // value would mean a hybrid/classical wrap, rejected below.
    "ephemeral_x25519_public_key"]);
  for (const key of Object.keys(env)) {
    if (!allowed.has(key)) {
      throw new OwnerzError("invalid_input",
        `recovery_envelope field ${key.slice(0, 32)} is not part of the ciphertext envelope; plaintext secrets and links are never accepted`);
    }
  }
  if (env.v !== 1 || env.alg_version !== 1 || env.layer !== "pqc"
    || env.alg !== CHANNEL_RECOVERY_ALG) {
    throw new OwnerzError("invalid_input",
      `recovery_envelope must be PQC-first ${CHANNEL_RECOVERY_ALG}; hybrid/classical recovery envelopes are not accepted and never silently downgraded`);
  }
  for (const field of ["ciphertext", "iv", "wrapped_dek", "wrap_iv", "kem_ciphertext", "salt"] as const) {
    if (!isBase64(env[field], field === "kem_ciphertext" ? 2_048 : 1_024)) {
      throw new OwnerzError("invalid_input", `recovery_envelope.${field} must be bounded base64 ciphertext`);
    }
  }
  const fingerprint = typeof env.recipient_fingerprint === "string"
    ? env.recipient_fingerprint.toLowerCase() : "";
  if (!/^[0-9a-f]{32}$/.test(fingerprint)) {
    throw new OwnerzError("invalid_input", "recovery_envelope.recipient_fingerprint must be the 32-hex fingerprint of your registered recovery key");
  }
  if (env.ephemeral_x25519_public_key !== undefined) {
    throw new OwnerzError("invalid_input",
      "recovery_envelope must be PQC-only ML-KEM-768; an X25519 ephemeral key means a hybrid/classical wrap, never silently accepted");
  }
  const { ephemeral_x25519_public_key: _dropped, ...clean } = env;
  const envelopeJson = JSON.stringify(clean);
  const sizeBytes = new TextEncoder().encode(envelopeJson).length;
  if (sizeBytes > MAX_ENVELOPE_CHARS) {
    throw new OwnerzError("invalid_input", `Recovery envelope is too large (max ${MAX_ENVELOPE_CHARS} bytes)`);
  }
  return { envelopeJson, sizeBytes, alg: CHANNEL_RECOVERY_ALG, recipientFingerprint: fingerprint };
}

export async function recoveryTablesReady(env: Env): Promise<boolean> {
  try {
    const row = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('account_channel_recovery_keys', 'private_channel_key_envelopes')",
    ).first<Record<string, unknown>>();
    return Number(row?.n ?? 0) === 2;
  } catch {
    return false;
  }
}

async function requireRecoveryTables(env: Env) {
  if (!await recoveryTablesReady(env)) {
    throw new OwnerzError("recovery_unavailable",
      "Wallet channel recovery storage is not migrated yet on this deployment; no credits were charged. Keep your full link until it is live.", 503);
  }
}

function recoveryKeyView(row: Record<string, unknown> | null, envelopeCount = 0) {
  if (!row) return { registered: false, note: CHANNEL_RECOVERY_NOTE, limits: CHANNEL_RECOVERY_LIMITS };
  return {
    registered: true,
    network: String(row.network),
    alg: String(row.alg),
    public_key: String(row.public_key),
    // Ciphertext only: unwrapped in the browser after the wallet signs
    // the fixed recovery message. Useless to Ownerz or anyone else
    // without that signature.
    wrapped_private_key: JSON.parse(String(row.wrapped_private_key)) as unknown,
    fingerprint: String(row.fingerprint),
    created_at: Number(row.created_at),
    updated_at: Number(row.updated_at),
    envelopes_saved: envelopeCount,
    note: CHANNEL_RECOVERY_NOTE,
    limits: CHANNEL_RECOVERY_LIMITS,
  };
}


async function secretStorageCount(env: Env, accountId: string, network: string): Promise<number> {
  try {
    const row = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM secret_storage_items WHERE account_id = ? AND network = ? AND deleted_at IS NULL AND expires_at > ?",
    ).bind(accountId, network, now()).first<Record<string, unknown>>();
    return Number(row?.n ?? 0);
  } catch { return 0; }
}

export async function getChannelRecoveryKey(env: Env, auth: AuthContext) {
  if (!await recoveryTablesReady(env)) {
    return { registered: false, available: false, note: CHANNEL_RECOVERY_NOTE, limits: CHANNEL_RECOVERY_LIMITS };
  }
  const network = authNetwork(auth);
  const row = await env.DB.prepare(
    "SELECT * FROM account_channel_recovery_keys WHERE account_id = ? AND network = ?",
  ).bind(auth.accountId, network).first<Record<string, unknown>>();
  const count = row ? await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM private_channel_key_envelopes WHERE account_id = ? AND network = ? AND expires_at > ?",
  ).bind(auth.accountId, network, now()).first<Record<string, unknown>>() : null;
  return { available: true, ...recoveryKeyView(row, Number(count?.n ?? 0)) };
}

/** Register (or rotate) the account recovery key. Rotation orphans
 *  envelopes sealed to the old key unless the client re-saves them
 *  from a full link, so it requires confirm_rotate when envelopes
 *  exist. The wrapped private key is opaque ciphertext here. */
export async function registerChannelRecoveryKey(
  env: Env, auth: AuthContext, input: Record<string, unknown>,
) {
  await requireRecoveryTables(env);
  const network = authNetwork(auth);
  if (input.alg !== CHANNEL_RECOVERY_ALG) {
    throw new OwnerzError("invalid_input", `alg must be ${CHANNEL_RECOVERY_ALG} (PQC-first, no silent downgrade)`);
  }
  if (!isBase64(input.public_key, MAX_PUBLIC_KEY_CHARS)) {
    throw new OwnerzError("invalid_input", "public_key must be the base64 ML-KEM-768 recovery public key generated in your browser");
  }
  const fingerprint = typeof input.fingerprint === "string" ? input.fingerprint.toLowerCase() : "";
  if (!/^[0-9a-f]{32}$/.test(fingerprint)) {
    throw new OwnerzError("invalid_input", "fingerprint must be the 32-hex SHA-512 fingerprint of the recovery public key");
  }
  const wrapped = input.wrapped_private_key;
  if (!wrapped || typeof wrapped !== "object" || Array.isArray(wrapped)) {
    throw new OwnerzError("invalid_input",
      "wrapped_private_key must be the ciphertext object wrapped in your browser under your wallet-signature-derived key. Never send the private key itself.");
  }
  const wrappedObj = wrapped as Record<string, unknown>;
  const allowedWrapped = new Set(["v", "alg", "iv", "ciphertext"]);
  for (const key of Object.keys(wrappedObj)) {
    if (!allowedWrapped.has(key)) {
      throw new OwnerzError("invalid_input", `wrapped_private_key field ${key.slice(0, 32)} is not part of the ciphertext wrap`);
    }
  }
  if (wrappedObj.v !== 1 || wrappedObj.alg !== CHANNEL_RECOVERY_KEY_WRAP_ALG
    || !isBase64(wrappedObj.iv, 64) || !isBase64(wrappedObj.ciphertext, MAX_WRAPPED_KEY_CHARS)) {
    throw new OwnerzError("invalid_input",
      `wrapped_private_key must be {v:1, alg:${CHANNEL_RECOVERY_KEY_WRAP_ALG}, iv, ciphertext} base64 ciphertext`);
  }
  const wrappedJson = JSON.stringify(wrappedObj);
  if (wrappedJson.length > MAX_WRAPPED_KEY_CHARS + 512) {
    throw new OwnerzError("invalid_input", "wrapped_private_key ciphertext is too large");
  }
  const existing = await env.DB.prepare(
    "SELECT * FROM account_channel_recovery_keys WHERE account_id = ? AND network = ?",
  ).bind(auth.accountId, network).first<Record<string, unknown>>();
  if (existing && String(existing.fingerprint) !== fingerprint) {
    const count = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM private_channel_key_envelopes WHERE account_id = ? AND network = ? AND expires_at > ?",
    ).bind(auth.accountId, network, now()).first<Record<string, unknown>>();
    const sealed = Number(count?.n ?? 0) + await secretStorageCount(env, auth.accountId, network);
    if (sealed > 0 && input.confirm_rotate !== true) {
      throw new OwnerzError("recovery_key_rotation_needs_confirm",
        `${sealed} saved envelope(s) (channel recovery and Secret Storage) are sealed to the current recovery key. Rotating orphans them unless you re-save each one. Resend with confirm_rotate: true only if you accept that.`, 409);
    }
  }
  const ts = now();
  await env.DB.prepare(
    `INSERT INTO account_channel_recovery_keys
       (account_id, network, alg, public_key, wrapped_private_key, fingerprint, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(account_id, network) DO UPDATE SET
       alg = excluded.alg, public_key = excluded.public_key,
       wrapped_private_key = excluded.wrapped_private_key,
       fingerprint = excluded.fingerprint, updated_at = excluded.updated_at`,
  ).bind(auth.accountId, network, CHANNEL_RECOVERY_ALG, String(input.public_key),
    wrappedJson, fingerprint, existing ? Number(existing.created_at) : ts, ts).run();
  const row = await env.DB.prepare(
    "SELECT * FROM account_channel_recovery_keys WHERE account_id = ? AND network = ?",
  ).bind(auth.accountId, network).first<Record<string, unknown>>();
  return { ...recoveryKeyView(row), rotated: Boolean(existing && String(existing.fingerprint) !== fingerprint) };
}

/** Delete the recovery key and every envelope sealed to it. */
export async function deleteChannelRecoveryKey(env: Env, auth: AuthContext) {
  await requireRecoveryTables(env);
  const network = authNetwork(auth);
  const envelopes = await env.DB.prepare(
    "DELETE FROM private_channel_key_envelopes WHERE account_id = ? AND network = ?",
  ).bind(auth.accountId, network).run();
  let secretStorageDeleted = 0;
  try {
    const stored = await env.DB.prepare(
      "DELETE FROM secret_storage_items WHERE account_id = ? AND network = ?",
    ).bind(auth.accountId, network).run();
    secretStorageDeleted = Number(stored.meta.changes ?? 0);
  } catch { /* table not migrated yet */ }
  const key = await env.DB.prepare(
    "DELETE FROM account_channel_recovery_keys WHERE account_id = ? AND network = ?",
  ).bind(auth.accountId, network).run();
  return {
    deleted: Boolean(key.meta.changes),
    envelopes_deleted: Number(envelopes.meta.changes ?? 0),
    secret_storage_deleted: secretStorageDeleted,
    note: "Recovery key, its channel envelopes and Secret Storage items are deleted. Chats open only from their full #k= link after this.",
  };
}

/** The registered key row an envelope must be sealed to, or throw. */
export async function requireRecoveryKeyForEnvelope(
  env: Env, auth: AuthContext, network: Network, fingerprint: string,
) {
  await requireRecoveryTables(env);
  const row = await env.DB.prepare(
    "SELECT * FROM account_channel_recovery_keys WHERE account_id = ? AND network = ?",
  ).bind(auth.accountId, network).first<Record<string, unknown>>();
  if (!row) {
    throw new OwnerzError("recovery_key_not_registered",
      "Register your wallet recovery key first (one wallet signature in the browser), then seal the channel key to it. No credits were charged.", 409);
  }
  if (String(row.fingerprint) !== fingerprint) {
    throw new OwnerzError("recovery_envelope_key_mismatch",
      "This envelope is sealed to a different recovery key than the one registered for this account and network. Re-seal it to the registered key; no credits were charged.", 409);
  }
  return row;
}

export async function upsertChannelKeyEnvelope(env: Env, input: {
  channelId: string; accountId: string; network: Network;
  validated: ValidatedRecoveryEnvelope; creditsPaid: number; expiresAt: number;
}) {
  const ts = now();
  await env.DB.prepare(
    `INSERT INTO private_channel_key_envelopes
       (channel_id, account_id, network, alg, envelope, size_bytes, credits_paid, created_at, updated_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(channel_id, account_id) DO UPDATE SET
       network = excluded.network, alg = excluded.alg, envelope = excluded.envelope,
       size_bytes = excluded.size_bytes,
       credits_paid = private_channel_key_envelopes.credits_paid + excluded.credits_paid,
       updated_at = excluded.updated_at, expires_at = excluded.expires_at`,
  ).bind(input.channelId, input.accountId, input.network, input.validated.alg,
    input.validated.envelopeJson, input.validated.sizeBytes, input.creditsPaid,
    ts, ts, input.expiresAt).run();
}

export async function getChannelKeyEnvelopeRow(
  env: Env, channelId: string, accountId: string,
): Promise<Record<string, unknown> | null> {
  if (!await recoveryTablesReady(env)) return null;
  return env.DB.prepare(
    "SELECT * FROM private_channel_key_envelopes WHERE channel_id = ? AND account_id = ?",
  ).bind(channelId, accountId).first<Record<string, unknown>>();
}

export function envelopeView(row: Record<string, unknown> | null, includeCiphertext = false) {
  if (!row) return { saved: false };
  return {
    saved: true,
    alg: String(row.alg),
    size_bytes: Number(row.size_bytes),
    credits_paid: Number(row.credits_paid),
    expires_at: Number(row.expires_at),
    ...(includeCiphertext
      ? { envelope: JSON.parse(String(row.envelope)) as unknown }
      : {}),
    note: "Ciphertext only. Decrypts in your browser after your wallet signs the Ownerz recovery message; Ownerz cannot read it.",
  };
}
