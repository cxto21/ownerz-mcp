import { id, now } from "./core";
import { sha512Hex } from "./crypto";
import { authNetwork, resolveNetworkConfig } from "./network";
import { normalizeStarknetAddressOrNull } from "./payments";
import { createPaymentLink, parseUsdAmountToCents, verifyPaymentLink } from "./payment-links";
import { STARKNET_TOOL_REGISTRY } from "./starknet-tool-registry";
import { OwnerzError, type AuthContext, type Env } from "./types";

/**
 * STRK20 payment layer for tools registered by third parties in the
 * Ownerz Starknet Cairo registry (ERC-8257 semantics).
 *
 * No new contract is needed: the existing
 * Checkout escrow + STRK20 helper + single-use payment-link intent
 * already move public/private funds to escrow with the creator as
 * beneficiary. This module adds the missing binding layer:
 * creator-issued quote -> escrow payment -> verified exactly once ->
 * one-time invocation access token (hash only at rest) that the
 * creator endpoint consumes before serving the tool.
 *
 * Honest limits: Ownerz never proxies the creator endpoint (SSRF and
 * trust boundary) and release from escrow is operator-executed today.
 * Mainnet is public-only in this layer (escrow v2 binds beneficiary
 * onchain); private external-tool payment stays Sepolia until helper
 * v3 binds beneficiary without operator pre-registration.
 * See docs/tool-payments.md.
 */

export const TOOL_PAYMENT_MAX_CENTS = 1_000; // ~USD 10 pilot cap
export const TOOL_PAYMENT_ACCESS_TTL_SECONDS = 3600;

export function validateToolPaymentQuoteInput(input: Record<string, unknown>) {
  const toolId = Number(input.registry_tool_id);
  if (!Number.isSafeInteger(toolId) || toolId < 1 || toolId > 1_000_000) {
    throw new OwnerzError("invalid_tool_id", "registry_tool_id must be a positive integer");
  }
  const amountCents = parseUsdAmountToCents(input.amount_usd);
  if (amountCents > TOOL_PAYMENT_MAX_CENTS) {
    throw new OwnerzError("amount_over_cap",
      `Tool payment pilot cap is ~USD ${(TOOL_PAYMENT_MAX_CENTS / 100).toFixed(2)} per invocation`);
  }
  const endpoint = String(input.endpoint ?? "").trim();
  let url: URL;
  try { url = new URL(endpoint); } catch {
    throw new OwnerzError("invalid_endpoint", "endpoint must be an https URL");
  }
  if (url.protocol !== "https:" || url.username || url.password
      || /^(localhost|127\.|10\.|192\.168\.|169\.254\.|\[::1\])/.test(url.hostname)) {
    throw new OwnerzError("invalid_endpoint", "endpoint must be a public https URL without credentials");
  }
  const manifestUri = input.manifest_uri === undefined ? null
    : String(input.manifest_uri).trim().slice(0, 2048) || null;
  if (manifestUri && !/^https:\/\//.test(manifestUri)) {
    throw new OwnerzError("invalid_manifest_uri", "manifest_uri must be https");
  }
  const mode = String(input.mode ?? "both").trim().toLowerCase();
  if (mode !== "public" && mode !== "private" && mode !== "both") {
    throw new OwnerzError("invalid_mode", "mode must be public, private, or both");
  }
  return { toolId, amountCents, endpoint: url.toString(), manifestUri, mode };
}

export interface RegistryReader {
  creatorOf(toolId: number): Promise<string | null>;
  isActive(toolId: number): Promise<boolean>;
}

export function rpcRegistryReader(env: Env, network: "starknet-sepolia" | "starknet-mainnet" = "starknet-sepolia"): RegistryReader {
  const rpcUrl = resolveNetworkConfig(env, network).rpcUrl;
  const registryAddress = network === "starknet-mainnet"
    ? STARKNET_TOOL_REGISTRY.mainnet.address : STARKNET_TOOL_REGISTRY.sepolia.address;
  const call = async (entrypoint: string, toolId: number): Promise<string[]> => {
    if (!rpcUrl) throw new OwnerzError("registry_rpc_unavailable", `Starknet RPC is not configured for ${network}`, 503);
    const { hash } = await import("starknet");
    const res = await fetch(rpcUrl, {
      method: "POST", headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "starknet_call", params: [{
        contract_address: registryAddress,
        entry_point_selector: hash.getSelectorFromName(entrypoint),
        calldata: [`0x${toolId.toString(16)}`],
      }, "latest"] }),
    });
    const data = await res.json().catch(() => null) as { result?: string[] } | null;
    if (!res.ok || !Array.isArray(data?.result)) {
      throw new OwnerzError("registry_read_failed", "Could not read the tool registry; quote not created", 503);
    }
    return data.result;
  };
  return {
    creatorOf: async (toolId) => normalizeStarknetAddressOrNull((await call("creator_of", toolId))[0]),
    isActive: async (toolId) => BigInt((await call("is_active", toolId))[0] ?? "0x0") !== 0n,
  };
}

export async function createToolPaymentQuote(
  env: Env, auth: AuthContext, input: Record<string, unknown>, origin: string,
  reader?: RegistryReader,
) {
  const network = authNetwork(auth);
  const registryAddress = network === "starknet-mainnet"
    ? STARKNET_TOOL_REGISTRY.mainnet.address : STARKNET_TOOL_REGISTRY.sepolia.address;
  reader ??= rpcRegistryReader(env, network);
  const creator = normalizeStarknetAddressOrNull(auth.walletAddress);
  if (!creator) throw new OwnerzError("wallet_required", "A verified Starknet wallet is required", 403);
  const quote = validateToolPaymentQuoteInput(input);
  if (network === "starknet-mainnet" && quote.mode !== "public") {
    throw new OwnerzError("mainnet_public_only",
      "External registered-tool payments on mainnet are public-only until helper v3 binds the beneficiary without operator pre-registration. Use mode public on mainnet, or private/both on Sepolia. No funds were moved.", 403);
  }
  const [onchainCreator, active] = await Promise.all([
    reader.creatorOf(quote.toolId), reader.isActive(quote.toolId),
  ]);
  if (!active) throw new OwnerzError("tool_not_active", "Registry tool is not active", 404);
  if (onchainCreator !== creator) {
    throw new OwnerzError("creator_mismatch",
      "Only the registry creator wallet can issue a payment quote for this tool", 403);
  }
  const link = await createPaymentLink(env, auth, {
    amount_usd: (quote.amountCents / 100).toFixed(2),
    currency: "USDC", mode: quote.mode,
    note: `Tool #${quote.toolId} invocation`,
    expires_in_seconds: 7 * 24 * 3600,
  }, origin) as Record<string, unknown>;
  const quoteId = id("tquote");
  const createdAt = now();
  await env.DB.prepare(
    `INSERT INTO external_tool_payments
       (id, payment_link_id, creator_account_id, network, registry_address, registry_tool_id,
        creator_address, endpoint, manifest_uri, amount_cents, currency, mode, status,
        created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'USDC', ?, 'quoted', ?, ?)`,
  ).bind(quoteId, String(link.payment_link_id), auth.accountId, network,
    registryAddress, quote.toolId, creator,
    quote.endpoint, quote.manifestUri, quote.amountCents, quote.mode,
    createdAt, Number(link.expires_at)).run();
  return {
    quote_id: quoteId,
    network_id: network,
    registry_address: registryAddress,
    registry_tool_id: quote.toolId,
    creator_address: creator,
    endpoint: quote.endpoint,
    amount_usd: quote.amountCents / 100,
    amount_display: link.amount_display,
    mode: quote.mode,
    pay_url: link.url,
    payment_link_id: link.payment_link_id,
    expires_at: link.expires_at,
    escrow: "existing Ownerz Checkout escrow via single-use payment link; payout owed to creator, operator release",
    next_step: network === "starknet-mainnet" ? "Payer opens pay_url and pays public escrow on Starknet mainnet, then POST /api/tool-payments/:quote_id/verify with intent_id and tx_hash to receive the one-time invocation access token." : "Payer opens pay_url, pays public or private STRK20, then POST /api/tool-payments/:quote_id/verify with intent_id and tx_hash to receive the one-time invocation access token.",
  };
}

async function getQuote(env: Env, quoteId: string) {
  if (!/^tquote_[a-f0-9]{32}$/.test(quoteId)) return null;
  return env.DB.prepare("SELECT * FROM external_tool_payments WHERE id = ?")
    .bind(quoteId).first<Record<string, unknown>>();
}

export async function verifyToolPayment(
  env: Env, quoteId: string,
  input: { intent_id?: unknown; tx_hash?: unknown },
  deps: Parameters<typeof verifyPaymentLink>[3] = {},
) {
  const row = await getQuote(env, quoteId);
  if (!row) throw new OwnerzError("quote_not_found", "Tool payment quote not found", 404);
  if (row.access_token_hash) {
    return { quote_id: quoteId, status: row.consumed_at ? "consumed" : "paid",
      access_token: null, note: "Access token was already issued once and is stored only as a hash; it cannot be shown again." };
  }
  const result = await verifyPaymentLink(env, String(row.payment_link_id), input, deps);
  const tokenBytes = crypto.getRandomValues(new Uint8Array(32));
  const accessToken = `ownz_tool_${[...tokenBytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  const accessExpiresAt = now() + TOOL_PAYMENT_ACCESS_TTL_SECONDS;
  const updated = await env.DB.prepare(
    `UPDATE external_tool_payments
        SET status = 'paid', access_token_hash = ?, access_expires_at = ?,
            paid_intent_id = ?, paid_tx_hash = ?
      WHERE id = ? AND access_token_hash IS NULL`,
  ).bind(await sha512Hex(accessToken), accessExpiresAt,
    String(input.intent_id ?? ""), String(result.tx_hash ?? ""), quoteId).run();
  if (!updated.meta.changes) {
    return { quote_id: quoteId, status: "paid", access_token: null,
      note: "Access token was already issued once and cannot be shown again." };
  }
  return {
    quote_id: quoteId, status: "paid",
    registry_tool_id: Number(row.registry_tool_id),
    endpoint: row.endpoint,
    access_token: accessToken,
    access_expires_at: accessExpiresAt,
    payout_owed_to: result.payout_owed_to,
    payout_status: result.payout_status,
    receipt: result.receipt,
    next_step: "Present access_token once to the creator endpoint. The endpoint consumes it via POST /api/tool-payments/access/consume before serving.",
  };
}

/** Creator endpoint gate: consumes the token exactly once. */
export async function consumeToolPaymentAccess(env: Env, input: { access_token?: unknown }) {
  const token = String(input.access_token ?? "");
  if (!/^ownz_tool_[a-f0-9]{64}$/.test(token)) {
    throw new OwnerzError("invalid_access_token", "Invalid tool access token", 401);
  }
  const hash = await sha512Hex(token);
  const row = await env.DB.prepare(
    "SELECT * FROM external_tool_payments WHERE access_token_hash = ?",
  ).bind(hash).first<Record<string, unknown>>();
  if (!row) throw new OwnerzError("invalid_access_token", "Invalid tool access token", 401);
  if (row.consumed_at) throw new OwnerzError("access_token_consumed", "Access token already consumed", 409);
  if (Number(row.access_expires_at ?? 0) <= now()) {
    throw new OwnerzError("access_token_expired", "Access token expired; payer may request a refund path from the creator", 410);
  }
  const updated = await env.DB.prepare(
    `UPDATE external_tool_payments SET status = 'consumed', consumed_at = ?
      WHERE id = ? AND consumed_at IS NULL AND access_expires_at > ?`,
  ).bind(now(), String(row.id), now()).run();
  if (!updated.meta.changes) {
    throw new OwnerzError("access_token_consumed", "Access token already consumed", 409);
  }
  return {
    authorized: true,
    quote_id: row.id,
    registry_address: row.registry_address,
    registry_tool_id: Number(row.registry_tool_id),
    creator_address: row.creator_address,
    amount_cents: Number(row.amount_cents),
    currency: row.currency,
    network_id: row.network,
    paid_tx_hash: row.paid_tx_hash,
  };
}
