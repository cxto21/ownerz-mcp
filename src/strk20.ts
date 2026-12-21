/**
 * STRK20 private top-up readiness for Starknet Sepolia.
 *
 * Status: isolated, config-gated, disabled by default. Nothing in this module
 * is wired into the HTTP/MCP surface, moves funds by itself, talks to an RPC,
 * or touches mainnet. The only path that can submit anything is an injected
 * wallet object shaped like the `strk20*` subset of starknet.js
 * `WalletAccountV6`; the wallet (Ready/Xverse class) owns viewing keys, note
 * discovery, proving, and submission. Ownerz never asks for, receives, or
 * stores a user's STRK20 viewing key.
 *
 * Action shapes mirror the Wallet API types re-exported by the installed
 * starknet.js (see docs/strk20-sepolia.md for references):
 *   shield           -> { type: "deposit",  token, amount }
 *   private transfer -> { type: "transfer", token, amount, recipient }
 *   unshield         -> { type: "withdraw", token, amount, recipient }
 *   register         -> { type: "register" }   (must be the only action)
 *
 * Note the honest constraint that shapes reconciliation below: the transfer
 * action carries only token/amount/recipient. There is no memo or order
 * commitment field a dapp can attach through the Wallet API, so binding a
 * detected checkout note to a top-up intent is not proven yet and ambiguity
 * always goes to manual review instead of guessing.
 */
import type {
  STRK20_DEPOSIT_ACTION,
  STRK20_REGISTER_ACTION,
  STRK20_TRANSFER_ACTION,
  STRK20_WITHDRAW_ACTION,
} from "starknet";

export type Strk20ShieldAction = STRK20_DEPOSIT_ACTION;
export type Strk20PrivateTransferAction = STRK20_TRANSFER_ACTION;
export type Strk20UnshieldAction = STRK20_WITHDRAW_ACTION;
export type Strk20RegisterAction = STRK20_REGISTER_ACTION;
export type Strk20WalletAction =
  | Strk20RegisterAction
  | Strk20ShieldAction
  | Strk20PrivateTransferAction
  | Strk20UnshieldAction;

/** The only network this module will ever build actions for. */
export const STRK20_SEPOLIA_CHAIN_ID = "SN_SEPOLIA" as const;
/** `SN_SEPOLIA` encoded as a Starknet felt, as wallets report it. */
export const STRK20_SEPOLIA_CHAIN_ID_FELT = "0x534e5f5345504f4c4941" as const;

/**
 * External blockers that code alone cannot clear. Surfaced in readiness
 * reports so no surface can claim STRK20 top-up is live while they remain.
 */
export const STRK20_SEPOLIA_EXTERNAL_BLOCKERS = [
  "ethan_wallet_acceptance_pending",
  "sepolia_checkout_contract_and_test_usdc_unconfirmed",
  "checkout_registration_and_discovery_unproven",
  "checkout_note_reconciliation_proof_pending",
  "order_commitment_binding_unproven",
] as const;
export type Strk20ExternalBlocker =
  (typeof STRK20_SEPOLIA_EXTERNAL_BLOCKERS)[number];

export class Strk20Error extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "Strk20Error";
    this.code = code;
  }
}

// ---------------------------------------------------------------------------
// Validation helpers (pure)
// ---------------------------------------------------------------------------

const ADDRESS_RE = /^0x[0-9a-f]{1,64}$/;
const HASH_RE = /^0x[0-9a-f]{64}$/;

/** Starknet field prime: every felt252 must satisfy 0 <= value < prime. */
export const STRK20_FIELD_PRIME =
  (1n << 251n) + 17n * (1n << 192n) + 1n;
/** Reject oversized strings before trimming/lowercasing copies them. */
const MAX_FELT_INPUT_LENGTH = 128;
/** Generous hard caps so caller/wallet-supplied collections stay bounded. */
const MAX_INTENTS_PER_CALL = 5_000;
const MAX_LEDGER_ENTRIES = 10_000;
const MAX_HISTORY_ENTRIES = 128;
const MAX_BALANCE_ENTRIES = 16;
/** 2100-01-01T00:00:00Z; timestamps beyond this are malformed, not future. */
const MAX_TIMESTAMP_SECONDS = 4_102_444_800;

function boundedFeltText(value: unknown): string {
  if (typeof value !== "string" || value.length > MAX_FELT_INPUT_LENGTH) {
    return "";
  }
  return value.trim().toLowerCase();
}

/**
 * Normalize a Starknet address to lowercase, zero-padded 32-byte form.
 * Addresses are felt252 values, so anything at or above the field prime
 * (for example a 64-digit value starting 0xff..) is rejected, not padded.
 */
export function normalizeStrk20Address(address: string, field: string): string {
  const normalized = boundedFeltText(address);
  if (
    !ADDRESS_RE.test(normalized) ||
    /^0x0+$/.test(normalized) ||
    BigInt(normalized) >= STRK20_FIELD_PRIME
  ) {
    throw new Strk20Error(
      "invalid_starknet_address",
      `${field} must be a non-zero Starknet address below the field prime`,
    );
  }
  return `0x${normalized.slice(2).padStart(64, "0")}`;
}

/**
 * Validate a canonical padded 32-byte offchain hash/commitment (order
 * commitment, note reference). These are digest values, not felts, so the
 * field-prime bound does not apply; length, shape, and non-zero do.
 */
export function normalizeStrk20Hash(hash: string, field: string): string {
  const normalized = boundedFeltText(hash);
  if (!HASH_RE.test(normalized) || /^0x0+$/.test(normalized)) {
    throw new Strk20Error(
      "invalid_hash",
      `${field} must be a non-zero 32-byte hex hash`,
    );
  }
  return normalized;
}

/**
 * Validate a Starknet transaction hash: a felt252, so canonical padded form
 * plus the field-prime bound. A wallet/RPC value at or above the prime is
 * malformed and rejected instead of recorded.
 */
export function normalizeStrk20TransactionHash(
  hash: string,
  field: string,
): string {
  const normalized = normalizeStrk20Hash(hash, field);
  if (BigInt(normalized) >= STRK20_FIELD_PRIME) {
    throw new Strk20Error(
      "invalid_hash",
      `${field} must be a non-zero 32-byte hex hash below the field prime`,
    );
  }
  return normalized;
}

function assertBoundedArray(
  value: unknown,
  max: number,
  field: string,
): asserts value is unknown[] {
  if (!Array.isArray(value) || value.length > max) {
    throw new Strk20Error(
      "input_too_large",
      `${field} must be an array of at most ${max} entries`,
    );
  }
}

function assertTimestampSeconds(value: number, field: string): void {
  if (
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > MAX_TIMESTAMP_SECONDS
  ) {
    throw new Strk20Error(
      "invalid_time",
      `${field} must be an integer unix timestamp in seconds`,
    );
  }
}

function assertBoundedText(
  value: unknown,
  field: string,
  maxLength: number,
): asserts value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > maxLength ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    throw new Strk20Error(
      "invalid_text",
      `${field} must be a non-empty string of at most ${maxLength} characters`,
    );
  }
}

/**
 * Validate a canonical atomic amount (decimal string, smallest token unit)
 * and return it unchanged. Rejects signs, decimals, leading zeros, and
 * anything at or above 2^256.
 */
export function validateAtomicAmount(amountAtomic: string): string {
  if (
    typeof amountAtomic !== "string" ||
    !/^(0|[1-9][0-9]*)$/.test(amountAtomic) ||
    amountAtomic.length > 78 ||
    BigInt(amountAtomic) >= 1n << 256n
  ) {
    throw new Strk20Error(
      "invalid_amount",
      "amountAtomic must be a canonical uint256 decimal string",
    );
  }
  return amountAtomic;
}

function requirePositiveAmount(amountAtomic: string): string {
  const amount = validateAtomicAmount(amountAtomic);
  if (amount === "0") {
    throw new Strk20Error("invalid_amount", "amountAtomic must be positive");
  }
  return amount;
}

/**
 * Wallet API amounts are single felts, so the amount must also fit felt252:
 * a uint256 amount at or above the field prime cannot be encoded as one
 * felt and is rejected instead of being handed to the wallet to wrap.
 */
export function atomicAmountToFelt(amountAtomic: string): string {
  const amount = BigInt(requirePositiveAmount(amountAtomic));
  if (amount >= STRK20_FIELD_PRIME) {
    throw new Strk20Error(
      "invalid_amount",
      "amountAtomic must be below the Starknet field prime to encode as a felt",
    );
  }
  return `0x${amount.toString(16)}`;
}

// ---------------------------------------------------------------------------
// Configuration gate (disabled by default, Sepolia only)
// ---------------------------------------------------------------------------

export interface Strk20SepoliaConfigInput {
  /** Must be explicitly true; anything else keeps every wallet path closed. */
  enabled?: boolean;
  /** Must be SN_SEPOLIA (name or felt). Mainnet is rejected, never coerced. */
  chainId?: string;
  /** Sepolia test token (e.g. test USDC) address. No default is invented. */
  tokenAddress?: string;
  /** Ownerz Checkout contract recipient for private top-ups. No default invented; never a personal wallet. */
  checkoutContractAddress?: string;
  /** Optional per-intent cap in atomic units. */
  maxAmountAtomic?: string;
}

export interface Strk20SepoliaConfig {
  enabled: boolean;
  chainId: typeof STRK20_SEPOLIA_CHAIN_ID;
  tokenAddress?: string;
  checkoutContractAddress?: string;
  maxAmountAtomic?: string;
  /** True only when enabled and every required field is present and valid. */
  ready: boolean;
  blockers: string[];
  externalBlockers: readonly Strk20ExternalBlocker[];
  mainnetAllowed: false;
  viewingKeyPolicy: "never_requested";
}

function isSepoliaChainId(chainId: string | undefined): boolean {
  if (chainId === undefined) return true; // default target is Sepolia
  // Fail closed on non-string/oversized runtime values instead of throwing
  // a TypeError or coercing; only the name, the felt wallets report, or its
  // zero-padded canonical form are Sepolia. SN_MAIN in any form is not.
  if (typeof chainId !== "string" || chainId.length > MAX_FELT_INPUT_LENGTH) {
    return false;
  }
  const value = chainId.trim().toLowerCase();
  if (value === "sn_sepolia" || value === STRK20_SEPOLIA_CHAIN_ID_FELT) {
    return true;
  }
  return (
    HASH_RE.test(value) &&
    `0x${STRK20_SEPOLIA_CHAIN_ID_FELT.slice(2).padStart(64, "0")}` === value
  );
}

export function resolveStrk20SepoliaConfig(
  input: Strk20SepoliaConfigInput = {},
): Strk20SepoliaConfig {
  const blockers: string[] = [];
  if (!input || typeof input !== "object") input = {};
  const enabled = input.enabled === true;
  if (!enabled) blockers.push("strk20_disabled_by_default");
  if (!isSepoliaChainId(input.chainId)) {
    blockers.push("chain_must_be_sn_sepolia_mainnet_not_allowed");
  }
  let tokenAddress: string | undefined;
  let checkoutContractAddress: string | undefined;
  let maxAmountAtomic: string | undefined;
  if (input.tokenAddress) {
    tokenAddress = normalizeStrk20Address(input.tokenAddress, "tokenAddress");
  } else {
    blockers.push("sepolia_token_address_missing");
  }
  if (input.checkoutContractAddress) {
    checkoutContractAddress = normalizeStrk20Address(
      input.checkoutContractAddress,
      "checkoutContractAddress",
    );
  } else {
    blockers.push("sepolia_checkout_contract_missing");
  }
  if (input.maxAmountAtomic !== undefined) {
    maxAmountAtomic = requirePositiveAmount(input.maxAmountAtomic);
  }
  if (
    tokenAddress &&
    checkoutContractAddress &&
    tokenAddress === checkoutContractAddress
  ) {
    blockers.push("token_and_checkout_contract_must_differ");
  }
  return {
    enabled,
    chainId: STRK20_SEPOLIA_CHAIN_ID,
    tokenAddress,
    checkoutContractAddress,
    maxAmountAtomic,
    ready: blockers.length === 0,
    blockers,
    externalBlockers: STRK20_SEPOLIA_EXTERNAL_BLOCKERS,
    mainnetAllowed: false,
    viewingKeyPolicy: "never_requested",
  };
}

export function assertStrk20Ready(config: Strk20SepoliaConfig): void {
  if (!config.ready) {
    throw new Strk20Error(
      "strk20_not_ready",
      `STRK20 Sepolia path is gated: ${config.blockers.join(", ")}`,
    );
  }
}

function assertAmountWithinCap(
  config: Strk20SepoliaConfig,
  amountAtomic: string,
): void {
  if (
    config.maxAmountAtomic &&
    BigInt(amountAtomic) > BigInt(config.maxAmountAtomic)
  ) {
    throw new Strk20Error(
      "amount_above_cap",
      "amountAtomic exceeds the configured STRK20 Sepolia cap",
    );
  }
}

// ---------------------------------------------------------------------------
// Wallet API action builders (pure; building an action moves nothing)
// ---------------------------------------------------------------------------

export function buildRegisterAction(): Strk20RegisterAction {
  return { type: "register" };
}

export function buildShieldAction(input: {
  tokenAddress: string;
  amountAtomic: string;
}): Strk20ShieldAction {
  return {
    type: "deposit",
    token: normalizeStrk20Address(input.tokenAddress, "tokenAddress"),
    amount: atomicAmountToFelt(input.amountAtomic),
  };
}

export function buildPrivateTransferAction(input: {
  tokenAddress: string;
  amountAtomic: string;
  recipientAddress: string;
}): Strk20PrivateTransferAction {
  return {
    type: "transfer",
    token: normalizeStrk20Address(input.tokenAddress, "tokenAddress"),
    amount: atomicAmountToFelt(input.amountAtomic),
    recipient: normalizeStrk20Address(
      input.recipientAddress,
      "recipientAddress",
    ),
  };
}

export function buildUnshieldAction(input: {
  tokenAddress: string;
  amountAtomic: string;
  recipientAddress: string;
}): Strk20UnshieldAction {
  return {
    type: "withdraw",
    token: normalizeStrk20Address(input.tokenAddress, "tokenAddress"),
    amount: atomicAmountToFelt(input.amountAtomic),
    recipient: normalizeStrk20Address(
      input.recipientAddress,
      "recipientAddress",
    ),
  };
}

// ---------------------------------------------------------------------------
// Wallet abstraction: the strk20* subset of starknet.js WalletAccountV6.
// Structural typing lets a real WalletAccountV6, or a mock, satisfy it.
// ---------------------------------------------------------------------------

export interface Strk20BalanceEntry {
  token: string;
  balance: string;
}

export interface Strk20WalletAccountLike {
  address?: string;
  strk20InvokeTransaction(
    actions: Strk20WalletAction[],
  ): Promise<{ transaction_hash: string }>;
  strk20PrepareInvoke?(
    actions: Strk20WalletAction[],
    simulate?: boolean,
  ): Promise<unknown>;
  strk20Balances?(
    tokens: string[],
    validUntil?: number,
  ): Promise<Strk20BalanceEntry[]>;
}

export interface Strk20Submission {
  network: typeof STRK20_SEPOLIA_CHAIN_ID;
  transactionHash: string;
  actions: Strk20WalletAction[];
}

export interface Strk20SepoliaClient {
  readonly config: Strk20SepoliaConfig;
  register(): Promise<Strk20Submission>;
  shield(input: { amountAtomic: string }): Promise<Strk20Submission>;
  privateTransfer(input: {
    amountAtomic: string;
    recipientAddress: string;
  }): Promise<Strk20Submission>;
  unshield(input: {
    amountAtomic: string;
    recipientAddress: string;
  }): Promise<Strk20Submission>;
  /** Private top-up: recipient is forced to the configured checkout contract. */
  privateTopup(intent: PrivateTopupIntent): Promise<Strk20Submission>;
  balances(validUntil?: number): Promise<Strk20BalanceEntry[]>;
}

/**
 * Wallet responses are untrusted input: bound the entry count, require the
 * exact requested token exactly once, and require a canonical non-negative
 * balance below 2^256. A missing entry is an error, never read as zero.
 */
function validateWalletBalances(
  entries: unknown,
  expectedToken: string,
): Strk20BalanceEntry[] {
  if (!Array.isArray(entries) || entries.length > MAX_BALANCE_ENTRIES) {
    throw new Strk20Error(
      "wallet_balance_invalid",
      "Wallet returned an invalid STRK20 balance response",
    );
  }
  const validated: Strk20BalanceEntry[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") {
      throw new Strk20Error(
        "wallet_balance_invalid",
        "Wallet returned an invalid STRK20 balance entry",
      );
    }
    const { token, balance } = entry as Strk20BalanceEntry;
    const normalizedToken = normalizeStrk20Address(token, "balance.token");
    if (normalizedToken !== expectedToken) {
      throw new Strk20Error(
        "wallet_balance_invalid",
        "Wallet returned a balance for an unrequested token",
      );
    }
    if (
      typeof balance !== "string" ||
      balance.length > 80 ||
      !(/^(0|[1-9][0-9]*)$/.test(balance) ||
        /^0x[0-9a-f]{1,64}$/.test(balance)) ||
      BigInt(balance) >= 1n << 256n
    ) {
      throw new Strk20Error(
        "wallet_balance_invalid",
        "Wallet returned a non-canonical STRK20 balance",
      );
    }
    validated.push({ token: normalizedToken, balance });
  }
  if (validated.length !== 1) {
    throw new Strk20Error(
      "wallet_balance_invalid",
      "Wallet did not return exactly one balance for the requested token",
    );
  }
  return validated;
}

/**
 * Create the gated client. Construction is harmless; every method re-checks
 * the gate before touching the wallet, so a disabled config can never reach
 * `strk20InvokeTransaction` even if a wallet object is present.
 */
export function createStrk20SepoliaClient(input: {
  config?: Strk20SepoliaConfigInput;
  wallet: Strk20WalletAccountLike;
}): Strk20SepoliaClient {
  const config = resolveStrk20SepoliaConfig(input.config);
  const wallet = input.wallet;

  async function submit(
    actions: Strk20WalletAction[],
  ): Promise<Strk20Submission> {
    assertStrk20Ready(config);
    if (!wallet || typeof wallet.strk20InvokeTransaction !== "function") {
      throw new Strk20Error(
        "wallet_strk20_unsupported",
        "Connected wallet does not expose strk20InvokeTransaction (Wallet API STRK20 support required)",
      );
    }
    const result = await wallet.strk20InvokeTransaction(actions);
    return {
      network: STRK20_SEPOLIA_CHAIN_ID,
      transactionHash: normalizeStrk20TransactionHash(
        result?.transaction_hash ?? "",
        "transaction_hash",
      ),
      actions,
    };
  }

  return {
    config,
    register: async () => submit([buildRegisterAction()]),
    shield: async ({ amountAtomic }) => {
      assertStrk20Ready(config);
      assertAmountWithinCap(config, requirePositiveAmount(amountAtomic));
      return submit([
        buildShieldAction({ tokenAddress: config.tokenAddress!, amountAtomic }),
      ]);
    },
    privateTransfer: async ({ amountAtomic, recipientAddress }) => {
      assertStrk20Ready(config);
      assertAmountWithinCap(config, requirePositiveAmount(amountAtomic));
      return submit([
        buildPrivateTransferAction({
          tokenAddress: config.tokenAddress!,
          amountAtomic,
          recipientAddress,
        }),
      ]);
    },
    unshield: async ({ amountAtomic, recipientAddress }) => {
      assertStrk20Ready(config);
      assertAmountWithinCap(config, requirePositiveAmount(amountAtomic));
      return submit([
        buildUnshieldAction({
          tokenAddress: config.tokenAddress!,
          amountAtomic,
          recipientAddress,
        }),
      ]);
    },
    privateTopup: async (intent) => {
      assertStrk20Ready(config);
      // Canonicalize before comparing so a semantically equal unpadded
      // address matches and a malformed amount fails with a typed error,
      // never a raw BigInt SyntaxError from the cap check.
      assertAmountWithinCap(config, requirePositiveAmount(intent.amountAtomic));
      if (
        normalizeStrk20Address(intent.tokenAddress, "intent.tokenAddress") !==
        config.tokenAddress
      ) {
        throw new Strk20Error(
          "intent_token_mismatch",
          "Top-up intent token does not match the configured Sepolia token",
        );
      }
      if (
        normalizeStrk20Address(
          intent.checkoutContractAddress,
          "intent.checkoutContractAddress",
        ) !== config.checkoutContractAddress
      ) {
        throw new Strk20Error(
          "intent_checkout_mismatch",
          "Top-up intent checkout contract does not match the configured checkout contract",
        );
      }
      if (intent.status !== "created" && intent.status !== "awaiting_wallet") {
        throw new Strk20Error(
          "intent_not_submittable",
          `Top-up intent in status ${intent.status} cannot be submitted again`,
        );
      }
      return submit(buildPrivateTopupActions(intent));
    },
    balances: async (validUntil) => {
      assertStrk20Ready(config);
      if (validUntil !== undefined) {
        assertTimestampSeconds(validUntil, "validUntil");
        if (validUntil === 0) {
          throw new Strk20Error(
            "invalid_time",
            "validUntil must be a positive unix timestamp in seconds",
          );
        }
      }
      if (!wallet || typeof wallet.strk20Balances !== "function") {
        throw new Strk20Error(
          "wallet_strk20_unsupported",
          "Connected wallet does not expose strk20Balances",
        );
      }
      const entries = await wallet.strk20Balances(
        [config.tokenAddress!],
        validUntil,
      );
      return validateWalletBalances(entries, config.tokenAddress!);
    },
  };
}

// ---------------------------------------------------------------------------
// Private top-up intent + reconciliation state machine (pure)
// ---------------------------------------------------------------------------

export type PrivateTopupStatus =
  | "created"
  | "awaiting_wallet"
  | "submitted"
  | "note_detected"
  | "reconciling"
  | "credited"
  | "expired"
  | "failed"
  | "manual_review"
  | "refund_required";

export interface PrivateTopupTransition {
  from: PrivateTopupStatus;
  to: PrivateTopupStatus;
  at: number;
  reason?: string;
}

export interface PrivateTopupIntent {
  id: string;
  accountId: string;
  /** Scoped to the account by the caller; changed input must be rejected there. */
  idempotencyKey?: string;
  credits: number;
  amountAtomic: string;
  tokenAddress: string;
  checkoutContractAddress: string;
  /**
   * Hash binding this intent to an order. Never a viewing key, and (today)
   * not attachable to the Wallet API transfer itself; see module header.
   */
  orderCommitment: string;
  status: PrivateTopupStatus;
  createdAt: number;
  expiresAt: number;
  txHash?: string;
  /** Hash of the checkout-side note reference. Raw note material is never stored. */
  noteReferenceHash?: string;
  /** Stable exactly-once ledger reference, set only on the credit path. */
  creditReference?: string;
  creditedAt?: number;
  manualReviewReason?: string;
  history: PrivateTopupTransition[];
}

/**
 * Create (quote) a private top-up intent. Pure validation only: creating an
 * intent moves no funds and is safe while the wallet path is disabled.
 */
export function createPrivateTopupIntent(input: {
  id: string;
  accountId: string;
  idempotencyKey?: string;
  credits: number;
  amountAtomic: string;
  tokenAddress: string;
  checkoutContractAddress: string;
  orderCommitment: string;
  nowSeconds: number;
  ttlSeconds?: number;
}): PrivateTopupIntent {
  assertBoundedText(input.id, "id", 128);
  assertBoundedText(input.accountId, "accountId", 128);
  if (input.id.includes(":")) {
    // The credit reference embeds the id between colons; keep it unambiguous.
    throw new Strk20Error("invalid_intent", "id must not contain ':'");
  }
  if (input.idempotencyKey !== undefined) {
    assertBoundedText(input.idempotencyKey, "idempotencyKey", 256);
  }
  if (
    !Number.isInteger(input.credits) ||
    input.credits < 1 ||
    input.credits > 100_000
  ) {
    throw new Strk20Error(
      "invalid_credits",
      "credits must be an integer between 1 and 100,000",
    );
  }
  const ttl = input.ttlSeconds ?? 1800;
  if (!Number.isInteger(ttl) || ttl < 300 || ttl > 86_400) {
    throw new Strk20Error(
      "invalid_ttl",
      "ttlSeconds must be an integer from 300 to 86400",
    );
  }
  assertTimestampSeconds(input.nowSeconds, "nowSeconds");
  if (input.nowSeconds === 0) {
    throw new Strk20Error("invalid_time", "nowSeconds must be a positive integer");
  }
  const tokenAddress = normalizeStrk20Address(input.tokenAddress, "tokenAddress");
  const checkoutContractAddress = normalizeStrk20Address(
    input.checkoutContractAddress,
    "checkoutContractAddress",
  );
  if (tokenAddress === checkoutContractAddress) {
    throw new Strk20Error(
      "invalid_intent",
      "tokenAddress and checkoutContractAddress must differ",
    );
  }
  return {
    id: input.id,
    accountId: input.accountId,
    idempotencyKey: input.idempotencyKey,
    credits: input.credits,
    amountAtomic: requirePositiveAmount(input.amountAtomic),
    tokenAddress,
    checkoutContractAddress,
    orderCommitment: normalizeStrk20Hash(
      input.orderCommitment,
      "orderCommitment",
    ),
    status: "created",
    createdAt: input.nowSeconds,
    expiresAt: input.nowSeconds + ttl,
    history: [],
  };
}

export function buildPrivateTopupActions(
  intent: PrivateTopupIntent,
): Strk20WalletAction[] {
  return [
    buildPrivateTransferAction({
      tokenAddress: intent.tokenAddress,
      amountAtomic: intent.amountAtomic,
      recipientAddress: intent.checkoutContractAddress,
    }),
  ];
}

const TRANSITIONS: Record<PrivateTopupStatus, PrivateTopupStatus[]> = {
  created: ["awaiting_wallet", "submitted", "expired", "failed", "manual_review"],
  awaiting_wallet: ["submitted", "expired", "failed", "manual_review"],
  submitted: ["note_detected", "failed", "manual_review"],
  note_detected: ["reconciling", "manual_review", "failed"],
  reconciling: ["credited", "manual_review", "refund_required", "failed"],
  credited: [],
  expired: ["manual_review", "refund_required"],
  failed: ["manual_review"],
  manual_review: ["reconciling", "credited", "refund_required", "failed", "expired"],
  refund_required: ["manual_review"],
};

export function allowedPrivateTopupTransitions(
  status: PrivateTopupStatus,
): readonly PrivateTopupStatus[] {
  // Unknown runtime status fails closed with no allowed transitions.
  return TRANSITIONS[status] ?? [];
}

export interface PrivateTopupPatch {
  txHash?: string;
  noteReferenceHash?: string;
  creditReference?: string;
  creditedAt?: number;
  manualReviewReason?: string;
}

/**
 * Apply one state transition. Same-status is an idempotent no-op (duplicate
 * verification must not append history or re-credit). `credited` is terminal
 * and requires the note hash + credit reference that prove exactly-once.
 */
export function transitionPrivateTopup(
  intent: PrivateTopupIntent,
  nextStatus: PrivateTopupStatus,
  options: { at: number; reason?: string; patch?: PrivateTopupPatch } ,
): PrivateTopupIntent {
  assertTimestampSeconds(options.at, "at");
  if (options.reason !== undefined) {
    assertBoundedText(options.reason, "reason", 256);
  }
  if (intent.status === nextStatus) return intent;
  if (!TRANSITIONS[intent.status]?.includes(nextStatus)) {
    throw new Strk20Error(
      "invalid_transition",
      `Private top-up cannot move from ${intent.status} to ${nextStatus}`,
    );
  }
  if (
    !Array.isArray(intent.history) ||
    intent.history.length >= MAX_HISTORY_ENTRIES
  ) {
    throw new Strk20Error(
      "history_bound_exceeded",
      "Private top-up history is missing or has reached its bound",
    );
  }
  const patch: PrivateTopupPatch = { ...options.patch };
  if (patch.creditReference !== undefined) {
    assertBoundedText(patch.creditReference, "creditReference", 256);
  }
  if (patch.manualReviewReason !== undefined) {
    assertBoundedText(patch.manualReviewReason, "manualReviewReason", 256);
  }
  if (patch.creditedAt !== undefined) {
    assertTimestampSeconds(patch.creditedAt, "creditedAt");
  }
  if (patch.txHash) patch.txHash = normalizeStrk20TransactionHash(patch.txHash, "txHash");
  if (patch.noteReferenceHash) {
    patch.noteReferenceHash = normalizeStrk20Hash(
      patch.noteReferenceHash,
      "noteReferenceHash",
    );
  }
  const merged = { ...intent, ...patch };
  if (nextStatus === "submitted" && !merged.txHash) {
    throw new Strk20Error(
      "missing_tx_hash",
      "submitted requires the wallet transaction hash",
    );
  }
  if (nextStatus === "note_detected" && !merged.noteReferenceHash) {
    throw new Strk20Error(
      "missing_note_reference",
      "note_detected requires the checkout note reference hash",
    );
  }
  if (nextStatus === "manual_review" && !options.reason && !merged.manualReviewReason) {
    throw new Strk20Error(
      "missing_review_reason",
      "manual_review requires a reason",
    );
  }
  if (nextStatus === "credited") {
    if (!merged.noteReferenceHash || !merged.creditReference) {
      throw new Strk20Error(
        "missing_credit_proof",
        "credited requires noteReferenceHash and creditReference",
      );
    }
    merged.creditedAt = merged.creditedAt ?? options.at;
  }
  return {
    ...merged,
    status: nextStatus,
    manualReviewReason:
      nextStatus === "manual_review"
        ? (options.reason ?? merged.manualReviewReason)
        : merged.manualReviewReason,
    history: [
      ...intent.history,
      { from: intent.status, to: nextStatus, at: options.at, reason: options.reason },
    ],
  };
}

/**
 * Expiry sweep. Unsubmitted intents expire; a submitted intent past expiry
 * goes to manual review instead, because funds may already have moved.
 */
export function expirePrivateTopups(
  intents: PrivateTopupIntent[],
  nowSeconds: number,
): PrivateTopupIntent[] {
  assertBoundedArray(intents, MAX_INTENTS_PER_CALL, "intents");
  assertTimestampSeconds(nowSeconds, "nowSeconds");
  return intents.map((intent) => {
    if (nowSeconds <= intent.expiresAt) return intent;
    if (intent.status === "created" || intent.status === "awaiting_wallet") {
      return transitionPrivateTopup(intent, "expired", {
        at: nowSeconds,
        reason: "intent_expired_unsubmitted",
      });
    }
    if (intent.status === "submitted") {
      return transitionPrivateTopup(intent, "manual_review", {
        at: nowSeconds,
        reason: "submitted_past_expiry_note_not_detected",
      });
    }
    return intent;
  });
}

// ---------------------------------------------------------------------------
// Checkout note reconciliation + exactly-once credit decision (pure)
// ---------------------------------------------------------------------------

/** What the checkout side claims to have detected. Hashes only, no raw notes. */
export interface CheckoutNoteObservation {
  tokenAddress: string;
  checkoutContractAddress: string;
  amountAtomic: string;
  orderCommitment?: string;
  noteReferenceHash: string;
  detectedAt: number;
  txHash?: string;
}

/** Ledger facts the caller loads from storage before deciding. */
export interface CreditLedgerView {
  creditedNoteReferenceHashes?: readonly string[];
  creditedCreditReferences?: readonly string[];
  /** intentId -> noteReferenceHash already credited for that intent. */
  creditedNoteByIntentId?: Readonly<Record<string, string>>;
}

export type CreditDecision =
  | {
      action: "credit_once";
      intentId: string;
      creditReference: string;
      noteReferenceHash: string;
      reason: "unique_match";
    }
  | {
      action: "already_credited";
      intentId: string;
      creditReference: string;
      noteReferenceHash: string;
      reason: "duplicate_observation";
    }
  | {
      action: "manual_review";
      candidateIntentIds: string[];
      noteReferenceHash: string;
      reason:
        | "ambiguous_amount_only_match"
        | "expired_match"
        | "note_already_credited_to_other_intent"
        | "commitment_unmatched";
    }
  | {
      action: "reject";
      candidateIntentIds: [];
      noteReferenceHash: string;
      reason: "no_matching_intent";
    };

export function creditReferenceFor(intentId: string, noteReferenceHash: string): string {
  assertBoundedText(intentId, "intentId", 128);
  if (intentId.includes(":")) {
    throw new Strk20Error("invalid_intent", "intentId must not contain ':'");
  }
  return `strk20-sepolia:${intentId}:${normalizeStrk20Hash(noteReferenceHash, "noteReferenceHash")}`;
}

const RECONCILABLE: ReadonlySet<PrivateTopupStatus> = new Set([
  "created",
  "awaiting_wallet",
  "submitted",
  "note_detected",
  "reconciling",
  "expired",
  "manual_review",
]);

/**
 * Decide what one checkout note observation means for a set of intents.
 *
 * Rules, in order:
 * 1. A note already credited to the same intent is an idempotent duplicate.
 * 2. A note already credited to a different intent is a replay/conflict and
 *    goes to manual review; it never credits twice.
 * 3. If the observation carries an order commitment, only intents with that
 *    exact commitment can match. No commitment match means manual review,
 *    never a silent fall-back to amount-only matching.
 * 4. Amount-only matching credits only when exactly one eligible intent
 *    matches token + checkout contract + amount; more than one is ambiguous.
 * 5. A unique match detected after expiry does not auto-credit.
 *
 * The caller must still enforce uniqueness of `creditReference` and
 * `noteReferenceHash` in storage, in the same transaction as the balance
 * mutation. This function decides; it does not persist.
 */
export function decidePrivateTopupCredit(input: {
  intents: PrivateTopupIntent[];
  observation: CheckoutNoteObservation;
  ledger?: CreditLedgerView;
}): CreditDecision {
  assertBoundedArray(input.intents, MAX_INTENTS_PER_CALL, "intents");
  assertBoundedArray(
    input.ledger?.creditedNoteReferenceHashes ?? [],
    MAX_LEDGER_ENTRIES,
    "ledger.creditedNoteReferenceHashes",
  );
  assertBoundedArray(
    input.ledger?.creditedCreditReferences ?? [],
    MAX_LEDGER_ENTRIES,
    "ledger.creditedCreditReferences",
  );
  if (
    Object.keys(input.ledger?.creditedNoteByIntentId ?? {}).length >
    MAX_LEDGER_ENTRIES
  ) {
    throw new Strk20Error(
      "input_too_large",
      `ledger.creditedNoteByIntentId must have at most ${MAX_LEDGER_ENTRIES} entries`,
    );
  }
  const { observation } = input;
  assertTimestampSeconds(observation.detectedAt, "observation.detectedAt");
  if (observation.txHash !== undefined) {
    normalizeStrk20TransactionHash(observation.txHash, "observation.txHash");
  }
  const token = normalizeStrk20Address(observation.tokenAddress, "observation.tokenAddress");
  const checkout = normalizeStrk20Address(
    observation.checkoutContractAddress,
    "observation.checkoutContractAddress",
  );
  const amount = requirePositiveAmount(observation.amountAtomic);
  const noteReferenceHash = normalizeStrk20Hash(
    observation.noteReferenceHash,
    "observation.noteReferenceHash",
  );
  const commitment = observation.orderCommitment
    ? normalizeStrk20Hash(observation.orderCommitment, "observation.orderCommitment")
    : undefined;

  const creditedNotes = new Set(
    (input.ledger?.creditedNoteReferenceHashes ?? []).map((h) => h.toLowerCase()),
  );
  const creditedByIntent = input.ledger?.creditedNoteByIntentId ?? {};
  const creditedIntentIds = Object.keys(creditedByIntent).filter(
    (id) => creditedByIntent[id]?.toLowerCase() === noteReferenceHash,
  );
  // Also honor intents already marked credited in the supplied set.
  for (const intent of input.intents) {
    if (
      intent.status === "credited" &&
      intent.noteReferenceHash === noteReferenceHash &&
      !creditedIntentIds.includes(intent.id)
    ) {
      creditedIntentIds.push(intent.id);
    }
  }
  if (creditedIntentIds.length === 1) {
    const intentId = creditedIntentIds[0];
    return {
      action: "already_credited",
      intentId,
      creditReference: creditReferenceFor(intentId, noteReferenceHash),
      noteReferenceHash,
      reason: "duplicate_observation",
    };
  }
  if (creditedIntentIds.length > 1 || creditedNotes.has(noteReferenceHash)) {
    return {
      action: "manual_review",
      candidateIntentIds: creditedIntentIds,
      noteReferenceHash,
      reason: "note_already_credited_to_other_intent",
    };
  }

  const eligible = input.intents.filter(
    (intent) =>
      RECONCILABLE.has(intent.status) &&
      intent.tokenAddress === token &&
      intent.checkoutContractAddress === checkout &&
      intent.amountAtomic === amount &&
      observation.detectedAt >= intent.createdAt - 300,
  );

  let candidates = eligible;
  if (commitment) {
    candidates = eligible.filter((intent) => intent.orderCommitment === commitment);
    if (candidates.length === 0) {
      return {
        action: "manual_review",
        candidateIntentIds: eligible.map((intent) => intent.id),
        noteReferenceHash,
        reason: "commitment_unmatched",
      };
    }
  }

  if (candidates.length === 0) {
    return {
      action: "reject",
      candidateIntentIds: [],
      noteReferenceHash,
      reason: "no_matching_intent",
    };
  }
  if (candidates.length > 1) {
    return {
      action: "manual_review",
      candidateIntentIds: candidates.map((intent) => intent.id),
      noteReferenceHash,
      reason: "ambiguous_amount_only_match",
    };
  }

  const intent = candidates[0];
  if (observation.detectedAt > intent.expiresAt || intent.status === "expired") {
    return {
      action: "manual_review",
      candidateIntentIds: [intent.id],
      noteReferenceHash,
      reason: "expired_match",
    };
  }
  const creditReference = creditReferenceFor(intent.id, noteReferenceHash);
  if (
    (input.ledger?.creditedCreditReferences ?? []).includes(creditReference)
  ) {
    return {
      action: "already_credited",
      intentId: intent.id,
      creditReference,
      noteReferenceHash,
      reason: "duplicate_observation",
    };
  }
  return {
    action: "credit_once",
    intentId: intent.id,
    creditReference,
    noteReferenceHash,
    reason: "unique_match",
  };
}

/**
 * Apply a credit decision to intent copies. `credit_once` walks the matched
 * intent through note_detected/reconciling to credited (the caller performs
 * the actual ledger credit under the unique creditReference first, or in the
 * same storage transaction). Ambiguity/expiry/conflict park every candidate
 * in manual review with the decision reason. Reject/duplicate change nothing.
 */
export function applyCreditDecision(
  intents: PrivateTopupIntent[],
  decision: CreditDecision,
  options: { at: number; txHash?: string },
): PrivateTopupIntent[] {
  assertBoundedArray(intents, MAX_INTENTS_PER_CALL, "intents");
  assertTimestampSeconds(options.at, "at");
  if (decision.action === "reject" || decision.action === "already_credited") {
    return intents;
  }
  if (decision.action === "manual_review") {
    const candidates = new Set(decision.candidateIntentIds);
    return intents.map((intent) => {
      if (!candidates.has(intent.id) || intent.status === "manual_review") {
        return intent;
      }
      if (!TRANSITIONS[intent.status].includes("manual_review")) return intent;
      return transitionPrivateTopup(intent, "manual_review", {
        at: options.at,
        reason: decision.reason,
        patch: { noteReferenceHash: decision.noteReferenceHash },
      });
    });
  }
  return intents.map((intent) => {
    if (intent.id !== decision.intentId) return intent;
    let current = intent;
    const patch: PrivateTopupPatch = {
      noteReferenceHash: decision.noteReferenceHash,
      creditReference: decision.creditReference,
      txHash: options.txHash,
    };
    if (current.status === "created" || current.status === "awaiting_wallet") {
      // Note detected without a recorded submission: still reconcilable, but
      // record the path honestly instead of inventing a tx hash.
      current = transitionPrivateTopup(current, "manual_review", {
        at: options.at,
        reason: "note_detected_without_submission_record",
        patch,
      });
    }
    if (current.status === "submitted") {
      current = transitionPrivateTopup(current, "note_detected", {
        at: options.at,
        patch,
      });
    }
    if (current.status === "note_detected" || current.status === "manual_review") {
      current = transitionPrivateTopup(current, "reconciling", {
        at: options.at,
        patch,
      });
    }
    if (current.status === "reconciling") {
      current = transitionPrivateTopup(current, "credited", {
        at: options.at,
        patch,
      });
    }
    return current;
  });
}

// ---------------------------------------------------------------------------
// Mocks and fixtures (test support; clearly fake addresses, no real funds)
// ---------------------------------------------------------------------------

export const STRK20_TEST_FIXTURES = {
  /**
   * Fixture-only addresses/hashes, kept below the Starknet field prime so
   * they are valid felt252 values. Not a Sepolia token, checkout, or wallet.
   */
  tokenAddress: `0x${"01".repeat(32)}`,
  checkoutContractAddress: `0x${"02".repeat(32)}`,
  userAddress: `0x${"03".repeat(32)}`,
  txHash: `0x${"04".repeat(32)}`,
  noteReferenceHash: `0x${"05".repeat(32)}`,
  orderCommitment: `0x${"06".repeat(32)}`,
  amountAtomic: "10000001",
  nowSeconds: 1_700_000_000,
} as const;

export interface MockStrk20Wallet extends Strk20WalletAccountLike {
  calls: Strk20WalletAction[][];
  balanceCalls: string[][];
}

export function createMockStrk20Wallet(options: {
  address?: string;
  transactionHash?: string;
  balances?: Strk20BalanceEntry[];
  failWith?: Error;
} = {}): MockStrk20Wallet {
  const calls: Strk20WalletAction[][] = [];
  const balanceCalls: string[][] = [];
  return {
    address: options.address ?? STRK20_TEST_FIXTURES.userAddress,
    calls,
    balanceCalls,
    async strk20InvokeTransaction(actions) {
      calls.push(actions);
      if (options.failWith) throw options.failWith;
      return {
        transaction_hash:
          options.transactionHash ?? STRK20_TEST_FIXTURES.txHash,
      };
    },
    async strk20Balances(tokens) {
      balanceCalls.push(tokens);
      return (
        options.balances ?? [
          { token: STRK20_TEST_FIXTURES.tokenAddress, balance: "0x0" },
        ]
      );
    },
  };
}

export function fixturePrivateTopupIntent(
  overrides: Partial<Parameters<typeof createPrivateTopupIntent>[0]> = {},
): PrivateTopupIntent {
  return createPrivateTopupIntent({
    id: "pay_fixture_1",
    accountId: "acct_fixture",
    credits: 1000,
    amountAtomic: STRK20_TEST_FIXTURES.amountAtomic,
    tokenAddress: STRK20_TEST_FIXTURES.tokenAddress,
    checkoutContractAddress: STRK20_TEST_FIXTURES.checkoutContractAddress,
    orderCommitment: STRK20_TEST_FIXTURES.orderCommitment,
    nowSeconds: STRK20_TEST_FIXTURES.nowSeconds,
    ...overrides,
  });
}

export function fixtureCheckoutObservation(
  overrides: Partial<CheckoutNoteObservation> = {},
): CheckoutNoteObservation {
  return {
    tokenAddress: STRK20_TEST_FIXTURES.tokenAddress,
    checkoutContractAddress: STRK20_TEST_FIXTURES.checkoutContractAddress,
    amountAtomic: STRK20_TEST_FIXTURES.amountAtomic,
    noteReferenceHash: STRK20_TEST_FIXTURES.noteReferenceHash,
    detectedAt: STRK20_TEST_FIXTURES.nowSeconds + 120,
    ...overrides,
  };
}
