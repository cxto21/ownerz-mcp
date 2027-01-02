import * as hash from "./starknet-hash";
import { id, now } from "./core";
import { sha256Hex } from "./crypto";
import { normalizeStarknetAddressOrNull } from "./payments";
import { pageShell, qrSvg } from "./payment-links";
import { OwnerzError, type AuthContext, type Env } from "./types";
import { BRAMBLE_CLIENT_JS } from "./bramble-client";
import { assertObjectNetwork, creationNetwork, objectNetwork, type Network } from "./network";
import { assertRailEnabled } from "./ops-guard";

/**
 * Soulbound badges (Starknet Sepolia and Starknet mainnet, open).
 *
 * A badge is bound at creation to the creator credential's network and
 * claims, verification, and recording all run on that badge's network:
 * the matching badge contract, RPC endpoint, and wallet chain
 * (SN_SEPOLIA / SN_MAIN). Mainnet badges are real: claimers pay real
 * mainnet gas and the claim is permanently public on mainnet.
 *
 * Use case: event attendance / credential proof. A creator (human on
 * /badges, or an agent over MCP) defines a badge and shares a claim link.
 * Anyone with the link connects a wallet and mints one non-transferable
 * token per wallet from the OwnerzSoulboundBadge contract, paying their
 * own gas. Badge terms (issuer, metadata hash, max claims, claim expiry,
 * salt) are Poseidon-hashed into the on-chain badge_id, so terms cannot
 * be altered after creation and the Worker holds no minting key.
 *
 * Version 2 adds signed issuer terms. The issuer wallet signs the
 * exact badge terms at creation time. The claim carries that
 * signature. The signature covers the SNIP-12 terms hash. The hash
 * binds the version 2 tag, the chain id, the contract, the issuer,
 * and all badge terms. The contract checks the signature with SRC6
 * `is_valid_signature` on the issuer account. Version 2 activates
 * per network when its contract address is configured. Sepolia
 * creation stays on version 1 until then. Mainnet creation opens
 * with version 2 in the staged rollout. Existing claim links keep
 * working on their creation version.
 *
 * Privacy, honestly: this is a PUBLIC badge. The claim transaction links
 * the wallet to the badge/event on-chain forever. A private variant
 * would need the STRK20 pool, where a shielded note is a private bearer
 * pass rather than a strict soulbound credential; that is a separate
 * design and is not claimed here.
 */

export const BADGE_TAG = "OWNERZ_BADGE_V1" as const;
// Cairo short-string felt for OWNERZ_BADGE_V1 (15 ASCII bytes, big-endian).
export const BADGE_TAG_FELT = "0x4f574e45525a5f42414447455f5631" as const;
export const BADGE_TAG_V2 = "OWNERZ_BADGE_V2" as const;
// Cairo short-string felt for OWNERZ_BADGE_V2 (15 ASCII bytes, big-endian).
export const BADGE_TAG_V2_FELT = "0x4f574e45525a5f42414447455f5632" as const;
/** SRC6 success value: the short string 'VALID' as a felt. */
export const SRC6_VALID_FELT = "0x56414c4944" as const;
/** Upper bound for issuer signature felts. The contract uses the same bound. */
export const BADGE_MAX_SIGNATURE_FELTS = 64;
export const BADGE_MAX_CLAIMS_CAP = 10_000;
export const BADGE_MAX_ACTIVE = 20;
export const BADGE_MIN_TTL_SECONDS = 3600;
export const BADGE_MAX_TTL_SECONDS = 365 * 24 * 3600;
export const BADGE_CLAIMED_SELECTOR = hash.getSelectorFromName("BadgeClaimed").toLowerCase();
export const SOULBOUND_CHAIN_ID = "SN_SEPOLIA" as const;
/** `SN_SEPOLIA` encoded as a Starknet felt, as wallets and RPC report it. */
export const SOULBOUND_CHAIN_ID_FELT = "0x534e5f5345504f4c4941" as const;
export const SOULBOUND_MAINNET_CHAIN_ID = "SN_MAIN" as const;
/** `SN_MAIN` encoded as a Starknet felt, as wallets and RPC report it. */
export const SOULBOUND_MAINNET_CHAIN_ID_FELT = "0x534e5f4d41494e" as const;
export const SOULBOUND_SEPOLIA_RPC_URL = "https://starknet-sepolia-rpc.publicnode.com" as const;
export const SOULBOUND_MAINNET_RPC_URL = "https://starknet-rpc.publicnode.com" as const;
/** Deployed mainnet badge contract (docs/evidence-and-truth-sheet.md);
 *  MAINNET_SOULBOUND_BADGE_CONTRACT_ADDRESS in the Worker overrides it. */
export const SOULBOUND_MAINNET_CONTRACT_ADDRESS =
  "0x05e6adec9e4b41f05dca1adddd9ee5c0f0121488fdd9f9e622b0ecf80ccc767c" as const;

export interface SoulboundNetworkConfig {
  network: Network;
  label: string;
  chainId: string;
  chainIdFelt: string;
  rpcUrl: string;
}

export function soulboundNetworkConfig(env: Env, network: Network): SoulboundNetworkConfig {
  if (network === "starknet-mainnet") {
    return {
      network, label: "Starknet mainnet",
      chainId: SOULBOUND_MAINNET_CHAIN_ID, chainIdFelt: SOULBOUND_MAINNET_CHAIN_ID_FELT,
      rpcUrl: (env.STARKNET_MAINNET_RPC_URL ?? "").trim() || SOULBOUND_MAINNET_RPC_URL,
    };
  }
  return {
    network, label: "Starknet Sepolia testnet",
    chainId: SOULBOUND_CHAIN_ID, chainIdFelt: SOULBOUND_CHAIN_ID_FELT,
    rpcUrl: (env.STARKNET_RPC_URL ?? "").trim() || SOULBOUND_SEPOLIA_RPC_URL,
  };
}
/** Starknet field prime: every felt must satisfy 0 <= value < prime. */
const STARK_PRIME = (1n << 251n) + 17n * (1n << 192n) + 1n;
/** Cap on receipt events scanned for the BadgeClaimed event. */
const MAX_RECEIPT_EVENTS = 1000;

/**
 * Bounded felt parse: exact hex shape and length first, then the field
 * bound. Returns the zero-padded form, or null for anything else
 * (non-string, oversized, negative, or >= the Starknet prime). Never
 * feeds unbounded RPC/user input to BigInt.
 */
function feltOrNull(value: unknown, enforcePrime = true): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim().toLowerCase();
  if (!/^0x[0-9a-f]{1,64}$/.test(text)) return null;
  const parsed = BigInt(text);
  if (enforcePrime && parsed >= STARK_PRIME) return null;
  return `0x${parsed.toString(16).padStart(64, "0")}`;
}

/**
 * Valid non-zero Starknet address, or null. Bounded type/length/format;
 * the field-prime bound for addresses/hashes lives in the shared
 * normalizeStarknetAddressOrNull (payments.ts) so every surface agrees.
 */
function validAddress(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 128) return null;
  return normalizeStarknetAddressOrNull(value);
}

export function soulboundContractAddress(
  env: Env, network: Network = "starknet-sepolia",
): string | null {
  const configured = network === "starknet-mainnet"
    ? env.MAINNET_SOULBOUND_BADGE_CONTRACT_ADDRESS ?? SOULBOUND_MAINNET_CONTRACT_ADDRESS
    : env.SOULBOUND_BADGE_CONTRACT_ADDRESS;
  const address = validAddress(configured);
  return address && feltOrNull(address) ? address : null;
}

/**
 * Version 2 contract address per network, or null. The address comes
 * from SOULBOUND_BADGE_V2_CONTRACT_ADDRESS (Sepolia) or
 * MAINNET_SOULBOUND_BADGE_V2_CONTRACT_ADDRESS (mainnet). No default
 * address exists. Version 2 is off until an operator deploys the
 * version 2 contract and sets the address for that network.
 */
export function soulboundContractAddressV2(
  env: Env, network: Network = "starknet-sepolia",
): string | null {
  const configured = network === "starknet-mainnet"
    ? env.MAINNET_SOULBOUND_BADGE_V2_CONTRACT_ADDRESS
    : env.SOULBOUND_BADGE_V2_CONTRACT_ADDRESS;
  const address = validAddress(configured);
  return address && feltOrNull(address) ? address : null;
}

export function badgeContractVersion(row: Record<string, unknown>): 1 | 2 {
  return Number(row.contract_version) === 2 ? 2 : 1;
}

/**
 * Contract address for one badge row. A version 2 row keeps the
 * contract address from creation time. A version 1 row uses the
 * configured version 1 address for its network.
 */
export function badgeContractAddress(env: Env, row: Record<string, unknown>): string | null {
  if (badgeContractVersion(row) === 2) {
    const stored = validAddress(row.contract_address);
    if (stored && feltOrNull(stored)) return stored;
    return soulboundContractAddressV2(env, objectNetwork(row));
  }
  return soulboundContractAddress(env, objectNetwork(row));
}

/**
 * Fail-closed config check: STARKNET_CHAIN_ID is the Sepolia slot, so a
 * Sepolia badge requires it to say SN_SEPOLIA (name or felt form) when
 * set. Mainnet badges ignore that slot and use SN_MAIN; the RPC
 * endpoint itself is additionally verified in rpcCall before any real
 * request, per badge network.
 */
function assertConfiguredChain(env: Env, network: Network): void {
  if (network !== "starknet-sepolia") return;
  const configured = (env.STARKNET_CHAIN_ID ?? "").trim();
  if (
    configured
    && configured !== SOULBOUND_CHAIN_ID
    && configured.toLowerCase() !== SOULBOUND_CHAIN_ID_FELT
  ) {
    throw new OwnerzError(
      "soulbound_wrong_network",
      "Configured STARKNET_CHAIN_ID does not match Starknet Sepolia for this badge",
      503,
    );
  }
}

function felt(value: string): string {
  const parsed = feltOrNull(value);
  if (!parsed) throw new OwnerzError("invalid_felt", "Value is not a valid Starknet felt");
  return parsed;
}

/** First 31 bytes of a SHA-256 hex digest as a felt (always < field prime). */
export function metadataHashFelt(sha256HexDigest: string): string {
  if (!/^[0-9a-f]{64}$/i.test(sha256HexDigest)) {
    throw new OwnerzError("invalid_metadata_hash", "Metadata hash must be a SHA-256 hex digest");
  }
  return felt(`0x${sha256HexDigest.slice(0, 62)}`);
}

export function computeBadgeId(input: {
  issuer: string;
  metadataHash: string;
  maxClaims: number;
  expiresAt: number;
  salt: string;
}): string {
  const issuer = feltOrNull(input.issuer, false);
  const metadataHash = feltOrNull(input.metadataHash);
  const salt = feltOrNull(input.salt);
  if (!issuer || !metadataHash || !salt) {
    throw new OwnerzError("invalid_felt", "Badge terms must be valid Starknet felts");
  }
  for (const term of [input.maxClaims, input.expiresAt]) {
    if (!Number.isSafeInteger(term) || term < 0) {
      throw new OwnerzError("invalid_badge_terms", "Badge numeric terms must be non-negative integers");
    }
  }
  return felt(hash.computePoseidonHashOnElements([
    BADGE_TAG_FELT,
    issuer,
    metadataHash,
    input.maxClaims,
    input.expiresAt,
    salt,
  ]));
}

/**
 * Version 2 badge id. The Poseidon input order is the tag, the chain
 * id felt, the contract address, the issuer, the metadata hash, the
 * claim cap, the expiry, and the salt. The Cairo contract uses the
 * same order with the transaction chain id and its own address.
 */
export function computeBadgeIdV2(input: {
  chainIdFelt: string;
  contractAddress: string;
  issuer: string;
  metadataHash: string;
  maxClaims: number;
  expiresAt: number;
  salt: string;
}): string {
  const chainId = feltOrNull(input.chainIdFelt);
  const contract = feltOrNull(input.contractAddress, false);
  const issuer = feltOrNull(input.issuer, false);
  const metadataHash = feltOrNull(input.metadataHash);
  const salt = feltOrNull(input.salt);
  if (!chainId || !contract || !issuer || !metadataHash || !salt) {
    throw new OwnerzError("invalid_felt", "Badge terms must be valid Starknet felts");
  }
  for (const term of [input.maxClaims, input.expiresAt]) {
    if (!Number.isSafeInteger(term) || term < 0) {
      throw new OwnerzError("invalid_badge_terms", "Badge numeric terms must be non-negative integers");
    }
  }
  return felt(hash.computePoseidonHashOnElements([
    BADGE_TAG_V2_FELT, chainId, contract, issuer, metadataHash,
    input.maxClaims, input.expiresAt, salt,
  ]));
}

/**
 * SNIP-12 revision 1 typed data for the version 2 badge terms. The
 * issuer wallet signs this data at creation time. The domain name is
 * "Ownerz Badge" and the version is "2". The message fields are the
 * tag, the contract, the issuer, the metadata hash, the claim cap,
 * the expiry, and the salt. Field order is part of the hash.
 */
export function badgeTermsTypedData(input: {
  chainId: string;
  contractAddress: string;
  issuer: string;
  metadataHash: string;
  maxClaims: number;
  expiresAt: number;
  salt: string;
}) {
  return {
    types: {
      StarknetDomain: [
        { name: "name", type: "shortstring" },
        { name: "version", type: "shortstring" },
        { name: "chainId", type: "shortstring" },
        { name: "revision", type: "shortstring" },
      ],
      OwnerzBadgeTerms: [
        { name: "tag", type: "shortstring" },
        { name: "contract", type: "felt" },
        { name: "issuer", type: "felt" },
        { name: "metadata_hash", type: "felt" },
        { name: "max_claims", type: "felt" },
        { name: "expiry", type: "felt" },
        { name: "salt", type: "felt" },
      ],
    },
    primaryType: "OwnerzBadgeTerms",
    domain: { name: "Ownerz Badge", version: "2", chainId: input.chainId, revision: "1" },
    message: {
      tag: BADGE_TAG_V2,
      contract: input.contractAddress,
      issuer: input.issuer,
      metadata_hash: input.metadataHash,
      max_claims: input.maxClaims,
      expiry: input.expiresAt,
      salt: input.salt,
    },
  };
}

/**
 * SNIP-12 message hash of the badge terms. The value matches the
 * Cairo `issuer_terms_hash` view and the hash that a wallet signs
 * with `signMessage`. The outer SNIP-12 hash also binds the issuer
 * as the account address.
 */
export function computeBadgeTermsHashV2(input: {
  chainId: string;
  contractAddress: string;
  issuer: string;
  metadataHash: string;
  maxClaims: number;
  expiresAt: number;
  salt: string;
}): string {
  return felt(hash.getMessageHash(badgeTermsTypedData(input) as any, input.issuer));
}

/**
 * Bounded issuer signature parse. The value must be an array of 1 to
 * 64 felts. The result holds zero-padded felt strings, or null.
 */
export function normalizeIssuerSignature(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > BADGE_MAX_SIGNATURE_FELTS) {
    return null;
  }
  const signature: string[] = [];
  for (const part of value) {
    const parsed = feltOrNull(part);
    if (!parsed) return null;
    signature.push(parsed);
  }
  return signature;
}

function storedIssuerSignature(row: Record<string, unknown>): string[] | null {
  const raw = row.issuer_signature;
  if (typeof raw !== "string" || raw.length > 8192) return null;
  try {
    return normalizeIssuerSignature(JSON.parse(raw));
  } catch {
    return null;
  }
}

function randomSalt(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(31));
  return felt(`0x${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`);
}

function badgeStatus(row: Record<string, unknown>): string {
  if (row.status === "active" && Number(row.expires_at) <= now()) return "expired";
  return String(row.status);
}

function publicBadge(env: Env, row: Record<string, unknown>, origin: string, claims?: number) {
  return {
    badge_link_id: row.id,
    claim_url: `${origin}/claim/${row.id}`,
    badge_id: row.badge_id,
    name: row.name,
    event_name: row.event_name ?? null,
    description: row.description ?? null,
    image_url: row.image_url ?? null,
    issuer: row.issuer_address,
    max_claims: Number(row.max_claims),
    claims_recorded: claims ?? null,
    status: badgeStatus(row),
    expires_at: Number(row.expires_at),
    created_at: Number(row.created_at),
    network: soulboundNetworkConfig(env, objectNetwork(row)).label,
    network_id: objectNetwork(row),
    chain_id: soulboundNetworkConfig(env, objectNetwork(row)).chainId,
    contract_version: badgeContractVersion(row),
    contract_address: badgeContractAddress(env, row),
    mainnet_enabled: true,
    soulbound: true,
    privacy_note: objectNetwork(row) === "starknet-mainnet"
      ? "Public badge on Starknet mainnet (open): claiming links your wallet to this badge/event on-chain permanently and you pay real mainnet gas. The token cannot be transferred, sold, or approved; the issuer can revoke it."
      : "Public badge on Starknet Sepolia testnet: claiming links your wallet to this badge/event on-chain permanently. The token cannot be transferred, sold, or approved; the issuer can revoke it. Mainnet badges are open too, on their own claim links.",
  };
}

export async function createSoulboundBadge(
  env: Env,
  auth: AuthContext,
  input: {
    name?: unknown; event_name?: unknown; description?: unknown; image_url?: unknown;
    max_claims?: unknown; expires_in_seconds?: unknown;
    // Version 2 only: terms from the prepare step and the issuer
    // signature over those terms. See the version 2 flow below.
    salt?: unknown; expires_at?: unknown; issuer_signature?: unknown;
  },
  origin: string,
  deps: SoulboundDeps = {},
  // Two result shapes: a created badge, or a version 2
  // signature_required prepare result with typed data to sign.
): Promise<Record<string, any>> {
  // Bounded inputs are validated before config/chain checks, so malformed
  // requests fail the same way whether or not the contract is configured.
  // Bounded before any processing: raw length capped, then trimmed to the
  // stored limit. Non-string JSON values are rejected, never stringified.
  const boundedText = (value: unknown, max: number, field: string): string => {
    if (value === undefined || value === null) return "";
    if (typeof value !== "string" || value.length > 4096) {
      throw new OwnerzError(`invalid_${field}`, `${field} must be a string of at most 4096 chars`);
    }
    return value.trim().slice(0, max);
  };
  const name = boundedText(input.name, 80, "name");
  if (!name) throw new OwnerzError("invalid_name", "name is required (max 80 chars)");
  const eventName = boundedText(input.event_name, 120, "event_name") || null;
  const description = boundedText(input.description, 500, "description") || null;
  let imageUrl: string | null = null;
  if (input.image_url) {
    try {
      if (typeof input.image_url !== "string" || input.image_url.length > 2048) {
        throw new Error("image_url too long");
      }
      const url = new URL(input.image_url);
      if (url.protocol !== "https:") throw new Error("https only");
      imageUrl = url.toString();
      if (imageUrl.length > 500) throw new Error("image_url too long");
    } catch {
      throw new OwnerzError("invalid_image_url", "image_url must be a valid https URL of at most 500 chars");
    }
  }
  const maxClaims = input.max_claims === undefined ? 100 : Number(input.max_claims);
  if (!Number.isInteger(maxClaims) || maxClaims < 1 || maxClaims > BADGE_MAX_CLAIMS_CAP) {
    throw new OwnerzError("invalid_max_claims", `max_claims must be between 1 and ${BADGE_MAX_CLAIMS_CAP}`);
  }
  const ttl = input.expires_in_seconds === undefined ? 30 * 24 * 3600 : Number(input.expires_in_seconds);
  if (!Number.isInteger(ttl) || ttl < BADGE_MIN_TTL_SECONDS || ttl > BADGE_MAX_TTL_SECONDS) {
    throw new OwnerzError("invalid_expiry", "expires_in_seconds must be between 3600 and 31536000 (1 hour to 365 days)");
  }
  const network = creationNetwork(auth);
  await assertRailEnabled(env, "soulbound_badge", network, { accountId: auth.accountId });
  assertConfiguredChain(env, network);
  const contractV2 = soulboundContractAddressV2(env, network);
  // Staged rollout: badge creation on mainnet opens with the signed
  // issuer terms version. Until that version is configured for
  // mainnet, creation there stays paused. Sepolia creation is not
  // affected. List, public claim data, record, and verify for
  // existing badges keep working on both networks.
  if (network === "starknet-mainnet" && !contractV2) {
    throw new OwnerzError("mainnet_badge_creation_paused",
      "Badge creation on mainnet opens with the signed issuer terms upgrade. Badge creation on Sepolia is available now. No badge was created.",
      503, { network, retryable: true });
  }
  const contract = contractV2 ?? soulboundContractAddress(env, network);
  if (!contract) {
    throw new OwnerzError("soulbound_not_configured",
      `Soulbound badge contract is not configured for ${soulboundNetworkConfig(env, network).label}`, 503);
  }
  const issuer = validAddress(auth.walletAddress);
  if (!issuer) {
    throw new OwnerzError("wallet_required", "A verified Starknet wallet account is required to issue a badge", 403);
  }
  const createdAt = now();
  // Version 2 flow. The issuer must sign the exact badge terms. The
  // salt and the expiry are part of the terms. A first request with no
  // signature returns the prepared terms and the SNIP-12 typed data.
  // No database row is made in that step. The issuer wallet signs the
  // typed data. A second request repeats the same fields and adds the
  // salt, the expiry, and the issuer signature. The Worker checks the
  // signature on the issuer account before it stores the badge. The
  // sign-in session signature cannot be reused here. That signature
  // covers a different message with a nonce and a short expiry.
  if (!contractV2 && (input.issuer_signature !== undefined
    || input.salt !== undefined || input.expires_at !== undefined)) {
    throw new OwnerzError("soulbound_v2_not_configured",
      "Signed badge terms were given, but the version 2 badge contract is not configured for this network", 503);
  }
  let expiresAt = createdAt + ttl;
  let salt = randomSalt();
  if (contractV2 && input.expires_at !== undefined) {
    const given = Number(input.expires_at);
    if (!Number.isSafeInteger(given)
      || given < createdAt + 300
      || given > createdAt + BADGE_MAX_TTL_SECONDS) {
      throw new OwnerzError("invalid_expiry",
        "expires_at must be a unix time between 5 minutes and 365 days from now");
    }
    expiresAt = given;
  }
  if (contractV2 && input.salt !== undefined) {
    const given = feltOrNull(input.salt);
    if (!given || /^0x0+$/.test(given)) {
      throw new OwnerzError("invalid_salt", "salt must be a non-zero Starknet felt");
    }
    salt = given;
  }
  const metadata = JSON.stringify({
    name, event_name: eventName, description, image_url: imageUrl, issuer,
    max_claims: maxClaims, expires_at: expiresAt, network,
  });
  const metadataHash = metadataHashFelt(await sha256Hex(metadata));
  const config = soulboundNetworkConfig(env, network);
  let badgeId: string;
  let termsHash: string | null = null;
  let issuerSignature: string[] | null = null;
  if (contractV2) {
    const terms = {
      chainId: config.chainId, contractAddress: contractV2, issuer,
      metadataHash, maxClaims, expiresAt, salt,
    };
    badgeId = computeBadgeIdV2({ ...terms, chainIdFelt: config.chainIdFelt });
    termsHash = computeBadgeTermsHashV2(terms);
    if (input.issuer_signature === undefined) {
      return {
        status: "signature_required",
        contract_version: 2,
        network: config.label,
        network_id: network,
        chain_id: config.chainId,
        chain_id_felt: config.chainIdFelt,
        rpc_url: config.rpcUrl,
        contract_address: contractV2,
        issuer,
        metadata_hash: metadataHash,
        badge_id: badgeId,
        salt,
        max_claims: maxClaims,
        expires_at: expiresAt,
        terms_hash: termsHash,
        typed_data: badgeTermsTypedData(terms),
        next_step: "Sign typed_data with the issuer wallet, then repeat "
          + "this create request with the same fields plus salt, "
          + "expires_at, and issuer_signature. No badge exists yet.",
      };
    }
    issuerSignature = normalizeIssuerSignature(input.issuer_signature);
    if (!issuerSignature) {
      throw new OwnerzError("invalid_issuer_signature",
        `issuer_signature must be an array of 1 to ${BADGE_MAX_SIGNATURE_FELTS} Starknet felts`);
    }
    // Check the signature on the issuer account now. A badge with a
    // invalid signature could never be claimed. The check uses the same
    // SRC6 entrypoint and the same terms hash as the contract.
    let result: unknown;
    try {
      result = await rpcCall(env, deps, network, "starknet_call", {
        request: {
          contract_address: issuer,
          entry_point_selector: hash.getSelectorFromName("is_valid_signature"),
          calldata: [termsHash, `0x${issuerSignature.length.toString(16)}`, ...issuerSignature],
        },
        block_id: "latest",
      });
    } catch (error) {
      if (error instanceof OwnerzError && error.code === "soulbound_wrong_network") throw error;
      throw new OwnerzError("issuer_signature_unverified",
        "The issuer signature could not be checked on-chain. No badge was created. Retry shortly.", 502);
    }
    const first = Array.isArray(result) ? feltOrNull(result[0]) : null;
    if (!first || BigInt(first) !== BigInt(SRC6_VALID_FELT)) {
      throw new OwnerzError("invalid_issuer_signature",
        "The issuer account does not accept this signature for these badge terms. No badge was created.", 422);
    }
  } else {
    badgeId = computeBadgeId({ issuer, metadataHash, maxClaims, expiresAt, salt });
  }
  const linkId = id("badge");
  // Atomic active-badge cap: the count check lives inside the INSERT, so
  // concurrent creates cannot both pass a count-then-insert race.
  const capCheck = `WHERE (SELECT COUNT(*) FROM soulbound_badges
            WHERE creator_account_id = ? AND status = 'active' AND expires_at > ?) < ?`;
  const inserted = contractV2
    ? await env.DB.prepare(
      `INSERT INTO soulbound_badges
         (id, creator_account_id, issuer_address, name, event_name, description, image_url,
          metadata_hash, badge_id, salt, max_claims, expires_at, status, created_at, network,
          contract_version, issuer_signature, contract_address)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, 2, ?, ?
       ${capCheck}`,
    ).bind(
      linkId, auth.accountId, issuer, name, eventName, description, imageUrl,
      metadataHash, badgeId, salt, maxClaims, expiresAt, createdAt, network,
      JSON.stringify(issuerSignature), contractV2,
      auth.accountId, createdAt, BADGE_MAX_ACTIVE,
    ).run()
    : await env.DB.prepare(
      `INSERT INTO soulbound_badges
         (id, creator_account_id, issuer_address, name, event_name, description, image_url,
          metadata_hash, badge_id, salt, max_claims, expires_at, status, created_at, network)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?
       ${capCheck}`,
    ).bind(
      linkId, auth.accountId, issuer, name, eventName, description, imageUrl,
      metadataHash, badgeId, salt, maxClaims, expiresAt, createdAt, network,
      auth.accountId, createdAt, BADGE_MAX_ACTIVE,
    ).run();
  if (Number(inserted.meta?.changes ?? 0) !== 1) {
    throw new OwnerzError("too_many_active_badges", `At most ${BADGE_MAX_ACTIVE} active badges per account`, 429);
  }
  const row = await getBadgeRow(env, linkId);
  return {
    ...publicBadge(env, row!, origin, 0),
    contract_address: contract,
    ...(contractV2 ? { terms_hash: termsHash } : {}),
    qr_svg: qrSvg(`${origin}/claim/${linkId}`),
  };
}

async function getBadgeRow(env: Env, linkId: string) {
  if (typeof linkId !== "string" || linkId.length !== 38 || !/^badge_[a-f0-9]{32}$/.test(linkId)) return null;
  return env.DB.prepare("SELECT * FROM soulbound_badges WHERE id = ?")
    .bind(linkId).first<Record<string, unknown>>();
}

async function claimsCount(env: Env, linkId: string): Promise<number> {
  const row = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM soulbound_claims WHERE badge_link_id = ?",
  ).bind(linkId).first<Record<string, number>>();
  return Number(row?.n ?? 0);
}

export async function listSoulboundBadges(env: Env, auth: AuthContext, origin: string) {
  const rows = await env.DB.prepare(
    "SELECT * FROM soulbound_badges WHERE creator_account_id = ? ORDER BY created_at DESC LIMIT 50",
  ).bind(auth.accountId).all<Record<string, unknown>>();
  const badges = [];
  for (const row of rows.results) {
    badges.push(publicBadge(env, row, origin, await claimsCount(env, String(row.id))));
  }
  return {
    soulbound_badges: badges,
    contract_address: soulboundContractAddress(env),
    contract_addresses: {
      "starknet-sepolia": soulboundContractAddress(env, "starknet-sepolia"),
      "starknet-mainnet": soulboundContractAddress(env, "starknet-mainnet"),
    },
    contract_addresses_v2: {
      "starknet-sepolia": soulboundContractAddressV2(env, "starknet-sepolia"),
      "starknet-mainnet": soulboundContractAddressV2(env, "starknet-mainnet"),
    },
    mainnet_enabled: true,
  };
}

export async function getPublicBadge(env: Env, linkId: string, origin: string) {
  const row = await getBadgeRow(env, linkId);
  if (!row) throw new OwnerzError("badge_not_found", "Badge claim link not found", 404);
  const network = assertObjectNetwork(row);
  assertConfiguredChain(env, network);
  const config = soulboundNetworkConfig(env, network);
  const contract = badgeContractAddress(env, row);
  const calldata = [
    String(row.issuer_address), String(row.metadata_hash),
    `0x${Number(row.max_claims).toString(16)}`,
    `0x${Number(row.expires_at).toString(16)}`, String(row.salt),
  ];
  if (badgeContractVersion(row) === 2) {
    // The claim link carries the issuer signature. The signature is
    // public data. It is valid for these terms on this chain and
    // contract only. A missing signature stops the claim here. Claim
    // calldata without the signature could never mint.
    const signature = storedIssuerSignature(row);
    if (!signature || !contract) {
      throw new OwnerzError("soulbound_signature_missing",
        "This badge has no stored issuer signature and cannot be claimed", 503);
    }
    calldata.push(`0x${signature.length.toString(16)}`, ...signature);
  }
  return {
    ...publicBadge(env, row, origin, await claimsCount(env, linkId)),
    contract_address: contract,
    rpc_url: config.rpcUrl,
    claim_call: {
      contract_address: contract,
      entrypoint: "claim",
      calldata,
    },
  };
}

export interface SoulboundDeps {
  rpc?: (method: string, params: unknown) => Promise<any>;
}

async function rawRpcCall(env: Env, network: Network, method: string, params: unknown): Promise<any> {
  const response = await fetch(soulboundNetworkConfig(env, network).rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await response.json()) as any;
  if (!response.ok || body.error) {
    throw new OwnerzError("starknet_rpc_error", body.error?.message ?? "Starknet RPC request failed", 502);
  }
  return body.result;
}

// Verified once per network + RPC endpoint per isolate: the endpoint
// itself must report the badge network's chain id (SN_SEPOLIA or
// SN_MAIN), so a cross-network RPC URL fails closed. Failures are not
// cached.
const verifiedEndpoints = new Map<string, Promise<void>>();

function assertRpcEndpointNetwork(env: Env, network: Network): Promise<void> {
  const config = soulboundNetworkConfig(env, network);
  const key = `${network}:${config.rpcUrl}`;
  let pending = verifiedEndpoints.get(key);
  if (!pending) {
    pending = (async () => {
      const chainId = await rawRpcCall(env, network, "starknet_chainId", {});
      const reported = String(chainId ?? "").trim();
      if (reported !== config.chainId && reported.toLowerCase() !== config.chainIdFelt) {
        throw new OwnerzError(
          "soulbound_wrong_network",
          `RPC endpoint does not report ${config.chainId} for this ${config.label} badge`,
          503,
        );
      }
    })();
    verifiedEndpoints.set(key, pending);
    pending.catch(() => verifiedEndpoints.delete(key));
  }
  return pending;
}

async function rpcCall(
  env: Env, deps: SoulboundDeps, network: Network, method: string, params: unknown,
): Promise<any> {
  assertConfiguredChain(env, network);
  if (deps.rpc) return deps.rpc(method, params);
  await assertRpcEndpointNetwork(env, network);
  return rawRpcCall(env, network, method, params);
}

async function contractCall(
  env: Env, deps: SoulboundDeps, network: Network, entrypoint: string, calldata: string[],
  contractOverride?: string | null,
): Promise<string[]> {
  const contract = contractOverride === undefined
    ? soulboundContractAddress(env, network)
    : contractOverride;
  if (!contract) {
    throw new OwnerzError("soulbound_not_configured",
      `Soulbound badge contract is not configured for ${soulboundNetworkConfig(env, network).label}`, 503);
  }
  const result = await rpcCall(env, deps, network, "starknet_call", {
    request: {
      contract_address: contract,
      entry_point_selector: hash.getSelectorFromName(entrypoint),
      calldata,
    },
    block_id: "latest",
  });
  return Array.isArray(result) ? result.map(String) : [];
}

/** On-chain ownership check: does this wallet hold a valid badge token? */
export async function verifySoulboundBadge(
  env: Env,
  linkId: string,
  input: { address?: unknown },
  deps: SoulboundDeps = {},
) {
  const row = await getBadgeRow(env, linkId);
  if (!row) throw new OwnerzError("badge_not_found", "Badge claim link not found", 404);
  const badgeNetwork = assertObjectNetwork(row);
  const address = validAddress(input.address);
  if (!address) throw new OwnerzError("invalid_address", "A valid Starknet address is required");
  const rowContract = badgeContractAddress(env, row);
  const [has] = await contractCall(env, deps, badgeNetwork, "has_badge", [address, String(row.badge_id)], rowContract);
  const [claims] = await contractCall(env, deps, badgeNetwork, "badge_claims", [String(row.badge_id)], rowContract);
  // RPC output is untrusted input: bounded felts, boolean has_badge, and a
  // claim count the contract itself caps at BADGE_MAX_CLAIMS_CAP.
  const hasFelt = feltOrNull(has ?? "0x0");
  const claimsFelt = feltOrNull(claims ?? "0x0");
  if (!hasFelt || BigInt(hasFelt) > 1n || !claimsFelt || BigInt(claimsFelt) > BigInt(BADGE_MAX_CLAIMS_CAP)) {
    throw new OwnerzError("starknet_rpc_error", "Starknet RPC returned an out-of-range badge result", 502);
  }
  const recorded = await env.DB.prepare(
    "SELECT token_id, tx_hash, claimed_at FROM soulbound_claims WHERE badge_link_id = ? AND claimer_address = ?",
  ).bind(linkId, address).first<Record<string, unknown>>();
  return {
    badge_link_id: linkId,
    badge_id: row.badge_id,
    name: row.name,
    address,
    has_badge: BigInt(hasFelt) !== 0n,
    claims_on_chain: Number(BigInt(claimsFelt)),
    max_claims: Number(row.max_claims),
    token_id: recorded ? String(recorded.token_id) : null,
    claim_tx_hash: recorded ? String(recorded.tx_hash) : null,
    contract_version: badgeContractVersion(row),
    contract_address: rowContract,
    network: soulboundNetworkConfig(env, badgeNetwork).label,
    network_id: badgeNetwork,
    chain_id: soulboundNetworkConfig(env, badgeNetwork).chainId,
  };
}

/**
 * Record a claim after the wallet transaction: verify the BadgeClaimed
 * event in the receipt (contract, badge_id, claimer) and store it once.
 * The on-chain has_badge check stays the source of truth for ownership.
 */
export async function recordSoulboundClaim(
  env: Env,
  linkId: string,
  input: { address?: unknown; tx_hash?: unknown },
  deps: SoulboundDeps = {},
) {
  const row = await getBadgeRow(env, linkId);
  if (!row) throw new OwnerzError("badge_not_found", "Badge claim link not found", 404);
  const badgeNetwork = assertObjectNetwork(row);
  const address = validAddress(input.address);
  if (!address) throw new OwnerzError("invalid_address", "A valid Starknet address is required");
  const txHash = feltOrNull(input.tx_hash, false);
  if (!txHash || /^0x0+$/.test(txHash)) {
    throw new OwnerzError("invalid_tx_hash", "A valid transaction hash is required");
  }
  const contract = badgeContractAddress(env, row);
  if (!contract) {
    throw new OwnerzError("soulbound_not_configured",
      `Soulbound badge contract is not configured for ${soulboundNetworkConfig(env, badgeNetwork).label}`, 503);
  }
  const receipt = await rpcCall(env, deps, badgeNetwork, "starknet_getTransactionReceipt", { transaction_hash: txHash });
  if (receipt?.execution_status !== "SUCCEEDED") {
    throw new OwnerzError("claim_not_final", "Claim transaction is not final yet; check again shortly. Do not claim twice.", 409);
  }
  // Finality, when the RPC reports it: only L2/L1-accepted receipts count.
  // A pre-consensus receipt could still be reorged away.
  if (
    receipt.finality_status !== undefined
    && receipt.finality_status !== "ACCEPTED_ON_L2"
    && receipt.finality_status !== "ACCEPTED_ON_L1"
  ) {
    throw new OwnerzError("claim_not_final", "Claim transaction is not final yet; check again shortly. Do not claim twice.", 409);
  }
  // The receipt must be for the transaction that was asked about.
  if (receipt.transaction_hash !== undefined && feltOrNull(receipt.transaction_hash, false) !== txHash) {
    throw new OwnerzError("claim_event_not_found", "No BadgeClaimed event for this badge and wallet in that transaction", 422);
  }
  const badgeId = feltOrNull(row.badge_id);
  const events = Array.isArray(receipt.events) ? receipt.events.slice(0, MAX_RECEIPT_EVENTS) : [];
  const event = events.find((e: any) =>
    Array.isArray(e?.keys) && e.keys.length >= 3 && e.keys.length <= 16
    && validAddress(e.from_address) === contract
    && String(e.keys[0] ?? "").toLowerCase() === BADGE_CLAIMED_SELECTOR
    && badgeId !== null && feltOrNull(e.keys[1]) === badgeId
    && validAddress(e.keys[2]) === address);
  if (!event) {
    throw new OwnerzError("claim_event_not_found", "No BadgeClaimed event for this badge and wallet in that transaction", 422);
  }
  // token_id is a u256: each limb is a bounded felt below 2^128.
  const tokenLow = feltOrNull(event.data?.[0] ?? "0x0");
  const tokenHigh = feltOrNull(event.data?.[1] ?? "0x0");
  if (
    !tokenLow || !tokenHigh
    || BigInt(tokenLow) >= (1n << 128n) || BigInt(tokenHigh) >= (1n << 128n)
  ) {
    throw new OwnerzError("claim_event_not_found", "No BadgeClaimed event for this badge and wallet in that transaction", 422);
  }
  const tokenId = (BigInt(tokenLow) + (BigInt(tokenHigh) << 128n)).toString();
  await env.DB.prepare(
    `INSERT INTO soulbound_claims (id, badge_link_id, claimer_address, token_id, tx_hash, claimed_at, network)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(badge_link_id, claimer_address) DO NOTHING`,
  ).bind(id("claim"), linkId, address, tokenId, txHash, now(), badgeNetwork).run();
  return {
    badge_link_id: linkId,
    badge_id: row.badge_id,
    name: row.name,
    address,
    token_id: tokenId,
    tx_hash: txHash,
    has_badge: true,
    soulbound: true,
    contract_version: badgeContractVersion(row),
    network: soulboundNetworkConfig(env, badgeNetwork).label,
    network_id: badgeNetwork,
    chain_id: soulboundNetworkConfig(env, badgeNetwork).chainId,
    contract_address: contract,
  };
}

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------

function esc(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

export function claimPage(badge: Awaited<ReturnType<typeof getPublicBadge>>): string {
  const active = badge.status === "active";
  const isMainnet = badge.network_id === "starknet-mainnet";
  const gasLabel = isMainnet ? "real mainnet gas" : "Sepolia gas";
  const body = `<main class="card center">
    <p class="eyebrow">// Soulbound badge · ${esc(badge.network)}</p>
    <h1>${esc(String(badge.name))}</h1>
    ${badge.event_name ? `<p class="amount" style="font-size:clamp(18px,4vw,26px)">${esc(String(badge.event_name))}</p>` : ""}
    ${badge.image_url ? `<p><img src="${esc(String(badge.image_url))}" alt="" style="max-width:min(320px,80vw);border-radius:2px"></p>` : ""}
    ${badge.description ? `<p class="small">${esc(String(badge.description))}</p>` : ""}
    <p class="small">${badge.claims_recorded ?? 0} / ${badge.max_claims} claimed · claim window ends ${new Date(badge.expires_at * 1000).toUTCString()}</p>
    <p class="small">${esc(badge.privacy_note)}</p>
    ${badge.contract_version === 2 ? `<p class="small">Issuer-signed badge: the claim carries the issuer signature over these exact terms, chain, and contract.</p>` : ""}
    ${active ? `<div class="qr">${qrSvg(badge.claim_url)}</div>
    <p class="small"><code>${esc(badge.claim_url)}</code> <button type="button" class="copy-btn" data-copy="${esc(badge.claim_url)}" style="width:auto;margin:0">Copy link</button></p>
    <button id="claimBtn" type="button">Claim badge<small>One per wallet · you pay ${gasLabel} · cannot be transferred</small></button>
    <p id="claimStatus" class="status" role="status">Connect Ready, Bramble (desktop), or Xverse on ${esc(badge.network)} to claim. No signature is needed to view this page.</p>
    <label style="text-align:left">Check a wallet
      <input id="checkAddress" placeholder="0x..." autocomplete="off"></label>
    <button id="checkBtn" class="secondary" type="button">Verify ownership</button>`
    : `<p class="status">This claim link is ${esc(badge.status)}. Badges already claimed stay valid unless the issuer revokes them.</p>`}
  </main>
  ${active ? `<script>${CLAIM_PAGE_JS
    .replaceAll("__LINK_ID__", String(badge.badge_link_id))
    .replaceAll("__RPC_URL__", badge.rpc_url)
    .replaceAll("__CHAIN_ID_FELT__", isMainnet ? SOULBOUND_MAINNET_CHAIN_ID_FELT : SOULBOUND_CHAIN_ID_FELT)
    .replaceAll("__CHAIN_ID__", badge.chain_id)
    .replaceAll("__NETWORK_LABEL__", badge.network)
    .replaceAll("__GAS_LABEL__", gasLabel)}</script>` : ""}`;
  return pageShell("Claim badge", "/badges", body);
}

export function badgesPage(): string {
  const body = `<main class="card">
    <p class="eyebrow">// Soulbound badges · Starknet Sepolia + mainnet (open)</p>
    <h1>Create a claimable badge</h1>
    <p class="small">For event attendance or credentials: define the badge, share the claim link or QR, and each attendee mints one non-transferable token to their wallet. The badge is created on the network of your signed-in session. Sepolia creation is open. Mainnet creation opens with the signed issuer terms upgrade. Mainnet claimers pay real mainnet gas. Terms are hashed on-chain and cannot be altered; you can revoke a token or the whole badge as issuer. On the signed badge contract, your wallet also signs the exact badge terms before creation. The signature binds the terms to the issuer wallet. Public badge: claiming links wallet and event on-chain permanently.</p>
    <form id="createForm">
      <label>Badge name<input id="name" maxlength="80" placeholder="Attended the launch" required></label>
      <label>Event (optional)<input id="eventName" maxlength="120" placeholder="Ownerz launch night"></label>
      <label>Description (optional)<input id="description" maxlength="500"></label>
      <label>Image URL (optional, https)<input id="imageUrl" type="url" placeholder="https://..."></label>
      <label>Max claims<input id="maxClaims" type="number" min="1" max="10000" value="100" required></label>
      <label>Claim window<select id="ttl"><option value="86400">1 day</option><option value="604800">7 days</option><option value="2592000" selected>30 days</option><option value="31536000">365 days</option></select></label>
      <button type="submit">Create badge claim link</button>
    </form>
    <p id="badgesStatus" class="status" role="status">Checking your session...</p>
    <div id="created"></div>
    <h2>Your badges</h2><div id="badgesList"></div>
  </main><script>${BRAMBLE_CLIENT_JS + BADGES_PAGE_JS}</script>`;
  return pageShell("Soulbound badges", "/badges", body);
}

const BADGES_PAGE_JS = `
const statusEl=document.querySelector("#badgesStatus");
async function api(path,options){const r=await fetch(path,{headers:{"content-type":"application/json","x-ownerz-csrf":"1"},...options});const d=await r.json().catch(()=>({}));return{r,d}}
function esc(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
async function loadBadges(){
  const {r,d}=await api("/api/soulbound-badges");
  if(r.status===401){statusEl.innerHTML='Connect and verify your wallet on the <a href="/" style="color:#99b0ff">home page</a> first, then come back. Your session is shared.';return}
  if(!r.ok){statusEl.textContent=d.detail||"Could not load badges";return}
  statusEl.textContent="Session active. Create a badge or share an existing claim link.";
  document.querySelector("#badgesList").innerHTML=(d.soulbound_badges||[]).slice(0,20).map(b=>
    '<div class="linkrow"><strong>'+esc(b.name)+'</strong>'+(b.event_name?' · '+esc(b.event_name):'')+
    ' · '+esc(b.network||'')+' · '+esc(b.status)+' · '+(b.claims_recorded??0)+'/'+b.max_claims+' claimed<br><code>'+esc(b.claim_url)+'</code> '+
    '<button type="button" class="copy-btn" data-copy="'+esc(b.claim_url)+'" style="width:auto;margin:0">Copy</button></div>').join("")||'<p class="small">No badges yet.</p>';
}
function normalizeSignature(input){
  let value=input;
  for(let depth=0;depth<4;depth++){
    if(Array.isArray(value))break;
    if(value&&typeof value==="object"){
      if("signature" in value){value=value.signature;continue}
      if("result" in value){value=value.result;continue}
      if("r" in value&&"s" in value){value=[value.r,value.s];break}
      const keys=Object.keys(value);
      if(keys.length&&keys.length<=32&&keys.every(k=>/^[0-9]{1,3}$/.test(k))){value=keys.sort((a,b)=>Number(a)-Number(b)).map(k=>value[k]);break}
    }
    break;
  }
  if(!Array.isArray(value)||!value.length||value.length>64)throw new Error("Wallet returned an unsupported signature. No badge was created.");
  const parts=[];
  for(const part of value){
    if(Array.isArray(part)){if(parts.length+part.length>64)throw new Error("Wallet returned an unsupported signature. No badge was created.");parts.push(...part)}
    else parts.push(part);
  }
  return parts.map(part=>{
    const text=typeof part==="bigint"?"0x"+part.toString(16):String(part);
    if(!/^0x[0-9a-fA-F]{1,64}$/.test(text)&&!/^[0-9]{1,76}$/.test(text))throw new Error("Wallet returned an unsupported signature. No badge was created.");
    return "0x"+BigInt(text).toString(16);
  });
}
async function connectIssuerWallet(prepared){
  statusEl.textContent="Detecting wallet...";
  const mod=await import("/assets/wallet.js?v=0.15.2");
  const store=mod.createStore();let wallets=store.getWallets();
  for(let i=0;i<20&&!wallets.length;i++){await new Promise(r=>setTimeout(r,500));store._refreshInjectedWallets?.();wallets=store.getWallets()}
  wallets=ownerzMergeBramble(mod,wallets);
  const wallet=wallets[0];
  if(!wallet)throw new Error("No Starknet wallet detected. Unlock Ready, Bramble (desktop), or Xverse, allow this site, then retry. No badge was created.");
  const provider=new mod.RpcProvider({nodeUrl:prepared.rpc_url});
  statusEl.textContent="Approve the connection in "+(wallet.name||"your wallet")+". This only connects the site.";
  const account=await mod.WalletAccountV6.connect(provider,wallet);
  if(!account?.address)throw new Error("Wallet connected without an address. No badge was created.");
  try{
    const request=wallet.features?.["starknet:walletApi"]?.request?.bind(wallet.features["starknet:walletApi"]);
    if(request){
      let chainId=await request({type:"wallet_requestChainId"});
      if(String(chainId).toLowerCase()!==prepared.chain_id_felt&&String(chainId)!==prepared.chain_id){
        statusEl.textContent="Approve switching to "+prepared.network+"...";
        await request({type:"wallet_switchStarknetChain",params:{chainId:prepared.chain_id_felt}});
        chainId=await request({type:"wallet_requestChainId"});
        if(String(chainId).toLowerCase()!==prepared.chain_id_felt&&String(chainId)!==prepared.chain_id){
          throw new Error("Wallet is not on "+prepared.network+". Switch network in your wallet, then retry. No badge was created.");
        }
      }
    }
  }catch(e){if(/Wallet is not on/.test(String(e?.message||e)))throw e}
  if(BigInt(account.address)!==BigInt(prepared.issuer)){
    throw new Error("Connected wallet is not the badge issuer for this session. Connect the issuer wallet, then retry. No badge was created.");
  }
  return account;
}
document.querySelector("#createForm").addEventListener("submit",async(e)=>{
  e.preventDefault();
  const maxClaims=Number(document.querySelector("#maxClaims").value);
  if(!Number.isInteger(maxClaims)||maxClaims<1||maxClaims>10000){statusEl.textContent="Max claims must be a whole number between 1 and 10000. Negative amounts are not accepted.";return}
  const payload={
    name:document.querySelector("#name").value,
    event_name:document.querySelector("#eventName").value||undefined,
    description:document.querySelector("#description").value||undefined,
    image_url:document.querySelector("#imageUrl").value||undefined,
    max_claims:maxClaims,
    expires_in_seconds:Number(document.querySelector("#ttl").value)};
  try{
    statusEl.textContent="Creating badge...";
    let {r,d}=await api("/api/soulbound-badges",{method:"POST",body:JSON.stringify(payload)});
    if(r.ok&&d.status==="signature_required"){
      const account=await connectIssuerWallet(d);
      statusEl.textContent="Sign the badge terms in your wallet. The signature proves you are the issuer. It moves no funds and pays no gas.";
      const signature=normalizeSignature(await account.signMessage(d.typed_data));
      statusEl.textContent="Checking the issuer signature and creating the badge...";
      ({r,d}=await api("/api/soulbound-badges",{method:"POST",body:JSON.stringify({
        ...payload,salt:d.salt,expires_at:d.expires_at,issuer_signature:signature})}));
    }
    if(!r.ok){statusEl.textContent=d.detail||"Could not create badge";return}
    document.querySelector("#created").innerHTML='<div class="center"><div class="qr">'+d.qr_svg+'</div><p><code>'+esc(d.claim_url)+'</code></p><button type="button" class="copy-btn" data-copy="'+esc(d.claim_url)+'" style="width:auto">Copy claim link</button></div>';
    statusEl.textContent="Badge created. Share the link or QR at the event; each wallet can claim once.";
    loadBadges();
  }catch(err){
    statusEl.textContent=String(err?.message||err);
  }
});
loadBadges();
`;

const CLAIM_PAGE_JS = BRAMBLE_CLIENT_JS + `
const LINK_ID="__LINK_ID__";
const statusEl=document.querySelector("#claimStatus");
function say(t){statusEl.textContent=t}
async function api(path,body){const r=await fetch(path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});const d=await r.json().catch(()=>({}));return{r,d}}
async function connect(){
  say("Detecting wallet...");
  const mod=await import("/assets/wallet.js?v=0.15.2");
  const store=mod.createStore();let wallets=store.getWallets();
  for(let i=0;i<20&&!wallets.length;i++){await new Promise(r=>setTimeout(r,500));store._refreshInjectedWallets?.();wallets=store.getWallets()}
  wallets=ownerzMergeBramble(mod,wallets);
  const wallet=wallets[0];
  if(!wallet)throw new Error("No Starknet wallet detected. Unlock Ready, Bramble (desktop), or Xverse, allow this site, then retry.");
  const provider=new mod.RpcProvider({nodeUrl:"__RPC_URL__"});
  say("Approve the connection in "+(wallet.name||"your wallet")+". This only connects the site.");
  const account=await mod.WalletAccountV6.connect(provider,wallet);
  if(!account?.address)throw new Error("Wallet connected without an address.");
  try{
    const request=wallet.features?.["starknet:walletApi"]?.request?.bind(wallet.features["starknet:walletApi"]);
    if(request){
      let chainId=await request({type:"wallet_requestChainId"});
      const wanted="__CHAIN_ID_FELT__";
      if(String(chainId).toLowerCase()!==wanted&&String(chainId)!=="__CHAIN_ID__"){
        say("Approve switching to __NETWORK_LABEL__...");
        await request({type:"wallet_switchStarknetChain",params:{chainId:wanted}});
        chainId=await request({type:"wallet_requestChainId"});
        if(String(chainId).toLowerCase()!==wanted&&String(chainId)!=="__CHAIN_ID__"){
          throw new Error("Wallet is not on __NETWORK_LABEL__. Switch network in your wallet, then retry.");
        }
      }
    }
  }catch(e){if(/Wallet is not on/.test(String(e?.message||e)))throw e}
  return account;
}
document.querySelector("#claimBtn")?.addEventListener("click",async()=>{
  try{
    const account=await connect();
    say("Checking whether this wallet already claimed...");
    const check=await api("/api/claim/"+LINK_ID+"/verify",{address:account.address});
    if(check.r.ok&&check.d.has_badge){say("This wallet already holds this badge (token "+(check.d.token_id??"on-chain")+"). One per wallet, soulbound.");return}
    const info=await (await fetch("/api/claim/"+LINK_ID)).json();
    if(!info.claim_call?.contract_address)throw new Error("Badge contract is not configured yet.");
    say("Approve the claim in your wallet. You pay __GAS_LABEL__; the badge cannot be transferred afterwards.");
    const submitted=await account.execute([{
      contractAddress:info.claim_call.contract_address,
      entrypoint:info.claim_call.entrypoint,
      calldata:info.claim_call.calldata}]);
    const txHash=submitted.transaction_hash||submitted.transactionHash||"";
    if(!txHash)throw new Error("Wallet returned no transaction hash. Check wallet activity before retrying.");
    for(let i=0;i<24;i++){
      say("Claim submitted ("+txHash.slice(0,14)+"...). Verifying on-chain. Do not claim again.");
      const {r,d}=await api("/api/claim/"+LINK_ID+"/record",{address:account.address,tx_hash:txHash});
      if(r.ok){say("Badge claimed. Token "+d.token_id+" is soulbound to "+account.address.slice(0,10)+"... Tx "+txHash);return}
      if(r.status!==409){say(d.detail||"Verification failed. The badge may still be yours; use Verify ownership.");return}
      await new Promise(res=>setTimeout(res,5000));
    }
    say("Verification still pending. Use Verify ownership; do not claim again.");
  }catch(e){
    const msg=String(e?.message||e);
    say(/ALREADY_CLAIMED/.test(msg)?"This wallet already claimed this badge. One per wallet.":msg);
  }
});
document.querySelector("#checkBtn")?.addEventListener("click",async()=>{
  const address=document.querySelector("#checkAddress").value.trim();
  if(!address){say("Paste a wallet address to check.");return}
  const {r,d}=await api("/api/claim/"+LINK_ID+"/verify",{address});
  say(r.ok?(d.has_badge?"Yes: this wallet holds a valid badge ("+d.claims_on_chain+"/"+d.max_claims+" claimed on-chain).":"No valid badge for this wallet ("+d.claims_on_chain+"/"+d.max_claims+" claimed on-chain)."):(d.detail||"Check failed."));
});
`;
