import {
  CONNECT_SCOPES, OwnerzBrowserError, PLATFORM_CAP_CHOICES,
  type ConnectScope, type ConnectSession, type ConnectSessionInfo,
  type LocationLike, type StorageLike,
} from "./types.ts";

export interface OwnerzBrowserConfig {
  /** ow_pk_test_... publishable key. Secret keys are rejected. */
  publishableKey: string;
  /** Ownerz origin hosting Connect, for example https://ownerz.naiamstudio.com */
  connectOrigin: string;
  redirectUri: string;
  fetch?: typeof fetch;
  storage?: StorageLike;
  location?: LocationLike;
}

function assertPublishableKey(value: string): string {
  if (/^ow_sk_test_/.test(value)) {
    throw new OwnerzBrowserError("secret_key_in_browser",
      "A secret key must never ship to a browser. Rotate it and use the ow_pk_test_ publishable key.");
  }
  if (!/^ow_pk_test_[A-Za-z0-9_-]{16,200}$/.test(value)) {
    throw new OwnerzBrowserError("invalid_publishable_key", "publishableKey must be an ow_pk_test_ key");
  }
  return value;
}
function assertOrigin(value: string, field: string): string {
  let url: URL;
  try { url = new URL(value); } catch { throw new OwnerzBrowserError("invalid_config", `${field} must be a valid URL`); }
  const local = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    throw new OwnerzBrowserError("invalid_config", `${field} must use https (http only for localhost)`);
  }
  return url.origin;
}
function randomToken(bytes = 32): string {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return base64Url(data);
}
function base64Url(data: Uint8Array): string {
  let binary = "";
  for (const byte of data) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(digest));
}
function defaultStorage(): StorageLike {
  if (typeof sessionStorage === "undefined") {
    throw new OwnerzBrowserError("storage_unavailable", "sessionStorage is required for Connect PKCE state");
  }
  return sessionStorage;
}
function defaultLocation(): LocationLike {
  if (typeof location === "undefined") {
    throw new OwnerzBrowserError("location_unavailable", "A browser location is required for Connect redirect");
  }
  return location;
}

/**
 * Real Ownerz Connect: redirect + PKCE (S256) against
 * GET /connect/authorize, then code exchange at
 * POST /api/platform/connect/token with the publishable key.
 * There is no popup/postMessage sign/pay surface.
 */
export class OwnerzBrowserClient {
  private readonly publishableKey: string;
  private readonly connectOrigin: string;
  private readonly redirectUri: string;
  private readonly fetchFn: typeof fetch;
  private readonly storage: StorageLike;
  private readonly locationLike: LocationLike;
  private readonly storageKey: string;

  constructor(config: OwnerzBrowserConfig) {
    this.publishableKey = assertPublishableKey(config.publishableKey);
    this.connectOrigin = assertOrigin(config.connectOrigin, "connectOrigin");
    assertOrigin(config.redirectUri, "redirectUri");
    this.redirectUri = config.redirectUri;
    this.fetchFn = config.fetch ?? globalThis.fetch.bind(globalThis);
    this.storage = config.storage ?? defaultStorage();
    this.locationLike = config.location ?? defaultLocation();
    this.storageKey = `ownerz-connect:${this.publishableKey.slice(0, 15)}`;
  }

  async buildAuthorizeUrl(input: {
    scopes?: ConnectScope[]; spendingCapCredits?: number; state?: string;
  } = {}): Promise<string> {
    const scopes = input.scopes?.length ? input.scopes : ["platform:read" as ConnectScope];
    for (const scope of scopes) {
      if (!CONNECT_SCOPES.includes(scope)) {
        throw new OwnerzBrowserError("invalid_scope", `Unknown Connect scope: ${scope}`);
      }
    }
    const cap = input.spendingCapCredits ?? 0;
    if (!(PLATFORM_CAP_CHOICES as readonly number[]).includes(cap)) {
      throw new OwnerzBrowserError("invalid_cap",
        `spendingCapCredits must be one of ${PLATFORM_CAP_CHOICES.join(", ")}`);
    }
    const state = input.state ?? randomToken(24);
    if (!/^[A-Za-z0-9._~-]{8,512}$/.test(state)) {
      throw new OwnerzBrowserError("invalid_state", "state must be 8-512 URL-safe characters");
    }
    const verifier = randomToken(48);
    const challenge = await pkceChallenge(verifier);
    this.storage.setItem(this.storageKey, JSON.stringify({ state, verifier }));
    const url = new URL("/connect/authorize", this.connectOrigin);
    url.searchParams.set("publishable_key", this.publishableKey);
    url.searchParams.set("redirect_uri", this.redirectUri);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("scope", scopes.join(" "));
    url.searchParams.set("state", state);
    url.searchParams.set("spending_cap_credits", String(cap));
    return url.toString();
  }

  async connect(input: { scopes?: ConnectScope[]; spendingCapCredits?: number } = {}): Promise<void> {
    this.locationLike.assign(await this.buildAuthorizeUrl(input));
  }

  async handleCallback(callbackUrl?: string): Promise<ConnectSession> {
    const url = new URL(callbackUrl ?? this.locationLike.href);
    const storedRaw = this.storage.getItem(this.storageKey);
    this.storage.removeItem(this.storageKey);
    let stored: { state?: string; verifier?: string } = {};
    try { stored = JSON.parse(storedRaw ?? "{}") as typeof stored; } catch { stored = {}; }
    const state = url.searchParams.get("state");
    if (!stored.state || !stored.verifier || state !== stored.state) {
      throw new OwnerzBrowserError("state_mismatch",
        "Connect callback state does not match the stored request. Nothing was exchanged.");
    }
    const error = url.searchParams.get("error");
    if (error) {
      throw new OwnerzBrowserError(error, "The user did not approve the Connect request. No session was created.");
    }
    const code = url.searchParams.get("code");
    if (!code || !/^ow_code_[A-Za-z0-9_-]{16,200}$/.test(code)) {
      throw new OwnerzBrowserError("invalid_grant", "Connect callback is missing a valid authorization code");
    }
    const response = await this.fetchFn(`${this.connectOrigin}/api/platform/connect/token`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-ownerz-publishable-key": this.publishableKey,
      },
      body: JSON.stringify({ code, code_verifier: stored.verifier, redirect_uri: this.redirectUri }),
    });
    const body = await response.json().catch(() => null) as Record<string, unknown> | null;
    if (!response.ok || !body) {
      throw new OwnerzBrowserError(
        typeof body?.code === "string" ? body.code : "exchange_failed",
        typeof body?.detail === "string" ? body.detail : "Connect code exchange failed");
    }
    return body as unknown as ConnectSession;
  }

  private async sessionRequest<T>(method: string, path: string, sessionToken: string, body?: unknown): Promise<T> {
    if (!/^ow_sess_[A-Za-z0-9_-]{16,200}$/.test(sessionToken)) {
      throw new OwnerzBrowserError("invalid_session", "Expected an ow_sess_ Connect session token");
    }
    const response = await this.fetchFn(`${this.connectOrigin}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${sessionToken}`,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const parsed = await response.json().catch(() => null) as Record<string, unknown> | null;
    if (!response.ok || !parsed) {
      throw new OwnerzBrowserError(
        typeof parsed?.code === "string" ? parsed.code : "request_failed",
        typeof parsed?.detail === "string" ? parsed.detail : "Ownerz request failed");
    }
    return parsed as T;
  }

  sessionInfo(sessionToken: string): Promise<ConnectSessionInfo> {
    return this.sessionRequest("GET", "/api/platform/connect/session", sessionToken);
  }
  revokeSession(sessionToken: string) {
    return this.sessionRequest<{ session_id: string; status: string }>(
      "POST", "/api/platform/connect/revoke", sessionToken, {});
  }
  product(sessionToken: string) {
    return this.sessionRequest<Record<string, unknown>>("GET", "/api/platform/product", sessionToken);
  }
}
