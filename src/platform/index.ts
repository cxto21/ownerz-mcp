import { Hono, type Context } from "hono";
import {
  BODY_CAP_LARGE_BYTES, BODY_CAP_SMALL_BYTES, BODY_CAP_TEXT_BYTES,
  readBoundedJsonOrEmpty, readBoundedText,
} from "../http-helpers";
import { redactSecrets } from "../secret-redaction";
import { OwnerzError, type Env } from "../types";
import {
  chargePlatform, listBillingOperations, recoverPlatformBilling, refundPlatformCharge, splitCredits,
} from "./billing";
import {
  accountForSubject, approveConnectAuthorize, cleanupPlatformConnect, connectAuthorizePage,
  connectSessionInfo, exchangeConnectCode, findActiveGrant, revokeConnectSession,
  validateConnectAuthorize,
} from "./connect";
import {
  checkEntitlement, createPlatformChannel, createPlatformPaymentRequest, createPlatformUnlock,
  grantEntitlement, listEntitlements, revokeEntitlement,
} from "./primitives";
import {
  createKey, deleteProduct, listKeys, listProductSessions, listProducts, productView,
  publicProductView, registerProduct, requireOwnedProduct, resumeProduct, revokeKey,
  revokeProductSession, rotateKey, rotateWebhookSecret, suspendProduct, updateProduct,
} from "./products";
import {
  assertPlatformEnabled, authenticatePlatformCredential, ensurePlatformAuxTables,
  platformEnabled, rateLimitPlatform, requestOrigin, requireDeveloper, requirePlatformScope,
  revokePlatformForAccount, type DeveloperAccess,
  type PlatformCredential, type PlatformEnv, type PlatformOptions,
} from "./shared";
import {
  cleanupPlatformStorageDetailed, deletePlatformObject,
  getPlatformObject, listPlatformObjects, putPlatformObject, quotePlatformStorage,
} from "./storage";
import { listWebhookDeliveries, retryPlatformWebhooks } from "./webhooks";

export type { PlatformEnv, PlatformOptions } from "./shared";
export { chargePlatform, recoverPlatformBilling, refundPlatformCharge, splitCredits };
export { verifyWebhookSignature, signWebhookPayload, retryPlatformWebhooks } from "./webhooks";
export { cleanupPlatformStorage, cleanupPlatformStorageDetailed } from "./storage";
export { cleanupPlatformConnect } from "./connect";
export { revokePlatformForAccount } from "./shared";

/**
 * Ownerz Platform + Connect HTTP surface (Starknet Sepolia testnet only).
 * Developer reads accept a wallet session or a non-trial, unexhausted
 * bearer with the explicit platform:manage scope; every sensitive
 * management action requires a wallet session with a fresh signature
 * and rejects bearer/product keys. All platform responses carry
 * security/no-store headers, including Connect pages, token responses,
 * redirects, errors and preflight.
 */

type Variables = { connectRedirectOrigin?: string };
type PlatformApp = Hono<{ Bindings: PlatformEnv; Variables: Variables }>;
type Ctx = Context<{ Bindings: PlatformEnv; Variables: Variables }>;

function jsonError(error: unknown): Response {
  if (error instanceof OwnerzError) {
    const details = { ...error.details };
    return Response.json({
      type: `https://ownerz.pages.dev/problems/${error.code}`,
      title: error.code, status: error.status,
      detail: redactSecrets(error.message), code: error.code,
      retryable: error.status >= 500, ...details,
    }, { status: error.status,
      headers: { "content-type": "application/problem+json", "cache-control": "no-store" } });
  }
  return Response.json(
    { type: "about:blank", title: "internal_error", status: 500, detail: "Internal error", code: "internal_error" },
    { status: 500, headers: { "content-type": "application/problem+json", "cache-control": "no-store" } },
  );
}

async function originAllowlistedSomewhere(env: PlatformEnv, origin: string): Promise<boolean> {
  const row = await env.DB.prepare(
    `SELECT 1 AS ok FROM platform_products, json_each(platform_products.allowed_origins)
      WHERE platform_products.status = 'active'
        AND platform_products.slug NOT LIKE 'deleted-%' AND json_each.value = ? LIMIT 1`,
  ).bind(origin).first<Record<string, unknown>>().catch(() => null);
  return Boolean(row);
}

function isPlatformPath(path: string): boolean {
  return path === "/api/platform" || path.startsWith("/api/platform/")
    || path === "/connect" || path.startsWith("/connect/");
}

function securityHeaders(c: Ctx): Record<string, string> {
  const isConnectPage = c.req.path === "/connect/authorize" && c.req.method === "GET";
  const redirectOrigin = c.get("connectRedirectOrigin");
  // The consent form posts same-origin, then the server 302s to the one
  // validated registered redirect origin. Browsers enforce form-action
  // across that redirect, so exactly that origin is allowed, only on
  // the validated consent page. Everywhere else form-action is 'self'.
  const formAction = isConnectPage && redirectOrigin
    ? `form-action 'self' ${redirectOrigin}` : "form-action 'self'";
  const csp = isConnectPage
    ? ["default-src 'none'", "base-uri 'self'", "frame-ancestors 'none'", "object-src 'none'",
       formAction, "style-src 'unsafe-inline'", "script-src 'unsafe-inline'",
       "img-src 'self' data:", "connect-src 'self'"].join("; ")
    : ["default-src 'none'", "base-uri 'self'", "frame-ancestors 'none'", "object-src 'none'",
       formAction].join("; ");
  return {
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
    "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    "cross-origin-opener-policy": "same-origin",
    "cross-origin-resource-policy": "same-origin",
    "content-security-policy": csp,
  };
}

function withSecurityHeaders(c: Ctx, response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(securityHeaders(c))) headers.set(name, value);
  const vary = headers.get("vary");
  const varyParts = new Set((vary ?? "").split(",").map((part) => part.trim()).filter(Boolean));
  for (const part of ["Origin", "Authorization", "Cookie"]) varyParts.add(part);
  headers.set("vary", [...varyParts].join(", "));
  const nullBody = [101, 204, 205, 304].includes(response.status);
  return new Response(nullBody ? null : response.body, {
    status: response.status, statusText: response.statusText, headers,
  });
}

function clientIp(request: Request): string {
  // Cloudflare sets cf-connecting-ip; forwarded headers are spoofable
  // and deliberately ignored. Unknown collapses to one bucket.
  return request.headers.get("cf-connecting-ip")?.slice(0, 64) || "unknown";
}

export function createPlatformApp(options: PlatformOptions = {}): PlatformApp {
  const app = new Hono<{ Bindings: PlatformEnv; Variables: Variables }>();

  app.use("*", async (c, next) => {
    if (!isPlatformPath(c.req.path)) return next();
    const origin = requestOrigin(c.req.raw);
    if (c.req.method === "OPTIONS") {
      const headers: Record<string, string> = { vary: "Origin, Authorization, Cookie" };
      if (origin && platformEnabled(c.env) && await originAllowlistedSomewhere(c.env, origin)) {
        headers["access-control-allow-origin"] = origin;
        headers["access-control-allow-methods"] = "GET,POST,PUT,PATCH,DELETE,OPTIONS";
        headers["access-control-allow-headers"] = "authorization,content-type,x-ownerz-publishable-key";
        headers["access-control-max-age"] = "600";
      }
      return withSecurityHeaders(c, new Response(null, { status: 204, headers }));
    }
    await next();
    let response = c.res;
    if (origin && platformEnabled(c.env) && await originAllowlistedSomewhere(c.env, origin)) {
      const headers = new Headers(response.headers);
      headers.set("access-control-allow-origin", origin);
      response = new Response([204, 205, 304].includes(response.status) ? null : response.body,
        { status: response.status, statusText: response.statusText, headers });
    }
    c.res = withSecurityHeaders(c, response);
  });

  const guard = (handler: (c: Ctx) => Promise<Response>) => async (c: Ctx) => {
    try {
      return await handler(c);
    } catch (error) {
      return jsonError(error);
    }
  };
  const limit = async (c: Ctx, scope: string, max: number, windowSeconds = 60) => {
    if (!platformEnabled(c.env)) return;
    await rateLimitPlatform(c.env, scope, clientIp(c.req.raw), max, windowSeconds);
  };
  const developer = async (c: Ctx, access: DeveloperAccess) => {
    assertPlatformEnabled(c.env);
    await limit(c, access === "sensitive" ? "platform:manage-write:ip" : "platform:manage-read:ip",
      access === "sensitive" ? 60 : 240);
    return requireDeveloper(c.env, c.req.raw, options, access);
  };
  const credential = async (c: Ctx): Promise<PlatformCredential> => {
    assertPlatformEnabled(c.env);
    await limit(c, "platform:api:ip", 600);
    const resolved = await authenticatePlatformCredential(c.env, c.req.raw);
    if (!resolved) {
      throw new OwnerzError("unauthorized",
        "A platform credential is required: publishable key, secret key, or Connect session token", 401);
    }
    return resolved;
  };
  const body = (c: Ctx, cap = BODY_CAP_SMALL_BYTES) => readBoundedJsonOrEmpty(c.req.raw, cap);
  const queryInput = (c: Ctx) =>
    Object.fromEntries(new URL(c.req.url).searchParams.entries()) as Record<string, unknown>;
  const param = (c: Ctx, name: string) => c.req.param(name) ?? "";

  app.get("/api/platform/health", guard(async (c) => {
    await limit(c, "platform:health:ip", 240);
    return c.json({
      platform: "ownerz-platform", enabled: platformEnabled(c.env),
      network: "starknet-sepolia", testnet_only: true,
      connect_authorize_url: `${new URL(c.req.url).origin}/connect/authorize`,
    });
  }));

  // --- Developer management -------------------------------------------
  app.post("/api/platform/products", guard(async (c) => {
    const auth = await developer(c, "sensitive");
    return c.json(await registerProduct(c.env, auth, await body(c)), 201);
  }));
  app.get("/api/platform/products", guard(async (c) => {
    const auth = await developer(c, "read");
    return c.json(await listProducts(c.env, auth));
  }));
  app.get("/api/platform/products/:id", guard(async (c) => {
    const auth = await developer(c, "read");
    return c.json(productView(await requireOwnedProduct(c.env, auth, param(c, "id"))));
  }));
  app.patch("/api/platform/products/:id", guard(async (c) => {
    const auth = await developer(c, "sensitive");
    return c.json(await updateProduct(c.env, auth, param(c, "id"), await body(c)));
  }));
  app.post("/api/platform/products/:id/suspend", guard(async (c) => {
    const auth = await developer(c, "sensitive");
    return c.json(await suspendProduct(c.env, auth, param(c, "id")));
  }));
  app.post("/api/platform/products/:id/resume", guard(async (c) => {
    const auth = await developer(c, "sensitive");
    return c.json(await resumeProduct(c.env, auth, param(c, "id")));
  }));
  const deleteHandler = guard(async (c) => {
    const auth = await developer(c, "sensitive");
    return c.json(await deleteProduct(c.env, auth, param(c, "id")));
  });
  app.delete("/api/platform/products/:id", deleteHandler);
  app.post("/api/platform/products/:id/delete", deleteHandler);
  app.post("/api/platform/products/:id/keys", guard(async (c) => {
    const auth = await developer(c, "sensitive");
    return c.json(await createKey(c.env, auth, param(c, "id"), await body(c)), 201);
  }));
  app.get("/api/platform/products/:id/keys", guard(async (c) => {
    const auth = await developer(c, "read");
    return c.json(await listKeys(c.env, auth, param(c, "id")));
  }));
  app.post("/api/platform/products/:id/keys/:keyId/rotate", guard(async (c) => {
    const auth = await developer(c, "sensitive");
    return c.json(await rotateKey(c.env, auth, param(c, "id"), param(c, "keyId"), await body(c)));
  }));
  app.post("/api/platform/products/:id/keys/:keyId/revoke", guard(async (c) => {
    const auth = await developer(c, "sensitive");
    return c.json(await revokeKey(c.env, auth, param(c, "id"), param(c, "keyId")));
  }));
  app.post("/api/platform/products/:id/webhook-secret/rotate", guard(async (c) => {
    const auth = await developer(c, "sensitive");
    return c.json(await rotateWebhookSecret(c.env, auth, param(c, "id")));
  }));
  app.get("/api/platform/products/:id/webhook-deliveries", guard(async (c) => {
    const auth = await developer(c, "read");
    const product = await requireOwnedProduct(c.env, auth, param(c, "id"));
    return c.json(await listWebhookDeliveries(c.env, product.id));
  }));
  app.get("/api/platform/products/:id/billing/operations", guard(async (c) => {
    const auth = await developer(c, "read");
    const product = await requireOwnedProduct(c.env, auth, param(c, "id"));
    return c.json(await listBillingOperations(c.env, product.id));
  }));
  app.get("/api/platform/products/:id/sessions", guard(async (c) => {
    const auth = await developer(c, "read");
    return c.json(await listProductSessions(c.env, auth, param(c, "id")));
  }));
  app.post("/api/platform/products/:id/sessions/:sessionId/revoke", guard(async (c) => {
    const auth = await developer(c, "sensitive");
    return c.json(await revokeProductSession(c.env, auth, param(c, "id"), param(c, "sessionId")));
  }));

  // --- Connect ----------------------------------------------------------
  app.get("/connect/authorize", guard(async (c) => {
    assertPlatformEnabled(c.env);
    await limit(c, "platform:connect-authorize:ip", 60);
    const raw = new URL(c.req.url).searchParams;
    const params = await validateConnectAuthorize(c.env, raw);
    c.set("connectRedirectOrigin", new URL(params.redirectUri).origin);
    return c.html(await connectAuthorizePage(c.env, c.req.raw, params, raw));
  }));
  app.post("/connect/authorize", guard(async (c) => {
    assertPlatformEnabled(c.env);
    await limit(c, "platform:connect-consent:ip", 60);
    const form = new URLSearchParams(await readBoundedText(c.req.raw, BODY_CAP_SMALL_BYTES));
    const redirect = await approveConnectAuthorize(c.env, c.req.raw, form);
    return c.redirect(redirect, 302);
  }));
  app.post("/api/platform/connect/token", guard(async (c) => {
    assertPlatformEnabled(c.env);
    await limit(c, "platform:connect-token:ip", 60);
    const input = await body(c);
    let request = c.req.raw;
    const bodyKey = typeof input.publishable_key === "string" ? input.publishable_key : null;
    if (bodyKey) {
      const headerKey = request.headers.get("x-ownerz-publishable-key");
      const authorization = request.headers.get("authorization");
      if ((headerKey && headerKey !== bodyKey)
        || (authorization && authorization !== `Bearer ${bodyKey}`)) {
        throw new OwnerzError("invalid_authorization", "Conflicting platform credentials were presented", 401);
      }
      if (!headerKey && !authorization) {
        const headers = new Headers(request.headers);
        headers.set("x-ownerz-publishable-key", bodyKey);
        request = new Request(request.url, { method: "POST", headers });
      }
    }
    const resolved = await authenticatePlatformCredential(c.env, request);
    if (!resolved) {
      throw new OwnerzError("invalid_client",
        "Exchange requires the product publishable key (allowlisted origin) or secret key", 401);
    }
    return c.json(await exchangeConnectCode(c.env, request, resolved, input, options));
  }));
  app.get("/api/platform/connect/session", guard(async (c) => {
    const resolved = await credential(c);
    if (resolved.kind !== "session") {
      throw new OwnerzError("invalid_session", "A Connect session token is required", 401);
    }
    return c.json(await connectSessionInfo(c.env, resolved));
  }));
  app.post("/api/platform/connect/revoke", guard(async (c) => {
    const resolved = await credential(c);
    const input = await body(c);
    return c.json(await revokeConnectSession(c.env, resolved,
      typeof input.session_id === "string" ? input.session_id : undefined));
  }));

  // --- Product credential surface ---------------------------------------
  app.get("/api/platform/product", guard(async (c) => {
    const resolved = await credential(c);
    requirePlatformScope(resolved, "platform:read");
    const view = resolved.kind === "secret" ? productView(resolved.product) : publicProductView(resolved.product);
    return c.json({ ...view, credential_kind: resolved.kind, scopes: resolved.scopes });
  }));

  app.post("/api/platform/billing/charge", guard(async (c) => {
    const resolved = await credential(c);
    requirePlatformScope(resolved, "billing:charge");
    if (resolved.kind === "publishable") {
      throw new OwnerzError("insufficient_scope", "Publishable keys cannot charge", 403);
    }
    const input = await body(c);
    const credits = Number(input.credits);
    let userAccountId: string | null = null;
    let authorizationSessionId: string | null = null;
    if (resolved.kind === "session") {
      userAccountId = resolved.accountId;
    } else if (typeof input.subject === "string") {
      const user = await accountForSubject(c.env, resolved.product.id, input.subject);
      if (!user) throw new OwnerzError("subject_not_found", "Unknown subject for this product", 404);
      userAccountId = user.accountId;
      const { userCredits } = splitCredits(resolved.product, Number.isInteger(credits) ? credits : 0);
      if (userCredits > 0) {
        authorizationSessionId = await findActiveGrant(c.env, resolved.product.id, userAccountId, "billing:charge", userCredits);
      }
    }
    return c.json(await chargePlatform(c.env, {
      product: resolved.product, credential: resolved, userAccountId, authorizationSessionId,
      requiredOperationScope: "billing:charge", credits,
      idempotencyKey: input.idempotency_key,
      kind: typeof input.kind === "string" ? input.kind : "platform_charge",
      referenceId: typeof input.reference_id === "string" ? input.reference_id.slice(0, 256) : null,
      inputIdentity: typeof input.description === "string" ? input.description.slice(0, 256) : null,
    }, options));
  }));
  app.post("/api/platform/billing/operations/:id/refund", guard(async (c) => {
    const resolved = await credential(c);
    requirePlatformScope(resolved, "billing:charge");
    if (resolved.kind !== "secret") {
      throw new OwnerzError("insufficient_scope", "Only a secret key can refund a charge", 403);
    }
    return c.json(await refundPlatformCharge(c.env, resolved.product, param(c, "id"), options));
  }));

  // --- Storage ------------------------------------------------------------
  app.post("/api/platform/storage/quote", guard(async (c) => {
    const resolved = await credential(c);
    requirePlatformScope(resolved, "platform:read");
    return c.json(quotePlatformStorage(await body(c)));
  }));
  app.put("/api/platform/storage/object", guard(async (c) => {
    const resolved = await credential(c);
    return c.json(await putPlatformObject(c.env, resolved, await body(c, BODY_CAP_TEXT_BYTES), options));
  }));
  app.get("/api/platform/storage/object", guard(async (c) => {
    const resolved = await credential(c);
    return c.json(await getPlatformObject(c.env, resolved, queryInput(c)));
  }));
  app.delete("/api/platform/storage/object", guard(async (c) => {
    const resolved = await credential(c);
    return c.json(await deletePlatformObject(c.env, resolved, { ...queryInput(c), ...(await body(c)) }));
  }));
  app.get("/api/platform/storage/objects", guard(async (c) => {
    const resolved = await credential(c);
    return c.json(await listPlatformObjects(c.env, resolved, queryInput(c)));
  }));

  // --- Primitives -----------------------------------------------------------
  app.post("/api/platform/channels", guard(async (c) => {
    const resolved = await credential(c);
    return c.json(await createPlatformChannel(c.env, resolved, await body(c), new URL(c.req.url).origin, options), 201);
  }));
  app.post("/api/platform/payment-requests", guard(async (c) => {
    const resolved = await credential(c);
    return c.json(await createPlatformPaymentRequest(c.env, resolved, await body(c), new URL(c.req.url).origin, options), 201);
  }));
  app.post("/api/platform/unlocks", guard(async (c) => {
    const resolved = await credential(c);
    return c.json(await createPlatformUnlock(c.env, resolved, await body(c, BODY_CAP_LARGE_BYTES), new URL(c.req.url).origin, options), 201);
  }));
  app.post("/api/platform/entitlements", guard(async (c) => {
    const resolved = await credential(c);
    return c.json(await grantEntitlement(c.env, resolved, await body(c), options), 201);
  }));
  app.get("/api/platform/entitlements/check", guard(async (c) => {
    const resolved = await credential(c);
    return c.json(await checkEntitlement(c.env, resolved, queryInput(c)));
  }));
  app.get("/api/platform/entitlements", guard(async (c) => {
    const resolved = await credential(c);
    return c.json(await listEntitlements(c.env, resolved, queryInput(c)));
  }));
  app.delete("/api/platform/entitlements", guard(async (c) => {
    const resolved = await credential(c);
    return c.json(await revokeEntitlement(c.env, resolved, { ...queryInput(c), ...(await body(c)) }, options));
  }));

  return app;
}

/**
 * Cron/sweeper hook for the integrator's scheduled handler: recover
 * pending billing, retry due webhooks, purge expired storage/connect
 * state and old claims. Bounded per call; safe to run repeatedly.
 */
export async function cleanupPlatform(env: PlatformEnv, options: PlatformOptions = {}) {
  await ensurePlatformAuxTables(env);
  const billing = await recoverPlatformBilling(env, options);
  const webhooks = await retryPlatformWebhooks(env, options);
  const storage = await cleanupPlatformStorageDetailed(env);
  const connect = await cleanupPlatformConnect(env);
  const ts = Math.floor(Date.now() / 1000);
  const claims = await env.DB.prepare(
    `DELETE FROM platform_idempotency_claims
      WHERE kind IN ('channel', 'unlock', 'payment_request')
        AND ((status = 'failed' AND updated_at < ?) OR (status = 'completed' AND updated_at < ?))`,
  ).bind(ts - 30 * 86400, ts - 400 * 86400).run();
  return { billing, webhooks, storage, connect, claims_pruned: Number(claims.meta.changes ?? 0) };
}

export function mountPlatform(app: Hono<{ Bindings: Env }>, options: PlatformOptions = {}): void {
  app.route("/", createPlatformApp(options) as unknown as Hono<{ Bindings: Env }>);
}
