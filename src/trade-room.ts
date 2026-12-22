import { randomToken, sha512Hex } from "./crypto";
import { assertBodyNetworkMatchesAuth, authNetwork } from "./network";
import {
  normalizeStarknetAddressOrNull, SEPOLIA_STRK_ADDRESS, SEPOLIA_USDC_ADDRESS,
} from "./payments";
import { OwnerzError, type AuthContext, type Env } from "./types";

/**
 * Trade rooms (Starknet Sepolia only pilot).
 *
 * Two sides ('a' and 'b'), up to 5 signers per side, and independent
 * portions per signer: each portion has its own token (STRK or USDC),
 * amount, rail (public escrow or private STRK20) and recipient. The
 * creator must be a signer on side 'a'; every other signer acts under
 * their own wallet credential, matched against the listed address.
 *
 * State machine:
 *   open      portions editable by their signer; any edit bumps
 *             terms_version, recomputes terms_hash, clears every
 *             acceptance and voids lock intents of the old terms.
 *   locked    every signer on both sides accepted the current
 *             terms_hash ("accept locks"): one escrow intent record
 *             per portion, status awaiting_onchain_lock.
 *   confirmed every signer confirmed after lock; intents move to
 *             release_pending_operator. Confirmation settles nothing:
 *             settlement is real only after the on-chain lock is
 *             verified and the operator releases (release_tx_hash).
 *   cancelled unilateral while open; while locked only when every
 *             signer requested cancel (intents -> refund_pending).
 *   expired   deadline passed while open/locked; lock intents move to
 *             refund_pending_operator, chat ciphertext is purged.
 *             No refund is claimed until refund_tx_hash exists.
 *
 * Escrow intents reuse the payment-intent concepts (payer,
 * beneficiary, token, chain, intent-hash commitment, status, tx hash,
 * expiry) in their own table: trade portions are not Ownerz credits
 * and never enter payment_intents or a credit balance.
 *
 * Chat is ciphertext only with a versioned algorithm id per message
 * (same envelope algs as private channels, PQC-first). The badge is
 * derived from the stored alg, so it names the layer actually used;
 * a layer/alg mismatch is rejected, never silently downgraded.
 * Starknet/STRK20 wallet signatures remain classical; say so per
 * layer, never "full PQC".
 */

export const TRADE_ROOM = {
  network: "starknet-sepolia",
  chainId: "SN_SEPOLIA",
  maxSignersPerSide: 5,
  maxPortionsPerSide: 10,
  maxAmountTokens: 100_000,
  minExpirySeconds: 3_600,
  maxExpirySeconds: 30 * 86_400,
  defaultExpirySeconds: 7 * 86_400,
  maxOpenRoomsPerCreator: 20,
  maxChatMessages: 500,
  maxCiphertextChars: 16_384,
  maxChatPage: 100,
} as const;

export type TradeSide = "a" | "b";
export type TradeToken = "STRK" | "USDC";
export type TradeMode = "public" | "private";
export type TradeRoomStatus = "open" | "locked" | "confirmed" | "cancelled" | "expired";

const TOKEN_META: Record<TradeToken, { decimals: number; address: string }> = {
  STRK: { decimals: 18, address: SEPOLIA_STRK_ADDRESS },
  USDC: { decimals: 6, address: SEPOLIA_USDC_ADDRESS },
};

/** Chat envelope algs; identical ids to src/channel-pqc-crypto.ts. */
export const TRADE_CHAT_ALGS = {
  pqc: "ownerz.channel.v3.ml-kem-768+aes-256-gcm+hkdf-sha512",
  hybrid: "ownerz.channel.v3.x25519+ml-kem-768+aes-256-gcm+hkdf-sha512",
  classical: "ownerz.channel.v3.x25519+aes-256-gcm+hkdf-sha512",
} as const;
export type TradeChatLayer = keyof typeof TRADE_CHAT_ALGS;

export const tradeChatBadge = (layer: string) =>
  layer === "pqc" ? "PQC · ML-KEM-768"
    : layer === "hybrid" ? "Hybrid · X25519 + ML-KEM-768"
    : layer === "classical" ? "Classical · X25519 (explicit)"
    : "Unknown layer";

const now = () => Math.floor(Date.now() / 1000);
const id = (prefix: string) => `${prefix}_${randomToken(18)}`;
const ROOM_ID_RE = /^trade_[A-Za-z0-9_-]{16,64}$/;

export interface NormalizedPortion {
  side: TradeSide;
  signer_address: string;
  token: TradeToken;
  token_address: string;
  amount_atomic: string;
  amount_display: string;
  mode: TradeMode;
  recipient_address: string;
}

export interface NormalizedTradeRoomInput {
  title: string;
  expires_in_seconds: number;
  signers: { side: TradeSide; signer_address: string }[];
  portions: NormalizedPortion[];
}

function parseAmount(value: unknown, token: TradeToken): { atomic: string; display: string } {
  const raw = typeof value === "number" && Number.isFinite(value) ? String(value)
    : typeof value === "string" ? value.trim() : "";
  const match = /^(\d+)(?:\.(\d+))?$/.exec(raw);
  if (!match) {
    throw new OwnerzError("invalid_trade_amount",
      "portion amount must be a positive decimal string, e.g. \"1.5\"");
  }
  const { decimals } = TOKEN_META[token];
  const frac = match[2] ?? "";
  if (frac.length > decimals) {
    throw new OwnerzError("invalid_trade_amount",
      `${token} amounts support at most ${decimals} decimal places`);
  }
  const atomic = BigInt(match[1]) * 10n ** BigInt(decimals)
    + BigInt(frac.padEnd(decimals, "0") || "0");
  if (atomic <= 0n || atomic > BigInt(TRADE_ROOM.maxAmountTokens) * 10n ** BigInt(decimals)) {
    throw new OwnerzError("invalid_trade_amount",
      `portion amount must be > 0 and <= ${TRADE_ROOM.maxAmountTokens} ${token} (Sepolia pilot cap)`);
  }
  const display = frac.replace(/0+$/, "")
    ? `${match[1].replace(/^0+(?=\d)/, "")}.${frac.replace(/0+$/, "")}`
    : match[1].replace(/^0+(?=\d)/, "");
  return { atomic: atomic.toString(), display };
}

function parsePortion(
  raw: unknown, side: TradeSide, signerSet: Set<string>, defaultRecipient: string,
): NormalizedPortion {
  const p = (raw ?? {}) as Record<string, unknown>;
  const signer = normalizeStarknetAddressOrNull(
    typeof p.signer_address === "string" ? p.signer_address : null);
  if (!signer || !signerSet.has(signer)) {
    throw new OwnerzError("invalid_trade_portion",
      `portion signer_address must be one of side ${side}'s signers`);
  }
  const token = String(p.token ?? "").trim().toUpperCase();
  if (token !== "STRK" && token !== "USDC") {
    throw new OwnerzError("invalid_trade_portion", "portion token must be STRK or USDC");
  }
  const mode = String(p.mode ?? "public").trim().toLowerCase();
  if (mode !== "public" && mode !== "private") {
    throw new OwnerzError("invalid_trade_portion",
      "portion mode must be public (escrow) or private (STRK20)");
  }
  const recipient = p.recipient_address === undefined
    ? defaultRecipient
    : normalizeStarknetAddressOrNull(
      typeof p.recipient_address === "string" ? p.recipient_address : null);
  if (!recipient) {
    throw new OwnerzError("invalid_trade_portion",
      "portion recipient_address must be a valid Starknet address");
  }
  const amount = parseAmount(p.amount, token);
  return {
    side, signer_address: signer, token,
    token_address: normalizeStarknetAddressOrNull(TOKEN_META[token].address)!,
    amount_atomic: amount.atomic, amount_display: amount.display,
    mode, recipient_address: recipient,
  };
}

/**
 * Validate + normalize a create input. Canonical shape:
 * { title?, expires_in_seconds?,
 *   sides: { a: { signers: [addr], portions: [portion] },
 *            b: { signers: [addr], portions: [portion] } } }
 * `side_a`/`side_b` are accepted as aliases for sides.a/sides.b.
 * A portion recipient defaults to the first signer of the opposite
 * side and is then part of the terms hash either way.
 */
export function validateTradeRoomInput(
  input: Record<string, unknown>, creatorAddress: string,
): NormalizedTradeRoomInput {
  const title = input.title === undefined ? "" : String(input.title).trim();
  if (title.length > 80) {
    throw new OwnerzError("invalid_trade_room", "title must be at most 80 characters");
  }
  const expires = input.expires_in_seconds === undefined
    ? TRADE_ROOM.defaultExpirySeconds : Number(input.expires_in_seconds);
  if (!Number.isSafeInteger(expires)
      || expires < TRADE_ROOM.minExpirySeconds
      || expires > TRADE_ROOM.maxExpirySeconds) {
    throw new OwnerzError("invalid_trade_room",
      `expires_in_seconds must be ${TRADE_ROOM.minExpirySeconds}..${TRADE_ROOM.maxExpirySeconds}`);
  }
  const sidesInput = (input.sides ?? {}) as Record<string, unknown>;
  const rawSides: Record<TradeSide, Record<string, unknown>> = {
    a: (sidesInput.a ?? input.side_a ?? {}) as Record<string, unknown>,
    b: (sidesInput.b ?? input.side_b ?? {}) as Record<string, unknown>,
  };
  const signers: NormalizedTradeRoomInput["signers"] = [];
  const signerSets: Record<TradeSide, Set<string>> = { a: new Set(), b: new Set() };
  for (const side of ["a", "b"] as TradeSide[]) {
    const list = rawSides[side].signers;
    if (!Array.isArray(list) || list.length < 1
        || list.length > TRADE_ROOM.maxSignersPerSide) {
      throw new OwnerzError("invalid_trade_room",
        `side ${side} needs 1..${TRADE_ROOM.maxSignersPerSide} signers`);
    }
    for (const entry of list) {
      const address = normalizeStarknetAddressOrNull(
        typeof entry === "string" ? entry : null);
      if (!address) {
        throw new OwnerzError("invalid_trade_room",
          `side ${side} signer must be a valid Starknet address`);
      }
      if (signerSets.a.has(address) || signerSets.b.has(address)) {
        throw new OwnerzError("invalid_trade_room",
          "a signer address can appear only once, on one side");
      }
      signerSets[side].add(address);
      signers.push({ side, signer_address: address });
    }
  }
  if (!signerSets.a.has(creatorAddress)) {
    throw new OwnerzError("creator_not_signer",
      "the creator wallet must be a signer on side a", 403);
  }
  const portions: NormalizedPortion[] = [];
  for (const side of ["a", "b"] as TradeSide[]) {
    const list = rawSides[side].portions;
    if (!Array.isArray(list) || list.length < 1
        || list.length > TRADE_ROOM.maxPortionsPerSide) {
      throw new OwnerzError("invalid_trade_room",
        `side ${side} needs 1..${TRADE_ROOM.maxPortionsPerSide} portions`);
    }
    const oppositeFirst = signers.find((s) => s.side !== side)!.signer_address;
    for (const entry of list) {
      portions.push(parsePortion(entry, side, signerSets[side], oppositeFirst));
    }
    for (const signer of signerSets[side]) {
      if (!portions.some((p) => p.signer_address === signer)) {
        throw new OwnerzError("invalid_trade_room",
          `every signer needs at least one portion (side ${side})`);
      }
    }
  }
  return { title, expires_in_seconds: expires, signers, portions };
}

/** SHA-512 commitment over the canonical terms every signer accepts. */
export async function computeTradeTermsHash(terms: {
  expires_at: number;
  signers: { side: string; signer_address: string }[];
  portions: NormalizedPortion[];
}): Promise<string> {
  const canonical = JSON.stringify({
    v: 1,
    network: TRADE_ROOM.network,
    chain_id: TRADE_ROOM.chainId,
    expires_at: terms.expires_at,
    signers: [...terms.signers]
      .map((s) => [s.side, s.signer_address])
      .sort((x, y) => x.join().localeCompare(y.join())),
    portions: [...terms.portions]
      .map((p) => [p.side, p.signer_address, p.token, p.amount_atomic, p.mode, p.recipient_address])
      .sort((x, y) => x.join().localeCompare(y.join())),
  });
  return sha512Hex(`ownerz-trade-room-terms-v1:${canonical}`);
}

function requireSepolia(auth: AuthContext, input?: Record<string, unknown>): string {
  if (input) assertBodyNetworkMatchesAuth(auth, input);
  if (authNetwork(auth) !== TRADE_ROOM.network) {
    throw new OwnerzError("trade_room_sepolia_only",
      "Trade rooms run on Starknet Sepolia only in this pilot; a mainnet credential cannot create or act in one. No funds moved.", 403);
  }
  const wallet = normalizeStarknetAddressOrNull(auth.walletAddress);
  if (!wallet) {
    throw new OwnerzError("wallet_required",
      "A verified Starknet wallet is required for trade rooms", 403);
  }
  return wallet;
}

interface RoomState {
  room: Record<string, unknown>;
  signers: Record<string, unknown>[];
  portions: Record<string, unknown>[];
  intents: Record<string, unknown>[];
}

async function expireRoom(env: Env, room: Record<string, unknown>): Promise<boolean> {
  const ts = now();
  const updated = await env.DB.prepare(
    `UPDATE trade_rooms SET status = 'expired', expired_at = ?
      WHERE id = ? AND status IN ('open', 'locked') AND expires_at <= ?`,
  ).bind(ts, String(room.id), ts).run();
  if (!updated.meta.changes) return false;
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE trade_escrow_intents SET status = 'refund_pending_operator'
        WHERE room_id = ? AND status = 'awaiting_onchain_lock'`,
    ).bind(String(room.id)),
    env.DB.prepare("DELETE FROM trade_room_messages WHERE room_id = ?")
      .bind(String(room.id)),
  ]);
  return true;
}

async function loadState(env: Env, roomId: string): Promise<RoomState> {
  if (!ROOM_ID_RE.test(roomId)) {
    throw new OwnerzError("trade_room_not_found", "Trade room not found", 404);
  }
  let room = await env.DB.prepare("SELECT * FROM trade_rooms WHERE id = ?")
    .bind(roomId).first<Record<string, unknown>>();
  if (!room) throw new OwnerzError("trade_room_not_found", "Trade room not found", 404);
  if ((room.status === "open" || room.status === "locked")
      && Number(room.expires_at) <= now()) {
    await expireRoom(env, room);
    room = await env.DB.prepare("SELECT * FROM trade_rooms WHERE id = ?")
      .bind(roomId).first<Record<string, unknown>>() ?? room;
  }
  const [signers, portions, intents] = await Promise.all([
    env.DB.prepare(
      "SELECT * FROM trade_room_signers WHERE room_id = ? ORDER BY side, signer_address",
    ).bind(roomId).all<Record<string, unknown>>(),
    env.DB.prepare(
      "SELECT * FROM trade_room_portions WHERE room_id = ? ORDER BY side, signer_address, id",
    ).bind(roomId).all<Record<string, unknown>>(),
    env.DB.prepare(
      "SELECT * FROM trade_escrow_intents WHERE room_id = ? ORDER BY created_at, id",
    ).bind(roomId).all<Record<string, unknown>>(),
  ]);
  return { room, signers: signers.results, portions: portions.results, intents: intents.results };
}

async function requireParticipant(
  env: Env, auth: AuthContext, state: RoomState,
): Promise<Record<string, unknown>> {
  const wallet = requireSepolia(auth);
  const signer = state.signers.find((s) => s.signer_address === wallet);
  if (!signer) {
    throw new OwnerzError("trade_room_not_found", "Trade room not found", 404);
  }
  if (signer.account_id && String(signer.account_id) !== auth.accountId) {
    throw new OwnerzError("signer_account_mismatch",
      "This signer seat is already bound to another Ownerz account", 403);
  }
  if (!signer.account_id) {
    await env.DB.prepare(
      `UPDATE trade_room_signers SET account_id = ?
        WHERE room_id = ? AND signer_address = ? AND account_id IS NULL`,
    ).bind(auth.accountId, String(state.room.id), wallet).run();
    signer.account_id = auth.accountId;
  }
  return signer;
}

function roomView(state: RoomState) {
  const { room, signers, portions, intents } = state;
  const currentIntents = intents.filter(
    (i) => Number(i.terms_version) === Number(room.terms_version) && i.status !== "void");
  const sideSummary = (side: TradeSide) => {
    const sideSigners = signers.filter((s) => s.side === side);
    return {
      signers: sideSigners.length,
      locked: sideSigners.filter(
        (s) => s.accepted_terms_hash === room.terms_hash).length,
      confirmed: sideSigners.filter((s) => s.confirmed_at).length,
      cancel_requested: sideSigners.filter((s) => s.cancel_requested_at).length,
    };
  };
  const settlement = room.status === "confirmed" ? "release_pending_operator"
    : room.status === "expired" || room.status === "cancelled"
      ? (currentIntents.some((i) => i.status === "refund_pending_operator")
        ? "refund_pending_operator" : "nothing_locked")
      : room.status === "locked" ? "awaiting_confirmation" : "awaiting_locks";
  return {
    trade_room_id: String(room.id),
    network: String(room.network),
    chain_id: String(room.chain_id),
    testnet_only: true,
    status: String(room.status) as TradeRoomStatus,
    title: String(room.title),
    creator_address: String(room.creator_address),
    terms_version: Number(room.terms_version),
    terms_hash: String(room.terms_hash),
    created_at: Number(room.created_at),
    expires_at: Number(room.expires_at),
    locked_at: room.locked_at ?? null,
    confirmed_at: room.confirmed_at ?? null,
    cancelled_at: room.cancelled_at ?? null,
    expired_at: room.expired_at ?? null,
    sides: { a: sideSummary("a"), b: sideSummary("b") },
    signers: signers.map((s) => ({
      side: String(s.side) as TradeSide,
      signer_address: String(s.signer_address),
      account_bound: Boolean(s.account_id),
      locked: s.accepted_terms_hash === room.terms_hash,
      accepted_at: s.accepted_at ?? null,
      confirmed_at: s.confirmed_at ?? null,
      cancel_requested_at: s.cancel_requested_at ?? null,
    })),
    portions: portions.map((p) => ({
      portion_id: String(p.id),
      side: String(p.side) as TradeSide,
      signer_address: String(p.signer_address),
      token: String(p.token) as TradeToken,
      token_address: String(p.token_address),
      amount: String(p.amount_display),
      amount_atomic: String(p.amount_atomic),
      mode: String(p.mode) as TradeMode,
      rail: p.mode === "private" ? "private STRK20" : "public escrow",
      recipient_address: String(p.recipient_address),
    })),
    escrow_intents: currentIntents.map((i) => ({
      intent_id: String(i.id),
      portion_id: String(i.portion_id),
      payer_address: String(i.payer_address),
      beneficiary_address: String(i.beneficiary_address),
      token: String(i.token) as TradeToken,
      amount: String(i.amount_display),
      amount_atomic: String(i.amount_atomic),
      mode: String(i.mode) as TradeMode,
      lock_via: i.mode === "private" ? "STRK20 helper (shielded)" : "checkout escrow",
      lock_target_address: i.escrow_contract_address ?? null,
      intent_hash: String(i.intent_hash),
      status: String(i.status),
      tx_hash: i.tx_hash ?? null,
      release_tx_hash: i.release_tx_hash ?? null,
      refund_tx_hash: i.refund_tx_hash ?? null,
      settled_at: i.settled_at ?? null,
      expires_at: Number(i.expires_at),
    })),
    settlement_status: settlement,
    settled: false,
    chat_crypto: {
      ciphertext_only: true,
      default_alg: TRADE_CHAT_ALGS.pqc,
      badge: tradeChatBadge("pqc"),
      note: "Chat payloads are encrypted in the browser (ML-KEM-768 wrap + AES-256-GCM by default); Ownerz stores ciphertext + alg only. Wallet signatures on Starknet/STRK20 remain classical.",
    },
    honest_limits: [
      "Sepolia testnet pilot: no mainnet, no real-money settlement.",
      "Accepting creates escrow intent records; funds are locked only when the on-chain lock tx is verified, which this backend does not claim.",
      "Confirmation moves intents to release_pending_operator; nothing is settled or refunded until a release/refund tx hash exists.",
    ],
  };
}

export async function createTradeRoom(
  env: Env, auth: AuthContext, input: Record<string, unknown>,
) {
  const creator = requireSepolia(auth, input);
  const terms = validateTradeRoomInput(input, creator);
  const ts = now();
  const expiresAt = ts + terms.expires_in_seconds;
  const termsHash = await computeTradeTermsHash({
    expires_at: expiresAt, signers: terms.signers, portions: terms.portions,
  });
  const roomId = id("trade");
  const inserted = await env.DB.prepare(
    `INSERT INTO trade_rooms
       (id, network, chain_id, status, title, created_by_account_id,
        creator_address, terms_version, terms_hash, created_at, expires_at)
     SELECT ?, 'starknet-sepolia', 'SN_SEPOLIA', 'open', ?, ?, ?, 1, ?, ?, ?
      WHERE (SELECT COUNT(*) FROM trade_rooms
              WHERE created_by_account_id = ? AND status IN ('open', 'locked')
                AND expires_at > ?) < ?`,
  ).bind(roomId, terms.title, auth.accountId, creator, termsHash, ts, expiresAt,
    auth.accountId, ts, TRADE_ROOM.maxOpenRoomsPerCreator).run();
  if (!inserted.meta.changes) {
    throw new OwnerzError("rate_limited",
      `Too many open trade rooms (max ${TRADE_ROOM.maxOpenRoomsPerCreator}); close or let one expire first`, 429);
  }
  await env.DB.batch([
    ...terms.signers.map((s) => env.DB.prepare(
      `INSERT INTO trade_room_signers (room_id, side, signer_address, account_id)
       VALUES (?, ?, ?, ?)`,
    ).bind(roomId, s.side, s.signer_address,
      s.signer_address === creator ? auth.accountId : null)),
    ...terms.portions.map((p) => env.DB.prepare(
      `INSERT INTO trade_room_portions
         (id, room_id, side, signer_address, token, token_address,
          amount_atomic, amount_display, mode, recipient_address,
          created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id("portion"), roomId, p.side, p.signer_address, p.token,
      p.token_address, p.amount_atomic, p.amount_display, p.mode,
      p.recipient_address, ts, ts)),
  ]);
  return roomView(await loadState(env, roomId));
}

export async function getTradeRoom(env: Env, auth: AuthContext, roomId: string) {
  const state = await loadState(env, roomId);
  await requireParticipant(env, auth, state);
  return roomView(state);
}

async function refreshTermsAfterEdit(
  env: Env, state: RoomState, expectedVersion: unknown,
) {
  const fresh = await loadState(env, String(state.room.id));
  const portions = fresh.portions.map((p) => ({
    side: p.side as TradeSide,
    signer_address: String(p.signer_address),
    token: p.token as TradeToken,
    token_address: String(p.token_address),
    amount_atomic: String(p.amount_atomic),
    amount_display: String(p.amount_display),
    mode: p.mode as TradeMode,
    recipient_address: String(p.recipient_address),
  }));
  const termsHash = await computeTradeTermsHash({
    expires_at: Number(fresh.room.expires_at),
    signers: fresh.signers.map((s) => ({
      side: String(s.side), signer_address: String(s.signer_address),
    })),
    portions,
  });
  const updated = await env.DB.prepare(
    `UPDATE trade_rooms SET terms_version = terms_version + 1, terms_hash = ?
      WHERE id = ? AND status = 'open' AND terms_version = ?`,
  ).bind(termsHash, String(fresh.room.id),
    expectedVersion === undefined
      ? Number(state.room.terms_version) : Number(expectedVersion)).run();
  if (!updated.meta.changes) {
    throw new OwnerzError("trade_terms_conflict",
      "Terms changed under you; reload the room and retry", 409);
  }
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE trade_room_signers
          SET accepted_terms_hash = NULL, accepted_at = NULL,
              confirmed_at = NULL, cancel_requested_at = NULL
        WHERE room_id = ?`,
    ).bind(String(fresh.room.id)),
    env.DB.prepare(
      `UPDATE trade_escrow_intents SET status = 'void'
        WHERE room_id = ? AND status = 'awaiting_onchain_lock'`,
    ).bind(String(fresh.room.id)),
  ]);
  return roomView(await loadState(env, String(fresh.room.id)));
}

function requireOpen(state: RoomState, action: string) {
  if (state.room.status === "expired") {
    throw new OwnerzError("trade_room_expired",
      `This trade room expired; ${action} is no longer possible and any lock intents are refund-pending`, 410);
  }
  if (state.room.status !== "open") {
    throw new OwnerzError("trade_room_not_open",
      `Portions can change only while the room is open (now ${state.room.status}); locked terms are immutable`, 409);
  }
}

/** Edit one of your own portions while open; resets all acceptances. */
export async function updateTradePortion(
  env: Env, auth: AuthContext, roomId: string, portionId: string,
  input: Record<string, unknown>,
) {
  const state = await loadState(env, roomId);
  const signer = await requireParticipant(env, auth, state);
  requireOpen(state, "editing portions");
  const portion = state.portions.find((p) => p.id === portionId);
  if (!portion) throw new OwnerzError("portion_not_found", "Portion not found", 404);
  if (portion.signer_address !== signer.signer_address) {
    throw new OwnerzError("not_your_portion",
      "Only the portion's signer can edit it", 403);
  }
  const merged = {
    signer_address: portion.signer_address,
    token: input.token ?? portion.token,
    amount: input.amount ?? portion.amount_display,
    mode: input.mode ?? portion.mode,
    recipient_address: input.recipient_address ?? portion.recipient_address,
  };
  const oppositeFirst = String(state.signers.find(
    (s) => s.side !== portion.side)!.signer_address);
  const next = parsePortion(merged, portion.side as TradeSide,
    new Set([String(portion.signer_address)]), oppositeFirst);
  await env.DB.prepare(
    `UPDATE trade_room_portions
        SET token = ?, token_address = ?, amount_atomic = ?,
            amount_display = ?, mode = ?, recipient_address = ?,
            updated_at = ?
      WHERE id = ? AND room_id = ?`,
  ).bind(next.token, next.token_address, next.amount_atomic,
    next.amount_display, next.mode, next.recipient_address, now(),
    portionId, roomId).run();
  return refreshTermsAfterEdit(env, state, input.expected_terms_version);
}

/** Add another independent portion for yourself while open. */
export async function addTradePortion(
  env: Env, auth: AuthContext, roomId: string,
  input: Record<string, unknown>,
) {
  const state = await loadState(env, roomId);
  const signer = await requireParticipant(env, auth, state);
  requireOpen(state, "adding portions");
  const side = signer.side as TradeSide;
  if (state.portions.filter((p) => p.side === side).length
      >= TRADE_ROOM.maxPortionsPerSide) {
    throw new OwnerzError("too_many_portions",
      `Side ${side} already has ${TRADE_ROOM.maxPortionsPerSide} portions`, 409);
  }
  const oppositeFirst = String(state.signers.find((s) => s.side !== side)!.signer_address);
  const portion = parsePortion(
    { ...input, signer_address: signer.signer_address }, side,
    new Set([String(signer.signer_address)]), oppositeFirst);
  const ts = now();
  await env.DB.prepare(
    `INSERT INTO trade_room_portions
       (id, room_id, side, signer_address, token, token_address,
        amount_atomic, amount_display, mode, recipient_address,
        created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id("portion"), roomId, side, portion.signer_address, portion.token,
    portion.token_address, portion.amount_atomic, portion.amount_display,
    portion.mode, portion.recipient_address, ts, ts).run();
  return refreshTermsAfterEdit(env, state, input.expected_terms_version);
}

/** Remove one of your own portions while open (never your last one). */
export async function removeTradePortion(
  env: Env, auth: AuthContext, roomId: string, portionId: string,
  input: Record<string, unknown> = {},
) {
  const state = await loadState(env, roomId);
  const signer = await requireParticipant(env, auth, state);
  requireOpen(state, "removing portions");
  const portion = state.portions.find((p) => p.id === portionId);
  if (!portion) throw new OwnerzError("portion_not_found", "Portion not found", 404);
  if (portion.signer_address !== signer.signer_address) {
    throw new OwnerzError("not_your_portion",
      "Only the portion's signer can remove it", 403);
  }
  if (state.portions.filter(
    (p) => p.signer_address === signer.signer_address).length <= 1) {
    throw new OwnerzError("last_portion",
      "A signer must keep at least one portion; cancel the room instead", 409);
  }
  await env.DB.prepare(
    "DELETE FROM trade_room_portions WHERE id = ? AND room_id = ?",
  ).bind(portionId, roomId).run();
  return refreshTermsAfterEdit(env, state, input.expected_terms_version);
}

function requireTermsHash(state: RoomState, input: Record<string, unknown>) {
  const presented = String(input.terms_hash ?? "");
  if (!presented || presented !== state.room.terms_hash) {
    throw new OwnerzError("stale_trade_terms",
      "terms_hash does not match the current terms; reload the room, review the exact portions, and retry. Nothing was locked or confirmed.", 409,
      { terms_version: Number(state.room.terms_version) });
  }
}

/**
 * Accept the current terms: locks the caller's portions by creating
 * one escrow intent record per portion (awaiting_onchain_lock). When
 * every signer on both sides has locked, the room becomes locked.
 * Idempotent for the same terms_hash. The wallet-side lock itself is
 * signed via the trade_lock sign intent; this record never claims
 * the on-chain lock already happened.
 */
export async function acceptTradeRoom(
  env: Env, auth: AuthContext, roomId: string,
  input: Record<string, unknown>,
) {
  const state = await loadState(env, roomId);
  const signer = await requireParticipant(env, auth, state);
  if (state.room.status === "expired") {
    throw new OwnerzError("trade_room_expired",
      "This trade room expired before locking; nothing was locked", 410);
  }
  if (state.room.status !== "open" && state.room.status !== "locked") {
    throw new OwnerzError("trade_room_not_open",
      `Cannot accept a ${state.room.status} trade room`, 409);
  }
  requireTermsHash(state, input);
  const ts = now();
  const mine = state.portions.filter(
    (p) => p.signer_address === signer.signer_address);
  const statements = [];
  for (const portion of mine) {
    const intentHash = await sha512Hex(
      `ownerz-trade-escrow-intent-v1:${roomId}:${portion.id}:`
      + `${state.room.terms_version}:${state.room.terms_hash}`);
    const lockTarget = normalizeStarknetAddressOrNull(
      portion.mode === "private"
        ? env.STRK20_HELPER_ADDRESS : env.CHECKOUT_CONTRACT_ADDRESS);
    statements.push(env.DB.prepare(
      `INSERT OR IGNORE INTO trade_escrow_intents
         (id, room_id, portion_id, terms_version, terms_hash, network,
          chain_id, payer_address, beneficiary_address, token,
          token_address, amount_atomic, amount_display, mode,
          escrow_contract_address, intent_hash, status, created_at,
          expires_at)
       VALUES (?, ?, ?, ?, ?, 'starknet-sepolia', 'SN_SEPOLIA', ?, ?, ?,
               ?, ?, ?, ?, ?, ?, 'awaiting_onchain_lock', ?, ?)`,
    ).bind(id("tintent"), roomId, String(portion.id),
      Number(state.room.terms_version), String(state.room.terms_hash),
      String(portion.signer_address), String(portion.recipient_address),
      String(portion.token), String(portion.token_address),
      String(portion.amount_atomic), String(portion.amount_display),
      String(portion.mode), lockTarget, intentHash, ts,
      Number(state.room.expires_at)));
  }
  statements.push(env.DB.prepare(
    `UPDATE trade_room_signers
        SET accepted_terms_hash = ?, accepted_at = COALESCE(accepted_at, ?)
      WHERE room_id = ? AND signer_address = ?`,
  ).bind(String(state.room.terms_hash), ts, roomId,
    String(signer.signer_address)));
  await env.DB.batch(statements);
  const fresh = await loadState(env, roomId);
  const allLocked = fresh.signers.every(
    (s) => s.accepted_terms_hash === fresh.room.terms_hash);
  if (allLocked && fresh.room.status === "open") {
    await env.DB.prepare(
      `UPDATE trade_rooms SET status = 'locked', locked_at = ?
        WHERE id = ? AND status = 'open' AND expires_at > ?`,
    ).bind(ts, roomId, ts).run();
  }
  return roomView(await loadState(env, roomId));
}

/**
 * Confirm after both sides locked. When every signer confirmed, the
 * room is confirmed and intents move to release_pending_operator.
 * This is not settlement: no funds move here.
 */
export async function confirmTradeRoom(
  env: Env, auth: AuthContext, roomId: string,
  input: Record<string, unknown>,
) {
  const state = await loadState(env, roomId);
  const signer = await requireParticipant(env, auth, state);
  if (state.room.status === "confirmed") return roomView(state);
  if (state.room.status === "expired") {
    throw new OwnerzError("trade_room_expired",
      "This trade room expired before confirmation; lock intents are refund-pending, nothing settled", 410);
  }
  if (state.room.status !== "locked") {
    throw new OwnerzError("trade_not_locked",
      "Both sides must lock (every signer accepts the terms) before anyone can confirm", 409);
  }
  requireTermsHash(state, input);
  const ts = now();
  await env.DB.prepare(
    `UPDATE trade_room_signers SET confirmed_at = COALESCE(confirmed_at, ?)
      WHERE room_id = ? AND signer_address = ?`,
  ).bind(ts, roomId, String(signer.signer_address)).run();
  const fresh = await loadState(env, roomId);
  if (fresh.signers.every((s) => s.confirmed_at)) {
    const updated = await env.DB.prepare(
      `UPDATE trade_rooms SET status = 'confirmed', confirmed_at = ?
        WHERE id = ? AND status = 'locked'`,
    ).bind(ts, roomId).run();
    if (updated.meta.changes) {
      await env.DB.prepare(
        `UPDATE trade_escrow_intents SET status = 'release_pending_operator'
          WHERE room_id = ? AND status = 'awaiting_onchain_lock'
            AND terms_version = ?`,
      ).bind(roomId, Number(fresh.room.terms_version)).run();
    }
  }
  return roomView(await loadState(env, roomId));
}

/**
 * Cancel: unilateral while open (lock intents void); while locked,
 * records a cancel request and cancels only when every signer asked
 * (lock intents -> refund_pending_operator). Confirmed rooms cannot
 * be cancelled here; release/refund is an operator + on-chain path.
 */
export async function cancelTradeRoom(
  env: Env, auth: AuthContext, roomId: string,
) {
  const state = await loadState(env, roomId);
  const signer = await requireParticipant(env, auth, state);
  if (state.room.status === "cancelled" || state.room.status === "expired") {
    return roomView(state);
  }
  if (state.room.status === "confirmed") {
    throw new OwnerzError("trade_already_confirmed",
      "A confirmed trade room cannot be cancelled; settlement/refund runs through operator release with on-chain verification", 409);
  }
  const ts = now();
  if (state.room.status === "open") {
    const updated = await env.DB.prepare(
      `UPDATE trade_rooms SET status = 'cancelled', cancelled_at = ?
        WHERE id = ? AND status = 'open'`,
    ).bind(ts, roomId).run();
    if (updated.meta.changes) {
      await env.DB.prepare(
        `UPDATE trade_escrow_intents SET status = 'void'
          WHERE room_id = ? AND status = 'awaiting_onchain_lock'`,
      ).bind(roomId).run();
    }
    return roomView(await loadState(env, roomId));
  }
  await env.DB.prepare(
    `UPDATE trade_room_signers
        SET cancel_requested_at = COALESCE(cancel_requested_at, ?)
      WHERE room_id = ? AND signer_address = ?`,
  ).bind(ts, roomId, String(signer.signer_address)).run();
  const fresh = await loadState(env, roomId);
  if (fresh.signers.every((s) => s.cancel_requested_at)) {
    const updated = await env.DB.prepare(
      `UPDATE trade_rooms SET status = 'cancelled', cancelled_at = ?
        WHERE id = ? AND status = 'locked'`,
    ).bind(ts, roomId).run();
    if (updated.meta.changes) {
      await env.DB.prepare(
        `UPDATE trade_escrow_intents SET status = 'refund_pending_operator'
          WHERE room_id = ? AND status = 'awaiting_onchain_lock'`,
      ).bind(roomId).run();
    }
  }
  return roomView(await loadState(env, roomId));
}

/** Bounded expiry sweep for cron/operator use; lazy expiry also runs on read. */
export async function expireTradeRooms(env: Env, limit = 50) {
  const capped = Math.min(Math.max(1, Math.floor(limit) || 50), 100);
  const rows = await env.DB.prepare(
    `SELECT * FROM trade_rooms
      WHERE status IN ('open', 'locked') AND expires_at <= ?
      ORDER BY expires_at LIMIT ?`,
  ).bind(now(), capped).all<Record<string, unknown>>();
  let expired = 0;
  for (const row of rows.results) {
    if (await expireRoom(env, row)) expired += 1;
  }
  return { expired, scanned: rows.results.length };
}

const isBase64 = (value: string, max: number) =>
  value.length > 0 && value.length <= max && /^[A-Za-z0-9+/=_-]+$/.test(value);

/** Store one chat message: ciphertext + alg only, never plaintext. */
export async function postTradeChatMessage(
  env: Env, auth: AuthContext, roomId: string,
  input: Record<string, unknown>,
) {
  const state = await loadState(env, roomId);
  const signer = await requireParticipant(env, auth, state);
  if (!["open", "locked", "confirmed"].includes(String(state.room.status))) {
    throw new OwnerzError("trade_chat_closed",
      `Chat is closed for a ${state.room.status} trade room`, 409);
  }
  for (const key of ["text", "message", "plaintext", "body"]) {
    if (key in input) {
      throw new OwnerzError("plaintext_not_accepted",
        "Trade chat is ciphertext only; encrypt in the browser and send ciphertext + iv + alg", 400);
    }
  }
  const ciphertext = typeof input.ciphertext === "string" ? input.ciphertext : "";
  const iv = typeof input.iv === "string" ? input.iv : "";
  if (!isBase64(ciphertext, TRADE_ROOM.maxCiphertextChars) || !isBase64(iv, 64)) {
    throw new OwnerzError("invalid_ciphertext",
      "ciphertext and iv must be base64 within the size cap; plaintext is never accepted");
  }
  const alg = String(input.alg ?? TRADE_CHAT_ALGS.pqc);
  const layer = (Object.entries(TRADE_CHAT_ALGS)
    .find(([, value]) => value === alg)?.[0] ?? null) as TradeChatLayer | null;
  if (!layer) {
    throw new OwnerzError("unknown_chat_alg",
      "alg must be a known versioned trade-chat envelope (PQC ML-KEM-768 by default; hybrid/classical explicit only)");
  }
  if (input.layer !== undefined && String(input.layer) !== layer) {
    throw new OwnerzError("chat_alg_layer_mismatch",
      "layer does not match alg; the badge must name the layer actually used, no silent downgrade");
  }
  const messageId = id("tmsg");
  const ts = now();
  const inserted = await env.DB.prepare(
    `INSERT INTO trade_room_messages
       (id, room_id, sender_address, account_id, ciphertext, iv, alg,
        layer, byte_size, created_at, expires_at)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE (SELECT COUNT(*) FROM trade_room_messages WHERE room_id = ?) < ?`,
  ).bind(messageId, roomId, String(signer.signer_address), auth.accountId,
    ciphertext, iv, alg, layer, ciphertext.length, ts,
    Number(state.room.expires_at), roomId, TRADE_ROOM.maxChatMessages).run();
  if (!inserted.meta.changes) {
    throw new OwnerzError("trade_chat_full",
      `Trade chat is capped at ${TRADE_ROOM.maxChatMessages} messages per room`, 429);
  }
  return {
    message_id: messageId,
    trade_room_id: roomId,
    sender_address: signer.signer_address,
    side: signer.side,
    alg, layer, badge: tradeChatBadge(layer),
    created_at: ts,
    ciphertext_only: true,
  };
}

/** Bounded ciphertext page for participants; cursor via after_id. */
export async function listTradeChatMessages(
  env: Env, auth: AuthContext, roomId: string,
  input: { after_id?: unknown; limit?: unknown } = {},
) {
  const state = await loadState(env, roomId);
  await requireParticipant(env, auth, state);
  const limit = Math.min(
    Math.max(1, Math.floor(Number(input.limit ?? 50)) || 50),
    TRADE_ROOM.maxChatPage);
  let rows: Record<string, unknown>[];
  if (input.after_id !== undefined && input.after_id !== null && input.after_id !== "") {
    const cursor = await env.DB.prepare(
      "SELECT created_at, id FROM trade_room_messages WHERE room_id = ? AND id = ?",
    ).bind(roomId, String(input.after_id)).first<Record<string, unknown>>();
    if (!cursor) {
      throw new OwnerzError("invalid_chat_cursor", "after_id is not a message in this room");
    }
    rows = (await env.DB.prepare(
      `SELECT * FROM trade_room_messages
        WHERE room_id = ?
          AND (created_at > ? OR (created_at = ? AND id > ?))
        ORDER BY created_at, id LIMIT ?`,
    ).bind(roomId, Number(cursor.created_at), Number(cursor.created_at),
      String(cursor.id), limit).all<Record<string, unknown>>()).results;
  } else {
    rows = (await env.DB.prepare(
      `SELECT * FROM trade_room_messages WHERE room_id = ?
        ORDER BY created_at, id LIMIT ?`,
    ).bind(roomId, limit).all<Record<string, unknown>>()).results;
  }
  const sideOf = new Map(state.signers.map(
    (s) => [String(s.signer_address), String(s.side)]));
  return {
    trade_room_id: roomId,
    status: state.room.status,
    ciphertext_only: true,
    messages: rows.map((m) => ({
      message_id: m.id,
      sender_address: m.sender_address,
      side: sideOf.get(String(m.sender_address)) ?? null,
      ciphertext: m.ciphertext,
      iv: m.iv,
      alg: m.alg,
      layer: m.layer,
      badge: tradeChatBadge(String(m.layer)),
      created_at: Number(m.created_at),
    })),
    next_after_id: rows.length === limit ? String(rows[rows.length - 1].id) : null,
  };
}
