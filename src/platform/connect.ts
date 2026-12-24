import { base64Url, randomToken, sha512Hex, timingSafeEqual, tokenHashHex } from "../crypto";
import { authenticateSession, sessionTokenFromRequest, STEP_UP_WINDOW_SECONDS } from "../session";
import { OwnerzError, type AuthContext } from "../types";
import {
  CONNECT_SCOPES,
  PLATFORM_CAP_CHOICES,
  PLATFORM_CODE_TTL_SECONDS,
  PLATFORM_SCOPE_LABELS,
  PLATFORM_SESSION_TTL_SECONDS,
  assertOriginAllowed,
  assertProductActive,
  authenticatePlatformCredential,
  ensureBackingApiKey,
  escapeHtml,
  getProduct,
  newId,
  now,
  parseScopes,
  productFromRow,
  type PlatformCredential,
  type PlatformEnv,
  type PlatformOptions,
  type PlatformProduct,
} from "./shared";
import { deliverWebhook } from "./webhooks";
import { DROPDOWN_CSS, DROPDOWN_SCRIPT } from "../dropdown";

/**
 * Ownerz Connect: hosted authorization page + PKCE auth code.
 *
 * A product sends the user to GET /connect/authorize with its
 * publishable key, an exact registered redirect_uri, requested scopes
 * and an S256 code challenge. The user signs in with the existing
 * Ownerz wallet session (the wallet is the login; a fresh signature
 * inside the step-up window is required to consent), approves scopes
 * and a spending cap, and is redirected back with a single-use code
 * (5 minutes, stored hash-only). The product exchanges code +
 * code_verifier for a short Connect session (1 hour, scoped, capped,
 * hash-only). PKCE S256 uses SHA-256 because the OAuth standard
 * requires that exact transform; it is classical interop, not PQC,
 * and is documented as such. The product only ever sees an opaque
 * per-product subject id — never wallet, username or email.
 */

export interface ConnectAuthorizeParams {
  product: PlatformProduct;
  redirectUri: string;
  scopes: string[];
  codeChallenge: string;
  state: string | null;
  requestedCapCredits: number;
}

async function productByPublishableKey(env: PlatformEnv, key: string): Promise<PlatformProduct | null> {
  if (!key.startsWith("ow_pk_test_") || key.length > 256) return null;
  const row = await env.DB.prepare(
    `SELECT p.* FROM platform_keys k JOIN platform_products p ON p.id = k.product_id
      WHERE k.kind = 'publishable' AND k.key_value = ? AND k.revoked_at IS NULL`,
  ).bind(key).first<Record<string, unknown>>();
  return row ? productFromRow(row) : null;
}

export async function validateConnectAuthorize(
  env: PlatformEnv,
  params: URLSearchParams,
): Promise<ConnectAuthorizeParams> {
  const publishableKey = params.get("publishable_key") ?? params.get("client_id") ?? "";
  const productId = params.get("product_id") ?? "";
  const product = publishableKey
    ? await productByPublishableKey(env, publishableKey)
    : productId
      ? await getProduct(env, productId)
      : null;
  if (!product) {
    throw new OwnerzError("invalid_client", "Unknown publishable_key/product_id for Connect", 400);
  }
  assertProductActive(product);
  const redirectUri = params.get("redirect_uri") ?? "";
  if (!redirectUri || redirectUri.length > 2048 || !product.redirectUris.includes(redirectUri)) {
    throw new OwnerzError(
      "invalid_redirect_uri",
      "redirect_uri must exactly match a redirect URI registered for this product",
      400,
    );
  }
  // Defense in depth: the redirect origin must also be allowlisted.
  const redirectOrigin = new URL(redirectUri).origin;
  if (!product.allowedOrigins.includes(redirectOrigin)) {
    throw new OwnerzError(
      "origin_not_allowed",
      "The redirect_uri origin is not in this product's origin allowlist",
      400,
    );
  }
  if (params.get("response_type") !== null && params.get("response_type") !== "code") {
    throw new OwnerzError("unsupported_response_type", "Only response_type=code is supported", 400);
  }
  const codeChallenge = params.get("code_challenge") ?? "";
  if (params.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(codeChallenge)) {
    throw new OwnerzError("invalid_request", "PKCE with code_challenge_method=S256 is required", 400);
  }
  const state = params.get("state");
  if (state && state.length > 512) {
    throw new OwnerzError("invalid_request", "state is too long", 400);
  }
  const scopes = parseScopes(params.get("scope") ?? "platform:read", CONNECT_SCOPES, "scope");
  if (!scopes.length) {
    throw new OwnerzError("invalid_scope", "At least one Connect scope is required", 400);
  }
  const capRaw = params.get("spending_cap_credits");
  const requestedCapCredits = capRaw === null ? 500 : Number(capRaw);
  if (!Number.isInteger(requestedCapCredits) || requestedCapCredits < 0 || requestedCapCredits > 10000) {
    throw new OwnerzError("invalid_cap", "spending_cap_credits must be an integer between 0 and 10000", 400);
  }
  return { product, redirectUri, scopes, codeChallenge, state, requestedCapCredits };
}

async function sessionAuth(env: PlatformEnv, request: Request): Promise<AuthContext | null> {
  const cookie = request.headers.get("cookie") ?? "";
  return authenticateSession(env, new Request(request.url, { headers: { cookie } }));
}

async function consentCsrf(request: Request, params: ConnectAuthorizeParams): Promise<string> {
  const token = sessionTokenFromRequest(request);
  return (await sha512Hex(
    `ownerz-connect-consent:${token}:${params.product.id}:${params.redirectUri}:${params.codeChallenge}`,
  )).slice(0, 64);
}

function connectPage(title: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)} - Ownerz Connect</title>
<style>:root{color-scheme:dark;--ink:#eef3ff;--muted:#c9d4f5;--line:rgba(112,145,255,.35);--accent:#99b0ff}
*{box-sizing:border-box}body{margin:0;font-family:Inter,ui-sans-serif,system-ui,sans-serif;color:var(--ink);background:#02040a;min-height:100vh}
main{max-width:620px;margin:auto;padding:32px 20px 64px}
.panel{border:1px solid var(--line);border-radius:2px;padding:26px;background:rgba(5,8,18,.72)}
h1{font-size:24px;margin:0 0 12px}p,li{color:var(--muted);line-height:1.55}
.tag{font-family:ui-monospace,monospace;font-size:11px;letter-spacing:.3em;text-transform:uppercase;color:var(--accent)}
label.scope{display:flex;gap:10px;align-items:flex-start;padding:10px 0;border-top:1px solid rgba(112,145,255,.18);color:var(--ink)}
select{width:100%;min-height:48px;font-size:16px;background:rgba(4,7,26,.7);color:var(--ink);border:1px solid var(--line);border-radius:2px;padding:10px 14px}
.actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:20px}
button{font-family:ui-monospace,monospace;text-transform:uppercase;letter-spacing:.14em;font-size:12px;background:#eef3ff;color:#050812;border:0;border-radius:2px;padding:14px 22px;font-weight:700;cursor:pointer;min-height:48px}
button.secondary{background:transparent;color:var(--ink);border:1px solid var(--line)}
a{color:var(--accent)}code{overflow-wrap:anywhere}${DROPDOWN_CSS}</style></head>
<body><main><section class="panel">${body}</section></main>${DROPDOWN_SCRIPT}</body></html>`;
}

export async function connectAuthorizePage(
  env: PlatformEnv,
  request: Request,
  params: ConnectAuthorizeParams,
  raw: URLSearchParams,
): Promise<string> {
  const productName = escapeHtml(params.product.name);
  const auth = await sessionAuth(env, request);
  if (!auth) {
    return connectPage("Connect", `
      <p class="tag">// Ownerz Connect · Starknet Sepolia testnet</p>
      <h1>Connect ${productName}</h1>
      <p>${productName} wants access to your Ownerz account. Your Starknet wallet is the
      login: connect and sign once on the home page (the signature proves ownership, it
      does not move funds), then come back to this tab and reload.</p>
      <div class="actions">
        <a href="/" target="_blank" rel="noopener"><button type="button">Connect wallet</button></a>
        <button type="button" class="secondary" onclick="location.reload()">I signed in - continue</button>
      </div>`);
  }
  if (auth.network && auth.network !== "starknet-sepolia") {
    return connectPage("Connect", `
      <p class="tag">// Ownerz Connect · testnet only</p>
      <h1>Connect ${productName}</h1>
      <p>Ownerz Connect is testnet/demo only in this phase. Sign in with a Starknet
      Sepolia session, then reload. Nothing is approved yet.</p>`);
  }
  if (now() - Number(auth.sessionAuthenticatedAt ?? 0) > STEP_UP_WINDOW_SECONDS) {
    return connectPage("Connect", `
      <p class="tag">// Ownerz Connect · Starknet Sepolia testnet</p>
      <h1>Connect ${productName}</h1>
      <p>Your wallet session is active, but connecting a product needs one fresh wallet
      signature (it proves ownership, it does not move funds). Sign once on the home
      page, then come back to this tab and reload. Nothing is approved yet.</p>
      <div class="actions">
        <a href="/#walletPanel" target="_blank" rel="noopener"><button type="button">Sign once on home</button></a>
        <button type="button" class="secondary" onclick="location.reload()">I signed - continue</button>
      </div>`);
  }
  const hidden = ["publishable_key", "product_id", "redirect_uri", "code_challenge",
    "code_challenge_method", "scope", "state", "spending_cap_credits", "response_type"]
    .filter((name) => raw.get(name) !== null)
    .map((name) => `<input type="hidden" name="${name}" value="${escapeHtml(raw.get(name)!)}">`)
    .join("");
  const scopeBoxes = params.scopes.map((scope) => `
    <label class="scope"><input type="checkbox" name="granted_scope" value="${escapeHtml(scope)}" checked>
    <span>${escapeHtml(PLATFORM_SCOPE_LABELS[scope] ?? scope)} <code>${escapeHtml(scope)}</code></span></label>`).join("");
  const capOptions = PLATFORM_CAP_CHOICES
    .filter((cap) => cap <= params.requestedCapCredits)
    .map((cap) => `<option value="${cap}"${cap === params.requestedCapCredits ? " selected" : ""}>${cap} credits</option>`)
    .join("");
  return connectPage("Connect", `
    <p class="tag">// Ownerz Connect · Starknet Sepolia testnet</p>
    <h1>Connect ${productName}</h1>
    <p>${productName} will receive an opaque subject id for your account, never your
    wallet, username or email. The session lasts 1 hour, carries only the scopes you
    approve, and cannot spend past the cap below. Billing mode for this product:
    <code>${escapeHtml(params.product.billingMode)}</code>.</p>
    <form method="POST" action="/connect/authorize">
      ${hidden}
      <input type="hidden" name="csrf" value="${await consentCsrf(request, params)}">
      ${scopeBoxes}
      <p><label>Spending cap for this session
      <select name="spending_cap_credits">${capOptions || '<option value="0">0 credits</option>'}</select></label></p>
      <div class="actions">
        <button type="submit" name="decision" value="approve">Approve</button>
        <button type="submit" name="decision" value="deny" class="secondary">Deny</button>
      </div>
    </form>`);
}

export async function approveConnectAuthorize(
  env: PlatformEnv,
  request: Request,
  form: URLSearchParams,
): Promise<string> {
  const params = await validateConnectAuthorize(env, form);
  const auth = await sessionAuth(env, request);
  if (!auth) throw new OwnerzError("unauthorized", "Sign in with your Ownerz wallet session first", 401);
  if (auth.network && auth.network !== "starknet-sepolia") {
    throw new OwnerzError("platform_testnet_only", "Ownerz Connect is testnet/demo only in this phase", 403);
  }
  if (now() - Number(auth.sessionAuthenticatedAt ?? 0) > STEP_UP_WINDOW_SECONDS) {
    throw new OwnerzError("step_up_required", "Connecting a product needs a fresh wallet signature", 403);
  }
  const csrf = form.get("csrf") ?? "";
  if (!timingSafeEqual(csrf, await consentCsrf(request, params))) {
    throw new OwnerzError("invalid_csrf", "Consent form token mismatch; reload the Connect page", 403);
  }
  const redirect = new URL(params.redirectUri);
  if (params.state) redirect.searchParams.set("state", params.state);
  if (form.get("decision") !== "approve") {
    redirect.searchParams.set("error", "access_denied");
    return redirect.toString();
  }
  const granted = form.getAll("granted_scope").filter((scope) => params.scopes.includes(scope));
  if (!granted.length) {
    throw new OwnerzError("invalid_scope", "Approve at least one scope, or deny the request", 400);
  }
  const cap = Number(form.get("spending_cap_credits") ?? params.requestedCapCredits);
  if (!Number.isInteger(cap) || cap < 0 || cap > params.requestedCapCredits) {
    throw new OwnerzError("invalid_cap", "Spending cap exceeds the requested maximum", 400);
  }
  const code = `ow_code_${randomToken(32)}`;
  const ts = now();
  await env.DB.prepare(
    `INSERT INTO platform_auth_codes
       (code_hash, product_id, account_id, redirect_uri, code_challenge,
        scopes, spending_cap_credits, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    await tokenHashHex(code), params.product.id, auth.accountId, params.redirectUri,
    params.codeChallenge, JSON.stringify(granted), cap,
    ts + PLATFORM_CODE_TTL_SECONDS, ts,
  ).run();
  redirect.searchParams.set("code", code);
  return redirect.toString();
}

export async function getOrCreateConnectUser(
  env: PlatformEnv,
  productId: string,
  accountId: string,
): Promise<{ subject: string; backingApiKeyId: string }> {
  const existing = await env.DB.prepare(
    "SELECT subject, backing_api_key_id FROM platform_connect_users WHERE product_id = ? AND account_id = ?",
  ).bind(productId, accountId).first<Record<string, unknown>>();
  if (existing?.backing_api_key_id) {
    return { subject: String(existing.subject), backingApiKeyId: String(existing.backing_api_key_id) };
  }
  const subject = existing ? String(existing.subject) : `sub_${randomToken(24)}`;
  const backingApiKeyId = await ensureBackingApiKey(env, accountId);
  await env.DB.prepare(
    `INSERT INTO platform_connect_users (id, product_id, account_id, subject, backing_api_key_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(product_id, account_id)
     DO UPDATE SET backing_api_key_id = excluded.backing_api_key_id`,
  ).bind(newId("pcu"), productId, accountId, subject, backingApiKeyId, now()).run();
  const row = await env.DB.prepare(
    "SELECT subject, backing_api_key_id FROM platform_connect_users WHERE product_id = ? AND account_id = ?",
  ).bind(productId, accountId).first<Record<string, unknown>>();
  return { subject: String(row!.subject), backingApiKeyId: String(row!.backing_api_key_id) };
}

export async function subjectForAccount(
  env: PlatformEnv,
  productId: string,
  accountId: string,
): Promise<string | null> {
  const row = await env.DB.prepare(
    "SELECT subject FROM platform_connect_users WHERE product_id = ? AND account_id = ?",
  ).bind(productId, accountId).first<Record<string, unknown>>();
  return row ? String(row.subject) : null;
}

export async function accountForSubject(
  env: PlatformEnv,
  productId: string,
  subject: string,
): Promise<{ accountId: string; backingApiKeyId: string | null } | null> {
  if (!/^sub_[A-Za-z0-9_-]{10,80}$/.test(subject)) return null;
  const row = await env.DB.prepare(
    "SELECT account_id, backing_api_key_id FROM platform_connect_users WHERE product_id = ? AND subject = ?",
  ).bind(productId, subject).first<Record<string, unknown>>();
  if (!row) return null;
  return {
    accountId: String(row.account_id),
    backingApiKeyId: row.backing_api_key_id ? String(row.backing_api_key_id) : null,
  };
}

async function pkceMatches(verifier: string, challenge: string): Promise<boolean> {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return timingSafeEqual(base64Url(new Uint8Array(digest)), challenge);
}

/**
 * Exchange an auth code for a Connect session. The caller authenticates
 * as the product: secret key (server exchange) or publishable key from
 * an allowlisted origin (browser PKCE exchange). PKCE is required in
 * both cases; the code is single-use under a conditional UPDATE.
 */
export async function exchangeConnectCode(
  env: PlatformEnv,
  request: Request,
  credential: PlatformCredential,
  input: Record<string, unknown>,
  options: PlatformOptions = {},
) {
  if (credential.kind === "session") {
    throw new OwnerzError("invalid_client", "Exchange a code with the product publishable or secret key", 401);
  }
  const code = typeof input.code === "string" ? input.code : "";
  const verifier = typeof input.code_verifier === "string" ? input.code_verifier : "";
  const redirectUri = typeof input.redirect_uri === "string" ? input.redirect_uri : "";
  if (!code.startsWith("ow_code_") || code.length > 256) {
    throw new OwnerzError("invalid_grant", "Unknown authorization code", 400);
  }
  const row = await env.DB.prepare(
    "SELECT * FROM platform_auth_codes WHERE code_hash = ?",
  ).bind(await tokenHashHex(code)).first<Record<string, unknown>>();
  if (!row || row.used_at || Number(row.expires_at) <= now()) {
    throw new OwnerzError("invalid_grant", "Authorization code is invalid, expired or already used", 400);
  }
  if (String(row.product_id) !== credential.product.id) {
    throw new OwnerzError("invalid_grant", "Authorization code was issued to a different product", 400);
  }
  if (redirectUri !== String(row.redirect_uri)) {
    throw new OwnerzError("invalid_grant", "redirect_uri does not match the authorization request", 400);
  }
  if (!(await pkceMatches(verifier, String(row.code_challenge)))) {
    throw new OwnerzError("invalid_grant", "PKCE code_verifier does not match code_challenge", 400);
  }
  const claimed = await env.DB.prepare(
    "UPDATE platform_auth_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?",
  ).bind(now(), String(row.code_hash), now()).run();
  if (!claimed.meta.changes) {
    throw new OwnerzError("invalid_grant", "Authorization code was already used", 400);
  }
  const accountId = String(row.account_id);
  const { subject } = await getOrCreateConnectUser(env, credential.product.id, accountId);
  const token = `ow_sess_${randomToken(32)}`;
  const sessionId = newId("psess");
  const ts = now();
  const scopes = JSON.parse(String(row.scopes)) as string[];
  await env.DB.prepare(
    `INSERT INTO platform_sessions
       (id, token_hash, product_id, account_id, scopes, spending_cap_credits,
        spent_credits, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
  ).bind(
    sessionId, await tokenHashHex(token), credential.product.id, accountId,
    JSON.stringify(scopes), Number(row.spending_cap_credits),
    ts + PLATFORM_SESSION_TTL_SECONDS, ts,
  ).run();
  await deliverWebhook(env, credential.product, "connect.session_created", {
    subject, scopes, spending_cap_credits: Number(row.spending_cap_credits),
  }, options).catch(() => undefined);
  return {
    access_token: token,
    token_type: "Bearer",
    expires_in: PLATFORM_SESSION_TTL_SECONDS,
    scope: scopes.join(" "),
    subject,
    product_id: credential.product.id,
    network: "starknet-sepolia",
    spending_cap_credits: Number(row.spending_cap_credits),
  };
}

export async function connectSessionInfo(
  env: PlatformEnv,
  credential: Extract<PlatformCredential, { kind: "session" }>,
) {
  const subject = await subjectForAccount(env, credential.product.id, credential.accountId);
  return {
    subject,
    product_id: credential.product.id,
    network: "starknet-sepolia",
    scopes: credential.scopes,
    spending_cap_credits: credential.spendingCapCredits,
    spent_credits: credential.spentCredits,
    expires_at: credential.expiresAt,
  };
}

export async function revokeConnectSession(
  env: PlatformEnv,
  credential: PlatformCredential,
  sessionId?: string,
) {
  if (credential.kind === "session") {
    await env.DB.prepare(
      "UPDATE platform_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL",
    ).bind(now(), credential.sessionId).run();
    return { status: "revoked" };
  }
  if (credential.kind === "secret" && sessionId) {
    const result = await env.DB.prepare(
      "UPDATE platform_sessions SET revoked_at = ? WHERE id = ? AND product_id = ? AND revoked_at IS NULL",
    ).bind(now(), sessionId, credential.product.id).run();
    return { status: result.meta.changes ? "revoked" : "not_found" };
  }
  throw new OwnerzError("invalid_client", "Revoke with the session token itself or the product secret key + session_id", 401);
}

export { assertOriginAllowed, authenticatePlatformCredential };
