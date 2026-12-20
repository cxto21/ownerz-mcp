import { decryptResult, encryptResult, fromBase64, randomToken, sha256Hex, sha512Hex, tokenHashCandidates, tokenHashHex } from "./crypto";
import {
  createPaymentLink, createPaymentLinkIntent, getPublicPaymentLink, modeAllowed,
  normalizePaymentLinkMode, pageShell, PRIVATE_PAY_JS, qrSvg, releasePaymentLinkIntent, verifyPaymentLink,
} from "./payment-links";
import { normalizeStarknetAddressOrNull } from "./payments";
import { OwnerzError, type AuthContext, type Env } from "./types";

/**
 * Paid file unlock (Starknet Sepolia only, mainnet disabled).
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

export function paidFileUnlockCredits(sizeBytes: number, ttlSeconds: number): number {
  if (!Number.isInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > PAID_FILE_UNLOCK.maxFileBytes) {
    throw new OwnerzError("invalid_input", `File size must be 1-${PAID_FILE_UNLOCK.maxFileBytes} bytes`);
  }
  if (!(PAID_FILE_UNLOCK.ttlOptions as readonly number[]).includes(ttlSeconds)) {
    throw new OwnerzError("invalid_expiry", "expires_in_seconds must be 86400, 604800, or 2592000 (1, 7, or 30 days)");
  }
  const days = ttlSeconds / 86_400;
  return 2 + Math.ceil(sizeBytes / (1024 * 1024)) * days;
}

function isBase64(value: string, max: number): boolean {
  return value.length > 0 && value.length <= max && /^[A-Za-z0-9+/=_-]+$/.test(value);
}


interface PasswordGate { salt: string; verifier: string; iterations: number }

function parsePasswordGate(input: Record<string, unknown>): PasswordGate | null {
  const salt = input.password_salt ? String(input.password_salt) : "";
  const verifier = input.password_verifier ? String(input.password_verifier).toLowerCase() : "";
  if (!salt && !verifier && input.password_iterations === undefined) return null;
  let saltBytes: Uint8Array;
  try { saltBytes = fromBase64(salt); } catch { saltBytes = new Uint8Array(0); }
  const iterations = Number(input.password_iterations ?? PAID_FILE_UNLOCK.passwordIterationsDefault);
  if (saltBytes.length < 16 || saltBytes.length > 32 || !/^[a-f0-9]{128}$/.test(verifier)
      || !Number.isInteger(iterations)
      || iterations < PAID_FILE_UNLOCK.passwordIterationsMin
      || iterations > PAID_FILE_UNLOCK.passwordIterationsMax) {
    throw new OwnerzError("invalid_input",
      "Password protection needs password_salt (base64, 16-32 bytes), password_verifier (SHA-512 hex of the PBKDF2-HMAC-SHA-512 derived key), and password_iterations "
      + `${PAID_FILE_UNLOCK.passwordIterationsMin}-${PAID_FILE_UNLOCK.passwordIterationsMax}. Derive locally; never send the password.`);
  }
  return { salt, verifier, iterations };
}

function passwordGateOf(row: Record<string, unknown>): PasswordGate | null {
  if (!row.password_verifier) return null;
  return {
    salt: String(row.password_salt ?? ""),
    verifier: String(row.password_verifier),
    iterations: Number(row.password_iterations ?? PAID_FILE_UNLOCK.passwordIterationsDefault),
  };
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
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
  const proof = String(input.password_proof ?? "");
  if (!proof) {
    throw new OwnerzError("password_required",
      "This file unlock is password-protected. Enter the password the seller shared with you (through a different channel than this link) to pay and download.", 403);
  }
  let proofBytes: Uint8Array;
  try { proofBytes = fromBase64(proof); } catch { proofBytes = new Uint8Array(0); }
  if (proofBytes.length !== 32
      || !timingSafeEqualHex(await sha512Hex(proofBytes), gate.verifier)) {
    throw new OwnerzError("password_incorrect",
      "Incorrect password for this file unlock. Check the password the seller shared with you and try again; no payment was started.", 403);
  }
}

async function charge(env: Env, auth: AuthContext, credits: number, reference: string, ts: number) {
  const debit = await env.DB.prepare(
    "UPDATE accounts SET balance_credits = balance_credits - ?, spent_credits = spent_credits + ? WHERE id = ? AND balance_credits >= ?",
  ).bind(credits, credits, auth.accountId, credits).run();
  if (!debit.meta.changes) {
    const row = await env.DB.prepare("SELECT balance_credits FROM accounts WHERE id = ?")
      .bind(auth.accountId).first<Record<string, number>>();
    throw new OwnerzError("insufficient_balance", "Insufficient Ownerz credits for the storage listing fee", 402, {
      balance_credits: row ? Number(row.balance_credits) : 0,
      estimated_cost_credits: credits, topup_tool: "create_topup",
    });
  }
  const spendKey = await env.DB.prepare(
    `UPDATE api_keys SET spent_credits = spent_credits + ?
      WHERE id = ? AND revoked_at IS NULL AND expires_at > ? AND spent_credits + ? <= spending_cap_credits`,
  ).bind(credits, auth.apiKeyId, ts, credits).run();
  if (!spendKey.meta.changes) {
    await env.DB.prepare(
      "UPDATE accounts SET balance_credits = balance_credits + ?, spent_credits = spent_credits - ? WHERE id = ?",
    ).bind(credits, credits, auth.accountId).run();
    throw new OwnerzError("spending_cap_exceeded", "API key spending cap exceeded", 402);
  }
  await env.DB.prepare(
    "INSERT INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at) VALUES (?, ?, 'paid_file_unlock', ?, ?, ?)",
  ).bind(id("led"), auth.accountId, -credits, reference, ts).run();
}

async function refund(env: Env, auth: AuthContext, credits: number, reference: string, ts: number) {
  await env.DB.batch([
    env.DB.prepare("UPDATE accounts SET balance_credits = balance_credits + ?, spent_credits = spent_credits - ? WHERE id = ?")
      .bind(credits, credits, auth.accountId),
    env.DB.prepare("UPDATE api_keys SET spent_credits = spent_credits - ? WHERE id = ?").bind(credits, auth.apiKeyId),
    env.DB.prepare("INSERT INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at) VALUES (?, ?, 'paid_file_unlock_refund', ?, ?, ?)")
      .bind(id("led"), auth.accountId, credits, reference, ts),
  ]);
}

async function balanceOf(env: Env, accountId: string): Promise<number | null> {
  const row = await env.DB.prepare("SELECT balance_credits FROM accounts WHERE id = ?")
    .bind(accountId).first<Record<string, number>>();
  return row ? Number(row.balance_credits) : null;
}

async function getUnlockRow(env: Env, unlockId: string) {
  if (!/^unlock_[a-f0-9]{32}$/.test(unlockId)) return null;
  return env.DB.prepare(
    `SELECT u.*, l.status AS link_status, l.paid_at AS link_paid_at, l.allowed_modes,
            l.currency, l.credits AS link_credits, l.amount_atomic, l.beneficiary_address
       FROM paid_file_unlocks u JOIN payment_links l ON l.id = u.payment_link_id
      WHERE u.id = ?`,
  ).bind(unlockId).first<Record<string, unknown>>();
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
    allowed_modes: link.allowed_modes,
    status: unlockStatus(row),
    recipient: link.recipient,
    expires_at: Number(row.expires_at),
    created_at: Number(row.created_at),
    paid_at: row.link_paid_at ? Number(row.link_paid_at) : null,
    downloads: Number(row.downloads ?? 0),
    password_protected: Boolean(row.password_verifier),
    password_salt: row.password_verifier ? String(row.password_salt ?? "") : null,
    password_iterations: row.password_verifier
      ? Number(row.password_iterations ?? PAID_FILE_UNLOCK.passwordIterationsDefault) : null,
    network: "Starknet Sepolia testnet",
    mainnet_enabled: false,
    crypto: CRYPTO_NOTE,
    escrow_note: link.escrow_note,
  };
}

export async function quotePaidFileUnlock(input: Record<string, unknown>) {
  const size = Math.floor(Number(input.plaintext_size));
  const ttl = Number(input.expires_in_seconds ?? 604_800);
  const credits = paidFileUnlockCredits(size, ttl);
  return {
    plaintext_size: size, expires_in_seconds: ttl,
    chunk_bytes: PAID_FILE_UNLOCK.chunkBytes,
    chunk_count: Math.ceil(size / PAID_FILE_UNLOCK.chunkBytes),
    storage_credits: credits, usd_reference: credits / 100,
    pricing: "Seller storage listing fee: 2 credits base + 1 per started MiB per day listed. The sale price itself is paid by the buyer to the seller address via escrow; no credits are issued for the sale.",
    crypto: CRYPTO_NOTE,
  };
}

export async function createPaidFileUnlock(
  env: Env, auth: AuthContext, input: Record<string, unknown>, origin: string,
) {
  if (!auth.scopes.includes("tools:run") && !auth.scopes.includes("topup:create")) {
    throw new OwnerzError("forbidden", "API key cannot create paid file unlocks", 403);
  }
  if (!normalizeStarknetAddressOrNull(auth.walletAddress)) {
    throw new OwnerzError("wallet_required", "A verified Starknet wallet account is required to sell a file unlock; the payout goes to that address", 403);
  }
  const title = String(input.title ?? "").trim().slice(0, 80);
  if (!title) throw new OwnerzError("invalid_input", "title is required (public listing title, not the filename)");
  const description = String(input.description ?? "").trim().slice(0, 500) || null;
  const size = Math.floor(Number(input.plaintext_size));
  const ttl = Number(input.expires_in_seconds ?? 604_800);
  const credits = paidFileUnlockCredits(size, ttl); // validates size + ttl before any charge
  const mode = normalizePaymentLinkMode(input.mode);
  const passwordGate = parsePasswordGate(input);
  const metadataCiphertext = String(input.metadata_ciphertext ?? "");
  const metadataIv = String(input.metadata_iv ?? "");
  if (!isBase64(metadataCiphertext, 4_000) || !isBase64(metadataIv, 64)) {
    throw new OwnerzError("invalid_input", "metadata_ciphertext/metadata_iv must be base64; filename and type are never accepted in plaintext");
  }
  const fileKey = String(input.file_key_base64 ?? "");
  let fileKeyBytes: Uint8Array;
  try { fileKeyBytes = fromBase64(fileKey); } catch { fileKeyBytes = new Uint8Array(0); }
  if (fileKeyBytes.length !== 32) {
    throw new OwnerzError("invalid_input", "file_key_base64 must be the base64 32-byte AES-256 file key generated by the seller client; Ownerz stores it only wrapped by the server master key");
  }
  const chunks = Array.isArray(input.chunks) ? input.chunks as Record<string, unknown>[] : [];
  const expectedChunks = Math.ceil(size / PAID_FILE_UNLOCK.chunkBytes);
  if (chunks.length !== expectedChunks || chunks.length > PAID_FILE_UNLOCK.maxChunks) {
    throw new OwnerzError("invalid_input", `chunks must contain exactly ${expectedChunks} encrypted chunks of up to ${PAID_FILE_UNLOCK.chunkBytes} plaintext bytes`);
  }
  let ciphertextBytes = 0;
  const cleanChunks = chunks.map((chunk) => {
    const ciphertext = String(chunk.ciphertext ?? "");
    const iv = String(chunk.iv ?? "");
    if (!isBase64(ciphertext, PAID_FILE_UNLOCK.maxCiphertextChunkChars) || !isBase64(iv, 64)) {
      throw new OwnerzError("invalid_input", "Each file chunk must be base64 AES-GCM ciphertext with a base64 IV");
    }
    ciphertextBytes += Math.floor(ciphertext.length * 3 / 4);
    return { ciphertext, iv };
  });
  if (ciphertextBytes < size || ciphertextBytes > size + chunks.length * 64 + 1024) {
    throw new OwnerzError("invalid_input", "Encrypted chunk sizes do not match plaintext_size");
  }
  const idempotencyKey = String(input.idempotency_key ?? "").slice(0, 128) || null;
  const inputHash = await sha256Hex(JSON.stringify({
    title, description, size, ttl, mode,
    amount_usd: input.amount_usd ?? null, amount_token: input.amount_token ?? null,
    currency: input.currency ?? "USDC", metadataCiphertext,
    passwordVerifier: passwordGate?.verifier ?? null,
    fileKeyHash: await sha256Hex(fileKeyBytes),
    chunks: await Promise.all(cleanChunks.map((c) => sha256Hex(c.ciphertext))),
  }));
  if (idempotencyKey) {
    const existing = await env.DB.prepare(
      "SELECT id, input_hash FROM paid_file_unlocks WHERE seller_account_id = ? AND idempotency_key = ?",
    ).bind(auth.accountId, idempotencyKey).first<Record<string, unknown>>();
    if (existing) {
      if (String(existing.input_hash) !== inputHash) {
        throw new OwnerzError("idempotency_conflict", "Idempotency key was already used with different input", 409);
      }
      const row = await getUnlockRow(env, String(existing.id));
      return { ...(await publicView(env, row!, origin)), already_created: true, credits_charged: 0,
        balance_credits: await balanceOf(env, auth.accountId) };
    }
  }
  const ts = now();
  const unlockId = id("unlock");
  await charge(env, auth, credits, unlockId, ts);
  let paymentLinkId: string | null = null;
  try {
    const link = await createPaymentLink(env, auth, {
      amount_usd: input.amount_usd, amount_token: input.amount_token,
      currency: input.currency, mode, note: title, expires_in_seconds: ttl,
    }, origin) as Record<string, unknown>;
    paymentLinkId = String(link.payment_link_id);
    const wrapped = await encryptResult(env, { file_key_base64: fileKey });
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO paid_file_unlocks
           (id, seller_account_id, payment_link_id, idempotency_key, input_hash, title, description,
            plaintext_size, ciphertext_size, chunk_count, metadata_ciphertext, metadata_iv,
            wrapped_key_ciphertext, wrapped_key_iv, credits_paid, created_at, expires_at,
            password_salt, password_verifier, password_iterations)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(unlockId, auth.accountId, paymentLinkId, idempotencyKey, inputHash, title, description,
        size, ciphertextBytes, cleanChunks.length, metadataCiphertext, metadataIv,
        wrapped.ciphertext, wrapped.iv, credits, ts, ts + ttl,
        passwordGate?.salt ?? null, passwordGate?.verifier ?? null, passwordGate?.iterations ?? null),
      ...cleanChunks.map((chunk, index) => env.DB.prepare(
        "INSERT INTO paid_file_unlock_chunks (unlock_id, chunk_index, ciphertext, iv, byte_size) VALUES (?, ?, ?, ?, ?)",
      ).bind(unlockId, index, chunk.ciphertext, chunk.iv, chunk.ciphertext.length)),
    ]);
  } catch (error) {
    if (paymentLinkId) {
      await env.DB.prepare("DELETE FROM payment_links WHERE id = ?").bind(paymentLinkId).run().catch(() => undefined);
    }
    await refund(env, auth, credits, unlockId, ts);
    throw error;
  }
  const row = await getUnlockRow(env, unlockId);
  return {
    ...(await publicView(env, row!, origin)),
    qr_svg: qrSvg(`${origin}/unlock/${unlockId}`),
    credits_charged: credits, usd_reference: credits / 100,
    balance_credits: await balanceOf(env, auth.accountId),
    note: (passwordGate ? "Password-protected: share the unlock URL or QR through one channel and the password through another; only password holders can pay or download. " : "") + "Share the unlock URL or QR. The buyer pays public, private STRK20, or both as you allowed; after verified payment the key and ciphertext are released to that buyer only, and the payout is owed to your address from escrow (operator release, not automatic). No credits are issued for the sale.",
  };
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
    unlocks.push({ ...view, paid_by: paidBy });
  }
  return { paid_file_unlocks: unlocks, count: unlocks.length };
}

export async function getPublicPaidFileUnlock(env: Env, unlockId: string, origin: string) {
  const row = await getUnlockRow(env, unlockId);
  if (!row) throw new OwnerzError("unlock_not_found", "Paid file unlock not found", 404);
  return publicView(env, row, origin);
}

export async function createPaidFileUnlockIntent(
  env: Env, unlockId: string, input: { payer_address?: unknown; mode?: unknown; password_proof?: unknown },
) {
  const row = await getUnlockRow(env, unlockId);
  if (!row) throw new OwnerzError("unlock_not_found", "Paid file unlock not found", 404);
  await requirePasswordProof(row, input as Record<string, unknown>);
  const status = unlockStatus(row);
  if (status !== "active") throw new OwnerzError("unlock_not_active", `This file unlock is ${status}`, status === "expired" ? 410 : 409);
  const requested = String(input.mode ?? "").trim().toLowerCase();
  if (requested !== "public" && requested !== "private") {
    throw new OwnerzError("invalid_mode", "mode must be public or private");
  }
  if (!modeAllowed(normalizePaymentLinkMode(row.allowed_modes), requested)) {
    throw new OwnerzError("mode_not_allowed", `This file unlock only allows ${String(row.allowed_modes)} payment`, 403);
  }
  const intent = await createPaymentLinkIntent(env, String(row.payment_link_id), input) as Record<string, unknown>;
  const claimToken = randomToken(32);
  await env.DB.prepare(
    "UPDATE paid_file_unlocks SET claim_token_hash = ?, claim_intent_id = ? WHERE id = ?",
  ).bind(await tokenHashHex(claimToken), String(intent.intent_id), unlockId).run();
  return {
    unlock_id: unlockId, ...intent,
    claim_token: claimToken,
    claim_note: "Keep this claim token in this browser: after verified payment it releases the decryption key and download to you. It is shown once and only its hash is stored. This also binds private STRK20 payments, where the payer address is hidden.",
  };
}


/** Release an unpaid unlock attempt (wallet rejection / insufficient
 * balance) so the buyer can retry immediately. See payment-links. */
export async function releasePaidFileUnlockIntent(
  env: Env, unlockId: string, input: { intent_id?: unknown; payer_address?: unknown },
) {
  const row = await getUnlockRow(env, unlockId);
  if (!row) throw new OwnerzError("unlock_not_found", "Paid file unlock not found", 404);
  const released = await releasePaymentLinkIntent(env, String(row.payment_link_id), input);
  return { unlock_id: unlockId, ...released };
}

async function downloadPayload(env: Env, row: Record<string, unknown>) {
  if (!row.wrapped_key_ciphertext || !row.wrapped_key_iv) {
    throw new OwnerzError("unlock_expired", "This file unlock expired and its ciphertext and wrapped key were deleted", 410);
  }
  const chunks = await env.DB.prepare(
    "SELECT chunk_index, ciphertext, iv FROM paid_file_unlock_chunks WHERE unlock_id = ? ORDER BY chunk_index ASC",
  ).bind(String(row.id)).all<Record<string, unknown>>();
  if (!chunks.results.length) {
    throw new OwnerzError("unlock_expired", "This file unlock expired and its ciphertext was deleted", 410);
  }
  const unwrapped = await decryptResult(env, String(row.wrapped_key_ciphertext), String(row.wrapped_key_iv)) as { file_key_base64: string };
  await env.DB.prepare("UPDATE paid_file_unlocks SET downloads = downloads + 1 WHERE id = ?")
    .bind(String(row.id)).run();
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
  const isSeller = Boolean(auth && String(row.seller_account_id) === auth.accountId);
  if (isSeller) return { ...(await downloadPayload(env, row)), released_to: "seller" };
  if (row.link_status !== "paid") {
    throw new OwnerzError("payment_required", "Pay the seller's price first: the decryption key is released only after verified payment", 402);
  }
  const downloadUntil = Math.max(Number(row.expires_at),
    Number(row.link_paid_at ?? 0) + PAID_FILE_UNLOCK.downloadWindowAfterPaidSeconds);
  if (now() > downloadUntil) {
    throw new OwnerzError("unlock_expired", "The download window for this file unlock has closed", 410);
  }
  await requirePasswordProof(row, input as Record<string, unknown>);
  const claimToken = String(input.claim_token ?? "");
  if (!claimToken || !row.claim_token_hash || !(await tokenHashCandidates(claimToken)).includes(String(row.claim_token_hash))) {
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
    status: fresh ? unlockStatus(fresh) : "paid",
    amount_display: verified.amount_display,
    currency: verified.currency,
    payout_owed_to: verified.payout_owed_to,
    payout_status: verified.payout_status,
    intent_id: verified.intent_id, tx_hash: verified.tx_hash,
    payment_mode: verified.payment_mode, receipt: verified.receipt,
    download, download_error: downloadError,
    note: "Payment verified exactly once. Payout is owed to the seller address from escrow (operator release); no Ownerz credits were issued for the sale.",
  };
}

export async function cleanupPaidFileUnlocks(env: Env): Promise<number> {
  const ts = now();
  // Unpaid and expired, or paid past the download window: delete
  // ciphertext and the wrapped key, keep only listing metadata.
  const stale = await env.DB.prepare(
    `SELECT u.id FROM paid_file_unlocks u JOIN payment_links l ON l.id = u.payment_link_id
      WHERE u.wrapped_key_ciphertext IS NOT NULL AND (
        (l.status != 'paid' AND u.expires_at <= ?)
        OR (l.status = 'paid' AND MAX(u.expires_at, COALESCE(l.paid_at, 0) + ?) <= ?)
      ) LIMIT 200`,
  ).bind(ts, PAID_FILE_UNLOCK.downloadWindowAfterPaidSeconds, ts).all<Record<string, unknown>>();
  for (const row of stale.results) {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM paid_file_unlock_chunks WHERE unlock_id = ?").bind(String(row.id)),
      env.DB.prepare("UPDATE paid_file_unlocks SET wrapped_key_ciphertext = NULL, wrapped_key_iv = NULL, claim_token_hash = NULL WHERE id = ?").bind(String(row.id)),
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
  const buttons = !active ? "" : `
    ${modeAllowed(allowed, "public") ? `<button id="payPublic" type="button">Pay ${esc(view.amount_display)} · Public and unlock<small>Approve + pay the escrow in one wallet transaction</small></button>` : ""}
    ${modeAllowed(allowed, "private") ? `<button id="payPrivate" class="secondary" type="button">Pay ${esc(view.amount_display)} · Private STRK20 and unlock<small>Shielded balance to escrow, payer hidden. Needs shielded funds + 2 STRK pool fee</small></button>` : ""}`;
  const body = `<main class="card center">
    <p class="eyebrow">// Paid file unlock · Starknet Sepolia testnet</p>
    <h1>${esc(view.title)}</h1>
    ${view.description ? `<p>${esc(view.description)}</p>` : ""}
    <div class="amount">${esc(view.amount_display)} <span class="small">Sepolia</span></div>
    <p class="small">${Math.max(1, Math.round(view.plaintext_size / 1024))} KB encrypted file · seller ${esc(String(view.recipient ?? ""))} · ${view.status} · expires ${new Date(view.expires_at * 1000).toUTCString()}</p>
    <p class="small">${esc(view.crypto)}</p>
    <p class="small">${esc(view.escrow_note)}</p>
    ${view.password_protected ? `<p class="small">Password-protected: only someone with the password the seller shared (through a different channel than this link) can pay or download.</p>
    <label style="text-align:left">Password<input id="unlockPassword" type="password" autocomplete="current-password" placeholder="Password from the seller"></label>` : ""}
    ${active ? `<div class="qr">${qrSvg(view.url)}</div>
    <p class="small"><code>${esc(view.url)}</code> <button type="button" class="copy-btn" data-copy="${esc(view.url)}" style="width:auto;margin:0">Copy link</button></p>
    ${buttons}
    <p id="payStatus" class="status" role="status">Connect Ready/Xverse on Starknet Sepolia to pay. After verified payment, the file decrypts and downloads in this tab, and your claim token is shown here to save for re-downloads.</p>
    <div id="claimBox" hidden>
      <p class="small"><strong>Save your claim token.</strong> It is your receipt for re-downloading this file within the download window (until expiry or 7 days after payment). Ownerz stores only its hash and cannot re-issue it, especially after a private STRK20 payment. Copy it somewhere safe now.</p>
      <p><code id="claimTokenText" style="overflow-wrap:anywhere"></code></p>
      <button id="copyClaim" type="button" class="secondary">Copy claim token</button>
    </div>
    <label style="text-align:left">Already paid? Verify by transaction hash
      <input id="manualTx" placeholder="0x..." autocomplete="off"></label>
    <button id="manualVerify" class="secondary" type="button">Check payment and download</button>` :
      view.status === "paid" ? `<p class="status">This file was already paid and unlocked by its buyer. Buyer: re-download within the window with your claim token${view.password_protected ? " and password" : ""}.</p>
    <p id="payStatus" class="status" role="status"></p>
    <label style="text-align:left">Claim token<input id="claimTokenInput" placeholder="ownerz_claim_..." autocomplete="off"></label>
    <button id="redownload" class="secondary" type="button">Download again</button>` :
      `<p class="status">This file unlock expired unpaid.</p>`}
  </main>
  ${view.status !== "expired" ? `<script>${UNLOCK_PAGE_JS
    .replaceAll("__UNLOCK_ID__", view.unlock_id)
    .replaceAll("__PASSWORD_SALT__", view.password_salt ?? "")
    .replaceAll("__PASSWORD_ITERATIONS__", String(view.password_iterations ?? 0))}</script>` : ""}`;
  return pageShell("Paid file unlock", "/unlock", body);
}

const UNLOCK_PAGE_JS = PRIVATE_PAY_JS + `
const UNLOCK_ID="__UNLOCK_ID__";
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
async function api(path,body){const r=await fetch(path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});const d=await r.json().catch(()=>({}));return{r,d}}
async function connect(){
  if(account?.address)return account;
  say("Detecting wallet...");
  const mod=await import("/assets/wallet.js?v=0.15.2");
  const store=mod.createStore();let wallets=store.getWallets();
  for(let i=0;i<20&&!wallets.length;i++){await new Promise(r=>setTimeout(r,500));store._refreshInjectedWallets?.();wallets=store.getWallets()}
  const wallet=wallets[0];
  if(!wallet)throw new Error("No Starknet wallet detected. Unlock Ready/Xverse, allow this site, then retry.");
  const provider=new mod.RpcProvider({nodeUrl:"https://starknet-sepolia-rpc.publicnode.com"});
  say("Approve the connection in "+(wallet.name||"your wallet")+". This only connects the site.");
  account=await mod.WalletAccountV6.connect(provider,wallet);
  if(!account?.address)throw new Error("Wallet connected without an address.");
  try{
    const request=wallet.features?.["starknet:walletApi"]?.request?.bind(wallet.features["starknet:walletApi"]);
    if(request){
      const chainId=await request({type:"wallet_requestChainId"});
      const sepolia="0x534e5f5345504f4c4941";
      if(String(chainId).toLowerCase()!==sepolia&&String(chainId)!=="SN_SEPOLIA"){
        say("Approve switching to Starknet Sepolia...");
        await request({type:"wallet_switchStarknetChain",params:{chainId:sepolia}});
      }
    }
  }catch(e){if(/Sepolia/.test(String(e?.message||e)))throw e}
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
  const a=document.createElement("a");
  a.href=URL.createObjectURL(blob);
  a.download=String(meta.name||"ownerz-file").replace(/[\\/:*?"<>|]/g,"_");
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
  showClaimToken();say("Unlocked and downloaded: "+a.download+". Payout is owed to the seller address from escrow. Save your claim token below to re-download within the window.");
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
    if(pending?.intent&&pending.mode===mode&&pending.intent.expires_at>Date.now()/1000+60){intent=pending.intent;say("Reusing your pending "+mode+" payment intent. Checking balances before paying...")}
    else{
      say("Creating "+mode+" payment intent...");
      const {r,d}=await api("/api/unlock/"+UNLOCK_ID+"/intent",{payer_address:acct.address,mode,password_proof:await passwordProof()});
      if(!r.ok)throw new Error(d.detail||"Could not create payment intent");
      intent=d;pending={intent_id:intent.intent_id,claim_token:intent.claim_token,mode,intent,payer_address:acct.address};save();showClaimToken();
    }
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
  try{await api("/api/unlock/"+UNLOCK_ID+"/intent/release",{intent_id:pending.intent_id,payer_address:pending.payer_address||account?.address||""})}catch{}
  pending=null;save();
}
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
