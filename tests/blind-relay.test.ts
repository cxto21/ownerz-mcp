import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { blindRelayPage, listBlindNodes, registerBlindNode, sendBlindMessage } from "../src/blind-relay";
import {
  blindRelayNonce, decryptBlindRelayPayload, encryptBlindRelayPayload,
  generateBlindRelayKeypair,
} from "../src/blind-relay-crypto";
import { BlindRelayDO } from "../src/blind-relay-do";
import {
  BLIND_RELAY_ALG, BLIND_RELAY_MAX_FRAME_CHARS, clampBlindRelayTtl,
  isBlindRelayNonce, parseBlindRelayFrame, validateBlindRelayHeader,
} from "../src/blind-relay-protocol";
import type { AuthContext, Env } from "../src/types";

// --- fakes -------------------------------------------------------------
type Row = Record<string, unknown>;
class FakeDb {
  nodes = new Map<string, Row>();
  jobs = new Map<string, Row>();
  messages: Row[] = [];
  prepare(sql: string) {
    const db = this;
    return {
      bind(...args: unknown[]) {
        return {
          async run() {
            if (sql.includes("INSERT INTO blind_relay_nodes")) {
              const [id, account_id, public_key, alg, created_at, last_seen_at] = args;
              db.nodes.set(String(id), { id, account_id, public_key, alg, created_at, last_seen_at, revoked_at: null });
            } else if (sql.includes("INSERT INTO blind_relay_jobs")) {
              const [id, account_id, node_id, tool, alg, nonce, reqBytes, reqChunks, created_at, expires_at] = args;
              if (db.jobs.has(String(id))) throw new Error("UNIQUE constraint failed: blind_relay_jobs.id");
              for (const job of db.jobs.values()) {
                if (job.account_id === account_id && job.nonce === nonce) {
                  throw new Error("UNIQUE constraint failed: blind_relay_jobs.account_id, blind_relay_jobs.nonce");
                }
              }
              db.jobs.set(String(id), {
                id, account_id, node_id, tool, alg, nonce, status: "queued",
                request_plaintext_bytes: reqBytes, request_chunks: reqChunks,
                result_plaintext_bytes: null, result_chunks: null, error_code: null,
                created_at, expires_at, completed_at: null,
              });
            } else if (sql.includes("UPDATE blind_relay_jobs")) {
              const [status, resBytes, resChunks, error_code, completed_at, id, account_id] = args;
              const job = db.jobs.get(String(id));
              if (job && job.account_id === account_id) {
                Object.assign(job, {
                  status, result_plaintext_bytes: resBytes, result_chunks: resChunks,
                  error_code, completed_at,
                });
              }
            } else if (sql.includes("INSERT INTO blind_relay_messages")) {
              db.messages.push({ args });
            }
            return { success: true };
          },
          async first<T>() {
            if (sql.includes("COUNT(*)")) {
              const n = [...db.nodes.values()].filter((r) => r.account_id === args[0] && !r.revoked_at).length;
              return { n } as T;
            }
            if (sql.includes("FROM blind_relay_nodes WHERE id = ? AND account_id = ?")) {
              const node = db.nodes.get(String(args[0]));
              return (node && node.account_id === args[1] && !node.revoked_at ? node : null) as T;
            }
            return null as T;
          },
          async all<T>() {
            if (sql.includes("FROM blind_relay_nodes")) {
              const results = [...db.nodes.values()]
                .filter((r) => r.account_id === args[0] && !r.revoked_at);
              return { results } as { results: T[] };
            }
            return { results: [] as T[] };
          },
        };
      },
    };
  }
}

class FakeStorage {
  map = new Map<string, unknown>();
  alarmAt: number | null = null;
  async get<T>(key: string) { return this.map.get(key) as T | undefined; }
  async put(key: string, value: unknown) { this.map.set(key, value); }
  async delete(keys: string | string[]) {
    for (const key of Array.isArray(keys) ? keys : [keys]) this.map.delete(key);
    return true;
  }
  async list<T>({ prefix }: { prefix: string }) {
    return new Map([...this.map].filter(([k]) => k.startsWith(prefix))) as Map<string, T>;
  }
  async setAlarm(at: number) { this.alarmAt = at; }
}

class FakeSocket {
  sent: string[] = [];
  closed: number | null = null;
  attachment: unknown = null;
  send(data: string) { this.sent.push(data); }
  close(code?: number) { this.closed = code ?? 1000; }
  serializeAttachment(value: unknown) { this.attachment = value; }
  deserializeAttachment() { return this.attachment; }
  frames(): Record<string, any>[] { return this.sent.map((s) => JSON.parse(s)); }
  last(type: string) { return [...this.frames()].reverse().find((f) => f.type === type); }
}

function makeRelay(db: FakeDb) {
  const storage = new FakeStorage();
  const registry: { ws: FakeSocket; tags: string[] }[] = [];
  const ctx = {
    storage,
    acceptWebSocket(ws: FakeSocket, tags: string[]) { registry.push({ ws, tags }); },
    getWebSockets(tag?: string) {
      return registry.filter((r) => !tag || r.tags.includes(tag)).map((r) => r.ws);
    },
  };
  const env = { DB: db } as unknown as Env;
  const relay = new BlindRelayDO(ctx as never, env);
  const connect = (role: "node" | "requester", accountId: string, nodeId?: string) => {
    const ws = new FakeSocket();
    ws.attachment = { role, accountId, nodeId, violations: 0 };
    registry.push({ ws, tags: role === "node" ? ["role:node", `node:${nodeId}`] : ["role:requester"] });
    return ws;
  };
  const send = (ws: FakeSocket, frame: Record<string, unknown>) =>
    relay.handleFrame(ws as never, JSON.stringify(frame));
  return { relay, storage, connect, send };
}

const auth = (accountId: string): AuthContext => ({
  accountId, apiKeyId: "key_1", walletAddress: "0xabc", scopes: [], spendingCapCredits: 0,
});
const jobId = () => `job_${crypto.randomUUID().replaceAll("-", "")}`;

async function setupNode(db: FakeDb, accountId = "acct_1") {
  const pair = generateBlindRelayKeypair();
  const env = { DB: db } as unknown as Env;
  const registered = await registerBlindNode(env, auth(accountId), {
    public_key: pair.public_key, alg: BLIND_RELAY_ALG,
  });
  return { pair, nodeId: registered.node_id, fingerprint: registered.fingerprint };
}

async function createJobFrame(nodeId: string, nodePublicKey: string, pdf: Uint8Array) {
  const id = jobId();
  const nonce = blindRelayNonce();
  const reply = generateBlindRelayKeypair();
  const sealed = await encryptBlindRelayPayload(pdf, nodePublicKey, {
    job_id: id, nonce, tool: "pdf_to_text", direction: "request",
  });
  return {
    id, nonce, reply, sealed,
    frame: {
      type: "job.create", job_id: id, node_id: nodeId, tool: "pdf_to_text",
      nonce, ttl_seconds: 600, reply_public_key: reply.public_key, header: sealed.header,
    },
  };
}

// --- protocol ----------------------------------------------------------
describe("blind relay protocol", () => {
  it("is PQC only: any other alg is a downgrade and rejected", async () => {
    const node = generateBlindRelayKeypair();
    const sealed = await encryptBlindRelayPayload(new Uint8Array([1, 2, 3]), node.public_key, {
      job_id: jobId(), nonce: blindRelayNonce(), tool: "pdf_to_text", direction: "request",
    });
    expect(validateBlindRelayHeader(sealed.header, "request")).toBeNull();
    for (const alg of [
      "ownerz.blind-relay.v1.x25519+aes-256-gcm+hkdf-sha512",
      "ownerz.blind-relay.v1.x25519+ml-kem-768+aes-256-gcm+hkdf-sha512",
      "ownerz.secret.v1.ml-kem-768+aes-256-gcm+hkdf-sha512",
      undefined,
    ]) {
      expect(validateBlindRelayHeader({ ...sealed.header, alg }, "request")).toBe("unsupported_alg");
    }
    // Wrong key-material sizes and padded chunk counts fail closed.
    expect(validateBlindRelayHeader({ ...sealed.header, kem_ciphertext: "AAAA" }, "request"))
      .toBe("invalid_header");
    expect(validateBlindRelayHeader({ ...sealed.header, total_chunks: 2 }, "request"))
      .toBe("invalid_header");
    expect(validateBlindRelayHeader(
      { ...sealed.header, plaintext_bytes: 5_000_001, total_chunks: 20 }, "request",
    )).toBe("invalid_header");
  });

  it("bounds ttl, nonce and frame size", () => {
    expect(clampBlindRelayTtl(undefined)).toBe(600);
    expect(clampBlindRelayTtl(60)).toBe(60);
    expect(clampBlindRelayTtl(900)).toBe(900);
    expect(clampBlindRelayTtl(59)).toBeNull();
    expect(clampBlindRelayTtl(901)).toBeNull();
    expect(clampBlindRelayTtl(600.5)).toBeNull();
    expect(isBlindRelayNonce(blindRelayNonce())).toBe(true);
    expect(isBlindRelayNonce("short")).toBe(false);
    expect(parseBlindRelayFrame(JSON.stringify({ type: "ping" }))).toEqual({ type: "ping" });
    expect(parseBlindRelayFrame("x".repeat(BLIND_RELAY_MAX_FRAME_CHARS + 1))).toBeNull();
    expect(parseBlindRelayFrame("not json")).toBeNull();
    expect(parseBlindRelayFrame(JSON.stringify([1]))).toBeNull();
  });

  it("registration accepts only an exact ML-KEM-768 key under the PQC alg", async () => {
    const db = new FakeDb();
    const env = { DB: db } as unknown as Env;
    const pair = generateBlindRelayKeypair();
    await expect(registerBlindNode(env, auth("a"), {
      public_key: pair.public_key, alg: "x25519",
    })).rejects.toMatchObject({ code: "unsupported_alg" });
    await expect(registerBlindNode(env, auth("a"), { public_key: "AAAA" }))
      .rejects.toMatchObject({ code: "invalid_input" });
    const ok = await registerBlindNode(env, auth("a"), { public_key: pair.public_key });
    expect(ok.alg).toBe(BLIND_RELAY_ALG);
    expect(ok.fingerprint).toMatch(/^[a-f0-9]{32}$/);
    const listed = await listBlindNodes(env, auth("a"));
    expect(listed.count).toBe(1);
    expect((await listBlindNodes(env, auth("other"))).count).toBe(0);
  });
});

// --- crypto --------------------------------------------------------------
describe("blind relay crypto", () => {
  it("roundtrips multi-chunk payloads and results", async () => {
    const node = generateBlindRelayKeypair();
    const pdf = new Uint8Array(600_000);
    for (let i = 0; i < pdf.length; i++) pdf[i] = i % 251;
    const id = jobId();
    const nonce = blindRelayNonce();
    const sealed = await encryptBlindRelayPayload(pdf, node.public_key, {
      job_id: id, nonce, tool: "pdf_to_text", direction: "request",
    });
    expect(sealed.header.total_chunks).toBe(3);
    const opened = await decryptBlindRelayPayload(sealed.header, sealed.chunks, node.secret_key, {
      job_id: id, nonce, tool: "pdf_to_text", direction: "request",
    });
    expect(opened).toEqual(pdf);
  });

  it("tamper, reorder, wrong key, wrong job/nonce and reflection fail closed", async () => {
    const node = generateBlindRelayKeypair();
    const other = generateBlindRelayKeypair();
    const id = jobId();
    const nonce = blindRelayNonce();
    const ctx = { job_id: id, nonce, tool: "pdf_to_text" as const, direction: "request" as const };
    const sealed = await encryptBlindRelayPayload(new Uint8Array(300_000).fill(7), node.public_key, ctx);
    const tampered = [...sealed.chunks];
    tampered[0] = (tampered[0][0] === "A" ? "B" : "A") + tampered[0].slice(1);
    await expect(decryptBlindRelayPayload(sealed.header, tampered, node.secret_key, ctx)).rejects.toThrow();
    await expect(decryptBlindRelayPayload(
      sealed.header, [sealed.chunks[1], sealed.chunks[0]], node.secret_key, ctx,
    )).rejects.toThrow();
    await expect(decryptBlindRelayPayload(sealed.header, sealed.chunks, other.secret_key, ctx))
      .rejects.toThrow();
    await expect(decryptBlindRelayPayload(sealed.header, sealed.chunks, node.secret_key, {
      ...ctx, job_id: jobId(),
    })).rejects.toThrow();
    await expect(decryptBlindRelayPayload(sealed.header, sealed.chunks, node.secret_key, {
      ...ctx, nonce: blindRelayNonce(),
    })).rejects.toThrow();
    await expect(decryptBlindRelayPayload(sealed.header, sealed.chunks, node.secret_key, {
      ...ctx, direction: "result",
    })).rejects.toThrow();
  });
});

// --- Durable Object -------------------------------------------------------
describe("blind relay Durable Object", () => {
  it("relays a pdf_to_text job ciphertext-only, end to end", async () => {
    const db = new FakeDb();
    const { pair, nodeId } = await setupNode(db);
    const { relay, storage, connect, send } = makeRelay(db);
    const nodeWs = connect("node", "acct_1", nodeId);
    const requesterWs = connect("requester", "acct_1");

    const marker = "SECRET_PDF_MARKER";
    const pdf = new TextEncoder().encode(`%PDF-1.4 ${marker} `.repeat(20_000)); // >256 KiB, 2 chunks
    const job = await createJobFrame(nodeId, pair.public_key, pdf);
    await send(requesterWs, job.frame);
    expect(requesterWs.last("job.accepted")).toMatchObject({ job_id: job.id, node_online: true });
    expect(nodeWs.last("job.deliver")).toMatchObject({ job_id: job.id, tool: "pdf_to_text" });
    for (const [seq, data] of job.sealed.chunks.entries()) {
      await send(requesterWs, { type: "job.chunk", job_id: job.id, seq, data });
    }
    await send(requesterWs, { type: "job.commit", job_id: job.id });
    expect(nodeWs.frames().filter((f) => f.type === "job.chunk")).toHaveLength(job.sealed.chunks.length);
    expect(nodeWs.last("job.commit")).toBeTruthy();

    // Nothing in DO storage or D1 contains the plaintext marker.
    const stored = JSON.stringify([...storage.map.values()]);
    expect(stored).not.toContain(marker);
    expect(JSON.stringify([...db.jobs.values()])).not.toContain(marker);
    expect(Object.keys(db.jobs.get(job.id)!)).not.toContain("ciphertext");

    // Node side: decrypt, "extract", seal result to the ephemeral key.
    const opened = await decryptBlindRelayPayload(job.sealed.header, job.sealed.chunks, pair.secret_key, {
      job_id: job.id, nonce: job.nonce, tool: "pdf_to_text", direction: "request",
    });
    expect(opened).toEqual(pdf);
    const resultNonce = blindRelayNonce();
    const result = await encryptBlindRelayPayload(
      new TextEncoder().encode(JSON.stringify({ text: "hello blind world", pages: 1 })),
      job.reply.public_key,
      { job_id: job.id, nonce: resultNonce, tool: "pdf_to_text", direction: "result" },
    );
    await send(nodeWs, { type: "job.result", job_id: job.id, nonce: resultNonce, header: result.header });
    for (const [seq, data] of result.chunks.entries()) {
      await send(nodeWs, { type: "job.result.chunk", job_id: job.id, seq, data });
    }
    await send(nodeWs, { type: "job.result.commit", job_id: job.id });
    expect(requesterWs.last("job.result.commit")).toBeTruthy();
    const resultBytes = await decryptBlindRelayPayload(result.header, result.chunks, job.reply.secret_key, {
      job_id: job.id, nonce: resultNonce, tool: "pdf_to_text", direction: "result",
    });
    expect(JSON.parse(new TextDecoder().decode(resultBytes))).toEqual({ text: "hello blind world", pages: 1 });

    await send(requesterWs, { type: "job.ack", job_id: job.id });
    expect(requesterWs.last("job.status")).toMatchObject({ status: "completed" });
    expect([...storage.map.keys()].filter((k) => k.includes(job.id))).toHaveLength(0);
    expect(db.jobs.get(job.id)).toMatchObject({ status: "completed", tool: "pdf_to_text" });
    void relay;
  });

  it("enforces same-account nodes and sockets", async () => {
    const db = new FakeDb();
    const { pair, nodeId } = await setupNode(db, "acct_1");
    const { connect, send } = makeRelay(db);
    const requesterWs = connect("requester", "acct_1");
    const job = await createJobFrame(nodeId, pair.public_key, new Uint8Array([37, 80, 68, 70]));
    // Same DO, but the job targets a node owned by acct_1 while the
    // socket claims acct_2: indistinguishable from nonexistent.
    const foreignWs = connect("requester", "acct_2");
    await send(foreignWs, job.frame);
    expect(foreignWs.last("error")).toMatchObject({ code: "node_not_found" });
    // A node socket for a different node cannot answer the job.
    await send(requesterWs, job.frame);
    await send(requesterWs, { type: "job.chunk", job_id: job.id, seq: 0, data: job.sealed.chunks[0] });
    await send(requesterWs, { type: "job.commit", job_id: job.id });
    const wrongNodeWs = connect("node", "acct_1", "node_00000000000000000000000000000000");
    const resultNonce = blindRelayNonce();
    const result = await encryptBlindRelayPayload(new Uint8Array([1]), job.reply.public_key, {
      job_id: job.id, nonce: resultNonce, tool: "pdf_to_text", direction: "result",
    });
    await send(wrongNodeWs, { type: "job.result", job_id: job.id, nonce: resultNonce, header: result.header });
    expect(wrongNodeWs.last("error")).toMatchObject({ code: "wrong_node" });
    // Legacy mailbox is same-account too.
    const env = { DB: db } as unknown as Env;
    await expect(sendBlindMessage(env, auth("acct_2"), {
      node_id: nodeId, ciphertext: "x".repeat(64),
    })).rejects.toMatchObject({ code: "not_found" });
  });

  it("rejects nonce replay, chunk conflicts, incomplete commits and job floods", async () => {
    const db = new FakeDb();
    const { pair, nodeId } = await setupNode(db);
    const { connect, send } = makeRelay(db);
    const requesterWs = connect("requester", "acct_1");
    const pdf = new Uint8Array(300_000).fill(3);
    const job = await createJobFrame(nodeId, pair.public_key, pdf);
    await send(requesterWs, job.frame);
    // Replay: new job id, same nonce.
    const replay = await createJobFrame(nodeId, pair.public_key, pdf);
    await send(requesterWs, { ...replay.frame, nonce: job.nonce });
    expect(requesterWs.last("error")).toMatchObject({ code: "nonce_reused" });
    // Incomplete commit reports the missing seqs.
    await send(requesterWs, { type: "job.chunk", job_id: job.id, seq: 0, data: job.sealed.chunks[0] });
    await send(requesterWs, { type: "job.commit", job_id: job.id });
    expect(requesterWs.last("error")).toMatchObject({ code: "incomplete_chunks", missing: [1] });
    // Conflicting resend of a stored chunk is rejected, original kept.
    const other = await createJobFrame(nodeId, pair.public_key, pdf);
    await send(requesterWs, { type: "job.chunk", job_id: job.id, seq: 0, data: other.sealed.chunks[0] });
    expect(requesterWs.last("error")).toMatchObject({ code: "chunk_conflict" });
    // Wrong-size chunk rejected.
    await send(requesterWs, { type: "job.chunk", job_id: job.id, seq: 1, data: "AAAA" });
    expect(requesterWs.last("error")).toMatchObject({ code: "invalid_chunk_size" });
    // Active-job cap: 1 live + 3 more, the 5th is refused.
    for (let i = 0; i < 3; i++) {
      const extra = await createJobFrame(nodeId, pair.public_key, new Uint8Array([1]));
      await send(requesterWs, extra.frame);
      expect(requesterWs.last("job.accepted")).toBeTruthy();
    }
    const flood = await createJobFrame(nodeId, pair.public_key, new Uint8Array([1]));
    await send(requesterWs, flood.frame);
    expect(requesterWs.last("error")).toMatchObject({ code: "too_many_active_jobs" });
    // Malformed frames count as violations and eventually close.
    const badWs = connect("requester", "acct_1");
    const { relay } = makeRelay(db);
    void relay;
    for (let i = 0; i < 3; i++) {
      await send(badWs, { type: "job.explode" });
    }
    expect(badWs.closed).toBe(1008);
  });

  it("queues ciphertext for an offline node and replays on connect; expiry cleans up", async () => {
    const db = new FakeDb();
    const { pair, nodeId } = await setupNode(db);
    const { relay, storage, connect, send } = makeRelay(db);
    const requesterWs = connect("requester", "acct_1");
    const job = await createJobFrame(nodeId, pair.public_key, new Uint8Array([37, 80, 68, 70, 45]));
    await send(requesterWs, job.frame);
    expect(requesterWs.last("job.accepted")).toMatchObject({ node_online: false });
    await send(requesterWs, { type: "job.chunk", job_id: job.id, seq: 0, data: job.sealed.chunks[0] });
    await send(requesterWs, { type: "job.commit", job_id: job.id });
    expect(requesterWs.last("job.status")).toMatchObject({ status: "queued" });
    expect(storage.alarmAt).toBeTruthy();

    const nodeWs = connect("node", "acct_1", nodeId);
    await (relay as never as { replayPendingJobs: (ws: unknown, id: string) => Promise<void> })
      .replayPendingJobs(nodeWs, nodeId);
    expect(nodeWs.last("job.deliver")).toBeTruthy();
    expect(nodeWs.last("job.chunk")).toMatchObject({ seq: 0 });
    expect(nodeWs.last("job.commit")).toBeTruthy();

    // Force expiry: alarm deletes ciphertext + meta and marks D1.
    const meta = storage.map.get(`job:${job.id}`) as { expiresAt: number };
    meta.expiresAt = Math.floor(Date.now() / 1000) - 1;
    await relay.alarm();
    expect([...storage.map.keys()].filter((k) => k.includes(job.id))).toHaveLength(0);
    expect(db.jobs.get(job.id)).toMatchObject({ status: "expired" });
    await send(requesterWs, { type: "job.resume", job_id: job.id });
    expect(requesterWs.last("error")).toMatchObject({ code: "job_not_found" });
  });
});

// --- wiring -----------------------------------------------------------------
describe("blind relay wiring", () => {
  it("wrangler binding + DO migration, migration 0046 metadata-only, index export/routes", () => {
    for (const file of ["wrangler.jsonc", "wrangler.example.jsonc"]) {
      const config = readFileSync(file, "utf8");
      expect(config).toContain('"BLIND_RELAY"');
      expect(config).toContain('"class_name": "BlindRelayDO"');
      expect(config).toContain('"new_sqlite_classes": ["BlindRelayDO"]');
    }
    const migration = readFileSync("migrations/0046_blind_relay_jobs.sql", "utf8");
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS blind_relay_jobs");
    expect(migration).toContain("UNIQUE (account_id, nonce)");
    expect(migration).not.toMatch(/^\s+(ciphertext|plaintext|filename|extracted_text)\s/m);
    const index = readFileSync("src/index.ts", "utf8");
    expect(index).toContain('export { BlindRelayDO } from "./blind-relay-do"');
    expect(index).toContain('"/api/blind-relay/ws"');
    expect(index).toContain('"/assets/blind-relay.js"');
    const bundle = readFileSync("src/blind-relay-bundle.ts", "utf8");
    // unpdf loads lazily from the pinned CDN build; the embedded
    // ML-KEM client bundle stays small enough to deploy.
    expect(bundle.length).toBeGreaterThan(10_000);
    expect(bundle.length).toBeLessThan(100_000);
  });

  it("page wires the browser node without persisting the private key", () => {
    const page = blindRelayPage();
    expect(page).toContain("/assets/blind-relay.js");
    expect(page).toContain("startBrowserNode");
    expect(page).toContain("runPdfToTextViaRelay");
    expect(page).toContain("ML-KEM-768");
    // The shared shell uses localStorage for the network selector;
    // the blind-relay body itself must never persist key material.
    const body = page.slice(page.indexOf('<main class="br">'), page.indexOf("<footer"));
    expect(body).not.toContain("localStorage");
    expect(body).not.toContain("sessionStorage");
    const entry = readFileSync("src/browser/blind-relay-entry.ts", "utf8");
    expect(entry).not.toContain("localStorage");
    expect(entry).toContain("getDocumentProxy");
  });
});
