import { findTool, quoteCredits } from "./catalog";
import { decryptResult, encryptResult, fromBase64, sha256Hex, sha512Hex, hashMatchesStored, signReceipt, timingSafeEqual } from "./crypto";
import { OwnerzError, type AuthContext, type Env } from "./types";

/**
 * Closed Proton mail loop.
 *
 * The coordinator injects core.runTool as `runner`. This module deliberately
 * does not import core.ts, so mail -> core circular imports cannot form.
 * Import is authenticated by the Ownerz API key and additionally bound to the
 * Proton sender linked to that same account. Approval is the only transition
 * that can execute or charge.
 */

export const MAIL_ORDER_TTL_SECONDS = 24 * 60 * 60;
export const MAIL_CLAIM_TTL_SECONDS = 10 * 60;

const MAX_TEXT_CHARS = 100_000;
const MAX_PDF_BYTES = 5_000_000;
// Decode-after-cap: base64 for a max-size PDF is at most this many chars;
// anything longer is rejected before fromBase64 allocates the decoded bytes.
const MAX_PDF_BASE64_CHARS = Math.ceil(MAX_PDF_BYTES / 3) * 4;
// Pending imports hold encrypted input (up to ~5 MB) for 24h; cap how many
// can await approval per account so import alone cannot grow storage.
export const MAX_PENDING_MAIL_ORDERS = 20;
// Approval retries re-decrypt and re-call the runner; bound them per order.
export const MAX_MAIL_APPROVE_ATTEMPTS = 10;
const MAX_SENDER_CHARS = 320;
const MAX_SUBJECT_CHARS = 998;
const MAX_MESSAGE_ID_CHARS = 512;
const MAX_FILENAME_RAW_CHARS = 1_024;
const MAX_CONTENT_TYPE_CHARS = 256;
const MAX_MAIL_ORDER_ID_CHARS = 128;
const EXECUTABLE_TOOLS = new Set(["pdf_to_text", "text_to_pdf", "redact_pii", "summarize"]);
const SOURCES = new Set(["proton_free_manual", "proton_bridge", "eml_import", "api"]);

export interface MailAttachmentInput {
  filename: string;
  content_type: string;
  size_bytes: number;
  sha256?: string;
  /** UTF-8 content for .txt/.md attachments only. */
  text?: string;
  /** Base64 content for a PDF attachment used by pdf_to_text only. */
  pdf_base64?: string;
}

export interface MailImportInput {
  from: string;
  subject?: string;
  body: string;
  message_id?: string;
  source?: string;
  attachments?: MailAttachmentInput[];
}

export type MailToolRunner = (
  env: Env,
  auth: AuthContext,
  toolId: string,
  input: Record<string, unknown>,
  idempotencyKey: string,
) => Promise<Record<string, unknown>>;

interface ParsedOwnerzMail {
  toolId: string;
  idempotencyKey: string;
  content: string;
  title?: string;
  sentences?: number;
}

const now = () => Math.floor(Date.now() / 1000);
const id = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;

function requireMailScope(auth: AuthContext) {
  if (!auth.scopes.includes("tools:run") && !auth.scopes.includes("mail:import")) {
    throw new OwnerzError("forbidden", "API key cannot import or approve mail orders", 403);
  }
}

export function normalizeEmailAddress(value: string): string {
  if (typeof value !== "string" || value.length > MAX_SENDER_CHARS) {
    throw new OwnerzError("invalid_sender", "A valid sender email address is required");
  }
  const bracketed = value.match(/<([^<>\s]+@[^<>\s]+)>/);
  const email = (bracketed?.[1] ?? value).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new OwnerzError("invalid_sender", "A valid sender email address is required");
  }
  return email;
}

export function parseOwnerzMail(body: string): ParsedOwnerzMail {
  if (typeof body !== "string" || body.length > 220_000) {
    throw new OwnerzError("invalid_mail_order", "Mail body is missing or too large", 413);
  }
  const normalized = body.replace(/\r\n?/g, "\n").trimStart();
  const [headerBlock, ...contentParts] = normalized.split(/\n[ \t]*\n/);
  const lines = headerBlock.split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines[0] !== "OWNERZ/1") {
    throw new OwnerzError("invalid_mail_order", "Mail body must start with the OWNERZ/1 order block");
  }

  const headers = new Map<string, string>();
  for (const line of lines.slice(1)) {
    const match = line.match(/^([a-z_]+)=(.+)$/);
    if (!match) throw new OwnerzError("invalid_mail_order", "Malformed OWNERZ/1 header line");
    if (headers.has(match[1])) throw new OwnerzError("invalid_mail_order", `Duplicate OWNERZ/1 header: ${match[1]}`);
    headers.set(match[1], match[2].trim());
  }

  const toolId = headers.get("tool") ?? "";
  const idempotencyKey = headers.get("idempotency_key") ?? "";
  if (!EXECUTABLE_TOOLS.has(toolId)) {
    throw new OwnerzError("tool_not_executable", `Unknown executable mail tool: ${toolId || "(missing)"}`, 404);
  }
  if (!idempotencyKey || idempotencyKey.length > 128 || /[\s]/.test(idempotencyKey)) {
    throw new OwnerzError("invalid_idempotency_key", "idempotency_key is required, has no spaces, and is at most 128 characters");
  }
  for (const key of headers.keys()) {
    if (!["tool", "idempotency_key", "title", "sentences"].includes(key)) {
      throw new OwnerzError("invalid_mail_order", `Unsupported OWNERZ/1 header: ${key}`);
    }
  }

  let sentences: number | undefined;
  if (headers.has("sentences")) {
    sentences = Number(headers.get("sentences"));
    if (!Number.isInteger(sentences) || sentences < 1 || sentences > 12) {
      throw new OwnerzError("invalid_mail_order", "sentences must be an integer between 1 and 12");
    }
  }

  return {
    toolId,
    idempotencyKey,
    content: contentParts.join("\n\n").trim(),
    title: headers.get("title")?.slice(0, 120),
    sentences,
  };
}

function safeFilename(value: unknown): string {
  if (typeof value !== "string" || value.length > MAX_FILENAME_RAW_CHARS) {
    throw new OwnerzError("invalid_attachment", "Attachment filename is invalid");
  }
  const basename = value.replaceAll("\\", "/").split("/").pop()?.trim() ?? "";
  if (!basename || basename.length > 160 || basename.includes("\0")) {
    throw new OwnerzError("invalid_attachment", "Attachment filename is invalid");
  }
  return basename;
}

/** Optional declared attachment hash: format-checked (bounded) and compared
 * in constant time against the computed digest. Fails closed. */
function checkAttachmentHash(declared: unknown, digest: string) {
  if (declared === undefined || declared === null || declared === "") return;
  if (typeof declared !== "string" || !/^[0-9a-f]{64}$/i.test(declared)
    || !timingSafeEqual(declared.toLowerCase(), digest)) {
    throw new OwnerzError("attachment_hash_mismatch", "Attachment SHA-256 does not match its content", 409);
  }
}

async function validateAttachments(
  toolId: string,
  attachments: MailAttachmentInput[] | undefined,
): Promise<{ metadata: Array<Record<string, unknown>>; text?: string; pdfBase64?: string; title?: string }> {
  if (attachments === undefined || attachments === null) return { metadata: [] };
  if (!Array.isArray(attachments)) {
    throw new OwnerzError("invalid_attachment", "attachments must be an array");
  }
  if (!attachments.length) return { metadata: [] };
  if (attachments.length > 3) throw new OwnerzError("invalid_attachment", "At most three attachments are accepted", 413);

  const metadata: Array<Record<string, unknown>> = [];
  let combinedText = "";
  let pdfBase64: string | undefined;
  let title: string | undefined;

  for (const attachment of attachments) {
    if (!attachment || typeof attachment !== "object") {
      throw new OwnerzError("invalid_attachment", "Attachment entries must be objects");
    }
    const filename = safeFilename(attachment.filename);
    if (typeof attachment.content_type !== "string" || attachment.content_type.length > MAX_CONTENT_TYPE_CHARS) {
      throw new OwnerzError("invalid_attachment", "Attachment content_type is invalid");
    }
    const contentType = attachment.content_type.toLowerCase().split(";")[0].trim();
    const size = Number(attachment.size_bytes);
    if (!Number.isInteger(size) || size < 0) {
      throw new OwnerzError("invalid_attachment", "Attachment size_bytes must be a non-negative integer");
    }
    const lower = filename.toLowerCase();
    const isText = (contentType === "text/plain" || contentType === "text/markdown") && (lower.endsWith(".txt") || lower.endsWith(".md"));
    const isPdf = contentType === "application/pdf" && lower.endsWith(".pdf");

    if (isText) {
      if (toolId === "pdf_to_text") throw new OwnerzError("invalid_attachment", "Text attachments cannot be used with pdf_to_text");
      if (typeof attachment.text !== "string") throw new OwnerzError("invalid_attachment", "Text attachment content is required");
      // Bound before encoding/hashing: char cap, declared-size cap (UTF-8
      // is at most 4 bytes per char), and the cumulative combined cap.
      if (attachment.text.length > MAX_TEXT_CHARS || size > MAX_TEXT_CHARS * 4
        || combinedText.length + attachment.text.length > MAX_TEXT_CHARS) {
        throw new OwnerzError("invalid_attachment", "Text attachment size does not match or exceeds 100,000 characters", 413);
      }
      const bytes = new TextEncoder().encode(attachment.text);
      if (bytes.length !== size) {
        throw new OwnerzError("invalid_attachment", "Text attachment size does not match or exceeds 100,000 characters", 413);
      }
      const digest = await sha256Hex(bytes);
      checkAttachmentHash(attachment.sha256, digest);
      combinedText = combinedText ? `${combinedText}\n\n${attachment.text}` : attachment.text;
      title ??= filename.replace(/\.(txt|md)$/i, "");
      metadata.push({ filename, content_type: contentType, size_bytes: size, sha256: digest, sha512: await sha512Hex(bytes), handling: "text_input" });
      continue;
    }

    if (isPdf) {
      if (toolId !== "pdf_to_text") throw new OwnerzError("invalid_attachment", "PDF attachments are accepted only for pdf_to_text");
      if (pdfBase64) throw new OwnerzError("invalid_attachment", "Only one PDF attachment is accepted");
      if (typeof attachment.pdf_base64 !== "string" || !attachment.pdf_base64) {
        throw new OwnerzError("invalid_attachment", "PDF attachment pdf_base64 content is required");
      }
      // Decode-after-cap: declared size and encoded length are bounded
      // before fromBase64 allocates anything.
      if (size > MAX_PDF_BYTES || attachment.pdf_base64.length > MAX_PDF_BASE64_CHARS) {
        throw new OwnerzError("invalid_attachment", "PDF attachment size does not match or exceeds 5 MB", 413);
      }
      let bytes: Uint8Array;
      try {
        bytes = fromBase64(attachment.pdf_base64);
      } catch {
        throw new OwnerzError("invalid_attachment", "PDF attachment is not valid base64");
      }
      if (bytes.length !== size || bytes.length > MAX_PDF_BYTES) {
        throw new OwnerzError("invalid_attachment", "PDF attachment size does not match or exceeds 5 MB", 413);
      }
      if (new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-") {
        throw new OwnerzError("invalid_attachment", "PDF attachment does not start with a PDF header");
      }
      const digest = await sha256Hex(bytes);
      checkAttachmentHash(attachment.sha256, digest);
      pdfBase64 = attachment.pdf_base64;
      metadata.push({ filename, content_type: contentType, size_bytes: size, sha256: digest, sha512: await sha512Hex(bytes), handling: "pdf_input" });
      continue;
    }

    throw new OwnerzError(
      "unsupported_attachment",
      "Only .txt/.md text attachments and one .pdf attachment for pdf_to_text are accepted",
      415,
    );
  }

  return { metadata, text: combinedText || undefined, pdfBase64, title };
}

async function buildToolInput(parsed: ParsedOwnerzMail, attachments?: MailAttachmentInput[]) {
  const checked = await validateAttachments(parsed.toolId, attachments);
  if (parsed.toolId === "pdf_to_text") {
    if (!checked.pdfBase64) {
      throw new OwnerzError("invalid_input", "pdf_to_text mail orders require one PDF attachment");
    }
    return { input: { pdf_base64: checked.pdfBase64 }, metadata: checked.metadata };
  }

  const text = [parsed.content, checked.text].filter(Boolean).join("\n\n").trim();
  if (!text) throw new OwnerzError("invalid_input", "Mail order text or a text attachment is required");
  if (text.length > MAX_TEXT_CHARS) throw new OwnerzError("input_too_large", "text exceeds 100,000 characters", 413);
  const input: Record<string, unknown> = { text };
  if (parsed.toolId === "text_to_pdf") input.title = parsed.title ?? checked.title ?? "Ownerz document";
  if (parsed.toolId === "summarize" && parsed.sentences) input.sentences = parsed.sentences;
  return { input, metadata: checked.metadata };
}

function quoteFor(toolId: string, input: Record<string, unknown>) {
  const tool = findTool(toolId)!;
  return {
    tool_id: tool.id,
    credits: quoteCredits(tool, input),
    currency: "OWNERZ_CREDIT",
    privacy_level: tool.privacyLevel,
    content_access: tool.contentAccess,
    retention: tool.retention,
    provider: tool.provider,
  };
}

async function purgeExpired(env: Env, accountId: string) {
  const timestamp = now();
  await env.DB.prepare(
    `UPDATE mail_orders
        SET status = 'expired', input_ciphertext = NULL, input_iv = NULL,
            claim_expires_at = NULL, updated_at = ?
      WHERE account_id = ? AND status = 'awaiting_approval' AND expires_at <= ?`,
  ).bind(timestamp, accountId, timestamp).run();
}

function orderResponse(row: Record<string, unknown>, duplicate = false) {
  return {
    mail_order_id: row.id,
    status: row.status,
    tool_id: row.tool_id,
    quote_credits: Number(row.quote_credits),
    charged_credits: row.status === "delivered" ? Number(row.quote_credits) : 0,
    billing_status: row.status === "delivered" ? "settled" : row.status === "failed" ? "refunded_or_not_charged" : "not_charged",
    input_hash: row.input_hash,
    attachments: JSON.parse(String(row.attachment_metadata_json ?? "[]")),
    source: row.source,
    sender_binding: "authenticated_api_key_and_linked_proton_sender",
    expires_at: row.expires_at ? Number(row.expires_at) : null,
    executed_job_id: row.executed_job_id ?? null,
    error_code: row.error_code ?? null,
    duplicate,
    next_step: row.status === "awaiting_approval"
      ? "Approve or reject explicitly. Import alone never executes or charges."
      : undefined,
  };
}

async function fetchOrder(env: Env, auth: AuthContext, mailOrderId: string) {
  if (typeof mailOrderId !== "string" || !mailOrderId || mailOrderId.length > MAX_MAIL_ORDER_ID_CHARS) {
    throw new OwnerzError("mail_order_not_found", "Mail order not found", 404);
  }
  const row = await env.DB.prepare("SELECT * FROM mail_orders WHERE id = ? AND account_id = ?")
    .bind(mailOrderId, auth.accountId).first<Record<string, unknown>>();
  if (!row) throw new OwnerzError("mail_order_not_found", "Mail order not found", 404);
  return row;
}

export async function importMailOrder(env: Env, auth: AuthContext, payload: MailImportInput) {
  requireMailScope(auth);
  await purgeExpired(env, auth.accountId);

  const sender = normalizeEmailAddress(payload.from);
  const senderHash = await sha512Hex(sender);
  const link = await env.DB.prepare(
    "SELECT email_hash, status FROM proton_links WHERE account_id = ?",
  ).bind(auth.accountId).first<Record<string, unknown>>();
  if (!link) {
    throw new OwnerzError(
      "proton_not_linked",
      "Link the Proton sender address to this Ownerz account before importing mail",
      409,
    );
  }
  if (!(await hashMatchesStored(sender, link.email_hash))) {
    throw new OwnerzError(
      "sender_account_mismatch",
      "Mail sender does not match the Proton address linked to this Ownerz account",
      403,
    );
  }

  const parsed = parseOwnerzMail(payload.body ?? "");
  if (payload.subject !== undefined && payload.subject !== null
    && (typeof payload.subject !== "string" || payload.subject.length > MAX_SUBJECT_CHARS)) {
    throw new OwnerzError("invalid_mail_order", "Mail subject is too long", 413);
  }
  const subject = (payload.subject ?? "").trim();
  const subjectTool = subject.match(/^Ownerz order:\s*([a-z0-9_]+)$/i)?.[1]?.toLowerCase();
  if (subjectTool && subjectTool !== parsed.toolId) {
    throw new OwnerzError("mail_subject_mismatch", "Mail subject tool does not match the OWNERZ/1 tool", 409);
  }
  const source = payload.source ?? "eml_import";
  if (typeof source !== "string" || !SOURCES.has(source)) {
    throw new OwnerzError("invalid_mail_source", "Unsupported mail import source");
  }

  const { input, metadata } = await buildToolInput(parsed, payload.attachments);
  const inputHash = await sha512Hex(JSON.stringify(input));
  if (payload.message_id !== undefined && payload.message_id !== null
    && (typeof payload.message_id !== "string" || payload.message_id.length > MAX_MESSAGE_ID_CHARS + 2)) {
    throw new OwnerzError("invalid_message_id", "message_id is too long");
  }
  const messageId = (payload.message_id ?? "").trim().replace(/^<|>$/g, "");
  if (messageId.length > MAX_MESSAGE_ID_CHARS) throw new OwnerzError("invalid_message_id", "message_id is too long");
  const messageIdHash = messageId ? await sha512Hex(messageId) : null;
  const legacyMessageIdHash = messageId ? await sha256Hex(messageId) : null;

  const existing = await env.DB.prepare(
    `SELECT * FROM mail_orders
      WHERE account_id = ?
        AND (idempotency_key = ? OR (? IS NOT NULL AND message_id_hash IN (?, ?)))
      ORDER BY created_at ASC LIMIT 1`,
  ).bind(auth.accountId, parsed.idempotencyKey, messageIdHash, messageIdHash, legacyMessageIdHash).first<Record<string, unknown>>();
  if (existing) {
    if (
      existing.tool_id !== parsed.toolId
      || !(await hashMatchesStored(JSON.stringify(input), existing.input_hash))
      || !(await hashMatchesStored(sender, existing.sender_hash))
      || (messageIdHash && existing.message_id_hash
        && !(await hashMatchesStored(messageId, existing.message_id_hash)))
    ) {
      throw new OwnerzError("mail_duplicate_conflict", "Mail idempotency key or Message-ID was already used with different content", 409);
    }
    return orderResponse(existing, true);
  }

  const quoted = quoteFor(parsed.toolId, input);
  const encrypted = await encryptResult(env, input);
  const timestamp = now();
  const orderId = id("mail");
  try {
    // Pending-import cap enforced atomically in the INSERT itself: the row
    // is created only while the account has fewer than the cap of orders
    // awaiting approval or executing. Dedupe above runs first, so a replay
    // of an existing order still returns it at the cap. Zero changes here
    // means the cap rejected the insert (unique-index races throw instead).
    const inserted = await env.DB.prepare(
      `INSERT INTO mail_orders
         (id, account_id, tool_id, quote_credits, status, input_hash, source, created_at,
          sender_hash, message_id_hash, idempotency_key, input_ciphertext, input_iv,
          attachment_metadata_json, expires_at, updated_at)
       SELECT ?, ?, ?, ?, 'awaiting_approval', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE (SELECT COUNT(*) FROM mail_orders
                WHERE account_id = ? AND status IN ('awaiting_approval', 'executing')) < ?`,
    ).bind(
      orderId,
      auth.accountId,
      parsed.toolId,
      quoted.credits,
      inputHash,
      source,
      timestamp,
      senderHash,
      messageIdHash,
      parsed.idempotencyKey,
      encrypted.ciphertext,
      encrypted.iv,
      JSON.stringify(metadata),
      timestamp + MAIL_ORDER_TTL_SECONDS,
      timestamp,
      auth.accountId,
      MAX_PENDING_MAIL_ORDERS,
    ).run();
    if (!inserted.meta.changes) {
      throw new OwnerzError(
        "mail_pending_limit",
        `At most ${MAX_PENDING_MAIL_ORDERS} mail orders can await approval; approve or reject one first. Nothing was charged.`,
        429,
      );
    }
  } catch (error) {
    if (error instanceof OwnerzError && error.code === "mail_pending_limit") throw error;
    // A concurrent import can win a unique index after the read above. Return
    // that row only when it is the same order; never create a second charge path.
    const raced = await env.DB.prepare(
      `SELECT * FROM mail_orders
        WHERE account_id = ?
          AND (idempotency_key = ? OR (? IS NOT NULL AND message_id_hash IN (?, ?)))
        ORDER BY created_at ASC LIMIT 1`,
    ).bind(auth.accountId, parsed.idempotencyKey, messageIdHash, messageIdHash, legacyMessageIdHash).first<Record<string, unknown>>();
    if (raced && raced.tool_id === parsed.toolId
      && await hashMatchesStored(JSON.stringify(input), raced.input_hash)
      && await hashMatchesStored(sender, raced.sender_hash)) {
      return orderResponse(raced, true);
    }
    throw error;
  }

  const row = await fetchOrder(env, auth, orderId);
  return { ...orderResponse(row), quote: quoted, proton_link_status: String(link.status) };
}

export async function listMailOrders(env: Env, auth: AuthContext, limit = 20) {
  requireMailScope(auth);
  await purgeExpired(env, auth.accountId);
  const bounded = Math.min(100, Math.max(1, Math.floor(limit) || 20));
  const rows = await env.DB.prepare(
    "SELECT * FROM mail_orders WHERE account_id = ? ORDER BY created_at DESC LIMIT ?",
  ).bind(auth.accountId, bounded).all<Record<string, unknown>>();
  return { mail_orders: rows.results.map((row) => orderResponse(row)) };
}

export async function getMailOrder(env: Env, auth: AuthContext, mailOrderId: string) {
  requireMailScope(auth);
  await purgeExpired(env, auth.accountId);
  return orderResponse(await fetchOrder(env, auth, mailOrderId));
}

export async function rejectMailOrder(env: Env, auth: AuthContext, mailOrderId: string) {
  requireMailScope(auth);
  if (typeof mailOrderId !== "string" || !mailOrderId || mailOrderId.length > MAX_MAIL_ORDER_ID_CHARS) {
    throw new OwnerzError("mail_order_not_found", "Mail order not found", 404);
  }
  await purgeExpired(env, auth.accountId);
  const timestamp = now();
  const rejected = await env.DB.prepare(
    `UPDATE mail_orders
        SET status = 'rejected', input_ciphertext = NULL, input_iv = NULL,
            rejected_at = ?, claim_expires_at = NULL, updated_at = ?
      WHERE id = ? AND account_id = ? AND status = 'awaiting_approval'`,
  ).bind(timestamp, timestamp, mailOrderId, auth.accountId).run();
  const row = await fetchOrder(env, auth, mailOrderId);
  if (!rejected.meta.changes && row.status !== "rejected") {
    throw new OwnerzError("mail_order_not_rejectable", `Mail order in status ${row.status} cannot be rejected`, 409);
  }
  return orderResponse(row, !rejected.meta.changes);
}

function resultText(result: unknown): { body: string; attachment?: Record<string, unknown> } {
  if (result && typeof result === "object") {
    const record = result as Record<string, unknown>;
    if (typeof record.pdf_base64 === "string") {
      return {
        body: "The PDF result is attached as ownerz-result.pdf.",
        attachment: {
          filename: "ownerz-result.pdf",
          content_type: "application/pdf",
          pdf_base64: record.pdf_base64,
        },
      };
    }
    if (typeof record.text === "string") return { body: record.text };
    if (typeof record.summary === "string") return { body: record.summary };
  }
  return { body: JSON.stringify(result, null, 2) };
}

export async function mailResultDraft(env: Env, auth: AuthContext, mailOrderId: string) {
  requireMailScope(auth);
  const row = await fetchOrder(env, auth, mailOrderId);
  if (row.status !== "delivered" || !row.executed_job_id) {
    throw new OwnerzError("mail_result_not_ready", "Mail order has no delivered result yet", 409);
  }
  const [link, job] = await Promise.all([
    env.DB.prepare("SELECT email_ciphertext, email_iv FROM proton_links WHERE account_id = ?")
      .bind(auth.accountId).first<Record<string, unknown>>(),
    env.DB.prepare("SELECT * FROM jobs WHERE id = ? AND account_id = ?")
      .bind(row.executed_job_id, auth.accountId).first<Record<string, unknown>>(),
  ]);
  if (!link) throw new OwnerzError("proton_not_linked", "Link the Proton sender address before creating a result draft", 409);
  if (!job) throw new OwnerzError("job_not_found", "Executed job not found", 404);

  const { email } = await decryptResult(env, String(link.email_ciphertext), String(link.email_iv)) as { email: string };
  let result: unknown = null;
  if (job.result_ciphertext && job.result_iv && Number(job.result_expires_at) > now()) {
    result = await decryptResult(env, String(job.result_ciphertext), String(job.result_iv));
  }
  let receipt: Record<string, unknown> | null = null;
  if (job.receipt_id) {
    const receiptRow = await env.DB.prepare("SELECT * FROM receipts WHERE id = ? AND account_id = ?")
      .bind(job.receipt_id, auth.accountId).first<Record<string, unknown>>();
    if (receiptRow) {
      const payload = JSON.parse(String(receiptRow.payload_json));
      let pqc: unknown = null;
      if (typeof receiptRow.pqc_signature === "string" && receiptRow.pqc_signature
          && typeof receiptRow.pqc_public_key_spki === "string" && receiptRow.pqc_public_key_spki) {
        pqc = { algorithm: "ML-DSA-44", signature: receiptRow.pqc_signature, public_key_spki: receiptRow.pqc_public_key_spki };
      } else if (receiptRow.algorithm === "Ed25519") {
        pqc = (await signReceipt(env, payload).catch(() => null))?.pqc ?? null;
      }
      receipt = {
        receipt_id: receiptRow.id,
        payload,
        signature: receiptRow.signature,
        algorithm: receiptRow.algorithm,
        ...(pqc ? { pqc } : {}),
      };
    }
  }

  const rendered = result === null
    ? { body: "The encrypted result has expired. Reopen the job with your Ownerz API key or submit a new order." }
    : resultText(result);
  const body = [
    "Your Ownerz job is complete.",
    "",
    rendered.body,
    "",
    "Receipt",
    `Job: ${job.id}`,
    `Tool: ${job.tool_id}`,
    `Credits: ${job.quote_credits}`,
    `Input hash: ${job.input_hash}`,
    `Output hash: ${job.output_hash ?? "unknown"}`,
    receipt ? `Receipt ID: ${receipt.receipt_id}` : "Receipt ID: unavailable",
    receipt ? `Receipt signature (${receipt.algorithm}): ${receipt.signature}` : "",
    receipt?.pqc ? `Receipt PQC co-signature (ML-DSA-44): ${(receipt.pqc as { signature: string }).signature}` : "",
    "",
    "This draft was not sent automatically. Review it in Proton Mail before sending.",
    "Post-quantum protection applies only to eligible encrypted Proton Mail when enabled by both accounts.",
  ].filter((line, index, lines) => line || lines[index - 1]).join("\n");

  return {
    status: "draft_not_sent",
    to: email,
    subject: `Ownerz result: ${row.tool_id}`,
    body,
    attachments: rendered.attachment ? [rendered.attachment] : [],
    mail_order_id: row.id,
    job_id: job.id,
    receipt,
    result_expires_at: job.result_expires_at ? Number(job.result_expires_at) : null,
  };
}

async function findRunnerJob(env: Env, auth: AuthContext, runnerKey: string) {
  return env.DB.prepare("SELECT * FROM jobs WHERE account_id = ? AND network = ? AND idempotency_key = ?")
    .bind(auth.accountId, auth.network ?? "starknet-sepolia", runnerKey).first<Record<string, unknown>>();
}

export async function approveMailOrder(
  env: Env,
  auth: AuthContext,
  mailOrderId: string,
  runner: MailToolRunner,
) {
  requireMailScope(auth);
  await purgeExpired(env, auth.accountId);
  const before = await fetchOrder(env, auth, mailOrderId);
  if (before.status === "delivered") {
    return { ...orderResponse(before, true), draft: await mailResultDraft(env, auth, mailOrderId) };
  }
  if (["rejected", "expired", "failed"].includes(String(before.status))) {
    throw new OwnerzError("mail_order_not_approvable", `Mail order in status ${before.status} cannot be approved`, 409);
  }

  const timestamp = now();
  const claim = await env.DB.prepare(
    `UPDATE mail_orders
        SET status = 'executing', approved_at = COALESCE(approved_at, ?),
            claim_expires_at = ?, attempt_count = attempt_count + 1,
            error_code = NULL, updated_at = ?
      WHERE id = ? AND account_id = ?
        AND input_ciphertext IS NOT NULL AND input_iv IS NOT NULL
        AND expires_at > ?
        AND attempt_count < ?
        AND (status = 'awaiting_approval'
             OR (status = 'executing' AND claim_expires_at IS NOT NULL AND claim_expires_at <= ?))`,
  ).bind(
    timestamp,
    timestamp + MAIL_CLAIM_TTL_SECONDS,
    timestamp,
    mailOrderId,
    auth.accountId,
    timestamp,
    MAX_MAIL_APPROVE_ATTEMPTS,
    timestamp,
  ).run();

  if (!claim.meta.changes) {
    const current = await fetchOrder(env, auth, mailOrderId);
    if (current.status === "awaiting_approval"
      && Number(current.attempt_count ?? 0) >= MAX_MAIL_APPROVE_ATTEMPTS) {
      throw new OwnerzError(
        "mail_attempt_limit",
        "Mail order approval attempt limit reached; reject it and import a new order",
        429,
      );
    }
    if (current.status === "delivered") {
      return { ...orderResponse(current, true), draft: await mailResultDraft(env, auth, mailOrderId) };
    }
    throw new OwnerzError(
      "mail_order_executing",
      "Mail order is already executing; retry approval after the claim expires or read its status",
      409,
      { mail_order_id: mailOrderId, claim_expires_at: current.claim_expires_at },
    );
  }

  const claimed = await fetchOrder(env, auth, mailOrderId);
  const runnerKey = `mail:${await sha512Hex(`${auth.accountId}:${mailOrderId}:${claimed.idempotency_key}`)}`;
  try {
    const input = await decryptResult(
      env,
      String(claimed.input_ciphertext),
      String(claimed.input_iv),
    ) as Record<string, unknown>;
    const job = await runner(env, auth, String(claimed.tool_id), input, runnerKey);
    if (job.status !== "delivered") {
      throw new OwnerzError("mail_execution_failed", `Tool job ended in status ${String(job.status)}`, 409, {
        job_id: job.job_id,
      });
    }
    await env.DB.prepare(
      `UPDATE mail_orders
          SET status = 'delivered', executed_job_id = ?, input_ciphertext = NULL,
              input_iv = NULL, claim_expires_at = NULL, error_code = NULL, updated_at = ?
        WHERE id = ? AND account_id = ? AND status = 'executing'`,
    ).bind(String(job.job_id), now(), mailOrderId, auth.accountId).run();
    const delivered = await fetchOrder(env, auth, mailOrderId);
    return { ...orderResponse(delivered), job, draft: await mailResultDraft(env, auth, mailOrderId) };
  } catch (error) {
    const job = await findRunnerJob(env, auth, runnerKey);
    const code = error instanceof OwnerzError ? error.code : "mail_execution_failed";

    if (job?.status === "delivered") {
      await env.DB.prepare(
        `UPDATE mail_orders
            SET status = 'delivered', executed_job_id = ?, input_ciphertext = NULL,
                input_iv = NULL, claim_expires_at = NULL, error_code = NULL, updated_at = ?
          WHERE id = ? AND account_id = ? AND status = 'executing'`,
      ).bind(String(job.id), now(), mailOrderId, auth.accountId).run();
      const delivered = await fetchOrder(env, auth, mailOrderId);
      return { ...orderResponse(delivered, true), draft: await mailResultDraft(env, auth, mailOrderId) };
    }

    if (code === "insufficient_balance" || code === "spending_cap_exceeded") {
      // No settled charge occurred. Keep the encrypted pending input so the
      // account holder can top up or raise the cap and explicitly approve again.
      await env.DB.prepare(
        `UPDATE mail_orders
            SET status = 'awaiting_approval', claim_expires_at = NULL,
                error_code = ?, updated_at = ?
          WHERE id = ? AND account_id = ? AND status = 'executing'`,
      ).bind(code, now(), mailOrderId, auth.accountId).run();
      throw error;
    }

    if (job && ["refunded", "rejected"].includes(String(job.status))) {
      await env.DB.prepare(
        `UPDATE mail_orders
            SET status = 'failed', executed_job_id = ?, input_ciphertext = NULL,
                input_iv = NULL, claim_expires_at = NULL, error_code = ?, updated_at = ?
          WHERE id = ? AND account_id = ? AND status = 'executing'`,
      ).bind(String(job.id), code, now(), mailOrderId, auth.accountId).run();
      throw error;
    }

    // Unknown interruption before a terminal job exists: release the claim for
    // an explicit retry. The runner idempotency key prevents a second charge
    // if the first attempt did create or settle a job.
    await env.DB.prepare(
      `UPDATE mail_orders
          SET status = 'awaiting_approval', claim_expires_at = NULL,
              error_code = ?, updated_at = ?
        WHERE id = ? AND account_id = ? AND status = 'executing'`,
    ).bind(code, now(), mailOrderId, auth.accountId).run();
    throw error;
  }
}
