import { findTool, quoteCredits } from "./catalog";
import { creditsToUsd, TOPUP_PACKS } from "./pricing";
import { decryptResult, encryptResult, randomToken, sha256Hex, sha512Hex, hashMatchesStored, signReceipt, tokenHashCandidates, tokenHashHex } from "./crypto";
import {
  amountAtomicForCredits,
  amountMicroUsdcForCredits,
  formatAtomicAmount,
  getStrkRateQuote,
  normalizeTopupCurrency,
  SEPOLIA_STRK_ADDRESS,
  type StrkRateQuote,
  type TopupCurrency,
  canonicalFelt,
  computePrivateIntentCommitment,
  computePrivateIntentCommitmentV3,
  computeTopupIntentHash,
  normalizeStarknetAddressOrNull,
  OPEN_NOTE_DUST_ATOMIC,
  STRK20_POOL_FEE_STRK_ATOMIC,
  PRIVATE_HELPER_EXPIRY_WINDOW_SECONDS,
  PRIVATE_INTENT_TTL_SECONDS,
  resolvePaymentConfig,
} from "./payments";
import { runDeterministicTool } from "./tools";
import { authenticateSession } from "./session";
import { authenticateOAuthToken } from "./oauth";
import { OwnerzError, type AuthContext, type Env } from "./types";
import { dailyCapFor, validateToolInput, validatedMedia, validatedMediaBytes } from "./tokenomics";
import { fetchTranscribeMedia } from "./tools/transcribe-video";
import { toBase64 } from "./crypto";
import { consumeRateLimit, recordAuditEvent } from "./security";
import { insertSplitStatement, planToolRevenueSplit } from "./tool-revenue";
import { assertLedgerReferenceNetwork } from "./balances";
import { assertToolAvailableOnNetwork, trialEligibleForTool } from "./tool-cost";
import { assertRailEnabled, assertValueCaps } from "./ops-guard";
import {
  assertNetworkMatchesChainId,
  authNetwork,
  chainIdForNetwork,
  credentialNetwork,
  NETWORKS,
  DEFAULT_NETWORK,
  requireNetworkEnabled,
  resolveNetworkConfig,
  type Network,
} from "./network";
import {
  ensureBalanceRow,
  getNetworkBalance,
  refundReservation,
  releaseReservation,
  reserveCredits,
  settleReservationStatement,
  syncMirrorStatement,
} from "./balances";

/** Single debit/refund helper for every credit-spending path (Phase 0
 *  slice 0.2). Implementation lives in src/balances.ts to avoid an
 *  import cycle with tool-revenue; this is the core entry point. */
export { availableCredits, debitCredits, refundCredits, getNetworkBalance, expireTrialLots, sweepExpiredTrialLots } from "./balances";
export type { CreditSplit, Funding, NetworkBalance } from "./balances";

const now = () => Math.floor(Date.now() / 1000);
const id = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;

export async function authenticate(env: Env, request: Request): Promise<AuthContext | null> {
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  // No Bearer token: fall back to the persistent web session cookie
  // (sign once, reconnect without signing). Bearer wins when sent.
  if (!token) return authenticateSession(env, request);
  // MCP OAuth 2.1 access tokens are audience-bound to the MCP resource:
  // they authenticate /mcp only, never the HTTP API or key management.
  if (token.startsWith("ownerz_oat_")) {
    const url = new URL(request.url);
    if (url.pathname !== "/mcp") return null;
    return authenticateOAuthToken(env, token, `${url.origin}/mcp`);
  }
  // Dual lookup: new keys store a SHA-512 hash, pre-migration keys SHA-256.
  const row = await env.DB.prepare(
    `SELECT k.id AS api_key_id, k.account_id, k.scopes, k.spending_cap_credits, k.kind, k.network, k.expires_at, k.revoked_at,
            a.wallet_address, a.deleted_at
       FROM api_keys k JOIN accounts a ON a.id = k.account_id
      WHERE k.key_hash IN (?, ?)`,
  ).bind(...await tokenHashCandidates(token)).first<Record<string, unknown>>();
  if (!row || row.deleted_at || row.revoked_at || Number(row.expires_at) <= now()) return null;
  // Internal backing rows (web session / OAuth grant) are never bearer
  // keys, even if their unusable key material were somehow presented.
  const kind = String(row.kind ?? "user") === "api_key" ? "user" : String(row.kind ?? "user");
  if (kind !== "user" && kind !== "trial") return null;
  // The credential row is the only source of network (slice 0.4); a
  // corrupt network value fails closed instead of defaulting to Sepolia.
  const network = credentialNetwork(row.network ?? "starknet-sepolia");
  if (!network) return null;
  return {
    accountId: String(row.account_id),
    apiKeyId: String(row.api_key_id),
    walletAddress: String(row.wallet_address),
    scopes: JSON.parse(String(row.scopes)) as string[],
    spendingCapCredits: Number(row.spending_cap_credits),
    authMethod: "api_key",
    apiKeyKind: kind as AuthContext["apiKeyKind"],
    network,
  };
}

export function requireScope(auth: AuthContext, scope: string): void {
  if (!auth.scopes.includes(scope)) {
    throw new OwnerzError("insufficient_scope", `This credential does not carry the ${scope} scope.`, 403);
  }
}

export function requireAuth(auth: AuthContext | null): AuthContext {
  if (!auth) throw new OwnerzError("unauthorized", "A valid Ownerz API key is required", 401);
  return auth;
}

export async function getBalance(env: Env, auth: AuthContext) {
  // Per-network balance (Phase 0 slice 0.2): reads account_balances for
  // the credential's network. Mainnet reads as a lazy zero row; it is
  // never debitable while mainnet is hard-disabled.
  const balance = await getNetworkBalance(env, auth.accountId, authNetwork(auth));
  return {
    network: balance.network,
    available_credits: balance.available_credits,
    balance_credits: balance.balance_credits,
    reserved_credits: balance.reserved_credits,
    spent_credits: balance.spent_credits,
    // Trial spend-wall split: paid credits never expire and fund
    // everything; trial credits expire and fund non-metered runs only.
    paid_credits: balance.paid_credits,
    trial_credits: balance.trial_credits,
    trial_expires_at: balance.trial_expires_at,
  };
}

export function quote(
  toolId: string,
  input: Record<string, unknown>,
  network: Network = DEFAULT_NETWORK,
) {
  const tool = findTool(toolId);
  if (!tool) throw new OwnerzError("tool_not_found", `Unknown tool: ${toolId}`, 404);
  // Slice 0.6: metered-provider tools are mainnet-only. Quote rejects
  // on Sepolia before pricing, exactly like run, with no charge. The
  // network comes from the credential (or the Sepolia default for the
  // public quote endpoint), never from the request body.
  assertToolAvailableOnNetwork(tool.id, network);
  const credits = quoteCredits(tool, input);
  // A transcribe URL is not fetched at quote time (that would make the
  // quote endpoint an unauthenticated fetcher), so its quote is the
  // 10-minute maximum. The run path pre-analyzes the fetched media
  // before reserving credits and charges the exact detected minutes.
  const urlTranscribe = tool.id === "transcribe_video" && Boolean(String(input.url ?? "").trim());
  return {
    tool_id: tool.id,
    credits,
    ...(urlTranscribe ? {
      credits_is_maximum: true,
      quote_note: "Maximum for the 10-minute cap. Duration is auto-detected from the media before charging; the exact charge is 5 credits for the first minute + 2 per extra started minute, and media over 10 minutes is rejected with no charge.",
    } : {}),
    usd_reference: creditsToUsd(credits),
    equivalence: "100 credits are priced at 1 USDC for top-ups and shown as ~USD 1 estimated reference; 1 credit ≈ ~USD 0.01",
    currency: "OWNERZ_CREDIT",
    privacy_level: tool.privacyLevel,
    content_access: tool.contentAccess,
    retention: tool.retention,
    provider: tool.provider,
    network,
    marginal_cost: tool.marginal_cost,
    trial_credits_eligible: trialEligibleForTool(tool.id),
    networks: tool.networks,
    execution: tool.execution ?? "hosted",
    expires_at: now() + 300,
  };
}

/** Receipt view with persisted ML-DSA-44 co-signature. Rows issued
 * before migration 0043 (or on a pre-migration database) are re-signed
 * over the exact stored payload so retrieval still carries PQC when
 * the runtime supports it; the classical signature stays authoritative. */
export async function receiptView(env: Env, row: Record<string, unknown>) {
  const payload = JSON.parse(String(row.payload_json));
  let pqc: unknown = null;
  if (typeof row.pqc_signature === "string" && row.pqc_signature
      && typeof row.pqc_public_key_spki === "string" && row.pqc_public_key_spki) {
    pqc = { algorithm: "ML-DSA-44", signature: row.pqc_signature, public_key_spki: row.pqc_public_key_spki };
  } else if (row.algorithm === "Ed25519") {
    const resigned = await signReceipt(env, payload).catch(() => null);
    if (resigned?.pqc) pqc = resigned.pqc;
  }
  return {
    receipt_id: row.id,
    network: row.network ?? "starknet-sepolia",
    payload,
    signature: row.signature,
    algorithm: row.algorithm,
    public_key_jwk: env.RECEIPT_PUBLIC_KEY_JWK ? JSON.parse(env.RECEIPT_PUBLIC_KEY_JWK) : null,
    ...(pqc ? { pqc } : {}),
  };
}

async function createReceipt(env: Env, accountId: string, network: Network, kind: string, referenceId: string, payload: Record<string, unknown>) {
  // One reference, one network (slice 0.3): replaying a job/intent
  // reference on a second network is rejected, never a second receipt.
  const prior = await env.DB.prepare(
    "SELECT network FROM receipts WHERE kind = ? AND reference_id = ? LIMIT 1",
  ).bind(kind, referenceId).first<Record<string, unknown>>().catch(() => null);
  if (prior && credentialNetwork(prior.network) && prior.network !== network) {
    throw new OwnerzError(
      "cross_network_replay",
      "This reference already has a receipt on a different network and cannot be replayed here. No credits were charged.",
      409,
      { network },
    );
  }
  const receiptId = id("rcpt");
  // Payload v2 (slice 0.3): the signed payload binds the network and
  // chain. Legacy v1 receipts (no network field, Sepolia by construction)
  // still verify; see src/tools/verify-receipt.ts.
  const fullPayload = { schema_version: "ownerz.receipt.v2", receipt_id: receiptId, kind, reference_id: referenceId, network, chain_id: chainIdForNetwork(network), issued_at: now(), billing_status: "settled", ...payload };
  const signed = await signReceipt(env, fullPayload);
  try {
    await env.DB.prepare(
      `INSERT OR IGNORE INTO receipts (id, account_id, kind, reference_id, payload_json, signature, algorithm, created_at, network, pqc_algorithm, pqc_signature, pqc_public_key_spki)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(receiptId, accountId, kind, referenceId, JSON.stringify(fullPayload), signed.signature, signed.algorithm, now(), network,
      signed.pqc?.algorithm ?? null, signed.pqc?.signature ?? null, signed.pqc?.public_key_spki ?? null).run();
  } catch {
    // Pre-migration 0043 database: classical columns only; receiptView
    // re-signs the stored payload on retrieval.
    await env.DB.prepare(
      `INSERT OR IGNORE INTO receipts (id, account_id, kind, reference_id, payload_json, signature, algorithm, created_at, network)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(receiptId, accountId, kind, referenceId, JSON.stringify(fullPayload), signed.signature, signed.algorithm, now(), network).run();
  }
  const row = await env.DB.prepare("SELECT * FROM receipts WHERE network = ? AND kind = ? AND reference_id = ?")
    .bind(network, kind, referenceId).first<Record<string, unknown>>();
  return row ? receiptView(env, row) : null;
}

export async function runTool(env: Env, auth: AuthContext, toolId: string, input: Record<string, unknown>, idempotencyKey: string) {
  if (!auth.scopes.includes("tools:run")) throw new OwnerzError("forbidden", "API key cannot run tools", 403);
  const network = requireNetworkEnabled(authNetwork(auth));
  // Core kill switch: MCP run_tool and HTTP /api/run share this path,
  // so an operational block stops both (no HTTP-only guard bypass).
  await assertRailEnabled(env, "tool_execution", network, { accountId: auth.accountId });
  if (!idempotencyKey || idempotencyKey.length > 128) {
    throw new OwnerzError("invalid_idempotency_key", "idempotency_key is required and must be at most 128 characters");
  }
  const tool = findTool(toolId);
  if (tool?.id === "private_agent") throw new OwnerzError("tool_not_executable", "private_agent is a chat session: use POST /api/private-agent/chat or open /agent. It is not a one-shot run_tool.", 400);
  if (tool?.id === "proton_translate") throw new OwnerzError("tool_not_executable", "proton_translate runs via POST /api/proton-translate or /app?tool=proton_translate so the session key never enters a job record.", 400);
  if (!tool || tool.id === "get_balance" || tool.execution === "local") throw new OwnerzError("tool_not_executable", tool?.execution === "local" ? `${toolId} runs in the local Ownerz Private Brain agent over a user-owned vault; the hosted service has no Proton Drive access` : `Unknown executable tool: ${toolId}`, 400);
  // Slice 0.6: metered-provider tools reject on Sepolia before input
  // validation, idempotency lookup, reservation, or any provider call.
  // No credits are charged and no job is created.
  assertToolAvailableOnNetwork(tool.id, network);
  // Validate before hashing, any database lookup, the transcribe URL
  // fetch, or any charge: hostile input is rejected without touching
  // storage or the network. An idempotent replay carries the same input
  // that already passed this check when the job was created.
  validateToolInput(tool, input);
  const inputHash = await sha512Hex(JSON.stringify(input));
  // Idempotency is scoped to (account, network, key) (slice 0.3): the
  // same key on another network is a different job, never a replay.
  const existing = await env.DB.prepare("SELECT * FROM jobs WHERE account_id = ? AND network = ? AND idempotency_key = ?")
    .bind(auth.accountId, network, idempotencyKey).first<Record<string, unknown>>();
  if (existing) {
    if (existing.tool_id !== toolId || !(await hashMatchesStored(JSON.stringify(input), existing.input_hash))) {
      throw new OwnerzError("idempotency_conflict", "Idempotency key was already used with different input", 409);
    }
    return jobResponse(env, existing);
  }

  const gatedEnabled =
    (tool.id === "remove_background" && env.IMAGES && env.REMOVE_BACKGROUND_ENABLED === "true") ||
    (tool.id === "ocr_image" && env.AI && env.OCR_ENABLED === "true") ||
    (tool.id === "website_screenshot" && env.BROWSER && env.SCREENSHOT_ENABLED === "true");
  if (tool.availability === "gated" && !gatedEnabled) {
    throw new OwnerzError("provider_not_enabled", `${toolId} is gated and not enabled yet. No credits were charged.`, 503);
  }
  // transcribe_video pre-analysis: URL media is fetched and its duration
  // proven from container structure before balance checks, daily caps,
  // credit reservation, or any provider call. Overlong or unverifiable
  // media is rejected here with no charge and no provider spend, and the
  // exact detected minutes are what gets reserved. The fetched bytes are
  // passed to the tool so it never refetches; inputHash above still binds
  // idempotency and the receipt to the caller's original input.
  let runInput = input;
  if (tool.id === "transcribe_video") {
    if (!env.AI || env.TRANSCRIBE_ENABLED !== "true") {
      throw new OwnerzError("provider_not_enabled", "transcribe_video is gated: the Workers AI provider is not enabled yet. No credits were charged.", 503);
    }
    const declared = validatedMedia(input);
    if (!declared.bytes) {
      const fetched = validatedMediaBytes(await fetchTranscribeMedia(declared.url!), declared.durationSeconds);
      runInput = { ...input, url: undefined, media_base64: toBase64(fetched.bytes!) };
    }
  }
  validateToolInput(tool, runInput);
  const credits = quoteCredits(tool, runInput);
  const trialEligible = trialEligibleForTool(tool.id);
  const preBalance = await getBalance(env, auth);
  if (credits > 0 && !trialEligible
      && preBalance.paid_credits < credits
      && preBalance.available_credits >= credits) {
    // Spend-wall: the balance covers this only with trial credits,
    // which never fund metered tools. Reject before reserve/provider.
    throw new OwnerzError(
      "trial_credits_not_spendable_on_metered_tool",
      "Trial credits cannot pay for metered tools. Top up mainnet credits to run it; trial credits cover non-metered tool runs for 14 days after the grant. No credits were charged.",
      402,
      {
        balance_credits: preBalance.available_credits,
        paid_credits: preBalance.paid_credits,
        trial_credits: preBalance.trial_credits,
        trial_expires_at: preBalance.trial_expires_at,
        estimated_cost_credits: credits,
        topup_tool: "create_topup",
      },
    );
  }
  if (preBalance.available_credits < credits) {
    throw new OwnerzError("insufficient_balance", "Insufficient Ownerz credits", 402, {
      balance_credits: preBalance.available_credits,
      paid_credits: preBalance.paid_credits,
      trial_credits: preBalance.trial_credits,
      estimated_cost_credits: credits, topup_tool: "create_topup",
    });
  }
  // Atomic D1 daily caps (per account + global) consumed before reservation
  // and before any provider call. Failed provider jobs still count: that is
  // what protects account-wide provider quotas from abuse.
  const cap = dailyCapFor(tool);
  for (const [subject, limit] of [[auth.accountId, cap.account], ["global", cap.global]] as const) {
    const result = await consumeRateLimit(env, { scope: `daily:${tool.id}`, subject, limit, windowSeconds: 86_400 });
    if (!result.allowed) throw new OwnerzError("daily_cap_reached", `${tool.id} daily cap reached; try again tomorrow. No credits were charged.`, 429);
  }
  const jobId = id("job");
  const timestamp = now();
  await env.DB.prepare(
    `INSERT INTO jobs (id, account_id, api_key_id, tool_id, quote_credits, status, idempotency_key, input_hash, created_at, updated_at, network)
     VALUES (?, ?, ?, ?, ?, 'quoted', ?, ?, ?, ?, ?)`,
  ).bind(jobId, auth.accountId, auth.apiKeyId, toolId, credits, idempotencyKey, inputHash, timestamp, timestamp, network).run();

  const split = await reserveCredits(env, auth.accountId, network, credits, "tool_execution", { trialEligible });
  if (!split) {
    await env.DB.prepare("UPDATE jobs SET status = 'rejected', error_code = 'insufficient_balance', updated_at = ? WHERE id = ?")
      .bind(now(), jobId).run();
    const balance = await getBalance(env, auth);
    throw new OwnerzError("insufficient_balance", "Insufficient Ownerz credits", 402, {
      balance_credits: balance.available_credits,
      estimated_cost_credits: credits,
      topup_tool: "create_topup",
    });
  }
  const reserveKey = await env.DB.prepare(
    `UPDATE api_keys SET spent_credits = spent_credits + ?
      WHERE id = ? AND revoked_at IS NULL AND expires_at > ? AND spent_credits + ? <= spending_cap_credits`,
  ).bind(credits, auth.apiKeyId, now(), credits).run();
  if (!reserveKey.meta.changes) {
    await releaseReservation(env, auth.accountId, network, credits, split.trial_credits_used);
    await env.DB.prepare("UPDATE jobs SET status = 'rejected', error_code = 'spending_cap_exceeded', updated_at = ? WHERE id = ?")
      .bind(now(), jobId).run();
    throw new OwnerzError("spending_cap_exceeded", "API key spending cap exceeded", 402);
  }
  // Funding split on the job row: refunds return trial credits to
  // their lot, Season 1 paid-use evidence requires funding='paid',
  // and creator revenue accrues only on the paid portion. Best-effort
  // on a pre-0047 database (columns absent); migration ships first.
  await env.DB.prepare(
    "UPDATE jobs SET funding = ?, trial_credits_reserved = ? WHERE id = ?",
  ).bind(split.funding, split.trial_credits_used, jobId).run().catch(() => undefined);
  await env.DB.prepare("UPDATE jobs SET status = 'running', updated_at = ? WHERE id = ? AND status = 'quoted'")
    .bind(now(), jobId).run();

  try {
    const result = await runDeterministicTool(toolId, runInput, env);
    const outputHash = await sha512Hex(JSON.stringify(result));
    const encrypted = await encryptResult(env, result);
    const expiresAt = now() + 3600;
    const receipt = await createReceipt(env, auth.accountId, network, "job", jobId, {
      tool_id: toolId,
      credits,
      funding: split.funding,
      trial_credits: split.trial_credits_used,
      paid_credits: split.paid_credits_used,
      input_hash: inputHash,
      output_hash: outputHash,
      privacy_level: tool.privacyLevel,
      provider: tool.provider,
    });
    const settle = await env.DB.prepare(
      `UPDATE jobs
          SET status = 'delivered', output_hash = ?, result_ciphertext = ?, result_iv = ?,
              result_expires_at = ?, receipt_id = ?, updated_at = ?
        WHERE id = ? AND status = 'running'`,
    ).bind(outputHash, encrypted.ciphertext, encrypted.iv, expiresAt, receipt?.receipt_id ?? null, now(), jobId).run();
    if (settle.meta.changes) {
      // Third-party revenue split accrues in the same batch as the
      // charge (exactly-once, unique per job); gated off by default.
      // Creator payout accrues only on the paid portion: trial-funded
      // credits can never wash into payout, even for a payer who
      // also has lifetime top-ups backing other jobs.
      const revenueSplit = await planToolRevenueSplit(env, { toolId, payerAccountId: auth.accountId, grossCredits: split.paid_credits_used, network });
      await env.DB.batch([
        settleReservationStatement(env, auth.accountId, network, credits),
        ...(network === "starknet-sepolia" ? [syncMirrorStatement(env, auth.accountId)] : []),
        env.DB.prepare(
          `INSERT OR IGNORE INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at, network)
           VALUES (?, ?, 'tool_spend', ?, ?, ?, ?)`,
        ).bind(id("led"), auth.accountId, -credits, jobId, now(), network),
        ...(revenueSplit ? [insertSplitStatement(env, revenueSplit, { jobId, toolId, payerAccountId: auth.accountId, grossCredits: split.paid_credits_used, network })] : []),
      ]);
    }
    const row = await env.DB.prepare("SELECT * FROM jobs WHERE id = ?").bind(jobId).first<Record<string, unknown>>();
    return jobResponse(env, row!);
  } catch (error) {
    const refund = await env.DB.prepare(
      "UPDATE jobs SET status = 'refunded', error_code = ?, updated_at = ? WHERE id = ? AND status = 'running'",
    ).bind(error instanceof OwnerzError ? error.code : "tool_failed", now(), jobId).run();
    if (refund.meta.changes) {
      // Trial portion returns to its lot when still live; it dies if
      // the lot expired while the job ran (declared in trial copy).
      await refundReservation(env, auth.accountId, network, credits, split.trial_credits_used);
      await env.DB.batch([
        env.DB.prepare("UPDATE api_keys SET spent_credits = spent_credits - ? WHERE id = ?").bind(credits, auth.apiKeyId),
        env.DB.prepare(
          `INSERT OR IGNORE INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at, network)
           VALUES (?, ?, 'tool_refund', ?, ?, ?, ?)`,
        ).bind(id("led"), auth.accountId, credits, jobId, now(), network),
      ]);
    }
    throw error;
  }
}

export async function jobResponse(env: Env, row: Record<string, unknown>) {
  let result: unknown = null;
  if (row.result_ciphertext && row.result_iv && Number(row.result_expires_at) > now()) {
    result = await decryptResult(env, String(row.result_ciphertext), String(row.result_iv));
  }
  let receipt: unknown = null;
  if (row.receipt_id) {
    const receiptRow = await env.DB.prepare("SELECT * FROM receipts WHERE id = ?").bind(row.receipt_id)
      .first<Record<string, unknown>>();
    if (receiptRow) receipt = await receiptView(env, receiptRow);
  }
  return {
    job_id: row.id,
    network: row.network ?? "starknet-sepolia",
    tool_id: row.tool_id,
    status: row.status,
    credits: Number(row.quote_credits),
    credits_charged: row.status === "delivered" ? Number(row.quote_credits) : 0,
    funding: typeof row.funding === "string" ? row.funding
      : Number(row.quote_credits) > 0 ? "paid" : "free",
    trial_credits_reserved: Number(row.trial_credits_reserved ?? 0),
    input_hash: row.input_hash,
    output_hash: row.output_hash,
    result,
    result_expires_at: row.result_expires_at,
    receipt,
    error_code: row.error_code,
  };
}

export async function getJob(env: Env, auth: AuthContext, jobId: string) {
  // A job is only visible to a credential on its own network.
  const row = await env.DB.prepare("SELECT * FROM jobs WHERE id = ? AND account_id = ? AND network = ?")
    .bind(jobId, auth.accountId, authNetwork(auth)).first<Record<string, unknown>>();
  if (!row) throw new OwnerzError("job_not_found", "Job not found", 404);
  return jobResponse(env, row);
}

async function resolveTopupToken(env: Env, network: Network, credits: number, currencyInput: unknown, fixedAmountAtomic?: bigint) {
  // Mainnet top-up is impossible by construction (slice 0.5): the
  // network is hard-disabled and its escrow/token slots are empty, so
  // this rejects before any intent row can exist.
  requireNetworkEnabled(network);
  let currency: TopupCurrency;
  try { currency = normalizeTopupCurrency(currencyInput); }
  catch { throw new OwnerzError("invalid_currency", "currency must be USDC or STRK"); }
  const config = resolveNetworkConfig(env, network);
  const tokenAddress = normalizeStarknetAddressOrNull(
    currency === "STRK"
      ? (config.strkAddress || (network === "starknet-sepolia" ? SEPOLIA_STRK_ADDRESS : null))
      : config.usdcAddress,
  );
  if (!tokenAddress) throw new OwnerzError("topup_not_configured", `${NETWORKS[network].label} ${currency} token is not configured`, 503);
  let rate: StrkRateQuote | null = null;
  if (currency === "STRK" && fixedAmountAtomic === undefined) {
    try { rate = await getStrkRateQuote(env); }
    catch (error) { throw new OwnerzError("rate_unavailable", error instanceof Error ? error.message : "STRK/USD rate unavailable", 503); }
  }
  const amountAtomic = fixedAmountAtomic ?? amountAtomicForCredits(credits, currency, rate?.rateUsd);
  return { currency, tokenAddress, amountAtomic, rate };
}
function topupQuoteFields(currency: TopupCurrency, amountAtomic: bigint, rate: StrkRateQuote | null) {
  return {
    currency,
    amount_atomic: amountAtomic.toString(),
    amount_display: `${formatAtomicAmount(amountAtomic, currency)} ${currency}`,
    rate: rate ? {
      pair: "STRK/USD", rate_usd: rate.rateUsd, source: rate.source,
      fetched_at: rate.fetchedAt, expires_at: rate.expiresAt, stale: rate.stale, sources: rate.sources ?? [rate.source],
      buffer_bps: rate.bufferBps,
      note: "Exact STRK amount includes a disclosed 1% slippage buffer over spot at quote time; intent expiry bounds the quote.",
    } : null,
  };
}
export async function topupQuote(env: Env, credits: number, currencyInput: unknown, network: Network = "starknet-sepolia") {
  requireNetworkEnabled(network);
  if (!Number.isInteger(credits) || credits < 100 || credits > 100_000) {
    throw new OwnerzError("invalid_credits", "credits must be an integer between 100 and 100,000");
  }
  const { currency, tokenAddress, amountAtomic, rate } = await resolveTopupToken(env, network, credits, currencyInput);
  return { network, chain_id: chainIdForNetwork(network), credits, token_address: tokenAddress, usd_reference: credits / 100, ...topupQuoteFields(currency, amountAtomic, rate) };
}

export interface TopupIntentOptions {
  /** Payer wallet when it differs from the credited account (payment links). */
  payerAddress?: string;
  /** Escrow release beneficiary snapshot; defaults to server configuration. */
  beneficiaryAddress?: string;
  paymentLinkId?: string;
  /** Intent expiry override, bounded by the caller (payment link expiry). */
  expiresAt?: number;
  /** Exact token amount for fixed-amount payment links (e.g. 6 STRK). */
  fixedAmountAtomic?: bigint;
}

export async function createTopup(env: Env, auth: AuthContext, credits: number, currencyInput: unknown = "USDC", opts: TopupIntentOptions = {}) {
  requireScope(auth, "topup:create");
  if (!Number.isInteger(credits) || credits < (opts.fixedAmountAtomic || opts.paymentLinkId ? 1 : 100) || credits > 100_000) {
    throw new OwnerzError("invalid_credits", "credits must be an integer between 100 and 100,000");
  }
  const network = requireNetworkEnabled(authNetwork(auth));
  await assertRailEnabled(env, opts.paymentLinkId ? "payment_link" : "topup_public", network, { accountId: auth.accountId });
  await assertValueCaps(env, { accountId: auth.accountId, network, credits, kind: "intent" });
  const payments = resolvePaymentConfig(env, network);
  if (!payments.paymentsEnabled || !payments.checkoutContractAddress || !payments.beneficiaryAddress) {
    throw new OwnerzError(
      "topup_not_configured",
      `Ownerz Checkout contract is pending deployment on ${NETWORKS[network].label}; payments are disabled and no wallet receives funds`,
      503,
      { payments_enabled: false, payment_status: payments.status },
    );
  }
  const payerAddress = normalizeStarknetAddressOrNull(opts.payerAddress ?? auth.walletAddress);
  if (!payerAddress) {
    throw new OwnerzError("wallet_required", "A verified Starknet wallet is required to create a top-up intent", 403);
  }
  const { currency, tokenAddress, amountAtomic, rate } = await resolveTopupToken(env, network, credits, currencyInput, opts.fixedAmountAtomic);
  const intentId = id("pay");
  // Exact pack amount. Binding comes from intent_hash, not a unique
  // micro-amount suffix (that fallback is documented only, not implemented).
  const amountMicro = amountMicroUsdcForCredits(credits);
  const createdAt = now();
  const expiresAt = opts.expiresAt ?? createdAt + 1800;
  const intentHash = await computeTopupIntentHash({
    intentId,
    accountId: auth.accountId,
    payerAddress,
    credits,
    amountMicroUsdc: amountMicro,
    currency,
    amountAtomic: amountAtomic.toString(),
    tokenAddress,
    checkoutContractAddress: payments.checkoutContractAddress,
    chainId: payments.network,
    expiresAt,
  });
  await env.DB.prepare(
    `INSERT INTO payment_intents
       (id, account_id, credits, amount_micro_usdc, checkout_contract_address, beneficiary_address,
        payer_address, intent_hash, token_address, chain_id, status, expires_at, created_at,
        currency, amount_atomic, rate_usd, rate_source, rate_fetched_at, payment_link_id, network)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    intentId,
    auth.accountId,
    credits,
    amountMicro,
    payments.checkoutContractAddress,
    // Server-side snapshot for event verification; never returned below.
    normalizeStarknetAddressOrNull(opts.beneficiaryAddress) ?? payments.beneficiaryAddress,
    payerAddress,
    intentHash,
    tokenAddress,
    payments.network,
    expiresAt,
    createdAt,
    currency,
    amountAtomic.toString(),
    rate ? String(rate.rateUsd) : null,
    rate?.source ?? null,
    rate?.fetchedAt ?? null,
    opts.paymentLinkId ?? null,
    network,
  ).run();
  return {
    intent_id: intentId,
    network_id: network,
    intent_hash: intentHash,
    ...topupQuoteFields(currency, amountAtomic, rate),
    commitment: intentHash,
    chain_id: payments.network,
    network: NETWORKS[network].label,
    token_address: tokenAddress,
    checkout_contract_address: payments.checkoutContractAddress,
    payment_destination: payments.checkoutContractAddress,
    destination_type: "ownerz_checkout_contract",
    payer_address: payerAddress,
    checkout_call: {
      entrypoint: "pay",
      // pay(intent_hash, token, amount: u256, expiry); approve the checkout
      // contract for the exact token amount first.
      calldata: [
        intentHash,
        tokenAddress,
        `0x${(amountAtomic & ((1n << 128n) - 1n)).toString(16)}`,
        `0x${(amountAtomic >> 128n).toString(16)}`,
        `0x${expiresAt.toString(16)}`,
        // Escrow v2 (mainnet) binds beneficiary at payment time.
        ...(network === "starknet-mainnet"
          ? [normalizeStarknetAddressOrNull(opts.beneficiaryAddress) ?? payments.beneficiaryAddress]
          : []),
      ],
    },
    topup_packs: TOPUP_PACKS,
    amount_micro_usdc: amountMicro,
    amount_usdc: (amountMicro / 1_000_000).toFixed(6),
    credits,
    expires_at: expiresAt,
    escrow: {
      model: "checkout_contract_escrow",
      release: "After the PaymentReceived event is verified, credits are granted exactly once and escrow releases to the configured beneficiary.",
      refund: "If the intent expires without a verified credit, refund from the checkout contract under its expiry rules.",
    },
    next_step:
      `Pay the Ownerz Checkout contract (not a personal wallet) the exact amount on ${NETWORKS[network].label}, passing intent_hash so the contract emits PaymentReceived for this intent, then submit the transaction hash to /api/topup/verify before expiry.`,
  };
}


export async function createPrivateTopup(env: Env, auth: AuthContext, credits: number, currencyInput: unknown = "USDC", opts: TopupIntentOptions = {}) {
  requireScope(auth, "topup:create");
  if (!Number.isInteger(credits) || credits < (opts.fixedAmountAtomic || opts.paymentLinkId ? 1 : 100) || credits > 100_000) {
    throw new OwnerzError("invalid_credits", "credits must be an integer between 100 and 100,000");
  }
  const network = requireNetworkEnabled(authNetwork(auth));
  await assertRailEnabled(env, opts.paymentLinkId ? "payment_link" : "topup_private", network, { accountId: auth.accountId });
  await assertValueCaps(env, { accountId: auth.accountId, network, credits, kind: "intent" });
  const payments = resolvePaymentConfig(env, network);
  const networkConfig = resolveNetworkConfig(env, network);
  const helperAddress = normalizeStarknetAddressOrNull(networkConfig.strk20HelperAddress);
  if (!payments.paymentsEnabled || !payments.checkoutContractAddress || !payments.beneficiaryAddress || !helperAddress) {
    throw new OwnerzError(
      "private_topup_not_configured",
      `Private STRK20 top-up is not configured on ${NETWORKS[network].label}; no funds should be sent`,
      503,
      { payments_enabled: false, payment_status: payments.status },
    );
  }
  if (network === "starknet-mainnet") {
    // Private rail opens only once the escrow owner has authorized the
    // helper on-chain (set_helper). Detect completion live; never assume.
    let onchainHelper: string | null = null;
    try {
      const starkHash = await import("./starknet-hash");
      const rpcUrl = networkConfig.rpcUrl;
      if (rpcUrl && payments.checkoutContractAddress) {
        const res = await fetch(rpcUrl, { method: "POST", headers: { "content-type": "application/json" },
          signal: AbortSignal.timeout(5000),
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "starknet_call",
            params: [{ contract_address: payments.checkoutContractAddress,
              entry_point_selector: starkHash.getSelectorFromName("helper"), calldata: [] }, "latest"] }) });
        const data = await res.json() as { result?: string[] };
        onchainHelper = normalizeStarknetAddressOrNull(data.result?.[0]);
      }
    } catch { onchainHelper = null; }
    if (!onchainHelper || onchainHelper !== helperAddress) {
      throw new OwnerzError("owner_action_required",
        "Private STRK20 top-up on mainnet is waiting for the escrow owner to authorize the helper on-chain (set_helper). Public top-up is open. No funds were moved and no credits were charged.",
        503, { owner_action: "set_helper", escrow: payments.checkoutContractAddress, helper: helperAddress,
          entrypoint: "set_helper", calldata: [helperAddress] });
    }
  }
  const accountWallet = normalizeStarknetAddressOrNull(opts.payerAddress ?? auth.walletAddress);
  if (!accountWallet) {
    throw new OwnerzError("wallet_required", "A verified Starknet wallet account is required to create a private top-up intent", 403);
  }
  const { currency, tokenAddress, amountAtomic, rate } = await resolveTopupToken(env, network, credits, currencyInput, opts.fixedAmountAtomic);
  const poolAddress = normalizeStarknetAddressOrNull(networkConfig.strk20PoolAddress);
  const beneficiaryAddress = normalizeStarknetAddressOrNull(opts.beneficiaryAddress) ?? payments.beneficiaryAddress;
  // Mainnet helper v3 binds beneficiary/token/amount in the commitment
  // preimage; Sepolia keeps the v1 helper shape.
  const isV3 = network === "starknet-mainnet";
  // Reuse an unpaid pending private intent for the same account/pack:
  // repeated clicks while the wallet prompt is hidden behind the browser
  // must not pile up intents (observed live: 4 pending, none paid).
  if (!opts.paymentLinkId && !opts.fixedAmountAtomic) {
    const existing = await env.DB.prepare(
      `SELECT id, intent_commitment, expires_at, secret_ciphertext, secret_iv, beneficiary_address FROM payment_intents
        WHERE account_id = ? AND network = ? AND payment_mode = 'private_strk20'
          AND status = 'pending' AND tx_hash IS NULL AND credits = ? AND currency = ?
          AND amount_atomic = ? AND expires_at > ? AND helper_address = ?
        ORDER BY created_at DESC LIMIT 1`,
    ).bind(auth.accountId, network, credits, currency, amountAtomic.toString(), now() + 600, helperAddress)
      .first<{ id: string; intent_commitment: string; expires_at: number; secret_ciphertext: string; secret_iv: string; beneficiary_address: string }>().catch(() => null);
    if (existing?.id && existing.intent_commitment) {
      const amountFelt = `0x${amountAtomic.toString(16)}`;
      let invokeCalldata = [canonicalFelt(existing.intent_commitment), canonicalFelt(tokenAddress), amountFelt, "${openNoteIds[0]}"];
      if (isV3) {
        const dec = await decryptResult(env, existing.secret_ciphertext, existing.secret_iv) as { secret?: string };
        if (!dec?.secret) throw new OwnerzError("private_secret_missing", "Private intent secret material is missing", 409);
        invokeCalldata = [canonicalFelt(dec.secret), canonicalFelt(existing.beneficiary_address), canonicalFelt(tokenAddress), amountFelt, "${openNoteIds[0]}"];
      }
      return {
        intent_id: existing.id, reused_pending_intent: true,
        network_id: network, payment_mode: "private_strk20",
        intent_commitment: existing.intent_commitment, commitment: existing.intent_commitment,
        ...topupQuoteFields(currency, amountAtomic, rate),
        chain_id: payments.network, network: NETWORKS[network].label,
        token_address: tokenAddress, checkout_contract_address: payments.checkoutContractAddress,
        helper_address: helperAddress, pool_address: poolAddress, expected_payer: helperAddress,
        amount_micro_usdc: amountMicroUsdcForCredits(credits),
        amount_usdc: (amountMicroUsdcForCredits(credits) / 1_000_000).toFixed(6),
        credits, expires_at: existing.expires_at,
        helper_escrow_window_seconds: PRIVATE_HELPER_EXPIRY_WINDOW_SECONDS,
        open_note_dust_atomic: OPEN_NOTE_DUST_ATOMIC.toString(),
        shielded_required_atomic: (amountAtomic + OPEN_NOTE_DUST_ATOMIC).toString(),
        pool_fee_strk_atomic: STRK20_POOL_FEE_STRK_ATOMIC.toString(),
        wallet_api_actions: [
          { type: "withdraw", token: canonicalFelt(tokenAddress), amount: canonicalFelt(`0x${(amountAtomic + OPEN_NOTE_DUST_ATOMIC).toString(16)}`), recipient: canonicalFelt(helperAddress) },
          { type: "transfer", token: canonicalFelt(tokenAddress), amount: "OPEN", recipient: canonicalFelt(accountWallet) },
          { type: "invoke", contract: canonicalFelt(helperAddress), calldata: invokeCalldata },
        ],
        next_step: "Reused your existing unpaid private intent instead of creating another. Pay privately through the STRK20 Wallet API actions before expiry, then submit only the transaction hash to /api/topup/verify.",
      };
    }
  }
  const intentId = id("pay");
  const amountMicro = amountMicroUsdcForCredits(credits);
  const createdAt = now();
  const expiresAt = opts.expiresAt ?? createdAt + PRIVATE_INTENT_TTL_SECONDS;
  // 31 random bytes: a felt252-safe secret. It never leaves the server in
  // plaintext, never goes onchain, and is stored only envelope-encrypted
  // (encryptResult: hybrid ML-KEM wrap) plus a SHA-512 integrity hash
  // (secret_hash is an integrity check verified in wallet.ts; legacy
  // SHA-256 rows still verify by stored length).
  const secretBytes = crypto.getRandomValues(new Uint8Array(31));
  const secret = `0x${[...secretBytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  const intentCommitment = isV3 ? computePrivateIntentCommitmentV3(secret, beneficiaryAddress, tokenAddress, amountAtomic) : computePrivateIntentCommitment(secret);
  const encryptedSecret = await encryptResult(env, {
    schema_version: "ownerz.private-intent-secret.v1",
    intent_id: intentId,
    secret,
  });
  const secretHash = await sha512Hex(secret);
  await env.DB.prepare(
    `INSERT INTO payment_intents
       (id, account_id, credits, amount_micro_usdc, checkout_contract_address, beneficiary_address,
        payer_address, intent_hash, token_address, chain_id, status, expires_at, created_at,
        payment_mode, helper_address, intent_commitment, secret_ciphertext, secret_iv, secret_hash,
        currency, amount_atomic, rate_usd, rate_source, rate_fetched_at, payment_link_id, network)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, 'private_strk20', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    intentId, auth.accountId, credits, amountMicro, payments.checkoutContractAddress,
    beneficiaryAddress, accountWallet, intentCommitment, tokenAddress,
    payments.network, expiresAt, createdAt, helperAddress, intentCommitment,
    encryptedSecret.ciphertext, encryptedSecret.iv, secretHash,
    currency, amountAtomic.toString(), rate ? String(rate.rateUsd) : null,
    rate?.source ?? null, rate?.fetchedAt ?? null, opts.paymentLinkId ?? null, network,
  ).run();
  const amountFelt = `0x${amountAtomic.toString(16)}`;
  return {
    intent_id: intentId,
    network_id: network,
    payment_mode: "private_strk20",
    intent_commitment: intentCommitment,
    commitment: intentCommitment,
    ...topupQuoteFields(currency, amountAtomic, rate),
    chain_id: payments.network,
    network: NETWORKS[network].label,
    token_address: tokenAddress,
    checkout_contract_address: payments.checkoutContractAddress,
    helper_address: helperAddress,
    pool_address: poolAddress,
    expected_payer: helperAddress,
    amount_micro_usdc: amountMicro,
    amount_usdc: (amountMicro / 1_000_000).toFixed(6),
    credits,
    expires_at: expiresAt,
    helper_escrow_window_seconds: PRIVATE_HELPER_EXPIRY_WINDOW_SECONDS,
    // Classic three-action STRK20 shape (starknet.js WalletAccount guide,
    // AVNU private swaps): withdraw to the helper, open the note the
    // invoke fills, run the invoke with the open-note id last.
    // Two hard-won details, both verified against the pool contract in
    // starkware-libs/starknet-privacy:
    // 1. The pool asserts open-note deposits are non-zero, so the
    //    withdraw carries amount + 1 atomic unit and the helper fills
    //    the note with that 1-unit dust back to the payer. A zero fill
    //    can never settle.
    // 2. Every felt sent to the wallet is canonical minimal hex. The
    //    wallet-api FELT pattern allows at most 63 hex digits with no
    //    leading zero; Ownerz internal zero-padded 64-digit forms are
    //    for storage/comparison only.
    open_note_dust_atomic: OPEN_NOTE_DUST_ATOMIC.toString(),
    shielded_required_atomic: (amountAtomic + OPEN_NOTE_DUST_ATOMIC).toString(),
    pool_fee_strk_atomic: STRK20_POOL_FEE_STRK_ATOMIC.toString(),
    wallet_api_actions: [
      { type: "withdraw", token: canonicalFelt(tokenAddress), amount: canonicalFelt(`0x${(amountAtomic + OPEN_NOTE_DUST_ATOMIC).toString(16)}`), recipient: canonicalFelt(helperAddress) },
      { type: "transfer", token: canonicalFelt(tokenAddress), amount: "OPEN", recipient: canonicalFelt(accountWallet) },
      { type: "invoke", contract: canonicalFelt(helperAddress), calldata: isV3 ? [canonicalFelt(secret), canonicalFelt(beneficiaryAddress), canonicalFelt(tokenAddress), amountFelt, "${openNoteIds[0]}"] : [canonicalFelt(intentCommitment), canonicalFelt(tokenAddress), amountFelt, "${openNoteIds[0]}"] },
    ],
    wallet_instructions: [
      `Use Ready or Xverse on ${NETWORKS[network].label} with STRK20 Wallet API support. Never share a viewing key.`,
      "Register in the STRK20 pool if the wallet prompts (register must be its own request).",
      `Shield at least ${formatAtomicAmount(amountAtomic, currency)} ${currency} on ${NETWORKS[network].label} plus 2 STRK for the pool fee, then wait for note maturity (about 10 blocks) if the wallet requires it.`,
      "Approve one STRK20 transaction with wallet_api_actions exactly as returned: withdraw amount + 1 atomic unit to the Ownerz helper, open a note, then invoke the helper with the returned calldata (mainnet v3: [secret, beneficiary, token, amount, openNoteId]; the secret is single-use payer-session material, never share it). The extra atomic unit returns to your shielded balance as open-note dust; the pool rejects zero-amount open-note deposits.",
      "Share only the transaction hash, then verify this intent through POST /api/topup/verify or MCP verify_topup. Do not pay again if status is unknown; verification recovers from the receipt.",
    ],
    privacy_boundary:
      "Payer identity inside the pool is hidden; token, exact amount, helper, checkout, commitment, and timing on the helper leg are public. Shield/unshield edges are public. This is not absolute anonymity.",
    escrow: {
      model: "strk20_helper_to_checkout_escrow",
      release: "After both helper and checkout events verify, credits are granted exactly once and escrow releases to the configured beneficiary.",
      refund: "If not credited before escrow expiry (payment time + 7 days), checkout refund returns funds to the helper as payer of record; operator rescue/re-shield to the payer is a manual support path, never an automatic personal-wallet refund.",
    },
    next_step:
      "Pay privately through the Ready/Xverse STRK20 Wallet API actions above before intent expiry, then submit only the transaction hash to /api/topup/verify.",
  };
}

/**
 * Wallet sign-in: ensure the account exists and create the internal
 * kind='session' credential row the web session binds to. No API-key
 * plaintext is minted or returned here — signing in must never pile up
 * full-power bearer keys. Users create real keys explicitly (fresh
 * signature, one-time popup) from the shared key panel. Concurrent
 * session rows are capped: older rows beyond the newest 5 are revoked
 * together with their web sessions.
 */
export async function issueSessionCredential(env: Env, walletAddress: string, network: Network = "starknet-sepolia") {
  // A session credential is bound to the network its wallet challenge
  // was issued for; mainnet sign-in is impossible while disabled.
  requireNetworkEnabled(network);
  const normalized = walletAddress.toLowerCase();
  let account = await env.DB.prepare("SELECT * FROM accounts WHERE wallet_address = ?")
    .bind(normalized).first<Record<string, unknown>>();
  if (!account) {
    const accountId = id("acct");
    await env.DB.prepare(
      `INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at)
       VALUES (?, ?, 100, 0, 0, ?)`,
    ).bind(accountId, normalized, now()).run();
    // Welcome grant lives on Sepolia only; mainnet is born at zero.
    await env.DB.prepare(
      `INSERT OR IGNORE INTO account_balances
         (account_id, network, available_credits, reserved_credits, spent_credits)
       VALUES (?, 'starknet-sepolia', 100, 0, 0)`,
    ).bind(accountId).run();
    await env.DB.prepare(
      `INSERT INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at, network)
       VALUES (?, ?, 'welcome_grant', 100, ?, ?, 'starknet-sepolia')`,
    ).bind(id("led"), accountId, accountId, now()).run();
    account = { id: accountId, wallet_address: normalized, balance_credits: 100 };
  }
  const keyId = id("key");
  const timestamp = now();
  const expiresAt = timestamp + 90 * 24 * 3600;
  await env.DB.prepare(
    `INSERT INTO api_keys
       (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at, kind, network)
     VALUES (?, ?, ?, 'session', ?, ?, 0, ?, ?, 'session', ?)`,
  ).bind(
    keyId,
    account.id,
    // Random unusable material: only its SHA-512 hash is stored and the
    // plaintext is never returned or retained anywhere.
    await tokenHashHex(`ownerz_session_credential_${randomToken(32)}`),
    JSON.stringify(["catalog:read", "tools:run", "balance:read", "topup:create"]),
    10_000,
    expiresAt,
    timestamp,
    network,
  ).run();
  // Cap concurrent session rows at the newest 5 per account.
  const stale = await env.DB.prepare(
    `SELECT id FROM api_keys
      WHERE account_id = ? AND kind = 'session' AND network = ? AND revoked_at IS NULL AND expires_at > ?
      ORDER BY created_at DESC, id DESC LIMIT -1 OFFSET 5`,
  ).bind(account.id, network, timestamp).all<Record<string, unknown>>().catch(() => ({ results: [] as Record<string, unknown>[] }));
  for (const row of stale.results) {
    await env.DB.batch([
      env.DB.prepare("UPDATE web_sessions SET revoked_at = COALESCE(revoked_at, ?) WHERE api_key_id = ?").bind(timestamp, String(row.id)),
      env.DB.prepare("UPDATE api_keys SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?").bind(timestamp, String(row.id)),
    ]).catch(() => undefined);
  }
  await ensureBalanceRow(env, String(account.id), network);
  return {
    network,
    account_id: account.id,
    key_id: keyId,
    wallet_address: normalized,
    spending_cap_credits: 10_000,
    expires_at: expiresAt,
    balance_credits: Number(account.balance_credits ?? 0),
  };
}

export async function creditTopup(env: Env, accountId: string, intentId: string, txHash: string, expectedNetwork?: Network) {
  const intent = await env.DB.prepare("SELECT * FROM payment_intents WHERE id = ? AND account_id = ?")
    .bind(intentId, accountId).first<Record<string, unknown>>();
  if (!intent) throw new OwnerzError("intent_not_found", "Payment intent not found", 404);
  // The intent's own network/chain pair decides where credits land
  // (slice 0.5): a mismatched pair, a disabled network, or a caller
  // expecting a different network all fail closed before any credit.
  const network = requireNetworkEnabled(
    assertNetworkMatchesChainId(intent.network ?? "starknet-sepolia", intent.chain_id),
  );
  if (expectedNetwork && expectedNetwork !== network) {
    throw new OwnerzError(
      "network_mismatch",
      "This payment intent belongs to a different network and cannot be credited here. No credits were charged.",
      403,
      { network, requested_network: expectedNetwork },
    );
  }
  if (intent.status !== "pending" && intent.status !== "credited") {
    throw new OwnerzError("intent_not_creditable", `Payment intent in status ${String(intent.status)} cannot be credited`, 409);
  }
  const normalizedTxHash = (intent.status === "credited" && intent.tx_hash
    ? String(intent.tx_hash)
    : txHash
  ).toLowerCase();
  // Tx replay across intents/networks is rejected before any credit:
  // one transaction hash credits exactly one intent, ever.
  const txOwner = await env.DB.prepare(
    "SELECT id FROM payment_intents WHERE tx_hash = ? AND id <> ? LIMIT 1",
  ).bind(normalizedTxHash, intentId).first<Record<string, unknown>>().catch(() => null);
  if (txOwner) {
    throw new OwnerzError(
      "tx_replay",
      "This transaction hash already credited a different payment intent and cannot be replayed. No credits were charged.",
      409,
      { network },
    );
  }
  await assertLedgerReferenceNetwork(env, "topup", intentId, network).catch((error) => {
    if (intent.payment_link_id) return;
    throw error;
  });
  const creditedAt = now();
  // Payment links are payout requests, not credit top-ups: verified
  // payment marks the link paid and the escrow release is owed to the
  // creator wallet. No ledger entry, no balance change.
  const isPaymentLink = Boolean(intent.payment_link_id);
  const creditsAdded = isPaymentLink ? 0 : Number(intent.credits);
  await ensureBalanceRow(env, accountId, network);
  // Exactly once, atomically: the intent flips pending -> credited, the
  // balance moves only while credited_at is still unset, and the ledger
  // entry is unique per intent. A duplicate/concurrent verify (or a retry
  // after a crash between status and balance in older code) cannot
  // double-credit; it can only complete the one unset credit.
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE payment_intents SET status = 'credited', tx_hash = ? WHERE id = ? AND status = 'pending'",
    ).bind(normalizedTxHash, intentId),
    env.DB.prepare(
      `INSERT OR IGNORE INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at, network)
       SELECT ?, ?, ?, ?, ?, ?, ?
        WHERE EXISTS (
          SELECT 1 FROM payment_intents
           WHERE id = ? AND status = 'credited' AND credited_at IS NULL
        ) AND ? = 0`,
    ).bind(id("led"), accountId, "topup", creditsAdded, intentId, creditedAt, network, intentId, isPaymentLink ? 1 : 0),
    env.DB.prepare(
      `UPDATE account_balances SET available_credits = available_credits + ?
        WHERE account_id = ? AND network = ? AND EXISTS (
          SELECT 1 FROM payment_intents
           WHERE id = ? AND status = 'credited' AND credited_at IS NULL
        )`,
    ).bind(creditsAdded, accountId, network, intentId),
    ...(network === "starknet-sepolia" ? [syncMirrorStatement(env, accountId)] : []),
    env.DB.prepare(
      "UPDATE payment_intents SET credited_at = ? WHERE id = ? AND status = 'credited' AND credited_at IS NULL",
    ).bind(creditedAt, intentId),
    // Payment link flips to paid in the same atomic batch, exactly once.
    env.DB.prepare(
      `UPDATE payment_links SET status = 'paid', paid_intent_id = ?, paid_tx_hash = ?, paid_at = ?
        WHERE id = ? AND status = 'active'`,
    ).bind(intentId, normalizedTxHash, creditedAt, String(intent.payment_link_id ?? "")),
  ]);
  const receipt = await createReceipt(env, accountId, network, isPaymentLink ? "payment_link" : "topup", intentId, {
    credits_added: creditsAdded,
    payout_owed_to: isPaymentLink ? intent.beneficiary_address ?? null : null,
    amount_micro_usdc: Number(intent.amount_micro_usdc),
    currency: intent.currency ?? "USDC",
    amount_atomic: intent.amount_atomic ?? String(intent.amount_micro_usdc),
    tx_hash: normalizedTxHash,
    chain_id: intent.chain_id,
    intent_hash: intent.intent_hash ?? null,
    payment_mode: intent.payment_mode ?? "public",
    intent_commitment: intent.intent_commitment ?? null,
    helper_address: intent.helper_address ?? null,
    checkout_contract_address: intent.checkout_contract_address ?? null,
    escrow: "checkout_contract",
  });
  const account = await getNetworkBalance(env, accountId, network).catch(() => null);
  return {
    intent_id: intentId,
    network,
    status: isPaymentLink ? "paid" : "credited",
    credits: creditsAdded,
    credits_added: creditsAdded,
    payout_owed_to: isPaymentLink ? intent.beneficiary_address ?? null : null,
    balance_credits: account ? account.available_credits : null,
    available_credits: account ? account.available_credits : null,
    tx_hash: normalizedTxHash,
    intent_hash: intent.intent_hash ?? null,
    payment_mode: intent.payment_mode ?? "public",
    intent_commitment: intent.intent_commitment ?? null,
    helper_address: intent.helper_address ?? null,
    checkout_contract_address: intent.checkout_contract_address ?? null,
    receipt,
  };
}

export { id, now };


export async function listJobs(env: Env, auth: AuthContext, limit = 20) {
  const bounded = Math.min(100, Math.max(1, Math.floor(limit) || 20));
  const network = authNetwork(auth);
  const rows = await env.DB.prepare(
    `SELECT * FROM jobs WHERE account_id = ? AND network = ? ORDER BY created_at DESC LIMIT ?`,
  ).bind(auth.accountId, network, bounded).all<Record<string, unknown>>();
  return { network, jobs: rows.results.map((row) => ({
    job_id: row.id,
    network: row.network ?? network,
    tool_id: row.tool_id,
    status: row.status,
    credits: Number(row.quote_credits),
    credits_charged: row.status === "delivered" ? Number(row.quote_credits) : 0,
    billing_status: row.status === "delivered" ? "settled" : row.status === "refunded" ? "refunded" : "unknown",
    funding: typeof row.funding === "string" ? row.funding
      : Number(row.quote_credits) > 0 ? "paid" : "free",
    trial_credits_reserved: Number(row.trial_credits_reserved ?? 0),
    input_hash: row.input_hash,
    output_hash: row.output_hash,
    receipt_id: row.receipt_id,
    error_code: row.error_code,
    created_at: Number(row.created_at),
    updated_at: Number(row.updated_at),
  })) };
}

// Recent activity is ledger-based, not jobs-only: top-ups, ZOR sessions,
// channels, memory, usernames and tool spends all move credits through the
// ledger, while jobs only cover hosted tool runs. Local tools never upload,
// so they are deliberately absent (no telemetry). Cursor-paginated and
// bounded so the wallet UI can never grow without limit.
const ACTIVITY_LABELS: Record<string, string> = {
  tool_spend: "Tool run", tool_refund: "Tool refund", topup: "Credits top-up",
  welcome_grant: "Welcome credits", trial_grant: "Trial credits", trial_expired: "Trial credits expired",
  zor_session: "ZOR session", zor_session_extend: "ZOR extend", zor_fetch: "ZOR fetch",
  private_channel: "Private channel", private_channel_file: "Channel file",
  hosted_memory: "Hosted memory", hosted_memory_extend: "Memory extend",
  project_memory: "Project Memory", project_memory_refund: "Project Memory refund",
  paid_file_unlock: "Paid file listing", paid_file_unlock_refund: "Paid file refund", paid_file_unlock_extend: "Paid file listing extension", paid_file_unlock_extend_refund: "Paid file listing extension refund", username_registration: "Username", username_registration_refund: "Username refund", hosted_memory_refund: "Memory refund", hosted_memory_extend_refund: "Memory extend refund", private_channel_refund: "Channel refund", private_channel_file_refund: "Channel file refund",
  payment_link: "Payment link", payment_link_reversal: "Payment link reversal", tool_revenue: "Tool revenue",
};
export async function listActivity(env: Env, auth: AuthContext, limit = 8, cursor?: string | null) {
  const bounded = Math.min(50, Math.max(1, Math.floor(limit) || 8));
  let cursorAt: number | null = null; let cursorId: string | null = null;
  if (cursor) {
    const [at, ...rest] = cursor.split(":");
    cursorAt = Number(at); cursorId = rest.join(":") || null;
    if (!Number.isFinite(cursorAt) || !cursorId) throw new OwnerzError("invalid_cursor", "Invalid activity cursor", 400);
  }
  // Activity is separated by network (slice 0.3): a credential only
  // ever sees its own network's ledger.
  const network = authNetwork(auth);
  const rows = await env.DB.prepare(
    `SELECT l.id, l.kind, l.amount_credits, l.created_at, l.network, j.tool_id
       FROM ledger_entries l
       LEFT JOIN jobs j ON j.id = l.reference_id AND j.account_id = l.account_id AND j.network = l.network
      WHERE l.account_id = ? AND l.network = ?
        AND (? IS NULL OR l.created_at < ? OR (l.created_at = ? AND l.id < ?))
      ORDER BY l.created_at DESC, l.id DESC LIMIT ?`,
  ).bind(auth.accountId, network, cursorAt, cursorAt, cursorAt, cursorId, bounded + 1).all<Record<string, unknown>>();
  const page = rows.results.slice(0, bounded);
  const last = page[page.length - 1];
  return {
    network,
    activity: page.map((row) => ({
      id: row.id,
      network: row.network ?? network,
      kind: row.kind,
      label: row.tool_id ? String(row.tool_id) : (ACTIVITY_LABELS[String(row.kind)] ?? String(row.kind).replaceAll("_", " ")),
      tool_id: row.tool_id ?? null,
      amount_credits: Number(row.amount_credits),
      created_at: Number(row.created_at),
    })),
    next_cursor: rows.results.length > bounded && last ? `${Number(last.created_at)}:${String(last.id)}` : null,
  };
}

export async function exportEvidence(env: Env, auth: AuthContext) {
  // Export is separated by network (slice 0.3): jobs, receipts, and
  // ledger rows are the credential network's only, each row carries its
  // network, and balances are reported per network (never summed).
  const network = authNetwork(auth);
  const [balance, sepoliaBalance, mainnetBalance, jobs, receipts, ledger] = await Promise.all([
    getBalance(env, auth),
    getNetworkBalance(env, auth.accountId, "starknet-sepolia").catch(() => null),
    getNetworkBalance(env, auth.accountId, "starknet-mainnet").catch(() => null),
    listJobs(env, auth, 100),
    env.DB.prepare(
      "SELECT * FROM receipts WHERE account_id = ? AND network = ? ORDER BY created_at DESC LIMIT 100",
    ).bind(auth.accountId, network).all<Record<string, unknown>>(),
    env.DB.prepare(
      "SELECT id, kind, amount_credits, reference_id, created_at, network FROM ledger_entries WHERE account_id = ? AND network = ? ORDER BY created_at DESC LIMIT 100",
    ).bind(auth.accountId, network).all<Record<string, unknown>>(),
  ]);
  return {
    schema_version: "ownerz.evidence-export.v1",
    exported_at: now(),
    network,
    account: { wallet_address: auth.walletAddress },
    balance,
    balances_by_network: {
      "starknet-sepolia": sepoliaBalance,
      "starknet-mainnet": mainnetBalance,
    },
    jobs: jobs.jobs,
    receipts: await Promise.all(receipts.results.map(async (row) => ({
      ...(await receiptView(env, row)),
      kind: row.kind,
      reference_id: row.reference_id,
      created_at: Number(row.created_at),
    }))),
    ledger: ledger.results.map((row) => ({
      entry_id: row.id,
      network: row.network ?? network,
      kind: row.kind,
      amount_credits: Number(row.amount_credits),
      reference_id: row.reference_id,
      created_at: Number(row.created_at),
    })),
    excludes: ["file_content", "extracted_text", "api_keys", "wallet_signatures", "private_keys"],
  };
}


export async function linkProtonEmail(env: Env, auth: AuthContext, email: string) {
  const normalized = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    throw new OwnerzError("invalid_email", "A valid Proton Mail address is required");
  }
  const encrypted = await encryptResult(env, { email: normalized });
  const emailHash = await sha512Hex(normalized);
  await env.DB.prepare(
    `INSERT INTO proton_links (account_id, email_hash, email_ciphertext, email_iv, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'linked_unverified', ?, ?)
     ON CONFLICT(account_id) DO UPDATE SET email_hash = excluded.email_hash,
       email_ciphertext = excluded.email_ciphertext, email_iv = excluded.email_iv,
       status = 'linked_unverified', updated_at = excluded.updated_at`,
  ).bind(auth.accountId, emailHash, encrypted.ciphertext, encrypted.iv, now(), now()).run();
  return { status: "linked_unverified", email_domain: normalized.split("@")[1], delivery: "not_sent", next_step: "Verify ownership through the Proton Mail adapter before receipt delivery is enabled." };
}

export async function protonStatus(env: Env, auth: AuthContext) {
  const link = await env.DB.prepare("SELECT status, created_at, updated_at FROM proton_links WHERE account_id = ?")
    .bind(auth.accountId).first<Record<string, unknown>>();
  return {
    mail: {
      linked: Boolean(link),
      status: link?.status ?? "not_linked",
      pqc: "available_for_eligible_encrypted_mail_when_enabled_by_both_accounts",
      automation: "free_manual_or_paid_bridge",
      free_tier: "manual_drafts_and_import",
      api: "no_public_proton_mail_api",
    },
    drive: { mode: "bring_your_own_account", sdk_commercial_status: "not_ready_for_third_party_commercial_apps", backup_manifest: "available" },
    pass: { mode: "operator_secrets_only", secret_references: ["pass://ownerz/result-encryption-key", "pass://ownerz/receipt-signing-key", "pass://ownerz/paymaster-api-key"] },
    lumo: { mode: "remote_chat_runtime_session_key_or_local_agent", enabled: true, tool: "private_agent", key_custody: "session_key_tab_memory_never_stored_or_local_agent_zero_custody", requires: "Proton plan with API access (Lumo Ultra, Visionary, or Lumo business) and prepaid credits", connect: "https://proton.me/lumo/api" },
  };
}

export async function simulateMailOrder(env: Env, auth: AuthContext, subject: string, body: string) {
  const text = `${subject}\n${body}`.toLowerCase();
  const toolId = text.includes("redact") ? "redact_pii"
    : text.includes("summar") ? "summarize"
    : text.includes("pdf") && text.includes("text") ? "text_to_pdf"
    : "redact_pii";
  const input = { text: body.slice(0, 100_000) };
  const quoted = quote(toolId, input);
  const orderId = id("mail");
  await env.DB.prepare(
    `INSERT INTO mail_orders (id, account_id, tool_id, quote_credits, status, input_hash, source, created_at)
     VALUES (?, ?, ?, ?, 'awaiting_approval', ?, 'simulator', ?)`,
  ).bind(orderId, auth.accountId, toolId, quoted.credits, await sha512Hex(JSON.stringify(input)), now()).run();
  return {
    mail_order_id: orderId,
    status: "awaiting_approval",
    charged_credits: 0,
    quote: quoted,
    next_step: "Approve explicitly before execution. The simulator never sends mail or charges credits.",
  };
}

export async function receiptEmailDraft(env: Env, auth: AuthContext, jobId: string) {
  const link = await env.DB.prepare("SELECT email_ciphertext, email_iv, status FROM proton_links WHERE account_id = ?")
    .bind(auth.accountId).first<Record<string, unknown>>();
  if (!link) throw new OwnerzError("proton_not_linked", "Link a Proton Mail address first", 409);
  const decrypted = await decryptResult(env, String(link.email_ciphertext), String(link.email_iv)) as { email: string };
  const job = await getJob(env, auth, jobId);
  return {
    status: "draft_not_sent",
    to: decrypted.email,
    subject: `Ownerz receipt ${job.job_id}`,
    body: [
      "Your Ownerz job is complete.",
      `Job: ${job.job_id}`,
      `Tool: ${job.tool_id}`,
      `Credits: ${job.credits}`,
      `Input hash: ${job.input_hash}`,
      `Output hash: ${job.output_hash ?? "unknown"}`,
      "Open Ownerz with your MCP key to retrieve the encrypted result before expiry.",
    ].join("\n"),
    pqc_note: "PQC applies only to eligible encrypted Proton Mail when enabled by both accounts. This draft was not sent.",
  };
}

export async function driveBackupManifest(env: Env, auth: AuthContext) {
  const evidence = await exportEvidence(env, auth);
  const payload = JSON.stringify(evidence);
  return {
    schema_version: "ownerz.drive-backup-manifest.v1",
    filename: `ownerz-evidence-${evidence.exported_at}.json`,
    sha512: await sha512Hex(payload),
    sha256: await sha256Hex(payload),
    bytes: new TextEncoder().encode(payload).length,
    evidence,
    drive_cli: {
      mode: "bring_your_own_account",
      note: "Save the evidence JSON locally, then upload it with the official Proton Drive CLI. Ownerz never receives Drive session tokens or key password.",
    },
  };
}


export function freeMailOrderDraft(to: string, toolId: string, body: string, idempotencyKey: string) {
  const quoted = quote(toolId, { text: body });
  const subject = `Ownerz order: ${toolId}`;
  const orderBody = ["OWNERZ/1", `tool=${toolId}`, `idempotency_key=${idempotencyKey}`, "", body].join("\n");
  const params = new URLSearchParams({ subject, body: orderBody });
  return {
    mode: "proton_free_manual",
    status: "draft_not_sent",
    to,
    subject,
    body: orderBody,
    mailto: `mailto:${encodeURIComponent(to)}?${params.toString()}`,
    quote: quoted,
    instructions: "Open Proton Mail Free, enable post-quantum protection, review this draft, and send manually. No Bridge or paid plan is required.",
  };
}


export async function claimTrialKey(env: Env, auth: AuthContext | null, requestId?: string) {
  if (!auth) throw new OwnerzError("wallet_required", "Connect and verify a Starknet wallet before claiming the Ownerz trial", 401);
  if (!/^0x[0-9a-f]+$/i.test(auth.walletAddress)) throw new OwnerzError("wallet_required", "Trial can only be claimed by a wallet-verified account", 403);
  if (auth.authMethod === "oauth") throw new OwnerzError("wallet_session_required", "Claim the trial from the connected wallet session on the website, not from an OAuth grant.", 403);
  const network = authNetwork(auth);
  await assertRailEnabled(env, "trial_key", network, { accountId: auth.accountId });
  const timestamp = now();
  if (network === "starknet-mainnet") {
    const day = timestamp - 86400;
    const grants = await env.DB.prepare("SELECT COUNT(*) AS n FROM ledger_entries WHERE kind='trial_grant' AND network='starknet-mainnet' AND created_at>?").bind(day).first<Record<string,number>>();
    if (Number(grants?.n ?? 0) >= 200) throw new OwnerzError("trial_cap", "Daily mainnet trial cap reached. Try tomorrow; no credits were charged.", 429);
  }
  const existingTrial = await env.DB.prepare("SELECT id FROM ledger_entries WHERE account_id=? AND kind='trial_grant' AND network=? LIMIT 1").bind(auth.accountId, network).first();
  const expiresAt = timestamp + (network === "starknet-mainnet" ? 14 : 7) * 24 * 3600;
  const token = `ownerz_trial_${randomToken(32)}`;
  const ledger = await env.DB.prepare(`INSERT OR IGNORE INTO ledger_entries (id, account_id, kind, amount_credits, reference_id, created_at, network) VALUES (?, ?, 'trial_grant', 25, ?, ?, ?)`).bind(id("led"), auth.accountId, network === "starknet-mainnet" ? `${auth.accountId}:mainnet` : auth.accountId, timestamp, network).run();
  const claimed = !existingTrial && Boolean(ledger.meta.changes);
  if (claimed) {
    await ensureBalanceRow(env, auth.accountId, network);
    const statements = [
      env.DB.prepare(`UPDATE account_balances SET available_credits = available_credits + 25 WHERE account_id = ? AND network = ?`).bind(auth.accountId, network),
      syncMirrorStatement(env, auth.accountId),
      env.DB.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, revoked_at, created_at, kind, network) VALUES (?, ?, ?, ?, ?, 25, 0, ?, NULL, ?, 'trial', ?)`).bind(id("key"), auth.accountId, await tokenHashHex(token), token.slice(0,17), JSON.stringify(["catalog:read","tools:run","balance:read"]), expiresAt, timestamp, network),
    ];
    if (network === "starknet-mainnet") {
      // Spend-wall lot first in the batch: on a pre-0047 database the
      // batch fails before any balance/key mutation and the legacy
      // batch below runs instead. Deploy order is migration first;
      // the lot is what makes the 14-day expiry and metered/object
      // exclusion real, so a missing lot must never be silent in prod.
      const lot = env.DB.prepare(
        `INSERT OR IGNORE INTO credit_lots
           (id, account_id, network, kind, amount, remaining, expires_at, created_at, reference_id)
         VALUES (?, ?, 'starknet-mainnet', 'trial_mainnet', 25, 25, ?, ?, ?)`,
      ).bind(id("lot"), auth.accountId, expiresAt, timestamp, `${auth.accountId}:mainnet`);
      try {
        await env.DB.batch([lot, ...statements]);
      } catch {
        await env.DB.batch(statements);
      }
    } else {
      await env.DB.batch(statements);
    }
  }
  const balance = await getBalance(env, auth);
  return { network, status: claimed ? "trial_claimed" : "trial_already_claimed", already_claimed: !claimed, account_id: auth.accountId, wallet_address: auth.walletAddress, api_key: claimed ? token : null, credits_granted: claimed ? 25 : 0, balance_credits: balance.available_credits, spending_cap_credits: 25, expires_at: claimed ? expiresAt : null, welcome_grant_credits: network === "starknet-mainnet" ? 0 : 100, trial_grant_credits: 25, max_initial_grant_credits: network === "starknet-mainnet" ? 25 : 125, paid_credits: balance.paid_credits, trial_credits: balance.trial_credits, trial_expires_at: balance.trial_expires_at, guards: network === "starknet-mainnet" ? "25 once per wallet, 14-day expiry, max 200 grants/day, non-transferable, non-metered tool runs only (no metered tools, Ownerz-key Lumo/Translate, storage objects or payout), no Season 1 paid-use points" : undefined, warning: claimed ? "Shown once. Store it as a secret; never print it in chat, logs, or transcripts." : "Trial was already claimed for this wallet account; no duplicate credits were granted." };
}
