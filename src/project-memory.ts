import { sha512Hex, timingSafeEqual } from "./crypto";
import { availableCredits, debitCredits, refundCredits } from "./core";
import { authNetwork } from "./network";
import { consumeRateLimit } from "./security";
import { OwnerzError, type AuthContext, type Env } from "./types";

// Project Memory: one account-private board per project that agents and
// people share through MCP, HTTP, and the /projects subroute. Tasks move
// across kanban columns; decisions, docs, and milestones sit beside them;
// open questions form an ask/answer inbox. Clean-room Ownerz code: the
// markdown export is backlog-compatible in concept (frontmatter files per
// task/decision/doc/milestone), no third-party code or UI is copied, and
// no external connector is called. See docs/project-memory.md.
//
// Honest privacy: content is plaintext in D1, scoped to the account and
// the credential network. The Worker reads it to render boards and run
// search, so this is not end-to-end encrypted. Secrets belong in Secret
// Vault (ciphertext only), never here.
//
// Pricing (storage class, size x time): reads, search, board, inbox,
// export, moves, and deletes are free. The first 256 KB stored per
// account on each network is free. Above that, excess storage is
// bought in 365-day lots: ceil(excess_bytes / 40,960) blocks x
// ceil(365 / 30) = 13 credits per block (1 MB total = 247 credits,
// 5 MB total = 1,508 credits for the lot). A write charges only the
// blocks not already covered by an unexpired lot, so shrinking and
// regrowing inside a lot period never double-charges; a write after
// a lot expires renews the uncovered excess for another 365 days
// before it lands. Content is never auto-deleted at lot expiry:
// reads and deletes stay free, and the next write renews. Trial
// credits never pay for lots (storage class spend-wall). Charges are
// refunded if the write does not land. Deletes are permanent hard
// deletes: plaintext does not linger in soft-deleted rows.
export const PROJECT_MEMORY = {
  maxProjectsPerAccount: 20,
  maxItemsPerProject: 1_000,
  maxItemsPerAccount: 2_000,
  maxAccountBytes: 5_000_000,
  maxNameChars: 120,
  maxTitleChars: 200,
  maxDescriptionChars: 2_000,
  maxBodyChars: 50_000,
  maxAnswerChars: 20_000,
  maxLabels: 10,
  maxLabelChars: 40,
  maxAcceptanceCriteria: 20,
  maxAcceptanceChars: 500,
  maxAssigneeChars: 80,
  freeAllowanceBytes: 262_144,
  storageBlockBytes: 40_960,
  lotDays: 365,
  lotPeriodDays: 30,
  defaultLimit: 50,
  maxLimit: 100,
  maxOffset: 2_000,
  maxSearchChars: 200,
  maxExportItems: 200,
  maxExportBytes: 1_000_000,
  dailyWrites: { account: 500, global: 10_000 },
} as const;

export const PROJECT_KINDS = ["task", "decision", "doc", "milestone", "question"] as const;
export type ProjectKind = (typeof PROJECT_KINDS)[number];

/** Kanban columns for tasks, in board order. */
export const TASK_COLUMNS = ["backlog", "todo", "in_progress", "review", "done"] as const;

export const KIND_STATUSES: Record<ProjectKind, readonly string[]> = {
  task: TASK_COLUMNS,
  decision: ["proposed", "accepted", "rejected", "superseded"],
  doc: ["draft", "published", "archived"],
  milestone: ["planned", "active", "done", "cancelled"],
  question: ["open", "answered", "closed"],
};

const DEFAULT_STATUS: Record<ProjectKind, string> = {
  task: "backlog", decision: "proposed", doc: "draft",
  milestone: "planned", question: "open",
};

const ID_PREFIX: Record<ProjectKind, string> = {
  task: "task", decision: "dec", doc: "doc", milestone: "mile", question: "ask",
};

/** Human-readable prefix for the stable per-project display id. */
const DISPLAY_PREFIX: Record<ProjectKind, string> = {
  task: "TASK", decision: "DECISION", doc: "DOC", milestone: "MILESTONE", question: "QUESTION",
};

/**
 * Stable short id shown on kanban cards, in detail views, search, and
 * export (for example TASK-1). Assigned once per project/kind at
 * creation (migration 0054) and never renumbered or reused after a
 * delete. Rows that predate the column in a test fixture fall back to
 * a deterministic suffix of the full item id. The full item_id stays
 * the API/MCP identifier.
 */
/** Canonical origin for direct links agents hand to the human owner. */
export const PROJECT_MEMORY_ORIGIN = "https://ownerz.naiamstudio.com";

/**
 * Stable short project id (PROJECT-1) per account/network, assigned
 * once at creation (migration 0059) and never reused after a delete.
 * It is an identifier only, never a credential: direct links carry
 * the opaque project_id and access still requires the owning account
 * on the same network.
 */
export function projectDisplayId(row: Record<string, unknown>): string {
  const seq = Number(row.display_seq);
  if (Number.isInteger(seq) && seq >= 1) return `PROJECT-${seq}`;
  const suffix = String(row.id ?? "").replace(/^[a-z]+_/, "").slice(0, 8).toUpperCase();
  return suffix ? `PROJECT-${suffix}` : "PROJECT";
}

export function projectDirectPath(projectId: string): string {
  return `/projects/${encodeURIComponent(projectId)}`;
}

export function projectItemDisplayId(row: Record<string, unknown>): string {
  const kind = String(row.kind ?? "task") as ProjectKind;
  const prefix = DISPLAY_PREFIX[kind] ?? "ITEM";
  const seq = Number(row.display_seq);
  if (Number.isInteger(seq) && seq >= 1) return `${prefix}-${seq}`;
  const suffix = String(row.id ?? "").replace(/^[a-z]+_/, "").slice(0, 8).toUpperCase();
  return suffix ? `${prefix}-${suffix}` : prefix;
}

const now = () => Math.floor(Date.now() / 1000);
const DAY = 86_400;
const LOT_REFERENCE_RE = /^lot:v1:(\d+):(\d+):[a-f0-9]{32}$/;
const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;
const byteLen = (value: string) => new TextEncoder().encode(value).length;

/** Paid 40,960-byte blocks needed to hold `totalBytes` stored. */
export function projectMemoryStorageBlocks(totalBytes: number): number {
  if (!Number.isFinite(totalBytes) || totalBytes < 0 || totalBytes > PROJECT_MEMORY.maxAccountBytes) {
    throw new OwnerzError("project_memory_corrupt", "Project memory storage size is out of bounds", 500);
  }
  const excess = Math.max(0, Math.floor(totalBytes) - PROJECT_MEMORY.freeAllowanceBytes);
  return Math.ceil(excess / PROJECT_MEMORY.storageBlockBytes);
}

/**
 * Lot price for holding `totalBytes` for `days`:
 * ceil(max(0, total - 262,144) / 40,960) * ceil(days / 30) credits.
 * The standard lot is 365 days, so 13 credits per started block.
 */
export function projectMemoryStorageCredits(
  totalBytes: number, days: number = PROJECT_MEMORY.lotDays,
): number {
  if (!Number.isInteger(days) || days < 1 || days > 3_650) {
    throw new OwnerzError("invalid_input", "days must be a bounded positive integer");
  }
  return projectMemoryStorageBlocks(totalBytes) * Math.ceil(days / PROJECT_MEMORY.lotPeriodDays);
}

/** Back-compat name: lot price for a stored total, not per write. */
export function projectMemoryWriteCredits(totalBytes: number): number {
  return projectMemoryStorageCredits(totalBytes);
}

function scalarText(value: unknown, field: string): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "object") throw new OwnerzError("invalid_input", `${field} must be a string`);
  return String(value);
}

function boundedText(value: unknown, field: string, maxChars: number, required = false): string {
  const text = scalarText(value, field).trim();
  if (required && !text) throw new OwnerzError("invalid_input", `${field} is required`);
  if (text.length > maxChars) {
    throw new OwnerzError("input_too_large", `${field} exceeds ${maxChars.toLocaleString("en-US")} characters`, 413);
  }
  return text;
}

/** Body text keeps its formatting; only the bound is enforced. */
function boundedBody(value: unknown, field: string, maxChars: number): string {
  const text = scalarText(value, field);
  if (text.length > maxChars) {
    throw new OwnerzError("input_too_large", `${field} exceeds ${maxChars.toLocaleString("en-US")} characters`, 413);
  }
  return text;
}

function idOf(value: unknown, field: string): string {
  const id = scalarText(value, field).trim();
  if (!id) throw new OwnerzError("invalid_input", `${field} is required`);
  if (id.length > 128) throw new OwnerzError("invalid_input", `${field} is too long`);
  return id;
}

function pageOf(input: Record<string, unknown>): { limit: number; offset: number } {
  const rawLimit = Number(input.limit ?? PROJECT_MEMORY.defaultLimit);
  const rawOffset = Number(input.offset ?? 0);
  if (!Number.isFinite(rawLimit) || !Number.isFinite(rawOffset)) {
    throw new OwnerzError("invalid_input", "limit and offset must be numbers");
  }
  return {
    limit: Math.min(PROJECT_MEMORY.maxLimit, Math.max(1, Math.floor(rawLimit) || PROJECT_MEMORY.defaultLimit)),
    offset: Math.min(PROJECT_MEMORY.maxOffset, Math.max(0, Math.floor(rawOffset) || 0)),
  };
}

function labelsOf(value: unknown): string[] {
  const raw = Array.isArray(value)
    ? value.slice(0, 50).map((v) => scalarText(v, "labels"))
    : scalarText(value, "labels").slice(0, 2_000).split(",");
  const labels = [...new Set(raw.map((v) => v.trim().slice(0, PROJECT_MEMORY.maxLabelChars)).filter(Boolean))];
  if (labels.length > PROJECT_MEMORY.maxLabels) {
    throw new OwnerzError("invalid_input", `at most ${PROJECT_MEMORY.maxLabels} labels`);
  }
  return labels;
}

function acceptanceOf(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  const raw = Array.isArray(value)
    ? value.slice(0, 50).map((v) => scalarText(v, "acceptance_criteria"))
    : scalarText(value, "acceptance_criteria").slice(0, 10_000).split("\n");
  const criteria = raw.map((v) => v.trim()).filter(Boolean);
  if (criteria.length > PROJECT_MEMORY.maxAcceptanceCriteria) {
    throw new OwnerzError("invalid_input", `at most ${PROJECT_MEMORY.maxAcceptanceCriteria} acceptance criteria`);
  }
  for (const criterion of criteria) {
    if (criterion.length > PROJECT_MEMORY.maxAcceptanceChars) {
      throw new OwnerzError("input_too_large", `acceptance criterion exceeds ${PROJECT_MEMORY.maxAcceptanceChars} characters`, 413);
    }
  }
  return criteria;
}

function kindOf(value: unknown): ProjectKind {
  const kind = scalarText(value, "kind").trim().toLowerCase();
  if (!(PROJECT_KINDS as readonly string[]).includes(kind)) {
    throw new OwnerzError("invalid_input", `kind must be one of ${PROJECT_KINDS.join(", ")}`);
  }
  return kind as ProjectKind;
}

function statusOf(kind: ProjectKind, value: unknown, fallback?: string): string {
  const status = scalarText(value, "status").trim().toLowerCase() || fallback || DEFAULT_STATUS[kind];
  if (!KIND_STATUSES[kind].includes(status)) {
    throw new OwnerzError("invalid_input", `status for ${kind} must be one of ${KIND_STATUSES[kind].join(", ")}`);
  }
  return status;
}

function priorityOf(value: unknown): string | null {
  const priority = scalarText(value, "priority").trim().toLowerCase();
  if (!priority) return null;
  if (!["low", "medium", "high", "critical"].includes(priority)) {
    throw new OwnerzError("invalid_input", "priority must be low, medium, high, or critical");
  }
  return priority;
}

function dueDateOf(value: unknown): string | null {
  const due = scalarText(value, "due_date").trim();
  if (!due) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || Number.isNaN(Date.parse(`${due}T00:00:00Z`))) {
    throw new OwnerzError("invalid_input", "due_date must be YYYY-MM-DD");
  }
  return due;
}

function positionOf(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  const position = Number(value);
  if (!Number.isFinite(position) || Math.abs(position) > 1_000_000_000) {
    throw new OwnerzError("invalid_input", "position must be a bounded number");
  }
  return Math.floor(position);
}

function requireWriteScope(auth: AuthContext) {
  if (!auth.scopes.includes("tools:run")) {
    throw new OwnerzError("forbidden", "API key cannot run tools", 403);
  }
}

interface ProjectInput { name: string; description: string; status: string }
interface ItemInput {
  kind: ProjectKind; title: string; body: string; answer: string; status: string;
  priority: string | null; labels: string[]; acceptance: string[];
  assignee: string; milestoneId: string | null; dueDate: string | null;
  position: number | null;
}

function projectInputOf(input: Record<string, unknown>): ProjectInput {
  const status = scalarText(input.status, "status").trim().toLowerCase() || "active";
  if (status !== "active" && status !== "archived") {
    throw new OwnerzError("invalid_input", "project status must be active or archived");
  }
  return {
    name: boundedText(input.name, "name", PROJECT_MEMORY.maxNameChars, true),
    description: boundedBody(input.description, "description", PROJECT_MEMORY.maxDescriptionChars),
    status,
  };
}

function itemInputOf(
  input: Record<string, unknown>, kind: ProjectKind, answer = "",
): ItemInput {
  return {
    kind, answer,
    title: boundedText(input.title, "title", PROJECT_MEMORY.maxTitleChars, true),
    body: boundedBody(input.body, "body", PROJECT_MEMORY.maxBodyChars),
    status: statusOf(kind, input.status),
    priority: priorityOf(input.priority),
    labels: labelsOf(input.labels),
    acceptance: acceptanceOf(input.acceptance_criteria),
    assignee: boundedText(input.assignee, "assignee", PROJECT_MEMORY.maxAssigneeChars),
    milestoneId: scalarText(input.milestone_id, "milestone_id").trim()
      ? idOf(input.milestone_id, "milestone_id") : null,
    dueDate: dueDateOf(input.due_date),
    position: positionOf(input.position),
  };
}

const projectBytes = (p: ProjectInput) => byteLen(JSON.stringify(p));
const itemBytes = (i: ItemInput) => byteLen(JSON.stringify(i));

/**
 * Exact lot quote. `byte_size` (or the payload fields) is the added
 * bytes; `current_total_bytes` is what the account already stores on
 * this network (default 0). The quote is the full lot price for the
 * resulting total with no active lot coverage; a write covered by an
 * unexpired lot charges less, down to zero.
 */
export function quoteProjectMemory(input: Record<string, unknown>) {
  let addedBytes: number;
  if (input.byte_size !== undefined && input.byte_size !== null) {
    addedBytes = Number(input.byte_size);
    if (!Number.isFinite(addedBytes) || addedBytes < 0) {
      throw new OwnerzError("invalid_input", "byte_size must be a non-negative number");
    }
    addedBytes = Math.floor(addedBytes);
  } else if (scalarText(input.kind, "kind").trim()) {
    addedBytes = itemBytes(itemInputOf(input, kindOf(input.kind)));
  } else {
    addedBytes = projectBytes(projectInputOf(input));
  }
  const currentRaw = Number(input.current_total_bytes ?? 0);
  if (!Number.isFinite(currentRaw) || currentRaw < 0) {
    throw new OwnerzError("invalid_input", "current_total_bytes must be a non-negative number");
  }
  const currentTotalBytes = Math.floor(currentRaw);
  const totalBytes = currentTotalBytes + addedBytes;
  if (totalBytes > PROJECT_MEMORY.maxAccountBytes) {
    throw new OwnerzError("project_memory_cap_reached",
      "Project Memory cap reached (5 MB per account on this network). Delete items first. No credits were charged.", 429);
  }
  const blocks = projectMemoryStorageBlocks(totalBytes);
  const credits = projectMemoryStorageCredits(totalBytes);
  return {
    quote_credits: credits, usd_reference: credits / 100,
    byte_size: addedBytes, current_total_bytes: currentTotalBytes,
    total_bytes: totalBytes,
    free_allowance_bytes: PROJECT_MEMORY.freeAllowanceBytes,
    storage_block_bytes: PROJECT_MEMORY.storageBlockBytes,
    required_blocks: blocks, lot_days: PROJECT_MEMORY.lotDays,
    pricing: "First 256 KB stored per account on this network is free. Above that, excess is bought in 365-day lots: 1 credit per started 40,960 excess bytes per started 30 days (13 credits per block per lot). A write charges only blocks not covered by an unexpired lot. Reads, search, export, moves and deletes are free.",
    caps: `${PROJECT_MEMORY.maxProjectsPerAccount} projects, ${PROJECT_MEMORY.maxItemsPerProject} items per project, ${PROJECT_MEMORY.maxItemsPerAccount} items and 5 MB per account on this network.`,
    privacy: "Account-private plaintext in Ownerz storage, scoped to your account and network; not end-to-end encrypted. Never store secrets here; use Secret Vault.",
  };
}

function parseJsonArray(value: unknown): string[] {
  try {
    const parsed = JSON.parse(String(value ?? "[]")) as unknown;
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string").slice(0, 50) : [];
  } catch {
    return [];
  }
}

function projectView(row: Record<string, unknown>) {
  const projectId = String(row.id);
  return {
    project_id: projectId, display_id: projectDisplayId(row),
    display_seq: Number.isInteger(Number(row.display_seq)) && Number(row.display_seq) >= 1
      ? Number(row.display_seq) : null,
    direct_path: projectDirectPath(projectId),
    direct_url: `${PROJECT_MEMORY_ORIGIN}${projectDirectPath(projectId)}`,
    name: String(row.name),
    description: String(row.description ?? ""), status: String(row.status),
    byte_size: Number(row.byte_size ?? 0), credits_paid: Number(row.credits_paid ?? 0),
    version: Number(row.version ?? 1),
    created_at: Number(row.created_at), updated_at: Number(row.updated_at),
    ...(row.item_count !== undefined ? { item_count: Number(row.item_count) } : {}),
    ...(row.open_questions !== undefined ? { open_questions: Number(row.open_questions) } : {}),
  };
}

function itemView(row: Record<string, unknown>, full = true) {
  const base = {
    item_id: String(row.id), display_id: projectItemDisplayId(row),
    display_seq: Number.isInteger(Number(row.display_seq)) && Number(row.display_seq) >= 1
      ? Number(row.display_seq) : null,
    project_id: String(row.project_id),
    direct_url: `${PROJECT_MEMORY_ORIGIN}${projectDirectPath(String(row.project_id))}?item=${encodeURIComponent(projectItemDisplayId(row))}`,
    kind: String(row.kind), title: String(row.title), status: String(row.status),
    priority: row.priority ? String(row.priority) : null,
    labels: parseJsonArray(row.labels_json),
    assignee: String(row.assignee ?? ""),
    milestone_id: row.milestone_id ? String(row.milestone_id) : null,
    due_date: row.due_date ? String(row.due_date) : null,
    position: Number(row.position ?? 0),
    byte_size: Number(row.byte_size ?? 0), credits_paid: Number(row.credits_paid ?? 0),
    version: Number(row.version ?? 1),
    created_at: Number(row.created_at), updated_at: Number(row.updated_at),
  };
  if (!full) return base;
  return {
    ...base, body: String(row.body ?? ""),
    acceptance_criteria: parseJsonArray(row.acceptance_json),
    answer: String(row.answer_body ?? ""),
    answered_at: row.answered_at ? Number(row.answered_at) : null,
  };
}

async function loadProject(env: Env, auth: AuthContext, projectId: string) {
  // Accept the opaque id or the human PROJECT-n display id. Both are
  // resolved inside the caller's account+network scope, so another
  // account (or the other network) gets the same 404 as a missing id
  // and learns no metadata. The display id is not a credential.
  const display = /^PROJECT-(\d+)$/i.exec(projectId.trim());
  const row = display
    ? await env.DB.prepare(
      "SELECT * FROM project_memory_projects WHERE display_seq = ? AND account_id = ? AND network = ? AND deleted_at IS NULL",
    ).bind(Number(display[1]), auth.accountId, authNetwork(auth)).first<Record<string, unknown>>()
    : await env.DB.prepare(
      "SELECT * FROM project_memory_projects WHERE id = ? AND account_id = ? AND network = ? AND deleted_at IS NULL",
    ).bind(projectId, auth.accountId, authNetwork(auth)).first<Record<string, unknown>>();
  if (!row) throw new OwnerzError("project_not_found", "Project not found for this account on this network", 404);
  return row;
}

async function loadItem(env: Env, auth: AuthContext, itemId: string) {
  const row = await env.DB.prepare(
    "SELECT * FROM project_memory_items WHERE id = ? AND account_id = ? AND network = ? AND deleted_at IS NULL",
  ).bind(itemId, auth.accountId, authNetwork(auth)).first<Record<string, unknown>>();
  if (!row) throw new OwnerzError("project_item_not_found", "Project item not found for this account on this network", 404);
  return row;
}

/** Live stored bytes for this account on this network. */
async function accountStorageBytes(env: Env, auth: AuthContext): Promise<number> {
  const row = await env.DB.prepare(
    `SELECT
       (SELECT COALESCE(SUM(byte_size), 0) FROM project_memory_projects
         WHERE account_id = ? AND network = ? AND deleted_at IS NULL)
     + (SELECT COALESCE(SUM(byte_size), 0) FROM project_memory_items
         WHERE account_id = ? AND network = ? AND deleted_at IS NULL) AS total`,
  ).bind(auth.accountId, authNetwork(auth), auth.accountId, authNetwork(auth))
    .first<{ total: number }>();
  return Number(row?.total ?? 0);
}

/**
 * Blocks covered by unexpired lots on this network, derived from the
 * ledger (no extra table): each lot charge records
 * lot:v1:<blocks>:<expires_at>:<id> as its reference, and a refund of
 * that reference cancels it. Newest first, bounded; required blocks
 * can never exceed 116 at the 5 MB cap.
 */
async function activeLotBlocks(env: Env, auth: AuthContext, timestamp: number): Promise<number> {
  const rows = await env.DB.prepare(
    `SELECT kind, reference_id FROM ledger_entries
      WHERE account_id = ? AND network = ?
        AND kind IN ('project_memory', 'project_memory_refund')
        AND reference_id LIKE 'lot:v1:%'
      ORDER BY created_at DESC LIMIT 2000`,
  ).bind(auth.accountId, authNetwork(auth)).all<{ kind: string; reference_id: string }>();
  let blocks = 0;
  for (const row of rows.results) {
    const match = LOT_REFERENCE_RE.exec(String(row.reference_id));
    if (!match || Number(match[2]) <= timestamp) continue;
    blocks += row.kind === "project_memory" ? Number(match[1]) : -Number(match[1]);
  }
  return Math.max(0, blocks);
}

interface StorageCharge {
  credits: number;
  reference: string;
  totalBytes: number;
  requiredBlocks: number;
  coveredBlocks: number;
  lotExpiresAt: number | null;
}

/** Price the uncovered excess for reaching `totalBytes` stored. */
async function planStorageCharge(
  env: Env, auth: AuthContext, totalBytes: number, timestamp: number,
): Promise<StorageCharge> {
  if (totalBytes > PROJECT_MEMORY.maxAccountBytes) {
    throw new OwnerzError("project_memory_cap_reached",
      "Project Memory cap reached (5 MB per account on this network). Delete items first. No credits were charged.", 429);
  }
  const requiredBlocks = projectMemoryStorageBlocks(totalBytes);
  const coveredBlocks = requiredBlocks === 0
    ? 0 : Math.min(requiredBlocks, await activeLotBlocks(env, auth, timestamp));
  const uncovered = requiredBlocks - coveredBlocks;
  const lotExpiresAt = uncovered > 0 ? timestamp + PROJECT_MEMORY.lotDays * DAY : null;
  return {
    credits: uncovered * Math.ceil(PROJECT_MEMORY.lotDays / PROJECT_MEMORY.lotPeriodDays),
    reference: uncovered > 0
      ? `lot:v1:${uncovered}:${lotExpiresAt}:${crypto.randomUUID().replaceAll("-", "")}`
      : `lot:v1:0:${timestamp}:none`,
    totalBytes, requiredBlocks, coveredBlocks, lotExpiresAt,
  };
}

function storageView(charge: StorageCharge) {
  return {
    storage_total_bytes: charge.totalBytes,
    free_allowance_bytes: PROJECT_MEMORY.freeAllowanceBytes,
    ...(charge.lotExpiresAt ? { lot_expires_at: charge.lotExpiresAt } : {}),
  };
}

async function chargeStorage(env: Env, auth: AuthContext, charge: StorageCharge, timestamp: number) {
  if (charge.credits <= 0) return;
  await debitCredits(env, auth.accountId, authNetwork(auth), charge.credits, {
    apiKeyId: auth.apiKeyId, timestamp, reverseOnLedgerFailure: true,
    ledger: { kind: "project_memory", reference: charge.reference, timestamp },
  });
}

async function refundStorage(env: Env, auth: AuthContext, charge: StorageCharge) {
  if (charge.credits <= 0) return;
  await refundCredits(env, auth.accountId, authNetwork(auth), charge.credits, {
    apiKeyId: auth.apiKeyId,
    ledger: { kind: "project_memory_refund", reference: charge.reference, timestamp: now() },
  }).catch(() => undefined);
}

/**
 * Hard-delete legacy soft-deleted rows for this account/network so
 * plaintext from the old delete path cannot linger or grow storage
 * through create/delete churn. Bounded per call; write paths call it.
 */
async function cleanupSoftDeleted(env: Env, auth: AuthContext) {
  for (const table of ["project_memory_items", "project_memory_projects"] as const) {
    await env.DB.prepare(
      `DELETE FROM ${table} WHERE id IN (
         SELECT id FROM ${table}
          WHERE account_id = ? AND network = ? AND deleted_at IS NOT NULL
          LIMIT 500)`,
    ).bind(auth.accountId, authNetwork(auth)).run().catch(() => undefined);
  }
}

/** Atomic account-byte guard fragment for UPDATE ... WHERE clauses. */
const ACCOUNT_CAP_GUARD = `
  AND (SELECT COALESCE(SUM(byte_size), 0) FROM project_memory_projects
        WHERE account_id = ? AND network = ? AND deleted_at IS NULL)
    + (SELECT COALESCE(SUM(byte_size), 0) FROM project_memory_items
        WHERE account_id = ? AND network = ? AND deleted_at IS NULL)
    - ? + ? <= ?`;
const capGuardBinds = (auth: AuthContext, oldBytes: number, newBytes: number) => [
  auth.accountId, authNetwork(auth), auth.accountId, authNetwork(auth),
  oldBytes, newBytes, PROJECT_MEMORY.maxAccountBytes,
];

async function consumeWriteBudget(env: Env, auth: AuthContext) {
  for (const [subject, limit] of [
    [auth.accountId, PROJECT_MEMORY.dailyWrites.account],
    ["global", PROJECT_MEMORY.dailyWrites.global],
  ] as const) {
    const result = await consumeRateLimit(env, {
      scope: "daily:project_memory_write", subject, limit, windowSeconds: DAY,
    });
    if (!result.allowed) {
      throw new OwnerzError("daily_cap_reached", "Project Memory daily write cap reached; no credits were charged.", 429);
    }
  }
}

function idempotencyOf(input: Record<string, unknown>): string | null {
  const key = scalarText(input.idempotency_key, "idempotency_key").trim();
  if (key.length > 128) throw new OwnerzError("invalid_input", "idempotency_key is too long");
  return key || null;
}

async function replayIfStored(
  env: Env, auth: AuthContext, table: "project_memory_projects" | "project_memory_items",
  key: string | null, inputHash: string,
): Promise<Record<string, unknown> | null> {
  if (!key) return null;
  const existing = await env.DB.prepare(
    `SELECT * FROM ${table} WHERE account_id = ? AND network = ? AND idempotency_key = ? AND deleted_at IS NULL`,
  ).bind(auth.accountId, authNetwork(auth), key).first<Record<string, unknown>>();
  if (!existing) return null;
  if (!timingSafeEqual(String(existing.input_hash ?? ""), inputHash)) {
    throw new OwnerzError("idempotency_conflict", "Idempotency key was already used with different input", 409);
  }
  return existing;
}

export async function createProject(env: Env, auth: AuthContext, input: Record<string, unknown>) {
  requireWriteScope(auth);
  const project = projectInputOf(input);
  const bytes = projectBytes(project);
  const key = idempotencyOf(input);
  const inputHash = await sha512Hex(JSON.stringify(project));
  const replay = await replayIfStored(env, auth, "project_memory_projects", key, inputHash);
  if (replay) {
    return { ...projectView(replay), already_stored: true, credits_charged: 0, balance_credits: await availableCredits(env, auth) };
  }
  await consumeWriteBudget(env, auth);
  await cleanupSoftDeleted(env, auth);
  const timestamp = now();
  const projectId = newId("proj");
  const charge = await planStorageCharge(
    env, auth, (await accountStorageBytes(env, auth)) + bytes, timestamp);
  const credits = charge.credits;
  await chargeStorage(env, auth, charge, timestamp);
  try {
    // Atomic caps: count/bytes check and insert are one statement, so
    // concurrent creates cannot both pass and overshoot the account caps.
    // display_seq is the next stable PROJECT-n for this account/network,
    // computed inside the insert; a concurrent create can race to the
    // same number, the unique index rejects one, and we retry the same
    // insert (same charge, no double debit).
    let inserted: { meta: { changes: number } } | null = null;
    for (let attempt = 0; attempt < 3 && !inserted; attempt++) {
      try {
        inserted = await env.DB.prepare(
          `INSERT INTO project_memory_projects
             (id, account_id, network, name, description, status, byte_size,
              credits_paid, version, idempotency_key, input_hash, created_at, updated_at, display_seq)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?,
                  (SELECT COALESCE(MAX(display_seq), 0) + 1 FROM project_memory_projects
                    WHERE account_id = ? AND network = ?)
            WHERE (SELECT COUNT(*) FROM project_memory_projects
                    WHERE account_id = ? AND network = ? AND deleted_at IS NULL) < ?
              AND (SELECT COALESCE(SUM(byte_size), 0) FROM project_memory_projects
                    WHERE account_id = ? AND network = ? AND deleted_at IS NULL)
                + (SELECT COALESCE(SUM(byte_size), 0) FROM project_memory_items
                    WHERE account_id = ? AND network = ? AND deleted_at IS NULL)
                + ? <= ?`,
        ).bind(projectId, auth.accountId, authNetwork(auth), project.name, project.description,
          project.status, bytes, credits, key, inputHash, timestamp, timestamp,
          auth.accountId, authNetwork(auth),
          auth.accountId, authNetwork(auth), PROJECT_MEMORY.maxProjectsPerAccount,
          auth.accountId, authNetwork(auth), auth.accountId, authNetwork(auth),
          bytes, PROJECT_MEMORY.maxAccountBytes).run();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (attempt < 2 && /display_seq|UNIQUE constraint failed: project_memory_projects\.account_id/i.test(message)) continue;
        throw error;
      }
    }
    if (!inserted?.meta.changes) {
      await refundStorage(env, auth, charge);
      throw new OwnerzError("project_memory_cap_reached",
        `Project Memory cap reached (${PROJECT_MEMORY.maxProjectsPerAccount} projects / 5 MB per account on this network). Delete a project first. No credits were charged.`, 429);
    }
  } catch (error) {
    if (error instanceof OwnerzError) throw error;
    await refundStorage(env, auth, charge);
    const raced = await replayIfStored(env, auth, "project_memory_projects", key, inputHash).catch(() => null);
    if (raced) return { ...projectView(raced), already_stored: true, credits_charged: 0, balance_credits: await availableCredits(env, auth) };
    throw error;
  }
  const row = await loadProject(env, auth, projectId);
  return { ...projectView(row), credits_charged: credits, ...storageView(charge), balance_credits: await availableCredits(env, auth) };
}

export async function listProjects(env: Env, auth: AuthContext, input: Record<string, unknown> = {}) {
  const { limit, offset } = pageOf(input);
  const status = scalarText(input.status, "status").trim().toLowerCase();
  if (status && status !== "active" && status !== "archived") {
    throw new OwnerzError("invalid_input", "status must be active or archived");
  }
  const query = scalarText(input.query ?? input.q, "query").trim();
  if (query.length > PROJECT_MEMORY.maxSearchChars) {
    throw new OwnerzError("input_too_large", `query exceeds ${PROJECT_MEMORY.maxSearchChars} characters`, 413);
  }
  const pattern = query ? `%${query.toLowerCase().replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")}%` : null;
  const clauses: string[] = [];
  const filterBinds: unknown[] = [];
  if (status) { clauses.push("p.status = ?"); filterBinds.push(status); }
  if (pattern) {
    clauses.push("(LOWER(p.name) LIKE ? ESCAPE '\\' OR LOWER(p.description) LIKE ? ESCAPE '\\'"
      + " OR LOWER(p.id) LIKE ? ESCAPE '\\'"
      + " OR (p.display_seq IS NOT NULL AND LOWER('project-' || p.display_seq) LIKE ? ESCAPE '\\'))");
    filterBinds.push(pattern, pattern, pattern, pattern);
  }
  const where = clauses.length ? `AND ${clauses.join(" AND ")}` : "";
  const binds = [auth.accountId, authNetwork(auth), ...filterBinds, limit, offset];
  const rows = await env.DB.prepare(
    `SELECT p.*,
       (SELECT COUNT(*) FROM project_memory_items i
         WHERE i.project_id = p.id AND i.deleted_at IS NULL) AS item_count,
       (SELECT COUNT(*) FROM project_memory_items i
         WHERE i.project_id = p.id AND i.deleted_at IS NULL
           AND i.kind = 'question' AND i.status = 'open') AS open_questions
       FROM project_memory_projects p
      WHERE p.account_id = ? AND p.network = ? AND p.deleted_at IS NULL ${where}
      ORDER BY p.updated_at DESC, p.created_at DESC LIMIT ? OFFSET ?`,
  ).bind(...binds).all<Record<string, unknown>>();
  const total = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM project_memory_projects p
      WHERE p.account_id = ? AND p.network = ? AND p.deleted_at IS NULL ${where}`,
  ).bind(auth.accountId, authNetwork(auth), ...filterBinds)
    .first<{ n: number }>();
  return {
    projects: rows.results.map(projectView), count: rows.results.length,
    total: Number(total?.n ?? 0), limit, offset, credits_charged: 0,
  };
}

export async function getProject(env: Env, auth: AuthContext, projectIdRaw: unknown) {
  const row = await loadProject(env, auth, idOf(projectIdRaw, "project_id"));
  return { ...projectView(row), credits_charged: 0 };
}

export async function updateProject(env: Env, auth: AuthContext, projectIdRaw: unknown, input: Record<string, unknown>) {
  requireWriteScope(auth);
  const current = await loadProject(env, auth, idOf(projectIdRaw, "project_id"));
  const projectId = String(current.id);
  const merged = projectInputOf({
    name: input.name ?? current.name,
    description: input.description ?? current.description,
    status: input.status ?? current.status,
  });
  const expected = input.expected_version === undefined || input.expected_version === null
    ? Number(current.version) : Number(input.expected_version);
  if (!Number.isInteger(expected) || expected < 1) {
    throw new OwnerzError("invalid_input", "expected_version must be a positive integer");
  }
  if (expected !== Number(current.version)) {
    throw new OwnerzError("project_memory_conflict", "Project changed since it was read; reload and retry. No credits were charged.", 409);
  }
  const bytes = projectBytes(merged);
  await consumeWriteBudget(env, auth);
  await cleanupSoftDeleted(env, auth);
  const timestamp = now();
  const totalAfter = (await accountStorageBytes(env, auth))
    - Number(current.byte_size ?? 0) + bytes;
  const charge = await planStorageCharge(env, auth, totalAfter, timestamp);
  const credits = charge.credits;
  await chargeStorage(env, auth, charge, timestamp);
  const updated = await env.DB.prepare(
    `UPDATE project_memory_projects
        SET name = ?, description = ?, status = ?, byte_size = ?,
            credits_paid = credits_paid + ?, version = version + 1, updated_at = ?
      WHERE id = ? AND account_id = ? AND network = ? AND deleted_at IS NULL AND version = ?
      ${ACCOUNT_CAP_GUARD}`,
  ).bind(merged.name, merged.description, merged.status, bytes, credits, timestamp,
    projectId, auth.accountId, authNetwork(auth), expected,
    ...capGuardBinds(auth, Number(current.byte_size ?? 0), bytes)).run()
    .catch(async (error) => { await refundStorage(env, auth, charge); throw error; });
  if (!updated.meta.changes) {
    await refundStorage(env, auth, charge);
    const fresh = await loadProject(env, auth, projectId).catch(() => null);
    if (fresh && Number(fresh.version) === expected) {
      throw new OwnerzError("project_memory_cap_reached",
        "Project Memory cap reached (5 MB per account on this network). Delete items first. No credits were charged.", 429);
    }
    throw new OwnerzError("project_memory_conflict", "Project changed concurrently; credits refunded, reload and retry.", 409);
  }
  const row = await loadProject(env, auth, projectId);
  return { ...projectView(row), credits_charged: credits, ...storageView(charge), balance_credits: await availableCredits(env, auth) };
}

export async function deleteProject(env: Env, auth: AuthContext, projectIdRaw: unknown) {
  requireWriteScope(auth);
  const projectId = String((await loadProject(env, auth,
    idOf(projectIdRaw, "project_id"))).id);
  await cleanupSoftDeleted(env, auth);
  // Hard delete: plaintext is removed, not soft-deleted, so repeated
  // create/delete churn cannot grow storage.
  await env.DB.prepare(
    "DELETE FROM project_memory_items WHERE project_id = ? AND account_id = ? AND network = ?",
  ).bind(projectId, auth.accountId, authNetwork(auth)).run();
  await env.DB.prepare(
    "DELETE FROM project_memory_projects WHERE id = ? AND account_id = ? AND network = ?",
  ).bind(projectId, auth.accountId, authNetwork(auth)).run();
  return { deleted: projectId, credits_charged: 0, note: "Project and its items permanently deleted. Storage-lot credits already paid are not refunded; lot coverage remains until expiry." };
}

async function assertMilestone(env: Env, auth: AuthContext, projectId: string, milestoneId: string | null) {
  if (!milestoneId) return;
  const row = await env.DB.prepare(
    `SELECT id FROM project_memory_items
      WHERE id = ? AND project_id = ? AND account_id = ? AND network = ?
        AND kind = 'milestone' AND deleted_at IS NULL`,
  ).bind(milestoneId, projectId, auth.accountId, authNetwork(auth)).first();
  if (!row) throw new OwnerzError("milestone_not_found", "milestone_id is not a milestone in this project", 404);
}

export async function createProjectItem(
  env: Env, auth: AuthContext, projectIdRaw: unknown, input: Record<string, unknown>,
) {
  requireWriteScope(auth);
  const projectId = String((await loadProject(env, auth,
    idOf(projectIdRaw ?? input.project_id, "project_id"))).id);
  const item = itemInputOf(input, kindOf(input.kind));
  await assertMilestone(env, auth, projectId, item.milestoneId);
  const bytes = itemBytes(item);
  const key = idempotencyOf(input);
  const { answer: _answer, ...hashItem } = item;
  const inputHash = await sha512Hex(JSON.stringify({ projectId, item: hashItem }));
  const replay = await replayIfStored(env, auth, "project_memory_items", key, inputHash);
  if (replay) {
    return { ...itemView(replay), already_stored: true, credits_charged: 0, balance_credits: await availableCredits(env, auth) };
  }
  await consumeWriteBudget(env, auth);
  await cleanupSoftDeleted(env, auth);
  const timestamp = now();
  const itemId = newId(ID_PREFIX[item.kind]);
  // Append to the end of its column unless a position was given.
  let position = item.position;
  if (position === null) {
    const tail = await env.DB.prepare(
      `SELECT COALESCE(MAX(position), 0) AS tail FROM project_memory_items
        WHERE project_id = ? AND account_id = ? AND network = ?
          AND kind = ? AND status = ? AND deleted_at IS NULL`,
    ).bind(projectId, auth.accountId, authNetwork(auth), item.kind, item.status)
      .first<{ tail: number }>();
    position = Number(tail?.tail ?? 0) + 1000;
  }
  const charge = await planStorageCharge(
    env, auth, (await accountStorageBytes(env, auth)) + bytes, timestamp);
  const credits = charge.credits;
  await chargeStorage(env, auth, charge, timestamp);
  try {
    // display_seq is the next stable number for this project/kind,
    // computed inside the insert so it is assigned exactly once. A
    // concurrent create can race to the same number; the unique index
    // rejects one and we retry the same insert (same charge, no
    // double debit) so both land with distinct display ids.
    let inserted: { meta: { changes: number } } | null = null;
    for (let attempt = 0; attempt < 3 && !inserted; attempt++) {
      try {
        inserted = await env.DB.prepare(
          `INSERT INTO project_memory_items
             (id, account_id, network, project_id, kind, title, body, status,
              priority, labels_json, acceptance_json, assignee, milestone_id,
              due_date, position, byte_size, credits_paid, version,
              idempotency_key, input_hash, created_at, updated_at, display_seq)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?,
                  (SELECT COALESCE(MAX(display_seq), 0) + 1 FROM project_memory_items
                    WHERE project_id = ? AND kind = ?)
            WHERE (SELECT COUNT(*) FROM project_memory_items
                    WHERE project_id = ? AND deleted_at IS NULL) < ?
              AND (SELECT COUNT(*) FROM project_memory_items
                    WHERE account_id = ? AND network = ? AND deleted_at IS NULL) < ?
              AND (SELECT COALESCE(SUM(byte_size), 0) FROM project_memory_projects
                    WHERE account_id = ? AND network = ? AND deleted_at IS NULL)
                + (SELECT COALESCE(SUM(byte_size), 0) FROM project_memory_items
                    WHERE account_id = ? AND network = ? AND deleted_at IS NULL)
                + ? <= ?`,
        ).bind(itemId, auth.accountId, authNetwork(auth), projectId, item.kind, item.title,
          item.body, item.status, item.priority, JSON.stringify(item.labels),
          JSON.stringify(item.acceptance), item.assignee, item.milestoneId, item.dueDate,
          position, bytes, credits, key, inputHash, timestamp, timestamp,
          projectId, item.kind,
          projectId, PROJECT_MEMORY.maxItemsPerProject,
          auth.accountId, authNetwork(auth), PROJECT_MEMORY.maxItemsPerAccount,
          auth.accountId, authNetwork(auth), auth.accountId, authNetwork(auth),
          bytes, PROJECT_MEMORY.maxAccountBytes).run();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (attempt < 2 && /display_seq|UNIQUE constraint failed: project_memory_items\.project_id/i.test(message)) continue;
        throw error;
      }
    }
    if (!inserted?.meta.changes) {
      await refundStorage(env, auth, charge);
      throw new OwnerzError("project_memory_cap_reached",
        `Project Memory cap reached (${PROJECT_MEMORY.maxItemsPerProject} items per project, ${PROJECT_MEMORY.maxItemsPerAccount} items / 5 MB per account on this network). Delete items first. No credits were charged.`, 429);
    }
  } catch (error) {
    if (error instanceof OwnerzError) throw error;
    await refundStorage(env, auth, charge);
    const raced = await replayIfStored(env, auth, "project_memory_items", key, inputHash).catch(() => null);
    if (raced) return { ...itemView(raced), already_stored: true, credits_charged: 0, balance_credits: await availableCredits(env, auth) };
    throw error;
  }
  await env.DB.prepare(
    "UPDATE project_memory_projects SET updated_at = ? WHERE id = ? AND account_id = ? AND network = ?",
  ).bind(timestamp, projectId, auth.accountId, authNetwork(auth)).run();
  const row = await loadItem(env, auth, itemId);
  return { ...itemView(row), credits_charged: credits, ...storageView(charge), balance_credits: await availableCredits(env, auth) };
}

export async function listProjectItems(
  env: Env, auth: AuthContext, projectIdRaw: unknown, input: Record<string, unknown> = {},
) {
  const projectId = String((await loadProject(env, auth,
    idOf(projectIdRaw ?? input.project_id, "project_id"))).id);
  const { limit, offset } = pageOf(input);
  const kind = scalarText(input.kind, "kind").trim() ? kindOf(input.kind) : null;
  const status = scalarText(input.status, "status").trim().toLowerCase() || null;
  if (status && kind && !KIND_STATUSES[kind].includes(status)) {
    throw new OwnerzError("invalid_input", `status for ${kind} must be one of ${KIND_STATUSES[kind].join(", ")}`);
  }
  const clauses = ["project_id = ?", "account_id = ?", "network = ?", "deleted_at IS NULL"];
  const binds: unknown[] = [projectId, auth.accountId, authNetwork(auth)];
  if (kind) { clauses.push("kind = ?"); binds.push(kind); }
  if (status) { clauses.push("status = ?"); binds.push(status); }
  const where = clauses.join(" AND ");
  const rows = await env.DB.prepare(
    `SELECT * FROM project_memory_items WHERE ${where}
      ORDER BY kind, status, position ASC, created_at ASC LIMIT ? OFFSET ?`,
  ).bind(...binds, limit, offset).all<Record<string, unknown>>();
  const total = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM project_memory_items WHERE ${where}`,
  ).bind(...binds).first<{ n: number }>();
  const full = input.full === true || input.full === "true";
  return {
    items: rows.results.map((row) => itemView(row, full)),
    count: rows.results.length, total: Number(total?.n ?? 0),
    limit, offset, credits_charged: 0,
  };
}

export async function getProjectItem(env: Env, auth: AuthContext, itemIdRaw: unknown) {
  const row = await loadItem(env, auth, idOf(itemIdRaw, "item_id"));
  return { ...itemView(row), credits_charged: 0 };
}

/** Board view: task columns plus the other kinds, each bounded. */
export async function getProjectBoard(
  env: Env, auth: AuthContext, projectIdRaw: unknown, input: Record<string, unknown> = {},
) {
  const project = await loadProject(env, auth,
    idOf(projectIdRaw ?? input.project_id, "project_id"));
  const projectId = String(project.id);
  const perColumn = Math.min(PROJECT_MEMORY.maxLimit,
    Math.max(1, Math.floor(Number(input.limit ?? PROJECT_MEMORY.defaultLimit)) || PROJECT_MEMORY.defaultLimit));
  const columns: Record<string, unknown[]> = {};
  const counts: Record<string, number> = {};
  for (const column of TASK_COLUMNS) {
    const rows = await env.DB.prepare(
      `SELECT * FROM project_memory_items
        WHERE project_id = ? AND account_id = ? AND network = ? AND deleted_at IS NULL
          AND kind = 'task' AND status = ?
        ORDER BY position ASC, created_at ASC LIMIT ?`,
    ).bind(projectId, auth.accountId, authNetwork(auth), column, perColumn)
      .all<Record<string, unknown>>();
    columns[column] = rows.results.map((row) => itemView(row, false));
    const total = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM project_memory_items
        WHERE project_id = ? AND account_id = ? AND network = ? AND deleted_at IS NULL
          AND kind = 'task' AND status = ?`,
    ).bind(projectId, auth.accountId, authNetwork(auth), column).first<{ n: number }>();
    counts[column] = Number(total?.n ?? 0);
  }
  const sections: Record<string, unknown[]> = {};
  for (const kind of ["decision", "doc", "milestone", "question"] as const) {
    const rows = await env.DB.prepare(
      `SELECT * FROM project_memory_items
        WHERE project_id = ? AND account_id = ? AND network = ? AND deleted_at IS NULL AND kind = ?
        ORDER BY position ASC, created_at ASC LIMIT ?`,
    ).bind(projectId, auth.accountId, authNetwork(auth), kind, perColumn)
      .all<Record<string, unknown>>();
    sections[`${kind}s`] = rows.results.map((row) => itemView(row, false));
  }
  return {
    project: projectView(project), columns, column_counts: counts,
    ...sections, limit_per_column: perColumn, credits_charged: 0,
  };
}

export async function updateProjectItem(
  env: Env, auth: AuthContext, itemIdRaw: unknown, input: Record<string, unknown>,
) {
  requireWriteScope(auth);
  const itemId = idOf(itemIdRaw ?? input.item_id, "item_id");
  const current = await loadItem(env, auth, itemId);
  const kind = kindOf(current.kind);
  const merged = itemInputOf({
    title: input.title ?? current.title,
    body: input.body ?? current.body,
    status: input.status ?? current.status,
    priority: input.priority === undefined ? current.priority : input.priority,
    labels: input.labels ?? parseJsonArray(current.labels_json),
    acceptance_criteria: input.acceptance_criteria ?? parseJsonArray(current.acceptance_json),
    assignee: input.assignee ?? current.assignee,
    milestone_id: input.milestone_id === undefined ? current.milestone_id : input.milestone_id,
    due_date: input.due_date === undefined ? current.due_date : input.due_date,
    position: input.position ?? current.position,
  }, kind, String(current.answer_body ?? ""));
  await assertMilestone(env, auth, String(current.project_id), merged.milestoneId);
  const expected = input.expected_version === undefined || input.expected_version === null
    ? Number(current.version) : Number(input.expected_version);
  if (!Number.isInteger(expected) || expected < 1) {
    throw new OwnerzError("invalid_input", "expected_version must be a positive integer");
  }
  if (expected !== Number(current.version)) {
    throw new OwnerzError("project_memory_conflict", "Item changed since it was read; reload and retry. No credits were charged.", 409);
  }
  const bytes = itemBytes(merged);
  await consumeWriteBudget(env, auth);
  await cleanupSoftDeleted(env, auth);
  const timestamp = now();
  const totalAfter = (await accountStorageBytes(env, auth))
    - Number(current.byte_size ?? 0) + bytes;
  const charge = await planStorageCharge(env, auth, totalAfter, timestamp);
  const credits = charge.credits;
  await chargeStorage(env, auth, charge, timestamp);
  const updated = await env.DB.prepare(
    `UPDATE project_memory_items
        SET title = ?, body = ?, status = ?, priority = ?, labels_json = ?,
            acceptance_json = ?, assignee = ?, milestone_id = ?, due_date = ?,
            position = ?, byte_size = ?, credits_paid = credits_paid + ?,
            version = version + 1, updated_at = ?
      WHERE id = ? AND account_id = ? AND network = ? AND deleted_at IS NULL AND version = ?
      ${ACCOUNT_CAP_GUARD}`,
  ).bind(merged.title, merged.body, merged.status, merged.priority,
    JSON.stringify(merged.labels), JSON.stringify(merged.acceptance), merged.assignee,
    merged.milestoneId, merged.dueDate, merged.position ?? Number(current.position ?? 0),
    bytes, credits, timestamp, itemId, auth.accountId, authNetwork(auth), expected,
    ...capGuardBinds(auth, Number(current.byte_size ?? 0), bytes)).run()
    .catch(async (error) => { await refundStorage(env, auth, charge); throw error; });
  if (!updated.meta.changes) {
    await refundStorage(env, auth, charge);
    const fresh = await loadItem(env, auth, itemId).catch(() => null);
    if (fresh && Number(fresh.version) === expected) {
      throw new OwnerzError("project_memory_cap_reached",
        "Project Memory cap reached (5 MB per account on this network). Delete items first. No credits were charged.", 429);
    }
    throw new OwnerzError("project_memory_conflict", "Item changed concurrently; credits refunded, reload and retry.", 409);
  }
  const row = await loadItem(env, auth, itemId);
  return { ...itemView(row), credits_charged: credits, ...storageView(charge), balance_credits: await availableCredits(env, auth) };
}

/** Move a task across kanban columns (or reorder inside one). Free. */
export async function moveProjectTask(
  env: Env, auth: AuthContext, itemIdRaw: unknown, input: Record<string, unknown>,
) {
  requireWriteScope(auth);
  const itemId = idOf(itemIdRaw ?? input.item_id, "item_id");
  const current = await loadItem(env, auth, itemId);
  if (current.kind !== "task") {
    throw new OwnerzError("invalid_input", "only tasks move across kanban columns; use update for other kinds");
  }
  const status = statusOf("task", input.status, String(current.status));
  let position = positionOf(input.position);
  if (position === null) {
    const tail = await env.DB.prepare(
      `SELECT COALESCE(MAX(position), 0) AS tail FROM project_memory_items
        WHERE project_id = ? AND account_id = ? AND network = ?
          AND kind = 'task' AND status = ? AND deleted_at IS NULL AND id != ?`,
    ).bind(current.project_id, auth.accountId, authNetwork(auth), status, itemId)
      .first<{ tail: number }>();
    position = Number(tail?.tail ?? 0) + 1000;
  }
  const timestamp = now();
  await env.DB.prepare(
    `UPDATE project_memory_items SET status = ?, position = ?, version = version + 1, updated_at = ?
      WHERE id = ? AND account_id = ? AND network = ? AND deleted_at IS NULL`,
  ).bind(status, position, timestamp, itemId, auth.accountId, authNetwork(auth)).run();
  const row = await loadItem(env, auth, itemId);
  return { ...itemView(row, false), credits_charged: 0 };
}

export async function deleteProjectItem(env: Env, auth: AuthContext, itemIdRaw: unknown) {
  requireWriteScope(auth);
  const itemId = idOf(itemIdRaw, "item_id");
  await loadItem(env, auth, itemId);
  await cleanupSoftDeleted(env, auth);
  await env.DB.prepare(
    "DELETE FROM project_memory_items WHERE id = ? AND account_id = ? AND network = ?",
  ).bind(itemId, auth.accountId, authNetwork(auth)).run();
  return { deleted: itemId, credits_charged: 0 };
}

/** Ask/answer inbox: open questions across projects, oldest first. */
export async function listProjectInbox(env: Env, auth: AuthContext, input: Record<string, unknown> = {}) {
  const { limit, offset } = pageOf(input);
  const status = scalarText(input.status, "status").trim().toLowerCase() || "open";
  if (!KIND_STATUSES.question.includes(status)) {
    throw new OwnerzError("invalid_input", `status must be one of ${KIND_STATUSES.question.join(", ")}`);
  }
  const projectId = scalarText(input.project_id, "project_id").trim() || null;
  const clauses = ["i.account_id = ?", "i.network = ?", "i.deleted_at IS NULL",
    "i.kind = 'question'", "i.status = ?"];
  const binds: unknown[] = [auth.accountId, authNetwork(auth), status];
  if (projectId) { clauses.push("i.project_id = ?"); binds.push(idOf(projectId, "project_id")); }
  const where = clauses.join(" AND ");
  const rows = await env.DB.prepare(
    `SELECT i.*, p.name AS project_name FROM project_memory_items i
       JOIN project_memory_projects p ON p.id = i.project_id AND p.deleted_at IS NULL
      WHERE ${where} ORDER BY i.created_at ASC LIMIT ? OFFSET ?`,
  ).bind(...binds, limit, offset).all<Record<string, unknown>>();
  const total = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM project_memory_items i WHERE ${where}`,
  ).bind(...binds).first<{ n: number }>();
  return {
    questions: rows.results.map((row) => ({ ...itemView(row), project_name: String(row.project_name ?? "") })),
    count: rows.results.length, total: Number(total?.n ?? 0),
    limit, offset, credits_charged: 0,
  };
}

/** Answer a question. Priced as storage: only uncovered lot blocks. */
export async function answerProjectQuestion(
  env: Env, auth: AuthContext, itemIdRaw: unknown, input: Record<string, unknown>,
) {
  requireWriteScope(auth);
  const itemId = idOf(itemIdRaw ?? input.item_id, "item_id");
  const current = await loadItem(env, auth, itemId);
  if (current.kind !== "question") {
    throw new OwnerzError("invalid_input", "only question items can be answered");
  }
  const answer = boundedBody(input.answer, "answer", PROJECT_MEMORY.maxAnswerChars).trim();
  if (!answer) throw new OwnerzError("invalid_input", "answer is required");
  // Recompute the full stored payload including the answer, so an
  // answer can never grow the account past the cap uncounted.
  const merged = itemInputOf({
    title: current.title, body: current.body, status: "answered",
    priority: current.priority, labels: parseJsonArray(current.labels_json),
    acceptance_criteria: parseJsonArray(current.acceptance_json),
    assignee: current.assignee, milestone_id: current.milestone_id,
    due_date: current.due_date, position: current.position,
  }, "question", answer);
  const bytes = itemBytes(merged);
  await consumeWriteBudget(env, auth);
  await cleanupSoftDeleted(env, auth);
  const timestamp = now();
  const totalAfter = (await accountStorageBytes(env, auth))
    - Number(current.byte_size ?? 0) + bytes;
  const charge = await planStorageCharge(env, auth, totalAfter, timestamp);
  const credits = charge.credits;
  await chargeStorage(env, auth, charge, timestamp);
  const updated = await env.DB.prepare(
    `UPDATE project_memory_items
        SET answer_body = ?, answered_at = ?, status = 'answered',
            byte_size = ?, credits_paid = credits_paid + ?,
            version = version + 1, updated_at = ?
      WHERE id = ? AND account_id = ? AND network = ? AND deleted_at IS NULL AND version = ?
      ${ACCOUNT_CAP_GUARD}`,
  ).bind(answer, timestamp, bytes, credits, timestamp,
    itemId, auth.accountId, authNetwork(auth), Number(current.version),
    ...capGuardBinds(auth, Number(current.byte_size ?? 0), bytes)).run()
    .catch(async (error) => { await refundStorage(env, auth, charge); throw error; });
  if (!updated.meta.changes) {
    await refundStorage(env, auth, charge);
    const fresh = await loadItem(env, auth, itemId).catch(() => null);
    if (fresh && Number(fresh.version) === Number(current.version)) {
      throw new OwnerzError("project_memory_cap_reached",
        "Project Memory cap reached (5 MB per account on this network). Delete items first. No credits were charged.", 429);
    }
    throw new OwnerzError("project_memory_conflict", "Question changed concurrently; credits refunded, reload and retry.", 409);
  }
  const row = await loadItem(env, auth, itemId);
  return { ...itemView(row), credits_charged: credits, ...storageView(charge), balance_credits: await availableCredits(env, auth) };
}

const likeEscape = (value: string) => value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");

/** Bounded substring search over projects and items on this network. */
export async function searchProjectMemory(env: Env, auth: AuthContext, input: Record<string, unknown> = {}) {
  const query = scalarText(input.query, "query").trim();
  if (!query) throw new OwnerzError("invalid_input", "query is required");
  if (query.length > PROJECT_MEMORY.maxSearchChars) {
    throw new OwnerzError("input_too_large", `query exceeds ${PROJECT_MEMORY.maxSearchChars} characters`, 413);
  }
  const { limit, offset } = pageOf(input);
  const pattern = `%${likeEscape(query.toLowerCase())}%`;
  const projectId = scalarText(input.project_id, "project_id").trim() || null;
  const kind = scalarText(input.kind, "kind").trim() ? kindOf(input.kind) : null;
  const clauses = ["i.account_id = ?", "i.network = ?", "i.deleted_at IS NULL",
    "(LOWER(i.title) LIKE ? ESCAPE '\\' OR LOWER(i.body) LIKE ? ESCAPE '\\'"
    + " OR LOWER(i.labels_json) LIKE ? ESCAPE '\\' OR LOWER(i.answer_body) LIKE ? ESCAPE '\\'"
    + " OR LOWER(i.id) LIKE ? ESCAPE '\\'"
    + " OR (i.display_seq IS NOT NULL AND LOWER(i.kind || '-' || i.display_seq) LIKE ? ESCAPE '\\'))"];
  const binds: unknown[] = [auth.accountId, authNetwork(auth), pattern, pattern, pattern, pattern, pattern, pattern];
  if (projectId) { clauses.push("i.project_id = ?"); binds.push(idOf(projectId, "project_id")); }
  if (kind) { clauses.push("i.kind = ?"); binds.push(kind); }
  const where = clauses.join(" AND ");
  const rows = await env.DB.prepare(
    `SELECT i.*, p.name AS project_name FROM project_memory_items i
       JOIN project_memory_projects p ON p.id = i.project_id AND p.deleted_at IS NULL
      WHERE ${where} ORDER BY i.updated_at DESC LIMIT ? OFFSET ?`,
  ).bind(...binds, limit, offset).all<Record<string, unknown>>();
  const total = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM project_memory_items i WHERE ${where}`,
  ).bind(...binds).first<{ n: number }>();
  const projects = await env.DB.prepare(
    `SELECT * FROM project_memory_projects
      WHERE account_id = ? AND network = ? AND deleted_at IS NULL
        AND (LOWER(name) LIKE ? ESCAPE '\\' OR LOWER(description) LIKE ? ESCAPE '\\'
             OR LOWER(id) LIKE ? ESCAPE '\\'
             OR (display_seq IS NOT NULL AND LOWER('project-' || display_seq) LIKE ? ESCAPE '\\'))
      ORDER BY updated_at DESC LIMIT ?`,
  ).bind(auth.accountId, authNetwork(auth), pattern, pattern, pattern, pattern, limit)
    .all<Record<string, unknown>>();
  return {
    query,
    projects: projects.results.map(projectView),
    items: rows.results.map((row) => ({ ...itemView(row, false), project_name: String(row.project_name ?? "") })),
    count: rows.results.length, total: Number(total?.n ?? 0),
    limit, offset, credits_charged: 0,
  };
}

const slugify = (value: string) =>
  value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "item";
const yamlText = (value: string) => JSON.stringify(value);
const isoDate = (epoch: number) => new Date(epoch * 1000).toISOString().slice(0, 10);
const STATUS_LABEL: Record<string, string> = {
  backlog: "Backlog", todo: "To Do", in_progress: "In Progress",
  review: "Review", done: "Done",
};

function exportFileFor(kind: ProjectKind, row: Record<string, unknown>): { path: string; content: string } {
  const displayId = projectItemDisplayId(row);
  const seq = Number.isInteger(Number(row.display_seq)) && Number(row.display_seq) >= 1
    ? Number(row.display_seq) : displayId.split("-").slice(1).join("-").toLowerCase();
  const title = String(row.title);
  const labels = parseJsonArray(row.labels_json);
  const status = kind === "task" ? (STATUS_LABEL[String(row.status)] ?? String(row.status)) : String(row.status);
  const frontmatter = [
    "---",
    `id: ${kind}-${seq}`,
    `title: ${yamlText(title)}`,
    `status: ${yamlText(status)}`,
    `created_date: ${yamlText(isoDate(Number(row.created_at)))}`,
    `updated_date: ${yamlText(isoDate(Number(row.updated_at)))}`,
    ...(labels.length ? [`labels: [${labels.map(yamlText).join(", ")}]`] : []),
    ...(row.priority ? [`priority: ${yamlText(String(row.priority))}`] : []),
    ...(row.assignee ? [`assignee: [${yamlText(String(row.assignee))}]`] : []),
    ...(row.milestone_id ? [`milestone: ${yamlText(String(row.milestone_id))}`] : []),
    ...(row.due_date ? [`due_date: ${yamlText(String(row.due_date))}`] : []),
    `display_id: ${yamlText(displayId)}`,
    `ownerz_id: ${yamlText(String(row.id))}`,
    "---",
    "",
  ].join("\n");
  const sections = [`# ${title}`, ""];
  const body = String(row.body ?? "").trim();
  if (body) sections.push("## Description", "", body, "");
  const criteria = parseJsonArray(row.acceptance_json);
  if (criteria.length) {
    sections.push("## Acceptance Criteria", "",
      ...criteria.map((c) => `- [${row.status === "done" ? "x" : " "}] ${c}`), "");
  }
  const answer = String(row.answer_body ?? "").trim();
  if (answer) sections.push("## Answer", "", answer, "");
  const folder = { task: "tasks", decision: "decisions", doc: "docs", milestone: "milestones", question: "questions" }[kind];
  return {
    path: `backlog/${folder}/${kind}-${seq} - ${slugify(title)}.md`,
    content: `${frontmatter}${sections.join("\n")}`,
  };
}

/**
 * Backlog-compatible markdown export: one frontmatter file per item
 * under backlog/{tasks,decisions,docs,milestones,questions}/ plus an
 * index README. Bounded by items and total bytes; page with
 * limit/offset for larger projects. Free.
 */
export async function exportProjectMemory(
  env: Env, auth: AuthContext, projectIdRaw: unknown, input: Record<string, unknown> = {},
) {
  const project = await loadProject(env, auth,
    idOf(projectIdRaw ?? input.project_id, "project_id"));
  const projectId = String(project.id);
  const rawLimit = Number(input.limit ?? PROJECT_MEMORY.maxExportItems);
  const rawOffset = Number(input.offset ?? 0);
  if (!Number.isFinite(rawLimit) || !Number.isFinite(rawOffset)) {
    throw new OwnerzError("invalid_input", "limit and offset must be numbers");
  }
  const limit = Math.min(PROJECT_MEMORY.maxExportItems, Math.max(1, Math.floor(rawLimit) || PROJECT_MEMORY.maxExportItems));
  const offset = Math.min(PROJECT_MEMORY.maxOffset, Math.max(0, Math.floor(rawOffset) || 0));
  const rows = await env.DB.prepare(
    `SELECT * FROM project_memory_items
      WHERE project_id = ? AND account_id = ? AND network = ? AND deleted_at IS NULL
      ORDER BY kind, created_at ASC, id ASC LIMIT ? OFFSET ?`,
  ).bind(projectId, auth.accountId, authNetwork(auth), limit, offset)
    .all<Record<string, unknown>>();
  const total = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM project_memory_items
      WHERE project_id = ? AND account_id = ? AND network = ? AND deleted_at IS NULL`,
  ).bind(projectId, auth.accountId, authNetwork(auth)).first<{ n: number }>();
  const files: { path: string; content: string }[] = [];
  let totalBytes = 0;
  for (const row of rows.results) {
    const kind = kindOf(row.kind);
    // File names and frontmatter use the stable display_seq assigned at
    // creation, so paged exports and exports after deletes keep the
    // same task-1 / TASK-1 identity as the board.
    const file = exportFileFor(kind, row);
    totalBytes += byteLen(file.content);
    if (totalBytes > PROJECT_MEMORY.maxExportBytes) {
      throw new OwnerzError("export_too_large",
        "Export exceeds 1 MB; page it with a smaller limit and offset. No credits were charged.", 413);
    }
    files.push(file);
  }
  const index = [
    `# ${String(project.name)}`, "",
    String(project.description ?? "").trim(), "",
    `Project: ${projectDisplayId(project)} (${String(project.id)})`,
    `Direct link (owner sign-in required): ${PROJECT_MEMORY_ORIGIN}${projectDirectPath(String(project.id))}`,
    `Exported from Ownerz Project Memory (${files.length} of ${Number(total?.n ?? 0)} items, offset ${offset}).`,
    "Layout is backlog-compatible markdown: frontmatter files under backlog/tasks, backlog/decisions, backlog/docs, backlog/milestones, backlog/questions.",
    "",
    ...files.map((f) => `- ${f.path}`), "",
  ].join("\n");
  return {
    project: projectView(project),
    format: "backlog-markdown",
    files: [{ path: "backlog/README.md", content: index }, ...files],
    markdown: [{ path: "backlog/README.md", content: index }, ...files]
      .map((f) => `<!-- file: ${f.path} -->\n${f.content}`).join("\n"),
    count: files.length, total: Number(total?.n ?? 0), limit, offset,
    credits_charged: 0,
  };
}
