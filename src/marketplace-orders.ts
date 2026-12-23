import {
  decryptResult, encryptResult, fromBase64, randomToken, sha512Hex,
  timingSafeEqual, tokenHashHex,
} from "./crypto";
import {
  assertMarketplaceV3Enabled, assertMarketplaceV3Preflight,
  marketplaceCheckoutV3Config, marketplaceConfirmCall,
  marketplaceDisputeCall, marketplaceEvidenceFelt,
  marketplaceOrderCommitment, marketplacePrivatePayActions,
  marketplacePublicPayCalls, marketplaceReleaseCalls,
  marketplaceResolveDisputeCall, newMarketplaceOrderSecret,
  sepoliaRpcCall, verifyDeliveryConfirmedReceipt,
  verifyDisputeOpenedReceipt, verifyDisputeResolvedReceipt,
  verifyOrderPaidReceipt, verifySplitExecutedReceipt,
  MARKETPLACE_PRIVATE_PREFLIGHT_NOTE,
  MARKETPLACE_V3_DISPUTE_WINDOW_SECONDS,
  MARKETPLACE_V3_EXPIRY_AFTER_DISPUTE_SECONDS,
  MARKETPLACE_V3_POLICY_BY_CURRENCY,
  type MarketplaceRpcCall,
} from "./marketplace-checkout-v3";
import { modeAllowed, normalizePaymentLinkMode } from "./payment-links";
import {
  amountAtomicForCredits, formatAtomicAmount, getStrkRateQuote,
  normalizeStarknetAddressOrNull, SEPOLIA_STRK_ADDRESS,
  SEPOLIA_USDC_ADDRESS, type StarknetTransactionReceipt,
} from "./payments";
import { assertRailEnabled } from "./ops-guard";
import { ACCEPTED_ASSETS_NOTE, chooseAcceptedAsset, normalizeAcceptedAssets, storedAcceptedAssets } from "./accepted-assets";
import { OwnerzError, type AuthContext, type Env } from "./types";

export { marketplaceCheckoutV3Config };

/**
 * Marketplace multi-buyer orders (migrations 0045 + 0048), wired to
 * the deployed Sepolia CheckoutV3 escrow/helper (see
 * src/marketplace-checkout-v3.ts for addresses, policy and evidence).
 *
 * A sale listing can sell to many buyers: every order owns a claim
 * token (SHA-512 hash only), its own download counter/cap, dispute
 * state and poseidon order commitment. A sales slot is reserved with
 * a CAS at order creation, converted at verified OrderPaid, released
 * on cancel/expiry, each exactly once (slot_status).
 *
 * Money, honestly: payment escrows in CheckoutV3 under policy 1
 * (USDC) / 11 (STRK) at 210 bps. The contract, not this backend,
 * enforces the dispute window and the 97.9/2.1 split: authorize
 * needs buyer confirmation or a passed deadline, execute_split pays
 * the bound seller + fee recipient exactly once, dispute resolution
 * is arbiter-signed (key never in the Worker; backend returns
 * calldata and records outcomes only against verified events).
 * Order creation stays gated OFF unless MARKETPLACE_ORDERS_ENABLED
 * is set, and every intent re-reads escrow/helper/policy over
 * Sepolia RPC and fails closed. Sepolia only: no mainnet variable is
 * read here, mainnet listings are rejected, and mainnet needs its
 * own owner decision, legal review, caps and deploy. No Ownerz
 * credits are issued for a sale. Disputes freeze payout, never the
 * already-downloaded file. File key release stays key escrow, not
 * end-to-end encryption against Ownerz. Private STRK20 helper
 * calldata follows the deployed ABI but is not yet proven with a
 * real shielded wallet.
 */

export const MARKETPLACE_TAKE_RATE_BPS = 210; // 2.1% Ownerz, 97.9% seller
export const MARKETPLACE_ORDER_TTL_SECONDS = 3600;
export const MARKETPLACE_MAX_UNPAID_ORDERS_PER_LISTING = 100;
export const MARKETPLACE_DEFAULT_MAX_DOWNLOADS = 5;
export const MARKETPLACE_MAX_DOWNLOADS_CAP = 100;
export const MARKETPLACE_DOWNLOAD_WINDOW_SECONDS = 7 * 86_400;

const now = () => Math.floor(Date.now() / 1000);
const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;
const ORDER_ID = /^order_[a-f0-9]{32}$/;
const UNLOCK_ID = /^unlock_[a-f0-9]{32}$/;
const DISPUTE_ID = /^dispute_[a-f0-9]{32}$/;
const DISPUTE_REASONS = ["malware", "scam_not_as_described", "copyright", "illegal", "other"] as const;

type Row = Record<string, unknown>;

/** Exact split in atomic units, BigInt only: fee floors, dust to seller. */
export function splitAtomic(gross: bigint, takeRateBps = MARKETPLACE_TAKE_RATE_BPS) {
  if (gross <= 0n) throw new OwnerzError("invalid_amount", "gross amount must be positive");
  if (!Number.isInteger(takeRateBps) || takeRateBps < 0 || takeRateBps > 3000) {
    throw new OwnerzError("invalid_input", "take_rate_bps must be an integer between 0 and 3000");
  }
  const fee = (gross * BigInt(takeRateBps)) / 10_000n;
  return { grossAtomic: gross, feeAtomic: fee, sellerAtomic: gross - fee, takeRateBps };
}

const assertOrdersEnabled = assertMarketplaceV3Enabled;

export interface MarketplaceOrderDeps {
  fetchReceipt?: (txHash: string) => Promise<StarknetTransactionReceipt>;
  rpcCall?: MarketplaceRpcCall;
}

async function fetchOrderReceipt(
  env: Env, txHash: string, deps: MarketplaceOrderDeps,
): Promise<StarknetTransactionReceipt> {
  if (deps.fetchReceipt) return deps.fetchReceipt(txHash);
  const rpcUrl = (env.STARKNET_RPC_URL ?? "").trim();
  if (!rpcUrl) {
    throw new OwnerzError("marketplace_rpc_not_configured",
      "Sepolia RPC is not configured; payment was not verified and no funds moved by this check.", 503);
  }
  const response = await fetch(rpcUrl, {
    method: "POST", headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(8000),
    body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "starknet_getTransactionReceipt",
      params: { transaction_hash: txHash },
    }),
  });
  const data = await response.json().catch(() => null) as
    { result?: StarknetTransactionReceipt } | null;
  if (!response.ok || !data?.result) {
    throw new OwnerzError("payment_not_final",
      "Transaction receipt is not available yet; verify again shortly and do not pay again.", 409);
  }
  return data.result;
}

async function listingRow(env: Env, unlockId: string): Promise<Row | null> {
  if (!UNLOCK_ID.test(unlockId)) return null;
  return env.DB.prepare(
    `SELECT u.*, l.status AS template_link_status, l.allowed_modes,
            l.currency, l.accepted_assets, l.credits AS link_credits, l.amount_atomic,
            l.beneficiary_address, l.network AS link_network
       FROM paid_file_unlocks u JOIN payment_links l ON l.id = u.payment_link_id
      WHERE u.id = ?`,
  ).bind(unlockId).first<Row>();
}

async function orderRow(env: Env, orderId: string): Promise<Row | null> {
  if (!ORDER_ID.test(orderId)) return null;
  return env.DB.prepare(
    `SELECT o.*, u.title, u.sale_mode, u.visibility, u.expires_at AS listing_expires_at,
            u.password_salt, u.password_verifier, u.password_iterations,
            u.wrapped_key_ciphertext, u.wrapped_key_iv, u.metadata_ciphertext,
            u.metadata_iv, u.plaintext_size, u.chunk_count, u.license_terms,
            u.file_sha256, u.dispute_status AS listing_dispute_status,
            l.status AS link_status, l.paid_at AS link_paid_at,
            l.paid_intent_id AS link_paid_intent_id, l.paid_tx_hash AS link_paid_tx_hash,
            l.allowed_modes
       FROM marketplace_orders o
       JOIN paid_file_unlocks u ON u.id = o.unlock_id
       JOIN payment_links l ON l.id = o.payment_link_id
      WHERE o.id = ?`,
  ).bind(orderId).first<Row>();
}

function orderView(row: Row, origin: string) {
  const split = row.gross_atomic
    ? {
        gross_atomic: String(row.gross_atomic),
        fee_atomic: String(row.fee_atomic),
        seller_atomic: String(row.seller_atomic),
        seller_percent: (10_000 - Number(row.take_rate_bps)) / 100,
        ownerz_percent: Number(row.take_rate_bps) / 100,
      }
    : null;
  return {
    order_id: String(row.id),
    unlock_id: String(row.unlock_id),
    title: String(row.title ?? ""),
    status: String(row.status),
    network_id: String(row.network),
    currency: String(row.currency),
    asset: String(row.currency),
    accepted_assets: storedAcceptedAssets(row.accepted_assets, row.currency),
    price_usd: Number(row.reference_cents) / 100,
    accepted_assets_note: ACCEPTED_ASSETS_NOTE,
    reference_cents: Number(row.reference_cents),
    split,
    fee_snapshot: split ? {
      gross_atomic: split.gross_atomic,
      fee_atomic: split.fee_atomic,
      net_atomic: split.seller_atomic,
      fee_bps: Number(row.take_rate_bps),
      seller_percent: split.seller_percent,
      ownerz_percent: split.ownerz_percent,
      currency: String(row.currency),
      immutable: true,
      snapshot_at: "order_creation",
    } : null,
    split_note: split
      ? "97.9% seller / 2.1% Ownerz, enforced on-chain by Sepolia CheckoutV3 policy at execute_split."
      : "Exact atomic amount is quoted at payment intent time; the 97.9/2.1 split is bound into the CheckoutV3 order commitment before payment.",
    payment_link_id: String(row.payment_link_id),
    order_path: `/marketplace/orders/${String(row.id)}`,
    checkout_version: String(row.checkout_version ?? "v3_sepolia"),
    checkout_policy_id: row.checkout_policy_id ? Number(row.checkout_policy_id) : null,
    payment_mode: row.payment_mode ? String(row.payment_mode) : null,
    order_hash: row.order_hash ? String(row.order_hash) : null,
    buyer_confirmed_at: row.buyer_confirmed_at ? Number(row.buyer_confirmed_at) : null,
    escrow_expiry: row.escrow_expiry ? Number(row.escrow_expiry) : null,
    downloads: Number(row.downloads ?? 0),
    max_downloads: Number(row.max_downloads),
    paid_at: row.paid_at ? Number(row.paid_at) : null,
    dispute_deadline: row.dispute_deadline ? Number(row.dispute_deadline) : null,
    download_until: row.download_until ? Number(row.download_until) : null,
    expires_at: Number(row.expires_at),
    created_at: Number(row.created_at),
  };
}

/** Claim token is the buyer credential (binds private STRK20 payers). */
async function requireClaim(row: Row, input: Record<string, unknown>) {
  const token = typeof input.claim_token === "string" ? input.claim_token : "";
  const stored = typeof row.claim_token_hash === "string" ? row.claim_token_hash : "";
  let matches = false;
  if (token.length >= 16 && token.length <= 128 && /^[a-f0-9]{128}$/.test(stored)) {
    matches = timingSafeEqual(await tokenHashHex(token), stored);
  }
  if (!matches) {
    throw new OwnerzError(
      "claim_token_required",
      "The order claim token shown at order creation is required. Ownerz stores only its SHA-512 hash and cannot re-issue it.",
      403,
    );
  }
}

/** Optional listing password gate, same proof contract as the unlock. */
async function requirePasswordProof(row: Row, input: Record<string, unknown>) {
  if (!row.password_verifier) return;
  const verifier = String(row.password_verifier).toLowerCase();
  if (!/^[a-f0-9]{128}$/.test(verifier)) {
    throw new OwnerzError("invalid_state", "This listing's password gate is misconfigured; the seller must recreate it.", 409);
  }
  const proofRaw = typeof input.password_proof === "string" ? input.password_proof : "";
  let proofBytes: Uint8Array | null = null;
  try {
    const decoded = proofRaw ? fromBase64(proofRaw) : null;
    proofBytes = decoded && decoded.length === 32 ? decoded : null;
  } catch { proofBytes = null; }
  const proofHash = await sha512Hex(proofBytes ?? new Uint8Array(32));
  if (!proofBytes || !timingSafeEqual(proofHash, verifier)) {
    throw new OwnerzError(
      proofRaw ? "password_incorrect" : "password_required",
      "This listing is password-protected. Enter the password the seller shared through a different channel; no payment was started.",
      403,
    );
  }
}

/** Release a reserved slot exactly once (cancel/expiry of unpaid order). */
async function releaseSlot(env: Env, order: Row, nextStatus: "cancelled" | "expired") {
  const results = await env.DB.batch([
    env.DB.prepare(
      `UPDATE paid_file_unlocks
          SET sales_reserved = sales_reserved - 1
        WHERE id = ? AND sales_reserved > 0
          AND EXISTS (SELECT 1 FROM marketplace_orders
                       WHERE id = ? AND slot_status = 'reserved' AND status = 'intent')`,
    ).bind(String(order.unlock_id), String(order.id)),
    env.DB.prepare(
      `UPDATE marketplace_orders SET status = ?, slot_status = 'released'
        WHERE id = ? AND slot_status = 'reserved' AND status = 'intent'`,
    ).bind(nextStatus, String(order.id)),
    env.DB.prepare(
      `UPDATE payment_links SET status = 'cancelled', active_intent_id = NULL,
              active_intent_expires_at = NULL
        WHERE id = ? AND status = 'active'`,
    ).bind(String(order.payment_link_id)),
  ]);
  return Number(results[1]?.meta.changes ?? 0) > 0;
}

/** Lazily expire stale unpaid orders of one listing, freeing slots. */
export async function expireStaleMarketplaceOrders(env: Env, unlockId?: string): Promise<number> {
  const stale = unlockId
    ? await env.DB.prepare(
        "SELECT id, unlock_id, payment_link_id FROM marketplace_orders WHERE unlock_id = ? AND status = 'intent' AND expires_at <= ? LIMIT 100",
      ).bind(unlockId, now()).all<Row>()
    : await env.DB.prepare(
        "SELECT id, unlock_id, payment_link_id FROM marketplace_orders WHERE status = 'intent' AND expires_at <= ? LIMIT 100",
      ).bind(now()).all<Row>();
  let expired = 0;
  for (const row of stale.results) {
    if (await releaseSlot(env, row, "expired")) expired += 1;
  }
  return expired;
}

/**
 * Seller sets multi-buyer terms on their own sale listing. max_sales
 * can never drop below sales already made or reserved.
 */
export async function updateMarketplaceListingTerms(
  env: Env, auth: AuthContext, unlockId: string, input: Record<string, unknown>,
) {
  const row = await listingRow(env, unlockId);
  if (!row || String(row.seller_account_id) !== auth.accountId) {
    throw new OwnerzError("unlock_not_found", "Paid file unlock not found", 404);
  }
  const boundedInt = (value: unknown, field: string, min: number, max: number) => {
    if (value === undefined) return undefined;
    if (value === null) return null;
    const n = typeof value === "number" || typeof value === "string" ? Number(value) : Number.NaN;
    if (!Number.isInteger(n) || n < min || n > max) {
      throw new OwnerzError("invalid_input", `${field} must be an integer between ${min} and ${max}, or null`);
    }
    return n;
  };
  const maxSales = boundedInt(input.max_sales, "max_sales", 1, 10_000);
  const maxDownloads = boundedInt(input.max_downloads_per_order, "max_downloads_per_order", 1, MARKETPLACE_MAX_DOWNLOADS_CAP);
  const disputeHours = boundedInt(input.dispute_window_hours, "dispute_window_hours", 1, 168);
  if (disputeHours === null) {
    throw new OwnerzError("invalid_input", "dispute_window_hours cannot be null");
  }
  const committed = Number(row.sales_count ?? 0) + Number(row.sales_reserved ?? 0);
  if (maxSales !== undefined && maxSales !== null && maxSales < committed) {
    throw new OwnerzError("invalid_input",
      `max_sales cannot be below ${committed} sales already made or reserved`, 409);
  }
  let acceptedAssets = storedAcceptedAssets(row.accepted_assets, row.currency);
  if (input.accepted_assets !== undefined) {
    if (row.amount_atomic) {
      throw new OwnerzError("invalid_assets",
        "Fixed amount_token listings accept one asset; create a USD-priced listing to accept USDC and STRK", 409);
    }
    acceptedAssets = normalizeAcceptedAssets(input.accepted_assets, row.currency);
    await env.DB.prepare(
      "UPDATE payment_links SET accepted_assets = ?, currency = ? WHERE id = ?",
    ).bind(JSON.stringify(acceptedAssets), acceptedAssets[0],
      String(row.payment_link_id)).run();
  }
  const updated = await env.DB.prepare(
    `UPDATE paid_file_unlocks
        SET max_sales = ?, max_downloads_per_order = ?, dispute_window_hours = ?
      WHERE id = ? AND seller_account_id = ?
        AND (? IS NULL OR ? >= sales_count + sales_reserved)`,
  ).bind(
    maxSales === undefined ? row.max_sales ?? null : maxSales,
    maxDownloads === undefined ? row.max_downloads_per_order ?? null : maxDownloads,
    disputeHours === undefined ? Number(row.dispute_window_hours ?? 48) : disputeHours,
    unlockId, auth.accountId,
    maxSales === undefined ? row.max_sales ?? null : maxSales,
    maxSales === undefined ? row.max_sales ?? null : maxSales,
  ).run();
  if (!updated.meta.changes) {
    throw new OwnerzError("invalid_input", "Listing terms changed concurrently; retry", 409);
  }
  const fresh = await listingRow(env, unlockId);
  return {
    unlock_id: unlockId,
    max_sales: fresh?.max_sales ?? null,
    sales_count: Number(fresh?.sales_count ?? 0),
    sales_reserved: Number(fresh?.sales_reserved ?? 0),
    max_downloads_per_order: fresh?.max_downloads_per_order ?? null,
    dispute_window_hours: Number(fresh?.dispute_window_hours ?? 48),
    accepted_assets: acceptedAssets,
    price_usd: Number(row.link_credits) / 100,
    take_rate_bps: MARKETPLACE_TAKE_RATE_BPS,
  };
}

/**
 * Create one buyer's order: reserve a sales slot by CAS, then insert
 * the order's own single-use payment link + order row in one batch.
 * On any failure the slot is released. Claim token shown once.
 */
export async function createMarketplaceOrder(
  env: Env, unlockId: string, input: Record<string, unknown>, origin: string,
  auth?: AuthContext | null,
) {
  const config = assertOrdersEnabled(env);
  const row = await listingRow(env, unlockId);
  if (!row) throw new OwnerzError("unlock_not_found", "Paid file unlock not found", 404);
  if (String(row.network) !== "starknet-sepolia" || String(row.link_network) !== "starknet-sepolia") {
    throw new OwnerzError(
      "marketplace_orders_gated",
      "Marketplace orders are Sepolia-only while CheckoutV3 is a testnet pilot; mainnet marketplace is not promised and no order was created.",
      503,
    );
  }
  await assertRailEnabled(env, "paid_file_unlock", "starknet-sepolia");
  const saleMode = String(row.sale_mode ?? "sale");
  if (saleMode !== "sale" && saleMode !== "commercial") {
    throw new OwnerzError("not_a_sale_listing",
      "Transfer listings are single-recipient; only sale listings take marketplace orders", 409);
  }
  if (row.delisted_at || String(row.dispute_status ?? "none") === "blocked") {
    throw new OwnerzError("listing_unavailable", "This listing is delisted or blocked", 409);
  }
  if (Number(row.expires_at) <= now()) {
    throw new OwnerzError("unlock_expired", "This listing has expired", 410);
  }
  await requirePasswordProof(row, input);
  if (Number(row.dispute_window_hours ?? 48) * 3600
      !== MARKETPLACE_V3_DISPUTE_WINDOW_SECONDS) {
    throw new OwnerzError("marketplace_orders_gated",
      "Sepolia CheckoutV3 policy dispute window is 48 hours; set the listing dispute_window_hours to 48 for the testnet pilot. No order was created.", 503);
  }
  const sellerAddress = normalizeStarknetAddressOrNull(String(row.beneficiary_address ?? ""));
  if (!sellerAddress || sellerAddress === config.escrow_address
      || sellerAddress === config.helper_address) {
    throw new OwnerzError("invalid_state",
      "Listing seller address cannot receive a CheckoutV3 split", 409);
  }
  if (row.file_sha256) {
    const blocked = await env.DB.prepare(
      "SELECT sha256 FROM marketplace_hash_blocklist WHERE sha256 = ?",
    ).bind(String(row.file_sha256).toLowerCase()).first<Row>().catch(() => null);
    if (blocked) throw new OwnerzError("listing_unavailable", "This listing is blocked", 409);
  }
  await expireStaleMarketplaceOrders(env, unlockId).catch(() => 0);
  const unpaid = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM marketplace_orders WHERE unlock_id = ? AND status = 'intent' AND expires_at > ?",
  ).bind(unlockId, now()).first<Row>();
  if (Number(unpaid?.n ?? 0) >= MARKETPLACE_MAX_UNPAID_ORDERS_PER_LISTING) {
    throw new OwnerzError("too_many_unpaid_orders",
      `At most ${MARKETPLACE_MAX_UNPAID_ORDERS_PER_LISTING} unpaid orders per listing; retry shortly`, 429);
  }

  const acceptedAssets = storedAcceptedAssets(row.accepted_assets, row.currency);
  const currency = chooseAcceptedAsset(acceptedAssets, input);
  if (row.amount_atomic && currency !== row.currency) {
    throw new OwnerzError("asset_not_accepted",
      `This fixed-amount listing accepts ${String(row.currency)} only; no order was created.`, 403);
  }
  const referenceCents = Number(row.link_credits);
  const gross = row.amount_atomic
    ? BigInt(String(row.amount_atomic))
    : currency === "USDC" ? BigInt(referenceCents) * 10_000n : null;
  const split = gross ? splitAtomic(gross) : null;
  const policyId = MARKETPLACE_V3_POLICY_BY_CURRENCY[currency];
  if (!policyId) {
    throw new OwnerzError("invalid_currency", "Marketplace currency must be USDC or STRK", 409);
  }
  const tokenAddress = normalizeStarknetAddressOrNull(
    currency === "USDC" ? (env.USDC_ADDRESS || SEPOLIA_USDC_ADDRESS)
      : (env.STRK_ADDRESS || SEPOLIA_STRK_ADDRESS))!;

  // Sales-slot CAS: the only place a slot is taken. Concurrent buyers
  // racing for the last slot get exactly one winner.
  const reserved = await env.DB.prepare(
    `UPDATE paid_file_unlocks SET sales_reserved = sales_reserved + 1
      WHERE id = ? AND expires_at > ? AND delisted_at IS NULL
        AND (max_sales IS NULL OR sales_count + sales_reserved < max_sales)`,
  ).bind(unlockId, now()).run();
  if (!reserved.meta.changes) {
    throw new OwnerzError("sold_out", "This listing is sold out or no longer available", 409);
  }

  const ts = now();
  const orderId = newId("order");
  const linkId = newId("plink");
  const claimToken = randomToken(32);
  const expiresAt = Math.min(Number(row.expires_at), ts + MARKETPLACE_ORDER_TTL_SECONDS);
  const licenseSnapshotHash = await sha512Hex(JSON.stringify({
    license_terms: row.license_terms ?? null,
    file_sha256: row.file_sha256 ?? null,
    take_rate_bps: MARKETPLACE_TAKE_RATE_BPS,
  }));
  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO payment_links
           (id, creator_account_id, credits, currency, allowed_modes, note,
            beneficiary_address, status, expires_at, created_at, amount_atomic, network, accepted_assets)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, 'starknet-sepolia', ?)`,
      ).bind(linkId, String(row.seller_account_id), referenceCents, currency,
        String(row.allowed_modes), String(row.title).slice(0, 140),
        String(row.beneficiary_address), expiresAt, ts,
        row.amount_atomic ? String(row.amount_atomic) : null,
        JSON.stringify(acceptedAssets)),
      env.DB.prepare(
        `INSERT INTO marketplace_orders
           (id, unlock_id, seller_account_id, buyer_account_id, payment_link_id,
            network, status, slot_status, claim_token_hash, currency,
            reference_cents, gross_atomic, fee_atomic, seller_atomic,
            take_rate_bps, checkout_version, checkout_policy_id,
            license_snapshot_hash, max_downloads, created_at, expires_at,
            checkout_escrow_address, checkout_helper_address,
            seller_address, token_address, accepted_assets)
         VALUES (?, ?, ?, ?, ?, 'starknet-sepolia', 'intent', 'reserved', ?,
                 ?, ?, ?, ?, ?, ?, 'v3_sepolia', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(orderId, unlockId, String(row.seller_account_id),
        auth?.accountId ?? null, linkId, await tokenHashHex(claimToken),
        currency, referenceCents,
        split ? split.grossAtomic.toString() : null,
        split ? split.feeAtomic.toString() : null,
        split ? split.sellerAtomic.toString() : null,
        MARKETPLACE_TAKE_RATE_BPS, String(policyId), licenseSnapshotHash,
        Math.min(MARKETPLACE_MAX_DOWNLOADS_CAP, Math.max(1, Number(row.max_downloads_per_order ?? MARKETPLACE_DEFAULT_MAX_DOWNLOADS))),
        ts, expiresAt, config.escrow_address, config.helper_address,
        sellerAddress, tokenAddress, JSON.stringify(acceptedAssets)),
    ]);
  } catch (error) {
    await env.DB.prepare(
      "UPDATE paid_file_unlocks SET sales_reserved = sales_reserved - 1 WHERE id = ? AND sales_reserved > 0",
    ).bind(unlockId).run().catch(() => undefined);
    throw error;
  }
  const order = await orderRow(env, orderId);
  return {
    ...orderView(order!, origin),
    claim_token: claimToken,
    claim_note: "Keep this claim token: it binds this order's payment, download and dispute to you, including after a private STRK20 payment. Shown once; only its SHA-512 hash is stored.",
    checkout: {
      version: "v3_sepolia",
      network_id: "starknet-sepolia",
      escrow_address: config.escrow_address,
      helper_address: config.helper_address,
      policy_id: policyId,
      fee_bps: config.fee_bps,
      dispute_window_seconds: config.dispute_window_seconds,
      split_enforcement: config.split_enforcement,
      mainnet: config.mainnet,
      next_step: "POST /api/marketplace/orders/:id/intent with claim_token, payer_address and mode to get sign-ready CheckoutV3 calldata. Do not pay the placeholder payment link.",
    },
  };
}

export async function getMarketplaceOrder(
  env: Env, orderId: string, input: Record<string, unknown>, origin: string,
  auth?: AuthContext | null,
) {
  const row = await orderRow(env, orderId);
  if (!row) throw new OwnerzError("order_not_found", "Marketplace order not found", 404);
  const isSeller = Boolean(auth && String(row.seller_account_id) === auth.accountId);
  if (!isSeller) await requireClaim(row, input);
  return orderView(row, origin);
}

/**
 * Buyer starts paying their order into CheckoutV3; claim binds the
 * attempt. Returns sign-ready calldata (public multicall or private
 * STRK20 wallet actions), never a CheckoutV2 payment-link intent.
 * Re-calling with the same payer/mode while the intent is live
 * returns the same commitment (idempotent; the on-chain order hash
 * is single-use, so a second pay of it reverts instead of double
 * charging). A different payer/mode must release first.
 */
export async function createMarketplaceOrderIntent(
  env: Env, orderId: string, input: Record<string, unknown>,
  deps: MarketplaceOrderDeps = {},
) {
  const config = assertOrdersEnabled(env);
  const row = await orderRow(env, orderId);
  if (!row) throw new OwnerzError("order_not_found", "Marketplace order not found", 404);
  await requireClaim(row, input);
  if (String(row.network) !== "starknet-sepolia") {
    throw new OwnerzError("marketplace_orders_gated",
      "Marketplace orders are Sepolia-only; mainnet is not promised and no intent was created.", 503);
  }
  if (String(row.status) !== "intent") {
    throw new OwnerzError("order_not_payable", `This order is ${String(row.status)}`, 409);
  }
  if (Number(row.expires_at) <= now() && !row.order_hash) {
    await releaseSlot(env, row, "expired").catch(() => false);
    throw new OwnerzError("order_expired", "This order expired unpaid; create a new order", 410);
  }
  const mode = typeof input.mode === "string" ? input.mode.trim().toLowerCase() : "";
  if (mode !== "public" && mode !== "private") {
    throw new OwnerzError("invalid_mode", "mode must be public or private");
  }
  if (!modeAllowed(normalizePaymentLinkMode(row.allowed_modes), mode)) {
    throw new OwnerzError("mode_not_allowed", `This listing only allows ${String(row.allowed_modes)} payment`, 403);
  }
  await requirePasswordProof(row, input);
  const payer = normalizeStarknetAddressOrNull(String(input.payer_address ?? ""));
  if (!payer) throw new OwnerzError("invalid_payer", "A valid Starknet payer address is required");
  await assertRailEnabled(env, "paid_file_unlock", "starknet-sepolia");

  const currency = String(row.currency) as "USDC" | "STRK";
  if (input.asset !== undefined || input.payment_asset !== undefined || input.currency !== undefined) {
    const requestedAsset = chooseAcceptedAsset(
      storedAcceptedAssets(row.accepted_assets, row.currency), input);
    if (requestedAsset !== currency) {
      throw new OwnerzError("asset_not_accepted",
        `This order was created to pay in ${currency}; cancel it and create a new order to pay in ${requestedAsset}. No funds moved.`, 409);
    }
  }
  const policyId = MARKETPLACE_V3_POLICY_BY_CURRENCY[currency];
  const seller = normalizeStarknetAddressOrNull(String(row.seller_address ?? ""));
  const token = normalizeStarknetAddressOrNull(String(row.token_address ?? ""));
  if (!policyId || !seller || !token) {
    throw new OwnerzError("invalid_state",
      "Order is missing its CheckoutV3 seller/token/policy snapshot; create a new order", 409);
  }

  const liveIntent = Boolean(row.claim_intent_id && row.order_hash
    && Number(row.intent_expires_at ?? 0) > now());
  if (liveIntent && (String(row.payment_mode) !== mode
      || normalizeStarknetAddressOrNull(String(row.payer_address ?? "")) !== payer)) {
    throw new OwnerzError("payment_in_progress",
      "Another payment attempt is active for this order. Release it (only if nothing was submitted) or wait for it to expire; do not pay twice.", 409);
  }

  // Exact amount: fixed/USDC snapshot, or STRK quote at intent time.
  let gross = row.gross_atomic ? BigInt(String(row.gross_atomic)) : null;
  let rateNote: string | null = null;
  if (!gross) {
    const rate = await getStrkRateQuote(env);
    if (!Number.isFinite(rate.rateUsd) || rate.rateUsd <= 0) {
      throw new OwnerzError("rate_unavailable", "STRK rate unavailable; retry shortly", 503);
    }
    gross = amountAtomicForCredits(Number(row.reference_cents), currency, rate.rateUsd);
    rateNote = "Exact STRK amount includes a disclosed 1% slippage buffer over spot at quote time.";
  }
  const split = splitAtomic(gross, Number(row.take_rate_bps));

  // Fail closed on deployed wiring before any wallet prompt.
  await assertMarketplaceV3Preflight(
    config, deps.rpcCall ?? sepoliaRpcCall(env),
    { currency, token, amountAtomic: gross });

  let intentId = liveIntent ? String(row.claim_intent_id) : newId("pay");
  let orderHash = liveIntent ? String(row.order_hash) : null;
  let secret: string | null = null;
  let intentExpiresAt = liveIntent ? Number(row.intent_expires_at) : 0;
  let escrowExpiry = liveIntent && row.escrow_expiry ? Number(row.escrow_expiry) : 0;
  if (liveIntent) {
    const dec = await decryptResult(
      env, String(row.secret_ciphertext), String(row.secret_iv),
    ) as { secret?: string };
    secret = dec?.secret ?? null;
    if (!secret) {
      throw new OwnerzError("invalid_state", "Order secret material is missing", 409);
    }
  } else {
    secret = newMarketplaceOrderSecret();
    orderHash = marketplaceOrderCommitment({
      secret, seller, token, amountAtomic: gross, policyId,
    });
    intentExpiresAt = now() + (mode === "private" ? 7200 : 1800);
    escrowExpiry = now() + MARKETPLACE_V3_DISPUTE_WINDOW_SECONDS
      + MARKETPLACE_V3_EXPIRY_AFTER_DISPUTE_SECONDS;
    const encrypted = await encryptResult(env, {
      schema_version: "ownerz.marketplace-order-secret.v1",
      order_id: orderId, secret,
    });
    const updated = await env.DB.prepare(
      `UPDATE marketplace_orders
          SET claim_intent_id = ?, payment_mode = ?, payer_address = ?,
              order_hash = ?, secret_ciphertext = ?, secret_iv = ?,
              intent_expires_at = ?, escrow_expiry = ?,
              gross_atomic = ?, fee_atomic = ?, seller_atomic = ?,
              checkout_escrow_address = ?, checkout_helper_address = ?,
              checkout_policy_id = ?, expires_at = MAX(expires_at, ?)
        WHERE id = ? AND status = 'intent'
          AND (claim_intent_id IS NULL OR intent_expires_at IS NULL
               OR intent_expires_at <= ?)`,
    ).bind(intentId, mode, payer, orderHash, encrypted.ciphertext,
      encrypted.iv, intentExpiresAt, escrowExpiry,
      split.grossAtomic.toString(), split.feeAtomic.toString(),
      split.sellerAtomic.toString(), config.escrow_address,
      config.helper_address, String(policyId), intentExpiresAt,
      orderId, now()).run();
    if (!updated.meta.changes) {
      throw new OwnerzError("payment_in_progress",
        "A payment attempt just started for this order; retry to reuse it instead of paying twice.", 409);
    }
  }

  const terms = {
    config, orderHash: orderHash!, policyId, seller, token,
    amountAtomic: gross, escrowExpiry,
  };
  const fresh = await orderRow(env, orderId);
  return {
    order_id: orderId,
    intent_id: intentId,
    reused_pending_intent: liveIntent,
    mode,
    payment_mode: mode === "private" ? "private_strk20" : "public",
    network_id: "starknet-sepolia",
    chain_id: "SN_SEPOLIA",
    currency,
    asset: currency,
    accepted_assets: storedAcceptedAssets(row.accepted_assets, row.currency),
    price_usd: Number(row.reference_cents) / 100,
    amount_atomic: gross.toString(),
    amount_display: `${formatAtomicAmount(gross, currency)} ${currency}`,
    rate_note: rateNote,
    split: orderView(fresh!, "").split,
    order_hash: orderHash,
    policy_id: policyId,
    fee_bps: config.fee_bps,
    dispute_window_seconds: config.dispute_window_seconds,
    escrow_address: config.escrow_address,
    helper_address: config.helper_address,
    seller_address: seller,
    token_address: token,
    payer_address: payer,
    expires_at: intentExpiresAt,
    escrow_expiry: escrowExpiry,
    ...(mode === "public"
      ? {
          checkout_call: {
            entrypoint: "pay",
            calldata: marketplacePublicPayCalls(terms)[1].calldata,
          },
          wallet_calls: marketplacePublicPayCalls(terms),
          next_step: "Approve the exact token amount to the CheckoutV3 escrow and call pay in one wallet multicall (wallet_calls), then submit the transaction hash to /verify. Do not pay again if status is unknown.",
        }
      : {
          wallet_api_actions: marketplacePrivatePayActions({
            ...terms, secret: secret!, payer,
          }),
          shielded_required_atomic: (gross + 1n).toString(),
          pool_fee_strk_atomic: "2000000000000000000",
          privacy_boundary: MARKETPLACE_PRIVATE_PREFLIGHT_NOTE,
          next_step: "Approve one STRK20 transaction with wallet_api_actions exactly as returned, then submit only the transaction hash to /verify. The invoke secret is single-use payer-session material; never share it or put it in a URL.",
        }),
    mainnet: config.mainnet,
  };
}

/**
 * Release an unpaid attempt; order and slot survive for retry. Only
 * the claim holder, only with explicit confirmation nothing was
 * submitted: if a payment did land, /verify recovers it from the
 * receipt instead of a second payment.
 */
export async function releaseMarketplaceOrderIntent(
  env: Env, orderId: string, input: Record<string, unknown>,
) {
  const row = await orderRow(env, orderId);
  if (!row) throw new OwnerzError("order_not_found", "Marketplace order not found", 404);
  await requireClaim(row, input);
  if (String(row.status) !== "intent") {
    throw new OwnerzError("order_not_payable", `This order is ${String(row.status)}`, 409);
  }
  if (input.payment_submitted !== false) {
    throw new OwnerzError("payment_in_progress",
      "Confirm payment_submitted=false to release. If a transaction was submitted, verify it by hash instead; do not pay again.", 409);
  }
  const intentId = String(input.intent_id ?? "");
  if (!row.claim_intent_id || intentId !== String(row.claim_intent_id)) {
    throw new OwnerzError("intent_not_found", "Payment intent not found for this order", 404);
  }
  await env.DB.prepare(
    `UPDATE marketplace_orders
        SET claim_intent_id = NULL, payment_mode = NULL, payer_address = NULL,
            order_hash = NULL, secret_ciphertext = NULL, secret_iv = NULL,
            intent_expires_at = NULL, escrow_expiry = NULL
      WHERE id = ? AND claim_intent_id = ? AND status = 'intent'`,
  ).bind(orderId, intentId).run();
  return { order_id: orderId, intent_id: intentId, released: true };
}

/** Buyer cancels an unpaid order, freeing the sales slot exactly once. */
export async function cancelMarketplaceOrder(
  env: Env, orderId: string, input: Record<string, unknown>,
) {
  const row = await orderRow(env, orderId);
  if (!row) throw new OwnerzError("order_not_found", "Marketplace order not found", 404);
  await requireClaim(row, input);
  if (String(row.status) !== "intent") {
    throw new OwnerzError("order_not_cancellable", `This order is ${String(row.status)}`, 409);
  }
  if (row.order_hash && Number(row.intent_expires_at ?? 0) > now()
      && input.payment_submitted !== false) {
    throw new OwnerzError("payment_in_progress",
      "A CheckoutV3 payment attempt is active. If a transaction was submitted, verify it by hash; do not pay again. Cancel requires payment_submitted=false.", 409);
  }
  const cancelled = await releaseSlot(env, row, "cancelled");
  return { order_id: orderId, status: cancelled ? "cancelled" : String(row.status), slot_released: cancelled };
}

/**
 * Verify the CheckoutV3 OrderPaid event exactly once, convert the
 * reserved slot to a sale, open the on-chain dispute hold and write
 * split accounting. Idempotent for an already-paid order. A payment
 * that landed after local expiry/cancel still verifies (funds are
 * escrowed; refusing would strand them) and converts the slot then.
 */
export async function verifyMarketplaceOrder(
  env: Env, orderId: string, input: Record<string, unknown>, origin: string,
  deps: MarketplaceOrderDeps = {},
) {
  const config = assertOrdersEnabled(env);
  const row = await orderRow(env, orderId);
  if (!row) throw new OwnerzError("order_not_found", "Marketplace order not found", 404);
  await requireClaim(row, input);
  if (["paid_hold", "disputed", "released", "refunded"].includes(String(row.status))) {
    return { ...orderView(row, origin), already_verified: true };
  }
  if (!row.order_hash || !row.payment_mode || !row.gross_atomic) {
    throw new OwnerzError("order_not_payable",
      "No CheckoutV3 payment intent exists for this order; create one first", 409);
  }
  if (input.intent_id && String(input.intent_id) !== String(row.claim_intent_id ?? "")) {
    throw new OwnerzError("intent_not_found", "Payment intent not found for this order", 404);
  }
  const txHash = String(input.tx_hash ?? "");
  const receipt = await fetchOrderReceipt(env, txHash, deps);
  const mode = String(row.payment_mode) as "public" | "private";
  const paid = verifyOrderPaidReceipt(receipt, txHash, {
    config,
    orderHash: String(row.order_hash),
    mode,
    payer: mode === "private" ? config.helper_address : String(row.payer_address),
    seller: String(row.seller_address),
    token: String(row.token_address),
    amountAtomic: BigInt(String(row.gross_atomic)),
    policyId: Number(row.checkout_policy_id),
  });
  const split = splitAtomic(paid.amountAtomic, Number(row.take_rate_bps));
  const paidAt = paid.disputeDeadline - MARKETPLACE_V3_DISPUTE_WINDOW_SECONDS;
  const downloadUntil = Math.max(
    Number(row.listing_expires_at), now() + MARKETPLACE_DOWNLOAD_WINDOW_SECONDS);
  const ts = now();
  const wasReserved = String(row.slot_status) === "reserved"
    && String(row.status) === "intent";
  await env.DB.batch([
    wasReserved
      ? env.DB.prepare(
          `UPDATE paid_file_unlocks
              SET sales_reserved = sales_reserved - 1, sales_count = sales_count + 1
            WHERE id = ? AND sales_reserved > 0
              AND EXISTS (SELECT 1 FROM marketplace_orders
                           WHERE id = ? AND slot_status = 'reserved' AND status = 'intent')`,
        ).bind(String(row.unlock_id), orderId)
      : env.DB.prepare(
          `UPDATE paid_file_unlocks SET sales_count = sales_count + 1
            WHERE id = ?
              AND EXISTS (SELECT 1 FROM marketplace_orders
                           WHERE id = ? AND status IN ('expired', 'cancelled'))`,
        ).bind(String(row.unlock_id), orderId),
    env.DB.prepare(
      `UPDATE marketplace_orders
          SET status = 'paid_hold', slot_status = 'converted',
              gross_atomic = ?, fee_atomic = ?, seller_atomic = ?,
              paid_intent_id = ?, paid_tx_hash = ?, paid_at = ?,
              dispute_deadline = ?, escrow_expiry = ?, download_until = ?
        WHERE id = ? AND status IN ('intent', 'expired', 'cancelled')`,
    ).bind(split.grossAtomic.toString(), split.feeAtomic.toString(),
      split.sellerAtomic.toString(), String(row.claim_intent_id), txHash,
      paidAt > 0 ? paidAt : ts, paid.disputeDeadline, paid.expiry,
      downloadUntil, orderId),
    env.DB.prepare(
      `UPDATE payment_links SET status = 'paid', paid_at = ?,
              paid_intent_id = NULL, paid_tx_hash = ?,
              active_intent_id = NULL, active_intent_expires_at = NULL
        WHERE id = ?`,
    ).bind(ts, txHash, String(row.payment_link_id)),
    env.DB.prepare(
      `INSERT OR IGNORE INTO marketplace_order_accounting
         (id, order_id, kind, currency, amount_atomic, take_rate_bps, created_at)
       VALUES (?, ?, 'seller_accrual', ?, ?, ?, ?)`,
    ).bind(newId("acct"), orderId, String(row.currency),
      split.sellerAtomic.toString(), Number(row.take_rate_bps), ts),
    env.DB.prepare(
      `INSERT OR IGNORE INTO marketplace_order_accounting
         (id, order_id, kind, currency, amount_atomic, take_rate_bps, created_at)
       VALUES (?, ?, 'fee_accrual', ?, ?, ?, ?)`,
    ).bind(newId("acct"), orderId, String(row.currency),
      split.feeAtomic.toString(), Number(row.take_rate_bps), ts),
  ]);
  const fresh = await orderRow(env, orderId);
  return {
    ...orderView(fresh!, origin),
    intent_id: String(row.claim_intent_id),
    tx_hash: txHash,
    payment_mode: mode,
    note: "CheckoutV3 payment verified exactly once. Funds stay escrowed through the on-chain dispute window; confirm delivery to allow early release, or dispute inside the window. Download is available now with your claim token. No Ownerz credits were issued.",
  };
}

/**
 * Buyer confirms delivery on-chain, waiving the remaining dispute
 * window for release authorization. Without tx_hash returns the
 * sign-ready call; with tx_hash verifies DeliveryConfirmed and
 * records it. Public orders confirm as payer, private by secret.
 */
export async function confirmMarketplaceOrder(
  env: Env, orderId: string, input: Record<string, unknown>,
  deps: MarketplaceOrderDeps = {},
) {
  const config = assertOrdersEnabled(env);
  const row = await orderRow(env, orderId);
  if (!row) throw new OwnerzError("order_not_found", "Marketplace order not found", 404);
  await requireClaim(row, input);
  if (row.buyer_confirmed_at) {
    return { order_id: orderId, status: String(row.status),
      buyer_confirmed_at: Number(row.buyer_confirmed_at), already_confirmed: true };
  }
  if (String(row.status) !== "paid_hold" || !row.order_hash) {
    throw new OwnerzError("order_not_confirmable", `This order is ${String(row.status)}`, 409);
  }
  const mode = String(row.payment_mode) as "public" | "private";
  let secret: string | undefined;
  if (mode === "private") {
    const dec = await decryptResult(
      env, String(row.secret_ciphertext), String(row.secret_iv),
    ) as { secret?: string };
    secret = dec?.secret;
    if (!secret) throw new OwnerzError("invalid_state", "Order secret material is missing", 409);
  }
  const call = marketplaceConfirmCall(config, String(row.order_hash), mode, secret);
  if (!input.tx_hash) {
    return {
      order_id: orderId, status: "paid_hold", confirm_call: call,
      network_id: "starknet-sepolia",
      next_step: "Sign confirm_call in your wallet, then POST the transaction hash here to record confirmation. Confirmation waives the remaining dispute window for release.",
    };
  }
  const txHash = String(input.tx_hash);
  verifyDeliveryConfirmedReceipt(
    await fetchOrderReceipt(env, txHash, deps), txHash, config,
    String(row.order_hash));
  await env.DB.prepare(
    `UPDATE marketplace_orders SET buyer_confirmed_at = ?, confirm_tx_hash = ?
      WHERE id = ? AND status = 'paid_hold' AND buyer_confirmed_at IS NULL`,
  ).bind(now(), txHash, orderId).run();
  const fresh = await orderRow(env, orderId);
  return {
    order_id: orderId, status: String(fresh?.status),
    buyer_confirmed_at: Number(fresh?.buyer_confirmed_at),
    confirm_tx_hash: txHash,
    note: "Delivery confirmed on-chain; the arbiter can now authorize the split release before the dispute deadline.",
  };
}

/**
 * Per-order download: claim-bound, capped by the order's own
 * max_downloads CAS counter. A dispute freezes payout, not the file.
 */
export async function downloadMarketplaceOrder(
  env: Env, orderId: string, input: Record<string, unknown>,
) {
  const row = await orderRow(env, orderId);
  if (!row) throw new OwnerzError("order_not_found", "Marketplace order not found", 404);
  await requireClaim(row, input);
  if (!["paid_hold", "disputed", "released"].includes(String(row.status))) {
    throw new OwnerzError("payment_required",
      "The decryption key is released only after this order's payment verifies", 402);
  }
  if (row.download_until && now() > Number(row.download_until)) {
    throw new OwnerzError("unlock_expired", "The download window for this order has closed", 410);
  }
  await requirePasswordProof(row, input);
  if (!row.wrapped_key_ciphertext || !row.wrapped_key_iv) {
    throw new OwnerzError("unlock_expired",
      "This listing expired and its ciphertext and wrapped key were deleted", 410);
  }
  const counted = await env.DB.prepare(
    "UPDATE marketplace_orders SET downloads = downloads + 1 WHERE id = ? AND downloads < max_downloads",
  ).bind(orderId).run();
  if (!counted.meta.changes) {
    throw new OwnerzError("download_limit_reached",
      `This order reached its ${Number(row.max_downloads)} download limit`, 429);
  }
  try {
    const chunks = await env.DB.prepare(
      "SELECT chunk_index, ciphertext, iv FROM paid_file_unlock_chunks WHERE unlock_id = ? ORDER BY chunk_index ASC LIMIT 21",
    ).bind(String(row.unlock_id)).all<Row>();
    const expected = Number(row.chunk_count);
    if (!Number.isInteger(expected) || expected < 1 || expected > 20
        || chunks.results.length !== expected
        || chunks.results.some((chunk, index) => Number(chunk.chunk_index) !== index)) {
      throw new OwnerzError("invalid_state",
        "This listing's stored ciphertext is incomplete; the seller must recreate it.", 409);
    }
    const unwrapped = await decryptResult(
      env, String(row.wrapped_key_ciphertext), String(row.wrapped_key_iv),
    ) as { file_key_base64: string };
    let keyBytes: Uint8Array | null = null;
    try { keyBytes = fromBase64(String(unwrapped?.file_key_base64 ?? "")); } catch { keyBytes = null; }
    if (!keyBytes || keyBytes.length !== 32) {
      throw new OwnerzError("invalid_state", "This listing's escrowed key is malformed.", 409);
    }
    await env.DB.prepare(
      "UPDATE paid_file_unlocks SET downloads = downloads + 1 WHERE id = ? AND downloads < 1000000",
    ).bind(String(row.unlock_id)).run().catch(() => undefined);
    const fresh = await orderRow(env, orderId);
    return {
      order_id: orderId,
      unlock_id: String(row.unlock_id),
      file_key_base64: unwrapped.file_key_base64,
      metadata_ciphertext: String(row.metadata_ciphertext),
      metadata_iv: String(row.metadata_iv),
      plaintext_size: Number(row.plaintext_size),
      chunk_count: expected,
      chunks: chunks.results.map((chunk) => ({
        chunk_index: Number(chunk.chunk_index),
        ciphertext: String(chunk.ciphertext), iv: String(chunk.iv),
      })),
      downloads: Number(fresh?.downloads ?? 0),
      max_downloads: Number(row.max_downloads),
      download_until: row.download_until ? Number(row.download_until) : null,
      decrypt_note: "Decrypt metadata and chunks in the browser with file_key_base64 (AES-256-GCM). Ownerz released the escrowed key only after this order's verified payment: key escrow, not end-to-end encryption against Ownerz.",
    };
  } catch (error) {
    await env.DB.prepare(
      "UPDATE marketplace_orders SET downloads = downloads - 1 WHERE id = ? AND downloads > 0",
    ).bind(orderId).run().catch(() => undefined);
    throw error;
  }
}

/**
 * Buyer dispute inside the on-chain window: freezes payout in the
 * backend immediately and returns the sign-ready open_dispute call;
 * posting dispute_tx_hash verifies DisputeOpened on-chain. The file
 * is never recalled. Evidence is a hash only.
 */
export async function disputeMarketplaceOrder(
  env: Env, orderId: string, input: Record<string, unknown>,
  deps: MarketplaceOrderDeps = {},
) {
  const config = assertOrdersEnabled(env);
  const row = await orderRow(env, orderId);
  if (!row) throw new OwnerzError("order_not_found", "Marketplace order not found", 404);
  await requireClaim(row, input);

  // Second step: record the on-chain dispute transaction.
  if (input.dispute_tx_hash) {
    if (String(row.status) !== "disputed" || !row.order_hash) {
      throw new OwnerzError("order_not_disputable", `This order is ${String(row.status)}`, 409);
    }
    const txHash = String(input.dispute_tx_hash);
    verifyDisputeOpenedReceipt(
      await fetchOrderReceipt(env, txHash, deps), txHash, config,
      String(row.order_hash));
    await env.DB.prepare(
      "UPDATE marketplace_orders SET dispute_tx_hash = ? WHERE id = ? AND status = 'disputed'",
    ).bind(txHash, orderId).run();
    return {
      order_id: orderId, status: "disputed", dispute_tx_hash: txHash,
      note: "Dispute is open on-chain; release authorization is frozen and cleared. If the arbiter misses the 14-day SLA, anyone can execute the default buyer refund.",
    };
  }

  const reason = String(input.reason ?? "");
  if (!(DISPUTE_REASONS as readonly string[]).includes(reason)) {
    throw new OwnerzError("invalid_input", `reason must be one of: ${DISPUTE_REASONS.join(", ")}`);
  }
  if (String(row.status) !== "paid_hold") {
    throw new OwnerzError("order_not_disputable", `This order is ${String(row.status)}`, 409);
  }
  if (!row.dispute_deadline || now() > Number(row.dispute_deadline)) {
    throw new OwnerzError("dispute_window_closed", "The dispute window for this order has closed", 410);
  }
  let evidenceHash: string | null = null;
  if (typeof input.evidence_hash === "string" && input.evidence_hash) {
    if (!/^[a-f0-9]{128}$/i.test(input.evidence_hash)) {
      throw new OwnerzError("invalid_input", "evidence_hash must be SHA-512 hex (128 characters)");
    }
    evidenceHash = input.evidence_hash.toLowerCase();
  } else if (typeof input.evidence_note === "string" && input.evidence_note) {
    if (input.evidence_note.length > 2000) {
      throw new OwnerzError("invalid_input", "evidence_note must be at most 2000 characters");
    }
    evidenceHash = await sha512Hex(input.evidence_note);
  }
  const disputeId = newId("dispute");
  const ts = now();
  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO marketplace_disputes
           (id, order_id, unlock_id, reporter, reason, evidence_hash, status, created_at)
         VALUES (?, ?, ?, 'buyer', ?, ?, 'open', ?)`,
      ).bind(disputeId, orderId, String(row.unlock_id), reason, evidenceHash, ts),
      env.DB.prepare(
        "UPDATE marketplace_orders SET status = 'disputed' WHERE id = ? AND status = 'paid_hold'",
      ).bind(orderId),
    ]);
  } catch {
    throw new OwnerzError("dispute_already_open", "An open dispute already exists for this order", 409);
  }
  const fresh = await orderRow(env, orderId);
  if (String(fresh?.status) !== "disputed") {
    throw new OwnerzError("order_not_disputable", "This order changed concurrently; retry", 409);
  }
  const mode = String(row.payment_mode) as "public" | "private";
  let secret: string | undefined;
  if (mode === "private") {
    const dec = await decryptResult(
      env, String(row.secret_ciphertext), String(row.secret_iv),
    ) as { secret?: string };
    secret = dec?.secret;
  }
  return {
    dispute_id: disputeId, order_id: orderId, status: "disputed",
    dispute_deadline: Number(row.dispute_deadline),
    dispute_call: marketplaceDisputeCall(
      config, String(row.order_hash), mode,
      marketplaceEvidenceFelt(evidenceHash), secret),
    network_id: "starknet-sepolia",
    note: "Payout is frozen for review. Sign dispute_call before the deadline so the freeze is also on-chain, then POST dispute_tx_hash here. The downloaded file cannot be recalled; send hashes and the listing URL only, never the file or keys.",
  };
}

/**
 * Operator dispute decision (route is operator-token gated). Without
 * a transaction hash this returns the arbiter resolve_dispute
 * calldata and records nothing: the backend never claims a refund
 * the chain has not executed. With resolve_tx_hash it verifies
 * DisputeResolved amounts, then records outcome + accounting.
 * buyer_bps is 10000 (full refund, no fee) or 0 (full split);
 * partial splits are contract-supported but backend accounting for
 * them is not wired yet, so they are rejected rather than misbooked.
 */
export async function resolveMarketplaceDispute(
  env: Env, disputeId: string, input: Record<string, unknown>,
  deps: MarketplaceOrderDeps = {},
) {
  const config = assertOrdersEnabled(env);
  if (!DISPUTE_ID.test(disputeId)) {
    throw new OwnerzError("dispute_not_found", "Marketplace dispute not found", 404);
  }
  const outcome = String(input.outcome ?? "");
  if (outcome !== "refund" && outcome !== "release") {
    throw new OwnerzError("invalid_input", "outcome must be refund or release");
  }
  const buyerBps = input.buyer_bps === undefined
    ? (outcome === "refund" ? 10_000 : 0) : Number(input.buyer_bps);
  if (buyerBps !== 0 && buyerBps !== 10_000) {
    throw new OwnerzError("invalid_input",
      "buyer_bps partial splits are not wired in backend accounting yet; use 10000 (refund) or 0 (release)", 409);
  }
  if ((outcome === "refund") !== (buyerBps === 10_000)) {
    throw new OwnerzError("invalid_input", "outcome and buyer_bps disagree");
  }
  const note = typeof input.decision_note === "string"
    ? input.decision_note.slice(0, 500) : null;
  const dispute = await env.DB.prepare(
    "SELECT * FROM marketplace_disputes WHERE id = ?",
  ).bind(disputeId).first<Row>();
  if (!dispute) throw new OwnerzError("dispute_not_found", "Marketplace dispute not found", 404);
  if (String(dispute.status) !== "open") {
    return { dispute_id: disputeId, status: String(dispute.status), already_decided: true };
  }
  const order = await orderRow(env, String(dispute.order_id));
  if (!order) throw new OwnerzError("order_not_found", "Marketplace order not found", 404);
  if (String(order.status) !== "disputed" || !order.order_hash) {
    throw new OwnerzError("order_not_disputable", `This order is ${String(order.status)}`, 409);
  }
  const resolveCall = marketplaceResolveDisputeCall(
    config, String(order.order_hash), buyerBps);
  const txHash = typeof input.resolve_tx_hash === "string" && input.resolve_tx_hash
    ? input.resolve_tx_hash
    : typeof input.refund_tx_hash === "string" && input.refund_tx_hash
      ? input.refund_tx_hash : null;
  if (!txHash) {
    return {
      dispute_id: disputeId, order_id: String(order.id),
      status: "open", order_status: "disputed",
      resolve_call: resolveCall, network_id: "starknet-sepolia",
      note: "Sign resolve_call with the arbiter key (never in the Worker), then POST resolve_tx_hash here. Nothing was recorded yet; private-payment refunds return to the helper as payer of record and need manual rescue/re-shield.",
    };
  }
  const gross = BigInt(String(order.gross_atomic));
  const expected = buyerBps === 10_000
    ? { buyerBps, buyerAtomic: gross, sellerAtomic: 0n, feeAtomic: 0n }
    : {
        buyerBps, buyerAtomic: 0n,
        sellerAtomic: BigInt(String(order.seller_atomic)),
        feeAtomic: BigInt(String(order.fee_atomic)),
      };
  verifyDisputeResolvedReceipt(
    await fetchOrderReceipt(env, txHash, deps), txHash, config,
    String(order.order_hash), expected);
  const ts = now();
  const statements = [
    env.DB.prepare(
      "UPDATE marketplace_disputes SET status = ?, decision_note = ?, decided_at = ? WHERE id = ? AND status = 'open'",
    ).bind(outcome === "refund" ? "upheld_refund" : "rejected", note, ts, disputeId),
    outcome === "refund"
      ? env.DB.prepare(
          `UPDATE marketplace_orders
              SET status = 'refunded', refunded_at = ?, refund_tx_hash = ?
            WHERE id = ? AND status = 'disputed'`,
        ).bind(ts, txHash, String(order.id))
      : env.DB.prepare(
          `UPDATE marketplace_orders
              SET status = 'released', released_at = ?, release_tx_hash = ?
            WHERE id = ? AND status = 'disputed'`,
        ).bind(ts, txHash, String(order.id)),
  ];
  if (outcome === "refund" && order.gross_atomic) {
    statements.push(
      env.DB.prepare(
        `INSERT OR IGNORE INTO marketplace_order_accounting
           (id, order_id, kind, currency, amount_atomic, take_rate_bps, created_at)
         VALUES (?, ?, 'seller_reversal', ?, ?, ?, ?)`,
      ).bind(newId("acct"), String(order.id), String(order.currency),
        String(order.seller_atomic), Number(order.take_rate_bps), ts),
      env.DB.prepare(
        `INSERT OR IGNORE INTO marketplace_order_accounting
           (id, order_id, kind, currency, amount_atomic, take_rate_bps, created_at)
         VALUES (?, ?, 'fee_reversal', ?, ?, ?, ?)`,
      ).bind(newId("acct"), String(order.id), String(order.currency),
        String(order.fee_atomic), Number(order.take_rate_bps), ts),
    );
    if (["malware", "illegal"].includes(String(dispute.reason)) && order.file_sha256) {
      statements.push(env.DB.prepare(
        `INSERT OR IGNORE INTO marketplace_hash_blocklist (sha256, reason, source, created_at)
         VALUES (?, ?, 'dispute', ?)`,
      ).bind(String(order.file_sha256).toLowerCase(), String(dispute.reason), ts));
    }
  }
  await env.DB.batch(statements);
  const fresh = await orderRow(env, String(order.id));
  return {
    dispute_id: disputeId, order_id: String(order.id),
    status: outcome === "refund" ? "upheld_refund" : "rejected",
    order_status: String(fresh?.status),
    resolve_tx_hash: txHash,
    note: outcome === "refund"
      ? "On-chain refund verified; split accounting reversed (fee not taken). Private-payment refunds return to the helper as payer of record and need manual rescue/re-shield."
      : "On-chain split verified after dispute rejection; seller and fee recipient were paid by the escrow.",
  };
}

/**
 * Operator release path. Without release_tx_hash returns the
 * authorize (arbiter) + execute_split (anyone) calldata once the
 * buyer confirmed or the dispute deadline passed; with the
 * execute_split tx hash verifies SplitExecuted exact amounts and
 * only then records released.
 */
export async function releaseMarketplaceOrder(
  env: Env, orderId: string, input: Record<string, unknown>,
  deps: MarketplaceOrderDeps = {},
) {
  const config = assertOrdersEnabled(env);
  const row = await orderRow(env, orderId);
  if (!row) throw new OwnerzError("order_not_found", "Marketplace order not found", 404);
  if (String(row.status) === "released") {
    return { order_id: orderId, status: "released", already_released: true };
  }
  if (String(row.status) !== "paid_hold" || !row.order_hash) {
    throw new OwnerzError("order_not_releasable", `This order is ${String(row.status)}`, 409);
  }
  if (row.dispute_deadline && now() <= Number(row.dispute_deadline)
      && !row.buyer_confirmed_at && input.buyer_confirmed !== true) {
    throw new OwnerzError("dispute_window_open",
      "Payout stays held until the dispute deadline unless the buyer confirmed delivery on-chain", 409);
  }
  const calls = marketplaceReleaseCalls(config, String(row.order_hash));
  const txHash = typeof input.release_tx_hash === "string" && input.release_tx_hash
    ? input.release_tx_hash : null;
  if (!txHash) {
    return {
      order_id: orderId, status: "paid_hold",
      split: orderView(row, "").split,
      release_calls: calls, network_id: "starknet-sepolia",
      note: "Sign authorize_release with the arbiter key (never in the Worker), then execute_split from any account, then POST the execute_split tx hash as release_tx_hash. Nothing was recorded yet.",
    };
  }
  verifySplitExecutedReceipt(
    await fetchOrderReceipt(env, txHash, deps), txHash, config,
    String(row.order_hash), {
      seller: String(row.seller_address), token: String(row.token_address),
      sellerAtomic: BigInt(String(row.seller_atomic)),
      feeAtomic: BigInt(String(row.fee_atomic)),
    });
  const updated = await env.DB.prepare(
    `UPDATE marketplace_orders SET status = 'released', released_at = ?, release_tx_hash = ?
      WHERE id = ? AND status = 'paid_hold'`,
  ).bind(now(), txHash, orderId).run();
  return {
    order_id: orderId,
    status: updated.meta.changes ? "released" : String(row.status),
    split: orderView(row, "").split,
    release_tx_hash: txHash,
    note: "On-chain split verified: 97.9% seller / 2.1% Ownerz fee recipient, paid by the CheckoutV3 escrow exactly once.",
  };
}

/** Seller's own sales, bounded, with per-currency split totals. */
export async function listMarketplaceSales(env: Env, auth: AuthContext, origin: string) {
  const rows = await env.DB.prepare(
    `SELECT o.*, u.title FROM marketplace_orders o
       JOIN paid_file_unlocks u ON u.id = o.unlock_id
      WHERE o.seller_account_id = ? ORDER BY o.created_at DESC LIMIT 50`,
  ).bind(auth.accountId).all<Row>();
  const totals = new Map<string, { gross: bigint; fee: bigint; seller: bigint; orders: number }>();
  for (const row of rows.results) {
    if (!row.gross_atomic
        || !["paid_hold", "disputed", "released"].includes(String(row.status))) continue;
    const currency = String(row.currency);
    const entry = totals.get(currency) ?? { gross: 0n, fee: 0n, seller: 0n, orders: 0 };
    entry.gross += BigInt(String(row.gross_atomic));
    entry.fee += BigInt(String(row.fee_atomic));
    entry.seller += BigInt(String(row.seller_atomic));
    entry.orders += 1;
    totals.set(currency, entry);
  }
  return {
    orders: rows.results.map((row) => orderView(row, origin)),
    count: rows.results.length,
    totals: [...totals.entries()].map(([currency, entry]) => ({
      currency, orders: entry.orders,
      gross_atomic: entry.gross.toString(),
      fee_atomic: entry.fee.toString(),
      seller_atomic: entry.seller.toString(),
    })),
    note: "Totals cover the bounded list above and held/released sales only; refunded sales are reversed in accounting and excluded.",
  };
}
