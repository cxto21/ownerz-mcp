import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { Hono } from "hono";
import { z } from "zod";
import { TOOLS, findTool, searchTools } from "./catalog";
import { authenticate, createPrivateTopup, createTopup, topupQuote, driveBackupManifest, exportEvidence, freeMailOrderDraft, getBalance, claimTrialKey, getJob, linkProtonEmail, listActivity, listJobs, protonStatus, quote, receiptEmailDraft, requireAuth, requireScope, runTool, simulateMailOrder } from "./core";
import { OwnerzError, type AuthContext, type Env } from "./types";
import { createChallenge, verifyChallenge, verifyTopup } from "./wallet";
import { approveMailOrder, getMailOrder, importMailOrder, listMailOrders, mailResultDraft, rejectMailOrder, type MailImportInput } from "./mail";
import { applySecurityHeaders, assertExportSafe, assertOperationEnabled, cleanupExpiredSecurityData, clientIp, confirmAccountDeletion, enforceRateLimitPolicy, getAccountExportManifest, createApiKey, listApiKeys, recordAuditEvent, requestAccountDeletion, revokeApiKey, rotateApiKey, validateSecurityConfig, type Operation } from "./security";
import { buildErc8257Manifest } from "./distribution";
import { developersPage, pricingPage, privacyPage, statusPage, supportPage, termsPage } from "./pages";
import { appPage, seasonPage } from "./app-page";
import { agentPage, chatsPage } from "./agent-chats-page";
import { checkFraming, RESPONSIVE_DEVICES, screenshotMode } from "./responsive";
import { paymentDestination, pricingEquivalence } from "./pricing";
import { readPoolFee } from "./payments";
import { OG_IMAGE_KV_KEY, SITE_TITLE, webManifest } from "./site-meta";
import { AGENT_INSTALL_MD, AUTH_MD, LLMS_TXT, SKILL_MD, homePage } from "./web";
import { turnstileEnabled, verifyTurnstile } from "./turnstile";
import { createPaymentLink, createPaymentLinkIntent, getPublicPaymentLink, listPaymentLinks, payPage, quotePaymentLinkAsset, paymentLinksPage, verifyPaymentLink, releasePaymentLinkIntent } from "./payment-links";
import { BADGE_MAX_SIGNATURE_FELTS, badgesPage, claimPage, createSoulboundBadge, getPublicBadge, listSoulboundBadges, recordSoulboundClaim, soulboundContractAddress, verifySoulboundBadge } from "./soulbound";
import { buyZorSession, extendZorSession, zorAsset, zorBrowse, zorFetch, zorSessionStatus, ZOR_PACKS } from "./zor-sessions";
import { cleanupHostedMemories, extendHostedMemory, forgetHosted, hostedMemoryNotifications, listHostedMemories, quoteHostedMemory, recallHosted, rememberHosted } from "./hosted-memory";
import {
  acceptChannelMemberInvite, channelMemberIdentityChallenge, createChannelMemberInvite,
  decideChannelMemberClaim, enableChannelMemberAccess, enterChannelAsMember,
  linkChannelSoulboundProof, listChannelApprovalQueue, listChannelMembers,
  revokeChannelMember, revokeChannelMemberInvite, rotateChannelEpoch,
  updateChannelMember, verifyChannelMemberIdentity, wrapChannelEpochForMember,
} from "./channel-member-access";
import { channelGateChallenge, channelIdentityChallenge, channelPage, cleanupPrivateChannels, clearChannelIdentity, createChannelPaymentLink, createPrivateChannel, deleteChannelKeyEnvelope, deletePrivateChannel, downloadChannelFile, extendPrivateChannel, getChannelKeyEnvelope, joinPrivateChannel, listChannelMessages, listChannelPayments, listPrivateChannels, postChannelMessage, quoteChannelFile, quoteChannelKeyEnvelope, saveChannelKeyEnvelope, tokenGateStatus, uploadChannelFile, verifyChannelGate, verifyChannelIdentity } from "./private-channels";
import { deleteChannelRecoveryKey, getChannelRecoveryKey, registerChannelRecoveryKey } from "./channel-key-recovery";
import { cleanupPaidFileUnlocks, createPaidFileUnlock, createPaidFileUnlockIntent, downloadPaidFileUnlock, releasePaidFileUnlockIntent, getPublicPaidFileUnlock, listPaidFileUnlocks, quotePaidFileUnlock, quotePaidFileUnlockAsset, quotePaidFileUnlockExtension, extendPaidFileUnlock, unlockPage, verifyPaidFileUnlock } from "./paid-file-unlock";
import { checkUsername, listUsernames, registerUsername, resolveUsername, usernameRegistrationChallenge, usernameChallenge, usernameProfilePage, verifyUsername } from "./usernames";
import { clearSessionCookieHeader, rebindWebSession, requireFreshSignature, revokeWebSession, sessionCookieHeader, touchWebSession, STEP_UP_WINDOW_SECONDS } from "./session";
import { claimCreatorCredits, contributionsEnabled, creatorEarnings } from "./tool-revenue";
import { completePrivacyBridgeIntent, createPrivacyBridgeIntent, getPrivacyBridgeIntent, listPrivacyBridgeIntents, planPrivacyBridge, privacyBridgeStatus, recordPrivacyBridgeBurn } from "./privacy-bridge";
import { privateAgentChat, privateAgentModels, privateAgentStatus, privateAgentToolCall } from "./private-agent-runtime";
import { cleanupSecretStorage, deleteSecretStorageItem, extendSecretStorageItem, fetchSecretStorageEnvelope, listSecretStorageItems, quoteSecretStorage, storeSecretStorageItem } from "./secret-storage";
import { protonTranslate, protonTranslateStatus } from "./proton-translate";
import { redactSecrets } from "./secret-redaction";
import { claimReferral, confirmTelegramLink, createTelegramLinkCode, recordShareClick, seasonHistory, seasonStatus, submitSocialProof, telegramGate, telegramSetupStatus, telegramWebhook, setupTelegramWebhook } from "./season";
import { a2aMessageSend, agentDetail, agentsPage, listAgents, ownerzAgentCard, ownerzRegistrationFile, type AgentNetwork } from "./agents-explorer";
import { listTools, toolDetail, toolsPage } from "./tools-explorer";
import { robotsTxt, seoLandingPage, seoTools, sitemapXml, SEO_SLUG_ALIASES } from "./seo-landings";
import { toolPath } from "./tool-routes";
import { externalToolDetail, listExternalTools } from "./external-tools";
import { consumeToolPaymentAccess, createToolPaymentQuote, verifyToolPayment } from "./external-tool-payments";
import { completeSignIntent, createSignIntent, getSignIntent, signIntentPage } from "./sign-intents";
import { approveSecretGrant, cleanupSecretVault, deleteSecret, fetchGrantedSecret, fetchSecretEnvelope, listSecretGrants, listSecrets, quoteSecretVault, requestSecretGrant, revokeSecretGrant, secretVaultAudit, storeSecret } from "./secret-vault";
import { secretVaultPage } from "./secret-vault-page";
import { answerProjectQuestion, createProject, createProjectItem, deleteProject, deleteProjectItem, exportProjectMemory, getProject, getProjectBoard, getProjectItem, listProjectInbox, listProjectItems, listProjects, moveProjectTask, quoteProjectMemory, searchProjectMemory, updateProject, updateProjectItem } from "./project-memory";
import { projectMemoryPage } from "./project-memory-page";
import { appendProjectJournalEntry, getProjectJournalSnapshot, listProjectJournalEntries, verifyProjectJournal } from "./project-journal";
import { projectCatalogTool, projectOpenApiPathItem } from "./tool-projections";
import { evaluateBuyerPolicy } from "./buyer-policy";
import { computeButterflyReputation } from "./butterfly-reputation";
import { acceptTradeRoom, addTradePortion, cancelTradeRoom, confirmTradeRoom, createTradeRoom, getTradeRoom, listTradeChatMessages, postTradeChatMessage, removeTradePortion, updateTradePortion } from "./trade-room";
import { tradeRoomPage } from "./trade-room-page";
import { listMarketplace, marketplacePage, reportMarketplaceDispute } from "./marketplace";
import { cancelMarketplaceOrder, confirmMarketplaceOrder, createMarketplaceOrder, createMarketplaceOrderIntent, disputeMarketplaceOrder, downloadMarketplaceOrder, getMarketplaceOrder, listMarketplaceSales, releaseMarketplaceOrder, releaseMarketplaceOrderIntent, resolveMarketplaceDispute, updateMarketplaceListingTerms, verifyMarketplaceOrder } from "./marketplace-orders";
import { mediaStudioPage } from "./media-studio-page";
import { expiryCenterPage } from "./expiry-page";
import { everydayToolPage } from "./everyday-page";
import { chinchonScorekeeperPage } from "./scorekeeper-page";
import { everydayTool } from "./everyday-definitions";
import { createEverydayObject, deleteEverydayObject, everydayPublicRespond, everydayPublicResponse, extendEverydayObject, getEverydayObjectResults, listEverydayObjects, type EverydayObjectKind } from "./everyday-objects";
import { bulkExtendItems, bulkQuoteExtend, cleanupExpiryExtensions, EXPIRY_ITEM_TYPES, extendExpiringItem, expiringSoonCount, listExpiringItems, quoteExtendItem } from "./expiry-center";
import { cancelMediaEditLink, cancelMediaEditLinkByBearer, cleanupMediaEditLinks, completeMediaEditLink, createMediaEditLink, getMediaEditLinkStatus, listMyMediaEdits, openMediaEditLink } from "./media-edit-links";
import { blindRelayPage, blindRelayUpgrade, listBlindNodes, pollBlindMessages, registerBlindNode, sendBlindMessage } from "./blind-relay";
export { BlindRelayDO } from "./blind-relay-do";
import { BODY_CAP_LARGE_BYTES, BODY_CAP_SMALL_BYTES, BODY_CAP_TEXT_BYTES, billingStatusForError, logStructuredError, readBoundedBody, readBoundedJson, readBoundedJsonOrEmpty, readBoundedText } from "./http-helpers";
import { ownerzStarknetManifestConfig, starknetToolRegistryLinks } from "./starknet-tool-registry";
import { assertBodyNetworkMatchesAuth, authNetwork } from "./network";
import { dispatchOpsAlert, operationalStatus, reconciliationReport, recordEscrowRelease, releaseOwedReport, type OpsEnv } from "./ops-guard";
import { getNetworkBalance } from "./balances";
import { setOperationalBlock } from "./security";
import { fromBase64, pqcStatus, sha512Hex, timingSafeEqual } from "./crypto";
import { mountPlatform } from "./platform";
import { mountPlatformConsole } from "./platform/console";
import { approveAuthorize, authorizationServerMetadata, authorizeErrorRedirect, authorizePage, cleanupOAuth, listOAuthGrants, OAuthError, oauthErrorPage, protectedResourceMetadata, registerClient, revokeEndpoint, revokeOAuthGrant, tokenEndpoint, validateAuthorize } from "./oauth";

const VERSION = "0.33.12";
const app = new Hono<{ Bindings: Env }>();
mountPlatform(app);
mountPlatformConsole(app);

async function guard(env: Env, operation: Operation, request: Request, auth?: AuthContext | null) {
  const requestId = request.headers.get("x-request-id") ?? undefined;
  await assertOperationEnabled(env, operation, { requestId, accountId: auth?.accountId });
  if (operation === "quote") await enforceRateLimitPolicy(env, "quote_per_ip", clientIp(request), { requestId });
  if (operation === "trial_key") await enforceRateLimitPolicy(env, "trial_key_per_ip", clientIp(request), { requestId });
  if (auth && operation === "tool_execution") {
    await enforceRateLimitPolicy(env, "run_per_account", auth.accountId, { requestId, accountId: auth.accountId });
    await enforceRateLimitPolicy(env, "run_per_api_key", auth.apiKeyId, { requestId, accountId: auth.accountId });
  }
  if (auth && operation === "topup") await enforceRateLimitPolicy(env, "topup_per_account", auth.accountId, { requestId, accountId: auth.accountId });
  if (auth && operation === "channel_payment") await enforceRateLimitPolicy(env, "channel_payment_per_account", auth.accountId, { requestId, accountId: auth.accountId });
  if (auth && operation === "mail_simulation") await enforceRateLimitPolicy(env, "mail_simulation_per_account", auth.accountId, { requestId, accountId: auth.accountId });
  if (auth && operation === "account_export") await enforceRateLimitPolicy(env, "export_per_account", auth.accountId, { requestId, accountId: auth.accountId });
  if (auth && operation === "account_deletion") await enforceRateLimitPolicy(env, "deletion_per_account", auth.accountId, { requestId, accountId: auth.accountId });
}

function pageOptions(env: Env, origin: string) {
  const destination = paymentDestination(env);
  return {
    origin,
    version: VERSION,
    updatedAt: "December 18, 2026",
    supportEmail: env.OWNERZ_SUPPORT_EMAIL,
    checkoutContractAddress: destination.checkoutContractAddress ?? undefined,
    strk20HelperAddress: destination.strk20HelperAddress ?? undefined,
    paymentsEnabled: destination.paymentsEnabled,
  };
}

function jsonError(error: unknown, requestId: string = crypto.randomUUID()) {
  if (error instanceof OwnerzError) {
    return Response.json(
      {
        type: `https://ownerz.pages.dev/problems/${error.code}`,
        title: error.code,
        status: error.status,
        detail: redactSecrets(error.message),
        code: error.code,
        request_id: requestId,
        retryable: error.status >= 500 || error.code === "payment_not_final",
        billing_status: billingStatusForError(error),
        ...error.details,
      },
      { status: error.status, headers: { "content-type": "application/problem+json", "cache-control": "no-store", "x-request-id": requestId,
        ...(error.details.retry_after_seconds ? { "retry-after": String(error.details.retry_after_seconds) } : {}) } },
    );
  }
  logStructuredError("http", error);
  return Response.json(
    { type: "about:blank", title: "internal_error", status: 500, detail: "Internal error", code: "internal_error", request_id: requestId, retryable: false, billing_status: "unknown" },
    { status: 500, headers: { "content-type": "application/problem+json", "cache-control": "no-store", "x-request-id": requestId } },
  );
}

app.use("*", async (c, next) => {
  // Sliding web-session renewal (at most hourly): sign once, stay signed in.
  if (c.req.path.startsWith("/api/")) {
    const renewed = await touchWebSession(c.env, c.req.raw).catch(() => null);
    if (renewed) c.header("set-cookie", renewed);
  }
  const requestId = c.req.header("x-request-id") || crypto.randomUUID();
  c.header("x-request-id", requestId);
  await next();
  // 101 WebSocket upgrades (Blind Relay) carry immutable headers;
  // mutating them throws and kills the socket. The upgrade response
  // has no body to protect, so header policy skips it.
  if (c.res.status === 101) return;
  applySecurityHeaders(c.res.headers);
  // The home catalog embeds the workspace same-origin only. Every other
  // route keeps frame-ancestors 'none' / X-Frame-Options DENY.
  if (c.req.path === "/app" && new URL(c.req.url).searchParams.get("embed") === "1") {
    c.res.headers.set("x-frame-options", "SAMEORIGIN");
    const csp = c.res.headers.get("content-security-policy") || "";
    c.res.headers.set("content-security-policy", csp.replace("frame-ancestors 'none'", "frame-ancestors 'self'"));
  }
  // Media Studio is the one surface that may use camera/microphone,
  // and only after an explicit tap in the page. Every other route
  // keeps camera=(), microphone=() from the global policy.
  if (c.req.path === "/everyday/screen_recorder") {
    c.res.headers.set("permissions-policy",
      "camera=(), microphone=(self), display-capture=(self), geolocation=(), payment=(self), usb=(), serial=(), bluetooth=()");
  }
  if (c.req.path === "/media-studio" || c.req.path.startsWith("/media-studio/edit/")) {
    c.res.headers.set("permissions-policy",
      "camera=(self), microphone=(self), geolocation=(), payment=(self), usb=(), serial=(), bluetooth=()");
  }
  // HTML and API responses are never cached: a stale cached page once
  // hid the one-time API-key popup fix, and key/session responses must
  // not sit in any browser or intermediary cache.
  const contentType = c.res.headers.get("content-type") ?? "";
  if (
    contentType.includes("text/html") || c.req.path.startsWith("/api/") ||
    c.req.path === "/mcp" || c.req.path.startsWith("/oauth/")
  ) {
    c.res.headers.set("cache-control", "no-store");
    const vary = c.res.headers.get("vary");
    c.res.headers.set("vary", vary ? `${vary}, Authorization, Cookie` : "Authorization, Cookie");
  }
  if (c.req.path === "/oauth/authorize") {
    const csp = c.res.headers.get("content-security-policy") ?? "";
    c.res.headers.set("content-security-policy",
      csp.replace("form-action 'self'", "form-action 'self' https: http://localhost:* http://127.0.0.1:*"));
  }
});

app.get("/", (c) => {
  const destination = paymentDestination(c.env);
  return c.html(homePage(new URL(c.req.url).origin, turnstileEnabled(c.env) ? c.env.TURNSTILE_SITE_KEY : "", {
    checkoutContractAddress: destination.checkoutContractAddress,
    strk20HelperAddress: destination.strk20HelperAddress,
    paymentsEnabled: destination.paymentsEnabled,
  }));
});
// Background/favicon live in KV (base64, background source in public/ownerz-cosmic-background.webp and
// src/favicon.ts) to keep the Worker bundle under the deploy limit.
const kvAsset = (key: string, type: string) => async (c: any) => {
  const b64 = await c.env.KV.get(key).catch(() => null);
  if (!b64) return c.text("Not found", 404);
  return new Response(fromBase64(b64).buffer as ArrayBuffer, { headers: { "content-type": type, "cache-control": "public, max-age=86400" } });
};
app.get("/assets/ownerz_cosmic_background.png", kvAsset("ownerz-background-v2.webp.b64", "image/webp"));
app.get("/assets/ownerz-og.jpg", async (c) => {
  // Served from KV so the 1200x630 card stays out of the Worker bundle.
  const card = await c.env.KV.get(OG_IMAGE_KV_KEY, "arrayBuffer").catch(() => null);
  if (!card) return c.text("Not found", 404);
  return new Response(card, { headers: { "content-type": "image/jpeg", "cache-control": "public, max-age=86400" } });
});
// Logo/butterfly live in KV (base64, source in src/logo.ts and
// src/butterfly.ts) to keep the Worker bundle under the deploy limit.
const kvWebp = (key: string) => async (c: any) => {
  const b64 = await c.env.KV.get(key).catch(() => null);
  if (!b64) return c.text("Not found", 404);
  return new Response(fromBase64(b64).buffer as ArrayBuffer, { headers: { "content-type": "image/webp", "cache-control": "public, max-age=86400" } });
};
app.get("/assets/ownerz_logotype.webp", kvWebp("ownerz-logotype-v1.webp.b64"));
const faviconResponse = (size: number) => kvAsset(`ownerz-favicon-${size}-v1.png.b64`, "image/png");
app.get("/assets/ownerz-butterfly-favicon.png", faviconResponse(512));
for (const size of [16, 32, 48, 180, 192, 512]) {
  app.get(`/assets/ownerz-butterfly-favicon-${size}.png`, faviconResponse(size));
}
app.get("/favicon.ico", faviconResponse(48));
app.get("/manifest.webmanifest", (c) => c.json(webManifest(new URL(c.req.url).origin), 200, { "content-type": "application/manifest+json" }));
app.get("/assets/ownerz-butterfly.webp", kvWebp("ownerz-butterfly-v1.webp.b64"));
// ERC candidate images live in KV (base64) to keep the Worker bundle
// under the deploy limit; original assets, recompressed only.
const ercImage = (key: string) => async (c: any) => {
  const b64 = await c.env.KV.get(key).catch(() => null);
  if (!b64) return c.text("Not found", 404);
  return new Response(fromBase64(b64).buffer as ArrayBuffer, { headers: { "content-type": "image/jpeg", "cache-control": "public, max-age=86400" } });
};
app.get("/public/ownerz-erc-icon.png", ercImage("ownerz-erc-icon-v1.jpg.b64"));
app.get("/public/ownerz-erc-featured.png", ercImage("ownerz-erc-featured-v1.jpg.b64"));
app.get("/preview-flap", (c) => c.redirect("/", 302));
app.get("/assets/ownerz-butterfly-animated.glb", (c) => c.redirect("/", 302));
// Wallet bundle lives in KV (gzip base64, source in src/wallet-bundle.ts)
// to keep the Worker bundle under the deploy limit, like the assets above.
app.get("/assets/wallet.js", async (c) => {
  const b64 = await c.env.KV.get("ownerz-wallet-v1.js.gz.b64").catch(() => null);
  if (!b64) return c.text("Not found", 404);
  return new Response(new Blob([fromBase64(b64).buffer as ArrayBuffer]).stream().pipeThrough(new DecompressionStream("gzip")), { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=86400, immutable" } });
});
app.get("/preview-butterfly", (c) => c.redirect("/", 302));
app.get("/preview-orbital", (c) => c.redirect("/", 302));
app.get("/preview-scroll", (c) => c.redirect("/", 302));
app.get("/app", (c) => {
  const url = new URL(c.req.url);
  const tool = url.searchParams.get("tool") || "";
  // Home is the canonical catalog. /app remains a legacy alias, except
  // embed=1 which serves the workspace iframe used by the home overlay.
  if (url.searchParams.get("embed") === "1") return c.html(appPage(url.origin, true));
  if (tool === "season_1") {
    const ref = url.searchParams.get("ref");
    return c.redirect(ref ? `/season-1?ref=${encodeURIComponent(ref)}` : "/season-1", 302);
  }
  if (tool === "private_agent") {
    const session = url.searchParams.get("s");
    return c.redirect(session ? `/agent?s=${encodeURIComponent(session)}` : "/agent", 302);
  }
  if (tool && tool !== "private_channels") {
    const target = toolPath(tool);
    // Preserve deep-link parameters (amount, returnTo, filter, ref...)
    // on modal/focused destinations without duplicating tool itself.
    const dest = new URL(target, url.origin);
    for (const [key, value] of url.searchParams) {
      if (key !== "tool" && key !== "embed" && !dest.searchParams.has(key)) dest.searchParams.append(key, value);
    }
    return c.redirect(dest.pathname + dest.search + dest.hash, 302);
  }
  const dest = new URL("/", url.origin);
  for (const [key, value] of url.searchParams) if (key !== "embed") dest.searchParams.append(key, value);
  dest.hash = "catalog";
  return c.redirect(dest.pathname + dest.search + dest.hash, 302);
});
app.get("/agent", (c) => c.html(agentPage(new URL(c.req.url).origin)));
app.get("/private-agent", (c) => c.redirect("/agent", 302));
app.get("/chats", (c) => c.html(chatsPage(new URL(c.req.url).origin)));
app.get("/private-chats", (c) => c.redirect("/chats", 302));
app.get("/channels", (c) => c.redirect("/chats", 302));
app.get("/season-1", (c) => c.html(seasonPage(new URL(c.req.url).origin)));
const marketplaceOptions = (u: URL) => ({ sort: u.searchParams.get("sort") ?? undefined, minAgeDays: Number(u.searchParams.get("min_age_days") ?? 0), minReputation: Number(u.searchParams.get("min_reputation") ?? 0), badge: u.searchParams.get("badge") ?? undefined });
app.get("/marketplace", async (c) => { const u=new URL(c.req.url); const net=u.searchParams.get("network")==="mainnet"?"starknet-mainnet":"starknet-sepolia"; return c.html(await marketplacePage(c.env,u.origin,u.searchParams.get("q")??"",net,marketplaceOptions(u))); });
app.get("/api/marketplace", async (c) => { const u=new URL(c.req.url); const net=u.searchParams.get("network")==="mainnet"?"starknet-mainnet":"starknet-sepolia"; return c.json(await listMarketplace(c.env,u.searchParams.get("q")??"",net,marketplaceOptions(u))); });
app.post("/api/marketplace/listings/:id/extend/quote", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES);
    return c.json(await quotePaidFileUnlockExtension(c.env, auth, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/marketplace/listings/:id/extend", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await extendPaidFileUnlock(c.env, auth, c.req.param("id"), body, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.post("/api/marketplace/:id/dispute", async (c) => c.json(await reportMarketplaceDispute(c.env,c.req.param("id"),(await c.req.json().catch(()=>({}))) as Record<string,unknown>)));
// Marketplace multi-buyer orders (migrations 0045+0048): Sepolia
// CheckoutV3 escrow/helper wired in src/marketplace-orders.ts, gated
// by MARKETPLACE_ORDERS_ENABLED; mainnet marketplace not promised.
app.post("/api/marketplace/listings/:id/orders", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "payment_link_per_ip", clientIp(c.req.raw), {});
    const auth = await authenticate(c.env, c.req.raw).catch(() => null);
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES);
    return c.json(await createMarketplaceOrder(c.env, c.req.param("id"), body, new URL(c.req.url).origin, auth));
  } catch (error) { return jsonError(error); }
});
app.post("/api/marketplace/listings/:id/terms", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await updateMarketplaceListingTerms(c.env, auth, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.get("/api/marketplace/sales", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await listMarketplaceSales(c.env, auth, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.get("/api/marketplace/orders/:id", async (c) => {
  try {
    const auth = await authenticate(c.env, c.req.raw).catch(() => null);
    return c.json(await getMarketplaceOrder(c.env, c.req.param("id"),
      { claim_token: c.req.header("x-ownerz-claim-token") ?? "" }, new URL(c.req.url).origin, auth));
  } catch (error) { return jsonError(error); }
});
app.post("/api/marketplace/orders/:id/intent", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "payment_link_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await createMarketplaceOrderIntent(c.env, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/marketplace/orders/:id/intent/release", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "payment_link_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await releaseMarketplaceOrderIntent(c.env, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/marketplace/orders/:id/verify", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "payment_link_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await verifyMarketplaceOrder(c.env, c.req.param("id"), body, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.post("/api/marketplace/orders/:id/confirm", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "payment_link_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await confirmMarketplaceOrder(c.env, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.get("/marketplace/orders/:id", async (c) => {
  // Sign-intent landing for marketplace orders. No claim token in the
  // URL and no order data here: signing calldata is issued only by
  // the claim-token intent/confirm/dispute endpoints.
  const id = c.req.param("id");
  if (!/^order_[a-f0-9]{32}$/.test(id)) return c.text("Order not found", 404);
  return c.html(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Ownerz - Marketplace order</title></head><body style="margin:0;background:#02040a;color:#eef3ff;font-family:Inter,system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;padding:20px;box-sizing:border-box"><main style="max-width:520px;border:1px solid rgba(91,112,168,.35);padding:28px"><h1>Marketplace order</h1><p>Starknet Sepolia testnet pilot. This page carries no claim token and no order data.</p><p>Your agent or checkout session requests sign-ready CheckoutV3 calldata from the order intent endpoint with your claim token, you sign in your own wallet, then the transaction hash is verified against the escrow event. Never share your claim token in a URL.</p><p><code>${id}</code></p></main></body></html>`);
});
app.post("/api/marketplace/orders/:id/download", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "channel_file_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES);
    return c.json(await downloadMarketplaceOrder(c.env, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/marketplace/orders/:id/dispute", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "payment_link_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await disputeMarketplaceOrder(c.env, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/marketplace/orders/:id/cancel", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "payment_link_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES);
    return c.json(await cancelMarketplaceOrder(c.env, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.get("/blind-relay", (c) => c.html(blindRelayPage()));
app.get("/media-studio", (c) => c.html(mediaStudioPage()));
app.get("/media-studio/edit/:id", (c) => c.html(mediaStudioPage()));
// Agent-prepared Media Studio edit links: authenticated create/poll/cancel;
// bearer-token open/complete/cancel for the human. Metadata only, never media.
app.post("/api/media-edit-links", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    requireScope(auth, "tools:run");
    await enforceRateLimitPolicy(c.env, "media_edit_create_per_account", auth.accountId, { accountId: auth.accountId });
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    assertBodyNetworkMatchesAuth(auth, body);
    return c.json(await createMediaEditLink(c.env, auth, body, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.get("/api/media-edits", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await enforceRateLimitPolicy(c.env, "media_edit_poll_per_account", auth.accountId, { accountId: auth.accountId });
    return c.json(await listMyMediaEdits(c.env, auth, new URL(c.req.url).origin,
      c.req.query("limit"), c.req.query("offset")));
  } catch (error) { return jsonError(error); }
});
app.get("/api/media-edit-links/:id", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    requireScope(auth, "tools:run");
    await enforceRateLimitPolicy(c.env, "media_edit_poll_per_account", auth.accountId, { accountId: auth.accountId });
    return c.json(await getMediaEditLinkStatus(c.env, auth, c.req.param("id"), new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.post("/api/media-edit-links/:id/cancel", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "media_edit_bearer_per_ip", clientIp(c.req.raw), {});
    if (c.req.header("x-ownerz-csrf") !== "1") throw new OwnerzError("csrf_required", "Missing CSRF header", 403);
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    if (typeof body.token === "string" && body.token) {
      return c.json(await cancelMediaEditLinkByBearer(c.env, c.req.param("id"), body.token, new URL(c.req.url).origin));
    }
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    requireScope(auth, "tools:run");
    return c.json(await cancelMediaEditLink(c.env, auth, c.req.param("id"), new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.post("/api/media-edit-links/:id/open", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "media_edit_bearer_per_ip", clientIp(c.req.raw), {});
    if (c.req.header("x-ownerz-csrf") !== "1") throw new OwnerzError("csrf_required", "Missing CSRF header", 403);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await openMediaEditLink(c.env, c.req.param("id"), body.token));
  } catch (error) { return jsonError(error); }
});
app.post("/api/media-edit-links/:id/complete", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "media_edit_bearer_per_ip", clientIp(c.req.raw), {});
    if (c.req.header("x-ownerz-csrf") !== "1") throw new OwnerzError("csrf_required", "Missing CSRF header", 403);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await completeMediaEditLink(c.env, c.req.param("id"), body, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.get("/expiring", (c) => c.html(expiryCenterPage()));
app.get("/chinchon", (c) => c.html(chinchonScorekeeperPage()));
app.get("/everyday/:tool", (c) => {
  const tool = everydayTool(c.req.param("tool"));
  if (!tool) return c.text("Not found", 404);
  if (tool.id === "chinchon_scorekeeper") return c.html(chinchonScorekeeperPage());
  return c.html(everydayToolPage(tool.id));
});
app.post("/api/everyday-objects", async (c) => {
  try {
    if (c.req.header("x-ownerz-csrf") !== "1") throw new OwnerzError("csrf_required", "Missing CSRF header", 403);
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    assertBodyNetworkMatchesAuth(auth, body);
    return c.json(await createEverydayObject(c.env, auth, body, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.get("/api/everyday-objects", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await listEverydayObjects(c.env, auth, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.get("/api/everyday-objects/:id/results", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await getEverydayObjectResults(c.env, auth, c.req.param("id")));
  } catch (error) { return jsonError(error); }
});
app.post("/api/everyday-objects/:id/extend", async (c) => {
  try {
    if (c.req.header("x-ownerz-csrf") !== "1") throw new OwnerzError("csrf_required", "Missing CSRF header", 403);
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await extendEverydayObject(c.env, auth, c.req.param("id"), body.days, body.quote_only === true));
  } catch (error) { return jsonError(error); }
});
app.delete("/api/everyday-objects/:id", async (c) => {
  try {
    if (c.req.header("x-ownerz-csrf") !== "1") throw new OwnerzError("csrf_required", "Missing CSRF header", 403);
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await deleteEverydayObject(c.env, auth, c.req.param("id")));
  } catch (error) { return jsonError(error); }
});
for (const [prefix, kind] of [["s", "short_link"], ["b", "bio_page"], ["p", "poll_maker"], ["f", "form_builder"], ["book", "booking_page"]] as const) {
  app.get(`/${prefix}/:slug`, async (c) => everydayPublicResponse(c.env, kind as EverydayObjectKind, c.req.param("slug")));
  app.post(`/${prefix}/:slug/respond`, async (c) => {
    try { return c.json(await everydayPublicRespond(c.env, kind as EverydayObjectKind, c.req.param("slug"), c.req.raw)); }
    catch (error) { return jsonError(error); }
  });
}

app.get("/renewals", (c) => c.redirect("/expiring", 302));
// Expiry Center: account/network-scoped deadlines, metadata only.
// List/quote free; extend reuses each object's exact quote/extend path.
app.get("/api/expiring", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await enforceRateLimitPolicy(c.env, "expiry_list_per_account", auth.accountId, { accountId: auth.accountId });
    return c.json(await listExpiringItems(c.env, auth, {
      window: c.req.query("window"), type: c.req.query("type"),
      extendable_only: c.req.query("extendable_only"), status: c.req.query("status"),
      search: c.req.query("search"), sort: c.req.query("sort"),
      limit: c.req.query("limit"), offset: c.req.query("offset"),
    }, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.get("/api/expiring/count", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await enforceRateLimitPolicy(c.env, "expiry_list_per_account", auth.accountId, { accountId: auth.accountId });
    return c.json({ expiring_soon_count: await expiringSoonCount(c.env, auth),
      network: authNetwork(auth), window_days: 7 });
  } catch (error) { return jsonError(error); }
});
app.post("/api/expiring/quote", async (c) => {
  try {
    if (c.req.header("x-ownerz-csrf") !== "1") throw new OwnerzError("csrf_required", "Missing CSRF header", 403);
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await enforceRateLimitPolicy(c.env, "expiry_list_per_account", auth.accountId, { accountId: auth.accountId });
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    assertBodyNetworkMatchesAuth(auth, body);
    return c.json(await quoteExtendItem(c.env, auth, body, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.post("/api/expiring/extend", async (c) => {
  try {
    if (c.req.header("x-ownerz-csrf") !== "1") throw new OwnerzError("csrf_required", "Missing CSRF header", 403);
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    await enforceRateLimitPolicy(c.env, "expiry_extend_per_account", auth.accountId, { accountId: auth.accountId });
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    assertBodyNetworkMatchesAuth(auth, body);
    return c.json(await extendExpiringItem(c.env, auth, body, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.post("/api/expiring/bulk-quote", async (c) => {
  try {
    if (c.req.header("x-ownerz-csrf") !== "1") throw new OwnerzError("csrf_required", "Missing CSRF header", 403);
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await enforceRateLimitPolicy(c.env, "expiry_list_per_account", auth.accountId, { accountId: auth.accountId });
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    assertBodyNetworkMatchesAuth(auth, body);
    return c.json(await bulkQuoteExtend(c.env, auth, body, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.post("/api/expiring/bulk-extend", async (c) => {
  try {
    if (c.req.header("x-ownerz-csrf") !== "1") throw new OwnerzError("csrf_required", "Missing CSRF header", 403);
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    await enforceRateLimitPolicy(c.env, "expiry_extend_per_account", auth.accountId, { accountId: auth.accountId });
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    assertBodyNetworkMatchesAuth(auth, body);
    return c.json(await bulkExtendItems(c.env, auth, body, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.get("/assets/dropdown.js", async (c) => { const js = await c.env.KV.get("ownerz-dropdown-v1.js").catch(() => null); if (!js) return c.text("Not found", 404); return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=86400" } }); });
app.get("/assets/everyday.js", async (c) => { const js = await c.env.KV.get("ownerz-everyday-v1.js").catch(() => null); if (!js) return c.text("Not found", 404); return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=86400" } }); });
app.get("/assets/media-studio.js", async (c) => { const js = await c.env.KV.get("ownerz-media-studio-v1.js").catch(() => null); if (!js) return c.text("Not found", 404); return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=86400" } }); });
app.get("/assets/app.js", async (c) => { const js = await c.env.KV.get("ownerz-app-v1.js").catch(() => null); if (!js) return c.text("Not found", 404); return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=86400" } }); });
app.get("/assets/channel.js", async (c) => { const js = await c.env.KV.get("ownerz-channel-v1.js").catch(() => null); if (!js) return c.text("Not found", 404); return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=86400" } }); });
app.get("/assets/expiry.js", async (c) => { const js = await c.env.KV.get("ownerz-expiry-v1.js").catch(() => null); if (!js) return c.text("Not found", 404); return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=86400" } }); });
app.get("/assets/project-memory.js", async (c) => { const js = await c.env.KV.get("ownerz-project-memory-v1.js").catch(() => null); if (!js) return c.text("Not found", 404); return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=86400" } }); });
app.get("/assets/trade.js", async (c) => { const js = await c.env.KV.get("ownerz-trade-v1.js").catch(() => null); if (!js) return c.text("Not found", 404); return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=86400" } }); });
app.get("/assets/home.js", async (c) => { const js = await c.env.KV.get("ownerz-home-v1.js").catch(() => null); if (!js) return c.text("Not found", 404); return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=86400" } }); });
app.get("/assets/blind-relay.js", async (c) => { const b64 = await c.env.KV.get("ownerz-blind-relay-v1.js.gz.b64").catch(() => null); if (!b64) return c.text("Not found", 404); return new Response(new Blob([fromBase64(b64).buffer as ArrayBuffer]).stream().pipeThrough(new DecompressionStream("gzip")), { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=86400, immutable" } }); });
app.get("/assets/marketplace-extend.js", async (c) => { const js = await c.env.KV.get("ownerz-marketplace-extend-v1.js").catch(() => null); if (!js) return c.text("Not found", 404); return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=86400" } }); });
app.post("/api/blind-relay/nodes", async (c) => { try { const auth = requireAuth(await authenticate(c.env, c.req.raw)); return c.json(await registerBlindNode(c.env, auth, await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES))); } catch (error) { return jsonError(error); } });
app.get("/api/blind-relay/nodes", async (c) => { try { const auth = requireAuth(await authenticate(c.env, c.req.raw)); return c.json(await listBlindNodes(c.env, auth)); } catch (error) { return jsonError(error); } });
app.get("/api/blind-relay/ws", async (c) => { try { const auth = requireAuth(await authenticate(c.env, c.req.raw)); return await blindRelayUpgrade(c.env, auth, c.req.raw); } catch (error) { return jsonError(error); } });
app.post("/api/blind-relay/messages", async (c) => { try { const auth = requireAuth(await authenticate(c.env, c.req.raw)); return c.json(await sendBlindMessage(c.env, auth, await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_TEXT_BYTES))); } catch (error) { return jsonError(error); } });
app.get("/api/blind-relay/nodes/:id/messages", async (c) => { try { const auth = requireAuth(await authenticate(c.env, c.req.raw)); return c.json(await pollBlindMessages(c.env, auth, c.req.param("id"))); } catch (error) { return jsonError(error); } });
app.get("/vault", (c) => c.html(secretVaultPage(new URL(c.req.url).origin)));
app.get("/projects", (c) => c.html(projectMemoryPage(new URL(c.req.url).origin)));
// Focused project view. The id in the path is an identifier, not a
// credential: the page shell carries no project data and every API
// read still requires the owning account on the same network.
app.get("/projects/:id", (c) => c.html(projectMemoryPage(new URL(c.req.url).origin, c.req.param("id"))));
app.get("/trade", (c) => c.html(tradeRoomPage(new URL(c.req.url).origin)));
app.get("/trade/:id", (c) => c.html(tradeRoomPage(new URL(c.req.url).origin, c.req.param("id"))));
app.get("/secret-vault", (c) => c.redirect("/vault", 302));
app.get("/assets/secret-vault.js", async (c) => { const b64 = await c.env.KV.get("ownerz-secret-vault-v1.js.gz.b64").catch(() => null); if (!b64) return c.text("Not found", 404); return new Response(new Blob([fromBase64(b64).buffer as ArrayBuffer]).stream().pipeThrough(new DecompressionStream("gzip")), { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=86400, immutable" } }); });
app.get("/season", (c) => c.redirect("/season-1", 302));
app.get("/ownerz-season-1", (c) => c.redirect("/season-1", 302));
app.get("/free-tools", (c) => c.redirect("/?filter=free#catalog", 301));
app.get("/sitemap.xml", (c) => c.text(sitemapXml(new URL(c.req.url).origin), 200, { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=3600" }));
app.get("/robots.txt", (c) => c.text(robotsTxt(new URL(c.req.url).origin), 200, { "cache-control": "public, max-age=3600" }));
for (const [alias, slug] of Object.entries(SEO_SLUG_ALIASES)) app.get(`/${alias}`, (c) => c.redirect(`/${slug}`, 301));
for (const t of seoTools()) app.get(`/${t.slug}`, (c) => c.html(seoLandingPage(new URL(c.req.url).origin, t.slug) ?? "Not found"));
// Starknet ERC-8004 explorer preview: read-only registry reads, bounded
// pagination, no registration or payment on this surface.
const agentNetwork = (v: string | undefined): AgentNetwork => v === "mainnet" ? "mainnet" : "sepolia";
app.get("/agents", async (c) => {
  const url = new URL(c.req.url);
  const network = agentNetwork(url.searchParams.get("network") ?? undefined);
  const page = Number(url.searchParams.get("page") ?? "1");
  const id = Number(url.searchParams.get("id") ?? "0");
  const data = await listAgents(network, page);
  const detail = id > 0 ? await agentDetail(network, id) : null;
  return c.html(agentsPage(data, url.origin, detail));
});
app.get("/8004", (c) => c.redirect("/agents", 302));
// ERC-8257-equivalent tool discovery: no Starknet ERC-8257 registry
// exists yet, so /tools is labeled manifest discovery, never onchain
// registration. Same engine as /api/tools and tool_discovery.
const toolQuery = (url: URL) => ({
  query: (url.searchParams.get("q") ?? url.searchParams.get("query") ?? "").slice(0, 512),
  family: (url.searchParams.get("family") ?? "").slice(0, 64),
  execution: (url.searchParams.get("execution") ?? "").slice(0, 16),
  price: (url.searchParams.get("price") ?? "").slice(0, 8),
  page: Number(url.searchParams.get("page") ?? "1"),
  limit: Number(url.searchParams.get("limit") ?? "24"),
  source: (url.searchParams.get("source") ?? "").slice(0, 16),
  chain: (url.searchParams.get("chain") ?? "").slice(0, 16),
});
app.get("/tools", async (c) => {
  const url = new URL(c.req.url);
  return c.html(await toolsPage(url.origin, { ...toolQuery(url), id: (url.searchParams.get("id") ?? "").slice(0, 64) }, VERSION));
});
app.get("/8257", (c) => c.redirect("/tools", 302));
app.get("/api/tools", async (c) => {
  const url = new URL(c.req.url);
  const q = toolQuery(url);
  const id = (url.searchParams.get("id") ?? "").slice(0, 64);
  if (q.source === "external") {
    if (id) {
      const detail = await externalToolDetail(url.origin, q.chain, Number(id));
      return detail ? c.json(detail) : jsonError(new OwnerzError("tool_not_found", `Unknown external tool: ${id}`, 404));
    }
    return c.json(await listExternalTools(url.origin, q));
  }
  if (id) {
    const detail = toolDetail(url.origin, id, VERSION);
    return detail ? c.json(detail) : jsonError(new OwnerzError("tool_not_found", `Unknown tool: ${id}`, 404));
  }
  if (q.source === "all") {
    const [ownerz, external] = await Promise.all([
      Promise.resolve(listTools(url.origin, q)),
      listExternalTools(url.origin, q),
    ]);
    return c.json({ source: "all", ownerz, external });
  }
  return c.json(listTools(url.origin, q));
});
app.get("/api/agents", async (c) => {
  const url = new URL(c.req.url);
  return c.json(await listAgents(agentNetwork(url.searchParams.get("network") ?? undefined), Number(url.searchParams.get("page") ?? "1")));
});
// Ownerz's own agent identity: ERC-8004 registration file (token URI
// target), A2A agent card, and a bounded A2A JSON-RPC discovery
// endpoint. Discovery is public/read-only; paid tools stay on MCP.
app.get("/.well-known/agent-registration.json", (c) => c.json(ownerzRegistrationFile(new URL(c.req.url).origin)));
app.get("/.well-known/agent-card.json", (c) => c.json(ownerzAgentCard(new URL(c.req.url).origin)));
app.post("/a2a", async (c) => {
  const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES).catch(() => null);
  return c.json(await a2aMessageSend(body, new URL(c.req.url).origin));
});
// Alt landing previews live outside the Worker bundle (deploy size);
for (let alt = 1; alt <= 6; alt++) app.get(`/alt${alt}`, (c) => c.redirect("/", 302));
app.get("/links", (c) => c.html(paymentLinksPage()));
app.get("/pay/:id", async (c) => {
  try {
    const origin = new URL(c.req.url).origin;
    return c.html(payPage(await getPublicPaymentLink(c.env, c.req.param("id"), origin), origin));
  } catch (error) { return jsonError(error); }
});
app.post("/api/payment-links", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "topup", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await createPaymentLink(c.env, auth, body, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.get("/api/privacy-bridge/status", async (c) => {
  try {
    requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(privacyBridgeStatus(c.env));
  } catch (error) { return jsonError(error); }
});
app.post("/api/privacy-bridge/plan", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "quote", c.req.raw, auth);
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES);
    return c.json(planPrivacyBridge(c.env, body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/privacy-bridge/intents", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "quote", c.req.raw, auth);
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES);
    return c.json(await createPrivacyBridgeIntent(c.env, auth, body));
  } catch (error) { return jsonError(error); }
});
app.get("/api/privacy-bridge/intents", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await listPrivacyBridgeIntents(c.env, auth));
  } catch (error) { return jsonError(error); }
});
app.get("/api/privacy-bridge/intents/:id", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await getPrivacyBridgeIntent(c.env, auth, c.req.param("id")));
  } catch (error) { return jsonError(error); }
});
app.post("/api/privacy-bridge/intents/:id/burn", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "quote", c.req.raw, auth);
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES);
    return c.json(await recordPrivacyBridgeBurn(c.env, auth, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/privacy-bridge/intents/:id/complete", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "quote", c.req.raw, auth);
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES);
    return c.json(await completePrivacyBridgeIntent(c.env, auth, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});

// Season 1 points (testnet loyalty ledger). The launch program lives
// at /season-1 (not the catalog); these are its account APIs plus the tracked share link
// and the gated Telegram webhook.
app.get("/api/season/status", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await seasonStatus(c.env, auth, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.get("/api/season/history", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    const url = new URL(c.req.url);
    return c.json(await seasonHistory(c.env, auth, {
      limit: url.searchParams.get("limit") ?? undefined,
      offset: url.searchParams.get("offset") ?? undefined,
    }));
  } catch (error) { return jsonError(error); }
});
app.post("/api/season/social-proof", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await enforceRateLimitPolicy(c.env, "channel_poll_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES);
    return c.json(await submitSocialProof(c.env, auth, body, { origin: new URL(c.req.url).origin }));
  } catch (error) { return jsonError(error); }
});
app.post("/api/season/referrals/claim", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await enforceRateLimitPolicy(c.env, "channel_poll_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES);
    return c.json(await claimReferral(c.env, auth, body));
  } catch (error) { return jsonError(error); }
});
app.get("/api/season/telegram/status", async (c) => {
  try {
    requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(telegramGate(c.env));
  } catch (error) { return jsonError(error); }
});
app.post("/api/season/telegram/link-code", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await createTelegramLinkCode(c.env, auth));
  } catch (error) { return jsonError(error); }
});
app.post("/api/season/telegram/confirm", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES);
    return c.json(await confirmTelegramLink(c.env, auth, body));
  } catch (error) { return jsonError(error); }
});
// Safe self-setup: no caller input is read, the webhook URL is hardcoded
// in season.ts, and secrets come only from Worker env. Idempotent.
app.post("/api/telegram/setup-webhook", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "telegram_setup_per_ip", clientIp(c.req.raw), {});
    const result = await setupTelegramWebhook(c.env);
    return c.json(result.payload, result.status as any);
  } catch (error) { return jsonError(error); }
});
app.get("/api/telegram/setup-status", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "telegram_setup_per_ip", clientIp(c.req.raw), {});
    const result = await telegramSetupStatus(c.env);
    return c.json(result.payload, result.status as any);
  } catch (error) { return jsonError(error); }
});
app.post("/api/telegram/webhook", async (c) => {
  try {
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES);
    const result = await telegramWebhook(c.env, c.req.raw, body);
    return c.json(result.payload, result.status as any);
  } catch (error) { return jsonError(error); }
});
app.get("/s/:code", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "channel_poll_per_ip", clientIp(c.req.raw), {}).catch(() => undefined);
    const auth = await authenticate(c.env, c.req.raw).catch(() => null);
    await recordShareClick(c.env, c.req.param("code"), {
      ip: clientIp(c.req.raw),
      userAgent: c.req.header("user-agent") ?? "",
      accountId: auth?.accountId ?? null,
    }).catch(() => undefined);
  } catch { /* a click-counting failure must never break the link */ }
  return c.redirect("/season-1", 302);
});
app.get("/api/payment-links", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await listPaymentLinks(c.env, auth, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.get("/api/pay/:id", async (c) => {
  try { return c.json(await getPublicPaymentLink(c.env, c.req.param("id"), new URL(c.req.url).origin)); }
  catch (error) { return jsonError(error); }
});
app.get("/api/pay/:id/quote", async (c) => {
  try { return c.json(await quotePaymentLinkAsset(c.env, c.req.param("id"), { asset: c.req.query("asset") ?? c.req.query("currency") })); }
  catch (error) { return jsonError(error); }
});
app.post("/api/pay/:id/intent", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "payment_link_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await createPaymentLinkIntent(c.env, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/pay/:id/intent/release", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "payment_link_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await releasePaymentLinkIntent(c.env, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/pay/:id/verify", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "payment_link_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await verifyPaymentLink(c.env, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});

// Registered-tool payments (mainnet public; Sepolia public/private STRK20): creator quote ->
// existing escrow payment link -> one-time invocation access token.
app.post("/api/tool-payments/quotes", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "topup", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await createToolPaymentQuote(c.env, auth, body, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.post("/api/tool-payments/access/consume", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "payment_link_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await consumeToolPaymentAccess(c.env, body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/tool-payments/:id/verify", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "payment_link_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await verifyToolPayment(c.env, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});

// Non-custodial signing deep links for MCP agents (on-chain actions only).
app.post("/api/sign-intents", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    assertBodyNetworkMatchesAuth(auth, body);
    return c.json(await createSignIntent(c.env, auth, body, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.get("/api/sign-intents/:id", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await getSignIntent(c.env, auth, c.req.param("id"), new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.post("/api/sign-intents/:id/complete", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await completeSignIntent(c.env, auth, c.req.param("id"), body.result_ref));
  } catch (error) { return jsonError(error); }
});
app.get("/sign/:id", async (c) => {
  try { return c.html(await signIntentPage(c.env, c.req.param("id"))); }
  catch (error) { return jsonError(error); }
});

app.get("/unlock/:id", async (c) => {
  try {
    const origin = new URL(c.req.url).origin;
    return c.html(unlockPage(await getPublicPaidFileUnlock(c.env, c.req.param("id"), origin)));
  } catch (error) { return jsonError(error); }
});
app.post("/api/paid-file-unlocks/quote", async (c) => {
  try { return c.json(await quotePaidFileUnlock(await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>)); }
  catch (error) { return jsonError(error); }
});
app.post("/api/paid-file-unlocks", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_LARGE_BYTES) as Record<string, any>;
    return c.json(await createPaidFileUnlock(c.env, auth, body, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.get("/api/paid-file-unlocks", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await listPaidFileUnlocks(c.env, auth, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.get("/api/unlock/:id", async (c) => {
  try { return c.json(await getPublicPaidFileUnlock(c.env, c.req.param("id"), new URL(c.req.url).origin)); }
  catch (error) { return jsonError(error); }
});
app.get("/api/unlock/:id/quote", async (c) => {
  try { return c.json(await quotePaidFileUnlockAsset(c.env, c.req.param("id"), { asset: c.req.query("asset") ?? c.req.query("currency") })); }
  catch (error) { return jsonError(error); }
});
app.post("/api/unlock/:id/intent", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "payment_link_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await createPaidFileUnlockIntent(c.env, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/unlock/:id/intent/release", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "payment_link_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await releasePaidFileUnlockIntent(c.env, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/unlock/:id/verify", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "payment_link_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await verifyPaidFileUnlock(c.env, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/unlock/:id/download", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "channel_file_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES);
    const auth = await authenticate(c.env, c.req.raw).catch(() => null);
    return c.json(await downloadPaidFileUnlock(c.env, c.req.param("id"), body, auth));
  } catch (error) { return jsonError(error); }
});

app.get("/u/:name", async (c) => {
  try { return c.html(usernameProfilePage(await resolveUsername(c.env, c.req.param("name"), new URL(c.req.url).origin))); }
  catch (error) { return jsonError(error); }
});
app.get("/api/usernames/check/:name", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "channel_poll_per_ip", clientIp(c.req.raw), {});
    return c.json(await checkUsername(c.env, c.req.param("name"), new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.post("/api/usernames/registration-challenge", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await usernameRegistrationChallenge(c.env, auth, body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/usernames", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await registerUsername(c.env, auth, body, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.get("/api/usernames", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await listUsernames(c.env, auth, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.get("/api/usernames/:name", async (c) => {
  try { return c.json(await resolveUsername(c.env, c.req.param("name"), new URL(c.req.url).origin)); }
  catch (error) { return jsonError(error); }
});
app.post("/api/usernames/:name/challenge", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "channel_poll_per_ip", clientIp(c.req.raw), {});
    return c.json(await usernameChallenge(c.env, c.req.param("name")));
  } catch (error) { return jsonError(error); }
});
app.post("/api/usernames/:name/verify", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "channel_poll_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await verifyUsername(c.env, c.req.param("name"), body, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.get("/badges", (c) => c.html(badgesPage()));
app.get("/claim/:id", async (c) => {
  try {
    const origin = new URL(c.req.url).origin;
    return c.html(claimPage(await getPublicBadge(c.env, c.req.param("id"), origin)));
  } catch (error) { return jsonError(error); }
});
app.post("/api/soulbound-badges", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "topup", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await createSoulboundBadge(c.env, auth, body, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.get("/api/soulbound-badges", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await listSoulboundBadges(c.env, auth, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.get("/api/claim/:id", async (c) => {
  try { return c.json(await getPublicBadge(c.env, c.req.param("id"), new URL(c.req.url).origin)); }
  catch (error) { return jsonError(error); }
});
app.post("/api/claim/:id/verify", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "payment_link_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await verifySoulboundBadge(c.env, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/claim/:id/record", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "payment_link_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await recordSoulboundClaim(c.env, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});


app.get("/channel/:id", (c) => c.html(channelPage(c.req.param("id"))));
app.post("/api/private-channels", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await createPrivateChannel(c.env, auth, body, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.get("/api/private-channels", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await listPrivateChannels(c.env, auth, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
// Wallet-recoverable channel keys: ciphertext envelopes only, priced
// size x time with creation/save/extend, deleted with the channel.
app.get("/api/channel-recovery-key", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await getChannelRecoveryKey(c.env, auth));
  } catch (error) { return jsonError(error); }
});
app.post("/api/channel-recovery-key", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await registerChannelRecoveryKey(c.env, auth, body));
  } catch (error) { return jsonError(error); }
});
app.delete("/api/channel-recovery-key", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await deleteChannelRecoveryKey(c.env, auth));
  } catch (error) { return jsonError(error); }
});
// Secret Storage: opt-in BYOK keys/accesses sealed client-side to the
// account ML-KEM-768 recovery key; ciphertext + metadata only.
app.get("/api/secret-storage", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await listSecretStorageItems(c.env, auth));
  } catch (error) { return jsonError(error); }
});
app.post("/api/secret-storage/quote", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await quoteSecretStorage(c.env, auth, body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/secret-storage", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await storeSecretStorageItem(c.env, auth, body));
  } catch (error) { return jsonError(error); }
});
app.get("/api/secret-storage/:id/envelope", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await fetchSecretStorageEnvelope(c.env, auth, c.req.param("id")));
  } catch (error) { return jsonError(error); }
});
app.post("/api/secret-storage/:id/extend", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await extendSecretStorageItem(c.env, auth, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.delete("/api/secret-storage/:id", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await deleteSecretStorageItem(c.env, auth, c.req.param("id")));
  } catch (error) { return jsonError(error); }
});
app.post("/api/private-channels/:id/key-envelope/quote", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await quoteChannelKeyEnvelope(c.env, auth, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/private-channels/:id/key-envelope", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await saveChannelKeyEnvelope(c.env, auth, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.get("/api/private-channels/:id/key-envelope", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await getChannelKeyEnvelope(c.env, auth, c.req.param("id")));
  } catch (error) { return jsonError(error); }
});
app.delete("/api/private-channels/:id/key-envelope", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await deleteChannelKeyEnvelope(c.env, auth, c.req.param("id")));
  } catch (error) { return jsonError(error); }
});
app.post("/api/private-channels/:id/extend", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await extendPrivateChannel(c.env, auth, c.req.param("id"), body, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.delete("/api/private-channels/:id", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await deletePrivateChannel(c.env, auth, c.req.param("id")));
  } catch (error) { return jsonError(error); }
});

// Per-member revocable access: one room link/QR claim, approval
// queue, personal epoch wraps. Wallet session required throughout.
const memberRoute = (handler: (c: any, auth: any, body: any) => Promise<unknown>, write = true) => async (c: any) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    if (write) await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = c.req.method === "GET" ? {} : await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_LARGE_BYTES);
    return c.json(await handler(c, auth, body));
  } catch (error) { return jsonError(error); }
};
app.post("/api/private-channels/:id/member-access/enable", memberRoute((c, auth, body) =>
  enableChannelMemberAccess(c.env, auth, c.req.param("id"), body)));
app.post("/api/private-channels/:id/member-invites", memberRoute((c, auth, body) =>
  createChannelMemberInvite(c.env, auth, c.req.param("id"), body, new URL(c.req.url).origin)));
app.post("/api/private-channels/:id/member-invites/accept", memberRoute((c, auth, body) =>
  acceptChannelMemberInvite(c.env, auth, c.req.param("id"), body)));
app.post("/api/private-channels/:id/member-invites/:inviteId/revoke", memberRoute((c, auth) =>
  revokeChannelMemberInvite(c.env, auth, c.req.param("id"), c.req.param("inviteId"))));
app.get("/api/private-channels/:id/members", memberRoute((c, auth) =>
  listChannelMembers(c.env, auth, c.req.param("id")), false));
app.get("/api/private-channels/:id/approval-queue", memberRoute((c, auth) =>
  listChannelApprovalQueue(c.env, auth, c.req.param("id")), false));
app.post("/api/private-channels/:id/members/:memberId/decide", memberRoute((c, auth, body) =>
  decideChannelMemberClaim(c.env, auth, c.req.param("id"), c.req.param("memberId"), body)));
app.post("/api/private-channels/:id/members/:memberId/wrap-epoch", memberRoute((c, auth, body) =>
  wrapChannelEpochForMember(c.env, auth, c.req.param("id"), c.req.param("memberId"), body)));
app.post("/api/private-channels/:id/members/:memberId/revoke", memberRoute((c, auth, body) =>
  revokeChannelMember(c.env, auth, c.req.param("id"), c.req.param("memberId"), body)));
app.post("/api/private-channels/:id/members/:memberId/update", memberRoute((c, auth, body) =>
  updateChannelMember(c.env, auth, c.req.param("id"), c.req.param("memberId"), body)));
app.post("/api/private-channels/:id/rotate-epoch", memberRoute((c, auth, body) =>
  rotateChannelEpoch(c.env, auth, c.req.param("id"), body)));
app.post("/api/private-channels/:id/member-enter", memberRoute((c, auth) =>
  enterChannelAsMember(c.env, auth, c.req.param("id"), new URL(c.req.url).origin), false));
app.post("/api/private-channels/:id/member-identity/challenge", memberRoute((c, auth, body) =>
  channelMemberIdentityChallenge(c.env, auth, c.req.param("id"), body), false));
app.post("/api/private-channels/:id/member-identity/verify", memberRoute((c, auth, body) =>
  verifyChannelMemberIdentity(c.env, auth, c.req.param("id"), body)));
app.post("/api/private-channels/:id/soulbound-proof", memberRoute((c, auth, body) =>
  linkChannelSoulboundProof(c.env, auth, c.req.param("id"), body)));

app.post("/api/channels/:id/join", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "channel_join_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES);
    return c.json(await joinPrivateChannel(c.env, c.req.param("id"), body, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.post("/api/channels/:id/messages", async (c) => {
  try {
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    // Polling (every 2.5s) and posting have separate buckets so a live
    // chat can never starve its own sends or payment cards.
    await enforceRateLimitPolicy(c.env, body.ciphertext ? "channel_post_per_ip" : "channel_poll_per_ip", clientIp(c.req.raw), {});
    // One endpoint, two verbs by payload: ciphertext present = post,
    // otherwise poll. Both require the link-derived access token.
    const auth = body.access_mode === "member" ? await authenticate(c.env, c.req.raw).catch(() => null) : null;
    if (body.ciphertext) return c.json(await postChannelMessage(c.env, c.req.param("id"), body, auth));
    return c.json(await listChannelMessages(c.env, c.req.param("id"), body, new URL(c.req.url).origin, auth));
  } catch (error) { return jsonError(error); }
});

app.post("/api/channels/:id/identity/challenge", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "channel_join_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await channelIdentityChallenge(c.env, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/channels/:id/identity/verify", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "channel_join_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await verifyChannelIdentity(c.env, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/channels/:id/identity/clear", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "channel_join_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await clearChannelIdentity(c.env, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});

app.post("/api/channels/:id/gate/challenge", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "channel_join_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await channelGateChallenge(c.env, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/channels/:id/gate/verify", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "channel_join_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await verifyChannelGate(c.env, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/channels/:id/files/quote", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "channel_file_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await quoteChannelFile(c.env, c.req.param("id"), body,
      body.access_mode === "member" ? await authenticate(c.env, c.req.raw).catch(() => null) : null));
  } catch (error) { return jsonError(error); }
});
app.post("/api/channels/:id/files", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_LARGE_BYTES) as Record<string, any>;
    return c.json(await uploadChannelFile(c.env, auth, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/channels/:id/files/:fileId/download", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "channel_file_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await downloadChannelFile(c.env, c.req.param("id"), c.req.param("fileId"), body,
      body.access_mode === "member" ? await authenticate(c.env, c.req.raw).catch(() => null) : null));
  } catch (error) { return jsonError(error); }
});
app.post("/api/channels/:id/payment-links", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "channel_payment", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await createChannelPaymentLink(c.env, auth, c.req.param("id"), body, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.post("/api/channels/:id/payments", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "channel_poll_per_ip", clientIp(c.req.raw), {});
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    const auth = await authenticate(c.env, c.req.raw).catch(() => null);
    return c.json(await listChannelPayments(c.env, c.req.param("id"), body, new URL(c.req.url).origin, auth));
  } catch (error) { return jsonError(error); }
});

app.post("/api/zor/sessions", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES);
    return c.json(await buyZorSession(c.env, auth, body));
  } catch (error) { return jsonError(error); }
});
app.get("/api/zor/sessions", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await zorSessionStatus(c.env, auth, c.req.header("x-zor-session") || undefined));
  } catch (error) { return jsonError(error); }
});
app.post("/api/zor/fetch", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await zorFetch(c.env, auth, { ...body, session_token: body.session_token || c.req.header("x-zor-session") }));
  } catch (error) { return jsonError(error); }
});
app.post("/api/zor/extend", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES);
    return c.json(await extendZorSession(c.env, auth, { session_token: body.session_token || c.req.header("x-zor-session") }));
  } catch (error) { return jsonError(error); }
});

app.post("/api/hosted-memory/quote", async (c) => {
  try {
    const body = await readBoundedJson(c.req.raw, BODY_CAP_TEXT_BYTES) as Record<string, any>;
    return c.json(quoteHostedMemory(body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/hosted-memory", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_TEXT_BYTES) as Record<string, any>;
    return c.json(await rememberHosted(c.env, auth, body));
  } catch (error) { return jsonError(error); }
});
app.get("/api/hosted-memory", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await listHostedMemories(c.env, auth, { query: c.req.query("query") }));
  } catch (error) { return jsonError(error); }
});
app.get("/api/hosted-memory/notifications", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await hostedMemoryNotifications(c.env, auth));
  } catch (error) { return jsonError(error); }
});
app.post("/api/hosted-memory/recall", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES);
    return c.json(await recallHosted(c.env, auth, body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/hosted-memory/extend", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await extendHostedMemory(c.env, auth, body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/hosted-memory/forget", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await forgetHosted(c.env, auth, body));
  } catch (error) { return jsonError(error); }
});


app.post("/api/secret-vault/quote", async (c) => {
  try { return c.json(quoteSecretVault(await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>)); }
  catch (error) { return jsonError(error); }
});
app.post("/api/secret-vault", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    assertBodyNetworkMatchesAuth(auth, body);
    return c.json(await storeSecret(c.env, auth, body));
  } catch (error) { return jsonError(error); }
});
app.get("/api/secret-vault", async (c) => {
  try { const auth = requireAuth(await authenticate(c.env, c.req.raw)); return c.json(await listSecrets(c.env, auth)); }
  catch (error) { return jsonError(error); }
});
app.get("/api/secret-vault/grants", async (c) => {
  try { const auth = requireAuth(await authenticate(c.env, c.req.raw)); return c.json(await listSecretGrants(c.env, auth)); }
  catch (error) { return jsonError(error); }
});
app.post("/api/secret-vault/grants", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await requestSecretGrant(c.env, auth, body, new URL(c.req.url).origin));
  } catch (error) { return jsonError(error); }
});
app.post("/api/secret-vault/grants/:id/approve", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await approveSecretGrant(c.env, auth, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/secret-vault/grants/:id/revoke", async (c) => {
  try { const auth = requireAuth(await authenticate(c.env, c.req.raw)); return c.json(await revokeSecretGrant(c.env, auth, c.req.param("id"))); }
  catch (error) { return jsonError(error); }
});
app.post("/api/secret-vault/grants/:id/fetch", async (c) => {
  try { const auth = requireAuth(await authenticate(c.env, c.req.raw)); return c.json(await fetchGrantedSecret(c.env, auth, c.req.param("id"))); }
  catch (error) { return jsonError(error); }
});
app.get("/api/secret-vault/audit", async (c) => {
  try { const auth = requireAuth(await authenticate(c.env, c.req.raw)); return c.json(await secretVaultAudit(c.env, auth)); }
  catch (error) { return jsonError(error); }
});
app.get("/api/secret-vault/:id", async (c) => {
  try { const auth = requireAuth(await authenticate(c.env, c.req.raw)); return c.json(await fetchSecretEnvelope(c.env, auth, c.req.param("id"))); }
  catch (error) { return jsonError(error); }
});
app.delete("/api/secret-vault/:id", async (c) => {
  try { const auth = requireAuth(await authenticate(c.env, c.req.raw)); return c.json(await deleteSecret(c.env, auth, c.req.param("id"))); }
  catch (error) { return jsonError(error); }
});

// Project Memory: account+network-scoped boards (tasks/decisions/docs/
// milestones/questions), ask/answer inbox, search, backlog-compatible
// markdown export. Small writes free; larger writes quoted by size.
// See docs/project-memory.md.
app.post("/api/project-memory/quote", async (c) => {
  try { return c.json(quoteProjectMemory(await readBoundedJson(c.req.raw, BODY_CAP_TEXT_BYTES) as Record<string, any>)); }
  catch (error) { return jsonError(error); }
});
app.post("/api/project-memory/projects", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_TEXT_BYTES) as Record<string, any>;
    assertBodyNetworkMatchesAuth(auth, body);
    return c.json(await createProject(c.env, auth, body));
  } catch (error) { return jsonError(error); }
});
app.get("/api/project-memory/projects", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    const url = new URL(c.req.url);
    return c.json(await listProjects(c.env, auth, {
      query: url.searchParams.get("q") ?? url.searchParams.get("query") ?? undefined,
      status: url.searchParams.get("status") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
      offset: url.searchParams.get("offset") ?? undefined,
    }));
  } catch (error) { return jsonError(error); }
});
app.get("/api/project-memory/projects/:id", async (c) => {
  try { const auth = requireAuth(await authenticate(c.env, c.req.raw)); return c.json(await getProject(c.env, auth, c.req.param("id"))); }
  catch (error) { return jsonError(error); }
});
app.patch("/api/project-memory/projects/:id", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_TEXT_BYTES) as Record<string, any>;
    assertBodyNetworkMatchesAuth(auth, body);
    return c.json(await updateProject(c.env, auth, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.delete("/api/project-memory/projects/:id", async (c) => {
  try { const auth = requireAuth(await authenticate(c.env, c.req.raw)); return c.json(await deleteProject(c.env, auth, c.req.param("id"))); }
  catch (error) { return jsonError(error); }
});
app.get("/api/project-memory/projects/:id/board", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await getProjectBoard(c.env, auth, c.req.param("id"), { limit: c.req.query("limit") }));
  } catch (error) { return jsonError(error); }
});
app.post("/api/project-memory/projects/:id/items", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_TEXT_BYTES) as Record<string, any>;
    assertBodyNetworkMatchesAuth(auth, body);
    return c.json(await createProjectItem(c.env, auth, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.get("/api/project-memory/projects/:id/items", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    const url = new URL(c.req.url);
    return c.json(await listProjectItems(c.env, auth, c.req.param("id"), {
      kind: url.searchParams.get("kind") ?? undefined,
      status: url.searchParams.get("status") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
      offset: url.searchParams.get("offset") ?? undefined,
      full: url.searchParams.get("full") ?? undefined,
    }));
  } catch (error) { return jsonError(error); }
});

app.post("/api/buyer-policy/evaluate", async (c) => {
  try { const body = await readBoundedJson(c.req.raw, BODY_CAP_TEXT_BYTES) as Record<string, any>;
    return c.json(evaluateBuyerPolicy(body.policy, body.request, body.usage, body.options)); }
  catch (error) { return jsonError(error); }
});
app.post("/api/butterfly/reputation", async (c) => {
  try { const body = await readBoundedJson(c.req.raw, BODY_CAP_TEXT_BYTES) as Record<string, any>;
    return c.json(computeButterflyReputation(body.receipts, { subjectId: String(body.subject_id ?? body.subjectId ?? ""), nowSeconds: Number(body.now_seconds ?? Math.floor(Date.now()/1000)), currency: body.currency, halfLifeDays: body.half_life_days })); }
  catch (error) { return jsonError(error); }
});
app.post("/api/project-memory/projects/:id/journal", async (c) => {
  try { const auth = requireAuth(await authenticate(c.env, c.req.raw)); await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_TEXT_BYTES) as Record<string, any>; assertBodyNetworkMatchesAuth(auth, body);
    return c.json(await appendProjectJournalEntry(c.env, auth, c.req.param("id"), body)); }
  catch (error) { return jsonError(error); }
});
app.get("/api/project-memory/projects/:id/journal", async (c) => {
  try { const auth = requireAuth(await authenticate(c.env, c.req.raw)); const url = new URL(c.req.url);
    return c.json(await listProjectJournalEntries(c.env, auth, c.req.param("id"), { limit: url.searchParams.get("limit") ?? undefined, offset: url.searchParams.get("offset") ?? undefined, order: url.searchParams.get("order") ?? undefined, kind: url.searchParams.get("kind") ?? undefined, full: url.searchParams.get("full") ?? undefined })); }
  catch (error) { return jsonError(error); }
});
app.get("/api/project-memory/projects/:id/journal/verify", async (c) => {
  try { const auth = requireAuth(await authenticate(c.env, c.req.raw)); return c.json(await verifyProjectJournal(c.env, auth, c.req.param("id"))); }
  catch (error) { return jsonError(error); }
});
app.get("/api/project-memory/projects/:id/journal/snapshot", async (c) => {
  try { const auth = requireAuth(await authenticate(c.env, c.req.raw)); return c.json(await getProjectJournalSnapshot(c.env, auth, c.req.param("id"))); }
  catch (error) { return jsonError(error); }
});
app.get("/api/project-memory/projects/:id/export", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    const url = new URL(c.req.url);
    const out = await exportProjectMemory(c.env, auth, c.req.param("id"), {
      limit: url.searchParams.get("limit") ?? undefined,
      offset: url.searchParams.get("offset") ?? undefined,
    });
    if (url.searchParams.get("format") === "markdown") {
      return c.text(out.markdown, 200, { "content-type": "text/markdown; charset=utf-8" });
    }
    return c.json(out);
  } catch (error) { return jsonError(error); }
});
app.get("/api/project-memory/items/:id", async (c) => {
  try { const auth = requireAuth(await authenticate(c.env, c.req.raw)); return c.json(await getProjectItem(c.env, auth, c.req.param("id"))); }
  catch (error) { return jsonError(error); }
});
app.patch("/api/project-memory/items/:id", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_TEXT_BYTES) as Record<string, any>;
    assertBodyNetworkMatchesAuth(auth, body);
    return c.json(await updateProjectItem(c.env, auth, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.delete("/api/project-memory/items/:id", async (c) => {
  try { const auth = requireAuth(await authenticate(c.env, c.req.raw)); return c.json(await deleteProjectItem(c.env, auth, c.req.param("id"))); }
  catch (error) { return jsonError(error); }
});
app.post("/api/project-memory/items/:id/move", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES);
    assertBodyNetworkMatchesAuth(auth, body);
    return c.json(await moveProjectTask(c.env, auth, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/project-memory/items/:id/answer", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_TEXT_BYTES) as Record<string, any>;
    assertBodyNetworkMatchesAuth(auth, body);
    return c.json(await answerProjectQuestion(c.env, auth, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.get("/api/project-memory/inbox", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    const url = new URL(c.req.url);
    return c.json(await listProjectInbox(c.env, auth, {
      status: url.searchParams.get("status") ?? undefined,
      project_id: url.searchParams.get("project_id") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
      offset: url.searchParams.get("offset") ?? undefined,
    }));
  } catch (error) { return jsonError(error); }
});
app.get("/api/project-memory/search", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    const url = new URL(c.req.url);
    return c.json(await searchProjectMemory(c.env, auth, {
      query: url.searchParams.get("q") ?? url.searchParams.get("query") ?? undefined,
      project_id: url.searchParams.get("project_id") ?? undefined,
      kind: url.searchParams.get("kind") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
      offset: url.searchParams.get("offset") ?? undefined,
    }));
  } catch (error) { return jsonError(error); }
});

// Trade rooms (Starknet Sepolia only pilot): two sides, signers and
// portions per side, accept locks the terms hash, confirm only after
// locked. Participant-only; chat is ciphertext only. See
// docs/trade-room.md. Signing links come from /api/sign-intents
// (trade_lock / trade_confirm); accept/confirm settle nothing alone.
app.post("/api/trade-rooms", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await createTradeRoom(c.env, auth, body));
  } catch (error) { return jsonError(error); }
});
app.get("/api/trade-rooms/:id", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await getTradeRoom(c.env, auth, c.req.param("id")));
  } catch (error) { return jsonError(error); }
});
app.post("/api/trade-rooms/:id/portions", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await addTradePortion(c.env, auth, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
const updatePortionRoute = async (c: any) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await updateTradePortion(c.env, auth, c.req.param("id"), c.req.param("portionId"), body));
  } catch (error) { return jsonError(error); }
};
app.put("/api/trade-rooms/:id/portions/:portionId", updatePortionRoute);
app.patch("/api/trade-rooms/:id/portions/:portionId", updatePortionRoute);
app.delete("/api/trade-rooms/:id/portions/:portionId", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await removeTradePortion(c.env, auth, c.req.param("id"), c.req.param("portionId"), body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/trade-rooms/:id/accept", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await acceptTradeRoom(c.env, auth, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/trade-rooms/:id/confirm", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await confirmTradeRoom(c.env, auth, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/trade-rooms/:id/cancel", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES);
    return c.json(await cancelTradeRoom(c.env, auth, c.req.param("id")));
  } catch (error) { return jsonError(error); }
});
app.get("/api/trade-rooms/:id/messages", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await listTradeChatMessages(c.env, auth, c.req.param("id"), {
      after_id: c.req.query("after_id") ?? c.req.query("after"),
      limit: c.req.query("limit"),
    }));
  } catch (error) { return jsonError(error); }
});
app.post("/api/trade-rooms/:id/messages", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await postTradeChatMessage(c.env, auth, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});

app.post("/api/zor/browse", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await zorBrowse(c.env, auth, { ...body, session_token: body.session_token || c.req.header("x-zor-session") }));
  } catch (error) { return jsonError(error); }
});
app.post("/api/zor/asset", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    const asset = await zorAsset(c.env, auth, { ...body, session_token: body.session_token || c.req.header("x-zor-session") });
    return new Response(asset.data.buffer as ArrayBuffer, { headers: {
      "content-type": asset.content_type, "cache-control": "private, no-store",
      "x-zor-bytes": String(asset.bytes_read),
      "x-zor-time-remaining": String(asset.session?.time_remaining_seconds ?? ""),
    } });
  } catch (error) { return jsonError(error); }
});
app.get("/api/responsive/frame-check", async (c) => {
  // Header-only framing check for the local responsive preview. The
  // preview itself is plain browser iframes; Ownerz never proxies the
  // target or strips its framing policy.
  const url = c.req.query("url") ?? "";
  const result = await checkFraming(url, new URL(c.req.url).origin);
  if ("error" in result) return c.json({ error: result.error, devices: RESPONSIVE_DEVICES, screenshot_mode: screenshotMode(c.env) }, 400);
  return c.json({ ...result, devices: RESPONSIVE_DEVICES, screenshot_mode: screenshotMode(c.env) });
});
app.get("/status", async (c) => {
  let database: "ready" | "unavailable" = "ready";
  try { await c.env.DB.prepare("SELECT 1 AS ok").first(); } catch { database = "unavailable"; }
  const ops = database === "ready" ? await operationalStatus(c.env).catch(() => null) : null;
  const reconciliation = database === "ready" ? await reconciliationReport(c.env).catch(() => null) : null;
  return c.html(statusPage({ ...pageOptions(c.env, new URL(c.req.url).origin), status: { state: database === "ready" ? "operational" : "unavailable", database, version: VERSION, checkedAt: new Date().toISOString(), operationalBlocks: ops?.operational_blocks ?? [], killSwitch: ops?.kill_switch ?? false, reconciliationAlert: reconciliation ? reconciliation.alert : true } }));
});

// Operator endpoints (hardening P0): set/clear operational blocks,
// read reconciliation, and record escrow releases without raw SQL.
// Gated by OWNERZ_OPERATOR_TOKEN (Worker secret, never in repo); while
// unset every operator route is 503 and changes nothing.
async function requireOperator(env: Env, request: Request): Promise<void> {
  const configured = (env as OpsEnv).OWNERZ_OPERATOR_TOKEN ?? "";
  if (!configured || configured.length < 32) {
    throw new OwnerzError("operator_not_configured", "Operator endpoint is not configured (OWNERZ_OPERATOR_TOKEN unset).", 503);
  }
  const header = request.headers.get("authorization") ?? "";
  const presented = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!presented || presented.length > 512
      || !timingSafeEqual(await sha512Hex(presented), await sha512Hex(configured))) {
    throw new OwnerzError("operator_unauthorized", "Operator authorization required.", 401);
  }
}
app.post("/api/operator/operational-block", async (c) => {
  try {
    await requireOperator(c.env, c.req.raw);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    const result = await setOperationalBlock(c.env, {
      operation: String(body.flag_key ?? body.operation ?? ""),
      blocked: body.blocked === true,
      reasonCode: String(body.reason_code ?? "operator_block"),
      actorSubject: "operator-endpoint",
    });
    await dispatchOpsAlert(c.env, "kill_switch_changed", "warning").catch(() => undefined);
    return c.json({ ...result, flag_key: result.operation, operational_blocks: (await operationalStatus(c.env)).operational_blocks });
  } catch (error) { return jsonError(error); }
});
app.get("/api/operator/reconciliation", async (c) => {
  try {
    await requireOperator(c.env, c.req.raw);
    return c.json(await reconciliationReport(c.env));
  } catch (error) { return jsonError(error); }
});
app.get("/api/operator/release-owed", async (c) => {
  try {
    await requireOperator(c.env, c.req.raw);
    return c.json(await releaseOwedReport(c.env));
  } catch (error) { return jsonError(error); }
});
app.post("/api/operator/escrow-release", async (c) => {
  try {
    await requireOperator(c.env, c.req.raw);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await recordEscrowRelease(c.env, {
      intentId: typeof body.intent_id === "string" ? body.intent_id : undefined,
      intentHash: typeof body.intent_hash === "string" ? body.intent_hash : undefined,
      beneficiary: String(body.beneficiary ?? ""),
      txHash: String(body.tx_hash ?? ""),
      dryRun: body.dry_run === true,
    }));
  } catch (error) { return jsonError(error); }
});
app.post("/api/operator/marketplace/disputes/:id/resolve", async (c) => {
  try {
    await requireOperator(c.env, c.req.raw);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await resolveMarketplaceDispute(c.env, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.post("/api/operator/marketplace/orders/:id/release", async (c) => {
  try {
    await requireOperator(c.env, c.req.raw);
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES);
    return c.json(await releaseMarketplaceOrder(c.env, c.req.param("id"), body));
  } catch (error) { return jsonError(error); }
});
app.get("/api/mainnet/owner-action", async (c) => {
  // Owner-only set_helper signing sheet data + live on-chain detection.
  // Public read: addresses are on-chain public; no secret is returned.
  const escrow = (c.env.MAINNET_CHECKOUT_CONTRACT_ADDRESS ?? "").toLowerCase();
  const helper = (c.env.MAINNET_STRK20_HELPER_ADDRESS ?? "").toLowerCase();
  const owner = (c.env.MAINNET_ESCROW_OWNER_ADDRESS ?? "").toLowerCase();
  let onchainHelper: string | null = null;
  try {
    const hash = await import("./starknet-hash");
    const rpcUrl = c.env.STARKNET_MAINNET_RPC_URL ?? "";
    if (rpcUrl && escrow) {
      const res = await fetch(rpcUrl, { method: "POST", headers: { "content-type": "application/json" },
        signal: AbortSignal.timeout(5000),
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "starknet_call",
          params: [{ contract_address: escrow, entry_point_selector: hash.getSelectorFromName("helper"), calldata: [] }, "latest"] }) });
      const data = await res.json() as { result?: string[] };
      const raw = data.result?.[0];
      onchainHelper = raw && !/^0x0+$/.test(raw) ? `0x${raw.slice(2).padStart(64, "0")}`.toLowerCase() : null;
    }
  } catch { onchainHelper = null; }
  const helperSet = Boolean(onchainHelper && helper && onchainHelper === `0x${helper.slice(2).padStart(64, "0")}`);
  return c.json({
    network: "starknet-mainnet", action: "set_helper", helper_set: helperSet,
    private_rail_enabled: helperSet,
    escrow, helper, owner,
    call: { contractAddress: escrow, entrypoint: "set_helper", calldata: [helper] },
    plain_sheet: helperSet
      ? "Helper already authorized on-chain. Private STRK20 mainnet top-up is open."
      : "Owner only: sign one Starknet mainnet transaction calling set_helper(helper) on the Ownerz escrow. This authorizes the STRK20 helper to pay into escrow; it moves no funds and can be revoked by set_helper(0). Gas is paid by the owner wallet.",
  });
});
app.get("/pricing", (c) => c.html(pricingPage(pageOptions(c.env, new URL(c.req.url).origin))));
app.get("/developers", (c) => c.html(developersPage(pageOptions(c.env, new URL(c.req.url).origin))));
app.get("/support", (c) => c.html(supportPage(pageOptions(c.env, new URL(c.req.url).origin))));
app.get("/terms", (c) => c.html(termsPage(pageOptions(c.env, new URL(c.req.url).origin))));
app.get("/privacy", (c) => c.html(privacyPage(pageOptions(c.env, new URL(c.req.url).origin))));
app.get("/health", async (c) => {
  try {
    await c.env.DB.prepare("SELECT 1 AS ok").first();
    const config = validateSecurityConfig(c.env, { production: c.env.OWNERZ_ENVIRONMENT === "production" });
    const ops = await operationalStatus(c.env);
    const reconciliation = await reconciliationReport(c.env).catch(() => null);
    return c.json({ ok: config.ok, service: "ownerz-mcp", version: VERSION, network_selector: "functional_mainnet_selector", mainnet_enabled: true, operator_entity: "Exponencial INC SAS", operational_blocks: ops.operational_blocks, kill_switch: ops.kill_switch, rails: ops.rails, value_caps: ops.value_caps, mainnet_rails: ops.mainnet_rails, alerts: ops.alerts, reconciliation: reconciliation ? { ok: reconciliation.ok, alert: reconciliation.alert, checks: reconciliation.checks, stale_reservations_over_15m: reconciliation.stale_reservations_over_15m, release_owed_count: reconciliation.release_owed_count, release_owed_oldest_age_seconds: reconciliation.release_owed_oldest_age_seconds, checked_at: reconciliation.checked_at } : { ok: false, alert: true }, database: "ready", configuration: config.ok ? "ready" : "attention_required", topups: paymentDestination(c.env).status, distribution: "pre-registration", strk20: "sepolia_private_payment_proven_live", soulbound_badges: soulboundContractAddress(c.env) ? "live_sepolia_and_mainnet" : "not_configured", zor_sessions: "mainnet_only_new_packs_existing_paid_sessions_honored", zor_packs: ZOR_PACKS, tool_cost_classification: "phase0_0.6_metered_provider_mainnet_only_storage_testnet_capped", objects_by_network: "phase0_0.7_migration_0036", private_brain: "local_free_plus_hosted_encrypted_paid_retention", hosted_memory: "live", project_memory: "live", private_channels: `live_e2e_v2_hkdf_sha512_threads_files_payments_ephemeral_optional_signed_username_pqc_badge_token_gate_${tokenGateStatus(c.env)}`, token_gate: tokenGateStatus(c.env), paid_file_unlock: "live_key_escrow_payment_gated", usernames: "live_private_bearer_credential_optional_ml_dsa_44_dual_not_soulbound_not_strk20_delivered", meet: "gated_realtime_sfu_not_enabled", privacy_bridge: privacyBridgeStatus(c.env).status, oauth: "mcp_oauth_2_1_pkce_dcr_cimd_plus_legacy_api_key", tool_contributions: contributionsEnabled(c.env) ? "enabled_approved_tools_only" : "gated_policy_published", pqc: await pqcStatus(c.env), free_tools: TOOLS.filter((tool) => tool.baseCredits === 0 && tool.execution !== "local" && tool.id !== "get_balance").length, pricing: pricingEquivalence(), payment_destination: paymentDestination(c.env) }, config.ok ? 200 : 503);
  } catch {
    return c.json({ ok: false, service: "ownerz-mcp", version: VERSION, database: "unavailable" }, 503);
  }
});
app.get("/.well-known/ownerz.json", (c) => {
  const origin = new URL(c.req.url).origin;
  return c.json({
    schema_version: "ownerz.manifest.v1",
    name: SITE_TITLE,
    version: VERSION,
    mcp_endpoint: `${origin}/mcp`,
    http_api: `${origin}/api`,
    openapi: `${origin}/api/openapi.json`,
    catalog: `${origin}/api/catalog`,
    llms_txt: `${origin}/llms.txt`,
    agent_install: `${origin}/agent-install.md`,
    auth: { type: "oauth2", preferred: "MCP OAuth 2.1 authorization-code + PKCE, URL-only client setup", protected_resource_metadata: `${origin}/.well-known/oauth-protected-resource`, authorization_server_metadata: `${origin}/.well-known/oauth-authorization-server`, fallback: "legacy Bearer API key via OWNERZ_API_KEY env var / secret store, never in repo config", trial: `${origin}/api/trial-key`, trial_requires: "wallet-verified account", issuance: "Starknet wallet SNIP-12 challenge first, then trial claim", initial_grants: "Sepolia 100 welcome + 25 trial = 125; mainnet 25 trial expiring 30 days after grant; purchased credits do not expire", auth_md: `${origin}/auth.md` },
    agent_skills: `${origin}/.well-known/agent-skills/index.json`,
    tool_discovery: { explorer: `${origin}/tools`, api: `${origin}/api/tools`, external_api: `${origin}/api/tools?source=external&chain=base`, standard: "ERC-8257-style Ownerz manifests plus external ERC-8257 EVM registry (Ethereum/Base) listed unverified; no Starknet ERC-8257 registry found as of 2026-12-21", registration_status: "ownerz_registered_starknet_mainnet_and_sepolia_cairo_registry_external_not_verified_by_ownerz", starknet_tool_registry: starknetToolRegistryLinks() },
    tool_manifests: TOOLS.map((tool) => `${origin}/.well-known/ai-tool/${tool.id.replaceAll("_", "-")}.json`),
    billing: { unit: "OWNERZ_CREDIT", quote_before_charge: true, idempotency: "required_for_run", pricing: pricingEquivalence(), payment_destination: paymentDestination(c.env) },
    privacy: { claim: "PQC-ready by layer", sandbox_plaintext: "ephemeral", result_retention_seconds: 3600 },
    pages: { status: `${origin}/status`, pricing: `${origin}/pricing`, developers: `${origin}/developers`, support: `${origin}/support`, terms: `${origin}/terms`, privacy: `${origin}/privacy` },
    proton_mail: { mode: "free_manual_or_paid_bridge", import: `${origin}/api/proton/mail/import`, approval_required: true },
    distribution: { erc8257: "starknet_cairo_registry_mainnet_and_sepolia_registered", x402: "disabled_until_fixed_pricing_and_settlement_approval", strk20_topup: "sepolia_private_payment_proven_live" },
  });
});
app.get("/api/openapi.json", (c) => c.json(openApi(new URL(c.req.url).origin)));
app.get("/llms.txt", (c) => c.text(LLMS_TXT));
app.get("/agent-install.md", (c) => c.text(AGENT_INSTALL_MD));
app.get("/api/catalog", (c) => { const origin = new URL(c.req.url).origin; return c.json({ pricing: pricingEquivalence(), payment_destination: paymentDestination(c.env), tools: TOOLS.map((tool) => projectCatalogTool(tool, origin)) }); });
app.get("/auth.md", (c) => c.text(AUTH_MD));
app.get("/skills/ownerz/SKILL.md", (c) => c.text(SKILL_MD));
app.get("/.well-known/agent-skills/index.json", (c) => {
  const origin = new URL(c.req.url).origin;
  return c.json({
    $schema: "https://schemas.agentskills.io/discovery/0.2.0/schema.json",
    skills: [{
      name: "ownerz",
      type: "skill-md",
      description: "Run private sensitive-file tools through Ownerz with quote-before-charge, prepaid credits, encrypted results, and signed receipts.",
      url: `${origin}/skills/ownerz/SKILL.md`,
      digest: "sha256:7bfd1b3d485fa603f906c4412836526d2e485b31498ddcd39ec6d61b6be9f3d2",
    }],
  });
});
app.get("/.well-known/ai-tool/:slug", (c) => {
  const slug = c.req.param("slug").replace(/\.json$/, "");
  const tool = TOOLS.find((item) => item.id.replaceAll("_", "-") === slug);
  if (!tool) return jsonError(new OwnerzError("tool_not_found", `Unknown tool manifest: ${slug}`, 404));
  const origin = new URL(c.req.url).origin;
  const built = buildErc8257Manifest(tool, ownerzStarknetManifestConfig(origin));
  // Serve the built manifest verbatim: previewHash commits to this exact
  // final JSON (excluding only the previewHash field itself), so no field
  // may be added or replaced here after hashing.
  return c.json(built.manifest, 200, { "x-ownerz-manifest-preview-hash": built.previewHash });
});

// --- MCP OAuth 2.1 (RFC 9728 / 8414 / 7591 / 7009, PKCE S256) ---
function oauthJsonError(error: unknown) {
  if (error instanceof OwnerzError && error.code === "input_too_large") {
    return Response.json(
      { error: "invalid_request", error_description: "Request body too large" },
      { status: 413, headers: { "cache-control": "no-store" } },
    );
  }
  if (error instanceof OAuthError) {
    return Response.json(
      { error: error.error, error_description: error.description },
      { status: error.status, headers: { "cache-control": "no-store" } },
    );
  }
  logStructuredError("oauth", error);
  return Response.json({ error: "server_error", error_description: "Internal error" }, { status: 500, headers: { "cache-control": "no-store" } });
}
app.get("/.well-known/oauth-protected-resource", (c) =>
  c.json(protectedResourceMetadata(new URL(c.req.url).origin)));
app.get("/.well-known/oauth-protected-resource/mcp", (c) =>
  c.json(protectedResourceMetadata(new URL(c.req.url).origin)));
app.get("/.well-known/oauth-authorization-server", (c) =>
  c.json(authorizationServerMetadata(new URL(c.req.url).origin)));
app.post("/oauth/register", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "oauth_register_per_ip", clientIp(c.req.raw));
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, unknown>;
    return c.json(await registerClient(c.env, body), 201, { "cache-control": "no-store" });
  } catch (error) { return oauthJsonError(error); }
});
app.get("/oauth/authorize", async (c) => {
  const origin = new URL(c.req.url).origin;
  const raw = new URL(c.req.url).searchParams;
  try {
    const params = await validateAuthorize(c.env, raw, origin);
    return c.html(await authorizePage(c.env, c.req.raw, params, raw));
  } catch (error) {
    if (error instanceof OAuthError && !["invalid_client", "invalid_request"].includes(error.error)) {
      const redirect = authorizeErrorRedirect(raw, origin, error);
      if (redirect) return c.redirect(redirect, 302);
    }
    return c.html(oauthErrorPage(origin, error instanceof OAuthError
      ? error : new OAuthError("server_error", "Internal error", 500)), error instanceof OAuthError ? 400 : 500);
  }
});
app.post("/oauth/authorize", async (c) => {
  const origin = new URL(c.req.url).origin;
  try {
    await enforceRateLimitPolicy(c.env, "oauth_authorize_per_ip", clientIp(c.req.raw));
    const form = new URLSearchParams(await readBoundedText(c.req.raw, BODY_CAP_SMALL_BYTES));
    return c.redirect(await approveAuthorize(c.env, c.req.raw, form), 302);
  } catch (error) {
    const oauthError = error instanceof OAuthError ? error
      : error instanceof OwnerzError && error.code === "input_too_large"
        ? new OAuthError("invalid_request", "Request body too large", 413)
        : new OAuthError("server_error", "Internal error", 500);
    return new Response(oauthErrorPage(origin, oauthError),
      { status: oauthError.status, headers: { "content-type": "text/html; charset=utf-8" } });
  }
});
app.post("/oauth/token", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "oauth_token_per_ip", clientIp(c.req.raw));
    const form = new URLSearchParams(await readBoundedText(c.req.raw, BODY_CAP_SMALL_BYTES));
    return c.json(await tokenEndpoint(c.env, c.req.raw, form), 200, { "cache-control": "no-store" });
  } catch (error) { return oauthJsonError(error); }
});
app.post("/oauth/revoke", async (c) => {
  try {
    await enforceRateLimitPolicy(c.env, "oauth_revoke_per_ip", clientIp(c.req.raw));
    const form = new URLSearchParams(await readBoundedText(c.req.raw, BODY_CAP_SMALL_BYTES));
    await revokeEndpoint(c.env, c.req.raw, form);
    return c.json({}, 200, { "cache-control": "no-store" });
  } catch (error) { return oauthJsonError(error); }
});

app.get("/api/oauth/grants", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    return c.json(await listOAuthGrants(c.env, auth));
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.post("/api/oauth/grants/:id/revoke", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    requireFreshSignature(auth);
    await enforceRateLimitPolicy(c.env, "keys_manage_per_account", auth.accountId, { accountId: auth.accountId });
    return c.json(await revokeOAuthGrant(c.env, auth, c.req.param("id"), c.res.headers.get("x-request-id") ?? undefined));
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});

app.post("/api/trial-key", async (c) => {
  try {
    const auth = await authenticate(c.env, c.req.raw);
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES);
    if (auth) assertBodyNetworkMatchesAuth(auth, body);
    await verifyTurnstile(c.env, body.turnstile_token ?? c.req.header("x-turnstile-token"), clientIp(c.req.raw));
    await guard(c.env, "trial_key", c.req.raw, auth ?? undefined);
    return c.json(await claimTrialKey(c.env, auth, c.res.headers.get("x-request-id") ?? undefined));
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.post("/api/tools/:id", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_LARGE_BYTES) as Record<string, any>;
    if (body.input !== undefined) assertBodyNetworkMatchesAuth(auth, body);
    if (c.req.param("id") === "get_balance") { requireScope(auth, "balance:read"); return c.json(await getBalance(c.env, auth)); }
    const input = body.input ?? body;
    const idempotencyKey = String(body.idempotency_key ?? c.req.header("idempotency-key") ?? "");
    return c.json(await runTool(c.env, auth, c.req.param("id"), input, idempotencyKey));
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});

app.post("/api/wallet/challenge", async (c) => {
  try {
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    await verifyTurnstile(c.env, body.turnstile_token ?? c.req.header("x-turnstile-token"), clientIp(c.req.raw));
    await assertOperationEnabled(c.env, "wallet_challenge");
    await enforceRateLimitPolicy(c.env, "wallet_challenge_per_ip", clientIp(c.req.raw));
    await enforceRateLimitPolicy(c.env, "wallet_challenge_per_wallet", String(body.wallet_address ?? "unknown").toLowerCase());
    return c.json(await createChallenge(c.env, String(body.wallet_address ?? ""), body.network));
  } catch (error) {
    return jsonError(error);
  }
});

app.post("/api/wallet/verify", async (c) => {
  try {
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    await enforceRateLimitPolicy(c.env, "wallet_verify_per_ip", clientIp(c.req.raw));
    await enforceRateLimitPolicy(c.env, "wallet_verify_per_wallet", String(body.wallet_address ?? "unknown").toLowerCase());
    const issued = await verifyChallenge(c.env, String(body.challenge_id ?? ""), String(body.wallet_address ?? ""), body.signature, c.res.headers.get("x-request-id") ?? undefined);
    const { _session_token, ...publicIssued } = issued;
    // Persistent session: httpOnly cookie, token never in the JSON body.
    return c.json(publicIssued, 200, { "set-cookie": sessionCookieHeader(_session_token, c.req.raw) });
  } catch (error) {
    return jsonError(error);
  }
});

// Shared across / and /app (same origin, Path=/ cookie): restore the
// account, balance, and keys without signing again.
app.get("/api/session", async (c) => {
  try {
    const auth = await authenticate(c.env, c.req.raw);
    if (!auth) return c.json({ authenticated: false });
    const balance = await getBalance(c.env, auth);
    // Phase 1 selector: both balances labeled, mainnet born at zero and
    // read-only. The credential/session network stays Sepolia; the
    // selector is view state only and never selects a spend balance.
    const [sepoliaBalance, mainnetBalance] = await Promise.all([
      getNetworkBalance(c.env, auth.accountId, "starknet-sepolia"),
      getNetworkBalance(c.env, auth.accountId, "starknet-mainnet"),
    ]);
    const trialRows = await c.env.DB.prepare(
      "SELECT network FROM ledger_entries WHERE account_id = ? AND kind = 'trial_grant'",
    ).bind(auth.accountId).all().catch(() => ({ results: [] }));
    const trialClaimedByNetwork = {
      "starknet-sepolia": (trialRows.results ?? []).some((row: any) => row.network === "starknet-sepolia"),
      "starknet-mainnet": (trialRows.results ?? []).some((row: any) => row.network === "starknet-mainnet"),
    };
    return c.json({
      authenticated: true,
      network: authNetwork(auth),
      auth_method: auth.authMethod ?? "api_key",
      wallet_address: auth.walletAddress,
      account_id: auth.accountId,
      // Internal session/oauth backing row ids are never exposed as keys.
      current_key_id: auth.authMethod === "api_key" ? auth.apiKeyId : null,
      balance_credits: balance.balance_credits,
      available_credits: balance.available_credits,
      balances: {
        "starknet-sepolia": { label: "TESTNET", ...sepoliaBalance },
        "starknet-mainnet": { label: "MAINNET", ...mainnetBalance },
      },
      networks: {
        "starknet-sepolia": { label: "Starknet Sepolia", testnet: true, enabled: true },
        "starknet-mainnet": { label: "Starknet Mainnet", testnet: false, enabled: false, read_only: true, status: "mainnet_not_open_yet" },
      },
      mainnet_enabled: false,
      trial_claimed: trialClaimedByNetwork[authNetwork(auth) as keyof typeof trialClaimedByNetwork] ?? false,
      trial_claimed_by_network: trialClaimedByNetwork,
      session_expires_at: auth.sessionExpiresAt ?? null,
      step_up_fresh: auth.authMethod === "session" &&
        Math.floor(Date.now() / 1000) - Number(auth.sessionAuthenticatedAt ?? 0) <= STEP_UP_WINDOW_SECONDS,
    });
  } catch (error) { return jsonError(error); }
});

app.post("/api/session/logout", async (c) => {
  try {
    if (c.req.header("x-ownerz-csrf") !== "1") throw new OwnerzError("csrf_required", "Missing CSRF header", 403);
    await revokeWebSession(c.env, c.req.raw);
    return c.json({ logged_out: true }, 200, { "set-cookie": clearSessionCookieHeader(c.req.raw) });
  } catch (error) { return jsonError(error); }
});

app.post("/api/topup/verify", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    assertBodyNetworkMatchesAuth(auth, body);
    return c.json(await verifyTopup(
      c.env,
      auth.accountId,
      auth.walletAddress,
      String(body.intent_id ?? ""),
      String(body.tx_hash ?? ""),
      { expectedNetwork: authNetwork(auth) },
    ));
  } catch (error) {
    return jsonError(error);
  }
});

app.post("/api/quote", async (c) => {
  try {
    const body = await readBoundedJson(c.req.raw, BODY_CAP_LARGE_BYTES) as Record<string, any>;
    await guard(c.env, "quote", c.req.raw);
    // Quote network comes from the credential when present, else the
    // Sepolia default; a body network field is never a selector and a
    // mismatch is rejected. Metered tools reject on Sepolia (0.6).
    const auth = await authenticate(c.env, c.req.raw).catch(() => null);
    if (auth) assertBodyNetworkMatchesAuth(auth, body);
    return c.json(quote(String(body.tool_id ?? ""), body.input ?? {}, auth ? authNetwork(auth) : undefined));
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.get("/api/pool-fee", async (c) => c.json(await readPoolFee(c.env, c.req.query("network") === "starknet-mainnet" ? "starknet-mainnet" : "starknet-sepolia")));
// Shielded-to-shielded swap quote (AVNU public quotes API). Quote only:
// needs the amount the user chooses to swap, never a shielded balance or
// taker address, so Ownerz learns nothing about shielded holdings.
// Execution stays in AVNU/Ekubo private mode with the user's wallet.
app.get("/api/swap-quote", async (c) => {
  const sell = (c.req.query("sell") || "STRK").toUpperCase();
  const buy = (c.req.query("buy") || "USDC").toUpperCase();
  const amount = Number(c.req.query("amount") || "1");
  const links = { avnu: "https://app.avnu.fi", ekubo: "https://app.ekubo.org" };
  if (!["STRK", "USDC"].includes(sell) || !["STRK", "USDC"].includes(buy) || sell === buy || !Number.isFinite(amount) || amount <= 0 || amount > 100000) {
    return c.json({ ok: false, error: "sell/buy must be STRK/USDC and amount in (0, 100000]", links }, 400);
  }
  const tokens: Record<string, string | undefined> = { STRK: c.env.MAINNET_STRK_ADDRESS, USDC: c.env.MAINNET_USDC_ADDRESS };
  if (!tokens[sell] || !tokens[buy]) return c.json({ ok: false, error: "swap tokens not configured", links }, 503);
  const decimals = sell === "STRK" ? 18 : 6;
  const sellAtomic = BigInt(Math.round(amount * 10 ** Math.min(decimals, 6))) * 10n ** BigInt(decimals - Math.min(decimals, 6));
  try {
    const url = "https://starknet.api.avnu.fi/swap/v3/quotes?sellTokenAddress=" + tokens[sell] + "&buyTokenAddress=" + tokens[buy] + "&sellAmount=0x" + sellAtomic.toString(16) + "&size=1";
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const data = await res.json().catch(() => null) as any;
    const quote = Array.isArray(data) ? data[0] : data?.quotes?.[0];
    if (!res.ok || !quote) return c.json({ ok: false, error: "quote unavailable", links, note: "Open AVNU or Ekubo, enable Privacy/Private, and swap shielded to shielded there." }, 502);
    const buyAtomic = String(quote.buyAmount ?? quote.buy_amount ?? "").slice(0, 80);
    return c.json({ ok: true, sell, buy, sell_amount: amount, buy_amount_atomic: buyAtomic, source: "avnu", links, note: "Quote only, no balance reveal. Execute shielded to shielded in AVNU/Ekubo private mode; Ownerz never learns your shielded balance." });
  } catch { return c.json({ ok: false, error: "quote unavailable", links }, 502); }
});
app.get("/api/private-agent/status", (c) => c.json(privateAgentStatus(c.env)));
app.post("/api/private-agent/chat", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await privateAgentChat(c.env, auth, body));
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.post("/api/private-agent/models", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await privateAgentModels(body));
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.post("/api/private-agent/tool", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await privateAgentToolCall(c.env, auth, body));
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.get("/api/proton-translate/status", (c) => c.json(protonTranslateStatus(c.env)));
app.post("/api/proton-translate", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await protonTranslate(c.env, auth, body));
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.post("/api/run", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_LARGE_BYTES) as Record<string, any>;
    assertBodyNetworkMatchesAuth(auth, body);
    const idempotencyKey = String(body.idempotency_key ?? c.req.header("idempotency-key") ?? "");
    return c.json(await runTool(c.env, auth, String(body.tool_id ?? ""), body.input ?? {}, idempotencyKey));
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.get("/api/balance", async (c) => {
  try { const auth = requireAuth(await authenticate(c.env, c.req.raw)); requireScope(auth, "balance:read"); return c.json(await getBalance(c.env, auth)); }
  catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.get("/api/creator/earnings", async (c) => {
  try { return c.json(await creatorEarnings(c.env, requireAuth(await authenticate(c.env, c.req.raw)))); }
  catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.post("/api/creator/claim", async (c) => {
  try { return c.json(await claimCreatorCredits(c.env, requireAuth(await authenticate(c.env, c.req.raw)))); }
  catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.get("/api/jobs", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    requireScope(auth, "balance:read");
    return c.json(await listJobs(c.env, auth, Number(c.req.query("limit") ?? 20)));
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.get("/api/activity", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    requireScope(auth, "balance:read");
    return c.json(await listActivity(c.env, auth, Number(c.req.query("limit") ?? 8), c.req.query("cursor")));
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.get("/api/jobs/:id", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    requireScope(auth, "balance:read");
    return c.json(await getJob(c.env, auth, c.req.param("id")));
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.get("/api/export", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "account_export", c.req.raw, auth);
    const evidence = assertExportSafe(await exportEvidence(c.env, auth));
    await recordAuditEvent(c.env, { accountId: auth.accountId, actorType: "account", eventType: "account.exported", outcome: "completed" }).catch(() => undefined);
    c.header("content-disposition", 'attachment; filename="ownerz-evidence-export.json"');
    return c.json(evidence);
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.post("/api/topup", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "topup", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    assertBodyNetworkMatchesAuth(auth, body);
    return c.json(await createTopup(c.env, auth, Number(body.credits), body.currency));
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});

app.get("/api/topup/quote", async (c) => {
  try {
    return c.json(await topupQuote(c.env, Number(c.req.query("credits") ?? 100), c.req.query("currency") ?? "USDC", c.req.query("network") === "starknet-mainnet" ? "starknet-mainnet" : "starknet-sepolia"));
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});

app.post("/api/topup/private", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "topup", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    assertBodyNetworkMatchesAuth(auth, body);
    return c.json(await createPrivateTopup(c.env, auth, Number(body.credits), body.currency));
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});

app.post("/api/proton/link", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await linkProtonEmail(c.env, auth, String(body.email ?? "")));
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.get("/api/proton/status", async (c) => {
  try { return c.json(await protonStatus(c.env, requireAuth(await authenticate(c.env, c.req.raw)))); }
  catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.post("/api/proton/mail/simulate", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "mail_simulation", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_TEXT_BYTES) as Record<string, any>;
    return c.json(await simulateMailOrder(c.env, auth, String(body.subject ?? ""), String(body.body ?? "")));
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.post("/api/proton/receipt-draft", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await receiptEmailDraft(c.env, auth, String(body.job_id ?? "")));
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.get("/api/proton/drive-backup-manifest", async (c) => {
  try { return c.json(await driveBackupManifest(c.env, requireAuth(await authenticate(c.env, c.req.raw)))); }
  catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});


app.post("/api/proton/mail/import", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "mail_simulation", c.req.raw, auth);
    return c.json(await importMailOrder(c.env, auth, await readBoundedJson(c.req.raw, BODY_CAP_LARGE_BYTES) as MailImportInput));
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.get("/api/proton/mail/orders", async (c) => {
  try { return c.json(await listMailOrders(c.env, requireAuth(await authenticate(c.env, c.req.raw)), Number(c.req.query("limit") ?? 20))); }
  catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.get("/api/proton/mail/orders/:id", async (c) => {
  try { return c.json(await getMailOrder(c.env, requireAuth(await authenticate(c.env, c.req.raw)), c.req.param("id"))); }
  catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.post("/api/proton/mail/orders/:id/approve", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await guard(c.env, "tool_execution", c.req.raw, auth);
    return c.json(await approveMailOrder(c.env, auth, c.req.param("id"), runTool));
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.post("/api/proton/mail/orders/:id/reject", async (c) => {
  try { return c.json(await rejectMailOrder(c.env, requireAuth(await authenticate(c.env, c.req.raw)), c.req.param("id"))); }
  catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.get("/api/proton/mail/orders/:id/result-draft", async (c) => {
  try { return c.json(await mailResultDraft(c.env, requireAuth(await authenticate(c.env, c.req.raw)), c.req.param("id"))); }
  catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.post("/api/keys", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    requireFreshSignature(auth);
    await enforceRateLimitPolicy(c.env, "keys_manage_per_account", auth.accountId, { accountId: auth.accountId });
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES);
    return c.json(await createApiKey(c.env, auth, {
      scopes: Array.isArray(body.scopes) ? body.scopes.map(String) : undefined,
      spendingCapCredits: body.spending_cap_credits === undefined ? undefined : Number(body.spending_cap_credits),
      expiresInSeconds: body.expires_in_seconds === undefined ? undefined : Number(body.expires_in_seconds),
      requestId: c.res.headers.get("x-request-id") ?? undefined,
      idempotencyKey: c.req.header("idempotency-key") ?? (typeof body.idempotency_key === "string" ? body.idempotency_key : undefined),
      network: body.network,
    }), 201);
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.get("/api/keys", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    await enforceRateLimitPolicy(c.env, "keys_list_per_account", auth.accountId, { accountId: auth.accountId });
    return c.json(await listApiKeys(c.env, auth));
  }
  catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.post("/api/keys/:id/revoke", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    requireFreshSignature(auth);
    await enforceRateLimitPolicy(c.env, "keys_manage_per_account", auth.accountId, { accountId: auth.accountId });
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES);
    return c.json(await revokeApiKey(c.env, auth, c.req.param("id"), { confirmCurrent: body.confirm_current === true, requestId: c.res.headers.get("x-request-id") ?? undefined }));
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.post("/api/keys/:id/rotate", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    requireFreshSignature(auth);
    await enforceRateLimitPolicy(c.env, "keys_manage_per_account", auth.accountId, { accountId: auth.accountId });
    const body = await readBoundedJsonOrEmpty(c.req.raw, BODY_CAP_SMALL_BYTES);
    assertBodyNetworkMatchesAuth(auth, body);
    const rotated = await rotateApiKey(c.env, auth, c.req.param("id"), {
      scopes: Array.isArray(body.scopes) ? body.scopes.map(String) : undefined,
      spendingCapCredits: body.spending_cap_credits === undefined ? undefined : Number(body.spending_cap_credits),
      expiresInSeconds: body.expires_in_seconds === undefined ? undefined : Number(body.expires_in_seconds),
      graceSeconds: body.grace_seconds === undefined ? undefined : Number(body.grace_seconds),
      requestId: c.res.headers.get("x-request-id") ?? undefined,
      idempotencyKey: c.req.header("idempotency-key") ?? (typeof body.idempotency_key === "string" ? body.idempotency_key : undefined),
    });
    // Keep the web session alive on the replacement key.
    if (auth.authMethod === "session" && auth.sessionId && auth.apiKeyId === c.req.param("id")) {
      await rebindWebSession(c.env, auth.sessionId, rotated.key_id).catch(() => undefined);
    }
    return c.json(rotated);
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.get("/api/account/export-manifest", async (c) => {
  try {
    const manifest = await getAccountExportManifest(c.env, requireAuth(await authenticate(c.env, c.req.raw)));
    c.header("content-disposition", 'attachment; filename="ownerz-export-manifest.json"');
    return c.json(manifest);
  }
  catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.post("/api/account/delete/request", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    requireFreshSignature(auth);
    await guard(c.env, "account_deletion", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await requestAccountDeletion(c.env, auth, {
      confirmation: String(body.confirmation ?? ""),
      exportAcknowledged: body.export_acknowledged === true,
      forfeitCredits: body.forfeit_credits === true,
    }));
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});
app.post("/api/account/delete/confirm", async (c) => {
  try {
    const auth = requireAuth(await authenticate(c.env, c.req.raw));
    requireFreshSignature(auth);
    await guard(c.env, "account_deletion", c.req.raw, auth);
    const body = await readBoundedJson(c.req.raw, BODY_CAP_SMALL_BYTES) as Record<string, any>;
    return c.json(await confirmAccountDeletion(c.env, auth, { confirmationToken: String(body.confirmation_token ?? "") }));
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});

app.post("/api/proton/free-draft", async (c) => {
  try {
    const body = await readBoundedJson(c.req.raw, BODY_CAP_TEXT_BYTES) as Record<string, any>;
    return c.json(freeMailOrderDraft(
      String(body.to ?? "ownerz.tools@proton.me"),
      String(body.tool_id ?? "redact_pii"),
      String(body.body ?? ""),
      String(body.idempotency_key ?? crypto.randomUUID()),
    ));
  } catch (error) { return jsonError(error, c.res.headers.get("x-request-id") ?? undefined); }
});

function openApi(origin: string) {
  const bearer = [{ bearerAuth: [] }];
  const problem = { description: "RFC 9457 problem details", content: { "application/problem+json": { schema: { $ref: "#/components/schemas/Problem" } } } };
  return {
    openapi: "3.1.0",
    info: { title: SITE_TITLE, version: VERSION, description: "Private agent tools for sensitive files. Quote before charge; idempotent paid execution; signed receipts." },
    servers: [{ url: origin }],
    paths: {
      ...Object.assign({}, ...TOOLS.map((tool) => projectOpenApiPathItem(tool, origin))),
      "/health": { get: { summary: "Health and D1 readiness", responses: { "200": { description: "Ready" }, "503": problem } } },
      "/api/catalog": { get: { summary: "Tool catalog with price and privacy manifests", responses: { "200": { description: "Catalog" } } } },
      "/api/quote": { post: { summary: "Quote exact credits before execution", responses: { "200": { description: "Quote" }, "400": problem, "404": problem } } },
      "/api/run": { post: { summary: "Run a paid tool idempotently", security: bearer, parameters: [{ name: "Idempotency-Key", in: "header", required: false, schema: { type: "string" } }], responses: { "200": { description: "Job and receipt" }, "401": problem, "402": problem, "409": problem } } },
      "/api/balance": { get: { summary: "Credit balance", security: bearer, responses: { "200": { description: "Balance" }, "401": problem } } },
      "/api/media-edits": { get: { summary: "My edits: this account and network agent edit links plus saved Media Studio unlock listings, paginated; local recent exports stay in the browser", security: bearer, responses: { "200": { description: "My edits" }, "401": problem } } },
      "/api/media-edit-links": { post: { summary: "Create an agent-prepared Media Studio edit link (unique bearer URL, allowlisted presets, metadata-only completion; agents have no camera access)", security: bearer, responses: { "200": { description: "Edit link" }, "400": problem, "401": problem, "429": problem } } },
      "/api/media-edit-links/{id}": { get: { summary: "Poll a media edit link: pending, opened, completed, expired, or cancelled; metadata only", security: bearer, parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Edit link status" }, "401": problem, "404": problem } } },
      "/api/expiring": { get: { summary: "Expiry Center: account deadlines on the credential network, soonest first, metadata only; filters window/type/extendable_only/status/search/sort, paginated", security: bearer, responses: { "200": { description: "Expiring items" }, "401": problem } } },
      "/api/expiring/count": { get: { summary: "Count expired, grace, or expiring within 7 days for the in-app badge", security: bearer, responses: { "200": { description: "Expiring soon count" }, "401": problem } } },
      "/api/expiring/quote": { post: { summary: "Exact quote to extend one expiring item, or the honest action when it cannot be extended; includes human renewal URL", security: bearer, responses: { "200": { description: "Extend quote" }, "401": problem, "404": problem } } },
      "/api/expiring/extend": { post: { summary: "Extend one item in place at the quoted credits, idempotent; agents without spend scope/cap room get human_approval_required plus renewal URL, no charge", security: bearer, responses: { "200": { description: "Extension result" }, "401": problem, "402": problem, "404": problem, "409": problem } } },
      "/api/expiring/bulk-quote": { post: { summary: "Quote up to 20 extensions with a total; bulk extend is sequential after one confirmation with partial results reported", security: bearer, responses: { "200": { description: "Bulk quote" }, "401": problem } } },
      "/api/expiring/bulk-extend": { post: { summary: "Sequential confirmed bulk extend (max 20), each item requoted before its charge, partial results explicit", security: bearer, responses: { "200": { description: "Bulk extension results" }, "401": problem, "409": problem } } },
      "/api/jobs": { get: { summary: "Private job history without content", security: bearer, responses: { "200": { description: "Jobs" }, "401": problem } } },
      "/api/jobs/{id}": { get: { summary: "Reopen a job result and receipt without repaying", security: bearer, parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Job" }, "401": problem, "404": problem } } },
      "/api/export": { get: { summary: "Credential-free evidence export", security: bearer, responses: { "200": { description: "Evidence export" }, "401": problem } } },
      "/api/topup": { post: { summary: "Create Starknet Sepolia USDC top-up intent bound by intent hash to the Ownerz Checkout escrow contract (disabled until deployed/configured; never pay a personal wallet)", security: bearer, responses: { "200": { description: "Checkout payment intent with intent_hash and checkout contract destination" }, "401": problem, "503": problem } } },
      "/api/topup/private": { post: { summary: "Create private STRK20 Sepolia top-up intent (poseidon commitment, helper as expected payer, Ready/Xverse Wallet API actions; secret never returned)", security: bearer, responses: { "200": { description: "Private intent with intent_commitment and wallet_api_actions" }, "401": problem, "503": problem } } },
      "/api/topup/verify": { post: { summary: "Verify public checkout PaymentReceived or private helper PrivatePaymentReceived + checkout PaymentReceived events and credit exactly once", security: bearer, responses: { "200": { description: "Credited top-up receipt" }, "401": problem, "402": problem, "409": problem, "410": problem } } },
      "/api/payment-links": { post: { summary: "Create a Sepolia payment link (amount, USDC/STRK, mode public/private/both, note, expiry); returns URL and QR", security: bearer, responses: { "200": { description: "Payment link" }, "401": problem, "429": problem } }, get: { summary: "List own payment links with status and escrow release owed", security: bearer, responses: { "200": { description: "Payment links" }, "401": problem } } },
      "/pay/{id}": { get: { summary: "Public pay page; shows only the modes the creator allowed", responses: { "200": { description: "Pay page" }, "404": problem } } },
      "/api/proton/mail/import": { post: { summary: "Import an authenticated OWNERZ/1 Proton mail order for explicit approval", security: bearer, responses: { "200": { description: "Mail order awaiting approval" }, "401": problem, "403": problem, "409": problem } } },
      "/api/proton/mail/orders/{id}/approve": { post: { summary: "Approve and execute a mail order exactly once", security: bearer, parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Delivered job and result draft state" }, "401": problem, "402": problem, "409": problem } } },
      "/api/keys": { post: { summary: "Create an API key from a fresh wallet web session; plaintext is returned once and only its hash is stored", responses: { "201": { description: "New API key shown once" }, "401": problem, "403": problem, "409": problem } }, get: { summary: "List API-key lifecycle metadata", security: bearer, responses: { "200": { description: "API keys" }, "401": problem } } },
      "/api/account/export-manifest": { get: { summary: "Account export manifest without content or credentials", security: bearer, responses: { "200": { description: "Export manifest" }, "401": problem } } },
      "/mcp": { post: { summary: "Model Context Protocol Streamable HTTP endpoint (MCP OAuth 2.1 bearer preferred, legacy API key accepted)", security: [{ oauth2: ["tools:run"] }, ...bearer], responses: { "200": { description: "MCP response" }, "401": { description: "WWW-Authenticate challenge with RFC 9728 resource_metadata" } } } },
      "/.well-known/oauth-protected-resource": { get: { summary: "RFC 9728 protected resource metadata", responses: { "200": { description: "Metadata" } } } },
      "/.well-known/oauth-authorization-server": { get: { summary: "RFC 8414 authorization server metadata", responses: { "200": { description: "Metadata" } } } },
      "/oauth/authorize": { get: { summary: "OAuth 2.1 authorization endpoint (wallet session consent, PKCE S256)", responses: { "200": { description: "Consent page" }, "302": { description: "Redirect with code" } } } },
      "/oauth/token": { post: { summary: "OAuth 2.1 token endpoint (authorization_code, rotating refresh_token)", responses: { "200": { description: "Tokens" }, "400": problem } } },
      "/oauth/register": { post: { summary: "RFC 7591 dynamic client registration", responses: { "201": { description: "Registered client" }, "400": problem } } },
      "/oauth/revoke": { post: { summary: "RFC 7009 token revocation", responses: { "200": { description: "Revoked" } } } },
    },
    components: {
      securitySchemes: { bearerAuth: { type: "http", scheme: "bearer", description: "Legacy Ownerz API key (OWNERZ_API_KEY env var / secret store, never in repo config)" }, oauth2: { type: "oauth2", description: "MCP OAuth 2.1 authorization-code + PKCE; wallet session consent with scopes and spending cap", flows: { authorizationCode: { authorizationUrl: `${origin}/oauth/authorize`, tokenUrl: `${origin}/oauth/token`, scopes: { "catalog:read": "Read catalog", "tools:run": "Run tools within cap", "balance:read": "Read balance/history", "topup:create": "Create top-up/payment intents" } } } } },
      schemas: {
        Problem: {
          type: "object",
          required: ["type", "title", "status", "detail", "code", "request_id", "retryable", "billing_status"],
          properties: {
            type: { type: "string", format: "uri" }, title: { type: "string" }, status: { type: "integer" },
            detail: { type: "string" }, code: { type: "string" }, request_id: { type: "string" },
            retryable: { type: "boolean" }, billing_status: { type: "string", enum: ["not_charged", "settled", "refunded", "unknown"] },
          },
        },
      },
    },
  };
}

function textResult(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

function createServer(env: Env, auth: AuthContext | null, clientIp = "unknown") {
  const server = new McpServer({ name: SITE_TITLE, version: VERSION });

  server.registerTool(
    "get_trial_key",
    { description: "Claim the one-time 25-credit trial for an already wallet-verified Ownerz account on its network (Sepolia 100 welcome + 25 trial = 125; mainnet trial expires 30 days after the grant; purchased credits do not expire). Connect and verify a Starknet wallet first; unauthenticated and non-wallet accounts cannot claim." },
    async () => textResult(await claimTrialKey(env, auth, crypto.randomUUID())),
  );

  server.registerTool(
    "catalog_search",
    {
      description: "Find private Ownerz tools by task. Price and privacy level are returned before execution.",
      inputSchema: { query: z.string().default("") },
    },
    async ({ query }) => textResult({ tools: searchTools(query) }),
  );

  server.registerTool(
    "catalog_get",
    {
      description: "Get one Ownerz tool manifest, including schema, price model, privacy level, retention, and provider.",
      inputSchema: { tool_id: z.string() },
    },
    async ({ tool_id }) => {
      const tool = findTool(tool_id);
      if (!tool) throw new OwnerzError("tool_not_found", `Unknown tool: ${tool_id}`, 404);
      return textResult(tool);
    },
  );

  server.registerTool(
    "quote_tool",
    {
      description: "Quote exact Ownerz credits for a tool input before running it.",
      inputSchema: { tool_id: z.string(), input: z.record(z.string(), z.unknown()).default({}) },
    },
    async ({ tool_id, input }) => textResult(quote(tool_id, input, auth ? authNetwork(auth) : undefined)),
  );

  server.registerTool(
    "run_tool",
    {
      description: "Run a paid Ownerz file tool idempotently. Credits are reserved, then settled or refunded exactly once.",
      inputSchema: {
        tool_id: z.string(),
        input: z.record(z.string(), z.unknown()),
        idempotency_key: z.string().min(1).max(128),
        network: z.enum(["starknet-sepolia", "starknet-mainnet"]).optional(),
      },
    },
    async ({ tool_id, input, idempotency_key, network }) => {
      const a = requireAuth(auth);
      // Network comes from the credential only; a mismatched field is
      // rejected before any debit (never honored as a balance selector).
      assertBodyNetworkMatchesAuth(a, { network });
      return textResult(await runTool(env, a, tool_id, input, idempotency_key));
    },
  );

  server.registerTool(
    "get_job",
    {
      description: "Get an Ownerz job status, encrypted-result payload after server decryption, and signed receipt.",
      inputSchema: { job_id: z.string() },
    },
    async ({ job_id }) => { const a = requireAuth(auth); requireScope(a, "balance:read"); return textResult(await getJob(env, a, job_id)); },
  );

  server.registerTool(
    "get_balance",
    { description: "Get available, reserved, and spent Ownerz credits. Requires the balance:read scope." },
    async () => { const a = requireAuth(auth); requireScope(a, "balance:read"); return textResult(await getBalance(env, a)); },
  );

  server.registerTool(
    "list_jobs",
    {
      description: "List private job history with billing status and receipt IDs, without file content.",
      inputSchema: { limit: z.number().int().min(1).max(100).default(20) },
    },
    async ({ limit }) => { const a = requireAuth(auth); requireScope(a, "balance:read"); return textResult(await listJobs(env, a, limit)); },
  );

  server.registerTool(
    "export_evidence",
    { description: "Export credential-free account evidence: balance, jobs, receipts, and ledger entries." },
    async () => textResult(await exportEvidence(env, requireAuth(auth))),
  );

  server.registerTool(
    "link_proton_email",
    {
      description: "Link a Proton Mail address for future receipt delivery. The address is encrypted at rest and no mail is sent.",
      inputSchema: { email: z.string().email() },
    },
    async ({ email }) => textResult(await linkProtonEmail(env, requireAuth(auth), email)),
  );

  server.registerTool(
    "proton_status",
    { description: "Show Proton Mail, Drive, Pass, and Lumo integration status and limits." },
    async () => textResult(await protonStatus(env, requireAuth(auth))),
  );

  server.registerTool(
    "simulate_mail_order",
    {
      description: "Simulate a Proton Mail order and return a quote awaiting explicit approval. Never charges or sends mail.",
      inputSchema: { subject: z.string().default(""), body: z.string().max(100_000) },
    },
    async ({ subject, body }) => textResult(await simulateMailOrder(env, requireAuth(auth), subject, body)),
  );

  server.registerTool(
    "receipt_email_draft",
    {
      description: "Create an unsent Proton Mail receipt draft for a completed job.",
      inputSchema: { job_id: z.string() },
    },
    async ({ job_id }) => textResult(await receiptEmailDraft(env, requireAuth(auth), job_id)),
  );

  server.registerTool(
    "drive_backup_manifest",
    { description: "Create a hash-verified evidence backup manifest for upload through the user's own Proton Drive CLI." },
    async () => textResult(await driveBackupManifest(env, requireAuth(auth))),
  );

  server.registerTool(
    "free_mail_order_draft",
    {
      description: "Create a Proton Mail Free manual order draft with quote and mailto link. No Bridge, paid plan, charge, or send.",
      inputSchema: {
        to: z.string().email().default("ownerz.tools@proton.me"),
        tool_id: z.enum(["pdf_to_text", "text_to_pdf", "redact_pii", "summarize"]),
        body: z.string().max(100_000),
        idempotency_key: z.string().min(1),
      },
    },
    async ({ to, tool_id, body, idempotency_key }) => textResult(freeMailOrderDraft(to, tool_id, body, idempotency_key)),
  );


  server.registerTool(
    "import_mail_order",
    {
      description: "Import an authenticated OWNERZ/1 Proton mail order. Sender must match the linked Proton address. Never executes or charges before explicit approval.",
      inputSchema: {
        from: z.string(),
        subject: z.string().optional(),
        body: z.string().max(220_000),
        message_id: z.string().optional(),
        source: z.enum(["proton_free_manual", "proton_bridge", "eml_import", "api"]).default("api"),
        attachments: z.array(z.object({
          filename: z.string(), content_type: z.string(), size_bytes: z.number().int().nonnegative(),
          sha256: z.string().optional(), text: z.string().optional(), pdf_base64: z.string().optional(),
        })).max(3).optional(),
      },
    },
    async (input) => textResult(await importMailOrder(env, requireAuth(auth), input)),
  );
  server.registerTool(
    "list_mail_orders",
    { description: "List Proton mail orders without pending content.", inputSchema: { limit: z.number().int().min(1).max(100).default(20) } },
    async ({ limit }) => textResult(await listMailOrders(env, requireAuth(auth), limit)),
  );
  server.registerTool(
    "get_mail_order",
    { description: "Get one Proton mail order state without pending content.", inputSchema: { mail_order_id: z.string() } },
    async ({ mail_order_id }) => textResult(await getMailOrder(env, requireAuth(auth), mail_order_id)),
  );
  server.registerTool(
    "approve_mail_order",
    { description: "Explicitly approve and execute a Proton mail order exactly once.", inputSchema: { mail_order_id: z.string() } },
    async ({ mail_order_id }) => textResult(await approveMailOrder(env, requireAuth(auth), mail_order_id, runTool)),
  );
  server.registerTool(
    "reject_mail_order",
    { description: "Reject a Proton mail order, erase pending encrypted input, and charge nothing.", inputSchema: { mail_order_id: z.string() } },
    async ({ mail_order_id }) => textResult(await rejectMailOrder(env, requireAuth(auth), mail_order_id)),
  );
  server.registerTool(
    "mail_result_draft",
    { description: "Create an unsent Proton result and receipt draft for a delivered mail order.", inputSchema: { mail_order_id: z.string() } },
    async ({ mail_order_id }) => textResult(await mailResultDraft(env, requireAuth(auth), mail_order_id)),
  );
  server.registerTool(
    "list_api_keys",
    { description: "List API-key lifecycle metadata without hashes or plaintext. A bearer key sees only itself; OAuth grants cannot manage API keys. Manage all keys from the wallet session on the website." },
    async () => {
      const a = requireAuth(auth);
      await enforceRateLimitPolicy(env, "keys_list_per_account", a.accountId, { accountId: a.accountId });
      return textResult(await listApiKeys(env, a));
    },
  );
  server.registerTool(
    "revoke_api_key",
    { description: "Revoke your own API key (bearer keys can only revoke themselves; OAuth grants cannot manage keys). Revoking the current key requires confirm_current.", inputSchema: { key_id: z.string(), confirm_current: z.boolean().default(false) } },
    async ({ key_id, confirm_current }) => {
      const a = requireAuth(auth);
      await enforceRateLimitPolicy(env, "keys_manage_per_account", a.accountId, { accountId: a.accountId });
      return textResult(await revokeApiKey(env, a, key_id, { confirmCurrent: confirm_current, requestId: crypto.randomUUID() }));
    },
  );
  server.registerTool(
    "rotate_api_key",
    { description: "Rotate your own API key (bearer keys can only rotate themselves, without broadening scopes or spending cap; OAuth grants cannot manage keys). WARNING: the replacement plaintext is returned in this tool result and lands in the agent transcript. Prefer rotating from the wallet session on the website, where the key is shown once in a popup.", inputSchema: { key_id: z.string(), grace_seconds: z.number().int().min(0).max(3600).default(0), idempotency_key: z.string().max(128).optional() } },
    async ({ key_id, grace_seconds, idempotency_key }) => {
      const a = requireAuth(auth);
      await enforceRateLimitPolicy(env, "keys_manage_per_account", a.accountId, { accountId: a.accountId });
      return textResult(await rotateApiKey(env, a, key_id, { graceSeconds: grace_seconds, idempotencyKey: idempotency_key, requestId: crypto.randomUUID() }));
    },
  );
  server.registerTool(
    "account_export_manifest",
    { description: "Get account export counts and exclusions without content or credentials." },
    async () => textResult(await getAccountExportManifest(env, requireAuth(auth))),
  );

  server.registerTool(
    "create_sign_url",
    {
      description: "Create a non-custodial Ownerz signing deep link for an on-chain wallet action only (topup, payment_link_pay, paid_file_unlock_pay, soulbound_claim, token_gate_clear, privacy_bridge). Returns sign_url to send the user; they sign in their own wallet, Ownerz never holds keys. Expires in 15 minutes, one-time completion, no secret in the URL. Session/API-key and no-sign tools must not use this.",
      inputSchema: {
        action: z.enum(["topup", "payment_link_pay", "paid_file_unlock_pay", "soulbound_claim", "token_gate_clear", "privacy_bridge"]),
        target_id: z.string().max(128).optional(),
        amount: z.number().positive().max(100_000).optional(),
        currency: z.enum(["USDC", "STRK"]).optional(),
        mode: z.enum(["public", "private", "both"]).optional(),
      },
    },
    async (input) => textResult(await createSignIntent(env, requireAuth(auth), input, "https://ownerz.naiamstudio.com")),
  );
  server.registerTool(
    "get_sign_intent_status",
    {
      description: "Poll a signing deep link created with create_sign_url: pending, completed, or expired. Completion is one-time; an expired link needs a fresh create_sign_url, never a re-sign of the old one.",
      inputSchema: { sign_intent_id: z.string().max(128) },
    },
    async ({ sign_intent_id }) => textResult(await getSignIntent(env, requireAuth(auth), sign_intent_id, "https://ownerz.naiamstudio.com")),
  );

  const mediaEditPresetSchema = z.object({
    operation: z.enum(["edit", "extract_poster", "extract_audio"]).optional(),
    filter: z.enum(["original", "vivid", "mono", "warm", "cool", "soft", "none", "sepia", "contrast"]).optional(),
    trim_start_seconds: z.number().min(0).max(300).optional(),
    trim_end_seconds: z.number().min(0).max(300).optional(),
    mute: z.boolean().optional(),
    volume: z.number().min(0).max(1).optional(),
    speed: z.number().optional(),
    export_format: z.enum(["png", "jpeg", "jpg", "webp", "webm", "wav"]).optional(),
    retention_days: z.union([z.literal(1), z.literal(7), z.literal(30)]).optional(),
    rotate_degrees: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional(),
    flip: z.boolean().optional(),
    resize_width: z.number().int().min(16).max(8000).optional(),
    crop_percent: z.number().min(10).max(100).optional(),
    gain: z.number().min(0).max(2).optional(),
    fade_in_seconds: z.number().min(0).max(10).optional(),
    fade_out_seconds: z.number().min(0).max(10).optional(),
    reverse: z.boolean().optional(),
    normalize: z.boolean().optional(),
  }).strict();
  server.registerTool(
    "create_media_edit_link",
    {
      description: "Prepare a unique Ownerz Media Studio edit link for a human. Use when the human asks you to edit/capture a photo, video, or audio: you cannot access their camera, microphone, or files, so send them edit_url and they edit locally in their browser. Presets are allowlisted Media Studio settings only; no URLs, redirects, or callbacks. The link is a bearer link (share like a key), expires (default 60 minutes, max 24 hours), and completes once. Completion returns metadata only, plus an unlock link if the human saves one; a local download never sends the file to you.",
      inputSchema: {
        media_kind: z.enum(["photo", "video", "audio"]),
        title: z.string().max(80).optional(),
        instructions: z.string().max(500).optional(),
        preset: mediaEditPresetSchema.optional(),
        return_mode: z.enum(["download", "save_unlock"]).optional(),
        expires_in_seconds: z.number().int().min(300).max(86400).optional(),
        idempotency_key: z.string().max(128).optional(),
        network: z.enum(["starknet-sepolia", "starknet-mainnet"]).optional(),
      },
    },
    async (input) => {
      const a = requireAuth(auth); requireScope(a, "tools:run");
      assertBodyNetworkMatchesAuth(a, input as Record<string, unknown>);
      await enforceRateLimitPolicy(env, "media_edit_create_per_account", a.accountId, { accountId: a.accountId });
      return textResult(await createMediaEditLink(env, a, input as Record<string, unknown>, "https://ownerz.naiamstudio.com"));
    },
  );
  server.registerTool(
    "get_media_edit_link_status",
    {
      description: "Poll a media edit link created with create_media_edit_link: pending, opened, completed (completed_local_download or completed_saved_unlock), expired, or cancelled. Metadata only; the media content is never returned.",
      inputSchema: { media_edit_link_id: z.string().max(128) },
    },
    async ({ media_edit_link_id }) => {
      const a = requireAuth(auth); requireScope(a, "tools:run");
      await enforceRateLimitPolicy(env, "media_edit_poll_per_account", a.accountId, { accountId: a.accountId });
      return textResult(await getMediaEditLinkStatus(env, a, media_edit_link_id, "https://ownerz.naiamstudio.com"));
    },
  );
  server.registerTool(
    "cancel_media_edit_link",
    {
      description: "Cancel a pending or opened media edit link you created. Completed links cannot be cancelled.",
      inputSchema: { media_edit_link_id: z.string().max(128) },
    },
    async ({ media_edit_link_id }) => {
      const a = requireAuth(auth); requireScope(a, "tools:run");
      return textResult(await cancelMediaEditLink(env, a, media_edit_link_id, "https://ownerz.naiamstudio.com"));
    },
  );


  server.registerTool(
    "everyday_tool_link",
    {
      description: "Get the focused Ownerz page link for an everyday local tool (PDF, HEIC, GIF, image, video, audio, captions, ZIP, checksum, CV, quote, receipt, contract, password, screen recorder, teleprompter, Chinchon scorekeeper). Local tools run free in the human browser with no signup and nothing uploads; send the human this link. Gated tools return their honest gate reason.",
      inputSchema: { tool_id: z.string().min(1).max(64) },
    },
    async ({ tool_id }) => {
      requireAuth(auth);
      const tool = everydayTool(tool_id);
      if (!tool) throw new OwnerzError("invalid_input", "Unknown everyday tool_id");
      return textResult({
        tool_id: tool.id, title: tool.title, kind: tool.kind,
        url: tool.id === "chinchon_scorekeeper" ? "https://ownerz.naiamstudio.com/chinchon" : `https://ownerz.naiamstudio.com/everyday/${tool.id}`,
        note: tool.kind === "local" ? "Free, local, no signup. Nothing uploads."
          : tool.kind === "gated" ? tool.description
          : "Open the page; hosted/stored pricing is quoted before charge.",
      });
    },
  );
  server.registerTool(
    "create_everyday_object",
    {
      description: "Create a stored everyday object: short_link, bio_page, poll_maker, form_builder, or booking_page. Quote first with quote_only=true; storage is priced by size x retention (1/7/30/90 days), owner/network scoped, capped config and responses, extendable in Expiry Center.",
      inputSchema: {
        kind: z.enum(["short_link", "bio_page", "poll_maker", "form_builder", "booking_page"]),
        config: z.record(z.string(), z.unknown()),
        slug: z.string().max(40).optional(),
        days: z.union([z.literal(1), z.literal(7), z.literal(30), z.literal(90)]).optional(),
        quote_only: z.boolean().optional(),
        network: z.enum(["starknet-sepolia", "starknet-mainnet"]).optional(),
      },
    },
    async (input) => {
      const a = requireAuth(auth); requireScope(a, "tools:run");
      assertBodyNetworkMatchesAuth(a, input as Record<string, unknown>);
      return textResult(await createEverydayObject(env, a, input, "https://ownerz.naiamstudio.com"));
    },
  );
  server.registerTool(
    "list_everyday_objects",
    {
      description: "List your stored everyday objects (short links, bio pages, polls, forms, booking pages) on the credential network, soonest expiry first.",
      inputSchema: { network: z.enum(["starknet-sepolia", "starknet-mainnet"]).optional() },
    },
    async (input) => {
      const a = requireAuth(auth);
      assertBodyNetworkMatchesAuth(a, input as Record<string, unknown>);
      return textResult(await listEverydayObjects(env, a, "https://ownerz.naiamstudio.com"));
    },
  );
  server.registerTool(
    "get_everyday_object_results",
    {
      description: "Owner-only config and capped responses for one stored everyday object.",
      inputSchema: { id: z.string().min(1).max(64) },
    },
    async ({ id }) => textResult(await getEverydayObjectResults(env, requireAuth(auth), id)),
  );
  server.registerTool(
    "delete_everyday_object",
    {
      description: "Delete one of your stored everyday objects immediately. The public link stops working.",
      inputSchema: { id: z.string().min(1).max(64) },
    },
    async ({ id }) => {
      const a = requireAuth(auth); requireScope(a, "tools:run");
      return textResult(await deleteEverydayObject(env, a, id));
    },
  );

  const expiryItemTypeSchema = z.enum(EXPIRY_ITEM_TYPES);
  const expiryRefSchema = {
    item_type: expiryItemTypeSchema,
    item_id: z.string().min(1).max(160),
    days: z.number().int().min(1).max(365),
    network: z.enum(["starknet-sepolia", "starknet-mainnet"]).optional(),
  };
  server.registerTool(
    "list_expiring_items",
    {
      description: "Expiry Center: list this account's deadlines on the credential network, soonest first, metadata only (no content, ciphertext, secrets, key hashes, or bearer <redacted> Covers listings, channels and recovery envelopes/files, Secret Vault items/grants, hosted and Project Memory storage, payment/sign/media links, trial credit lots, API keys and agent grants, Blind Relay, trade/dispute/download windows, badges, ZOR, Season share link, external tool access, and stored job results. Each item is extendable, action_required, or informational with consequence and quote options. Purchased credits do not expire; mainnet trial credits expire 30 days after the grant and cannot be extended. Free.",
      inputSchema: {
        window: z.enum(["24h", "7d", "30d", "all", "expired"]).optional(),
        type: expiryItemTypeSchema.optional(),
        extendable_only: z.boolean().optional(),
        status: z.string().max(64).optional(),
        search: z.string().max(128).optional(),
        sort: z.enum(["soonest", "latest", "size", "quote"]).optional(),
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().min(0).max(10000).optional(),
        network: z.enum(["starknet-sepolia", "starknet-mainnet"]).optional(),
      },
    },
    async (input) => {
      const a = requireAuth(auth);
      assertBodyNetworkMatchesAuth(a, input as Record<string, unknown>);
      await enforceRateLimitPolicy(env, "expiry_list_per_account", a.accountId, { accountId: a.accountId });
      return textResult(await listExpiringItems(env, a, input, "https://ownerz.naiamstudio.com"));
    },
  );
  server.registerTool(
    "quote_extend_item",
    {
      description: "Quote extending one Expiry Center item by its native increment (for example listing +1/+7/+30 days, channel +1/+7, vault/hosted memory +30/+90/+365, payment link free +1/+7/+30 within 30 days of creation, Project Memory lot +365). Exact credits before charge, listed_at/reputation preserved. Non-extendable deadlines return the action and a human renewal URL; security windows and hashed terms are never silently extended. Free.",
      inputSchema: expiryRefSchema,
    },
    async (input) => {
      const a = requireAuth(auth);
      assertBodyNetworkMatchesAuth(a, input as Record<string, unknown>);
      await enforceRateLimitPolicy(env, "expiry_list_per_account", a.accountId, { accountId: a.accountId });
      return textResult(await quoteExtendItem(env, a, input as Record<string, unknown>, "https://ownerz.naiamstudio.com"));
    },
  );
  server.registerTool(
    "extend_item",
    {
      description: "Extend one Expiry Center item in place at the exact quoted credits, idempotent, owner-only, horizon-capped, refunded on race. Paid extends need tools:run or topup:create scope plus spend-cap room; without it this returns human_approval_required with a human renewal URL and charges nothing, so send that link to the human. Trial credits cannot pay for storage objects. Bulk: quote with quote_extend_item per item, then extend sequentially and report partial results.",
      inputSchema: { ...expiryRefSchema, idempotency_key: z.string().min(1).max(128) },
    },
    async (input) => {
      const a = requireAuth(auth);
      assertBodyNetworkMatchesAuth(a, input as Record<string, unknown>);
      await enforceRateLimitPolicy(env, "expiry_extend_per_account", a.accountId, { accountId: a.accountId });
      return textResult(await extendExpiringItem(env, a, input as Record<string, unknown>, "https://ownerz.naiamstudio.com"));
    },
  );

  const vaultEnvelopeSchema = z.object({
    v: z.literal(1), alg: z.string().max(128), alg_version: z.literal(1),
    layer: z.enum(["pqc", "hybrid", "classical"]),
    ciphertext: z.string().max(90000), iv: z.string().max(64),
    wrapped_dek: z.string().max(256), wrap_iv: z.string().max(64),
    kem_ciphertext: z.string().max(2000).optional(),
    ephemeral_x25519_public_key: z.string().max(128).optional(),
    salt: z.string().max(128), recipient_fingerprint: z.string().max(64),
  });
  server.registerTool("quote_secret_vault",
    { description: "Quote Secret Vault storage. PQC first (ML-KEM-768), hybrid interop, classical only explicit labeled opt-in. Encrypt on the client; Ownerz stores ciphertext only. No seeds or wallet private keys.", inputSchema: { policy: z.enum(["pqc","hybrid","classical"]).default("pqc"), allow_classical_explicit: z.boolean().optional(), retention_days: z.number().int().default(30) } },
    async (input) => textResult(quoteSecretVault(input)));
  server.registerTool("store_secret",
    { description: "Store a client-encrypted secret envelope (API key/token/password/note). Plaintext and private keys are refused; envelope alg must match policy, never silent downgrade. Quote first.", inputSchema: { display_name: z.string().max(80).optional(), secret_type: z.enum(["api_key","token","password","note"]).default("api_key"), retention_days: z.number().int().default(30), policy: z.enum(["pqc","hybrid","classical"]).default("pqc"), allow_classical_explicit: z.boolean().optional(), not_seed_or_wallet_key: z.literal(true), envelope: vaultEnvelopeSchema, idempotency_key: z.string().max(128).optional() } },
    async (input) => textResult(await storeSecret(env, requireAuth(auth), input)));
  server.registerTool("list_secrets",
    { description: "List Secret Vault metadata and actual crypto layer badge. No plaintext exists server-side.", inputSchema: {} },
    async () => textResult(await listSecrets(env, requireAuth(auth))));
  server.registerTool("request_secret_unlock",
    { description: "Request scoped agent unlock of a vault secret. Register the agent recipient public keys (generate the keypair locally, private key never leaves the agent); returns approve_url for the owner to approve in their browser by rewrapping the DEK. TTL and max uses bounded.", inputSchema: { secret_id: z.string().max(128), agent_label: z.string().max(80).optional(), policy: z.enum(["pqc","hybrid","classical"]).default("pqc"), allow_classical_explicit: z.boolean().optional(), allow_downgrade_explicit: z.boolean().optional(), recipient_public: z.object({ ml_kem_768_public_key: z.string().max(2000).optional(), x25519_public_key: z.string().max(128).optional() }), ttl_seconds: z.number().int().min(300).max(604800).default(3600), max_uses: z.number().int().min(1).max(100).default(1) } },
    async (input) => textResult(await requestSecretGrant(env, requireAuth(auth), input, "https://ownerz.naiamstudio.com")));
  server.registerTool("fetch_granted_secret",
    { description: "Fetch the rewrapped envelope under an owner-approved grant. Decrypt locally with the agent recipient private key; use-counted and audited.", inputSchema: { grant_id: z.string().max(128) } },
    async ({ grant_id }) => textResult(await fetchGrantedSecret(env, requireAuth(auth), grant_id)));
  server.registerTool("revoke_secret_grant",
    { description: "Revoke a pending or approved Secret Vault grant.", inputSchema: { grant_id: z.string().max(128) } },
    async ({ grant_id }) => textResult(await revokeSecretGrant(env, requireAuth(auth), grant_id)));
  server.registerTool("delete_secret",
    { description: "Delete a vault secret ciphertext and revoke its grants.", inputSchema: { secret_id: z.string().max(128) } },
    async ({ secret_id }) => textResult(await deleteSecret(env, requireAuth(auth), secret_id)));
  const secretStorageInput = {
    kind: z.enum(["provider_key", "provider_profile", "channel_access", "agent_profile", "access"]),
    label: z.string().max(80).optional(),
    provider_id: z.enum(["lumo", "openrouter", "openai", "anthropic", "gemini", "xiaomi", "groq", "deepseek", "mistral", "xai"]).optional(),
    retention_days: z.number().int().default(30),
    not_seed_or_wallet_key: z.literal(true),
    envelope: vaultEnvelopeSchema,
  };
  server.registerTool("quote_secret_storage",
    { description: "Quote Secret Storage (opt-in BYOK provider key/profile or access sealed client-side to the account ML-KEM-768 recovery key). Ciphertext only, size x retention. No seeds or wallet private keys; plaintext fields refused.", inputSchema: secretStorageInput },
    async (input) => textResult(await quoteSecretStorage(env, requireAuth(auth), input)));
  server.registerTool("store_secret_storage",
    { description: "Store a Secret Storage envelope sealed to the registered recovery key. Quote first; exact credits charged once. Unlock happens only in the owner's browser after wallet signature.", inputSchema: secretStorageInput },
    async (input) => textResult(await storeSecretStorageItem(env, requireAuth(auth), input)));
  server.registerTool("list_secret_storage",
    { description: "List Secret Storage metadata (kind, label, provider, expiry). Ciphertext is never listed; no plaintext exists server-side.", inputSchema: {} },
    async () => textResult(await listSecretStorageItems(env, requireAuth(auth))));
  server.registerTool("fetch_secret_storage_envelope",
    { description: "Fetch own Secret Storage ciphertext envelope to decrypt locally with the recovery private key. Owner account/network only.", inputSchema: { id: z.string().max(128) } },
    async ({ id }) => textResult(await fetchSecretStorageEnvelope(env, requireAuth(auth), id)));
  server.registerTool("extend_secret_storage",
    { description: "Extend a Secret Storage item 30/90/365 days at size x retention credits; quote_only first for the exact price.", inputSchema: { id: z.string().max(128), days: z.number().int().default(30), quote_only: z.boolean().optional() } },
    async ({ id, days, quote_only }) => textResult(await extendSecretStorageItem(env, requireAuth(auth), id, { days, quote_only })));
  server.registerTool("delete_secret_storage",
    { description: "Delete a Secret Storage item ciphertext immediately.", inputSchema: { id: z.string().max(128) } },
    async ({ id }) => textResult(await deleteSecretStorageItem(env, requireAuth(auth), id)));

  server.registerTool(
    "create_topup",
    {
      description: "Create a Starknet Sepolia USDC or STRK top-up intent (STRK priced by live STRK/USD quote with disclosed 1% buffer) bound by intent_hash to the Ownerz Checkout escrow contract. Disabled until the checkout contract is deployed/configured. Pay the contract (never a personal wallet) the exact amount passing intent_hash, then verify the transaction hash; escrow releases after verified credit or refunds after expiry.",
      inputSchema: { credits: z.number().int().min(100).max(100_000), currency: z.enum(["USDC", "STRK"]).default("USDC"), network: z.enum(["starknet-sepolia", "starknet-mainnet"]).optional() },
    },
    async ({ credits, currency, network }) => { const a = requireAuth(auth); assertBodyNetworkMatchesAuth(a, { network }); return textResult(await createTopup(env, a, credits, currency)); },
  );
  server.registerTool(
    "create_private_topup",
    {
      description: "Create a private STRK20 Starknet Sepolia top-up intent bound by poseidon intent_commitment. Returns Ready/Xverse Wallet API withdraw+invoke actions to the Ownerz helper; secret and viewing key are never requested or returned. Amount/timing/helper leg are public, payer inside pool is hidden. Then verify_topup with only the tx hash.",
      inputSchema: { credits: z.number().int().min(100).max(100_000), currency: z.enum(["USDC", "STRK"]).default("USDC"), network: z.enum(["starknet-sepolia", "starknet-mainnet"]).optional() },
    },
    async ({ credits, currency, network }) => { const a = requireAuth(auth); assertBodyNetworkMatchesAuth(a, { network }); return textResult(await createPrivateTopup(env, a, credits, currency)); },
  );
  server.registerTool(
    "verify_topup",
    {
      description: "Verify a public or private Sepolia top-up by transaction hash and credit exactly once. Duplicate verification returns the same receipt without double credit. Never pay again when status is unknown; recover from the receipt.",
      inputSchema: { intent_id: z.string(), tx_hash: z.string() },
    },
    async ({ intent_id, tx_hash }) => {
      const verifiedAuth = requireAuth(auth);
      return textResult(await verifyTopup(env, verifiedAuth.accountId, verifiedAuth.walletAddress, intent_id, tx_hash, { expectedNetwork: authNetwork(verifiedAuth) }));
    },
  );

  server.registerTool(
    "create_payment_link",
    {
      description: "Create a payment link on your credential network (Starknet Sepolia or mainnet) (payout request, not a credit top-up): amount in USD with accepted_assets [USDC, STRK] (payer chooses, exact token quoted before signing) or exact amount_token (e.g. 6 STRK, single asset), mode public/private/both (both = payer chooses; pay page shows only allowed buttons and the server enforces it), note, expiry. Returns URL and QR SVG. Payer pays the Ownerz Checkout escrow; on verified payment the payout is owed to your address and released from escrow (operator-executed, not automatic yet). No Ownerz credits are issued. Mainnet open with low caps.",
      inputSchema: {
        amount_usd: z.number().min(0.01).max(100).optional(),
        amount_token: z.number().positive().optional(),
        currency: z.enum(["USDC", "STRK"]).default("USDC"),
        accepted_assets: z.array(z.enum(["USDC", "STRK"])).min(1).max(2).optional().describe("Assets seller accepts for the USD price; buyer chooses one, exact token amount quoted before signing. Default: [currency]."),
        mode: z.enum(["public", "private", "both"]).default("both"),
        note: z.string().max(140).optional(),
        expires_in_seconds: z.number().int().min(3600).max(2_592_000).default(604_800),
      },
    },
    async (input) => textResult(await createPaymentLink(env, requireAuth(auth), input, "https://ownerz-mcp.naiam-founders.workers.dev")),
  );
  server.registerTool(
    "list_payment_links",
    { description: "List your payment links with status (active/paid/expired) and escrow release owed to your address." },
    async () => textResult(await listPaymentLinks(env, requireAuth(auth), "https://ownerz-mcp.naiam-founders.workers.dev")),
  );

  server.registerTool(
    "create_soulbound_badge",
    {
      description: "Create a soulbound badge claim link on your credential network (Starknet Sepolia or mainnet) (event attendance / credential proof): name, optional event_name, description, image_url, max_claims, claim expiry. Returns claim URL and QR SVG. Anyone with the link mints one non-transferable token per wallet, paying their own gas; terms are hashed on-chain and cannot be altered, and you as issuer can revoke a token or the whole badge. Public badge: claiming links wallet and event on-chain. Sepolia creation is open. Mainnet creation opens with the version 2 signed issuer terms upgrade. When the version 2 badge contract is configured for your network, creation takes two calls: the first call returns status signature_required with SNIP-12 typed_data and no badge exists yet; the issuer wallet signs typed_data; the second call repeats the same fields plus salt, expires_at, and issuer_signature from the first result, and the signature is checked on the issuer account before the badge is stored. When version 2 is not configured on Sepolia, one call creates the badge on version 1 and salt, expires_at, and issuer_signature must be omitted. When version 2 is not configured on mainnet, creation returns mainnet_badge_creation_paused.",
      inputSchema: {
        name: z.string().min(1).max(80),
        event_name: z.string().max(120).optional(),
        description: z.string().max(500).optional(),
        image_url: z.string().url().optional(),
        max_claims: z.number().int().min(1).max(10_000).default(100),
        expires_in_seconds: z.number().int().min(3600).max(31_536_000).default(2_592_000),
        salt: z.string().max(66).optional().describe("Version 2 only: salt felt from the signature_required result. Repeat it unchanged in the second call. Omit it in the first call and when version 2 is not configured."),
        expires_at: z.number().int().positive().optional().describe("Version 2 only: expiry unix time in seconds from the signature_required result. Repeat it unchanged in the second call. Omit it in the first call and when version 2 is not configured."),
        issuer_signature: z.array(z.string().max(66)).min(1).max(BADGE_MAX_SIGNATURE_FELTS).optional().describe("Version 2 only: issuer wallet signature felts over the typed_data from the signature_required result. Send it in the second call with the same fields plus salt and expires_at."),
      },
    },
    async (input) => textResult(await createSoulboundBadge(env, requireAuth(auth), input, "https://ownerz-mcp.naiam-founders.workers.dev")),
  );
  server.registerTool(
    "list_soulbound_badges",
    { description: "List your soulbound badges with claim URL, status (active/expired), and recorded claims." },
    async () => textResult(await listSoulboundBadges(env, requireAuth(auth), "https://ownerz-mcp.naiam-founders.workers.dev")),
  );
  server.registerTool(
    "verify_soulbound_badge",
    {
      description: "Verify on-chain whether a Starknet wallet holds a valid (not revoked) token for a soulbound badge claim link.",
      inputSchema: { badge_link_id: z.string(), address: z.string() },
    },
    async ({ badge_link_id, address }) => textResult(await verifySoulboundBadge(env, badge_link_id, { address })),
  );

  server.registerTool(
    "buy_zor_session",
    {
      description: "Buy a ZOR navigation time pack: 10 minutes for 15 credits, 30 for 36, 60 for 60. Returns a session token shown once (only its SHA-512 hash is stored; never put it in a URL). Fetches with zor_fetch inside the window cost no extra credits, bounded by request/bandwidth caps (60/150/250 requests, 25/60/100 MB) and 20 requests/minute. Per-request zor_proxy remains 2 credits. Responses carry time_remaining_seconds and a session_expiring_soon warning at <=2 minutes or <=20% left.",
      inputSchema: { minutes: z.union([z.literal(10), z.literal(30), z.literal(60)]).default(10), idempotency_key: z.string().max(128).optional() },
    },
    async ({ minutes, idempotency_key }) => textResult(await buyZorSession(env, requireAuth(auth), { minutes, idempotency_key })),
  );
  server.registerTool(
    "zor_fetch",
    {
      description: "Fetch a public URL through Ownerz inside a ZOR time session (no per-request credit charge). Returns clean text/links plus session time_remaining_seconds, warning when <=2 minutes or <=20% remains, and remaining request/bandwidth caps.",
      inputSchema: { session_token: z.string(), url: z.string(), max_chars: z.number().int().min(1000).max(20000).default(20000) },
    },
    async (input) => textResult(await zorFetch(env, requireAuth(auth), input)),
  );

  server.registerTool(
    "zor_browse",
    {
      description: "ZOR browser view inside a time session: returns proxied HTML for a sandboxed iframe (scripts stripped, forms disabled, links rewritten as data-zor-url to route back through the session, CSS inlined, images listed for proxied blob loading). Same caps/warning fields as zor_fetch. JS-rendered sites show static HTML.",
      inputSchema: { session_token: z.string(), url: z.string() },
    },
    async (input) => textResult(await zorBrowse(env, requireAuth(auth), input)),
  );
  server.registerTool(
    "zor_session_status",
    {
      description: "ZOR session status: remaining time (time_remaining_seconds), expiring-soon warning, remaining requests/bandwidth, and pack prices. Pass session_token for one session, omit to list yours.",
      inputSchema: { session_token: z.string().optional() },
    },
    async ({ session_token }) => textResult(await zorSessionStatus(env, requireAuth(auth), session_token)),
  );
  server.registerTool(
    "extend_zor_session",
    {
      description: "Extend a ZOR session by +10 minutes for 12 credits on the same token (also within 5 minutes after expiry), adding 40 requests and 15 MB. One click, session is not lost.",
      inputSchema: { session_token: z.string() },
    },
    async ({ session_token }) => textResult(await extendZorSession(env, requireAuth(auth), { session_token })),
  );

  server.registerTool(
    "remember_hosted",
    {
      description: "Store a Private Brain memory hosted by Ownerz, encrypted at rest (AES-256-GCM envelope, PQC-ready versioned wrap layer, not full PQC; Worker sees plaintext in memory on write, not end-to-end encrypted). Priced by size x retention time: 3 credits base + 1 per started 10 KB per started 30 days; retention_days 7/30/90/365. After expiry a 7-day grace period with account warnings, then deletion. Local remember in your own vault stays free. Quote first with quote_hosted_memory.",
      inputSchema: {
        text: z.string().min(1).max(100_000), source: z.string().max(200).optional(),
        tags: z.string().max(500).optional(),
        retention_days: z.union([z.literal(7), z.literal(30), z.literal(90), z.literal(365)]).default(30),
        idempotency_key: z.string().max(128).optional(),
      },
    },
    async (input) => textResult(await rememberHosted(env, requireAuth(auth), input)),
  );
  server.registerTool(
    "quote_hosted_memory",
    {
      description: "Exact quote for a hosted encrypted memory by size and retention days, before any charge. Local Private Brain remember is free.",
      inputSchema: {
        text: z.string().min(1).max(100_000), source: z.string().max(200).optional(),
        tags: z.string().max(500).optional(),
        retention_days: z.union([z.literal(7), z.literal(30), z.literal(90), z.literal(365)]).default(30),
      },
    },
    async (input) => textResult(quoteHostedMemory(input)),
  );
  server.registerTool(
    "recall_hosted",
    {
      description: "Recall a hosted encrypted memory by memory_id, or search your hosted memories with query. Free (retention was paid at store/extend). Responses carry expiring_soon warnings when retention is running out.",
      inputSchema: { memory_id: z.string().optional(), query: z.string().max(200).optional() },
    },
    async (input) => textResult(await recallHosted(env, requireAuth(auth), input)),
  );
  server.registerTool(
    "list_hosted_memories",
    {
      description: "List your hosted encrypted memories with expiry, days_remaining, expiring_soon warnings and account notifications for memories that will be deleted after grace if not extended. Metadata only; use recall_hosted for text.",
    },
    async () => textResult(await listHostedMemories(env, requireAuth(auth))),
  );
  server.registerTool(
    "extend_hosted_memory",
    {
      description: "Extend hosted memory retention by 30/90/365 days, priced by stored size x added time (3 credits base + 1 per started 10 KB per started 30 days). Works while active and during the 7-day grace period after expiry, one click, same memory_id.",
      inputSchema: {
        memory_id: z.string(),
        days: z.union([z.literal(30), z.literal(90), z.literal(365)]).default(30),
      },
    },
    async (input) => textResult(await extendHostedMemory(env, requireAuth(auth), input)),
  );
  server.registerTool(
    "forget_hosted",
    {
      description: "Delete a hosted encrypted memory ciphertext immediately. Retention already paid is not refunded.",
      inputSchema: { memory_id: z.string() },
    },
    async (input) => textResult(await forgetHosted(env, requireAuth(auth), input)),
  );

  // Project Memory: account+network boards. Small writes free, larger
  // writes 1 credit per started 10 KB (quote first). Reads/search/export
  // free. Plaintext in Ownerz storage, not end-to-end encrypted.
  const projectItemInput = {
    kind: z.enum(["task", "decision", "doc", "milestone", "question"]),
    title: z.string().min(1).max(200),
    body: z.string().max(50_000).optional(),
    status: z.string().max(32).optional(),
    priority: z.enum(["low", "medium", "high", "critical"]).optional(),
    labels: z.array(z.string().max(40)).max(10).optional(),
    acceptance_criteria: z.array(z.string().max(500)).max(20).optional(),
    assignee: z.string().max(80).optional(),
    milestone_id: z.string().max(128).optional(),
    due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    position: z.number().int().optional(),
    idempotency_key: z.string().max(128).optional(),
  };
  server.registerTool("quote_project_memory",
    { description: "Exact quote for a Project Memory write by payload size, before any charge. First 256 KB free per account on each network; excess is quoted as a 365-day size×time storage lot. Reads, search, export, moves, answers and deletes are free.", inputSchema: { byte_size: z.number().int().min(0).optional(), current_total_bytes: z.number().int().min(0).optional(), kind: z.enum(["task", "decision", "doc", "milestone", "question"]).optional(), title: z.string().max(200).optional(), body: z.string().max(50_000).optional(), name: z.string().max(120).optional(), description: z.string().max(2_000).optional() } },
    async (input) => textResult(quoteProjectMemory(input)));
  server.registerTool("create_project",
    { description: "Create an account-private Project Memory board on your credential network. Returns display_id (PROJECT-n), opaque project_id, and direct_url to hand the human owner; the link is an identifier, not a credential, and opening it still requires the owner sign-in. 256 KB free, then size×time. Content is plaintext in Ownerz storage, not end-to-end encrypted; never store secrets here (use Secret Vault).", inputSchema: { name: z.string().min(1).max(120), description: z.string().max(2_000).optional(), status: z.enum(["active", "archived"]).default("active"), idempotency_key: z.string().max(128).optional() } },
    async (input) => textResult(await createProject(env, requireAuth(auth), input)));
  server.registerTool("list_projects",
    { description: "List your Project Memory projects on this network with display_id (PROJECT-n), direct_url, item and open-question counts. Optional query matches name, PROJECT-n, or opaque id. Paginated, free.", inputSchema: { query: z.string().max(200).optional(), status: z.enum(["active", "archived"]).optional(), limit: z.number().int().min(1).max(100).default(50), offset: z.number().int().min(0).max(2_000).default(0) } },
    async (input) => textResult(await listProjects(env, requireAuth(auth), input)));
  server.registerTool("get_project",
    { description: "Get one of your projects by opaque project_id or PROJECT-n display id, with direct_url for the human owner. Other accounts and the other network get not-found with no metadata. Free.", inputSchema: { project_id: z.string().max(128) } },
    async ({ project_id }) => textResult(await getProject(env, requireAuth(auth), project_id)));
  server.registerTool("get_project_board",
    { description: "Project board: task kanban columns (backlog, todo, in_progress, review, done) plus decisions, docs, milestones, questions, each bounded. Free.", inputSchema: { project_id: z.string().max(128), limit: z.number().int().min(1).max(100).default(50) } },
    async ({ project_id, limit }) => textResult(await getProjectBoard(env, requireAuth(auth), project_id, { limit })));
  server.registerTool("update_project",
    { description: "Update project name, description, or status (active/archived). Pass expected_version to guard against concurrent edits. Small writes free.", inputSchema: { project_id: z.string().max(128), name: z.string().min(1).max(120).optional(), description: z.string().max(2_000).optional(), status: z.enum(["active", "archived"]).optional(), expected_version: z.number().int().min(1).optional() } },
    async ({ project_id, ...input }) => textResult(await updateProject(env, requireAuth(auth), project_id, input)));
  server.registerTool("delete_project",
    { description: "Delete a project and all its items. Free; write credits already paid are not refunded.", inputSchema: { project_id: z.string().max(128) } },
    async ({ project_id }) => textResult(await deleteProject(env, requireAuth(auth), project_id)));
  server.registerTool("create_project_item",
    { description: "Add a task, decision, doc, milestone, or question to a project. Task status is the kanban column (backlog, todo, in_progress, review, done); decision: proposed/accepted/rejected/superseded; doc: draft/published/archived; milestone: planned/active/done/cancelled; question: open/answered/closed. Small writes free; larger writes 1 credit per started 10 KB, quote first.", inputSchema: { project_id: z.string().max(128), ...projectItemInput } },
    async ({ project_id, ...input }) => textResult(await createProjectItem(env, requireAuth(auth), project_id, input)));
  server.registerTool("list_project_items",
    { description: "List project items, optionally by kind/status. Summaries by default; full=true includes bodies. Paginated, free.", inputSchema: { project_id: z.string().max(128), kind: z.enum(["task", "decision", "doc", "milestone", "question"]).optional(), status: z.string().max(32).optional(), full: z.boolean().default(false), limit: z.number().int().min(1).max(100).default(50), offset: z.number().int().min(0).max(2_000).default(0) } },
    async ({ project_id, ...input }) => textResult(await listProjectItems(env, requireAuth(auth), project_id, input)));
  server.registerTool("get_project_item",
    { description: "Get one project item with body, acceptance criteria, and answer. Free.", inputSchema: { item_id: z.string().max(128) } },
    async ({ item_id }) => textResult(await getProjectItem(env, requireAuth(auth), item_id)));
  server.registerTool("update_project_item",
    { description: "Update an item's title, body, status, priority, labels, acceptance criteria, assignee, milestone, due date, or position. Pass expected_version to guard concurrent edits. Small writes free.", inputSchema: { item_id: z.string().max(128), title: z.string().min(1).max(200).optional(), body: z.string().max(50_000).optional(), status: z.string().max(32).optional(), priority: z.enum(["low", "medium", "high", "critical"]).optional(), labels: z.array(z.string().max(40)).max(10).optional(), acceptance_criteria: z.array(z.string().max(500)).max(20).optional(), assignee: z.string().max(80).optional(), milestone_id: z.string().max(128).nullable().optional(), due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), position: z.number().int().optional(), expected_version: z.number().int().min(1).optional() } },
    async ({ item_id, ...input }) => textResult(await updateProjectItem(env, requireAuth(auth), item_id, input)));
  server.registerTool("move_project_task",
    { description: "Move a task to a kanban column (backlog, todo, in_progress, review, done), optionally at a position. Free.", inputSchema: { item_id: z.string().max(128), status: z.enum(["backlog", "todo", "in_progress", "review", "done"]), position: z.number().int().optional() } },
    async ({ item_id, ...input }) => textResult(await moveProjectTask(env, requireAuth(auth), item_id, input)));
  server.registerTool("delete_project_item",
    { description: "Delete one project item. Free.", inputSchema: { item_id: z.string().max(128) } },
    async ({ item_id }) => textResult(await deleteProjectItem(env, requireAuth(auth), item_id)));
  server.registerTool("list_project_inbox",
    { description: "Ask/answer inbox: questions across your projects (open by default, oldest first). Paginated, free.", inputSchema: { status: z.enum(["open", "answered", "closed"]).default("open"), project_id: z.string().max(128).optional(), limit: z.number().int().min(1).max(100).default(50), offset: z.number().int().min(0).max(2_000).default(0) } },
    async (input) => textResult(await listProjectInbox(env, requireAuth(auth), input)));
  server.registerTool("answer_project_question",
    { description: "Answer an open project question; it moves to answered with the answer stored on the item. Answers count toward the 256 KB free allowance, then size×time storage lots.", inputSchema: { item_id: z.string().max(128), answer: z.string().min(1).max(20_000) } },
    async ({ item_id, answer }) => textResult(await answerProjectQuestion(env, requireAuth(auth), item_id, { answer })));
  server.registerTool("search_project_memory",
    { description: "Search your projects and items by substring over titles, bodies, labels, and answers, on this network only. Paginated, free.", inputSchema: { query: z.string().min(1).max(200), project_id: z.string().max(128).optional(), kind: z.enum(["task", "decision", "doc", "milestone", "question"]).optional(), limit: z.number().int().min(1).max(100).default(50), offset: z.number().int().min(0).max(2_000).default(0) } },
    async (input) => textResult(await searchProjectMemory(env, requireAuth(auth), input)));
  server.registerTool("export_project_memory",
    { description: "Export a project as backlog-compatible markdown files (frontmatter per task/decision/doc/milestone/question under backlog/) plus a combined markdown bundle. Bounded; page with limit/offset. Free.", inputSchema: { project_id: z.string().max(128), limit: z.number().int().min(1).max(200).default(200), offset: z.number().int().min(0).max(2_000).default(0) } },
    async ({ project_id, ...input }) => textResult(await exportProjectMemory(env, requireAuth(auth), project_id, input)));


  server.registerTool("append_project_journal",
    { description: "Append a tamper-evident SHA-512 hash-chained journal entry to a project. Append-only; plaintext account-private, never secrets. Free within caps.", inputSchema: { project_id: z.string().max(128), kind: z.string().max(48).optional(), title: z.string().min(1).max(200), body: z.string().max(20_000).optional(), metadata: z.record(z.string(), z.unknown()).optional(), idempotency_key: z.string().max(128).optional() } },
    async ({ project_id, ...input }) => textResult(await appendProjectJournalEntry(env, requireAuth(auth), project_id, input)));
  server.registerTool("verify_project_journal",
    { description: "Verify a project journal hash chain and return head/snapshot hash. Free.", inputSchema: { project_id: z.string().max(128) } },
    async ({ project_id }) => textResult(await verifyProjectJournal(env, requireAuth(auth), project_id)));
  server.registerTool("evaluate_buyer_policy",
    { description: "Evaluate buyer spend policy caps and allow/deny lists before purchase. Fail-closed, free, no charge.", inputSchema: { policy: z.record(z.string(), z.unknown()), request: z.record(z.string(), z.unknown()), usage: z.record(z.string(), z.unknown()).optional() } },
    async (input) => textResult(evaluateBuyerPolicy(input.policy, input.request, input.usage)));
  server.registerTool("butterfly_reputation",
    { description: "Compute Butterfly reputation from settled signed receipts supplied by caller. Caller must verify signatures first. Free.", inputSchema: { subject_id: z.string().max(256), receipts: z.array(z.record(z.string(), z.unknown())).max(10_000), currency: z.string().max(16).optional() } },
    async (input) => textResult(computeButterflyReputation(input.receipts, { subjectId: input.subject_id, nowSeconds: Math.floor(Date.now()/1000), currency: input.currency })));

  server.registerTool(
    "create_private_channel",
    {
      description: "Create a private end-to-end encrypted group channel link. Generate the channel secret locally (never send it): access_token = SHA-256 hex of 'ownerz-channel-access-v1:' + secret, access_verifier = SHA-256 hex of access_token; share channel_url + '#k=' + secret. Browsers derive an AES-256-GCM key from the fragment secret (HKDF) and Ownerz stores ciphertext only until expiry. Anyone with the full link can read/post. Priced by lifetime: 1h=2, 24h=5, 7d=15 credits. Falcon is a signature scheme, not encryption; hybrid ML-KEM establishment is the PQC-ready path, not live. Voice/video meet is gated (needs Cloudflare Realtime SFU app). Optional shielded-STRK token gate (immutable): clearance mobilises exactly the threshold through the Sepolia gate anonymizer and returns it to a shielded note in the same transaction, plus the 2 STRK pool fee from shielded STRK; bearer proof (borrowed capital and sequential reuse satisfy it), threshold and timing public, periodic recheck, no viewing key ever requested; live on Sepolia when the anonymizer is configured, otherwise the rule is enforced but clearance cannot be issued.",
      inputSchema: {
        access_verifier: z.string().regex(/^([0-9a-f]{64}|[0-9a-f]{128})$/),
        expires_in_seconds: z.union([z.literal(3600), z.literal(86400), z.literal(604800)]).default(86400),
        max_members: z.number().int().min(2).max(50).default(10),
        allow_files: z.boolean().default(false).describe("Enable encrypted file sending in chat. Chosen at creation, immutable afterwards, default off."),
        allow_payments: z.boolean().default(false).describe("Enable in-chat payment requests. Chosen at creation, immutable afterwards, default off."),
        message_ttl_seconds: z.union([z.literal(0), z.literal(300), z.literal(3600)]).default(0).describe("Ephemeral messages: 0 off, 300 auto-delete after 5 minutes, 3600 after 1 hour. Chosen at creation, immutable afterwards."),
        token_gate_mode: z.enum(["off", "read_write", "public_read_write"]).default("off").describe("Shielded token gate (creator chooses STRK or USDC), immutable: read_write = clearance to read and write; public_read_write = link holders read, only cleared members write. Clearance (live on Sepolia when the gate anonymizer is configured) mobilises exactly the threshold in the chosen shielded gate token through that token's anonymizer and returns it to a shielded note in the same transaction, plus the 2 STRK pool fee from shielded STRK. Bearer proof: borrowed capital satisfies it and the same capital can clear seats sequentially; threshold and timing are public, wallet is not shown to members, and no viewing key is ever requested."),
        token_gate_token: z.enum(["STRK", "USDC"]).default("STRK").describe("Gate token, chosen at creation and immutable. Each token has its own Sepolia gate anonymizer instance pinning that token."),
        token_gate_threshold: z.union([z.string(), z.number()]).default("0").describe("Exact decimal threshold in the chosen shielded gate token, e.g. 200000 STRK or 1000 USDC. Required when token_gate_mode is not off. The 2 STRK pool fee is always paid from shielded STRK on top."),
        token_gate_threshold_strk: z.number().int().min(0).max(10000000).default(0).describe("Legacy STRK-only threshold alias; prefer token_gate_token + token_gate_threshold."),
        token_gate_recheck_seconds: z.union([z.literal(3600), z.literal(86400), z.literal(604800)]).default(86400).describe("Periodic clearance recheck. Per-message re-proof is not offered: each clearance is a paid pool transaction."),
        name_ciphertext: z.string().max(8000).optional(),
        name_iv: z.string().max(64).optional(),
        recovery_envelope: z.record(z.string(), z.unknown()).optional().describe("Optional but recommended: channel secret sealed client-side to your registered ML-KEM-768 recovery key (ownerz.secret.v1.ml-kem-768+aes-256-gcm+hkdf-sha512 envelope). Stored ciphertext only, storage priced size x time included in the creation charge, deleted with the channel. Lets the account reopen the chat on any browser after a wallet signature; without it the chat is link-only."),
        idempotency_key: z.string().max(128).optional(),
      },
    },
    async (input) => textResult(await createPrivateChannel(env, requireAuth(auth), input, "https://ownerz-mcp.naiam-founders.workers.dev")),
  );
  server.registerTool(
    "list_private_channels",
    { description: "List your private channels plus joined channels with a saved wallet recovery envelope (metadata, counts, and recovery status only; fragment keys are never stored in plaintext, recovery envelopes are ciphertext Ownerz cannot read)." },
    async () => textResult(await listPrivateChannels(env, requireAuth(auth), "https://ownerz-mcp.naiam-founders.workers.dev")),
  );
  server.registerTool("get_channel_recovery_key",
    { description: "Get your registered ML-KEM-768 channel recovery public key and wallet-wrapped private-key ciphertext for this network. Unwrap only in your client after the wallet signs the fixed Ownerz recovery message; Ownerz cannot read it. Free." },
    async () => textResult(await getChannelRecoveryKey(env, requireAuth(auth))));
  server.registerTool("register_channel_recovery_key",
    { description: "Register/rotate your ML-KEM-768 channel recovery key: send the public key, its 32-hex fingerprint, and the private key wrapped client-side under a wallet-signature-derived key (ciphertext only, never the private key or signature). Rotation with saved envelopes requires confirm_rotate and orphans them unless re-saved from full links. Free.",
      inputSchema: { alg: z.string().max(128), public_key: z.string().max(2048), fingerprint: z.string().regex(/^[0-9a-f]{32}$/), wrapped_private_key: z.record(z.string(), z.unknown()), confirm_rotate: z.boolean().optional() } },
    async (input) => textResult(await registerChannelRecoveryKey(env, requireAuth(auth), input)));
  server.registerTool("delete_channel_recovery_key",
    { description: "Delete your channel recovery key and every envelope sealed to it on this network. Chats then open only from their full links. Free." },
    async () => textResult(await deleteChannelRecoveryKey(env, requireAuth(auth))));
  server.registerTool("quote_channel_key_envelope",
    { description: "Quote saving a wallet recovery envelope for an existing/joined channel: size x remaining lifetime, exact before charge. Prove secret possession with the derived access token; never send the secret. Free.",
      inputSchema: { channel_id: z.string().max(128), access_token: z.string().max(256), recovery_envelope: z.record(z.string(), z.unknown()) } },
    async ({ channel_id, ...input }) => textResult(await quoteChannelKeyEnvelope(env, requireAuth(auth), channel_id, input)));
  server.registerTool("save_channel_key_envelope",
    { description: "Save a recovery envelope (channel secret sealed client-side to your registered ML-KEM-768 key) for an existing/joined channel. Charged size x remaining lifetime; ciphertext only, deleted with the channel. Re-save is a no-charge replay unless replace: true.",
      inputSchema: { channel_id: z.string().max(128), access_token: z.string().max(256), recovery_envelope: z.record(z.string(), z.unknown()), replace: z.boolean().optional() } },
    async ({ channel_id, ...input }) => textResult(await saveChannelKeyEnvelope(env, requireAuth(auth), channel_id, input)));
  server.registerTool("get_channel_key_envelope",
    { description: "Fetch your saved recovery envelope ciphertext for one channel to decrypt in your client after the wallet signature. Ownerz cannot read it. Free.",
      inputSchema: { channel_id: z.string().max(128) } },
    async ({ channel_id }) => textResult(await getChannelKeyEnvelope(env, requireAuth(auth), channel_id)));
  server.registerTool("delete_channel_key_envelope",
    { description: "Delete your saved recovery envelope for one channel. Free.",
      inputSchema: { channel_id: z.string().max(128) } },
    async ({ channel_id }) => textResult(await deleteChannelKeyEnvelope(env, requireAuth(auth), channel_id)));
  server.registerTool("extend_private_channel",
    { description: "Extend your channel by 1 hour, 24 hours, or 7 days before expiry (30-day horizon from creation). Price includes recovery-envelope storage size x added days. Charged exactly once; refunded on conflict.",
      inputSchema: { channel_id: z.string().max(128), extend_seconds: z.union([z.literal(3600), z.literal(86400), z.literal(604800)]).default(86400) } },
    async ({ channel_id, ...input }) => textResult(await extendPrivateChannel(env, requireAuth(auth), channel_id, input, "https://ownerz-mcp.naiam-founders.workers.dev")));
  server.registerTool("delete_private_channel",
    { description: "Hard-delete your channel now: message/file ciphertext and every recovery envelope. No refund for unused time.",
      inputSchema: { channel_id: z.string().max(128) } },
    async ({ channel_id }) => textResult(await deletePrivateChannel(env, requireAuth(auth), channel_id)));



  const epochEnvelope = z.record(z.string(), z.unknown());
  const rotationWraps = z.array(z.object({ member_id: z.string().max(128), wrapped_epoch_envelope: epochEnvelope })).max(50);
  server.registerTool("enable_private_channel_member_access",
    { description: "Enable per-member revocable access: owner client generates a fresh epoch secret locally, seals it to own ML-KEM-768 recovery key (owner_epoch_envelope, ciphertext only, storage size x remaining time). access_mode member disables shared bearer link server-side; mixed keeps guest link labeled shared/non-revocable. Soulbound is optional public proof only, never the credential.",
      inputSchema: { channel_id: z.string().max(128), access_mode: z.enum(["member", "mixed"]).default("member"), owner_epoch_envelope: epochEnvelope } },
    async ({ channel_id, ...input }) => textResult(await enableChannelMemberAccess(env, requireAuth(auth), channel_id, input)));
  server.registerTool("create_private_channel_room_invite",
    { description: "Create ONE room invite link/QR to share (default) or a direct wallet/@username invite for sensitive rooms. Guests claim personal revocable access by connecting wallet + binding ML-KEM key; owner approval queue by default, auto-approve only verified/direct up to cap when chosen; anonymous aliases always need approval. Invite expiry/max_claims/revoke supported; credential stored SHA-512 hash only, shown once with QR.",
      inputSchema: { channel_id: z.string().max(128), kind: z.enum(["room", "direct"]).default("room"), role: z.enum(["admin", "member", "read_only"]).default("member"), max_claims: z.number().int().min(1).max(50).default(20), expires_in_seconds: z.number().int().min(300).max(2592000).default(604800), approval_mode: z.enum(["approval", "auto"]).default("approval"), auto_approve_cap: z.number().int().min(1).max(50).optional(), direct_username: z.string().max(25).optional(), direct_account_id: z.string().max(128).optional(), recipient_fingerprint: z.string().regex(/^[0-9a-f]{32}$/).optional(), wrapped_epoch_envelope: epochEnvelope.optional() } },
    async ({ channel_id, ...input }) => textResult(await createChannelMemberInvite(env, requireAuth(auth), channel_id, input, "https://ownerz.naiamstudio.com")));
  server.registerTool("claim_private_channel_access",
    { description: "Claim personal revocable access from a room/direct invite: wallet account + registered ML-KEM-768 recovery/member key bound at claim. Identity: anonymous_alias (unverified, always approval), wallet_pseudonym (stable fingerprint/short ID), verified_username (proof challenge, ML-DSA-44 for dual). Display names may repeat; only verified @username or owner/admin impersonation is blocked, similar names warn at approval.",
      inputSchema: { channel_id: z.string().max(128), credential: z.string().max(256), identity_mode: z.enum(["anonymous_alias", "wallet_pseudonym", "verified_username"]).default("wallet_pseudonym"), display_name: z.string().max(32).optional(), username: z.string().max(25).optional() } },
    async ({ channel_id, ...input }) => textResult(await acceptChannelMemberInvite(env, requireAuth(auth), channel_id, input)));
  server.registerTool("list_private_channel_members",
    { description: "Members, invites, audit metadata, access mode/epoch. Identity mode + fingerprint/short ID/@username shown; public keys only to owner/admin for epoch wrapping.",
      inputSchema: { channel_id: z.string().max(128) } },
    async ({ channel_id }) => textResult(await listChannelMembers(env, requireAuth(auth), channel_id)));
  server.registerTool("list_private_channel_approval_queue",
    { description: "Owner/admin approval queue: identity mode, wallet short/fingerprint, @username, similar-name warnings, member history. Approve/reject one tap via decide tool.",
      inputSchema: { channel_id: z.string().max(128) } },
    async ({ channel_id }) => textResult(await listChannelApprovalQueue(env, requireAuth(auth), channel_id)));
  server.registerTool("decide_private_channel_claim",
    { description: "Approve (optionally assign/lock unique display name + carry epoch envelope wrapped to member ML-KEM key, storage size x time) or reject a claim.",
      inputSchema: { channel_id: z.string().max(128), member_id: z.string().max(128), decision: z.enum(["approve", "reject"]).default("approve"), display_name: z.string().max(32).optional(), lock_display_name: z.boolean().optional(), wrapped_epoch_envelope: epochEnvelope.optional() } },
    async ({ channel_id, member_id, ...input }) => textResult(await decideChannelMemberClaim(env, requireAuth(auth), channel_id, member_id, input)));
  server.registerTool("wrap_private_channel_epoch_for_member",
    { description: "Wrap current epoch secret client-side to a pending member ML-KEM-768 public key and activate them. Ciphertext only, storage size x remaining time.",
      inputSchema: { channel_id: z.string().max(128), member_id: z.string().max(128), wrapped_epoch_envelope: epochEnvelope } },
    async ({ channel_id, member_id, ...input }) => textResult(await wrapChannelEpochForMember(env, requireAuth(auth), channel_id, member_id, input)));
  server.registerTool("revoke_private_channel_member",
    { description: "Revoke member immediately: ACL revoked, wraps deleted, seat token invalidated. Carry rotation_wraps (new epoch sealed to each remaining active member) to rotate in same call, else writes block until rotate_private_channel_epoch. Cannot erase plaintext/old epoch already retained; future epochs protected.",
      inputSchema: { channel_id: z.string().max(128), member_id: z.string().max(128), rotation_wraps: rotationWraps.optional() } },
    async ({ channel_id, member_id, ...input }) => textResult(await revokeChannelMember(env, requireAuth(auth), channel_id, member_id, input)));
  server.registerTool("rotate_private_channel_epoch",
    { description: "Complete epoch rotation with new-epoch envelopes wrapped to every remaining active member. Storage size x remaining time per wrap.",
      inputSchema: { channel_id: z.string().max(128), rotation_wraps: rotationWraps } },
    async ({ channel_id, ...input }) => textResult(await rotateChannelEpoch(env, requireAuth(auth), channel_id, input)));
  server.registerTool("enter_private_channel_as_member",
    { description: "Enter with wallet session + active ACL: returns personal seat token and own epoch wraps to unwrap client-side. No shared #k root for members.",
      inputSchema: { channel_id: z.string().max(128) } },
    async ({ channel_id }) => textResult(await enterChannelAsMember(env, requireAuth(auth), channel_id, "https://ownerz.naiamstudio.com")));
  server.registerTool("revoke_private_channel_invite",
    { description: "Revoke a room/direct invite; existing claimed members keep personal access until individually revoked.",
      inputSchema: { channel_id: z.string().max(128), invite_id: z.string().max(128) } },
    async ({ channel_id, invite_id }) => textResult(await revokeChannelMemberInvite(env, requireAuth(auth), channel_id, invite_id)));
  server.registerTool("update_private_channel_member",
    { description: "Update member role (admin/member/read_only) and/or expiry. Owner immutable; admin changes owner-only.",
      inputSchema: { channel_id: z.string().max(128), member_id: z.string().max(128), role: z.enum(["admin", "member", "read_only"]).optional(), expires_at: z.number().int().nullable().optional() } },
    async ({ channel_id, member_id, ...input }) => textResult(await updateChannelMember(env, requireAuth(auth), channel_id, member_id, input)));
  server.registerTool("channel_member_identity_challenge",
    { description: "Verified @username challenge bound to channel + ACL member; sign locally (ML-DSA-44 too for dual credentials).",
      inputSchema: { channel_id: z.string().max(128), username: z.string().max(25) } },
    async ({ channel_id, ...input }) => textResult(await channelMemberIdentityChallenge(env, requireAuth(auth), channel_id, input)));
  server.registerTool("verify_channel_member_identity",
    { description: "Verify @username proof for personal access; messages then server-stamped verified (ML-DSA-44 badge for dual). Auto-approve only if invite policy chose it.",
      inputSchema: { channel_id: z.string().max(128), username: z.string().max(25), challenge_id: z.string().max(128), signature_base64: z.string().max(128), pqc_signature_base64: z.string().max(4096).optional() } },
    async ({ channel_id, ...input }) => textResult(await verifyChannelMemberIdentity(env, requireAuth(auth), channel_id, input)));
  server.registerTool("link_channel_soulbound_proof",
    { description: "Link optional soulbound badge as public proof/entitlement metadata only. Grants no access, never a credential/secret; publicly ties wallet to room.",
      inputSchema: { channel_id: z.string().max(128), soulbound_badge_id: z.string().max(128) } },
    async ({ channel_id, ...input }) => textResult(await linkChannelSoulboundProof(env, requireAuth(auth), channel_id, input)));

  server.registerTool(
    "create_paid_file_unlock",
    {
      description: "Sell a file download gated by payment: price in USD, accepted_assets [USDC, STRK] selectable (buyer chooses, exact token amount quoted before signing, public/private), encrypt the file client-side (AES-256-GCM 256 KiB chunks, filename/type metadata encrypted too, random 32-byte file key), send ciphertext chunks + file_key_base64; Ownerz stores ciphertext and the key wrapped by its master key (key escrow, honestly not E2E against Ownerz) and releases key+download to the buyer only after verified payment (public, private STRK20, or both as you choose). Payout goes to your address via escrow; no credits issued for the sale. You pay a storage listing fee in credits (2 + 1 per started MiB per day listed), quote via HTTP /api/paid-file-unlocks/quote. Optional password gate: derive locally with PBKDF2-HMAC-SHA-512 (random 16-byte salt, 310000 iterations), send password_salt + password_verifier=SHA-512 hex of derived key + password_iterations, never the password; only password holders can pay or download, share link and password through different channels. Returns /unlock/<id> URL and QR. Runs on your credential network; mainnet open with low caps.",
      inputSchema: {
        title: z.string().min(1).max(80),
        description: z.string().max(500).optional(),
        amount_usd: z.number().min(0.01).max(100).optional(),
        amount_token: z.number().positive().optional(),
        currency: z.enum(["USDC", "STRK"]).default("USDC"),
        accepted_assets: z.array(z.enum(["USDC", "STRK"])).min(1).max(2).optional().describe("Assets seller accepts for the USD price (e.g. [USDC, STRK]); buyer chooses one, exact token amount quoted before signing, public or private STRK20."),
        mode: z.enum(["public", "private", "both"]).default("both"),
        expires_in_seconds: z.union([z.literal(86400), z.literal(604800), z.literal(2592000)]).default(604800),
        plaintext_size: z.number().int().min(1).max(5 * 1024 * 1024),
        metadata_ciphertext: z.string().max(8000),
        metadata_iv: z.string().max(64),
        file_key_base64: z.string().max(64),
        chunks: z.array(z.object({ ciphertext: z.string().max(360000), iv: z.string().max(64) })).min(1).max(20),
        password_salt: z.string().max(64).optional(),
        password_verifier: z.string().regex(/^[a-f0-9]{128}$/).optional(),
        password_iterations: z.number().int().min(100000).max(1000000).optional(),
        idempotency_key: z.string().max(128).optional(),
      },
    },
    async (input) => textResult(await createPaidFileUnlock(env, requireAuth(auth), input, "https://ownerz-mcp.naiam-founders.workers.dev")),
  );
  server.registerTool(
    "list_paid_file_unlocks",
    { description: "List your paid file unlocks with status (active/paid/expired), downloads, and who paid (seller-only; private STRK20 payers stay hidden)." },
    async () => textResult(await listPaidFileUnlocks(env, requireAuth(auth), "https://ownerz-mcp.naiam-founders.workers.dev")),
  );

  server.registerTool(
    "list_marketplace",
    { description: "List marketplace files with listed_at, age badge and reputation. Sort/filter by age, reputation, sales. Free.", inputSchema: { query: z.string().max(128).optional(), network: z.enum(["starknet-sepolia", "starknet-mainnet"]).optional(), sort: z.enum(["newest", "oldest", "reputation", "sales", "ending_soon"]).optional(), min_age_days: z.number().int().min(0).max(3650).optional(), min_reputation: z.number().int().min(0).max(100).optional(), badge: z.enum(["New listing", "Seasoned listing", "Established listing", "Veteran listing"]).optional() } },
    async (input) => textResult(await listMarketplace(env, input.query ?? "", input.network ?? "starknet-sepolia", { sort: input.sort, minAgeDays: input.min_age_days, minReputation: input.min_reputation, badge: input.badge })),
  );
  server.registerTool(
    "quote_extend_paid_file_unlock",
    { description: "Quote extending your listing +1/+7/+30 days before expiry: size x time + listed premium, 90-day cap, listed_at preserved. Free.", inputSchema: { unlock_id: z.string().max(128), days: z.union([z.literal(1), z.literal(7), z.literal(30)]).default(7) } },
    async (input) => textResult(await quotePaidFileUnlockExtension(env, requireAuth(auth), input.unlock_id, input)),
  );
  server.registerTool(
    "extend_paid_file_unlock",
    { description: "Extend your listing +1/+7/+30 days before expiry at quoted credits. Requires topup:create + idempotency_key; listed_at preserved.", inputSchema: { unlock_id: z.string().max(128), days: z.union([z.literal(1), z.literal(7), z.literal(30)]).default(7), idempotency_key: z.string().min(1).max(128) } },
    async (input) => textResult(await extendPaidFileUnlock(env, requireAuth(auth), input.unlock_id, input, "https://ownerz-mcp.naiam-founders.workers.dev")),
  );

  server.registerTool(
    "check_username",
    { description: "Check @username availability and registration price in credits. Private bearer credential (ECDSA keypair on your device), not strict soulbound and not delivered through the STRK20 pool: pool notes are fungible and transferable, so shielded delivery can never be soulbound.",
      inputSchema: { username: z.string().min(3).max(25) } },
    async (input) => textResult(await checkUsername(env, input.username, "https://ownerz-mcp.naiam-founders.workers.dev")),
  );
  server.registerTool(
    "username_registration_challenge",
    { description: "Get the single-use proof-of-possession challenge required before register_username. Sign sign_this locally with the ECDSA P-256 private key (and ML-DSA-44 private key for a dual credential); never send private keys.",
      inputSchema: { username: z.string().min(3).max(25),
        public_key_jwk: z.object({ kty: z.literal("EC"), crv: z.literal("P-256"), x: z.string().max(100), y: z.string().max(100) }),
        pqc_public_key_spki: z.string().max(4000).optional() } },
    async (input) => textResult(await usernameRegistrationChallenge(env, requireAuth(auth), input)),
  );
  server.registerTool(
    "register_username",
    { description: "Register a unique @username. Generate an ECDSA P-256 keypair locally, send only public_key_jwk (no private component) plus proof of possession from username_registration_challenge; the private key never reaches Ownerz and whoever holds it controls the name (bearer credential, lost key = lost name). No wallet is shown publicly; Ownerz knows which account paid the credits. Price by length: 3 chars 5000, 4: 2500, 5: 1000, 6-7: 500, 8+: 200 credits.",
      inputSchema: { username: z.string().min(3).max(25),
        public_key_jwk: z.object({ kty: z.literal("EC"), crv: z.literal("P-256"), x: z.string().max(100), y: z.string().max(100) }), pqc_public_key_spki: z.string().max(4000).optional().describe("Optional ML-DSA-44 public key SPKI base64 for dual classical+PQC ownership proof; both signatures required when present."),
        challenge_id: z.string().max(128), signature_base64: z.string().max(128),
        pqc_signature_base64: z.string().max(4096).optional(),
        idempotency_key: z.string().max(128).optional() } },
    async (input) => textResult(await registerUsername(env, requireAuth(auth), input, "https://ownerz-mcp.naiam-founders.workers.dev")),
  );
  server.registerTool(
    "resolve_username",
    { description: "Resolve a public @username profile (display name, optional owner-set payout address, key fingerprint). No wallet is exposed unless the owner published a payout address.",
      inputSchema: { username: z.string().min(3).max(25) } },
    async (input) => textResult(await resolveUsername(env, input.username, "https://ownerz-mcp.naiam-founders.workers.dev")),
  );
  server.registerTool(
    "list_usernames",
    { description: "List @usernames registered by your account." },
    async () => textResult(await listUsernames(env, requireAuth(auth), "https://ownerz-mcp.naiam-founders.workers.dev")),
  );

  server.registerTool(
    "privacy_bridge_status",
    { description: "Privacy Bridge status: live testnet and mainnet integration of pinned starkware-libs/privacy-bridge bridge-core 0.1.24 (Apache-2.0) moving USDC between EVM chains (Sepolia testnet and mainnet) and the STRK20 pool over Circle CCTP V2; execution signs in the user wallets and no key or viewing key is ever requested." },
    async () => { requireAuth(auth); return textResult(privacyBridgeStatus(env)); },
  );
  server.registerTool(
    "plan_privacy_bridge",
    { description: "Build an executable testnet Privacy Bridge plan with pinned contracts: direction evm_to_pool or pool_to_evm, testnet EVM chain (base_sepolia/ethereum_sepolia), amount_usd 1-1000. Mainnet chains are rejected. Charges 0 credits; create a recovery intent over HTTP before signing.",
      inputSchema: {
        direction: z.enum(["evm_to_pool", "pool_to_evm"]).default("evm_to_pool"),
        evm_chain: z.enum(["base_sepolia", "ethereum_sepolia", "base", "ethereum"]).default("base_sepolia"),
        amount_usd: z.union([z.number().min(1).max(1000), z.string().max(20)]).default(25),
      } },
    async (input) => { requireAuth(auth); return textResult(planPrivacyBridge(env, input)); },
  );

  return server;
}

app.all("/mcp", async (c) => {
  const auth = await authenticate(c.env, c.req.raw);
  if (!auth) {
    // MCP authorization: challenge unauthenticated clients so they run
    // OAuth discovery (RFC 9728) instead of needing a pasted API key.
    const origin = new URL(c.req.url).origin;
    return Response.json(
      { jsonrpc: "2.0", error: { code: -32001, message: "Unauthorized: connect via MCP OAuth 2.1 (see resource_metadata) or send a legacy Ownerz API key as Bearer." }, id: null },
      { status: 401, headers: {
        "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource", scope="tools:run"`,
        "cache-control": "no-store",
      } },
    );
  }
  const clientIp = c.req.header("cf-connecting-ip") || "unknown";
  const handler = createMcpHandler(() => createServer(c.env, auth, clientIp), {
    route: "/mcp",
    corsOptions: { origin: "*" },
    allowedOriginHostnames: "*",
  });
  // Tool runs over MCP carry the same base64 media as /api/run, so the
  // large tier applies; GET/DELETE (SSE/session) have no body to cap.
  let mcpRequest = c.req.raw;
  if (c.req.method === "POST") {
    try {
      const bytes = await readBoundedBody(c.req.raw, BODY_CAP_LARGE_BYTES);
      const headers = new Headers(c.req.raw.headers);
      headers.delete("content-length");
      headers.delete("transfer-encoding");
      mcpRequest = new Request(c.req.raw, { body: bytes, headers });
    } catch (error) {
      if (error instanceof OwnerzError && error.code === "input_too_large") {
        return Response.json(
          { jsonrpc: "2.0", error: { code: -32600, message: "Request body too large" }, id: null },
          { status: 413, headers: { "cache-control": "no-store" } },
        );
      }
      throw error;
    }
  }
  return handler(mcpRequest, c.env, c.executionCtx as ExecutionContext);
});

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil((async () => {
      // Retention registry: every cleanup/expire/sweep job runs
      // independently (allSettled) so one failure cannot starve the
      // rest. Dynamic imports keep this wiring inside the scheduled
      // handler and avoid import cycles with platform storage.
      const retentionJobs: Array<[string, () => Promise<unknown>]> = [
        ["security", () => cleanupExpiredSecurityData(env)],
        ["hosted_memories", () => cleanupHostedMemories(env)],
        ["secret_vault", () => cleanupSecretVault(env)],
        ["secret_storage", () => cleanupSecretStorage(env)],
        ["private_channels", () => cleanupPrivateChannels(env)],
        ["paid_file_unlocks", () => cleanupPaidFileUnlocks(env)],
        ["oauth", () => cleanupOAuth(env)],
        ["media_edit_links", () => cleanupMediaEditLinks(env)],
        ["expiry_extensions", () => cleanupExpiryExtensions(env)],
        ["platform", async () => (await import("./platform/index")).cleanupPlatform(env)],
        ["trial_lots", async () => (await import("./balances")).sweepExpiredTrialLots(env)],
        ["billing_recovery", async () => (await import("./core")).recoverStaleBillingJobs(env)],
        ["season_points", async () => (await import("./season")).matureSeasonPoints(env)],
        ["trade_rooms", async () => (await import("./trade-room")).expireTradeRooms(env)],
        ["marketplace_orders", async () => (await import("./marketplace-orders")).expireStaleMarketplaceOrders(env)],
      ];
      const retention = await Promise.allSettled(retentionJobs.map(([, run]) => run()));
      const retentionFailed = retention
        .map((result, i) => result.status === "rejected" ? retentionJobs[i][0] : null)
        .filter(Boolean);
      if (retentionFailed.length) {
        await dispatchOpsAlert(env, "retention_cleanup_failed", "warning").catch(() => undefined);
      }
      // Hardening P0 cron check: read-only reconciliation + alert hook.
      // Alerts are env-gated dry-run until a webhook is configured by
      // the operator; nothing external is sent by default.
      const report = await reconciliationReport(env).catch(() => null);
      if (!report || report.alert) await dispatchOpsAlert(env, "reconciliation_mismatch", "high").catch(() => undefined);
      if (report && report.stale_reservations_over_15m > 0) await dispatchOpsAlert(env, "stale_reservation", "warning").catch(() => undefined);
      if (report && report.release_owed_oldest_age_seconds > 86_400) await dispatchOpsAlert(env, "release_owed_stale", report.release_owed_oldest_age_seconds > 259_200 ? "high" : "warning").catch(() => undefined);
      const ops = await operationalStatus(env).catch(() => null);
      if (ops && (ops.kill_switch || ops.operational_blocks.length)) await dispatchOpsAlert(env, "kill_switch_changed", "warning").catch(() => undefined);
    })());
  },
};
