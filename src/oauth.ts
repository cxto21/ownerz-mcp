import { base64Url, randomToken, sha256Hex, sha512Hex, timingSafeEqual, tokenHashCandidates, tokenHashHex } from "./crypto";
import { recordAuditEvent } from "./security";
import { authenticateSession, sessionTokenFromRequest, STEP_UP_WINDOW_SECONDS } from "./session";
import { siteHeadHtml } from "./site-meta";
import { NAVBAR_CSS, footerHtml, navbarHtml } from "./navbar";
import { OwnerzError, type AuthContext, type Env } from "./types";
import { authNetwork, credentialNetwork, NETWORKS, type Network } from "./network";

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
// Bounded inputs (fail closed before any DB lookup or hashing). Issued
// codes/tokens/secrets are ~55 chars; the caps leave generous headroom
// for client-chosen values (state, redirect URIs, CIMD URLs) only.
const MAX_CLIENT_ID_LENGTH = 512;
const MAX_REDIRECT_URI_LENGTH = 2048;
const MAX_STATE_LENGTH = 2048;
const MAX_SCOPE_LENGTH = 256;
const MAX_CODE_LENGTH = 256;
const MAX_TOKEN_LENGTH = 256;
const MAX_CLIENT_SECRET_LENGTH = 256;
const MAX_CIMD_BYTES = 65_536;
const MAX_CIMD_REDIRECTS = 3;
const SUPPORTED_GRANT_TYPES = ["authorization_code", "refresh_token"] as const;
const SUPPORTED_AUTH_METHODS = ["none", "client_secret_post", "client_secret_basic"] as const;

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
  /** Registered scopes; null = client registered no scope restriction. */
  scopes: string[] | null;
  authMethod: string;
  secretHash: string | null;
  registrationType: "dcr" | "cimd";
}

/**
 * Parse a registered scope string. Absent/empty means no restriction
 * (null); a non-empty value is intersected with the supported scopes,
 * so an unknown-only registration yields [] (nothing may be granted).
 */
function parseRegisteredScopes(raw: unknown): string[] | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  if (raw.length > MAX_SCOPE_LENGTH) return [];
  const scopes = [...new Set(raw.split(/\s+/).filter(Boolean))];
  return scopes.filter((scope) => (OAUTH_SCOPES as readonly string[]).includes(scope));
}

function scopesWithinRegistered(scopes: string[], registered: string[] | null): boolean {
  return registered === null || scopes.every((scope) => registered.includes(scope));
}

/** Stored grant scopes must parse and stay within the supported set. */
function parseStoredScopes(raw: unknown): string[] | null {
  try {
    const parsed = JSON.parse(String(raw)) as unknown;
    if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string")) return null;
    const scopes = [...new Set(parsed as string[])];
    if (!scopes.length) return null;
    if (scopes.some((scope) => !(OAUTH_SCOPES as readonly string[]).includes(scope))) return null;
    return scopes;
  } catch {
    return null;
  }
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export function validateRedirectUri(uri: string): boolean {
  if (!uri || uri.length > MAX_REDIRECT_URI_LENGTH) return false;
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
  if (!presented || presented.length > MAX_REDIRECT_URI_LENGTH) return false;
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
  if (Array.isArray(body.redirect_uris) && body.redirect_uris.length > 10) {
    throw new OAuthError("invalid_redirect_uri", "redirect_uris must be 1-10 https URIs (http only on loopback), without fragments.");
  }
  const redirectUris = parseStringArray(body.redirect_uris);
  if (!redirectUris.length || redirectUris.some((uri) => !validateRedirectUri(uri))) {
    throw new OAuthError("invalid_redirect_uri", "redirect_uris must be 1-10 https URIs (http only on loopback), without fragments.");
  }
  if ((Array.isArray(body.grant_types) && body.grant_types.length > 8) ||
      (Array.isArray(body.response_types) && body.response_types.length > 8)) {
    throw new OAuthError("invalid_client_metadata", "grant_types and response_types must be short arrays.");
  }
  const grantTypes = [...new Set(parseStringArray(body.grant_types))];
  const grants = grantTypes.length ? grantTypes : ["authorization_code", "refresh_token"];
  if (grants.some((grant) => !(SUPPORTED_GRANT_TYPES as readonly string[]).includes(grant)) || !grants.includes("authorization_code")) {
    throw new OAuthError("invalid_client_metadata", "Only authorization_code (and refresh_token) grants are supported.");
  }
  const responseTypes = parseStringArray(body.response_types);
  if (responseTypes.length && responseTypes.some((type) => type !== "code")) {
    throw new OAuthError("invalid_client_metadata", "Only response_type=code is supported.");
  }
  if (body.token_endpoint_auth_method != null && typeof body.token_endpoint_auth_method !== "string") {
    throw new OAuthError("invalid_client_metadata", "token_endpoint_auth_method must be none, client_secret_post or client_secret_basic.");
  }
  const authMethod = typeof body.token_endpoint_auth_method === "string"
    ? body.token_endpoint_auth_method
    : "none";
  if (!(SUPPORTED_AUTH_METHODS as readonly string[]).includes(authMethod)) {
    throw new OAuthError("invalid_client_metadata", "token_endpoint_auth_method must be none, client_secret_post or client_secret_basic.");
  }
  if (body.scope != null && typeof body.scope !== "string") {
    throw new OAuthError("invalid_client_metadata", `scope must be a subset of: ${OAUTH_SCOPES.join(" ")}`);
  }
  const rawScope = typeof body.scope === "string" ? body.scope : null;
  if (rawScope && rawScope.length > MAX_SCOPE_LENGTH) {
    throw new OAuthError("invalid_client_metadata", `scope must be a subset of: ${OAUTH_SCOPES.join(" ")}`);
  }
  const registeredScopes = rawScope ? [...new Set(rawScope.split(/\s+/).filter(Boolean))] : [];
  if (registeredScopes.some((item) => !(OAUTH_SCOPES as readonly string[]).includes(item))) {
    throw new OAuthError("invalid_client_metadata", `scope must be a subset of: ${OAUTH_SCOPES.join(" ")}`);
  }
  // Empty scope registers no restriction (stored as NULL), never "none".
  const scope = registeredScopes.length ? registeredScopes.join(" ") : null;
  const clientId = `ownerz_client_${randomToken(24)}`;
  const clientSecret = authMethod === "none" ? null : randomToken(32);
  const clientName = typeof body.client_name === "string" && body.client_name.slice(0, 1024).trim()
    ? body.client_name.slice(0, 1024).trim().slice(0, 120)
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
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (LOOPBACK_HOSTS.has(host) || host === "localhost" || host.endsWith(".localhost") ||
      host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".home.arpa")) return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const [a, b, c] = host.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 ||
      (a === 100 && b >= 64 && b <= 127) || // CGNAT shared address space
      (a === 169 && b === 254) || // link-local / cloud metadata
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 0 && (c === 0 || c === 2)) || // IETF special / TEST-NET-1
      (a === 192 && b === 88 && c === 99) || // 6to4 relay (deprecated)
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) || // benchmarking
      (a === 198 && b === 51 && c === 100) || // TEST-NET-2
      (a === 203 && b === 0 && c === 113) || // TEST-NET-3
      a >= 224; // multicast + reserved
  }
  // Any IPv6 literal: fail closed (loopback, ULA, link-local and
  // v4-mapped forms are all covered by refusing the literal outright).
  return host.includes(":");
}

function isSafeCimdUrl(url: URL): boolean {
  return url.protocol === "https:" && !url.username && !url.password && !url.hash &&
    url.href.length <= MAX_CLIENT_ID_LENGTH && !isPrivateHost(url.hostname);
}

/**
 * Fetch a CIMD document with SSRF bounds: redirects are followed
 * manually (max hops) and every hop is revalidated as a public https
 * URL, and the body is streamed under a hard byte cap instead of
 * being buffered whole and truncated. Note: a public hostname that
 * resolves to a private address (DNS rebinding) cannot be detected
 * from a Worker fetch; the platform resolver is the remaining guard.
 */
async function fetchCimdDocument(clientId: string): Promise<Record<string, unknown> | null> {
  let current: URL;
  try {
    current = new URL(clientId);
  } catch {
    return null;
  }
  const deadline = Date.now() + 5000;
  for (let hop = 0; hop <= MAX_CIMD_REDIRECTS; hop++) {
    if (!isSafeCimdUrl(current)) return null;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return null;
    let response: Response;
    try {
      response = await fetch(current.href, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(remaining),
        redirect: "manual",
      });
    } catch {
      return null;
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => undefined);
      if (!location || hop === MAX_CIMD_REDIRECTS) return null;
      try {
        current = new URL(location, current);
      } catch {
        return null;
      }
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > MAX_CIMD_BYTES) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    let text: string;
    if (response.body) {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let total = 0;
      text = "";
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > MAX_CIMD_BYTES) {
            await reader.cancel().catch(() => undefined);
            return null;
          }
          text += decoder.decode(value, { stream: true });
        }
        text += decoder.decode();
      } catch {
        return null;
      }
    } else {
      // No stream available (test doubles); still enforce the cap.
      text = await response.text().catch(() => "");
      if (new TextEncoder().encode(text).byteLength > MAX_CIMD_BYTES) return null;
    }
    try {
      const doc = JSON.parse(text) as unknown;
      return doc && typeof doc === "object" && !Array.isArray(doc)
        ? doc as Record<string, unknown>
        : null;
    } catch {
      return null;
    }
  }
  return null;
}

/** Client ID Metadata Document: the client_id is an https URL serving JSON. */
async function resolveCimdClient(env: Env, clientId: string): Promise<OAuthClient | null> {
  let url: URL;
  try {
    url = new URL(clientId);
  } catch {
    return null;
  }
  if (!isSafeCimdUrl(url)) return null;
  const cacheKey = `oauth:cimd:${await sha512Hex(clientId)}`;
  const cached = await env.KV.get(cacheKey).catch(() => null);
  let doc: Record<string, unknown> | null = null;
  if (cached && cached.length <= MAX_CIMD_BYTES) {
    try {
      const parsed = JSON.parse(cached) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        doc = parsed as Record<string, unknown>;
      }
    } catch {
      doc = null; // corrupt cache entry: refetch instead of failing open/500
    }
  }
  const fromCache = doc !== null;
  if (!doc) doc = await fetchCimdDocument(clientId);
  if (!doc || doc.client_id !== clientId) return null;
  if ((Array.isArray(doc.redirect_uris) && doc.redirect_uris.length > 10) ||
      (Array.isArray(doc.grant_types) && doc.grant_types.length > 8) ||
      (Array.isArray(doc.response_types) && doc.response_types.length > 8)) return null;
  const redirectUris = parseStringArray(doc.redirect_uris).filter(validateRedirectUri);
  if (!redirectUris.length) return null;
  const authMethod = typeof doc.token_endpoint_auth_method === "string"
    ? doc.token_endpoint_auth_method
    : "none";
  if (authMethod !== "none") return null; // private_key_jwt etc. not supported yet
  const responseTypes = parseStringArray(doc.response_types);
  if (responseTypes.length && !responseTypes.includes("code")) return null;
  // Intersect with supported grants (a CIMD doc may list grants for
  // other servers); authorization_code must survive the intersection.
  const declaredGrants = parseStringArray(doc.grant_types);
  const grantTypes = declaredGrants.length
    ? [...new Set(declaredGrants.filter((grant) => (SUPPORTED_GRANT_TYPES as readonly string[]).includes(grant)))]
    : ["authorization_code", "refresh_token"];
  if (!grantTypes.includes("authorization_code")) return null;
  if (doc.scope != null && typeof doc.scope !== "string") return null;
  const client: OAuthClient = {
    clientId,
    clientName: typeof doc.client_name === "string" && doc.client_name.slice(0, 1024).trim()
      ? doc.client_name.slice(0, 1024).trim().slice(0, 120)
      : url.hostname,
    redirectUris,
    grantTypes,
    scopes: parseRegisteredScopes(doc.scope),
    authMethod,
    secretHash: null,
    registrationType: "cimd",
  };
  // Cache only documents that passed validation, so a bad document
  // cannot pin a client to a broken state for the cache TTL.
  if (!fromCache) {
    await env.KV.put(cacheKey, JSON.stringify(doc), { expirationTtl: 3600 }).catch(() => undefined);
  }
  return client;
}

export async function resolveClient(env: Env, clientId: string): Promise<OAuthClient | null> {
  if (!clientId || clientId.length > MAX_CLIENT_ID_LENGTH) return null;
  if (clientId.startsWith("https://")) return resolveCimdClient(env, clientId);
  const row = await env.DB.prepare("SELECT * FROM oauth_clients WHERE client_id = ?")
    .bind(clientId).first<Record<string, unknown>>().catch(() => null);
  if (!row) return null;
  const authMethod = String(row.token_endpoint_auth_method ?? "none");
  if (!(SUPPORTED_AUTH_METHODS as readonly string[]).includes(authMethod)) return null;
  let redirectUris: string[];
  let grantTypes: string[];
  try {
    redirectUris = parseStringArray(JSON.parse(String(row.redirect_uris))).filter(validateRedirectUri);
    grantTypes = [...new Set(parseStringArray(JSON.parse(String(row.grant_types)))
      .filter((grant) => (SUPPORTED_GRANT_TYPES as readonly string[]).includes(grant)))];
  } catch {
    return null; // corrupt registration row: fail closed, never 500
  }
  if (!redirectUris.length || redirectUris.length > 10) return null;
  return {
    clientId,
    clientName: String(row.client_name ?? "MCP client").slice(0, 120),
    redirectUris,
    grantTypes,
    scopes: parseRegisteredScopes(row.scope),
    authMethod,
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

function parseScopes(raw: string | null, registered: string[] | null): string[] {
  if (raw && raw.length > MAX_SCOPE_LENGTH) {
    throw new OAuthError("invalid_scope", `scope must be a subset of: ${OAUTH_SCOPES.join(" ")}`);
  }
  const scopes = raw ? [...new Set(raw.split(/\s+/).filter(Boolean))] : [];
  if (!scopes.length) {
    if (registered === null) return [...OAUTH_DEFAULT_SCOPES];
    // Defaults must not exceed the registered scopes; if none of the
    // defaults were registered, fall back to the registered set itself
    // (the owner still consents per scope). [] registered = no grant.
    const defaults = OAUTH_DEFAULT_SCOPES.filter((scope) => registered.includes(scope));
    const fallback = defaults.length ? defaults : registered;
    if (!fallback.length) {
      throw new OAuthError("invalid_scope", "This client registered no scopes that can be granted.");
    }
    return [...fallback];
  }
  if (scopes.some((scope) => !(OAUTH_SCOPES as readonly string[]).includes(scope))) {
    throw new OAuthError("invalid_scope", `scope must be a subset of: ${OAUTH_SCOPES.join(" ")}`);
  }
  if (!scopesWithinRegistered(scopes, registered)) {
    throw new OAuthError("invalid_scope", "scope exceeds the scopes this client registered.");
  }
  return scopes;
}

/**
 * Token-endpoint scope handling: a presented scope may only narrow the
 * granted scopes (RFC 6749 §6) and must stay within the registered
 * scopes; the stored grant itself is rechecked against registration.
 */
function narrowTokenScopes(
  raw: string | null,
  granted: string[],
  registered: string[] | null,
): string[] {
  if (!scopesWithinRegistered(granted, registered)) {
    throw new OAuthError("invalid_scope", "Granted scopes exceed the scopes this client registered. Reconnect the agent.");
  }
  if (!raw || !raw.trim()) return granted;
  if (raw.length > MAX_SCOPE_LENGTH) {
    throw new OAuthError("invalid_scope", `scope must be a subset of: ${OAUTH_SCOPES.join(" ")}`);
  }
  const requested = [...new Set(raw.split(/\s+/).filter(Boolean))];
  if (!requested.length || requested.some((scope) => !granted.includes(scope))) {
    throw new OAuthError("invalid_scope", "scope must be a subset of the granted scopes.");
  }
  return requested;
}

function normalizeResource(raw: string | null, origin: string): string {
  const expected = oauthResource(origin);
  if (!raw) return expected;
  if (raw.length > MAX_CLIENT_ID_LENGTH) {
    throw new OAuthError("invalid_target", `resource must be ${expected}`);
  }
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
  // Past this point the redirect URI is trusted, so later errors may
  // be redirected back to the client by the caller.
  if (!client.grantTypes.includes("authorization_code")) {
    throw new OAuthError("unauthorized_client", "This client did not register the authorization_code grant.");
  }
  const state = params.get("state");
  if (state && state.length > MAX_STATE_LENGTH) {
    throw new OAuthError("invalid_request", "state is too long.", 400);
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
    scopes: parseScopes(params.get("scope"), client.scopes),
    resource: normalizeResource(params.get("resource"), origin),
    state,
    codeChallenge,
  };
}

export function authorizeErrorRedirect(params: URLSearchParams, origin: string, error: OAuthError): string | null {
  const redirectUri = params.get("redirect_uri") ?? "";
  // Only redirect errors for requests whose client + redirect URI were
  // already validated by validateAuthorize reaching a later check; the
  // caller decides. This helper just builds the URL.
  // Defense in depth: never build an error redirect to a URI that is
  // not itself a valid (https / loopback http) redirect URI.
  if (!validateRedirectUri(redirectUri)) return null;
  try {
    const url = new URL(redirectUri);
    url.searchParams.set("error", error.error);
    url.searchParams.set("error_description", error.description);
    const state = params.get("state");
    if (state && state.length <= MAX_STATE_LENGTH) url.searchParams.set("state", state);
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
<html lang="en"><head>${siteHeadHtml({ origin, path: "/oauth/authorize", page: title, noindex: true })}
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Orbitron:wght@600;800&family=Inter:wght@400;600&family=IBM+Plex+Mono:wght@400;600&display=swap" rel="stylesheet">
<style>:root{color-scheme:dark;--ink:#eef3ff;--muted:#d2ddf7;--line:rgba(112,145,255,.35);--accent:#99b0ff}
*{box-sizing:border-box}html,body{overflow-x:clip}body{margin:0;font-family:Inter,ui-sans-serif,system-ui,sans-serif;color:var(--ink);background:linear-gradient(90deg,rgba(3,5,20,.66) 0%,rgba(5,10,42,.34) 46%,rgba(5,7,22,.05) 100%),linear-gradient(180deg,rgba(5,7,22,.04),rgba(5,7,22,.55) 82%,rgba(2,4,10,.78)),url("/assets/ownerz_cosmic_background.png?v=0.32.25") center top/cover fixed no-repeat #02040a;min-height:100vh}
main{max-width:1040px;margin:auto;padding:28px 20px 64px}
.panel{max-width:620px;margin:36px auto;padding:26px;border:1px solid var(--line);border-radius:2px;background:linear-gradient(145deg,rgba(5,8,18,.62),rgba(2,4,10,.55));backdrop-filter:blur(16px)}
h1{font-family:Orbitron,Inter,sans-serif;text-transform:uppercase;font-size:24px;margin:0 0 12px}
p,li{color:var(--muted);line-height:1.55}.tag{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.3em;text-transform:uppercase;color:var(--accent)}
label.scope{display:flex;gap:10px;align-items:flex-start;padding:10px 0;border-top:1px solid rgba(112,145,255,.18);color:var(--ink)}
select{width:100%;min-height:48px;font-size:16px;background:rgba(4,7,26,.7);color:var(--ink);border:1px solid var(--line);border-radius:2px;padding:10px 14px}
.actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:20px}
button{font-family:"IBM Plex Mono",monospace;text-transform:uppercase;letter-spacing:.14em;font-size:12px;background:#eef3ff;color:#050812;border:0;border-radius:2px;padding:14px 22px;font-weight:700;cursor:pointer;min-height:48px}
button.secondary{background:transparent;color:var(--ink);border:1px solid var(--line)}
a{color:var(--accent)}code{overflow-wrap:anywhere}
${NAVBAR_CSS}</style></head>
<body><main>${navbarHtml("/developers")}<section class="panel">${body}</section>${footerHtml()}</main></body></html>`;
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
      <p>New here? Signing creates your account with 100 welcome credits; claim the 25-credit trial on the home page too (100 welcome + 25 trial = 125 initial credits).</p>`);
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
  const grantable = OAUTH_SCOPES.filter((scope) =>
    auth.scopes.includes(scope) && scopesWithinRegistered([scope], params.client.scopes));
  const scopeBoxes = grantable.map((scope) => `
      <label class="scope"><input type="checkbox" name="granted_scope" value="${scope}" ${params.scopes.includes(scope) && (OAUTH_DEFAULT_SCOPES as readonly string[]).includes(scope) ? "checked" : ""}>
      <span><code>${scope}</code><br>${escapeHtml(OAUTH_SCOPE_LABELS[scope])}</span></label>`).join("");
  const capChoices = OAUTH_CAP_CHOICES.filter((cap) => cap <= auth.spendingCapCredits);
  const defaultCap = capChoices.includes(1000) ? 1000 : capChoices[capChoices.length - 1];
  const capOptions = capChoices.map((cap) =>
    `<option value="${cap}" ${cap === defaultCap ? "selected" : ""}>${cap.toLocaleString("en-US")} credits (~$${(cap / 100).toFixed(2)} reference)</option>`).join("");
  return oauthPage(origin, "Connect agent", `
    <p class="tag">// OAuth 2.1 · MCP</p>
    <h1>Connect ${clientName}</h1>
    <p>Network: <strong>${escapeHtml(NETWORKS[authNetwork(auth)].label)}</strong>
    (<code>${escapeHtml(authNetwork(auth))}</code>). This grant can only spend
    ${escapeHtml(authNetwork(auth))} credits, up to the spending cap you choose
    below; it cannot spend credits on any other network. Mainnet is not enabled.</p>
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
  const presentedCsrf = String(form.get("csrf") ?? "");
  if (presentedCsrf.length !== 64 || !timingSafeEqual(presentedCsrf, await consentCsrf(request, params))) {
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
  const presentedScopes = form.getAll("granted_scope");
  if (presentedScopes.length > OAUTH_SCOPES.length ||
      presentedScopes.some((scope) => scope.length > MAX_SCOPE_LENGTH)) {
    throw new OAuthError("invalid_scope", "Approve at least one scope, or deny the request.");
  }
  const granted = [...new Set(presentedScopes)]
    .filter((scope) => params.scopes.includes(scope));
  if (!scopesWithinRegistered(granted, params.client.scopes)) {
    throw new OAuthError("invalid_scope", "A grant cannot carry scopes this client did not register.");
  }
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
       (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at, kind, network)
     VALUES (?, ?, ?, 'oauth', ?, ?, 0, ?, ?, 'oauth', ?)`,
  ).bind(
    grantKeyId, auth.accountId, await tokenHashHex(`ownerz_oauth_grant_${randomToken(32)}`),
    JSON.stringify(granted), cap, timestamp + GRANT_TTL_SECONDS, timestamp, authNetwork(auth),
  ).run();
  const code = `ownerz_code_${randomToken(32)}`;
  await env.DB.prepare(
    `INSERT INTO oauth_authorization_codes
       (code_hash, client_id, account_id, api_key_id, redirect_uri, code_challenge, scopes, resource, expires_at, created_at, network)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    await tokenHashHex(code), params.client.clientId, auth.accountId, grantKeyId,
    params.redirectUri, params.codeChallenge, JSON.stringify(granted), params.resource,
    timestamp + CODE_TTL_SECONDS, timestamp, authNetwork(auth),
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
    /** Inherited from the backing grant key; refresh preserves it. */
    network: Network;
    /** Only clients that registered refresh_token receive one. */
    includeRefresh: boolean;
  },
) {
  const timestamp = now();
  const accessToken = `ownerz_oat_${randomToken(32)}`;
  const refreshToken = `ownerz_ort_${randomToken(32)}`;
  const accessExpires = Math.min(timestamp + ACCESS_TTL_SECONDS, input.grantExpiresAt);
  const refreshExpires = Math.min(timestamp + REFRESH_TTL_SECONDS, input.grantExpiresAt);
  const statements = [
    env.DB.prepare(
      `INSERT INTO oauth_tokens (id, token_hash, kind, client_id, account_id, api_key_id, family_id, scopes, resource, expires_at, created_at, network)
       VALUES (?, ?, 'access', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id("oat"), await tokenHashHex(accessToken), input.clientId, input.accountId, input.apiKeyId,
      input.familyId, JSON.stringify(input.scopes), input.resource, accessExpires, timestamp, input.network),
  ];
  if (input.includeRefresh) {
    statements.push(env.DB.prepare(
      `INSERT INTO oauth_tokens (id, token_hash, kind, client_id, account_id, api_key_id, family_id, scopes, resource, expires_at, created_at, network)
       VALUES (?, ?, 'refresh', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id("ort"), await tokenHashHex(refreshToken), input.clientId, input.accountId, input.apiKeyId,
      input.familyId, JSON.stringify(input.scopes), input.resource, refreshExpires, timestamp, input.network));
  }
  await env.DB.batch(statements);
  // refresh_token is absent at runtime when the client did not
  // register the refresh_token grant; the cast keeps the historical
  // return shape for callers that registered it.
  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: Math.max(0, accessExpires - timestamp),
    ...(input.includeRefresh ? { refresh_token: refreshToken } : {}),
    scope: input.scopes.join(" "),
  } as {
    access_token: string;
    token_type: string;
    expires_in: number;
    refresh_token: string;
    scope: string;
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
    // One authentication method only (RFC 6749 §2.3): a Basic header
    // combined with a different form client_id or a form secret is
    // ambiguous and fails closed. Repeating the same client_id in the
    // form is tolerated for client compatibility.
    if (basic.length > 2048 || secret) {
      throw new OAuthError("invalid_client", "Malformed client authentication.", 401);
    }
    try {
      const decoded = atob(basic.slice(6).trim());
      const split = decoded.indexOf(":");
      if (split <= 0) throw new Error("malformed");
      const basicClientId = decodeURIComponent(decoded.slice(0, split));
      if (clientId && clientId !== basicClientId) {
        throw new OAuthError("invalid_client", "Malformed client authentication.", 401);
      }
      clientId = basicClientId;
      secret = decodeURIComponent(decoded.slice(split + 1));
    } catch (error) {
      if (error instanceof OAuthError) throw error;
      throw new OAuthError("invalid_client", "Malformed client authentication.", 401);
    }
  }
  if (secret.length > MAX_CLIENT_SECRET_LENGTH) {
    throw new OAuthError("invalid_client", "Client authentication failed.", 401);
  }
  const client = await resolveClient(env, clientId);
  if (!client) throw new OAuthError("invalid_client", "Unknown client_id.", 401);
  if (client.authMethod !== "none") {
    // Always hash (even an empty secret) so the comparison is over
    // equal-length digests with a constant-time compare.
    const presented = await tokenHashHex(secret);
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
  if (!(SUPPORTED_GRANT_TYPES as readonly string[]).includes(grantType)) {
    throw new OAuthError("unsupported_grant_type", "Only authorization_code and refresh_token grants are supported.");
  }
  // Registered-grant enforcement, before any code/token is consumed,
  // so a misconfigured attempt does not burn the credential.
  if (!client.grantTypes.includes(grantType)) {
    throw new OAuthError("unauthorized_client", `This client did not register the ${grantType} grant.`);
  }
  if (grantType === "authorization_code") {
    const code = form.get("code") ?? "";
    const row = code && code.length <= MAX_CODE_LENGTH
      ? await env.DB.prepare("SELECT * FROM oauth_authorization_codes WHERE code_hash IN (?, ?)")
          .bind(...await tokenHashCandidates(code)).first<Record<string, unknown>>()
      : null;
    if (!row || row.client_id !== client.clientId || Number(row.expires_at) <= now()) {
      throw new OAuthError("invalid_grant", "Authorization code is invalid or expired.");
    }
    const presentedRedirect = form.get("redirect_uri") ?? "";
    if (presentedRedirect.length > MAX_REDIRECT_URI_LENGTH || presentedRedirect !== row.redirect_uri) {
      throw new OAuthError("invalid_grant", "redirect_uri does not match the authorization request.");
    }
    normalizeResource(form.get("resource"), origin);
    if (!(await pkceMatches(form.get("code_verifier") ?? "", String(row.code_challenge)))) {
      throw new OAuthError("invalid_grant", "PKCE code_verifier does not match code_challenge.");
    }
    const grantedScopes = parseStoredScopes(row.scopes);
    if (!grantedScopes) throw new OAuthError("invalid_grant", "Authorization code is invalid or expired.");
    const scopes = narrowTokenScopes(form.get("scope"), grantedScopes, client.scopes);
    // Single use, atomically: a replayed code loses this update.
    const used = await env.DB.prepare(
      "UPDATE oauth_authorization_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL",
    ).bind(now(), String(row.code_hash)).run();
    if (!used.meta.changes) {
      throw new OAuthError("invalid_grant", "Authorization code was already used.");
    }
    const grant = await env.DB.prepare("SELECT expires_at, revoked_at, network FROM api_keys WHERE id = ?")
      .bind(String(row.api_key_id)).first<Record<string, unknown>>();
    if (!grant || grant.revoked_at) throw new OAuthError("invalid_grant", "Grant was revoked.");
    const grantNetwork = credentialNetwork(grant.network ?? "starknet-sepolia");
    const codeNetwork = credentialNetwork(row.network ?? "starknet-sepolia");
    if (!grantNetwork || !codeNetwork || grantNetwork !== codeNetwork) {
      throw new OAuthError("invalid_grant", "Grant network mismatch. Reconnect the agent.");
    }
    return issueTokens(env, {
      clientId: client.clientId,
      accountId: String(row.account_id),
      apiKeyId: String(row.api_key_id),
      scopes,
      resource: String(row.resource),
      familyId: id("fam"),
      grantExpiresAt: Number(grant.expires_at),
      network: grantNetwork,
      includeRefresh: client.grantTypes.includes("refresh_token"),
    });
  }
  if (grantType === "refresh_token") {
    const presented = form.get("refresh_token") ?? "";
    const row = presented && presented.length <= MAX_TOKEN_LENGTH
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
    const grantedScopes = parseStoredScopes(row.scopes);
    if (!grantedScopes) throw new OAuthError("invalid_grant", "Refresh token is invalid.");
    // Scope may only narrow, and is validated before rotation so a
    // rejected request neither burns nor revokes the refresh token.
    const scopes = narrowTokenScopes(form.get("scope"), grantedScopes, client.scopes);
    const grant = await env.DB.prepare("SELECT expires_at, revoked_at, network FROM api_keys WHERE id = ?")
      .bind(String(row.api_key_id)).first<Record<string, unknown>>();
    if (!grant || grant.revoked_at) throw new OAuthError("invalid_grant", "Grant was revoked.");
    // Refresh rotation preserves the grant network exactly; a token row
    // that disagrees with its backing grant fails closed.
    const grantNetwork = credentialNetwork(grant.network ?? "starknet-sepolia");
    const tokenNetwork = credentialNetwork(row.network ?? "starknet-sepolia");
    if (!grantNetwork || !tokenNetwork || grantNetwork !== tokenNetwork) {
      throw new OAuthError("invalid_grant", "Grant network mismatch. Reconnect the agent.");
    }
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
      scopes,
      resource: String(row.resource),
      familyId: String(row.family_id),
      grantExpiresAt: Number(grant.expires_at),
      network: grantNetwork,
      includeRefresh: true,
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
  if (!token || token.length > MAX_TOKEN_LENGTH) return;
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
    `SELECT k.id, k.scopes, k.spending_cap_credits, k.spent_credits, k.expires_at, k.revoked_at, k.created_at, k.network,
            (SELECT t.client_id FROM oauth_tokens t WHERE t.api_key_id = k.id ORDER BY t.created_at DESC LIMIT 1) AS client_id,
            (SELECT c.client_name FROM oauth_clients c WHERE c.client_id =
              (SELECT t.client_id FROM oauth_tokens t WHERE t.api_key_id = k.id ORDER BY t.created_at DESC LIMIT 1)) AS client_name
       FROM api_keys k
      WHERE k.account_id = ? AND k.kind = 'oauth' AND k.network = ?
      ORDER BY k.created_at DESC LIMIT 50`,
  ).bind(auth.accountId, authNetwork(auth)).all<Record<string, unknown>>();
  const timestamp = now();
  return {
    grants: rows.results.map((row) => ({
      grant_id: String(row.id),
      network: credentialNetwork(row.network) ?? authNetwork(auth),
      client_id: row.client_id ? String(row.client_id) : null,
      client_name: row.client_name ? String(row.client_name) : (row.client_id ? String(row.client_id) : "MCP client"),
      scopes: parseStoredScopes(row.scopes) ?? [],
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
  if (!grantId || grantId.length > 128) throw new OwnerzError("grant_not_found", "Agent grant not found", 404);
  const row = await env.DB.prepare(
    "SELECT id, revoked_at FROM api_keys WHERE id = ? AND account_id = ? AND kind = 'oauth' AND network = ?",
  ).bind(grantId, auth.accountId, authNetwork(auth)).first<Record<string, unknown>>();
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
  if (!token.startsWith("ownerz_oat_") || token.length > MAX_TOKEN_LENGTH) return null;
  const row = await env.DB.prepare(
    `SELECT t.account_id, t.api_key_id, t.client_id, t.scopes, t.resource, t.network AS token_network, t.expires_at AS token_expires_at,
            t.revoked_at AS token_revoked_at, k.spending_cap_credits, k.network AS key_network, k.expires_at AS key_expires_at,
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
  const scopes = parseStoredScopes(row.scopes);
  if (!scopes) return null;
  const network = credentialNetwork(row.token_network ?? "starknet-sepolia");
  const keyNetwork = credentialNetwork(row.key_network ?? "starknet-sepolia");
  if (!network || !keyNetwork || network !== keyNetwork) return null;
  return {
    accountId: String(row.account_id),
    apiKeyId: String(row.api_key_id),
    walletAddress: String(row.wallet_address),
    scopes,
    spendingCapCredits: Number(row.spending_cap_credits),
    authMethod: "oauth",
    apiKeyKind: "oauth",
    oauthClientId: String(row.client_id),
    network,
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
