import { availableCredits, debitCredits, refundCredits } from "./balances";
import { recoveryStorageCredits } from "./channel-key-recovery";
import { sha512Hex } from "./crypto";
import { HOSTED_MEMORY, extendHostedMemory, hostedMemoryCredits } from "./hosted-memory";
import { authNetwork } from "./network";
import {
  extendPaidFileUnlock, paidFileUnlockExtensionCredits, quotePaidFileUnlockExtension,
} from "./paid-file-unlock";
import { channelCredits, extendPrivateChannel } from "./private-channels";
import {
  PROJECT_MEMORY, projectMemoryStorageBlocks,
} from "./project-memory";
import { SECRET_VAULT } from "./secret-vault";
import { extendSecretStorageItem, secretStorageExtendCredits } from "./secret-storage";
import { everydayObjectQuote, extendEverydayObject } from "./everyday-objects";
import { OwnerzError, type AuthContext, type Env } from "./types";

// Expiry Center: one account/network-scoped registry over every real
// Ownerz deadline. Adapters read safe metadata only (never ciphertext,
// content, key hashes, claim tokens, notes, or instructions) and reuse
// the existing quote/extend paths where they exist. Objects whose
// terms are hashed/signed or whose life is a security window are
// action-required or informational, never silently extended.

const DAY = 86_400;
const now = () => Math.floor(Date.now() / 1000);
const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;

export const EXPIRY_ITEM_TYPES = [
  "marketplace_listing", "private_channel", "channel_recovery_envelope",
  "channel_file", "secret_vault_item", "secret_vault_grant", "secret_storage_item",
  "hosted_memory", "project_memory_lot", "payment_link", "sign_link",
  "media_edit_link", "trial_credit_lot", "api_key", "oauth_grant",
  "blind_relay_job", "blind_relay_message", "trade_room",
  "marketplace_order", "marketplace_dispute_window", "soulbound_badge",
  "zor_session", "season_share_link", "external_tool_access", "job_result", "everyday_object",
] as const;
export type ExpiryItemType = typeof EXPIRY_ITEM_TYPES[number];
export type ExpiryClass = "extendable" | "action_required" | "informational";

export interface ExpiryItem {
  item_key: string;
  type: ExpiryItemType;
  id: string;
  title: string;
  status: string;
  classification: ExpiryClass;
  extendable: boolean;
  expires_at: number;
  seconds_remaining: number;
  urgency: "expired" | "grace" | "critical_24h" | "soon_7d" | "upcoming_30d" | "later";
  size_bytes: number | null;
  consequence: string;
  action_label: string;
  action_path: string;
  extend_options_days: number[];
  quote_options: { days: number; credits: number; usd_reference: number; new_expires_at: number }[];
  metadata: Record<string, string | number | boolean | null>;
}

type Row = Record<string, unknown>;
const num = (value: unknown, fallback = 0) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};
const text = (value: unknown, fallback = "") =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, 160) : fallback;

async function rows(env: Env, sql: string, ...binds: unknown[]): Promise<Row[]> {
  try {
    const result = await env.DB.prepare(sql).bind(...binds).all<Row>();
    return result.results ?? [];
  } catch {
    // A table from a newer migration may not exist in an older test DB.
    // Production migrations are applied before deploy; one missing
    // adapter must not hide every other deadline.
    return [];
  }
}
async function first(env: Env, sql: string, ...binds: unknown[]): Promise<Row | null> {
  const found = await rows(env, sql, ...binds);
  return found[0] ?? null;
}

function urgency(expiresAt: number, ts: number, graceUntil?: number): ExpiryItem["urgency"] {
  if (graceUntil && expiresAt <= ts && graceUntil > ts) return "grace";
  const left = expiresAt - ts;
  if (left <= 0) return "expired";
  if (left <= DAY) return "critical_24h";
  if (left <= 7 * DAY) return "soon_7d";
  if (left <= 30 * DAY) return "upcoming_30d";
  return "later";
}

function item(
  ts: number,
  input: Omit<ExpiryItem, "item_key" | "seconds_remaining" | "urgency" | "quote_options">
    & { grace_until?: number; quote_options?: ExpiryItem["quote_options"] },
): ExpiryItem {
  const { grace_until, ...rest } = input;
  return {
    ...rest,
    item_key: `${input.type}:${input.id}`,
    seconds_remaining: input.expires_at - ts,
    urgency: urgency(input.expires_at, ts, grace_until),
    quote_options: input.quote_options ?? [],
  };
}

function quoteOptions(
  expiresAt: number, options: number[], creditsFor: (days: number) => number,
): ExpiryItem["quote_options"] {
  return options.map((days) => {
    const credits = creditsFor(days);
    return { days, credits, usd_reference: credits / 100, new_expires_at: expiresAt + days * DAY };
  });
}

async function collect(env: Env, auth: AuthContext, origin: string): Promise<ExpiryItem[]> {
  const ts = now();
  const network = authNetwork(auth);
  const account = auth.accountId;
  const items: ExpiryItem[] = [];
  const add = (value: ExpiryItem) => { if (Number.isFinite(value.expires_at)) items.push(value); };

  // Marketplace / paid unlock listings.
  for (const row of await rows(env,
    `SELECT u.id, u.title, u.plaintext_size, u.visibility, u.sale_mode,
            u.downloads, u.sales_count, u.listed_at, u.delisted_at,
            u.dispute_status, u.dispute_until, u.expires_at, u.created_at,
            l.status AS link_status
       FROM paid_file_unlocks u
       LEFT JOIN payment_links l ON l.id = u.payment_link_id
      WHERE u.seller_account_id = ? AND u.network = ?
      ORDER BY u.expires_at ASC LIMIT 500`, account, network)) {
    const expires = num(row.expires_at);
    const active = String(row.link_status ?? "active") === "active" && expires > ts && !row.delisted_at;
    const options = active ? [1, 7, 30].filter((d) => expires + d * DAY <= ts + 90 * DAY) : [];
    add(item(ts, {
      type: "marketplace_listing", id: String(row.id),
      title: text(row.title, "Paid file listing"),
      status: expires <= ts ? "expired" : String(row.link_status ?? "active"),
      classification: options.length ? "extendable" : "action_required",
      extendable: options.length > 0, expires_at: expires,
      size_bytes: num(row.plaintext_size) || null,
      consequence: "Listing stops selling; stored ciphertext and key are cleaned up after any paid download window.",
      action_label: "Open listing", action_path: `/unlock/${encodeURIComponent(String(row.id))}`,
      extend_options_days: options,
      quote_options: quoteOptions(expires, options, (days) =>
        paidFileUnlockExtensionCredits(Math.max(1, num(row.plaintext_size)), days, row.visibility)),
      metadata: {
        visibility: text(row.visibility, "unlisted"), sale_mode: text(row.sale_mode, "sale"),
        downloads: num(row.downloads), sales_count: num(row.sales_count),
        listed_at: row.listed_at ? num(row.listed_at) : null,
      },
    }));
    if (row.dispute_until && String(row.dispute_status ?? "none") !== "none") {
      add(item(ts, {
        type: "marketplace_dispute_window", id: String(row.id),
        title: `${text(row.title, "Listing")} dispute window`,
        status: String(row.dispute_status), classification: "action_required",
        extendable: false, expires_at: num(row.dispute_until), size_bytes: null,
        consequence: "Dispute window closes; payout release follows the order rules.",
        action_label: "Open Marketplace", action_path: "/marketplace",
        extend_options_days: [], metadata: {},
      }));
    }
  }

  // Private channels, recovery envelopes, files.
  for (const row of await rows(env,
    `SELECT c.id, c.max_members, c.expires_at, c.created_at, c.status,
            (SELECT COUNT(*) FROM private_channel_messages m WHERE m.channel_id = c.id) AS messages,
            (SELECT COALESCE(SUM(plaintext_size),0) FROM private_channel_files f WHERE f.channel_id = c.id) AS file_bytes,
            (SELECT GROUP_CONCAT(plaintext_size) FROM private_channel_files f WHERE f.channel_id = c.id) AS file_sizes,
            (SELECT COUNT(*) FROM private_channel_key_envelopes e WHERE e.channel_id = c.id) AS envelopes,
            (SELECT GROUP_CONCAT(size_bytes) FROM private_channel_key_envelopes e WHERE e.channel_id = c.id) AS envelope_sizes
       FROM private_channels c
      WHERE c.account_id = ? AND c.network = ?
      ORDER BY c.expires_at ASC LIMIT 500`, account, network)) {
    const expires = num(row.expires_at);
    const options = expires > ts
      ? [1, 7].filter((d) => expires + d * DAY <= num(row.created_at) + 30 * DAY) : [];
    const envelopeSizes = String(row.envelope_sizes ?? "")
      .split(",").map((value) => num(value)).filter((value) => value > 0);
    const fileSizes = String(row.file_sizes ?? "")
      .split(",").map((value) => num(value)).filter((value) => value > 0);
    add(item(ts, {
      type: "private_channel", id: String(row.id), title: "Private channel",
      status: expires <= ts ? "expired" : "active",
      classification: options.length ? "extendable" : "action_required",
      extendable: options.length > 0, expires_at: expires,
      size_bytes: num(row.file_bytes) || null,
      consequence: "Channel, message/file ciphertext, and wallet recovery envelopes are hard-deleted.",
      action_label: "Open chats", action_path: "/chats",
      extend_options_days: options,
      quote_options: quoteOptions(expires, options, (days) =>
        channelCredits(days * DAY)
        + envelopeSizes.reduce((sum, size) =>
          sum + recoveryStorageCredits(Math.min(8192, Math.max(1, size)), days * DAY), 0)
        + fileSizes.reduce((sum, size) =>
          sum + Math.ceil(Math.max(1, size) / (1024 * 1024)) * days, 0)),
      metadata: {
        max_members: num(row.max_members), messages: num(row.messages),
        recovery_envelopes: num(row.envelopes),
        note: "Quote includes recovery-envelope storage when envelopes exist; exact quote is rechecked before charge.",
      },
    }));
  }
  for (const row of await rows(env,
    `SELECT channel_id, size_bytes, expires_at, alg
       FROM private_channel_key_envelopes
      WHERE account_id = ? AND network = ? ORDER BY expires_at ASC LIMIT 500`,
    account, network)) {
    add(item(ts, {
      type: "channel_recovery_envelope", id: String(row.channel_id),
      title: "Chat wallet recovery", status: num(row.expires_at) <= ts ? "expired" : "active",
      classification: "informational", extendable: false,
      expires_at: num(row.expires_at), size_bytes: num(row.size_bytes) || null,
      consequence: "Wallet recovery for this chat is deleted; the full channel link remains the other path. Extending the channel extends this envelope.",
      action_label: "Open chats", action_path: "/chats", extend_options_days: [],
      metadata: { alg: text(row.alg) },
    }));
  }
  for (const row of await rows(env,
    `SELECT f.id, f.channel_id, f.plaintext_size, f.expires_at, c.expires_at AS channel_expires_at
       FROM private_channel_files f
       JOIN private_channels c ON c.id = f.channel_id
      WHERE f.account_id = ? AND c.network = ?
      ORDER BY c.expires_at ASC LIMIT 500`, account, network)) {
    // Effective life follows the channel; the file row expiry is a
    // snapshot from upload and goes stale after a channel extension.
    const expires = num(row.channel_expires_at, num(row.expires_at));
    add(item(ts, {
      type: "channel_file", id: String(row.id), title: "Encrypted channel file",
      status: expires <= ts ? "expired" : "active",
      classification: "informational", extendable: false, expires_at: expires,
      size_bytes: num(row.plaintext_size) || null,
      consequence: "File ciphertext is deleted with its channel. Extending the channel extends the file.",
      action_label: "Open chats", action_path: "/chats", extend_options_days: [],
      metadata: { channel_id: String(row.channel_id) },
    }));
  }

  // Secret Vault items and grants.
  for (const row of await rows(env,
    `SELECT id, display_name, secret_type, alg, layer, byte_size,
            LENGTH(envelope_json) AS envelope_chars,
            retention_days, expires_at, deleted_at
       FROM secret_vault_items
      WHERE account_id = ? AND network = ? AND deleted_at IS NULL
      ORDER BY expires_at ASC LIMIT 500`, account, network)) {
    const expires = num(row.expires_at);
    const options = expires > ts ? [30, 90, 365] : [];
    const chars = Math.max(1, Math.min(SECRET_VAULT.maxEnvelopeBytes, num(row.envelope_chars, num(row.byte_size, 2048))));
    add(item(ts, {
      type: "secret_vault_item", id: String(row.id),
      title: text(row.display_name, "Vault secret"),
      status: expires <= ts ? "expired" : "active",
      classification: options.length ? "extendable" : "action_required",
      extendable: options.length > 0, expires_at: expires,
      size_bytes: num(row.byte_size) || null,
      consequence: "Ciphertext envelope is deleted and cannot be recovered from Ownerz.",
      action_label: "Open Vault", action_path: "/vault",
      extend_options_days: options,
      quote_options: quoteOptions(expires, options, (days) =>
        Math.ceil(chars / SECRET_VAULT.charsPerBlock)
        * Math.ceil(days / 30) * SECRET_VAULT.creditsPerBlock30Days),
      metadata: {
        secret_type: text(row.secret_type), layer: text(row.layer),
        retention_days: num(row.retention_days),
      },
    }));
  }
  for (const row of await rows(env,
    `SELECT id, item_id, agent_label, scope, uses, max_uses, status, expires_at
       FROM secret_vault_grants
      WHERE account_id = ? AND network = ? AND status IN ('pending','approved')
      ORDER BY expires_at ASC LIMIT 500`, account, network)) {
    add(item(ts, {
      type: "secret_vault_grant", id: String(row.id),
      title: `Vault grant${text(row.agent_label) ? `: ${text(row.agent_label)}` : ""}`,
      status: num(row.expires_at) <= ts ? "expired" : String(row.status),
      classification: "action_required", extendable: false,
      expires_at: num(row.expires_at), size_bytes: null,
      consequence: "Agent access ends and the wrapped grant copy is cleared. Issue a new grant if still needed.",
      action_label: "Open Vault", action_path: "/vault", extend_options_days: [],
      metadata: { scope: text(row.scope), uses: num(row.uses), max_uses: num(row.max_uses) },
    }));
  }

// Secret Storage items (BYOK keys/accesses sealed to recovery key).
  for (const row of await rows(env,
    `SELECT id, kind, label, provider_id, size_bytes, retention_days, expires_at
       FROM secret_storage_items
      WHERE account_id = ? AND network = ? AND deleted_at IS NULL
      ORDER BY expires_at ASC LIMIT 500`, account, network)) {
    const expires = num(row.expires_at);
    const options = expires > ts ? [30, 90, 365] : [];
    add(item(ts, {
      type: "secret_storage_item", id: String(row.id),
      title: text(row.label, "Secret Storage item"),
      status: expires <= ts ? "expired" : "active",
      classification: options.length ? "extendable" : "action_required",
      extendable: options.length > 0, expires_at: expires,
      size_bytes: num(row.size_bytes) || null,
      consequence: "Sealed ciphertext is deleted; the saved key/access cannot be recovered from Ownerz.",
      action_label: "Open Secret Storage", action_path: "/vault",
      extend_options_days: options,
      quote_options: quoteOptions(expires, options, (days) =>
        secretStorageExtendCredits(num(row.size_bytes, 2048), days)),
      metadata: {
        kind: text(row.kind), provider_id: text(row.provider_id) || null,
        retention_days: num(row.retention_days),
      },
    }));
  }

  // Hosted memory (network bound inside the envelope wrapper).
  for (const row of await rows(env,
    `SELECT id, byte_size, retention_days, extended_count, expires_at, grace_until
       FROM hosted_memories
      WHERE account_id = ?
        AND COALESCE(CASE WHEN json_valid(ciphertext)
          THEN json_extract(ciphertext, '$.network') END, 'starknet-sepolia') = ?
      ORDER BY expires_at ASC LIMIT 500`, account, network)) {
    const expires = num(row.expires_at);
    const grace = num(row.grace_until);
    const options = grace > ts ? [...HOSTED_MEMORY.extendOptionsDays] : [];
    add(item(ts, {
      type: "hosted_memory", id: String(row.id), title: "Hosted memory",
      status: expires > ts ? "active" : grace > ts ? "grace" : "expired",
      classification: options.length ? "extendable" : "action_required",
      extendable: options.length > 0, expires_at: expires, grace_until: grace,
      size_bytes: num(row.byte_size) || null,
      consequence: `After expiry there is a ${HOSTED_MEMORY.graceDays}-day grace period, then ciphertext is hard-deleted.`,
      action_label: "Open app", action_path: "/app",
      extend_options_days: options,
      quote_options: options.map((days) => {
        const credits = hostedMemoryCredits(num(row.byte_size), days);
        return {
          days, credits, usd_reference: credits / 100,
          new_expires_at: Math.max(ts, expires) + days * DAY,
        };
      }),
      metadata: {
        retention_days: num(row.retention_days),
        extended_count: num(row.extended_count), grace_until: grace,
      },
    }));
  }

  // Project Memory storage lots (ledger-encoded, content never deleted).
  {
    const totals = await first(env,
      `SELECT
         (SELECT COALESCE(SUM(byte_size),0) FROM project_memory_projects
           WHERE account_id = ? AND network = ? AND deleted_at IS NULL)
         + (SELECT COALESCE(SUM(byte_size),0) FROM project_memory_items
           WHERE account_id = ? AND network = ? AND deleted_at IS NULL) AS total_bytes`,
      account, network, account, network);
    const totalBytes = num(totals?.total_bytes);
    const requiredBlocks = totalBytes > 0 ? projectMemoryStorageBlocks(totalBytes) : 0;
    const lotRows = await rows(env,
      `SELECT kind, reference_id FROM ledger_entries
        WHERE account_id = ? AND network = ?
          AND kind IN ('project_memory','project_memory_refund')
          AND reference_id LIKE 'lot:v1:%'
        ORDER BY created_at DESC LIMIT 2000`, account, network);
    let covered = 0;
    let earliest: number | null = null;
    for (const row of lotRows) {
      const match = /^lot:v1:(\d+):(\d+):[a-f0-9]{32}$/.exec(String(row.reference_id));
      if (!match || num(match[2]) <= ts) continue;
      covered += String(row.kind) === "project_memory" ? num(match[1]) : -num(match[1]);
      if (String(row.kind) === "project_memory") {
        earliest = earliest === null ? num(match[2]) : Math.min(earliest, num(match[2]));
      }
    }
    covered = Math.max(0, covered);
    if (requiredBlocks > 0) {
      const expires = earliest ?? ts;
      const credits = requiredBlocks * Math.ceil(PROJECT_MEMORY.lotDays / PROJECT_MEMORY.lotPeriodDays);
      add(item(ts, {
        type: "project_memory_lot", id: "storage",
        title: "Project Memory storage",
        status: covered >= requiredBlocks && earliest && earliest > ts ? "active" : "renewal_due",
        classification: "extendable", extendable: true, expires_at: expires,
        size_bytes: totalBytes || null,
        consequence: "Content is never auto-deleted. After lot coverage lapses, the next write charges uncovered blocks for another 365 days.",
        action_label: "Open Projects", action_path: "/projects",
        extend_options_days: [365],
        quote_options: [{
          days: 365, credits, usd_reference: credits / 100,
          new_expires_at: Math.max(ts, expires) + 365 * DAY,
        }],
        metadata: {
          total_bytes: totalBytes, required_blocks: requiredBlocks,
          covered_blocks: covered, free_allowance_bytes: PROJECT_MEMORY.freeAllowanceBytes,
        },
      }));
    }
  }

  // Payment links (excluding unlock templates and marketplace orders,
  // which are represented by their own items).
  for (const row of await rows(env,
    `SELECT l.id, l.credits, l.currency, l.allowed_modes, l.status,
            l.expires_at, l.created_at
       FROM payment_links l
      WHERE l.creator_account_id = ? AND l.network = ?
        AND NOT EXISTS (SELECT 1 FROM paid_file_unlocks u WHERE u.payment_link_id = l.id)
        AND NOT EXISTS (SELECT 1 FROM marketplace_orders o WHERE o.payment_link_id = l.id)
      ORDER BY l.expires_at ASC LIMIT 500`, account, network)) {
    const expires = num(row.expires_at);
    const options = String(row.status) === "active" && expires > ts
      ? [1, 7, 30].filter((d) => expires + d * DAY <= num(row.created_at) + 30 * DAY) : [];
    add(item(ts, {
      type: "payment_link", id: String(row.id), title: "Payment link",
      status: expires <= ts && String(row.status) === "active" ? "expired" : String(row.status),
      classification: options.length ? "extendable" : "action_required",
      extendable: options.length > 0, expires_at: expires, size_bytes: null,
      consequence: "An expired unpaid link cannot be paid. Paid history and payout owed are not undone.",
      action_label: "Open links", action_path: "/links",
      extend_options_days: options,
      quote_options: quoteOptions(expires, options, () => 0),
      metadata: {
        reference_credits: num(row.credits), currency: text(row.currency, "USDC"),
        allowed_modes: text(row.allowed_modes, "both"),
      },
    }));
  }

  for (const row of await rows(env,
    `SELECT id, tool_id, action, amount_label, status, expires_at
       FROM sign_intents WHERE account_id = ? AND network = ? AND status = 'pending'
      ORDER BY expires_at ASC LIMIT 200`, account, network)) {
    add(item(ts, {
      type: "sign_link", id: String(row.id),
      title: `Sign link: ${text(row.action, text(row.tool_id, "action"))}`,
      status: num(row.expires_at) <= ts ? "expired" : "pending",
      classification: "action_required", extendable: false,
      expires_at: num(row.expires_at), size_bytes: null,
      consequence: "The signing link dies unsigned. Create a fresh intent from your agent.",
      action_label: "Open sign link", action_path: `/sign/${encodeURIComponent(String(row.id))}`,
      extend_options_days: [], metadata: { amount_label: text(row.amount_label) },
    }));
  }
  for (const row of await rows(env,
    `SELECT id, media_kind, title, return_mode, status, expires_at
       FROM media_edit_links
      WHERE account_id = ? AND network = ? AND status IN ('pending','opened')
      ORDER BY expires_at ASC LIMIT 200`, account, network)) {
    add(item(ts, {
      type: "media_edit_link", id: String(row.id),
      title: text(row.title, `Media edit (${text(row.media_kind, "media")})`),
      status: num(row.expires_at) <= ts ? "expired" : String(row.status),
      classification: "action_required", extendable: false,
      expires_at: num(row.expires_at), size_bytes: null,
      consequence: "The prepared edit task can no longer be opened or completed. Create a fresh edit link.",
      action_label: "Open My edits", action_path: "/media-studio",
      extend_options_days: [],
      metadata: { media_kind: text(row.media_kind), return_mode: text(row.return_mode) },
    }));
  }

  for (const row of await rows(env,
    `SELECT id, kind, slug, length(config_json) AS config_bytes, response_count, expires_at
       FROM everyday_objects
      WHERE owner_account_id = ? AND network = ?
      ORDER BY expires_at ASC LIMIT 200`, account, network)) {
    const expires = num(row.expires_at);
    const options = [1, 7, 30, 90];
    add(item(ts, {
      type: "everyday_object", id: String(row.id),
      title: `${text(row.kind, "Everyday object")} /${text(row.slug)}`,
      status: expires <= ts ? "expired" : "active",
      classification: "extendable", extendable: true,
      expires_at: expires, size_bytes: num(row.config_bytes),
      consequence: "The public link/page stops working and stored responses are deleted at expiry.",
      action_label: "Open tool", action_path: `/everyday/${text(row.kind)}`,
      extend_options_days: options,
      quote_options: quoteOptions(Math.max(ts, expires), options,
        (days) => everydayObjectQuote(num(row.config_bytes), days).credits),
      metadata: { kind: text(row.kind), slug: text(row.slug), response_count: num(row.response_count) },
    }));
  }
  for (const row of await rows(env,
    `SELECT id, kind, amount, remaining, expires_at FROM credit_lots
      WHERE account_id = ? AND network = ? AND remaining > 0 AND expires_at IS NOT NULL
      ORDER BY expires_at ASC LIMIT 200`, account, network)) {
    add(item(ts, {
      type: "trial_credit_lot", id: String(row.id), title: "Trial credits",
      status: num(row.expires_at) <= ts ? "expired" : "active",
      classification: "informational", extendable: false,
      expires_at: num(row.expires_at), size_bytes: null,
      consequence: "Unused mainnet trial credits are removed 30 days after the grant. Purchased credits do not expire.",
      action_label: "Open pricing", action_path: "/pricing", extend_options_days: [],
      metadata: { kind: text(row.kind), amount: num(row.amount), remaining: num(row.remaining) },
    }));
  }
  for (const row of await rows(env,
    `SELECT id, key_prefix, scopes, spending_cap_credits, spent_credits,
            expires_at, revoked_at, kind
       FROM api_keys
      WHERE account_id = ? AND network = ? AND kind IN ('user','trial','api_key')
        AND revoked_at IS NULL
      ORDER BY expires_at ASC LIMIT 200`, account, network)) {
    let scopes = "";
    try { scopes = (JSON.parse(String(row.scopes)) as string[]).join(" "); } catch { scopes = ""; }
    add(item(ts, {
      type: "api_key", id: String(row.id),
      title: `API key ${text(row.key_prefix)}`,
      status: num(row.expires_at) <= ts ? "expired" : "active",
      classification: "action_required", extendable: false,
      expires_at: num(row.expires_at), size_bytes: null,
      consequence: "This credential stops authenticating. Rotation cannot extend authority; create a new key before expiry.",
      action_label: "Open developers", action_path: "/developers", extend_options_days: [],
      metadata: {
        kind: text(row.kind), scopes,
        spending_cap_credits: num(row.spending_cap_credits),
        spent_credits: num(row.spent_credits),
      },
    }));
  }
  for (const row of await rows(env,
    `SELECT k.id, k.scopes, k.spending_cap_credits, k.spent_credits,
            k.expires_at,
            (SELECT c.client_name FROM oauth_tokens t
               LEFT JOIN oauth_clients c ON c.client_id = t.client_id
              WHERE t.api_key_id = k.id ORDER BY t.created_at DESC LIMIT 1) AS client_name,
            (SELECT MAX(t.expires_at) FROM oauth_tokens t
              WHERE t.api_key_id = k.id AND t.kind = 'refresh' AND t.revoked_at IS NULL) AS refresh_expires_at
       FROM api_keys k
      WHERE k.account_id = ? AND k.network = ? AND k.kind = 'oauth'
        AND k.revoked_at IS NULL
      ORDER BY k.expires_at ASC LIMIT 200`, account, network)) {
    add(item(ts, {
      type: "oauth_grant", id: String(row.id),
      title: `Agent access${text(row.client_name) ? `: ${text(row.client_name)}` : ""}`,
      status: num(row.expires_at) <= ts ? "expired" : "active",
      classification: "action_required", extendable: false,
      expires_at: num(row.expires_at), size_bytes: null,
      consequence: "The agent grant ends and the human must re-authorize. Short-lived access tokens are not listed separately.",
      action_label: "Open developers", action_path: "/developers", extend_options_days: [],
      metadata: {
        spending_cap_credits: num(row.spending_cap_credits),
        spent_credits: num(row.spent_credits),
        refresh_expires_at: row.refresh_expires_at ? num(row.refresh_expires_at) : null,
      },
    }));
  }

  // Blind Relay: network is proven by the billing ledger row for jobs;
  // the legacy mailbox predates network binding and is Sepolia-only.
  for (const row of await rows(env,
    `SELECT j.id, j.tool, j.status, j.request_plaintext_bytes,
            j.result_plaintext_bytes, j.expires_at
       FROM blind_relay_jobs j
       JOIN ledger_entries l ON l.reference_id = j.id
        AND l.account_id = j.account_id AND l.network = ?
        AND l.kind IN ('blind_relay','blind_relay_refund')
      WHERE j.account_id = ? AND j.status IN ('queued','running','accepted')
      GROUP BY j.id ORDER BY j.expires_at ASC LIMIT 200`, network, account)) {
    add(item(ts, {
      type: "blind_relay_job", id: String(row.id), title: "Blind Relay job",
      status: num(row.expires_at) <= ts ? "expired" : String(row.status),
      classification: "informational", extendable: false,
      expires_at: num(row.expires_at),
      size_bytes: num(row.request_plaintext_bytes) || null,
      consequence: "Ciphertext chunks are deleted; an unfinished job is refunded under Blind Relay rules.",
      action_label: "Open Blind Relay", action_path: "/blind-relay",
      extend_options_days: [], metadata: { tool: text(row.tool) },
    }));
  }
  if (network === "starknet-sepolia") {
    for (const row of await rows(env,
      `SELECT m.id, LENGTH(m.ciphertext) AS size_chars, m.expires_at
         FROM blind_relay_messages m
         JOIN blind_relay_nodes n ON n.id = m.node_id
        WHERE n.account_id = ? AND m.delivered_at IS NULL
        ORDER BY m.expires_at ASC LIMIT 200`, account)) {
      add(item(ts, {
        type: "blind_relay_message", id: String(row.id), title: "Blind Relay mailbox message",
        status: num(row.expires_at) <= ts ? "expired" : "queued",
        classification: "informational", extendable: false,
        expires_at: num(row.expires_at), size_bytes: num(row.size_chars) || null,
        consequence: "Undelivered ciphertext is deleted.",
        action_label: "Open Blind Relay", action_path: "/blind-relay",
        extend_options_days: [], metadata: {},
      }));
    }
  }

  if (network === "starknet-sepolia") {
    for (const row of await rows(env,
      `SELECT DISTINCT r.id, r.title, r.status, r.expires_at
         FROM trade_rooms r
         LEFT JOIN trade_room_signers s ON s.room_id = r.id
        WHERE (r.created_by_account_id = ? OR s.account_id = ?)
          AND r.status IN ('open','locked')
        ORDER BY r.expires_at ASC LIMIT 200`, account, account)) {
      add(item(ts, {
        type: "trade_room", id: String(row.id),
        title: text(row.title, "Trade room"), status: String(row.status),
        classification: "action_required", extendable: false,
        expires_at: num(row.expires_at), size_bytes: null,
        consequence: "Room expires, chat is deleted, and awaiting-lock intents move to refund pending. Expiry is bound in the terms hash, so extending needs a new room.",
        action_label: "Open trade", action_path: `/trade/${encodeURIComponent(String(row.id))}`,
        extend_options_days: [], metadata: {},
      }));
    }
  }

  for (const row of await rows(env,
    `SELECT o.id, o.status, o.expires_at, o.dispute_deadline, o.download_until,
            o.currency, o.reference_cents, o.downloads, o.max_downloads,
            o.seller_account_id, o.buyer_account_id, u.title
       FROM marketplace_orders o
       LEFT JOIN paid_file_unlocks u ON u.id = o.unlock_id
      WHERE o.network = ? AND (o.seller_account_id = ? OR o.buyer_account_id = ?)
        AND o.status IN ('intent','paid_hold','disputed')
      ORDER BY o.expires_at ASC LIMIT 500`, network, account, account)) {
    const role = String(row.seller_account_id) === account ? "seller" : "buyer";
    if (String(row.status) === "intent") {
      add(item(ts, {
        type: "marketplace_order", id: String(row.id),
        title: `Marketplace order: ${text(row.title, "listing")}`,
        status: num(row.expires_at) <= ts ? "expired" : "intent",
        classification: "action_required", extendable: false,
        expires_at: num(row.expires_at), size_bytes: null,
        consequence: "Unpaid order expires and its reserved sales slot is released.",
        action_label: "Open Marketplace", action_path: "/marketplace",
        extend_options_days: [],
        metadata: { role, currency: text(row.currency), reference_cents: num(row.reference_cents) },
      }));
    }
    if (row.dispute_deadline && ["paid_hold", "disputed"].includes(String(row.status))) {
      add(item(ts, {
        type: "marketplace_dispute_window", id: String(row.id),
        title: `Dispute window: ${text(row.title, "order")}`,
        status: String(row.status), classification: "action_required",
        extendable: false, expires_at: num(row.dispute_deadline), size_bytes: null,
        consequence: "Buyer dispute closes and payout can release under the order rules.",
        action_label: "Open Marketplace", action_path: "/marketplace",
        extend_options_days: [], metadata: { role },
      }));
    }
    if (row.download_until && role === "buyer") {
      add(item(ts, {
        type: "marketplace_order", id: `${row.id}:download`,
        title: `Download window: ${text(row.title, "order")}`,
        status: String(row.status), classification: "action_required",
        extendable: false, expires_at: num(row.download_until), size_bytes: null,
        consequence: "Download access for this order closes.",
        action_label: "Open Marketplace", action_path: "/marketplace",
        extend_options_days: [],
        metadata: { role, downloads: num(row.downloads), max_downloads: num(row.max_downloads) },
      }));
    }
  }

  for (const row of await rows(env,
    `SELECT id, name, event_name, max_claims, status, expires_at
       FROM soulbound_badges
      WHERE creator_account_id = ? AND network = ? AND status = 'active'
      ORDER BY expires_at ASC LIMIT 200`, account, network)) {
    add(item(ts, {
      type: "soulbound_badge", id: String(row.id),
      title: `Badge claims: ${text(row.name, "badge")}`,
      status: num(row.expires_at) <= ts ? "expired" : "active",
      classification: "action_required", extendable: false,
      expires_at: num(row.expires_at), size_bytes: null,
      consequence: "New claims close. Minted soulbound tokens remain. Expiry is hashed into badge terms, so a longer window needs a new badge.",
      action_label: "Open badges", action_path: "/badges", extend_options_days: [],
      metadata: { event_name: text(row.event_name), max_claims: num(row.max_claims) },
    }));
  }

  // ZOR network is proven by its billing ledger row.
  for (const row of await rows(env,
    `SELECT z.id, z.pack_minutes, z.requests_used, z.requests_cap,
            z.bytes_used, z.bytes_cap, z.extensions_used, z.status, z.expires_at
       FROM zor_sessions z
       JOIN ledger_entries l ON l.account_id = z.account_id AND l.network = ?
        AND (l.reference_id = z.id OR l.reference_id LIKE z.id || ':ext%')
      WHERE z.account_id = ? AND z.status = 'active'
      GROUP BY z.id ORDER BY z.expires_at ASC LIMIT 100`, network, account)) {
    add(item(ts, {
      type: "zor_session", id: String(row.id), title: "ZOR browser session",
      status: num(row.expires_at) <= ts ? "expired" : "active",
      classification: "action_required", extendable: false,
      expires_at: num(row.expires_at), size_bytes: num(row.bytes_used) || null,
      consequence: "Browsing stops. Extend from the ZOR tool with its session token, or buy a new pack.",
      action_label: "Open app", action_path: "/app", extend_options_days: [],
      metadata: {
        pack_minutes: num(row.pack_minutes),
        requests_used: num(row.requests_used), requests_cap: num(row.requests_cap),
        extensions_used: num(row.extensions_used),
      },
    }));
  }

  if (network === "starknet-sepolia") {
    for (const row of await rows(env,
      `SELECT expires_at, created_at FROM season_share_links WHERE account_id = ? LIMIT 1`,
      account)) {
      add(item(ts, {
        type: "season_share_link", id: "share", title: "Season 1 share link",
        status: num(row.expires_at) <= ts ? "expired" : "active",
        classification: "action_required", extendable: false,
        expires_at: num(row.expires_at), size_bytes: null,
        consequence: "Share-link clicks stop counting. Points do not expire.",
        action_label: "Open Season 1", action_path: "/season-1",
        extend_options_days: [], metadata: {},
      }));
    }
  }

  for (const row of await rows(env,
    `SELECT id, tool_id, status, amount_atomic, currency, expires_at, access_expires_at
       FROM external_tool_payments
      WHERE creator_account_id = ? AND network = ?
        AND status IN ('quoted','paid')
      ORDER BY expires_at ASC LIMIT 200`, account, network)) {
    const access = row.access_expires_at ? num(row.access_expires_at) : null;
    add(item(ts, {
      type: "external_tool_access", id: String(row.id),
      title: `External tool ${access ? "access" : "quote"}: ${text(row.tool_id, "tool")}`,
      status: String(row.status), classification: "action_required",
      extendable: false, expires_at: access ?? num(row.expires_at), size_bytes: null,
      consequence: access
        ? "The one-time invocation access expires unused."
        : "The unpaid external-tool quote and its payment link expire.",
      action_label: "Open tools", action_path: "/tools", extend_options_days: [],
      metadata: { currency: text(row.currency) },
    }));
  }

  for (const row of await rows(env,
    `SELECT id, tool_id, status, result_expires_at FROM jobs
      WHERE account_id = ? AND network = ? AND result_expires_at IS NOT NULL
        AND result_ciphertext IS NOT NULL AND status IN ('delivered','completed','settled')
      ORDER BY result_expires_at ASC LIMIT 200`, account, network)) {
    add(item(ts, {
      type: "job_result", id: String(row.id),
      title: `Tool result: ${text(row.tool_id, "tool")}`,
      status: num(row.result_expires_at) <= ts ? "expired" : "available",
      classification: "informational", extendable: false,
      expires_at: num(row.result_expires_at), size_bytes: null,
      consequence: "The encrypted stored result is deleted. The signed receipt remains.",
      action_label: "Open app", action_path: "/app", extend_options_days: [],
      metadata: {},
    }));
  }

  void origin;
  return items;
}

export interface ExpiryFilters {
  window?: unknown;
  type?: unknown;
  extendable_only?: unknown;
  status?: unknown;
  search?: unknown;
  sort?: unknown;
  limit?: unknown;
  offset?: unknown;
}

function boundedInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export async function listExpiringItems(
  env: Env, auth: AuthContext, input: ExpiryFilters = {}, origin = "",
) {
  const ts = now();
  const all = await collect(env, auth, origin);
  const window = String(input.window ?? "30d");
  if (!["24h", "7d", "30d", "all", "expired"].includes(window)) {
    throw new OwnerzError("invalid_input", "window must be 24h, 7d, 30d, all, or expired");
  }
  const type = input.type === undefined || input.type === "" ? null : String(input.type);
  if (type && !(EXPIRY_ITEM_TYPES as readonly string[]).includes(type)) {
    throw new OwnerzError("invalid_input", `type must be one of ${EXPIRY_ITEM_TYPES.join(", ")}`);
  }
  const status = input.status === undefined || input.status === "" ? null : String(input.status).slice(0, 64);
  const search = String(input.search ?? "").trim().toLowerCase().slice(0, 128);
  const extendableOnly = input.extendable_only === true || input.extendable_only === "true" || input.extendable_only === 1;
  const sort = String(input.sort ?? "soonest");
  if (!["soonest", "latest", "size", "quote"].includes(sort)) {
    throw new OwnerzError("invalid_input", "sort must be soonest, latest, size, or quote");
  }
  const horizon = window === "24h" ? ts + DAY
    : window === "7d" ? ts + 7 * DAY
    : window === "30d" ? ts + 30 * DAY : null;
  let filtered = all.filter((entry) => {
    if (window === "expired") {
      if (!(entry.expires_at <= ts && entry.urgency !== "grace")) return false;
    } else if (horizon !== null && entry.expires_at > horizon && entry.urgency !== "grace") {
      return false;
    }
    if (type && entry.type !== type) return false;
    if (extendableOnly && !entry.extendable) return false;
    if (status && entry.status !== status && entry.urgency !== status
        && entry.classification !== status) return false;
    if (search && !`${entry.title} ${entry.type} ${entry.id} ${entry.status}`
      .toLowerCase().includes(search)) return false;
    return true;
  });
  const quoteOf = (entry: ExpiryItem) =>
    entry.quote_options.length ? Math.min(...entry.quote_options.map((q) => q.credits)) : Number.MAX_SAFE_INTEGER;
  filtered = filtered.sort((a, b) => {
    if (sort === "latest") return b.expires_at - a.expires_at;
    if (sort === "size") return (b.size_bytes ?? -1) - (a.size_bytes ?? -1) || a.expires_at - b.expires_at;
    if (sort === "quote") return quoteOf(a) - quoteOf(b) || a.expires_at - b.expires_at;
    // Soonest first; grace/expired surface before future deadlines.
    return a.expires_at - b.expires_at;
  });
  const limit = boundedInt(input.limit, 50, 1, 100);
  const offset = boundedInt(input.offset, 0, 0, 10_000);
  const page = filtered.slice(offset, offset + limit);
  const counts = {
    total: all.length,
    expired: all.filter((e) => e.urgency === "expired").length,
    grace: all.filter((e) => e.urgency === "grace").length,
    within_24h: all.filter((e) => e.expires_at > ts && e.expires_at <= ts + DAY).length,
    within_7d: all.filter((e) => e.expires_at > ts && e.expires_at <= ts + 7 * DAY).length,
    within_30d: all.filter((e) => e.expires_at > ts && e.expires_at <= ts + 30 * DAY).length,
    extendable: all.filter((e) => e.extendable).length,
    action_required: all.filter((e) => e.classification === "action_required" && e.expires_at > ts).length,
  };
  return {
    network: authNetwork(auth),
    generated_at: ts,
    window, sort, limit, offset,
    total_filtered: filtered.length,
    has_more: offset + page.length < filtered.length,
    counts,
    items: page,
    note: "Metadata only: no content, ciphertext, secrets, key hashes, or bearer tokens. Soonest first by default. Exact quote is rechecked before any charge.",
  };
}

export async function expiringSoonCount(env: Env, auth: AuthContext): Promise<number> {
  const result = await listExpiringItems(env, auth, { window: "7d", limit: 1 });
  return result.counts.within_7d + result.counts.grace + result.counts.expired;
}

function parseItemRef(input: Record<string, unknown>): { type: ExpiryItemType; id: string; days: number } {
  const type = String(input.item_type ?? input.type ?? "");
  if (!(EXPIRY_ITEM_TYPES as readonly string[]).includes(type)) {
    throw new OwnerzError("invalid_input", `item_type must be one of ${EXPIRY_ITEM_TYPES.join(", ")}`);
  }
  const id = String(input.item_id ?? input.id ?? "").trim();
  if (!id || id.length > 160) throw new OwnerzError("invalid_input", "item_id is required (at most 160 characters)");
  const days = Math.floor(Number(input.days ?? 7));
  if (!Number.isInteger(days) || days < 1 || days > 365) {
    throw new OwnerzError("invalid_input", "days must be an integer from 1 to 365");
  }
  return { type: type as ExpiryItemType, id, days };
}

async function findItem(env: Env, auth: AuthContext, type: string, id: string, origin: string) {
  const all = await collect(env, auth, origin);
  const found = all.find((entry) => entry.type === type && entry.id === id);
  if (!found) throw new OwnerzError("expiring_item_not_found", "Expiring item not found for this account on this network", 404);
  return found;
}

function renewalUrl(origin: string, type: string, id: string, days: number): string {
  const base = origin || "https://ownerz.naiamstudio.com";
  return `${base}/expiring?item=${encodeURIComponent(`${type}:${id}`)}&days=${days}`;
}

export async function quoteExtendItem(
  env: Env, auth: AuthContext, input: Record<string, unknown>, origin = "",
) {
  const { type, id, days } = parseItemRef(input);
  const entry = await findItem(env, auth, type, id, origin);
  if (!entry.extendable) {
    return {
      item: entry, extendable: false, days, credits: null,
      human_renewal_url: renewalUrl(origin, type, id, days),
      note: "This deadline cannot be extended in place. Use the action shown; security windows and hashed terms are never silently extended.",
    };
  }
  if (!entry.extend_options_days.includes(days)) {
    throw new OwnerzError("invalid_input",
      `days must be one of ${entry.extend_options_days.join(", ")} for ${type}`);
  }
  let credits = entry.quote_options.find((q) => q.days === days)?.credits ?? null;
  let exact: Record<string, unknown> | null = null;
  if (type === "marketplace_listing") {
    exact = await quotePaidFileUnlockExtension(env, auth, id, { days }) as Record<string, unknown>;
    credits = num(exact.credits);
  }
  const newExpiresAt = type === "hosted_memory" || type === "project_memory_lot" || type === "everyday_object"
    ? Math.max(now(), entry.expires_at) + days * DAY
    : entry.expires_at + days * DAY;
  return {
    item: entry, extendable: true, days, credits,
    usd_reference: credits === null ? null : credits / 100,
    previous_expires_at: entry.expires_at, new_expires_at: newExpiresAt,
    human_renewal_url: renewalUrl(origin, type, id, days),
    exact_quote: exact,
    note: credits === 0
      ? "Free extension, confirmed before it applies."
      : "Exact credits quoted before charge; trial credits cannot pay for storage objects.",
  };
}

async function claimExtension(
  env: Env, auth: AuthContext, type: string, id: string, days: number,
  credits: number, idempotencyKey: string,
): Promise<{ replay: Record<string, unknown> | null; extensionId: string }> {
  const network = authNetwork(auth);
  const inputHash = await sha512Hex(`${type}:${id}:${days}:${credits}`);
  const existing = await first(env,
    `SELECT * FROM expiry_extensions
      WHERE account_id = ? AND network = ? AND idempotency_key = ?`,
    auth.accountId, network, idempotencyKey);
  if (existing) {
    if (String(existing.input_hash) !== inputHash) {
      throw new OwnerzError("idempotency_conflict", "Idempotency key was already used with different input", 409);
    }
    if (String(existing.status) === "completed" && existing.result_json) {
      return {
        replay: { ...(JSON.parse(String(existing.result_json)) as Record<string, unknown>),
          already_extended: true, credits_charged: 0 },
        extensionId: String(existing.id),
      };
    }
    throw new OwnerzError("extension_in_progress",
      "This extension is already in progress or failed; check the item before retrying with a new idempotency key.", 409);
  }
  const extensionId = newId("expiry_ext");
  try {
    await env.DB.prepare(
      `INSERT INTO expiry_extensions
         (id, account_id, network, item_type, item_id, days, credits,
          idempotency_key, input_hash, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
    ).bind(extensionId, auth.accountId, network, type, id, days, credits,
      idempotencyKey, inputHash, now()).run();
  } catch {
    throw new OwnerzError("extension_in_progress",
      "This extension was already submitted; check the item expiry before retrying.", 409);
  }
  return { replay: null, extensionId };
}

async function finishExtension(
  env: Env, extensionId: string, ok: boolean, result?: Record<string, unknown>,
) {
  await env.DB.prepare(
    `UPDATE expiry_extensions
        SET status = ?, result_json = ?, completed_at = ?
      WHERE id = ? AND status = 'pending'`,
  ).bind(ok ? "completed" : "failed",
    ok && result ? JSON.stringify(result).slice(0, 8_000) : null,
    now(), extensionId).run().catch(() => undefined);
}

async function extendVaultItem(
  env: Env, auth: AuthContext, id: string, days: number, credits: number,
) {
  const network = authNetwork(auth);
  const row = await first(env,
    `SELECT id, byte_size, expires_at, retention_days FROM secret_vault_items
      WHERE id = ? AND account_id = ? AND network = ? AND deleted_at IS NULL`,
    id, auth.accountId, network);
  if (!row) throw new OwnerzError("expiring_item_not_found", "Vault item not found", 404);
  const ts = now();
  if (num(row.expires_at) <= ts) throw new OwnerzError("secret_expired", "Vault retention already expired; store it again", 410);
  await debitCredits(env, auth.accountId, network, credits, {
    apiKeyId: auth.apiKeyId, timestamp: ts, reverseOnLedgerFailure: true,
    ledger: { kind: "secret_vault_extend", reference: `${id}:${ts}:${days}`, timestamp: ts },
  });
  const updated = await env.DB.prepare(
    `UPDATE secret_vault_items
        SET expires_at = expires_at + ?, retention_days = retention_days + ?,
            credits_paid = credits_paid + ?
      WHERE id = ? AND account_id = ? AND network = ? AND deleted_at IS NULL
        AND expires_at = ? AND expires_at > ?`,
  ).bind(days * DAY, days, credits, id, auth.accountId, network,
    num(row.expires_at), ts).run();
  if (!updated.meta.changes) {
    await refundCredits(env, auth.accountId, network, credits, {
      apiKeyId: auth.apiKeyId,
      ledger: { kind: "secret_vault_extend_refund", reference: `${id}:${ts}:${days}`, timestamp: now() },
    }).catch(() => undefined);
    throw new OwnerzError("extension_conflict", "Vault item changed concurrently or expired; credits refunded, quote again and retry.", 409);
  }
  return {
    previous_expires_at: num(row.expires_at),
    new_expires_at: num(row.expires_at) + days * DAY,
  };
}

async function extendPaymentLink(
  env: Env, auth: AuthContext, id: string, days: number,
) {
  const network = authNetwork(auth);
  const row = await first(env,
    `SELECT id, status, expires_at, created_at FROM payment_links
      WHERE id = ? AND creator_account_id = ? AND network = ?`,
    id, auth.accountId, network);
  if (!row) throw new OwnerzError("expiring_item_not_found", "Payment link not found", 404);
  const ts = now();
  const newExpires = num(row.expires_at) + days * DAY;
  if (String(row.status) !== "active" || num(row.expires_at) <= ts) {
    throw new OwnerzError("link_not_extendable", "Only an active unexpired payment link can be extended", 409);
  }
  if (newExpires > num(row.created_at) + 30 * DAY) {
    throw new OwnerzError("link_not_extendable", "Payment links can live at most 30 days from creation; create a new link.", 409);
  }
  const updated = await env.DB.prepare(
    `UPDATE payment_links SET expires_at = ?
      WHERE id = ? AND creator_account_id = ? AND network = ?
        AND status = 'active' AND expires_at = ? AND expires_at > ?`,
  ).bind(newExpires, id, auth.accountId, network, num(row.expires_at), ts).run();
  if (!updated.meta.changes) {
    throw new OwnerzError("extension_conflict", "Payment link changed concurrently; quote again and retry.", 409);
  }
  return { previous_expires_at: num(row.expires_at), new_expires_at: newExpires };
}

async function extendProjectLot(
  env: Env, auth: AuthContext, entry: ExpiryItem, credits: number,
) {
  const network = authNetwork(auth);
  const ts = now();
  const requiredBlocks = num(entry.metadata.required_blocks);
  if (requiredBlocks <= 0 || credits <= 0) {
    throw new OwnerzError("not_extendable", "Project Memory is inside the free allowance; no lot renewal is needed.", 409);
  }
  const lotExpiresAt = Math.max(ts, entry.expires_at) + PROJECT_MEMORY.lotDays * DAY;
  const reference = `lot:v1:${requiredBlocks}:${lotExpiresAt}:${crypto.randomUUID().replaceAll("-", "")}`;
  await debitCredits(env, auth.accountId, network, credits, {
    apiKeyId: auth.apiKeyId, timestamp: ts, reverseOnLedgerFailure: true,
    ledger: { kind: "project_memory", reference, timestamp: ts },
  });
  return { previous_expires_at: entry.expires_at, new_expires_at: lotExpiresAt, lot_reference: reference };
}

export async function extendExpiringItem(
  env: Env, auth: AuthContext, input: Record<string, unknown>, origin = "",
) {
  const { type, id, days } = parseItemRef(input);
  const idempotencyKey = String(input.idempotency_key ?? "").trim();
  if (!idempotencyKey || idempotencyKey.length > 128) {
    throw new OwnerzError("invalid_input", "idempotency_key is required (at most 128 characters)");
  }
  const quote = await quoteExtendItem(env, auth, { item_type: type, item_id: id, days }, origin);
  if (!quote.extendable || quote.credits === null) {
    return {
      status: "not_extendable", extended: false, item: quote.item,
      human_renewal_url: quote.human_renewal_url, note: quote.note,
    };
  }
  const credits = quote.credits;
  // Agent authority: paid extends need a spending scope and cap room.
  // Without it, prepare the human renewal link instead of charging.
  if (credits > 0 && auth.authMethod !== "session") {
    const key = await first(env,
      "SELECT spent_credits, spending_cap_credits FROM api_keys WHERE id = ?",
      auth.apiKeyId).catch(() => null);
    const spent = num(key?.spent_credits);
    const cap = num(key?.spending_cap_credits, auth.spendingCapCredits);
    const scoped = auth.scopes.includes("tools:run") || auth.scopes.includes("topup:create");
    if (!scoped || spent + credits > cap) {
      return {
        status: "human_approval_required", extended: false, credits,
        usd_reference: credits / 100, item: quote.item,
        human_renewal_url: quote.human_renewal_url,
        note: "This credential cannot spend for this extension. Send the human renewal link; the human confirms the exact quote in Expiry Center.",
      };
    }
  }

  if (type === "marketplace_listing") {
    const result = await extendPaidFileUnlock(env, auth, id,
      { days, idempotency_key: idempotencyKey }, origin) as Record<string, unknown>;
    return {
      status: "extended", extended: true, item_type: type, item_id: id, days,
      credits_charged: num(result.credits_charged, credits),
      previous_expires_at: result.previous_expires_at ?? quote.previous_expires_at,
      new_expires_at: result.new_expires_at ?? quote.new_expires_at,
      balance_credits: result.balance_credits ?? await availableCredits(env, auth),
      already_extended: Boolean(result.already_extended),
    };
  }

  const claim = await claimExtension(env, auth, type, id, days, credits, idempotencyKey);
  if (claim.replay) return claim.replay;
  try {
    let outcome: Record<string, unknown>;
    if (type === "private_channel") {
      const result = await extendPrivateChannel(env, auth, id,
        { extend_seconds: days * DAY }, origin) as Record<string, unknown>;
      outcome = {
        previous_expires_at: quote.previous_expires_at,
        new_expires_at: num(result.expires_at, quote.new_expires_at),
        credits_charged: num(result.credits_charged, credits),
        price_breakdown: result.price_breakdown ?? null,
      };
    } else if (type === "hosted_memory") {
      const result = await extendHostedMemory(env, auth,
        { memory_id: id, days }) as Record<string, unknown>;
      const memory = (result.memory ?? {}) as Record<string, unknown>;
      outcome = {
        previous_expires_at: quote.previous_expires_at,
        new_expires_at: num(memory.expires_at, quote.new_expires_at),
        credits_charged: num(result.credits_charged, credits),
      };
    } else if (type === "secret_vault_item") {
      outcome = await extendVaultItem(env, auth, id, days, credits);
    } else if (type === "secret_storage_item") {
      const result = await extendSecretStorageItem(env, auth, id, { days }) as Record<string, unknown>;
      outcome = {
        previous_expires_at: num(result.previous_expires_at, quote.previous_expires_at),
        new_expires_at: num(result.new_expires_at, quote.new_expires_at),
        credits_charged: num(result.credits_charged, credits),
      };
    } else if (type === "payment_link") {
      outcome = await extendPaymentLink(env, auth, id, days);
    } else if (type === "project_memory_lot") {
      outcome = await extendProjectLot(env, auth, quote.item, credits);
    } else if (type === "everyday_object") {
      const result = await extendEverydayObject(env, auth, id, days) as Record<string, unknown>;
      outcome = {
        previous_expires_at: quote.previous_expires_at,
        new_expires_at: num(result.expires_at, quote.new_expires_at),
        credits_charged: num(result.credits_charged, credits),
      };
    } else {
      throw new OwnerzError("not_extendable", `${type} cannot be extended in place`, 409);
    }
    // Exact-quote guard: if a concurrent change made the underlying
    // extend charge more than the confirmed quote, refund the
    // difference so the human/agent never pays above the quote.
    const actualCredits = num(outcome.credits_charged, credits);
    if (actualCredits > credits) {
      await refundCredits(env, auth.accountId, authNetwork(auth),
        actualCredits - credits, {
          apiKeyId: auth.apiKeyId,
          ledger: { kind: "expiry_extend_quote_guard_refund",
            reference: `${type}:${id}:${claim.extensionId}`, timestamp: now() },
        }).catch(() => undefined);
    }
    const chargedCredits = Math.min(actualCredits, credits);
    const result = {
      status: "extended", extended: true, already_extended: false,
      item_type: type, item_id: id, days, credits_charged: chargedCredits,
      usd_reference: chargedCredits / 100,
      previous_expires_at: outcome.previous_expires_at,
      new_expires_at: outcome.new_expires_at,
      balance_credits: await availableCredits(env, auth),
      ...(outcome.price_breakdown ? { price_breakdown: outcome.price_breakdown } : {}),
    };
    await finishExtension(env, claim.extensionId, true, result);
    return result;
  } catch (error) {
    await finishExtension(env, claim.extensionId, false);
    throw error;
  }
}

export async function bulkQuoteExtend(
  env: Env, auth: AuthContext, input: Record<string, unknown>, origin = "",
) {
  const items = Array.isArray(input.items) ? input.items.slice(0, 20) : [];
  if (!items.length) throw new OwnerzError("invalid_input", "items must be a non-empty array (max 20)");
  const quotes = [];
  let total = 0;
  for (const raw of items) {
    const entry = (raw ?? {}) as Record<string, unknown>;
    try {
      const quote = await quoteExtendItem(env, auth, entry, origin);
      quotes.push({
        item_type: quote.item.type, item_id: quote.item.id, days: quote.days,
        extendable: quote.extendable, credits: quote.credits,
        new_expires_at: quote.extendable ? quote.new_expires_at : null,
        error: null,
      });
      total += quote.credits ?? 0;
    } catch (error) {
      quotes.push({
        item_type: String(entry.item_type ?? entry.type ?? ""),
        item_id: String(entry.item_id ?? entry.id ?? ""),
        days: num(entry.days, 7), extendable: false, credits: null,
        new_expires_at: null,
        error: error instanceof Error ? error.message : "Quote failed",
      });
    }
  }
  return {
    quotes, total_credits: total, usd_reference: total / 100,
    note: "Bulk extend runs sequentially after one confirmation. Each item is quoted again before its charge; partial results are reported, never silent.",
  };
}

export async function bulkExtendItems(
  env: Env, auth: AuthContext, input: Record<string, unknown>, origin = "",
) {
  const items = Array.isArray(input.items) ? input.items.slice(0, 20) : [];
  if (!items.length) throw new OwnerzError("invalid_input", "items must be a non-empty array (max 20)");
  const bulkKey = String(input.idempotency_key ?? "").trim();
  if (!bulkKey || bulkKey.length > 96) {
    throw new OwnerzError("invalid_input", "idempotency_key is required (at most 96 characters)");
  }
  if (input.confirm !== true) {
    const quote = await bulkQuoteExtend(env, auth, input, origin);
    return { status: "confirmation_required", ...quote };
  }
  const results = [];
  let charged = 0;
  for (const [index, raw] of items.entries()) {
    const entry = (raw ?? {}) as Record<string, unknown>;
    try {
      const result = await extendExpiringItem(env, auth, {
        ...entry, idempotency_key: `${bulkKey}:${index}`,
      }, origin) as Record<string, unknown>;
      results.push({
        item_type: String(entry.item_type ?? entry.type ?? ""),
        item_id: String(entry.item_id ?? entry.id ?? ""),
        ok: result.extended === true, ...result,
      });
      charged += num(result.credits_charged);
    } catch (error) {
      results.push({
        item_type: String(entry.item_type ?? entry.type ?? ""),
        item_id: String(entry.item_id ?? entry.id ?? ""),
        ok: false,
        error: error instanceof Error ? error.message : "Extension failed",
        code: error instanceof OwnerzError ? error.code : "internal_error",
      });
    }
  }
  return {
    status: "completed", results,
    succeeded: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    total_credits_charged: charged, usd_reference: charged / 100,
    balance_credits: await availableCredits(env, auth),
    note: "Sequential confirmed bulk extend. Failed items were not silently charged; each success/failure is listed.",
  };
}


/** Cron cleanup: idempotency records are kept 90 days, then removed.
 *  Result JSON is metadata only; no content is ever stored here. */
export async function cleanupExpiryExtensions(env: Env): Promise<void> {
  await env.DB.prepare(
    "DELETE FROM expiry_extensions WHERE created_at < ?",
  ).bind(now() - 90 * DAY).run().catch(() => undefined);
}
