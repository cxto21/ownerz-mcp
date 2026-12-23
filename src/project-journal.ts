import { sha512Hex, timingSafeEqual } from "./crypto";
import { authNetwork, type Network } from "./network";
import { OwnerzError, type AuthContext, type Env } from "./types";

// Project Journal: an append-only, hash-chained log per Project Memory
// project (migration 0050). Agents and people append entries (notes,
// decisions, task events, status changes); every entry commits to its
// predecessor, so editing, reordering, or dropping a stored entry
// breaks verification. A snapshot hash commits to the whole chain head
// and can be anchored outside the database (receipt, export).
//
// Hash format v1 (versioned algorithm id on every row, per the
// PQC-ready standard; SHA-512 is the commitment hash, this is a hash
// chain, not a signature):
//   genesis  = SHA-512("ownerz:project-journal:genesis:v1\n" + canonical(scope))
//   entry    = SHA-512("ownerz:project-journal:entry:v1\n" + canonical({
//                v, alg, account_id, network, project_id, seq, entry_id,
//                kind, title, body, metadata, actor_id, created_at,
//                prev_hash }))
//   snapshot = SHA-512("ownerz:project-journal:snapshot:v1\n" + canonical({
//                account_id, network, project_id, entry_count, head_seq,
//                head_hash }))
// canonical() is JSON with object keys sorted recursively, no
// whitespace. seq is 1-based and contiguous per (account, network,
// project); the first entry's prev_hash is the scope genesis hash, so
// identical content in two projects never produces the same chain.
//
// Honest limits: content is account-private plaintext in D1, scoped to
// the account and the credential network; it is not end-to-end
// encrypted and must never hold secrets (Secret Vault is for those).
// The chain is tamper-evident, not tamper-proof: database triggers
// abort UPDATE/DELETE, but an operator with raw database access could
// drop them and recompute a chain. Anchoring the snapshot hash outside
// this table is what detects such a rewrite. Entries are never edited
// or deleted through this module; corrections are new entries.
//
// This module charges no credits and is not wired into the catalog
// yet; pricing and tool registration are an integration decision.
export const PROJECT_JOURNAL = {
  maxEntriesPerProject: 10_000,
  maxEntriesPerAccount: 20_000,
  maxAccountBytes: 10_000_000,
  maxTitleChars: 200,
  maxBodyChars: 20_000,
  maxKindChars: 48,
  maxMetadataBytes: 4_096,
  maxMetadataDepth: 5,
  maxMetadataNodes: 256,
  maxMetadataStringChars: 1_024,
  maxMetadataKeyChars: 64,
  defaultLimit: 50,
  maxLimit: 100,
  maxOffset: 10_000,
  verifyPageSize: 200,
  appendAttempts: 5,
} as const;

export const JOURNAL_ENTRY_VERSION = 1;
export const JOURNAL_HASH_ALG = "sha512";

const HASH_RE = /^[0-9a-f]{128}$/;
const KIND_RE = /^[a-z][a-z0-9_]{0,47}$/;
const now = () => Math.floor(Date.now() / 1000);
const byteLen = (value: string) => new TextEncoder().encode(value).length;

export interface JournalScope {
  account_id: string;
  network: Network;
  project_id: string;
}

export interface JournalEntry {
  entry_id: string;
  account_id: string;
  network: Network;
  project_id: string;
  seq: number;
  kind: string;
  title: string;
  body: string;
  metadata: Record<string, unknown>;
  actor_id: string;
  entry_version: number;
  hash_alg: string;
  prev_hash: string;
  entry_hash: string;
  byte_size: number;
  created_at: number;
}

export interface JournalVerifyResult {
  valid: boolean;
  account_id: string;
  network: Network;
  project_id: string;
  entry_count: number;
  head_seq: number;
  head_hash: string;
  /** Present only when valid; null for a broken chain. */
  snapshot_hash: string | null;
  broken_at_seq: number | null;
  reason: string | null;
  credits_charged: 0;
}

export interface JournalSnapshot {
  account_id: string;
  network: Network;
  project_id: string;
  entry_count: number;
  head_seq: number;
  head_hash: string;
  snapshot_hash: string;
  verified: true;
  credits_charged: 0;
}

// --- Canonical encoding -------------------------------------------------

/**
 * Validate a JSON value against the metadata bounds and return its
 * canonical encoding (keys sorted recursively, no whitespace). Rejects
 * anything JSON cannot represent exactly (undefined, functions,
 * bigint, non-finite numbers, cycles) so the stored bytes and the hash
 * preimage can never disagree.
 */
export function canonicalJournalJson(value: unknown): string {
  let nodes = 0;
  const seen = new Set<object>();
  const encode = (input: unknown, depth: number): string => {
    nodes += 1;
    if (nodes > PROJECT_JOURNAL.maxMetadataNodes || depth > PROJECT_JOURNAL.maxMetadataDepth) {
      throw new OwnerzError("invalid_input", "metadata is too deeply nested or has too many values");
    }
    if (input === null) return "null";
    if (typeof input === "boolean") return input ? "true" : "false";
    if (typeof input === "number") {
      if (!Number.isFinite(input)) throw new OwnerzError("invalid_input", "metadata numbers must be finite");
      return JSON.stringify(input);
    }
    if (typeof input === "string") {
      if (input.length > PROJECT_JOURNAL.maxMetadataStringChars) {
        throw new OwnerzError("input_too_large", `metadata strings exceed ${PROJECT_JOURNAL.maxMetadataStringChars} characters`, 413);
      }
      return JSON.stringify(input);
    }
    if (Array.isArray(input)) {
      if (seen.has(input)) throw new OwnerzError("invalid_input", "metadata must not contain cycles");
      seen.add(input);
      const encoded = `[${input.map((item) => encode(item, depth + 1)).join(",")}]`;
      seen.delete(input);
      return encoded;
    }
    if (typeof input === "object") {
      const proto = Object.getPrototypeOf(input) as unknown;
      if (proto !== Object.prototype && proto !== null) {
        throw new OwnerzError("invalid_input", "metadata must be plain JSON data");
      }
      if (seen.has(input)) throw new OwnerzError("invalid_input", "metadata must not contain cycles");
      seen.add(input);
      const record = input as Record<string, unknown>;
      const parts: string[] = [];
      for (const key of Object.keys(record).sort()) {
        if (key.length > PROJECT_JOURNAL.maxMetadataKeyChars) {
          throw new OwnerzError("invalid_input", `metadata keys exceed ${PROJECT_JOURNAL.maxMetadataKeyChars} characters`);
        }
        parts.push(`${JSON.stringify(key)}:${encode(record[key], depth + 1)}`);
      }
      seen.delete(input);
      return `{${parts.join(",")}}`;
    }
    throw new OwnerzError("invalid_input", "metadata must be plain JSON data");
  };
  return encode(value, 0);
}

/** Canonical JSON for hash preimages: same encoder, no metadata caps
 * on the outer object (its fields are already bounded individually),
 * but nested metadata was validated before it reaches here. */
function preimageJson(fields: Record<string, unknown>): string {
  const parts = Object.keys(fields).sort().map((key) => {
    const value = fields[key];
    const encoded = value !== null && typeof value === "object"
      ? canonicalJournalJson(value)
      : JSON.stringify(value);
    return `${JSON.stringify(key)}:${encoded}`;
  });
  return `{${parts.join(",")}}`;
}

// --- Hash primitives ------------------------------------------------------

function assertScope(scope: JournalScope): JournalScope {
  if (!scope || typeof scope.account_id !== "string" || !scope.account_id
      || scope.account_id.length > 128
      || (scope.network !== "starknet-sepolia" && scope.network !== "starknet-mainnet")
      || typeof scope.project_id !== "string" || !scope.project_id
      || scope.project_id.length > 128) {
    throw new OwnerzError("invalid_input", "journal scope requires account_id, a known network, and project_id");
  }
  return scope;
}

/** prev_hash of seq 1: binds the chain to its account/network/project. */
export async function journalGenesisHash(scope: JournalScope): Promise<string> {
  assertScope(scope);
  return sha512Hex(`ownerz:project-journal:genesis:v1\n${preimageJson({
    account_id: scope.account_id, network: scope.network, project_id: scope.project_id,
  })}`);
}

export interface JournalEntryHashFields extends JournalScope {
  seq: number;
  entry_id: string;
  kind: string;
  title: string;
  body: string;
  metadata: Record<string, unknown>;
  actor_id: string;
  created_at: number;
  prev_hash: string;
}

/** SHA-512 commitment for one entry; see the format note at the top. */
export async function computeJournalEntryHash(fields: JournalEntryHashFields): Promise<string> {
  assertScope(fields);
  return sha512Hex(`ownerz:project-journal:entry:v1\n${preimageJson({
    v: JOURNAL_ENTRY_VERSION, alg: JOURNAL_HASH_ALG,
    account_id: fields.account_id, network: fields.network, project_id: fields.project_id,
    seq: fields.seq, entry_id: fields.entry_id, kind: fields.kind,
    title: fields.title, body: fields.body, metadata: fields.metadata,
    actor_id: fields.actor_id, created_at: fields.created_at, prev_hash: fields.prev_hash,
  })}`);
}

/**
 * Snapshot hash over a verified chain head. entry_count must equal
 * head_seq (contiguous seq from 1; an empty chain is 0/0 with the
 * genesis hash as head), so a snapshot can never commit to a chain
 * with a gap.
 */
export async function journalSnapshotHash(input: JournalScope & {
  entry_count: number; head_seq: number; head_hash: string;
}): Promise<string> {
  assertScope(input);
  if (!Number.isInteger(input.entry_count) || !Number.isInteger(input.head_seq)
      || input.entry_count < 0 || input.entry_count !== input.head_seq
      || input.entry_count > PROJECT_JOURNAL.maxEntriesPerProject
      || !HASH_RE.test(input.head_hash)) {
    throw new OwnerzError("invalid_input", "snapshot requires entry_count = head_seq within bounds and a SHA-512 head_hash");
  }
  return sha512Hex(`ownerz:project-journal:snapshot:v1\n${preimageJson({
    account_id: input.account_id, network: input.network, project_id: input.project_id,
    entry_count: input.entry_count, head_seq: input.head_seq, head_hash: input.head_hash,
  })}`);
}

// --- Chain verification (pure) -------------------------------------------

type BrokenReason =
  | "malformed_entry" | "unsupported_version" | "scope_mismatch"
  | "seq_gap" | "prev_hash_mismatch" | "entry_hash_mismatch"
  | "entry_cap_exceeded";

/** Returns the failure reason for one entry, or null when it links. */
async function checkEntry(
  entry: JournalEntry, scope: JournalScope, expectedSeq: number, expectedPrev: string,
): Promise<BrokenReason | null> {
  if (!entry || typeof entry !== "object"
      || typeof entry.entry_id !== "string" || !entry.entry_id || entry.entry_id.length > 128
      || !Number.isInteger(entry.seq) || entry.seq < 1
      || typeof entry.kind !== "string" || !KIND_RE.test(entry.kind)
      || typeof entry.title !== "string" || !entry.title || entry.title.length > PROJECT_JOURNAL.maxTitleChars
      || typeof entry.body !== "string" || entry.body.length > PROJECT_JOURNAL.maxBodyChars
      || !entry.metadata || typeof entry.metadata !== "object" || Array.isArray(entry.metadata)
      || typeof entry.actor_id !== "string" || !entry.actor_id || entry.actor_id.length > 128
      || !Number.isInteger(entry.created_at) || entry.created_at <= 0
      || typeof entry.prev_hash !== "string" || !HASH_RE.test(entry.prev_hash)
      || typeof entry.entry_hash !== "string" || !HASH_RE.test(entry.entry_hash)) {
    return "malformed_entry";
  }
  if (entry.entry_version !== JOURNAL_ENTRY_VERSION || entry.hash_alg !== JOURNAL_HASH_ALG) {
    return "unsupported_version";
  }
  if (entry.account_id !== scope.account_id || entry.network !== scope.network
      || entry.project_id !== scope.project_id) {
    return "scope_mismatch";
  }
  if (entry.seq !== expectedSeq) return "seq_gap";
  if (!timingSafeEqual(entry.prev_hash, expectedPrev)) return "prev_hash_mismatch";
  let recomputed: string;
  try {
    recomputed = await computeJournalEntryHash(entry);
  } catch {
    return "malformed_entry";
  }
  if (!timingSafeEqual(recomputed, entry.entry_hash)) return "entry_hash_mismatch";
  return null;
}

async function verifyResult(
  scope: JournalScope, valid: boolean, entryCount: number, headHash: string,
  brokenAtSeq: number | null, reason: BrokenReason | null,
): Promise<JournalVerifyResult> {
  return {
    valid, account_id: scope.account_id, network: scope.network, project_id: scope.project_id,
    entry_count: entryCount, head_seq: entryCount, head_hash: headHash,
    snapshot_hash: valid
      ? await journalSnapshotHash({ ...scope, entry_count: entryCount, head_seq: entryCount, head_hash: headHash })
      : null,
    broken_at_seq: brokenAtSeq, reason, credits_charged: 0,
  };
}

/**
 * Verify an in-memory chain (entries in seq order) against its scope.
 * The scope defaults to the first entry's; pass it explicitly to verify
 * an empty chain or to pin the expected account/network/project.
 */
export async function verifyJournalChain(
  entries: JournalEntry[], scope?: JournalScope,
): Promise<JournalVerifyResult> {
  if (!Array.isArray(entries)) throw new OwnerzError("invalid_input", "entries must be an array");
  if (entries.length > PROJECT_JOURNAL.maxEntriesPerProject) {
    throw new OwnerzError("input_too_large",
      `a journal chain holds at most ${PROJECT_JOURNAL.maxEntriesPerProject} entries`, 413);
  }
  const resolved = assertScope(scope ?? (entries[0]
    ? { account_id: entries[0].account_id, network: entries[0].network, project_id: entries[0].project_id }
    : (() => { throw new OwnerzError("invalid_input", "scope is required to verify an empty chain"); })()));
  let prev = await journalGenesisHash(resolved);
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index] as JournalEntry;
    const reason = await checkEntry(entry, resolved, index + 1, prev);
    if (reason) {
      const brokenAt = Number.isInteger(entry?.seq) ? entry.seq : index + 1;
      return verifyResult(resolved, false, index, prev, brokenAt, reason);
    }
    prev = entry.entry_hash;
  }
  return verifyResult(resolved, true, entries.length, prev, null, null);
}

// --- Input validation ------------------------------------------------------

function scalarText(value: unknown, field: string): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "object") throw new OwnerzError("invalid_input", `${field} must be a string`);
  return String(value);
}

function idOf(value: unknown, field: string): string {
  const id = scalarText(value, field).trim();
  if (!id) throw new OwnerzError("invalid_input", `${field} is required`);
  if (id.length > 128) throw new OwnerzError("invalid_input", `${field} is too long`);
  return id;
}

interface EntryInput {
  kind: string; title: string; body: string;
  metadata: Record<string, unknown>; metadataJson: string;
  idempotencyKey: string | null;
}

function entryInputOf(input: Record<string, unknown>): EntryInput {
  const kind = scalarText(input.kind, "kind").trim().toLowerCase() || "note";
  if (!KIND_RE.test(kind)) {
    throw new OwnerzError("invalid_input",
      "kind must start with a letter and contain only lowercase letters, digits, and underscores (max 48 characters)");
  }
  const title = scalarText(input.title, "title").trim();
  if (!title) throw new OwnerzError("invalid_input", "title is required");
  if (title.length > PROJECT_JOURNAL.maxTitleChars) {
    throw new OwnerzError("input_too_large", `title exceeds ${PROJECT_JOURNAL.maxTitleChars} characters`, 413);
  }
  const body = scalarText(input.body, "body");
  if (body.length > PROJECT_JOURNAL.maxBodyChars) {
    throw new OwnerzError("input_too_large", `body exceeds ${PROJECT_JOURNAL.maxBodyChars.toLocaleString("en-US")} characters`, 413);
  }
  const rawMetadata = input.metadata ?? {};
  if (typeof rawMetadata !== "object" || Array.isArray(rawMetadata)) {
    throw new OwnerzError("invalid_input", "metadata must be a JSON object");
  }
  const metadataJson = canonicalJournalJson(rawMetadata);
  if (byteLen(metadataJson) > PROJECT_JOURNAL.maxMetadataBytes) {
    throw new OwnerzError("input_too_large", `metadata exceeds ${PROJECT_JOURNAL.maxMetadataBytes.toLocaleString("en-US")} bytes`, 413);
  }
  // Hash and store the canonical form, so key order never matters.
  const metadata = JSON.parse(metadataJson) as Record<string, unknown>;
  const key = scalarText(input.idempotency_key, "idempotency_key").trim();
  if (key.length > 128) throw new OwnerzError("invalid_input", "idempotency_key is too long");
  return { kind, title, body, metadata, metadataJson, idempotencyKey: key || null };
}

function scopeOf(auth: AuthContext, projectId: string): JournalScope {
  const accountId = typeof auth?.accountId === "string" ? auth.accountId.trim() : "";
  if (!accountId || accountId.length > 128) {
    throw new OwnerzError("forbidden", "Authenticated account is required", 403);
  }
  return { account_id: accountId, network: authNetwork(auth), project_id: projectId };
}

function requireWriteScope(auth: AuthContext): string {
  if (!auth.scopes?.includes("tools:run")) {
    throw new OwnerzError("forbidden", "API key cannot run tools", 403);
  }
  const actorId = typeof auth.apiKeyId === "string" ? auth.apiKeyId.trim() : "";
  if (!actorId || actorId.length > 128) {
    throw new OwnerzError("forbidden", "Authenticated credential is required", 403);
  }
  return actorId;
}

function entryView(row: Record<string, unknown>, full = true) {
  let metadata: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(String(row.metadata_json ?? "{}")) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      metadata = parsed as Record<string, unknown>;
    }
  } catch { /* a corrupt metadata cell verifies as malformed below */ }
  const base = {
    entry_id: String(row.id), project_id: String(row.project_id),
    seq: Number(row.seq), kind: String(row.kind), title: String(row.title),
    metadata, actor_id: String(row.actor_id),
    entry_version: Number(row.entry_version), hash_alg: String(row.hash_alg),
    prev_hash: String(row.prev_hash), entry_hash: String(row.entry_hash),
    byte_size: Number(row.byte_size ?? 0), created_at: Number(row.created_at),
  };
  return full ? { ...base, body: String(row.body ?? "") } : base;
}

/** Stored row as a verifiable entry; corrupt cells stay corrupt so
 * verification fails closed instead of silently normalizing them. */
function rowEntry(row: Record<string, unknown>): JournalEntry {
  let metadata: Record<string, unknown> = {};
  let metadataOk = true;
  try {
    const parsed = JSON.parse(String(row.metadata_json ?? "")) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      metadata = parsed as Record<string, unknown>;
    } else metadataOk = false;
  } catch { metadataOk = false; }
  return {
    entry_id: String(row.id ?? ""), account_id: String(row.account_id ?? ""),
    network: row.network as Network, project_id: String(row.project_id ?? ""),
    seq: Number(row.seq), kind: String(row.kind ?? ""), title: String(row.title ?? ""),
    body: String(row.body ?? ""), metadata: metadataOk ? metadata : (null as unknown as Record<string, unknown>),
    actor_id: String(row.actor_id ?? ""), entry_version: Number(row.entry_version),
    hash_alg: String(row.hash_alg ?? ""), prev_hash: String(row.prev_hash ?? ""),
    entry_hash: String(row.entry_hash ?? ""), byte_size: Number(row.byte_size ?? 0),
    created_at: Number(row.created_at),
  };
}

async function loadEntry(env: Env, scope: JournalScope, entryId: string) {
  const row = await env.DB.prepare(
    `SELECT * FROM project_journal_entries
      WHERE id = ? AND account_id = ? AND network = ? AND project_id = ?`,
  ).bind(entryId, scope.account_id, scope.network, scope.project_id)
    .first<Record<string, unknown>>();
  if (!row) throw new OwnerzError("journal_entry_not_found", "Journal entry not found", 404);
  return row;
}

async function replayIfStored(
  env: Env, scope: JournalScope, key: string | null, inputHash: string,
): Promise<Record<string, unknown> | null> {
  if (!key) return null;
  const existing = await env.DB.prepare(
    `SELECT * FROM project_journal_entries
      WHERE account_id = ? AND network = ? AND project_id = ? AND idempotency_key = ?`,
  ).bind(scope.account_id, scope.network, scope.project_id, key)
    .first<Record<string, unknown>>();
  if (!existing) return null;
  if (!timingSafeEqual(String(existing.input_hash ?? ""), inputHash)) {
    throw new OwnerzError("idempotency_conflict", "Idempotency key was already used with different input", 409);
  }
  return existing;
}

// --- Append -----------------------------------------------------------------

/**
 * Append one entry to a project's journal. The project must exist for
 * this account on this network (Project Memory, migration 0049); the
 * entry is chained onto the current head in one atomic insert that
 * also enforces the per-project and per-account caps. Concurrent
 * appends racing for the same seq lose on the unique index and retry
 * on the new head (bounded attempts), so the chain never forks.
 * Retrying with the same idempotency_key and input returns the stored
 * entry instead of appending twice.
 */
export async function appendProjectJournalEntry(
  env: Env, auth: AuthContext, projectIdRaw: unknown, input: Record<string, unknown>,
) {
  const actorId = requireWriteScope(auth);
  const projectId = idOf(projectIdRaw ?? input.project_id, "project_id");
  const scope = scopeOf(auth, projectId);
  const entry = entryInputOf(input);
  const byteSize = byteLen(entry.kind) + byteLen(entry.title)
    + byteLen(entry.body) + byteLen(entry.metadataJson);
  const inputHash = await sha512Hex(`ownerz:project-journal:input:v1\n${preimageJson({
    project_id: projectId, kind: entry.kind, title: entry.title,
    body: entry.body, metadata: entry.metadata,
  })}`);
  const entryId = `jrn_${crypto.randomUUID().replaceAll("-", "")}`;
  const createdAt = now();

  for (let attempt = 0; attempt < PROJECT_JOURNAL.appendAttempts; attempt += 1) {
    const replay = await replayIfStored(env, scope, entry.idempotencyKey, inputHash);
    if (replay) {
      return { ...entryView(replay), already_stored: true, credits_charged: 0 };
    }
    const project = await env.DB.prepare(
      `SELECT id FROM project_memory_projects
        WHERE id = ? AND account_id = ? AND network = ? AND deleted_at IS NULL`,
    ).bind(projectId, scope.account_id, scope.network).first();
    if (!project) {
      throw new OwnerzError("project_not_found", "Project not found for this account on this network", 404);
    }
    const head = await env.DB.prepare(
      `SELECT seq, entry_hash FROM project_journal_entries
        WHERE account_id = ? AND network = ? AND project_id = ?
        ORDER BY seq DESC LIMIT 1`,
    ).bind(scope.account_id, scope.network, projectId)
      .first<{ seq: number; entry_hash: string }>();
    const seq = Number(head?.seq ?? 0) + 1;
    const prevHash = head ? String(head.entry_hash) : await journalGenesisHash(scope);
    const entryHash = await computeJournalEntryHash({
      ...scope, seq, entry_id: entryId, kind: entry.kind, title: entry.title,
      body: entry.body, metadata: entry.metadata, actor_id: actorId,
      created_at: createdAt, prev_hash: prevHash,
    });
    try {
      // Atomic caps: count/byte checks, project existence, and the
      // insert are one statement, so concurrent appends cannot both
      // pass and overshoot a cap.
      const inserted = await env.DB.prepare(
        `INSERT INTO project_journal_entries
           (id, account_id, network, project_id, seq, kind, title, body,
            metadata_json, actor_id, entry_version, hash_alg, prev_hash,
            entry_hash, byte_size, idempotency_key, input_hash, created_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
          WHERE EXISTS (SELECT 1 FROM project_memory_projects
                         WHERE id = ? AND account_id = ? AND network = ?
                           AND deleted_at IS NULL)
            AND (SELECT COUNT(*) FROM project_journal_entries
                  WHERE account_id = ? AND network = ? AND project_id = ?) < ?
            AND (SELECT COUNT(*) FROM project_journal_entries
                  WHERE account_id = ? AND network = ?) < ?
            AND (SELECT COALESCE(SUM(byte_size), 0) FROM project_journal_entries
                  WHERE account_id = ? AND network = ?) + ? <= ?`,
      ).bind(entryId, scope.account_id, scope.network, projectId, seq,
        entry.kind, entry.title, entry.body, entry.metadataJson, actorId,
        JOURNAL_ENTRY_VERSION, JOURNAL_HASH_ALG, prevHash, entryHash, byteSize,
        entry.idempotencyKey, inputHash, createdAt,
        projectId, scope.account_id, scope.network,
        scope.account_id, scope.network, projectId, PROJECT_JOURNAL.maxEntriesPerProject,
        scope.account_id, scope.network, PROJECT_JOURNAL.maxEntriesPerAccount,
        scope.account_id, scope.network, byteSize, PROJECT_JOURNAL.maxAccountBytes).run();
      if (!inserted.meta.changes) {
        const stillThere = await env.DB.prepare(
          `SELECT id FROM project_memory_projects
            WHERE id = ? AND account_id = ? AND network = ? AND deleted_at IS NULL`,
        ).bind(projectId, scope.account_id, scope.network).first();
        if (!stillThere) {
          throw new OwnerzError("project_not_found", "Project not found for this account on this network", 404);
        }
        throw new OwnerzError("project_journal_cap_reached",
          `Project Journal cap reached (${PROJECT_JOURNAL.maxEntriesPerProject.toLocaleString("en-US")} entries per project, ${PROJECT_JOURNAL.maxEntriesPerAccount.toLocaleString("en-US")} entries / 10 MB per account on this network). Entries are append-only and cannot be deleted to free space. No credits were charged.`, 429);
      }
    } catch (error) {
      if (error instanceof OwnerzError) throw error;
      // A concurrent append took this seq/prev_hash (or the same
      // idempotency key): loop re-reads the head and retries, and the
      // replay check at the top returns the winner for key retries.
      if (error instanceof Error && /unique constraint/i.test(error.message)) continue;
      throw error;
    }
    const row = await loadEntry(env, scope, entryId);
    return { ...entryView(row), already_stored: false, credits_charged: 0 };
  }
  throw new OwnerzError("project_journal_conflict",
    "Journal append kept racing concurrent appends; retry the append. No credits were charged.", 409);
}

// --- Read, verify, snapshot --------------------------------------------------

/**
 * Bounded page of entries in seq order (asc by default, desc for
 * latest-first). Summary rows omit body unless full is set. Reading a
 * project with no journal (or another account's project) returns an
 * empty page: reads never leak whether the project exists elsewhere.
 */
export async function listProjectJournalEntries(
  env: Env, auth: AuthContext, projectIdRaw: unknown, input: Record<string, unknown> = {},
) {
  const projectId = idOf(projectIdRaw ?? input.project_id, "project_id");
  const scope = scopeOf(auth, projectId);
  const rawLimit = Number(input.limit ?? PROJECT_JOURNAL.defaultLimit);
  const rawOffset = Number(input.offset ?? 0);
  if (!Number.isFinite(rawLimit) || !Number.isFinite(rawOffset)) {
    throw new OwnerzError("invalid_input", "limit and offset must be numbers");
  }
  const limit = Math.min(PROJECT_JOURNAL.maxLimit,
    Math.max(1, Math.floor(rawLimit) || PROJECT_JOURNAL.defaultLimit));
  const offset = Math.min(PROJECT_JOURNAL.maxOffset, Math.max(0, Math.floor(rawOffset) || 0));
  const order = scalarText(input.order, "order").trim().toLowerCase() || "asc";
  if (order !== "asc" && order !== "desc") {
    throw new OwnerzError("invalid_input", "order must be asc or desc");
  }
  const kind = scalarText(input.kind, "kind").trim().toLowerCase();
  if (kind && !KIND_RE.test(kind)) throw new OwnerzError("invalid_input", "kind is malformed");
  const clauses = ["account_id = ?", "network = ?", "project_id = ?"];
  const binds: unknown[] = [scope.account_id, scope.network, projectId];
  if (kind) { clauses.push("kind = ?"); binds.push(kind); }
  const where = clauses.join(" AND ");
  const rows = await env.DB.prepare(
    `SELECT * FROM project_journal_entries WHERE ${where}
      ORDER BY seq ${order === "desc" ? "DESC" : "ASC"} LIMIT ? OFFSET ?`,
  ).bind(...binds, limit, offset).all<Record<string, unknown>>();
  const total = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM project_journal_entries WHERE ${where}`,
  ).bind(...binds).first<{ n: number }>();
  const full = input.full === true || input.full === "true";
  return {
    entries: rows.results.map((row) => entryView(row, full)),
    count: rows.results.length, total: Number(total?.n ?? 0),
    limit, offset, order, credits_charged: 0,
  };
}

/**
 * Verify the stored chain end to end, paging through entries so
 * memory stays bounded at any chain length. A broken chain is a
 * result (valid: false, broken_at_seq, reason), not an exception.
 * Works after the project itself is deleted: the journal outlives it.
 */
export async function verifyProjectJournal(
  env: Env, auth: AuthContext, projectIdRaw: unknown,
): Promise<JournalVerifyResult> {
  const projectId = idOf(projectIdRaw, "project_id");
  const scope = scopeOf(auth, projectId);
  let prev = await journalGenesisHash(scope);
  let verified = 0;
  // Page by seq cursor; the page bound also caps total work if rows
  // were ever written past the entry cap outside this module.
  const maxPages = Math.ceil(PROJECT_JOURNAL.maxEntriesPerProject / PROJECT_JOURNAL.verifyPageSize) + 1;
  for (let page = 0; page < maxPages; page += 1) {
    const rows = await env.DB.prepare(
      `SELECT * FROM project_journal_entries
        WHERE account_id = ? AND network = ? AND project_id = ? AND seq > ?
        ORDER BY seq ASC LIMIT ?`,
    ).bind(scope.account_id, scope.network, projectId, verified, PROJECT_JOURNAL.verifyPageSize)
      .all<Record<string, unknown>>();
    if (rows.results.length === 0) {
      return verifyResult(scope, true, verified, prev, null, null);
    }
    for (const row of rows.results) {
      const entry = rowEntry(row);
      if (verified >= PROJECT_JOURNAL.maxEntriesPerProject) {
        return verifyResult(scope, false, verified, prev, entry.seq, "entry_cap_exceeded");
      }
      const reason = await checkEntry(entry, scope, verified + 1, prev);
      if (reason) {
        const brokenAt = Number.isInteger(entry.seq) ? entry.seq : verified + 1;
        return verifyResult(scope, false, verified, prev, brokenAt, reason);
      }
      prev = entry.entry_hash;
      verified += 1;
    }
  }
  return verifyResult(scope, false, verified, prev, verified + 1, "entry_cap_exceeded");
}

/**
 * Snapshot hash for the project's chain, computed only after the full
 * chain verifies: a snapshot never commits to a broken chain. Anchor
 * the returned hash outside the database to detect a later rewrite.
 */
export async function getProjectJournalSnapshot(
  env: Env, auth: AuthContext, projectIdRaw: unknown,
): Promise<JournalSnapshot> {
  const result = await verifyProjectJournal(env, auth, projectIdRaw);
  if (!result.valid || !result.snapshot_hash) {
    throw new OwnerzError("project_journal_chain_invalid",
      `Project journal chain does not verify (broken at seq ${result.broken_at_seq ?? "?"}: ${result.reason ?? "unknown"}); no snapshot was issued.`,
      409, { broken_at_seq: result.broken_at_seq, reason: result.reason });
  }
  return {
    account_id: result.account_id, network: result.network, project_id: result.project_id,
    entry_count: result.entry_count, head_seq: result.head_seq, head_hash: result.head_hash,
    snapshot_hash: result.snapshot_hash, verified: true, credits_charged: 0,
  };
}
