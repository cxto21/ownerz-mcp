import * as hash from "./starknet-hash";
import { sha256Hex } from "./crypto";
import { medianStrkRateUsd, validateStrkRateUsd } from "./pricing";
import { DEFAULT_NETWORK, isNetworkEnabled, NETWORKS, type Network } from "./network";

/**
 * Ownerz Checkout payment model (Starknet Sepolia, escrow contract).
 *
 * The public payment destination is the Ownerz Checkout contract, never a
 * personal/treasury wallet. The beneficiary that escrow releases to is
 * server-side configuration only: it is validated here and checked against
 * the contract event, but it is never included in a public response, page,
 * manifest, catalog, or payment intent returned to a payer.
 *
 * `CHECKOUT_CONTRACT_ADDRESS` is empty until the Sepolia checkout contract
 * is deployed and approved. While it is empty (or the server-side
 * beneficiary is missing, or the network is not Sepolia) payments are
 * disabled and no wallet or contract receives funds through Ownerz.
 */

export interface PaymentEnv {
  CHECKOUT_CONTRACT_ADDRESS?: string;
  STRK20_HELPER_ADDRESS?: string;
  STRK20_POOL_ADDRESS?: string;
  /** Server-side only. Never serialize this value to a client. */
  BENEFICIARY_ADDRESS?: string;
  /**
   * Legacy server-side alias for BENEFICIARY_ADDRESS, accepted only so an
   * operator can migrate configuration. Never serialize this value either;
   * it is not a public payment destination anymore.
   */
  TREASURY_ADDRESS?: string;
  STARKNET_CHAIN_ID?: string;
  STARKNET_RPC_URL?: string;
  USDC_ADDRESS?: string;
  STRK_ADDRESS?: string;
  /** Mainnet slots: unset in production; setting them enables nothing. */
  MAINNET_CHECKOUT_CONTRACT_ADDRESS?: string;
  MAINNET_BENEFICIARY_ADDRESS?: string;
  MAINNET_STRK20_POOL_ADDRESS?: string;
  STARKNET_MAINNET_RPC_URL?: string;
  KV?: KVNamespace;
}

export type PaymentStatus =
  | "configured"
  | "checkout_pending"
  | "beneficiary_pending"
  | "mainnet_disabled";

export interface ResolvedPaymentConfig {
  network: string;
  testnetOnly: boolean;
  mainnetEnabled: boolean;
  checkoutContractAddress: string | null;
  checkoutConfigured: boolean;
  /** Server-side only; do not copy into public payloads. */
  beneficiaryAddress: string | null;
  beneficiaryConfigured: boolean;
  configured: boolean;
  paymentsEnabled: boolean;
  status: PaymentStatus;
}

/** Normalize a Starknet address, or return null for empty/invalid/zero. */
export function normalizeStarknetAddressOrNull(
  value: string | undefined | null,
): string | null {
  const normalized = (value ?? "").trim().toLowerCase();
  if (!/^0x[0-9a-f]{1,64}$/.test(normalized) || /^0x0+$/.test(normalized)) {
    return null;
  }
  return `0x${normalized.slice(2).padStart(64, "0")}`;
}

export function isValidStarknetAddress(value: string | undefined | null): boolean {
  return normalizeStarknetAddressOrNull(value) !== null;
}

/**
 * Canonical Wallet API felt encoding: minimal hex, no leading zeros.
 * The wallet-api FELT pattern is `^0x(0|[a-fA-F1-9][a-fA-F0-9]{0,62})$`
 * (at most 63 hex digits); Ownerz stores addresses/commitments zero-padded
 * to 64 digits for stable comparisons, and those padded forms must never
 * be sent to a wallet as STRK20 action fields or calldata.
 */
/**
 * Starknet field prime: felt252 values must stay below
 * p = 2^251 + 17 * 2^192 + 1. (Intent hashes are additionally masked
 * below 2^251, but Poseidon commitments legitimately land between 2^251
 * and p, so the generic felt bound is the prime, not 2^251.)
 */
export const FELT252_PRIME = (1n << 251n) + 17n * (1n << 192n) + 1n;
/** Helper/checkout amounts are u128 on-chain; reject anything wider. */
export const U128_LIMIT = 1n << 128n;

export function canonicalFelt(value: string): string {
  // Bounded, fail-closed: BigInt() alone would accept decimal strings,
  // signs, whitespace-padded and arbitrarily long input.
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{1,64}$/.test(value.trim())) {
    throw new Error("felt must be a 0x-prefixed hex string of at most 64 digits");
  }
  // NOTE: the field-prime bound is deliberately not enforced here yet.
  // normalizeStarknetAddressOrNull accepts any non-zero 64-digit hex and
  // existing fixtures/callers rely on that shape; tightening address
  // validation to < p needs a coordinated fixture/config migration.
  // Format and length are bounded so encoding itself cannot be abused.
  return `0x${BigInt(value.trim()).toString(16)}`;
}

/**
 * Atomic units returned to the payer's open note. The privacy pool asserts
 * open-note deposits are non-zero, so the withdraw carries amount + dust
 * and the helper fills the note with exactly this dust.
 */
export const OPEN_NOTE_DUST_ATOMIC = 1n;

/**
 * STRK20 pool fee on Sepolia, verified on-chain 2026-12-19 via
 * `get_fee_amount()` on the official pool: 2 STRK, charged from shielded
 * STRK by the wallet's fee action on top of the payment amount. Surfaced
 * in intents for preflight display; the wallet remains the authority.
 */
export const STRK20_POOL_FEE_STRK_ATOMIC = 2_000_000_000_000_000_000n;

export interface PoolFeeReading {
  pool_fee_strk_atomic: string;
  pool_fee_strk: string;
  source: "live_rpc" | "last_verified";
  network: Network;
  note: string;
}

function formatStrkAtomic(atomic: bigint): string {
  const whole = atomic / 10n ** 18n;
  const frac = (atomic % 10n ** 18n).toString().padStart(18, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}

/**
 * Live STRK20 pool-fee display (P0): read `get_fee_amount()` from the
 * configured Sepolia pool over RPC, bounded and fail-soft. On any
 * failure the last on-chain-verified value is returned and labeled as
 * such — never presented as live. The wallet remains the authority at
 * signing time; a changed fee must be re-shown before signing.
 */
export const MAINNET_POOL_FEE_FALLBACK_ATOMIC = 4_500_000_000_000_000_000n;

export async function readPoolFee(
  env: PaymentEnv,
  network: Network = DEFAULT_NETWORK,
  fetchFn: typeof fetch = fetch,
): Promise<PoolFeeReading> {
  const mainnet = network === "starknet-mainnet";
  const fallbackAtomic = mainnet ? MAINNET_POOL_FEE_FALLBACK_ATOMIC : STRK20_POOL_FEE_STRK_ATOMIC;
  const fallback = (note: string): PoolFeeReading => ({
    pool_fee_strk_atomic: fallbackAtomic.toString(),
    pool_fee_strk: formatStrkAtomic(fallbackAtomic),
    source: "last_verified",
    network,
    note,
  });
  const pool = normalizeStarknetAddressOrNull(
    mainnet ? env.MAINNET_STRK20_POOL_ADDRESS : env.STRK20_POOL_ADDRESS,
  );
  const rpc = ((mainnet ? env.STARKNET_MAINNET_RPC_URL : env.STARKNET_RPC_URL) ?? "").trim();
  if (!pool || !/^https:\/\//.test(rpc) || rpc.length > 2048) {
    return fallback("Pool fee last verified on-chain 2026-12-19; live read not configured. The wallet shows the fee before you sign.");
  }
  try {
    const res = await fetchFn(rpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(4000),
      body: JSON.stringify({
        jsonrpc: "2.0", id: 1, method: "starknet_call",
        params: [{
          contract_address: pool,
          entry_point_selector: hash.getSelectorFromName("get_fee_amount"),
          calldata: [],
        }, "latest"],
      }),
    });
    if (!res.ok) throw new Error(`pool fee rpc ${res.status}`);
    const data = await res.json() as { result?: unknown };
    const result = Array.isArray(data.result) ? data.result : [];
    // u256 return: [low, high] bounded felts.
    if (result.length < 1 || result.length > 2
      || !result.every((v) => typeof v === "string" && /^0x[0-9a-fA-F]{1,64}$/.test(v))) {
      throw new Error("pool fee result is not a bounded u256");
    }
    const atomic = BigInt(result[0] as string) + (result[1] ? BigInt(result[1] as string) << 128n : 0n);
    if (atomic <= 0n || atomic > 1000n * 10n ** 18n) throw new Error("pool fee out of sane range");
    return {
      pool_fee_strk_atomic: atomic.toString(),
      pool_fee_strk: formatStrkAtomic(atomic),
      source: "live_rpc",
      network,
      note: `Read live from the STRK20 pool (get_fee_amount) on Starknet ${mainnet ? "mainnet" : "Sepolia"}. Paid from shielded STRK on top of the amount; the wallet re-checks before signing.`,
    };
  } catch {
    return fallback("Live pool-fee read failed; showing the fee last verified on-chain 2026-12-19. The wallet shows the fee before you sign.");
  }
}

export function resolvePaymentConfig(
  env: PaymentEnv,
  network: Network = DEFAULT_NETWORK,
): ResolvedPaymentConfig {
  if (network === "starknet-mainnet") {
    const checkoutContractAddress = normalizeStarknetAddressOrNull(env.MAINNET_CHECKOUT_CONTRACT_ADDRESS);
    const beneficiaryAddress = normalizeStarknetAddressOrNull(env.MAINNET_BENEFICIARY_ADDRESS);
    const checkoutConfigured = checkoutContractAddress !== null;
    const beneficiaryConfigured = beneficiaryAddress !== null;
    const paymentsEnabled = isNetworkEnabled(network) && checkoutConfigured && beneficiaryConfigured;
    return {
      network: NETWORKS[network].chainId, testnetOnly: false, mainnetEnabled: paymentsEnabled,
      checkoutContractAddress, checkoutConfigured, beneficiaryAddress, beneficiaryConfigured,
      configured: paymentsEnabled, paymentsEnabled,
      status: !checkoutConfigured ? "checkout_pending" : !beneficiaryConfigured ? "beneficiary_pending" : "configured",
    };
  }
  const chainId = (env.STARKNET_CHAIN_ID ?? "SN_SEPOLIA").trim() || "SN_SEPOLIA";
  const testnetOnly = chainId === "SN_SEPOLIA";
  const checkoutContractAddress = normalizeStarknetAddressOrNull(env.CHECKOUT_CONTRACT_ADDRESS);
  const beneficiaryAddress = normalizeStarknetAddressOrNull(
    env.BENEFICIARY_ADDRESS?.trim() ? env.BENEFICIARY_ADDRESS : env.TREASURY_ADDRESS);
  const checkoutConfigured = checkoutContractAddress !== null;
  const beneficiaryConfigured = beneficiaryAddress !== null;
  const paymentsEnabled = checkoutConfigured && beneficiaryConfigured && testnetOnly;
  const status: PaymentStatus = !testnetOnly ? "mainnet_disabled"
    : !checkoutConfigured ? "checkout_pending"
    : !beneficiaryConfigured ? "beneficiary_pending" : "configured";
  return {
    network: chainId, testnetOnly, mainnetEnabled: false,
    checkoutContractAddress, checkoutConfigured, beneficiaryAddress, beneficiaryConfigured,
    configured: paymentsEnabled, paymentsEnabled, status,
  };
}

/**
 * Public payment destination for home/pricing/status/health/well-known/
 * catalog. Contains the checkout contract only; the beneficiary/treasury
 * address is deliberately absent in every state.
 */
export function publicPaymentDestination(env: PaymentEnv, network: Network = DEFAULT_NETWORK) {
  const config = resolvePaymentConfig(env, network);
  const isMainnet = network === "starknet-mainnet";
  const message = config.paymentsEnabled
    ? (isMainnet
      ? "Mainnet top-ups are paid to the Ownerz Checkout escrow v2 contract with the beneficiary bound on-chain at payment time; release pays only that beneficiary or refunds the payer after expiry. Caps: USD 10 per intent, USD 20 per account per day, USD 200 global per day. Never pay a personal wallet for Ownerz credits. Operated by Exponencial INC SAS; see /terms."
      : "Sepolia testnet top-ups are paid to the Ownerz Checkout contract, which holds them in escrow and releases to the configured beneficiary or refunds the payer under the contract rules. Never pay a personal wallet for Ownerz credits.")
    : "Payments are disabled on this network: the Ownerz Checkout contract or beneficiary is not configured, so no contract or wallet receives funds. Never pay a personal wallet for Ownerz credits.";
  return {
    configured: config.configured,
    status: config.status,
    network: config.network,
    networkLabel: isMainnet ? "Starknet mainnet" : "Starknet Sepolia testnet",
    testnetOnly: config.testnetOnly,
    mainnetEnabled: config.mainnetEnabled,
    asset: "USDC",
    currencies: ["USDC", "STRK"],
    checkoutContractAddress: config.checkoutContractAddress,
    checkout_contract_address: config.checkoutContractAddress,
    paymentDestination: config.checkoutContractAddress,
    payment_destination: config.checkoutContractAddress,
    destinationType: "ownerz_checkout_contract" as const,
    beneficiaryPublished: false as const,
    strk20HelperAddress: normalizeStarknetAddressOrNull(isMainnet ? (env as PaymentEnv & {MAINNET_STRK20_HELPER_ADDRESS?:string}).MAINNET_STRK20_HELPER_ADDRESS : env.STRK20_HELPER_ADDRESS),
    strk20PoolAddress: normalizeStarknetAddressOrNull(isMainnet ? (env as PaymentEnv & {MAINNET_STRK20_POOL_ADDRESS?:string}).MAINNET_STRK20_POOL_ADDRESS : env.STRK20_POOL_ADDRESS),
    strk20PrivateTopup:
      config.paymentsEnabled && normalizeStarknetAddressOrNull(env.STRK20_HELPER_ADDRESS)
        ? ("sepolia_intent_support_live_proof_pending" as const)
        : ("gated_not_live" as const),
    privateTopup: {
      mode: "strk20_helper_escrow",
      network: config.network,
      helperAddress: normalizeStarknetAddressOrNull(isMainnet ? (env as PaymentEnv & {MAINNET_STRK20_HELPER_ADDRESS?:string}).MAINNET_STRK20_HELPER_ADDRESS : env.STRK20_HELPER_ADDRESS),
      poolAddress: normalizeStarknetAddressOrNull(isMainnet ? (env as PaymentEnv & {MAINNET_STRK20_POOL_ADDRESS?:string}).MAINNET_STRK20_POOL_ADDRESS : env.STRK20_POOL_ADDRESS),
      checkoutContractAddress: config.checkoutContractAddress,
      status:
        config.paymentsEnabled && normalizeStarknetAddressOrNull(env.STRK20_HELPER_ADDRESS)
          ? "private_payment_proven_live_sepolia"
          : "gated_not_live",
      mainnetEnabled: config.mainnetEnabled,
      viewingKeyPolicy: "never_requested",
    },
    paymentsEnabled: config.paymentsEnabled,
    escrow: {
      model: "checkout_contract_escrow",
      release:
        "The checkout contract releases escrowed Sepolia USDC or STRK to the server-side configured beneficiary after a verified PaymentReceived event credits the intent.",
      refund:
        "If an intent expires without a verified credit, the payer can refund from the checkout contract under its expiry rules; Ownerz does not refund to a personal wallet.",
    },
    message,
  };
}

/**
 * Credits entering any amount conversion must be a non-negative safe
 * integer whose micro-USDC value also stays a safe integer. Negative,
 * fractional, NaN/Infinity, or precision-losing inputs fail closed here
 * instead of producing a negative or rounded payment amount downstream.
 */
function assertConvertibleCredits(credits: number, allowZero: boolean): number {
  if (
    typeof credits !== "number" ||
    !Number.isSafeInteger(credits) ||
    credits < (allowZero ? 0 : 1) ||
    !Number.isSafeInteger(credits * 10_000)
  ) {
    throw new Error(
      allowZero
        ? "credits must be a non-negative safe integer"
        : "credits must be a positive safe integer",
    );
  }
  return credits;
}

/** Exact USDC atomic amount (6 decimals) for a credit pack. No micro suffix. */
export function amountMicroUsdcForCredits(credits: number): number {
  // 100 credits = 1 USDC = 1,000,000 micro-USDC, so 1 credit = 10,000 micro.
  return assertConvertibleCredits(credits, true) * 10_000;
}

export type TopupCurrency = "USDC" | "STRK";
export const SEPOLIA_STRK_ADDRESS = "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";
export const SEPOLIA_USDC_ADDRESS = "0x0512feAc6339Ff7889822cb5aA2a86C848e9D392bB0E3E237C008674feeD8343";
export const TOPUP_CURRENCIES: Record<TopupCurrency, { decimals: number; faucetUrl: string }> = {
  USDC: { decimals: 6, faucetUrl: "https://faucet.circle.com" },
  STRK: { decimals: 18, faucetUrl: "https://faucet.starknet.io/" },
};
export function normalizeTopupCurrency(value: unknown): TopupCurrency {
  // Only a real string (or absent) may name a currency: String() coercion
  // would let ["USDC"] or a toString-bearing object smuggle a value in.
  if (value !== undefined && value !== null && typeof value !== "string") {
    throw new Error("currency must be USDC or STRK");
  }
  const currency = (value ?? "USDC").trim().toUpperCase();
  if (currency !== "USDC" && currency !== "STRK") throw new Error("currency must be USDC or STRK");
  return currency;
}
export interface StrkRateQuote { rateUsd: number; source: string; sources?: string[]; fetchedAt: number; expiresAt: number; stale: boolean; bufferBps: number; }
export const STRK_RATE_BUFFER_BPS = 100; // 1% slippage buffer, disclosed in every STRK quote.
const RATE_CACHE_KEY = "ownerz:strk-usd-rate:v2";
const RATE_TTL_SECONDS = 60;
const RATE_MAX_STALE_SECONDS = 1800; // 30 min, testnet only, always flagged stale.
// Rate sanity bounds (USD 0.001..10) live in pricing.ts
// (STRK_RATE_MIN_USD/STRK_RATE_MAX_USD) and are enforced through
// validateStrkRateUsd/medianStrkRateUsd so there is one definition.
// Coinbase Exchange returns 400 and CoinGecko 403 to requests without a
// User-Agent (Cloudflare fetch sends none by default); always identify.
const RATE_HEADERS = { accept: "application/json", "user-agent": "ownerz-mcp/0.10.1 (+https://ownerz-mcp.naiam-founders.workers.dev)" };

/** Exact atomic amount. STRK: USD value / rate, +1% buffer, rounded up to wei. */
export function amountAtomicForCredits(credits: number, currency: TopupCurrency, rateUsd?: number): bigint {
  assertConvertibleCredits(credits, false);
  if (currency === "USDC") return BigInt(amountMicroUsdcForCredits(credits));
  if (currency !== "STRK") throw new Error("currency must be USDC or STRK");
  // Same validated bounds as every rate source (USD 0.001..10): a tiny or
  // non-finite rate must never inflate the STRK amount without limit.
  let rate: number;
  try {
    rate = validateStrkRateUsd(rateUsd);
  } catch {
    throw new Error("STRK rate unavailable");
  }
  const usd = credits / 100;
  const strk = (usd / rate) * (1 + STRK_RATE_BUFFER_BPS / 10_000);
  const atomic = BigInt(Math.ceil(strk * 1e18));
  if (atomic <= 0n || atomic >= U128_LIMIT) {
    throw new Error("STRK amount is outside the u128 range");
  }
  return atomic;
}
export function formatAtomicAmount(amount: bigint, currency: TopupCurrency): string {
  if (typeof amount !== "bigint" || amount < 0n) {
    throw new Error("amount must be a non-negative atomic integer");
  }
  const decimals = TOPUP_CURRENCIES[currency]?.decimals;
  if (decimals === undefined) throw new Error("currency must be USDC or STRK");
  const base = 10n ** BigInt(decimals);
  const whole = amount / base;
  const frac = String(amount % base).padStart(decimals, "0").replace(/0+$/, "").slice(0, 6);
  return frac ? `${whole}.${frac}` : String(whole);
}

function saneRate(source: string, value: unknown): number {
  // validateStrkRateUsd rejects coercion tricks a bare Number() would
  // accept (true -> 1, ["0.05"] -> 0.05) as well as NaN/Infinity and
  // out-of-bounds values, so every source is judged identically.
  try {
    return validateStrkRateUsd(value);
  } catch {
    throw new Error(`${source} rate out of sanity bounds`);
  }
}
async function fetchJsonRate(fetchFn: typeof fetch, url: string): Promise<unknown> {
  const res = await fetchFn(url, { headers: RATE_HEADERS, signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error(`${res.status}`);
  return res.json();
}
async function fetchCoinbaseRate(fetchFn: typeof fetch): Promise<number> {
  const data = await fetchJsonRate(fetchFn, "https://api.exchange.coinbase.com/products/STRK-USD/ticker") as { price?: string };
  return saneRate("coinbase_exchange", data.price);
}
async function fetchCoinbaseSpotRate(fetchFn: typeof fetch): Promise<number> {
  const data = await fetchJsonRate(fetchFn, "https://api.coinbase.com/v2/prices/STRK-USD/spot") as { data?: { amount?: string } };
  return saneRate("coinbase_spot", data.data?.amount);
}
async function fetchKrakenRate(fetchFn: typeof fetch): Promise<number> {
  const data = await fetchJsonRate(fetchFn, "https://api.kraken.com/0/public/Ticker?pair=STRKUSD") as { error?: string[]; result?: Record<string, { c?: string[] }> };
  if (Array.isArray(data.error) && data.error.length) {
    // Bound upstream error text before it reaches logs or API responses.
    throw new Error(data.error.filter((e) => typeof e === "string").join(",").slice(0, 120) || "kraken error");
  }
  const first = Object.values(data.result ?? {})[0];
  return saneRate("kraken", first?.c?.[0]);
}
async function fetchBinanceRate(fetchFn: typeof fetch): Promise<number> {
  const data = await fetchJsonRate(fetchFn, "https://api.binance.com/api/v3/ticker/price?symbol=STRKUSDT") as { price?: string };
  return saneRate("binance", data.price);
}
async function fetchOkxRate(fetchFn: typeof fetch): Promise<number> {
  const data = await fetchJsonRate(fetchFn, "https://www.okx.com/api/v5/market/ticker?instId=STRK-USDT") as { code?: string; data?: { last?: string }[] };
  if (data.code !== "0") throw new Error(`okx code ${data.code}`);
  return saneRate("okx", data.data?.[0]?.last);
}
async function fetchCoinGeckoRate(fetchFn: typeof fetch): Promise<number> {
  const data = await fetchJsonRate(fetchFn, "https://api.coingecko.com/api/v3/simple/price?ids=starknet&vs_currencies=usd") as { starknet?: { usd?: number } };
  return saneRate("coingecko", data.starknet?.usd);
}
/**
 * Pragma oracle on Starknet mainnet (read-only starknet_call, no funds):
 * get_data_median(DataType::SpotEntry('STRK/USD')). Validates price,
 * source count and publisher timestamp age; the oracle itself never
 * rejects a stale feed.
 */
async function fetchPragmaRate(fetchFn: typeof fetch, nowSeconds: number): Promise<number> {
  const res = await fetchFn("https://starknet-rpc.publicnode.com", {
    method: "POST",
    headers: { ...RATE_HEADERS, "content-type": "application/json" },
    signal: AbortSignal.timeout(4000),
    body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "starknet_call",
      params: [{
        contract_address: "0x2a85bd616f912537c50a49a4076db02c00b29b2cdc8a197ce92ed1837fa875b",
        entry_point_selector: hash.getSelectorFromName("get_data_median"),
        calldata: ["0x0", "0x5354524b2f555344"], // SpotEntry('STRK/USD')
      }, "latest"],
    }),
  });
  if (!res.ok) throw new Error(`pragma rpc ${res.status}`);
  const data = await res.json() as { result?: string[]; error?: { message?: string } };
  if (!Array.isArray(data.result) || data.result.length < 4) {
    throw new Error(`pragma ${String(data.error?.message ?? "empty result").slice(0, 120)}`);
  }
  // Every field is a bounded felt before BigInt(): an unbounded hex string
  // from a hostile or broken RPC must not become an unbounded BigInt, and
  // decimals/source-count/timestamp get explicit ranges instead of
  // silently producing Infinity, NaN, or a future-dated "fresh" feed.
  const felt = (value: unknown): bigint => {
    if (typeof value !== "string" || !/^0x[0-9a-fA-F]{1,64}$/.test(value)) {
      throw new Error("pragma result field is not a bounded felt");
    }
    return BigInt(value);
  };
  const price = Number(felt(data.result[0]));
  const decimals = Number(felt(data.result[1]));
  const lastUpdated = Number(felt(data.result[2]));
  const numSources = Number(felt(data.result[3]));
  if (!Number.isSafeInteger(decimals) || decimals < 0 || decimals > 18) {
    throw new Error("pragma decimals out of range");
  }
  if (!Number.isSafeInteger(numSources) || numSources < 1 || numSources > 1000) {
    throw new Error("pragma no sources aggregated");
  }
  if (!Number.isSafeInteger(lastUpdated) || lastUpdated > nowSeconds + 300) {
    throw new Error("pragma feed timestamp is in the future");
  }
  if (nowSeconds - lastUpdated > 3600) throw new Error("pragma feed stale");
  return saneRate("pragma_mainnet", price / 10 ** decimals);
}

const RATE_SOURCES: [string, (fetchFn: typeof fetch, nowSeconds: number) => Promise<number>][] = [
  ["coinbase_exchange", fetchCoinbaseRate],
  ["kraken", fetchKrakenRate],
  ["okx", fetchOkxRate],
  ["binance", fetchBinanceRate],
  ["pragma_mainnet", fetchPragmaRate],
  ["coinbase_spot", fetchCoinbaseSpotRate],
  ["coingecko", fetchCoinGeckoRate],
];

/**
 * Validate a KV-cached quote before trusting it. The cache is only as
 * trustworthy as its last writer: a corrupted or tampered entry (string
 * rate, future fetchedAt that would look fresh forever, oversized source
 * list) must be discarded, never priced on. Returns a normalized quote
 * with only the known fields, or null.
 */
function parseCachedRateQuote(raw: string, nowSeconds: number): StrkRateQuote | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const entry = parsed as Record<string, unknown>;
  let rateUsd: number;
  try {
    if (typeof entry.rateUsd !== "number") return null;
    rateUsd = validateStrkRateUsd(entry.rateUsd);
  } catch {
    return null;
  }
  const fetchedAt = entry.fetchedAt;
  if (
    typeof fetchedAt !== "number" ||
    !Number.isSafeInteger(fetchedAt) ||
    fetchedAt <= 0 ||
    fetchedAt > nowSeconds + 60 // small clock skew; never "fresh forever"
  ) {
    return null;
  }
  const source = entry.source;
  if (typeof source !== "string" || source.length < 1 || source.length > 200) return null;
  let sources: string[] | undefined;
  if (entry.sources !== undefined) {
    if (
      !Array.isArray(entry.sources) ||
      entry.sources.length > RATE_SOURCES.length ||
      entry.sources.some((s) => typeof s !== "string" || s.length < 1 || s.length > 64)
    ) {
      return null;
    }
    sources = entry.sources as string[];
  }
  if (entry.bufferBps !== STRK_RATE_BUFFER_BPS) return null;
  return {
    rateUsd,
    source,
    ...(sources ? { sources } : {}),
    fetchedAt,
    expiresAt: fetchedAt + RATE_TTL_SECONDS,
    stale: false,
    bufferBps: STRK_RATE_BUFFER_BPS,
  };
}

/**
 * STRK/USD spot from independent sources in parallel (Coinbase Exchange,
 * Kraken, OKX, Binance, Pragma oracle on Starknet mainnet, Coinbase Spot,
 * CoinGecko). Successful rates are sanity-bounded, outliers beyond 20%
 * of the median are dropped, and the median is quoted with its source
 * list. KV cache 60s fresh; on total source failure the last good rate
 * is served only with stale=true and never beyond 30 minutes (testnet),
 * otherwise this throws so no intent is priced on a silently stale rate.
 */
export async function getStrkRateQuote(
  env: { KV?: KVNamespace },
  deps: { fetchFn?: typeof fetch; nowSeconds?: number } = {},
): Promise<StrkRateQuote> {
  const nowSeconds = deps.nowSeconds ?? Math.floor(Date.now() / 1000);
  const fetchFn = deps.fetchFn ?? fetch;
  let cached: StrkRateQuote | null = null;
  try {
    const raw = await env.KV?.get(RATE_CACHE_KEY);
    if (raw) cached = parseCachedRateQuote(raw, nowSeconds);
  } catch { cached = null; }
  if (cached && nowSeconds - cached.fetchedAt < RATE_TTL_SECONDS) return { ...cached, stale: false };
  const settled = await Promise.allSettled(RATE_SOURCES.map(([, fn]) => fn(fetchFn, nowSeconds)));
  const ok: { source: string; rate: number }[] = [];
  const errors: string[] = [];
  settled.forEach((result, i) => {
    const source = RATE_SOURCES[i][0];
    if (result.status === "fulfilled") ok.push({ source, rate: result.value });
    else errors.push(`${source}: ${(result.reason instanceof Error ? result.reason.message : "failed").slice(0, 120)}`);
  });
  if (ok.length) {
    // medianStrkRateUsd re-validates every sample and fails closed on a
    // non-finite median instead of pricing on NaN. Policy is unchanged:
    // one surviving source is still accepted (minSources defaults to 1)
    // and disclosed via `sources`; requiring more independent sources is
    // a product decision, not silently tightened here.
    const med = medianStrkRateUsd(ok.map((entry) => entry.rate)).rateUsd;
    const kept = ok.filter((entry) => Math.abs(entry.rate - med) / med <= 0.2);
    const sources = kept.map((entry) => entry.source);
    const quote: StrkRateQuote = {
      rateUsd: medianStrkRateUsd(kept.map((entry) => entry.rate)).rateUsd,
      source: sources.length === 1 ? sources[0] : `median(${sources.join(",")})`,
      sources,
      fetchedAt: nowSeconds, expiresAt: nowSeconds + RATE_TTL_SECONDS,
      stale: false, bufferBps: STRK_RATE_BUFFER_BPS,
    };
    try { await env.KV?.put(RATE_CACHE_KEY, JSON.stringify(quote), { expirationTtl: RATE_MAX_STALE_SECONDS }); } catch { /* cache is best-effort */ }
    return quote;
  }
  if (cached && nowSeconds - cached.fetchedAt <= RATE_MAX_STALE_SECONDS) {
    return { ...cached, stale: true, expiresAt: cached.fetchedAt + RATE_MAX_STALE_SECONDS };
  }
  throw new Error(`STRK/USD rate unavailable (${errors.join("; ")}); no STRK intent was priced`);
}

export interface TopupIntentCommitmentInput {
  intentId: string;
  accountId: string;
  payerAddress: string;
  credits: number;
  amountMicroUsdc: number;
  currency?: TopupCurrency;
  amountAtomic?: string;
  tokenAddress: string;
  checkoutContractAddress: string;
  chainId: string;
  expiresAt: number;
}

/**
 * Canonical commitment preimage. The beneficiary is intentionally excluded
 * so the public intent hash cannot be used as a confirmation oracle for the
 * server-side beneficiary; the contract enforces the beneficiary onchain
 * and the Worker checks it in the PaymentReceived event.
 */
export function topupIntentCommitmentPreimage(
  input: TopupIntentCommitmentInput,
): string {
  const payer = normalizeStarknetAddressOrNull(input.payerAddress);
  const token = normalizeStarknetAddressOrNull(input.tokenAddress);
  const checkout = normalizeStarknetAddressOrNull(input.checkoutContractAddress);
  if (!payer || !token || !checkout) {
    throw new Error("intent commitment requires payer, token, and checkout addresses");
  }
  // The v1 preimage is newline-joined key=value lines (kept byte-identical
  // for valid inputs so pending intents still recompute). That encoding is
  // only unambiguous if no field can contain a newline or control
  // character, so free-text fields are bounded and control-free, numeric
  // fields are exact safe integers, and a STRK intent must actually bind
  // its atomic amount instead of hashing an empty amount_atomic line.
  const textField = (name: string, value: unknown): string => {
    if (
      typeof value !== "string" ||
      value.length < 1 ||
      value.length > 128 ||
      /[\u0000-\u001f\u007f]/.test(value)
    ) {
      throw new Error(`intent commitment ${name} must be 1-128 chars without control characters`);
    }
    return value;
  };
  textField("intent_id", input.intentId);
  textField("account_id", input.accountId);
  textField("chain_id", input.chainId);
  assertConvertibleCredits(input.credits, false);
  if (!Number.isSafeInteger(input.amountMicroUsdc) || input.amountMicroUsdc <= 0) {
    throw new Error("intent commitment amount_micro_usdc must be a positive safe integer");
  }
  if (!Number.isSafeInteger(input.expiresAt) || input.expiresAt <= 0) {
    throw new Error("intent commitment expires_at must be a positive safe integer");
  }
  if (input.currency !== undefined && input.currency !== "USDC" && input.currency !== "STRK") {
    throw new Error("intent commitment currency must be USDC or STRK");
  }
  if (input.currency === "STRK") {
    const atomic = input.amountAtomic ?? "";
    if (!/^[1-9][0-9]{0,38}$/.test(atomic) || BigInt(atomic) >= U128_LIMIT) {
      throw new Error("STRK intent commitment requires a positive u128 amount_atomic");
    }
  }
  return [
    "ownerz.topup-intent.v1",
    `intent_id=${input.intentId}`,
    `account_id=${input.accountId}`,
    `payer=${payer}`,
    `credits=${input.credits}`,
    `amount_micro_usdc=${input.amountMicroUsdc}`,
    // USDC preimage stays byte-identical to v1 so pending USDC intents
    // created before STRK support still recompute to the same hash.
    ...(input.currency === "STRK"
      ? [`currency=STRK`, `amount_atomic=${input.amountAtomic ?? ""}`]
      : []),
    `token=${token}`,
    `checkout=${checkout}`,
    `chain_id=${input.chainId}`,
    `expires_at=${input.expiresAt}`,
  ].join("\n");
}

/**
 * Intent hash / commitment passed to the checkout contract and emitted back
 * in PaymentReceived. SHA-256 masked to a Starknet felt252 (< 2^251) so it
 * can be a contract argument/event key without truncation ambiguity beyond
 * the documented mask.
 */
export async function computeTopupIntentHash(
  input: TopupIntentCommitmentInput,
): Promise<string> {
  const digest = await sha256Hex(topupIntentCommitmentPreimage(input));
  const bytes = digest.match(/.{2}/g)!.map((part) => Number.parseInt(part, 16));
  bytes[0] &= 0x07; // keep the value below 2^251 (felt252 range)
  return `0x${bytes.map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

export function normalizeIntentHash(value: string | undefined | null): string | null {
  const normalized = (value ?? "").trim().toLowerCase();
  if (!/^0x[0-9a-f]{1,64}$/.test(normalized) || /^0x0+$/.test(normalized)) return null;
  return `0x${normalized.slice(2).padStart(64, "0")}`;
}

// ---------------------------------------------------------------------------
// PaymentReceived event verification (pure; fixtures/mocks in tests)
// ---------------------------------------------------------------------------

/**
 * Canonical checkout contract event the Worker verifies:
 *
 *   PaymentReceived {
 *     #[key] intent_hash: felt252,
 *     #[key] payer: ContractAddress,
 *     token: ContractAddress,
 *     amount: u256,            // serialized as low, high felts
 *     expiry: u64,
 *     is_private: bool,
 *   }
 *
 * Keys: [selector, intent_hash, payer]
 * Data: [token, amount_low, amount_high, expiry, is_private]
 *
 * The beneficiary is not a payment-time field: escrow release pays the
 * server-side configured beneficiary after verified credit, so it is never
 * published to the payer. Public top-up verification requires
 * is_private == false (the STRK20 helper path is gated separately). A flat
 * layout (keys: [selector], data: [intent_hash, payer, token, amount_low,
 * amount_high, expiry, is_private]) and a layout without the trailing
 * is_private felt are also accepted without weakening checks: emitter,
 * intent hash, payer, token, exact amount, and expiry must still match the
 * stored intent exactly.
 */
export const PAYMENT_RECEIVED_SELECTOR = hash
  .getSelectorFromName("PaymentReceived")
  .toLowerCase();

export interface StarknetReceiptEvent {
  from_address?: string;
  keys?: string[];
  data?: string[];
}

export interface StarknetTransactionReceipt {
  transaction_hash?: string;
  execution_status?: string;
  finality_status?: string;
  events?: StarknetReceiptEvent[];
}

export interface ParsedPaymentReceived {
  intentHash: string;
  payerAddress: string;
  beneficiaryAddress?: string;
  tokenAddress: string;
  amountMicroUsdc: bigint;
  expiresAt: number;
  isPrivate: boolean;
}

export interface ExpectedTopupPayment {
  checkoutContractAddress: string;
  intentHash: string;
  payerAddress: string;
  tokenAddress: string;
  amountMicroUsdc: number | bigint;
  expiresAt: number;
  txHash?: string;
  nowSeconds?: number;
  /** Private helper path expects is_private=true; public path requires false. */
  isPrivate?: boolean;
  beneficiaryAddress?: string;
  requireBeneficiary?: boolean;
  /** Private checkout expiry is payment time + helper window, not intent expiry. */
  expiryMode?: "exact" | "helper_window";
  intentCreatedAt?: number;
  helperExpiryWindowSeconds?: number;
}

export type PaymentVerificationResult =
  | { ok: true; event: ParsedPaymentReceived }
  | { ok: false; code: string; message: string };

function parseFelt(value: string | undefined): bigint | null {
  // Bounded length first: receipt fields are attacker-influencable RPC
  // data, and an unbounded hex string must not become an unbounded BigInt.
  if (typeof value !== "string" || !/^0x[0-9a-f]{1,64}$/i.test(value.trim())) return null;
  try {
    return BigInt(value.trim());
  } catch {
    return null;
  }
}

export function parsePaymentReceivedEvent(
  event: StarknetReceiptEvent,
): ParsedPaymentReceived | null {
  const keys = Array.isArray(event?.keys) ? event.keys : [];
  const data = Array.isArray(event?.data) ? event.data : [];
  if ((keys[0] ?? "").toLowerCase() !== PAYMENT_RECEIVED_SELECTOR) return null;

  let intentHashRaw: string | undefined;
  let payerRaw: string | undefined;
  let rest: string[];
  let beneficiaryRaw: string | undefined;
  if (keys.length === 3 && data.length === 6) {
    // Escrow v2: data = [beneficiary, token, amount_low, amount_high, expiry, is_private]
    intentHashRaw = keys[1]; payerRaw = keys[2]; beneficiaryRaw = data[0]; rest = data.slice(1);
  } else if (keys.length === 3 && (data.length === 4 || data.length === 5)) {
    intentHashRaw = keys[1];
    payerRaw = keys[2];
    rest = data;
  } else if (keys.length === 1 && (data.length === 6 || data.length === 7)) {
    intentHashRaw = data[0];
    payerRaw = data[1];
    rest = data.slice(2);
  } else {
    return null;
  }
  const intentHash = normalizeIntentHash(intentHashRaw);
  const payerAddress = normalizeStarknetAddressOrNull(payerRaw);
  const tokenAddress = normalizeStarknetAddressOrNull(rest[0]);
  const amountLow = parseFelt(rest[1]);
  const amountHigh = parseFelt(rest[2]);
  const expiresAtFelt = parseFelt(rest[3]);
  const isPrivateFelt = rest.length === 5 ? parseFelt(rest[4]) : 0n;
  if (
    !intentHash ||
    !payerAddress ||
    !tokenAddress ||
    amountLow === null ||
    amountHigh === null ||
    // u256 amount is two u128 limbs; a wider limb is not a value the
    // contract could have emitted and must not verify by wraparound.
    amountLow >= U128_LIMIT ||
    amountHigh >= U128_LIMIT ||
    expiresAtFelt === null ||
    expiresAtFelt > BigInt(Number.MAX_SAFE_INTEGER) ||
    (isPrivateFelt !== 0n && isPrivateFelt !== 1n)
  ) {
    return null;
  }
  return {
    intentHash,
    payerAddress,
    ...(beneficiaryRaw ? { beneficiaryAddress: normalizeStarknetAddressOrNull(beneficiaryRaw) ?? undefined } : {}),
    tokenAddress,
    amountMicroUsdc: amountLow + (amountHigh << 128n),
    expiresAt: Number(expiresAtFelt),
    isPrivate: isPrivateFelt === 1n,
  };
}

/**
 * Exact expected amount as bigint, or null when the stored expectation is
 * not a positive exact integer. BigInt(number) throws on fractional/NaN
 * input; verification must fail closed with a code, never throw.
 */
function expectedAmountAtomic(value: number | bigint): bigint | null {
  if (typeof value === "bigint") return value > 0n && value < (1n << 256n) ? value : null;
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) {
    return BigInt(value);
  }
  return null;
}

function mismatch(
  event: ParsedPaymentReceived,
  expected: ExpectedTopupPayment,
): string | null {
  if (event.intentHash !== normalizeIntentHash(expected.intentHash)) {
    return "intent_hash_mismatch";
  }
  if (event.payerAddress !== normalizeStarknetAddressOrNull(expected.payerAddress)) {
    return "payer_mismatch";
  }
  if (event.tokenAddress !== normalizeStarknetAddressOrNull(expected.tokenAddress)) {
    return "token_mismatch";
  }
  if (expected.beneficiaryAddress && event.beneficiaryAddress
      && event.beneficiaryAddress !== normalizeStarknetAddressOrNull(expected.beneficiaryAddress)) {
    return "beneficiary_mismatch";
  }
  if (expected.beneficiaryAddress && !event.beneficiaryAddress && expected.requireBeneficiary) {
    return "beneficiary_missing";
  }
  const expectedAmount = expectedAmountAtomic(expected.amountMicroUsdc);
  if (expectedAmount === null || event.amountMicroUsdc !== expectedAmount) {
    return "amount_mismatch";
  }
  if ((expected.expiryMode ?? "exact") === "exact" && event.expiresAt !== expected.expiresAt) {
    return "expiry_mismatch";
  }
  if (event.isPrivate !== (expected.isPrivate ?? false)) {
    return expected.isPrivate ? "private_flag_missing" : "private_payment_gated";
  }
  return null;
}

/**
 * Verify a transaction receipt against a stored intent. Pure and
 * fixture-friendly: no RPC, no DB, no crediting. Crediting exactly once is
 * the caller's conditional-update responsibility.
 */
/** Upper bound on receipt events scanned; real receipts are far smaller. */
export const MAX_RECEIPT_EVENTS = 1024;

export function verifyPaymentReceivedReceipt(
  receipt: StarknetTransactionReceipt,
  expected: ExpectedTopupPayment,
): PaymentVerificationResult {
  if (!receipt || typeof receipt !== "object" || !expected || typeof expected !== "object") {
    return { ok: false, code: "payment_not_successful", message: "Transaction receipt is missing" };
  }
  // Fail closed: when the caller binds verification to a submitted tx
  // hash, a receipt that omits its hash (or carries an unparseable one)
  // must not verify. The previous check only compared when both hashes
  // were present, so a hash-less receipt passed this gate.
  if (expected.txHash !== undefined) {
    const expectedHash = normalizeIntentHash(expected.txHash);
    const receiptHash = normalizeIntentHash(receipt.transaction_hash);
    if (!expectedHash || !receiptHash || receiptHash !== expectedHash) {
      return { ok: false, code: "tx_hash_mismatch", message: "Receipt transaction hash does not match the submitted hash" };
    }
  }
  if (
    !Number.isSafeInteger(expected.expiresAt) ||
    expected.expiresAt <= 0 ||
    (expected.nowSeconds !== undefined &&
      (!Number.isSafeInteger(expected.nowSeconds) || expected.nowSeconds < 0))
  ) {
    return { ok: false, code: "expiry_mismatch", message: "Stored intent expiry is invalid" };
  }
  if (receipt.execution_status !== "SUCCEEDED") {
    return { ok: false, code: "payment_not_successful", message: "Transaction did not succeed" };
  }
  if (!["ACCEPTED_ON_L2", "ACCEPTED_ON_L1"].includes(receipt.finality_status ?? "")) {
    return { ok: false, code: "payment_not_final", message: "Transaction is not accepted yet" };
  }
  if (
    (expected.expiryMode ?? "exact") === "exact" &&
    expected.nowSeconds !== undefined &&
    expected.expiresAt <= expected.nowSeconds
  ) {
    return { ok: false, code: "intent_expired", message: "Payment intent expired" };
  }
  const checkout = normalizeStarknetAddressOrNull(expected.checkoutContractAddress);
  if (!checkout) {
    return { ok: false, code: "checkout_not_configured", message: "Ownerz Checkout contract is not configured" };
  }
  if (!Array.isArray(receipt.events) || receipt.events.length > MAX_RECEIPT_EVENTS) {
    return {
      ok: false,
      code: "payment_event_not_found",
      message: "Receipt events are missing or exceed the verification bound",
    };
  }
  const candidates = (receipt.events ?? [])
    .filter(
      (event) => normalizeStarknetAddressOrNull(event.from_address) === checkout,
    )
    .map(parsePaymentReceivedEvent)
    .filter((event): event is ParsedPaymentReceived => event !== null);
  if (!candidates.length) {
    return {
      ok: false,
      code: "payment_event_not_found",
      message: "No PaymentReceived event from the Ownerz Checkout contract matched this intent",
    };
  }
  for (const event of candidates) {
    if (!mismatch(event, expected)) return { ok: true, event };
  }
  const code = mismatch(candidates[0], expected) ?? "payment_not_matched";
  return {
    ok: false,
    code,
    message: "Checkout PaymentReceived event does not match this intent (intent hash, payer, token, amount, or expiry)",
  };
}


// ---------------------------------------------------------------------------
// Private STRK20 helper payment verification
// ---------------------------------------------------------------------------

export const PRIVATE_INTENT_TAG = "OWNERZ_INTENT_V1" as const;
// Cairo short-string felt for OWNERZ_INTENT_V1 (15 ASCII bytes, big-endian).
export const PRIVATE_INTENT_TAG_FELT = "0x4f574e45525a5f494e54454e545f5631" as const;
export const PRIVATE_HELPER_EXPIRY_WINDOW_SECONDS = 7 * 24 * 3600;
export const PRIVATE_INTENT_TTL_SECONDS = 7 * 24 * 3600;

export const PRIVATE_INTENT_V3_TAG = "OWNERZ_INTENT_V3" as const;
export const PRIVATE_INTENT_V3_TAG_FELT = "0x4f574e45525a5f494e54454e545f5633" as const;

/** Helper v3 commitment: poseidon(tag, secret, beneficiary, token, amount). */
export function computePrivateIntentCommitmentV3(
  secretFelt: string, beneficiary: string, token: string, amountAtomic: bigint,
): string {
  const secret = normalizeIntentHash(secretFelt);
  const ben = normalizeStarknetAddressOrNull(beneficiary);
  const tok = normalizeStarknetAddressOrNull(token);
  if (!secret || BigInt(secret) >= FELT252_PRIME || !ben || !tok
      || amountAtomic <= 0n || amountAtomic >= (1n << 128n)) {
    throw new Error("private intent v3 commitment requires felt252 secret, beneficiary, token and u128 amount");
  }
  return normalizeIntentHash(hash.computePoseidonHashOnElements([
    PRIVATE_INTENT_V3_TAG_FELT, secret, ben, tok, `0x${amountAtomic.toString(16)}`,
  ]))!;
}

export function computePrivateIntentCommitment(secretFelt: string): string {
  const secret = normalizeIntentHash(secretFelt);
  // Poseidon inputs are felt252: a secret at or above the field prime is
  // not a valid field element and must not be silently reduced by the hash.
  if (!secret || BigInt(secret) >= FELT252_PRIME) {
    throw new Error("private intent secret must be a non-zero felt252");
  }
  return normalizeIntentHash(
    hash.computePoseidonHashOnElements([PRIVATE_INTENT_TAG_FELT, secret]),
  )!;
}

export const PRIVATE_PAYMENT_RECEIVED_SELECTOR = hash
  .getSelectorFromName("PrivatePaymentReceived")
  .toLowerCase();

export interface ParsedPrivatePaymentReceived {
  intentCommitment: string;
  tokenAddress: string;
  amountMicroUsdc: bigint;
}

export function parsePrivatePaymentReceivedEvent(
  event: StarknetReceiptEvent,
): ParsedPrivatePaymentReceived | null {
  const keys = Array.isArray(event?.keys) ? event.keys : [];
  const data = Array.isArray(event?.data) ? event.data : [];
  if ((keys[0] ?? "").toLowerCase() !== PRIVATE_PAYMENT_RECEIVED_SELECTOR) return null;
  let commitmentRaw: string | undefined;
  let rest: string[];
  if (keys.length === 2 && data.length === 2) {
    commitmentRaw = keys[1];
    rest = data;
  } else if (keys.length === 1 && data.length === 3) {
    commitmentRaw = data[0];
    rest = data.slice(1);
  } else {
    return null;
  }
  const intentCommitment = normalizeIntentHash(commitmentRaw);
  const tokenAddress = normalizeStarknetAddressOrNull(rest[0]);
  const amount = parseFelt(rest[1]); // helper amount is u128, one felt
  if (!intentCommitment || !tokenAddress || amount === null || amount >= U128_LIMIT) return null;
  return { intentCommitment, tokenAddress, amountMicroUsdc: amount };
}

export interface ExpectedPrivateTopupPayment {
  checkoutContractAddress: string;
  helperAddress: string;
  intentCommitment: string;
  tokenAddress: string;
  amountMicroUsdc: number | bigint;
  intentCreatedAt: number;
  intentExpiresAt: number;
  helperExpiryWindowSeconds?: number;
  beneficiaryAddress?: string;
  requireBeneficiary?: boolean;
  txHash?: string;
  nowSeconds?: number;
}

export type PrivatePaymentVerificationResult =
  | {
      ok: true;
      checkoutEvent: ParsedPaymentReceived;
      helperEvent: ParsedPrivatePaymentReceived;
      /** Escrow expiry set by helper: payment time + 7-day window. */
      escrowExpiresAt: number;
    }
  | { ok: false; code: string; message: string };

/**
 * Verify both legs of a private STRK20 top-up in one receipt:
 * helper PrivatePaymentReceived(commitment, token, amount) and checkout
 * PaymentReceived(commitment, payer=helper, token, amount, escrow_expiry,
 * is_private=true). The helper sets escrow expiry to payment time + 7 days,
 * so payment time is derived as escrow_expiry - window and must fall inside
 * the intent window (with small clock skew). Verification may happen after
 * intent expiry while escrow is still held; after escrow expiry the refund
 * path applies and credit is refused.
 */
export function verifyPrivatePaymentReceipt(
  receipt: StarknetTransactionReceipt,
  expected: ExpectedPrivateTopupPayment,
): PrivatePaymentVerificationResult {
  if (!expected || typeof expected !== "object") {
    return { ok: false, code: "helper_not_configured", message: "Ownerz STRK20 helper is not configured" };
  }
  const windowSeconds =
    expected.helperExpiryWindowSeconds ?? PRIVATE_HELPER_EXPIRY_WINDOW_SECONDS;
  if (
    !Number.isSafeInteger(expected.intentCreatedAt) ||
    expected.intentCreatedAt <= 0 ||
    !Number.isSafeInteger(expected.intentExpiresAt) ||
    expected.intentExpiresAt <= expected.intentCreatedAt ||
    !Number.isSafeInteger(windowSeconds) ||
    windowSeconds <= 0 ||
    windowSeconds > 30 * 24 * 3600 ||
    expectedAmountAtomic(expected.amountMicroUsdc) === null
  ) {
    return {
      ok: false,
      code: "private_payment_outside_intent_window",
      message: "Stored private intent window or amount is invalid",
    };
  }
  const helper = normalizeStarknetAddressOrNull(expected.helperAddress);
  if (!helper) {
    return { ok: false, code: "helper_not_configured", message: "Ownerz STRK20 helper is not configured" };
  }
  const checkoutResult = verifyPaymentReceivedReceipt(receipt, {
    checkoutContractAddress: expected.checkoutContractAddress,
    intentHash: expected.intentCommitment,
    payerAddress: helper,
    tokenAddress: expected.tokenAddress,
    amountMicroUsdc: expected.amountMicroUsdc,
    expiresAt: expected.intentExpiresAt,
    txHash: expected.txHash,
    nowSeconds: expected.nowSeconds,
    isPrivate: true,
    beneficiaryAddress: expected.beneficiaryAddress,
    requireBeneficiary: expected.requireBeneficiary,
    expiryMode: "helper_window",
    intentCreatedAt: expected.intentCreatedAt,
    helperExpiryWindowSeconds:
      expected.helperExpiryWindowSeconds ?? PRIVATE_HELPER_EXPIRY_WINDOW_SECONDS,
  });
  if (!checkoutResult.ok) return checkoutResult;
  const escrowExpiresAt = checkoutResult.event.expiresAt;
  const window =
    expected.helperExpiryWindowSeconds ?? PRIVATE_HELPER_EXPIRY_WINDOW_SECONDS;
  const paidAt = escrowExpiresAt - window;
  const skew = 900;
  if (paidAt < expected.intentCreatedAt - skew || paidAt > expected.intentExpiresAt + skew) {
    return {
      ok: false,
      code: "private_payment_outside_intent_window",
      message: "Private payment time derived from escrow expiry is outside the intent window",
    };
  }
  if (expected.nowSeconds !== undefined && escrowExpiresAt <= expected.nowSeconds) {
    return {
      ok: false,
      code: "escrow_expired_refund_path",
      message: "Private escrow expiry passed; refund returns to the helper under contract rules and credits are not granted",
    };
  }
  const helperCandidates = (receipt.events ?? [])
    .filter((event) => normalizeStarknetAddressOrNull(event.from_address) === helper)
    .map(parsePrivatePaymentReceivedEvent)
    .filter((event): event is ParsedPrivatePaymentReceived => event !== null);
  if (!helperCandidates.length) {
    return {
      ok: false,
      code: "private_payment_event_not_found",
      message: "No PrivatePaymentReceived event from the Ownerz STRK20 helper matched this intent",
    };
  }
  const commitment = normalizeIntentHash(expected.intentCommitment);
  const token = normalizeStarknetAddressOrNull(expected.tokenAddress);
  const expectedAmount = expectedAmountAtomic(expected.amountMicroUsdc);
  const matching = helperCandidates.find(
    (event) =>
      event.intentCommitment === commitment &&
      event.tokenAddress === token &&
      expectedAmount !== null &&
      event.amountMicroUsdc === expectedAmount,
  );
  if (!matching) {
    return {
      ok: false,
      code: "private_payment_event_mismatch",
      message: "Helper PrivatePaymentReceived event does not match commitment, token, or exact amount",
    };
  }
  return { ok: true, checkoutEvent: checkoutResult.event, helperEvent: matching, escrowExpiresAt };
}

/** Fixture-only addresses for tests/mocks. Not Sepolia contracts or wallets. */
export const PAYMENT_TEST_FIXTURES = {
  checkoutContractAddress: `0x${"c0".repeat(32)}`,
  beneficiaryAddress: `0x${"be".repeat(32)}`,
  payerAddress: `0x${"11".repeat(32)}`,
  helperAddress: `0x${"44".repeat(32)}`,
  tokenAddress: `0x${"22".repeat(32)}`,
} as const;
