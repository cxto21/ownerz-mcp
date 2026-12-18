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

/** Normalize a Starknet address to lowercase, zero-padded 32-byte form. */
export function normalizeStrk20Address(address: string, field: string): string {
  const normalized = typeof address === "string" ? address.trim().toLowerCase() : "";
  if (!ADDRESS_RE.test(normalized) || /^0x0+$/.test(normalized)) {
    throw new Strk20Error(
      "invalid_starknet_address",
      `${field} must be a non-zero Starknet address`,
    );
  }
  return `0x${normalized.slice(2).padStart(64, "0")}`;
}

export function normalizeStrk20Hash(hash: string, field: string): string {
  const normalized = typeof hash === "string" ? hash.trim().toLowerCase() : "";
  if (!HASH_RE.test(normalized) || /^0x0+$/.test(normalized)) {
    throw new Strk20Error(
      "invalid_hash",
      `${field} must be a non-zero 32-byte hex hash`,
    );
  }
  return normalized;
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

/** Wallet API amounts are felts; encode an atomic decimal amount as hex felt. */
export function atomicAmountToFelt(amountAtomic: string): string {
  return `0x${BigInt(requirePositiveAmount(amountAtomic)).toString(16)}`;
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
  const value = chainId.trim().toLowerCase();
  return value === "sn_sepolia" || value === STRK20_SEPOLIA_CHAIN_ID_FELT;
}

export function resolveStrk20SepoliaConfig(
  input: Strk20SepoliaConfigInput = {},
): Strk20SepoliaConfig {
  const blockers: string[] = [];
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
      transactionHash: normalizeStrk20Hash(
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
      assertAmountWithinCap(config, intent.amountAtomic);
      if (intent.tokenAddress !== config.tokenAddress) {
        throw new Strk20Error(
          "intent_token_mismatch",
          "Top-up intent token does not match the configured Sepolia token",
        );
      }
      if (intent.checkoutContractAddress !== config.checkoutContractAddress) {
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
      if (!wallet || typeof wallet.strk20Balances !== "function") {
        throw new Strk20Error(
          "wallet_strk20_unsupported",
          "Connected wallet does not expose strk20Balances",
        );
      }
      return wallet.strk20Balances([config.tokenAddress!], validUntil);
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
  if (!input.id || !input.accountId) {
    throw new Strk20Error("invalid_intent", "id and accountId are required");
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
  if (!Number.isInteger(input.nowSeconds) || input.nowSeconds <= 0) {
    throw new Strk20Error("invalid_time", "nowSeconds must be a positive integer");
  }
  return {
    id: input.id,
    accountId: input.accountId,
    idempotencyKey: input.idempotencyKey,
    credits: input.credits,
    amountAtomic: requirePositiveAmount(input.amountAtomic),
    tokenAddress: normalizeStrk20Address(input.tokenAddress, "tokenAddress"),
    checkoutContractAddress: normalizeStrk20Address(
      input.checkoutContractAddress,
      "checkoutContractAddress",
    ),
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
  return TRANSITIONS[status];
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
  if (intent.status === nextStatus) return intent;
  if (!TRANSITIONS[intent.status].includes(nextStatus)) {
    throw new Strk20Error(
      "invalid_transition",
      `Private top-up cannot move from ${intent.status} to ${nextStatus}`,
    );
  }
  const patch: PrivateTopupPatch = { ...options.patch };
  if (patch.txHash) patch.txHash = normalizeStrk20Hash(patch.txHash, "txHash");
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
  const { observation } = input;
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
  /** Fixture-only addresses. Not a Sepolia token, checkout contract, or wallet. */
  tokenAddress: `0x${"11".repeat(32)}`,
  checkoutContractAddress: `0x${"22".repeat(32)}`,
  userAddress: `0x${"33".repeat(32)}`,
  txHash: `0x${"ab".repeat(32)}`,
  noteReferenceHash: `0x${"cd".repeat(32)}`,
  orderCommitment: `0x${"ef".repeat(32)}`,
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
