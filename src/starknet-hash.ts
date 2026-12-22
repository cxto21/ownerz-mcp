// Minimal Starknet hashing for the Worker bundle.
//
// The server only ever needs three things from starknet.js: entrypoint
// selectors (Starknet keccak), Poseidon hash-on-elements (intent/badge
// commitments), and the SNIP-12 revision-1 message hash of the Ownerz
// sign-in challenge. Importing starknet.js for those shipped ~257 KiB
// minified into the Worker and pushed the deploy payload over the
// automation gateway limit, so they are implemented here on
// @scure/starknet (audited, MIT) instead. Equivalence with starknet.js
// is pinned by tests/starknet-hash.test.ts. The browser wallet bundle
// still uses starknet.js proper (RpcProvider/WalletAccountV6); it is
// served from KV and never enters this bundle.
import { keccak, poseidonHashMany } from "@scure/starknet";

const FELT_PRIME = (1n << 251n) + 17n * (1n << 192n) + 1n;

function toHex(value: bigint): string {
  return `0x${value.toString(16)}`;
}

function feltValue(value: string | number | bigint, reduce = false): bigint {
  let parsed: bigint;
  if (typeof value === "bigint") parsed = value;
  else if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) throw new Error("unsafe felt number");
    parsed = BigInt(value);
  } else if (/^0x[0-9a-f]{1,64}$/i.test(value)) parsed = BigInt(value);
  else if (/^[0-9]{1,76}$/.test(value)) parsed = BigInt(value);
  else {
    // Shortstring: at most 31 ASCII bytes packed big-endian. Anything
    // longer or non-ASCII is not a felt and must fail closed.
    if (value.length > 31 || !/^[\x20-\x7e]*$/.test(value)) {
      throw new Error("not a felt or shortstring");
    }
    parsed = 0n;
    for (const ch of value) parsed = (parsed << 8n) | BigInt(ch.charCodeAt(0));
  }
  if (parsed < 0n) throw new Error("felt out of range");
  // starknet.js Poseidon reduces inputs modulo the field prime (badge
  // terms carry full 256-bit hashes); SNIP-12 encoding range-checks.
  if (parsed >= FELT_PRIME) {
    if (!reduce) throw new Error("felt out of range");
    parsed %= FELT_PRIME;
  }
  return parsed;
}

/** Starknet entrypoint/event selector: keccak256 truncated to 250 bits. */
export function getSelectorFromName(name: string): string {
  if (typeof name !== "string" || !name || name.length > 1024) {
    throw new Error("selector name out of bounds");
  }
  return toHex(keccak(new TextEncoder().encode(name)));
}

/** Poseidon hash over a bounded felt list, as starknet.js computes it. */
export function computePoseidonHashOnElements(
  elements: readonly (string | number | bigint)[],
): string {
  if (!Array.isArray(elements) || elements.length > 64) {
    throw new Error("poseidon input out of bounds");
  }
  return toHex(poseidonHashMany(elements.map((e) => feltValue(e, true))));
}

export interface Snip12Field { name: string; type: string }
export interface Snip12TypedData {
  types: Record<string, Snip12Field[]>;
  primaryType: string;
  domain: Record<string, string | number>;
  message: Record<string, string | number>;
}

function encodeType(types: Record<string, Snip12Field[]>, type: string): string {
  const fields = types[type];
  if (!fields || fields.length > 32) throw new Error(`unknown SNIP-12 type ${type}`);
  const parts = fields.map((f) => {
    if (!/^[A-Za-z0-9_]{1,64}$/.test(f.name) || !/^[A-Za-z0-9_]{1,64}$/.test(f.type)) {
      throw new Error("SNIP-12 field out of bounds");
    }
    return `"${f.name}":"${f.type}"`;
  });
  return `"${type}"(${parts.join(",")})`;
}

function structHash(
  types: Record<string, Snip12Field[]>,
  type: string,
  data: Record<string, string | number>,
): bigint {
  const fields = types[type];
  if (!fields) throw new Error(`unknown SNIP-12 type ${type}`);
  const values: bigint[] = [keccak(new TextEncoder().encode(encodeType(types, type)))];
  for (const field of fields) {
    // Only the field types the Ownerz challenge uses. Anything else
    // fails closed instead of hashing a guess.
    if (field.type !== "shortstring" && field.type !== "felt") {
      throw new Error(`unsupported SNIP-12 field type ${field.type}`);
    }
    const value = data[field.name];
    if (value === undefined) throw new Error(`missing SNIP-12 field ${field.name}`);
    values.push(feltValue(value));
  }
  return poseidonHashMany(values);
}

/**
 * SNIP-12 revision-1 message hash (Poseidon), matching
 * starknet.js `typedData.getMessageHash` for shortstring/felt structs.
 */
export function getMessageHash(typedData: Snip12TypedData, accountAddress: string): string {
  if (String(typedData.domain.revision) !== "1" || !typedData.types.StarknetDomain) {
    throw new Error("only SNIP-12 revision 1 is supported");
  }
  return toHex(poseidonHashMany([
    feltValue("StarkNet Message"),
    structHash(typedData.types, "StarknetDomain", typedData.domain),
    feltValue(accountAddress),
    structHash(typedData.types, typedData.primaryType, typedData.message),
  ]));
}
