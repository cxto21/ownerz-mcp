import QRCodeCore from "qrcode/lib/core/qrcode.js";
import { createPrivateTopup, createTopup, id, now, requireScope } from "./core";
import { amountAtomicForCredits, formatAtomicAmount, getStrkRateQuote, normalizeStarknetAddressOrNull, normalizeTopupCurrency } from "./payments";
import { ACCEPTED_ASSETS_NOTE, chooseAcceptedAsset, normalizeAcceptedAssets, storedAcceptedAssets, type AcceptedAsset } from "./accepted-assets";
import { verifyTopup } from "./wallet";
import { COPY_SCRIPT, NAVBAR_CSS, footerHtml, navbarHtml } from "./navbar";
import { siteHeadHtml } from "./site-meta";
import { BRAMBLE_CLIENT_JS } from "./bramble-client";
import { SIGNING_SHEET_CSS, paymentSigningHtml } from "./ux-p0";
import { OwnerzError, type AuthContext, type Env } from "./types";
import { assertMainnetPrivateTopupOpen, assertRailEnabled, releaseValueCapReservation } from "./ops-guard";
import { consumeRateLimit, privacyHashHex } from "./security";
import { timingSafeEqual } from "./crypto";
import {
  assertObjectNetwork, assertSameObjectNetwork, creationNetwork, objectNetwork,
} from "./network";

/**
 * Payment links (Starknet Sepolia and mainnet; each link binds the
 * network it was created on and can only be paid on that network).
 *
 * A creator sets an amount and the allowed payment mode: "public",
 * "private" (STRK20), or "both" (payer chooses). The pay page only shows
 * the allowed buttons and intent creation enforces the mode server-side.
 *
 * Money flow, honestly: the payer pays the Ownerz Checkout escrow
 * contract, never the creator's wallet directly. On verified payment the
 * link is marked paid exactly once and the escrow release (the payout)
 * is owed to the creator beneficiary address snapshotted on the intent
 * (operator release, exactly-once on-chain). A payment link is a payout
 * request, not a credit top-up: no Ownerz referenceCents are issued.
 */

export type PaymentLinkMode = "public" | "private" | "both";
export const PAYMENT_LINK_MIN_REFERENCE_CENTS = 1; // USD 0.01
export const PAYMENT_LINK_MAX_REFERENCE_CENTS = 10_000; // USD 100, anti-abuse cap
export const PAYMENT_LINK_MAX_ACTIVE = 20;
export const PAYMENT_LINK_MIN_TTL_SECONDS = 3600;
export const PAYMENT_LINK_MAX_TTL_SECONDS = 30 * 24 * 3600;
// The single-intent slot covers the intent's whole payment window
// plus a verification grace: a payer who submitted on-chain but has
// not verified yet is invisible to the server, so freeing the slot
// earlier would let a second payer pay the same link (double pay,
// second buyer with no entitlement). The payer who created the
// intent can release/replace it immediately with their claim token
// (wallet rejection / insufficient balance); anyone else waits.
export const PAYMENT_LINK_VERIFICATION_GRACE_SECONDS = 24 * 3600;
export const PAYMENT_LINK_INTENT_SLOT_SECONDS = PAYMENT_LINK_VERIFICATION_GRACE_SECONDS;

/** Deterministic claim token for one intent: keyed HMAC, no storage.
 *  Only the browser that created the intent receives it; releasing or
 *  replacing the intent requires it, so knowing the (public) payer
 *  address is never enough to cancel someone else's attempt. */
export async function paymentIntentClaimToken(
  env: Env, linkId: string, intentId: string, payerAddress: string,
): Promise<string> {
  return privacyHashHex(env, "payment-intent-claim",
    `${linkId}:${intentId}:${payerAddress.toLowerCase()}`);
}
async function claimTokenMatches(
  env: Env, linkId: string, intentId: string, payerAddress: string,
  presented: unknown,
): Promise<boolean> {
  if (typeof presented !== "string" || presented.length > 256) return false;
  const expected = await paymentIntentClaimToken(env, linkId, intentId, payerAddress);
  return timingSafeEqual(presented, expected);
}


/**
 * Exact decimal parsing, no float arithmetic: "0.29" is 29 cents and
 * 290000 micro-USDC, never 28.999... Numbers are read through their
 * shortest decimal form; strings must be plain decimals. More decimal
 * places than the unit supports are rejected, never rounded silently.
 */
export function parseDecimalToAtomic(value: unknown, decimals: number, field: string): bigint {
  const raw = typeof value === "number"
    ? (Number.isFinite(value) ? String(value) : "")
    : typeof value === "string" ? value.trim() : "";
  const match = /^(\d+)(?:\.(\d+))?$/.exec(raw);
  if (!match) throw new OwnerzError("invalid_amount", `${field} must be a positive decimal amount`);
  const fraction = match[2] ?? "";
  if (fraction.length > decimals) {
    throw new OwnerzError("invalid_amount", `${field} supports at most ${decimals} decimal places`);
  }
  const atomic = BigInt(match[1]) * 10n ** BigInt(decimals)
    + BigInt(fraction.padEnd(decimals, "0") || "0");
  if (atomic <= 0n) throw new OwnerzError("invalid_amount", `${field} must be a positive decimal amount`);
  return atomic;
}

export function parseUsdAmountToCents(value: unknown): number {
  const cents = parseDecimalToAtomic(value, 2, "amount_usd");
  if (cents < BigInt(PAYMENT_LINK_MIN_REFERENCE_CENTS) || cents > BigInt(PAYMENT_LINK_MAX_REFERENCE_CENTS)) {
    throw new OwnerzError("invalid_amount",
      `Amount must be between USD ${(PAYMENT_LINK_MIN_REFERENCE_CENTS / 100).toFixed(2)} and USD ${PAYMENT_LINK_MAX_REFERENCE_CENTS / 100}`);
  }
  return Number(cents);
}

export function normalizePaymentLinkMode(value: unknown): PaymentLinkMode {
  const mode = String(value ?? "both").trim().toLowerCase();
  if (mode !== "public" && mode !== "private" && mode !== "both") {
    throw new OwnerzError("invalid_mode", "mode must be public, private, or both");
  }
  return mode;
}

export function modeAllowed(allowed: PaymentLinkMode, requested: "public" | "private"): boolean {
  return allowed === "both" || allowed === requested;
}

function linkStatus(row: Record<string, unknown>): string {
  if (row.status === "active" && Number(row.expires_at) <= now()) return "expired";
  return String(row.status);
}

function publicLink(row: Record<string, unknown>, origin: string) {
  const beneficiary = String(row.beneficiary_address ?? "");
  return {
    payment_link_id: row.id,
    url: `${origin}/pay/${row.id}`,
    amount_usd: Number(row.credits) / 100,
    amount_atomic: row.amount_atomic ? String(row.amount_atomic) : null,
    amount_display: row.amount_atomic
      ? `${formatAtomicAmount(BigInt(String(row.amount_atomic)), String(row.currency) as "USDC" | "STRK")} ${row.currency}`
      : storedAcceptedAssets(row.accepted_assets, row.currency).length > 1
        ? `$${(Number(row.credits) / 100).toFixed(2)} · pay in ${storedAcceptedAssets(row.accepted_assets, row.currency).join(" or ")} (exact token amount quoted before signing)`
        : row.currency === "USDC" ? `${(Number(row.credits) / 100).toFixed(2)} USDC` : `~$${(Number(row.credits) / 100).toFixed(2)} in STRK (exact STRK amount quoted before signing)`,
    currency: row.currency,
    accepted_assets: storedAcceptedAssets(row.accepted_assets, row.currency),
    price_usd: Number(row.credits) / 100,
    accepted_assets_note: ACCEPTED_ASSETS_NOTE,
    allowed_modes: row.allowed_modes,
    note: row.note ?? null,
    status: linkStatus(row),
    // Truncated on the public surface; full address only to the creator.
    recipient: beneficiary ? `${beneficiary.slice(0, 10)}...${beneficiary.slice(-4)}` : null,
    expires_at: Number(row.expires_at),
    created_at: Number(row.created_at),
    paid_at: row.paid_at ? Number(row.paid_at) : null,
    network: objectNetwork(row) === "starknet-mainnet"
      ? "Starknet mainnet" : "Starknet Sepolia testnet",
    network_id: objectNetwork(row),
    mainnet_enabled: true,
    escrow_note:
      "Payment goes to the Ownerz Checkout escrow contract on the link's network, then the payout is released to the creator address. Release is currently operator-executed, not automatic. Mainnet is open with caps (USD 10 per intent, USD 20 per account per day, USD 200 global per day); private STRK20 on mainnet is open once the escrow owner has authorized the helper on-chain (set_helper); public payment is open.",
  };
}

export async function createPaymentLink(
  env: Env,
  auth: AuthContext,
  input: { amount_usd?: unknown; amount_token?: unknown; currency?: unknown; accepted_assets?: unknown; mode?: unknown; note?: unknown; expires_in_seconds?: unknown },
  origin: string,
) {
  requireScope(auth, "topup:create");
  // The link binds the creator credential's network (Sepolia or
  // mainnet); the pay page switches the wallet to that network.
  const network = creationNetwork(auth);
  let currency: string;
  try { currency = normalizeTopupCurrency(input.currency ?? "USDC"); }
  catch { throw new OwnerzError("invalid_currency", "currency must be USDC or STRK"); }
  const acceptedAssets = normalizeAcceptedAssets(input.accepted_assets, currency);
  if (input.amount_token !== undefined && acceptedAssets.length > 1) {
    throw new OwnerzError("invalid_assets",
      "A fixed amount_token listing accepts one asset; use amount_usd to accept USDC and STRK");
  }
  if (!acceptedAssets.includes(currency as AcceptedAsset)) currency = acceptedAssets[0];
  // Fixed token amount (e.g. exactly 6 STRK): the payer pays that exact
  // amount; the internal reference value only sizes the USD cap. The
  // payout is the token amount itself, released to the creator address.
  let amountAtomic: bigint | null = null;
  let referenceCents: number;
  if (input.amount_token !== undefined) {
    const decimals = currency === "STRK" ? 18 : 6;
    amountAtomic = parseDecimalToAtomic(input.amount_token, decimals, "amount_token");
    if (currency === "USDC") {
      // 1 cent = 10,000 micro-USDC exactly; ceil only sizes the cap.
      referenceCents = Number((amountAtomic + 9_999n) / 10_000n);
    } else {
      const rate = await getStrkRateQuote(env);
      // A non-finite/non-positive rate must never size the USD cap:
      // NaN comparisons are false, which would bypass the cap entirely.
      if (!Number.isFinite(rate.rateUsd) || rate.rateUsd <= 0) {
        throw new OwnerzError("rate_unavailable", "STRK rate unavailable; try a USD amount or retry shortly", 503);
      }
      referenceCents = Math.max(1, Math.ceil((Number(amountAtomic) / 1e18) * rate.rateUsd * 100));
      if (!Number.isFinite(referenceCents)) {
        throw new OwnerzError("invalid_amount", "Amount is too large", 400);
      }
    }
    if (referenceCents > PAYMENT_LINK_MAX_REFERENCE_CENTS) {
      throw new OwnerzError("invalid_amount", `Amount must be at most USD ${PAYMENT_LINK_MAX_REFERENCE_CENTS / 100} reference value`);
    }
  } else {
    referenceCents = parseUsdAmountToCents(input.amount_usd);
  }
  const mode = normalizePaymentLinkMode(input.mode);
  const note = String(input.note ?? "").trim().slice(0, 140) || null;
  const ttl = input.expires_in_seconds === undefined ? 7 * 24 * 3600 : Number(input.expires_in_seconds);
  if (!Number.isInteger(ttl) || ttl < PAYMENT_LINK_MIN_TTL_SECONDS || ttl > PAYMENT_LINK_MAX_TTL_SECONDS) {
    throw new OwnerzError("invalid_expiry", "expires_in_seconds must be between 3600 and 2592000 (1 hour to 30 days)");
  }
  const beneficiary = normalizeStarknetAddressOrNull(auth.walletAddress);
  if (!beneficiary) throw new OwnerzError("wallet_required", "A verified Starknet wallet account is required to create a payment link", 403);
  // A private-only link on mainnet follows the staged rollout gate.
  // A "both" link stays open: the payer can pay in public mode, and
  // a private attempt gets the same pause message at intent time.
  if (mode === "private") {
    await assertMainnetPrivateTopupOpen(env, network, { accountId: auth.accountId });
  }
  // Kill switch after input validation, before any DB work.
  await assertRailEnabled(env, "payment_link", network, { accountId: auth.accountId });
  const active = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM payment_links WHERE creator_account_id = ? AND status = 'active' AND expires_at > ?",
  ).bind(auth.accountId, now()).first<Record<string, number>>();
  if (Number(active?.n ?? 0) >= PAYMENT_LINK_MAX_ACTIVE) {
    throw new OwnerzError("too_many_active_links", `At most ${PAYMENT_LINK_MAX_ACTIVE} active payment links per account`, 429);
  }
  const linkId = id("plink");
  const createdAt = now();
  await env.DB.prepare(
    `INSERT INTO payment_links
       (id, creator_account_id, credits, currency, allowed_modes, note, beneficiary_address, status, expires_at, created_at, amount_atomic, network, accepted_assets)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)`,
  ).bind(linkId, auth.accountId, referenceCents, currency, mode, note, beneficiary, createdAt + ttl, createdAt, amountAtomic?.toString() ?? null, network, JSON.stringify(acceptedAssets)).run();
  const row = await getLinkRow(env, linkId);
  return { ...publicLink(row!, origin), qr_svg: qrSvg(`${origin}/pay/${linkId}`) };
}

async function getLinkRow(env: Env, linkId: string) {
  if (!/^plink_[a-f0-9]{32}$/.test(linkId)) return null;
  return env.DB.prepare("SELECT * FROM payment_links WHERE id = ?")
    .bind(linkId).first<Record<string, unknown>>();
}

export async function listPaymentLinks(env: Env, auth: AuthContext, origin: string) {
  const rows = await env.DB.prepare(
    "SELECT * FROM payment_links WHERE creator_account_id = ? ORDER BY created_at DESC LIMIT 50",
  ).bind(auth.accountId).all<Record<string, unknown>>();
  const links = [];
  for (const row of rows.results) {
    let release: Record<string, unknown> | null = null;
    if (row.paid_intent_id) {
      const intent = await env.DB.prepare(
        "SELECT beneficiary_address, released_at, release_tx_hash, currency, amount_atomic FROM payment_intents WHERE id = ?",
      ).bind(String(row.paid_intent_id)).first<Record<string, unknown>>();
      if (intent) {
        release = {
          owed_to: intent.beneficiary_address,
          currency: intent.currency,
          amount_atomic: intent.amount_atomic,
          released_at: intent.released_at ? Number(intent.released_at) : null,
          release_tx_hash: intent.release_tx_hash ?? null,
          status: intent.released_at ? "released" : "release_owed_to_creator",
        };
      }
    }
    links.push({ ...publicLink(row, origin), paid_tx_hash: row.paid_tx_hash ?? null, release });
  }
  return { payment_links: links };
}

export async function getPublicPaymentLink(env: Env, linkId: string, origin: string) {
  const row = await getLinkRow(env, linkId);
  if (!row) throw new OwnerzError("payment_link_not_found", "Payment link not found", 404);
  return publicLink(row, origin);
}


/** Exact token quote for one accepted asset, before any intent or
 * wallet prompt. No shielded balance is read; STRK rate + 1% buffer
 * disclosed. The intent re-quotes at creation and binds that amount. */
export async function quotePaymentLinkAsset(
  env: Env, linkId: string, input: Record<string, unknown>,
) {
  const row = await getLinkRow(env, linkId);
  if (!row) throw new OwnerzError("payment_link_not_found", "Payment link not found", 404);
  const accepted = storedAcceptedAssets(row.accepted_assets, row.currency);
  const asset = chooseAcceptedAsset(accepted, input);
  const referenceCents = Number(row.credits);
  let amountAtomic: bigint;
  let rate: Awaited<ReturnType<typeof getStrkRateQuote>> | null = null;
  if (row.amount_atomic) {
    if (asset !== row.currency) {
      throw new OwnerzError("asset_not_accepted",
        `This fixed-amount listing accepts ${String(row.currency)} only; no payment was started.`, 403);
    }
    amountAtomic = BigInt(String(row.amount_atomic));
  } else if (asset === "USDC") {
    amountAtomic = BigInt(referenceCents) * 10_000n;
  } else {
    rate = await getStrkRateQuote(env);
    if (!Number.isFinite(rate.rateUsd) || rate.rateUsd <= 0) {
      throw new OwnerzError("rate_unavailable", "STRK rate unavailable; retry shortly", 503);
    }
    amountAtomic = amountAtomicForCredits(referenceCents, "STRK", rate.rateUsd);
  }
  return {
    payment_link_id: linkId, asset, currency: asset,
    accepted_assets: accepted, price_usd: referenceCents / 100,
    amount_atomic: amountAtomic.toString(),
    amount_display: `${formatAtomicAmount(amountAtomic, asset)} ${asset}`,
    rate: rate ? { pair: "STRK/USD", rate_usd: rate.rateUsd, source: rate.source,
      buffer_bps: rate.bufferBps, fetched_at: rate.fetchedAt, expires_at: rate.expiresAt } : null,
    note: asset === "STRK" && !row.amount_atomic
      ? "Exact STRK amount includes a disclosed 1% buffer over spot at quote time; the payment intent re-quotes and binds its amount before signing."
      : "Exact token amount; the payment intent binds this amount before signing.",
  };
}

/**
 * Create the checkout intent for a payer. The link claims a single active
 * intent slot so two payers cannot both pay the same link; the slot frees
 * when the intent expires unpaid.
 */

/**
 * Marketplace order placeholder links must never be paid through the
 * generic CheckoutV2 payment-link flow: that escrow pays one
 * beneficiary 100% and would bypass the CheckoutV3 split/dispute
 * escrow. Orders pay only via /api/marketplace/orders/:id/intent.
 */
async function assertNotMarketplaceOrderLink(env: Env, linkId: string) {
  const order = await env.DB.prepare(
    "SELECT id FROM marketplace_orders WHERE payment_link_id = ? LIMIT 1",
  ).bind(linkId).first<Record<string, unknown>>().catch(() => null);
  if (order) {
    throw new OwnerzError("marketplace_order_link",
      "This link belongs to a marketplace order and cannot be paid as a payment link. Use the order intent endpoint with the claim token; no funds moved.", 409);
  }
}

export async function createPaymentLinkIntent(
  env: Env,
  linkId: string,
  input: { payer_address?: unknown; mode?: unknown; asset?: unknown; payment_asset?: unknown; currency?: unknown;
    client_ip?: unknown; previous_intent_claim_token?: unknown },
) {
  const row = await getLinkRow(env, linkId);
  if (!row) throw new OwnerzError("payment_link_not_found", "Payment link not found", 404);
  await assertNotMarketplaceOrderLink(env, linkId);
  // A link can only be paid on its own network; the intent, token,
  // checkout contract and calldata all come from that network.
  const linkNetwork = assertObjectNetwork(row);
  await assertRailEnabled(env, "payment_link", linkNetwork);
  const status = linkStatus(row);
  if (status !== "active") throw new OwnerzError("payment_link_not_active", `Payment link is ${status}`, status === "expired" ? 410 : 409);
  const requested = String(input.mode ?? "").trim().toLowerCase();
  if (requested !== "public" && requested !== "private") {
    throw new OwnerzError("invalid_mode", "mode must be public or private");
  }
  const allowed = normalizePaymentLinkMode(row.allowed_modes);
  if (!modeAllowed(allowed, requested)) {
    throw new OwnerzError("mode_not_allowed", `This payment link only allows ${allowed} payment`, 403);
  }
  const payerAddress = normalizeStarknetAddressOrNull(String(input.payer_address ?? ""));
  if (!payerAddress) throw new OwnerzError("invalid_payer", "A valid Starknet payer address is required");
  // Unpaid-intent abuse throttles, separate from the value caps a
  // created intent reserves: per link, per payer, and per client IP
  // when the route supplies one (cf-connecting-ip only, never XFF).
  const throttle = async (scope: string, subject: string, limit: number) => {
    const result = await consumeRateLimit(env, { scope, subject, limit, windowSeconds: 3600 })
      .catch(() => null);
    if (result && !result.allowed) {
      throw new OwnerzError("rate_limited",
        "Too many payment attempts for this link; wait and retry. No funds moved.", 429,
        { retry_after_seconds: result.retry_after_seconds });
    }
  };
  await throttle("payment_intent:link", linkId, 30);
  await throttle("payment_intent:payer", payerAddress, 30);
  if (typeof input.client_ip === "string" && input.client_ip
      && input.client_ip.length <= 64 && /^[0-9A-Fa-f:.]+$/.test(input.client_ip)) {
    await throttle("payment_intent:ip", input.client_ip, 30);
  }
  const acceptedAssets = storedAcceptedAssets(row.accepted_assets, row.currency);
  const asset = chooseAcceptedAsset(acceptedAssets, input as Record<string, unknown>);
  if (row.amount_atomic && asset !== row.currency) {
    throw new OwnerzError("asset_not_accepted",
      `This fixed-amount listing accepts ${String(row.currency)} only; no payment was started.`, 403);
  }
  const creator = await env.DB.prepare("SELECT wallet_address FROM accounts WHERE id = ?")
    .bind(String(row.creator_account_id)).first<Record<string, unknown>>();
  const creatorAuth: AuthContext = {
    accountId: String(row.creator_account_id),
    apiKeyId: "payment_link",
    walletAddress: String(creator?.wallet_address ?? row.beneficiary_address),
    scopes: ["topup:create"],
    spendingCapCredits: 0,
    network: linkNetwork,
  };
  const intentExpiresAt = Math.min(
    Number(row.expires_at),
    now() + (requested === "private" ? 7 * 24 * 3600 : 1800),
  );
  // Same payer retrying after a failed, rejected, or insufficient-balance
  // attempt: cancel their unpaid intent and free the slot instead of
  // blocking them with "another payer already started". A submitted
  // payment (tx recorded) is never replaced: verify it, never repay.
  const activeIntentId = row.active_intent_id ? String(row.active_intent_id) : null;
  if (activeIntentId && activeIntentId !== "claiming"
      && Number(row.active_intent_expires_at ?? 0) >= now()) {
    const active = await env.DB.prepare(
      "SELECT id, payer_address, status, tx_hash FROM payment_intents WHERE id = ? AND payment_link_id = ?",
    ).bind(activeIntentId, linkId).first<Record<string, unknown>>();
    const samePayer = active
      && normalizeStarknetAddressOrNull(String(active.payer_address ?? "")) === payerAddress;
    const ownsActive = samePayer && await claimTokenMatches(
      env, linkId, activeIntentId, payerAddress, input.previous_intent_claim_token);
    if (ownsActive && active.status === "pending" && !active.tx_hash) {
      await env.DB.batch([
        env.DB.prepare("UPDATE payment_intents SET status = 'cancelled' WHERE id = ? AND status = 'pending' AND tx_hash IS NULL")
          .bind(activeIntentId),
        env.DB.prepare("UPDATE payment_links SET active_intent_id = NULL, active_intent_expires_at = NULL WHERE id = ? AND active_intent_id = ?")
          .bind(linkId, activeIntentId),
      ]);
      await releaseValueCapReservation(env, {
        accountId: String(row.creator_account_id), network: linkNetwork,
        credits: Number(row.credits), kind: "intent",
      }).catch(() => undefined);
    } else if (samePayer && active.tx_hash) {
      throw new OwnerzError("payment_in_progress",
        "Your payment for this link is already submitted. Verify it with the transaction hash; do not pay again.", 409);
    }
  }
  const slotExpiresAt = intentExpiresAt + PAYMENT_LINK_VERIFICATION_GRACE_SECONDS;
  const claim = await env.DB.prepare(
    `UPDATE payment_links SET active_intent_id = 'claiming', active_intent_expires_at = ?
      WHERE id = ? AND status = 'active' AND expires_at > ?
        AND (active_intent_id IS NULL OR active_intent_expires_at IS NULL OR active_intent_expires_at < ?)`,
  ).bind(slotExpiresAt, linkId, now(), now()).run();
  if (!claim.meta.changes) {
    throw new OwnerzError("payment_in_progress",
      "Another payer already started paying this link. Their attempt holds the link through its payment window plus verification grace so nobody pays twice; retry later, and do not pay twice.", 409);
  }
  try {
    const opts = {
      payerAddress,
      beneficiaryAddress: String(row.beneficiary_address),
      paymentLinkId: linkId,
      expiresAt: intentExpiresAt,
      fixedAmountAtomic: row.amount_atomic ? BigInt(String(row.amount_atomic)) : undefined,
    };
    const intent = requested === "private"
      ? await createPrivateTopup(env, creatorAuth, Number(row.credits), asset, opts)
      : await createTopup(env, creatorAuth, Number(row.credits), asset, opts);
    const newIntentId = String((intent as Record<string, unknown>).intent_id);
    await env.DB.prepare(
      "UPDATE payment_links SET active_intent_id = ?, active_intent_expires_at = ? WHERE id = ? AND active_intent_id = 'claiming'",
    ).bind(newIntentId, slotExpiresAt, linkId).run();
    return { payment_link_id: linkId, mode: requested, asset, accepted_assets: acceptedAssets,
      price_usd: Number(row.credits) / 100, ...intent,
      intent_claim_token: await paymentIntentClaimToken(env, linkId, newIntentId, payerAddress),
      intent_claim_note: "Keep this token in this browser: releasing or replacing this unpaid attempt requires it. Knowing the payer address alone cannot cancel it." };
  } catch (error) {
    await env.DB.prepare(
      "UPDATE payment_links SET active_intent_id = NULL, active_intent_expires_at = NULL WHERE id = ? AND active_intent_id = 'claiming'",
    ).bind(linkId).run().catch(() => undefined);
    throw error;
  }
}


/**
 * Release an unpaid attempt after wallet rejection or insufficient
 * balance, so the link is immediately payable again. Only the payer who
 * created the intent can release it, only while it is pending with no
 * transaction recorded; a submitted payment can never be released.
 * Idempotent for an already-cancelled intent.
 */
export async function releasePaymentLinkIntent(
  env: Env,
  linkId: string,
  input: { intent_id?: unknown; payer_address?: unknown;
    intent_claim_token?: unknown; claim_token?: unknown },
) {
  const row = await getLinkRow(env, linkId);
  if (!row) throw new OwnerzError("payment_link_not_found", "Payment link not found", 404);
  await assertNotMarketplaceOrderLink(env, linkId);
  const intentId = String(input.intent_id ?? "");
  const payerAddress = normalizeStarknetAddressOrNull(String(input.payer_address ?? ""));
  const intent = await env.DB.prepare(
    "SELECT id, payer_address, status, tx_hash, created_at FROM payment_intents WHERE id = ? AND payment_link_id = ?",
  ).bind(intentId, linkId).first<Record<string, unknown>>();
  if (!intent || !payerAddress
      || normalizeStarknetAddressOrNull(String(intent.payer_address ?? "")) !== payerAddress
      || !(await claimTokenMatches(env, linkId, intentId, payerAddress,
        input.intent_claim_token ?? input.claim_token))) {
    // Payer address is public information; without the claim token
    // issued at intent creation this is indistinguishable from a
    // stranger trying to cancel someone else's attempt.
    throw new OwnerzError("intent_not_found", "Payment intent not found for this link and payer", 404);
  }
  if (intent.status === "cancelled") return { payment_link_id: linkId, intent_id: intentId, released: true };
  if (intent.status !== "pending" || intent.tx_hash) {
    throw new OwnerzError("payment_in_progress",
      "This payment is already submitted or settled and cannot be released. Verify it; do not pay again.", 409);
  }
  const cancelled = await env.DB.batch([
    env.DB.prepare("UPDATE payment_intents SET status = 'cancelled' WHERE id = ? AND status = 'pending' AND tx_hash IS NULL")
      .bind(intentId),
    env.DB.prepare("UPDATE payment_links SET active_intent_id = NULL, active_intent_expires_at = NULL WHERE id = ? AND active_intent_id = ?")
      .bind(linkId, intentId),
  ]);
  if (cancelled[0]?.meta?.changes) {
    // Unpaid attempt cancelled: its value-cap reservation returns, so
    // released attempts cannot burn the creator's daily cap.
    await releaseValueCapReservation(env, {
      accountId: String(row.creator_account_id),
      network: assertObjectNetwork(row),
      credits: Number(row.credits), kind: "intent",
      now: Number(intent.created_at ?? now()),
    }).catch(() => undefined);
  }
  return { payment_link_id: linkId, intent_id: intentId, released: true };
}

/**
 * Public verify: no creator auth needed. The intent must belong to this
 * link; payer binding comes from the stored intent, never from the client.
 * Marking the link paid exactly once happens in creditTopup, in the
 * same atomic batch. No referenceCents are issued: the payout is the escrow
 * release to the creator address.
 */
export async function verifyPaymentLink(
  env: Env,
  linkId: string,
  input: { intent_id?: unknown; tx_hash?: unknown },
  deps: Parameters<typeof verifyTopup>[5] = {},
) {
  const row = await getLinkRow(env, linkId);
  if (!row) throw new OwnerzError("payment_link_not_found", "Payment link not found", 404);
  await assertNotMarketplaceOrderLink(env, linkId);
  const intentId = String(input.intent_id ?? "");
  const intent = await env.DB.prepare(
    "SELECT * FROM payment_intents WHERE id = ? AND payment_link_id = ?",
  ).bind(intentId, linkId).first<Record<string, unknown>>();
  if (!intent) throw new OwnerzError("intent_not_found", "Payment intent not found for this link", 404);
  assertObjectNetwork(row);
  assertSameObjectNetwork(row, intent);
  let result;
  try {
    result = await verifyTopup(
      env,
      String(row.creator_account_id),
      String(intent.payer_address ?? ""),
      intentId,
      String(input.tx_hash ?? ""),
      deps,
    );
  } catch (error) {
    // Escrow already released (operator released before the payer
    // verified): the payment is still creditable. The receipt event
    // is re-verified in full; only the wall-clock expiry gate is
    // satisfied by the on-chain escrow state (HELD or RELEASED).
    const code = error instanceof OwnerzError ? error.code : "";
    const isPrivate = String(intent.payment_mode ?? "public") === "private_strk20";
    if (code !== "intent_expired" || isPrivate || !deps.fetchEscrowStatus) throw error;
    const escrowStatus = await deps.fetchEscrowStatus(
      String(intent.checkout_contract_address ?? ""), String(intent.intent_hash ?? ""),
    ).catch(() => -1);
    if (escrowStatus !== 1 && escrowStatus !== 2) throw error;
    result = await verifyTopup(
      env,
      String(row.creator_account_id),
      String(intent.payer_address ?? ""),
      intentId,
      String(input.tx_hash ?? ""),
      { ...deps, nowSeconds: Math.max(0, Number(intent.expires_at) - 1) },
    );
  }
  const updated = await getLinkRow(env, linkId);
  const paidIntent = await env.DB.prepare(
    "SELECT released_at, release_tx_hash FROM payment_intents WHERE id = ?",
  ).bind(intentId).first<Record<string, unknown>>();
  const refundRequired = (result as Record<string, unknown>).status === "refund_required";
  return {
    payment_link_id: linkId,
    link_status: updated ? linkStatus(updated) : "paid",
    amount_display: publicLink(row, "").amount_display,
    currency: row.currency,
    payout_owed_to: refundRequired ? null : String(row.beneficiary_address),
    payout_status: refundRequired ? "refund_required_to_payer"
      : paidIntent?.released_at ? "released_to_creator" : "payout_owed_to_creator",
    refund_required: refundRequired,
    release_owed_to: refundRequired ? null : String(row.beneficiary_address),
    release_status: refundRequired ? "refund_required_to_payer"
      : paidIntent?.released_at ? "released" : "release_owed_to_creator",
    release_tx_hash: paidIntent?.release_tx_hash ?? null,
    intent_id: result.intent_id,
    tx_hash: result.tx_hash,
    payment_mode: result.payment_mode,
    receipt: result.receipt,
  };
}

export function qrSvg(text: string, size = 220): string {
  const qr = QRCodeCore.create(text, { errorCorrectionLevel: "M" });
  const count = qr.modules.size;
  const margin = 2;
  const dim = count + margin * 2;
  let rects = "";
  for (let y = 0; y < count; y += 1) {
    for (let x = 0; x < count; x += 1) {
      if (qr.modules.data[y * count + x]) rects += `<rect x="${x + margin}" y="${y + margin}" width="1" height="1"/>`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" width="${size}" height="${size}" role="img" aria-label="QR code for this payment link"><rect width="${dim}" height="${dim}" fill="#fff"/><g fill="#0c1220">${rects}</g></svg>`;
}

function esc(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

export const PAGE_CSS = `
*{box-sizing:border-box}html,body{overflow-x:clip}
body{margin:0;font-family:Inter,system-ui,sans-serif;color:#eef3ff;background:#05081f url("/assets/ownerz_cosmic_background.png?v=0.32.25") center/cover fixed;min-height:100vh}
.wrap{max-width:880px;margin:0 auto;padding:18px 16px 64px}
.wrap-wide{max-width:none;width:100%;padding:10px 12px 56px}
@media(max-width:640px){.wrap-wide{padding:6px 8px 52px}}
.card{margin-top:22px;border:1px solid rgba(112,145,255,.35);border-radius:2px;padding:26px;background:linear-gradient(145deg,rgba(5,8,18,.52),rgba(2,4,10,.42));backdrop-filter:blur(18px) saturate(1.5);box-shadow:0 18px 50px rgba(0,0,0,.35)}
h1{font-family:Orbitron,Inter,sans-serif;letter-spacing:.04em;margin:6px 0 10px;font-size:clamp(24px,5vw,38px)}
.eyebrow{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.22em;text-transform:uppercase;color:#99b0ff}
.amount{font-size:clamp(30px,7vw,48px);font-weight:800;margin:10px 0}
.small{color:#a9b6d9;line-height:1.55}
button{min-height:48px;font:inherit;font-weight:700;border-radius:2px;border:1px solid rgba(112,145,255,.45);background:rgba(56,189,248,.18);color:#fff;padding:14px 18px;cursor:pointer;width:100%;margin-top:12px}
button.secondary{background:rgba(167,139,250,.16)}
button:disabled{opacity:.45;cursor:not-allowed}
button small{display:block;font-weight:500;color:#a9b6d9;margin-top:3px}
input,select{width:100%;min-height:48px;font-size:16px;font:inherit;padding:12px;border-radius:2px;border:1px solid rgba(112,145,255,.35);background:rgba(2,4,10,.55);color:#fff;margin-top:6px}
label{display:block;margin-top:14px;font-size:13px;color:#a9b6d9}
.status{margin-top:16px;line-height:1.55;overflow-wrap:anywhere}
.qr{background:#fff;border-radius:2px;padding:12px;width:fit-content;margin:16px auto}
.center{text-align:center}
.linkrow{border-top:1px solid rgba(112,145,255,.2);padding:14px 0;overflow-wrap:anywhere}
@import url("https://fonts.googleapis.com/css2?family=Inter:wght@400;600;800&family=Orbitron:wght@600;800&family=IBM+Plex+Mono:wght@500;600&display=swap");
`;

export function pageShell(
  title: string,
  active: string,
  body: string,
  options: { wide?: boolean } = {},
): string {
  return `<!doctype html><html lang="en"><head>
${siteHeadHtml({ page: title, noindex: true })}<style>${NAVBAR_CSS}${PAGE_CSS}${SIGNING_SHEET_CSS}</style></head>
<body>${navbarHtml(active)}<div class="wrap${options.wide ? " wrap-wide" : ""}">${body}${footerHtml()}</div>${COPY_SCRIPT}</body></html>`;
}


export function assetSelectorHtml(accepted: string[] | undefined, priceUsd: number | undefined): string {
  if (!accepted || accepted.length < 2) return "";
  priceUsd = priceUsd ?? 0;
  const options = accepted.map((a) => `<option value="${esc(a)}">${esc(a)}</option>`).join("");
  return `<label style="text-align:left">Pay with (price $${priceUsd.toFixed(2)} USD; seller accepts ${esc(accepted.join(" or "))})
    <select id="payAsset" aria-label="Asset to pay with">${options}</select></label>
    <p class="small" id="assetQuote" role="status">Exact token amount quoted before signing.</p>`;
}

export function payPage(link: ReturnType<typeof publicLink>, origin: string): string {
  const allowed = link.allowed_modes as PaymentLinkMode;
  const active = link.status === "active";
  const networkLabel = link.network === "Starknet mainnet" ? "Starknet mainnet" : "Starknet Sepolia testnet";
  const networkShort = networkLabel === "Starknet mainnet" ? "Mainnet" : "Sepolia";
  const networkId = link.network_id === "starknet-mainnet" ? "starknet-mainnet" : "starknet-sepolia";
  const buttons = !active ? "" : `
    ${modeAllowed(allowed, "public") ? `<button id="payPublic" type="button">Pay ${esc(link.amount_display)} · Public<small>Approve + pay the escrow in one wallet transaction</small></button>` : ""}
    ${modeAllowed(allowed, "private") ? `<button id="payPrivate" class="secondary" type="button">Pay ${esc(link.amount_display)} · Private STRK20<small>Shielded balance to escrow, payer hidden. Needs shielded funds + 2 STRK pool fee</small></button>` : ""}`;
  const body = `<main class="card center">
    <p class="eyebrow">// Payment link · ${networkLabel}</p>
    <h1>${link.status === "paid" ? "Already paid" : link.status === "expired" ? "Link expired" : "Payment request"}</h1>
    <div class="amount">${esc(link.amount_display)} <span class="small">${networkShort}</span></div>
    ${link.note ? `<p>${esc(String(link.note))}</p>` : ""}
    <p class="small">Recipient ${esc(String(link.recipient ?? ""))} · payout to creator address · expires ${new Date(link.expires_at * 1000).toUTCString()}</p>
    <p class="small">${esc(link.escrow_note)}</p>
    ${active ? `<div class="qr">${qrSvg(link.url)}</div>
    <p class="small"><code>${esc(link.url)}</code> <button type="button" class="copy-btn" data-copy="${esc(link.url)}" style="width:auto;margin:0">Copy link</button></p>
    ${assetSelectorHtml(link.accepted_assets, link.price_usd)}
    ${paymentSigningHtml(allowed, networkLabel)}
    ${buttons}
    <p id="payStatus" class="status" role="status">Connect Ready, Bramble (desktop), or Xverse on ${networkLabel} to pay${networkShort === "Mainnet" ? " (real money: check network, token and amount before signing)" : ""}. No signature is needed to view this page.</p>
    <label style="text-align:left">Already paid? Verify by transaction hash
      <input id="manualTx" placeholder="0x..." autocomplete="off"></label>
    <button id="manualVerify" class="secondary" type="button">Check payment status</button>` : ""}
  </main>
  ${active ? `<script>${PAY_PAGE_JS.replaceAll("__LINK_ID__", String(link.payment_link_id)).replaceAll("__NETWORK_ID__", networkId)}</script>` : ""}`;
  return pageShell("Pay", "/pay", body);
}

export function paymentLinksPage(): string {
  const body = `<main class="card">
    <p class="eyebrow">// Payment links · Starknet Sepolia + mainnet</p>
    <h1>Request a payment</h1>
    <p class="small">Set an amount, choose how the payer can pay, and share the link or QR. The link is created on your session network (use the network selector to switch between Sepolia testnet and mainnet) and can only be paid on that network. Funds go to the Ownerz Checkout escrow first; on verified payment the payout is owed to your wallet address and released from escrow. Release is currently operator-executed, not automatic. Mainnet caps: USD 10 per intent, USD 20 per account per day, USD 200 global per day. Private STRK20 on mainnet opens after the escrow owner authorizes the helper on-chain (set_helper); public payment is open. Operated by Exponencial INC SAS.</p>
    <form id="createForm">
      <label>Amount (USD, 0.01 to 100)<input id="amountUsd" type="number" min="0.01" max="100" step="0.01" value="5" required></label>
      <label>Accepted assets<select id="acceptedAssets"><option value="USDC,STRK" selected>USDC and STRK — payer chooses</option><option value="USDC">USDC only</option><option value="STRK">STRK only</option></select></label>
      <label>Payment mode<select id="mode">
        <option value="both">Both — payer chooses public or private</option>
        <option value="public">Public only</option>
        <option value="private">Private STRK20 only</option>
      </select></label>
      <label>Note (optional)<input id="note" maxlength="140" placeholder="What is this payment for?"></label>
      <label>Expires in<select id="ttl"><option value="86400">1 day</option><option value="604800" selected>7 days</option><option value="2592000">30 days</option></select></label>
      <button type="submit">Create payment link</button>
    </form>
    <p id="linksStatus" class="status" role="status">Checking your session...</p>
    <div id="created"></div>
    <h2>Your links</h2><div id="linksList"></div>
  </main><script>${LINKS_PAGE_JS}</script>`;
  return pageShell("Payment links", "/links", body);
}

const LINKS_PAGE_JS = `
const statusEl=document.querySelector("#linksStatus");
async function api(path,options){const r=await fetch(path,{headers:{"content-type":"application/json","x-ownerz-csrf":"1"},...options});const d=await r.json().catch(()=>({}));return{r,d}}
function esc(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
async function loadLinks(){
  const {r,d}=await api("/api/payment-links");
  if(r.status===401){statusEl.innerHTML='Connect and verify your wallet on the <a href="/" style="color:#99b0ff">home page</a> first, then come back. Your session is shared.';return}
  if(!r.ok){statusEl.textContent=d.detail||"Could not load links";return}
  statusEl.textContent="Session active. Create a link or share an existing one.";
  document.querySelector("#linksList").innerHTML=(d.payment_links||[]).slice(0,20).map(l=>
    '<div class="linkrow"><strong>'+esc(l.amount_display)+'</strong> · '+esc(l.allowed_modes)+' · '+esc(l.status)+
    (l.note?' · '+esc(l.note):'')+'<br><code>'+esc(l.url)+'</code> <button type="button" class="copy-btn" data-copy="'+esc(l.url)+'" style="width:auto;margin:0">Copy</button>'+
    (l.release?'<br><span class="small">Release: '+esc(l.release.status)+' to '+esc(l.release.owed_to)+'</span>':'')+'</div>').join("")||'<p class="small">No payment links yet.</p>';
}
document.querySelector("#createForm").addEventListener("submit",async(e)=>{
  e.preventDefault();
  const amountUsd=Number(document.querySelector("#amountUsd").value);
  if(!Number.isFinite(amountUsd)||amountUsd<0.01||amountUsd>100){statusEl.textContent="Amount must be between USD 0.01 and USD 100. Negative amounts are not accepted.";return}
  statusEl.textContent="Creating link...";
  const {r,d}=await api("/api/payment-links",{method:"POST",body:JSON.stringify({
    amount_usd:amountUsd,
    accepted_assets:document.querySelector("#acceptedAssets").value.split(","),
    mode:document.querySelector("#mode").value,
    note:document.querySelector("#note").value,
    expires_in_seconds:Number(document.querySelector("#ttl").value)})});
  if(!r.ok){statusEl.textContent=d.detail||"Could not create link";return}
  document.querySelector("#created").innerHTML='<div class="center"><div class="qr">'+d.qr_svg+'</div><p><code>'+esc(d.url)+'</code></p><button type="button" class="copy-btn" data-copy="'+esc(d.url)+'" style="width:auto">Copy payment link</button></div>';
  statusEl.textContent="Link created. Share it or the QR; the payer chooses from the modes you allowed.";
  loadLinks();
});
loadLinks();
`;

/**
 * Shared private-payment client flow for the pay page and the paid file
 * unlock page: the same no-balance-reveal preflight and human errors as
 * the top-up flow. Ownerz never reads the shielded balance; where the
 * wallet supports it, a simulate dry-run validates the payment shape
 * (amount plus pool fee) before proving, and insufficiency stops here
 * with shield guidance instead of a raw INSUFFICIENT_PRIVATE_BALANCE.
 */
export const PRIVATE_PAY_JS = BRAMBLE_CLIENT_JS + `
const OWNERZ_NETWORKS={
  "starknet-mainnet":{id:"starknet-mainnet",label:"Starknet mainnet",short:"Mainnet",shieldPhrase:"on Starknet mainnet",chainId:"0x534e5f4d41494e",chainName:"SN_MAIN",rpc:"https://starknet-rpc.publicnode.com",testnet:false},
  "starknet-sepolia":{id:"starknet-sepolia",label:"Starknet Sepolia testnet",short:"Sepolia",shieldPhrase:"Sepolia",chainId:"0x534e5f5345504f4c4941",chainName:"SN_SEPOLIA",rpc:"https://starknet-sepolia-rpc.publicnode.com",testnet:true}};
function ownerzNetInfo(value){return OWNERZ_NETWORKS[value]||OWNERZ_NETWORKS["starknet-sepolia"]}
function ownerzIntentNet(intent){return ownerzNetInfo(intent?.network_id||(intent?.chain_id==="SN_MAIN"?"starknet-mainnet":"starknet-sepolia"))}
const STRK_TOKEN_ADDRESS="0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";
const SEPOLIA_USDC_ADDRESS="0x0512feac6339ff7889822cb5aa2a86c848e9d392bb0e3e237c008674feed8343";
// Token addresses come from the intent (createTopup/createPrivateTopup
// resolve them per network server-side); the Sepolia USDC literal is only
// a fallback for a Sepolia intent that carries no token_address. STRK has
// the same address on Sepolia and mainnet.
function strk20Tokens(intent){
  const currency=intent?.currency||"USDC";
  return {
    USDC:currency==="USDC"&&intent?.token_address?intent.token_address:SEPOLIA_USDC_ADDRESS,
    STRK:currency==="STRK"&&intent?.token_address?intent.token_address:STRK_TOKEN_ADDRESS};
}
function canonFelt(v){return "0x"+BigInt(v).toString(16)}
function fmtAtomic(amount,currency){const d=currency==="STRK"?18:6;const base=10n**BigInt(d);const whole=amount/base;const frac=String(amount%base).padStart(d,"0").replace(/0+$/,"").slice(0,6);return frac?whole+"."+frac:String(whole)}
function walletErrText(e){const code=e?.code||e?.error?.code||e?.data?.code||"";const msg=e?.message||e?.error?.message||String(e||"");return (code?code+" ":"")+msg}
function humanPrivatePayError(e,intent){
  const text=walletErrText(e);const currency=intent?.currency||"USDC";const amount=intent?.amount_display||"the amount";
  const net=ownerzIntentNet(intent);
  if(/INSUFFICIENT_PRIVATE_BALANCE|insufficient.*(private|shielded)/i.test(text))return "Not enough shielded "+currency+" in the STRK20 pool for "+amount+". Shield "+currency+" "+net.shieldPhrase+" in Ready (Privacy / shield), plus 2 STRK shielded for the pool fee, wait about 10 blocks for the note to mature, then click Pay private again. Public balance does not count for the private rail. No funds moved.";
  if(/NOT_REGISTERED|not registered/i.test(text))return "This wallet is not registered in the STRK20 pool yet. Enable private tokens inside Ready (or click Pay private again and approve registration), shield "+amount+" plus 2 STRK for the pool fee, wait about 10 blocks, then retry. No funds moved.";
  if(/INVALID_REQUEST_PAYLOAD/i.test(text))return "The wallet rejected the private STRK20 request before submitting anything (INVALID_REQUEST_PAYLOAD). No funds moved. Check that you are on "+net.label+" with Ready/Xverse or Bramble updated, that "+amount+" is shielded plus 2 STRK shielded for the pool fee, then click Pay private again.";
  if(/USER_REFUSED|user refused|rejected/i.test(text))return "You rejected the request in the wallet. Nothing was submitted and no funds moved.";
  if(/Transfer amount exceeds balance|exceeds balance|insufficient/i.test(text))return net.testnet
    ? "Not enough "+currency+" Sepolia in this wallet. Top up test "+currency+", then click Pay again. No funds moved."
    : "Not enough "+currency+" on Starknet mainnet in this wallet. Add real "+currency+" on mainnet, then click Pay again. No funds moved.";
  return text;
}
async function preflightPrivatePayment(acct,intent,say){
  say("Private payment needs "+intent.amount_display+" shielded plus the pool fee in shielded STRK. Ownerz does not read your shielded balance; your wallet checks internally when you sign.");
  if(typeof acct.strk20PrepareInvoke==="function"){
    say("Checking the private payment shape with your wallet (simulate, no proof, no funds, no balance reveal)...");
    try{await acct.strk20PrepareInvoke(intent.wallet_api_actions,true)}
    catch(e){throw new Error(humanPrivatePayError(e,intent))}
  }
}
async function invokePrivatePayment(acct,intent,say){
  if(typeof acct.strk20InvokeTransaction!=="function")throw new Error("This wallet does not expose the STRK20 Wallet API. Update Ready/Xverse or Bramble and reconnect. No funds were sent.");
  try{await preflightPrivatePayment(acct,intent,say)}
  catch(e){e.releaseIntent=true;throw e}
  say("Approve the private STRK20 payment in your wallet. Proving can take a while.");
  try{
    const submitted=await acct.strk20InvokeTransaction(intent.wallet_api_actions);
    return submitted.transaction_hash||submitted.transactionHash||"";
  }catch(e){
    if(!/NOT_REGISTERED|not registered/i.test(walletErrText(e))){const err=new Error(humanPrivatePayError(e,intent));if(/USER_REFUSED|rejected|INSUFFICIENT|insufficient/i.test(walletErrText(e)))err.releaseIntent=true;throw err}
    say("Registering in the STRK20 pool first. Approve in your wallet.");
    await acct.strk20InvokeTransaction([{type:"register"}]);
    try{await preflightPrivatePayment(acct,intent,say)}catch(e){e.releaseIntent=true;throw e}
    say("Registered. Approve the private payment now.");
    try{
      const submitted=await acct.strk20InvokeTransaction(intent.wallet_api_actions);
      return submitted.transaction_hash||submitted.transactionHash||"";
    }catch(e2){const err=new Error(humanPrivatePayError(e2,intent));if(/USER_REFUSED|rejected|INSUFFICIENT|insufficient/i.test(walletErrText(e2)))err.releaseIntent=true;throw err}
  }
}
`;

const PAY_PAGE_JS = PRIVATE_PAY_JS + `
const LINK_ID="__LINK_ID__";
const OBJECT_NET=ownerzNetInfo("__NETWORK_ID__");
const statusEl=document.querySelector("#payStatus");
let account=null,pending=null;
try{pending=JSON.parse(sessionStorage.getItem("ownerz_pay_"+LINK_ID)||"null")}catch{}
function say(t){statusEl.textContent=t}
async function api(path,body){const r=await fetch(path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});const d=await r.json().catch(()=>({}));return{r,d}}
async function connect(){
  if(account?.address)return account;
  say("Detecting wallet...");
  const mod=await import("/assets/wallet.js?v=0.15.2");
  const store=mod.createStore();let wallets=store.getWallets();
  for(let i=0;i<20&&!wallets.length;i++){await new Promise(r=>setTimeout(r,500));store._refreshInjectedWallets?.();wallets=store.getWallets()}
  wallets=ownerzMergeBramble(mod,wallets);
  const wallet=wallets[0];
  if(!wallet)throw new Error("No Starknet wallet detected. Unlock Ready, Bramble (desktop), or Xverse, allow this site, then retry.");
  const provider=new mod.RpcProvider({nodeUrl:OBJECT_NET.rpc});
  say("Approve the connection in "+(wallet.name||"your wallet")+". This only connects the site.");
  account=await mod.WalletAccountV6.connect(provider,wallet);
  if(!account?.address)throw new Error("Wallet connected without an address.");
  try{
    const request=wallet.features?.["starknet:walletApi"]?.request?.bind(wallet.features["starknet:walletApi"]);
    if(request){
      const chainId=await request({type:"wallet_requestChainId"});
      if(String(chainId).toLowerCase()!==OBJECT_NET.chainId&&String(chainId)!==OBJECT_NET.chainName){
        say("Approve switching to "+OBJECT_NET.label+"...");
        await request({type:"wallet_switchStarknetChain",params:{chainId:OBJECT_NET.chainId}});
        const after=await request({type:"wallet_requestChainId"});
        if(String(after).toLowerCase()!==OBJECT_NET.chainId&&String(after)!==OBJECT_NET.chainName)throw new Error("Wallet is not on "+OBJECT_NET.label+". Switch network in your wallet, then retry. No funds moved.");
      }
    }
  }catch(e){if(/Wallet is not on Starknet/.test(String(e?.message||e)))throw e}
  say("Connected "+account.address.slice(0,10)+"...");
  return account;
}
async function verifyPolling(intentId,txHash){
  pending={...(pending||{}),intent_id:intentId,tx_hash:txHash};
  try{sessionStorage.setItem("ownerz_pay_"+LINK_ID,JSON.stringify(pending))}catch{}
  for(let i=0;i<24;i++){
    say("Payment submitted ("+txHash.slice(0,14)+"...). Verifying on-chain. Do not pay again.");
    const {r,d}=await api("/api/pay/"+LINK_ID+"/verify",{intent_id:intentId,tx_hash:txHash});
    if(r.ok){try{sessionStorage.removeItem("ownerz_pay_"+LINK_ID)}catch{}
      document.querySelectorAll("#payPublic,#payPrivate,#manualVerify").forEach(el=>el.hidden=true);
      const manualLabel=document.querySelector("#manualTx")?.closest("label");if(manualLabel)manualLabel.hidden=true;
      say("Paid. Payout of "+d.amount_display+" is owed to the creator address and will be released from escrow. Tx "+txHash);return}
    if(r.status!==409&&r.status!==402){say(d.detail||"Verification failed. Use Check payment status; do not pay again.");return}
    await new Promise(res=>setTimeout(res,5000));
  }
  say("Verification still pending. Use Check payment status; do not pay again.");
}
async function pay(mode){
  try{
    if(pending?.tx_hash){say("A payment is already submitted. Checking it instead of paying again...");await verifyPolling(pending.intent_id,pending.tx_hash);return}
    const acct=await connect();
    let intent=null;
    const asset=document.querySelector("#payAsset")?.value||undefined;
    if(pending?.intent&&pending.mode===mode&&(!asset||pending.asset===asset)&&pending.intent.expires_at>Date.now()/1000+60){intent=pending.intent;say("Reusing your pending "+mode+" payment intent. Checking balances before paying...")}
    else{
      say("Creating "+mode+" payment intent...");
      const {r,d}=await api("/api/pay/"+LINK_ID+"/intent",{payer_address:acct.address,mode,asset,previous_intent_claim_token:pending?.intent?.intent_claim_token||undefined});
      if(!r.ok)throw new Error(d.detail||"Could not create payment intent");
      intent=d;pending={intent_id:intent.intent_id,mode,asset:intent.asset||asset,intent,payer_address:acct.address};try{sessionStorage.setItem("ownerz_pay_"+LINK_ID,JSON.stringify(pending))}catch{}
    }
    if(intent.network_id&&intent.network_id!==OBJECT_NET.id)throw new Error("Payment intent network does not match this link ("+OBJECT_NET.label+"). Nothing was submitted; reload and retry.");
    let txHash="";
    if(mode==="public"){
      const amount=BigInt(intent.amount_atomic);
      say("Approve in your wallet: one transaction approves the token and pays the Ownerz escrow.");
      const submitted=await acct.execute([
        {contractAddress:intent.token_address,entrypoint:"approve",calldata:[intent.checkout_contract_address,"0x"+(amount&((1n<<128n)-1n)).toString(16),"0x"+(amount>>128n).toString(16)]},
        {contractAddress:intent.checkout_contract_address,entrypoint:"pay",calldata:intent.checkout_call.calldata}]);
      txHash=submitted.transaction_hash||submitted.transactionHash||"";
    }else{
      txHash=await invokePrivatePayment(acct,intent,say);
    }
    if(!txHash)throw new Error("Wallet returned no transaction hash. Check wallet activity; do not pay again until status is clear.");
    await verifyPolling(intent.intent_id,txHash);
  }catch(e){
    const msg=humanPrivatePayError(e,pending?.intent);
    let released=false;
    if(e?.releaseIntent||/USER_REFUSED|rejected|exceeds balance/i.test(String(e?.message||e))){await releasePendingIntent();released=true}
    say(msg+(released?" You can retry right away; no unpaid attempt is blocking this link.":""));
  }
}
async function releasePendingIntent(){
  if(!pending?.intent_id||pending.tx_hash)return;
  try{await api("/api/pay/"+LINK_ID+"/intent/release",{intent_id:pending.intent_id,payer_address:pending.payer_address||account?.address||"",intent_claim_token:pending.intent?.intent_claim_token||""})}catch{}
  pending=null;try{sessionStorage.removeItem("ownerz_pay_"+LINK_ID)}catch{}
}
async function refreshAssetQuote(){
  const sel=document.querySelector("#payAsset");const out=document.querySelector("#assetQuote");
  if(!sel||!out)return;
  out.textContent="Quoting exact "+sel.value+" amount...";
  try{const r=await fetch("/api/pay/"+LINK_ID+"/quote?asset="+encodeURIComponent(sel.value));const d=await r.json();
    out.textContent=r.ok?("Exact quote: "+d.amount_display+" for $"+Number(d.price_usd).toFixed(2)+" USD. "+d.note):(d.detail||"Quote unavailable");}
  catch{out.textContent="Quote unavailable; exact amount is shown in the intent before signing."}
}
document.querySelector("#payAsset")?.addEventListener("change",refreshAssetQuote);
refreshAssetQuote();
document.querySelector("#payPublic")?.addEventListener("click",()=>pay("public"));
document.querySelector("#payPrivate")?.addEventListener("click",()=>pay("private"));
document.querySelector("#manualVerify")?.addEventListener("click",async()=>{
  const tx=document.querySelector("#manualTx").value.trim();
  if(!pending?.intent_id){say("No payment attempt in this browser session. Pay with a button above, or ask the creator to check link status.");return}
  await verifyPolling(pending.intent_id,tx||pending.tx_hash);
});
if(pending?.tx_hash){say("A payment was already submitted. Verifying automatically; do not pay again.");verifyPolling(pending.intent_id,pending.tx_hash)}
`;
