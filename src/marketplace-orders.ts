import {
  decryptResult, fromBase64, randomToken, sha512Hex, timingSafeEqual, tokenHashHex,
} from "./crypto";
import {
  createPaymentLinkIntent, modeAllowed, normalizePaymentLinkMode,
  releasePaymentLinkIntent, verifyPaymentLink,
} from "./payment-links";
import { assertRailEnabled } from "./ops-guard";
import { OwnerzError, type AuthContext, type Env } from "./types";

/**
 * Marketplace multi-buyer orders (migration 0045).
 *
 * A sale listing (paid_file_unlocks, sale_mode='sale') can sell to many
 * buyers: every order owns a single-use payment link, a claim token
 * (SHA-512 hash only), its own download counter/cap and its own dispute
 * state. A sales slot is reserved with a CAS on the listing counters at
 * order creation, converted to a sale at verified payment, and released
 * on cancel/expiry, each exactly once (slot_status).
 *
 * Money, honestly: the 97.9% seller / 2.1% Ownerz split is snapshotted
 * per order and written to append-only accounting rows. It is NOT yet
 * enforced on-chain: the live CheckoutV2 escrow pays the single bound
 * beneficiary 100% and cannot split or refund a buyer after payment.
 * Until CheckoutV3 (split + dispute escrow, see the internal contract
 * plan) is deployed on Sepolia and wired into pay/verify, order
 * creation is gated OFF unless the operator explicitly enables it and
 * configures the Sepolia V3 placeholders below. Env only, never in
 * code or committed config:
 *
 *   MARKETPLACE_ORDERS_ENABLED=true
 *   MARKETPLACE_CHECKOUT_V3_SEPOLIA_ADDRESS=0x...
 *   MARKETPLACE_CHECKOUT_V3_SEPOLIA_HELPER_ADDRESS=0x...
 *   MARKETPLACE_CHECKOUT_V3_SEPOLIA_FEE_RECIPIENT_ADDRESS=0x...
 *   MARKETPLACE_CHECKOUT_V3_SEPOLIA_POLICY_ID=1   (optional, default 1)
 *
 * Sepolia only. There is deliberately no mainnet variable read here and
 * no mainnet marketplace promise: mainnet listings are rejected, and
 * enabling mainnet needs its own owner decision, legal review, caps
 * and a mainnet V3 deploy. No Ownerz credits are issued for a sale;
 * payout/refund move on-chain via escrow only. Disputes freeze payout,
 * never the already-downloaded file. File key release stays key
 * escrow, not end-to-end encryption against Ownerz.
 */

export const MARKETPLACE_TAKE_RATE_BPS = 210; // 2.1% Ownerz, 97.9% seller
export const MARKETPLACE_ORDER_TTL_SECONDS = 3600;
export const MARKETPLACE_MAX_UNPAID_ORDERS_PER_LISTING = 100;
export const MARKETPLACE_DEFAULT_MAX_DOWNLOADS = 10;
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

function isStarknetAddress(value: unknown): value is string {
  return typeof value === "string"
    && /^0x[0-9a-fA-F]{1,64}$/.test(value.trim())
    && BigInt(value.trim()) !== 0n;
}

/**
 * Sepolia CheckoutV3 placeholder config, read from env only. Returns
 * names of missing/invalid variables, never values of secrets (these
 * are public contract addresses, but nothing here needs echoing).
 */
export function marketplaceCheckoutV3Config(env: Env) {
  const vars = env as unknown as Record<string, string | undefined>;
  const required = [
    "MARKETPLACE_CHECKOUT_V3_SEPOLIA_ADDRESS",
    "MARKETPLACE_CHECKOUT_V3_SEPOLIA_HELPER_ADDRESS",
    "MARKETPLACE_CHECKOUT_V3_SEPOLIA_FEE_RECIPIENT_ADDRESS",
  ] as const;
  const missing = required.filter((name) => !isStarknetAddress(vars[name]));
  const policyRaw = String(vars.MARKETPLACE_CHECKOUT_V3_SEPOLIA_POLICY_ID ?? "1").trim();
  const policyId = /^[0-9]{1,10}$/.test(policyRaw) && Number(policyRaw) > 0 ? policyRaw : null;
  if (!policyId) missing.push("MARKETPLACE_CHECKOUT_V3_SEPOLIA_POLICY_ID" as never);
  const enabled = ["true", "1"].includes(
    String(vars.MARKETPLACE_ORDERS_ENABLED ?? "").trim().toLowerCase());
  return {
    enabled: enabled && missing.length === 0,
    configured: missing.length === 0,
    network: "starknet-sepolia" as const,
    mainnet: "not_configured_no_promise" as const,
    policy_id: policyId,
    missing_env: [...missing],
    split_enforcement: "accounting_only_until_checkout_v3_pay_verify_wired" as const,
  };
}

function assertOrdersEnabled(env: Env) {
  const config = marketplaceCheckoutV3Config(env);
  if (!config.enabled) {
    throw new OwnerzError(
      "marketplace_orders_gated",
      "Marketplace multi-buyer orders are gated: Sepolia CheckoutV3 split escrow is not configured/enabled, so no order was created and no funds moved. Mainnet marketplace is not promised.",
      503,
      { missing_env: config.missing_env, network: config.network, mainnet: config.mainnet },
    );
  }
  return config;
}

async function listingRow(env: Env, unlockId: string): Promise<Row | null> {
  if (!UNLOCK_ID.test(unlockId)) return null;
  return env.DB.prepare(
    `SELECT u.*, l.status AS template_link_status, l.allowed_modes,
            l.currency, l.credits AS link_credits, l.amount_atomic,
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
    reference_cents: Number(row.reference_cents),
    split,
    split_note: split
      ? "97.9% seller / 2.1% Ownerz accounting snapshot; on-chain split enforcement waits for CheckoutV3 pay/verify wiring."
      : "Exact atomic amount is quoted at payment intent time; the 97.9/2.1 split is snapshotted from that quote before payment.",
    payment_link_id: String(row.payment_link_id),
    payment_url: `${origin}/pay/${String(row.payment_link_id)}`,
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
  const maxDownloads = boundedInt(input.max_downloads_per_order, "max_downloads_per_order", 1, 1000);
  const disputeHours = boundedInt(input.dispute_window_hours, "dispute_window_hours", 1, 168);
  if (disputeHours === null) {
    throw new OwnerzError("invalid_input", "dispute_window_hours cannot be null");
  }
  const committed = Number(row.sales_count ?? 0) + Number(row.sales_reserved ?? 0);
  if (maxSales !== undefined && maxSales !== null && maxSales < committed) {
    throw new OwnerzError("invalid_input",
      `max_sales cannot be below ${committed} sales already made or reserved`, 409);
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
  const currency = String(row.currency);
  const referenceCents = Number(row.link_credits);
  const gross = row.amount_atomic
    ? BigInt(String(row.amount_atomic))
    : currency === "USDC" ? BigInt(referenceCents) * 10_000n : null;
  const split = gross ? splitAtomic(gross) : null;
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
            beneficiary_address, status, expires_at, created_at, amount_atomic, network)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, 'starknet-sepolia')`,
      ).bind(linkId, String(row.seller_account_id), referenceCents, currency,
        String(row.allowed_modes), String(row.title).slice(0, 140),
        String(row.beneficiary_address), expiresAt, ts,
        row.amount_atomic ? String(row.amount_atomic) : null),
      env.DB.prepare(
        `INSERT INTO marketplace_orders
           (id, unlock_id, seller_account_id, buyer_account_id, payment_link_id,
            network, status, slot_status, claim_token_hash, currency,
            reference_cents, gross_atomic, fee_atomic, seller_atomic,
            take_rate_bps, checkout_version, checkout_policy_id,
            license_snapshot_hash, max_downloads, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, 'starknet-sepolia', 'intent', 'reserved', ?,
                 ?, ?, ?, ?, ?, ?, 'v3_sepolia_configured', ?, ?, ?, ?, ?)`,
      ).bind(orderId, unlockId, String(row.seller_account_id),
        auth?.accountId ?? null, linkId, await tokenHashHex(claimToken),
        currency, referenceCents,
        split ? split.grossAtomic.toString() : null,
        split ? split.feeAtomic.toString() : null,
        split ? split.sellerAtomic.toString() : null,
        MARKETPLACE_TAKE_RATE_BPS, config.policy_id, licenseSnapshotHash,
        Number(row.max_downloads_per_order ?? MARKETPLACE_DEFAULT_MAX_DOWNLOADS),
        ts, expiresAt),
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
      version: "v3_sepolia_configured",
      network_id: "starknet-sepolia",
      policy_id: config.policy_id,
      split_enforcement: config.split_enforcement,
      mainnet: config.mainnet,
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

/** Buyer starts paying their own order link; claim binds the attempt. */
export async function createMarketplaceOrderIntent(
  env: Env, orderId: string, input: Record<string, unknown>,
) {
  const row = await orderRow(env, orderId);
  if (!row) throw new OwnerzError("order_not_found", "Marketplace order not found", 404);
  await requireClaim(row, input);
  if (String(row.status) !== "intent") {
    throw new OwnerzError("order_not_payable", `This order is ${String(row.status)}`, 409);
  }
  if (Number(row.expires_at) <= now()) {
    await releaseSlot(env, row, "expired").catch(() => false);
    throw new OwnerzError("order_expired", "This order expired unpaid; create a new order", 410);
  }
  const requested = typeof input.mode === "string" ? input.mode.trim().toLowerCase() : "";
  if (requested !== "public" && requested !== "private") {
    throw new OwnerzError("invalid_mode", "mode must be public or private");
  }
  if (!modeAllowed(normalizePaymentLinkMode(row.allowed_modes), requested)) {
    throw new OwnerzError("mode_not_allowed", `This listing only allows ${String(row.allowed_modes)} payment`, 403);
  }
  await requirePasswordProof(row, input);
  const intent = await createPaymentLinkIntent(env, String(row.payment_link_id), input) as Row;
  // Snapshot the exact quoted atomic amount (USD-priced STRK is only
  // known now). A mismatch against a fixed/USDC snapshot is a bug:
  // release the attempt instead of selling at a different split.
  const quoted = intent.amount_atomic ? BigInt(String(intent.amount_atomic)) : null;
  if (quoted) {
    const split = splitAtomic(quoted, Number(row.take_rate_bps));
    if (row.gross_atomic && BigInt(String(row.gross_atomic)) !== quoted) {
      await releasePaymentLinkIntent(env, String(row.payment_link_id),
        { intent_id: intent.intent_id, payer_address: input.payer_address }).catch(() => undefined);
      throw new OwnerzError("invalid_state",
        "Quoted amount does not match the order snapshot; no payment was started", 409);
    }
    await env.DB.prepare(
      `UPDATE marketplace_orders
          SET claim_intent_id = ?, gross_atomic = ?, fee_atomic = ?, seller_atomic = ?
        WHERE id = ? AND status = 'intent'`,
    ).bind(String(intent.intent_id), split.grossAtomic.toString(),
      split.feeAtomic.toString(), split.sellerAtomic.toString(), orderId).run();
  } else {
    await env.DB.prepare(
      "UPDATE marketplace_orders SET claim_intent_id = ? WHERE id = ? AND status = 'intent'",
    ).bind(String(intent.intent_id), orderId).run();
  }
  const fresh = await orderRow(env, orderId);
  return { order_id: orderId, ...intent, split: orderView(fresh!, "").split };
}

/** Release an unpaid attempt; the order and its slot survive for retry. */
export async function releaseMarketplaceOrderIntent(
  env: Env, orderId: string, input: Record<string, unknown>,
) {
  const row = await orderRow(env, orderId);
  if (!row) throw new OwnerzError("order_not_found", "Marketplace order not found", 404);
  await requireClaim(row, input);
  const released = await releasePaymentLinkIntent(env, String(row.payment_link_id), input);
  await env.DB.prepare(
    "UPDATE marketplace_orders SET claim_intent_id = NULL WHERE id = ? AND claim_intent_id = ? AND status = 'intent'",
  ).bind(orderId, String(input.intent_id ?? "")).run();
  return { order_id: orderId, ...released };
}

/** Buyer cancels an unpaid order, freeing the sales slot exactly once. */
export async function cancelMarketplaceOrder(
  env: Env, orderId: string, input: Record<string, unknown>,
) {
  const row = await orderRow(env, orderId);
  if (!row) throw new OwnerzError("order_not_found", "Marketplace order not found", 404);
  await requireClaim(row, input);
  if (String(row.status) !== "intent" || String(row.link_status) === "paid") {
    throw new OwnerzError("order_not_cancellable", `This order is ${String(row.status)}`, 409);
  }
  if (row.claim_intent_id) {
    const intent = await env.DB.prepare(
      "SELECT status, tx_hash FROM payment_intents WHERE id = ? AND payment_link_id = ?",
    ).bind(String(row.claim_intent_id), String(row.payment_link_id)).first<Row>().catch(() => null);
    if (intent && (intent.tx_hash || intent.status === "credited")) {
      throw new OwnerzError("payment_in_progress",
        "A payment for this order is already submitted. Verify it with the transaction hash; do not pay again.", 409);
    }
  }
  const cancelled = await releaseSlot(env, row, "cancelled");
  return { order_id: orderId, status: cancelled ? "cancelled" : String(row.status), slot_released: cancelled };
}

/**
 * Verify the order link payment exactly once, convert the reserved
 * slot to a sale, open the dispute hold and write split accounting.
 * Idempotent: re-verifying a paid order returns it unchanged.
 */
export async function verifyMarketplaceOrder(
  env: Env, orderId: string, input: Record<string, unknown>, origin: string,
  deps: Parameters<typeof verifyPaymentLink>[3] = {},
) {
  const row = await orderRow(env, orderId);
  if (!row) throw new OwnerzError("order_not_found", "Marketplace order not found", 404);
  await requireClaim(row, input);
  if (["paid_hold", "disputed", "released", "refunded"].includes(String(row.status))) {
    return { ...orderView(row, origin), already_verified: true };
  }
  if (String(row.status) !== "intent") {
    throw new OwnerzError("order_not_payable", `This order is ${String(row.status)}`, 409);
  }
  const verified = await verifyPaymentLink(env, String(row.payment_link_id), input, deps);
  const intent = await env.DB.prepare(
    "SELECT amount_atomic, currency FROM payment_intents WHERE id = ? AND payment_link_id = ?",
  ).bind(String(input.intent_id ?? ""), String(row.payment_link_id)).first<Row>().catch(() => null);
  const gross = intent?.amount_atomic
    ? BigInt(String(intent.amount_atomic))
    : row.gross_atomic ? BigInt(String(row.gross_atomic)) : null;
  if (!gross) {
    throw new OwnerzError("invalid_state",
      "Paid amount could not be snapshotted for split accounting; operator review required", 409);
  }
  const split = splitAtomic(gross, Number(row.take_rate_bps));
  const paidAt = now();
  const listing = await listingRow(env, String(row.unlock_id));
  const disputeDeadline = paidAt + Number(listing?.dispute_window_hours ?? 48) * 3600;
  const downloadUntil = Math.max(
    Number(row.listing_expires_at), paidAt + MARKETPLACE_DOWNLOAD_WINDOW_SECONDS);
  const ts = now();
  // Counter conversion is conditioned on the order still holding its
  // reserved slot, inside the same batch as the order transition:
  // a racing verify converts the slot exactly once.
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE paid_file_unlocks
          SET sales_reserved = sales_reserved - 1, sales_count = sales_count + 1
        WHERE id = ? AND sales_reserved > 0
          AND EXISTS (SELECT 1 FROM marketplace_orders
                       WHERE id = ? AND slot_status = 'reserved' AND status = 'intent')`,
    ).bind(String(row.unlock_id), orderId),
    env.DB.prepare(
      `UPDATE marketplace_orders
          SET status = 'paid_hold', slot_status = 'converted',
              gross_atomic = ?, fee_atomic = ?, seller_atomic = ?,
              paid_intent_id = ?, paid_tx_hash = ?, paid_at = ?,
              dispute_deadline = ?, download_until = ?
        WHERE id = ? AND slot_status = 'reserved' AND status = 'intent'`,
    ).bind(split.grossAtomic.toString(), split.feeAtomic.toString(),
      split.sellerAtomic.toString(), String(verified.intent_id),
      String(verified.tx_hash), paidAt, disputeDeadline, downloadUntil, orderId),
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
    intent_id: verified.intent_id,
    tx_hash: verified.tx_hash,
    payment_mode: verified.payment_mode,
    receipt: verified.receipt,
    note: "Payment verified exactly once. Payout is held through the dispute window; download is available now with your claim token. No Ownerz credits were issued for the sale.",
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

/** Buyer dispute inside the window: freezes payout, not the file. */
export async function disputeMarketplaceOrder(
  env: Env, orderId: string, input: Record<string, unknown>,
) {
  const row = await orderRow(env, orderId);
  if (!row) throw new OwnerzError("order_not_found", "Marketplace order not found", 404);
  await requireClaim(row, input);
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
  // Evidence is a hash only. Never accept or store the file or its key
  // on this endpoint; a buyer-provided key is a separate scoped flow.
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
  return {
    dispute_id: disputeId, order_id: orderId, status: "disputed",
    dispute_deadline: Number(row.dispute_deadline),
    note: "Payout release is frozen for review. The downloaded file cannot be recalled; send hashes and the listing URL only, never the file or keys.",
  };
}

/**
 * Operator dispute decision (route is operator-token gated). This
 * records the outcome and accounting reversals; the on-chain refund
 * or split release itself is executed via escrow (CheckoutV3 when
 * wired) and recorded with its tx hash, never by this backend alone.
 */
export async function resolveMarketplaceDispute(
  env: Env, disputeId: string, input: Record<string, unknown>,
) {
  if (!DISPUTE_ID.test(disputeId)) {
    throw new OwnerzError("dispute_not_found", "Marketplace dispute not found", 404);
  }
  const outcome = String(input.outcome ?? "");
  if (outcome !== "refund" && outcome !== "release") {
    throw new OwnerzError("invalid_input", "outcome must be refund or release");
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
  const ts = now();
  const refundTx = typeof input.refund_tx_hash === "string"
    && /^0x[0-9a-fA-F]{1,64}$/.test(input.refund_tx_hash) ? input.refund_tx_hash : null;
  const statements = [
    env.DB.prepare(
      "UPDATE marketplace_disputes SET status = ?, decision_note = ?, decided_at = ? WHERE id = ? AND status = 'open'",
    ).bind(outcome === "refund" ? "upheld_refund" : "rejected", note, ts, disputeId),
    outcome === "refund"
      ? env.DB.prepare(
          `UPDATE marketplace_orders
              SET status = 'refunded', refunded_at = ?, refund_tx_hash = ?
            WHERE id = ? AND status = 'disputed'`,
        ).bind(ts, refundTx, String(order.id))
      : env.DB.prepare(
          "UPDATE marketplace_orders SET status = 'paid_hold' WHERE id = ? AND status = 'disputed'",
        ).bind(String(order.id)),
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
    note: outcome === "refund"
      ? "Refund recorded with split accounting reversed (fee not taken). On-chain refund executes via escrow; private-payment refunds return to the helper as payer of record and need manual rescue/re-shield."
      : "Dispute rejected; payout hold resumes until the dispute deadline, then release can be recorded.",
  };
}

/** Operator records escrow release after the dispute window closes. */
export async function releaseMarketplaceOrder(
  env: Env, orderId: string, input: Record<string, unknown>,
) {
  const row = await orderRow(env, orderId);
  if (!row) throw new OwnerzError("order_not_found", "Marketplace order not found", 404);
  if (String(row.status) === "released") {
    return { order_id: orderId, status: "released", already_released: true };
  }
  if (String(row.status) !== "paid_hold") {
    throw new OwnerzError("order_not_releasable", `This order is ${String(row.status)}`, 409);
  }
  if (row.dispute_deadline && now() <= Number(row.dispute_deadline)
      && input.buyer_confirmed !== true) {
    throw new OwnerzError("dispute_window_open",
      "Payout stays held until the dispute deadline unless the buyer confirmed delivery", 409);
  }
  const txHash = typeof input.release_tx_hash === "string"
    && /^0x[0-9a-fA-F]{1,64}$/.test(input.release_tx_hash) ? input.release_tx_hash : null;
  const updated = await env.DB.prepare(
    `UPDATE marketplace_orders SET status = 'released', released_at = ?, release_tx_hash = ?
      WHERE id = ? AND status = 'paid_hold'`,
  ).bind(now(), txHash, orderId).run();
  return {
    order_id: orderId,
    status: updated.meta.changes ? "released" : String(row.status),
    split: orderView(row, "").split,
    note: "Release recorded against the order split snapshot (97.9% seller / 2.1% Ownerz accounting; on-chain split executes via CheckoutV3 when wired).",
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
