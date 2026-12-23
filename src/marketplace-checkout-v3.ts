import * as hash from "./starknet-hash";
import {
  canonicalFelt, FELT252_PRIME, normalizeIntentHash,
  normalizeStarknetAddressOrNull, OPEN_NOTE_DUST_ATOMIC,
  STRK20_POOL_FEE_STRK_ATOMIC, U128_LIMIT,
  type StarknetReceiptEvent, type StarknetTransactionReceipt,
} from "./payments";
import { OwnerzError, type Env } from "./types";

/**
 * Marketplace CheckoutV3 (OwnerzMarketplaceEscrow + STRK20 helper)
 * Sepolia wiring. Pure calldata/commitment/event logic plus bounded
 * read-only RPC checks; this module never signs and never holds a key.
 *
 * Deployed 2026-12-23 on Starknet Sepolia only (see
 * contracts/ownerz-marketplace-trade/SEPOLIA_DEPLOYMENT.md):
 * escrow 0x0497...8514, helper 0x0542...2f5f1, policy 1 (USDC) and
 * policy 11 (STRK) both 210 bps / 172800s dispute window, verified by
 * on-chain reads. Public 1 USDC flow pay -> confirm -> authorize ->
 * execute_split proven with seller receiving exactly 979000 atomic.
 * Private STRK20 helper path is NOT yet proven with a real shielded
 * wallet; calldata here follows the deployed helper ABI exactly.
 *
 * Gate: order creation/intents stay OFF unless the operator sets
 * MARKETPLACE_ORDERS_ENABLED=true. Addresses default to the deployed
 * Sepolia pair and may be overridden by env (rotation), but every
 * intent re-reads escrow/helper/policy state over Sepolia RPC and
 * fails closed on mismatch. There is deliberately no mainnet variable
 * read here: mainnet marketplace needs its own owner decision, legal
 * review, caps and a mainnet deploy. No Ownerz credits are issued for
 * a sale; the split settles on-chain to seller + fee recipient.
 */

export const MARKETPLACE_V3_SEPOLIA_ESCROW =
  "0x0497e1ae2b99956164bb6b3800ba71fcb860b77c0352fd20a0425d7c123d8514";
export const MARKETPLACE_V3_SEPOLIA_HELPER =
  "0x0542a080be75cf4b494c9e2f067abb2c6d7fb053e2adfaed4ea65411bbd2f5f1";
export const MARKETPLACE_V3_SEPOLIA_POOL =
  "0x0254a6b2997ef52e9f830ce1f543f6b29768295e8d17e2267d672c552cfe0d91";
/** Lab shortcut recorded at deploy: owner = arbiter = fee recipient. */
export const MARKETPLACE_V3_SEPOLIA_FEE_RECIPIENT =
  "0x0727b250db4d293befed1d6b495e562faa13a90f4f4311d017ebdaae15998148";
export const MARKETPLACE_V3_POLICY_BY_CURRENCY = { USDC: 1, STRK: 11 } as const;
export const MARKETPLACE_V3_FEE_BPS = 210;
export const MARKETPLACE_V3_DISPUTE_WINDOW_SECONDS = 172_800;
/** Escrow expiry convention: dispute deadline + 7 days (contract cap 30d). */
export const MARKETPLACE_V3_EXPIRY_AFTER_DISPUTE_SECONDS = 7 * 86_400;

const MARKET_TAG_FELT = "0x4f574e45525a5f4d41524b45545f5631"; // OWNERZ_MARKET_V1
const CONFIRM_TAG_FELT = "0x4f574e45525a5f4d41524b45545f434f4e4649524d5f5631"; // OWNERZ_MARKET_CONFIRM_V1

export interface MarketplaceV3Config {
  enabled: boolean;
  configured: boolean;
  network: "starknet-sepolia";
  mainnet: "not_configured_no_promise";
  escrow_address: string;
  helper_address: string;
  pool_address: string;
  fee_recipient_address: string;
  policy_by_currency: typeof MARKETPLACE_V3_POLICY_BY_CURRENCY;
  fee_bps: number;
  dispute_window_seconds: number;
  missing_env: string[];
  split_enforcement: "onchain_checkout_v3_sepolia";
}

function envAddress(
  vars: Record<string, string | undefined>, name: string, fallback: string,
  missing: string[],
): string {
  const raw = vars[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const normalized = normalizeStarknetAddressOrNull(raw);
  if (!normalized) { missing.push(name); return fallback; }
  return normalized;
}

export function marketplaceCheckoutV3Config(env: Env): MarketplaceV3Config {
  const vars = env as unknown as Record<string, string | undefined>;
  const missing: string[] = [];
  const escrow = envAddress(vars, "MARKETPLACE_CHECKOUT_V3_SEPOLIA_ADDRESS",
    MARKETPLACE_V3_SEPOLIA_ESCROW, missing);
  const helper = envAddress(vars, "MARKETPLACE_CHECKOUT_V3_SEPOLIA_HELPER_ADDRESS",
    MARKETPLACE_V3_SEPOLIA_HELPER, missing);
  const feeRecipient = envAddress(
    vars, "MARKETPLACE_CHECKOUT_V3_SEPOLIA_FEE_RECIPIENT_ADDRESS",
    MARKETPLACE_V3_SEPOLIA_FEE_RECIPIENT, missing);
  const pool = envAddress(vars, "MARKETPLACE_CHECKOUT_V3_SEPOLIA_POOL_ADDRESS",
    MARKETPLACE_V3_SEPOLIA_POOL, missing);
  const enabledFlag = ["true", "1"].includes(
    String(vars.MARKETPLACE_ORDERS_ENABLED ?? "").trim().toLowerCase());
  return {
    enabled: enabledFlag && missing.length === 0,
    configured: missing.length === 0,
    network: "starknet-sepolia",
    mainnet: "not_configured_no_promise",
    escrow_address: escrow,
    helper_address: helper,
    pool_address: pool,
    fee_recipient_address: feeRecipient,
    policy_by_currency: MARKETPLACE_V3_POLICY_BY_CURRENCY,
    fee_bps: MARKETPLACE_V3_FEE_BPS,
    dispute_window_seconds: MARKETPLACE_V3_DISPUTE_WINDOW_SECONDS,
    missing_env: missing,
    split_enforcement: "onchain_checkout_v3_sepolia",
  };
}

export function assertMarketplaceV3Enabled(env: Env): MarketplaceV3Config {
  const config = marketplaceCheckoutV3Config(env);
  if (!config.enabled) {
    throw new OwnerzError(
      "marketplace_orders_gated",
      "Marketplace multi-buyer orders are gated: Sepolia CheckoutV3 is not enabled (MARKETPLACE_ORDERS_ENABLED), so no order was created and no funds moved. Mainnet marketplace is not promised.",
      503,
      { missing_env: config.missing_env, network: config.network, mainnet: config.mainnet },
    );
  }
  return config;
}

/** 31 random bytes: felt252-safe single-use order secret. */
export function newMarketplaceOrderSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(31));
  return `0x${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

function checkedSecret(secret: string): string {
  const normalized = normalizeIntentHash(secret);
  if (!normalized || BigInt(normalized) >= FELT252_PRIME) {
    throw new OwnerzError("invalid_state", "Marketplace order secret is not a felt252", 409);
  }
  return normalized;
}

/**
 * Order commitment, identical for public order_hash and private
 * helper commitment: poseidon(OWNERZ_MARKET_V1, secret, seller,
 * token, amount, policy_id). Binding seller/token/amount/policy in
 * the preimage means a payment under this hash can only escrow the
 * exact quoted terms.
 */
export function marketplaceOrderCommitment(input: {
  secret: string; seller: string; token: string;
  amountAtomic: bigint; policyId: number;
}): string {
  const seller = normalizeStarknetAddressOrNull(input.seller);
  const token = normalizeStarknetAddressOrNull(input.token);
  if (!seller || !token || input.amountAtomic <= 0n
      || input.amountAtomic >= U128_LIMIT
      || !Number.isInteger(input.policyId) || input.policyId <= 0) {
    throw new OwnerzError("invalid_state",
      "Marketplace commitment requires seller, token, u128 amount and policy", 409);
  }
  return normalizeIntentHash(hash.computePoseidonHashOnElements([
    MARKET_TAG_FELT, checkedSecret(input.secret), seller, token,
    `0x${input.amountAtomic.toString(16)}`, `0x${input.policyId.toString(16)}`,
  ]))!;
}

/** poseidon(OWNERZ_MARKET_CONFIRM_V1, secret); stored on-chain at pay. */
export function marketplaceConfirmHash(secret: string): string {
  return normalizeIntentHash(hash.computePoseidonHashOnElements([
    CONFIRM_TAG_FELT, checkedSecret(secret),
  ]))!;
}

const u256Calldata = (amount: bigint) => [
  `0x${(amount & ((1n << 128n) - 1n)).toString(16)}`,
  `0x${(amount >> 128n).toString(16)}`,
];

export interface MarketplaceV3Terms {
  config: MarketplaceV3Config;
  orderHash: string;
  policyId: number;
  seller: string;
  token: string;
  amountAtomic: bigint;
  escrowExpiry: number;
}

/** Public pay: approve escrow exact amount, then pay(...) multicall. */
export function marketplacePublicPayCalls(terms: MarketplaceV3Terms) {
  return [
    {
      contract_address: terms.token, entrypoint: "approve",
      calldata: [terms.config.escrow_address, ...u256Calldata(terms.amountAtomic)],
    },
    {
      contract_address: terms.config.escrow_address, entrypoint: "pay",
      calldata: [
        canonicalFelt(terms.orderHash), `0x${terms.policyId.toString(16)}`,
        terms.seller, terms.token, ...u256Calldata(terms.amountAtomic),
        `0x${terms.escrowExpiry.toString(16)}`,
      ],
    },
  ];
}

/**
 * Private STRK20 pay via the deployed helper. Six-felt invoke
 * calldata [secret, seller, token, amount, policy_id, openNoteId];
 * withdraw carries amount + 1 atomic dust the helper returns to the
 * payer's open note (pool rejects zero-amount open-note deposits).
 * The secret is single-use payer-session material: it goes only to
 * the claim-token holder who created this intent, never in a URL.
 */
export function marketplacePrivatePayActions(
  terms: MarketplaceV3Terms & { secret: string; payer: string },
) {
  const amount = terms.amountAtomic;
  return [
    {
      type: "withdraw", token: canonicalFelt(terms.token),
      amount: canonicalFelt(`0x${(amount + OPEN_NOTE_DUST_ATOMIC).toString(16)}`),
      recipient: canonicalFelt(terms.config.helper_address),
    },
    {
      type: "transfer", token: canonicalFelt(terms.token), amount: "OPEN",
      recipient: canonicalFelt(terms.payer),
    },
    {
      type: "invoke", contract: canonicalFelt(terms.config.helper_address),
      calldata: [
        canonicalFelt(checkedSecret(terms.secret)),
        canonicalFelt(terms.seller), canonicalFelt(terms.token),
        `0x${amount.toString(16)}`, `0x${terms.policyId.toString(16)}`,
        "${openNoteIds[0]}",
      ],
    },
  ];
}

export function marketplaceConfirmCall(
  config: MarketplaceV3Config, orderHash: string,
  mode: "public" | "private", secret?: string,
) {
  return mode === "private"
    ? {
        contract_address: config.escrow_address, entrypoint: "confirm_with_secret",
        calldata: [canonicalFelt(orderHash), canonicalFelt(checkedSecret(secret ?? ""))],
      }
    : {
        contract_address: config.escrow_address, entrypoint: "confirm_delivery",
        calldata: [canonicalFelt(orderHash)],
      };
}

/** Evidence felt: first 31 bytes of the stored SHA-512, never content. */
export function marketplaceEvidenceFelt(evidenceHashSha512: string | null): string {
  if (!evidenceHashSha512) return "0x0";
  if (!/^[a-f0-9]{128}$/i.test(evidenceHashSha512)) {
    throw new OwnerzError("invalid_input", "evidence_hash must be SHA-512 hex");
  }
  return canonicalFelt(`0x${evidenceHashSha512.slice(0, 62)}`);
}

export function marketplaceDisputeCall(
  config: MarketplaceV3Config, orderHash: string,
  mode: "public" | "private", evidenceFelt: string, secret?: string,
) {
  return mode === "private"
    ? {
        contract_address: config.escrow_address,
        entrypoint: "open_dispute_with_secret",
        calldata: [
          canonicalFelt(orderHash), canonicalFelt(checkedSecret(secret ?? "")),
          evidenceFelt,
        ],
      }
    : {
        contract_address: config.escrow_address, entrypoint: "open_dispute",
        calldata: [canonicalFelt(orderHash), evidenceFelt],
      };
}

/** Arbiter-only authorize, then anyone executes the bound split. */
export function marketplaceReleaseCalls(config: MarketplaceV3Config, orderHash: string) {
  return {
    authorize_release: {
      contract_address: config.escrow_address, entrypoint: "authorize_release",
      calldata: [canonicalFelt(orderHash)],
      signer: "arbiter_operator_key_never_in_worker",
    },
    execute_split: {
      contract_address: config.escrow_address, entrypoint: "execute_split",
      calldata: [canonicalFelt(orderHash)], signer: "anyone",
    },
  };
}

/** Arbiter-only dispute resolution; buyer_bps of gross refunds buyer. */
export function marketplaceResolveDisputeCall(
  config: MarketplaceV3Config, orderHash: string, buyerBps: number,
) {
  if (!Number.isInteger(buyerBps) || buyerBps < 0 || buyerBps > 10_000) {
    throw new OwnerzError("invalid_input", "buyer_bps must be an integer 0..10000");
  }
  return {
    contract_address: config.escrow_address, entrypoint: "resolve_dispute",
    calldata: [canonicalFelt(orderHash), `0x${buyerBps.toString(16)}`],
    signer: "arbiter_operator_key_never_in_worker",
  };
}

// ---------------------------------------------------------------------------
// Receipt event verification (pure; mocks in tests, RPC fetch in orders)
// ---------------------------------------------------------------------------

export const MARKETPLACE_EVENT_SELECTORS = {
  OrderPaid: hash.getSelectorFromName("OrderPaid").toLowerCase(),
  PrivateOrderPaid: hash.getSelectorFromName("PrivateOrderPaid").toLowerCase(),
  DeliveryConfirmed: hash.getSelectorFromName("DeliveryConfirmed").toLowerCase(),
  SplitExecuted: hash.getSelectorFromName("SplitExecuted").toLowerCase(),
  DisputeOpened: hash.getSelectorFromName("DisputeOpened").toLowerCase(),
  DisputeResolved: hash.getSelectorFromName("DisputeResolved").toLowerCase(),
  OrderRefunded: hash.getSelectorFromName("OrderRefunded").toLowerCase(),
} as const;

const MAX_RECEIPT_EVENTS = 1024;

function felt(value: string | undefined): bigint | null {
  if (typeof value !== "string" || !/^0x[0-9a-f]{1,64}$/i.test(value.trim())) return null;
  try { return BigInt(value.trim()); } catch { return null; }
}

export function assertReceiptSucceeded(
  receipt: StarknetTransactionReceipt, txHash: string,
): StarknetReceiptEvent[] {
  const normalizedTx = normalizeIntentHash(txHash);
  if (!normalizedTx) throw new OwnerzError("invalid_tx_hash", "tx_hash must be a Starknet hash");
  if (receipt?.transaction_hash
      && normalizeIntentHash(receipt.transaction_hash) !== normalizedTx) {
    throw new OwnerzError("tx_hash_mismatch", "Receipt does not match tx_hash", 409);
  }
  if (receipt?.execution_status !== "SUCCEEDED"
      || !["ACCEPTED_ON_L2", "ACCEPTED_ON_L1"].includes(String(receipt?.finality_status))) {
    throw new OwnerzError("payment_not_final",
      "Transaction is not accepted yet; verify again shortly and do not pay again", 409);
  }
  const events = Array.isArray(receipt.events) ? receipt.events : [];
  if (events.length > MAX_RECEIPT_EVENTS) {
    throw new OwnerzError("invalid_receipt", "Receipt has too many events", 409);
  }
  return events;
}

function findEvent(
  events: StarknetReceiptEvent[], emitter: string, selector: string,
): StarknetReceiptEvent[] {
  const from = normalizeStarknetAddressOrNull(emitter);
  return events.filter((event) =>
    normalizeStarknetAddressOrNull(event.from_address) === from
    && (event.keys?.[0] ?? "").toLowerCase() === selector);
}

export interface ParsedOrderPaid {
  orderHash: string; payer: string; seller: string; token: string;
  amountAtomic: bigint; feeBps: number; policyId: number;
  disputeDeadline: number; expiry: number; isPrivate: boolean;
}

/**
 * OrderPaid: keys [selector, order_hash, payer], data 9 felts
 * [seller, token, amount_low, amount_high, fee_bps, policy_id,
 * dispute_deadline, expiry, is_private].
 */
export function parseOrderPaid(event: StarknetReceiptEvent): ParsedOrderPaid | null {
  const keys = event.keys ?? []; const data = event.data ?? [];
  if ((keys[0] ?? "").toLowerCase() !== MARKETPLACE_EVENT_SELECTORS.OrderPaid
      || keys.length !== 3 || data.length !== 9) return null;
  const orderHash = normalizeIntentHash(keys[1]);
  const payer = normalizeStarknetAddressOrNull(keys[2]);
  const seller = normalizeStarknetAddressOrNull(data[0]);
  const token = normalizeStarknetAddressOrNull(data[1]);
  const low = felt(data[2]); const high = felt(data[3]);
  const feeBps = felt(data[4]); const policyId = felt(data[5]);
  const disputeDeadline = felt(data[6]); const expiry = felt(data[7]);
  const isPrivate = felt(data[8]);
  if (!orderHash || !payer || !seller || !token || low === null || high === null
      || feeBps === null || policyId === null || disputeDeadline === null
      || expiry === null || (isPrivate !== 0n && isPrivate !== 1n)) return null;
  return {
    orderHash, payer, seller, token,
    amountAtomic: low + (high << 128n),
    feeBps: Number(feeBps), policyId: Number(policyId),
    disputeDeadline: Number(disputeDeadline), expiry: Number(expiry),
    isPrivate: isPrivate === 1n,
  };
}

export interface ExpectedOrderPayment {
  config: MarketplaceV3Config;
  orderHash: string;
  mode: "public" | "private";
  payer: string; // buyer for public, helper for private
  seller: string;
  token: string;
  amountAtomic: bigint;
  policyId: number;
}

export function verifyOrderPaidReceipt(
  receipt: StarknetTransactionReceipt, txHash: string,
  expected: ExpectedOrderPayment,
): ParsedOrderPaid {
  const events = assertReceiptSucceeded(receipt, txHash);
  const candidates = findEvent(events, expected.config.escrow_address,
    MARKETPLACE_EVENT_SELECTORS.OrderPaid)
    .map(parseOrderPaid)
    .filter((event): event is ParsedOrderPaid => event !== null);
  const match = candidates.find((event) =>
    event.orderHash === normalizeIntentHash(expected.orderHash)
    && event.payer === normalizeStarknetAddressOrNull(expected.payer)
    && event.seller === normalizeStarknetAddressOrNull(expected.seller)
    && event.token === normalizeStarknetAddressOrNull(expected.token)
    && event.amountAtomic === expected.amountAtomic
    && event.feeBps === MARKETPLACE_V3_FEE_BPS
    && event.policyId === expected.policyId
    && event.isPrivate === (expected.mode === "private")
    && event.expiry > event.disputeDeadline);
  if (!match) {
    throw new OwnerzError("order_payment_event_mismatch",
      "No OrderPaid event from the Sepolia CheckoutV3 escrow matches this order's hash, payer, seller, token, exact amount, 210 bps policy and mode. Do not pay again; check the transaction hash.", 409);
  }
  if (expected.mode === "private") {
    const helperEvents = findEvent(events, expected.config.helper_address,
      MARKETPLACE_EVENT_SELECTORS.PrivateOrderPaid);
    const helperMatch = helperEvents.some((event) => {
      const keys = event.keys ?? []; const data = event.data ?? [];
      return keys.length === 2 && data.length === 4
        && normalizeIntentHash(keys[1]) === normalizeIntentHash(expected.orderHash)
        && normalizeStarknetAddressOrNull(data[0])
          === normalizeStarknetAddressOrNull(expected.seller)
        && normalizeStarknetAddressOrNull(data[1])
          === normalizeStarknetAddressOrNull(expected.token)
        && felt(data[2]) === expected.amountAtomic
        && felt(data[3]) === BigInt(expected.policyId);
    });
    if (!helperMatch) {
      throw new OwnerzError("order_payment_event_mismatch",
        "Private order payment is missing the matching PrivateOrderPaid helper event. Do not pay again.", 409);
    }
  }
  return match;
}

function verifySimpleOrderEvent(
  receipt: StarknetTransactionReceipt, txHash: string,
  config: MarketplaceV3Config, selector: string, orderHash: string,
  code: string, message: string,
): StarknetReceiptEvent {
  const events = assertReceiptSucceeded(receipt, txHash);
  const match = findEvent(events, config.escrow_address, selector)
    .find((event) => normalizeIntentHash(event.keys?.[1])
      === normalizeIntentHash(orderHash));
  if (!match) throw new OwnerzError(code, message, 409);
  return match;
}

export function verifyDeliveryConfirmedReceipt(
  receipt: StarknetTransactionReceipt, txHash: string,
  config: MarketplaceV3Config, orderHash: string,
) {
  verifySimpleOrderEvent(receipt, txHash, config,
    MARKETPLACE_EVENT_SELECTORS.DeliveryConfirmed, orderHash,
    "confirm_event_mismatch",
    "No DeliveryConfirmed event for this order in that transaction.");
}

export function verifyDisputeOpenedReceipt(
  receipt: StarknetTransactionReceipt, txHash: string,
  config: MarketplaceV3Config, orderHash: string,
) {
  const event = verifySimpleOrderEvent(receipt, txHash, config,
    MARKETPLACE_EVENT_SELECTORS.DisputeOpened, orderHash,
    "dispute_event_mismatch",
    "No DisputeOpened event for this order in that transaction.");
  return { openedBy: normalizeStarknetAddressOrNull(event.data?.[0]) };
}

export function verifySplitExecutedReceipt(
  receipt: StarknetTransactionReceipt, txHash: string,
  config: MarketplaceV3Config, orderHash: string,
  expected: { seller: string; token: string; sellerAtomic: bigint; feeAtomic: bigint },
) {
  const event = verifySimpleOrderEvent(receipt, txHash, config,
    MARKETPLACE_EVENT_SELECTORS.SplitExecuted, orderHash,
    "split_event_mismatch",
    "No SplitExecuted event for this order in that transaction; release was not recorded.");
  const keys = event.keys ?? []; const data = event.data ?? [];
  const low = (i: number) => felt(data[i]);
  const sellerAmount = low(1) !== null && low(2) !== null
    ? low(1)! + (low(2)! << 128n) : null;
  const feeAmount = low(3) !== null && low(4) !== null
    ? low(3)! + (low(4)! << 128n) : null;
  if (keys.length !== 3 || data.length !== 5
      || normalizeStarknetAddressOrNull(keys[2])
        !== normalizeStarknetAddressOrNull(expected.seller)
      || normalizeStarknetAddressOrNull(data[0])
        !== normalizeStarknetAddressOrNull(expected.token)
      || sellerAmount !== expected.sellerAtomic
      || feeAmount !== expected.feeAtomic) {
    throw new OwnerzError("split_event_mismatch",
      "SplitExecuted amounts do not match this order's 97.9/2.1 snapshot; release was not recorded.", 409);
  }
  return { sellerAtomic: sellerAmount, feeAtomic: feeAmount };
}

export function verifyDisputeResolvedReceipt(
  receipt: StarknetTransactionReceipt, txHash: string,
  config: MarketplaceV3Config, orderHash: string,
  expected: { buyerBps: number; buyerAtomic: bigint; sellerAtomic: bigint; feeAtomic: bigint },
) {
  const event = verifySimpleOrderEvent(receipt, txHash, config,
    MARKETPLACE_EVENT_SELECTORS.DisputeResolved, orderHash,
    "dispute_resolved_event_mismatch",
    "No DisputeResolved event for this order in that transaction; outcome was not recorded.");
  const data = event.data ?? [];
  const u256 = (i: number) => {
    const lo = felt(data[i]); const hi = felt(data[i + 1]);
    return lo !== null && hi !== null ? lo + (hi << 128n) : null;
  };
  if (data.length !== 7 || felt(data[0]) !== BigInt(expected.buyerBps)
      || u256(1) !== expected.buyerAtomic
      || u256(3) !== expected.sellerAtomic
      || u256(5) !== expected.feeAtomic) {
    throw new OwnerzError("dispute_resolved_event_mismatch",
      "DisputeResolved amounts do not match the expected outcome; outcome was not recorded.", 409);
  }
}

// ---------------------------------------------------------------------------
// Read-only Sepolia preflight (fail closed before any wallet prompt)
// ---------------------------------------------------------------------------

export type MarketplaceRpcCall = (
  contract: string, entrypoint: string, calldata: string[],
) => Promise<string[]>;

export function sepoliaRpcCall(env: Env): MarketplaceRpcCall {
  return async (contract, entrypoint, calldata) => {
    const rpcUrl = (env.STARKNET_RPC_URL ?? "").trim();
    if (!rpcUrl) {
      throw new OwnerzError("marketplace_rpc_not_configured",
        "Sepolia RPC is not configured; marketplace intent was not created and no funds moved.", 503);
    }
    const response = await fetch(rpcUrl, {
      method: "POST", headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        jsonrpc: "2.0", id: 1, method: "starknet_call",
        params: [{
          contract_address: contract,
          entry_point_selector: hash.getSelectorFromName(entrypoint),
          calldata,
        }, "latest"],
      }),
    });
    const data = await response.json().catch(() => null) as
      { result?: string[]; error?: unknown } | null;
    if (!response.ok || !Array.isArray(data?.result)) {
      throw new OwnerzError("marketplace_preflight_failed",
        `Sepolia preflight read ${entrypoint} failed; no intent was created and no funds moved. Retry shortly.`, 503);
    }
    return data.result;
  };
}

/**
 * Verify the deployed wiring the intent relies on: escrow not paused,
 * helper authorized on escrow and bound back to escrow+pool, fee
 * recipient as configured, policy active at exactly 210 bps with the
 * 48h window and a cap covering the amount, token allowlisted.
 */
export async function assertMarketplaceV3Preflight(
  config: MarketplaceV3Config, call: MarketplaceRpcCall,
  input: { currency: "USDC" | "STRK"; token: string; amountAtomic: bigint },
) {
  const policyId = MARKETPLACE_V3_POLICY_BY_CURRENCY[input.currency];
  const [paused, helper, feeRecipient, policy, tokenAllowed,
    helperEscrow, helperPool, helperPaused] = await Promise.all([
    call(config.escrow_address, "is_paused", []),
    call(config.escrow_address, "helper", []),
    call(config.escrow_address, "fee_recipient", []),
    call(config.escrow_address, "get_policy", [`0x${policyId.toString(16)}`]),
    call(config.escrow_address, "is_token_allowed", [input.token]),
    call(config.helper_address, "escrow", []),
    call(config.helper_address, "pool", []),
    call(config.helper_address, "is_paused", []),
  ]);
  const addr = (result: string[]) => normalizeStarknetAddressOrNull(result[0]);
  const maxAmount = felt(policy[2]) !== null && felt(policy[3]) !== null
    ? felt(policy[2])! + (felt(policy[3])! << 128n) : null;
  const checks: Array<[boolean, string]> = [
    [felt(paused[0]) === 0n, "escrow is paused"],
    [addr(helper) === config.helper_address, "escrow helper does not match configuration"],
    [addr(feeRecipient) === config.fee_recipient_address,
      "escrow fee recipient does not match configuration"],
    [policy.length === 5 && felt(policy[0]) === BigInt(MARKETPLACE_V3_FEE_BPS),
      "policy fee is not 210 bps"],
    [felt(policy[1]) === BigInt(MARKETPLACE_V3_DISPUTE_WINDOW_SECONDS),
      "policy dispute window is not 172800 seconds"],
    [maxAmount !== null && input.amountAtomic <= maxAmount,
      "amount exceeds the policy cap"],
    [felt(policy[4]) === 1n, "policy is not active"],
    [felt(tokenAllowed[0]) === 1n, "token is not allowlisted on the escrow"],
    [addr(helperEscrow) === config.escrow_address, "helper is not bound to this escrow"],
    [addr(helperPool) === config.pool_address, "helper pool does not match configuration"],
    [felt(helperPaused[0]) === 0n, "helper is paused"],
  ];
  const failed = checks.filter(([ok]) => !ok).map(([, label]) => label);
  if (failed.length) {
    throw new OwnerzError("marketplace_preflight_failed",
      `Sepolia CheckoutV3 preflight failed (${failed.join("; ")}); no intent was created and no funds moved.`, 503,
      { failed_checks: failed, network: config.network, mainnet: config.mainnet });
  }
  return { policy_id: policyId, fee_bps: MARKETPLACE_V3_FEE_BPS,
    dispute_window_seconds: MARKETPLACE_V3_DISPUTE_WINDOW_SECONDS };
}

export const MARKETPLACE_PRIVATE_PREFLIGHT_NOTE =
  `Private STRK20 payment needs the exact amount shielded plus 1 atomic unit of open-note dust and ${Number(STRK20_POOL_FEE_STRK_ATOMIC) / 1e18} STRK shielded for the pool fee; public balance does not count. Payer identity inside the pool is hidden; seller, token, amount, policy and timing at the pool/helper/escrow edge are public.`;
