import * as hash from "./starknet-hash";
import { getMessageHash } from "./starknet-hash";
import { creditTopup, id, issueSessionCredential, now } from "./core";
import { recordAuditEvent } from "./security";
import { createWebSession } from "./session";
import { decryptResult, hashMatchesStored, timingSafeEqual } from "./crypto";
import { OwnerzError, type Env } from "./types";
import {
  assertNetworkMatchesChainId,
  chainIdForNetwork,
  credentialNetwork,
  parseNetwork,
  requireNetworkEnabled,
  resolveNetworkConfig,
  type Network,
} from "./network";
import {
  computePrivateIntentCommitment,
  computePrivateIntentCommitmentV3,
  computeTopupIntentHash,
  normalizeIntentHash,
  normalizeStarknetAddressOrNull,
  resolvePaymentConfig,
  verifyPaymentReceivedReceipt,
  verifyPrivatePaymentReceipt,
  type StarknetTransactionReceipt,
} from "./payments";

export function normalizeAddress(address: string): string {
  // Bound before string work; the zero address is never a wallet.
  if (typeof address !== "string" || address.length > 128) {
    throw new OwnerzError("invalid_wallet", "Invalid Starknet wallet address");
  }
  const value = address.trim().toLowerCase();
  if (!/^0x[0-9a-f]{1,64}$/.test(value) || /^0x0+$/.test(value)) {
    throw new OwnerzError("invalid_wallet", "Invalid Starknet wallet address");
  }
  return `0x${value.slice(2).padStart(64, "0")}`;
}

export function challengeTypedData(env: Env, nonce: string, expiresAt: number, network: Network = "starknet-sepolia") {
  // The signed SNIP-12 challenge binds the network twice (slice 0.4):
  // the domain chainId and an explicit network field in the message, so
  // a signature for one network can never open a session on another.
  return {
    types: {
      StarknetDomain: [
        { name: "name", type: "shortstring" },
        { name: "version", type: "shortstring" },
        { name: "chainId", type: "shortstring" },
        { name: "revision", type: "shortstring" },
      ],
      OwnerzChallenge: [
        { name: "purpose", type: "shortstring" },
        { name: "network", type: "shortstring" },
        { name: "nonce", type: "felt" },
        { name: "expires", type: "felt" },
      ],
    },
    primaryType: "OwnerzChallenge",
    domain: { name: "Ownerz", version: "1", chainId: chainIdForNetwork(network), revision: "1" },
    message: { purpose: "mcp_key", network, nonce, expires: expiresAt },
  };
}

async function rpc(env: Env, method: string, params: unknown, network: Network = "starknet-sepolia"): Promise<any> {
  const rpcUrl = resolveNetworkConfig(env, network).rpcUrl;
  if (!rpcUrl) {
    throw new OwnerzError("starknet_rpc_error", `No Starknet RPC is configured for ${network}`, 502);
  }
  let response: Response;
  try {
    response = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
        ? AbortSignal.timeout(10_000) : undefined,
    });
  } catch {
    throw new OwnerzError("starknet_rpc_error", "Starknet RPC request failed", 502);
  }
  // Bound the response before parsing: receipts are small, and a
  // misbehaving endpoint must not force an unbounded allocation.
  const text = await response.text().catch(() => "");
  if (text.length > 4_000_000) {
    throw new OwnerzError("starknet_rpc_error", "Starknet RPC response too large", 502);
  }
  let body: any;
  try { body = JSON.parse(text); } catch { body = null; }
  if (!response.ok || !body || typeof body !== "object" || body.error) {
    const message = typeof body?.error?.message === "string"
      ? body.error.message.slice(0, 200) : "Starknet RPC request failed";
    throw new OwnerzError("starknet_rpc_error", message, 502);
  }
  return body.result;
}

export async function createChallenge(env: Env, walletAddress: string, networkInput?: unknown) {
  // Sign-in is bound to the selected enabled network.
  const network = requireNetworkEnabled(
    networkInput === undefined || networkInput === null
      ? "starknet-sepolia"
      : parseNetwork(networkInput),
  );
  const address = normalizeAddress(walletAddress);
  const challengeId = id("chal");
  // Nonce from raw random bytes (120 bits, safely below the Stark prime),
  // never derived by filtering a base64 token down to hex-looking chars.
  const nonce = `0x${[...crypto.getRandomValues(new Uint8Array(15))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  const expiresAt = now() + 300;
  // Prune expired rows for this wallet and cap live challenges
  // atomically (20 = the fixed-window boundary of the 10-per-10-min
  // per-wallet rate limit, so legitimate retries never bind first).
  await env.DB.prepare("DELETE FROM wallet_challenges WHERE wallet_address = ? AND expires_at <= ?")
    .bind(address, now()).run();
  const issued = await env.DB.prepare(
    `INSERT INTO wallet_challenges (id, wallet_address, nonce, expires_at, created_at, network)
     SELECT ?, ?, ?, ?, ?, ?
      WHERE (SELECT COUNT(*) FROM wallet_challenges
              WHERE wallet_address = ? AND used_at IS NULL AND expires_at > ?) < 20`,
  ).bind(challengeId, address, nonce, expiresAt, now(), network, address, now()).run();
  if (!issued.meta.changes) {
    throw new OwnerzError("rate_limited", "Too many wallet challenges requested; wait and retry", 429);
  }
  return {
    challenge_id: challengeId,
    network,
    chain_id: chainIdForNetwork(network),
    wallet_address: address,
    expires_at: expiresAt,
    typed_data: challengeTypedData(env, nonce, expiresAt, network),
  };
}

const STARK_PRIME = (1n << 251n) + 17n * (1n << 192n) + 1n;

function feltToHex(value: unknown): string {
  let parsed: bigint;
  if (typeof value === "bigint") parsed = value;
  else if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) throw new Error("unsafe number");
    parsed = BigInt(value);
  } else if (typeof value === "string") {
    // A felt is at most 63 hex digits (65 with 0x) or 76 decimal
    // digits; bound before BigInt parses an oversize string.
    if (value.length > 128) throw new Error("not a felt");
    const text = value.trim();
    if (/^0x[0-9a-f]{1,64}$/i.test(text)) parsed = BigInt(text);
    else if (/^[0-9]{1,76}$/.test(text)) parsed = BigInt(text);
    else throw new Error("not a felt");
  } else throw new Error("not a felt");
  if (parsed < 0n || parsed >= STARK_PRIME) throw new Error("felt out of range");
  return `0x${parsed.toString(16)}`;
}

/**
 * Wallets return SNIP-12 signatures in several shapes: a felt array
 * (hex or decimal strings, bigints), { r, s }, a wrapper such as
 * { signature: [...] } / { result: [...] }, or an object with numeric
 * keys (Ready smart-account signatures can carry 9 parts). Normalize
 * every shape to canonical hex felts; never log signature values.
 */
export function normalizeSignature(input: unknown): string[] {
  let value: unknown = input;
  for (let depth = 0; depth < 4; depth++) {
    if (Array.isArray(value)) break;
    if (value && typeof value === "object") {
      const record = value as Record<string, unknown>;
      if ("signature" in record) { value = record.signature; continue; }
      if ("result" in record) { value = record.result; continue; }
      if ("r" in record && "s" in record) { value = [record.r, record.s]; break; }
      const keys = Object.keys(record);
      if (keys.length && keys.length <= 32 && keys.every((key) => /^[0-9]{1,3}$/.test(key))) {
        value = keys.sort((a, b) => Number(a) - Number(b)).map((key) => record[key]);
        break;
      }
    }
    break;
  }
  if (!Array.isArray(value) || !value.length || value.length > 32) {
    throw new OwnerzError("invalid_signature", "Signature must be an array of Starknet felts", 401);
  }
  // Bound the flattened total too: one nested array must not smuggle
  // an unbounded felt list past the top-level length check.
  const parts: unknown[] = [];
  for (const part of value) {
    if (Array.isArray(part)) {
      if (parts.length + part.length > 32) {
        throw new OwnerzError("invalid_signature", "Signature must be an array of Starknet felts", 401);
      }
      parts.push(...part);
    } else {
      parts.push(part);
    }
  }
  if (!parts.length || parts.length > 32) {
    throw new OwnerzError("invalid_signature", "Signature must be an array of Starknet felts", 401);
  }
  try {
    return parts.map(feltToHex);
  } catch {
    throw new OwnerzError("invalid_signature", "Signature must be an array of Starknet felts", 401);
  }
}

export async function verifyChallenge(env: Env, challengeId: string, walletAddress: string, rawSignature: unknown, requestId?: string) {
  const address = normalizeAddress(walletAddress);
  // Bound every input before the DB lookup and the RPC call.
  if (typeof challengeId !== "string" || !challengeId || challengeId.length > 128) {
    throw new OwnerzError("challenge_expired", "Wallet challenge is missing, used, or expired", 401);
  }
  const signature = normalizeSignature(rawSignature);
  const challenge = await env.DB.prepare("SELECT * FROM wallet_challenges WHERE id = ? AND wallet_address = ?")
    .bind(challengeId, address).first<Record<string, unknown>>();
  const challengeExpires = Number(challenge?.expires_at);
  if (!challenge || challenge.used_at || !Number.isFinite(challengeExpires) || challengeExpires <= now()
      || typeof challenge.nonce !== "string" || !/^0x[0-9a-f]{1,64}$/i.test(challenge.nonce)) {
    throw new OwnerzError("challenge_expired", "Wallet challenge is missing, used, or expired", 401);
  }
  const network = credentialNetwork(challenge.network ?? "starknet-sepolia");
  if (!network) {
    throw new OwnerzError("challenge_expired", "Wallet challenge is missing, used, or expired", 401);
  }
  requireNetworkEnabled(network);
  const messageHash = getMessageHash(
    challengeTypedData(env, String(challenge.nonce), Number(challenge.expires_at), network) as any,
    address,
  );
  const result = await rpc(env, "starknet_call", {
    request: {
      contract_address: address,
      entry_point_selector: hash.getSelectorFromName("isValidSignature"),
      calldata: [messageHash, `0x${signature.length.toString(16)}`, ...signature],
    },
    block_id: "latest",
  }, network);
  // Parse the RPC result defensively: a malformed or oversize first
  // element is an invalid signature, never an unhandled throw.
  let valid = false;
  if (Array.isArray(result) && result.length > 0 && result.length <= 32) {
    try {
      const first = result[0];
      valid = (typeof first === "string" && first.length <= 80 && /^0x[0-9a-f]+$/i.test(first.trim())
        || typeof first === "number" && Number.isSafeInteger(first))
        && BigInt(first) !== 0n;
    } catch { valid = false; }
  }
  if (!valid) throw new OwnerzError("invalid_signature", "Wallet signature verification failed", 401);
  const used = await env.DB.prepare(
    "UPDATE wallet_challenges SET used_at = ? WHERE id = ? AND used_at IS NULL",
  ).bind(now(), challengeId).run();
  if (!used.meta.changes) throw new OwnerzError("challenge_used", "Wallet challenge was already used", 409);
  const issued = await issueSessionCredential(env, address, network);
  // Sign once, then reconnect with the session cookie. The raw session
  // token travels only in the Set-Cookie header the route adds; the route
  // strips _session_token from the JSON body. No API-key plaintext is
  // minted or returned by sign-in.
  const session = await createWebSession(env, String(issued.account_id), issued.key_id, address, network);
  await recordAuditEvent(env, {
    accountId: String(issued.account_id),
    actorType: "account",
    eventType: "session.created",
    outcome: "completed",
    requestId,
    subject: session.sessionId,
    metadata: { auth_method: "session" },
  }).catch(() => undefined);
  const { key_id: _internalKeyId, ...publicIssued } = issued;
  return { ...publicIssued, session_expires_at: session.expiresAt, _session_token: session.token };
}

export async function verifyTopup(
  env: Env,
  accountId: string,
  walletAddress: string,
  intentId: string,
  txHash: string,
  deps: {
    /** Credential network of the caller; intent must belong to it. */
    expectedNetwork?: Network;
    fetchReceipt?: (txHash: string) => Promise<StarknetTransactionReceipt>;
    /** Escrow status on-chain: 0 none, 1 held, 2 released, 3 refunded. */
    fetchEscrowStatus?: (checkout: string, intentHash: string) => Promise<number>;
    nowSeconds?: number;
  } = {},
) {
  if (typeof txHash !== "string" || txHash.length > 66 || !/^0x[0-9a-f]{1,64}$/i.test(txHash)) {
    throw new OwnerzError("invalid_tx_hash", "Invalid transaction hash");
  }
  if (typeof intentId !== "string" || !intentId || intentId.length > 128
      || typeof accountId !== "string" || !accountId || accountId.length > 128) {
    throw new OwnerzError("intent_not_found", "Payment intent not found", 404);
  }
  const intent = await env.DB.prepare("SELECT * FROM payment_intents WHERE id = ? AND account_id = ?")
    .bind(intentId, accountId).first<Record<string, unknown>>();
  if (!intent) throw new OwnerzError("intent_not_found", "Payment intent not found", 404);
  // Intent network/chain consistency + caller network, before any RPC
  // work (slice 0.5). A mainnet or mismatched intent fails closed here.
  const network = requireNetworkEnabled(
    assertNetworkMatchesChainId(intent.network ?? "starknet-sepolia", intent.chain_id),
  );
  if (deps.expectedNetwork && deps.expectedNetwork !== network) {
    throw new OwnerzError("network_mismatch", "This payment intent belongs to a different network than your credential and cannot be credited here. No credits were charged.", 403, { network, requested_network: deps.expectedNetwork });
  }
  // Tx replay: a hash already bound to another intent (any network)
  // can never credit this one.
  const txOwner = await env.DB.prepare(
    "SELECT id FROM payment_intents WHERE tx_hash = ? AND id <> ? LIMIT 1",
  ).bind(txHash.toLowerCase(), intentId).first<Record<string, unknown>>().catch(() => null);
  if (txOwner) {
    throw new OwnerzError("tx_replay", "This transaction hash already credited a different payment intent and cannot be replayed. No credits were charged.", 409, { network });
  }
  if (intent.status === "credited") return creditTopup(env, accountId, intentId, String(intent.tx_hash), network);
  if (intent.status !== "pending") {
    throw new OwnerzError("intent_not_creditable", `Payment intent in status ${String(intent.status).slice(0, 32)} cannot be credited`, 409);
  }
  const nowSeconds = deps.nowSeconds ?? now();
  if (!Number.isFinite(nowSeconds)) {
    throw new OwnerzError("intent_not_creditable", "Payment intent cannot be credited", 409);
  }
  // Unknown payment modes fail closed; only the two written modes
  // (public rows carry NULL, private rows carry private_strk20) verify.
  const paymentMode = intent.payment_mode ?? "public";
  if (paymentMode !== "public" && paymentMode !== "private_strk20") {
    throw new OwnerzError("intent_not_creditable", "Payment intent has an unknown payment mode and cannot be credited", 409);
  }
  const isPrivate = paymentMode === "private_strk20";
  // Corrupt numeric fields fail closed before any hash, BigInt, or RPC
  // work: NaN amounts otherwise throw unhandled or compare false.
  const credits = Number(intent.credits);
  const amountMicroUsdc = Number(intent.amount_micro_usdc);
  const amountAtomic = String(intent.amount_atomic ?? intent.amount_micro_usdc);
  const intentExpiresAt = Number(intent.expires_at);
  const intentCreatedAt = Number(intent.created_at);
  const currency = intent.currency ?? "USDC";
  if (!Number.isSafeInteger(credits) || credits < 0
      || !Number.isSafeInteger(amountMicroUsdc) || amountMicroUsdc < 0
      || !/^[0-9]{1,30}$/.test(amountAtomic)
      || !Number.isFinite(intentExpiresAt) || intentExpiresAt < 0
      || !Number.isFinite(intentCreatedAt) || intentCreatedAt < 0
      || (currency !== "USDC" && currency !== "STRK")) {
    throw new OwnerzError("intent_not_checkout_bound", "Stored payment intent is corrupt and cannot be credited", 409);
  }
  // Mainnet/mismatched intents were rejected above, before any escrow RPC.
  // A payment made before expiry stays creditable after expiry while the
  // escrow still holds it (status HELD). Only a refunded/released escrow
  // closes the intent; the receipt check below still binds amount, payer,
  // token, and the exact expiry the payer committed to on-chain.
  const intentExpired = !isPrivate && intentExpiresAt <= nowSeconds;

  // Legacy wallet-transfer intents (no checkout/intent hash) are never
  // credited under the escrow model, and no personal wallet is a fallback.
  // Stored address/hash fields are bounded before normalization so a
  // corrupt row cannot force unbounded string work.
  const storedField = (value: unknown) =>
    typeof value === "string" && value.length <= 128 ? value : "";
  const checkoutContractAddress = normalizeStarknetAddressOrNull(
    storedField(intent.checkout_contract_address),
  );
  const intentHash = normalizeIntentHash(storedField(intent.intent_hash));
  const payerAddress = normalizeStarknetAddressOrNull(
    intent.payer_address == null ? walletAddress : storedField(intent.payer_address),
  );
  const tokenAddress = normalizeStarknetAddressOrNull(storedField(intent.token_address));
  if (!checkoutContractAddress || !intentHash || !payerAddress || !tokenAddress) {
    throw new OwnerzError(
      "intent_not_checkout_bound",
      "Payment intent is not bound to the Ownerz Checkout contract and cannot be credited",
      409,
    );
  }
  if (!isPrivate && payerAddress !== normalizeAddress(walletAddress)) {
    throw new OwnerzError("payer_mismatch", "Payment intent belongs to a different payer wallet", 403);
  }
  if (intentExpired) {
    const fetchEscrowStatus = deps.fetchEscrowStatus ?? (async (checkout: string, hash_: string) => {
      const result = await rpc(env, "starknet_call", {
        request: {
          contract_address: checkout,
          entry_point_selector: hash.getSelectorFromName("get_payment"),
          calldata: [hash_],
        },
        block_id: "latest",
      }, network) as string[];
      // PaymentView: payer, token, amount_low, amount_high, expiry, status, is_private
      const status = Array.isArray(result) ? result[network === "starknet-mainnet" ? 6 : 5] : undefined;
      if (typeof status !== "string" || status.length > 80 || !/^0x[0-9a-f]+$/i.test(status)) {
        throw new OwnerzError("starknet_rpc_error", "Starknet RPC returned a malformed escrow status", 502);
      }
      return Number(BigInt(status));
    });
    const escrowStatus = await fetchEscrowStatus(checkoutContractAddress, intentHash);
    if (escrowStatus !== 1) {
      throw new OwnerzError("intent_expired", "Payment intent expired and the escrow no longer holds the funds; refund from the checkout contract under its expiry rules", 410);
    }
  }
  if (isPrivate) {
    const helperAddress = normalizeStarknetAddressOrNull(storedField(intent.helper_address));
    const intentCommitment = normalizeIntentHash(storedField(intent.intent_commitment));
    if (!helperAddress || !intentCommitment || !timingSafeEqual(intentCommitment, intentHash)) {
      throw new OwnerzError("intent_not_checkout_bound", "Private intent is missing its helper or commitment binding", 409);
    }
    // Accept the current helper and, during a helper rotation, the
    // previous helper. An intent stores the helper address from quote
    // time. Rotating the configured helper (for example v3 to v4)
    // must not break receipt checks for intents paid through the old
    // helper. New quotes always use the current helper. Clear the
    // previous-helper variable after old intents expire or settle.
    const currentHelper = normalizeStarknetAddressOrNull(resolveNetworkConfig(env, network).strk20HelperAddress);
    const previousHelper = normalizeStarknetAddressOrNull(
      network === "starknet-mainnet" ? env.MAINNET_STRK20_HELPER_PREVIOUS_ADDRESS : env.STRK20_HELPER_PREVIOUS_ADDRESS,
    );
    if (helperAddress !== currentHelper && helperAddress !== previousHelper) {
      throw new OwnerzError("helper_mismatch", "Private intent helper does not match the configured Ownerz STRK20 helper", 409);
    }
    // Server-side secret integrity: decrypt only here, never log or return it.
    if (typeof intent.secret_ciphertext !== "string" || !intent.secret_ciphertext
        || intent.secret_ciphertext.length > 65_536
        || typeof intent.secret_iv !== "string" || !intent.secret_iv || intent.secret_iv.length > 1024
        || typeof intent.secret_hash !== "string" || intent.secret_hash.length > 128) {
      throw new OwnerzError("private_secret_missing", "Private intent secret material is missing", 409);
    }
    let decrypted: { secret?: string; intent_id?: string };
    try {
      decrypted = await decryptResult(env, intent.secret_ciphertext, intent.secret_iv) as { secret?: string; intent_id?: string };
    } catch {
      throw new OwnerzError("private_secret_mismatch", "Private intent secret does not match its stored hash", 409);
    }
    if (!decrypted || typeof decrypted.secret !== "string" || !decrypted.secret
        || decrypted.secret.length > 256 || decrypted.intent_id !== intentId
        || !(await hashMatchesStored(decrypted.secret, intent.secret_hash))) {
      throw new OwnerzError("private_secret_mismatch", "Private intent secret does not match its stored hash", 409);
    }
    const beneficiaryForCommitment = normalizeStarknetAddressOrNull(storedField(intent.beneficiary_address)) ?? resolvePaymentConfig(env, network).beneficiaryAddress;
    const recomputedCommitment = network === "starknet-mainnet" && beneficiaryForCommitment
      ? computePrivateIntentCommitmentV3(decrypted.secret, beneficiaryForCommitment, tokenAddress, BigInt(amountAtomic))
      : computePrivateIntentCommitment(decrypted.secret);
    if (!timingSafeEqual(recomputedCommitment, intentCommitment)) {
      throw new OwnerzError("intent_commitment_mismatch", "Stored private intent does not match its commitment", 409);
    }
    const beneficiaryAddress =
      normalizeStarknetAddressOrNull(storedField(intent.beneficiary_address)) ??
      resolvePaymentConfig(env, network).beneficiaryAddress;
    if (!beneficiaryAddress) throw new OwnerzError("topup_not_configured", "Escrow beneficiary is not configured server-side", 503);
    const receipt = deps.fetchReceipt
      ? await deps.fetchReceipt(txHash)
      : (await rpc(env, "starknet_getTransactionReceipt", { transaction_hash: txHash }, network)) as StarknetTransactionReceipt;
    const result = verifyPrivatePaymentReceipt(receipt, {
      checkoutContractAddress,
      helperAddress,
      intentCommitment,
      tokenAddress,
      amountMicroUsdc: BigInt(amountAtomic),
      intentCreatedAt,
      intentExpiresAt,
      beneficiaryAddress,
      requireBeneficiary: network === "starknet-mainnet",
      txHash,
      nowSeconds,
    });
    if (!result.ok) {
      const status = result.code === "payment_not_final" ? 409 : result.code.includes("expired") ? 410 : 402;
      throw new OwnerzError(result.code, result.message, status);
    }
    return creditTopup(env, accountId, intentId, txHash, network);
  }
  // Recompute the commitment from stored fields: a tampered amount, token,
  // checkout, payer, credits, or expiry cannot verify against the hash the
  // payer passed to the contract.
  const recomputed = await computeTopupIntentHash({
    intentId,
    accountId,
    payerAddress,
    credits,
    amountMicroUsdc,
    currency: currency === "STRK" ? "STRK" as const : "USDC" as const,
    amountAtomic,
    tokenAddress,
    checkoutContractAddress,
    chainId: String(intent.chain_id),
    expiresAt: intentExpiresAt,
  });
  if (!timingSafeEqual(recomputed, intentHash)) {
    throw new OwnerzError("intent_hash_mismatch", "Stored payment intent does not match its intent hash", 409);
  }
  // Beneficiary is server-side only: snapshot on the intent first, then
  // current server configuration. It is checked in the event, never returned.
  const beneficiaryAddress =
    normalizeStarknetAddressOrNull(storedField(intent.beneficiary_address)) ??
    resolvePaymentConfig(env, network).beneficiaryAddress;
  if (!beneficiaryAddress) {
    throw new OwnerzError("topup_not_configured", "Escrow beneficiary is not configured server-side", 503);
  }

  const receipt = deps.fetchReceipt
    ? await deps.fetchReceipt(txHash)
    : (await rpc(env, "starknet_getTransactionReceipt", { transaction_hash: txHash }, network)) as StarknetTransactionReceipt;
  const result = verifyPaymentReceivedReceipt(receipt, {
    checkoutContractAddress,
    intentHash,
    payerAddress,
    tokenAddress,
    amountMicroUsdc: BigInt(amountAtomic),
    expiresAt: intentExpiresAt,
    beneficiaryAddress,
    requireBeneficiary: network === "starknet-mainnet",
    txHash,
    // Wall-clock expiry already handled via escrow HELD check above.
    nowSeconds: intentExpired ? undefined : nowSeconds,
  });
  if (!result.ok) {
    const status = result.code === "payment_not_final" ? 409 : result.code === "intent_expired" ? 410 : 402;
    throw new OwnerzError(result.code, result.message, status);
  }
  return creditTopup(env, accountId, intentId, txHash, network);
}
