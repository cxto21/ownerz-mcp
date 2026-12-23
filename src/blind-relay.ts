// Blind Relay HTTP surface: node registration/list, the legacy
// ciphertext mailbox (poll), the WebSocket upgrade into the
// per-account Durable Object, and the browser-node page.
//
// Same-account everywhere: a node is visible/usable only by the
// account that registered it. PQC only: registration accepts exactly
// one ML-KEM-768 public key (1184 bytes) under the one protocol alg;
// there is no classical/hybrid registration path to downgrade to.
import { pageShell } from "./payment-links";
import {
  BLIND_RELAY_ALG, BLIND_RELAY_NODE_ID_RE, ML_KEM_768_PUBLIC_KEY_BYTES,
  isBase64OfBytes,
} from "./blind-relay-protocol";
import { authNetwork } from "./network";
import { OwnerzError, type AuthContext, type Env } from "./types";

export { BLIND_RELAY_ALG };

const now = () => Math.floor(Date.now() / 1000);
const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;
const MAX_NODES_PER_ACCOUNT = 8;
// Legacy mailbox bounds: retained ciphertext per account is capped
// and expired/delivered rows are deleted on send and poll, so the
// compatibility surface cannot fill storage.
export const BLIND_RELAY_LEGACY_MAX_MESSAGES_PER_ACCOUNT = 100;
export const BLIND_RELAY_LEGACY_MAX_CIPHERTEXT_CHARS_PER_ACCOUNT = 8 * 1024 * 1024;
const LEGACY_MESSAGE_TTL_SECONDS = 3600;

/** SHA-512 fingerprint of the node public key, for out-of-band
 * pinning: the requester can compare it with the value the node tab
 * displays instead of trusting the server-returned key blindly. */
export async function blindNodeFingerprint(publicKey: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-512", new TextEncoder().encode(publicKey));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

export async function registerBlindNode(env: Env, auth: AuthContext, input: Record<string, unknown>) {
  if (input.alg !== undefined && input.alg !== BLIND_RELAY_ALG) {
    throw new OwnerzError("unsupported_alg", "Blind Relay is PQC only: ML-KEM-768 required, no downgrade path", 400);
  }
  const key = input.public_key;
  if (!isBase64OfBytes(key, ML_KEM_768_PUBLIC_KEY_BYTES)) {
    throw new OwnerzError("invalid_input", "public_key must be a base64 ML-KEM-768 public key (1184 bytes)");
  }
  const count = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM blind_relay_nodes WHERE account_id = ? AND revoked_at IS NULL",
  ).bind(auth.accountId).first<{ n: number }>();
  if (Number(count?.n ?? 0) >= MAX_NODES_PER_ACCOUNT) {
    throw new OwnerzError("too_many_nodes", `At most ${MAX_NODES_PER_ACCOUNT} active blind relay nodes per account`, 429);
  }
  const nodeId = newId("node");
  const ts = now();
  await env.DB.prepare(
    "INSERT INTO blind_relay_nodes (id, account_id, public_key, alg, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).bind(nodeId, auth.accountId, key, BLIND_RELAY_ALG, ts, ts).run();
  return {
    node_id: nodeId,
    alg: BLIND_RELAY_ALG,
    fingerprint: await blindNodeFingerprint(key),
    ws_path: `/api/blind-relay/ws?role=node&node_id=${nodeId}`,
    note: "Ownerz routes ciphertext only. The private key stays in your browser tab; keep it open to execute jobs.",
  };
}

export async function listBlindNodes(env: Env, auth: AuthContext) {
  const rows = await env.DB.prepare(
    `SELECT id, public_key, alg, created_at, last_seen_at
       FROM blind_relay_nodes
      WHERE account_id = ? AND revoked_at IS NULL
      ORDER BY created_at DESC LIMIT ?`,
  ).bind(auth.accountId, MAX_NODES_PER_ACCOUNT).all<{
    id: string; public_key: string; alg: string; created_at: number; last_seen_at: number;
  }>();
  const nodes = await Promise.all(rows.results.map(async (row) => ({
    node_id: row.id,
    public_key: row.public_key,
    alg: row.alg,
    fingerprint: await blindNodeFingerprint(row.public_key),
    created_at: row.created_at,
    last_seen_at: row.last_seen_at,
  })));
  return { nodes, count: nodes.length, alg: BLIND_RELAY_ALG };
}

// Legacy ciphertext mailbox (pre-DO surface). Kept for compatibility,
// tightened to same-account: previously any account could post to any
// node id. New integrations should use the WebSocket job protocol.

/** Delete this account's expired/delivered mailbox rows, bounded. */
async function cleanupBlindMailbox(env: Env, accountId: string): Promise<void> {
  await env.DB.prepare(
    `DELETE FROM blind_relay_messages WHERE id IN (
       SELECT m.id FROM blind_relay_messages m
         JOIN blind_relay_nodes n ON n.id = m.node_id
        WHERE n.account_id = ?
          AND (m.expires_at <= ? OR m.delivered_at IS NOT NULL)
        LIMIT 500)`,
  ).bind(accountId, now()).run().catch(() => undefined);
}

export async function sendBlindMessage(env: Env, auth: AuthContext, input: Record<string, unknown>) {
  const nodeId = String(input.node_id ?? "");
  const ciphertext = String(input.ciphertext ?? "");
  if (!BLIND_RELAY_NODE_ID_RE.test(nodeId) || ciphertext.length < 20 || ciphertext.length > 350_000) {
    throw new OwnerzError("invalid_input", "node_id and bounded ciphertext chunk required");
  }
  const node = await env.DB.prepare(
    "SELECT id FROM blind_relay_nodes WHERE id = ? AND account_id = ? AND revoked_at IS NULL",
  ).bind(nodeId, auth.accountId).first();
  if (!node) throw new OwnerzError("not_found", "Node not found", 404);
  await cleanupBlindMailbox(env, auth.accountId);
  const messageId = newId("relay");
  const ts = now();
  // Atomic per-account cap: retained count and ciphertext chars are
  // checked in the insert statement itself.
  const inserted = await env.DB.prepare(
    `INSERT INTO blind_relay_messages (id, node_id, ciphertext, alg, created_at, expires_at)
     SELECT ?, ?, ?, ?, ?, ?
      WHERE (SELECT COUNT(*) FROM blind_relay_messages m
               JOIN blind_relay_nodes n ON n.id = m.node_id
              WHERE n.account_id = ?) < ?
        AND (SELECT COALESCE(SUM(LENGTH(m.ciphertext)), 0)
               FROM blind_relay_messages m
               JOIN blind_relay_nodes n ON n.id = m.node_id
              WHERE n.account_id = ?) + ? <= ?`,
  ).bind(messageId, nodeId, ciphertext, BLIND_RELAY_ALG, ts, ts + LEGACY_MESSAGE_TTL_SECONDS,
    auth.accountId, BLIND_RELAY_LEGACY_MAX_MESSAGES_PER_ACCOUNT,
    auth.accountId, ciphertext.length,
    BLIND_RELAY_LEGACY_MAX_CIPHERTEXT_CHARS_PER_ACCOUNT).run();
  if (!inserted.meta.changes) {
    throw new OwnerzError("mailbox_cap_reached",
      "Blind Relay mailbox cap reached for this account. Poll or wait for expiry.", 429);
  }
  return { message_id: messageId, expires_at: ts + LEGACY_MESSAGE_TTL_SECONDS, ciphertext_only: true };
}

export async function pollBlindMessages(env: Env, auth: AuthContext, nodeId: string) {
  await cleanupBlindMailbox(env, auth.accountId);
  const rows = await env.DB.prepare(
    `SELECT m.id, m.ciphertext, m.alg, m.expires_at
       FROM blind_relay_messages m
       JOIN blind_relay_nodes n ON n.id = m.node_id
      WHERE m.node_id = ? AND n.account_id = ? AND m.delivered_at IS NULL AND m.expires_at > ?
      ORDER BY m.created_at LIMIT 20`,
  ).bind(nodeId, auth.accountId, now()).all<{ id: string }>();
  if (rows.results.length) {
    // Delete exactly the delivered rows: ciphertext does not linger
    // after delivery, and undelivered rows past the page stay queued.
    const placeholders = rows.results.map(() => "?").join(", ");
    await env.DB.prepare(
      `DELETE FROM blind_relay_messages WHERE id IN (${placeholders})`,
    ).bind(...rows.results.map((row) => row.id)).run();
  }
  await env.DB.prepare(
    "UPDATE blind_relay_nodes SET last_seen_at = ? WHERE id = ? AND account_id = ?",
  ).bind(now(), nodeId, auth.accountId).run();
  return { messages: rows.results, count: rows.results.length };
}

/** Authenticated WebSocket upgrade into this account's Blind Relay
 * Durable Object. The Worker is the auth boundary: it verifies the
 * session/API key and node ownership, then overwrites the internal
 * headers the DO trusts (client-supplied copies are discarded). */
export async function blindRelayUpgrade(env: Env, auth: AuthContext, request: Request): Promise<Response> {
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
    throw new OwnerzError("upgrade_required", "Blind Relay jobs run over WebSocket: GET /api/blind-relay/ws?role=node|requester", 426);
  }
  if (!env.BLIND_RELAY) {
    throw new OwnerzError("provider_not_enabled", "Blind Relay Durable Object binding is not configured", 503);
  }
  const url = new URL(request.url);
  const role = url.searchParams.get("role");
  if (role !== "node" && role !== "requester") {
    throw new OwnerzError("invalid_input", "role must be node or requester");
  }
  const nodeId = url.searchParams.get("node_id") ?? "";
  if (role === "node") {
    if (!BLIND_RELAY_NODE_ID_RE.test(nodeId)) {
      throw new OwnerzError("invalid_input", "node_id required for role=node");
    }
    const node = await env.DB.prepare(
      "SELECT id FROM blind_relay_nodes WHERE id = ? AND account_id = ? AND revoked_at IS NULL",
    ).bind(nodeId, auth.accountId).first();
    if (!node) throw new OwnerzError("not_found", "Node not found", 404);
  }
  const headers = new Headers(request.headers);
  headers.set("x-ownerz-account-id", auth.accountId);
  headers.set("x-ownerz-role", role);
  headers.set("x-ownerz-network", authNetwork(auth));
  headers.set("x-ownerz-api-key-id", auth.apiKeyId);
  if (role === "node") headers.set("x-ownerz-node-id", nodeId);
  else headers.delete("x-ownerz-node-id");
  const stub = env.BLIND_RELAY.get(env.BLIND_RELAY.idFromName(auth.accountId));
  return stub.fetch(new Request(request.url, { method: "GET", headers }));
}

export function blindRelayPage(): string {
  return pageShell("Blind Relay", "/blind-relay", `<main class="br">
<p class="tag">// Blind Relay</p>
<h1>Zero-plaintext relay.</h1>
<p class="lede">Jobs cost 2 credits + 1 per started MiB (max 7), refunded if no result is produced.
Your browser tab is the node. It holds an ML-KEM-768 private key in memory only, decrypts
<code>pdf_to_text</code> jobs locally, extracts the text here, and seals the result back to the requester.
Ownerz routes ciphertext chunks only: no PDF, no extracted text, no private key ever reaches the server.
Metadata such as timing and size remains visible; content does not. Same account only, PQC only, no fallback.</p>
<article class="card">
<h2>1. Browser node</h2>
<p class="small">Connect your wallet first (session cookie), then register. Keep this tab open: closing it
takes the node offline and queued ciphertext expires (max 15 minutes).</p>
<button id="reg" type="button">Register browser node &amp; go online</button>
<p id="nodeInfo" class="small mono"></p>
</article>
<article class="card">
<h2>2. Run pdf_to_text through your node</h2>
<p class="small">Self-test from this same account: the PDF is sealed to your node key, relayed as ciphertext,
extracted in this tab, and the result is sealed to a fresh ephemeral key.</p>
<input id="pdf" type="file" accept=".pdf,application/pdf">
<button id="run" type="button" disabled>Extract text via Blind Relay</button>
<pre id="status" class="small mono" role="status"></pre>
<pre id="result" class="result"></pre>
</article>
</main>
<style>
.br{max-width:900px;margin:auto;padding:24px}.br .card{border:1px solid rgba(112,145,255,.35);padding:20px;margin:18px 0}
.br .tag{letter-spacing:.25em;color:#9db4ff}.br button{width:auto;margin-top:12px;padding:13px 18px;background:#eef3ff;color:#050812;border:0;font-weight:700;cursor:pointer}.br button:hover{filter:brightness(.94)}
.br button:disabled{background:#8fa0c4;color:#050812;opacity:.75;cursor:default}.br .small{overflow-wrap:anywhere}.br .mono{white-space:pre-wrap}
.br .result{white-space:pre-wrap;overflow-wrap:anywhere;max-height:420px;overflow:auto}
.br input[type=file]{display:block;width:auto;max-width:100%;margin:12px 0;color:inherit}
</style>
<script src="/assets/blind-relay.js" defer></script>
<script>
const statusEl=document.getElementById('status');
const log=(m)=>{statusEl.textContent+=m+'\\n';};
let nodeId=null;
document.getElementById('reg').onclick=async()=>{
  const info=document.getElementById('nodeInfo');
  try{
    if(!window.OwnerzBlindRelay) throw new Error('module still loading, retry in a second');
    const pair=window.OwnerzBlindRelay.generateBlindRelayKeypair();
    const r=await fetch('/api/blind-relay/nodes',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({public_key:pair.public_key,alg:window.OwnerzBlindRelay.alg})});
    const body=await r.json();
    if(!r.ok) throw new Error(body.title||body.error||('HTTP '+r.status));
    nodeId=body.node_id;
    info.textContent='node_id '+nodeId+'\\nfingerprint '+body.fingerprint+'\\nalg '+body.alg;
    window.OwnerzBlindRelay.startBrowserNode({nodeId,secretKey:pair.secret_key,onStatus:log});
    document.getElementById('run').disabled=false;
    log('Node registered. Private key stays in this tab memory only.');
  }catch(e){info.textContent='Could not register: '+e.message+'. Connect your wallet at /app first.';}
};
document.getElementById('run').onclick=async()=>{
  const file=document.getElementById('pdf').files[0];
  const out=document.getElementById('result');
  if(!file||!nodeId){log('Register the node and choose a PDF first.');return;}
  try{
    const bytes=new Uint8Array(await file.arrayBuffer());
    const result=await window.OwnerzBlindRelay.runPdfToTextViaRelay({nodeId,pdfBytes:bytes,onStatus:log});
    out.textContent=result.text;
    log('Done: '+result.pages+' page(s). Result was sealed end to end.');
  }catch(e){log('Run failed: '+e.message);}
};
</script>`);
}
