import { OwnerzApiError, OwnerzNetworkError, errorFromResponse } from "./errors.ts";
import { assertIdempotencyKey, newIdempotencyKey, type RequestOptions } from "./idempotency.ts";
import { assertPublishableKey, assertSecretKey, assertSessionToken, type ParsedOwnerzKey } from "./keys.ts";
import { assertBaseUrl, assertId, assertPositiveInteger } from "./validation.ts";
import type {
  ChargeInput, ChargeResult, ConnectExchangeInput, ConnectSession, ConnectSessionInfo,
  EntitlementCheck, EntitlementGrantInput, EntitlementResult, PrimitiveInput, PrimitiveResult,
  ProductView, StorageObject, StoragePutInput, StorageQuote, StorageQuoteInput,
} from "./types.ts";

export interface OwnerzClientConfig {
  baseUrl: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxRetries?: number;
  /** Server-side only: Origin header for publishable/session calls. Browsers set it automatically. */
  origin?: string;
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

abstract class BaseClient {
  readonly keyInfo: ParsedOwnerzKey;
  protected readonly baseUrl: string;
  private readonly credential: string;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly origin?: string;

  protected constructor(config: OwnerzClientConfig, credential: string, keyInfo: ParsedOwnerzKey) {
    this.baseUrl = assertBaseUrl(config.baseUrl);
    this.credential = credential;
    this.keyInfo = keyInfo;
    this.fetchFn = config.fetch ?? globalThis.fetch.bind(globalThis);
    this.timeoutMs = config.timeoutMs ?? 15_000;
    this.maxRetries = Math.min(5, Math.max(0, config.maxRetries ?? 2));
    this.origin = config.origin;
  }

  protected async request<T>(method: string, path: string, body?: unknown,
    options: RequestOptions & { idempotent?: boolean; query?: Record<string, unknown> } = {}): Promise<T> {
    const query = options.query
      ? `?${new URLSearchParams(Object.entries(options.query)
          .filter(([, v]) => v !== undefined && v !== null)
          .map(([k, v]) => [k, String(v)])).toString()}`
      : "";
    const retryableRequest = method === "GET" || options.idempotent === true;
    const attempts = retryableRequest ? this.maxRetries : 0;
    for (let attempt = 0; attempt <= attempts; attempt++) {
      if (attempt > 0) await sleep(Math.min(2000, 250 * 2 ** (attempt - 1)));
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      const onAbort = () => controller.abort();
      options.signal?.addEventListener("abort", onAbort, { once: true });
      try {
        const response = await this.fetchFn(`${this.baseUrl}${path}${query}`, {
          method,
          headers: {
            authorization: `Bearer ${this.credential}`,
            accept: "application/json, application/problem+json",
            ...(this.origin ? { origin: this.origin } : {}),
            ...(body !== undefined ? { "content-type": "application/json" } : {}),
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });
        const text = await response.text();
        let parsed: unknown = null;
        if (text) { try { parsed = JSON.parse(text); } catch { parsed = null; } }
        if (response.ok) return parsed as T;
        const error = errorFromResponse(response.status, parsed);
        if (!error.retryable || attempt === attempts) throw error;
      } catch (cause) {
        if (cause instanceof OwnerzApiError) throw cause;
        if (options.signal?.aborted) throw new OwnerzNetworkError("Request cancelled");
        if (attempt === attempts) {
          throw new OwnerzNetworkError(controller.signal.aborted ? "Request timed out" : "Network request failed");
        }
      } finally {
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
      }
    }
    throw new OwnerzNetworkError();
  }

  protected idempotentBody<T extends { idempotency_key?: string }>(input: T, options: RequestOptions): T {
    return { ...input, idempotency_key: assertIdempotencyKey(options.idempotencyKey ?? input.idempotency_key ?? newIdempotencyKey()) };
  }

  product(options: RequestOptions = {}): Promise<ProductView> {
    return this.request("GET", "/api/platform/product", undefined, options);
  }
  storageQuote(input: StorageQuoteInput, options: RequestOptions = {}): Promise<StorageQuote> {
    return this.request("POST", "/api/platform/storage/quote", input, { ...options, idempotent: true });
  }
}

abstract class ActorClient extends BaseClient {
  charge(input: ChargeInput, options: RequestOptions = {}): Promise<ChargeResult> {
    assertPositiveInteger(input.credits, "credits");
    return this.request("POST", "/api/platform/billing/charge", this.idempotentBody(input, options),
      { ...options, idempotent: true });
  }
  storagePut(input: StoragePutInput, options: RequestOptions = {}): Promise<StorageObject> {
    return this.request("PUT", "/api/platform/storage/object", this.idempotentBody(input, options),
      { ...options, idempotent: true });
  }
  storageGet(input: { key: string; namespace?: string; subject?: string }, options: RequestOptions = {}): Promise<StorageObject> {
    return this.request("GET", "/api/platform/storage/object", undefined, { ...options, query: input });
  }
  storageDelete(input: { key: string; namespace?: string; subject?: string }, options: RequestOptions = {}) {
    return this.request<{ namespace: string; key: string; deleted: boolean }>(
      "DELETE", "/api/platform/storage/object", input, { ...options, idempotent: true });
  }
  storageList(input: { namespace?: string; subject?: string; limit?: number; after?: string } = {},
    options: RequestOptions = {}) {
    return this.request<{ namespace: string; objects: StorageObject[]; next_after: string | null }>(
      "GET", "/api/platform/storage/objects", undefined, { ...options, query: input });
  }
  readonly channels = {
    create: (input: PrimitiveInput, options: RequestOptions = {}): Promise<PrimitiveResult> =>
      this.request("POST", "/api/platform/channels", this.idempotentBody(input, options),
        { ...options, idempotent: true }),
  };
  readonly paymentRequests = {
    create: (input: PrimitiveInput, options: RequestOptions = {}): Promise<PrimitiveResult> =>
      this.request("POST", "/api/platform/payment-requests", this.idempotentBody(input, options),
        { ...options, idempotent: true }),
  };
  readonly unlocks = {
    create: (input: PrimitiveInput, options: RequestOptions = {}): Promise<PrimitiveResult> =>
      this.request("POST", "/api/platform/unlocks", this.idempotentBody(input, options),
        { ...options, idempotent: true }),
  };
  entitlementCheck(input: { entitlement_key: string; subject?: string }, options: RequestOptions = {}): Promise<EntitlementCheck> {
    return this.request("GET", "/api/platform/entitlements/check", undefined, { ...options, query: input });
  }
  entitlementList(input: { subject?: string } = {}, options: RequestOptions = {}) {
    return this.request<{ subject: string | null; entitlements: unknown[] }>(
      "GET", "/api/platform/entitlements", undefined, { ...options, query: input });
  }
}

/**
 * Server-side client. There is deliberately no product-key management
 * surface: keys are created/rotated/revoked only from the developer
 * console with a fresh wallet signature, never with a secret key.
 */
export class OwnerzServerClient extends ActorClient {
  constructor(config: OwnerzClientConfig, secretKey: string) {
    super(config, secretKey, assertSecretKey(secretKey));
  }
  refund(operationId: string, options: RequestOptions = {}): Promise<ChargeResult> {
    return this.request("POST", `/api/platform/billing/operations/${encodeURIComponent(assertId(operationId, "operation_id"))}/refund`,
      {}, { ...options, idempotent: true });
  }
  entitlementGrant(input: EntitlementGrantInput, options: RequestOptions = {}): Promise<EntitlementResult> {
    return this.request("POST", "/api/platform/entitlements", input, options);
  }
  entitlementRevoke(input: { entitlement_key: string; subject?: string }, options: RequestOptions = {}): Promise<EntitlementResult> {
    return this.request("DELETE", "/api/platform/entitlements", input, { ...options, idempotent: true });
  }
  /** Code exchange is single-use and is never retried automatically. */
  connectExchange(input: ConnectExchangeInput, options: RequestOptions = {}): Promise<ConnectSession> {
    return this.request("POST", "/api/platform/connect/token", input, options);
  }
  connectRevoke(sessionId: string, options: RequestOptions = {}) {
    return this.request<{ session_id: string; status: string }>(
      "POST", "/api/platform/connect/revoke", { session_id: assertId(sessionId, "session_id") },
      { ...options, idempotent: true });
  }
}

export class OwnerzPublicClient extends BaseClient {
  constructor(config: OwnerzClientConfig, publishableKey: string) {
    super(config, publishableKey, assertPublishableKey(publishableKey));
  }
}

export class OwnerzSessionClient extends ActorClient {
  constructor(config: OwnerzClientConfig, sessionToken: string) {
    super(config, sessionToken, assertSessionToken(sessionToken));
  }
  sessionInfo(options: RequestOptions = {}): Promise<ConnectSessionInfo> {
    return this.request("GET", "/api/platform/connect/session", undefined, options);
  }
  revoke(options: RequestOptions = {}) {
    return this.request<{ session_id: string; status: string }>(
      "POST", "/api/platform/connect/revoke", {}, { ...options, idempotent: true });
  }
}
