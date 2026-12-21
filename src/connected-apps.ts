import { OwnerzError, type AuthContext, type Env } from "./types";
import { readBoundedResponseText } from "./tools/cert-search";
import { redactSecrets } from "./secret-redaction";

// Connected apps (processor) — closed beta, read-only, via Composio.
// This family is deliberately separate from Ownerz's private/PQC core:
// Composio custodies persistent OAuth tokens, knows the connected
// account, and sees execution content. It is NOT anonymous, NOT PQC,
// NOT end-to-end encrypted. Isolation: a random opaque subject per
// (account, agent, app); the vendor never receives wallet, username,
// email, or Ownerz account id, and subjects are never accepted from
// the caller. Gated fail-closed: needs the enable flag, a Worker-only
// project key from a SEPARATE Composio project, and the account on
// the closed-beta allowlist. No key is ever accepted from a client.
export const CONNECTED_APPS_DISCLOSURE =
  "Connected apps run through Composio, a third-party processor. Composio custodies the app's OAuth tokens, knows which account you connected, and sees the content of each call. This family is not anonymous, not PQC, and not end-to-end encrypted. Ownerz sends Composio only a random opaque identifier per agent and app, never your wallet, username, or email. Beta is read-only: nothing can be created, changed, sent, or deleted in your apps.";

export interface ConnectedAppDef { app: string; title: string; tools: string[] }
export const CONNECTED_APPS: ConnectedAppDef[] = [
  { app: "github", title: "GitHub", tools: ["GITHUB_LIST_REPOSITORIES_FOR_THE_AUTHENTICATED_USER", "GITHUB_GET_A_REPOSITORY"] },
  { app: "linear", title: "Linear", tools: ["LINEAR_LIST_LINEAR_ISSUES", "LINEAR_LIST_LINEAR_TEAMS"] },
  { app: "notion", title: "Notion", tools: ["NOTION_SEARCH_NOTION_PAGE"] },
  { app: "googlecalendar", title: "Google Calendar", tools: ["GOOGLECALENDAR_LIST_EVENTS"] },
  { app: "googledrive", title: "Google Drive", tools: ["GOOGLEDRIVE_FIND_FILE"] },
];
export const CONNECTED_EXECUTE_CREDITS = 1;
const BASE = "https://backend.composio.dev/api/v3";
const MAX_RESPONSE_BYTES = 512_000;
const MAX_ARGUMENTS_CHARS = 8_192;
const MAX_CONNECTIONS_PER_ACCOUNT = 20;
const AGENT_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const now = () => Math.floor(Date.now() / 1000);

export function connectedAppsConfigured(env: Env): boolean {
  return env.COMPOSIO_CONNECTED_APPS_ENABLED === "true" && Boolean(env.COMPOSIO_API_KEY);
}
function betaAllowed(env: Env, accountId: string): boolean {
  const list = String(env.COMPOSIO_BETA_ACCOUNT_IDS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return list.includes(accountId);
}
export function connectedAppsStatus(env: Env) {
  return {
    family: "connected_apps_processor",
    beta: "closed_read_only",
    enabled: connectedAppsConfigured(env),
    configured: Boolean(env.COMPOSIO_API_KEY),
    read_only: true,
    anonymous: false, pqc: false, end_to_end_encrypted: false,
    processor: "composio",
    execute_credits: CONNECTED_EXECUTE_CREDITS,
    disclosure: CONNECTED_APPS_DISCLOSURE,
    apps: CONNECTED_APPS.map(({ app, title, tools }) => ({ app, title, tools })),
  };
}
function requireGate(env: Env, auth: AuthContext): string {
  if (!connectedAppsConfigured(env) || !betaAllowed(env, auth.accountId)) {
    throw new OwnerzError("provider_not_enabled",
      "Connected apps are a closed read-only beta and are not enabled for this account. No credits were charged.", 503);
  }
  return env.COMPOSIO_API_KEY!;
}
function appDef(app: unknown): ConnectedAppDef {
  const def = CONNECTED_APPS.find((a) => a.app === String(app ?? ""));
  if (!def) throw new OwnerzError("invalid_input", `app must be one of: ${CONNECTED_APPS.map((a) => a.app).join(", ")}`);
  return def;
}
function agentId(value: unknown): string {
  const agent = String(value ?? "default").trim().toLowerCase() || "default";
  if (!AGENT_RE.test(agent)) throw new OwnerzError("invalid_input", "agent_id must be 1-64 chars of a-z, 0-9, - or _");
  return agent;
}
type FetchImpl = typeof fetch;
async function composio(env: Env, key: string, method: string, path: string, body?: unknown, fetchImpl: FetchImpl = fetch): Promise<any> {
  let response: Response;
  try {
    response = await fetchImpl(`${BASE}${path}`, {
      method,
      headers: { "x-api-key": key, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "manual", credentials: "omit", signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new OwnerzError("provider_failed", "Composio did not answer in time; try again shortly. No credits were charged.", 502);
  }
  const text = await readBoundedResponseText(response, MAX_RESPONSE_BYTES, {
    tooLarge: "Composio returned too much data; narrow the request. No credits were charged.",
    unreadable: "Composio response could not be read. No credits were charged.",
  }).catch((e) => { if (!response.ok) return ""; throw e; });
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* handled below */ }
  if (!response.ok) {
    throw new OwnerzError("provider_failed",
      `Composio returned HTTP ${response.status}; the connection or call did not complete. No credits were charged.`, 502);
  }
  if (data === null && text) throw new OwnerzError("provider_failed", "Composio returned an unreadable response. No credits were charged.", 502);
  return data;
}
interface Row { id: string; agent_id: string; app: string; subject: string; connected_account_id: string | null; status: string; created_at: number }
async function getRow(env: Env, auth: AuthContext, agent: string, app: string): Promise<Row | null> {
  return env.DB.prepare(
    "SELECT id, agent_id, app, subject, connected_account_id, status, created_at FROM connected_app_connections WHERE account_id = ? AND agent_id = ? AND app = ?",
  ).bind(auth.accountId, agent, app).first<Row>();
}
async function refreshStatus(env: Env, key: string, row: Row, fetchImpl: FetchImpl): Promise<string> {
  if (!row.connected_account_id) return row.status;
  try {
    const data = await composio(env, key, "GET", `/connected_accounts/${encodeURIComponent(row.connected_account_id)}`, undefined, fetchImpl);
    const status = String(data?.status ?? data?.connected_account?.status ?? row.status).toLowerCase();
    const mapped = status === "active" ? "active" : status === "failed" || status === "expired" || status === "revoked" ? status : "pending";
    if (mapped !== row.status) {
      await env.DB.prepare("UPDATE connected_app_connections SET status = ?, updated_at = ? WHERE id = ?")
        .bind(mapped, now(), row.id).run();
      row.status = mapped;
    }
  } catch { /* keep last known status; execute fails closed if not active */ }
  return row.status;
}

export async function connectedApps(env: Env, auth: AuthContext, body: Record<string, unknown>, origin: string, fetchImpl: FetchImpl = fetch) {
  const allowed = new Set(["action", "agent_id", "app", "tool", "arguments", "query"]);
  for (const k of Object.keys(body)) {
    if (!allowed.has(k)) throw new OwnerzError("invalid_input", `unknown field: ${k.slice(0, 64)} (subjects and connection ids are server-derived, never caller-supplied)`);
  }
  const action = String(body.action ?? "search");
  if (action === "search") {
    const q = String(body.query ?? "").toLowerCase().slice(0, 128);
    return { ...connectedAppsStatus(env), apps: CONNECTED_APPS.filter((a) => !q || `${a.app} ${a.title} ${a.tools.join(" ")}`.toLowerCase().includes(q)) };
  }
  const key = requireGate(env, auth);
  const agent = agentId(body.agent_id);
  if (action === "list") {
    const rows = (await env.DB.prepare(
      "SELECT id, agent_id, app, subject, connected_account_id, status, created_at FROM connected_app_connections WHERE account_id = ? AND agent_id = ? ORDER BY created_at LIMIT ?",
    ).bind(auth.accountId, agent, MAX_CONNECTIONS_PER_ACCOUNT).all<Row>()).results ?? [];
    const connections = [];
    for (const row of rows) connections.push({ agent_id: row.agent_id, app: row.app, status: await refreshStatus(env, key, row, fetchImpl), created_at: row.created_at });
    return { connections, disclosure: CONNECTED_APPS_DISCLOSURE };
  }
  const def = appDef(body.app);
  if (action === "connect") {
    let row = await getRow(env, auth, agent, def.app);
    if (!row) {
      const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM connected_app_connections WHERE account_id = ?")
        .bind(auth.accountId).first<{ n: number }>();
      if (Number(count?.n ?? 0) >= MAX_CONNECTIONS_PER_ACCOUNT) {
        throw new OwnerzError("daily_cap_reached", `At most ${MAX_CONNECTIONS_PER_ACCOUNT} connected apps per account in the beta.`, 429);
      }
      const subject = `own_${crypto.randomUUID().replaceAll("-", "")}`;
      const id = `cac_${crypto.randomUUID().replaceAll("-", "")}`;
      await env.DB.prepare(
        "INSERT INTO connected_app_connections (id, account_id, agent_id, app, subject, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)",
      ).bind(id, auth.accountId, agent, def.app, subject, now(), now()).run();
      row = await getRow(env, auth, agent, def.app);
    }
    if (row!.status === "active") return { app: def.app, agent_id: agent, status: "active", disclosure: CONNECTED_APPS_DISCLOSURE };
    const configs = await composio(env, key, "GET", `/auth_configs?toolkit_slug=${encodeURIComponent(def.app)}&limit=10`, undefined, fetchImpl);
    const items = Array.isArray(configs?.items) ? configs.items : Array.isArray(configs) ? configs : [];
    const configId = items.map((i: any) => i?.id).find((id: unknown) => typeof id === "string" && id.startsWith("ac_"));
    if (!configId) {
      throw new OwnerzError("provider_not_enabled",
        `No Composio auth config exists for ${def.title} in the separate Ownerz project yet; the operator must create it before connecting. No credits were charged.`, 503);
    }
    const link = await composio(env, key, "POST", "/connected_accounts/link", {
      auth_config_id: configId, user_id: row!.subject,
      callback_url: `${origin}/app?tool=connected_apps`,
    }, fetchImpl);
    const redirect = String(link?.redirect_url ?? link?.redirectUrl ?? "");
    let host = "";
    try { host = new URL(redirect).hostname; } catch { /* invalid below */ }
    if (!host.endsWith(".composio.dev") && host !== "composio.dev") {
      throw new OwnerzError("provider_failed", "Composio returned an unexpected connect link; nothing was connected.", 502);
    }
    const connectedId = String(link?.connected_account_id ?? link?.id ?? "");
    if (connectedId) {
      await env.DB.prepare("UPDATE connected_app_connections SET connected_account_id = ?, status = 'pending', updated_at = ? WHERE id = ?")
        .bind(connectedId.slice(0, 128), now(), row!.id).run();
    }
    return { app: def.app, agent_id: agent, status: "pending", connect_url: redirect, expires_in_seconds: 600, disclosure: CONNECTED_APPS_DISCLOSURE };
  }
  if (action === "disconnect") {
    const row = await getRow(env, auth, agent, def.app);
    if (!row) return { app: def.app, agent_id: agent, status: "not_connected" };
    if (row.connected_account_id) {
      // Revoke upstream tokens first, then delete; either may be
      // unsupported per toolkit, so failures still remove our mapping
      // and are reported honestly.
      let revoked = false, deleted = false;
      try { await composio(env, key, "POST", `/connected_accounts/${encodeURIComponent(row.connected_account_id)}/revoke`, {}, fetchImpl); revoked = true; } catch { /* reported below */ }
      try { await composio(env, key, "DELETE", `/connected_accounts/${encodeURIComponent(row.connected_account_id)}`, undefined, fetchImpl); deleted = true; } catch { /* reported below */ }
      await env.DB.prepare("DELETE FROM connected_app_connections WHERE id = ?").bind(row.id).run();
      return { app: def.app, agent_id: agent, status: "disconnected", upstream_revoked: revoked, vendor_deleted: deleted,
        note: revoked && deleted ? "Tokens revoked at the provider and the Composio connection deleted. The opaque subject is retired and never reused."
          : "Ownerz mapping deleted and the opaque subject retired. If revocation was not confirmed, also revoke access in the app's own settings." };
    }
    await env.DB.prepare("DELETE FROM connected_app_connections WHERE id = ?").bind(row.id).run();
    return { app: def.app, agent_id: agent, status: "disconnected", upstream_revoked: false, vendor_deleted: false };
  }
  if (action === "execute") {
    const tool = String(body.tool ?? "");
    if (!def.tools.includes(tool)) {
      throw new OwnerzError("invalid_input", `Read-only beta allowlist for ${def.title}: ${def.tools.join(", ")}. Writes are not offered.`);
    }
    const args = body.arguments ?? {};
    if (!args || typeof args !== "object" || Array.isArray(args) || JSON.stringify(args).length > MAX_ARGUMENTS_CHARS) {
      throw new OwnerzError("invalid_input", `arguments must be an object of at most ${MAX_ARGUMENTS_CHARS} serialized characters`);
    }
    const row = await getRow(env, auth, agent, def.app);
    if (!row || !row.connected_account_id || (await refreshStatus(env, key, row, fetchImpl)) !== "active") {
      throw new OwnerzError("provider_not_enabled", `${def.title} is not connected and active for agent ${agent}; connect it first. No credits were charged.`, 409);
    }
    const reference = `connected_${crypto.randomUUID()}`;
    const debit = await env.DB.prepare(
      "UPDATE accounts SET balance_credits = balance_credits - ?, spent_credits = spent_credits + ? WHERE id = ? AND balance_credits >= ?",
    ).bind(CONNECTED_EXECUTE_CREDITS, CONNECTED_EXECUTE_CREDITS, auth.accountId, CONNECTED_EXECUTE_CREDITS).run();
    if (debit.meta.changes !== 1) throw new OwnerzError("insufficient_balance", `Each connected-app call costs ${CONNECTED_EXECUTE_CREDITS} credit. Top up and retry.`, 402);
    try {
      await env.DB.prepare("INSERT INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(`led_${crypto.randomUUID()}`, auth.accountId, "connected_apps_execute", -CONNECTED_EXECUTE_CREDITS, reference, now()).run();
      const data = await composio(env, key, "POST", `/tools/execute/${encodeURIComponent(tool)}`, {
        user_id: row.subject, connected_account_id: row.connected_account_id, arguments: args,
      }, fetchImpl);
      if (data?.successful === false || data?.error) throw new OwnerzError("provider_failed", "The connected app call did not succeed; the credit was refunded.", 502);
      return { app: def.app, agent_id: agent, tool, credits: CONNECTED_EXECUTE_CREDITS, reference,
        processor: "composio", read_only: true, result: data?.data ?? data };
    } catch (error) {
      await env.DB.batch([
        env.DB.prepare("UPDATE accounts SET balance_credits = balance_credits + ?, spent_credits = spent_credits - ? WHERE id = ?")
          .bind(CONNECTED_EXECUTE_CREDITS, CONNECTED_EXECUTE_CREDITS, auth.accountId),
        env.DB.prepare("INSERT INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at) VALUES (?, ?, ?, ?, ?, ?)")
          .bind(`led_${crypto.randomUUID()}`, auth.accountId, "connected_apps_refund", CONNECTED_EXECUTE_CREDITS, reference, now()),
      ]).catch(() => undefined);
      if (error instanceof OwnerzError) throw new OwnerzError(error.code, redactSecrets(error.message), error.status);
      throw new OwnerzError("provider_failed", "The connected app call failed; the credit was refunded.", 502);
    }
  }
  throw new OwnerzError("invalid_input", "action must be search, connect, list, execute, or disconnect");
}
