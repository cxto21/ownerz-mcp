import { base64Url, randomToken, sha256Hex, sha512Hex, timingSafeEqual, tokenHashCandidates, tokenHashHex } from "./crypto";
import { recordAuditEvent } from "./security";
import { authenticateSession, sessionTokenFromRequest, STEP_UP_WINDOW_SECONDS } from "./session";
import { siteHeadHtml } from "./site-meta";
import { NAVBAR_CSS, navbarHtml } from "./navbar";
import { OwnerzError, type AuthContext, type Env } from "./types";

/**
 * MCP OAuth 2.1 authorization server + protected-resource metadata.
 *
 * The MCP authorization specification defines OAuth 2.1 for HTTP
 * transports: the client discovers this server from the 401 challenge /
 * RFC 9728 protected-resource metadata, registers (Client ID Metadata
 * Document preferred, Dynamic Client Registration for compatibility),
 * and runs authorization-code + PKCE (S256) with a resource indicator
 * naming the MCP endpoint. The human approves scopes and a spending cap
 * on the consent page, authenticated by the existing wallet session
 * (SNIP-12 signature, 7-day httpOnly cookie) — the wallet is the login.
 *
 * A grant is backed by an internal api_keys row (kind = 'oauth') whose
 * key material is random and never issued, so scope and spending-cap
 * accounting in runTool applies to OAuth exactly as to legacy API keys.
 * Access tokens live 1 hour; refresh tokens rotate on every use, and
 * reuse of a rotated refresh token revokes the whole family (RFC 9700).
 * Only SHA-512 hashes of codes, tokens and client secrets are stored.
 * Legacy Bearer API keys keep working for scripts and CI.
 */
export const OAUTH_SCOPES = ["catalog:read", "tools:run", "balance:read", "topup:create"] as const;
export const OAUTH_SCOPE_LABELS: Record<string, string> = {
  "catalog:read": "Read the tool catalog, prices and privacy levels",
  "tools:run": "Run tools and spend credits up to the cap below",
  "balance:read": "Read credit balance and job history",
  "topup:create": "Create credit top-up and payment-link intents (Sepolia escrow)",
};
export const OAUTH_CAP_CHOICES = [100, 500, 1000, 5000, 10000] as const;
const ACCESS_TTL_SECONDS = 3600;
const REFRESH_TTL_SECONDS = 30 * 24 * 3600;
const GRANT_TTL_SECONDS = 90 * 24 * 3600;
const CODE_TTL_SECONDS = 300;

const now = () => Math.floor(Date.now() / 1000);
const id = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;

export class OAuthError extends Error {
  constructor(
    public error: string,
    public description: string,
    public status = 400,
  ) {
    super(description);
  }
}

export function oauthResource(origin: string): string {
  return `${origin.replace(/\/+$/, "")}/mcp`;
}

export function protectedResourceMetadata(origin: string) {
  return {
    resource: oauthResource(origin),
    authorization_servers: [origin],
    scopes_supported: [...OAUTH_SCOPES],
    bearer_methods_supported: ["header"],
    resource_name: "Ownerz - Post Quantum Sovereign",
    resource_documentation: `${origin}/auth.md`,
  };
}

export function authorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    revocation_endpoint: `${origin}/oauth/revoke`,
    scopes_supported: [...OAUTH_SCOPES],
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    revocation_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  };
}

export interface OAuthClient {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  grantTypes: string[];
  authMethod: string;
  secretHash: string | null;
  registrationType: "dcr" | "cimd";
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export function validateRedirectUri(uri: string): boolean {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.hash || url.username || url.password) return false;
  if (url.protocol === "https:") return true;
  // Native clients (RFC 8252): plain HTTP only on loopback.
  if (url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname)) return true;
  return false;
}

/** Exact match, except loopback redirect URIs may use any port (RFC 8252 §7.3). */
export function redirectUriMatches(registered: string[], presented: string): boolean {
  for (const candidate of registered) {
    if (candidate === presented) return true;
    try {
      const a = new URL(candidate);
      const b = new URL(presented);
      if (
        LOOPBACK_HOSTS.has(a.hostname) && LOOPBACK_HOSTS.has(b.hostname) &&
        a.protocol === b.protocol && a.hostname === b.hostname &&
        a.pathname === b.pathname && a.search === b.search && !b.hash
      ) return true;
    } catch {
      // ignore unparseable registered values
    }
  }
  return false;
}

function parseStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

export async function registerClient(env: Env, body: Record<string, unknown>) {
  const redirectUris = parseStringArray(body.redirect_uris);
  if (!redirectUris.length || redirectUris.length > 10 || redirectUris.some((uri) => !validateRedirectUri(uri))) {
    throw new OAuthError("invalid_redirect_uri", "redirect_uris must be 1-10 https URIs (http only on loopback), without fragments.");
  }
  const grantTypes = parseStringArray(body.grant_types);
  const grants = grantTypes.length ? grantTypes : ["authorization_code", "refresh_token"];
  if (grants.some((grant) => !["authorization_code", "refresh_token"].includes(grant)) || !grants.includes("authorization_code")) {
    throw new OAuthError("invalid_client_metadata", "Only authorization_code (and refresh_token) grants are supported.");
  }
  const responseTypes = parseStringArray(body.response_types);
  if (responseTypes.length && responseTypes.some((type) => type !== "code")) {
    throw new OAuthError("invalid_client_metadata", "Only response_type=code is supported.");
  }
  const authMethod = typeof body.token_endpoint_auth_method === "string"
    ? body.token_endpoint_auth_method
    : "none";
  if (!["none", "client_secret_post", "client_secret_basic"].includes(authMethod)) {
    throw new OAuthError("invalid_client_metadata", "token_endpoint_auth_method must be none, client_secret_post or client_secret_basic.");
  }
  const scope = typeof body.scope === "string" ? body.scope : null;
  if (scope && scope.split(/\s+/).filter(Boolean).some((item) => !(OAUTH_SCOPES as readonly string[]).includes(item))) {
    throw new OAuthError("invalid_client_metadata", `scope must be a subset of: ${OAUTH_SCOPES.join(" ")}`);
  }
  const clientId = `ownerz_client_${randomToken(24)}`;
  const clientSecret = authMethod === "none" ? null : randomToken(32);
  const clientName = typeof body.client_name === "string" && body.client_name.trim()
    ? body.client_name.trim().slice(0, 120)
    : "MCP client";
  await env.DB.prepare(
    `INSERT INTO oauth_clients
       (client_id, client_name, redirect_uris, grant_types, response_types, scope,
        token_endpoint_auth_method, client_secret_hash, registration_type, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'dcr', ?)`,
  ).bind(
    clientId, clientName, JSON.stringify(redirectUris), JSON.stringify(grants),
    JSON.stringify(["code"]), scope, authMethod,
    clientSecret ? await tokenHashHex(clientSecret) : null, now(),
  ).run();
  return {
    client_id: clientId,
    ...(clientSecret ? { client_secret: clientSecret, client_secret_expires_at: 0 } : {}),
    client_id_issued_at: now(),
    client_name: clientName,
    redirect_uris: redirectUris,
    grant_types: grants,
    response_types: ["code"],
    token_endpoint_auth_method: authMethod,
    ...(scope ? { scope } : {}),
  };
}

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (LOOPBACK_HOSTS.has(host) || host.endsWith(".local") || host.endsWith(".internal")) return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const [a, b] = host.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  return host.includes(":");
}

/** Client ID Metadata Document: the client_id is an https URL serving JSON. */
async function resolveCimdClient(env: Env, clientId: string): Promise<OAuthClient | null> {
  let url: URL;
  try {
    url = new URL(clientId);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || isPrivateHost(url.hostname) || url.hash) return null;
  const cacheKey = `oauth:cimd:${await sha256Hex(clientId)}`;
  const cached = await env.KV.get(cacheKey).catch(() => null);
  let doc: Record<string, unknown> | null = cached ? JSON.parse(cached) as Record<string, unknown> : null;
  if (!doc) {
    try {
      const response = await fetch(clientId, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(5000),
        redirect: "follow",
      });
      if (!response.ok) return null;
      const text = (await response.text()).slice(0, 65_536);
      doc = JSON.parse(text) as Record<string, unknown>;
      await env.KV.put(cacheKey, JSON.stringify(doc), { expirationTtl: 3600 }).catch(() => undefined);
    } catch {
      return null;
    }
  }
  if (doc.client_id !== clientId) return null;
  const redirectUris = parseStringArray(doc.redirect_uris).filter(validateRedirectUri);
  if (!redirectUris.length) return null;
  const authMethod = typeof doc.token_endpoint_auth_method === "string"
    ? doc.token_endpoint_auth_method
    : "none";
  if (authMethod !== "none") return null; // private_key_jwt etc. not supported yet
  const grantTypes = parseStringArray(doc.grant_types);
  return {
    clientId,
    clientName: typeof doc.client_name === "string" && doc.client_name.trim()
      ? doc.client_name.trim().slice(0, 120)
      : url.hostname,
    redirectUris,
    grantTypes: grantTypes.length ? grantTypes : ["authorization_code", "refresh_token"],
    authMethod,
    secretHash: null,
    registrationType: "cimd",
  };
}

export async function resolveClient(env: Env, clientId: string): Promise<OAuthClient | null> {
  if (!clientId || clientId.length > 512) return null;
  if (clientId.startsWith("https://")) return resolveCimdClient(env, clientId);
  const row = await env.DB.prepare("SELECT * FROM oauth_clients WHERE client_id = ?")
    .bind(clientId).first<Record<string, unknown>>().catch(() => null);
  if (!row) return null;
  return {
    clientId,
    clientName: String(row.client_name ?? "MCP client"),
    redirectUris: parseStringArray(JSON.parse(String(row.redirect_uris))),
    grantTypes: parseStringArray(JSON.parse(String(row.grant_types))),
    authMethod: String(row.token_endpoint_auth_method ?? "none"),
    secretHash: row.client_secret_hash ? String(row.client_secret_hash) : null,
    registrationType: "dcr",
  };
}

export interface AuthorizeParams {
  client: OAuthClient;
  redirectUri: string;
  scopes: string[];
  resource: string;
  state: string | null;
  codeChallenge: string;
}

/** Least-privilege default when the client asks for no scope. */
export const OAUTH_DEFAULT_SCOPES = ["tools:run", "balance:read"] as const;

function parseScopes(raw: string | null): string[] {
  if (!raw) return [...OAUTH_DEFAULT_SCOPES];
  const scopes = [...new Set(raw.split(/\s+/).filter(Boolean))];
  if (!scopes.length) return [...OAUTH_DEFAULT_SCOPES];
  if (scopes.some((scope) => !(OAUTH_SCOPES as readonly string[]).includes(scope))) {
    throw new OAuthError("invalid_scope", `scope must be a subset of: ${OAUTH_SCOPES.join(" ")}`);
  }
  return scopes;
}

function normalizeResource(raw: string | null, origin: string): string {
  const expected = oauthResource(origin);
  if (!raw) return expected;
  const presented = raw.replace(/\/+$/, "");
  if (presented !== expected) {
    throw new OAuthError("invalid_target", `resource must be ${expected}`);
  }
  return expected;
}

/**
 * Validate an authorization request. Errors before the redirect URI is
 * trusted throw with `redirectable: false` semantics handled by the
 * caller rendering an error page; later errors can go back to the client.
 */
export async function validateAuthorize(
  env: Env,
  params: URLSearchParams,
  origin: string,
): Promise<AuthorizeParams> {
  const clientId = params.get("client_id") ?? "";
  const client = await resolveClient(env, clientId);
  if (!client) throw new OAuthError("invalid_client", "Unknown client_id. Register dynamically or use a Client ID Metadata Document URL.", 400);
  const redirectUri = params.get("redirect_uri") ?? "";
  if (!redirectUri || !redirectUriMatches(client.redirectUris, redirectUri)) {
    throw new OAuthError("invalid_request", "redirect_uri does not match a registered redirect URI for this client.", 400);
  }
  if (params.get("response_type") !== "code") {
    throw new OAuthError("unsupported_response_type", "Only response_type=code is supported.");
  }
  const codeChallenge = params.get("code_challenge") ?? "";
  if (params.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(codeChallenge)) {
    throw new OAuthError("invalid_request", "PKCE with code_challenge_method=S256 is required.");
  }
  return {
    client,
    redirectUri,
    scopes: parseScopes(params.get("scope")),
    resource: normalizeResource(params.get("resource"), origin),
    state: params.get("state"),
    codeChallenge,
  };
}

export function authorizeErrorRedirect(params: URLSearchParams, origin: string, error: OAuthError): string | null {
  const redirectUri = params.get("redirect_uri") ?? "";
  // Only redirect errors for requests whose client + redirect URI were
  // already validated by validateAuthorize reaching a later check; the
  // caller decides. This helper just builds the URL.
  try {
    const url = new URL(redirectUri);
    url.searchParams.set("error", error.error);
    url.searchParams.set("error_description", error.description);
    const state = params.get("state");
    if (state) url.searchParams.set("state", state);
    url.searchParams.set("iss", origin);
    return url.toString();
  } catch {
    return null;
  }
}

async function sessionAuth(env: Env, request: Request): Promise<AuthContext | null> {
  // authenticateSession enforces the custom CSRF header on mutations; the
  // consent POST carries its own CSRF token (below), so read the session
  // through a synthetic GET carrying only the cookie.
  const cookie = request.headers.get("cookie") ?? "";
  return authenticateSession(env, new Request(request.url, { headers: { cookie } }));
}

async function consentCsrf(request: Request, params: AuthorizeParams): Promise<string> {
  const token = sessionTokenFromRequest(request);
  return (await sha512Hex(`ownerz-oauth-consent:${token}:${params.client.clientId}:${params.redirectUri}:${params.codeChallenge}`)).slice(0, 64);
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function oauthPage(origin: string, title: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
${siteHeadHtml({ origin, path: "/oauth/authorize", page: title, noindex: true })}
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Orbitron:wght@600;800&family=Inter:wght@400;600&family=IBM+Plex+Mono:wght@400;600&display=swap" rel="stylesheet">
<style>:root{color-scheme:dark;--ink:#eef2ff;--muted:#cbd6f5;--line:rgba(143,216,255,.35);--accent:#8fd8ff}
*{box-sizing:border-box}html,body{overflow-x:clip}body{margin:0;font-family:Inter,ui-sans-serif,system-ui,sans-serif;color:var(--ink);background:linear-gradient(180deg,rgba(5,7,22,.55),rgba(5,7,22,.92)),url("/assets/ownerz_cosmic_background.png") center top/cover fixed no-repeat #050716;min-height:100vh}
main{max-width:1040px;margin:auto;padding:28px 20px 64px}
.panel{max-width:620px;margin:36px auto;padding:26px;border:1px solid var(--line);border-radius:20px;background:linear-gradient(145deg,rgba(16,24,68,.62),rgba(6,10,34,.55));backdrop-filter:blur(16px)}
h1{font-family:Orbitron,Inter,sans-serif;text-transform:uppercase;font-size:24px;margin:0 0 12px}
p,li{color:var(--muted);line-height:1.55}.tag{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.3em;text-transform:uppercase;color:var(--accent)}
label.scope{display:flex;gap:10px;align-items:flex-start;padding:10px 0;border-top:1px solid rgba(143,216,255,.18);color:var(--ink)}
select{width:100%;min-height:48px;font-size:16px;background:rgba(4,7,26,.7);color:var(--ink);border:1px solid var(--line);border-radius:12px;padding:10px 14px}
.actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:20px}
button{font-family:"IBM Plex Mono",monospace;text-transform:uppercase;letter-spacing:.14em;font-size:12px;background:#eef2ff;color:#07102e;border:0;border-radius:999px;padding:14px 22px;font-weight:700;cursor:pointer;min-height:48px}
button.secondary{background:transparent;color:var(--ink);border:1px solid var(--line)}
a{color:var(--accent)}code{overflow-wrap:anywhere}
${NAVBAR_CSS}</style></head>
<body><main>${navbarHtml("/developers")}<section class="panel">${body}</section></main></body></html>`;
}

export async function authorizePage(
  env: Env,
  request: Request,
  params: AuthorizeParams,
  raw: URLSearchParams,
): Promise<string> {
  const origin = new URL(request.url).origin;
  const auth = await sessionAuth(env, request);
  const clientName = escapeHtml(params.client.clientName);
  if (!auth) {
    return oauthPage(origin, "Connect agent", `
      <p class="tag">// OAuth 2.1 · MCP</p>
      <h1>Connect ${clientName}</h1>
      <p>This agent wants access to your Ownerz account. Your Starknet wallet is the login:
      connect and sign once on the home page (the signature proves ownership, it does not move funds),
      then come back to this tab and reload.</p>
      <div class="actions">
        <a href="/" target="_blank" rel="noopener"><button type="button">Connect wallet</button></a>
        <button type="button" class="secondary" onclick="location.reload()">I signed in — continue</button>
      </div>
      <p>New here? Signing creates your account with 100 welcome credits; claim the 25-credit trial on the home page too.</p>`);
  }
  // Consent is a sensitive action: a 7-day session alone is not enough,
  // the wallet signature must be fresh (same step-up window as key
  // management). No approve form is rendered until then.
  if (now() - Number(auth.sessionAuthenticatedAt ?? 0) > STEP_UP_WINDOW_SECONDS) {
    return oauthPage(origin, "Connect agent", `
      <p class="tag">// OAuth 2.1 · MCP</p>
      <h1>Connect ${clientName}</h1>
      <p>Your wallet session is active, but approving an agent needs one fresh
      wallet signature (it proves ownership, it does not move funds). Sign once
      on the home page, then come back to this tab and reload. Nothing is
      approved yet.</p>
      <div class="actions">
        <a href="/#walletPanel" target="_blank" rel="noopener"><button type="button">Sign once on home</button></a>
        <button type="button" class="secondary" onclick="location.reload()">I signed — continue</button>
      </div>`);
  }
  const csrf = await consentCsrf(request, params);
  const hidden = ["response_type", "client_id", "redirect_uri", "code_challenge", "code_challenge_method", "scope", "state", "resource"]
    .filter((name) => raw.get(name))
    .map((name) => `<input type="hidden" name="${name}" value="${escapeHtml(raw.get(name) ?? "")}">`)
    .join("\n");
  const wallet = `${auth.walletAddress.slice(0, 8)}…${auth.walletAddress.slice(-4)}`;
  // Only scopes the session itself carries can be granted, and only the
  // least-privilege defaults are pre-checked: topup:create is never
  // pre-checked, the owner must opt in explicitly.
  const grantable = OAUTH_SCOPES.filter((scope) => auth.scopes.includes(scope));
  const scopeBoxes = grantable.map((scope) => `
      <label class="scope"><input type="checkbox" name="granted_scope" value="${scope}" ${params.scopes.includes(scope) && (OAUTH_DEFAULT_SCOPES as readonly string[]).includes(scope) ? "checked" : ""}>
      <span><code>${scope}</code><br>${escapeHtml(OAUTH_SCOPE_LABELS[scope])}</span></label>`).join("");
  const capChoices = OAUTH_CAP_CHOICES.filter((cap) => cap <= auth.spendingCapCredits);
  const defaultCap = capChoices.includes(1000) ? 1000 : capChoices[capChoices.length - 1];
  const capOptions = capChoices.map((cap) =>
    `<option value="${cap}" ${cap === defaultCap ? "selected" : ""}>${cap.toLocaleString("en-US")} credits ($${(cap / 100).toFixed(2)} reference)</option>`).join("");
  return oauthPage(origin, "Connect agent", `
    <p class="tag">// OAuth 2.1 · MCP</p>
    <h1>Connect ${clientName}</h1>
    <p>Signed in with wallet <code>${escapeHtml(wallet)}</code>. Approving gives this agent
    its own revocable credential — no API key to copy, and it can never manage
    your API keys. Access tokens last 1 hour and refresh automatically for up to
    90 days. You can revoke this grant any time from the API key access panel on
    the home, app or developers page; rotating your account keys does not revoke it.</p>
    <form method="post" action="/oauth/authorize">
      ${hidden}
      <input type="hidden" name="csrf" value="${csrf}">
      ${scopeBoxes}
      <p><label for="cap">Spending cap for this agent</label>
      <select id="cap" name="spending_cap_credits">${capOptions}</select></p>
      <div class="actions">
        <button type="submit" name="decision" value="approve">Approve</button>
        <button type="submit" name="decision" value="deny" class="secondary">Deny</button>
      </div>
    </form>`);
}

export function oauthErrorPage(origin: string, error: OAuthError): string {
  return oauthPage(origin, "Connection error", `
    <p class="tag">// OAuth 2.1 · MCP</p>
    <h1>Could not connect</h1>
    <p><code>${escapeHtml(error.error)}</code></p>
    <p>${escapeHtml(error.description)}</p>
    <p>Check the agent's MCP configuration, or use the API-key fallback described in
    <a href="/agent-install.md">the install prompt</a>.</p>`);
}

/** Consent POST: creates the grant + authorization code, returns redirect URL. */
export async function approveAuthorize(
  env: Env,
  request: Request,
  form: URLSearchParams,
): Promise<string> {
  const origin = new URL(request.url).origin;
  const params = await validateAuthorize(env, form, origin);
  const auth = await sessionAuth(env, request);
  if (!auth) throw new OAuthError("login_required", "Connect your wallet first, then retry the connection.", 401);
  if (!timingSafeEqual(String(form.get("csrf") ?? ""), await consentCsrf(request, params))) {
    throw new OAuthError("invalid_request", "Consent form expired or was tampered with. Restart the connection from your agent.", 400);
  }
  const redirect = new URL(params.redirectUri);
  if (form.get("decision") !== "approve") {
    redirect.searchParams.set("error", "access_denied");
    redirect.searchParams.set("error_description", "The wallet owner denied the request.");
    if (params.state) redirect.searchParams.set("state", params.state);
    redirect.searchParams.set("iss", origin);
    return redirect.toString();
  }
  // Fresh signature step-up, same window as key management.
  if (now() - Number(auth.sessionAuthenticatedAt ?? 0) > STEP_UP_WINDOW_SECONDS) {
    throw new OAuthError("login_required", "Approving an agent needs a fresh wallet signature. Sign once on the home page, then retry the connection.", 401);
  }
  const granted = [...new Set(form.getAll("granted_scope"))]
    .filter((scope) => params.scopes.includes(scope));
  if (!granted.length) {
    throw new OAuthError("invalid_scope", "Approve at least one scope, or deny the request.");
  }
  if (granted.some((scope) => !auth.scopes.includes(scope))) {
    throw new OAuthError("invalid_scope", "A grant cannot carry scopes your wallet session does not carry.");
  }
  const capRaw = form.get("spending_cap_credits");
  const cap = capRaw === null ? Math.min(1000, auth.spendingCapCredits) : Number(capRaw);
  if (!Number.isInteger(cap) || !(OAUTH_CAP_CHOICES as readonly number[]).includes(cap) || cap > auth.spendingCapCredits) {
    throw new OAuthError("invalid_request", "spending_cap_credits must be one of the offered caps and cannot exceed your session cap.");
  }
  const timestamp = now();
  const activeGrants = await env.DB.prepare(
    `SELECT COUNT(*) AS count FROM api_keys
      WHERE account_id = ? AND kind = 'oauth' AND revoked_at IS NULL AND expires_at > ?`,
  ).bind(auth.accountId, timestamp).first<Record<string, unknown>>();
  if (Number(activeGrants?.count ?? 0) >= 10) {
    throw new OAuthError("invalid_request", "This account already has 10 active agent grants. Revoke one from the API key access panel before approving another.");
  }
  const grantKeyId = id("key");
  // Backing credential row: random unusable key material, never issued.
  await env.DB.prepare(
    `INSERT INTO api_keys
       (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at, kind)
     VALUES (?, ?, ?, 'oauth', ?, ?, 0, ?, ?, 'oauth')`,
  ).bind(
    grantKeyId, auth.accountId, await tokenHashHex(`ownerz_oauth_grant_${randomToken(32)}`),
    JSON.stringify(granted), cap, timestamp + GRANT_TTL_SECONDS, timestamp,
  ).run();
  const code = `ownerz_code_${randomToken(32)}`;
  await env.DB.prepare(
    `INSERT INTO oauth_authorization_codes
       (code_hash, client_id, account_id, api_key_id, redirect_uri, code_challenge, scopes, resource, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    await tokenHashHex(code), params.client.clientId, auth.accountId, grantKeyId,
    params.redirectUri, params.codeChallenge, JSON.stringify(granted), params.resource,
    timestamp + CODE_TTL_SECONDS, timestamp,
  ).run();
  await recordAuditEvent(env, {
    accountId: auth.accountId,
    actorType: "account",
    eventType: "oauth.grant_created",
    outcome: "completed",
    requestId: request.headers.get("x-request-id") ?? undefined,
    subject: grantKeyId,
    metadata: { grant_id: grantKeyId, kind: "oauth", auth_method: "session", credits: cap },
  }).catch(() => undefined);
  redirect.searchParams.set("code", code);
  if (params.state) redirect.searchParams.set("state", params.state);
  redirect.searchParams.set("iss", origin);
  return redirect.toString();
}

async function issueTokens(
  env: Env,
  input: {
    clientId: string;
    accountId: string;
    apiKeyId: string;
    scopes: string[];
    resource: string;
    familyId: string;
    grantExpiresAt: number;
  },
) {
  const timestamp = now();
  const accessToken = `ownerz_oat_${randomToken(32)}`;
  const refreshToken = `ownerz_ort_${randomToken(32)}`;
  const accessExpires = Math.min(timestamp + ACCESS_TTL_SECONDS, input.grantExpiresAt);
  const refreshExpires = Math.min(timestamp + REFRESH_TTL_SECONDS, input.grantExpiresAt);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO oauth_tokens (id, token_hash, kind, client_id, account_id, api_key_id, family_id, scopes, resource, expires_at, created_at)
       VALUES (?, ?, 'access', ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id("oat"), await tokenHashHex(accessToken), input.clientId, input.accountId, input.apiKeyId,
      input.familyId, JSON.stringify(input.scopes), input.resource, accessExpires, timestamp),
    env.DB.prepare(
      `INSERT INTO oauth_tokens (id, token_hash, kind, client_id, account_id, api_key_id, family_id, scopes, resource, expires_at, created_at)
       VALUES (?, ?, 'refresh', ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id("ort"), await tokenHashHex(refreshToken), input.clientId, input.accountId, input.apiKeyId,
      input.familyId, JSON.stringify(input.scopes), input.resource, refreshExpires, timestamp),
  ]);
  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: Math.max(0, accessExpires - timestamp),
    refresh_token: refreshToken,
    scope: input.scopes.join(" "),
  };
}

async function authenticateClient(
  env: Env,
  request: Request,
  form: URLSearchParams,
): Promise<OAuthClient> {
  let clientId = form.get("client_id") ?? "";
  let secret = form.get("client_secret") ?? "";
  const basic = request.headers.get("authorization") ?? "";
  if (basic.startsWith("Basic ")) {
    try {
      const decoded = atob(basic.slice(6).trim());
      const split = decoded.indexOf(":");
      if (split > 0) {
        clientId = decodeURIComponent(decoded.slice(0, split));
        secret = decodeURIComponent(decoded.slice(split + 1));
      }
    } catch {
      throw new OAuthError("invalid_client", "Malformed client authentication.", 401);
    }
  }
  const client = await resolveClient(env, clientId);
  if (!client) throw new OAuthError("invalid_client", "Unknown client_id.", 401);
  if (client.authMethod !== "none") {
    const presented = secret ? await tokenHashHex(secret) : "";
    if (!client.secretHash || !timingSafeEqual(presented, client.secretHash)) {
      throw new OAuthError("invalid_client", "Client authentication failed.", 401);
    }
  }
  return client;
}

async function pkceMatches(verifier: string, challenge: string): Promise<boolean> {
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return timingSafeEqual(base64Url(new Uint8Array(digest)), challenge);
}

export async function tokenEndpoint(env: Env, request: Request, form: URLSearchParams) {
  const origin = new URL(request.url).origin;
  const grantType = form.get("grant_type") ?? "";
  const client = await authenticateClient(env, request, form);
  if (grantType === "authorization_code") {
    const code = form.get("code") ?? "";
    const row = code
      ? await env.DB.prepare("SELECT * FROM oauth_authorization_codes WHERE code_hash IN (?, ?)")
          .bind(...await tokenHashCandidates(code)).first<Record<string, unknown>>()
      : null;
    if (!row || row.client_id !== client.clientId || Number(row.expires_at) <= now()) {
      throw new OAuthError("invalid_grant", "Authorization code is invalid or expired.");
    }
    if (form.get("redirect_uri") !== row.redirect_uri) {
      throw new OAuthError("invalid_grant", "redirect_uri does not match the authorization request.");
    }
    normalizeResource(form.get("resource"), origin);
    if (!(await pkceMatches(form.get("code_verifier") ?? "", String(row.code_challenge)))) {
      throw new OAuthError("invalid_grant", "PKCE code_verifier does not match code_challenge.");
    }
    // Single use, atomically: a replayed code loses this update.
    const used = await env.DB.prepare(
      "UPDATE oauth_authorization_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL",
    ).bind(now(), String(row.code_hash)).run();
    if (!used.meta.changes) {
      throw new OAuthError("invalid_grant", "Authorization code was already used.");
    }
    const grant = await env.DB.prepare("SELECT expires_at, revoked_at FROM api_keys WHERE id = ?")
      .bind(String(row.api_key_id)).first<Record<string, unknown>>();
    if (!grant || grant.revoked_at) throw new OAuthError("invalid_grant", "Grant was revoked.");
    return issueTokens(env, {
      clientId: client.clientId,
      accountId: String(row.account_id),
      apiKeyId: String(row.api_key_id),
      scopes: JSON.parse(String(row.scopes)) as string[],
      resource: String(row.resource),
      familyId: id("fam"),
      grantExpiresAt: Number(grant.expires_at),
    });
  }
  if (grantType === "refresh_token") {
    const presented = form.get("refresh_token") ?? "";
    const row = presented
      ? await env.DB.prepare("SELECT * FROM oauth_tokens WHERE token_hash IN (?, ?) AND kind = 'refresh'")
          .bind(...await tokenHashCandidates(presented)).first<Record<string, unknown>>()
      : null;
    if (!row || row.client_id !== client.clientId) {
      throw new OAuthError("invalid_grant", "Refresh token is invalid.");
    }
    if (row.revoked_at) {
      // Reuse of a rotated/revoked refresh token: kill the family + grant.
      await revokeFamily(env, String(row.family_id), String(row.api_key_id));
      throw new OAuthError("invalid_grant", "Refresh token reuse detected; the grant was revoked. Reconnect the agent.");
    }
    if (Number(row.expires_at) <= now()) {
      throw new OAuthError("invalid_grant", "Refresh token expired. Reconnect the agent.");
    }
    normalizeResource(form.get("resource"), origin);
    const grant = await env.DB.prepare("SELECT expires_at, revoked_at FROM api_keys WHERE id = ?")
      .bind(String(row.api_key_id)).first<Record<string, unknown>>();
    if (!grant || grant.revoked_at) throw new OAuthError("invalid_grant", "Grant was revoked.");
    // Rotate: the presented refresh token dies with this exchange.
    const rotated = await env.DB.prepare(
      "UPDATE oauth_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL",
    ).bind(now(), String(row.id)).run();
    if (!rotated.meta.changes) {
      await revokeFamily(env, String(row.family_id), String(row.api_key_id));
      throw new OAuthError("invalid_grant", "Refresh token reuse detected; the grant was revoked. Reconnect the agent.");
    }
    return issueTokens(env, {
      clientId: client.clientId,
      accountId: String(row.account_id),
      apiKeyId: String(row.api_key_id),
      scopes: JSON.parse(String(row.scopes)) as string[],
      resource: String(row.resource),
      familyId: String(row.family_id),
      grantExpiresAt: Number(grant.expires_at),
    });
  }
  throw new OAuthError("unsupported_grant_type", "Only authorization_code and refresh_token grants are supported.");
}

async function revokeFamily(env: Env, familyId: string, apiKeyId: string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("UPDATE oauth_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE family_id = ?")
      .bind(now(), familyId),
    env.DB.prepare("UPDATE api_keys SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?")
      .bind(now(), apiKeyId),
  ]);
}

/**
 * RFC 7009 revocation. Confidential clients must authenticate: presenting
 * a token alone never revokes another client's grant. Public clients must
 * name their client_id and it must match the token's client.
 */
export async function revokeEndpoint(env: Env, request: Request, form: URLSearchParams): Promise<void> {
  const token = form.get("token") ?? "";
  if (!token) return;
  const row = await env.DB.prepare("SELECT * FROM oauth_tokens WHERE token_hash IN (?, ?)")
    .bind(...await tokenHashCandidates(token)).first<Record<string, unknown>>();
  if (!row) return;
  const owner = await resolveClient(env, String(row.client_id)).catch(() => null);
  if (owner && owner.authMethod !== "none") {
    // Throws invalid_client when the secret is missing or wrong.
    const client = await authenticateClient(env, request, form);
    if (client.clientId !== String(row.client_id)) return;
  } else {
    const presentedClientId = form.get("client_id") ?? "";
    if (presentedClientId && presentedClientId !== String(row.client_id)) return;
    if (!presentedClientId) {
      throw new OAuthError("invalid_request", "client_id is required to revoke a token.", 400);
    }
  }
  if (row.kind === "refresh") {
    await revokeFamily(env, String(row.family_id), String(row.api_key_id));
  } else {
    await env.DB.prepare("UPDATE oauth_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?")
      .bind(now(), String(row.id)).run();
  }
  await recordAuditEvent(env, {
    accountId: String(row.account_id),
    actorType: "account",
    eventType: "oauth.grant_revoked",
    outcome: "completed",
    requestId: request.headers.get("x-request-id") ?? undefined,
    subject: String(row.api_key_id),
    metadata: { grant_id: String(row.api_key_id), kind: "oauth" },
  }).catch(() => undefined);
}

/** Grants list for the wallet session (never for OAuth/bearer callers). */
export async function listOAuthGrants(env: Env, auth: AuthContext) {
  if (auth.authMethod !== "session") {
    throw new OwnerzError("wallet_session_required", "Agent grants are managed from the connected wallet session on the website.", 403);
  }
  const rows = await env.DB.prepare(
    `SELECT k.id, k.scopes, k.spending_cap_credits, k.spent_credits, k.expires_at, k.revoked_at, k.created_at,
            (SELECT t.client_id FROM oauth_tokens t WHERE t.api_key_id = k.id ORDER BY t.created_at DESC LIMIT 1) AS client_id,
            (SELECT c.client_name FROM oauth_clients c WHERE c.client_id =
              (SELECT t.client_id FROM oauth_tokens t WHERE t.api_key_id = k.id ORDER BY t.created_at DESC LIMIT 1)) AS client_name
       FROM api_keys k
      WHERE k.account_id = ? AND k.kind = 'oauth'
      ORDER BY k.created_at DESC LIMIT 50`,
  ).bind(auth.accountId).all<Record<string, unknown>>();
  const timestamp = now();
  return {
    grants: rows.results.map((row) => ({
      grant_id: String(row.id),
      client_id: row.client_id ? String(row.client_id) : null,
      client_name: row.client_name ? String(row.client_name) : (row.client_id ? String(row.client_id) : "MCP client"),
      scopes: JSON.parse(String(row.scopes)) as string[],
      spending_cap_credits: Number(row.spending_cap_credits),
      spent_credits: Number(row.spent_credits),
      expires_at: Number(row.expires_at),
      created_at: Number(row.created_at),
      status: row.revoked_at ? "revoked" : Number(row.expires_at) <= timestamp ? "expired" : "active",
    })),
  };
}

export async function revokeOAuthGrant(env: Env, auth: AuthContext, grantId: string, requestId?: string) {
  if (auth.authMethod !== "session") {
    throw new OwnerzError("wallet_session_required", "Agent grants are managed from the connected wallet session on the website.", 403);
  }
  const row = await env.DB.prepare(
    "SELECT id, revoked_at FROM api_keys WHERE id = ? AND account_id = ? AND kind = 'oauth'",
  ).bind(grantId, auth.accountId).first<Record<string, unknown>>();
  if (!row) throw new OwnerzError("grant_not_found", "Agent grant not found", 404);
  if (row.revoked_at) return { grant_id: grantId, status: "already_revoked" };
  await env.DB.batch([
    env.DB.prepare("UPDATE oauth_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE api_key_id = ?").bind(now(), grantId),
    env.DB.prepare("UPDATE oauth_authorization_codes SET used_at = COALESCE(used_at, ?) WHERE api_key_id = ?").bind(now(), grantId),
    env.DB.prepare("UPDATE api_keys SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?").bind(now(), grantId),
  ]);
  await recordAuditEvent(env, {
    accountId: auth.accountId,
    actorType: "account",
    eventType: "oauth.grant_revoked",
    outcome: "completed",
    requestId,
    subject: grantId,
    metadata: { grant_id: grantId, kind: "oauth", auth_method: "session" },
  }).catch(() => undefined);
  return { grant_id: grantId, status: "revoked" };
}

/** Bearer access-token authentication for /mcp and /api/*. */
export async function authenticateOAuthToken(env: Env, token: string, expectedResource?: string): Promise<AuthContext | null> {
  if (!token.startsWith("ownerz_oat_")) return null;
  const row = await env.DB.prepare(
    `SELECT t.account_id, t.api_key_id, t.client_id, t.scopes, t.resource, t.expires_at AS token_expires_at,
            t.revoked_at AS token_revoked_at, k.spending_cap_credits, k.expires_at AS key_expires_at,
            k.revoked_at AS key_revoked_at, a.wallet_address, a.deleted_at
       FROM oauth_tokens t
       JOIN api_keys k ON k.id = t.api_key_id
       JOIN accounts a ON a.id = t.account_id
      WHERE t.token_hash IN (?, ?) AND t.kind = 'access'`,
  ).bind(...await tokenHashCandidates(token)).first<Record<string, unknown>>().catch(() => null);
  if (
    !row || row.deleted_at || row.token_revoked_at || row.key_revoked_at ||
    Number(row.token_expires_at) <= now() || Number(row.key_expires_at) <= now() ||
    (expectedResource !== undefined && String(row.resource) !== expectedResource)
  ) return null;
  return {
    accountId: String(row.account_id),
    apiKeyId: String(row.api_key_id),
    walletAddress: String(row.wallet_address),
    scopes: JSON.parse(String(row.scopes)) as string[],
    spendingCapCredits: Number(row.spending_cap_credits),
    authMethod: "oauth",
    apiKeyKind: "oauth",
    oauthClientId: String(row.client_id),
  };
}

export async function cleanupOAuth(env: Env): Promise<void> {
  const timestamp = now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM oauth_authorization_codes WHERE expires_at < ?").bind(timestamp - 86400),
    env.DB.prepare("DELETE FROM oauth_tokens WHERE expires_at < ?").bind(timestamp - 7 * 86400),
    // Orphaned grants (consent given, code never exchanged, no jobs/tokens).
    env.DB.prepare(
      `DELETE FROM api_keys WHERE kind = 'oauth' AND (revoked_at IS NOT NULL OR expires_at < ?)
        AND id NOT IN (SELECT api_key_id FROM jobs)
        AND id NOT IN (SELECT api_key_id FROM oauth_tokens)
        AND id NOT IN (SELECT api_key_id FROM oauth_authorization_codes)`,
    ).bind(timestamp),
  ]).catch(() => undefined);
}
