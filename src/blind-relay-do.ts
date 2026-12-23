// Blind Relay Durable Object: one instance per account
// (idFromName(accountId)), so same-account isolation is structural,
// not a filter that can be forgotten. It routes ciphertext chunks
// between requester sockets and the account's browser-node sockets,
// queues them in DO storage only until job expiry (offline node /
// reconnecting requester), and writes metadata-only rows to D1
// (migration 0046: no ciphertext/plaintext columns).
//
// The DO never decrypts, never sees a secret key, and rejects any
// frame that is not the single PQC suite in blind-relay-protocol.ts.
// Auth happens in the Worker before upgrade; the DO trusts only the
// internal headers the Worker overwrites on the forwarded request
// (a DO is reachable solely through its binding).
import {
  BLIND_RELAY_ALG, BLIND_RELAY_BASE_CREDITS, BLIND_RELAY_CHUNK_PLAINTEXT_BYTES,
  BLIND_RELAY_CREDITS_PER_MIB, BLIND_RELAY_DAILY_JOBS_GLOBAL,
  BLIND_RELAY_DAILY_JOBS_PER_ACCOUNT,
  BLIND_RELAY_DAILY_REQUEST_BYTES_PER_ACCOUNT, BLIND_RELAY_JOB_ID_RE,
  BLIND_RELAY_MAX_ACTIVE_JOBS, BLIND_RELAY_MAX_CREDITS,
  BLIND_RELAY_MAX_NODE_SOCKETS, BLIND_RELAY_MAX_REQUEST_PLAINTEXT_BYTES,
  BLIND_RELAY_MAX_REQUESTER_SOCKETS, BLIND_RELAY_MAX_TTL_SECONDS,
  BLIND_RELAY_NODE_ERRORS, BLIND_RELAY_NODE_ID_RE, BLIND_RELAY_TOOL,
  ML_KEM_768_PUBLIC_KEY_BYTES, blindRelayJobCredits, clampBlindRelayTtl,
  isBase64OfBytes, isBlindRelayNonce, parseBlindRelayFrame,
  validateBlindRelayChunk, validateBlindRelayHeader,
  type BlindRelayHeader, type BlindRelayJobStatus,
} from "./blind-relay-protocol";
import { debitCredits, refundCredits } from "./balances";
import { isNetwork, type Network } from "./network";
import { DurableObject } from "cloudflare:workers";
import { OwnerzError, type Env } from "./types";

export interface BlindRelaySocketAttachment {
  role: "node" | "requester";
  accountId: string;
  nodeId?: string;
  /** Credential network: jobs charge this network's balance only. */
  network: Network;
  apiKeyId?: string;
  violations: number;
}

interface JobMeta {
  id: string;
  accountId: string;
  nodeId: string;
  nonce: string;
  replyPublicKey: string;
  header: BlindRelayHeader;
  status: BlindRelayJobStatus;
  createdAt: number;
  expiresAt: number;
  requestReceived: boolean[];
  committed: boolean;
  resultNonce?: string;
  resultHeader?: BlindRelayHeader;
  resultReceived: boolean[];
  resultCommitted: boolean;
  errorCode?: string;
  creditsCharged: number;
  network: Network;
  apiKeyId?: string;
  refunded?: boolean;
}

const now = () => Math.floor(Date.now() / 1000);
const META_KEY_RE = /^job:job_[a-f0-9]{32}$/;
const metaKey = (id: string) => `job:${id}`;
const chunkKey = (id: string, dir: "req" | "res", seq: number) => `job:${id}:${dir}:${seq}`;

type RelaySocket = WebSocket & {
  serializeAttachment?: (value: unknown) => void;
  deserializeAttachment?: () => unknown;
};

export class BlindRelayDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  // --- connection ---------------------------------------------------
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return Response.json({ error: "websocket_upgrade_required" }, { status: 426 });
    }
    const accountId = request.headers.get("x-ownerz-account-id") ?? "";
    const role = request.headers.get("x-ownerz-role");
    const nodeId = request.headers.get("x-ownerz-node-id") ?? undefined;
    const network = request.headers.get("x-ownerz-network") ?? "";
    const apiKeyId = request.headers.get("x-ownerz-api-key-id") ?? undefined;
    if (!accountId || (role !== "node" && role !== "requester") || !isNetwork(network)) {
      return Response.json({ error: "unauthorized" }, { status: 401 });
    }
    if (role === "node" && (!nodeId || !BLIND_RELAY_NODE_ID_RE.test(nodeId))) {
      return Response.json({ error: "invalid_node" }, { status: 400 });
    }
    const cap = role === "node" ? BLIND_RELAY_MAX_NODE_SOCKETS : BLIND_RELAY_MAX_REQUESTER_SOCKETS;
    if (this.ctx.getWebSockets(`role:${role}`).length >= cap) {
      return Response.json({ error: "too_many_sockets" }, { status: 429 });
    }
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]] as [WebSocket, RelaySocket];
    const tags = role === "node" ? [`role:node`, `node:${nodeId}`] : ["role:requester"];
    this.ctx.acceptWebSocket(server, tags);
    const attachment: BlindRelaySocketAttachment = {
      role, accountId, nodeId, network, apiKeyId, violations: 0,
    };
    server.serializeAttachment?.(attachment);
    this.send(server, {
      type: "hello", role, node_id: nodeId ?? null, alg: BLIND_RELAY_ALG,
      tool: BLIND_RELAY_TOOL, server_time: now(),
      caps: {
        chunk_plaintext_bytes: BLIND_RELAY_CHUNK_PLAINTEXT_BYTES,
        max_request_plaintext_bytes: BLIND_RELAY_MAX_REQUEST_PLAINTEXT_BYTES,
        max_ttl_seconds: BLIND_RELAY_MAX_TTL_SECONDS,
        max_active_jobs: BLIND_RELAY_MAX_ACTIVE_JOBS,
        daily_jobs_per_account: BLIND_RELAY_DAILY_JOBS_PER_ACCOUNT,
        daily_request_bytes_per_account: BLIND_RELAY_DAILY_REQUEST_BYTES_PER_ACCOUNT,
      },
      pricing: {
        base_credits: BLIND_RELAY_BASE_CREDITS,
        credits_per_started_mib: BLIND_RELAY_CREDITS_PER_MIB,
        max_credits: BLIND_RELAY_MAX_CREDITS,
      },
    });
    if (role === "node" && nodeId) {
      await this.touchNode(nodeId, accountId);
      await this.replayPendingJobs(server, nodeId);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    await this.handleFrame(ws as RelaySocket, message);
  }
  async webSocketClose(): Promise<void> { /* jobs persist until expiry; reconnect replays */ }
  async webSocketError(): Promise<void> { /* same as close */ }

  async alarm(): Promise<void> {
    const metas = await this.listJobs();
    const ts = now();
    for (const meta of metas) {
      if (meta.expiresAt <= ts) await this.finishJob(meta, "expired");
    }
    await this.scheduleAlarm();
  }

  // --- frame dispatch -------------------------------------------------
  async handleFrame(ws: RelaySocket, raw: string | ArrayBuffer): Promise<void> {
    const attachment = this.attachment(ws);
    if (!attachment) { ws.close(1008, "unauthorized"); return; }
    const frame = typeof raw === "string" ? parseBlindRelayFrame(raw) : null;
    if (!frame) return this.violate(ws, attachment, "invalid_frame");
    const type = frame.type as string;
    if (type === "ping") { this.send(ws, { type: "pong", server_time: now() }); return; }
    if (attachment.role === "requester") {
      switch (type) {
        case "job.create": return this.createJob(ws, attachment, frame);
        case "job.chunk": return this.requestChunk(ws, attachment, frame);
        case "job.commit": return this.requestCommit(ws, attachment, frame);
        case "job.resume": return this.resumeJob(ws, attachment, frame);
        case "job.ack": return this.ackJob(ws, attachment, frame);
        case "job.cancel": return this.cancelJob(ws, attachment, frame);
      }
    } else {
      switch (type) {
        case "job.received": return this.nodeReceived(ws, attachment, frame);
        case "job.result": return this.resultHeader(ws, attachment, frame);
        case "job.result.chunk": return this.resultChunk(ws, attachment, frame);
        case "job.result.commit": return this.resultCommit(ws, attachment, frame);
        case "job.error": return this.nodeError(ws, attachment, frame);
      }
    }
    return this.violate(ws, attachment, "unknown_frame");
  }

  // --- requester side ---------------------------------------------------
  private async createJob(
    ws: RelaySocket, att: BlindRelaySocketAttachment, frame: Record<string, unknown>,
  ): Promise<void> {
    const fail = (code: string) => this.send(ws, { type: "error", code, job_id: frame.job_id ?? null });
    const jobId = frame.job_id;
    const nodeId = frame.node_id;
    if (typeof jobId !== "string" || !BLIND_RELAY_JOB_ID_RE.test(jobId)) return fail("invalid_job_id");
    if (typeof nodeId !== "string" || !BLIND_RELAY_NODE_ID_RE.test(nodeId)) return fail("invalid_node");
    if (frame.tool !== BLIND_RELAY_TOOL) return fail("unsupported_tool");
    if (!isBlindRelayNonce(frame.nonce)) return fail("invalid_nonce");
    const ttl = clampBlindRelayTtl(frame.ttl_seconds);
    if (ttl === null) return fail("invalid_ttl");
    if (!isBase64OfBytes(frame.reply_public_key, ML_KEM_768_PUBLIC_KEY_BYTES)) {
      return fail("invalid_reply_key");
    }
    const headerError = validateBlindRelayHeader(frame.header, "request");
    if (headerError) return fail(headerError);
    // Same-account: the node must belong to this DO's account. A node
    // id from another account is indistinguishable from nonexistent.
    const node = await this.env.DB.prepare(
      "SELECT id, alg FROM blind_relay_nodes WHERE id = ? AND account_id = ? AND revoked_at IS NULL",
    ).bind(nodeId, att.accountId).first<{ id: string; alg: string }>().catch(() => null);
    if (!node) return fail("node_not_found");
    if (node.alg !== BLIND_RELAY_ALG) return fail("unsupported_alg");
    if (await this.ctx.storage.get(metaKey(jobId))) return fail("job_exists");
    if (await this.ctx.storage.get(`nonce:${frame.nonce}`)) return fail("nonce_reused");
    const active = (await this.listJobs()).filter((m) => m.expiresAt > now());
    if (active.length >= BLIND_RELAY_MAX_ACTIVE_JOBS) return fail("too_many_active_jobs");

    const header = frame.header as BlindRelayHeader;
    const ts = now();
    const credits = blindRelayJobCredits(header.plaintext_bytes);
    const meta: JobMeta = {
      id: jobId, accountId: att.accountId, nodeId, nonce: frame.nonce,
      replyPublicKey: frame.reply_public_key, header, status: "queued",
      createdAt: ts, expiresAt: ts + ttl,
      requestReceived: Array(header.total_chunks).fill(false),
      committed: false, resultReceived: [], resultCommitted: false,
      creditsCharged: credits, network: att.network, apiKeyId: att.apiKeyId,
    };
    // Charge before any ciphertext is accepted, on the credential
    // network only. Trial credits never fund relay jobs.
    let balanceCredits: number | undefined;
    try {
      const debit = await debitCredits(this.env, att.accountId, att.network, credits, {
        apiKeyId: att.apiKeyId, timestamp: ts, reverseOnLedgerFailure: true,
        ledger: { kind: "blind_relay", reference: jobId, timestamp: ts },
      });
      balanceCredits = debit.available_credits;
    } catch (error) {
      const code = error instanceof OwnerzError ? error.code : "billing_failed";
      this.send(ws, {
        type: "error", code, job_id: jobId, credits_required: credits,
      });
      return;
    }
    // D1 insert is the durable nonce authority (UNIQUE account+nonce)
    // and the atomic daily-cap gate: account jobs, global jobs, and
    // account request bytes for the UTC day are checked in the same
    // statement that creates the job row, so concurrent creates
    // cannot overshoot. If it does not land, credits are refunded
    // and no ciphertext is accepted.
    const dayStart = Math.floor(ts / 86_400) * 86_400;
    let inserted: { meta: { changes: number } };
    try {
      inserted = await this.env.DB.prepare(
        `INSERT INTO blind_relay_jobs
           (id, account_id, node_id, tool, alg, nonce, status,
            request_plaintext_bytes, request_chunks, created_at, expires_at)
         SELECT ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?
          WHERE (SELECT COUNT(*) FROM blind_relay_jobs
                  WHERE account_id = ? AND created_at >= ?) < ?
            AND (SELECT COUNT(*) FROM blind_relay_jobs
                  WHERE created_at >= ?) < ?
            AND (SELECT COALESCE(SUM(request_plaintext_bytes), 0)
                   FROM blind_relay_jobs
                  WHERE account_id = ? AND created_at >= ?) + ? <= ?`,
      ).bind(jobId, att.accountId, nodeId, BLIND_RELAY_TOOL, BLIND_RELAY_ALG,
        meta.nonce, header.plaintext_bytes, header.total_chunks, ts, meta.expiresAt,
        att.accountId, dayStart, BLIND_RELAY_DAILY_JOBS_PER_ACCOUNT,
        dayStart, BLIND_RELAY_DAILY_JOBS_GLOBAL,
        att.accountId, dayStart, header.plaintext_bytes,
        BLIND_RELAY_DAILY_REQUEST_BYTES_PER_ACCOUNT).run();
    } catch {
      await this.refundJob(meta);
      return fail("nonce_reused");
    }
    if (!inserted.meta.changes) {
      await this.refundJob(meta);
      this.send(ws, {
        type: "error", code: "daily_cap_reached", job_id: jobId,
        credits_refunded: credits,
      });
      return;
    }
    await this.ctx.storage.put(metaKey(jobId), meta);
    await this.ctx.storage.put(`nonce:${meta.nonce}`, jobId);
    await this.scheduleAlarm();
    const nodeSockets = this.nodeSockets(nodeId);
    this.send(ws, {
      type: "job.accepted", job_id: jobId, expires_at: meta.expiresAt,
      node_online: nodeSockets.length > 0,
      credits_charged: credits, balance_credits: balanceCredits,
    });
    if (nodeSockets.length) {
      meta.status = "delivered";
      await this.saveMeta(meta);
      await this.updateJobRow(meta);
      for (const socket of nodeSockets) this.sendDeliver(socket, meta);
    }
  }

  private async requestChunk(
    ws: RelaySocket, att: BlindRelaySocketAttachment, frame: Record<string, unknown>,
  ): Promise<void> {
    const meta = await this.loadJobFor(ws, att, frame);
    if (!meta) return;
    if (meta.committed) return this.send(ws, { type: "error", code: "already_committed", job_id: meta.id });
    const error = validateBlindRelayChunk(meta.header, frame.seq, frame.data);
    if (error) return this.send(ws, { type: "error", code: error, job_id: meta.id });
    const seq = frame.seq as number;
    const data = frame.data as string;
    const existing = await this.ctx.storage.get<string>(chunkKey(meta.id, "req", seq));
    if (existing !== undefined) {
      if (existing !== data) {
        this.send(ws, { type: "error", code: "chunk_conflict", job_id: meta.id, seq });
      }
      return; // idempotent resend
    }
    await this.ctx.storage.put(chunkKey(meta.id, "req", seq), data);
    meta.requestReceived[seq] = true;
    await this.saveMeta(meta);
    for (const socket of this.nodeSockets(meta.nodeId)) {
      this.send(socket, { type: "job.chunk", job_id: meta.id, seq, data });
    }
  }

  private async requestCommit(
    ws: RelaySocket, att: BlindRelaySocketAttachment, frame: Record<string, unknown>,
  ): Promise<void> {
    const meta = await this.loadJobFor(ws, att, frame);
    if (!meta) return;
    const missing = meta.requestReceived.flatMap((ok, seq) => (ok ? [] : [seq]));
    if (missing.length) {
      return this.send(ws, { type: "error", code: "incomplete_chunks", job_id: meta.id, missing });
    }
    if (!meta.committed) {
      meta.committed = true;
      if (this.nodeSockets(meta.nodeId).length) meta.status = "delivered";
      await this.saveMeta(meta);
      await this.updateJobRow(meta);
      for (const socket of this.nodeSockets(meta.nodeId)) {
        this.send(socket, { type: "job.commit", job_id: meta.id });
      }
    }
    this.send(ws, {
      type: "job.status", job_id: meta.id, status: meta.status,
      node_online: this.nodeSockets(meta.nodeId).length > 0, expires_at: meta.expiresAt,
    });
  }

  private async resumeJob(
    ws: RelaySocket, att: BlindRelaySocketAttachment, frame: Record<string, unknown>,
  ): Promise<void> {
    const meta = await this.loadJobFor(ws, att, frame);
    if (!meta) return;
    this.send(ws, { type: "job.status", job_id: meta.id, status: meta.status, expires_at: meta.expiresAt });
    if (meta.status === "failed") {
      this.send(ws, { type: "job.error", job_id: meta.id, code: meta.errorCode ?? "extraction_failed" });
    }
    if (meta.resultCommitted && meta.resultHeader && meta.resultNonce) {
      this.send(ws, {
        type: "job.result", job_id: meta.id, nonce: meta.resultNonce, header: meta.resultHeader,
      });
      for (let seq = 0; seq < meta.resultHeader.total_chunks; seq++) {
        const data = await this.ctx.storage.get<string>(chunkKey(meta.id, "res", seq));
        if (data !== undefined) this.send(ws, { type: "job.result.chunk", job_id: meta.id, seq, data });
      }
      this.send(ws, { type: "job.result.commit", job_id: meta.id });
    }
  }

  private async ackJob(
    ws: RelaySocket, att: BlindRelaySocketAttachment, frame: Record<string, unknown>,
  ): Promise<void> {
    const meta = await this.loadJobFor(ws, att, frame);
    if (!meta) return;
    if (!meta.resultCommitted) {
      return this.send(ws, { type: "error", code: "result_not_ready", job_id: meta.id });
    }
    await this.finishJob(meta, "completed");
    this.send(ws, { type: "job.status", job_id: meta.id, status: "completed" });
  }

  private async cancelJob(
    ws: RelaySocket, att: BlindRelaySocketAttachment, frame: Record<string, unknown>,
  ): Promise<void> {
    const meta = await this.loadJobFor(ws, att, frame);
    if (!meta) return;
    if (meta.resultCommitted) {
      return this.send(ws, { type: "error", code: "result_not_ready", job_id: meta.id });
    }
    for (const socket of this.nodeSockets(meta.nodeId)) {
      this.send(socket, { type: "job.cancelled", job_id: meta.id });
    }
    await this.finishJob(meta, "cancelled");
    this.send(ws, { type: "job.status", job_id: meta.id, status: "cancelled" });
  }

  // --- node side --------------------------------------------------------
  private async nodeReceived(
    ws: RelaySocket, att: BlindRelaySocketAttachment, frame: Record<string, unknown>,
  ): Promise<void> {
    const meta = await this.loadJobFor(ws, att, frame);
    if (!meta || meta.nodeId !== att.nodeId) return;
    if (meta.committed && meta.status === "delivered") {
      meta.status = "running";
      await this.saveMeta(meta);
      await this.updateJobRow(meta);
    }
  }

  private async resultHeader(
    ws: RelaySocket, att: BlindRelaySocketAttachment, frame: Record<string, unknown>,
  ): Promise<void> {
    const meta = await this.loadJobFor(ws, att, frame);
    if (!meta) return;
    const fail = (code: string) => this.send(ws, { type: "error", code, job_id: meta.id });
    if (meta.nodeId !== att.nodeId) return fail("wrong_node");
    if (!meta.committed) return fail("not_committed");
    if (!isBlindRelayNonce(frame.nonce) || frame.nonce === meta.nonce) return fail("invalid_nonce");
    const headerError = validateBlindRelayHeader(frame.header, "result");
    if (headerError) return fail(headerError);
    if (meta.resultHeader) {
      // Identical replay after reconnect is fine; a different result
      // for the same job is not.
      if (meta.resultNonce !== frame.nonce
        || JSON.stringify(meta.resultHeader) !== JSON.stringify(frame.header)) {
        return fail("result_conflict");
      }
      return;
    }
    meta.resultNonce = frame.nonce;
    meta.resultHeader = frame.header as BlindRelayHeader;
    meta.resultReceived = Array(meta.resultHeader.total_chunks).fill(false);
    await this.saveMeta(meta);
    for (const socket of this.requesterSockets()) {
      this.send(socket, {
        type: "job.result", job_id: meta.id, nonce: meta.resultNonce, header: meta.resultHeader,
      });
    }
  }

  private async resultChunk(
    ws: RelaySocket, att: BlindRelaySocketAttachment, frame: Record<string, unknown>,
  ): Promise<void> {
    const meta = await this.loadJobFor(ws, att, frame);
    if (!meta) return;
    if (meta.nodeId !== att.nodeId) {
      return this.send(ws, { type: "error", code: "wrong_node", job_id: meta.id });
    }
    if (!meta.resultHeader || meta.resultCommitted) {
      return this.send(ws, { type: "error", code: "result_not_open", job_id: meta.id });
    }
    const error = validateBlindRelayChunk(meta.resultHeader, frame.seq, frame.data);
    if (error) return this.send(ws, { type: "error", code: error, job_id: meta.id });
    const seq = frame.seq as number;
    const data = frame.data as string;
    const existing = await this.ctx.storage.get<string>(chunkKey(meta.id, "res", seq));
    if (existing !== undefined) {
      if (existing !== data) {
        this.send(ws, { type: "error", code: "chunk_conflict", job_id: meta.id, seq });
      }
      return;
    }
    await this.ctx.storage.put(chunkKey(meta.id, "res", seq), data);
    meta.resultReceived[seq] = true;
    await this.saveMeta(meta);
    for (const socket of this.requesterSockets()) {
      this.send(socket, { type: "job.result.chunk", job_id: meta.id, seq, data });
    }
  }

  private async resultCommit(
    ws: RelaySocket, att: BlindRelaySocketAttachment, frame: Record<string, unknown>,
  ): Promise<void> {
    const meta = await this.loadJobFor(ws, att, frame);
    if (!meta) return;
    if (meta.nodeId !== att.nodeId || !meta.resultHeader) {
      return this.send(ws, { type: "error", code: "result_not_open", job_id: meta.id });
    }
    const missing = meta.resultReceived.flatMap((ok, seq) => (ok ? [] : [seq]));
    if (missing.length) {
      return this.send(ws, { type: "error", code: "incomplete_chunks", job_id: meta.id, missing });
    }
    if (!meta.resultCommitted) {
      meta.resultCommitted = true;
      meta.status = "result_ready";
      await this.saveMeta(meta);
      await this.updateJobRow(meta);
      for (const socket of this.requesterSockets()) {
        this.send(socket, { type: "job.result.commit", job_id: meta.id });
      }
    }
    this.send(ws, { type: "job.status", job_id: meta.id, status: meta.status });
  }

  private async nodeError(
    ws: RelaySocket, att: BlindRelaySocketAttachment, frame: Record<string, unknown>,
  ): Promise<void> {
    const meta = await this.loadJobFor(ws, att, frame);
    if (!meta || meta.nodeId !== att.nodeId || meta.resultCommitted) return;
    const code = (BLIND_RELAY_NODE_ERRORS as readonly string[]).includes(String(frame.code))
      ? String(frame.code) : "extraction_failed";
    meta.status = "failed";
    meta.errorCode = code;
    await this.refundJob(meta);
    await this.saveMeta(meta);
    await this.updateJobRow(meta);
    // Ciphertext is no longer needed once the node has failed the job.
    await this.deleteChunks(meta);
    for (const socket of this.requesterSockets()) {
      this.send(socket, { type: "job.error", job_id: meta.id, code });
    }
  }

  // --- shared helpers ---------------------------------------------------
  private attachment(ws: RelaySocket): BlindRelaySocketAttachment | null {
    try {
      const value = ws.deserializeAttachment?.() as BlindRelaySocketAttachment | undefined;
      return value && (value.role === "node" || value.role === "requester") ? value : null;
    } catch { return null; }
  }

  private send(ws: RelaySocket, frame: Record<string, unknown>): void {
    try { ws.send(JSON.stringify(frame)); } catch { /* socket gone; job persists */ }
  }

  private violate(ws: RelaySocket, att: BlindRelaySocketAttachment, code: string): void {
    att.violations += 1;
    ws.serializeAttachment?.(att);
    this.send(ws, { type: "error", code });
    if (att.violations >= 3) ws.close(1008, "protocol_violation");
  }

  private nodeSockets(nodeId: string): RelaySocket[] {
    return this.ctx.getWebSockets(`node:${nodeId}`) as RelaySocket[];
  }
  private requesterSockets(): RelaySocket[] {
    return this.ctx.getWebSockets("role:requester") as RelaySocket[];
  }

  private sendDeliver(ws: RelaySocket, meta: JobMeta): void {
    this.send(ws, {
      type: "job.deliver", job_id: meta.id, tool: BLIND_RELAY_TOOL,
      nonce: meta.nonce, reply_public_key: meta.replyPublicKey,
      header: meta.header, expires_at: meta.expiresAt,
    });
  }

  private async replayPendingJobs(ws: RelaySocket, nodeId: string): Promise<void> {
    for (const meta of await this.listJobs()) {
      if (meta.nodeId !== nodeId || meta.resultCommitted || meta.status === "failed") continue;
      if (meta.expiresAt <= now()) { await this.finishJob(meta, "expired"); continue; }
      this.sendDeliver(ws, meta);
      for (let seq = 0; seq < meta.header.total_chunks; seq++) {
        if (!meta.requestReceived[seq]) continue;
        const data = await this.ctx.storage.get<string>(chunkKey(meta.id, "req", seq));
        if (data !== undefined) this.send(ws, { type: "job.chunk", job_id: meta.id, seq, data });
      }
      if (meta.committed) this.send(ws, { type: "job.commit", job_id: meta.id });
      if (meta.status === "queued") {
        meta.status = "delivered";
        await this.saveMeta(meta);
        await this.updateJobRow(meta);
      }
    }
  }

  private async loadJobFor(
    ws: RelaySocket, att: BlindRelaySocketAttachment, frame: Record<string, unknown>,
  ): Promise<JobMeta | null> {
    const jobId = frame.job_id;
    if (typeof jobId !== "string" || !BLIND_RELAY_JOB_ID_RE.test(jobId)) {
      this.send(ws, { type: "error", code: "invalid_job_id" });
      return null;
    }
    const meta = await this.ctx.storage.get<JobMeta>(metaKey(jobId));
    // Account check is defense in depth: this DO already serves one
    // account, but a stale attachment must never cross accounts.
    if (!meta || meta.accountId !== att.accountId) {
      this.send(ws, { type: "error", code: "job_not_found", job_id: jobId });
      return null;
    }
    if (meta.expiresAt <= now()) {
      await this.finishJob(meta, "expired");
      this.send(ws, { type: "error", code: "job_expired", job_id: jobId });
      return null;
    }
    return meta;
  }

  private async listJobs(): Promise<JobMeta[]> {
    const entries = await this.ctx.storage.list<JobMeta>({ prefix: "job:" });
    const metas: JobMeta[] = [];
    for (const [key, value] of entries) {
      if (META_KEY_RE.test(key) && value && typeof value === "object") metas.push(value);
    }
    return metas;
  }

  private saveMeta(meta: JobMeta): Promise<void> {
    return this.ctx.storage.put(metaKey(meta.id), meta);
  }

  private async deleteChunks(meta: JobMeta): Promise<void> {
    const keys: string[] = [];
    for (let seq = 0; seq < meta.header.total_chunks; seq++) keys.push(chunkKey(meta.id, "req", seq));
    const resultChunks = meta.resultHeader?.total_chunks ?? 0;
    for (let seq = 0; seq < resultChunks; seq++) keys.push(chunkKey(meta.id, "res", seq));
    if (keys.length) await this.ctx.storage.delete(keys);
  }

  /** Refund a job that never produced a committed result, once. */
  private async refundJob(meta: JobMeta): Promise<void> {
    if (meta.refunded || meta.resultCommitted || !(meta.creditsCharged > 0)) return;
    meta.refunded = true;
    await refundCredits(this.env, meta.accountId, meta.network, meta.creditsCharged, {
      apiKeyId: meta.apiKeyId,
      ledger: { kind: "blind_relay_refund", reference: meta.id, timestamp: now() },
    }).catch(() => undefined);
  }

  private async finishJob(meta: JobMeta, status: BlindRelayJobStatus): Promise<void> {
    meta.status = status;
    if (status === "expired" || status === "cancelled") await this.refundJob(meta);
    await this.deleteChunks(meta);
    await this.ctx.storage.delete([metaKey(meta.id), `nonce:${meta.nonce}`]);
    await this.updateJobRow(meta, true);
  }

  private async scheduleAlarm(): Promise<void> {
    const metas = await this.listJobs();
    if (!metas.length) return;
    const earliest = Math.min(...metas.map((m) => m.expiresAt));
    await this.ctx.storage.setAlarm(Math.max(earliest * 1000, Date.now() + 1000));
  }

  private async touchNode(nodeId: string, accountId: string): Promise<void> {
    await this.env.DB.prepare(
      "UPDATE blind_relay_nodes SET last_seen_at = ? WHERE id = ? AND account_id = ?",
    ).bind(now(), nodeId, accountId).run().catch(() => undefined);
  }

  /** Metadata-only D1 mirror. Status updates are best-effort: the DO
   * storage state is authoritative for routing, D1 is the audit row
   * (its INSERT at create time is the one hard gate). */
  private async updateJobRow(meta: JobMeta, terminal = false): Promise<void> {
    await this.env.DB.prepare(
      `UPDATE blind_relay_jobs
          SET status = ?, result_plaintext_bytes = ?, result_chunks = ?,
              error_code = ?, completed_at = ?
        WHERE id = ? AND account_id = ?`,
    ).bind(
      meta.status,
      meta.resultHeader?.plaintext_bytes ?? null,
      meta.resultHeader?.total_chunks ?? null,
      meta.errorCode ?? null,
      terminal || meta.status === "failed" ? now() : null,
      meta.id, meta.accountId,
    ).run().catch(() => undefined);
  }
}
