import {
  decryptResult, encryptResult, fromBase64, randomToken, sha256Hex, sha512Hex,
  timingSafeEqual, toBase64, tokenHashCandidates, tokenHashHex,
} from "./crypto";
import {
  assetSelectorHtml, createPaymentLink, createPaymentLinkIntent, getPublicPaymentLink, modeAllowed, quotePaymentLinkAsset,
  normalizePaymentLinkMode, pageShell, parseDecimalToAtomic, parseUsdAmountToCents,
  PAYMENT_LINK_MAX_ACTIVE, PAYMENT_LINK_MAX_REFERENCE_CENTS, PRIVATE_PAY_JS, qrSvg,
  paymentIntentClaimToken, releasePaymentLinkIntent, verifyPaymentLink,
} from "./payment-links";
import { normalizeStarknetAddressOrNull, normalizeTopupCurrency } from "./payments";
import { normalizeAcceptedAssets, storedAcceptedAssets, type AcceptedAsset } from "./accepted-assets";
import { DOWNLOAD_CLIENT_JS } from "./download-client";
import { paymentSigningHtml } from "./ux-p0";
import { OwnerzError, type AuthContext, type Env } from "./types";
import { availableCredits, debitCredits, refundCredits } from "./core";
import { assertRailEnabled } from "./ops-guard";
import { assertObjectNetwork, assertSameObjectNetwork, authNetwork, creationNetwork, objectNetwork } from "./network";

/**
 * Paid file unlock (Starknet Sepolia and mainnet; each listing binds
 * the network it was created on and can only be paid on that network).
 *
 * Honest design: this is NOT end-to-end encrypted against Ownerz. The
 * seller's client encrypts the file (AES-256-GCM chunks, filename/type
 * metadata included) with a random file key, so plaintext never
 * uploads. But somebody must release the key after payment while the
 * seller is offline, so Ownerz escrows the file key wrapped by the
 * server master key. Ownerz can technically unwrap it; the guarantee
 * is procedural, not cryptographic: the key and ciphertext are only
 * released to the buyer after the linked payment verifies on-chain,
 * and the payout goes to the seller address via the checkout escrow.
 * No Ownerz credits are issued to anyone for the sale; the seller only
 * pays a small storage listing fee in credits, quoted before charging.
 *
 * Buyer binding: creating the payment intent issues a one-time claim
 * token (only its SHA-512 hash is stored). The buyer browser keeps it
 * in sessionStorage; presenting it after verified payment releases the
 * download. This works for private STRK20 payments too, where the
 * payer address is hidden by design. Losing the claim token after a
 * private payment means the download cannot be re-issued automatically.
 */

export const PAID_FILE_UNLOCK = {
  maxFileBytes: 5 * 1024 * 1024,
  chunkBytes: 256 * 1024,
  maxChunks: 20,
  maxCiphertextChunkChars: 360_000,
  ttlOptions: [86_400, 604_800, 2_592_000] as const,
  downloadWindowAfterPaidSeconds: 7 * 86_400,
  // CFO P0 caps: listed visibility is a paid premium, stored listing
  // ciphertext is globally bounded (D1 holds base64 chunks, so this
  // stays far below the D1 ceiling), and legacy single-buyer downloads
  // are capped instead of effectively unlimited.
  listedPremiumCreditsPerDay: 2,
  extensionDayOptions: [1, 7, 30] as const,
  maxExtensionHorizonSeconds: 90 * 86_400,
  maxGlobalStoredCiphertextBytes: 512 * 1024 * 1024,
  maxBuyerDownloads: 100,
  // Optional password gate: client-side PBKDF2-HMAC-SHA-512 derivation,
  // server stores only SHA-512(derived key) as verifier. PQC-ready by
  // layer: SHA-512 and AES-256-GCM are PQ-resistant; no password or
  // derived key is stored server-side.
  passwordIterationsDefault: 310_000,
  passwordIterationsMin: 100_000,
  passwordIterationsMax: 1_000_000,
} as const;

const now = () => Math.floor(Date.now() / 1000);
const id = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;
const CRYPTO_NOTE =
  "File encrypted in the seller's browser (AES-256-GCM chunks, filename included); plaintext never uploads. Ownerz escrows the file key wrapped by its master key and releases it only after verified payment: key escrow, not end-to-end encryption against Ownerz.";

export function paidFileUnlockExtensionCredits(sizeBytes: number, days: number, visibility?: unknown): number {
  if (!Number.isInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > PAID_FILE_UNLOCK.maxFileBytes) {
    throw new OwnerzError("invalid_input", `File size must be 1-${PAID_FILE_UNLOCK.maxFileBytes} bytes`);
  }
  if (!(PAID_FILE_UNLOCK.extensionDayOptions as readonly number[]).includes(days)) {
    throw new OwnerzError("invalid_input", "days must be 1, 7, or 30");
  }
  // Extension pays only the added size x time (plus listed premium);
  // the 2-credit creation base is not charged again.
  return Math.ceil(sizeBytes / (1024 * 1024)) * days
    + (visibility === "listed" ? PAID_FILE_UNLOCK.listedPremiumCreditsPerDay * days : 0);
}

/** Transparent listing reputation: age, completed sales, disputes.
 * Age is measured from the original listed_at and extensions never
 * move it, so paid time cannot manufacture or reset reputation. */
export function listingAgeReputation(input: {
  listedAt?: unknown; createdAt?: unknown; salesCount?: unknown;
  disputeCount?: unknown; disputeStatus?: unknown;
}, nowSeconds = now()) {
  const listedAtRaw = Number(input.listedAt ?? input.createdAt ?? nowSeconds);
  const listedAt = Number.isFinite(listedAtRaw) && listedAtRaw > 0
    ? Math.min(Math.floor(listedAtRaw), nowSeconds) : nowSeconds;
  const ageSeconds = Math.max(0, nowSeconds - listedAt);
  const ageDays = Math.floor(ageSeconds / 86_400);
  const sales = Math.max(0, Math.floor(Number(input.salesCount ?? 0)) || 0);
  const disputes = Math.max(0, Math.floor(Number(input.disputeCount ?? 0)) || 0)
    + (["reported", "blocked"].includes(String(input.disputeStatus ?? "")) ? 1 : 0);
  const agePoints = Math.min(40, Math.floor(ageDays / 7) * 5);
  const salesPoints = Math.min(40, sales * 8);
  const disputePenalty = Math.min(60, disputes * 20);
  const score = Math.max(0, Math.min(100, 20 + agePoints + salesPoints - disputePenalty));
  const badge = ageDays >= 90 ? "Veteran listing"
    : ageDays >= 30 ? "Established listing"
    : ageDays >= 7 ? "Seasoned listing" : "New listing";
  return {
    listed_at: listedAt, listed_since: new Date(listedAt * 1000).toISOString(),
    age_days: ageDays, age_badge: badge, sales_count: sales,
    dispute_count: disputes, reputation_score: score,
    reputation_formula: "20 + age up to 40 + sales up to 40 - 20/dispute (0-100)",
  };
}

export function paidFileUnlockCredits(sizeBytes: number, ttlSeconds: number, visibility?: unknown): number {
  if (!Number.isInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > PAID_FILE_UNLOCK.maxFileBytes) {
    throw new OwnerzError("invalid_input", `File size must be 1-${PAID_FILE_UNLOCK.maxFileBytes} bytes`);
  }
  if (!(PAID_FILE_UNLOCK.ttlOptions as readonly number[]).includes(ttlSeconds)) {
    throw new OwnerzError("invalid_expiry", "expires_in_seconds must be 86400, 604800, or 2592000 (1, 7, or 30 days)");
  }
  const days = ttlSeconds / 86_400;
  const listedPremium = visibility === "listed"
    ? PAID_FILE_UNLOCK.listedPremiumCreditsPerDay * days : 0;
  return 2 + Math.ceil(sizeBytes / (1024 * 1024)) * days + listedPremium;
}

/** Honest commission copy: the legacy single-buyer checkout (both
 * networks, incl. mainnet) pays the seller 100% via escrow; the 2.1%
 * split exists only on Sepolia CheckoutV3 marketplace orders. */
export const COMMISSION_NOTE =
  "No Ownerz commission on this checkout: the seller receives 100% via escrow (operator release). The 2.1% split applies only to Sepolia CheckoutV3 marketplace orders, never to legacy or mainnet unlocks.";

/**
 * Strict canonical base64 (standard or URL-safe, never mixed).
 * The lenient decoder alone accepts whitespace, embedded padding, and
 * non-zero trailing bits, and a raw stored salt was later interpolated
 * into the unlock page script. Every seller/buyer supplied encoding is
 * therefore length-bounded before decoding, decoded, and re-encoded;
 * only the canonical standard form is stored or compared. Anything
 * else fails closed before any charge.
 */
function strictBase64(
  value: unknown, minBytes: number, maxBytes: number,
): { bytes: Uint8Array; canonical: string } | null {
  if (typeof value !== "string" || value.length === 0) return null;
  if (value.length > Math.ceil(maxBytes / 3) * 4) return null;
  if (/[+/]/.test(value) && /[-_]/.test(value)) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value) && !/^[A-Za-z0-9_-]+={0,2}$/.test(value)) return null;
  if (value.length % 4 === 1) return null;
  if (value.includes("=") && value.length % 4 !== 0) return null;
  let bytes: Uint8Array;
  try { bytes = fromBase64(value); } catch { return null; }
  if (bytes.length < minBytes || bytes.length > maxBytes) return null;
  const canonical = toBase64(bytes);
  const normalize = (text: string) => text.replaceAll("-", "+").replaceAll("_", "/").replace(/=+$/, "");
  if (normalize(value) !== normalize(canonical)) return null;
  return { bytes, canonical };
}

/** Numeric input without boolean/object coercion surprises. */
function numericInput(value: unknown): number {
  return typeof value === "number" || typeof value === "string" ? Number(value) : Number.NaN;
}

/** Bounded string field: wrong type or oversized raw input fails closed. */
function boundedText(value: unknown, maxRawChars: number, field: string): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" || value.length > maxRawChars) {
    throw new OwnerzError("invalid_input", `${field} must be a string of at most ${maxRawChars} characters`);
  }
  return value;
}


interface PasswordGate { salt: string; verifier: string; iterations: number }

function parsePasswordGate(input: Record<string, unknown>): PasswordGate | null {
  if (input.password_salt === undefined && input.password_verifier === undefined
      && input.password_iterations === undefined) return null;
  const salt = strictBase64(input.password_salt, 16, 32);
  const verifier = typeof input.password_verifier === "string"
    ? input.password_verifier.toLowerCase() : "";
  const iterations = numericInput(
    input.password_iterations ?? PAID_FILE_UNLOCK.passwordIterationsDefault);
  if (!salt || !/^[a-f0-9]{128}$/.test(verifier)
      || !Number.isInteger(iterations)
      || iterations < PAID_FILE_UNLOCK.passwordIterationsMin
      || iterations > PAID_FILE_UNLOCK.passwordIterationsMax) {
    throw new OwnerzError("invalid_input",
      "Password protection needs password_salt (canonical base64, 16-32 bytes), password_verifier (SHA-512 hex of the PBKDF2-HMAC-SHA-512 derived key), and password_iterations "
      + `${PAID_FILE_UNLOCK.passwordIterationsMin}-${PAID_FILE_UNLOCK.passwordIterationsMax}. Derive locally; never send the password.`);
  }
  // Only the canonical salt is stored, so the unlock page script and
  // buyer derivation never see seller-supplied raw text.
  return { salt: salt.canonical, verifier, iterations };
}

function passwordGateOf(row: Record<string, unknown>): PasswordGate | null {
  if (!row.password_verifier) return null;
  const salt = strictBase64(row.password_salt, 16, 32);
  const verifier = typeof row.password_verifier === "string"
    ? row.password_verifier.toLowerCase() : "";
  const iterations = numericInput(
    row.password_iterations ?? PAID_FILE_UNLOCK.passwordIterationsDefault);
  if (!salt || !/^[a-f0-9]{128}$/.test(verifier)
      || !Number.isInteger(iterations)
      || iterations < PAID_FILE_UNLOCK.passwordIterationsMin
      || iterations > PAID_FILE_UNLOCK.passwordIterationsMax) {
    // A stored gate that no longer parses must fail closed, never
    // silently downgrade to "no password".
    throw new OwnerzError("invalid_state",
      "This file unlock's password gate is misconfigured; the seller must recreate the listing.", 409);
  }
  return { salt: salt.canonical, verifier, iterations };
}

/**
 * Gate payment/download on the optional password. The buyer client
 * re-derives the key locally (PBKDF2-HMAC-SHA-512, stored salt and
 * iterations) and sends it as password_proof over TLS; the server only
 * hashes it and compares with the stored verifier. Attempts ride the
 * payment_link_per_ip rate limit on the intent/download routes.
 */
async function requirePasswordProof(row: Record<string, unknown>, input: Record<string, unknown>) {
  const gate = passwordGateOf(row);
  if (!gate) return;
  if (input.password_proof === undefined || input.password_proof === null
      || input.password_proof === "") {
    throw new OwnerzError("password_required",
      "This file unlock is password-protected. Enter the password the seller shared with you (through a different channel than this link) to pay and download.", 403);
  }
  const proof = strictBase64(input.password_proof, 32, 32);
  // Hash and compare even for malformed proofs so the failure path
  // does not short-circuit before the constant-time comparison.
  const proofHash = await sha512Hex(proof?.bytes ?? new Uint8Array(32));
  if (!proof || !timingSafeEqual(proofHash, gate.verifier)) {
    throw new OwnerzError("password_incorrect",
      "Incorrect password for this file unlock. Check the password the seller shared with you and try again; no payment was started.", 403);
  }
}

async function charge(env: Env, auth: AuthContext, credits: number, reference: string, ts: number, kind = "paid_file_unlock") {
  if (!Number.isInteger(credits) || credits <= 0) {
    throw new OwnerzError("invalid_input", "Listing fee must be a positive integer number of credits");
  }
  await debitCredits(env, auth.accountId, authNetwork(auth), credits, {
    apiKeyId: auth.apiKeyId,
    timestamp: ts,
    ledger: { kind, reference, timestamp: ts },
    insufficientMessage: "Insufficient Ownerz credits for the storage listing fee",
  });
}

async function refund(env: Env, auth: AuthContext, credits: number, reference: string, ts: number, kind = "paid_file_unlock_refund") {
  // Guards keep a replayed or raced refund from driving spent counters
  // negative; the ledger row still records the attempted reversal.
  await refundCredits(env, auth.accountId, authNetwork(auth), credits, {
    apiKeyId: auth.apiKeyId,
    guardSpent: true,
    ledger: { kind, reference, timestamp: ts },
  });
}

async function balanceOf(env: Env, auth: AuthContext): Promise<number | null> {
  return availableCredits(env, auth);
}

async function getUnlockRow(env: Env, unlockId: string) {
  if (!/^unlock_[a-f0-9]{32}$/.test(unlockId)) return null;
  return env.DB.prepare(
    `SELECT u.*, l.status AS link_status, l.paid_at AS link_paid_at, l.allowed_modes,
            l.currency, l.accepted_assets, l.credits AS link_credits, l.amount_atomic, l.beneficiary_address,
            l.paid_intent_id, l.active_intent_id, l.active_intent_expires_at,
            l.network AS link_network
       FROM paid_file_unlocks u JOIN payment_links l ON l.id = u.payment_link_id
      WHERE u.id = ?`,
  ).bind(unlockId).first<Record<string, unknown>>();
}

/** Slice 0.7: unlock and its payment link must share one enabled
 *  network; a credential acting on it must match that network. */
function assertUnlockNetwork(row: Record<string, unknown>, auth?: AuthContext | null) {
  const network = assertObjectNetwork(row, auth);
  if (row.link_network !== undefined) {
    assertSameObjectNetwork(row, { network: row.link_network });
  }
  return network;
}

function unlockStatus(row: Record<string, unknown>): string {
  if (row.link_status === "paid") return "paid";
  if (Number(row.expires_at) <= now()) return "expired";
  return "active";
}

async function publicView(env: Env, row: Record<string, unknown>, origin: string) {
  const link = await getPublicPaymentLink(env, String(row.payment_link_id), origin);
  return {
    unlock_id: String(row.id),
    url: `${origin}/unlock/${String(row.id)}`,
    title: String(row.title),
    description: row.description ? String(row.description) : null,
    plaintext_size: Number(row.plaintext_size),
    chunk_count: Number(row.chunk_count),
    amount_display: link.amount_display,
    currency: link.currency,
    accepted_assets: link.accepted_assets,
    price_usd: link.price_usd,
    accepted_assets_note: link.accepted_assets_note,
    allowed_modes: link.allowed_modes,
    status: unlockStatus(row),
    recipient: link.recipient,
    expires_at: Number(row.expires_at),
    created_at: Number(row.created_at),
    ...listingAgeReputation({ listedAt: row.listed_at, createdAt: row.created_at, salesCount: row.sales_count, disputeCount: row.dispute_count, disputeStatus: row.dispute_status }),
    paid_at: row.link_paid_at ? Number(row.link_paid_at) : null,
    downloads: Number(row.downloads ?? 0),
    password_protected: Boolean(row.password_verifier), sale_mode: row.sale_mode ?? "sale", visibility: row.visibility ?? "unlisted", preview_text: row.preview_text ?? null, license_terms: row.license_terms ?? null, file_sha256: row.file_sha256 ?? null, commission_percent: 0, commission_note: COMMISSION_NOTE, dispute_status: row.dispute_status ?? "none", dispute_until: row.dispute_until ?? null,
    // Canonical salt only; a malformed stored salt is never reflected
    // into the page or API response.
    password_salt: row.password_verifier
      ? strictBase64(row.password_salt, 16, 32)?.canonical ?? null : null,
    password_iterations: row.password_verifier
      ? numericInput(row.password_iterations ?? PAID_FILE_UNLOCK.passwordIterationsDefault) : null,
    network: objectNetwork(row) === "starknet-mainnet"
      ? "Starknet mainnet" : "Starknet Sepolia testnet",
    network_id: objectNetwork(row),
    mainnet_enabled: true,
    marginal_cost: "storage",
    crypto: CRYPTO_NOTE,
    escrow_note: link.escrow_note,
  };
}

export async function quotePaidFileUnlock(input: Record<string, unknown>) {
  // No silent flooring: a fractional or non-numeric size is invalid
  // input, not a smaller file than the seller declared.
  const size = numericInput(input.plaintext_size);
  const ttl = numericInput(input.expires_in_seconds ?? 604_800);
  const visibility = ["listed", "unlisted", "private"].includes(String(input.visibility))
    ? String(input.visibility) : "unlisted";
  const credits = paidFileUnlockCredits(size, ttl, visibility);
  return {
    plaintext_size: size, expires_in_seconds: ttl, visibility,
    chunk_bytes: PAID_FILE_UNLOCK.chunkBytes,
    chunk_count: Math.ceil(size / PAID_FILE_UNLOCK.chunkBytes),
    storage_credits: credits, usd_reference: credits / 100,
    marginal_cost: "storage", networks: ["starknet-sepolia", "starknet-mainnet"],
    testnet_cap: "File up to 5 MB, listing up to 30 days, on Sepolia testnet or mainnet. Mainnet caps: USD 10 per intent, USD 20 per account per day, USD 200 global per day; private STRK20 on mainnet is open once the escrow owner has authorized the helper on-chain (set_helper).",
    pricing: "Seller storage listing fee: 2 credits base + 1 per started MiB per day listed, plus a listed-visibility premium of 2 credits per day. The fee includes retention through the 7-day post-payment download window. No Ownerz commission on this checkout (seller receives 100% via escrow); the 2.1% split applies only to Sepolia CheckoutV3 marketplace orders. The sale price itself is paid by the buyer to the seller address via escrow; no credits are issued for the sale.",
    commission_percent: 0, commission_note: COMMISSION_NOTE,
    max_buyer_downloads: PAID_FILE_UNLOCK.maxBuyerDownloads,
    crypto: CRYPTO_NOTE,
  };
}

/**
 * Validate the sale amount exactly as createPaymentLink will, before
 * the listing fee is charged. Previously an invalid amount, currency,
 * or scope was only discovered after charging, relying on the refund
 * path. The STRK reference-value cap still needs a live rate inside
 * createPaymentLink; everything deterministic is settled here, plus a
 * hard atomic bound no valid rate can bring under the USD cap.
 * Returns the normalized amount identity for the idempotency hash.
 */
function validateSaleAmount(input: Record<string, unknown>): { currency: string; acceptedAssets: AcceptedAsset[]; amountKey: string } {
  let currency: string;
  try { currency = normalizeTopupCurrency(input.currency ?? "USDC"); }
  catch { throw new OwnerzError("invalid_currency", "currency must be USDC or STRK"); }
  const acceptedAssets = normalizeAcceptedAssets(input.accepted_assets, currency);
  if (input.amount_token !== undefined && acceptedAssets.length > 1) {
    throw new OwnerzError("invalid_assets",
      "A fixed amount_token listing accepts one asset; use amount_usd to accept USDC and STRK");
  }
  if (!acceptedAssets.includes(currency as AcceptedAsset)) currency = acceptedAssets[0];
  for (const field of ["amount_usd", "amount_token"] as const) {
    const value = input[field];
    if (value !== undefined && typeof value !== "number"
        && !(typeof value === "string" && value.length <= 40)) {
      throw new OwnerzError("invalid_amount", `${field} must be a positive decimal amount`);
    }
  }
  if (input.amount_token !== undefined && input.amount_usd !== undefined) {
    throw new OwnerzError("invalid_amount", "Send amount_usd or amount_token, not both");
  }
  if (input.amount_token !== undefined) {
    const decimals = currency === "STRK" ? 18 : 6;
    const atomic = parseDecimalToAtomic(input.amount_token, decimals, "amount_token");
    if (currency === "USDC") {
      const referenceCents = Number((atomic + 9_999n) / 10_000n);
      if (referenceCents > PAYMENT_LINK_MAX_REFERENCE_CENTS) {
        throw new OwnerzError("invalid_amount",
          `Amount must be at most USD ${PAYMENT_LINK_MAX_REFERENCE_CENTS / 100} reference value`);
      }
    } else if (atomic > 100_000n * 10n ** 18n) {
      // At the minimum quotable STRK rate this already exceeds the
      // USD reference cap; no rate lookup can make it valid.
      throw new OwnerzError("invalid_amount",
        `Amount must be at most USD ${PAYMENT_LINK_MAX_REFERENCE_CENTS / 100} reference value`);
    }
    return { currency, acceptedAssets, amountKey: `token:${atomic.toString()}` };
  }
  return { currency, acceptedAssets, amountKey: `usd_cents:${parseUsdAmountToCents(input.amount_usd)}` };
}

export async function createPaidFileUnlock(
  env: Env, auth: AuthContext, input: Record<string, unknown>, origin: string,
) {
  // createPaymentLink requires topup:create; mirror it here so a
  // tools:run-only key is refused before the listing fee, not after.
  if (!auth.scopes.includes("topup:create")) {
    throw new OwnerzError("forbidden", "API key cannot create paid file unlocks (topup:create scope required)", 403);
  }
  const network = creationNetwork(auth);
  await assertRailEnabled(env, "paid_file_unlock", network, { accountId: auth.accountId });
  if (!normalizeStarknetAddressOrNull(auth.walletAddress)) {
    throw new OwnerzError("wallet_required", "A verified Starknet wallet account is required to sell a file unlock; the payout goes to that address", 403);
  }
  const title = boundedText(input.title, 1_000, "title").trim().slice(0, 80);
  if (!title) throw new OwnerzError("invalid_input", "title is required (public listing title, not the filename)");
  const description = boundedText(input.description, 5_000, "description").trim().slice(0, 500) || null;
  const size = numericInput(input.plaintext_size);
  const ttl = numericInput(input.expires_in_seconds ?? 604_800);
  paidFileUnlockCredits(size, ttl); // validates size + ttl before any charge
  const mode = normalizePaymentLinkMode(input.mode);
  const { currency, acceptedAssets, amountKey } = validateSaleAmount(input);
  const passwordGate = parsePasswordGate(input);
  const saleMode = input.sale_mode === "transfer" ? "transfer" : "sale";
  const visibility = ["listed","unlisted","private"].includes(String(input.visibility)) ? String(input.visibility) : (passwordGate ? "private" : "unlisted");
  const credits = paidFileUnlockCredits(size, ttl, visibility);
  if (visibility === "private" && !passwordGate) throw new OwnerzError("invalid_input", "Private listings require a password gate");
  const previewText = boundedText(input.preview_text, 2000, "preview_text").trim().slice(0,500) || null;
  const licenseTerms = boundedText(input.license_terms, 4000, "license_terms").trim().slice(0,1000) || null;
  const fileSha256 = typeof input.file_sha256 === "string" && /^[a-f0-9]{64}$/i.test(input.file_sha256) ? input.file_sha256.toLowerCase() : null;
  if (input.file_sha256 && !fileSha256) throw new OwnerzError("invalid_input", "file_sha256 must be 64 hex characters");
  // AES-GCM: ciphertext is plaintext + 16-byte tag; IVs are exactly the
  // 12 bytes the seller client generates. Exact decoded lengths, not
  // character-count approximations.
  const metadata = strictBase64(input.metadata_ciphertext, 17, 3_000);
  const metadataIvParsed = strictBase64(input.metadata_iv, 12, 12);
  if (!metadata || !metadataIvParsed) {
    throw new OwnerzError("invalid_input", "metadata_ciphertext/metadata_iv must be canonical base64 (12-byte IV); filename and type are never accepted in plaintext");
  }
  const metadataCiphertext = metadata.canonical;
  const metadataIv = metadataIvParsed.canonical;
  const fileKeyParsed = strictBase64(input.file_key_base64, 32, 32);
  if (!fileKeyParsed) {
    throw new OwnerzError("invalid_input", "file_key_base64 must be the canonical base64 32-byte AES-256 file key generated by the seller client; Ownerz stores it only wrapped by the server master key");
  }
  const fileKey = fileKeyParsed.canonical;
  const chunks = Array.isArray(input.chunks) ? input.chunks as unknown[] : [];
  const expectedChunks = Math.ceil(size / PAID_FILE_UNLOCK.chunkBytes);
  if (chunks.length !== expectedChunks || chunks.length > PAID_FILE_UNLOCK.maxChunks) {
    throw new OwnerzError("invalid_input", `chunks must contain exactly ${expectedChunks} encrypted chunks of up to ${PAID_FILE_UNLOCK.chunkBytes} plaintext bytes`);
  }
  let plaintextBytes = 0;
  const cleanChunks = chunks.map((chunk) => {
    const entry = chunk && typeof chunk === "object" ? chunk as Record<string, unknown> : {};
    const ciphertext = strictBase64(entry.ciphertext, 17, PAID_FILE_UNLOCK.chunkBytes + 16);
    const iv = strictBase64(entry.iv, 12, 12);
    if (!ciphertext || !iv) {
      throw new OwnerzError("invalid_input", "Each file chunk must be canonical base64 AES-GCM ciphertext with a 12-byte base64 IV");
    }
    plaintextBytes += ciphertext.bytes.length - 16;
    return { ciphertext: ciphertext.canonical, iv: iv.canonical };
  });
  if (plaintextBytes !== size) {
    throw new OwnerzError("invalid_input", "Encrypted chunk sizes do not match plaintext_size");
  }
  const ciphertextBytes = size + cleanChunks.length * 16;
  if (input.idempotency_key !== undefined && input.idempotency_key !== null
      && input.idempotency_key !== ""
      && (typeof input.idempotency_key !== "string" || input.idempotency_key.length > 128)) {
    // Never truncate: two keys differing past 128 chars must not collide.
    throw new OwnerzError("invalid_input", "idempotency_key must be a string of at most 128 characters");
  }
  const idempotencyKey = typeof input.idempotency_key === "string" && input.idempotency_key
    ? input.idempotency_key : null;
  // Idempotency hash v2 (SHA-512): every field that changes the stored
  // listing is covered, including IVs and the full password gate, with
  // the amount normalized so "5" and "5.00" replay instead of conflict.
  const hashBase = {
    title, description, size, ttl, mode, currency, amount: amountKey,
    metadataCiphertext, metadataIv,
    passwordGate: passwordGate
      ? { salt: passwordGate.salt, verifier: passwordGate.verifier, iterations: passwordGate.iterations }
      : null,
    fileKeyHash: await sha512Hex(fileKeyParsed.bytes),
    chunks: await Promise.all(cleanChunks.map(async (c) => ({
      ciphertext: await sha512Hex(c.ciphertext), iv: c.iv,
    }))),
  };
  // v3 binds visibility/sale_mode (listed premium): replaying a key
  // with different visibility conflicts instead of silently returning
  // the cheaper listing. v2 rows still replay on identical input.
  // v5 binds every remaining stored listing field (preview, license
  // terms, file hash): replaying a key with different stored fields
  // conflicts instead of silently returning the old listing.
  const inputHash = await sha512Hex(JSON.stringify({
    v: 5, ...hashBase, saleMode, visibility, acceptedAssets,
    previewText, licenseTerms, fileSha256 }));
  const v4InputHash = await sha512Hex(JSON.stringify({ v: 4, ...hashBase, saleMode, visibility, acceptedAssets }));
  const v3InputHash = await sha512Hex(JSON.stringify({ v: 3, ...hashBase, saleMode, visibility }));
  const v2InputHash = await sha512Hex(JSON.stringify({ v: 2, ...hashBase }));
  // Legacy v1 hash, accepted only when matching a pre-v2 stored row so
  // an in-flight replay still resolves instead of conflicting. New
  // rows always store v2.
  const legacyInputHash = await sha256Hex(JSON.stringify({
    title, description, size, ttl, mode,
    amount_usd: input.amount_usd ?? null, amount_token: input.amount_token ?? null,
    currency: input.currency ?? "USDC",
    metadataCiphertext: typeof input.metadata_ciphertext === "string" ? input.metadata_ciphertext : "",
    passwordVerifier: passwordGate?.verifier ?? null,
    fileKeyHash: await sha256Hex(fileKeyParsed.bytes),
    chunks: await Promise.all(chunks.map((chunk) => sha256Hex(
      String((chunk as Record<string, unknown>)?.ciphertext ?? "")))),
  }));
  const hashMatches = (stored: unknown) => {
    const value = String(stored ?? "");
    const current = timingSafeEqual(value, inputHash);
    // Older hashes did not bind preview/license/file-hash (v4) or
    // visibility/sale-mode/assets (v3 and earlier): accept them only
    // when the unbound fields are at their defaults, so a replay
    // that changes a stored field still conflicts.
    const unboundDefaults = previewText === null && licenseTerms === null && fileSha256 === null;
    const v4 = unboundDefaults && timingSafeEqual(value, v4InputHash);
    const v3 = unboundDefaults && acceptedAssets.length === 1 && timingSafeEqual(value, v3InputHash);
    const v2 = unboundDefaults && timingSafeEqual(value, v2InputHash);
    const legacy = unboundDefaults && timingSafeEqual(value, legacyInputHash);
    return current || v4 || v3 || v2 || legacy;
  };
  const existingReplay = async () => {
    if (!idempotencyKey) return null;
    const existing = await env.DB.prepare(
      "SELECT id, input_hash FROM paid_file_unlocks WHERE seller_account_id = ? AND idempotency_key = ?",
    ).bind(auth.accountId, idempotencyKey).first<Record<string, unknown>>();
    if (!existing) return null;
    if (!hashMatches(existing.input_hash)) {
      throw new OwnerzError("idempotency_conflict", "Idempotency key was already used with different input", 409);
    }
    return existing;
  };
  const replay = await existingReplay();
  if (replay) {
    const row = await getUnlockRow(env, String(replay.id));
    if (row) assertUnlockNetwork(row, auth);
    return { ...(await publicView(env, row!, origin)), already_created: true, credits_charged: 0,
      balance_credits: await balanceOf(env, auth) };
  }
  // Active-link cap and key wrapping also settle before charging.
  const active = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM payment_links WHERE creator_account_id = ? AND status = 'active' AND expires_at > ?",
  ).bind(auth.accountId, now()).first<Record<string, number>>();
  if (Number(active?.n ?? 0) >= PAYMENT_LINK_MAX_ACTIVE) {
    throw new OwnerzError("too_many_active_links", `At most ${PAYMENT_LINK_MAX_ACTIVE} active payment links per account`, 429);
  }
  const stored = await env.DB.prepare(
    "SELECT COALESCE(SUM(ciphertext_size), 0) AS bytes FROM paid_file_unlocks WHERE wrapped_key_ciphertext IS NOT NULL",
  ).bind().first<Record<string, number>>();
  if (Number(stored?.bytes ?? 0) + ciphertextBytes > PAID_FILE_UNLOCK.maxGlobalStoredCiphertextBytes) {
    throw new OwnerzError("listing_storage_cap_reached",
      "Global listing ciphertext storage cap reached; retry after expired listings are cleaned up. No credits were charged.", 429);
  }
  const wrapped = await encryptResult(env, { file_key_base64: fileKey });
  const ts = now();
  const unlockId = id("unlock");
  await charge(env, auth, credits, unlockId, ts);
  let paymentLinkId: string | null = null;
  try {
    const link = await createPaymentLink(env, auth, {
      amount_usd: input.amount_usd, amount_token: input.amount_token,
      currency, accepted_assets: acceptedAssets, mode, note: title, expires_in_seconds: ttl,
    }, origin) as Record<string, unknown>;
    paymentLinkId = String(link.payment_link_id);
    // Atomic global byte cap: the listing row only inserts while total
    // stored ciphertext stays under the cap; chunks insert only if the
    // listing row exists, so a raced cap rejection leaves no orphans.
    // commission_bps is 0 on this legacy checkout (seller gets 100%);
    // the 2.1% CheckoutV3 split is snapshotted per marketplace order.
    const batchResults = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO paid_file_unlocks
           (id, seller_account_id, payment_link_id, idempotency_key, input_hash, title, description,
            plaintext_size, ciphertext_size, chunk_count, metadata_ciphertext, metadata_iv,
            wrapped_key_ciphertext, wrapped_key_iv, credits_paid, created_at, expires_at,
            password_salt, password_verifier, password_iterations, network, sale_mode, visibility, preview_text, license_terms, file_sha256, commission_bps, listed_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?
          WHERE (SELECT COALESCE(SUM(ciphertext_size), 0) FROM paid_file_unlocks
                  WHERE wrapped_key_ciphertext IS NOT NULL) + ? <= ?`,
      ).bind(unlockId, auth.accountId, paymentLinkId, idempotencyKey, inputHash, title, description,
        size, ciphertextBytes, cleanChunks.length, metadataCiphertext, metadataIv,
        wrapped.ciphertext, wrapped.iv, credits, ts, ts + ttl,
        passwordGate?.salt ?? null, passwordGate?.verifier ?? null, passwordGate?.iterations ?? null, network, saleMode, visibility, previewText, licenseTerms, fileSha256,
        visibility === "listed" ? ts : null, ciphertextBytes, PAID_FILE_UNLOCK.maxGlobalStoredCiphertextBytes),
      ...cleanChunks.map((chunk, index) => env.DB.prepare(
        `INSERT INTO paid_file_unlock_chunks (unlock_id, chunk_index, ciphertext, iv, byte_size)
         SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM paid_file_unlocks WHERE id = ?)`,
      ).bind(unlockId, index, chunk.ciphertext, chunk.iv, chunk.ciphertext.length, unlockId)),
    ]);
    if (!batchResults[0]?.meta?.changes) {
      throw new OwnerzError("listing_storage_cap_reached",
        "Global listing ciphertext storage cap reached; retry after expired listings are cleaned up. Listing fee refunded.", 429);
    }
  } catch (error) {
    if (paymentLinkId) {
      await env.DB.prepare("DELETE FROM payment_links WHERE id = ?").bind(paymentLinkId).run().catch(() => undefined);
    }
    await refund(env, auth, credits, unlockId, ts);
    // Concurrent duplicate with the same idempotency key: the unique
    // index rejected our insert after the winner committed. Resolve
    // as a replay of the winner instead of an error, fee refunded.
    const winner = await existingReplay().catch(() => null);
    if (winner && String(winner.id) !== unlockId) {
      const row = await getUnlockRow(env, String(winner.id));
      if (row) {
        return { ...(await publicView(env, row, origin)), already_created: true, credits_charged: 0,
          balance_credits: await balanceOf(env, auth) };
      }
    }
    throw error;
  }
  const row = await getUnlockRow(env, unlockId);
  return {
    ...(await publicView(env, row!, origin)),
    qr_svg: qrSvg(`${origin}/unlock/${unlockId}`),
    credits_charged: credits, usd_reference: credits / 100,
    balance_credits: await balanceOf(env, auth),
    note: (passwordGate ? "Password-protected: share the unlock URL or QR through one channel and the password through another; only password holders can pay or download. " : "") + "Share the unlock URL or QR. The buyer pays public, private STRK20, or both as you allowed; after verified payment the key and ciphertext are released to that buyer only, and the payout is owed to your address from escrow (operator release, not automatic). No credits are issued for the sale.",
  };
}


function extensionDays(input: Record<string, unknown>): number {
  const days = numericInput(input.days ?? 7);
  if (!(PAID_FILE_UNLOCK.extensionDayOptions as readonly number[]).includes(days)) {
    throw new OwnerzError("invalid_input", "days must be 1, 7, or 30");
  }
  return days;
}

async function sellerUnlockRow(env: Env, auth: AuthContext, unlockId: string) {
  const row = await getUnlockRow(env, unlockId);
  if (!row || String(row.seller_account_id) !== auth.accountId) {
    throw new OwnerzError("unlock_not_found", "Paid file unlock not found", 404);
  }
  assertUnlockNetwork(row, auth);
  return row;
}

function extensionQuoteView(row: Record<string, unknown>, days: number, ts = now()) {
  const previousExpiresAt = Number(row.expires_at);
  const newExpiresAt = previousExpiresAt + days * 86_400;
  const credits = paidFileUnlockExtensionCredits(
    Number(row.plaintext_size), days, row.visibility);
  const extendable = previousExpiresAt > ts
    && String(row.link_status) === "active"
    && Boolean(row.wrapped_key_ciphertext)
    && newExpiresAt <= ts + PAID_FILE_UNLOCK.maxExtensionHorizonSeconds;
  return {
    unlock_id: String(row.id), days, credits,
    usd_reference: credits / 100,
    size_bytes: Number(row.plaintext_size),
    visibility: String(row.visibility ?? "unlisted"),
    pricing: "Added size x time: 1 credit per started MiB per day"
      + (row.visibility === "listed" ? " + 2 credits/day listed premium" : "")
      + "; no creation base fee.",
    previous_expires_at: previousExpiresAt,
    new_expires_at: newExpiresAt,
    max_expires_at: ts + PAID_FILE_UNLOCK.maxExtensionHorizonSeconds,
    extendable,
    reason: extendable ? null
      : previousExpiresAt <= ts ? "Listing already expired; create a new listing."
      : String(row.link_status) !== "active" ? `Listing is ${String(row.link_status)} and cannot be extended.`
      : !row.wrapped_key_ciphertext ? "Listing ciphertext was cleaned up; create a new listing."
      : "Extension would exceed the 90-day listing horizon cap.",
    ...listingAgeReputation({ listedAt: row.listed_at, createdAt: row.created_at,
      salesCount: row.sales_count, disputeCount: row.dispute_count,
      disputeStatus: row.dispute_status }, ts),
  };
}

export async function quotePaidFileUnlockExtension(
  env: Env, auth: AuthContext, unlockId: string, input: Record<string, unknown>,
) {
  const row = await sellerUnlockRow(env, auth, unlockId);
  return extensionQuoteView(row, extensionDays(input));
}

export async function extendPaidFileUnlock(
  env: Env, auth: AuthContext, unlockId: string,
  input: Record<string, unknown>, origin: string,
) {
  if (!auth.scopes.includes("topup:create")) {
    throw new OwnerzError("forbidden", "API key cannot extend paid file unlocks (topup:create scope required)", 403);
  }
  const days = extensionDays(input);
  if (typeof input.idempotency_key !== "string" || !input.idempotency_key
      || input.idempotency_key.length > 128) {
    throw new OwnerzError("invalid_input", "idempotency_key is required (string, at most 128 characters)");
  }
  const idempotencyKey = input.idempotency_key;
  const replay = await env.DB.prepare(
    "SELECT * FROM paid_file_unlock_extensions WHERE seller_account_id = ? AND idempotency_key = ?",
  ).bind(auth.accountId, idempotencyKey).first<Record<string, unknown>>();
  if (replay) {
    if (String(replay.unlock_id) !== unlockId || Number(replay.days) !== days) {
      throw new OwnerzError("idempotency_conflict", "Idempotency key was already used with different input", 409);
    }
    if (String(replay.status) === "completed") {
      const row = await sellerUnlockRow(env, auth, unlockId);
      return { ...(await publicView(env, row, origin)), extended: true,
        already_extended: true, extension_id: String(replay.id),
        days, credits_charged: 0,
        previous_expires_at: Number(replay.previous_expires_at),
        new_expires_at: Number(replay.new_expires_at),
        balance_credits: await balanceOf(env, auth) };
    }
    throw new OwnerzError("extension_in_progress",
      "This extension is already in progress or failed; retry with a new idempotency key if it did not complete.", 409);
  }
  const row = await sellerUnlockRow(env, auth, unlockId);
  await assertRailEnabled(env, "paid_file_unlock", assertUnlockNetwork(row, auth),
    { accountId: auth.accountId });
  const ts = now();
  const quote = extensionQuoteView(row, days, ts);
  if (!quote.extendable) {
    throw new OwnerzError("listing_not_extendable", String(quote.reason), 409);
  }
  const extensionId = id("ext");
  try {
    await env.DB.prepare(
      `INSERT INTO paid_file_unlock_extensions
         (id, unlock_id, seller_account_id, idempotency_key, days, credits,
          previous_expires_at, new_expires_at, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
    ).bind(extensionId, unlockId, auth.accountId, idempotencyKey, days,
      quote.credits, quote.previous_expires_at, quote.new_expires_at, ts).run();
  } catch {
    throw new OwnerzError("extension_in_progress",
      "This extension was already submitted; check the listing expiry before retrying.", 409);
  }
  try {
    await charge(env, auth, quote.credits, extensionId, ts, "paid_file_unlock_extend");
  } catch (error) {
    await env.DB.prepare(
      "UPDATE paid_file_unlock_extensions SET status = 'failed' WHERE id = ? AND status = 'pending'",
    ).bind(extensionId).run().catch(() => undefined);
    throw error;
  }
  // CAS on the exact expiry/status read before charging. Listing and
  // its template payment link move together; listed_at is untouched,
  // preserving original age/reputation. A lost race refunds exactly.
  const results = await env.DB.batch([
    env.DB.prepare(
      `UPDATE paid_file_unlocks
          SET expires_at = ?, credits_paid = credits_paid + ?
        WHERE id = ? AND seller_account_id = ? AND expires_at = ?
          AND expires_at > ? AND wrapped_key_ciphertext IS NOT NULL`,
    ).bind(quote.new_expires_at, quote.credits, unlockId, auth.accountId,
      quote.previous_expires_at, ts),
    env.DB.prepare(
      `UPDATE payment_links SET expires_at = ?
        WHERE id = ? AND status = 'active' AND expires_at = ?
          AND EXISTS (SELECT 1 FROM paid_file_unlocks
                       WHERE id = ? AND expires_at = ?)`,
    ).bind(quote.new_expires_at, String(row.payment_link_id),
      quote.previous_expires_at, unlockId, quote.new_expires_at),
    env.DB.prepare(
      `UPDATE paid_file_unlock_extensions
          SET status = 'completed', completed_at = ?
        WHERE id = ? AND status = 'pending'
          AND EXISTS (SELECT 1 FROM paid_file_unlocks
                       WHERE id = ? AND expires_at = ?)`,
    ).bind(ts, extensionId, unlockId, quote.new_expires_at),
  ]).catch(async (error) => {
    await refund(env, auth, quote.credits, extensionId, ts, "paid_file_unlock_extend_refund")
      .catch(() => undefined);
    await env.DB.prepare(
      "UPDATE paid_file_unlock_extensions SET status = 'failed' WHERE id = ? AND status = 'pending'",
    ).bind(extensionId).run().catch(() => undefined);
    throw error;
  });
  if (!results[0]?.meta?.changes || !results[1]?.meta?.changes
      || !results[2]?.meta?.changes) {
    // If the listing moved but a later guard failed, roll expiry back
    // only while it still equals our target, then refund.
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE paid_file_unlocks SET expires_at = ?, credits_paid = credits_paid - ? WHERE id = ? AND expires_at = ?",
      ).bind(quote.previous_expires_at, quote.credits, unlockId, quote.new_expires_at),
      env.DB.prepare(
        "UPDATE payment_links SET expires_at = ? WHERE id = ? AND expires_at = ?",
      ).bind(quote.previous_expires_at, String(row.payment_link_id), quote.new_expires_at),
      env.DB.prepare(
        "UPDATE paid_file_unlock_extensions SET status = 'failed' WHERE id = ? AND status = 'pending'",
      ).bind(extensionId),
    ]).catch(() => undefined);
    await refund(env, auth, quote.credits, extensionId, ts, "paid_file_unlock_extend_refund");
    throw new OwnerzError("extension_conflict",
      "Listing changed concurrently or expired; credits refunded, quote again and retry.", 409);
  }
  const fresh = await getUnlockRow(env, unlockId);
  return { ...(await publicView(env, fresh!, origin)), extended: true,
    already_extended: false, extension_id: extensionId, days,
    credits_charged: quote.credits, usd_reference: quote.credits / 100,
    previous_expires_at: quote.previous_expires_at,
    new_expires_at: quote.new_expires_at,
    balance_credits: await balanceOf(env, auth),
    note: "Extended; listed_at preserved." };
}

export async function listPaidFileUnlocks(env: Env, auth: AuthContext, origin: string) {
  const rows = await env.DB.prepare(
    "SELECT id FROM paid_file_unlocks WHERE seller_account_id = ? ORDER BY created_at DESC LIMIT 50",
  ).bind(auth.accountId).all<Record<string, unknown>>();
  const unlocks = [];
  for (const entry of rows.results) {
    const row = await getUnlockRow(env, String(entry.id));
    if (!row) continue;
    const view = await publicView(env, row, origin);
    // Paid-by is seller-only information (this list is the seller's own).
    let paidBy: string | null = null;
    if (view.status === "paid") {
      const intent = await env.DB.prepare(
        `SELECT i.payer_address, i.payment_mode FROM payment_links l
           JOIN payment_intents i ON i.id = l.paid_intent_id WHERE l.id = ?`,
      ).bind(String(row.payment_link_id)).first<Record<string, unknown>>().catch(() => null);
      const payer = intent?.payer_address ? String(intent.payer_address) : "";
      paidBy = intent?.payment_mode === "private"
        ? "private STRK20 payer (hidden)"
        : payer ? `${payer.slice(0, 10)}...${payer.slice(-4)}` : "paid (payer not recorded)";
    }
    const extension_options = PAID_FILE_UNLOCK.extensionDayOptions.map((days) => {
      const q = extensionQuoteView(row, days);
      return { days, credits: q.credits, new_expires_at: q.new_expires_at,
        extendable: q.extendable, reason: q.reason };
    });
    unlocks.push({ ...view, paid_by: paidBy, extension_options,
      extendable: extension_options.some((o) => o.extendable) });
  }
  return { paid_file_unlocks: unlocks, count: unlocks.length };
}

export async function getPublicPaidFileUnlock(env: Env, unlockId: string, origin: string) {
  const row = await getUnlockRow(env, unlockId);
  if (!row) throw new OwnerzError("unlock_not_found", "Paid file unlock not found", 404);
  return publicView(env, row, origin);
}

export async function quotePaidFileUnlockAsset(
  env: Env, unlockId: string, input: Record<string, unknown>,
) {
  const row = await getUnlockRow(env, unlockId);
  if (!row) throw new OwnerzError("unlock_not_found", "Paid file unlock not found", 404);
  if (unlockStatus(row) !== "active") {
    throw new OwnerzError("unlock_not_active", `This file unlock is ${unlockStatus(row)}`, 409);
  }
  await requirePasswordProof(row, input);
  const quote = await quotePaymentLinkAsset(env, String(row.payment_link_id), input);
  return { unlock_id: unlockId, ...quote };
}

export async function createPaidFileUnlockIntent(
  env: Env, unlockId: string, input: { payer_address?: unknown; mode?: unknown; password_proof?: unknown; asset?: unknown; payment_asset?: unknown; currency?: unknown;
    client_ip?: unknown; previous_intent_claim_token?: unknown },
) {
  const row = await getUnlockRow(env, unlockId);
  if (!row) throw new OwnerzError("unlock_not_found", "Paid file unlock not found", 404);
  await assertRailEnabled(env, "paid_file_unlock", assertUnlockNetwork(row));
  // Status and mode are public; settle them before spending a
  // password-proof attempt on a listing that cannot be paid anyway.
  const status = unlockStatus(row);
  if (status !== "active") throw new OwnerzError("unlock_not_active", `This file unlock is ${status}`, status === "expired" ? 410 : 409);
  const requested = typeof input.mode === "string" ? input.mode.trim().toLowerCase() : "";
  if (requested !== "public" && requested !== "private") {
    throw new OwnerzError("invalid_mode", "mode must be public or private");
  }
  if (!modeAllowed(normalizePaymentLinkMode(row.allowed_modes), requested)) {
    throw new OwnerzError("mode_not_allowed", `This file unlock only allows ${String(row.allowed_modes)} payment`, 403);
  }
  if (typeof input.payer_address !== "string" || input.payer_address.length > 128) {
    throw new OwnerzError("invalid_payer", "A valid Starknet payer address is required");
  }
  await requirePasswordProof(row, input as Record<string, unknown>);
  // A claim whose intent already submitted a transaction must never be
  // overwritten by a later buyer: that buyer would hold the claim
  // token for a file the first payer paid for. Download additionally
  // binds the claim to the paid intent (see downloadPaidFileUnlock).
  const previousClaimIntentId = row.claim_intent_id ? String(row.claim_intent_id) : null;
  if (previousClaimIntentId) {
    const previous = await env.DB.prepare(
      "SELECT status, tx_hash FROM payment_intents WHERE id = ? AND payment_link_id = ?",
    ).bind(previousClaimIntentId, String(row.payment_link_id)).first<Record<string, unknown>>()
      .catch(() => null);
    if (previous && (previous.tx_hash || previous.status === "credited")) {
      throw new OwnerzError("payment_in_progress",
        "A payment for this file unlock is already submitted. Verify it with the transaction hash; do not pay again.", 409);
    }
  }
  const intent = await createPaymentLinkIntent(env, String(row.payment_link_id), input) as Record<string, unknown>;
  const claimToken = randomToken(32);
  // Slot CAS: only replace the exact claim slot we read. If a racing
  // intent claimed it first, release our unpaid intent and fail
  // instead of silently stealing the other buyer's claim.
  const claimed = await env.DB.prepare(
    "UPDATE paid_file_unlocks SET claim_token_hash = ?, claim_intent_id = ? WHERE id = ? AND claim_intent_id IS ?",
  ).bind(await tokenHashHex(claimToken), String(intent.intent_id), unlockId, previousClaimIntentId).run();
  if (!claimed.meta.changes) {
    await releasePaymentLinkIntent(env, String(row.payment_link_id),
      { intent_id: intent.intent_id, payer_address: input.payer_address,
        intent_claim_token: intent.intent_claim_token }).catch(() => undefined);
    throw new OwnerzError("payment_in_progress",
      "Another payer already started paying this file unlock. Retry shortly; do not pay twice.", 409);
  }
  return {
    unlock_id: unlockId, ...intent,
    claim_token: claimToken,
    claim_note: "Keep this claim token in this browser: after verified payment it releases the decryption key and download to you. It is shown once and only its hash is stored. This also binds private STRK20 payments, where the payer address is hidden.",
  };
}


/** Release an unpaid unlock attempt (wallet rejection / insufficient
 * balance) so the buyer can retry immediately. See payment-links. */
export async function releasePaidFileUnlockIntent(
  env: Env, unlockId: string,
  input: { intent_id?: unknown; payer_address?: unknown;
    intent_claim_token?: unknown; claim_token?: unknown },
) {
  const row = await getUnlockRow(env, unlockId);
  if (!row) throw new OwnerzError("unlock_not_found", "Paid file unlock not found", 404);
  if (typeof input.intent_id !== "string" || input.intent_id.length > 128
      || typeof input.payer_address !== "string" || input.payer_address.length > 128) {
    throw new OwnerzError("intent_not_found", "Payment intent not found for this unlock and payer", 404);
  }
  // Accept the unlock claim token issued with this intent as proof
  // of ownership too: verify it against the stored hash bound to
  // this exact intent, then derive the payment-intent claim token
  // server-side. A stranger with only the payer address gets neither.
  let intentClaimToken = input.intent_claim_token;
  if (!intentClaimToken && typeof input.claim_token === "string"
      && String(row.claim_intent_id ?? "") === input.intent_id
      && typeof row.claim_token_hash === "string") {
    const [current, legacy] = await tokenHashCandidates(input.claim_token);
    const matches = Boolean(
      (timingSafeEqual(current, String(row.claim_token_hash)) ? 1 : 0)
      | (timingSafeEqual(legacy, String(row.claim_token_hash)) ? 1 : 0));
    if (matches) {
      intentClaimToken = await paymentIntentClaimToken(
        env, String(row.payment_link_id), String(input.intent_id),
        normalizeStarknetAddressOrNull(String(input.payer_address)) ?? "");
    }
  }
  const released = await releasePaymentLinkIntent(env, String(row.payment_link_id),
    { ...input, intent_claim_token: intentClaimToken });
  // Slot-clear guard: a released attempt must not leave a live claim
  // token behind, and a stale release must not clear a newer buyer's
  // claim. The CAS on claim_intent_id gives both.
  const cleared = await env.DB.prepare(
    "UPDATE paid_file_unlocks SET claim_token_hash = NULL, claim_intent_id = NULL WHERE id = ? AND claim_intent_id = ?",
  ).bind(unlockId, input.intent_id).run();
  return { unlock_id: unlockId, ...released, claim_cleared: Boolean(cleared.meta.changes) };
}

async function downloadPayload(env: Env, row: Record<string, unknown>, countBuyerDownload = true) {
  if (!row.wrapped_key_ciphertext || !row.wrapped_key_iv) {
    throw new OwnerzError("unlock_expired", "This file unlock expired and its ciphertext and wrapped key were deleted", 410);
  }
  const chunks = await env.DB.prepare(
    "SELECT chunk_index, ciphertext, iv FROM paid_file_unlock_chunks WHERE unlock_id = ? ORDER BY chunk_index ASC LIMIT ?",
  ).bind(String(row.id), PAID_FILE_UNLOCK.maxChunks + 1).all<Record<string, unknown>>();
  if (!chunks.results.length) {
    throw new OwnerzError("unlock_expired", "This file unlock expired and its ciphertext was deleted", 410);
  }
  // Fail closed on a partial or tampered chunk set instead of
  // releasing the key against ciphertext that cannot decrypt whole.
  const expectedChunks = Number(row.chunk_count);
  const chunkSetValid = Number.isInteger(expectedChunks)
    && expectedChunks >= 1 && expectedChunks <= PAID_FILE_UNLOCK.maxChunks
    && chunks.results.length === expectedChunks
    // Canonical encodings and exact count/index; per-chunk sizes stay
    // permissive here so pre-tightening listings still download.
    && chunks.results.every((chunk, index) => Number(chunk.chunk_index) === index
      && strictBase64(chunk.ciphertext, 17, 270_000)
      && strictBase64(chunk.iv, 1, 64))
    && strictBase64(row.metadata_ciphertext, 17, 3_000)
    && strictBase64(row.metadata_iv, 1, 64);
  if (!chunkSetValid) {
    throw new OwnerzError("invalid_state",
      "This file unlock's stored ciphertext is incomplete; the seller must recreate the listing.", 409);
  }
  const unwrapped = await decryptResult(env, String(row.wrapped_key_ciphertext), String(row.wrapped_key_iv)) as { file_key_base64: string };
  if (!strictBase64(unwrapped?.file_key_base64, 32, 32)) {
    throw new OwnerzError("invalid_state",
      "This file unlock's escrowed key is malformed; the seller must recreate the listing.", 409);
  }
  if (countBuyerDownload) {
    const counted = await env.DB.prepare(
      "UPDATE paid_file_unlocks SET downloads = downloads + 1 WHERE id = ? AND downloads < ?",
    ).bind(String(row.id), PAID_FILE_UNLOCK.maxBuyerDownloads).run();
    if (!counted.meta.changes) {
      throw new OwnerzError("download_limit_reached",
        `This unlock reached its ${PAID_FILE_UNLOCK.maxBuyerDownloads} download limit`, 429);
    }
  }
  return {
    unlock_id: String(row.id),
    file_key_base64: unwrapped.file_key_base64,
    metadata_ciphertext: String(row.metadata_ciphertext),
    metadata_iv: String(row.metadata_iv),
    plaintext_size: Number(row.plaintext_size),
    chunk_count: Number(row.chunk_count),
    chunks: chunks.results.map((chunk) => ({
      chunk_index: Number(chunk.chunk_index),
      ciphertext: String(chunk.ciphertext), iv: String(chunk.iv),
    })),
    decrypt_note: "Decrypt metadata and chunks in the browser with file_key_base64 (AES-256-GCM). Ownerz released the escrowed key only after verified payment.",
  };
}

export async function downloadPaidFileUnlock(
  env: Env, unlockId: string,
  input: { claim_token?: unknown; password_proof?: unknown },
  auth?: AuthContext | null,
) {
  const row = await getUnlockRow(env, unlockId);
  if (!row) throw new OwnerzError("unlock_not_found", "Paid file unlock not found", 404);
  assertUnlockNetwork(row, auth ?? null);
  const isSeller = Boolean(auth && String(row.seller_account_id) === auth.accountId);
  if (isSeller) return { ...(await downloadPayload(env, row, false)), released_to: "seller" };
  if (row.link_status !== "paid") {
    throw new OwnerzError("payment_required", "Pay the seller's price first: the decryption key is released only after verified payment", 402);
  }
  const downloadUntil = Math.max(Number(row.expires_at),
    Number(row.link_paid_at ?? 0) + PAID_FILE_UNLOCK.downloadWindowAfterPaidSeconds);
  if (now() > downloadUntil) {
    throw new OwnerzError("unlock_expired", "The download window for this file unlock has closed", 410);
  }
  await requirePasswordProof(row, input as Record<string, unknown>);
  const claimToken = typeof input.claim_token === "string" ? input.claim_token : "";
  const storedHash = typeof row.claim_token_hash === "string" ? row.claim_token_hash : "";
  // Claim bound to the paid intent: a later buyer's claim token (slot
  // reused after the payer's intent slot expired) must not release a
  // file someone else paid for. Enforced when both ids are recorded;
  // legacy rows missing either fall back to the token alone.
  // Strict binding: the claim must belong to the exact paid intent.
  // A missing claim slot on a paid listing releases nothing.
  const claimBoundToPaidIntent = Boolean(row.paid_intent_id && row.claim_intent_id)
    && String(row.claim_intent_id) === String(row.paid_intent_id);
  // Escrow state check: the paid intent must be credited (held or
  // released to the seller), never refund_required/cancelled.
  const paidIntent = row.paid_intent_id
    ? await env.DB.prepare(
        "SELECT status FROM payment_intents WHERE id = ? AND payment_link_id = ?",
      ).bind(String(row.paid_intent_id), String(row.payment_link_id))
        .first<Record<string, unknown>>().catch(() => null)
    : null;
  const escrowCredited = String(paidIntent?.status ?? "") === "credited";
  let claimMatches = false;
  if (claimToken.length >= 16 && claimToken.length <= 128
      && (/^[a-f0-9]{128}$/.test(storedHash) || /^[a-f0-9]{64}$/.test(storedHash))) {
    const [current, legacy] = await tokenHashCandidates(claimToken);
    // Both candidates compared constant-time, no short-circuit.
    claimMatches = Boolean(
      (timingSafeEqual(current, storedHash) ? 1 : 0)
      | (timingSafeEqual(legacy, storedHash) ? 1 : 0));
  }
  if (!claimMatches || !claimBoundToPaidIntent || !escrowCredited) {
    throw new OwnerzError("claim_token_required",
      "The buyer claim token from payment time is required to release the download. For private STRK20 payments there is no payer address to check instead.", 403);
  }
  return { ...(await downloadPayload(env, row)), released_to: "buyer", download_until: downloadUntil };
}

export async function verifyPaidFileUnlock(
  env: Env, unlockId: string,
  input: { intent_id?: unknown; tx_hash?: unknown; claim_token?: unknown; password_proof?: unknown },
  deps: Parameters<typeof verifyPaymentLink>[3] = {},
) {
  const row = await getUnlockRow(env, unlockId);
  if (!row) throw new OwnerzError("unlock_not_found", "Paid file unlock not found", 404);
  assertUnlockNetwork(row);
  for (const value of [input.intent_id, input.tx_hash, input.claim_token]) {
    if (value !== undefined && (typeof value !== "string" || value.length > 128)) {
      throw new OwnerzError("invalid_input", "intent_id, tx_hash, and claim_token must be strings of at most 128 characters");
    }
  }
  const verified = await verifyPaymentLink(env, String(row.payment_link_id), input, deps);
  const fresh = await getUnlockRow(env, unlockId);
  let download: Record<string, unknown> | null = null;
  let downloadError: string | null = null;
  try {
    download = await downloadPaidFileUnlock(env, unlockId, { claim_token: input.claim_token, password_proof: input.password_proof });
  } catch (error) {
    downloadError = error instanceof OwnerzError ? error.message : "Download not released yet";
  }
  return {
    unlock_id: unlockId,
    status: verified.refund_required ? "refund_required"
      : fresh ? unlockStatus(fresh) : "paid",
    amount_display: verified.amount_display,
    currency: verified.currency,
    payout_owed_to: verified.payout_owed_to,
    payout_status: verified.payout_status,
    refund_required: Boolean(verified.refund_required),
    intent_id: verified.intent_id, tx_hash: verified.tx_hash,
    payment_mode: verified.payment_mode, receipt: verified.receipt,
    download, download_error: downloadError,
    note: verified.refund_required ? "This listing was already paid by another intent: this payment is marked refund-required to the payer from escrow, never a second payout, and no download is released for it." : "Payment verified exactly once. Payout is owed to the seller address from escrow (operator release); no Ownerz credits were issued for the sale.",
  };
}

export async function cleanupPaidFileUnlocks(env: Env): Promise<number> {
  const ts = now();
  // Unpaid and expired, or paid past the download window: delete
  // ciphertext and the wrapped key, keep only listing metadata.
  // Marketplace orders are protected independently of the template
  // link: a listing with a paid/disputed order or a live per-order
  // download window is never cleaned, even after listing expiry.
  const orderGuard = `AND NOT EXISTS (
        SELECT 1 FROM marketplace_orders o WHERE o.unlock_id = u.id AND (
          o.status IN ('paid_hold', 'disputed')
          OR COALESCE(o.download_until, 0) > ?
        ))`;
  const query = (guard: string) => env.DB.prepare(
    `SELECT u.id FROM paid_file_unlocks u JOIN payment_links l ON l.id = u.payment_link_id
      WHERE u.wrapped_key_ciphertext IS NOT NULL AND (
        (l.status != 'paid' AND u.expires_at <= ?)
        OR (l.status = 'paid' AND MAX(u.expires_at, COALESCE(l.paid_at, 0) + ?) <= ?)
      ) ${guard} LIMIT 200`,
  );
  let stale;
  try {
    stale = await query(orderGuard)
      .bind(ts, PAID_FILE_UNLOCK.downloadWindowAfterPaidSeconds, ts, ts)
      .all<Record<string, unknown>>();
  } catch (error) {
    // Pre-0045 databases have no orders table to protect.
    if (!/no such table: marketplace_orders/i.test(String((error as Error)?.message ?? error))) throw error;
    stale = await query("")
      .bind(ts, PAID_FILE_UNLOCK.downloadWindowAfterPaidSeconds, ts)
      .all<Record<string, unknown>>();
  }
  for (const row of stale.results) {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM paid_file_unlock_chunks WHERE unlock_id = ?").bind(String(row.id)),
      env.DB.prepare("UPDATE paid_file_unlocks SET wrapped_key_ciphertext = NULL, wrapped_key_iv = NULL, claim_token_hash = NULL, claim_intent_id = NULL WHERE id = ?").bind(String(row.id)),
    ]);
  }
  return stale.results.length;
}

function esc(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

export function unlockPage(view: Awaited<ReturnType<typeof publicView>>): string {
  const allowed = view.allowed_modes as "public" | "private" | "both";
  const active = view.status === "active";
  const networkLabel = view.network === "Starknet mainnet" ? "Starknet mainnet" : "Starknet Sepolia testnet";
  const networkShort = networkLabel === "Starknet mainnet" ? "Mainnet" : "Sepolia";
  const networkId = view.network_id === "starknet-mainnet" ? "starknet-mainnet" : "starknet-sepolia";
  const buttons = !active ? "" : `
    ${modeAllowed(allowed, "public") ? `<button id="payPublic" type="button">Pay ${esc(view.amount_display)} · Public and unlock<small>Approve + pay the escrow in one wallet transaction</small></button>` : ""}
    ${modeAllowed(allowed, "private") ? `<button id="payPrivate" class="secondary" type="button">Pay ${esc(view.amount_display)} · Private STRK20 and unlock<small>Shielded balance to escrow, payer hidden. Needs shielded funds + 2 STRK pool fee</small></button>` : ""}`;
  const body = `<main class="card center">
    <p class="eyebrow">// Paid file unlock · ${networkLabel}</p>
    <h1>${esc(view.title)}</h1>
    ${view.description ? `<p>${esc(view.description)}</p>` : ""}
    <div class="amount">${esc(view.amount_display)} <span class="small">${networkShort}</span></div>
    <p class="small">${Math.max(1, Math.round(view.plaintext_size / 1024))} KB encrypted file · seller ${esc(String(view.recipient ?? ""))} · ${view.status} · expires ${new Date(view.expires_at * 1000).toUTCString()}</p>
    <p class="small">${esc(view.crypto)}</p>
    <p class="small">${esc(view.escrow_note)}</p>
    ${view.password_protected ? `<p class="small">Password-protected: only someone with the password the seller shared (through a different channel than this link) can pay or download.</p>
    <label style="text-align:left">Password<input id="unlockPassword" type="password" autocomplete="current-password" placeholder="Password from the seller"></label>` : ""}
    ${active ? `<div class="qr">${qrSvg(view.url)}</div>
    <p class="small"><code>${esc(view.url)}</code> <button type="button" class="copy-btn" data-copy="${esc(view.url)}" style="width:auto;margin:0">Copy link</button></p>
    ${assetSelectorHtml(view.accepted_assets, view.price_usd)}
    ${paymentSigningHtml(allowed, networkLabel)}
    ${buttons}
    <div id="downloadMount"></div>
    <p id="payStatus" class="status" role="status">Connect Ready, Bramble (desktop), or Xverse on ${networkLabel} to pay${networkShort === "Mainnet" ? " (real money: check network, token and amount before signing)" : ""}. After verified payment, the file decrypts and downloads in this tab, and your claim token is shown here to save for re-downloads.</p>
    <div id="claimBox" hidden>
      <p class="small"><strong>Save your claim token.</strong> It is your receipt for re-downloading this file within the download window (until expiry or 7 days after payment). Ownerz stores only its hash and cannot re-issue it, especially after a private STRK20 payment. Copy it somewhere safe now.</p>
      <p><code id="claimTokenText" style="overflow-wrap:anywhere"></code></p>
      <button id="copyClaim" type="button" class="secondary">Copy claim token</button>
    </div>
    <label style="text-align:left">Already paid? Verify by transaction hash
      <input id="manualTx" placeholder="0x..." autocomplete="off"></label>
    <button id="manualVerify" class="secondary" type="button">Check payment and download</button>` :
      view.status === "paid" ? `<p class="status">This file was already paid and unlocked by its buyer. Buyer: re-download within the window with your claim token${view.password_protected ? " and password" : ""}.</p>
    <div id="downloadMount"></div>
    <p id="payStatus" class="status" role="status"></p>
    <label style="text-align:left">Claim token<input id="claimTokenInput" placeholder="ownerz_claim_..." autocomplete="off"></label>
    <button id="redownload" class="secondary" type="button">Download again</button>` :
      `<p class="status">This file unlock expired unpaid.</p>`}
  </main>
  ${view.status !== "expired" ? `<script>${UNLOCK_PAGE_JS
    // Script-context interpolation is JSON-encoded and re-validated
    // here, never raw stored text: a malformed salt or id cannot
    // break out of the string literal.
    .replaceAll('"__UNLOCK_ID__"', JSON.stringify(
      /^unlock_[a-f0-9]{32}$/.test(view.unlock_id) ? view.unlock_id : ""))
    .replaceAll('"__PASSWORD_SALT__"', JSON.stringify(
      strictBase64(view.password_salt, 16, 32)?.canonical ?? ""))
    .replaceAll('"__PASSWORD_ITERATIONS__"', String(
      Number.isInteger(view.password_iterations)
        && Number(view.password_iterations) >= PAID_FILE_UNLOCK.passwordIterationsMin
        && Number(view.password_iterations) <= PAID_FILE_UNLOCK.passwordIterationsMax
        ? Number(view.password_iterations) : 0))
    .replaceAll('"__NETWORK_ID__"', JSON.stringify(networkId))}</script>` : ""}`;
  return pageShell("Paid file unlock", "/unlock", body);
}

const UNLOCK_PAGE_JS = PRIVATE_PAY_JS + DOWNLOAD_CLIENT_JS + `
const UNLOCK_ID="__UNLOCK_ID__";
const OBJECT_NET=ownerzNetInfo("__NETWORK_ID__");
const PASSWORD_SALT="__PASSWORD_SALT__";
const PASSWORD_ITERATIONS=Number("__PASSWORD_ITERATIONS__")||0;
function b64(bytes){let out="";const v=new Uint8Array(bytes);for(let i=0;i<v.length;i+=0x8000)out+=String.fromCharCode(...v.subarray(i,i+0x8000));return btoa(out)}
async function passwordProof(){
  if(!PASSWORD_SALT)return undefined;
  const password=document.querySelector("#unlockPassword")?.value||"";
  if(!password)throw new Error("This unlock is password-protected. Enter the password the seller shared with you, then pay.");
  say("Deriving password proof locally (PBKDF2-HMAC-SHA-512). The password never leaves this tab...");
  const material=await crypto.subtle.importKey("raw",new TextEncoder().encode(password),"PBKDF2",false,["deriveBits"]);
  const derived=await crypto.subtle.deriveBits(
    {name:"PBKDF2",hash:"SHA-512",salt:unb64(PASSWORD_SALT),iterations:PASSWORD_ITERATIONS},material,256);
  return b64(derived);
}
function showClaimToken(){
  if(!pending?.claim_token)return;
  const box=document.querySelector("#claimBox");if(!box)return;
  box.hidden=false;
  document.querySelector("#claimTokenText").textContent=pending.claim_token;
}
const statusEl=document.querySelector("#payStatus");
let account=null,pending=null;
try{pending=JSON.parse(sessionStorage.getItem("ownerz_unlock_"+UNLOCK_ID)||"null")}catch{}
function say(t){statusEl.textContent=t}
function save(){try{sessionStorage.setItem("ownerz_unlock_"+UNLOCK_ID,JSON.stringify(pending))}catch{}}
async function api(path,body){const r=await fetch(path,{method:"POST",headers:{"content-type":"application/json","x-ownerz-csrf":"1"},body:JSON.stringify(body)});const d=await r.json().catch(()=>({}));return{r,d}}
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
function unb64(text){const s=atob(text.replaceAll("-","+").replaceAll("_","/"));const out=new Uint8Array(s.length);for(let i=0;i<s.length;i++)out[i]=s.charCodeAt(i);return out;}
async function decryptAndDownload(download){
  say("Payment verified. Decrypting your file in this tab...");
  const key=await crypto.subtle.importKey("raw",unb64(download.file_key_base64),{name:"AES-GCM"},false,["decrypt"]);
  const metaBytes=await crypto.subtle.decrypt({name:"AES-GCM",iv:unb64(download.metadata_iv)},key,unb64(download.metadata_ciphertext));
  const meta=JSON.parse(new TextDecoder().decode(metaBytes));
  const parts=[];
  for(const chunk of download.chunks){
    parts.push(await crypto.subtle.decrypt({name:"AES-GCM",iv:unb64(chunk.iv)},key,unb64(chunk.ciphertext)));
  }
  const blob=new Blob(parts,{type:meta.type||"application/octet-stream"});
  // Decryption finishes long after the pay tap, so the user gesture is
  // gone and in-app browsers may drop a programmatic blob download.
  // Leave a visible Save file link to tap instead of claiming success.
  const prepared=ownerzSaveBlob(blob,String(meta.name||"ownerz-file"),document.querySelector("#downloadMount"));
  showClaimToken();say("Unlocked: "+prepared.name+". Tap Save file above to save it (in-app browsers may not download automatically). Payout is owed to the seller address from escrow. Save your claim token below to re-download within the window.");
}
async function verifyPolling(intentId,txHash){
  pending={...(pending||{}),intent_id:intentId,tx_hash:txHash};save();
  for(let i=0;i<24;i++){
    say("Payment submitted ("+txHash.slice(0,14)+"...). Verifying on-chain. Do not pay again.");
    const {r,d}=await api("/api/unlock/"+UNLOCK_ID+"/verify",{intent_id:intentId,tx_hash:txHash,claim_token:pending.claim_token,password_proof:await passwordProof().catch(()=>undefined)});
    if(r.ok){
      document.querySelectorAll("#payPublic,#payPrivate,#manualVerify").forEach(el=>el.hidden=true);
      const manualLabel=document.querySelector("#manualTx")?.closest("label");if(manualLabel)manualLabel.hidden=true;
      if(d.download){await decryptAndDownload(d.download)}
      else say("Paid, but download not released: "+(d.download_error||"claim token missing in this browser."));
      return}
    if(r.status!==409&&r.status!==402){say(d.detail||"Verification failed. Use Check payment and download; do not pay again.");return}
    await new Promise(res=>setTimeout(res,5000));
  }
  say("Verification still pending. Use Check payment and download; do not pay again.");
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
      const {r,d}=await api("/api/unlock/"+UNLOCK_ID+"/intent",{payer_address:acct.address,mode,asset,password_proof:await passwordProof(),previous_intent_claim_token:pending?.intent?.intent_claim_token||undefined});
      if(!r.ok)throw new Error(d.detail||"Could not create payment intent");
      intent=d;pending={intent_id:intent.intent_id,claim_token:intent.claim_token,mode,asset:intent.asset||asset,intent,payer_address:acct.address};save();showClaimToken();
    }
    if(intent.network_id&&intent.network_id!==OBJECT_NET.id)throw new Error("Payment intent network does not match this listing ("+OBJECT_NET.label+"). Nothing was submitted; reload and retry.");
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
    say(msg+(released?" You can retry right away; no unpaid attempt is blocking this unlock.":""));
  }
}
async function releasePendingIntent(){
  if(!pending?.intent_id||pending.tx_hash)return;
  try{await api("/api/unlock/"+UNLOCK_ID+"/intent/release",{intent_id:pending.intent_id,payer_address:pending.payer_address||account?.address||"",intent_claim_token:pending.intent?.intent_claim_token||"",claim_token:pending.claim_token||""})}catch{}
  pending=null;save();
}
async function refreshAssetQuote(){
  const sel=document.querySelector("#payAsset");const out=document.querySelector("#assetQuote");
  if(!sel||!out)return;
  out.textContent="Quoting exact "+sel.value+" amount...";
  try{const r=await fetch("/api/unlock/"+UNLOCK_ID+"/quote?asset="+encodeURIComponent(sel.value));const d=await r.json();
    out.textContent=r.ok?("Exact quote: "+d.amount_display+" for $"+Number(d.price_usd).toFixed(2)+" USD. "+d.note):(d.detail||"Quote unavailable");}
  catch{out.textContent="Quote unavailable; exact amount is shown in the intent before signing."}
}
document.querySelector("#payAsset")?.addEventListener("change",refreshAssetQuote);
refreshAssetQuote();
document.querySelector("#payPublic")?.addEventListener("click",()=>pay("public"));
document.querySelector("#payPrivate")?.addEventListener("click",()=>pay("private"));
document.querySelector("#manualVerify")?.addEventListener("click",async()=>{
  const tx=document.querySelector("#manualTx").value.trim();
  if(!pending?.intent_id){say("No payment attempt in this browser session. Pay with a button above.");return}
  await verifyPolling(pending.intent_id,tx||pending.tx_hash);
});
document.querySelector("#copyClaim")?.addEventListener("click",async()=>{
  const token=pending?.claim_token||"";
  try{await navigator.clipboard.writeText(token);say("Claim token copied. Save it somewhere safe; Ownerz cannot re-issue it.")}
  catch{const el=document.querySelector("#claimTokenText");const range=document.createRange();range.selectNodeContents(el);const sel=getSelection();sel.removeAllRanges();sel.addRange(range);say("Claim token selected. Press Ctrl/Cmd+C to copy it and save it somewhere safe.")}
});
document.querySelector("#redownload")?.addEventListener("click",async()=>{
  try{
    const token=document.querySelector("#claimTokenInput").value.trim()||pending?.claim_token||"";
    if(!token)throw new Error("Paste your claim token first. It was shown after payment; Ownerz stores only its hash and cannot re-issue it.");
    say("Checking claim token...");
    const {r,d}=await api("/api/unlock/"+UNLOCK_ID+"/download",{claim_token:token,password_proof:await passwordProof()});
    if(!r.ok)throw new Error(d.detail||"Download not released");
    await decryptAndDownload(d);
  }catch(e){say(String(e?.message||e))}
});
showClaimToken();
if(pending?.tx_hash){say("A payment was already submitted. Verifying automatically; do not pay again.");verifyPolling(pending.intent_id,pending.tx_hash)}
`;
