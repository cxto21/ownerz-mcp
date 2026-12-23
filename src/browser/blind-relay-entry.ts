// Browser Blind Relay client: node executor + requester runner.
// Bundled same-origin at /assets/blind-relay.js (npm run
// build:blind-relay). The node secret key lives only in tab memory
// (never browser storage); closing the tab takes the node offline and
// queued ciphertext expires in the Durable Object. PDF parsing
// (unpdf, MIT/Apache-2.0 pdf.js build) runs locally in this tab:
// plaintext PDF and extracted text never leave the browser except as
// ML-KEM-768-sealed ciphertext to the requester's ephemeral key.
// unpdf loads lazily from the pinned CDN build so the Worker bundle
// stays deployable; parsing still runs locally in this tab.
type UnpdfModule = typeof import("unpdf");
let unpdfModule: Promise<UnpdfModule> | undefined;
function loadUnpdf(): Promise<UnpdfModule> {
  const specifier: string = "https://esm.sh/unpdf@3.1.0";
  unpdfModule ??= import(/* @vite-ignore */ specifier) as Promise<UnpdfModule>;
  return unpdfModule;
}
import {
  blindRelayNonce, decodeBlindRelayResult, encodeBlindRelayResult,
  encryptBlindRelayPayload, decryptBlindRelayPayload, generateBlindRelayKeypair,
} from "../blind-relay-crypto";
import {
  BLIND_RELAY_ALG, BLIND_RELAY_MAX_REQUEST_PLAINTEXT_BYTES, BLIND_RELAY_TOOL,
  type BlindRelayHeader,
} from "../blind-relay-protocol";

export { BLIND_RELAY_ALG, generateBlindRelayKeypair };

const MAX_PDF_PAGES = 100;
const MAX_TEXT_CHARS = 1_000_000;

type StatusFn = (message: string) => void;
const noop: StatusFn = () => undefined;

function wsUrl(role: "node" | "requester", nodeId?: string): string {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  const query = role === "node" ? `?role=node&node_id=${encodeURIComponent(nodeId ?? "")}` : "?role=requester";
  return `${proto}//${location.host}/api/blind-relay/ws${query}`;
}

function randomJobId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `job_${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

async function pdfToTextLocal(bytes: Uint8Array): Promise<{ text: string; pages: number }> {
  if (bytes.length > BLIND_RELAY_MAX_REQUEST_PLAINTEXT_BYTES) throw new Error("pdf_too_large");
  const { extractText, getDocumentProxy } = await loadUnpdf();
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    pdf = await getDocumentProxy(bytes);
  } catch { throw new Error("invalid_pdf"); }
  if (!Number.isFinite(pdf.numPages) || pdf.numPages < 1) throw new Error("invalid_pdf");
  if (pdf.numPages > MAX_PDF_PAGES) throw new Error("pdf_too_many_pages");
  let extracted: Awaited<ReturnType<typeof extractText>>;
  try {
    extracted = await extractText(pdf, { mergePages: true });
  } catch { throw new Error("extraction_failed"); }
  if (typeof extracted.text !== "string") throw new Error("extraction_failed");
  if (extracted.text.length > MAX_TEXT_CHARS) throw new Error("result_too_large");
  return { text: extracted.text, pages: pdf.numPages };
}

interface NodeJobState {
  nonce: string;
  replyPublicKey: string;
  header: BlindRelayHeader;
  chunks: (string | undefined)[];
  committed: boolean;
  processing: boolean;
  resultFrames: string[] | null;
  expiresAt: number;
}

export interface BrowserNodeHandle { close: () => void }

/** Start executing pdf_to_text jobs for this account in this tab. */
export function startBrowserNode(opts: {
  nodeId: string;
  secretKey: string;
  onStatus?: StatusFn;
}): BrowserNodeHandle {
  const onStatus = opts.onStatus ?? noop;
  const jobs = new Map<string, NodeJobState>();
  const ws = new WebSocket(wsUrl("node", opts.nodeId));
  let closed = false;

  const send = (frame: Record<string, unknown>) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame));
  };

  async function maybeProcess(jobId: string, job: NodeJobState): Promise<void> {
    if (job.resultFrames) {
      // Replay after reconnect: resend the sealed result, never
      // re-decrypt or re-run the document.
      for (const frame of job.resultFrames) if (ws.readyState === WebSocket.OPEN) ws.send(frame);
      return;
    }
    if (!job.committed || job.processing) return;
    if (job.chunks.some((chunk) => chunk === undefined)) return;
    job.processing = true;
    send({ type: "job.received", job_id: jobId });
    try {
      onStatus(`Decrypting job ${jobId.slice(0, 12)}… locally (ML-KEM-768).`);
      const pdfBytes = await decryptBlindRelayPayload(
        job.header, job.chunks as string[], opts.secretKey,
        { job_id: jobId, nonce: job.nonce, tool: BLIND_RELAY_TOOL, direction: "request" },
      );
      const result = await pdfToTextLocal(pdfBytes);
      const resultNonce = blindRelayNonce();
      const sealed = await encryptBlindRelayPayload(
        encodeBlindRelayResult(result), job.replyPublicKey,
        { job_id: jobId, nonce: resultNonce, tool: BLIND_RELAY_TOOL, direction: "result" },
      );
      const frames = [
        JSON.stringify({ type: "job.result", job_id: jobId, nonce: resultNonce, header: sealed.header }),
        ...sealed.chunks.map((data, seq) => JSON.stringify({ type: "job.result.chunk", job_id: jobId, seq, data })),
        JSON.stringify({ type: "job.result.commit", job_id: jobId }),
      ];
      job.resultFrames = frames;
      for (const frame of frames) if (ws.readyState === WebSocket.OPEN) ws.send(frame);
      onStatus(`Job done: ${result.pages} page(s), ${result.text.length} chars, sealed to requester.`);
    } catch (error) {
      const code = error instanceof Error && /^[a-z_]+$/.test(error.message)
        ? error.message : "extraction_failed";
      // Fixed codes only: an error message could echo document content.
      send({ type: "job.error", job_id: jobId, code: code === "invalid_pdf" || code.startsWith("pdf_") || code === "result_too_large" ? code : "decrypt_failed" });
      onStatus(`Job failed locally (${code}); only the code was relayed.`);
      jobs.delete(jobId);
    } finally {
      job.processing = false;
    }
  }

  ws.onopen = () => onStatus("Node socket open; waiting for encrypted jobs.");
  ws.onclose = () => { if (!closed) onStatus("Node socket closed. Re-register to go back online."); };
  ws.onerror = () => onStatus("Node socket error (connect your wallet first, then retry).");
  ws.onmessage = (event) => {
    let frame: Record<string, any>;
    try { frame = JSON.parse(String(event.data)) as Record<string, any>; } catch { return; }
    const jobId = String(frame.job_id ?? "");
    // Drop expired state so a long-lived tab cannot grow unbounded.
    const ts = Math.floor(Date.now() / 1000);
    for (const [id, job] of jobs) if (job.expiresAt <= ts) jobs.delete(id);
    switch (frame.type) {
      case "hello":
        onStatus(`Online as browser node. PQC only: ${frame.alg}`);
        break;
      case "job.deliver": {
        if (!jobs.has(jobId)) {
          if (jobs.size >= 8) { send({ type: "job.error", job_id: jobId, code: "node_busy" }); break; }
          jobs.set(jobId, {
            nonce: String(frame.nonce), replyPublicKey: String(frame.reply_public_key),
            header: frame.header as BlindRelayHeader,
            chunks: Array((frame.header as BlindRelayHeader).total_chunks).fill(undefined),
            committed: false, processing: false, resultFrames: null,
            expiresAt: Number(frame.expires_at ?? ts + 600),
          });
          onStatus(`Encrypted job ${jobId.slice(0, 12)}… received.`);
        }
        break;
      }
      case "job.chunk": {
        const job = jobs.get(jobId);
        if (job && Number.isInteger(frame.seq)) job.chunks[frame.seq] = String(frame.data);
        break;
      }
      case "job.commit": {
        const job = jobs.get(jobId);
        if (job) { job.committed = true; void maybeProcess(jobId, job); }
        break;
      }
      case "job.cancelled":
        jobs.delete(jobId);
        onStatus("Job cancelled by requester; ciphertext dropped.");
        break;
      case "error":
        onStatus(`Relay error: ${String(frame.code ?? "unknown")}`);
        break;
    }
  };

  return {
    close: () => { closed = true; ws.close(); },
  };
}

/** Requester side: seal a PDF to a same-account node, relay it, and
 * open the sealed result with a fresh ephemeral ML-KEM keypair. */
export async function runPdfToTextViaRelay(opts: {
  nodeId: string;
  pdfBytes: Uint8Array;
  ttlSeconds?: number;
  onStatus?: StatusFn;
}): Promise<{ text: string; pages: number }> {
  const onStatus = opts.onStatus ?? noop;
  if (opts.pdfBytes.length < 1 || opts.pdfBytes.length > BLIND_RELAY_MAX_REQUEST_PLAINTEXT_BYTES) {
    throw new Error("pdf_too_large");
  }
  const jobId = randomJobId();
  const nonce = blindRelayNonce();
  const reply = generateBlindRelayKeypair();
  onStatus("Sealing PDF to node key (ML-KEM-768 + AES-256-GCM)…");
  // The node public key is fetched from the same-account node list;
  // Ownerz cannot substitute a key for another account's node here
  // because the DO also checks node ownership at job.create.
  const listResponse = await fetch("/api/blind-relay/nodes", { headers: { accept: "application/json" } });
  if (!listResponse.ok) throw new Error("node_list_failed");
  const list = await listResponse.json() as { nodes?: { node_id: string; public_key: string }[] };
  const node = list.nodes?.find((entry) => entry.node_id === opts.nodeId);
  if (!node) throw new Error("node_not_found");
  const sealed = await encryptBlindRelayPayload(opts.pdfBytes, node.public_key, {
    job_id: jobId, nonce, tool: BLIND_RELAY_TOOL, direction: "request",
  });

  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl("requester"));
    const ttl = opts.ttlSeconds ?? 600;
    const timer = setTimeout(() => { ws.close(); reject(new Error("job_expired")); }, ttl * 1000);
    let resultNonce = "";
    let resultHeader: BlindRelayHeader | null = null;
    let resultChunks: (string | undefined)[] = [];
    const fail = (code: string) => { clearTimeout(timer); ws.close(); reject(new Error(code)); };

    ws.onerror = () => fail("socket_error");
    ws.onmessage = (event) => {
      let frame: Record<string, any>;
      try { frame = JSON.parse(String(event.data)) as Record<string, any>; } catch { return; }
      if (frame.job_id && frame.job_id !== jobId) return;
      switch (frame.type) {
        case "hello":
          ws.send(JSON.stringify({
            type: "job.create", job_id: jobId, node_id: opts.nodeId,
            tool: BLIND_RELAY_TOOL, nonce, ttl_seconds: ttl,
            reply_public_key: reply.public_key, header: sealed.header,
          }));
          break;
        case "job.accepted":
          onStatus((frame.node_online
            ? "Job accepted; node online. Sending ciphertext chunks…"
            : "Job accepted; node offline, ciphertext queued until expiry.")
            + (Number.isInteger(frame.credits_charged)
              ? ` ${frame.credits_charged} credits charged.` : ""));
          sealed.chunks.forEach((data, seq) => {
            ws.send(JSON.stringify({ type: "job.chunk", job_id: jobId, seq, data }));
          });
          ws.send(JSON.stringify({ type: "job.commit", job_id: jobId }));
          break;
        case "job.status":
          onStatus(`Job status: ${String(frame.status)}`);
          break;
        case "job.result":
          resultNonce = String(frame.nonce);
          resultHeader = frame.header as BlindRelayHeader;
          resultChunks = Array(resultHeader.total_chunks).fill(undefined);
          break;
        case "job.result.chunk":
          if (Number.isInteger(frame.seq)) resultChunks[frame.seq] = String(frame.data);
          break;
        case "job.result.commit": {
          if (!resultHeader || resultChunks.some((chunk) => chunk === undefined)) {
            fail("incomplete_result");
            break;
          }
          void decryptBlindRelayPayload(resultHeader, resultChunks as string[], reply.secret_key, {
            job_id: jobId, nonce: resultNonce, tool: BLIND_RELAY_TOOL, direction: "result",
          }).then((bytes) => {
            ws.send(JSON.stringify({ type: "job.ack", job_id: jobId }));
            clearTimeout(timer);
            ws.close();
            resolve(decodeBlindRelayResult(bytes));
          }).catch(() => fail("decrypt_failed"));
          break;
        }
        case "job.error":
          fail(String(frame.code ?? "extraction_failed"));
          break;
        case "error":
          fail(String(frame.code ?? "relay_error"));
          break;
      }
    };
  });
}

declare global {
  interface Window { OwnerzBlindRelay?: unknown }
}
window.OwnerzBlindRelay = {
  alg: BLIND_RELAY_ALG, generateBlindRelayKeypair, startBrowserNode, runPdfToTextViaRelay,
};
