// Secret Storage: optional, explicit opt-in storage for BYOK provider
// keys/profiles and accesses (channel invites, agent profiles).
//
// Crypto is not new: payloads are sealed in the browser to the account
// ML-KEM-768 recovery public key with the Secret Vault PQC envelope
// (ML-KEM-768 + AES-256-GCM + HKDF-SHA-512), the same envelope channel
// wallet recovery uses. The recovery private key is wrapped under a
// key derived from a deterministic wallet signature and is unwrapped
// only in the browser after the wallet signs. Ownerz stores
// ciphertext + metadata only: never plaintext, never the provider
// key, never the wallet signature. Decrypted keys live in tab memory
// and are wiped on provider switch, lock, or page leave.
//
// Honest layers: TLS is hybrid X25519MLKEM768 where the client
// negotiates it (TLS 1.3 PQC-compatible, not guaranteed per client);
// the envelope layer is PQC ML-KEM-768; the wallet signature layer is
// classical Starknet. When a saved key is used, the provider still
// sees the prompt and the key's account. Seeds, mnemonics and wallet
// private keys are refused by attestation and label policy; the
// server cannot inspect ciphertext, so the attestation is explicit.
//
// Pricing reuses Secret Vault size x retention: base record credits
// plus per-started-4K ciphertext block per started 30 days. Extend
// charges the block price without the base. Expiry deletes the
// ciphertext; items surface in the Expiry Center.
import { randomToken } from "./crypto";
import { availableCredits, debitCredits, refundCredits } from "./core";
import { authNetwork } from "./network";
import {
  requireRecoveryKeyForEnvelope, validateRecoveryEnvelope,
} from "./channel-key-recovery";
import { SECRET_VAULT, secretVaultCredits } from "./secret-vault";
import { AGENT_PROVIDERS } from "./private-agent-providers";
import { OwnerzError, type AuthContext, type Env } from "./types";

export const SECRET_STORAGE_KINDS = [
  "provider_key", "provider_profile", "channel_access", "agent_profile", "access",
] as const;
export const SECRET_STORAGE_RETENTION_DAYS = [30, 90, 365] as const;
export const SECRET_STORAGE_MAX_ITEMS = 50;
export const SECRET_STORAGE_NOTE =
  "Secret Storage is opt-in: your browser seals the payload to your account ML-KEM-768 recovery key (AES-256-GCM + HKDF-SHA-512) and Ownerz stores ciphertext only, priced by size x retention and deleted at expiry. Only your browser can unlock it, after your wallet signs the Ownerz recovery message. TLS is hybrid X25519MLKEM768 where your client negotiates it; the envelope is PQC, the wallet signature is classical. When you use a saved provider key, that provider still sees your prompt and key account. Never save seeds or wallet private keys.";
const DAY = 86_400;
const now = () => Math.floor(Date.now() / 1000);

export function secretStorageQuoteCredits(sizeBytes: number, retentionDays: number): number {
  return secretVaultCredits(retentionDays, sizeBytes);
}
export function secretStorageExtendCredits(sizeBytes: number, days: number): number {
  if (!SECRET_STORAGE_RETENTION_DAYS.includes(days as never)) {
    throw new OwnerzError("invalid_retention", `days must be one of ${SECRET_STORAGE_RETENTION_DAYS.join(", ")}`);
  }
  return Math.ceil(Math.max(1, sizeBytes) / SECRET_VAULT.charsPerBlock)
    * Math.ceil(days / 30) * SECRET_VAULT.creditsPerBlock30Days;
}

async function tablesReady(env: Env): Promise<boolean> {
  try {
    const row = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'secret_storage_items'",
    ).first<Record<string, unknown>>();
    return Number(row?.n ?? 0) === 1;
  } catch { return false; }
}
async function requireTables(env: Env) {
  if (!await tablesReady(env)) {
    throw new OwnerzError("secret_storage_unavailable",
      "Secret Storage is not migrated yet on this deployment; no credits were charged. Keep the key in tab memory only for now.", 503);
  }
}

function parseKind(raw: unknown): string {
  const kind = typeof raw === "string" ? raw : "";
  if (!SECRET_STORAGE_KINDS.includes(kind as never)) {
    throw new OwnerzError("invalid_input",
      `kind must be one of ${SECRET_STORAGE_KINDS.join(", ")}; seeds and wallet private keys are refused`);
  }
  return kind;
}
function parseLabel(raw: unknown): string {
  const label = typeof raw === "string" ? raw.trim().slice(0, 80) : "";
  if (/seed|mnemonic|private[_ ]?key|sk-[A-Za-z0-9]{8,}|#k=/.test(label)) {
    throw new OwnerzError("seed_refused",
      "label must be a plain name, never a seed, wallet private key, provider key, or channel link secret", 400);
  }
  return label;
}
function parseProviderId(raw: unknown, kind: string): string | null {
  if (raw === undefined || raw === null || raw === "") {
    if (kind === "provider_key" || kind === "provider_profile") {
      throw new OwnerzError("invalid_input", "provider_id is required for provider keys/profiles");
    }
    return null;
  }
  const providerId = typeof raw === "string" ? raw : "";
  if (!AGENT_PROVIDERS.some((p) => p.id === providerId)) {
    throw new OwnerzError("invalid_input", "provider_id must be a registered Private Agent provider");
  }
  return providerId;
}
function parseRetention(raw: unknown): number {
  const days = Number(raw ?? 30);
  if (!SECRET_STORAGE_RETENTION_DAYS.includes(days as never)) {
    throw new OwnerzError("invalid_retention", `retention_days must be one of ${SECRET_STORAGE_RETENTION_DAYS.join(", ")}`);
  }
  return days;
}
function rejectPlaintextFields(input: Record<string, unknown>) {
  for (const field of ["plaintext", "secret", "value", "api_key", "provider_key", "seed", "mnemonic", "private_key", "signature"]) {
    if (field in input) {
      throw new OwnerzError("plaintext_refused",
        `Secret Storage never accepts ${field}; seal the payload in your browser to your recovery key and send only the envelope`, 400);
    }
  }
  if (input.not_seed_or_wallet_key !== true) {
    throw new OwnerzError("attestation_required",
      "Set not_seed_or_wallet_key=true: Secret Storage holds provider keys and accesses, never seeds, mnemonics or wallet private keys", 400);
  }
}

function itemView(row: Record<string, unknown>, includeEnvelope = false) {
  return {
    id: String(row.id),
    kind: String(row.kind),
    label: String(row.label ?? ""),
    provider_id: row.provider_id ? String(row.provider_id) : null,
    alg: String(row.alg),
    size_bytes: Number(row.size_bytes),
    credits_paid: Number(row.credits_paid),
    retention_days: Number(row.retention_days),
    created_at: Number(row.created_at),
    updated_at: Number(row.updated_at),
    expires_at: Number(row.expires_at),
    ...(includeEnvelope ? { envelope: JSON.parse(String(row.envelope)) as unknown } : {}),
    note: "Ciphertext only. Unlocks in your browser after your wallet signs the Ownerz recovery message; Ownerz cannot read it.",
  };
}

export async function quoteSecretStorage(env: Env, auth: AuthContext, input: Record<string, unknown>) {
  rejectPlaintextFields(input);
  const kind = parseKind(input.kind);
  parseLabel(input.label);
  const providerId = parseProviderId(input.provider_id, kind);
  const days = parseRetention(input.retention_days);
  const validated = validateRecoveryEnvelope(input.envelope);
  await requireRecoveryKeyForEnvelope(env, auth, authNetwork(auth), validated.recipientFingerprint);
  const credits = secretStorageQuoteCredits(validated.sizeBytes, days);
  return {
    kind, provider_id: providerId, retention_days: days,
    size_bytes: validated.sizeBytes, credits,
    usd_reference: credits / 100,
    price_basis: "size x retention (Secret Vault pricing)",
    note: SECRET_STORAGE_NOTE,
  };
}

export async function storeSecretStorageItem(env: Env, auth: AuthContext, input: Record<string, unknown>) {
  await requireTables(env);
  if (!auth.scopes.includes("tools:run")) throw new OwnerzError("forbidden", "API key cannot run tools", 403);
  rejectPlaintextFields(input);
  const kind = parseKind(input.kind);
  const label = parseLabel(input.label);
  const providerId = parseProviderId(input.provider_id, kind);
  const days = parseRetention(input.retention_days);
  const validated = validateRecoveryEnvelope(input.envelope);
  const network = authNetwork(auth);
  await requireRecoveryKeyForEnvelope(env, auth, network, validated.recipientFingerprint);
  const credits = secretStorageQuoteCredits(validated.sizeBytes, days);
  const totals = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM secret_storage_items WHERE account_id = ? AND network = ? AND deleted_at IS NULL AND expires_at > ?",
  ).bind(auth.accountId, network, now()).first<Record<string, unknown>>();
  if (Number(totals?.n ?? 0) >= SECRET_STORAGE_MAX_ITEMS) {
    throw new OwnerzError("secret_storage_cap_reached",
      `Secret Storage cap reached: ${SECRET_STORAGE_MAX_ITEMS} items per account/network`, 429);
  }
  const itemId = `sst_${randomToken(18)}`;
  const ts = now();
  await debitCredits(env, auth.accountId, network, credits, {
    apiKeyId: auth.apiKeyId, timestamp: ts,
    ledger: { kind: "secret_storage", reference: itemId, timestamp: ts },
  });
  try {
    const inserted = await env.DB.prepare(
      `INSERT INTO secret_storage_items
         (id, account_id, network, kind, label, provider_id, alg, envelope, size_bytes,
          recipient_fingerprint, credits_paid, retention_days, created_at, updated_at, expires_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE (SELECT COUNT(*) FROM secret_storage_items
                WHERE account_id = ? AND network = ? AND deleted_at IS NULL AND expires_at > ?) < ?`,
    ).bind(itemId, auth.accountId, network, kind, label, providerId, validated.alg,
      validated.envelopeJson, validated.sizeBytes, validated.recipientFingerprint,
      credits, days, ts, ts, ts + days * DAY,
      auth.accountId, network, ts, SECRET_STORAGE_MAX_ITEMS).run();
    if (!inserted.meta.changes) {
      throw new OwnerzError("secret_storage_cap_reached",
        `Secret Storage cap reached: ${SECRET_STORAGE_MAX_ITEMS} items per account/network`, 429);
    }
  } catch (error) {
    await refundCredits(env, auth.accountId, network, credits, {
      apiKeyId: auth.apiKeyId,
      ledger: { kind: "secret_storage_refund", reference: itemId, timestamp: now() },
    }).catch(() => undefined);
    throw error;
  }
  const row = await env.DB.prepare("SELECT * FROM secret_storage_items WHERE id = ?")
    .bind(itemId).first<Record<string, unknown>>();
  return { ...itemView(row!), credits_charged: credits, balance_credits: await availableCredits(env, auth) };
}

async function loadItem(env: Env, auth: AuthContext, itemId: string) {
  await requireTables(env);
  const row = await env.DB.prepare(
    "SELECT * FROM secret_storage_items WHERE id = ? AND account_id = ? AND network = ? AND deleted_at IS NULL",
  ).bind(itemId, auth.accountId, authNetwork(auth)).first<Record<string, unknown>>();
  if (!row) throw new OwnerzError("secret_storage_not_found", "Secret Storage item not found on this account/network", 404);
  if (Number(row.expires_at) <= now()) {
    throw new OwnerzError("secret_storage_expired", "Secret Storage retention expired; ciphertext is deleted", 410);
  }
  return row;
}

export async function listSecretStorageItems(env: Env, auth: AuthContext) {
  if (!await tablesReady(env)) return { available: false, items: [], note: SECRET_STORAGE_NOTE };
  const rows = await env.DB.prepare(
    `SELECT * FROM secret_storage_items
      WHERE account_id = ? AND network = ? AND deleted_at IS NULL AND expires_at > ?
      ORDER BY expires_at ASC LIMIT ${SECRET_STORAGE_MAX_ITEMS}`,
  ).bind(auth.accountId, authNetwork(auth), now()).all<Record<string, unknown>>();
  return { available: true, items: rows.results.map((r) => itemView(r)), note: SECRET_STORAGE_NOTE };
}

/** Owner fetch of own ciphertext envelope; decrypts only in browser. */
export async function fetchSecretStorageEnvelope(env: Env, auth: AuthContext, itemId: string) {
  const row = await loadItem(env, auth, itemId);
  return itemView(row, true);
}

export async function extendSecretStorageItem(
  env: Env, auth: AuthContext, itemId: string, input: Record<string, unknown>,
) {
  const row = await loadItem(env, auth, itemId);
  const days = parseRetention(input.days ?? input.retention_days);
  const credits = secretStorageExtendCredits(Number(row.size_bytes), days);
  if (input.quote_only === true) {
    return { id: itemId, days, credits, usd_reference: credits / 100,
      previous_expires_at: Number(row.expires_at),
      new_expires_at: Number(row.expires_at) + days * DAY };
  }
  const network = authNetwork(auth);
  const ts = now();
  await debitCredits(env, auth.accountId, network, credits, {
    apiKeyId: auth.apiKeyId, timestamp: ts, reverseOnLedgerFailure: true,
    ledger: { kind: "secret_storage_extend", reference: `${itemId}:${ts}:${days}`, timestamp: ts },
  });
  const updated = await env.DB.prepare(
    `UPDATE secret_storage_items
        SET expires_at = expires_at + ?, retention_days = retention_days + ?,
            credits_paid = credits_paid + ?, updated_at = ?
      WHERE id = ? AND account_id = ? AND network = ? AND deleted_at IS NULL
        AND expires_at = ? AND expires_at > ?`,
  ).bind(days * DAY, days, credits, ts, itemId, auth.accountId, network,
    Number(row.expires_at), ts).run();
  if (!updated.meta.changes) {
    await refundCredits(env, auth.accountId, network, credits, {
      apiKeyId: auth.apiKeyId,
      ledger: { kind: "secret_storage_extend_refund", reference: `${itemId}:${ts}:${days}`, timestamp: now() },
    }).catch(() => undefined);
    throw new OwnerzError("extension_conflict",
      "Secret Storage item changed concurrently or expired; credits refunded, quote again and retry.", 409);
  }
  const after = await env.DB.prepare("SELECT * FROM secret_storage_items WHERE id = ?")
    .bind(itemId).first<Record<string, unknown>>();
  return { ...itemView(after!), credits_charged: credits,
    previous_expires_at: Number(row.expires_at),
    new_expires_at: Number(row.expires_at) + days * DAY,
    balance_credits: await availableCredits(env, auth) };
}

export async function deleteSecretStorageItem(env: Env, auth: AuthContext, itemId: string) {
  await loadItem(env, auth, itemId);
  await env.DB.prepare(
    "UPDATE secret_storage_items SET deleted_at = ?, envelope = '{}' WHERE id = ? AND account_id = ? AND network = ?",
  ).bind(now(), itemId, auth.accountId, authNetwork(auth)).run();
  return { id: itemId, status: "deleted",
    note: "Ciphertext deleted. Anything already unlocked in a browser tab stays there until wiped." };
}

/** Cron cleanup: expired ciphertext is hard-cleared, rows pruned. */
export async function cleanupSecretStorage(env: Env): Promise<number> {
  if (!await tablesReady(env)) return 0;
  const ts = now();
  const cleared = await env.DB.prepare(
    "UPDATE secret_storage_items SET envelope = '{}', deleted_at = ? WHERE expires_at <= ? AND deleted_at IS NULL",
  ).bind(ts, ts).run();
  await env.DB.prepare(
    "DELETE FROM secret_storage_items WHERE deleted_at IS NOT NULL AND deleted_at < ?",
  ).bind(ts - 30 * DAY).run();
  return Number(cleared.meta.changes ?? 0);
}
